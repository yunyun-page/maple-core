import { useEffect, useMemo, useState, type JSX } from "react";
import {
  SUNDAY_WEEK_LABELS,
  WEEKLY_CYCLE_LABELS,
  computeEventTimelineProgress,
  computeMapleClockSnapshot,
  type MapleClockSnapshot,
} from "@/lib/mapleClock";

export type TimeGaugeTone = "default" | "urgent" | "exchange" | "live";

const DAILY_RING_RADIUS = 9;
const DAILY_RING_CIRCUMFERENCE = 2 * Math.PI * DAILY_RING_RADIUS;
const DAILY_URGENT_THRESHOLD_MS = 3 * 60 * 60 * 1000;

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
}: InteractiveTimeGaugeProps): JSX.Element {
  const clamped = clampGaugePercent(percent);
  const exchangeStart = clampGaugePercent(eventPortionPct);
  const isShimmerTone =
    tone === "urgent" || tone === "exchange" || tone === "live";
  const heightClass = size === "sm" ? "h-1.5" : "h-2";
  const showLeadingEdge = clamped > 0 && clamped < 100;

  return (
    <div
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={ariaLabel}
      className={`time-gauge-track relative ${heightClass} ${className}`.trim()}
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
        style={{ transform: `scaleX(${clamped / 100})` }}
      >
        {isShimmerTone && (
          <span aria-hidden="true" className="time-gauge-shimmer" />
        )}
      </div>
      {showBeacon && showLeadingEdge && (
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
          className="time-gauge-dot"
          style={{ left: `${clamped}%` }}
        />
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

  return (
    <div className={className || undefined}>
      <InteractiveTimeGauge
        percent={timeline.percent}
        tone={tone}
        ariaLabel={`${timeline.periodShortLabel} 이벤트 진행률`}
        hasExchangeExtension={timeline.hasExchangeExtension}
        eventPortionPct={timeline.eventPortionPct}
        showBeacon={
          timeline.phase === "urgent" || timeline.phase === "exchange_only"
        }
        size={compact ? "sm" : "md"}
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
  return (
    <div className="mt-1.5 flex items-center gap-1" aria-hidden="true">
      {WEEKLY_CYCLE_LABELS.map((label, idx) => {
        const isPassed = idx < clock.weeklyDayIndex;
        const isCurrent = idx === clock.weeklyDayIndex;
        return (
          <span
            key={label}
            className={`inline-flex h-4 min-w-0 flex-1 items-center justify-center rounded-md text-[10px] leading-none tabular-nums ${
              isCurrent
                ? "bg-[var(--accent)] font-bold text-[var(--pill-active-ink)]"
                : isPassed
                  ? "bg-[var(--bg-inset)] font-semibold text-[var(--accent)]"
                  : "font-medium ui-ink-muted"
            }`}
          >
            {label}
          </span>
        );
      })}
    </div>
  );
}

function SundayWeekStepBar({
  clock,
}: {
  clock: MapleClockSnapshot;
}): JSX.Element {
  return (
    <div
      role="progressbar"
      aria-valuenow={clock.sundayProgressPct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label="썬데이 메이플 주간 진행률"
      className="grid grid-cols-7 gap-1"
    >
      {SUNDAY_WEEK_LABELS.map((label, idx) => {
        const isFilled = idx <= clock.sundayWeekDayIndex;
        const isCurrent = idx === clock.sundayWeekDayIndex;
        const isFridayNotice = idx === 4;
        const isSundayTarget = idx === 6;
        return (
          <div
            key={label}
            className="flex min-w-0 flex-col items-center gap-1"
          >
            <span className="relative block h-1.5 w-full rounded-full bg-[var(--bg-inset)]">
              <span
                aria-hidden="true"
                className={`absolute inset-0 origin-left rounded-full transition-transform duration-500 ${
                  isFilled
                    ? "scale-x-100 bg-[var(--accent-vivid)]"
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
      className="time-gauge-card group block w-full cursor-pointer rounded-xl border border-[var(--line)] bg-[var(--bg-card)] px-3.5 py-3 text-left"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold ui-ink-muted">
          <span className="truncate">주간 초기화 (목 00:00)</span>
          {urgent && <LiveBeaconDot tone="urgent" />}
        </span>
        <span className="inline-flex shrink-0 items-center rounded-md border border-[var(--line)] bg-[var(--bg-inset)] px-1.5 py-0.5 text-[10px] font-bold tabular-nums ui-ink-sub">
          {clock.weeklyProgressPct}%
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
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

  return (
    <button
      type="button"
      aria-pressed={detailedClock}
      onClick={onToggleDetailed}
      className="time-gauge-card group block w-full cursor-pointer rounded-xl border border-[var(--line)] bg-[var(--bg-card)] px-3.5 py-3 text-left"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold ui-ink-muted">
          <span className="truncate">일일 초기화 (00:00)</span>
          {urgent && <LiveBeaconDot tone="urgent" />}
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5">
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
              cx="12"
              cy="12"
              r={DAILY_RING_RADIUS}
              fill="none"
              stroke={ringColor}
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray={DAILY_RING_CIRCUMFERENCE}
              strokeDashoffset={
                DAILY_RING_CIRCUMFERENCE *
                (1 - clock.dailyProgressPct / 100)
              }
              transform="rotate(-90 12 12)"
              className="time-gauge-ring-progress"
            />
          </svg>
          <span className="text-[10px] font-bold tabular-nums ui-ink-sub">
            {clock.dailyProgressPct}%
          </span>
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span
          className={`text-sm font-bold tabular-nums ${
            urgent ? "text-[var(--tone-warning)]" : "ui-ink"
          }`}
        >
          {clock.dailyResetLabel}
        </span>
        <span
          className={`text-[10px] font-medium tabular-nums text-[var(--accent)] transition-opacity duration-150 ${
            detailedClock ? "opacity-100" : "opacity-80"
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
        />
      </div>
      {detailedClock && (
        <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] tabular-nums ui-ink-muted">
          <span>일일 진행률 {clock.dailyProgressPct}%</span>
          <span>일일 정밀 {clock.dailyResetPreciseLabel}</span>
        </div>
      )}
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
      className="time-gauge-card group block rounded-xl border border-[var(--line)] bg-[var(--bg-card)] px-3.5 py-3"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold ui-ink-muted">
          <span>썬데이 메이플</span>
        </span>
        {clock.isSundayKst ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-[var(--tone-positive)]">
            <LiveBeaconDot tone="live" />
            LIVE
          </span>
        ) : (
          <span className="inline-flex shrink-0 items-center rounded-full border border-[var(--line)] bg-[var(--bg-inset)] px-1.5 py-0.5 text-[10px] font-semibold ui-ink-muted">
            금 10시 공지
          </span>
        )}
      </div>
      <div
        className={`mt-1 text-sm font-bold tabular-nums ${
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
      <div className="mt-1.5">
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
    <div className="time-gauge-card group block rounded-xl border border-[var(--line)] bg-[var(--bg-card)] px-3.5 py-3">
      <div className="flex items-center justify-between gap-2">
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
        className={`mt-1 text-sm font-bold tabular-nums ${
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
  const clock = useMemo(() => computeMapleClockSnapshot(nowMs), [nowMs]);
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
    <div
      className={`grid grid-cols-1 gap-2.5 sm:grid-cols-3 ${className}`.trim()}
    >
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
  );
}
