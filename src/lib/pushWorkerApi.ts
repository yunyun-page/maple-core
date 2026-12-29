import { z } from "zod";
import {
  DEFAULT_PUSH_PREFERENCES,
  PushPreferencesSchema,
  PushSubscriptionPayloadSchema,
  isAllowedPushEndpoint,
  isKstQuietHours,
  isValidP256PublicKey,
  isValidPushAuthSecret,
  sendWebPushNotification,
  sha256Hex,
  type PushPreferences,
  type PushTopic,
} from "./webPush";
import type { DispatchPayload } from "./pushScheduler";

const MAX_JSON_BODY_BYTES = 16 * 1024;
const DEFAULT_VAPID_SUBJECT = "https://maplecore.yunyun.page";
const textEncoder = new TextEncoder();

export interface D1MetaLike {
  changes?: number;
}

export interface D1ResultLike<T = Record<string, unknown>> {
  results?: T[];
  success?: boolean;
  meta?: D1MetaLike;
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  run(): Promise<D1ResultLike>;
  all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

export interface PushApiEnv {
  DB?: D1DatabaseLike;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
}

interface SubscriptionRow {
  endpoint_hash: string;
  endpoint_url: string;
  p256dh: string;
  auth: string;
  prefs_json: string;
}

const PushEndpointBodySchema = z.object({
  endpoint: z.string().url().max(2000),
});

const PushPreferencesPatchSchema = z.object({
  endpoint: z.string().url().max(2000),
  preferences: PushPreferencesSchema.partial(),
});

function jsonResponse(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

function isPushConfigured(env: PushApiEnv): boolean {
  return Boolean(
    env.DB && env.VAPID_PUBLIC_KEY?.trim() && env.VAPID_PRIVATE_KEY?.trim(),
  );
}

function getVapidConfig(env: PushApiEnv): {
  publicKey: string;
  privateKey: string;
  subject: string;
} {
  return {
    publicKey: env.VAPID_PUBLIC_KEY?.trim() ?? "",
    privateKey: env.VAPID_PRIVATE_KEY?.trim() ?? "",
    subject: env.VAPID_SUBJECT?.trim() || DEFAULT_VAPID_SUBJECT,
  };
}

async function readJsonBody(
  request: Request,
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return { ok: false, response: jsonResponse({ error: "invalid body" }, 400) };
  }

  if (textEncoder.encode(rawText).byteLength > MAX_JSON_BODY_BYTES) {
    return {
      ok: false,
      response: jsonResponse({ error: "payload too large" }, 413),
    };
  }

  try {
    return { ok: true, data: JSON.parse(rawText) as unknown };
  } catch {
    return { ok: false, response: jsonResponse({ error: "invalid json" }, 400) };
  }
}

function parseStoredPreferences(rawJson: string): PushPreferences {
  try {
    const parsed = PushPreferencesSchema.safeParse(JSON.parse(rawJson));
    return parsed.success ? parsed.data : { ...DEFAULT_PUSH_PREFERENCES };
  } catch {
    return { ...DEFAULT_PUSH_PREFERENCES };
  }
}

function isSafeNotificationUrl(url: string): boolean {
  if (url.startsWith("/")) return !url.startsWith("//");
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

async function deleteSubscriptionByHash(
  db: D1DatabaseLike,
  endpointHash: string,
): Promise<void> {
  await db
    .prepare("DELETE FROM push_subscriptions WHERE endpoint_hash = ?")
    .bind(endpointHash)
    .run();
  await db
    .prepare("DELETE FROM push_deliveries WHERE endpoint_hash = ?")
    .bind(endpointHash)
    .run();
}

async function handleGetVapidPublicKey(env: PushApiEnv): Promise<Response> {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim() || null;
  return jsonResponse({
    enabled: isPushConfigured(env),
    publicKey,
  });
}

async function handleSubscribe(
  request: Request,
  env: PushApiEnv,
): Promise<Response> {
  if (!isPushConfigured(env) || !env.DB) {
    return jsonResponse({ error: "push notifications not configured" }, 503);
  }

  const bodyResult = await readJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = PushSubscriptionPayloadSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return jsonResponse({ error: "invalid subscription payload" }, 400);
  }

  const { endpoint, keys, preferences } = parsed.data;
  if (!isAllowedPushEndpoint(endpoint)) {
    return jsonResponse({ error: "unsupported push endpoint" }, 400);
  }
  if (!isValidP256PublicKey(keys.p256dh) || !isValidPushAuthSecret(keys.auth)) {
    return jsonResponse({ error: "invalid push subscription keys" }, 400);
  }

  const normalizedPrefs = PushPreferencesSchema.parse(preferences ?? {});
  const endpointHash = await sha256Hex(endpoint);
  const nowIso = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO push_subscriptions (
       endpoint_hash, endpoint_url, p256dh, auth, prefs_json, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(endpoint_hash) DO UPDATE SET
       endpoint_url = excluded.endpoint_url,
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       prefs_json = excluded.prefs_json,
       updated_at = excluded.updated_at`,
  )
    .bind(
      endpointHash,
      endpoint,
      keys.p256dh,
      keys.auth,
      JSON.stringify(normalizedPrefs),
      nowIso,
      nowIso,
    )
    .run();

  return jsonResponse({ ok: true, preferences: normalizedPrefs });
}

async function handleUpdatePreferences(
  request: Request,
  env: PushApiEnv,
): Promise<Response> {
  if (!isPushConfigured(env) || !env.DB) {
    return jsonResponse({ error: "push notifications not configured" }, 503);
  }

  const bodyResult = await readJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = PushPreferencesPatchSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return jsonResponse({ error: "invalid preferences payload" }, 400);
  }

  const { endpoint, preferences } = parsed.data;
  if (!isAllowedPushEndpoint(endpoint)) {
    return jsonResponse({ error: "unsupported push endpoint" }, 400);
  }

  const endpointHash = await sha256Hex(endpoint);
  const existing = await env.DB.prepare(
    "SELECT prefs_json FROM push_subscriptions WHERE endpoint_hash = ?",
  )
    .bind(endpointHash)
    .first<{ prefs_json: string }>();

  if (!existing) {
    return jsonResponse({ error: "subscription not found" }, 404);
  }

  const merged = PushPreferencesSchema.parse({
    ...parseStoredPreferences(existing.prefs_json),
    ...preferences,
  });
  const nowIso = new Date().toISOString();

  await env.DB.prepare(
    "UPDATE push_subscriptions SET prefs_json = ?, updated_at = ? WHERE endpoint_hash = ?",
  )
    .bind(JSON.stringify(merged), nowIso, endpointHash)
    .run();

  return jsonResponse({ ok: true, preferences: merged });
}

async function handleUnsubscribe(
  request: Request,
  env: PushApiEnv,
): Promise<Response> {
  if (!env.DB) {
    return jsonResponse({ error: "push notifications not configured" }, 503);
  }

  const bodyResult = await readJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = PushEndpointBodySchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return jsonResponse({ error: "invalid unsubscribe payload" }, 400);
  }

  const endpointHash = await sha256Hex(parsed.data.endpoint);
  await deleteSubscriptionByHash(env.DB, endpointHash);
  return jsonResponse({ ok: true });
}

async function handleTestPush(
  request: Request,
  env: PushApiEnv,
  fetchImpl?: typeof fetch,
): Promise<Response> {
  if (!isPushConfigured(env) || !env.DB) {
    return jsonResponse({ error: "push notifications not configured" }, 503);
  }

  const bodyResult = await readJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = PushEndpointBodySchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return jsonResponse({ error: "invalid test push payload" }, 400);
  }

  const { endpoint } = parsed.data;
  if (!isAllowedPushEndpoint(endpoint)) {
    return jsonResponse({ error: "unsupported push endpoint" }, 400);
  }

  const endpointHash = await sha256Hex(endpoint);
  const row = await env.DB.prepare(
    `SELECT endpoint_hash, endpoint_url, p256dh, auth, prefs_json
       FROM push_subscriptions
      WHERE endpoint_hash = ?`,
  )
    .bind(endpointHash)
    .first<SubscriptionRow>();

  if (!row) {
    return jsonResponse({ error: "subscription not found" }, 404);
  }

  const vapid = getVapidConfig(env);
  const sendRes = await sendWebPushNotification({
    endpoint: row.endpoint_url,
    p256dh: row.p256dh,
    auth: row.auth,
    payload: {
      title: "메이플 코어 알림 테스트",
      body: "브라우저 푸시 알림이 정상적으로 연결되었습니다.",
      url: "/",
      tag: "maple-core-test",
    },
    vapidPublicKey: vapid.publicKey,
    vapidPrivateKey: vapid.privateKey,
    vapidSubject: vapid.subject,
    fetchImpl,
  });

  if (sendRes.gone) {
    await deleteSubscriptionByHash(env.DB, endpointHash);
    return jsonResponse(
      { ok: false, gone: true, status: sendRes.status },
      410,
    );
  }

  if (!sendRes.ok) {
    return jsonResponse(
      { ok: false, gone: false, status: sendRes.status },
      502,
    );
  }

  return jsonResponse({ ok: true, status: sendRes.status });
}

export interface ScheduledPushDispatchResult {
  eventKey: string;
  topic: PushTopic;
  pages: number;
  sent: number;
  skipped: number;
  removed: number;
  failed: number;
  truncated: boolean;
}

/**
 * Directly dispatches a scheduled push notification from inside the Worker
 * `scheduled()` handler by paginating over D1 subscriptions (no HTTP hop or
 * INTERNAL_NOTIFY_SECRET needed).
 */
export async function dispatchScheduledPushPayload(
  env: PushApiEnv,
  payload: DispatchPayload,
  options?: {
    fetchImpl?: typeof fetch;
    nowMs?: number;
    pageSize?: number;
    maxPages?: number;
  },
): Promise<ScheduledPushDispatchResult> {
  if (!isPushConfigured(env) || !env.DB || !isSafeNotificationUrl(payload.url)) {
    return {
      eventKey: payload.eventKey,
      topic: payload.topic,
      pages: 0,
      sent: 0,
      skipped: 0,
      removed: 0,
      failed: 0,
      truncated: false,
    };
  }

  const limit = Math.min(Math.max(1, options?.pageSize ?? 30), 30);
  const maxPages = Math.max(1, options?.maxPages ?? 200);
  const fetchLimit = limit + 1;
  const effectiveNowMs = options?.nowMs ?? Date.now();
  const quietNow = isKstQuietHours(effectiveNowMs);
  const vapid = getVapidConfig(env);
  const fetchImpl = options?.fetchImpl;

  let cursor: string | null = null;
  let pages = 0;
  let sent = 0;
  let skipped = 0;
  let removed = 0;
  let failed = 0;
  let done = false;

  while (!done && pages < maxPages) {
    pages += 1;
    const queryResult: D1ResultLike<SubscriptionRow> = cursor
      ? await env.DB.prepare(
          `SELECT endpoint_hash, endpoint_url, p256dh, auth, prefs_json
             FROM push_subscriptions
            WHERE endpoint_hash > ?
            ORDER BY endpoint_hash ASC
            LIMIT ?`,
        )
          .bind(cursor, fetchLimit)
          .all<SubscriptionRow>()
      : await env.DB.prepare(
          `SELECT endpoint_hash, endpoint_url, p256dh, auth, prefs_json
             FROM push_subscriptions
            ORDER BY endpoint_hash ASC
            LIMIT ?`,
        )
          .bind(fetchLimit)
          .all<SubscriptionRow>();

    const rows: SubscriptionRow[] = queryResult.results ?? [];
    const hasMore: boolean = rows.length > limit;
    const batch: SubscriptionRow[] = hasMore ? rows.slice(0, limit) : rows;
    cursor =
      hasMore && batch.length > 0 ? batch[batch.length - 1].endpoint_hash : null;
    done = !hasMore;

    for (const row of batch) {
      const prefs = parseStoredPreferences(row.prefs_json);
      if (!prefs[payload.topic]) {
        skipped += 1;
        continue;
      }

      if (!payload.ignoreQuietHours && prefs.quiet_hours && quietNow) {
        skipped += 1;
        continue;
      }

      const delivered = await env.DB.prepare(
        `SELECT 1 AS delivered
           FROM push_deliveries
          WHERE endpoint_hash = ? AND event_key = ?`,
      )
        .bind(row.endpoint_hash, payload.eventKey)
        .first<{ delivered: number }>();

      if (delivered) {
        skipped += 1;
        continue;
      }

      let sendRes: { ok: boolean; status: number; gone: boolean };
      try {
        sendRes = await sendWebPushNotification({
          endpoint: row.endpoint_url,
          p256dh: row.p256dh,
          auth: row.auth,
          payload: {
            title: payload.title,
            body: payload.body,
            url: payload.url,
            tag: payload.tag ?? payload.eventKey,
            topic: payload.topic,
            eventKey: payload.eventKey,
          },
          vapidPublicKey: vapid.publicKey,
          vapidPrivateKey: vapid.privateKey,
          vapidSubject: vapid.subject,
          fetchImpl,
        });
      } catch {
        failed += 1;
        continue;
      }

      if (sendRes.ok) {
        await env.DB.prepare(
          `INSERT OR IGNORE INTO push_deliveries (endpoint_hash, event_key, sent_at)
           VALUES (?, ?, ?)`,
        )
          .bind(
            row.endpoint_hash,
            payload.eventKey,
            new Date(effectiveNowMs).toISOString(),
          )
          .run();
        sent += 1;
      } else if (sendRes.gone) {
        await deleteSubscriptionByHash(env.DB, row.endpoint_hash);
        removed += 1;
      } else {
        failed += 1;
      }
    }
  }

  return {
    eventKey: payload.eventKey,
    topic: payload.topic,
    pages,
    sent,
    skipped,
    removed,
    failed,
    truncated: !done,
  };
}

export async function handlePushApiRequest(
  request: Request,
  env: PushApiEnv,
  fetchImpl?: typeof fetch,
): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method.toUpperCase();

  switch (pathname) {
    case "/api/push/vapid-public-key":
      if (method !== "GET") {
        return jsonResponse({ error: "method not allowed" }, 405);
      }
      return handleGetVapidPublicKey(env);

    case "/api/push/subscribe":
      if (method !== "POST") {
        return jsonResponse({ error: "method not allowed" }, 405);
      }
      return handleSubscribe(request, env);

    case "/api/push/preferences":
      if (method !== "PATCH") {
        return jsonResponse({ error: "method not allowed" }, 405);
      }
      return handleUpdatePreferences(request, env);

    case "/api/push/unsubscribe":
      if (method !== "POST") {
        return jsonResponse({ error: "method not allowed" }, 405);
      }
      return handleUnsubscribe(request, env);

    case "/api/push/test":
      if (method !== "POST") {
        return jsonResponse({ error: "method not allowed" }, 405);
      }
      return handleTestPush(request, env, fetchImpl);

    default:
      return jsonResponse({ error: "not found" }, 404);
  }
}
