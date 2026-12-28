import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ExternalLink, Loader2, RotateCcw, X } from "lucide-react";
import type { PatchReaderDocumentView } from "@/lib/patchAuxData";
import { AccessibleScrollPane } from "./AccessibleScrollPane";

export interface PatchReaderDrawerProps {
  open: boolean;
  onClose: () => void;
  readerDataUrl: string;
  patchTitle: string;
  sourceUrl: string;
}

const readerDocumentCache = new Map<string, PatchReaderDocumentView>();
const inFlightRequests = new Map<string, Promise<PatchReaderDocumentView>>();

async function fetchReaderDocument(
  url: string,
  forceReload = false,
): Promise<PatchReaderDocumentView> {
  if (!forceReload && readerDocumentCache.has(url)) {
    return readerDocumentCache.get(url)!;
  }
  const pending = inFlightRequests.get(url);
  if (pending && !forceReload) return pending;

  const promise = (async () => {
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) {
      throw new Error(`원문 데이터를 불러오지 못했습니다. (HTTP ${res.status})`);
    }
    const doc = (await res.json()) as PatchReaderDocumentView;
    readerDocumentCache.set(url, doc);
    return doc;
  })();

  inFlightRequests.set(url, promise);
  try {
    return await promise;
  } finally {
    inFlightRequests.delete(url);
  }
}

const READER_CONTENT_CLASSES = [
  "maple-reader-content",
  "text-[var(--ink-primary)] leading-[1.8] break-words",
  "[&_section]:mb-10 [&_section:last-child]:mb-0",
  "[&_h2]:text-lg [&_h2]:font-bold [&_h2]:text-[var(--ink-primary)] [&_h2]:mt-0 [&_h2]:mb-4 [&_h2]:pb-2 [&_h2]:border-b [&_h2]:border-[var(--line)] [&_h2]:max-w-[65ch] [&_h2]:mx-auto",
  "[&_h3]:text-[0.95rem] [&_h3]:font-semibold [&_h3]:text-[var(--ink-primary)] [&_h3]:mt-5 [&_h3]:mb-2 [&_h3]:max-w-[65ch] [&_h3]:mx-auto",
  "[&_p]:my-2 [&_p]:text-[0.9375rem] [&_p]:leading-[1.8] [&_p]:text-[var(--ink-secondary)] [&_p]:max-w-[65ch] [&_p]:mx-auto",
  "[&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1.5 [&_ul]:max-w-[65ch] [&_ul]:mx-auto",
  "[&_li]:text-[0.9375rem] [&_li]:leading-[1.75] [&_li]:text-[var(--ink-secondary)] [&_li]:marker:text-[var(--accent)]",
  "[&_.reader-table-wrap]:my-4 [&_.reader-table-wrap]:overflow-x-auto [&_.reader-table-wrap]:rounded-lg [&_.reader-table-wrap]:border [&_.reader-table-wrap]:border-[var(--line)]",
  "[&_table]:w-full [&_table]:min-w-[480px] [&_table]:border-collapse [&_table]:text-xs",
  "[&_th]:bg-[var(--bg-inset)] [&_th]:px-3 [&_th]:py-2.5 [&_th]:text-left [&_th]:font-semibold [&_th]:text-[var(--ink-primary)]",
  "[&_td]:px-3 [&_td]:py-2.5 [&_td]:text-left [&_td]:border-t [&_td]:border-[var(--line)] [&_td]:text-[var(--ink-secondary)]",
].join(" ");

type LoadState = "idle" | "loading" | "success" | "error";

export function PatchReaderDrawer({
  open,
  onClose,
  readerDataUrl,
  patchTitle,
  sourceUrl,
}: PatchReaderDrawerProps) {
  const titleId = useId();
  const overlayRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [doc, setDoc] = useState<PatchReaderDocumentView | null>(
    () => readerDocumentCache.get(readerDataUrl) ?? null,
  );
  const [status, setStatus] = useState<LoadState>(() =>
    readerDocumentCache.has(readerDataUrl) ? "success" : "idle",
  );
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [retryToken, setRetryToken] = useState(0);
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    if (readerDocumentCache.has(readerDataUrl) && retryToken === 0) {
      setDoc(readerDocumentCache.get(readerDataUrl)!);
      setStatus("success");
      setErrorMessage("");
      return;
    }

    setStatus("loading");
    setErrorMessage("");
    fetchReaderDocument(readerDataUrl, retryToken > 0)
      .then((result) => {
        if (cancelled) return;
        setDoc(result);
        setStatus("success");
        setActiveSectionId(result.sections[0]?.id ?? null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setStatus("error");
        setErrorMessage(
          err instanceof Error && err.message
            ? err.message
            : "원문을 불러오는 중 오류가 발생했습니다.",
        );
      });

    return () => {
      cancelled = true;
    };
  }, [open, readerDataUrl, retryToken]);

  useEffect(() => {
    if (!open) return;

    lastFocusedRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const overlay = overlayRef.current;
    const backgroundEls = overlay
      ? Array.from(document.body.children).filter(
          (el) =>
            el !== overlay &&
            !el.contains(overlay) &&
            !el.hasAttribute("inert"),
        )
      : [];
    backgroundEls.forEach((el) => el.setAttribute("inert", ""));

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusTimer = window.setTimeout(() => {
      closeBtnRef.current?.focus();
    }, 0);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
        return;
      }

      if (e.key === "Tab") {
        const root = overlayRef.current;
        if (!root) return;
        const focusable = Array.from(
          root.querySelectorAll<HTMLElement>(
            'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter(
          (el) =>
            el instanceof HTMLElement &&
            !el.closest("[inert]") &&
            !el.closest('[aria-hidden="true"]') &&
            window.getComputedStyle(el).visibility !== "hidden" &&
            (el.offsetParent !== null || el === document.activeElement),
        );
        if (focusable.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusable[0];
        const lastEl = focusable[focusable.length - 1];
        if (!root.contains(document.activeElement)) {
          e.preventDefault();
          (e.shiftKey ? lastEl : first).focus();
        } else if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          lastEl.focus();
        } else if (!e.shiftKey && document.activeElement === lastEl) {
          e.preventDefault();
          first.focus();
        }
        return;
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.clearTimeout(focusTimer);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
      // Remove inert from background elements BEFORE restoring focus,
      // otherwise focusing a previously-inert trigger would fail.
      backgroundEls.forEach((el) => el.removeAttribute("inert"));
      const last = lastFocusedRef.current;
      if (last && document.contains(last)) {
        try {
          last.focus();
        } catch {
          /* ignore */
        }
      }
    };
  }, [open]);

  const jumpToSection = useCallback((sectionId: string) => {
    setActiveSectionId(sectionId);
    const root = scrollRef.current;
    if (!root) return;
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const target = Array.from(
      root.querySelectorAll<HTMLElement>("[data-reader-section]"),
    ).find((el) => el.dataset.readerSection === sectionId);
    if (target) {
      const top =
        target.getBoundingClientRect().top -
        root.getBoundingClientRect().top +
        root.scrollTop -
        8;
      root.scrollTo({
        top,
        behavior: prefersReducedMotion ? "auto" : "smooth",
      });
    }
  }, []);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={overlayRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="ui-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-canvas)]/60 dark:bg-black/75 backdrop-blur-sm pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-6"
    >
      <div className="ui-modal-panel relative flex w-full max-w-4xl h-full max-h-[92dvh] flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] shadow-2xl">
        <div className="sticky top-0 z-10 shrink-0 border-b border-[var(--line)] bg-[var(--bg-card)] px-4 sm:px-7 pt-4 pb-3 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <p className="text-[11px] font-semibold tracking-wide text-[var(--accent)]">
                원문 읽기 모드 · 공식 업데이트 공지 전문
              </p>
              <h2
                id={titleId}
                className="text-base sm:text-xl font-bold ui-ink ko-heading leading-snug"
              >
                {patchTitle}
              </h2>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <a
                href={sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 h-10 px-3 rounded-lg bg-[var(--pill-bg)] text-xs font-semibold text-[var(--pill-ink)] hover:opacity-90 transition-opacity"
              >
                <span className="hidden sm:inline">공식 원문 열기</span>
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
              <button
                ref={closeBtnRef}
                type="button"
                onClick={onClose}
                aria-label="닫기"
                className="ui-hit-44 h-10 w-10 inline-flex items-center justify-center rounded-lg ui-ink-muted hover:ui-ink hover:bg-[var(--pill-bg)] transition-colors cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          {status === "success" && doc && doc.sections.length > 0 && (
            <nav
              aria-label="원문 섹션 바로가기"
              className="ui-scroll-fade-x flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1 pr-6"
            >
              {doc.sections.map((section) => {
                const active = activeSectionId === section.id;
                return (
                  <button
                    key={section.id}
                    type="button"
                    onClick={() => jumpToSection(section.id)}
                    className={`snap-start shrink-0 max-w-[240px] truncate px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? "bg-[var(--pill-active-bg)] text-[var(--pill-active-ink)]"
                        : "bg-[var(--pill-bg)] text-[var(--pill-ink)] hover:opacity-85"
                    }`}
                    title={section.title}
                  >
                    {section.title}
                  </button>
                );
              })}
            </nav>
          )}
        </div>

        <AccessibleScrollPane
          ref={scrollRef}
          labelledBy={titleId}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-8 py-6"
        >
          {(status === "loading" || status === "idle") && (
            <div
              className="space-y-6 animate-pulse"
              role="status"
              aria-live="polite"
            >
              <div className="flex items-center gap-2 text-sm font-medium ui-ink-sub">
                <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
                <span>공식 원문을 불러오고 있어요…</span>
              </div>
              {[0, 1, 2].map((i) => (
                <div key={i} className="space-y-3">
                  <div className="h-6 w-48 rounded-md bg-[var(--pill-bg)]" />
                  <div className="h-4 w-full rounded bg-[var(--pill-bg)]" />
                  <div className="h-4 w-11/12 rounded bg-[var(--pill-bg)]" />
                  <div className="h-24 w-full rounded-xl bg-[var(--bg-inset-soft)]" />
                </div>
              ))}
            </div>
          )}

          {status === "error" && (
            <div
              className="rounded-xl border border-[var(--line)] bg-[var(--bg-inset)] px-5 py-8 text-center space-y-4"
              role="alert"
            >
              <p className="text-sm font-semibold ui-ink">{errorMessage}</p>
              <p className="text-xs ui-ink-muted">
                잠시 후 다시 시도하거나 상단의 공식 원문 열기 버튼을 이용해 주세요.
              </p>
              <button
                type="button"
                onClick={() => setRetryToken((n) => n + 1)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--pill-active-bg)] text-xs font-semibold text-[var(--pill-active-ink)] cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>다시 시도</span>
              </button>
            </div>
          )}

          {status === "success" && doc && (
            <article className={READER_CONTENT_CLASSES}>
              {doc.sections.map((section) => (
                <section
                  key={section.id}
                  data-reader-section={section.id}
                  aria-label={section.title}
                >
                  <div
                    dangerouslySetInnerHTML={{ __html: section.html }}
                  />
                </section>
              ))}
              {doc.sections.length === 0 && (
                <p className="text-sm ui-ink-muted py-8 text-center">
                  표시할 원문 섹션이 없습니다.
                </p>
              )}
            </article>
          )}
        </AccessibleScrollPane>
      </div>
    </div>,
    document.body,
  );
}

export default PatchReaderDrawer;
