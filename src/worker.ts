import eventsStore from "../data/events/events.json";
import { CONTENT_SECURITY_POLICY } from "./lib/csp";
import {
  handleCharacterLookupRequest,
  type CharacterApiEnv,
} from "./lib/characterWorkerApi";
import type { MapleEventItem } from "./lib/eventSchema";
import {
  evaluateScheduledAlerts,
  resolveScheduledTasks,
  type ScheduledWorkflowName,
} from "./lib/pushScheduler";
import {
  dispatchScheduledPushPayload,
  handlePushApiRequest,
  type PushApiEnv,
} from "./lib/pushWorkerApi";

interface Env extends PushApiEnv, CharacterApiEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
  GITHUB_DISPATCH_TOKEN?: string;
}

export interface ScheduledController {
  cron: string;
  scheduledTime: number;
  noRetry(): void;
}

export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

const GITHUB_API_BASE = "https://api.github.com";
const GITHUB_REPO = "yunyun-page/maple-core";
const GITHUB_REF = "main";
const GITHUB_USER_AGENT = "maple-core-worker";
const ACTIVE_RUN_STATUSES = ["in_progress", "queued"] as const;

type ActiveRunCheckResult =
  | "none"
  | "active_in_progress"
  | "active_queued"
  | "error"
  | "skipped";

type DispatchOutcome =
  | "dispatched"
  | "skipped_active_run"
  | "missing_token"
  | "active_check_failed"
  | "dispatch_failed"
  | "error";

export class MissingDispatchTokenError extends Error {
  constructor(workflows: readonly string[]) {
    super(
      `GITHUB_DISPATCH_TOKEN이 설정되지 않아 ${workflows.join(", ")} 디스패치를 수행할 수 없습니다.`,
    );
    this.name = "MissingDispatchTokenError";
  }
}

interface CronDispatchLog {
  event: "cron_dispatch";
  cron: string;
  scheduledTime: string;
  workflow: ScheduledWorkflowName;
  activeRunCheck: ActiveRunCheckResult;
  activeRunStatus: number | null;
  dispatchStatus: number | null;
  outcome: DispatchOutcome;
  error?: string;
}

function logCronDispatch(
  level: "log" | "warn" | "error",
  entry: CronDispatchLog,
): void {
  console[level](JSON.stringify(entry));
}

function buildGitHubHeaders(token: string, withJsonBody = false): HeadersInit {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": GITHUB_USER_AGENT,
  };
  if (withJsonBody) {
    headers["Content-Type"] = "application/json";
  }
  return headers;
}

async function dispatchWorkflow(
  controller: ScheduledController,
  workflow: ScheduledWorkflowName,
  token: string,
): Promise<void> {
  const scheduledIso = new Date(controller.scheduledTime).toISOString();

  interface ActiveRunCheck {
    status: string;
    res: Response;
    payload?: { total_count?: unknown; workflow_runs?: unknown };
    jsonError?: unknown;
  }

  let checks: ActiveRunCheck[];
  try {
    checks = await Promise.all(
      ACTIVE_RUN_STATUSES.map(async (status) => {
        const runsUrl = `${GITHUB_API_BASE}/repos/${GITHUB_REPO}/actions/workflows/${encodeURIComponent(workflow)}/runs?status=${status}&per_page=1`;
        const runsRes = await fetch(runsUrl, {
          method: "GET",
          headers: buildGitHubHeaders(token),
        });
        let payload:
          | { total_count?: unknown; workflow_runs?: unknown }
          | undefined;
        let jsonError: unknown;
        try {
          payload = (await runsRes.json()) as {
            total_count?: unknown;
            workflow_runs?: unknown;
          };
        } catch (err) {
          jsonError = err;
        }
        return { status, res: runsRes, payload, jsonError };
      }),
    );
  } catch (err) {
    logCronDispatch("error", {
      event: "cron_dispatch",
      cron: controller.cron,
      scheduledTime: scheduledIso,
      workflow,
      activeRunCheck: "error",
      activeRunStatus: null,
      dispatchStatus: null,
      outcome: "error",
      error: err instanceof Error ? err.message : String(err),
    });
    return;
  }

  const lastActiveRunStatus = checks[checks.length - 1]?.res.status ?? null;

  for (const check of checks) {
    if (!check.res.ok) {
      await check.res.text().catch(() => "");
      logCronDispatch("error", {
        event: "cron_dispatch",
        cron: controller.cron,
        scheduledTime: scheduledIso,
        workflow,
        activeRunCheck: "error",
        activeRunStatus: check.res.status,
        dispatchStatus: null,
        outcome: "active_check_failed",
      });
      return;
    }

    if (check.jsonError !== undefined) {
      logCronDispatch("error", {
        event: "cron_dispatch",
        cron: controller.cron,
        scheduledTime: scheduledIso,
        workflow,
        activeRunCheck: "error",
        activeRunStatus: check.res.status,
        dispatchStatus: null,
        outcome: "active_check_failed",
        error:
          check.jsonError instanceof Error
            ? check.jsonError.message
            : String(check.jsonError),
      });
      return;
    }

    const activeCount =
      typeof check.payload?.total_count === "number"
        ? check.payload.total_count
        : Array.isArray(check.payload?.workflow_runs)
          ? check.payload.workflow_runs.length
          : 0;

    if (activeCount > 0) {
      logCronDispatch("log", {
        event: "cron_dispatch",
        cron: controller.cron,
        scheduledTime: scheduledIso,
        workflow,
        activeRunCheck:
          check.status === "in_progress"
            ? "active_in_progress"
            : "active_queued",
        activeRunStatus: check.res.status,
        dispatchStatus: null,
        outcome: "skipped_active_run",
      });
      return;
    }
  }

  try {
    const dispatchUrl = `${GITHUB_API_BASE}/repos/${GITHUB_REPO}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`;
    const dispatchRes = await fetch(dispatchUrl, {
      method: "POST",
      headers: buildGitHubHeaders(token, true),
      body: JSON.stringify({ ref: GITHUB_REF }),
    });

    if (!dispatchRes.ok) {
      await dispatchRes.text().catch(() => "");
      logCronDispatch("error", {
        event: "cron_dispatch",
        cron: controller.cron,
        scheduledTime: scheduledIso,
        workflow,
        activeRunCheck: "none",
        activeRunStatus: lastActiveRunStatus,
        dispatchStatus: dispatchRes.status,
        outcome: "dispatch_failed",
      });
      return;
    }

    logCronDispatch("log", {
      event: "cron_dispatch",
      cron: controller.cron,
      scheduledTime: scheduledIso,
      workflow,
      activeRunCheck: "none",
      activeRunStatus: lastActiveRunStatus,
      dispatchStatus: dispatchRes.status,
      outcome: "dispatched",
    });
  } catch (err) {
    logCronDispatch("error", {
      event: "cron_dispatch",
      cron: controller.cron,
      scheduledTime: scheduledIso,
      workflow,
      activeRunCheck: "none",
      activeRunStatus: lastActiveRunStatus,
      dispatchStatus: null,
      outcome: "error",
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

async function handleScheduledPushDispatch(
  controller: ScheduledController,
  env: Env,
): Promise<void> {
  const scheduledTime = controller.scheduledTime;
  const scheduledIso = new Date(scheduledTime).toISOString();
  const events = (eventsStore as unknown as { events: MapleEventItem[] }).events;
  const alerts = evaluateScheduledAlerts(events, scheduledTime);

  for (const alert of alerts) {
    try {
      const result = await dispatchScheduledPushPayload(env, alert, {
        nowMs: scheduledTime,
      });
      console.log(
        JSON.stringify({
          event: "scheduled_push",
          cron: controller.cron,
          scheduledTime: scheduledIso,
          ...result,
        }),
      );
    } catch (err) {
      console.error(
        JSON.stringify({
          event: "scheduled_push",
          cron: controller.cron,
          scheduledTime: scheduledIso,
          eventKey: alert.eventKey,
          topic: alert.topic,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }
}

async function handleScheduled(
  controller: ScheduledController,
  env: Env,
): Promise<void> {
  const plan = resolveScheduledTasks(controller.scheduledTime);
  if (!plan.runPushDispatch && plan.workflows.length === 0) {
    return;
  }

  if (plan.runPushDispatch) {
    await handleScheduledPushDispatch(controller, env);
  }

  if (plan.workflows.length === 0) {
    return;
  }

  const token = env.GITHUB_DISPATCH_TOKEN?.trim();
  if (!token) {
    const scheduledIso = new Date(controller.scheduledTime).toISOString();
    for (const workflow of plan.workflows) {
      logCronDispatch("error", {
        event: "cron_dispatch",
        cron: controller.cron,
        scheduledTime: scheduledIso,
        workflow,
        activeRunCheck: "skipped",
        activeRunStatus: null,
        dispatchStatus: null,
        outcome: "missing_token",
      });
    }
    throw new MissingDispatchTokenError(plan.workflows);
  }

  await Promise.all(
    plan.workflows.map((workflow) =>
      dispatchWorkflow(controller, workflow, token),
    ),
  );
}

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("X-Frame-Options", "SAMEORIGIN");
  headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  );
  headers.set(
    "Strict-Transport-Security",
    "max-age=15552000; includeSubDomains",
  );
  headers.set("Content-Security-Policy", CONTENT_SECURITY_POLICY);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonError(message: string, status: number): Response {
  return Response.json(
    { error: message },
    {
      status,
      headers: { "Cache-Control": "no-store" },
    },
  );
}

async function handleWorkerFetch(
  request: Request,
  env: Env,
): Promise<Response> {
  const url = new URL(request.url);

  if (url.pathname.startsWith("/api/push/")) {
    const apiRes = await handlePushApiRequest(request, env);
    return withSecurityHeaders(apiRes);
  }

  if (url.pathname === "/api/character") {
    const apiRes = await handleCharacterLookupRequest(request, env);
    return withSecurityHeaders(apiRes);
  }

  if (url.pathname === "/version.json" && request.method === "GET") {
    const res = await env.ASSETS.fetch(request);
    const headers = new Headers(res.headers);
    headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
    return withSecurityHeaders(
      new Response(res.body, {
        status: res.status,
        statusText: res.statusText,
        headers,
      }),
    );
  }

  const assetRes = await env.ASSETS.fetch(request);
  // 해시 파일명(_astro/*)과 빌드 버전 경로(patch-data/*)는 배포 시 URL이 바뀌므로 장기 불변 캐시 적용.
  // 단, 404 등 실패 응답까지 immutable로 캐시하면 누락된 상세 JSON이 영구 캐시되므로 성공 응답에만 적용합니다.
  const isBuildScopedAsset =
    url.pathname.startsWith("/_astro/") ||
    url.pathname.startsWith("/patch-data/");
  if (isBuildScopedAsset && assetRes.ok) {
    const headers = new Headers(assetRes.headers);
    headers.set("Cache-Control", "public, max-age=31536000, immutable");
    return withSecurityHeaders(
      new Response(assetRes.body, {
        status: assetRes.status,
        statusText: assetRes.statusText,
        headers,
      }),
    );
  }
  if (url.pathname.startsWith("/patch-data/") && !assetRes.ok) {
    const headers = new Headers(assetRes.headers);
    headers.set("Cache-Control", "no-store");
    return withSecurityHeaders(
      new Response(assetRes.body, {
        status: assetRes.status,
        statusText: assetRes.statusText,
        headers,
      }),
    );
  }
  // HTML 문서는 배포 직후 최신 패치 내용을 즉시 반영하도록 캐시 금지
  if ((assetRes.headers.get("Content-Type") ?? "").includes("text/html")) {
    const headers = new Headers(assetRes.headers);
    headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
    return withSecurityHeaders(
      new Response(assetRes.body, {
        status: assetRes.status,
        statusText: assetRes.statusText,
        headers,
      }),
    );
  }
  return withSecurityHeaders(assetRes);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handleWorkerFetch(request, env);
    } catch (err) {
      console.error("[worker] unhandled fetch error:", err);
      const errorResponse = jsonError("service unavailable", 503);
      return withSecurityHeaders(errorResponse);
    }
  },

  scheduled(
    controller: ScheduledController,
    env: Env,
    ctx?: ExecutionContext,
  ): Promise<void> {
    const work = handleScheduled(controller, env).catch((err) => {
      if (err instanceof MissingDispatchTokenError) {
        controller.noRetry();
        throw err;
      }
      console.error(
        JSON.stringify({
          event: "scheduled_error",
          cron: controller.cron,
          scheduledTime: new Date(controller.scheduledTime).toISOString(),
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    });
    ctx?.waitUntil(work);
    return work;
  },
};
