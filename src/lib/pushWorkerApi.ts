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
  endpoint: z.url().max(2000),
});

const PushPreferencesPatchSchema = z.object({
  endpoint: z.url().max(2000),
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

const PUSH_MUTATION_RATE_LIMIT = 60;
const PUSH_MUTATION_RATE_WINDOW_MS = 60_000;
const pushMutationRateBuckets = new Map<
  string,
  { count: number; resetAt: number }
>();

function rateLimitedResponse(retryAfterSeconds: number): Response {
  return new Response(JSON.stringify({ error: "too many requests" }), {
    status: 429,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Retry-After": String(retryAfterSeconds),
    },
  });
}

function checkPushMutationRateLimit(request: Request): Response | null {
  const clientKey = request.headers.get("cf-connecting-ip")?.trim();
  if (!clientKey) return null;

  const now = Date.now();
  const existing = pushMutationRateBuckets.get(clientKey);
  if (!existing || existing.resetAt <= now) {
    pushMutationRateBuckets.set(clientKey, {
      count: 1,
      resetAt: now + PUSH_MUTATION_RATE_WINDOW_MS,
    });
    return null;
  }

  if (existing.count >= PUSH_MUTATION_RATE_LIMIT) {
    return rateLimitedResponse(
      Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    );
  }

  existing.count += 1;
  if (pushMutationRateBuckets.size > 1_000) {
    for (const [key, bucket] of pushMutationRateBuckets) {
      if (bucket.resetAt <= now) pushMutationRateBuckets.delete(key);
    }
  }
  return null;
}

function validatePushMutationRequest(request: Request): Response | null {
  const contentType = request.headers
    .get("content-type")
    ?.split(";", 1)[0]
    .trim()
    .toLowerCase();
  if (contentType !== "application/json") {
    return jsonResponse({ error: "expected application/json" }, 415);
  }

  const secFetchSite = request.headers.get("sec-fetch-site")?.toLowerCase();
  if (
    secFetchSite &&
    secFetchSite !== "same-origin" &&
    secFetchSite !== "none"
  ) {
    return jsonResponse({ error: "cross-site request blocked" }, 403);
  }

  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (new URL(origin).origin !== new URL(request.url).origin) {
        return jsonResponse({ error: "cross-origin request blocked" }, 403);
      }
    } catch {
      return jsonResponse({ error: "invalid origin" }, 403);
    }
  }
  return null;
}

async function readBoundedText(
  request: Request,
): Promise<{ ok: true; text: string } | { ok: false; response: Response }> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const parsedLength = Number(contentLength);
    if (Number.isFinite(parsedLength) && parsedLength > MAX_JSON_BODY_BYTES) {
      return {
        ok: false,
        response: jsonResponse({ error: "payload too large" }, 413),
      };
    }
  }

  if (!request.body) return { ok: true, text: "" };

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let byteLength = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      byteLength += value.byteLength;
      if (byteLength > MAX_JSON_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return {
          ok: false,
          response: jsonResponse({ error: "payload too large" }, 413),
        };
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return { ok: true, text };
  } catch {
    return { ok: false, response: jsonResponse({ error: "invalid body" }, 400) };
  }
}

async function readJsonBody(
  request: Request,
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  const validationResponse = validatePushMutationRequest(request);
  if (validationResponse) {
    return { ok: false, response: validationResponse };
  }

  const bodyResult = await readBoundedText(request);
  if (!bodyResult.ok) return bodyResult;

  try {
    return { ok: true, data: JSON.parse(bodyResult.text) as unknown };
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

const DELIVERY_LEASE_MS = 15 * 60 * 1000;
const DELIVERY_PENDING_PREFIX = "pending:";

interface DeliveryReservation {
  value: string;
}

function createDeliveryReservation(nowMs: number): DeliveryReservation {
  return {
    value: `${DELIVERY_PENDING_PREFIX}${crypto.randomUUID()}:${new Date(nowMs).toISOString()}`,
  };
}

function pendingDeliveryAgeMs(value: string, nowMs: number): number | null {
  if (!value.startsWith(DELIVERY_PENDING_PREFIX)) return null;
  const match = /^pending:[^:]+:(.+)$/.exec(value);
  if (!match) return null;
  const reservedAtMs = Date.parse(match[1]);
  return Number.isFinite(reservedAtMs) ? nowMs - reservedAtMs : null;
}

async function reservePushDelivery(
  db: D1DatabaseLike,
  endpointHash: string,
  eventKey: string,
  nowMs: number,
): Promise<DeliveryReservation | null> {
  const reservation = createDeliveryReservation(nowMs);
  const insert = () =>
    db.prepare(
      `INSERT OR IGNORE INTO push_deliveries (endpoint_hash, event_key, sent_at)
       VALUES (?, ?, ?)`,
    )
      .bind(endpointHash, eventKey, reservation.value)
      .run();

  let result = await insert();
  if (result.meta?.changes === 1) return reservation;

  const existing = await db.prepare(
    `SELECT sent_at FROM push_deliveries
      WHERE endpoint_hash = ? AND event_key = ?`,
  )
    .bind(endpointHash, eventKey)
    .first<{ sent_at: string }>();

  if (existing?.sent_at === reservation.value) return reservation;

  if (!existing) {
    // The row disappeared between INSERT and SELECT; retry the atomic insert once.
    result = await insert();
    return result.meta?.changes === 1 ? reservation : null;
  }

  const ageMs = pendingDeliveryAgeMs(existing.sent_at, nowMs);
  if (ageMs === null || ageMs <= DELIVERY_LEASE_MS) return null;

  // A crashed invocation can leave a pending row. Remove only our stale value so
  // a concurrent sender cannot delete a newer reservation.
  await db.prepare(
    `DELETE FROM push_deliveries
      WHERE endpoint_hash = ? AND event_key = ? AND sent_at = ?`,
  )
    .bind(endpointHash, eventKey, existing.sent_at)
    .run();
  result = await insert();
  return result.meta?.changes === 1 ? reservation : null;
}

async function releasePushDeliveryReservation(
  db: D1DatabaseLike,
  endpointHash: string,
  eventKey: string,
  reservation: DeliveryReservation,
): Promise<void> {
  await db.prepare(
    `DELETE FROM push_deliveries
      WHERE endpoint_hash = ? AND event_key = ? AND sent_at = ?`,
  )
    .bind(endpointHash, eventKey, reservation.value)
    .run();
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
  /** 다음 호출에 전달할 keyset cursor. 절단되지 않았으면 생략합니다. */
  nextCursor?: string;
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
    cursor?: string | null;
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

  let cursor: string | null = options?.cursor ?? null;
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

      const reservation = await reservePushDelivery(
        env.DB,
        row.endpoint_hash,
        payload.eventKey,
        effectiveNowMs,
      );
      if (!reservation) {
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
        await releasePushDeliveryReservation(
          env.DB,
          row.endpoint_hash,
          payload.eventKey,
          reservation,
        );
        failed += 1;
        continue;
      }

      if (sendRes.ok) {
        await env.DB.prepare(
          `UPDATE push_deliveries SET sent_at = ?
            WHERE endpoint_hash = ? AND event_key = ? AND sent_at = ?`,
        )
          .bind(
            new Date(effectiveNowMs).toISOString(),
            row.endpoint_hash,
            payload.eventKey,
            reservation.value,
          )
          .run();
        sent += 1;
      } else if (sendRes.gone) {
        await deleteSubscriptionByHash(env.DB, row.endpoint_hash);
        removed += 1;
      } else {
        await releasePushDeliveryReservation(
          env.DB,
          row.endpoint_hash,
          payload.eventKey,
          reservation,
        );
        failed += 1;
      }
    }
  }

  const result: ScheduledPushDispatchResult = {
    eventKey: payload.eventKey,
    topic: payload.topic,
    pages,
    sent,
    skipped,
    removed,
    failed,
    truncated: !done,
  };
  if (!done && cursor) result.nextCursor = cursor;
  return result;
}

export async function handlePushApiRequest(
  request: Request,
  env: PushApiEnv,
  fetchImpl?: typeof fetch,
): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method.toUpperCase();

  if (method !== "GET" && pathname.startsWith("/api/push/")) {
    const rateLimitResponse = checkPushMutationRateLimit(request);
    if (rateLimitResponse) return rateLimitResponse;
  }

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
