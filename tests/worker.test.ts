import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONTENT_SECURITY_POLICY } from "@/lib/csp";
import worker, {
  MissingDispatchTokenError,
  type ExecutionContext,
  type ScheduledController,
} from "@/worker";
import { resolveScheduledTasks } from "@/lib/pushScheduler";
import {
  collectInlineScriptHashes,
  extractInlineScriptHashesFromHtml,
  isExecutableScriptType,
  updateHeadersCsp,
} from "../scripts/sync-csp";

function parseCspDirectives(csp: string): Map<string, string> {
  const directives = new Map<string, string>();
  for (const part of csp.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const spaceIdx = trimmed.indexOf(" ");
    if (spaceIdx === -1) {
      directives.set(trimmed.toLowerCase(), "");
    } else {
      directives.set(
        trimmed.slice(0, spaceIdx).toLowerCase(),
        trimmed.slice(spaceIdx + 1).trim(),
      );
    }
  }
  return directives;
}

function createMockEnv(overrides?: {
  GITHUB_DISPATCH_TOKEN?: string;
  NEXON_OPEN_API_KEY?: string;
}) {
  const assetsFetch = vi.fn(async (req: Request) => {
    const url = new URL(req.url);
    if (url.pathname === "/version.json") {
      return new Response(JSON.stringify({ buildId: "abc123" }), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      });
    }
    return new Response("<html>ok</html>", {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  });

  return {
    env: {
      ASSETS: { fetch: assetsFetch },
      ...overrides,
    },
    assetsFetch,
  };
}

function createScheduledController(isoTime: string): ScheduledController {
  return {
    cron: "0 * * * *",
    scheduledTime: Date.parse(isoTime),
    noRetry: vi.fn(),
  };
}

function createExecutionContext(): ExecutionContext {
  return {
    waitUntil: vi.fn(),
    passThroughOnException: vi.fn(),
  };
}

describe("Cloudflare Worker (/version.json, asset caching, security headers)", () => {
  it("sets no-store and HSTS security headers on /version.json", async () => {
    const { env } = createMockEnv();

    const verRes = await worker.fetch(
      new Request("https://maplecore.yunyun.page/version.json"),
      env,
    );
    expect(verRes.status).toBe(200);
    expect(verRes.headers.get("Cache-Control")).toBe(
      "no-store, no-cache, must-revalidate",
    );
    expect(verRes.headers.get("Strict-Transport-Security")).toBe(
      "max-age=15552000; includeSubDomains",
    );
    expect(verRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("serves a strict hash-based CSP without unsafe-inline in script-src, synced with headers", async () => {
    const { env } = createMockEnv();
    for (const pathname of ["/", "/privacy/", "/terms/"]) {
      const res = await worker.fetch(
        new Request(`https://maplecore.yunyun.page${pathname}`),
        env,
      );
      expect(res.headers.get("Cache-Control")).toBe(
        "no-store, no-cache, must-revalidate",
      );
      const csp = res.headers.get("Content-Security-Policy");
      expect(csp).toBe(CONTENT_SECURITY_POLICY);

      const directives = parseCspDirectives(csp ?? "");
      const scriptSrc =
        directives.get("script-src") ?? directives.get("default-src") ?? "";
      const tokens = scriptSrc.split(/\s+/).filter(Boolean);
      const hasUnsafeInline = tokens.includes("'unsafe-inline'");
      const hasSha256Hash = tokens.some((t) =>
        /^'sha256-[A-Za-z0-9+/]+=*'$/.test(t),
      );

      expect(hasUnsafeInline).toBe(false);
      expect(hasSha256Hash).toBe(true);
      expect(tokens).toContain("'self'");
      expect(tokens).toContain("https://static.cloudflareinsights.com");
      expect(directives.get("default-src")).toBe("'self'");
      expect(directives.get("object-src")).toBe("'none'");
      expect(directives.get("connect-src")).toContain("'self'");
      expect(directives.get("connect-src")).toContain(
        "https://cloudflareinsights.com",
      );
      expect(directives.get("frame-ancestors")).toBe("'self'");
    }

    const publicHeaders = await readFile(
      path.resolve(process.cwd(), "public/_headers"),
      "utf-8",
    );
    expect(publicHeaders).toContain(
      `Content-Security-Policy: ${CONTENT_SECURITY_POLICY}`,
    );

    const distHeadersPath = path.resolve(process.cwd(), "dist/_headers");
    if (existsSync(distHeadersPath)) {
      const distHeaders = await readFile(distHeadersPath, "utf-8");
      expect(distHeaders).toContain(
        `Content-Security-Policy: ${CONTENT_SECURITY_POLICY}`,
      );

      const distHashes = await collectInlineScriptHashes(
        path.resolve(process.cwd(), "dist"),
      );
      const directives = parseCspDirectives(CONTENT_SECURITY_POLICY);
      const scriptTokens = (directives.get("script-src") ?? "")
        .split(/\s+/)
        .filter(Boolean);
      for (const hash of distHashes) {
        expect(scriptTokens).toContain(hash);
      }
    }
  });

  it("caches hashed /_astro/ assets immutably for one year", async () => {
    const { env } = createMockEnv();
    const res = await worker.fetch(
      new Request("https://maplecore.yunyun.page/_astro/client.abc123.js"),
      env,
    );
    expect(res.headers.get("Cache-Control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(res.headers.get("Content-Security-Policy")).toBe(
      CONTENT_SECURITY_POLICY,
    );
  });

  it("defines Cache-Control rules in public/_headers matching worker policy while preserving security headers", async () => {
    const headersFile = await readFile(
      path.resolve(process.cwd(), "public/_headers"),
      "utf-8",
    );

    const sections = new Map<string, Map<string, string>>();
    let currentPath: string | null = null;

    for (const rawLine of headersFile.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;

      if (!/^\s/.test(rawLine)) {
        currentPath = trimmed;
        if (!sections.has(currentPath)) {
          sections.set(currentPath, new Map());
        }
        continue;
      }

      if (!currentPath) {
        throw new Error(`Header line without path rule: ${rawLine}`);
      }
      const colonIdx = trimmed.indexOf(":");
      expect(colonIdx).toBeGreaterThan(0);
      const name = trimmed.slice(0, colonIdx).trim();
      const value = trimmed.slice(colonIdx + 1).trim();
      sections.get(currentPath)!.set(name, value);
    }

    const globalHeaders = sections.get("/*");
    expect(globalHeaders).toBeDefined();
    expect(globalHeaders?.get("X-Content-Type-Options")).toBe("nosniff");
    expect(globalHeaders?.get("Referrer-Policy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(globalHeaders?.get("X-Frame-Options")).toBe("SAMEORIGIN");
    expect(globalHeaders?.get("Permissions-Policy")).toBe(
      "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    );
    expect(globalHeaders?.get("Strict-Transport-Security")).toBe(
      "max-age=15552000; includeSubDomains",
    );
    expect(globalHeaders?.get("Content-Security-Policy")).toBe(
      CONTENT_SECURITY_POLICY,
    );
    expect(globalHeaders?.has("Cache-Control")).toBe(false);

    expect(sections.get("/_astro/*")?.get("Cache-Control")).toBe(
      "public, max-age=31536000, immutable",
    );

    const noStoreRoutes = [
      "/version.json",
      "/",
      "/index.html",
      "/404.html",
      "/404",
      "/privacy/*",
      "/terms/*",
      "/patches/*",
      "/events/*",
      "/jobs/*",
    ];
    for (const route of noStoreRoutes) {
      expect(sections.get(route)?.get("Cache-Control")).toBe(
        "no-store, no-cache, must-revalidate",
      );
    }
  });

  it("caches build-scoped /patch-data/ JSON assets immutably for one year", async () => {
    const { env } = createMockEnv();
    const res = await worker.fetch(
      new Request(
        "https://maplecore.yunyun.page/patch-data/abc123/1.2.421-live.json",
      ),
      env,
    );
    expect(res.headers.get("Cache-Control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(res.headers.get("Content-Security-Policy")).toBe(
      CONTENT_SECURITY_POLICY,
    );
  });

  it("does not cache non-OK /patch-data/ responses as immutable", async () => {
    const assetsFetch = vi.fn(async () =>
      new Response("<html>not found</html>", {
        status: 404,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      }),
    );
    const env = { ASSETS: { fetch: assetsFetch } } as unknown as Parameters<
      typeof worker.fetch
    >[1];
    const res = await worker.fetch(
      new Request(
        "https://maplecore.yunyun.page/patch-data/abc123/missing.json",
      ),
      env,
    );
    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("routes /api/push/vapid-public-key to Push Worker API with security headers", async () => {
    const { env, assetsFetch } = createMockEnv();
    const res = await worker.fetch(
      new Request("https://maplecore.yunyun.page/api/push/vapid-public-key"),
      env,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Content-Security-Policy")).toBe(
      CONTENT_SECURITY_POLICY,
    );
    expect(assetsFetch).not.toHaveBeenCalled();
    const body = (await res.json()) as { enabled: boolean; publicKey: string | null };
    expect(body).toEqual({ enabled: false, publicKey: null });
  });

  it("routes /api/character to Character Lookup API with security headers", async () => {
    const { env, assetsFetch } = createMockEnv();
    const res = await worker.fetch(
      new Request("https://maplecore.yunyun.page/api/character?name=테스트캐릭"),
      env,
    );
    expect(res.status).toBe(503);
    expect(res.headers.get("Content-Security-Policy")).toBe(
      CONTENT_SECURITY_POLICY,
    );
    expect(assetsFetch).not.toHaveBeenCalled();
    const body = (await res.json()) as { configured?: boolean };
    expect(body.configured).toBe(false);
  });
});

describe("build-time CSP hash synchronization helpers", () => {
  it("hashes executable inline scripts and ignores external and ld+json scripts", () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <script type="application/ld+json">{"@type":"WebSite"}</script>
          <script src="/theme-init.js"></script>
          <script>console.log("ok")</script>
        </head>
      </html>
    `;
    const hashes = extractInlineScriptHashesFromHtml(html);
    expect(hashes).toHaveLength(1);
    expect(hashes[0]).toMatch(/^'sha256-[A-Za-z0-9+/]+=*'$/);
    expect(isExecutableScriptType(undefined)).toBe(true);
    expect(isExecutableScriptType("module")).toBe(true);
    expect(isExecutableScriptType("application/ld+json")).toBe(false);
  });

  it("replaces only the Content-Security-Policy line in _headers", () => {
    const input = "/*\n  X-Frame-Options: SAMEORIGIN\n  Content-Security-Policy: default-src 'none'\n";
    const updated = updateHeadersCsp(input, "default-src 'self'");
    expect(updated).toBe(
      "/*\n  X-Frame-Options: SAMEORIGIN\n  Content-Security-Policy: default-src 'self'\n",
    );
  });
});

describe("resolveScheduledTasks (single Cloudflare Cron dispatcher)", () => {
  it("schedules Open API prechecks every minute, testworld every 15m, push slots, and weekly job stats", () => {
    // Daily 21:00 KST = 12:00 UTC (Wednesday)
    expect(resolveScheduledTasks(Date.parse("2026-12-30T12:00:00Z"))).toEqual({
      runPushDispatch: true,
      workflows: [],
      precheckWorkflows: ["sync-events.yml", "sync-live.yml", "sync-test.yml"],
    });

    // Sunday 19:00 KST = 10:00 UTC (Sunday)
    expect(resolveScheduledTasks(Date.parse("2026-12-27T10:00:00Z"))).toEqual({
      runPushDispatch: true,
      workflows: [],
      precheckWorkflows: ["sync-events.yml", "sync-live.yml", "sync-test.yml"],
    });

    // Regular :00 -> all three prechecks
    expect(resolveScheduledTasks(Date.parse("2026-12-29T00:00:00Z"))).toEqual({
      runPushDispatch: false,
      workflows: [],
      precheckWorkflows: ["sync-events.yml", "sync-live.yml", "sync-test.yml"],
    });

    // :15 -> includes testworld precheck
    expect(resolveScheduledTasks(Date.parse("2026-12-29T03:15:00Z"))).toEqual({
      runPushDispatch: false,
      workflows: [],
      precheckWorkflows: ["sync-events.yml", "sync-live.yml", "sync-test.yml"],
    });

    // Regular minute (e.g. :07) -> Open API prechecks only
    expect(resolveScheduledTasks(Date.parse("2026-12-29T03:07:00Z"))).toEqual({
      runPushDispatch: false,
      workflows: [],
      precheckWorkflows: ["sync-events.yml", "sync-live.yml"],
    });

    // Tuesday 03:00 KST = Monday 18:00 UTC -> adds unconditional sync-job-stats.yml
    expect(resolveScheduledTasks(Date.parse("2026-12-28T18:00:00Z"))).toEqual({
      runPushDispatch: false,
      workflows: ["sync-job-stats.yml"],
      precheckWorkflows: ["sync-events.yml", "sync-live.yml", "sync-test.yml"],
    });
  });
});

describe("Cloudflare Worker hybrid scheduled handler", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function mockNexonUnchanged(url: string): Response | null {
    if (url.endsWith("/notice-event")) {
      return new Response(JSON.stringify({ event_notice: [] }), { status: 200 });
    }
    if (url.endsWith("/notice-cashshop")) {
      return new Response(JSON.stringify({ cashshop_notice: [] }), { status: 200 });
    }
    if (url.endsWith("/notice-update")) {
      return new Response(
        JSON.stringify({
          update_notice: [
            {
              notice_id: 819,
              title: "클라이언트 1.2.422 업데이트 안내",
              date: "2026-12-17T10:00+09:00",
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.endsWith("/notice")) {
      return new Response(JSON.stringify({ notice: [] }), { status: 200 });
    }
    if (url.includes("/testworld/main")) {
      return new Response(
        '<ul class="test_world_list01"><li><a href="/testworld/news/all/213">ver1.2.209 마이너 패치</a></li></ul>',
        { status: 200 },
      );
    }
    return null;
  }

  it("skips GitHub API completely on unchanged minute ticks even without GITHUB_DISPATCH_TOKEN", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString();
      const nexon = mockNexonUnchanged(url);
      if (nexon) return nexon;
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const ctx = createExecutionContext();
    const { env } = createMockEnv({ NEXON_OPEN_API_KEY: "nx_test" });
    await expect(
      worker.scheduled(
        createScheduledController("2026-12-29T00:07:00Z"),
        env,
        ctx,
      ),
    ).resolves.toBeUndefined();

    expect(ctx.waitUntil).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("api.github.com"))).toBe(
      false,
    );
  });

  it("dispatches sync-events.yml and sync-live.yml immediately when prechecks detect changes", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/notice-event")) {
        return new Response(
          JSON.stringify({
            event_notice: [{ notice_id: 99999, title: "새 썬데이 메이플" }],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/notice-update")) {
        return new Response(
          JSON.stringify({
            update_notice: [
              {
                notice_id: 900,
                title: "클라이언트 1.2.423 업데이트 안내",
                date: "2027-01-14T10:00+09:00",
              },
            ],
          }),
          { status: 200 },
        );
      }
      const nexon = mockNexonUnchanged(url);
      if (nexon) return nexon;
      if (url.includes("/runs?")) {
        return new Response(
          JSON.stringify({
            workflow_runs: [
              {
                status: "completed",
                conclusion: "success",
                updated_at: "2026-12-29T00:06:30Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/pulls?state=open")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith("/dispatches")) {
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const { env } = createMockEnv({
      NEXON_OPEN_API_KEY: "nx_test",
      GITHUB_DISPATCH_TOKEN: "ghp_test_live",
    });
    await worker.scheduled(
      createScheduledController("2026-12-29T00:07:00Z"),
      env,
      createExecutionContext(),
    );

    const dispatchUrls = fetchMock.mock.calls
      .map(([url]) => String(url))
      .filter((url) => url.endsWith("/dispatches"));
    expect(dispatchUrls).toEqual([
      "https://api.github.com/repos/yunyun-page/maple-core/actions/workflows/sync-events.yml/dispatches",
      "https://api.github.com/repos/yunyun-page/maple-core/actions/workflows/sync-live.yml/dispatches",
    ]);
    const logs = logSpy.mock.calls.map(([msg]) => JSON.parse(String(msg)));
    expect(logs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: "cron_dispatch",
          workflow: "sync-events.yml",
          outcome: "dispatched",
        }),
        expect.objectContaining({
          event: "cron_dispatch",
          workflow: "sync-live.yml",
          outcome: "dispatched",
        }),
      ]),
    );
  });

  it("skips dispatch when an active run, open bot PR, deploy run, or 10m failure backoff exists", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const { env } = createMockEnv({
      NEXON_OPEN_API_KEY: "nx_test",
      GITHUB_DISPATCH_TOKEN: "ghp_test_token",
    });

    const baseFetch = (
      overrides: (url: string) => Response | null,
    ) =>
      vi.fn(async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/notice-event")) {
          return new Response(
            JSON.stringify({
              event_notice: [{ notice_id: 99999, title: "새 이벤트" }],
            }),
            { status: 200 },
          );
        }
        const custom = overrides(url);
        if (custom) return custom;
        const nexon = mockNexonUnchanged(url);
        if (nexon) return nexon;
        if (url.includes("/pulls?state=open")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (url.includes("/runs?")) {
          return new Response(
            JSON.stringify({ workflow_runs: [{ status: "completed", conclusion: "success" }] }),
            { status: 200 },
          );
        }
        return new Response(null, { status: 204 });
      });

    // 1. Active run
    vi.stubGlobal(
      "fetch",
      baseFetch((url) =>
        url.includes("sync-events.yml/runs?")
          ? new Response(JSON.stringify({ workflow_runs: [{ status: "queued" }] }), {
              status: 200,
            })
          : null,
      ),
    );
    await worker.scheduled(
      createScheduledController("2026-12-29T00:07:00Z"),
      env,
      createExecutionContext(),
    );
    expect(logSpy.mock.calls.map(([m]) => JSON.parse(String(m)))).toContainEqual(
      expect.objectContaining({
        workflow: "sync-events.yml",
        outcome: "skipped_active_run",
      }),
    );

    // 2. Open bot PR
    logSpy.mockClear();
    vi.stubGlobal(
      "fetch",
      baseFetch((url) =>
        url.includes("/pulls?state=open")
          ? new Response(
              JSON.stringify([{ head: { ref: "bot/sync-events-20261229-1" } }]),
              { status: 200 },
            )
          : null,
      ),
    );
    await worker.scheduled(
      createScheduledController("2026-12-29T00:07:00Z"),
      env,
      createExecutionContext(),
    );
    expect(logSpy.mock.calls.map(([m]) => JSON.parse(String(m)))).toContainEqual(
      expect.objectContaining({
        workflow: "sync-events.yml",
        outcome: "skipped_open_pr",
      }),
    );

    // 3. deploy.yml in progress
    logSpy.mockClear();
    vi.stubGlobal(
      "fetch",
      baseFetch((url) =>
        url.includes("deploy.yml/runs?")
          ? new Response(
              JSON.stringify({ workflow_runs: [{ status: "in_progress" }] }),
              { status: 200 },
            )
          : null,
      ),
    );
    await worker.scheduled(
      createScheduledController("2026-12-29T00:07:00Z"),
      env,
      createExecutionContext(),
    );
    expect(logSpy.mock.calls.map(([m]) => JSON.parse(String(m)))).toContainEqual(
      expect.objectContaining({
        workflow: "sync-events.yml",
        outcome: "skipped_deploy_in_progress",
      }),
    );

    // 4. Failure within 10m -> backoff
    logSpy.mockClear();
    vi.stubGlobal(
      "fetch",
      baseFetch((url) =>
        url.includes("sync-events.yml/runs?")
          ? new Response(
              JSON.stringify({
                workflow_runs: [
                  {
                    status: "completed",
                    conclusion: "failure",
                    updated_at: "2026-12-29T00:02:00Z",
                  },
                ],
              }),
              { status: 200 },
            )
          : null,
      ),
    );
    await worker.scheduled(
      createScheduledController("2026-12-29T00:07:00Z"),
      env,
      createExecutionContext(),
    );
    expect(logSpy.mock.calls.map(([m]) => JSON.parse(String(m)))).toContainEqual(
      expect.objectContaining({
        workflow: "sync-events.yml",
        outcome: "skipped_failure_backoff",
      }),
    );

    // 5. Failure older than 10m -> retry allowed
    logSpy.mockClear();
    vi.stubGlobal(
      "fetch",
      baseFetch((url) =>
        url.includes("sync-events.yml/runs?")
          ? new Response(
              JSON.stringify({
                workflow_runs: [
                  {
                    status: "completed",
                    conclusion: "failure",
                    updated_at: "2026-12-28T23:55:00Z",
                  },
                ],
              }),
              { status: 200 },
            )
          : null,
      ),
    );
    await worker.scheduled(
      createScheduledController("2026-12-29T00:07:00Z"),
      env,
      createExecutionContext(),
    );
    expect(logSpy.mock.calls.map(([m]) => JSON.parse(String(m)))).toContainEqual(
      expect.objectContaining({
        workflow: "sync-events.yml",
        outcome: "dispatched",
      }),
    );
  });

  it("fails closed when bot PR or deploy guard lookups fail", async () => {
    const runScenario = async (failedLookup: "pulls" | "deploy") => {
      const dispatchUrls: string[] = [];
      const fetchMock = vi.fn(async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/notice-event")) {
          return new Response(
            JSON.stringify({ event_notice: [{ notice_id: 99999, title: "새 이벤트" }] }),
            { status: 200 },
          );
        }
        const nexon = mockNexonUnchanged(url);
        if (nexon) return nexon;
        if (url.includes("/pulls?state=open")) {
          return failedLookup === "pulls"
            ? new Response("lookup failed", { status: 500 })
            : new Response(JSON.stringify([]), { status: 200 });
        }
        if (url.includes("/runs?")) {
          if (url.includes("deploy.yml")) {
            return failedLookup === "deploy"
              ? new Response("lookup failed", { status: 500 })
              : new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });
          }
          return new Response(
            JSON.stringify({
              workflow_runs: [{ status: "completed", conclusion: "success" }],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith("/dispatches")) {
          dispatchUrls.push(url);
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected URL: ${url}`);
      });
      vi.stubGlobal("fetch", fetchMock);
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const { env } = createMockEnv({
        NEXON_OPEN_API_KEY: "nx_test",
        GITHUB_DISPATCH_TOKEN: "ghp_test_token",
      });

      await worker.scheduled(
        createScheduledController("2026-12-29T00:07:00Z"),
        env,
        createExecutionContext(),
      );

      expect(dispatchUrls).toEqual([]);
      const entries = [...logSpy.mock.calls, ...errorSpy.mock.calls].map(([message]) =>
        JSON.parse(String(message)),
      );
      expect(entries).toContainEqual(
        expect.objectContaining({
          workflow: "sync-events.yml",
          outcome: failedLookup === "pulls" ? "open_pr_check_failed" : "deploy_check_failed",
        }),
      );
      logSpy.mockRestore();
      errorSpy.mockRestore();
    };

    await runScenario("pulls");
    await runScenario("deploy");
  });

  it("skips sync-test.yml on :15 when blocked_403 and falls back to Actions on :00", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/testworld/main")) {
        return new Response("Forbidden", { status: 403 });
      }
      const nexon = mockNexonUnchanged(url);
      if (nexon) return nexon;
      if (url.includes("/runs?")) {
        return new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });
      }
      if (url.endsWith("/dispatches")) {
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const { env } = createMockEnv({
      NEXON_OPEN_API_KEY: "nx_test",
      GITHUB_DISPATCH_TOKEN: "ghp_test_token",
    });

    // :15 -> no dispatch
    await worker.scheduled(
      createScheduledController("2026-12-29T00:15:00Z"),
      env,
      createExecutionContext(),
    );
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).includes("/dispatches")),
    ).toBe(false);

    // :00 -> hourly fallback dispatches sync-test.yml
    await worker.scheduled(
      createScheduledController("2026-12-29T01:00:00Z"),
      env,
      createExecutionContext(),
    );
    const dispatches = fetchMock.mock.calls
      .map(([u]) => String(u))
      .filter((u) => u.endsWith("/dispatches"));
    expect(dispatches).toEqual([
      "https://api.github.com/repos/yunyun-page/maple-core/actions/workflows/sync-test.yml/dispatches",
    ]);
  });

  it("fails loudly with noRetry when GITHUB_DISPATCH_TOKEN is missing for fallback/scheduled slots", async () => {
    const fetchMock = vi.fn(async () => new Response("Forbidden", { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const controller = createScheduledController("2026-12-29T02:00:00Z");

    const { env } = createMockEnv();
    await expect(
      worker.scheduled(controller, env, createExecutionContext()),
    ).rejects.toBeInstanceOf(MissingDispatchTokenError);

    expect(controller.noRetry).toHaveBeenCalledTimes(1);
    const errors = errorSpy.mock.calls.map(([msg]) => JSON.parse(String(msg)));
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          workflow: "sync-events.yml",
          outcome: "missing_token",
        }),
        expect.objectContaining({
          workflow: "sync-live.yml",
          outcome: "missing_token",
        }),
        expect.objectContaining({
          workflow: "sync-test.yml",
          outcome: "missing_token",
        }),
      ]),
    );
  });

  it("runs direct scheduled push evaluation on 21:00 KST and dispatches weekly sync-job-stats.yml", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString();
      const nexon = mockNexonUnchanged(url);
      if (nexon) return nexon;
      if (url.includes("/runs?")) {
        return new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });
      }
      if (url.endsWith("/dispatches")) {
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const { env } = createMockEnv({
      NEXON_OPEN_API_KEY: "nx_test",
      GITHUB_DISPATCH_TOKEN: "ghp_test_token",
    });

    await expect(
      worker.scheduled(
        createScheduledController("2026-12-28T18:00:00Z"),
        env,
        createExecutionContext(),
      ),
    ).resolves.toBeUndefined();

    expect(logSpy.mock.calls.map(([m]) => JSON.parse(String(m)))).toContainEqual(
      expect.objectContaining({
        event: "cron_dispatch",
        workflow: "sync-job-stats.yml",
        outcome: "dispatched",
      }),
    );

    await expect(
      worker.scheduled(
        createScheduledController("2026-12-30T12:00:00Z"),
        env,
        createExecutionContext(),
      ),
    ).resolves.toBeUndefined();
  });

  it("handles non-2xx active-run check, 5xx dispatch, and network errors without throwing", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { env } = createMockEnv({
      NEXON_OPEN_API_KEY: "nx_test",
      GITHUB_DISPATCH_TOKEN: "ghp_test_token",
    });

    const withNewEvent = (
      ghHandler: (url: string) => Promise<Response>,
    ) =>
      vi.fn(async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/notice-event")) {
          return new Response(
            JSON.stringify({
              event_notice: [{ notice_id: 99999, title: "새 이벤트" }],
            }),
            { status: 200 },
          );
        }
        const nexon = mockNexonUnchanged(url);
        if (nexon) return nexon;
        return ghHandler(url);
      });

    vi.stubGlobal(
      "fetch",
      withNewEvent(async () => new Response("Bad credentials", { status: 401 })),
    );
    await expect(
      worker.scheduled(
        createScheduledController("2026-12-29T00:07:00Z"),
        env,
        createExecutionContext(),
      ),
    ).resolves.toBeUndefined();
    expect(JSON.parse(String(errorSpy.mock.calls.at(-1)?.[0]))).toMatchObject({
      outcome: "active_check_failed",
      activeRunStatus: 401,
    });

    vi.stubGlobal(
      "fetch",
      withNewEvent(async (url) => {
        if (url.includes("/pulls?state=open")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (url.includes("/runs?")) {
          return new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });
        }
        return new Response("Service Unavailable", { status: 503 });
      }),
    );
    await expect(
      worker.scheduled(
        createScheduledController("2026-12-29T00:07:00Z"),
        env,
        createExecutionContext(),
      ),
    ).resolves.toBeUndefined();
    expect(JSON.parse(String(errorSpy.mock.calls.at(-1)?.[0]))).toMatchObject({
      outcome: "dispatch_failed",
      dispatchStatus: 503,
    });

    vi.stubGlobal(
      "fetch",
      withNewEvent(async () => {
        throw new TypeError("network down");
      }),
    );
    await expect(
      worker.scheduled(
        createScheduledController("2026-12-29T00:07:00Z"),
        env,
        createExecutionContext(),
      ),
    ).resolves.toBeUndefined();
    expect(JSON.parse(String(errorSpy.mock.calls.at(-1)?.[0]))).toMatchObject({
      outcome: "error",
      error: "network down",
    });
  });
});
