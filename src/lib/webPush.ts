import { z } from "zod";

const textEncoder = new TextEncoder();
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const VAPID_TTL_SECONDS = 12 * 60 * 60;
const DEFAULT_PUSH_TTL_SECONDS = 86400;
const DEFAULT_RECORD_SIZE = 4096;

const ALLOWED_EXACT_PUSH_HOSTS = new Set([
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "web.push.apple.com",
  "android.googleapis.com",
]);

const ALLOWED_WILDCARD_PUSH_SUFFIXES = [
  ".push.services.mozilla.com",
  ".push.apple.com",
  ".notify.windows.com",
] as const;

export const PushTopicSchema = z.enum([
  "minor_patch",
  "event_end_d1",
  "reward_exchange_d1",
  "weekly_reset",
  "sunday_maple",
]);
export type PushTopic = z.infer<typeof PushTopicSchema>;

export const PushPreferencesSchema = z.object({
  minor_patch: z.boolean().default(true),
  event_end_d1: z.boolean().default(true),
  reward_exchange_d1: z.boolean().default(true),
  weekly_reset: z.boolean().default(false),
  sunday_maple: z.boolean().default(false),
  quiet_hours: z.boolean().default(true),
});
export type PushPreferences = z.infer<typeof PushPreferencesSchema>;

export const DEFAULT_PUSH_PREFERENCES: PushPreferences =
  PushPreferencesSchema.parse({});

export const PushSubscriptionPayloadSchema = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({
    p256dh: z.string().min(16).max(512),
    auth: z.string().min(8).max(256),
  }),
  preferences: PushPreferencesSchema.optional(),
});
export type PushSubscriptionPayload = z.infer<
  typeof PushSubscriptionPayloadSchema
>;

export const PushDispatchRequestSchema = z.object({
  eventKey: z.string().min(1).max(160),
  topic: PushTopicSchema,
  title: z.string().min(1).max(120),
  body: z.string().min(1).max(400),
  url: z.string().min(1).max(500).default("/"),
  tag: z.string().max(100).optional(),
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(30).default(30),
  ignoreQuietHours: z.boolean().default(false),
});
export type PushDispatchRequest = z.infer<typeof PushDispatchRequestSchema>;

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function matchesWildcardSuffix(hostname: string, suffix: string): boolean {
  if (!hostname.endsWith(suffix)) return false;
  const prefix = hostname.slice(0, hostname.length - suffix.length);
  if (prefix.length === 0 || prefix.startsWith(".") || prefix.endsWith(".")) {
    return false;
  }
  return !prefix.includes("..");
}

/**
 * SSRF allowlist for official browser Web Push service endpoints.
 * Strictly requires HTTPS, no credentials, no custom port, and a known push host.
 */
export function isAllowedPushEndpoint(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:") return false;
  if (parsed.username !== "" || parsed.password !== "") return false;
  if (parsed.port !== "") return false;

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || hostname.endsWith(".")) return false;

  if (ALLOWED_EXACT_PUSH_HOSTS.has(hostname)) {
    return true;
  }

  return ALLOWED_WILDCARD_PUSH_SUFFIXES.some((suffix) =>
    matchesWildcardSuffix(hostname, suffix),
  );
}

export function base64UrlEncode(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export function base64UrlDecode(str: string): Uint8Array<ArrayBuffer> {
  const trimmed = str.trim();
  if (!/^[A-Za-z0-9\-_]*={0,2}$/.test(trimmed)) {
    throw new Error("Invalid base64url string");
  }
  const base64 = trimmed.replace(/-/g, "+").replace(/_/g, "/");
  const remainder = base64.length % 4;
  if (remainder === 1) {
    throw new Error("Invalid base64url length");
  }
  const padded =
    remainder === 0 ? base64 : base64 + "=".repeat(4 - remainder);
  const binary = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    textEncoder.encode(value),
  );
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export function isValidP256PublicKey(base64UrlKey: string): boolean {
  try {
    const bytes = base64UrlDecode(base64UrlKey);
    return bytes.byteLength === 65 && bytes[0] === 0x04;
  } catch {
    return false;
  }
}

export function isValidPushAuthSecret(base64UrlAuth: string): boolean {
  try {
    const bytes = base64UrlDecode(base64UrlAuth);
    return bytes.byteLength === 16;
  } catch {
    return false;
  }
}

/**
 * Builds an RFC 8292 VAPID Authorization header (`vapid t=<jwt>, k=<publicKey>`)
 * signed with ES256 (ECDSA P-256 / SHA-256) using the Web Crypto API.
 */
export async function buildVapidAuthHeader(params: {
  endpoint: string;
  publicKey: string;
  privateKey: string;
  subject: string;
  nowSec?: number;
}): Promise<string> {
  const origin = new URL(params.endpoint).origin;
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const exp = nowSec + VAPID_TTL_SECONDS;

  const publicBytes = base64UrlDecode(params.publicKey);
  if (publicBytes.byteLength !== 65 || publicBytes[0] !== 0x04) {
    throw new Error(
      "Invalid VAPID public key: expected 65-byte uncompressed P-256 point",
    );
  }

  const privateBytes = base64UrlDecode(params.privateKey);
  if (privateBytes.byteLength !== 32) {
    throw new Error("Invalid VAPID private key: expected 32-byte P-256 scalar");
  }

  const headerPart = base64UrlEncode(
    textEncoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })),
  );
  const payloadPart = base64UrlEncode(
    textEncoder.encode(
      JSON.stringify({
        aud: origin,
        exp,
        sub: params.subject,
      }),
    ),
  );
  const signingInput = `${headerPart}.${payloadPart}`;

  const jwk: JsonWebKey = {
    kty: "EC",
    crv: "P-256",
    x: base64UrlEncode(publicBytes.subarray(1, 33)),
    y: base64UrlEncode(publicBytes.subarray(33, 65)),
    d: base64UrlEncode(privateBytes),
    ext: false,
  };

  const signingKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );

  // Web Crypto ECDSA returns IEEE P1363 (r || s, 64 bytes for P-256), matching JWS ES256.
  const signatureBuffer = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    signingKey,
    textEncoder.encode(signingInput),
  );
  const signaturePart = base64UrlEncode(new Uint8Array(signatureBuffer));
  const jwt = `${signingInput}.${signaturePart}`;

  return `vapid t=${jwt}, k=${params.publicKey}`;
}

/**
 * Encrypts a UTF-8 JSON payload according to RFC 8291 (aes128gcm) and RFC 8188
 * using pure Web Crypto APIs (ECDH P-256, HKDF-SHA-256, AES-128-GCM).
 */
export async function encryptWebPushPayload(params: {
  payloadJson: string;
  p256dh: string;
  auth: string;
}): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublicBytes = base64UrlDecode(params.p256dh);
  if (uaPublicBytes.byteLength !== 65 || uaPublicBytes[0] !== 0x04) {
    throw new Error(
      "Invalid subscription p256dh key: expected 65-byte uncompressed P-256 point",
    );
  }

  const authSecret = base64UrlDecode(params.auth);
  if (authSecret.byteLength !== 16) {
    throw new Error("Invalid subscription auth secret: expected 16 bytes");
  }

  const plaintext = textEncoder.encode(params.payloadJson);

  const asKeyPair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const asPublicBytes = new Uint8Array(
    await crypto.subtle.exportKey("raw", asKeyPair.publicKey),
  );
  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));

  const uaPublicKey = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(uaPublicBytes),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );

  const ecdhSecret = await crypto.subtle.deriveBits(
    { name: "ECDH", public: uaPublicKey },
    asKeyPair.privateKey,
    256,
  );

  // RFC 8291 Section 3.3: IKM = HKDF(salt=auth_secret, ikm=ecdh_secret, info="WebPush: info\0" || ua_pub || as_pub, L=32)
  const ecdhHkdfKey = await crypto.subtle.importKey(
    "raw",
    ecdhSecret,
    "HKDF",
    false,
    ["deriveBits"],
  );
  const keyInfo = concatBytes(
    textEncoder.encode("WebPush: info\0"),
    uaPublicBytes,
    asPublicBytes,
  );
  const ikm = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: toArrayBuffer(authSecret),
      info: keyInfo,
    },
    ecdhHkdfKey,
    256,
  );

  // RFC 8291 Section 3.4: CEK (16 bytes) and Nonce (12 bytes) from HKDF(salt=salt, ikm=IKM)
  const ikmHkdfKey = await crypto.subtle.importKey("raw", ikm, "HKDF", false, [
    "deriveBits",
  ]);
  const cekBits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt,
      info: textEncoder.encode("Content-Encoding: aes128gcm\0"),
    },
    ikmHkdfKey,
    128,
  );
  const nonceBits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt,
      info: textEncoder.encode("Content-Encoding: nonce\0"),
    },
    ikmHkdfKey,
    96,
  );

  const aesKey = await crypto.subtle.importKey(
    "raw",
    cekBits,
    { name: "AES-GCM" },
    false,
    ["encrypt"],
  );

  // RFC 8188 Section 2: final record delimiter 0x02 appended to plaintext
  const paddedPlaintext = concatBytes(plaintext, new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonceBits, tagLength: 128 },
      aesKey,
      paddedPlaintext,
    ),
  );

  // RFC 8188 Section 2.1 header: salt[16] || rs[4] || idlen[1]=65 || asPub[65]
  const recordSize = Math.max(
    DEFAULT_RECORD_SIZE,
    paddedPlaintext.byteLength + 16,
  );
  const rsBytes = new Uint8Array(new ArrayBuffer(4));
  new DataView(rsBytes.buffer).setUint32(0, recordSize, false);
  const idLenBytes = new Uint8Array([asPublicBytes.byteLength]);

  return concatBytes(salt, rsBytes, idLenBytes, asPublicBytes, ciphertext);
}

/**
 * Returns true during KST quiet hours (00:00 <= KST < 08:00).
 */
export function isKstQuietHours(nowMs: number = Date.now()): boolean {
  const kstHour = new Date(nowMs + KST_OFFSET_MS).getUTCHours();
  return kstHour >= 0 && kstHour < 8;
}

export interface SendWebPushParams {
  endpoint: string;
  p256dh: string;
  auth: string;
  payload: Record<string, unknown> | string;
  vapidPublicKey: string;
  vapidPrivateKey: string;
  vapidSubject: string;
  ttlSeconds?: number;
  urgency?: "very-low" | "low" | "normal" | "high";
  fetchImpl?: typeof fetch;
}

export interface SendWebPushResult {
  ok: boolean;
  status: number;
  gone: boolean;
}

export async function sendWebPushNotification(
  params: SendWebPushParams,
): Promise<SendWebPushResult> {
  if (!isAllowedPushEndpoint(params.endpoint)) {
    return { ok: false, status: 400, gone: false };
  }

  const payloadJson =
    typeof params.payload === "string"
      ? params.payload
      : JSON.stringify(params.payload);

  const [encryptedBody, authorization] = await Promise.all([
    encryptWebPushPayload({
      payloadJson,
      p256dh: params.p256dh,
      auth: params.auth,
    }),
    buildVapidAuthHeader({
      endpoint: params.endpoint,
      publicKey: params.vapidPublicKey,
      privateKey: params.vapidPrivateKey,
      subject: params.vapidSubject,
    }),
  ]);

  const headers: Record<string, string> = {
    Authorization: authorization,
    TTL: String(params.ttlSeconds ?? DEFAULT_PUSH_TTL_SECONDS),
    "Content-Encoding": "aes128gcm",
    "Content-Type": "application/octet-stream",
  };
  if (params.urgency) {
    headers.Urgency = params.urgency;
  }

  const doFetch = params.fetchImpl ?? fetch;
  const response = await doFetch(params.endpoint, {
    method: "POST",
    redirect: "error",
    headers,
    body: encryptedBody,
  });

  // Drain/cancel body to avoid resource leaks in Workers.
  await response.text().catch(() => "");

  const status = response.status;
  return {
    ok: status >= 200 && status < 300,
    status,
    gone: status === 404 || status === 410,
  };
}
