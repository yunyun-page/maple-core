import { useEffect, useRef, type RefObject } from "react";

interface ModalAccessibilityOptions {
  open: boolean;
  onClose: () => void;
  overlayRef: RefObject<HTMLElement | null>;
  initialFocusRef: RefObject<HTMLElement | null>;
}

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "a[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

export function useModalAccessibility({
  open,
  onClose,
  overlayRef,
  initialFocusRef,
}: ModalAccessibilityOptions): void {
  const onCloseRef = useRef(onClose);
  const lastFocusedRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open || typeof document === "undefined") return;

    lastFocusedRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const overlay = overlayRef.current;
    const backgroundEls = overlay
      ? Array.from(document.body.children).filter(
          (element) =>
            element !== overlay &&
            !element.contains(overlay) &&
            !element.hasAttribute("inert"),
        )
      : [];
    backgroundEls.forEach((element) => element.setAttribute("inert", ""));

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusTimer = window.setTimeout(() => {
      initialFocusRef.current?.focus();
    }, 0);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;

      const root = overlayRef.current;
      if (!root) return;
      const focusable = Array.from(
        root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter(
        (element) =>
          !element.closest("[inert]") &&
          !element.closest('[aria-hidden="true"]') &&
          window.getComputedStyle(element).visibility !== "hidden" &&
          (element.offsetParent !== null ||
            element === document.activeElement),
      );
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!root.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
      // Remove our inert markers before restoring the trigger's focus.
      backgroundEls.forEach((element) => element.removeAttribute("inert"));
      const lastFocused = lastFocusedRef.current;
      if (lastFocused && document.contains(lastFocused)) {
        try {
          lastFocused.focus();
        } catch {
          // The trigger may have been removed while the modal was open.
        }
      }
    };
  }, [open, overlayRef, initialFocusRef]);
}
