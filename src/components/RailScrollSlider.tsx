import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

export interface ScrollIndicatorMetrics {
  topPct: number;
  heightPct: number;
  ariaValueNow: number;
  translateYPct: number;
}

const DEFAULT_METRICS: ScrollIndicatorMetrics = {
  topPct: 0,
  heightPct: 100,
  ariaValueNow: 0,
  translateYPct: 0,
};

function setAttributeIfChanged(el: Element, name: string, value: string) {
  if (el.getAttribute(name) !== value) {
    el.setAttribute(name, value);
  }
}

export function useScrollIndicator(
  scrollRef: RefObject<HTMLDivElement | null>,
  trackRef: RefObject<HTMLDivElement | null>,
  thumbRef: RefObject<HTMLDivElement | null>,
  resetKey: string | number = "",
) {
  const [visible, setVisible] = useState(false);
  const visibleRef = useRef(false);
  const rafIdRef = useRef<number | null>(null);
  const lastMetricsRef = useRef<ScrollIndicatorMetrics>(DEFAULT_METRICS);

  const syncNow = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;

    const { scrollTop, scrollHeight, clientHeight } = el;
    const maxScroll = scrollHeight - clientHeight;
    const remainingBottom = scrollHeight - scrollTop - clientHeight;

    if (maxScroll <= 2) {
      setAttributeIfChanged(el, "data-fade-top", "false");
      setAttributeIfChanged(el, "data-fade-bottom", "false");
      lastMetricsRef.current = DEFAULT_METRICS;
      if (visibleRef.current) {
        visibleRef.current = false;
        setVisible(false);
      }
      return;
    }

    const heightPct = Math.max(
      12,
      Math.min(88, (clientHeight / scrollHeight) * 100),
    );
    const ratio = Math.max(0, Math.min(1, scrollTop / maxScroll));
    const topPct = ratio * (100 - heightPct);
    const fadeTop = scrollTop > 2;
    const fadeBottom = remainingBottom > 2;
    const ariaValueNow = Math.round(ratio * 100);

    setAttributeIfChanged(el, "data-fade-top", fadeTop ? "true" : "false");
    setAttributeIfChanged(
      el,
      "data-fade-bottom",
      fadeBottom ? "true" : "false",
    );

    const track = trackRef.current;
    if (track) {
      setAttributeIfChanged(track, "aria-valuenow", String(ariaValueNow));
    }

    const translateYPct = heightPct > 0 ? (topPct / heightPct) * 100 : 0;

    lastMetricsRef.current = { topPct, heightPct, ariaValueNow, translateYPct };

    const thumb = thumbRef.current;
    if (thumb) {
      thumb.style.height = `${heightPct}%`;
      thumb.style.transform = `translate3d(0, ${translateYPct}%, 0)`;
    }

    if (!visibleRef.current) {
      visibleRef.current = true;
      setVisible(true);
    }
  }, [scrollRef, trackRef, thumbRef]);

  const scheduleSync = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      syncNow();
    });
  }, [syncNow]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    scheduleSync();
    el.addEventListener("scroll", scheduleSync, { passive: true });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => scheduleSync());
      ro.observe(el);
      if (el.firstElementChild) {
        ro.observe(el.firstElementChild);
      }
    }

    return () => {
      el.removeEventListener("scroll", scheduleSync);
      ro?.disconnect();
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [scrollRef, resetKey, scheduleSync]);

  return { visible, lastMetricsRef, scheduleSync };
}

interface RailScrollSliderProps {
  scrollRef: RefObject<HTMLDivElement | null>;
  resetKey?: string | number;
  ariaLabel: string;
  controlsId: string;
  className?: string;
}

export function RailScrollSlider({
  scrollRef,
  resetKey = "",
  ariaLabel,
  controlsId,
  className,
}: RailScrollSliderProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const pendingClientYRef = useRef<number | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);

  const { visible, lastMetricsRef, scheduleSync } = useScrollIndicator(
    scrollRef,
    trackRef,
    thumbRef,
    resetKey,
  );

  const scrollToClientY = useCallback(
    (clientY: number) => {
      const scroller = scrollRef.current;
      const track = trackRef.current;
      if (!scroller || !track) return;
      const maxScroll = scroller.scrollHeight - scroller.clientHeight;
      if (maxScroll <= 0) return;
      const rect = track.getBoundingClientRect();
      if (rect.height <= 0) return;
      const heightPct = Math.max(
        12,
        Math.min(88, (scroller.clientHeight / scroller.scrollHeight) * 100),
      );
      const thumbPx = (heightPct / 100) * rect.height;
      const usable = rect.height - thumbPx;
      if (usable <= 0) return;
      const clampedTop = Math.max(
        0,
        Math.min(usable, clientY - rect.top - thumbPx / 2),
      );
      scroller.scrollTop = (clampedTop / usable) * maxScroll;
      scheduleSync();
    },
    [scrollRef, scheduleSync],
  );

  const cancelDragRaf = useCallback(() => {
    if (dragRafRef.current !== null) {
      window.cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    pendingClientYRef.current = null;
  }, []);

  useEffect(() => cancelDragRaf, [cancelDragRaf]);

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      draggingRef.current = true;
      setDragging(true);
      e.currentTarget.setPointerCapture(e.pointerId);
      scrollToClientY(e.clientY);
    },
    [scrollToClientY],
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current) return;
      pendingClientYRef.current = e.clientY;
      if (dragRafRef.current !== null) return;
      dragRafRef.current = window.requestAnimationFrame(() => {
        dragRafRef.current = null;
        if (pendingClientYRef.current !== null) {
          scrollToClientY(pendingClientYRef.current);
        }
      });
    },
    [scrollToClientY],
  );

  const handlePointerUp = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      setDragging(false);
      cancelDragRaf();
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    },
    [cancelDragRaf],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const scroller = scrollRef.current;
      if (!scroller) return;
      const maxScroll = scroller.scrollHeight - scroller.clientHeight;
      if (maxScroll <= 0) return;
      const page = Math.max(120, Math.round(scroller.clientHeight * 0.85));
      let handled = true;
      switch (e.key) {
        case "ArrowDown":
          scroller.scrollTop += 60;
          break;
        case "ArrowUp":
          scroller.scrollTop -= 60;
          break;
        case "PageDown":
          scroller.scrollTop += page;
          break;
        case "PageUp":
          scroller.scrollTop -= page;
          break;
        case "Home":
          scroller.scrollTop = 0;
          break;
        case "End":
          scroller.scrollTop = maxScroll;
          break;
        default:
          handled = false;
      }
      if (handled) {
        e.preventDefault();
        scheduleSync();
      }
    },
    [scrollRef, scheduleSync],
  );

  if (!visible) return null;

  const { heightPct, ariaValueNow, translateYPct } = lastMetricsRef.current;

  return (
    <div
      ref={trackRef}
      role="scrollbar"
      aria-label={ariaLabel}
      aria-controls={controlsId}
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={ariaValueNow}
      tabIndex={0}
      data-dragging={dragging ? "true" : "false"}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onKeyDown={handleKeyDown}
      className={className ? `rail-slider-track ${className}` : "rail-slider-track"}
    >
      <div className="rail-slider-line" aria-hidden="true" />
      <div
        ref={thumbRef}
        className="rail-slider-thumb"
        style={{
          height: `${heightPct}%`,
          transform: `translate3d(0, ${translateYPct}%, 0)`,
        }}
      >
        <span className="rail-slider-thumb-bar" aria-hidden="true" />
      </div>
    </div>
  );
}
