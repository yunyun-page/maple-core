import eventsStore from "../data/events/events.json";
import patchIndexData from "../data/patches/index.json";
import { CONTENT_SECURITY_POLICY } from "./lib/csp";
import {
  handleCharacterLookupRequest,
  type CharacterApiEnv,
} from "./lib/characterWorkerApi";
import type { MapleEventItem } from "./lib/eventSchema";
import {
  buildMinorPatchAlert,
  evaluateScheduledAlerts,
  resolveScheduledTasks,
  type DispatchPayload,
  type MinorPatchNotice,
  type PrecheckWorkflowName,
  type ScheduledWorkflowName,
} from "./lib/pushScheduler";
import {
  dispatchScheduledPushPayload,
  handlePushApiRequest,
  type PushApiEnv,
} from "./lib/pushWorkerApi";
import {
  checkEventsChanged,
  checkLivePatchChanged,
  checkTestworldPatchChanged,
  isActiveTestworldWindow,
  type PatchIndexLike,
  type PrecheckResult,
} from "./lib/workerPrecheck";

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
const ACTIVE_RUN_STATUS_SET = new Set([
  "in_progress",
  "queued",
  "waiting",
  "requested",
  "pending",
]);
const FAILURE_CONCLUSION_SET = new Set([
  "failure",
  "timed_out",
  "startup_failure",
]);
const FAILURE_BACKOFF_MS = 10 * 60 * 1000;
const BOT_BRANCH_PREFIX: Partial<Record<ScheduledWorkflowName, string>> = {
  "sync-events.yml": "bot/sync-events-",
  "sync-live.yml": "bot/sync-patch-live-",
  "sync-test.yml": "bot/sync-patch-test-",
};

type ActiveRunCheckResult =
  | "none"
  | "active_in_progress"
  | "active_queued"
  | "error"
  | "skipped";

type DispatchOutcome =
  | "dispatched"
  | "skipped_active_run"
  | "skipped_failure_backoff"
  | "skipped_open_pr"
  | "skipped_deploy_in_progress"
  | "open_pr_check_failed"
  | "deploy_check_failed"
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

interface GitHubWorkflowRun {
  status?: string;
  conclusion?: string | null;
  updated_at?: string;
  created_at?: string;
}

interface GitHubPullRequest {
  head?: {
    ref?: string;
  };
}

interface DispatchOptions {
  usePipelineGuard?: boolean;
}

async function fetchLatestWorkflowRun(
  workflow: string,
  token: string,
): Promise<
  | { ok: true; status: number; run: GitHubWorkflowRun | null }
  | { ok: false; status: number | null; error?: string }
> {
  try {
    const runsUrl = `${GITHUB_API_BASE}/repos/${GITHUB_REPO}/actions/workflows/${encodeURIComponent(workflow)}/runs?per_page=1`;
    const res = await fetch(runsUrl, {
      method: "GET",
      headers: buildGitHubHeaders(token),
    });
    if (!res.ok) {
      await res.text().catch(() => "");
      return { ok: false, status: res.status };
    }
    const payload = (await res.json()) as {
      workflow_runs?: GitHubWorkflowRun[];
    } | null;
    if (!payload || !Array.isArray(payload.workflow_runs)) {
      return {
        ok: false,
        status: res.status,
        error: "invalid workflow_runs payload",
      };
    }
    const run = payload.workflow_runs[0] ?? null;
    return { ok: true, status: res.status, run };
  } catch (err) {
    return {
      ok: false,
      status: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function hasOpenBotPullRequest(
  branchPrefix: string,
  token: string,
): Promise<
  | { ok: true; exists: boolean }
  | { ok: false; status: number | null; error?: string }
> {
  try {
    const pullsUrl = `${GITHUB_API_BASE}/repos/${GITHUB_REPO}/pulls?state=open&per_page=20`;
    const res = await fetch(pullsUrl, {
      method: "GET",
      headers: buildGitHubHeaders(token),
    });
    if (!res.ok) {
      await res.text().catch(() => "");
      return { ok: false, status: res.status };
    }
    const pulls = (await res.json()) as GitHubPullRequest[] | null;
    if (!Array.isArray(pulls)) {
      return {
        ok: false,
        status: res.status,
        error: "invalid pulls payload",
      };
    }
    return {
      ok: true,
      exists: pulls.some((pr) => pr.head?.ref?.startsWith(branchPrefix)),
    };
  } catch (err) {
    return {
      ok: false,
      status: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function dispatchWorkflow(
  controller: ScheduledController,
  workflow: ScheduledWorkflowName,
  token: string,
  options: DispatchOptions = {},
): Promise<void> {
  const scheduledIso = new Date(controller.scheduledTime).toISOString();
  const latestRunRes = await fetchLatestWorkflowRun(workflow, token);

  if (!latestRunRes.ok) {
    logCronDispatch("error", {
      event: "cron_dispatch",
      cron: controller.cron,
      scheduledTime: scheduledIso,
      workflow,
      activeRunCheck: "error",
      activeRunStatus: latestRunRes.status,
      dispatchStatus: null,
      outcome: latestRunRes.status === null ? "error" : "active_check_failed",
      ...(latestRunRes.error ? { error: latestRunRes.error } : {}),
    });
    return;
  }

  const latestRun = latestRunRes.run;
  const runStatus = latestRun?.status ?? "";
  if (ACTIVE_RUN_STATUS_SET.has(runStatus)) {
    logCronDispatch("log", {
      event: "cron_dispatch",
      cron: controller.cron,
      scheduledTime: scheduledIso,
      workflow,
      activeRunCheck:
        runStatus === "in_progress" ? "active_in_progress" : "active_queued",
      activeRunStatus: latestRunRes.status,
      dispatchStatus: null,
      outcome: "skipped_active_run",
    });
    return;
  }

  if (options.usePipelineGuard) {
    if (latestRun?.conclusion && FAILURE_CONCLUSION_SET.has(latestRun.conclusion)) {
      const completedAtMs = Date.parse(
        latestRun.updated_at ?? latestRun.created_at ?? "",
      );
      if (
        Number.isFinite(completedAtMs) &&
        controller.scheduledTime - completedAtMs < FAILURE_BACKOFF_MS
      ) {
        logCronDispatch("log", {
          event: "cron_dispatch",
          cron: controller.cron,
          scheduledTime: scheduledIso,
          workflow,
          activeRunCheck: "none",
          activeRunStatus: latestRunRes.status,
          dispatchStatus: null,
          outcome: "skipped_failure_backoff",
        });
        return;
      }
    }

    const branchPrefix = BOT_BRANCH_PREFIX[workflow];
    const [openPrRes, deployRunRes] = await Promise.all([
      branchPrefix
        ? hasOpenBotPullRequest(branchPrefix, token)
        : Promise.resolve({ ok: true as const, exists: false }),
      fetchLatestWorkflowRun("deploy.yml", token),
    ]);

    if (!openPrRes.ok) {
      logCronDispatch("error", {
        event: "cron_dispatch",
        cron: controller.cron,
        scheduledTime: scheduledIso,
        workflow,
        activeRunCheck: "error",
        activeRunStatus: latestRunRes.status,
        dispatchStatus: null,
        outcome: "open_pr_check_failed",
        ...(openPrRes.error ? { error: openPrRes.error } : {}),
      });
      return;
    }

    if (openPrRes.exists) {
      logCronDispatch("log", {
        event: "cron_dispatch",
        cron: controller.cron,
        scheduledTime: scheduledIso,
        workflow,
        activeRunCheck: "none",
        activeRunStatus: latestRunRes.status,
        dispatchStatus: null,
        outcome: "skipped_open_pr",
      });
      return;
    }

    if (!deployRunRes.ok) {
      logCronDispatch("error", {
        event: "cron_dispatch",
        cron: controller.cron,
        scheduledTime: scheduledIso,
        workflow,
        activeRunCheck: "error",
        activeRunStatus: latestRunRes.status,
        dispatchStatus: null,
        outcome: "deploy_check_failed",
        ...(deployRunRes.error ? { error: deployRunRes.error } : {}),
      });
      return;
    }

    if (
      deployRunRes.run?.status &&
      ACTIVE_RUN_STATUS_SET.has(deployRunRes.run.status)
    ) {
      logCronDispatch("log", {
        event: "cron_dispatch",
        cron: controller.cron,
        scheduledTime: scheduledIso,
        workflow,
        activeRunCheck: "none",
        activeRunStatus: latestRunRes.status,
        dispatchStatus: null,
        outcome: "skipped_deploy_in_progress",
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
        activeRunStatus: latestRunRes.status,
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
      activeRunStatus: latestRunRes.status,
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
      activeRunStatus: latestRunRes.status,
      dispatchStatus: null,
      outcome: "error",
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

async function dispatchPushWithContinuation(
  controller: ScheduledController,
  env: Env,
  payload: DispatchPayload,
): Promise<void> {
  const scheduledIso = new Date(controller.scheduledTime).toISOString();
  let cursor: string | null = null;

  while (true) {
    const result = await dispatchScheduledPushPayload(env, payload, {
      nowMs: controller.scheduledTime,
      ...(cursor ? { cursor } : {}),
    });
    console.log(
      JSON.stringify({
        event: "scheduled_push",
        cron: controller.cron,
        scheduledTime: scheduledIso,
        ...result,
      }),
    );

    if (result.truncated && !result.nextCursor) {
      throw new Error("Push pagination was truncated without a continuation cursor");
    }
    const nextCursor = result.nextCursor ?? null;
    if (cursor && nextCursor === cursor) {
      throw new Error(`Push pagination cursor did not advance: ${cursor}`);
    }
    cursor = nextCursor;
    if (!cursor) return;
  }
}

async function dispatchMinorPatchAlert(
  controller: ScheduledController,
  env: Env,
  notice: MinorPatchNotice,
): Promise<void> {
  const scheduledIso = new Date(controller.scheduledTime).toISOString();
  try {
    await dispatchPushWithContinuation(
      controller,
      env,
      buildMinorPatchAlert(notice),
    );
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "scheduled_push",
        cron: controller.cron,
        scheduledTime: scheduledIso,
        eventKey: `minor_patch:${notice.noticeId}`,
        topic: "minor_patch",
        error: err instanceof Error ? err.message : String(err),
      }),
    );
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
      await dispatchPushWithContinuation(controller, env, alert);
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

async function runPrecheckForWorkflow(
  workflow: PrecheckWorkflowName,
  env: Env,
): Promise<PrecheckResult> {
  if (workflow === "sync-events.yml") {
    const events = (eventsStore as unknown as { events: MapleEventItem[] }).events;
    return checkEventsChanged(events, env.NEXON_OPEN_API_KEY);
  }
  const patchIndex = patchIndexData as unknown as PatchIndexLike[];
  if (workflow === "sync-live.yml") {
    return checkLivePatchChanged(patchIndex, env.NEXON_OPEN_API_KEY);
  }
  return checkTestworldPatchChanged(patchIndex);
}

async function handleScheduled(
  controller: ScheduledController,
  env: Env,
): Promise<void> {
  const scheduledDate = new Date(controller.scheduledTime);
  const scheduledIso = scheduledDate.toISOString();
  const hour = scheduledDate.getUTCHours();
  const minute = scheduledDate.getUTCMinutes();
  const plan = resolveScheduledTasks(controller.scheduledTime);

  if (plan.runPushDispatch) {
    await handleScheduledPushDispatch(controller, env);
  }

  const dispatchTargets = new Map<ScheduledWorkflowName, DispatchOptions>();
  for (const workflow of plan.workflows) {
    dispatchTargets.set(workflow, { usePipelineGuard: false });
  }

  if (plan.precheckWorkflows.length > 0) {
    const patchIndex = patchIndexData as unknown as PatchIndexLike[];
    const results = await Promise.all(
      plan.precheckWorkflows.map(async (workflow) => ({
        workflow,
        result: await runPrecheckForWorkflow(workflow, env),
      })),
    );

    for (const { workflow, result } of results) {
      if (result.status !== "unchanged") {
        const level =
          result.status === "error" || result.status === "missing_api_key"
            ? "warn"
            : "log";
        console[level](
          JSON.stringify({
            event: "cron_precheck",
            cron: controller.cron,
            scheduledTime: scheduledIso,
            workflow,
            ...result,
          }),
        );
      }

      if (result.status === "changed" && result.minorPatch) {
        await dispatchMinorPatchAlert(controller, env, result.minorPatch);
      }

      if (result.status === "changed") {
        if (!dispatchTargets.has(workflow)) {
          dispatchTargets.set(workflow, { usePipelineGuard: true });
        }
        continue;
      }

      if (workflow === "sync-events.yml") {
        if (
          (result.status === "missing_api_key" || result.status === "error") &&
          minute === 0 &&
          hour % 3 === 2
        ) {
          dispatchTargets.set(workflow, {
            usePipelineGuard: result.status === "error",
          });
        }
      } else if (workflow === "sync-live.yml") {
        if (
          (result.status === "missing_api_key" || result.status === "error") &&
          minute === 0
        ) {
          dispatchTargets.set(workflow, {
            usePipelineGuard: result.status === "error",
          });
        }
      } else if (workflow === "sync-test.yml") {
        if (
          (result.status === "blocked_403" || result.status === "error") &&
          minute === 0
        ) {
          dispatchTargets.set(workflow, { usePipelineGuard: false });
        } else if (
          result.status === "unchanged" &&
          minute === 0 &&
          isActiveTestworldWindow(patchIndex, controller.scheduledTime)
        ) {
          dispatchTargets.set(workflow, { usePipelineGuard: true });
        }
      }
    }
  }

  if (dispatchTargets.size === 0) {
    return;
  }

  const workflows = [...dispatchTargets.keys()];
  const token = env.GITHUB_DISPATCH_TOKEN?.trim();
  if (!token) {
    for (const workflow of workflows) {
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
    throw new MissingDispatchTokenError(workflows);
  }

  await Promise.all(
    [...dispatchTargets.entries()].map(([workflow, options]) =>
      dispatchWorkflow(controller, workflow, token, options),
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
