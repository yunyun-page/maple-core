import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  dispatchScheduledPushPayload,
  handlePushApiRequest,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type D1ResultLike,
  type PushApiEnv,
} from "@/lib/pushWorkerApi";
import { base64UrlEncode } from "@/lib/webPush";
import {
  buildMinorPatchAlert,
  evaluateScheduledAlerts,
} from "@/lib/pushScheduler";
import type { MapleEventItem } from "@/lib/eventSchema";

interface StoredSubscription {
  endpoint_hash: string;
  endpoint_url: string;
  p256dh: string;
  auth: string;
  prefs_json: string;
  created_at: string;
  updated_at: string;
}

interface StoredDelivery {
  endpoint_hash: string;
  event_key: string;
  sent_at: string;
}

class InMemoryPushD1 implements D1DatabaseLike {
  subscriptions = new Map<string, StoredSubscription>();
  deliveries = new Map<string, StoredDelivery>();

  prepare(query: string): D1PreparedStatementLike {
    const normalized = query.replace(/\s+/g, " ").trim();
    return this.createStatement(normalized, []);
  }

  private createStatement(
    sql: string,
    params: unknown[],
  ): D1PreparedStatementLike {
    return {
      bind: (...values: unknown[]) => this.createStatement(sql, values),
      first: async <T = Record<string, unknown>>(): Promise<T | null> => {
        const res = await this.execute<T>(sql, params);
        return res.results?.[0] ?? null;
      },
      run: async (): Promise<D1ResultLike> => {
        return this.execute(sql, params);
      },
      all: async <T = Record<string, unknown>>(): Promise<D1ResultLike<T>> => {
        return this.execute<T>(sql, params);
      },
    };
  }

  private async execute<T = Record<string, unknown>>(
    sql: string,
    params: unknown[],
  ): Promise<D1ResultLike<T>> {
    if (sql.startsWith("INSERT INTO push_subscriptions")) {
      const [
        endpoint_hash,
        endpoint_url,
        p256dh,
        auth,
        prefs_json,
        created_at,
        updated_at,
      ] = params as string[];
      const existing = this.subscriptions.get(endpoint_hash);
      this.subscriptions.set(endpoint_hash, {
        endpoint_hash,
        endpoint_url,
        p256dh,
        auth,
        prefs_json,
        created_at: existing?.created_at ?? created_at,
        updated_at,
      });
      return { success: true, results: [], meta: { changes: 1 } };
    }

    if (
      sql ===
      "SELECT prefs_json FROM push_subscriptions WHERE endpoint_hash = ?"
    ) {
      const row = this.subscriptions.get(params[0] as string);
      return {
        success: true,
        results: row ? ([{ prefs_json: row.prefs_json }] as T[]) : [],
      };
    }

    if (
      sql.startsWith(
        "SELECT endpoint_hash, endpoint_url, p256dh, auth, prefs_json FROM push_subscriptions WHERE endpoint_hash = ?",
      )
    ) {
      const row = this.subscriptions.get(params[0] as string);
      return {
        success: true,
        results: row ? ([{ ...row }] as T[]) : [],
      };
    }

    if (
      sql ===
      "UPDATE push_subscriptions SET prefs_json = ?, updated_at = ? WHERE endpoint_hash = ?"
    ) {
      const [prefs_json, updated_at, endpoint_hash] = params as string[];
      const existing = this.subscriptions.get(endpoint_hash);
      if (existing) {
        this.subscriptions.set(endpoint_hash, {
          ...existing,
          prefs_json,
          updated_at,
        });
        return { success: true, results: [], meta: { changes: 1 } };
      }
      return { success: true, results: [], meta: { changes: 0 } };
    }

    if (sql === "DELETE FROM push_subscriptions WHERE endpoint_hash = ?") {
      const deleted = this.subscriptions.delete(params[0] as string);
      return {
        success: true,
        results: [],
        meta: { changes: deleted ? 1 : 0 },
      };
    }

    if (sql === "DELETE FROM push_deliveries WHERE endpoint_hash = ?") {
      const hash = params[0] as string;
      let removed = 0;
      for (const [key, item] of this.deliveries.entries()) {
        if (item.endpoint_hash === hash) {
          this.deliveries.delete(key);
          removed += 1;
        }
      }
      return { success: true, results: [], meta: { changes: removed } };
    }

    if (
      sql.startsWith(
        "SELECT endpoint_hash, endpoint_url, p256dh, auth, prefs_json FROM push_subscriptions WHERE endpoint_hash > ? ORDER BY endpoint_hash ASC LIMIT ?",
      )
    ) {
      const cursor = params[0] as string;
      const limit = params[1] as number;
      const rows = Array.from(this.subscriptions.values())
        .filter((row) => row.endpoint_hash > cursor)
        .sort((a, b) => a.endpoint_hash.localeCompare(b.endpoint_hash))
        .slice(0, limit);
      return { success: true, results: rows as T[] };
    }

    if (
      sql.startsWith(
        "SELECT endpoint_hash, endpoint_url, p256dh, auth, prefs_json FROM push_subscriptions ORDER BY endpoint_hash ASC LIMIT ?",
      )
    ) {
      const limit = params[0] as number;
      const rows = Array.from(this.subscriptions.values())
        .sort((a, b) => a.endpoint_hash.localeCompare(b.endpoint_hash))
        .slice(0, limit);
      return { success: true, results: rows as T[] };
    }

    if (
      sql ===
      "SELECT sent_at FROM push_deliveries WHERE endpoint_hash = ? AND event_key = ?"
    ) {
      const [endpoint_hash, event_key] = params as string[];
      const row = this.deliveries.get(`${endpoint_hash}::${event_key}`);
      return {
        success: true,
        results: row ? ([{ sent_at: row.sent_at }] as T[]) : [],
      };
    }

    if (sql.startsWith("UPDATE push_deliveries SET sent_at = ?")) {
      const [sent_at, endpoint_hash, event_key, reservation] = params as string[];
      const key = `${endpoint_hash}::${event_key}`;
      const row = this.deliveries.get(key);
      if (row?.sent_at === reservation) {
        row.sent_at = sent_at;
        return { success: true, results: [], meta: { changes: 1 } };
      }
      return { success: true, results: [], meta: { changes: 0 } };
    }

    if (
      sql ===
      "DELETE FROM push_deliveries WHERE endpoint_hash = ? AND event_key = ? AND sent_at = ?"
    ) {
      const [endpoint_hash, event_key, sent_at] = params as string[];
      const key = `${endpoint_hash}::${event_key}`;
      const row = this.deliveries.get(key);
      if (row?.sent_at === sent_at) {
        this.deliveries.delete(key);
        return { success: true, results: [], meta: { changes: 1 } };
      }
      return { success: true, results: [], meta: { changes: 0 } };
    }

    if (sql.startsWith("INSERT OR IGNORE INTO push_deliveries")) {
      const [endpoint_hash, event_key, sent_at] = params as string[];
      const key = `${endpoint_hash}::${event_key}`;
      if (!this.deliveries.has(key)) {
        this.deliveries.set(key, { endpoint_hash, event_key, sent_at });
        return { success: true, results: [], meta: { changes: 1 } };
      }
      return { success: true, results: [], meta: { changes: 0 } };
    }

    throw new Error(`Unhandled SQL in InMemoryPushD1: ${sql}`);
  }
}

let vapidPublicKey = "";
let vapidPrivateKey = "";

async function generateUaKeys(): Promise<{ p256dh: string; auth: string }> {
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const rawPub = new Uint8Array(
    await crypto.subtle.exportKey("raw", keyPair.publicKey),
  );
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return {
    p256dh: base64UrlEncode(rawPub),
    auth: base64UrlEncode(auth),
  };
}

function makeEnv(db: InMemoryPushD1): PushApiEnv {
  return {
    DB: db,
    VAPID_PUBLIC_KEY: vapidPublicKey,
    VAPID_PRIVATE_KEY: vapidPrivateKey,
    VAPID_SUBJECT: "https://maplecore.yunyun.page",
  };
}

function makeJsonRequest(
  path: string,
  method: string,
  body?: unknown,
  headers?: Record<string, string>,
): Request {
  return new Request(`https://maplecore.yunyun.page${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(headers ?? {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

beforeAll(async () => {
  const vapidPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const rawPub = new Uint8Array(
    await crypto.subtle.exportKey("raw", vapidPair.publicKey),
  );
  const privJwk = await crypto.subtle.exportKey("jwk", vapidPair.privateKey);
  vapidPublicKey = base64UrlEncode(rawPub);
  vapidPrivateKey = privJwk.d!;
});

describe("handlePushApiRequest", () => {
  it("reports VAPID availability and returns 503 on subscribe when unconfigured", async () => {
    const disabledRes = await handlePushApiRequest(
      new Request("https://maplecore.yunyun.page/api/push/vapid-public-key"),
      {},
    );
    expect(disabledRes.status).toBe(200);
    expect(disabledRes.headers.get("Cache-Control")).toBe("no-store");
    expect(await disabledRes.json()).toEqual({
      enabled: false,
      publicKey: null,
    });

    const unconfiguredSub = await handlePushApiRequest(
      makeJsonRequest("/api/push/subscribe", "POST", {}),
      {},
    );
    expect(unconfiguredSub.status).toBe(503);

    const db = new InMemoryPushD1();
    const enabledRes = await handlePushApiRequest(
      new Request("https://maplecore.yunyun.page/api/push/vapid-public-key"),
      makeEnv(db),
    );
    expect(enabledRes.status).toBe(200);
    expect(await enabledRes.json()).toEqual({
      enabled: true,
      publicKey: vapidPublicKey,
    });
  });

  it("handles subscribe, preference update, test push, and unsubscribe lifecycle", async () => {
    const db = new InMemoryPushD1();
    const env = makeEnv(db);
    const keys = await generateUaKeys();
    const endpoint = "https://fcm.googleapis.com/fcm/send/user-lifecycle";

    // Reject disallowed endpoint
    const badRes = await handlePushApiRequest(
      makeJsonRequest("/api/push/subscribe", "POST", {
        endpoint: "https://evil.example.com/push",
        keys,
      }),
      env,
    );
    expect(badRes.status).toBe(400);

    // Subscribe with defaults
    const subRes = await handlePushApiRequest(
      makeJsonRequest("/api/push/subscribe", "POST", {
        endpoint,
        keys,
      }),
      env,
    );
    expect(subRes.status).toBe(200);
    expect(subRes.headers.get("Cache-Control")).toBe("no-store");
    const subBody = (await subRes.json()) as {
      ok: boolean;
      preferences: Record<string, boolean>;
    };
    expect(subBody.ok).toBe(true);
    expect(subBody.preferences.minor_patch).toBe(true);
    expect(subBody.preferences.weekly_reset).toBe(false);
    expect(db.subscriptions.size).toBe(1);

    // Patch preferences
    const patchRes = await handlePushApiRequest(
      makeJsonRequest("/api/push/preferences", "PATCH", {
        endpoint,
        preferences: { weekly_reset: true, quiet_hours: false },
      }),
      env,
    );
    expect(patchRes.status).toBe(200);
    const patchBody = (await patchRes.json()) as {
      ok: boolean;
      preferences: Record<string, boolean>;
    };
    expect(patchBody.preferences.weekly_reset).toBe(true);
    expect(patchBody.preferences.quiet_hours).toBe(false);
    expect(patchBody.preferences.minor_patch).toBe(true);

    // Test push succeeds
    const pushFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("", { status: 201 }));
    const testRes = await handlePushApiRequest(
      makeJsonRequest("/api/push/test", "POST", { endpoint }),
      env,
      pushFetch,
    );
    expect(testRes.status).toBe(200);
    expect(pushFetch).toHaveBeenCalledTimes(1);

    // Unsubscribe removes subscription
    const unsubRes = await handlePushApiRequest(
      makeJsonRequest("/api/push/unsubscribe", "POST", { endpoint }),
      env,
    );
    expect(unsubRes.status).toBe(200);
    expect(db.subscriptions.size).toBe(0);

    // Test push on missing subscription returns 404
    const missingTestRes = await handlePushApiRequest(
      makeJsonRequest("/api/push/test", "POST", { endpoint }),
      env,
      pushFetch,
    );
    expect(missingTestRes.status).toBe(404);
  });

  it("rejects non-JSON, cross-origin, and oversized mutation requests", async () => {
    const db = new InMemoryPushD1();
    const env = makeEnv(db);
    const keys = await generateUaKeys();
    const endpoint = "https://fcm.googleapis.com/fcm/send/security";

    const wrongType = await handlePushApiRequest(
      makeJsonRequest(
        "/api/push/subscribe",
        "POST",
        { endpoint, keys },
        { "Content-Type": "text/plain" },
      ),
      env,
    );
    expect(wrongType.status).toBe(415);

    const crossOrigin = await handlePushApiRequest(
      makeJsonRequest(
        "/api/push/subscribe",
        "POST",
        { endpoint, keys },
        { Origin: "https://evil.example" },
      ),
      env,
    );
    expect(crossOrigin.status).toBe(403);

    const oversized = await handlePushApiRequest(
      makeJsonRequest("/api/push/subscribe", "POST", {
        endpoint,
        keys,
        padding: "x".repeat(17 * 1024),
      }),
      env,
    );
    expect(oversized.status).toBe(413);
    expect(db.subscriptions.size).toBe(0);
  });

  it("rate limits mutation requests by Cloudflare client IP", async () => {
    const makeRequest = () =>
      makeJsonRequest(
        "/api/push/unsubscribe",
        "POST",
        { endpoint: "https://fcm.googleapis.com/fcm/send/rate-limit" },
        { "cf-connecting-ip": "203.0.113.10" },
      );

    for (let index = 0; index < 60; index += 1) {
      const response = await handlePushApiRequest(makeRequest(), {});
      expect(response.status).not.toBe(429);
    }

    const limited = await handlePushApiRequest(makeRequest(), {});
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).not.toBeNull();
  });

  it("enforces Bearer auth, deduplication, quiet hours, and 410 cleanup on internal dispatch", async () => {
    const db = new InMemoryPushD1();
    const env = makeEnv(db);
    const keysA = await generateUaKeys();
    const keysB = await generateUaKeys();
    const keysC = await generateUaKeys();

    const endpointA = "https://fcm.googleapis.com/fcm/send/sub-a";
    const endpointB = "https://fcm.googleapis.com/fcm/send/sub-b";
    const endpointC = "https://fcm.googleapis.com/fcm/send/sub-c";

    // A: minor_patch=true, quiet_hours=true
    await handlePushApiRequest(
      makeJsonRequest("/api/push/subscribe", "POST", {
        endpoint: endpointA,
        keys: keysA,
        preferences: { minor_patch: true, quiet_hours: true },
      }),
      env,
    );
    // B: minor_patch=true, quiet_hours=false (will return 410 Gone)
    await handlePushApiRequest(
      makeJsonRequest("/api/push/subscribe", "POST", {
        endpoint: endpointB,
        keys: keysB,
        preferences: { minor_patch: true, quiet_hours: false },
      }),
      env,
    );
    // C: minor_patch=false
    await handlePushApiRequest(
      makeJsonRequest("/api/push/subscribe", "POST", {
        endpoint: endpointC,
        keys: keysC,
        preferences: { minor_patch: false, quiet_hours: false },
      }),
      env,
    );

    // Internal HTTP dispatch endpoint is removed (push runs directly inside scheduled())
    const removedRes = await handlePushApiRequest(
      makeJsonRequest("/api/internal/push-dispatch", "POST", {
        eventKey: "minor_patch:99",
        topic: "minor_patch",
        title: "패치",
        body: "내용",
      }),
      env,
    );
    expect(removedRes.status).toBe(404);

    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const target = String(input);
      if (target === endpointB) {
        return new Response("Gone", { status: 410 });
      }
      return new Response("", { status: 201 });
    });

    // KST 02:00 (UTC 17:00) => quiet hours active:
    // A skipped (quiet_hours), B removed (410), C skipped (topic disabled)
    const quietMs = Date.parse("2026-12-27T17:00:00Z");
    const quietRes = await dispatchScheduledPushPayload(
      env,
      {
        eventKey: "minor_patch:99",
        topic: "minor_patch",
        title: "패치",
        body: "내용",
        url: "/patches/99",
      },
      { fetchImpl: fetchMock, nowMs: quietMs },
    );
    expect(quietRes).toEqual({
      eventKey: "minor_patch:99",
      topic: "minor_patch",
      pages: 1,
      sent: 0,
      skipped: 2,
      removed: 1,
      failed: 0,
      truncated: false,
    });
    // B was cleaned up from D1
    expect(db.subscriptions.size).toBe(2);

    // Daytime KST 14:00 (UTC 05:00) => A receives push, C still skipped
    const daytimeMs = Date.parse("2026-12-27T05:00:00Z");
    const dayRes = await dispatchScheduledPushPayload(
      env,
      {
        eventKey: "minor_patch:99",
        topic: "minor_patch",
        title: "패치",
        body: "내용",
        url: "/patches/99",
      },
      { fetchImpl: fetchMock, nowMs: daytimeMs },
    );
    expect(dayRes).toEqual({
      eventKey: "minor_patch:99",
      topic: "minor_patch",
      pages: 1,
      sent: 1,
      skipped: 1,
      removed: 0,
      failed: 0,
      truncated: false,
    });

    // Re-running same eventKey deduplicates A via push_deliveries
    const dupRes = await dispatchScheduledPushPayload(
      env,
      {
        eventKey: "minor_patch:99",
        topic: "minor_patch",
        title: "패치",
        body: "내용",
        url: "/patches/99",
      },
      { fetchImpl: fetchMock, nowMs: daytimeMs },
    );
    expect(dupRes).toEqual({
      eventKey: "minor_patch:99",
      topic: "minor_patch",
      pages: 1,
      sent: 0,
      skipped: 2,
      removed: 0,
      failed: 0,
      truncated: false,
    });
  });

  it("paginates through all subscriptions with cursor via dispatchScheduledPushPayload", async () => {
    const db = new InMemoryPushD1();
    const env = makeEnv(db);
    const deliveredEndpoints: string[] = [];

    for (let i = 1; i <= 5; i++) {
      const keys = await generateUaKeys();
      await handlePushApiRequest(
        makeJsonRequest("/api/push/subscribe", "POST", {
          endpoint: `https://fcm.googleapis.com/fcm/send/paginated-${i}`,
          keys,
          preferences: { minor_patch: true, quiet_hours: false },
        }),
        env,
      );
    }

    const pushServiceFetch = vi.fn<typeof fetch>(async (input) => {
      deliveredEndpoints.push(String(input));
      return new Response("", { status: 201 });
    });

    const summary = await dispatchScheduledPushPayload(
      env,
      {
        eventKey: "minor_patch:paginated",
        topic: "minor_patch",
        title: "페이지네이션 테스트",
        body: "모든 구독자에게 정확히 1회 발송",
        url: "/patches/1",
      },
      {
        pageSize: 2,
        fetchImpl: pushServiceFetch,
        nowMs: Date.parse("2026-12-27T05:00:00Z"),
      },
    );

    expect(summary).toEqual({
      eventKey: "minor_patch:paginated",
      topic: "minor_patch",
      pages: 3,
      sent: 5,
      skipped: 0,
      removed: 0,
      failed: 0,
      truncated: false,
    });
    expect(new Set(deliveredEndpoints).size).toBe(5);
  });
  async function subscribeForDispatch(
    db: InMemoryPushD1,
    env: PushApiEnv,
    endpoint: string,
  ): Promise<void> {
    const keys = await generateUaKeys();
    const response = await handlePushApiRequest(
      makeJsonRequest("/api/push/subscribe", "POST", {
        endpoint,
        keys,
        preferences: { minor_patch: true, quiet_hours: false },
      }),
      env,
    );
    expect(response.status).toBe(200);
    expect(db.subscriptions.size).toBeGreaterThan(0);
  }

  const reliabilityPayload = {
    eventKey: "minor_patch:reliability",
    topic: "minor_patch" as const,
    title: " reliability ",
    body: "delivery reliability",
    url: "/patches/",
  };
  const reliabilityNowMs = Date.parse("2026-12-27T05:00:00Z");

  it("returns a continuation cursor for subscriptions beyond maxPages", async () => {
    const db = new InMemoryPushD1();
    const env = makeEnv(db);
    for (let index = 1; index <= 3; index += 1) {
      await subscribeForDispatch(
        db,
        env,
        `https://fcm.googleapis.com/fcm/send/continuation-${index}`,
      );
    }
    const pushFetch = vi.fn<typeof fetch>(async () => new Response("", { status: 201 }));
    const options = {
      pageSize: 2,
      maxPages: 1,
      fetchImpl: pushFetch,
      nowMs: reliabilityNowMs,
    };

    const first = await dispatchScheduledPushPayload(env, reliabilityPayload, options);
    expect(first).toMatchObject({ sent: 2, truncated: true });
    expect(first.nextCursor).toBeTypeOf("string");

    const second = await dispatchScheduledPushPayload(env, reliabilityPayload, {
      ...options,
      cursor: first.nextCursor ?? null,
    });
    expect(second).toMatchObject({ sent: 1, truncated: false });
    expect(second.nextCursor).toBeUndefined();
    expect(pushFetch).toHaveBeenCalledTimes(3);
  });

  it("allows only one network push when dispatches race for the same delivery", async () => {
    const db = new InMemoryPushD1();
    const env = makeEnv(db);
    await subscribeForDispatch(
      db,
      env,
      "https://fcm.googleapis.com/fcm/send/concurrent-delivery",
    );
    const pushFetch = vi.fn<typeof fetch>(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      return new Response("", { status: 201 });
    });

    const [first, second] = await Promise.all([
      dispatchScheduledPushPayload(env, reliabilityPayload, {
        fetchImpl: pushFetch,
        nowMs: reliabilityNowMs,
      }),
      dispatchScheduledPushPayload(env, reliabilityPayload, {
        fetchImpl: pushFetch,
        nowMs: reliabilityNowMs,
      }),
    ]);

    expect(pushFetch).toHaveBeenCalledTimes(1);
    expect(first.sent + second.sent).toBe(1);
    expect(first.skipped + second.skipped).toBe(1);
  });

  it("releases a failed reservation so a later dispatch can retry", async () => {
    const db = new InMemoryPushD1();
    const env = makeEnv(db);
    await subscribeForDispatch(
      db,
      env,
      "https://fcm.googleapis.com/fcm/send/retry-delivery",
    );
    const pushFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("failed", { status: 500 }))
      .mockResolvedValueOnce(new Response("", { status: 201 }));

    const first = await dispatchScheduledPushPayload(env, reliabilityPayload, {
      fetchImpl: pushFetch,
      nowMs: reliabilityNowMs,
    });
    expect(first.failed).toBe(1);
    expect(db.deliveries.size).toBe(0);

    const second = await dispatchScheduledPushPayload(env, reliabilityPayload, {
      fetchImpl: pushFetch,
      nowMs: reliabilityNowMs,
    });
    expect(second.sent).toBe(1);
    expect(pushFetch).toHaveBeenCalledTimes(2);
  });

  it("retries an expired pending reservation after a crashed dispatch", async () => {
    const db = new InMemoryPushD1();
    const env = makeEnv(db);
    await subscribeForDispatch(
      db,
      env,
      "https://fcm.googleapis.com/fcm/send/stale-lease",
    );
    const endpointHash = [...db.subscriptions.keys()][0];
    db.deliveries.set(`${endpointHash}::${reliabilityPayload.eventKey}`, {
      endpoint_hash: endpointHash,
      event_key: reliabilityPayload.eventKey,
      sent_at: `pending:crash:${new Date(reliabilityNowMs - 16 * 60 * 1000).toISOString()}`,
    });
    const pushFetch = vi.fn<typeof fetch>(async () => new Response("", { status: 201 }));

    const result = await dispatchScheduledPushPayload(env, reliabilityPayload, {
      fetchImpl: pushFetch,
      nowMs: reliabilityNowMs,
    });

    expect(result.sent).toBe(1);
    expect(pushFetch).toHaveBeenCalledTimes(1);
  });
});

describe("pushScheduler alert evaluation", () => {
  it("evaluates event D-3/D-1, exchange D-1, weekly reset (Wed 21:00 KST), and Sunday Maple (Sun 19:00 KST)", () => {
    const sampleEvents: MapleEventItem[] = [
      {
        noticeId: 101,
        title: "겨울 코인샵 이벤트",
        url: "https://maplestory.nexon.com/News/Event/101",
        publishedAt: "2026-12-01",
        eventStart: "2026-12-01",
        eventEnd: "2026-12-26",
        exchangeEnd: "2026-12-28",
        exchangeEvidence: "12월 28일까지 교환 가능",
        summaryLines: [],
        requirements: [],
        updatedAt: "2026-12-27T00:00:00Z",
      },
      {
        noticeId: 102,
        title: "연말 출석 체크",
        url: "https://maplestory.nexon.com/News/Event/102",
        publishedAt: "2026-12-10",
        eventStart: "2026-12-10",
        eventEnd: "2026-12-30",
        exchangeEnd: null,
        exchangeEvidence: null,
        summaryLines: [],
        requirements: [],
        updatedAt: "2026-12-27T00:00:00Z",
      },
    ];

    // 2026-12-27 19:00 KST (Sunday) => UTC 10:00
    // Event 101: exchange_only, exchangeDaysLeft === 1
    // Event 102: active, eventDaysLeft === 3
    // Plus Sunday Maple reminder!
    const sundayAlerts = evaluateScheduledAlerts(
      sampleEvents,
      Date.parse("2026-12-27T10:00:00Z"),
    );
    expect(sundayAlerts.map((a) => a.topic)).toEqual([
      "reward_exchange_d1",
      "event_end_d1",
      "sunday_maple",
    ]);
    expect(sundayAlerts[0].eventKey).toBe("reward_exchange_d1:101:2026-12-28");
    expect(sundayAlerts[1].eventKey).toBe("event_end_d3:102:2026-12-30");
    expect(sundayAlerts[2].eventKey).toBe("sunday_maple:2026-12-27");

    // 2026-12-30 21:00 KST (Wednesday) => UTC 12:00
    const wednesdayAlerts = evaluateScheduledAlerts(
      [],
      Date.parse("2026-12-30T12:00:00Z"),
    );
    expect(wednesdayAlerts).toHaveLength(1);
    expect(wednesdayAlerts[0].topic).toBe("weekly_reset");
    expect(wednesdayAlerts[0].eventKey).toBe("weekly_reset:2026-12-30");
  });

  function makeSundayEvent(
    overrides: Partial<MapleEventItem> = {},
  ): MapleEventItem {
    return {
      noticeId: 1453,
      title: "썬데이 메이플 일요일 혜택",
      url: "https://maplestory.nexon.com/News/Event/1453",
      publishedAt: "2026-12-20",
      eventStart: "2026-12-27",
      eventEnd: "2026-12-27",
      exchangeEnd: null,
      exchangeEvidence: null,
      summaryLines: ["일요일 한정 황금 라이딩 혜택 안내"],
      requirements: [],
      contentHash: "hash-v1",
      updatedAt: "2026-12-27T00:00:00Z",
      ...overrides,
    };
  }

  it("emits sunday_maple_notice for an upcoming/active Sunday Maple event keyed by contentHash", () => {
    const upcoming = makeSundayEvent();

    // Saturday 10:00 KST (UTC 01:00) — Sunday event is upcoming.
    const saturdayAlerts = evaluateScheduledAlerts(
      [upcoming],
      Date.parse("2026-12-26T01:00:00Z"),
    );
    const saturdayNotice = saturdayAlerts.find(
      (a) => a.eventKey === "sunday_maple_notice:1453:hash-v1",
    );
    expect(saturdayNotice).toBeDefined();
    expect(saturdayNotice?.topic).toBe("sunday_maple");
    expect(saturdayNotice?.url).toBe("/sunday/1453");

    // Sunday 10:00 KST — the same event is active and still emits the notice.
    const sundayAlerts = evaluateScheduledAlerts(
      [upcoming],
      Date.parse("2026-12-27T01:00:00Z"),
    );
    expect(
      sundayAlerts.some((a) => a.eventKey === "sunday_maple_notice:1453:hash-v1"),
    ).toBe(true);
  });

  it("changes the sunday_maple_notice eventKey when contentHash changes on edit", () => {
    const nowMs = Date.parse("2026-12-27T01:00:00Z");
    const before = makeSundayEvent({ contentHash: "hash-v1" });
    const after = makeSundayEvent({ contentHash: "hash-v2" });

    const beforeAlerts = evaluateScheduledAlerts([before], nowMs);
    const afterAlerts = evaluateScheduledAlerts([after], nowMs);

    const beforeKey = beforeAlerts.find((a) =>
      a.eventKey.startsWith("sunday_maple_notice:1453:"),
    )?.eventKey;
    const afterKey = afterAlerts.find((a) =>
      a.eventKey.startsWith("sunday_maple_notice:1453:"),
    )?.eventKey;

    expect(beforeKey).toBe("sunday_maple_notice:1453:hash-v1");
    expect(afterKey).toBe("sunday_maple_notice:1453:hash-v2");
    expect(afterKey).not.toBe(beforeKey);
  });

  it("falls back to publishedAt in the sunday_maple_notice eventKey when contentHash is absent", () => {
    const event = makeSundayEvent({ contentHash: undefined });
    const alerts = evaluateScheduledAlerts(
      [event],
      Date.parse("2026-12-27T01:00:00Z"),
    );
    expect(
      alerts.some((a) => a.eventKey === "sunday_maple_notice:1453:2026-12-20"),
    ).toBe(true);
  });

  it("does not emit sunday_maple_notice for non-Sunday, cashshop, or ended events", () => {
    const nowMs = Date.parse("2026-12-27T01:00:00Z");
    const nonSunday = makeSundayEvent({ noticeId: 2001, title: "겨울 코인샵 이벤트" });
    const cashshop = makeSundayEvent({
      noticeId: 2002,
      title: "썬데이 메이플 캐시샵",
      eventCategory: "cashshop",
    });
    const ended = makeSundayEvent({
      noticeId: 2003,
      title: "썬데이 메이플 지난 주",
      eventStart: "2026-12-20",
      eventEnd: "2026-12-20",
    });

    const alerts = evaluateScheduledAlerts([nonSunday, cashshop, ended], nowMs);
    expect(
      alerts.filter((a) => a.eventKey.startsWith("sunday_maple_notice:")),
    ).toEqual([]);
  });

  it("enriches the Sunday 19:00 KST sunday_maple reminder with the active Sunday summary and a /sunday link", () => {
    const alerts = evaluateScheduledAlerts(
      [makeSundayEvent()],
      Date.parse("2026-12-27T10:00:00Z"), // Sunday 19:00 KST
    );

    const reminder = alerts.find((a) => a.eventKey === "sunday_maple:2026-12-27");
    expect(reminder).toBeDefined();
    expect(reminder?.topic).toBe("sunday_maple");
    expect(reminder?.body).toContain("일요일 한정 황금 라이딩 혜택 안내");
    expect(
      reminder?.url === "/sunday" || reminder?.url === "/sunday/1453",
    ).toBe(true);
    expect(reminder?.url).toContain("/sunday");
  });
});

describe("buildMinorPatchAlert", () => {
  it("builds a deduplicated minor_patch payload with a safe local URL", () => {
    const alert = buildMinorPatchAlert({
      noticeId: 777,
      title: "[패치완료] ver1.2.422 마이너 패치",
      publishedAt: "2026-12-20",
      url: "https://maplestory.nexon.com/News/Notice/777",
    });

    expect(alert).toMatchObject({
      eventKey: "minor_patch:777",
      topic: "minor_patch",
      url: "/patches/",
      tag: "minor-patch-777",
    });
    expect(alert.title).toContain("마이너 패치");
    expect(alert.body).toContain("2026-12-20");
  });
});
