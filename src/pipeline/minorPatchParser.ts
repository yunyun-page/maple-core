import * as cheerio from "cheerio";
import { KNOWN_JOB_NAMES } from "../lib/playerProfile";
import type {
  MinorPatchBullet,
  MinorPatchEntry,
  MinorPatchTimeline,
} from "../lib/minorPatchSchema";

/**
 * Deterministic (zero-LLM) parser for MapleStory minor patch notices.
 * Extracts version/minor sequence references, work-item bullets, job/boss
 * tags, and applied-time labels into structured timeline entries.
 */

export const KNOWN_BOSS_NAMES: readonly string[] = [
  "힐데",
  "프리아",
  "림보",
  "발드릭스",
  "카링",
  "칼로스",
  "세렌",
  "검은 마법사",
  "스우",
  "데미안",
  "루시드",
  "윌",
  "진 힐라",
  "듄켈",
  "더스크",
  "가디언 엔젤 슬라임",
  "벨로나",
  "하보크",
  "최초의 대적자",
];

const TAG_CANDIDATES: readonly string[] = [
  ...KNOWN_JOB_NAMES,
  ...KNOWN_BOSS_NAMES,
];

const BASE_VERSION_RE = /(\d+\.\d+\.\d+)/;
const MINOR_PAREN_RE = /(\d+\.\d+\.\d+)\s*\.?\s*\(\s*(\d+)\s*\)/;
const MINOR_KEYWORD_RE =
  /(\d+\.\d+\.\d+)\s*마이너\s*(?:버전)?\s*[\(\[]?\s*(\d+)\s*[\)\]]?/i;

const MAINTENANCE_TITLE_RE =
  /(점검\s*안내|정기\s*점검|임시\s*점검|서버\s*점검|채널\s*점검|시스템\s*점검|경매장\s*(?:점검|이용|정지)|보상\s*지급|당첨|설문|감사\s*인사|미리보기|사전\s*안내|쇼케이스)/;

const WORK_ITEM_HEADING_RE = /(?:\[[^\]]*작업\s*내역[^\]]*\]|작업\s*내역)/;
const FIX_SENTENCE_RE =
  /(?:오류|현상|버그)[^\n]{0,60}(?:수정|해결|완화|개선)되었습니다|(?:수정|변경|개선|완화|조정)되었습니다/;
const APPLIED_SENTENCE_RE = /적용되었습니다/;
const CHANGE_KEYWORD_RE =
  /(오류|수정|변경|개선|완화|조정|현상|버그|적용|추가|삭제|해결|개편)/;
const PATCH_TITLE_WORD_RE = /마이너|패치|업데이트/;

function normalizeWhitespace(text: string): string {
  return text.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function normalizePlainText(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n");
}

function looksLikeHtml(input: string): boolean {
  return /<[a-z!/][^>]*>/i.test(input);
}

function htmlToPlainText(input: string): string {
  if (!looksLikeHtml(input)) return input;
  const $ = cheerio.load(input);
  $("script, style, noscript, iframe").remove();
  $("br").replaceWith("\n");
  $("td, th").each((_, cell) => {
    $(cell).append(" ");
  });
  $("p, div, li, tr, h1, h2, h3, h4, h5, h6, table, blockquote").each(
    (_, el) => {
      $(el).append("\n");
    },
  );
  return $.root().text();
}

function matchMinorRef(
  text: string,
): { baseVersion: string; minorSeq: number | null } | null {
  const paren = text.match(MINOR_PAREN_RE);
  if (paren) {
    return { baseVersion: paren[1], minorSeq: Number(paren[2]) };
  }
  const keyword = text.match(MINOR_KEYWORD_RE);
  if (keyword) {
    return { baseVersion: keyword[1], minorSeq: Number(keyword[2]) };
  }
  const base = text.match(BASE_VERSION_RE);
  if (base) {
    return { baseVersion: base[1], minorSeq: null };
  }
  return null;
}

export function parseMinorVersionRef(
  title: string,
  bodyText?: string,
): { baseVersion: string; minorSeq: number | null } | null {
  const titleRef = matchMinorRef(title.replace(/\u00a0/g, " "));
  const bodyRef = bodyText
    ? matchMinorRef(bodyText.replace(/\u00a0/g, " "))
    : null;

  if (titleRef) {
    if (
      titleRef.minorSeq === null &&
      bodyRef &&
      bodyRef.baseVersion === titleRef.baseVersion &&
      bodyRef.minorSeq !== null
    ) {
      return {
        baseVersion: titleRef.baseVersion,
        minorSeq: bodyRef.minorSeq,
      };
    }
    return titleRef;
  }
  return bodyRef;
}

function extractMarkerBullets(text: string, marker: "■" | "-" | "·"): string[] {
  const out: string[] = [];
  for (const rawLine of text.split("\n")) {
    const line = rawLine.replace(/\u00a0/g, " ").trim();
    if (!line) continue;
    if (marker === "■") {
      if (!line.startsWith("■")) continue;
      const content = line.slice(1).replace(/\s+/g, " ").trim();
      if (content) out.push(content);
      continue;
    }
    // Avoid matching markdown table separators / horizontal rules.
    if (!new RegExp(`^\\${marker}\\s+\\S`).test(line)) continue;
    const content = line.slice(1).replace(/\s+/g, " ").trim();
    if (content) out.push(content);
  }
  return out;
}

function extractWorkBullets(text: string): string[] {
  const normalized = normalizePlainText(text);
  let raw = extractMarkerBullets(normalized, "■");
  if (raw.length === 0) {
    raw = [
      ...extractMarkerBullets(normalized, "-"),
      ...extractMarkerBullets(normalized, "·"),
    ];
  }

  const seen = new Set<string>();
  const bullets: string[] = [];
  for (const candidate of raw) {
    const cleaned = candidate.replace(/\s+/g, " ").trim();
    if (!cleaned) continue;
    // Skip lead-in lines that are not work items.
    if (/^아래\s+.*(?:수정|변경|개선|완화)되었습니다\.?$/.test(cleaned)) continue;
    if (/^적용\s*일시$/.test(cleaned)) continue;
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    bullets.push(cleaned);
  }
  return bullets;
}

export function isMinorPatchNoticeCandidate(
  title: string,
  bodyText: string,
  targetBaseVersion: string,
): boolean {
  const normalizedTitle = normalizeWhitespace(title);
  const normalizedBody = normalizePlainText(bodyText);
  if (!normalizedTitle && !normalizedBody) return false;

  const ref = parseMinorVersionRef(normalizedTitle, normalizedBody);
  const mentionsTargetVersion =
    ref?.baseVersion === targetBaseVersion ||
    normalizedTitle.includes(targetBaseVersion) ||
    normalizedBody.includes(targetBaseVersion);
  if (!mentionsTargetVersion) return false;

  const isMaintenanceTitle = MAINTENANCE_TITLE_RE.test(normalizedTitle);
  const markerBullets = extractMarkerBullets(normalizedBody, "■");
  const fixBullets = markerBullets.filter((bullet) =>
    CHANGE_KEYWORD_RE.test(bullet),
  );
  const hasWorkHeading = WORK_ITEM_HEADING_RE.test(normalizedBody);
  const hasFixSentence = FIX_SENTENCE_RE.test(normalizedBody);
  const hasAppliedSentence = APPLIED_SENTENCE_RE.test(normalizedBody);
  const hasPatchWord =
    PATCH_TITLE_WORD_RE.test(normalizedTitle) ||
    /마이너\s*(?:버전)?\s*[\(\[]?\s*\d+/.test(normalizedBody);

  if (isMaintenanceTitle) {
    // Pure server/channel/auction maintenance notices are excluded unless they
    // actually include a work-items section with concrete fix bullets.
    return hasWorkHeading && (fixBullets.length > 0 || hasFixSentence);
  }

  if (hasWorkHeading && (fixBullets.length > 0 || hasFixSentence || hasAppliedSentence)) {
    return true;
  }
  if (fixBullets.length > 0) return true;
  if (hasFixSentence) return true;
  if (hasAppliedSentence && hasPatchWord) return true;
  return false;
}

function extractTags(text: string): string[] {
  const matched = TAG_CANDIDATES.filter((name) => text.includes(name));
  const deduped = [...new Set(matched)];
  // Drop shorter names that are substrings of a longer matched tag
  // (e.g. "아크" inside "아크메이지(불,독)").
  return deduped.filter(
    (name) =>
      !deduped.some((other) => other !== name && other.includes(name)),
  );
}

function categorizeBullet(text: string): MinorPatchBullet["category"] {
  if (
    /(오류|현상|버그|비정상|고장|종료|튕김|해결|완화|수정)/.test(text)
  ) {
    return "bugfix";
  }
  if (
    /(변경|개선|조정|상향|하향|추가|삭제|개편|리워크|적용|증가|감소)/.test(
      text,
    )
  ) {
    return "change";
  }
  return "notice";
}

function pad2(value: string | number): string {
  return String(value).padStart(2, "0");
}

function extractDateParts(
  date: string,
): { year: number; month: number; day: number } | null {
  const match = date.match(/(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/);
  if (!match) return null;
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

function extractAppliedAtLabel(
  title: string,
  date: string,
): string | undefined {
  const cleanTitle = title.replace(/\u00a0/g, " ");

  const full = cleanTitle.match(
    /(\d{1,2})\s*\/\s*(\d{1,2})\s+(\d{1,2}):(\d{2})/,
  );
  if (full) {
    return `${pad2(full[1])}/${pad2(full[2])} ${pad2(full[3])}:${full[4]}`;
  }

  const timeOnly = cleanTitle.match(/(\d{1,2}):(\d{2})\s*적용/);
  const dateParts = extractDateParts(date);
  if (timeOnly && dateParts) {
    return `${pad2(dateParts.month)}/${pad2(dateParts.day)} ${pad2(timeOnly[1])}:${timeOnly[2]}`;
  }

  const dateWithTime = date.match(
    /(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})[T\s](\d{1,2}):(\d{2})/,
  );
  if (dateWithTime) {
    return `${pad2(dateWithTime[2])}/${pad2(dateWithTime[3])} ${pad2(dateWithTime[4])}:${dateWithTime[5]}`;
  }
  return undefined;
}

export function normalizeMinorPatchDate(value: string): string | null {
  const match = value
    .trim()
    .match(/^(20\d{2})[.\-/](\d{1,2})[.\-/](\d{1,2})/);
  if (!match) return null;
  const candidate = `${match[1]}-${pad2(match[2])}-${pad2(match[3])}`;
  const parsed = new Date(`${candidate}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== candidate
  ) {
    return null;
  }
  return candidate;
}

function normalizePublishedAt(date: string): string {
  const trimmed = date.trim();
  if (!trimmed) return "";
  return normalizeMinorPatchDate(trimmed) ?? trimmed;
}

export function extractMinorPatchEntry(params: {
  noticeId: number;
  title: string;
  url: string;
  date: string;
  htmlOrText: string;
  baseVersion: string;
}): MinorPatchEntry | null {
  const plainText = htmlToPlainText(params.htmlOrText ?? "");
  const bullets = extractWorkBullets(plainText);
  if (bullets.length === 0) return null;

  const ref = parseMinorVersionRef(params.title, plainText);
  const minorSeq =
    ref && ref.baseVersion === params.baseVersion ? ref.minorSeq : null;
  const appliedAtLabel = extractAppliedAtLabel(params.title, params.date);

  return {
    noticeId: params.noticeId,
    baseVersion: params.baseVersion,
    minorSeq,
    title: normalizeWhitespace(params.title),
    url: params.url,
    publishedAt: normalizePublishedAt(params.date),
    ...(appliedAtLabel ? { appliedAtLabel } : {}),
    bullets: bullets.map((text) => ({
      text,
      tags: extractTags(text),
      category: categorizeBullet(text),
    })),
  };
}

function compareEntriesNewestFirst(
  a: MinorPatchEntry,
  b: MinorPatchEntry,
): number {
  const aSeq = a.minorSeq;
  const bSeq = b.minorSeq;
  if (aSeq !== null && bSeq !== null && aSeq !== bSeq) {
    return bSeq - aSeq;
  }
  if (aSeq !== null && bSeq === null) return -1;
  if (aSeq === null && bSeq !== null) return 1;
  if (a.noticeId !== b.noticeId) return b.noticeId - a.noticeId;
  return b.publishedAt.localeCompare(a.publishedAt);
}

export function buildMinorPatchTimeline(
  patchId: string,
  version: string,
  entries: MinorPatchEntry[],
): MinorPatchTimeline {
  const sorted = [...entries].sort(compareEntriesNewestFirst);
  const latestMinorSeq =
    sorted.find((entry) => entry.minorSeq !== null)?.minorSeq ?? null;
  const latest = sorted[0];
  const latestUpdatedLabel =
    latest?.appliedAtLabel ??
    (latest?.publishedAt ? latest.publishedAt : null);
  const updatedAt = sorted
    .map((entry) => normalizeMinorPatchDate(entry.publishedAt))
    .filter((date): date is string => date !== null)
    .sort()
    .at(-1);
  if (!updatedAt) {
    throw new Error(
      `마이너 패치 타임라인에 유효한 YYYY-MM-DD 날짜가 없습니다: ${patchId}`,
    );
  }

  return {
    patchId,
    version,
    latestMinorSeq,
    latestUpdatedLabel,
    entries: sorted,
    updatedAt,
  };
}
