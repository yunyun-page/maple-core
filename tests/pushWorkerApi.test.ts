import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  handlePushApiRequest,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type D1ResultLike,
  type PushApiEnv,
} from "@/lib/pushWorkerApi";
import { base64UrlEncode } from "@/lib/webPush";
import {
  dispatchNotificationPaginated,
  evaluateScheduledAlerts,
  parseDispatchArgs,
} from "../scripts/dispatch-push";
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
      "SELECT 1 AS delivered FROM push_deliveries WHERE endpoint_hash = ? AND event_key = ?"
    ) {
      const [endpoint_hash, event_key] = params as string[];
      const key = `${endpoint_hash}::${event_key}`;
      return {
        success: true,
        results: this.deliveries.has(key) ? ([{ delivered: 1 }] as T[]) : [],
      };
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
    VAPID_SUBJECT: "https://maplepatch.yunyun.page",
    INTERNAL_NOTIFY_SECRET: "super-secret-dispatch-token",
  };
}

function makeJsonRequest(
  path: string,
  method: string,
  body?: unknown,
  headers?: Record<string, string>,
): Request {
  return new Request(`https://maplepatch.yunyun.page${path}`, {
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
      new Request("https://maplepatch.yunyun.page/api/push/vapid-public-key"),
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
      new Request("https://maplepatch.yunyun.page/api/push/vapid-public-key"),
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

    // Unauthorized without valid secret
    const unauthRes = await handlePushApiRequest(
      makeJsonRequest("/api/internal/push-dispatch", "POST", {
        eventKey: "minor_patch:99",
        topic: "minor_patch",
        title: "패치",
        body: "내용",
      }),
      env,
    );
    expect(unauthRes.status).toBe(401);

    const wrongTokenRes = await handlePushApiRequest(
      makeJsonRequest(
        "/api/internal/push-dispatch",
        "POST",
        {
          eventKey: "minor_patch:99",
          topic: "minor_patch",
          title: "패치",
          body: "내용",
        },
        { Authorization: "Bearer wrong-token" },
      ),
      env,
    );
    expect(wrongTokenRes.status).toBe(401);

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
    const quietRes = await handlePushApiRequest(
      makeJsonRequest(
        "/api/internal/push-dispatch",
        "POST",
        {
          eventKey: "minor_patch:99",
          topic: "minor_patch",
          title: "패치",
          body: "내용",
        },
        { Authorization: `Bearer ${env.INTERNAL_NOTIFY_SECRET}` },
      ),
      env,
      fetchMock,
      quietMs,
    );
    expect(quietRes.status).toBe(200);
    expect(await quietRes.json()).toEqual({
      sent: 0,
      skipped: 2,
      removed: 1,
      failed: 0,
      nextCursor: null,
      done: true,
    });
    // B was cleaned up from D1
    expect(db.subscriptions.size).toBe(2);

    // Daytime KST 14:00 (UTC 05:00) => A receives push, C still skipped
    const daytimeMs = Date.parse("2026-12-27T05:00:00Z");
    const dayRes = await handlePushApiRequest(
      makeJsonRequest(
        "/api/internal/push-dispatch",
        "POST",
        {
          eventKey: "minor_patch:99",
          topic: "minor_patch",
          title: "패치",
          body: "내용",
        },
        { Authorization: `Bearer ${env.INTERNAL_NOTIFY_SECRET}` },
      ),
      env,
      fetchMock,
      daytimeMs,
    );
    expect(await dayRes.json()).toEqual({
      sent: 1,
      skipped: 1,
      removed: 0,
      failed: 0,
      nextCursor: null,
      done: true,
    });

    // Re-running same eventKey deduplicates A via push_deliveries
    const dupRes = await handlePushApiRequest(
      makeJsonRequest(
        "/api/internal/push-dispatch",
        "POST",
        {
          eventKey: "minor_patch:99",
          topic: "minor_patch",
          title: "패치",
          body: "내용",
        },
        { Authorization: `Bearer ${env.INTERNAL_NOTIFY_SECRET}` },
      ),
      env,
      fetchMock,
      daytimeMs,
    );
    expect(await dupRes.json()).toEqual({
      sent: 0,
      skipped: 2,
      removed: 0,
      failed: 0,
      nextCursor: null,
      done: true,
    });
  });

  it("paginates through all subscriptions with cursor via dispatchNotificationPaginated", async () => {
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

    const apiBridgeFetch: typeof fetch = async (input, init) => {
      const req = new Request(String(input), init);
      return handlePushApiRequest(
        req,
        env,
        pushServiceFetch,
        Date.parse("2026-12-27T05:00:00Z"),
      );
    };

    const summary = await dispatchNotificationPaginated({
      baseUrl: "https://maplepatch.yunyun.page",
      secret: env.INTERNAL_NOTIFY_SECRET!,
      limit: 2,
      fetchImpl: apiBridgeFetch,
      payload: {
        eventKey: "minor_patch:paginated",
        topic: "minor_patch",
        title: "페이지네이션 테스트",
        body: "모든 구독자에게 정확히 1회 발송",
        url: "/patches/1",
      },
    });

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
});

describe("dispatch-push CLI scheduling and argument parsing", () => {
  it("parses explicit CLI arguments and rejects incomplete explicit invocations", () => {
    const parsed = parseDispatchArgs([
      "--topic",
      "minor_patch",
      "--event-key",
      "minor:100",
      "--title",
      "긴급 패치",
      "--body",
      "버그 수정",
      "--url",
      "/patches/100",
      "--dry-run",
    ]);
    expect(parsed.dryRun).toBe(true);
    expect(parsed.explicit).toEqual({
      topic: "minor_patch",
      eventKey: "minor:100",
      title: "긴급 패치",
      body: "버그 수정",
      url: "/patches/100",
    });

    expect(() =>
      parseDispatchArgs(["--topic", "minor_patch", "--title", "only-title"]),
    ).toThrow();
  });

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
});
