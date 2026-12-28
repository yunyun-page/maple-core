import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { parseKstDeadlineMs } from "@/lib/eventUtils";
import {
  SUNDAY_WEEK_LABELS,
  WEEKLY_CYCLE_LABELS,
  computeEventTimelineProgress,
  computeMapleClockSnapshot,
  type MapleClockSnapshot,
} from "@/lib/mapleClock";

const useIsomorphicLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

export type TimeGaugeTone = "default" | "urgent" | "exchange" | "live";

const DAILY_RING_RADIUS = 9;
const DAILY_RING_CIRCUMFERENCE = 2 * Math.PI * DAILY_RING_RADIUS;
const DAILY_URGENT_THRESHOLD_MS = 3 * 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const WEEKLY_HINT_RESTING = "주간 보스·패치 초기화";

const DAY_HINT_BY_LABEL: Record<string, string> = {
  목: "목요일 00:00 · 주간 보스·패치 초기화",
  금: "금요일 10:00 · 썬데이 메이플 공지 공개",
  일: "일요일 00:00~23:59 · 썬데이 메이플 진행",
};

function getDayHoverHint(label: string): string {
  return DAY_HINT_BY_LABEL[label] ?? `${label}요일 · 주간 진행 중`;
}

function clampUnitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0;
  return Math.min(1, Math.max(0, ratio));
}

function formatKstMonthDay(ms: number): string {
  const kst = new Date(ms + KST_OFFSET_MS);
  const month = String(kst.getUTCMonth() + 1).padStart(2, "0");
  const day = String(kst.getUTCDate()).padStart(2, "0");
  return `${month}.${day}`;
}

function formatEventScrubLabel(
  ratio: number,
  range: {
    startMs: number;
    endMs: number | null;
    finalEndMs: number;
    hasExchangeExtension: boolean;
  },
): string {
  const clamped = clampUnitRatio(ratio);
  const targetMs =
    range.startMs + clamped * (range.finalEndMs - range.startMs);
  const dateLabel = formatKstMonthDay(targetMs);
  if (
    range.hasExchangeExtension &&
    range.endMs !== null &&
    targetMs > range.endMs
  ) {
    return `보상 교환 · ${dateLabel}`;
  }
  return `${dateLabel} · ${Math.round(clamped * 100)}%`;
}

function formatWeeklyScrubLabel(ratio: number): string {
  const clamped = clampUnitRatio(ratio);
  const rawDay = clamped * 7;
  const dayIdx = Math.min(6, Math.floor(rawDay));
  const dayFraction = rawDay - dayIdx;
  const hours = Math.min(23, Math.max(0, Math.floor(dayFraction * 24)));
  const hh = String(hours).padStart(2, "0");
  return `${WEEKLY_CYCLE_LABELS[dayIdx]} ${hh}:00 · ${Math.round(clamped * 100)}%`;
}

function formatDailyScrubLabel(ratio: number): string {
  const clamped = clampUnitRatio(ratio);
  const totalMinutes = Math.min(
    24 * 60 - 1,
    Math.max(0, Math.floor(clamped * 24 * 60)),
  );
  const hh = String(Math.floor(totalMinutes / 60)).padStart(2, "0");
  const mm = String(totalMinutes % 60).padStart(2, "0");
  return `${hh}:${mm} KST · ${Math.round(clamped * 100)}%`;
}

const BEACON_COLORS = {
  urgent: "var(--tone-warning)",
  live: "var(--tone-positive)",
  accent: "var(--accent-vivid)",
} as const;

const GAUGE_BEACON_COLORS: Record<TimeGaugeTone, string> = {
  default: "var(--accent-vivid)",
  urgent: "var(--tone-warning)",
  exchange: "var(--accent-vivid)",
  live: "var(--tone-positive)",
};

function clampGaugePercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

export function useLiveNowMs(referenceNowMs: number, intervalMs = 1000): number {
  const [nowMs, setNowMs] = useState(referenceNowMs);

  useEffect(() => {
    const syncNow = () => setNowMs(Date.now());
    syncNow();

    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        setNowMs(Date.now());
      }
    }, intervalMs);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        setNowMs(Date.now());
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [intervalMs]);

  return nowMs;
}

/**
 * Reveals gauge entrance animations when the element enters the viewport.
 * Falls back to immediately revealed when IntersectionObserver is unavailable
 * (SSR / lightweight test DOMs).
 */
export function useRevealInView<T extends Element>(
  ref: RefObject<T | null>,
): boolean {
  const [inView, setInView] = useState<boolean>(
    () => typeof IntersectionObserver === "undefined",
  );

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }

    const node = ref.current;
    if (!node) {
      setInView(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { threshold: 0.15, rootMargin: "0px 0px -24px 0px" },
    );

    observer.observe(node);

    return () => {
      observer.disconnect();
    };
  }, [ref]);

  return inView;
}

export interface LiveBeaconDotProps {
  tone?: "urgent" | "live" | "accent";
  className?: string;
}

export function LiveBeaconDot({
  tone = "accent",
  className = "",
}: LiveBeaconDotProps): JSX.Element {
  const color = BEACON_COLORS[tone];

  return (
    <span
      aria-hidden="true"
      className={`relative inline-flex h-2 w-2 shrink-0 items-center justify-center ${className}`.trim()}
    >
      <span className="time-gauge-beacon" style={{ backgroundColor: color }} />
      <span
        className="relative h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: color }}
      />
    </span>
  );
}

export interface InteractiveTimeGaugeProps {
  percent: number;
  tone?: TimeGaugeTone;
  ariaLabel: string;
  hasExchangeExtension?: boolean;
  eventPortionPct?: number;
  showBeacon?: boolean;
  size?: "sm" | "md";
  className?: string;
  formatScrubLabel?: (ratio: number) => string;
}

export function InteractiveTimeGauge({
  percent,
  tone = "default",
  ariaLabel,
  hasExchangeExtension = false,
  eventPortionPct = 100,
  showBeacon = false,
  size = "md",
  className = "",
  formatScrubLabel,
}: InteractiveTimeGaugeProps): JSX.Element {
  const trackRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLSpanElement>(null);
  const tooltipRef = useRef<HTMLSpanElement>(null);
  const scrubPosRef = useRef<{
    cursorX: number;
    tooltipX: number;
  } | null>(null);
  const lastScrubTextRef = useRef<string | null>(null);
  const isScrubbingRef = useRef(false);
  const capturedPointerIdRef = useRef<number | null>(null);
  const inView = useRevealInView(trackRef);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubText, setScrubText] = useState<string | null>(null);
  const clamped = clampGaugePercent(percent);
  const exchangeStart = clampGaugePercent(eventPortionPct);
  const heightClass = size === "sm" ? "h-1.5" : "h-2";
  const showLeadingEdge = clamped > 0 && clamped < 100;

  const clearScrubState = () => {
    isScrubbingRef.current = false;
    lastScrubTextRef.current = null;
    setIsScrubbing(false);
    setScrubText(null);
  };

  const updateScrubFromPointer = (
    target: HTMLDivElement,
    clientX: number,
  ) => {
    if (!formatScrubLabel) return;
    const rect = target.getBoundingClientRect();
    if (!rect || !(rect.width > 0)) return;
    const ratio = clampUnitRatio((clientX - rect.left) / rect.width);
    const cursorX = ratio * rect.width;
    const tooltipX =
      Math.min(0.88, Math.max(0.12, ratio)) * rect.width;
    scrubPosRef.current = { cursorX, tooltipX };

    if (cursorRef.current) {
      cursorRef.current.style.transform = `translate3d(${cursorX}px, 0, 0) translateX(-50%)`;
    }
    if (tooltipRef.current) {
      tooltipRef.current.style.transform = `translate3d(${tooltipX}px, 0, 0) translateX(-50%)`;
    }

    const nextText = formatScrubLabel(ratio);
    if (nextText !== lastScrubTextRef.current) {
      lastScrubTextRef.current = nextText;
      setScrubText(nextText);
    }
    if (!isScrubbingRef.current) {
      isScrubbingRef.current = true;
      setIsScrubbing(true);
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    updateScrubFromPointer(event.currentTarget, event.clientX);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (
      typeof event.pointerId === "number" &&
      typeof event.currentTarget.setPointerCapture === "function"
    ) {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
        capturedPointerIdRef.current = event.pointerId;
      } catch {}
    }
    updateScrubFromPointer(event.currentTarget, event.clientX);
  };

  const releaseCapturedPointer = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    const pointerId = capturedPointerIdRef.current;
    if (pointerId !== null) {
      try {
        if (event.currentTarget.hasPointerCapture?.(pointerId)) {
          event.currentTarget.releasePointerCapture?.(pointerId);
        }
      } catch {}
    }
    capturedPointerIdRef.current = null;
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    releaseCapturedPointer(event);
    if (event.type === "pointercancel" || event.pointerType !== "mouse") {
      clearScrubState();
    }
  };

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const relatedTarget = event.relatedTarget;
    const isInside =
      relatedTarget instanceof Node &&
      event.currentTarget.contains(relatedTarget);
    if (isInside || capturedPointerIdRef.current !== null) return;
    clearScrubState();
  };

  useIsomorphicLayoutEffect(() => {
    if (!isScrubbing) return;
    const pos = scrubPosRef.current;
    if (!pos) return;
    if (cursorRef.current) {
      cursorRef.current.style.transform = `translate3d(${pos.cursorX}px, 0, 0) translateX(-50%)`;
    }
    if (tooltipRef.current) {
      tooltipRef.current.style.transform = `translate3d(${pos.tooltipX}px, 0, 0) translateX(-50%)`;
    }
  }, [isScrubbing]);

  const cursorTransform = scrubPosRef.current
    ? `translate3d(${scrubPosRef.current.cursorX}px, 0, 0) translateX(-50%)`
    : undefined;
  const tooltipTransform = scrubPosRef.current
    ? `translate3d(${scrubPosRef.current.tooltipX}px, 0, 0) translateX(-50%)`
    : undefined;

  return (
    <div
      ref={trackRef}
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={ariaLabel}
      data-in-view={inView ? "true" : "false"}
      onPointerDown={formatScrubLabel ? handlePointerDown : undefined}
      onPointerMove={formatScrubLabel ? handlePointerMove : undefined}
      onPointerUp={formatScrubLabel ? handlePointerUp : undefined}
      onPointerCancel={formatScrubLabel ? handlePointerUp : undefined}
      onPointerLeave={formatScrubLabel ? handlePointerEnd : undefined}
      onPointerOut={formatScrubLabel ? handlePointerEnd : undefined}
      className={`time-gauge-track relative ${heightClass} ${
        formatScrubLabel ? "touch-none" : ""
      } ${className}`.trim()}
    >
      {hasExchangeExtension && (
        <span
          aria-hidden="true"
          data-exchange-segment="true"
          className="time-gauge-exchange-segment"
          style={{ left: `${exchangeStart}%` }}
        />
      )}
      <div
        className="time-gauge-fill h-full w-full rounded-full"
        data-tone={tone}
        style={
          {
            "--gauge-scale": String(clamped / 100),
            transform: `scaleX(${clamped / 100})`,
          } as CSSProperties
        }
      />
      {showBeacon &&
        showLeadingEdge &&
        (tone === "live" || tone === "urgent") && (
          <span
            aria-hidden="true"
            className="time-gauge-beacon-anchor"
            style={{ left: `${clamped}%` }}
          >
            <span
              className="time-gauge-beacon"
              style={{ backgroundColor: GAUGE_BEACON_COLORS[tone] }}
            />
          </span>
        )}
      {showLeadingEdge && (
        <span
          aria-hidden="true"
          className="time-gauge-dot-rail"
          style={{ "--gauge-pct": `${clamped}%` } as CSSProperties}
        >
          <span className="time-gauge-dot" />
        </span>
      )}
      {formatScrubLabel && isScrubbing && (
        <>
          <span
            ref={cursorRef}
            aria-hidden="true"
            data-scrub-cursor="true"
            className="time-gauge-scrub-cursor"
            style={{ transform: cursorTransform }}
          />
          <span
            ref={tooltipRef}
            data-scrub-tooltip="true"
            role="status"
            className="time-gauge-scrub-tooltip"
            style={{ transform: tooltipTransform }}
          >
            {scrubText}
          </span>
        </>
      )}
    </div>
  );
}

export interface EventTimelineGaugeProps {
  event: {
    eventStart: string | null;
    eventEnd: string | null;
    exchangeEnd: string | null;
  };
  nowMs: number;
  compact?: boolean;
  className?: string;
}

export function EventTimelineGauge({
  event,
  nowMs,
  compact = false,
  className = "",
}: EventTimelineGaugeProps): JSX.Element | null {
  const timeline = computeEventTimelineProgress(event, nowMs);

  if (timeline.percent === null) {
    if (compact && timeline.periodShortLabel === "기간 미안내") {
      return null;
    }
    return (
      <p
        className={`text-[11px] tabular-nums ui-ink-muted ${className}`.trim()}
      >
        {timeline.periodShortLabel}
      </p>
    );
  }

  const tone: TimeGaugeTone =
    timeline.phase === "urgent"
      ? "urgent"
      : timeline.phase === "exchange_only"
        ? "exchange"
        : "default";
  const periodText = `${timeline.periodShortLabel}${
    timeline.exchangeShortLabel ? ` · ${timeline.exchangeShortLabel}` : ""
  }`;
  const startMs = parseKstDeadlineMs(event.eventStart, "start");
  const endMs = parseKstDeadlineMs(event.eventEnd, "end");
  const exchangeMs = parseKstDeadlineMs(event.exchangeEnd, "end");
  const finalEndMs =
    timeline.hasExchangeExtension && exchangeMs !== null ? exchangeMs : endMs;
  const scrubRange =
    startMs !== null && finalEndMs !== null && finalEndMs > startMs
      ? {
          startMs,
          endMs,
          finalEndMs,
          hasExchangeExtension: timeline.hasExchangeExtension,
        }
      : null;

  return (
    <div className={className || undefined}>
      <InteractiveTimeGauge
        percent={timeline.percent}
        tone={tone}
        ariaLabel={`${timeline.periodShortLabel} 이벤트 진행률`}
        hasExchangeExtension={timeline.hasExchangeExtension}
        eventPortionPct={timeline.eventPortionPct}
        showBeacon={timeline.phase === "urgent"}
        size={compact ? "sm" : "md"}
        formatScrubLabel={
          scrubRange
            ? (ratio) => formatEventScrubLabel(ratio, scrubRange)
            : undefined
        }
      />
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] tabular-nums ui-ink-muted">
        <span className="min-w-0 truncate">{periodText}</span>
        <span className="time-gauge-progress-label shrink-0 font-medium">
          {timeline.percent}% 경과
        </span>
      </div>
    </div>
  );
}

function WeeklyCycleTicks({ clock }: { clock: MapleClockSnapshot }): JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null);
  const inView = useRevealInView(rootRef);
  const [hoveredLabel, setHoveredLabel] = useState<string | null>(null);
  const hintText = hoveredLabel
    ? getDayHoverHint(hoveredLabel)
    : WEEKLY_HINT_RESTING;

  return (
    <div
      ref={rootRef}
      data-in-view={inView ? "true" : "false"}
      className="mt-1.5 flex flex-1 flex-col"
    >
      <div className="flex items-center gap-1">
        {WEEKLY_CYCLE_LABELS.map((label, idx) => {
          const isPassed = idx < clock.weeklyDayIndex;
          const isCurrent = idx === clock.weeklyDayIndex;
          const isFilled = isPassed || isCurrent;
          const hint = getDayHoverHint(label);
          return (
            <span
              key={label}
              title={hint}
              onPointerDown={(e) => { if (e.pointerType !== "mouse") { setHoveredLabel((prev) => (prev === label ? null : label)); } }}
              onMouseEnter={() => setHoveredLabel(label)}
              onMouseLeave={() =>
                setHoveredLabel((prev) => (prev === label ? null : prev))
              }
              onFocus={() => setHoveredLabel(label)}
              onBlur={() =>
                setHoveredLabel((prev) => (prev === label ? null : prev))
              }
              className="time-gauge-day-cell inline-flex h-4 min-w-0 flex-1 cursor-default items-center justify-center transition-transform duration-150 hover:-translate-y-0.5"
            >
              <span
                className={`inline-flex h-4 w-full items-center justify-center rounded-md text-[10px] leading-none tabular-nums ${
                  isFilled ? "time-gauge-step" : ""
                } ${
                  isCurrent
                    ? "time-gauge-step-current relative overflow-hidden bg-[var(--accent)] font-bold text-[var(--pill-active-ink)]"
                    : isPassed
                      ? "bg-[var(--bg-inset)] font-semibold text-[var(--accent)]"
                      : "font-medium ui-ink-muted"
                }`}
              >
                {label}
              </span>
            </span>
          );
        })}
      </div>
      <span
        data-day-hint={hoveredLabel ? "true" : undefined}
        className="mt-auto pt-1.5 block truncate text-left text-[11px] leading-[0.875rem] tabular-nums ui-ink-muted"
      >
        {hintText}
      </span>
    </div>
  );
}

function SundayWeekStepBar({
  clock,
}: {
  clock: MapleClockSnapshot;
}): JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null);
  const inView = useRevealInView(rootRef);
  const [hoveredLabel, setHoveredLabel] = useState<string | null>(null);
  const hintText = hoveredLabel ? getDayHoverHint(hoveredLabel) : null;

  return (
    <div
      ref={rootRef}
      role="progressbar"
      aria-valuenow={clock.sundayProgressPct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label="썬데이 메이플 주간 진행률"
      data-in-view={inView ? "true" : "false"}
    >
      <div className="grid grid-cols-7 gap-1">
        {SUNDAY_WEEK_LABELS.map((label, idx) => {
          const isFilled = idx <= clock.sundayWeekDayIndex;
          const isCurrent = idx === clock.sundayWeekDayIndex;
          const isFridayNotice = idx === 4;
          const isSundayTarget = idx === 6;
          const hint = getDayHoverHint(label);
          return (
            <div
              key={label}
              title={hint}
              onPointerDown={(e) => { if (e.pointerType !== "mouse") { setHoveredLabel((prev) => (prev === label ? null : label)); } }}
              onMouseEnter={() => setHoveredLabel(label)}
              onMouseLeave={() =>
                setHoveredLabel((prev) => (prev === label ? null : prev))
              }
              onFocus={() => setHoveredLabel(label)}
              onBlur={() =>
                setHoveredLabel((prev) => (prev === label ? null : prev))
              }
              className="time-gauge-day-cell flex min-w-0 cursor-default flex-col items-center gap-1 transition-transform duration-150 hover:-translate-y-0.5"
            >
              <span className="relative block h-1.5 w-full rounded-full bg-[var(--bg-inset)]">
                <span
                  aria-hidden="true"
                  className={`absolute inset-0 origin-left rounded-full ${
                    isFilled
                      ? `time-gauge-step scale-x-100 bg-[var(--accent-vivid)] ${
                          isCurrent ? "time-gauge-step-current" : ""
                        }`
                      : "scale-x-0 bg-transparent"
                  }`}
                />
                {isFridayNotice && (
                  <span
                    title="금 10시 공지"
                    className="absolute -top-1 right-0 h-1.5 w-1.5 rounded-full border border-[var(--bg-card)] bg-[var(--accent-sun)]"
                  />
                )}
                {isSundayTarget && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute -inset-[2px] rounded-full ring-1 ring-[var(--accent)]"
                  />
                )}
              </span>
              <span
                className={`text-[10px] leading-none tabular-nums ${
                  isCurrent || isSundayTarget
                    ? "font-bold text-[var(--accent)]"
                    : isFilled
                      ? "font-semibold ui-ink-sub"
                      : "font-medium ui-ink-muted"
                }`}
              >
                {label}
              </span>
            </div>
          );
        })}
      </div>
      <span
        data-day-hint={hoveredLabel ? "true" : undefined}
        className="mt-1 block h-3.5 truncate text-center text-[10px] leading-[0.875rem] tabular-nums ui-ink-muted"
      >
        {hintText}
      </span>
    </div>
  );
}

interface WeeklyResetCardProps {
  clock: MapleClockSnapshot;
  detailedClock: boolean;
  onToggleDetailed: () => void;
}

function WeeklyResetCard({
  clock,
  detailedClock,
  onToggleDetailed,
}: WeeklyResetCardProps): JSX.Element {
  const urgent = clock.isWeeklyResetSoon;

  return (
    <button
      type="button"
      aria-pressed={detailedClock}
      onClick={onToggleDetailed}
      className="time-gauge-card group flex h-full flex-col justify-start w-full cursor-pointer rounded-xl border border-[var(--line)] bg-[var(--bg-card)] px-3.5 py-3 text-left"
    >
      <div className="flex h-5 items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold ui-ink-muted">
          <span className="truncate">주간 초기화 (목 00:00)</span>
          {urgent && <LiveBeaconDot tone="urgent" />}
        </span>
        <span className="inline-flex h-5 shrink-0 items-center rounded-md border border-[var(--line)] bg-[var(--bg-inset)] px-1.5 text-[10px] font-bold tabular-nums ui-ink-sub">
          {clock.weeklyProgressPct}%
        </span>
      </div>
      <div className="mt-1.5 flex h-5 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span
          className={`text-sm font-bold tabular-nums ${
            urgent ? "text-[var(--tone-warning)]" : "ui-ink"
          }`}
        >
          {clock.weeklyResetLabel}
        </span>
        <span
          className={`text-[10px] font-medium tabular-nums text-[var(--tone-warning)] transition-opacity duration-150 ${
            detailedClock
              ? "opacity-100"
              : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
          }`}
        >
          {clock.weeklyResetPreciseLabel}
        </span>
      </div>
      <div className="mt-2">
        <InteractiveTimeGauge
          percent={clock.weeklyProgressPct}
          tone={urgent ? "urgent" : "default"}
          ariaLabel="주간 초기화 진행률"
          showBeacon={urgent}
          size="sm"
          formatScrubLabel={formatWeeklyScrubLabel}
        />
      </div>
      <WeeklyCycleTicks clock={clock} />
      {detailedClock && (
        <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] tabular-nums ui-ink-muted">
          <span>주간 진행률 {clock.weeklyProgressPct}%</span>
          <span>정밀 {clock.weeklyResetPreciseLabel}</span>
        </div>
      )}
    </button>
  );
}

function DailyResetCard({
  clock,
  detailedClock,
  onToggleDetailed,
}: WeeklyResetCardProps): JSX.Element {
  const urgent = clock.dailyResetRemainingMs <= DAILY_URGENT_THRESHOLD_MS;
  const ringColor = urgent ? "var(--tone-warning)" : "var(--accent-vivid)";
  const ringRef = useRef<SVGCircleElement>(null);
  const ringInView = useRevealInView(ringRef);
  const ringOffset =
    DAILY_RING_CIRCUMFERENCE * (1 - clock.dailyProgressPct / 100);

  return (
    <button
      type="button"
      aria-pressed={detailedClock}
      onClick={onToggleDetailed}
      className="time-gauge-card group flex h-full flex-col justify-start w-full cursor-pointer rounded-xl border border-[var(--line)] bg-[var(--bg-card)] px-3.5 py-3 text-left"
    >
      <div className="flex h-5 items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold ui-ink-muted">
          <span className="truncate">일일 초기화 (00:00)</span>
          {urgent && <LiveBeaconDot tone="urgent" />}
        </span>
        <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-md border border-[var(--line)] bg-[var(--bg-inset)] px-1.5 text-[10px] font-bold tabular-nums ui-ink-sub">
          <svg
            viewBox="0 0 24 24"
            className="h-4 w-4"
            role="presentation"
            aria-hidden="true"
          >
            <circle
              cx="12"
              cy="12"
              r={DAILY_RING_RADIUS}
              fill="none"
              stroke="var(--bg-inset)"
              strokeWidth="3"
            />
            <circle
              ref={ringRef}
              cx="12"
              cy="12"
              r={DAILY_RING_RADIUS}
              fill="none"
              stroke={ringColor}
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray={DAILY_RING_CIRCUMFERENCE}
              strokeDashoffset={ringOffset}
              transform="rotate(-90 12 12)"
              data-in-view={ringInView ? "true" : "false"}
              className="time-gauge-ring-progress"
              style={
                {
                  "--ring-circumference": String(DAILY_RING_CIRCUMFERENCE),
                  "--ring-offset": String(ringOffset),
                } as CSSProperties
              }
            />
          </svg>
          <span className="text-[10px] font-bold tabular-nums ui-ink-sub">
            {clock.dailyProgressPct}%
          </span>
        </span>
      </div>
      <div className="mt-1.5 flex h-5 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span
          className={`text-sm font-bold tabular-nums ${
            urgent ? "text-[var(--tone-warning)]" : "ui-ink"
          }`}
        >
          {clock.dailyResetLabel}
        </span>
        <span
          className={`text-[10px] font-medium tabular-nums text-[var(--accent)] transition-opacity duration-150 ${
            detailedClock
              ? "opacity-100"
              : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
          }`}
        >
          {clock.dailyResetPreciseLabel}
        </span>
      </div>
      <div className="mt-2">
        <InteractiveTimeGauge
          percent={clock.dailyProgressPct}
          tone={urgent ? "urgent" : "default"}
          ariaLabel="일일 초기화 진행률"
          showBeacon={urgent}
          size="sm"
          formatScrubLabel={formatDailyScrubLabel}
        />
      </div>
      {detailedClock && (
        <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] tabular-nums ui-ink-muted">
          <span>일일 진행률 {clock.dailyProgressPct}%</span>
          <span>일일 정밀 {clock.dailyResetPreciseLabel}</span>
        </div>
      )}
      <div className="mt-auto pt-1.5 text-[11px] ui-ink-muted">
        매일 00:00 KST 일일 초기화
      </div>
    </button>
  );
}

function SundayResetCard({
  clock,
  sundayEvent,
}: {
  clock: MapleClockSnapshot;
  sundayEvent?: MapleResetClockStripProps["sundayEvent"];
}): JSX.Element {
  return (
    <a
      href="/sunday"
      className="time-gauge-card group flex h-full flex-col justify-start rounded-xl border border-[var(--line)] bg-[var(--bg-card)] px-3.5 py-3"
    >
      <div className="flex h-5 items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold ui-ink-muted">
          <span>썬데이 메이플</span>
        </span>
        {clock.isSundayKst ? (
          <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-md border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-1.5 text-[10px] font-bold tracking-wide text-[var(--tone-positive)]">
            <LiveBeaconDot tone="live" />
            LIVE
          </span>
        ) : (
          <span className="inline-flex h-5 shrink-0 items-center rounded-md border border-[var(--line)] bg-[var(--bg-inset)] px-1.5 text-[10px] font-bold tabular-nums ui-ink-sub">
            금 10시 공지
          </span>
        )}
      </div>
      <div
        className={`mt-1.5 flex h-5 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm font-bold tabular-nums ${
          clock.isSundayKst ? "text-[var(--tone-positive)]" : "ui-ink"
        }`}
      >
        {clock.sundayStatusLabel}
      </div>
      <div className="mt-2">
        {clock.isSundayKst ? (
          <InteractiveTimeGauge
            percent={clock.dailyProgressPct}
            tone="live"
            ariaLabel="썬데이 메이플 진행률"
            showBeacon
            size="sm"
          />
        ) : (
          <SundayWeekStepBar clock={clock} />
        )}
      </div>
      <div className="mt-auto pt-1.5">
        {sundayEvent ? (
          <span className="block truncate text-[11px] font-semibold text-[var(--accent)]">
            {sundayEvent.primaryTask ?? sundayEvent.title}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold ui-ink-muted">
            아카이브 <span aria-hidden="true">→</span>
          </span>
        )}
      </div>
    </a>
  );
}

function NextSundayCard({ clock }: { clock: MapleClockSnapshot }): JSX.Element {
  return (
    <div className="time-gauge-card group flex h-full flex-col justify-start rounded-xl border border-[var(--line)] bg-[var(--bg-card)] px-3.5 py-3">
      <div className="flex h-5 items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold ui-ink-muted">
          <span>다음 썬데이</span>
          {clock.isSundayKst && <LiveBeaconDot tone="live" />}
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5">
          {clock.isSundayKst && (
            <span className="inline-flex items-center rounded-full border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-[var(--tone-positive)]">
              LIVE
            </span>
          )}
          <span className="inline-flex items-center rounded-md border border-[var(--line)] bg-[var(--bg-inset)] px-1.5 py-0.5 text-[10px] font-bold tabular-nums ui-ink-sub">
            {clock.sundayProgressPct}%
          </span>
        </span>
      </div>
      <div
        className={`mt-1.5 flex h-5 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm font-bold tabular-nums ${
          clock.isSundayKst ? "text-[var(--tone-positive)]" : "ui-ink"
        }`}
      >
        {clock.sundayStatusLabel}
      </div>
      <div className="mt-2">
        <SundayWeekStepBar clock={clock} />
      </div>
    </div>
  );
}

export interface MapleResetClockStripProps {
  nowMs: number;
  sundayEvent?: {
    noticeId: number;
    title: string;
    primaryTask?: string | null;
  } | null;
  variant?: "home" | "sunday-waiting";
  className?: string;
}

export function MapleResetClockStrip({
  nowMs,
  sundayEvent = null,
  variant = "home",
  className = "",
}: MapleResetClockStripProps): JSX.Element {
  const liveNowMs = useLiveNowMs(nowMs, 1000);
  const clock = useMemo(() => computeMapleClockSnapshot(liveNowMs), [liveNowMs]);
  const [detailedClock, setDetailedClock] = useState(false);

  const toggleDetailed = () => setDetailedClock((prev) => !prev);

  if (variant === "sunday-waiting") {
    return (
      <div
        className={`grid grid-cols-1 gap-2.5 sm:grid-cols-2 ${className}`.trim()}
      >
        <NextSundayCard clock={clock} />
        <WeeklyResetCard
          clock={clock}
          detailedClock={detailedClock}
          onToggleDetailed={toggleDetailed}
        />
      </div>
    );
  }

  return (
    <div className={`space-y-2 ${className}`.trim()}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px]">
        <span className="font-semibold ui-ink-sub">초기화 · 썬데이 현황</span>
        <span className="tabular-nums ui-ink-muted">
          KST 기준 · 목 00:00 주간 초기화 · 금 10:00 공지 · 일 썬데이
        </span>
      </div>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <WeeklyResetCard
          clock={clock}
          detailedClock={detailedClock}
          onToggleDetailed={toggleDetailed}
        />
        <DailyResetCard
          clock={clock}
          detailedClock={detailedClock}
          onToggleDetailed={toggleDetailed}
        />
        <SundayResetCard clock={clock} sundayEvent={sundayEvent} />
      </div>
    </div>
  );
}
