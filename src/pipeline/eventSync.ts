import { load } from "cheerio";
import {
  MapleEventItemSchema,
  isIsoDateOrDateTimeString,
  type MapleEventItem,
  type MapleEventStore,
} from "@/lib/eventSchema";
import { isAllowedNexonNoticeUrl } from "@/lib/schema";
import { fetchEventNoticeDetail, listEventNotices } from "./nexonApi";

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

interface TextSegment {
  text: string;
  start: number;
  end: number;
}

interface ParsedDateToken {
  iso: string;
  ms: number;
  end: number;
}

const DATE_TOKEN_RE =
  /(?:(?<y1>\d{4})\s*[년./-]\s*)?(?<m1>\d{1,2})\s*월\s*(?<d1>\d{1,2})\s*일?(?:\s*\([^)]*\))?|(?<y2>\d{4})\s*[./-]\s*(?<m2>\d{1,2})\s*[./-]\s*(?<d2>\d{1,2})(?:\s*\([^)]*\))?/g;

const TIME_TOKEN_RE =
  /^\s*(?:(오전|오후|AM|PM)\s*)?(\d{1,2})\s*(?::|시)\s*(\d{1,2})?\s*분?/i;

const EXCHANGE_CONTEXT_RE =
  /(보상\s*수령|수령\s*(?:가능\s*)?기간|수령\s*마감|교환\s*(?:가능\s*)?기간|교환\s*마감|교환\s*가능|코인\s*샵|코인샵|코인\s*상점|코인\s*교환|상점\s*이용|샵\s*이용|상품\s*교환|보상\s*교환|상점\s*운영|교환처|보상\s*지급|수령처)/;

const STRONG_DEADLINE_RE =
  /(수령\s*(?:가능\s*)?기간|교환\s*(?:가능\s*)?기간|수령\s*마감|교환\s*마감|상점\s*이용\s*기간|샵\s*이용\s*기간|이용\s*기간|마감|까지)/;

const REQUIREMENT_RE =
  /(참여\s*대상|참여\s*조건|참여\s*자격|필수|선행\s*퀘스트|사전\s*퀘스트|스토리\s*퀘스트|\d+\s*레벨|레벨\s*\d+|Lv\.?\s*\d+|레벨\s*이상|\d+\s*이상(?:인)?\s*(?:캐릭터|플레이어|유저)|캐릭터\s*제한)/i;

const HIGHLIGHT_SIGNAL_RE =
  /(보상|획득|참여|이벤트|미션|출석|코인|교환|상품|증정|지급|매일|주간|누적|퀘스트|혜택|스페셜|선물|경험치|메소|아이템|스탬프|완료)/;

const BOILERPLATE_RE =
  /(자세한\s*내용|공지사항|문의|copyright|https?:\/\/|이용약관|개인정보|서비스\s*이용|원활한\s*서비스|점검|유의사항\s*안내)/i;

/** Converts Nexon notice HTML into newline-separated plain text. */
export function htmlToPlainText(html: string): string {
  if (!html) return "";
  const $ = load(html);
  $("script, style, noscript").remove();
  $("br").replaceWith("\n");
  $("td, th").each((_, el) => {
    $(el).append(" ");
  });
  $(
    "p, div, li, tr, h1, h2, h3, h4, h5, h6, section, article, table, blockquote",
  ).each((_, el) => {
    $(el).append("\n");
  });
  return $.root()
    .text()
    .replace(/\u00a0/g, " ")
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

function splitSentences(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  const lineRe = /[^\r\n]+/g;
  let lineMatch: RegExpExecArray | null;
  while ((lineMatch = lineRe.exec(text)) !== null) {
    const lineStart = lineMatch.index;
    const line = lineMatch[0];
    let partStart = 0;
    const boundaryRe = /[.?!](?=\s|$)/g;
    let boundary: RegExpExecArray | null;
    while ((boundary = boundaryRe.exec(line)) !== null) {
      const raw = line.slice(partStart, boundary.index + 1);
      appendSegment(segments, raw, lineStart + partStart);
      partStart = boundary.index + 1;
    }
    appendSegment(segments, line.slice(partStart), lineStart + partStart);
  }
  return segments;
}

function appendSegment(
  segments: TextSegment[],
  raw: string,
  absoluteStart: number,
): void {
  const leading = raw.length - raw.trimStart().length;
  const trailing = raw.length - raw.trimEnd().length;
  const text = raw.trim();
  if (!text) return;
  segments.push({
    text,
    start: absoluteStart + leading,
    end: absoluteStart + raw.length - trailing,
  });
}

function isValidYmd(year: number, month: number, day: number): boolean {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function parseDateTokens(sentence: string, fallbackYear: number): ParsedDateToken[] {
  const tokens: ParsedDateToken[] = [];
  DATE_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DATE_TOKEN_RE.exec(sentence)) !== null) {
    const groups = match.groups ?? {};
    const year = Number(groups.y1 ?? groups.y2 ?? fallbackYear);
    const month = Number(groups.m1 ?? groups.m2);
    const day = Number(groups.d1 ?? groups.d2);
    if (!isValidYmd(year, month, day)) continue;

    const afterDate = sentence.slice(match.index + match[0].length);
    const timeMatch = TIME_TOKEN_RE.exec(afterDate);
    let hour: number | null = null;
    let minute = 0;
    if (timeMatch) {
      const meridiem = timeMatch[1]?.toLowerCase();
      hour = Number(timeMatch[2]);
      minute = Number(timeMatch[3] ?? 0);
      if (hour > 23 || minute > 59) {
        hour = null;
      } else if (meridiem === "오후" || meridiem === "pm") {
        if (hour < 12) hour += 12;
      } else if (meridiem === "오전" || meridiem === "am") {
        if (hour === 12) hour = 0;
      }
    }

    const datePart = `${year}-${pad2(month)}-${pad2(day)}`;
    const iso =
      hour === null
        ? datePart
        : `${datePart}T${pad2(hour)}:${pad2(minute)}:00+09:00`;
    const ms = hour === null
      ? Date.parse(`${datePart}T23:59:59.999+09:00`)
      : Date.parse(iso);
    if (!Number.isFinite(ms)) continue;

    tokens.push({
      iso,
      ms,
      end: match.index + match[0].length + (timeMatch ? timeMatch[0].length : 0),
    });
  }
  return tokens;
}

function clipEvidence(
  plainText: string,
  segment: TextSegment,
  dateEndOffset: number,
): string {
  const full = plainText.slice(segment.start, segment.end);
  if (full.length <= 400) return full;
  const relativeDateEnd = Math.max(0, dateEndOffset - segment.start);
  const start = Math.max(0, Math.min(relativeDateEnd - 350, full.length - 400));
  return full.slice(start, start + 400).trim();
}

/**
 * Finds a reward/coin/shop exchange or claim deadline in notice body text.
 * Returns the ISO KST deadline and the exact verbatim sentence backing it.
 */
export function extractExchangeDeadline(
  plainText: string,
  fallbackYear: number,
): { exchangeEnd: string | null; evidence: string | null } {
  const candidates: Array<{
    iso: string;
    ms: number;
    evidence: string;
    priority: number;
  }> = [];

  for (const segment of splitSentences(plainText)) {
    if (!EXCHANGE_CONTEXT_RE.test(segment.text)) continue;
    const dates = parseDateTokens(segment.text, fallbackYear);
    if (dates.length === 0) continue;
    const latest = dates.reduce((a, b) => (b.ms > a.ms ? b : a));
    const priority = STRONG_DEADLINE_RE.test(segment.text) ? 2 : 1;
    candidates.push({
      iso: latest.iso,
      ms: latest.ms,
      evidence: clipEvidence(plainText, segment, segment.start + latest.end),
      priority,
    });
  }

  if (candidates.length === 0) {
    return { exchangeEnd: null, evidence: null };
  }
  candidates.sort(
    (a, b) =>
      b.priority - a.priority ||
      b.ms - a.ms ||
      a.evidence.localeCompare(b.evidence),
  );
  return {
    exchangeEnd: candidates[0].iso,
    evidence: candidates[0].evidence,
  };
}

function cleanHighlightLine(raw: string, maxLength: number): string {
  return raw
    .replace(/^[\s•·▪◦\-–—*○●◇◆▶▷※]+/, "")
    .replace(/^\d{1,2}\s*[.)]\s*/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength)
    .trim();
}

/** Extracts explicit participation conditions and up to 3 reward/event bullets. */
export function extractEventHighlights(plainText: string): {
  summaryLines: string[];
  requirements: string[];
} {
  const cleaned = splitSentences(plainText)
    .map((segment) => ({
      text: cleanHighlightLine(segment.text, 240),
      raw: segment.text,
    }))
    .filter(
      ({ text }) =>
        text.length >= 8 &&
        !BOILERPLATE_RE.test(text) &&
        !/^\d{4}[.-]\d{1,2}[.-]\d{1,2}$/.test(text),
    );

  const requirements: string[] = [];
  const seenRequirements = new Set<string>();
  for (const { text } of cleaned) {
    if (!REQUIREMENT_RE.test(text)) continue;
    if (/보상|획득|지급|증정/.test(text) && !/참여\s*대상|참여\s*조건|참여\s*자격|필수|선행|사전/.test(text)) {
      continue;
    }
    const value = text.slice(0, 200).trim();
    if (seenRequirements.has(value)) continue;
    seenRequirements.add(value);
    requirements.push(value);
    if (requirements.length >= 5) break;
  }

  const summaryLines: string[] = [];
  const seenSummaries = new Set<string>();
  for (const { text } of cleaned) {
    if (!HIGHLIGHT_SIGNAL_RE.test(text)) continue;
    if (seenRequirements.has(text)) continue;
    if (seenSummaries.has(text)) continue;
    seenSummaries.add(text);
    summaryLines.push(text);
    if (summaryLines.length >= 3) break;
  }

  if (summaryLines.length < 3) {
    for (const { text } of cleaned) {
      if (seenSummaries.has(text) || seenRequirements.has(text)) continue;
      seenSummaries.add(text);
      summaryLines.push(text);
      if (summaryLines.length >= 3) break;
    }
  }

  return { summaryLines, requirements };
}

function normalizeDateField(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const normalized = trimmed
    .replace(/^(\d{4})\.(\d{1,2})\.(\d{1,2})$/, (_, y, m, d) =>
      `${y}-${pad2(Number(m))}-${pad2(Number(d))}`,
    )
    .replace(" ", "T");
  return isIsoDateOrDateTimeString(normalized) ? normalized : null;
}

function kstDatePart(value: string, fallback: string): string {
  const matched = value.match(/^(\d{4})[-.](\d{1,2})[-.](\d{1,2})/);
  if (matched) {
    return `${matched[1]}-${pad2(Number(matched[2]))}-${pad2(Number(matched[3]))}`;
  }
  const ms = Date.parse(value);
  if (Number.isFinite(ms)) {
    return new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 10);
  }
  const fallbackMatch = fallback.match(/^\d{4}-\d{2}-\d{2}/);
  return fallbackMatch ? fallbackMatch[0] : fallback.slice(0, 10);
}

/** Preserves archived/older noticeId records while refreshing fetched items. */
export function mergeEventStore(
  existing: MapleEventStore | null,
  fetchedItems: MapleEventItem[],
  nowIso?: string,
): MapleEventStore {
  const byId = new Map<number, MapleEventItem>();
  for (const item of existing?.events ?? []) {
    byId.set(item.noticeId, item);
  }
  for (const item of fetchedItems) {
    byId.set(item.noticeId, item);
  }
  return {
    updatedAt: nowIso ?? new Date().toISOString(),
    events: [...byId.values()],
  };
}

function buildEventItem(params: {
  noticeId: number;
  title: string;
  url: string;
  thumbnailUrl?: string;
  publishedAt: string;
  eventStart: string | null;
  eventEnd: string | null;
  contents: string;
  nowIso: string;
}): MapleEventItem | null {
  if (!isAllowedNexonNoticeUrl(params.url)) return null;
  const plainText = htmlToPlainText(params.contents);
  const fallbackYear = Number(params.publishedAt.slice(0, 4)) || new Date().getUTCFullYear();
  const { exchangeEnd, evidence } = extractExchangeDeadline(plainText, fallbackYear);
  const { summaryLines, requirements } = extractEventHighlights(plainText);
  const thumbnailUrl =
    params.thumbnailUrl && /^https:\/\//i.test(params.thumbnailUrl)
      ? params.thumbnailUrl
      : undefined;

  const parsed = MapleEventItemSchema.safeParse({
    noticeId: params.noticeId,
    title: params.title.slice(0, 300),
    url: params.url,
    thumbnailUrl,
    publishedAt: params.publishedAt,
    eventStart: params.eventStart,
    eventEnd: params.eventEnd,
    exchangeEnd,
    exchangeEvidence: evidence,
    summaryLines,
    requirements,
    archivedAt: null,
    updatedAt: params.nowIso,
  });
  if (!parsed.success) return null;
  return parsed.data;
}

export async function syncEventsFromApi(options: {
  existingStore: MapleEventStore | null;
  apiKey?: string;
  fetchImpl?: typeof fetch;
  nowIso?: string;
}): Promise<{ store: MapleEventStore; addedCount: number; updatedCount: number }> {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const notices = await listEventNotices(options.apiKey, options.fetchImpl);
  const previousById = new Map(
    (options.existingStore?.events ?? []).map((item) => [item.noticeId, item]),
  );
  const fetchedItems: MapleEventItem[] = [];

  for (const notice of notices) {
    try {
      const detail = await fetchEventNoticeDetail(
        notice.notice_id,
        options.apiKey,
        options.fetchImpl,
      );
      const publishedAt = kstDatePart(
        notice.date || detail.date,
        new Date(Date.parse(nowIso) + KST_OFFSET_MS).toISOString().slice(0, 10),
      );
      const item = buildEventItem({
        noticeId: notice.notice_id,
        title: detail.title || notice.title,
        url: detail.url || notice.url,
        thumbnailUrl: notice.thumbnail_url,
        publishedAt,
        eventStart: normalizeDateField(
          notice.date_event_start ?? detail.date_event_start,
        ),
        eventEnd: normalizeDateField(
          notice.date_event_end ?? detail.date_event_end,
        ),
        contents: detail.contents,
        nowIso,
      });
      if (item) fetchedItems.push(item);
    } catch (err) {
      console.warn(
        `[eventSync] 이벤트 상세 조회 실패 (notice_id=${notice.notice_id}):`,
        err,
      );
    }
  }

  const addedCount = fetchedItems.filter(
    (item) => !previousById.has(item.noticeId),
  ).length;
  const updatedCount = fetchedItems.filter((item) => {
    const previous = previousById.get(item.noticeId);
    return previous !== undefined && JSON.stringify(previous) !== JSON.stringify(item);
  }).length;

  return {
    store: mergeEventStore(options.existingStore, fetchedItems, nowIso),
    addedCount,
    updatedCount,
  };
}
