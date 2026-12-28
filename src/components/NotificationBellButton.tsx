import { Bell, BellRing, Check, Info, Send, ShieldAlert, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  DEFAULT_PUSH_PREFERENCES,
  detectPushSupport,
  fetchVapidConfig,
  getActivePushSubscription,
  loadLocalPushPreferences,
  saveLocalPushPreferences,
  sendTestBrowserPush,
  subscribeBrowserPush,
  unsubscribeBrowserPush,
  updateBrowserPushPreferences,
  type PushPreferences,
  type PushSupportStatus,
} from "@/lib/pushClient";

export const OPEN_PUSH_MODAL_EVENT = "maple-core:open-push-modal";
export const PUSH_SUBSCRIPTION_CHANGE_EVENT = "maple-core:push-subscription-change";

interface PreferenceToggleMeta {
  key: keyof PushPreferences;
  label: string;
  description: string;
}

const PREFERENCE_ITEMS: readonly PreferenceToggleMeta[] = [
  {
    key: "minor_patch",
    label: "마이너 패치 즉시 알림",
    description: "클라이언트 패치·긴급 점검 내용 반영 시 안내",
  },
  {
    key: "event_end_d1",
    label: "이벤트 종료 임박 (D-1)",
    description: "진행 중 이벤트 마감 하루 전 리마인드",
  },
  {
    key: "reward_exchange_d1",
    label: "보상 교환 마감 임박 (D-1)",
    description: "코인샵·보상 수령 기한 하루 전 리마인드",
  },
  {
    key: "weekly_reset",
    label: "주간 리셋 전 (수 21시)",
    description: "주간 보스·퀘스트 초기화 전 알림",
  },
  {
    key: "sunday_maple",
    label: "썬데이 메이플 (일 19시)",
    description: "일요일 혜택 마감 전 리마인드",
  },
  {
    key: "quiet_hours",
    label: "야간 방해 금지 (00:00~08:00)",
    description: "심야 시간대 알림 발송 보류",
  },
] as const;

type FeedbackTone = "success" | "error" | "info";

interface FeedbackMessage {
  tone: FeedbackTone;
  text: string;
}

function readNotificationPermission(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  try {
    return Notification.permission;
  } catch {
    return "unsupported";
  }
}

function StableSwapLabel({
  active,
  idleLabel,
  activeLabel,
}: {
  active: boolean;
  idleLabel: string;
  activeLabel: string;
}) {
  return (
    <span className="inline-grid [&>*]:col-start-1 [&>*]:row-start-1">
      <span className={active ? "invisible" : undefined}>{idleLabel}</span>
      <span className={active ? undefined : "invisible"} aria-hidden={!active}>
        {activeLabel}
      </span>
    </span>
  );
}

export function NotificationBellButton() {
  const [open, setOpen] = useState(false);
  const [supportStatus, setSupportStatus] =
    useState<PushSupportStatus>("supported");
  const [permission, setPermission] = useState<
    NotificationPermission | "unsupported"
  >("default");
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [serverEnabled, setServerEnabled] = useState(false);
  const [vapidPublicKey, setVapidPublicKey] = useState<string | null>(null);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [preferences, setPreferences] = useState<PushPreferences>(
    DEFAULT_PUSH_PREFERENCES,
  );
  const [busyAction, setBusyAction] = useState<
    null | "subscribe" | "save" | "test" | "unsubscribe"
  >(null);
  const [feedback, setFeedback] = useState<FeedbackMessage | null>(null);

  const titleId = useId();
  const descId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const updateSubscriptionState = useCallback((subscribed: boolean) => {
    setIsSubscribed(subscribed);
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent(PUSH_SUBSCRIPTION_CHANGE_EVENT, {
          detail: { subscribed },
        }),
      );
    }
  }, []);

  const refreshBrowserState = useCallback(async () => {
    const support = detectPushSupport();
    setSupportStatus(support);
    setPermission(readNotificationPermission());
    setPreferences(loadLocalPushPreferences());

    if (support === "supported") {
      const sub = await getActivePushSubscription();
      updateSubscriptionState(Boolean(sub));
    } else {
      updateSubscriptionState(false);
    }
  }, [updateSubscriptionState]);

  // Hydrate browser push state on mount
  useEffect(() => {
    void refreshBrowserState();
  }, [refreshBrowserState]);

  // Open the push modal when another component requests it (e.g. HomeHub banner)
  useEffect(() => {
    const handleOpen = () => setOpen(true);
    window.addEventListener(OPEN_PUSH_MODAL_EVENT, handleOpen);
    return () => window.removeEventListener(OPEN_PUSH_MODAL_EVENT, handleOpen);
  }, []);

  // Fetch server VAPID availability when modal opens
  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    void refreshBrowserState();
    setFeedback(null);

    void fetchVapidConfig().then((config) => {
      if (cancelled) return;
      setServerEnabled(config.enabled);
      setVapidPublicKey(config.publicKey);
      setConfigLoaded(true);
    });

    return () => {
      cancelled = true;
    };
  }, [open, refreshBrowserState]);

  const closeModal = useCallback(() => {
    setOpen(false);
  }, []);

  // Modal accessibility: body scroll lock, Escape close, Tab focus trap, focus restore
  useEffect(() => {
    if (!open) return;

    const triggerEl = triggerRef.current;
    const focusTimer = window.setTimeout(() => {
      closeBtnRef.current?.focus();
    }, 0);

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeModal();
        return;
      }

      if (e.key === "Tab") {
        const root = overlayRef.current;
        if (!root) return;
        const focusable = Array.from(
          root.querySelectorAll<HTMLElement>(
            'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter(
          (el) =>
            window.getComputedStyle(el).visibility !== "hidden" &&
            (el.offsetParent !== null || el === document.activeElement),
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.clearTimeout(focusTimer);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
      if (triggerEl && document.contains(triggerEl)) {
        try {
          triggerEl.focus();
        } catch {
          /* ignore */
        }
      }
    };
  }, [open, closeModal]);

  const handleTogglePreference = (key: keyof PushPreferences) => {
    setPreferences((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      saveLocalPushPreferences(next);
      return next;
    });
    setFeedback(null);
  };

  const handleEnablePush = async () => {
    setBusyAction("subscribe");
    setFeedback(null);
    try {
      if (serverEnabled && vapidPublicKey) {
        await subscribeBrowserPush(vapidPublicKey, preferences);
        updateSubscriptionState(true);
        setPermission(readNotificationPermission());
        setFeedback({
          tone: "success",
          text: "브라우저 알림이 켜졌습니다. 선택한 항목을 이 브라우저로 받아볼 수 있습니다.",
        });
      } else {
        // Preview mode when VAPID/D1 is not yet activated on the server
        if (typeof Notification === "undefined") {
          throw new Error("이 브라우저는 알림 API를 지원하지 않습니다.");
        }
        const nextPerm =
          Notification.permission === "granted"
            ? "granted"
            : await Notification.requestPermission();
        setPermission(nextPerm);
        saveLocalPushPreferences(preferences);
        if (nextPerm === "granted") {
          setFeedback({
            tone: "info",
            text: "브라우저 알림 권한을 확인했습니다. 푸시 서버 키 연동 완료 후 자동 수신됩니다.",
          });
        } else {
          setFeedback({
            tone: "error",
            text: "브라우저 알림 권한이 허용되지 않았습니다.",
          });
        }
      }
    } catch (err) {
      setPermission(readNotificationPermission());
      setFeedback({
        tone: "error",
        text:
          err instanceof Error
            ? err.message
            : "알림을 켜는 중 문제가 발생했습니다.",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSavePreferences = async () => {
    setBusyAction("save");
    setFeedback(null);
    try {
      if (isSubscribed && serverEnabled) {
        await updateBrowserPushPreferences(preferences);
        setFeedback({
          tone: "success",
          text: "알림 설정을 저장했습니다.",
        });
      } else {
        saveLocalPushPreferences(preferences);
        setFeedback({
          tone: "info",
          text: "이 브라우저에 알림 설정을 미리 저장했습니다.",
        });
      }
    } catch (err) {
      setFeedback({
        tone: "error",
        text:
          err instanceof Error
            ? err.message
            : "설정을 저장하는 중 문제가 발생했습니다.",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestPush = async () => {
    setBusyAction("test");
    setFeedback(null);
    try {
      const result = await sendTestBrowserPush({ serverEnabled });
      setFeedback({
        tone: "success",
        text:
          result.mode === "server"
            ? "테스트 푸시 알림을 발송했습니다. 잠시 후 알림이 표시됩니다."
            : "브라우저 미리보기 테스트 알림을 표시했습니다.",
      });
    } catch (err) {
      setFeedback({
        tone: "error",
        text:
          err instanceof Error
            ? err.message
            : "테스트 알림 발송에 실패했습니다.",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleUnsubscribe = async () => {
    setBusyAction("unsubscribe");
    setFeedback(null);
    try {
      await unsubscribeBrowserPush();
      updateSubscriptionState(false);
      setFeedback({
        tone: "info",
        text: "이 브라우저의 푸시 알림 구독을 해제했습니다.",
      });
    } catch (err) {
      setFeedback({
        tone: "error",
        text:
          err instanceof Error
            ? err.message
            : "알림을 끄는 중 문제가 발생했습니다.",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const isBusy = busyAction !== null;
  const isSupported = supportStatus === "supported";
  const isPermissionDenied = isSupported && permission === "denied";
  const canSendLocalTest =
    isSupported && !serverEnabled && permission === "granted";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-label={
          isSubscribed ? "브라우저 알림 설정 (켜짐)" : "브라우저 알림 설정"
        }
        aria-haspopup="dialog"
        aria-expanded={open}
        data-active={isSubscribed ? "true" : undefined}
        title={isSubscribed ? "브라우저 알림 켜짐 · 설정 열기" : "브라우저 알림 설정"}
        className="obs-trigger-btn relative h-11 px-1 inline-flex flex-col items-center justify-center gap-1 text-xs sm:text-[13px] font-semibold tracking-tight whitespace-nowrap shrink-0 cursor-pointer"
      >
        <span className="relative inline-flex items-center justify-center leading-none">
          {isSubscribed ? (
            <BellRing className="h-[18px] w-[18px]" aria-hidden="true" />
          ) : (
            <Bell className="h-[18px] w-[18px]" aria-hidden="true" />
          )}
          {isSubscribed && (
            <span
              className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-[var(--accent-vivid)] ring-2 ring-[var(--bg-canvas)]"
              aria-hidden="true"
            />
          )}
        </span>
        <span className="obs-trigger-indicator" aria-hidden="true" />
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={overlayRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descId}
            onClick={(e) => {
              if (e.target === e.currentTarget) closeModal();
            }}
            className="ui-modal-backdrop fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[var(--bg-canvas)]/55 dark:bg-black/78 backdrop-blur-sm pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"
          >
            <div className="ui-modal-panel relative w-full max-w-md rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] shadow-2xl overflow-hidden">
              {/* Header */}
              <div className="flex items-start justify-between gap-3 border-b ui-divider px-5 pt-5 pb-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <h2
                      id={titleId}
                      className="text-base sm:text-lg font-bold tracking-[-0.02em] ui-ink ko-heading"
                    >
                      브라우저 알림 설정
                    </h2>
                    {isSubscribed && (
                      <span className="inline-flex items-center rounded-full border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--badge-highlight-ink)]">
                        켜짐
                      </span>
                    )}
                  </div>
                  <p id={descId} className="text-xs leading-relaxed ui-ink-muted ko-wrap">
                    이메일·로그인 없이 이 브라우저로만 알림을 받습니다.
                  </p>
                </div>
                <button
                  ref={closeBtnRef}
                  type="button"
                  onClick={closeModal}
                  aria-label="닫기"
                  className="ui-hit-44 h-9 w-9 -mr-1.5 -mt-1 inline-flex items-center justify-center rounded-lg ui-ink-muted hover:ui-ink hover:bg-[var(--pill-bg)] transition-colors cursor-pointer shrink-0"
                >
                  <X className="h-4.5 w-4.5" aria-hidden="true" />
                </button>
              </div>

              {/* Body */}
              <div className="max-h-[70dvh] overflow-y-auto px-5 py-4 space-y-4">
                {/* Support / Status Notices */}
                {supportStatus === "ios_needs_pwa" && (
                  <div
                    role="status"
                    className="flex items-start gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--bg-inset)] p-3 text-xs leading-relaxed ui-ink-sub ko-wrap"
                  >
                    <Info
                      className="h-4 w-4 shrink-0 mt-0.5 text-[var(--accent)]"
                      aria-hidden="true"
                    />
                    <p>
                      iPhone/iPad Safari에서는 공유 버튼 → &apos;홈 화면에 추가&apos; 후
                      앱에서 알림을 켤 수 있습니다.
                    </p>
                  </div>
                )}

                {supportStatus === "unsupported" && (
                  <div
                    role="status"
                    className="flex items-start gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--bg-inset)] p-3 text-xs leading-relaxed ui-ink-sub ko-wrap"
                  >
                    <ShieldAlert
                      className="h-4 w-4 shrink-0 mt-0.5 text-[var(--tone-warning)]"
                      aria-hidden="true"
                    />
                    <p>
                      현재 브라우저는 웹 푸시 알림을 지원하지 않습니다. 최신
                      Chrome·Edge·Firefox 또는 홈 화면에 추가한 Safari 앱에서 이용해
                      주세요.
                    </p>
                  </div>
                )}

                {isPermissionDenied && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--bg-inset)] p-3 text-xs leading-relaxed ui-ink-sub ko-wrap"
                  >
                    <ShieldAlert
                      className="h-4 w-4 shrink-0 mt-0.5 text-[var(--tone-negative)]"
                      aria-hidden="true"
                    />
                    <p>
                      이 사이트의 알림 권한이 차단되어 있습니다. 주소창 사이트
                      설정에서 알림을 허용한 뒤 다시 시도해 주세요.
                    </p>
                  </div>
                )}

                {isSupported && configLoaded && !serverEnabled && (
                  <div
                    role="status"
                    className="flex items-start gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--bg-inset)] p-3 text-xs leading-relaxed ui-ink-sub ko-wrap"
                  >
                    <Info
                      className="h-4 w-4 shrink-0 mt-0.5 text-[var(--tone-warning)]"
                      aria-hidden="true"
                    />
                    <p>
                      푸시 서버 키 연동 대기 중입니다 (현재 브라우저 권한 확인 및
                      설정 미리보기만 가능합니다)
                    </p>
                  </div>
                )}

                {/* Preference Toggle List */}
                <fieldset
                  disabled={!isSupported || isBusy}
                  className="space-y-1.5 disabled:opacity-60"
                >
                  <legend className="sr-only">알림 항목 선택</legend>
                  {PREFERENCE_ITEMS.map((item) => {
                    const checked = preferences[item.key];
                    return (
                      <div
                        key={item.key}
                        className="flex items-center justify-between gap-3 rounded-xl px-2.5 py-2 transition-colors hover:bg-[var(--bg-inset-soft)]"
                      >
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold leading-snug ui-ink">
                            {item.label}
                          </div>
                          <div className="text-[11px] leading-snug ui-ink-muted ko-wrap">
                            {item.description}
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={checked}
                          aria-label={item.label}
                          disabled={!isSupported || isBusy}
                          onClick={() => handleTogglePreference(item.key)}
                          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-not-allowed ${
                            checked
                              ? "bg-[var(--pill-active-bg)]"
                              : "border border-[var(--border-control)] bg-[var(--bg-inset)]"
                          }`}
                        >
                          <span
                            className={`inline-block h-4 w-4 rounded-full transition-transform ${
                              checked
                                ? "translate-x-6 bg-[var(--pill-active-ink)]"
                                : "translate-x-1 bg-[var(--ink-muted)]"
                            }`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </fieldset>

                {/* Inline status feedback */}
                {feedback && (
                  <p
                    role="status"
                    aria-live="polite"
                    className={`rounded-xl border border-[var(--line)] bg-[var(--bg-inset)] px-3 py-2 text-xs leading-relaxed ko-wrap ${
                      feedback.tone === "success"
                        ? "text-[var(--tone-positive)]"
                        : feedback.tone === "error"
                          ? "text-[var(--tone-negative)]"
                          : "ui-ink-sub"
                    }`}
                  >
                    {feedback.text}
                  </p>
                )}
              </div>

              {/* Footer Actions */}
              <div className="border-t ui-divider px-5 py-4 space-y-3">
                {isSupported && (
                  <div className="flex flex-wrap items-center gap-2">
                    {isSubscribed ? (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={handleSavePreferences}
                          className="flex-1 min-w-[7rem] h-10 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--pill-active-bg)] px-4 text-xs font-semibold text-[var(--pill-active-ink)] transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          <StableSwapLabel
                            active={busyAction === "save"}
                            idleLabel="설정 저장"
                            activeLabel="저장 중..."
                          />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={handleTestPush}
                          className="h-10 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-control)] bg-[var(--bg-inset)] px-3.5 text-xs font-semibold ui-ink transition-colors hover:bg-[var(--pill-hover)] disabled:opacity-50 cursor-pointer"
                        >
                          <Send className="h-3.5 w-3.5" aria-hidden="true" />
                          <StableSwapLabel
                            active={busyAction === "test"}
                            idleLabel="테스트 알림"
                            activeLabel="발송 중..."
                          />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={handleUnsubscribe}
                          className="h-10 inline-flex items-center justify-center rounded-xl px-3 text-xs font-semibold text-[var(--tone-negative)] transition-colors hover:bg-[var(--pill-bg)] disabled:opacity-50 cursor-pointer"
                        >
                          <StableSwapLabel
                            active={busyAction === "unsubscribe"}
                            idleLabel="알림 끄기"
                            activeLabel="해제 중..."
                          />
                        </button>
                      </>
                    ) : canSendLocalTest ? (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={handleSavePreferences}
                          className="flex-1 min-w-[7rem] h-10 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--pill-active-bg)] px-4 text-xs font-semibold text-[var(--pill-active-ink)] transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          <StableSwapLabel
                            active={busyAction === "save"}
                            idleLabel="설정 저장"
                            activeLabel="저장 중..."
                          />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={handleTestPush}
                          className="h-10 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-control)] bg-[var(--bg-inset)] px-3.5 text-xs font-semibold ui-ink transition-colors hover:bg-[var(--pill-hover)] disabled:opacity-50 cursor-pointer"
                        >
                          <Send className="h-3.5 w-3.5" aria-hidden="true" />
                          <StableSwapLabel
                            active={busyAction === "test"}
                            idleLabel="테스트 알림"
                            activeLabel="표시 중..."
                          />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy || isPermissionDenied}
                        onClick={handleEnablePush}
                        className="w-full h-10 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--pill-active-bg)] px-4 text-xs font-semibold text-[var(--pill-active-ink)] transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
                      >
                        <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                        <StableSwapLabel
                          active={busyAction === "subscribe"}
                          idleLabel="브라우저 알림 켜기"
                          activeLabel="연결 중..."
                        />
                      </button>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 text-[11px] ui-ink-muted">
                  <span>익명 푸시 구독 정보만 저장됩니다.</span>
                  <a
                    href="/privacy"
                    className="footer-ghost-btn font-medium text-[var(--accent)]"
                  >
                    개인정보처리방침
                  </a>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
