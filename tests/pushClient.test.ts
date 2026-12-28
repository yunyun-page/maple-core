import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PUSH_PREFERENCES,
  PUSH_PREFERENCES_STORAGE_KEY,
  detectPushSupport,
  fetchVapidConfig,
  loadLocalPushPreferences,
  sanitizePushPreferences,
  saveLocalPushPreferences,
  urlBase64ToUint8Array,
} from "@/lib/pushClient";
import type { StorageLike } from "@/lib/viewStateRestore";

function createMemoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

function createThrowingStorage(): StorageLike {
  return {
    getItem: () => {
      throw new Error("SecurityError: storage denied");
    },
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
    removeItem: () => {
      throw new Error("SecurityError: storage denied");
    },
  };
}

describe("detectPushSupport", () => {
  it("returns supported for desktop browsers with Notification, SW, and PushManager", () => {
    expect(
      detectPushSupport({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/135.0.0.0 Safari/537.36",
        isStandalone: false,
        hasNotification: true,
        hasServiceWorker: true,
        hasPushManager: true,
      }),
    ).toBe("supported");
  });

  it("returns ios_needs_pwa for iOS Safari outside standalone PWA mode", () => {
    expect(
      detectPushSupport({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
        isStandalone: false,
        hasNotification: false,
        hasServiceWorker: true,
        hasPushManager: false,
      }),
    ).toBe("ios_needs_pwa");
  });

  it("returns supported for iOS standalone PWA with push APIs enabled", () => {
    expect(
      detectPushSupport({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
        isStandalone: true,
        hasNotification: true,
        hasServiceWorker: true,
        hasPushManager: true,
      }),
    ).toBe("supported");
  });

  it("returns unsupported when required browser push APIs are missing", () => {
    expect(
      detectPushSupport({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        isStandalone: false,
        hasNotification: true,
        hasServiceWorker: true,
        hasPushManager: false,
      }),
    ).toBe("unsupported");

    expect(
      detectPushSupport({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15",
        isStandalone: true,
        hasNotification: false,
        hasServiceWorker: true,
        hasPushManager: false,
      }),
    ).toBe("unsupported");
  });
});

describe("urlBase64ToUint8Array", () => {
  it("decodes URL-safe base64 strings with - and _ and missing padding", () => {
    // 0xfb, 0xff, 0xfe -> standard base64 "+//+" -> base64url "-__-"
    const bytes = urlBase64ToUint8Array("-__-");
    expect(Array.from(bytes)).toEqual([0xfb, 0xff, 0xfe]);

    // "hello" -> base64url "aGVsbG8" (no "=" padding)
    const hello = urlBase64ToUint8Array(" aGVsbG8 ");
    expect(new TextDecoder().decode(hello)).toBe("hello");
  });

  it("decodes a 65-byte uncompressed VAPID public key cleanly", () => {
    const raw = new Uint8Array(65);
    raw[0] = 0x04;
    for (let i = 1; i < 65; i += 1) {
      raw[i] = (i * 7) & 0xff;
    }
    const base64url = btoa(String.fromCharCode(...raw))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");

    const decoded = urlBase64ToUint8Array(base64url);
    expect(decoded.length).toBe(65);
    expect(Array.from(decoded)).toEqual(Array.from(raw));
  });
});

describe("local push preferences storage", () => {
  it("returns defaults when storage is empty or null", () => {
    const storage = createMemoryStorage();
    expect(loadLocalPushPreferences(storage)).toEqual(DEFAULT_PUSH_PREFERENCES);
    expect(loadLocalPushPreferences(null)).toEqual(DEFAULT_PUSH_PREFERENCES);
  });

  it("saves and reloads customized preferences", () => {
    const storage = createMemoryStorage();
    const custom = {
      minor_patch: false,
      event_end_d1: true,
      reward_exchange_d1: false,
      weekly_reset: true,
      sunday_maple: true,
      quiet_hours: false,
    };

    saveLocalPushPreferences(custom, storage);
    expect(storage.data.has(PUSH_PREFERENCES_STORAGE_KEY)).toBe(true);
    expect(loadLocalPushPreferences(storage)).toEqual(custom);
  });

  it("sanitizes partial or corrupted JSON payloads", () => {
    const storage = createMemoryStorage();
    storage.setItem(
      PUSH_PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        minor_patch: false,
        weekly_reset: "yes",
        sunday_maple: true,
      }),
    );

    expect(loadLocalPushPreferences(storage)).toEqual({
      ...DEFAULT_PUSH_PREFERENCES,
      minor_patch: false,
      sunday_maple: true,
    });

    storage.setItem(PUSH_PREFERENCES_STORAGE_KEY, "{broken-json");
    expect(loadLocalPushPreferences(storage)).toEqual(DEFAULT_PUSH_PREFERENCES);
    expect(sanitizePushPreferences(null)).toEqual(DEFAULT_PUSH_PREFERENCES);
  });

  it("fails safely without throwing when storage throws", () => {
    const broken = createThrowingStorage();
    expect(() =>
      saveLocalPushPreferences(DEFAULT_PUSH_PREFERENCES, broken),
    ).not.toThrow();
    expect(loadLocalPushPreferences(broken)).toEqual(DEFAULT_PUSH_PREFERENCES);
  });
});

describe("fetchVapidConfig", () => {
  it("returns enabled config when endpoint returns a valid publicKey", async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ enabled: true, publicKey: "BEl62iUYgUivxIkv69yViEuiBIa" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    await expect(fetchVapidConfig(mockFetch)).resolves.toEqual({
      enabled: true,
      publicKey: "BEl62iUYgUivxIkv69yViEuiBIa",
    });
  });

  it("fails gracefully to disabled on 404 or network error", async () => {
    const notFoundFetch = vi
      .fn()
      .mockResolvedValue(new Response("Not Found", { status: 404 }));
    await expect(fetchVapidConfig(notFoundFetch)).resolves.toEqual({
      enabled: false,
      publicKey: null,
    });

    const failingFetch = vi.fn().mockRejectedValue(new Error("Network down"));
    await expect(fetchVapidConfig(failingFetch)).resolves.toEqual({
      enabled: false,
      publicKey: null,
    });
  });
});
