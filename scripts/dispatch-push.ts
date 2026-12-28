import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MapleEventStoreSchema, type MapleEventItem } from "@/lib/eventSchema";
import { computeEventStatusAndDday } from "@/lib/eventUtils";
import {
  formatSundayDateTitle,
  getSundayBadgeState,
  isSundayMapleEvent,
} from "@/lib/sundayMaple";
import { PushTopicSchema, type PushTopic } from "@/lib/webPush";

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DEFAULT_BASE_URL = "https://maplepatch.yunyun.page";
const MAX_DISPATCH_PAGES = 200;
const DEFAULT_PAGE_LIMIT = 30;

export interface DispatchPayload {
  eventKey: string;
  topic: PushTopic;
  title: string;
  body: string;
  url: string;
  tag?: string;
  ignoreQuietHours?: boolean;
}

export interface ParsedDispatchCliArgs {
  dryRun: boolean;
  baseUrl: string;
  eventsFile: string;
  nowMs: number;
  explicit: DispatchPayload | null;
}

export interface DispatchPageResponse {
  sent: number;
  skipped: number;
  removed: number;
  failed: number;
  nextCursor: string | null;
  done: boolean;
}

export interface DispatchAggregateResult {
  eventKey: string;
  topic: PushTopic;
  pages: number;
  sent: number;
  skipped: number;
  removed: number;
  failed: number;
  truncated: boolean;
}

function getFlagValue(argv: string[], flag: string): string | undefined {
  const exactPrefix = `${flag}=`;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === flag) {
      return argv[i + 1];
    }
    if (token.startsWith(exactPrefix)) {
      return token.slice(exactPrefix.length);
    }
  }
  return undefined;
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

export function parseDispatchArgs(
  argv: string[],
  env: Record<string, string | undefined> = process.env,
): ParsedDispatchCliArgs {
  const dryRun = argv.includes("--dry-run");
  const ignoreQuietHours = argv.includes("--ignore-quiet-hours");

  const baseUrlRaw =
    getFlagValue(argv, "--base-url") ??
    env.PUSH_DISPATCH_BASE_URL ??
    env.SITE_BASE_URL ??
    DEFAULT_BASE_URL;
  const baseUrl = baseUrlRaw.replace(/\/+$/, "");

  const eventsFile =
    getFlagValue(argv, "--events-file") ??
    path.resolve(process.cwd(), "data/events/events.json");

  const nowFlag = getFlagValue(argv, "--now");
  const nowMs = nowFlag ? Date.parse(nowFlag) : Date.now();
  if (!Number.isFinite(nowMs)) {
    throw new Error(`Invalid --now timestamp: ${nowFlag}`);
  }

  const topicRaw = getFlagValue(argv, "--topic");
  const eventKey = getFlagValue(argv, "--event-key");
  const title = getFlagValue(argv, "--title");
  const body = getFlagValue(argv, "--body");
  const url = getFlagValue(argv, "--url") ?? "/";
  const tag = getFlagValue(argv, "--tag");

  const hasAnyExplicit = Boolean(topicRaw || eventKey || title || body);
  let explicit: DispatchPayload | null = null;

  if (hasAnyExplicit) {
    if (!topicRaw || !eventKey || !title || !body) {
      throw new Error(
        "Explicit dispatch requires --topic, --event-key, --title, and --body",
      );
    }
    const topic = PushTopicSchema.parse(topicRaw);
    explicit = {
      topic,
      eventKey,
      title,
      body,
      url,
      ...(tag ? { tag } : {}),
      ...(ignoreQuietHours ? { ignoreQuietHours: true } : {}),
    };
  }

  return {
    dryRun,
    baseUrl,
    eventsFile,
    nowMs,
    explicit,
  };
}

/**
 * Evaluates scheduled notifications from events.json + KST weekly reset / Sunday Maple clocks.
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

    if (
      info.status === "active" &&
      event.eventEnd &&
      (info.eventDaysLeft === 3 || info.eventDaysLeft === 1)
    ) {
      const dLabel = `D-${info.eventDaysLeft}`;
      alerts.push({
        eventKey: `event_end_d${info.eventDaysLeft}:${event.noticeId}:${event.eventEnd}`,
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
        eventKey: `reward_exchange_d1:${event.noticeId}:${event.exchangeEnd}`,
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

async function readEventsFile(filePath: string): Promise<MapleEventItem[]> {
  let raw: string;
  try {
    raw = await readFile(filePath, "utf-8");
  } catch (err) {
    if ((err as { code?: unknown }).code === "ENOENT") {
      return [];
    }
    throw err;
  }
  const store = MapleEventStoreSchema.parse(JSON.parse(raw));
  return store.events;
}

export async function dispatchNotificationPaginated(options: {
  baseUrl: string;
  secret: string;
  payload: DispatchPayload;
  limit?: number;
  maxPages?: number;
  fetchImpl?: typeof fetch;
}): Promise<DispatchAggregateResult> {
  const endpoint = `${options.baseUrl.replace(/\/+$/, "")}/api/internal/push-dispatch`;
  const limit = Math.min(options.limit ?? DEFAULT_PAGE_LIMIT, 30);
  const maxPages = options.maxPages ?? MAX_DISPATCH_PAGES;
  const doFetch = options.fetchImpl ?? fetch;

  let cursor: string | undefined;
  let pages = 0;
  let sent = 0;
  let skipped = 0;
  let removed = 0;
  let failed = 0;
  let done = false;

  while (!done && pages < maxPages) {
    pages += 1;
    const response = await doFetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${options.secret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        eventKey: options.payload.eventKey,
        topic: options.payload.topic,
        title: options.payload.title,
        body: options.payload.body,
        url: options.payload.url,
        ...(options.payload.tag ? { tag: options.payload.tag } : {}),
        ...(options.payload.ignoreQuietHours ? { ignoreQuietHours: true } : {}),
        ...(cursor ? { cursor } : {}),
        limit,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      throw new Error(
        `Dispatch failed on page ${pages} (${response.status}): ${errorText}`,
      );
    }

    const pageData = (await response.json()) as DispatchPageResponse;
    sent += pageData.sent;
    skipped += pageData.skipped;
    removed += pageData.removed;
    failed += pageData.failed;
    done = Boolean(pageData.done);
    cursor = pageData.nextCursor ?? undefined;

    if (!done && !cursor) {
      // Defensive guard against malformed pagination responses.
      break;
    }
  }

  return {
    eventKey: options.payload.eventKey,
    topic: options.payload.topic,
    pages,
    sent,
    skipped,
    removed,
    failed,
    truncated: !done,
  };
}

export async function dispatchDiscordWebhook(options: {
  webhookUrl: string;
  payload: DispatchPayload;
  webhookSecret?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; status: number }> {
  const webhookUrl = options.webhookUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(webhookUrl);
  } catch {
    return { ok: false, status: 400 };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, status: 400 };
  }

  const pathUrl = options.payload.url.startsWith("/")
    ? options.payload.url
    : `/${options.payload.url}`;
  const body = JSON.stringify({
    content: `**${options.payload.title}**\n${options.payload.body}\nhttps://maplecore.yunyun.page${pathUrl}`,
  });

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const webhookSecret = options.webhookSecret?.trim();
  if (webhookSecret) {
    const signature = createHmac("sha256", webhookSecret)
      .update(body)
      .digest("hex");
    headers["x-webhook-signature"] = `sha256=${signature}`;
  }

  const doFetch = options.fetchImpl ?? fetch;
  try {
    const response = await doFetch(webhookUrl, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(15_000),
    });
    await response.text().catch(() => "");
    return { ok: response.ok, status: response.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

async function main(): Promise<void> {
  const args = parseDispatchArgs(process.argv.slice(2));
  const payloads: DispatchPayload[] = args.explicit
    ? [args.explicit]
    : evaluateScheduledAlerts(await readEventsFile(args.eventsFile), args.nowMs);

  if (payloads.length === 0) {
    console.log("[dispatch-push] 발송 대상 알림이 없습니다.");
    return;
  }

  if (args.dryRun) {
    console.log(
      `[dispatch-push] DRY RUN (${payloads.length}건):`,
      JSON.stringify(payloads, null, 2),
    );
    return;
  }

  const secret = process.env.INTERNAL_NOTIFY_SECRET?.trim();
  if (!secret) {
    throw new Error(
      "INTERNAL_NOTIFY_SECRET 환경 변수가 설정되지 않았습니다.",
    );
  }

  const discordWebhookUrl = process.env.DISCORD_WEBHOOK_URL?.trim();
  const discordWebhookSecret =
    process.env.DISCORD_WEBHOOK_SECRET?.trim() ||
    process.env.PUSH_WEBHOOK_SECRET?.trim() ||
    undefined;

  for (const payload of payloads) {
    const result = await dispatchNotificationPaginated({
      baseUrl: args.baseUrl,
      secret,
      payload,
    });
    console.log(
      `[dispatch-push] ${result.topic} (${result.eventKey}): pages=${result.pages}, sent=${result.sent}, skipped=${result.skipped}, removed=${result.removed}, failed=${result.failed}${result.truncated ? " [TRUNCATED]" : ""}`,
    );
    if (discordWebhookUrl && payload.topic === "sunday_maple") {
      const discordResult = await dispatchDiscordWebhook({
        webhookUrl: discordWebhookUrl,
        payload,
        webhookSecret: discordWebhookSecret,
      });
      console.log(
        `[dispatch-push] discord ${payload.topic} (${payload.eventKey}): status=${discordResult.status}${discordResult.ok ? "" : " [FAILED]"}`,
      );
    }
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main().catch((err) => {
    console.error("[dispatch-push] 오류:", err);
    process.exit(1);
  });
}
