import type { StorageLike } from "./viewStateRestore";

export const PUSH_PREFERENCES_STORAGE_KEY = "maple_core_push_prefs_v1";

export interface PushPreferences {
  minor_patch: boolean;
  event_end_d1: boolean;
  reward_exchange_d1: boolean;
  weekly_reset: boolean;
  sunday_maple: boolean;
  quiet_hours: boolean;
}

export const DEFAULT_PUSH_PREFERENCES: PushPreferences = {
  minor_patch: true,
  event_end_d1: true,
  reward_exchange_d1: true,
  weekly_reset: false,
  sunday_maple: false,
  quiet_hours: true,
};

export type PushSupportStatus = "supported" | "ios_needs_pwa" | "unsupported";

export interface PushSupportEnv {
  userAgent?: string;
  isStandalone?: boolean;
  hasNotification?: boolean;
  hasServiceWorker?: boolean;
  hasPushManager?: boolean;
}

export interface VapidConfig {
  enabled: boolean;
  publicKey: string | null;
}

export interface SendTestPushResult {
  mode: "server" | "local";
}

function isIosUserAgent(userAgent: string): boolean {
  if (/iPad|iPhone|iPod/i.test(userAgent)) {
    return true;
  }
  // iPadOS Safari desktop-mode detection when running in a real browser
  if (
    /Macintosh/i.test(userAgent) &&
    typeof navigator !== "undefined" &&
    typeof navigator.maxTouchPoints === "number" &&
    navigator.maxTouchPoints > 1 &&
    userAgent === navigator.userAgent
  ) {
    return true;
  }
  return false;
}

function detectStandaloneFromWindow(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const matchStandalone =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(display-mode: standalone)").matches;
    const navStandalone = Boolean(
      (navigator as Navigator & { standalone?: boolean }).standalone,
    );
    return matchStandalone || navStandalone;
  } catch {
    return false;
  }
}

export function detectPushSupport(env?: PushSupportEnv): PushSupportStatus {
  const userAgent =
    env?.userAgent ??
    (typeof navigator !== "undefined" ? navigator.userAgent : "");
  const isStandalone = env?.isStandalone ?? detectStandaloneFromWindow();
  const hasNotification =
    env?.hasNotification ??
    (typeof window !== "undefined" && "Notification" in window);
  const hasServiceWorker =
    env?.hasServiceWorker ??
    (typeof navigator !== "undefined" && "serviceWorker" in navigator);
  const hasPushManager =
    env?.hasPushManager ??
    (typeof window !== "undefined" && "PushManager" in window);

  if (isIosUserAgent(userAgent) && !isStandalone) {
    return "ios_needs_pwa";
  }

  if (hasNotification && hasServiceWorker && hasPushManager) {
    return "supported";
  }

  return "unsupported";
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const cleaned = base64String.trim();
  const padding = "=".repeat((4 - (cleaned.length % 4)) % 4);
  const base64 = (cleaned + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function sanitizePushPreferences(raw: unknown): PushPreferences {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_PUSH_PREFERENCES };
  }
  const obj = raw as Partial<Record<keyof PushPreferences, unknown>>;
  return {
    minor_patch:
      typeof obj.minor_patch === "boolean"
        ? obj.minor_patch
        : DEFAULT_PUSH_PREFERENCES.minor_patch,
    event_end_d1:
      typeof obj.event_end_d1 === "boolean"
        ? obj.event_end_d1
        : DEFAULT_PUSH_PREFERENCES.event_end_d1,
    reward_exchange_d1:
      typeof obj.reward_exchange_d1 === "boolean"
        ? obj.reward_exchange_d1
        : DEFAULT_PUSH_PREFERENCES.reward_exchange_d1,
    weekly_reset:
      typeof obj.weekly_reset === "boolean"
        ? obj.weekly_reset
        : DEFAULT_PUSH_PREFERENCES.weekly_reset,
    sunday_maple:
      typeof obj.sunday_maple === "boolean"
        ? obj.sunday_maple
        : DEFAULT_PUSH_PREFERENCES.sunday_maple,
    quiet_hours:
      typeof obj.quiet_hours === "boolean"
        ? obj.quiet_hours
        : DEFAULT_PUSH_PREFERENCES.quiet_hours,
  };
}

function getDefaultLocalStorage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadLocalPushPreferences(
  storage: StorageLike | null = getDefaultLocalStorage(),
): PushPreferences {
  if (!storage) {
    return { ...DEFAULT_PUSH_PREFERENCES };
  }
  try {
    const raw = storage.getItem(PUSH_PREFERENCES_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_PUSH_PREFERENCES };
    }
    return sanitizePushPreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PUSH_PREFERENCES };
  }
}

export function saveLocalPushPreferences(
  prefs: PushPreferences,
  storage: StorageLike | null = getDefaultLocalStorage(),
): void {
  if (!storage) return;
  try {
    const sanitized = sanitizePushPreferences(prefs);
    storage.setItem(PUSH_PREFERENCES_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // localStorage unavailable (private mode / quota) — skip silently.
  }
}

export async function fetchVapidConfig(
  fetchImpl: typeof fetch = fetch,
): Promise<VapidConfig> {
  try {
    const res = await fetchImpl("/api/push/vapid-public-key", {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) {
      return { enabled: false, publicKey: null };
    }
    const data = (await res.json()) as {
      enabled?: unknown;
      publicKey?: unknown;
    } | null;
    const publicKey =
      typeof data?.publicKey === "string" && data.publicKey.trim().length > 0
        ? data.publicKey.trim()
        : null;
    const enabled =
      data?.enabled !== undefined ? data.enabled === true && Boolean(publicKey) : Boolean(publicKey);
    return {
      enabled,
      publicKey: enabled ? publicKey : null,
    };
  } catch {
    return { enabled: false, publicKey: null };
  }
}

export async function getActivePushSubscription(): Promise<PushSubscription | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }
  try {
    const registration =
      (await navigator.serviceWorker.getRegistration("/")) ??
      (await navigator.serviceWorker.getRegistration());
    if (!registration?.pushManager) return null;
    return await registration.pushManager.getSubscription();
  } catch {
    return null;
  }
}

async function readApiErrorMessage(
  res: Response,
  fallback: string,
): Promise<string> {
  try {
    const data = (await res.json()) as { error?: unknown; message?: unknown };
    if (typeof data?.error === "string" && data.error.trim()) {
      return data.error.trim();
    }
    if (typeof data?.message === "string" && data.message.trim()) {
      return data.message.trim();
    }
  } catch {
    // Ignore non-JSON body
  }
  return fallback;
}

export async function subscribeBrowserPush(
  publicKey: string,
  preferences: PushPreferences,
): Promise<PushSubscription> {
  if (detectPushSupport() !== "supported") {
    throw new Error("이 브라우저에서는 웹 푸시 알림을 사용할 수 없습니다.");
  }

  if (Notification.permission === "denied") {
    throw new Error(
      "브라우저 알림 권한이 차단되어 있습니다. 사이트 설정에서 알림을 허용해 주세요.",
    );
  }

  const permission =
    Notification.permission === "granted"
      ? "granted"
      : await Notification.requestPermission();

  if (permission !== "granted") {
    throw new Error("브라우저 알림 권한이 허용되지 않았습니다.");
  }

  await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  const registration = await navigator.serviceWorker.ready;

  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    const applicationServerKey = urlBase64ToUint8Array(publicKey);
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: applicationServerKey as BufferSource,
    });
  }

  const sanitizedPrefs = sanitizePushPreferences(preferences);
  const subJson = subscription.toJSON();
  const endpoint = subJson.endpoint ?? subscription.endpoint;
  const p256dh = subJson.keys?.p256dh;
  const auth = subJson.keys?.auth;

  if (!endpoint || !p256dh || !auth) {
    throw new Error("브라우저 푸시 구독 키를 생성하지 못했습니다.");
  }

  const res = await fetch("/api/push/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      endpoint,
      keys: { p256dh, auth },
      preferences: sanitizedPrefs,
    }),
  });

  if (!res.ok) {
    throw new Error(
      await readApiErrorMessage(res, "알림 구독을 서버에 등록하지 못했습니다."),
    );
  }

  saveLocalPushPreferences(sanitizedPrefs);
  return subscription;
}

export async function updateBrowserPushPreferences(
  preferences: PushPreferences,
): Promise<PushPreferences> {
  const sanitizedPrefs = sanitizePushPreferences(preferences);
  saveLocalPushPreferences(sanitizedPrefs);

  const subscription = await getActivePushSubscription();
  if (!subscription) {
    throw new Error("활성화된 브라우저 알림 구독이 없습니다.");
  }

  const res = await fetch("/api/push/preferences", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      endpoint: subscription.endpoint,
      preferences: sanitizedPrefs,
    }),
  });

  if (!res.ok) {
    throw new Error(
      await readApiErrorMessage(res, "알림 설정을 저장하지 못했습니다."),
    );
  }

  return sanitizedPrefs;
}

export async function unsubscribeBrowserPush(): Promise<boolean> {
  const subscription = await getActivePushSubscription();
  if (!subscription) {
    return false;
  }

  try {
    await fetch("/api/push/unsubscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    });
  } catch {
    // Even if server unsubscribe fails or is offline, still remove local browser subscription.
  }

  return await subscription.unsubscribe();
}

async function showLocalPreviewNotification(): Promise<void> {
  const title = "메이플 코어 테스트 알림";
  const options: NotificationOptions = {
    body: "브라우저 알림이 정상적으로 표시됩니다.",
    icon: "/icon-192.png",
    tag: "maple-core-test-preview",
  };

  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const registration =
        (await navigator.serviceWorker.getRegistration("/")) ??
        (await navigator.serviceWorker.getRegistration());
      if (registration && typeof registration.showNotification === "function") {
        await registration.showNotification(title, {
          ...options,
          badge: "/icon-192.png",
          data: { url: "/" },
        });
        return;
      }
    } catch {
      // Fall through to window.Notification
    }
  }

  new Notification(title, options);
}

export async function sendTestBrowserPush(options?: {
  serverEnabled?: boolean;
}): Promise<SendTestPushResult> {
  const subscription = await getActivePushSubscription();

  if (subscription && options?.serverEnabled !== false) {
    const res = await fetch("/api/push/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    });

    if (res.ok) {
      return { mode: "server" };
    }

    if (res.status === 410) {
      throw new Error("브라우저 푸시 구독이 만료되었습니다. 알림을 껐다가 다시 켜 주세요.");
    }

    const apiError = await readApiErrorMessage(
      res,
      "테스트 알림 발송에 실패했습니다.",
    );

    if (
      (res.status === 503 ||
        (res.status === 404 && apiError !== "subscription not found")) &&
      typeof Notification !== "undefined" &&
      Notification.permission === "granted"
    ) {
      await showLocalPreviewNotification();
      return { mode: "local" };
    }

    throw new Error(apiError);
  }

  if (
    typeof Notification !== "undefined" &&
    Notification.permission === "granted"
  ) {
    await showLocalPreviewNotification();
    return { mode: "local" };
  }

  throw new Error("테스트 알림을 보내려면 먼저 브라우저 알림을 켜 주세요.");
}
