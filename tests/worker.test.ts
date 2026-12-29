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

function createMockEnv(overrides?: { GITHUB_DISPATCH_TOKEN?: string }) {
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
  it("routes every scheduled slot cleanly on the hour without colliding push and event sync", () => {
    // Daily 21:00 KST = 12:00 UTC (Wednesday)
    expect(resolveScheduledTasks(Date.parse("2026-12-30T12:00:00Z"))).toEqual({
      runPushDispatch: true,
      workflows: ["sync-live.yml", "sync-test.yml"],
    });

    // Sunday 19:00 KST = 10:00 UTC (Sunday)
    expect(resolveScheduledTasks(Date.parse("2026-12-27T10:00:00Z"))).toEqual({
      runPushDispatch: true,
      workflows: ["sync-live.yml", "sync-test.yml"],
    });

    // Hourly :00 -> sync-live.yml + sync-test.yml
    expect(resolveScheduledTasks(Date.parse("2026-12-29T00:00:00Z"))).toEqual({
      runPushDispatch: false,
      workflows: ["sync-live.yml", "sync-test.yml"],
    });

    // Every 3h at :00 UTC (hour % 3 === 2) -> adds sync-events.yml
    expect(resolveScheduledTasks(Date.parse("2026-12-29T02:00:00Z"))).toEqual({
      runPushDispatch: false,
      workflows: ["sync-live.yml", "sync-test.yml", "sync-events.yml"],
    });
    expect(resolveScheduledTasks(Date.parse("2026-12-29T11:00:00Z"))).toEqual({
      runPushDispatch: false,
      workflows: ["sync-live.yml", "sync-test.yml", "sync-events.yml"],
    });

    // Tuesday 03:00 KST = Monday 18:00 UTC -> adds sync-job-stats.yml
    expect(resolveScheduledTasks(Date.parse("2026-12-28T18:00:00Z"))).toEqual({
      runPushDispatch: false,
      workflows: ["sync-live.yml", "sync-test.yml", "sync-job-stats.yml"],
    });

    // Non-:00 slot -> no-op
    expect(resolveScheduledTasks(Date.parse("2026-12-29T03:15:00Z"))).toEqual({
      runPushDispatch: false,
      workflows: [],
    });
  });
});

describe("Cloudflare Worker hybrid scheduled handler", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("dispatches sync-live.yml and sync-test.yml via ctx.waitUntil when no active runs exist", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/runs?")) {
        return new Response(
          JSON.stringify({ total_count: 0, workflow_runs: [] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/dispatches")) {
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const ctx = createExecutionContext();
    const { env } = createMockEnv({ GITHUB_DISPATCH_TOKEN: "ghp_test_live" });
    await worker.scheduled(
      createScheduledController("2026-12-29T00:00:00Z"),
      env,
      ctx,
    );

    expect(ctx.waitUntil).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(6);
    const dispatchUrls = fetchMock.mock.calls
      .map(([url]) => String(url))
      .filter((url) => url.endsWith("/dispatches"));
    expect(dispatchUrls).toEqual([
      "https://api.github.com/repos/yunyun-page/maple-core/actions/workflows/sync-live.yml/dispatches",
      "https://api.github.com/repos/yunyun-page/maple-core/actions/workflows/sync-test.yml/dispatches",
    ]);
    const logs = logSpy.mock.calls.map(([msg]) => JSON.parse(String(msg)));
    expect(logs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: "cron_dispatch",
          workflow: "sync-live.yml",
          outcome: "dispatched",
        }),
        expect.objectContaining({
          event: "cron_dispatch",
          workflow: "sync-test.yml",
          outcome: "dispatched",
        }),
      ]),
    );
  });

  it("skips workflow dispatch when an active in_progress or queued run already exists", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("status=queued")) {
        return new Response(
          JSON.stringify({ total_count: 1, workflow_runs: [{ id: 42 }] }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ total_count: 0, workflow_runs: [] }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const { env } = createMockEnv({ GITHUB_DISPATCH_TOKEN: "ghp_test_token" });
    await worker.scheduled(
      createScheduledController("2026-12-29T00:00:00Z"),
      env,
      createExecutionContext(),
    );

    expect(fetchMock).toHaveBeenCalledTimes(4);
    const logs = logSpy.mock.calls.map(([msg]) => JSON.parse(String(msg)));
    expect(logs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          workflow: "sync-live.yml",
          activeRunCheck: "active_queued",
          outcome: "skipped_active_run",
        }),
        expect.objectContaining({
          workflow: "sync-test.yml",
          activeRunCheck: "active_queued",
          outcome: "skipped_active_run",
        }),
      ]),
    );
  });

  it("fails loudly with noRetry when GITHUB_DISPATCH_TOKEN is missing for workflow slots", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const controller = createScheduledController("2026-12-29T02:00:00Z");

    const { env } = createMockEnv();
    await expect(
      worker.scheduled(controller, env, createExecutionContext()),
    ).rejects.toBeInstanceOf(MissingDispatchTokenError);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(controller.noRetry).toHaveBeenCalledTimes(1);
    const errors = errorSpy.mock.calls.map(([msg]) => JSON.parse(String(msg)));
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          workflow: "sync-live.yml",
          outcome: "missing_token",
        }),
        expect.objectContaining({
          workflow: "sync-test.yml",
          outcome: "missing_token",
        }),
        expect.objectContaining({
          workflow: "sync-events.yml",
          outcome: "missing_token",
        }),
      ]),
    );
  });

  it("runs direct scheduled push evaluation on 21:00 KST and dispatches hourly workflows", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/runs?")) {
        return new Response(
          JSON.stringify({ total_count: 0, workflow_runs: [] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/dispatches")) {
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const { env } = createMockEnv({ GITHUB_DISPATCH_TOKEN: "ghp_test_token" });
    await expect(
      worker.scheduled(
        createScheduledController("2026-12-30T12:00:00Z"),
        env,
        createExecutionContext(),
      ),
    ).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledTimes(6);
    const logs = logSpy.mock.calls.map(([msg]) => JSON.parse(String(msg)));
    expect(logs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: "cron_dispatch",
          workflow: "sync-live.yml",
          outcome: "dispatched",
        }),
        expect.objectContaining({
          event: "cron_dispatch",
          workflow: "sync-test.yml",
          outcome: "dispatched",
        }),
      ]),
    );
  });

  it("treats non-:00 ticks as a no-op without requiring GITHUB_DISPATCH_TOKEN", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { env } = createMockEnv();
    await expect(
      worker.scheduled(
        createScheduledController("2026-12-29T00:15:00Z"),
        env,
        createExecutionContext(),
      ),
    ).resolves.toBeUndefined();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("handles non-2xx active-run check, 5xx dispatch, and network errors without throwing", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { env } = createMockEnv({ GITHUB_DISPATCH_TOKEN: "ghp_test_token" });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Bad credentials", { status: 401 })),
    );
    await expect(
      worker.scheduled(
        createScheduledController("2026-12-29T00:00:00Z"),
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
      vi.fn(async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/runs?")) {
          return new Response(
            JSON.stringify({ total_count: 0, workflow_runs: [] }),
            { status: 200 },
          );
        }
        return new Response("Service Unavailable", { status: 503 });
      }),
    );
    await expect(
      worker.scheduled(
        createScheduledController("2026-12-29T00:00:00Z"),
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
      vi.fn(async () => {
        throw new TypeError("network down");
      }),
    );
    await expect(
      worker.scheduled(
        createScheduledController("2026-12-29T00:00:00Z"),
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
