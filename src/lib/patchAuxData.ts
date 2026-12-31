import { readFile } from "node:fs/promises";
import path from "node:path";
import { BUILD_ID } from "@/lib/buildVersion";
import {
  normalizeRomanNumerals,
  normalizeRomanNumeralsInHtml,
} from "@/lib/romanNumerals";
import { isSafeId } from "@/lib/safeId";
import {
  MinorPatchTimelineSchema,
  PatchReaderDocumentSchema,
} from "@/lib/minorPatchSchema";
import { isAllowedNexonNoticeUrl } from "@/lib/schema";

export interface MinorPatchBulletView {
  text: string;
  tags: string[];
  category: "bugfix" | "change" | "notice";
}

export interface MinorPatchEntryView {
  noticeId: number;
  baseVersion: string;
  minorSeq: number | null;
  title: string;
  url: string;
  publishedAt: string;
  appliedAtLabel?: string;
  bullets: MinorPatchBulletView[];
}

export interface MinorPatchTimelineView {
  patchId: string;
  version: string;
  latestMinorSeq: number | null;
  latestUpdatedLabel: string | null;
  entries: MinorPatchEntryView[];
  updatedAt: string;
}

export interface PatchReaderSectionView {
  id: string;
  title: string;
  noticeTitle?: string;
  html: string;
  textLength: number;
}

export interface PatchReaderDocumentView {
  patchId: string;
  version: string;
  title: string;
  sourceNotices: Array<{ title: string; url: string }>;
  sections: PatchReaderSectionView[];
  generatedAt: string;
}

interface RawPatchMeta {
  patchId?: string;
  title?: string;
  sourceUrl?: string;
  sourceNotices?: Array<{ title: string; url: string }>;
  fetchedAt?: string;
}

function isEnoent(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: unknown }).code === "ENOENT"
  );
}

async function readTextIfExists(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, "utf-8");
  } catch (err) {
    if (isEnoent(err)) return null;
    throw err;
  }
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function resolveInside(baseDir: string, fileName: string): string | null {
  const baseResolved = path.resolve(baseDir);
  const filePath = path.resolve(baseResolved, fileName);
  if (!filePath.startsWith(baseResolved + path.sep)) return null;
  return filePath;
}

export function buildPatchReaderDataUrl(
  patchId: string,
  buildId: string = BUILD_ID,
): string {
  return `/patch-data/${encodeURIComponent(buildId)}/${encodeURIComponent(patchId)}.reader.json`;
}

export async function loadPatchTimeline(
  patchId: string,
  baseDir: string = path.resolve(process.cwd(), "data/patch-aux"),
): Promise<MinorPatchTimelineView | null> {
  if (!isSafeId(patchId)) return null;
  const filePath = resolveInside(baseDir, `${patchId}.timeline.json`);
  if (!filePath) return null;

  const raw = await readTextIfExists(filePath);
  if (raw === null) return null;
  const parsed = MinorPatchTimelineSchema.safeParse(parseJson(raw));
  if (!parsed.success) return null;
  const document = parsed.data;
  return {
    ...document,
    entries: document.entries.map((entry) => ({
      ...entry,
      title: normalizeRomanNumerals(entry.title),
      bullets: entry.bullets.map((bullet) => ({
        ...bullet,
        text: normalizeRomanNumerals(bullet.text),
      })),
    })),
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isTableRow(line: string): boolean {
  return line.trim().startsWith("|");
}

function isSeparatorRow(line: string): boolean {
  const cells = line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function renderMarkdownTable(rows: string[]): string {
  const dataRows = rows
    .filter((r) => !isSeparatorRow(r))
    .map(parseTableRow);
  if (dataRows.length === 0) return "";

  const cellTag = dataRows.length > 1 ? "th" : "td";
  const headCells = dataRows[0]!
    .map((cell) => `<${cellTag}>${escapeHtml(cell)}</${cellTag}>`)
    .join("");
  const thead =
    dataRows.length > 1 ? `<thead><tr>${headCells}</tr></thead>` : "";
  const bodyRows = (dataRows.length > 1 ? dataRows.slice(1) : dataRows)
    .map(
      (cells) =>
        `<tr>${cells.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`,
    )
    .join("");
  return `<div class="reader-table-wrap"><table>${thead}<tbody>${bodyRows}</tbody></table></div>`;
}

function isSubHeadingBullet(line: string): string | null {
  const m = /^■\s*(.+?)\s*$/.exec(line);
  if (!m) return null;
  const text = m[1]!.trim();
  if (text.length <= 24 && !/[.。]$/.test(text) && !/합니다|됩니다|습니다/.test(text)) {
    return text;
  }
  return null;
}

function renderLinesToHtml(lines: string[]): string {
  const parts: string[] = [];
  let listItems: string[] = [];
  let i = 0;

  const flushList = () => {
    if (listItems.length > 0) {
      parts.push(`<ul>${listItems.join("")}</ul>`);
      listItems = [];
    }
  };

  while (i < lines.length) {
    const line = lines[i]!;
    if (isTableRow(line)) {
      flushList();
      const tableLines: string[] = [];
      while (i < lines.length && isTableRow(lines[i]!)) {
        tableLines.push(lines[i]!);
        i++;
      }
      parts.push(renderMarkdownTable(tableLines));
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed || line.startsWith("## ")) {
      flushList();
      i++;
      continue;
    }

    const vertical = /^\s*ㅣ\s*(.+?)\s*$/.exec(line);
    const squareSub = isSubHeadingBullet(line);
    if (vertical) {
      flushList();
      parts.push(`<h3>${escapeHtml(vertical[1]!)}</h3>`);
    } else if (squareSub) {
      flushList();
      parts.push(`<h3>${escapeHtml(squareSub)}</h3>`);
    } else {
      const bullet = /^\s*(?:■|[-·•*])\s*(.+?)\s*$/.exec(line);
      if (bullet) {
        listItems.push(`<li>${escapeHtml(bullet[1]!)}</li>`);
      } else {
        flushList();
        parts.push(`<p>${escapeHtml(trimmed)}</p>`);
      }
    }
    i++;
  }
  flushList();
  return parts.join("\n");
}

interface PlainSection {
  title: string;
  noticeTitle: string | null;
  lines: string[];
}

function isPlainSectionTitle(line: string, nextLine: string | undefined): boolean {
  if (!line || /^[ \t\u00a0]/.test(line) || line.length > 80) return false;
  if (/^(#|■|ㅣ|\||※|·|-|\d{1,2}[.)])/.test(line)) return false;
  if (!nextLine || !/^[ \t\u00a0]+\S/.test(nextLine)) return false;
  return nextLine.trim() === line.trim();
}

function convertRawTextToSections(
  rawText: string,
  fallbackTitle: string,
): PatchReaderSectionView[] {
  const lines = rawText.replace(/\r\n?/g, "\n").split("\n");
  const plainSections: PlainSection[] = [];
  let currentNotice: string | null = null;
  let inPreamble = true;
  let buf: string[] = [];
  let bufTitle = fallbackTitle;
  let bufNotice: string | null = null;

  const flush = () => {
    const nonEmpty = buf.filter((l) => l.trim().length > 0);
    if (nonEmpty.length === 0) return;
    plainSections.push({
      title: bufTitle,
      noticeTitle: bufNotice,
      lines: buf,
    });
    buf = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith("## ")) {
      flush();
      currentNotice = line.slice(3).trim();
      bufTitle = currentNotice;
      bufNotice = currentNotice;
      inPreamble = true;
      continue;
    }

    const topStart = isPlainSectionTitle(line, lines[i + 1]);
    const numberedStart =
      !inPreamble &&
      /^\d{1,2}[.)]\s*\S/.test(line) &&
      line.trim().length <= 60 &&
      !isTableRow(line);
    if (topStart || numberedStart) {
      flush();
      bufTitle = topStart
        ? line.trim()
        : line.replace(/^\d{1,2}[.)]\s*/, "").trim();
      bufNotice = currentNotice;
      inPreamble = false;
      buf.push(line);
    } else {
      buf.push(line);
    }
  }
  flush();

  return plainSections.map((plain, index) => {
    const normalizedTitle = normalizeRomanNumerals(plain.title);
    const normalizedLines = plain.lines.map(normalizeRomanNumerals);
    const view: PatchReaderSectionView = {
      id: `section-${index + 1}`,
      title: normalizedTitle,
      html: `<h2>${escapeHtml(normalizedTitle)}</h2>\n${renderLinesToHtml(normalizedLines)}`,
      textLength: normalizedLines.join("\n").trim().length,
    };
    if (plain.noticeTitle) {
      view.noticeTitle = normalizeRomanNumerals(plain.noticeTitle);
    }
    return view;
  });
}

async function loadExistingReaderDocument(
  patchesDir: string,
  patchId: string,
): Promise<PatchReaderDocumentView | null> {
  const filePath = resolveInside(patchesDir, `${patchId}.reader.json`);
  if (!filePath) return null;
  const raw = await readTextIfExists(filePath);
  if (raw === null) return null;
  const parsed = PatchReaderDocumentSchema.safeParse(parseJson(raw));
  if (!parsed.success) return null;
  const document = parsed.data;
  return {
    ...document,
    title: normalizeRomanNumerals(document.title),
    sections: document.sections.map((section) => ({
      ...section,
      title: normalizeRomanNumerals(section.title),
      ...(section.noticeTitle
        ? { noticeTitle: normalizeRomanNumerals(section.noticeTitle) }
        : {}),
      html: normalizeRomanNumeralsInHtml(section.html),
    })),
  };
}

export async function loadPatchReaderDocument(
  patchId: string,
  options?: { patchesDir?: string; rawDir?: string },
): Promise<PatchReaderDocumentView | null> {
  if (!isSafeId(patchId)) return null;

  const patchesDir =
    options?.patchesDir ?? path.resolve(process.cwd(), "data/patch-aux");
  const rawDir = options?.rawDir ?? path.resolve(process.cwd(), "data/raw");

  const prebuilt = await loadExistingReaderDocument(patchesDir, patchId);
  if (prebuilt) return prebuilt;

  const txtPath = resolveInside(rawDir, `${patchId}.txt`);
  const metaPath = resolveInside(rawDir, `${patchId}.meta.json`);
  if (!txtPath || !metaPath) return null;

  const rawText = await readTextIfExists(txtPath);
  if (rawText === null) return null;

  let meta: RawPatchMeta = {};
  const metaRaw = await readTextIfExists(metaPath);
  if (metaRaw !== null) {
    const parsedMeta = parseJson(metaRaw);
    if (parsedMeta && typeof parsedMeta === "object" && !Array.isArray(parsedMeta)) {
      meta = parsedMeta as RawPatchMeta;
    }
  }

  const title = meta.title || `${patchId} 업데이트 안내`;
  const sourceNotices: Array<{ title: string; url: string }> = [];
  if (Array.isArray(meta.sourceNotices)) {
    for (const n of meta.sourceNotices) {
      if (
        n &&
        typeof n === "object" &&
        typeof n.title === "string" &&
        typeof n.url === "string" &&
        isAllowedNexonNoticeUrl(n.url)
      ) {
        sourceNotices.push({ title: n.title, url: n.url });
      }
    }
  } else if (
    typeof meta.sourceUrl === "string" &&
    isAllowedNexonNoticeUrl(meta.sourceUrl)
  ) {
    sourceNotices.push({ title, url: meta.sourceUrl });
  }

  return {
    patchId,
    version: patchId.replace(/-(live|test)$/i, ""),
    title,
    sourceNotices,
    sections: convertRawTextToSections(rawText, title),
    generatedAt:
      typeof meta.fetchedAt === "string" && meta.fetchedAt
        ? meta.fetchedAt
        : new Date().toISOString(),
  };
}
