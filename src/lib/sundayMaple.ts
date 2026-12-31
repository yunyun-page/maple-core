import {
  compileSearchQuery,
  createTextSearchFields,
  scoreSearchFields,
} from "@/algorithms/search";
import type { MapleEventItem } from "./eventSchema";
import { isHttpsUrl } from "./eventSchema";
import { parseKstDeadlineMs } from "@/lib/eventUtils";

export type SundayBadgeState = "upcoming" | "ongoing" | "ended";

export const SUNDAY_BADGE_LABEL: Record<SundayBadgeState, string> = {
  upcoming: "예정",
  ongoing: "진행 중",
  ended: "종료됨",
};

export const SUNDAY_SITE_ORIGIN = "https://maplecore.yunyun.page";

export interface PartitionedSundayEvents {
  featured: MapleEventItem | null;
  /** 다른 진행 중·예정 공지. featured와 중복되지 않습니다. */
  others: MapleEventItem[];
  archived: MapleEventItem[];
  all: MapleEventItem[];
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"] as const;
const SUNDAY_TITLE_RE = /썬데이|일요일|sunday/i;

interface KstCalendarDate {
  year: number;
  month: number;
  day: number;
  weekday: string;
}

function parseKstCalendarDate(
  value: string | null | undefined,
): KstCalendarDate | null {
  if (!value) return null;
  const matched = /^(\d{4})-(\d{2})-(\d{2})(?:$|[Tt\s])/.exec(value.trim());
  if (!matched) return null;
  const year = Number(matched[1]);
  const month = Number(matched[2]);
  const day = Number(matched[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return {
    year,
    month,
    day,
    weekday: WEEKDAYS[date.getUTCDay()]!,
  };
}

function formatShortDate(date: KstCalendarDate): string {
  return `${date.month}.${date.day} (${date.weekday})`;
}

function isNonEmptyHttpsUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return trimmed.length > 0 && /^https:\/\//i.test(trimmed) && isHttpsUrl(trimmed);
}

export function isSundayMapleEvent(
  event: Pick<MapleEventItem, "title" | "sourceBoard" | "eventCategory">,
): boolean {
  if (event.eventCategory === "cashshop" || event.sourceBoard === "cashshop") {
    return false;
  }
  return SUNDAY_TITLE_RE.test(event.title);
}

export function getSundayBadgeState(
  event: Pick<MapleEventItem, "eventStart" | "eventEnd" | "exchangeEnd">,
  nowMs: number,
  archived: boolean = false,
): SundayBadgeState {
  if (archived) return "ended";
  const startMs = parseKstDeadlineMs(event.eventStart, "start");
  const endMs = parseKstDeadlineMs(event.eventEnd, "end");
  if (startMs !== null && nowMs < startMs) return "upcoming";
  if (endMs !== null && nowMs > endMs) return "ended";
  return "ongoing";
}

export function formatSundayDateTitle(
  eventStart: string | null | undefined,
  fallbackTitle?: string,
): string {
  const date = parseKstCalendarDate(eventStart);
  if (!date) return fallbackTitle?.trim() || "썬데이 메이플";
  return `${date.month}월 ${date.day}일(${date.weekday}) 썬데이 메이플`;
}

export function formatSundayShortPeriod(
  eventStart: string | null | undefined,
  eventEnd: string | null | undefined,
): string {
  const start = parseKstCalendarDate(eventStart);
  const end = parseKstCalendarDate(eventEnd);
  if (!start && !end) return "기간 미안내";
  if (start && end) {
    const startLabel = formatShortDate(start);
    const endLabel = formatShortDate(end);
    return startLabel === endLabel ? startLabel : `${startLabel} ~ ${endLabel}`;
  }
  if (start) return `${formatShortDate(start)} ~`;
  return `~ ${formatShortDate(end!)}`;
}

export function getSundayPosterImages(
  event: Pick<MapleEventItem, "posterImages" | "thumbnailUrl">,
): string[] {
  const posters: string[] = [];
  const seen = new Set<string>();
  for (const candidate of event.posterImages ?? []) {
    if (!isNonEmptyHttpsUrl(candidate)) continue;
    const value = candidate.trim();
    if (seen.has(value)) continue;
    seen.add(value);
    posters.push(value);
  }
  if (posters.length > 0) return posters;
  if (isNonEmptyHttpsUrl(event.thumbnailUrl)) {
    return [event.thumbnailUrl.trim()];
  }
  return [];
}

export function buildSundayShareUrl(
  noticeId: number,
  options: { archived?: boolean; origin?: string } = {},
): string {
  const origin = (options.origin ?? SUNDAY_SITE_ORIGIN).replace(/\/+$/, "");
  if (options.archived) return `${origin}/sunday/${noticeId}`;
  return `${origin}/sunday?notice=${noticeId}`;
}

export function buildSundayShareText(
  event: MapleEventItem,
  options: { archived?: boolean; origin?: string } = {},
): string {
  const lines: string[] = [];
  lines.push(
    `${formatSundayDateTitle(event.eventStart, event.title)} - 메이플 코어`,
  );

  const summary = event.summaryLines[0]?.trim();
  lines.push(
    summary ||
      `${formatSundayShortPeriod(event.eventStart, event.eventEnd)} 진행하는 ${event.title} 혜택을 확인하세요.`,
  );

  const highlightSource =
    event.specRewards && event.specRewards.length > 0
      ? event.specRewards
      : (event.tasks ?? []);
  let bulletCount = 0;
  for (const item of highlightSource) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    lines.push(`• ${trimmed}`);
    bulletCount += 1;
    if (bulletCount >= 5) break;
  }

  lines.push("");
  lines.push(buildSundayShareUrl(event.noticeId, options));
  return lines.join("\n");
}

export function partitionSundayEvents(
  events: readonly MapleEventItem[],
  nowMs: number,
): PartitionedSundayEvents {
  const all = events
    .filter((event) => isSundayMapleEvent(event))
    .map((event) => event)
    .sort((a, b) => {
      const aStart =
        parseKstDeadlineMs(a.eventStart, "start") ??
        parseKstDeadlineMs(a.publishedAt, "start") ??
        0;
      const bStart =
        parseKstDeadlineMs(b.eventStart, "start") ??
        parseKstDeadlineMs(b.publishedAt, "start") ??
        0;
      return bStart - aStart || b.noticeId - a.noticeId;
    });

  const featured =
    all.find((event) => getSundayBadgeState(event, nowMs) !== "ended") ?? null;
  const others = all.filter(
    (event) =>
      event !== featured && getSundayBadgeState(event, nowMs) !== "ended",
  );
  const archived = all.filter(
    (event) =>
      event !== featured && getSundayBadgeState(event, nowMs) === "ended",
  );

  return { featured, others, archived, all };
}

export function filterSundayArchive(
  events: readonly MapleEventItem[],
  query: string,
): MapleEventItem[] {
  const compiledQuery = compileSearchQuery(query);
  if (compiledQuery.primary.length === 0) return [...events];
  return events.filter((event) => {
    const fields = createTextSearchFields([
      {
        weight: 100,
        highPrecision: true,
        texts: [event.title, event.publishedAt, event.eventStart ?? ""],
      },
      {
        weight: 35,
        texts: [
          ...event.summaryLines,
          ...(event.tasks ?? []),
          ...(event.specRewards ?? []),
          ...(event.cosmeticRewards ?? []),
          ...event.requirements,
        ],
      },
    ]);
    return scoreSearchFields(fields, compiledQuery) > 0;
  });
}
