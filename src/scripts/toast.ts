let toastTimer: number | null = null;
let toastRemainingMs = 0;
let toastStartedAt = 0;
let toastRunning = false;
let toastHovered = false;
let toastFocused = false;
let toastBoundEl: HTMLElement | null = null;

const TOAST_HIDE_CLASSES = [
  "opacity-0",
  "translate-y-[25%]",
  "invisible",
  "pointer-events-none",
];
const TOAST_SHOW_CLASSES = [
  "opacity-100",
  "translate-y-0",
  "visible",
  "pointer-events-auto",
];

function clearToastTimer(): void {
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }
}

function toastShouldPause(): boolean {
  return document.hidden || toastHovered || toastFocused;
}

function syncToastTimer(el: HTMLElement): void {
  if (toastShouldPause()) {
    if (toastRunning) {
      toastRemainingMs = Math.max(
        0,
        toastRemainingMs - (Date.now() - toastStartedAt),
      );
      clearToastTimer();
      toastRunning = false;
    }
    return;
  }
  if (!toastRunning && toastRemainingMs > 0) {
    toastStartedAt = Date.now();
    toastRunning = true;
    toastTimer = window.setTimeout(function () {
      toastTimer = null;
      toastRunning = false;
      toastRemainingMs = 0;
      hideToastEl(el);
    }, toastRemainingMs);
  }
}

function hideToastEl(el: HTMLElement): void {
  clearToastTimer();
  toastRunning = false;
  toastRemainingMs = 0;
  el.classList.add(...TOAST_HIDE_CLASSES);
  el.classList.remove(...TOAST_SHOW_CLASSES);
}

function bindToastListeners(el: HTMLElement): void {
  if (toastBoundEl === el) return;
  toastBoundEl = el;
  el.addEventListener("pointerenter", function () {
    toastHovered = true;
    syncToastTimer(el);
  });
  el.addEventListener("pointerleave", function () {
    toastHovered = false;
    syncToastTimer(el);
  });
  el.addEventListener("focusin", function () {
    toastFocused = true;
    syncToastTimer(el);
  });
  el.addEventListener("focusout", function () {
    toastFocused = false;
    syncToastTimer(el);
  });
  document.addEventListener("visibilitychange", function () {
    syncToastTimer(el);
  });
}

export function showToast(msg: string, durationMs = 2200): void {
  const el = document.getElementById("toast");
  const txt = document.getElementById("toast-message");
  if (!el || !txt) return;
  txt.textContent = msg;
  clearToastTimer();
  toastRunning = false;
  toastRemainingMs = durationMs;
  el.classList.remove(...TOAST_HIDE_CLASSES);
  el.classList.add(...TOAST_SHOW_CLASSES);
  bindToastListeners(el);
  syncToastTimer(el);
}

export function copyEmail(email: string): void {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard
      .writeText(email)
      .then(function () {
        showToast(email + " 주소를 복사했습니다");
      })
      .catch(function () {
        showToast(email);
      });
  } else {
    showToast(email);
  }
}

export function initCopyEmailButtons(): void {
  document
    .querySelectorAll<HTMLButtonElement>("[data-copy-email]")
    .forEach(function (btn) {
      btn.addEventListener("click", function () {
        const email = btn.dataset.copyEmail;
        if (email) copyEmail(email);
      });
    });
}
