import type { JobGuide } from "./jobGuideSchema";
import type { JobSkillCatalogEntry } from "./jobSkillSchema";
import { getSkillIconUrl } from "./skillIcons";

export interface InlineSkillEntry {
  name: string;
  iconUrl: string;
}

export type InlineSkillToken =
  | { type: "text"; text: string }
  | { type: "skill"; text: string; iconUrl: string };

const MIN_SKILL_NAME_LENGTH = 2;
const HTTPS_URL_PATTERN = /^https:\/\//i;

function collectGuideSkillNames(guide: JobGuide): string[] {
  const names: string[] = [];
  for (const mechanic of guide.mechanics) names.push(mechanic.name);
  for (const name of guide.rotation.sequence ?? []) names.push(name);
  for (const name of guide.hyper?.passives ?? []) names.push(name);
  for (const name of guide.hyper?.active ?? []) names.push(name);
  for (const name of guide.cores?.required ?? []) names.push(name);
  for (const name of guide.cores?.priority ?? []) names.push(name);
  for (const name of guide.cores?.hexaPriority ?? []) names.push(name);
  for (const name of guide.linkSkills?.boss ?? []) names.push(name);
  for (const name of guide.linkSkills?.hunting ?? []) names.push(name);
  for (const item of guide.utility) names.push(item.name);
  return names;
}

/**
 * Builds the per-guide skill dictionary used to inline icons next to skill
 * mentions in prose. Sources are the job's official skill catalog (all grades)
 * plus skill-like names already present in the guide's structured sections.
 */
export function buildInlineSkillEntries(
  guide: JobGuide,
  skillCatalog?: JobSkillCatalogEntry | null,
): InlineSkillEntry[] {
  const byKey = new Map<string, InlineSkillEntry>();

  const add = (rawName: string, iconUrl?: string) => {
    const trimmed = rawName.trim();
    if (trimmed.length < MIN_SKILL_NAME_LENGTH) return;
    const resolved = iconUrl ?? getSkillIconUrl(trimmed);
    if (!resolved || !HTTPS_URL_PATTERN.test(resolved)) return;
    const key = trimmed.toLowerCase();
    if (!byKey.has(key)) {
      byKey.set(key, { name: trimmed, iconUrl: resolved });
    }
  };

  const addWithAliases = (rawName: string, iconUrl?: string) => {
    const name = rawName.trim();
    if (!name) return;
    const withoutParenthetical = name.replace(/\s*\([^)]*\)\s*$/, "").trim();
    const variants = [name];
    if (withoutParenthetical && withoutParenthetical !== name) {
      variants.push(withoutParenthetical);
    }
    for (const variant of variants) {
      add(variant, iconUrl);
      const withoutVi = variant.replace(/\s*(?:VI|6)$/i, "").trim();
      if (withoutVi && withoutVi !== variant) {
        add(withoutVi, iconUrl);
      }
    }
  };

  for (const skill of skillCatalog?.skills ?? []) {
    addWithAliases(skill.name, skill.icon);
  }
  for (const name of collectGuideSkillNames(guide)) {
    addWithAliases(name);
  }

  return [...byKey.values()].sort(
    (a, b) => b.name.length - a.name.length || a.name.localeCompare(b.name, "ko"),
  );
}

function escapeFlexibleName(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("\\s*");
}

/**
 * Splits prose into plain text and skill tokens. Skill names are matched
 * case-insensitively with flexible whitespace and longest-match-first so that
 * "매시브 파이어 : IRON-B" wins over a shorter prefix skill name.
 */
export function tokenizeInlineSkills(
  text: string,
  entries: readonly InlineSkillEntry[],
): InlineSkillToken[] {
  if (!text) return [];
  const sorted = entries
    .filter(
      (entry) =>
        entry.name.trim().length >= MIN_SKILL_NAME_LENGTH &&
        Boolean(entry.iconUrl),
    )
    .sort((a, b) => b.name.length - a.name.length);
  if (sorted.length === 0) return [{ type: "text", text }];

  const pattern = new RegExp(
    sorted.map((entry) => `(${escapeFlexibleName(entry.name)})`).join("|"),
    "gi",
  );
  const tokens: InlineSkillToken[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(pattern)) {
    const matched = match[0];
    const index = match.index ?? 0;
    if (!matched) continue;
    if (index > lastIndex) {
      tokens.push({ type: "text", text: text.slice(lastIndex, index) });
    }
    const groupIndex = match.slice(1).findIndex((group) => group !== undefined);
    const entry = groupIndex >= 0 ? sorted[groupIndex] : undefined;
    if (entry) {
      tokens.push({ type: "skill", text: matched, iconUrl: entry.iconUrl });
    } else {
      tokens.push({ type: "text", text: matched });
    }
    lastIndex = index + matched.length;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: "text", text: text.slice(lastIndex) });
  }
  return tokens;
}
