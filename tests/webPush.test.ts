import { describe, expect, it, vi } from "vitest";
import {
  PushDispatchRequestSchema,
  PushPreferencesSchema,
  PushSubscriptionPayloadSchema,
  base64UrlDecode,
  base64UrlEncode,
  buildVapidAuthHeader,
  encryptWebPushPayload,
  isAllowedPushEndpoint,
  isKstQuietHours,
  sendWebPushNotification,
  sha256Hex,
} from "@/lib/webPush";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

async function generateEphemeralVapidKeys(): Promise<{
  publicKey: string;
  privateKey: string;
  verifyKey: CryptoKey;
}> {
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const rawPublic = new Uint8Array(
    await crypto.subtle.exportKey("raw", keyPair.publicKey),
  );
  const privateJwk = await crypto.subtle.exportKey("jwk", keyPair.privateKey);
  if (!privateJwk.d) {
    throw new Error("Missing private scalar d in JWK");
  }
  return {
    publicKey: base64UrlEncode(rawPublic),
    privateKey: privateJwk.d,
    verifyKey: keyPair.publicKey,
  };
}

async function generateEphemeralUaSubscription(): Promise<{
  p256dh: string;
  auth: string;
  privateKey: CryptoKey;
  rawPublic: Uint8Array<ArrayBuffer>;
  authBytes: Uint8Array<ArrayBuffer>;
}> {
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const rawPublic = new Uint8Array(
    await crypto.subtle.exportKey("raw", keyPair.publicKey),
  );
  const authBytes = crypto.getRandomValues(
    new Uint8Array(new ArrayBuffer(16)),
  );
  return {
    p256dh: base64UrlEncode(rawPublic),
    auth: base64UrlEncode(authBytes),
    privateKey: keyPair.privateKey,
    rawPublic,
    authBytes,
  };
}

async function decryptRfc8291Payload(params: {
  encrypted: Uint8Array<ArrayBuffer>;
  uaPrivateKey: CryptoKey;
  uaPublicBytes: Uint8Array<ArrayBuffer>;
  authBytes: Uint8Array<ArrayBuffer>;
}): Promise<string> {
  const salt = params.encrypted.slice(0, 16);
  const rs = new DataView(
    params.encrypted.buffer,
    params.encrypted.byteOffset + 16,
    4,
  ).getUint32(0, false);
  expect(rs).toBeGreaterThanOrEqual(4096);

  const idLen = params.encrypted[20];
  expect(idLen).toBe(65);

  const asPublicBytes = params.encrypted.slice(21, 21 + idLen);
  expect(asPublicBytes[0]).toBe(0x04);

  const ciphertext = params.encrypted.slice(21 + idLen);

  const asPublicKey = await crypto.subtle.importKey(
    "raw",
    asPublicBytes,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const sharedSecret = await crypto.subtle.deriveBits(
    { name: "ECDH", public: asPublicKey },
    params.uaPrivateKey,
    256,
  );

  const ecdhHkdfKey = await crypto.subtle.importKey(
    "raw",
    sharedSecret,
    "HKDF",
    false,
    ["deriveBits"],
  );
  const prefix = textEncoder.encode("WebPush: info\0");
  const keyInfo = new Uint8Array(
    prefix.length + params.uaPublicBytes.length + asPublicBytes.length,
  );
  keyInfo.set(prefix, 0);
  keyInfo.set(params.uaPublicBytes, prefix.length);
  keyInfo.set(asPublicBytes, prefix.length + params.uaPublicBytes.length);

  const ikm = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: params.authBytes,
      info: keyInfo,
    },
    ecdhHkdfKey,
    256,
  );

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
    ["decrypt"],
  );
  const decrypted = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: nonceBits, tagLength: 128 },
      aesKey,
      ciphertext,
    ),
  );

  // Strip trailing 0x00 padding (if any) and final record delimiter 0x02
  let end = decrypted.length - 1;
  while (end >= 0 && decrypted[end] === 0x00) {
    end -= 1;
  }
  expect(decrypted[end]).toBe(0x02);
  return textDecoder.decode(decrypted.slice(0, end));
}

describe("webPush schemas and utilities", () => {
  it("applies default push preferences and validates dispatch payloads", () => {
    const defaults = PushPreferencesSchema.parse({});
    expect(defaults).toEqual({
      minor_patch: true,
      event_end_d1: true,
      reward_exchange_d1: true,
      weekly_reset: false,
      sunday_maple: false,
      quiet_hours: true,
    });

    const dispatch = PushDispatchRequestSchema.parse({
      eventKey: "minor_patch:1234",
      topic: "minor_patch",
      title: "마이너 패치",
      body: "오류 수정이 적용되었습니다.",
    });
    expect(dispatch.url).toBe("/");
    expect(dispatch.limit).toBe(30);
    expect(dispatch.ignoreQuietHours).toBe(false);

    expect(() =>
      PushDispatchRequestSchema.parse({
        eventKey: "x",
        topic: "minor_patch",
        title: "t",
        body: "b",
        limit: 31,
      }),
    ).toThrow();

    const sub = PushSubscriptionPayloadSchema.parse({
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      keys: {
        p256dh: "A".repeat(87),
        auth: "B".repeat(22),
      },
    });
    expect(sub.preferences).toBeUndefined();
  });

  it("round-trips base64url encoding and computes sha256Hex", async () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    const encoded = base64UrlEncode(bytes);
    expect(encoded).not.toMatch(/[+/=]/);
    expect(Array.from(base64UrlDecode(encoded))).toEqual(Array.from(bytes));

    const hash = await sha256Hex("hello");
    expect(hash).toBe(
      "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
    );
  });
});

describe("isAllowedPushEndpoint SSRF allowlist", () => {
  it("allows official browser push service endpoints", () => {
    const allowed = [
      "https://fcm.googleapis.com/fcm/send/dG9rZW4",
      "https://updates.push.services.mozilla.com/wpush/v2/gAAAAAB",
      "https://eu-west.push.services.mozilla.com/wpush/v2/abc",
      "https://web.push.apple.com/QG123456",
      "https://api.push.apple.com/3/device/abc",
      "https://wns2-bl2p.notify.windows.com/w/?token=abc",
      "https://android.googleapis.com/gcm/send/xyz",
    ];
    for (const endpoint of allowed) {
      expect(isAllowedPushEndpoint(endpoint), endpoint).toBe(true);
    }
  });

  it("rejects non-HTTPS, credentials, custom ports, private hosts, and lookalikes", () => {
    const blocked = [
      "http://fcm.googleapis.com/fcm/send/token",
      "https://fcm.googleapis.com:8443/fcm/send/token",
      "https://user:pass@fcm.googleapis.com/fcm/send/token",
      "https://127.0.0.1/push",
      "https://169.254.169.254/latest/meta-data/",
      "https://localhost/push",
      "https://fcm.googleapis.com.evil.com/push",
      "https://evil-push.apple.com/push",
      "https://notify.windows.com/w/?token=abc",
      "https://push.apple.com/abc",
      "https://fcm.googleapis.com./fcm/send/token",
      "not-a-url",
    ];
    for (const endpoint of blocked) {
      expect(isAllowedPushEndpoint(endpoint), endpoint).toBe(false);
    }
  });
});

describe("isKstQuietHours", () => {
  it("returns true for 00:00..07:59 KST and false for 08:00..23:59 KST", () => {
    // 00:00 KST = 15:00 UTC previous day
    expect(isKstQuietHours(Date.parse("2026-12-27T15:00:00Z"))).toBe(true);
    // 07:59 KST = 22:59 UTC previous day
    expect(isKstQuietHours(Date.parse("2026-12-27T22:59:59Z"))).toBe(true);
    // 08:00 KST = 23:00 UTC previous day
    expect(isKstQuietHours(Date.parse("2026-12-27T23:00:00Z"))).toBe(false);
    // 23:59 KST = 14:59 UTC same day
    expect(isKstQuietHours(Date.parse("2026-12-27T14:59:59Z"))).toBe(false);
  });
});

describe("VAPID JWT and RFC 8291 encryption", () => {
  it("builds a verifiable ES256 VAPID Authorization header", async () => {
    const vapid = await generateEphemeralVapidKeys();
    const nowSec = 1_800_000_000;
    const header = await buildVapidAuthHeader({
      endpoint: "https://fcm.googleapis.com/fcm/send/sample-token",
      publicKey: vapid.publicKey,
      privateKey: vapid.privateKey,
      subject: "https://maplepatch.yunyun.page",
      nowSec,
    });

    const match = /^vapid t=([^,]+), k=(.+)$/.exec(header);
    expect(match).not.toBeNull();
    const jwt = match![1];
    const returnedKey = match![2];
    expect(returnedKey).toBe(vapid.publicKey);

    const parts = jwt.split(".");
    expect(parts).toHaveLength(3);

    const decodedHeader = JSON.parse(
      textDecoder.decode(base64UrlDecode(parts[0])),
    ) as { typ: string; alg: string };
    const decodedPayload = JSON.parse(
      textDecoder.decode(base64UrlDecode(parts[1])),
    ) as { aud: string; exp: number; sub: string };
    const signature = base64UrlDecode(parts[2]);

    expect(decodedHeader).toEqual({ typ: "JWT", alg: "ES256" });
    expect(decodedPayload).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: nowSec + 12 * 60 * 60,
      sub: "https://maplepatch.yunyun.page",
    });
    expect(signature.byteLength).toBe(64);

    const verified = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      vapid.verifyKey,
      signature,
      textEncoder.encode(`${parts[0]}.${parts[1]}`),
    );
    expect(verified).toBe(true);
  });

  it("encrypts payload in RFC 8291 aes128gcm format and decrypts cleanly with UA private key", async () => {
    const ua = await generateEphemeralUaSubscription();
    const originalPayload = JSON.stringify({
      title: "메이플 패치노트 알림",
      body: "마이너 패치가 업데이트되었습니다!",
      url: "/patches/1234",
    });

    const encrypted = await encryptWebPushPayload({
      payloadJson: originalPayload,
      p256dh: ua.p256dh,
      auth: ua.auth,
    });

    // RFC 8188 header (86 bytes) + plaintext bytes + 0x02 delimiter + 16-byte GCM tag
    const expectedLength =
      86 + textEncoder.encode(originalPayload).byteLength + 1 + 16;
    expect(encrypted.byteLength).toBe(expectedLength);

    const decrypted = await decryptRfc8291Payload({
      encrypted,
      uaPrivateKey: ua.privateKey,
      uaPublicBytes: ua.rawPublic,
      authBytes: ua.authBytes,
    });
    expect(decrypted).toBe(originalPayload);
  });

  it("sends Web Push request with required headers and handles 201 / 410 / blocked URL", async () => {
    const vapid = await generateEphemeralVapidKeys();
    const ua = await generateEphemeralUaSubscription();

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response("", { status: 201 }),
    );

    const okRes = await sendWebPushNotification({
      endpoint: "https://updates.push.services.mozilla.com/wpush/v2/test",
      p256dh: ua.p256dh,
      auth: ua.auth,
      payload: { title: "테스트", body: "본문", url: "/" },
      vapidPublicKey: vapid.publicKey,
      vapidPrivateKey: vapid.privateKey,
      vapidSubject: "https://maplepatch.yunyun.page",
      fetchImpl: fetchMock,
    });

    expect(okRes).toEqual({ ok: true, status: 201, gone: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0];
    expect(calledUrl).toBe(
      "https://updates.push.services.mozilla.com/wpush/v2/test",
    );
    expect(calledInit?.method).toBe("POST");
    expect(calledInit?.redirect).toBe("error");
    const headers = calledInit?.headers as Record<string, string>;
    expect(headers["Content-Encoding"]).toBe("aes128gcm");
    expect(headers["Content-Type"]).toBe("application/octet-stream");
    expect(headers.TTL).toBe("86400");
    expect(headers.Authorization).toMatch(/^vapid t=.+, k=.+$/);

    const goneFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("Gone", { status: 410 }));
    const goneRes = await sendWebPushNotification({
      endpoint: "https://fcm.googleapis.com/fcm/send/expired",
      p256dh: ua.p256dh,
      auth: ua.auth,
      payload: { title: "테스트", body: "본문", url: "/" },
      vapidPublicKey: vapid.publicKey,
      vapidPrivateKey: vapid.privateKey,
      vapidSubject: "https://maplepatch.yunyun.page",
      fetchImpl: goneFetch,
    });
    expect(goneRes).toEqual({ ok: false, status: 410, gone: true });

    const neverFetch = vi.fn<typeof fetch>();
    const blockedRes = await sendWebPushNotification({
      endpoint: "https://127.0.0.1/evil",
      p256dh: ua.p256dh,
      auth: ua.auth,
      payload: { title: "테스트", body: "본문", url: "/" },
      vapidPublicKey: vapid.publicKey,
      vapidPrivateKey: vapid.privateKey,
      vapidSubject: "https://maplepatch.yunyun.page",
      fetchImpl: neverFetch,
    });
    expect(blockedRes).toEqual({ ok: false, status: 400, gone: false });
    expect(neverFetch).not.toHaveBeenCalled();
  });
});
