import type { MapleEventItem } from "@/lib/eventSchema";
import { computeEventStatusAndDday } from "@/lib/eventUtils";
import {
  formatSundayDateTitle,
  getSundayBadgeState,
  isSundayMapleEvent,
} from "@/lib/sundayMaple";
import type { PushTopic } from "@/lib/webPush";

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export interface DispatchPayload {
  eventKey: string;
  topic: PushTopic;
  title: string;
  body: string;
  url: string;
  tag?: string;
  ignoreQuietHours?: boolean;
}

export interface MinorPatchNotice {
  noticeId: number;
  title: string;
  publishedAt: string;
  url?: string;
}

export type PrecheckWorkflowName =
  | "sync-events.yml"
  | "sync-live.yml"
  | "sync-test.yml";

export type ScheduledWorkflowName =
  | "sync-live.yml"
  | "sync-test.yml"
  | "sync-events.yml"
  | "sync-job-stats.yml";

export interface ScheduledTaskPlan {
  runPushDispatch: boolean;
  workflows: ScheduledWorkflowName[];
  precheckWorkflows: PrecheckWorkflowName[];
}

function formatKstDate(nowMs: number): string {
  const kst = new Date(nowMs + KST_OFFSET_MS);
  const y = kst.getUTCFullYear();
  const m = String(kst.getUTCMonth() + 1).padStart(2, "0");
  const d = String(kst.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function truncateText(value: string, maxLen: number): string {
  if (value.length <= maxLen) return value;
  return `${value.slice(0, maxLen - 1)}…`;
}

export function buildMinorPatchAlert(
  notice: MinorPatchNotice,
): DispatchPayload {
  return {
    eventKey: `minor_patch:${notice.noticeId}`,
    topic: "minor_patch",
    title: truncateText(`[마이너 패치] ${notice.title}`, 120),
    body: truncateText(
      `새로운 마이너 패치가 등록되었습니다. ${notice.title} (${notice.publishedAt})`,
      400,
    ),
    url: "/patches/",
    tag: `minor-patch-${notice.noticeId}`,
  };
}

const DEFAULT_SUNDAY_NOTICE_BODY =
  "이번 주 썬데이 메이플 혜택이 공개되었습니다.";
const DEFAULT_SUNDAY_REMINDER_BODY =
  "오늘 자정 전 썬데이 메이플 혜택을 놓치지 말고 챙기세요.";

function buildSundayNoticeHighlights(event: MapleEventItem): string | null {
  const summary = event.summaryLines[0]?.trim() ?? "";
  const rewards: string[] = [];
  for (const item of event.specRewards ?? []) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    rewards.push(trimmed);
    if (rewards.length >= 2) break;
  }
  const parts: string[] = [];
  if (summary) parts.push(summary);
  if (rewards.length > 0) parts.push(`주요 보상: ${rewards.join(", ")}`);
  return parts.length > 0 ? parts.join(" ") : null;
}

/**
 * Evaluates scheduled notifications from events.json + KST weekly reset / Sunday Maple clocks.
 * Zero Node.js dependencies — safe for Cloudflare Workers runtime.
 */
export function evaluateScheduledAlerts(
  events: readonly MapleEventItem[],
  nowMs: number = Date.now(),
): DispatchPayload[] {
  const alerts: DispatchPayload[] = [];
  const kstDate = new Date(nowMs + KST_OFFSET_MS);
  const kstDayOfWeek = kstDate.getUTCDay(); // 0=Sun, 3=Wed
  const kstHour = kstDate.getUTCHours();
  const kstDateStr = formatKstDate(nowMs);

  for (const event of events) {
    const info = computeEventStatusAndDday(event, nowMs);
    const boardPrefix = event.sourceBoard === "cashshop" ? "cashshop:" : "";

    if (
      info.status === "active" &&
      event.eventEnd &&
      (info.eventDaysLeft === 3 || info.eventDaysLeft === 1)
    ) {
      const dLabel = `D-${info.eventDaysLeft}`;
      alerts.push({
        eventKey: `event_end_d${info.eventDaysLeft}:${boardPrefix}${event.noticeId}:${event.eventEnd}`,
        topic: "event_end_d1",
        title: truncateText(`[이벤트 마감 ${dLabel}] ${event.title}`, 120),
        body: truncateText(
          `${event.title} 이벤트 종료까지 ${info.eventDaysLeft}일 남았습니다. 마감 전 보상을 확인하세요.`,
          400,
        ),
        url: "/events/",
        tag: `event-end-${event.noticeId}-d${info.eventDaysLeft}`,
      });
    }

    if (
      (info.status === "active" || info.status === "exchange_only") &&
      event.exchangeEnd &&
      info.exchangeDaysLeft === 1
    ) {
      alerts.push({
        eventKey: `reward_exchange_d1:${boardPrefix}${event.noticeId}:${event.exchangeEnd}`,
        topic: "reward_exchange_d1",
        title: truncateText(`[보상 수령 D-1] ${event.title}`, 120),
        body: truncateText(
          `${event.title} 보상 교환·수령 마감까지 1일 남았습니다. 코인샵과 수령 내역을 잊지 말고 확인하세요.`,
          400,
        ),
        url: "/events/",
        tag: `reward-exchange-${event.noticeId}-d1`,
      });
    }
  }

  const activeSundayNotices = events.filter(
    (event) =>
      isSundayMapleEvent(event) &&
      getSundayBadgeState(event, nowMs) !== "ended",
  );

  for (const event of activeSundayNotices) {
    const detail = buildSundayNoticeHighlights(event);
    alerts.push({
      eventKey: `sunday_maple_notice:${event.noticeId}:${event.contentHash ?? event.publishedAt}`,
      topic: "sunday_maple",
      title: truncateText(
        formatSundayDateTitle(event.eventStart, event.title),
        120,
      ),
      body: truncateText(detail ?? DEFAULT_SUNDAY_NOTICE_BODY, 400),
      url: `/sunday/${event.noticeId}`,
      tag: `sunday-maple-notice-${event.noticeId}`,
    });
  }

  // Weekly reset reminder: Wednesday 21:00 KST (21:00–21:59 window, deduplicated by eventKey)
  if (kstDayOfWeek === 3 && kstHour === 21) {
    alerts.push({
      eventKey: `weekly_reset:${kstDateStr}`,
      topic: "weekly_reset",
      title: "주간 보스·퀘스트 초기화 3시간 전",
      body: "수요일 자정(목요일 00:00) 주간 초기화 전 주간 보스 결정석, 길드 콘텐츠, 코인샵 구매를 확인하세요.",
      url: "/",
      tag: `weekly-reset-${kstDateStr}`,
    });
  }

  // Sunday Maple reminder: Sunday 19:00 KST (19:00–19:59 window, deduplicated by eventKey)
  if (kstDayOfWeek === 0 && kstHour === 19) {
    const todaySundayNotice =
      activeSundayNotices.find(
        (event) => getSundayBadgeState(event, nowMs) === "ongoing",
      ) ?? null;
    const todaySundayDetail = todaySundayNotice
      ? buildSundayNoticeHighlights(todaySundayNotice)
      : null;
    const body = todaySundayDetail
      ? truncateText(`${DEFAULT_SUNDAY_REMINDER_BODY} ${todaySundayDetail}`, 400)
      : DEFAULT_SUNDAY_REMINDER_BODY;
    alerts.push({
      eventKey: `sunday_maple:${kstDateStr}`,
      topic: "sunday_maple",
      title: "썬데이 메이플 혜택 마감 5시간 전",
      body,
      url: "/sunday",
      tag: `sunday-maple-${kstDateStr}`,
    });
  }

  return alerts;
}

/**
 * Resolves which direct Worker push task, lightweight precheck probes, and
 * unconditional GitHub Actions workflow dispatches should run for a given
 * single Cloudflare Cron tick (`"* * * * *"`).
 */
export function resolveScheduledTasks(
  scheduledTimeMs: number,
): ScheduledTaskPlan {
  const d = new Date(scheduledTimeMs);
  const day = d.getUTCDay(); // 0=Sun, 1=Mon
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();

  // Daily 21:00 KST (UTC 12:00) + Sunday 19:00 KST (UTC Sun 10:00)
  const runPushDispatch =
    minute === 0 && (hour === 12 || (day === 0 && hour === 10));

  const workflows: ScheduledWorkflowName[] = [];
  // Weekly Tuesday 03:00 KST (Monday 18:00 UTC)
  if (minute === 0 && day === 1 && hour === 18) {
    workflows.push("sync-job-stats.yml");
  }

  // Open API sources checked every minute; testworld HTML checked every 15 minutes
  const precheckWorkflows: PrecheckWorkflowName[] = [
    "sync-events.yml",
    "sync-live.yml",
  ];
  if (minute % 15 === 0) {
    precheckWorkflows.push("sync-test.yml");
  }

  return { runPushDispatch, workflows, precheckWorkflows };
}
