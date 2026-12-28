import { parseKstDeadlineMs } from "@/lib/eventUtils";

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const WEEKLY_CYCLE_LABELS = ["목", "금", "토", "일", "월", "화", "수"] as const;
export const SUNDAY_WEEK_LABELS = ["월", "화", "수", "목", "금", "토", "일"] as const;

export interface MapleClockSnapshot {
  nowMs: number;
  dailyResetRemainingMs: number;
  dailyResetLabel: string;
  weeklyResetRemainingMs: number;
  weeklyResetLabel: string;
  isWeeklyResetSoon: boolean;
  isSundayKst: boolean;
  sundayRemainingMs: number;
  sundayStatusLabel: string;
  kstDayOfWeek: number;
  dailyProgressPct: number;
  weeklyProgressPct: number;
  weeklyDayIndex: number;
  sundayWeekDayIndex: number;
  sundayProgressPct: number;
  dailyResetPreciseLabel: string;
  weeklyResetPreciseLabel: string;
}

export interface EventTimelineProgress {
  percent: number | null;
  eventPortionPct: number;
  hasExchangeExtension: boolean;
  phase: "active" | "urgent" | "exchange_only" | "ended";
  periodShortLabel: string;
  exchangeShortLabel: string | null;
}

/** Formats a remaining-ms duration into a compact Korean countdown label. */
export function formatCountdownKorean(remainingMs: number): string {
  const safeMs = Number.isFinite(remainingMs) ? remainingMs : 0;
  const totalMinutes = Math.max(0, Math.floor(safeMs / 60_000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;

  if (days >= 1) {
    return `${days}일 ${hours}시간`;
  }
  if (hours >= 1) {
    return `${hours}시간 ${minutes}분`;
  }
  return `${minutes}분`;
}

/** Formats a remaining-ms duration into a seconds-precise Korean countdown label. */
export function formatCountdownPrecise(remainingMs: number): string {
  const safeMs = Number.isFinite(remainingMs) ? Math.max(0, remainingMs) : 0;
  const totalSeconds = Math.floor(safeMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (days >= 1) {
    return `${days}일 ${hours}시간 ${String(minutes).padStart(2, "0")}분`;
  }
  if (hours >= 1) {
    return `${hours}시간 ${String(minutes).padStart(2, "0")}분 ${String(seconds).padStart(2, "0")}초`;
  }
  if (minutes >= 1) {
    return `${minutes}분 ${String(seconds).padStart(2, "0")}초`;
  }
  return `${seconds}초`;
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}

/** Computes KST-aware reset clocks and Sunday event status for the homepage hub. */
export function computeMapleClockSnapshot(nowMs: number): MapleClockSnapshot {
  const kstMs = nowMs + KST_OFFSET_MS;
  const kstDate = new Date(kstMs);
  const kstDayOfWeek = kstDate.getUTCDay();

  const msIntoKstDay = ((kstMs % DAY_MS) + DAY_MS) % DAY_MS;
  const dailyResetRemainingMs = DAY_MS - msIntoKstDay;

  let daysUntilThu = (4 - kstDayOfWeek + 7) % 7;
  if (daysUntilThu === 0) daysUntilThu = 7;
  const weeklyResetRemainingMs =
    (daysUntilThu - 1) * DAY_MS + dailyResetRemainingMs;

  const isWeeklyResetSoon = weeklyResetRemainingMs <= DAY_MS;
  const isSundayKst = kstDayOfWeek === 0;

  let sundayRemainingMs: number;
  if (isSundayKst) {
    sundayRemainingMs = dailyResetRemainingMs;
  } else {
    const daysUntilSun = (7 - kstDayOfWeek) % 7;
    sundayRemainingMs = (daysUntilSun - 1) * DAY_MS + dailyResetRemainingMs;
  }

  let sundayStatusLabel: string;
  if (isSundayKst) {
    sundayStatusLabel = "오늘 진행 중 (23:59 마감)";
  } else if (kstDayOfWeek === 5 || kstDayOfWeek === 6) {
    sundayStatusLabel = "이번 주 일요일 예정";
  } else {
    sundayStatusLabel = `일요일까지 D-${7 - kstDayOfWeek}`;
  }

  const dailyProgressPct = clampPercent((msIntoKstDay / DAY_MS) * 100);
  const weeklyProgressPct = clampPercent(
    ((7 * DAY_MS - weeklyResetRemainingMs) / (7 * DAY_MS)) * 100,
  );
  const weeklyDayIndex = (kstDayOfWeek - 4 + 7) % 7;
  const sundayWeekDayIndex = (kstDayOfWeek + 6) % 7;
  const sundayProgressPct = clampPercent(
    ((sundayWeekDayIndex * DAY_MS + msIntoKstDay) / (7 * DAY_MS)) * 100,
  );

  return {
    nowMs,
    dailyResetRemainingMs,
    dailyResetLabel: formatCountdownKorean(dailyResetRemainingMs),
    weeklyResetRemainingMs,
    weeklyResetLabel: formatCountdownKorean(weeklyResetRemainingMs),
    isWeeklyResetSoon,
    isSundayKst,
    sundayRemainingMs,
    sundayStatusLabel,
    kstDayOfWeek,
    dailyProgressPct,
    weeklyProgressPct,
    weeklyDayIndex,
    sundayWeekDayIndex,
    sundayProgressPct,
    dailyResetPreciseLabel: formatCountdownPrecise(dailyResetRemainingMs),
    weeklyResetPreciseLabel: formatCountdownPrecise(weeklyResetRemainingMs),
  };
}

function formatShortKstDate(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(trimmed);
  if (!match) return trimmed;
  const month = match[2]!.padStart(2, "0");
  const day = match[3]!.padStart(2, "0");
  return `${month}.${day}`;
}

function kstDayNumber(ms: number): number {
  return Math.floor((ms + KST_OFFSET_MS) / DAY_MS);
}

/** Computes timeline progress, phase, and short period labels for an event. */
export function computeEventTimelineProgress(
  event: {
    eventStart: string | null;
    eventEnd: string | null;
    exchangeEnd: string | null;
  },
  nowMs: number,
): EventTimelineProgress {
  const startMs = parseKstDeadlineMs(event.eventStart, "start");
  const endMs = parseKstDeadlineMs(event.eventEnd, "end");
  const exchangeMs = parseKstDeadlineMs(event.exchangeEnd, "end");

  let phase: EventTimelineProgress["phase"];
  if (endMs !== null && nowMs > endMs) {
    if (exchangeMs !== null && nowMs <= exchangeMs) {
      phase = "exchange_only";
    } else {
      phase = "ended";
    }
  } else {
    const daysLeft =
      endMs === null ? null : kstDayNumber(endMs) - kstDayNumber(nowMs);
    phase = daysLeft !== null && daysLeft <= 3 ? "urgent" : "active";
  }

  const hasExchangeExtension =
    endMs !== null && exchangeMs !== null && exchangeMs > endMs;
  const finalEndMs =
    hasExchangeExtension && exchangeMs !== null ? exchangeMs : endMs;

  let percent: number | null = null;
  let eventPortionPct = 100;

  if (startMs !== null && finalEndMs !== null && finalEndMs > startMs) {
    percent = Math.min(
      100,
      Math.max(
        0,
        Math.round(((nowMs - startMs) / (finalEndMs - startMs)) * 100),
      ),
    );
    eventPortionPct =
      hasExchangeExtension && endMs !== null
        ? Math.min(
            100,
            Math.max(
              5,
              Math.round(((endMs - startMs) / (finalEndMs - startMs)) * 100),
            ),
          )
        : 100;
  }

  const startShort = formatShortKstDate(event.eventStart);
  const endShort = formatShortKstDate(event.eventEnd);

  let periodShortLabel: string;
  if (startShort && endShort) {
    periodShortLabel = `${startShort} ~ ${endShort}`;
  } else if (endShort) {
    periodShortLabel = `~ ${endShort}`;
  } else if (startShort) {
    periodShortLabel = `${startShort} ~`;
  } else {
    periodShortLabel = "기간 미안내";
  }

  const exchangeShortLabel =
    hasExchangeExtension && event.exchangeEnd
      ? `교환 ~${formatShortKstDate(event.exchangeEnd)}`
      : null;

  return {
    percent,
    eventPortionPct,
    hasExchangeExtension,
    phase,
    periodShortLabel,
    exchangeShortLabel,
  };
}

/** Finds the first Sunday Maple event that has not ended yet. */
export function findSundayMapleEvent<
  T extends {
    title: string;
    eventEnd: string | null;
    exchangeEnd: string | null;
  },
>(events: readonly T[], nowMs: number): T | null {
  for (const event of events) {
    if (!/썬데이|sunday/i.test(event.title)) continue;
    const endMs = parseKstDeadlineMs(event.eventEnd, "end");
    const exchangeMs = parseKstDeadlineMs(event.exchangeEnd, "end");
    const isEnded =
      endMs !== null && nowMs > endMs && (exchangeMs === null || nowMs > exchangeMs);
    if (!isEnded) return event;
  }
  return null;
}
