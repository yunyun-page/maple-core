import type { MapleEventItem, MapleEventStatus } from "./eventSchema";

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface EventStatusInfo {
  status: MapleEventStatus;
  eventDaysLeft: number | null;
  exchangeDaysLeft: number | null;
  urgentDaysLeft: number | null;
  deadlineLabel: string;
}

/** Parses an ISO date/datetime as a KST instant; date-only fields end at 23:59:59.999 KST. */
export function parseKstDeadlineMs(
  value: string | null | undefined,
  boundary: "start" | "end" = "end",
): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(trimmed);
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed);
  const normalized = trimmed.replace(" ", "T");
  const parseTarget = dateOnly
    ? `${normalized}T${boundary === "start" ? "00:00:00.000" : "23:59:59.999"}+09:00`
    : hasTimezone
      ? normalized
      : `${normalized}+09:00`;
  const ms = Date.parse(parseTarget);
  return Number.isFinite(ms) ? ms : null;
}

function kstDayNumber(ms: number): number {
  return Math.floor((ms + KST_OFFSET_MS) / DAY_MS);
}

function calendarDaysUntil(deadlineMs: number, nowMs: number): number {
  return kstDayNumber(deadlineMs) - kstDayNumber(nowMs);
}

/** KST-aware status and D-day calculation shared by UI and sorting. */
export function computeEventStatusAndDday(
  event: MapleEventItem,
  nowMs: number = Date.now(),
): EventStatusInfo {
  const eventEndMs = parseKstDeadlineMs(event.eventEnd, "end");
  const exchangeEndMs = parseKstDeadlineMs(event.exchangeEnd, "end");
  const eventDaysLeft =
    eventEndMs === null ? null : calendarDaysUntil(eventEndMs, nowMs);
  const exchangeDaysLeft =
    exchangeEndMs === null ? null : calendarDaysUntil(exchangeEndMs, nowMs);

  let status: MapleEventStatus;
  if (eventEndMs === null || nowMs <= eventEndMs) {
    status = "active";
  } else if (exchangeEndMs !== null && nowMs <= exchangeEndMs) {
    status = "exchange_only";
  } else {
    status = "ended";
  }

  const urgentDaysLeft =
    status === "exchange_only"
      ? (exchangeDaysLeft ?? 0)
      : status === "active"
        ? eventDaysLeft
        : null;

  let deadlineLabel: string;
  if (status === "ended") {
    deadlineLabel = "종료";
  } else if (status === "exchange_only") {
    const days = urgentDaysLeft ?? 0;
    deadlineLabel = days <= 0 ? "보상 수령 D-DAY" : `보상 수령 D-${days}`;
  } else {
    deadlineLabel =
      eventDaysLeft === null
        ? "진행 중"
        : eventDaysLeft <= 0
          ? "D-DAY"
          : `D-${eventDaysLeft}`;
  }

  return {
    status,
    eventDaysLeft,
    exchangeDaysLeft,
    urgentDaysLeft,
    deadlineLabel,
  };
}

const STATUS_RANK: Record<MapleEventStatus, number> = {
  exchange_only: 0,
  active: 1,
  ended: 2,
};

function compareAscendingEnd(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

/** Returns a new array ordered by deadline urgency (does not mutate input). */
export function sortEventsByUrgency(
  events: readonly MapleEventItem[],
  nowMs: number = Date.now(),
): MapleEventItem[] {
  const decorated = events.map((event) => ({
    event,
    info: computeEventStatusAndDday(event, nowMs),
    eventEndMs: parseKstDeadlineMs(event.eventEnd, "end"),
    exchangeEndMs: parseKstDeadlineMs(event.exchangeEnd, "end"),
  }));

  decorated.sort((a, b) => {
    const rankDiff = STATUS_RANK[a.info.status] - STATUS_RANK[b.info.status];
    if (rankDiff !== 0) return rankDiff;

    if (a.info.status === "exchange_only") {
      return (
        compareAscendingEnd(a.exchangeEndMs, b.exchangeEndMs) ||
        compareAscendingEnd(a.eventEndMs, b.eventEndMs) ||
        b.event.noticeId - a.event.noticeId
      );
    }
    if (a.info.status === "active") {
      return (
        compareAscendingEnd(a.eventEndMs, b.eventEndMs) ||
        b.event.noticeId - a.event.noticeId
      );
    }
    return (
      compareAscendingEnd(b.eventEndMs, a.eventEndMs) ||
      b.event.noticeId - a.event.noticeId
    );
  });

  return decorated.map((entry) => entry.event);
}
