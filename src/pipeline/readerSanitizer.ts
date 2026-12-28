import * as cheerio from "cheerio";
import type { AnyNode, Element } from "domhandler";
import type { PatchReaderSection } from "../lib/minorPatchSchema";

/**
 * Strict allowlist sanitizer for patch reader HTML. Removes active content,
 * strips all presentational/event attributes, restricts URLs to http(s),
 * wraps tables for horizontal scrolling, and splits content into logical
 * sections by top-level headings.
 */

type CheerioAPI = ReturnType<typeof cheerio.load>;
type CheerioElementSelection = cheerio.Cheerio<Element>;

const REMOVED_SELECTORS = [
  "script",
  "style",
  "noscript",
  "iframe",
  "object",
  "embed",
  "form",
  "input",
  "button",
  "svg",
  "meta",
  "link",
  ".qs_info_wrap",
  "template",
  "canvas",
  "video",
  "audio",
  "source",
  "track",
  "base",
  "head",
].join(",");

const ALLOWED_TAGS = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "p",
  "div",
  "br",
  "hr",
  "ul",
  "ol",
  "li",
  "strong",
  "b",
  "em",
  "i",
  "span",
  "a",
  "img",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "blockquote",
]);

function normalizeVisibleText(text: string): string {
  return text.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function stripComments($: CheerioAPI, nodes: AnyNode[]): void {
  for (const node of nodes) {
    if (node.type === "comment") {
      $(node).remove();
      continue;
    }
    if ("children" in node && Array.isArray(node.children)) {
      stripComments($, [...node.children]);
    }
  }
}

function resolveSafeHttpUrl(raw: string, baseUrl: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^(?:javascript|data|vbscript|file|blob):/i.test(trimmed)) return null;

  let parsed: URL | null = null;
  try {
    parsed = new URL(trimmed, baseUrl);
  } catch {
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  return parsed.toString();
}

function sanitizeImageSrc(raw: string, baseUrl: string): string | null {
  const resolved = resolveSafeHttpUrl(raw, baseUrl);
  if (!resolved) return null;
  try {
    const parsed = new URL(resolved);
    if (
      parsed.protocol === "http:" &&
      parsed.hostname.toLowerCase() === "file.nexon.com"
    ) {
      parsed.protocol = "https:";
    }
    return parsed.toString();
  } catch {
    return resolved;
  }
}

function sanitizeElementAttributes(
  $: CheerioAPI,
  el: Element,
  tag: string,
  baseUrl: string,
): void {
  const attribs: Record<string, string> = { ...(el.attribs ?? {}) };
  for (const attrName of Object.keys(attribs)) {
    $(el).removeAttr(attrName);
  }

  if (tag === "a") {
    const rawHref = attribs.href;
    if (rawHref) {
      const href = resolveSafeHttpUrl(rawHref, baseUrl);
      if (href) {
        $(el).attr("href", href);
        $(el).attr("rel", "noopener noreferrer");
        $(el).attr("target", "_blank");
      }
    }
    return;
  }

  if (tag === "img") {
    const rawSrc = attribs.src || attribs["data-src"];
    const src = rawSrc ? sanitizeImageSrc(rawSrc, baseUrl) : null;
    if (!src) {
      $(el).remove();
      return;
    }
    $(el).attr("src", src);
    if (attribs.alt !== undefined) {
      $(el).attr("alt", attribs.alt);
    }
    $(el).attr("loading", "lazy");
    $(el).attr("decoding", "async");
    return;
  }

  if (tag === "td" || tag === "th") {
    for (const spanAttr of ["colspan", "rowspan"]) {
      const value = attribs[spanAttr]?.trim();
      if (value && /^\d+$/.test(value) && Number(value) > 0) {
        $(el).attr(spanAttr, value);
      }
    }
  }
}

function makeSection(
  index: number,
  title: string,
  html: string,
): PatchReaderSection {
  const $section = cheerio.load(`<div>${html}</div>`);
  const text = normalizeVisibleText($section("div").first().text());
  return {
    id: `sec-${index}`,
    title: title.trim() || "본문",
    html,
    textLength: text.length,
  };
}

function serializeNodes($: CheerioAPI, nodes: AnyNode[]): string {
  return nodes
    .map((node) => $.html(node))
    .join("")
    .trim();
}

function hasMeaningfulContent(html: string): boolean {
  if (!html) return false;
  if (/<(?:img|table)\b/i.test(html)) return true;
  const $fragment = cheerio.load(`<div>${html}</div>`);
  return normalizeVisibleText($fragment("div").first().text()).length > 0;
}

function splitByHeadings(
  $: CheerioAPI,
  container: CheerioElementSelection,
  headingTag: "h1" | "h2",
): PatchReaderSection[] | null {
  const directHeadings = container.children(headingTag).toArray() as Element[];
  let headingSet: Set<Element>;
  let nodes: AnyNode[];

  if (directHeadings.length > 0) {
    headingSet = new Set(directHeadings);
    nodes = container.contents().toArray();
  } else {
    const nestedHeadings = container.find(headingTag).toArray() as Element[];
    if (nestedHeadings.length === 0) return null;
    const parents = new Set(nestedHeadings.map((el) => el.parent));
    if (parents.size !== 1) return null;
    const parent = nestedHeadings[0].parent;
    if (!parent || !("children" in parent)) return null;
    headingSet = new Set(nestedHeadings);
    nodes = [...parent.children];
  }

  const sections: PatchReaderSection[] = [];
  let pendingPre: AnyNode[] = [];
  let currentNodes: AnyNode[] = [];
  let currentTitle: string | null = null;
  let seenHeading = false;

  const flush = () => {
    if (currentNodes.length === 0) return;
    const html = serializeNodes($, currentNodes);
    currentNodes = [];
    if (!hasMeaningfulContent(html)) return;
    const title = currentTitle?.trim() || "본문";
    const text = normalizeVisibleText(cheerio.load(`<div>${html}</div>`)("div").first().text());
    sections.push({
      id: `sec-${sections.length + 1}`,
      title,
      html,
      textLength: text.length,
    });
  };

  for (const node of nodes) {
    if (node.type === "tag" && headingSet.has(node as Element)) {
      const headingTitle = normalizeVisibleText($(node).text());
      if (!seenHeading) {
        seenHeading = true;
        currentTitle = headingTitle;
        currentNodes = [...pendingPre, node];
        pendingPre = [];
      } else {
        flush();
        currentTitle = headingTitle;
        currentNodes = [node];
      }
    } else if (!seenHeading) {
      pendingPre.push(node);
    } else {
      currentNodes.push(node);
    }
  }
  flush();

  if (!seenHeading) return null;
  return sections;
}

export function sanitizePatchReaderHtml(
  html: string,
  baseUrl: string,
): { sections: PatchReaderSection[] } {
  const $ = cheerio.load(html);
  stripComments($, $.root().contents().toArray());
  $(REMOVED_SELECTORS).remove();

  const container: CheerioElementSelection =
    $("body").length > 0
      ? $("body")
      : ($.root() as unknown as CheerioElementSelection);

  const elements = container.find("*").toArray() as Element[];
  for (let i = elements.length - 1; i >= 0; i--) {
    const el = elements[i];
    const tag = (el.name ?? "").toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) {
      $(el).replaceWith($(el).contents());
      continue;
    }
    sanitizeElementAttributes($, el, tag, baseUrl);
  }

  const tables = container.find("table").toArray() as Element[];
  for (let i = tables.length - 1; i >= 0; i--) {
    const table = tables[i];
    if (!table.parent) continue;
    $(table).wrap('<div class="reader-table-wrap"></div>');
  }

  const hasH1 = container.find("h1").length > 0;
  const hasH2 = container.find("h2").length > 0;
  const headingTag: "h1" | "h2" | null = hasH1 ? "h1" : hasH2 ? "h2" : null;

  if (headingTag) {
    const headingSections = splitByHeadings($, container, headingTag);
    if (headingSections && headingSections.length > 0) {
      return { sections: headingSections };
    }
  }

  const fullHtml = container.html()?.trim() ?? "";
  if (!hasMeaningfulContent(fullHtml)) {
    return { sections: [] };
  }
  return { sections: [makeSection(1, "본문", fullHtml)] };
}

export function buildReaderSectionsFromPlainText(
  rawText: string,
): PatchReaderSection[] {
  const normalized = rawText
    .replace(/\r\n/g, "\n")
    .replace(/\u00a0/g, " ")
    .trim();
  if (!normalized) return [];

  const lines = normalized.split("\n");
  const hasMarkdownHeading = lines.some((line) => /^##\s+/.test(line.trim()));

  interface DraftSection {
    title: string;
    lines: string[];
  }
  const drafts: DraftSection[] = [];

  if (hasMarkdownHeading) {
    let current: DraftSection = { title: "본문", lines: [] };
    let started = false;
    for (const line of lines) {
      const headingMatch = line.trim().match(/^##\s+(.+)$/);
      if (headingMatch) {
        if (started || current.lines.some((l) => l.trim().length > 0)) {
          drafts.push(current);
        }
        current = { title: headingMatch[1].trim(), lines: [] };
        started = true;
      } else {
        current.lines.push(line);
      }
    }
    if (started || current.lines.some((l) => l.trim().length > 0)) {
      drafts.push(current);
    }
  } else {
    drafts.push({ title: "본문", lines });
  }

  const sections: PatchReaderSection[] = [];
  for (const draft of drafts) {
    const htmlParts: string[] = [];
    const textParts: string[] = [];
    for (const line of draft.lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      htmlParts.push(`<p>${escapeHtml(trimmed)}</p>`);
      textParts.push(trimmed);
    }
    const html = htmlParts.join("");
    if (!html) continue;
    sections.push({
      id: `sec-${sections.length + 1}`,
      title: draft.title.trim() || "본문",
      html,
      textLength: normalizeVisibleText(textParts.join(" ")).length,
    });
  }
  return sections;
}
