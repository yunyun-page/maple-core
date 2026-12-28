/* Maple Core Web Push Service Worker (zero external dependencies) */

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

/**
 * Resolve a notification click URL safely.
 * Only allows relative "/" paths (excluding protocol-relative "//") or same-origin URLs.
 */
function resolveSafeTargetUrl(rawUrl) {
  const origin = self.location.origin;
  if (typeof rawUrl !== "string") {
    return new URL("/", origin).href;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return new URL("/", origin).href;
  }
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    try {
      const resolved = new URL(trimmed, origin);
      if (resolved.origin === origin) {
        return resolved.href;
      }
    } catch {
      return new URL("/", origin).href;
    }
  }
  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      parsed.origin === origin
    ) {
      return parsed.href;
    }
  } catch {
    // Ignore invalid URLs and fall back to root
  }
  return new URL("/", origin).href;
}

self.addEventListener("push", (event) => {
  let title = "메이플 코어 알림";
  let body = "";
  let tag;
  let url = "/";

  if (event.data) {
    try {
      const payload = event.data.json();
      if (payload && typeof payload === "object") {
        if (typeof payload.title === "string" && payload.title.trim()) {
          title = payload.title.trim();
        }
        if (typeof payload.body === "string") {
          body = payload.body;
        }
        if (typeof payload.tag === "string" && payload.tag.trim()) {
          tag = payload.tag.trim();
        }
        if (typeof payload.url === "string" && payload.url.trim()) {
          url = payload.url.trim();
        } else if (
          payload.data &&
          typeof payload.data === "object" &&
          typeof payload.data.url === "string" &&
          payload.data.url.trim()
        ) {
          url = payload.data.url.trim();
        }
      }
    } catch {
      try {
        const text = event.data.text();
        if (typeof text === "string" && text.trim()) {
          body = text.trim();
        }
      } catch {
        // Ignore unreadable push payload
      }
    }
  }

  const safeUrl = resolveSafeTargetUrl(url);
  const options = {
    body,
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    data: { url: safeUrl },
  };
  if (tag) {
    options.tag = tag;
  }

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const rawUrl =
    event.notification &&
    event.notification.data &&
    typeof event.notification.data.url === "string"
      ? event.notification.data.url
      : "/";
  const targetUrl = resolveSafeTargetUrl(rawUrl);

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windowClients) => {
        let exactMatch = null;
        let sameOriginMatch = null;

        for (const client of windowClients) {
          try {
            const clientUrl = new URL(client.url);
            if (clientUrl.origin !== self.location.origin) continue;
            if (!sameOriginMatch) sameOriginMatch = client;
            if (clientUrl.href === targetUrl) {
              exactMatch = client;
              break;
            }
          } catch {
            // Ignore malformed client URLs
          }
        }

        const matched = exactMatch || sameOriginMatch;
        if (matched) {
          const focusPromise =
            typeof matched.focus === "function"
              ? matched.focus()
              : Promise.resolve(matched);
          if (
            matched.url !== targetUrl &&
            typeof matched.navigate === "function"
          ) {
            return matched
              .navigate(targetUrl)
              .then((navigated) =>
                navigated && typeof navigated.focus === "function"
                  ? navigated.focus()
                  : focusPromise,
              )
              .catch(() => focusPromise);
          }
          return focusPromise;
        }

        if (typeof self.clients.openWindow === "function") {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      }),
  );
});
