import {
  CalendarDays,
  CheckSquare,
  ChevronRight,
  Clock3,
  Coins,
  ExternalLink,
  Gamepad2,
  Gift,
  Search,
  ShoppingBag,
  Sparkles,
  Ticket,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  computeEventStatusAndDday,
  sortEventsByUrgency,
  type EventStatusInfo,
} from "@/lib/eventUtils";
import type {
  MapleEventCategory,
  MapleEventCostType,
  MapleEventItem,
  MapleEventStatus,
  MapleEventStore,
} from "@/lib/eventSchema";
import { EventTimelineGauge, LiveBeaconDot } from "./TimeGauges";

type EventFilter = MapleEventStatus;
type CategoryFilter = "game" | "cashshop" | "all";

interface EventsHubProps {
  store: MapleEventStore;
}

interface FilterTab {
  id: EventFilter;
  label: string;
}

interface CategoryTab {
  id: CategoryFilter;
  label: string;
}

const CATEGORY_TABS: readonly CategoryTab[] = [
  { id: "game", label: "인게임 이벤트" },
  { id: "cashshop", label: "캐시샵 · 유료" },
  { id: "all", label: "전체" },
];

const FILTER_TABS: readonly FilterTab[] = [
  { id: "active", label: "진행 중" },
  { id: "exchange_only", label: "보상 교환만 남음" },
  { id: "ended", label: "종료 아카이브" },
];

function getEventKey(event: MapleEventItem): string {
  return `${event.sourceBoard ?? "event"}:${event.noticeId}`;
}

function getEventCategory(event: MapleEventItem): MapleEventCategory {
  if (event.eventCategory) return event.eventCategory;
  return event.sourceBoard === "cashshop" ? "cashshop" : "game";
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "";
  return value.slice(0, 10).replace(/-/g, ".");
}

function formatPeriod(event: MapleEventItem): string {
  const start = formatDate(event.eventStart);
  const end = formatDate(event.eventEnd);
  if (start && end) return `${start} ~ ${end}`;
  if (start) return `${start} ~ 진행 중`;
  if (end) return `~ ${end}`;
  return "기간 미안내";
}

function statusBadgeClass(status: MapleEventStatus): string {
  if (status === "active") {
    return "border-[var(--line)] bg-[var(--bg-inset-soft)] text-[var(--tone-positive)]";
  }
  if (status === "exchange_only") {
    return "border-[var(--line)] bg-[var(--bg-inset-soft)] text-[var(--tone-warning)]";
  }
  return "border-[var(--line)] bg-[var(--pill-bg)] ui-ink-muted";
}

function statusLabel(status: MapleEventStatus): string {
  if (status === "active") return "진행 중";
  if (status === "exchange_only") return "보상 교환만 남음";
  return "종료";
}

function costBadgeMeta(costType?: MapleEventCostType): {
  label: string;
  className: string;
} | null {
  switch (costType) {
    case "free":
      return {
        label: "무료",
        className:
          "border-[var(--line)] bg-[var(--bg-inset-soft)] text-[var(--tone-positive)]",
      };
    case "partial_paid":
      return {
        label: "일부 유료",
        className:
          "border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] text-[var(--tone-warning)]",
      };
    case "paid":
      return {
        label: "유료",
        className:
          "border-[var(--line)] bg-[var(--bg-inset-soft)] text-[var(--tone-negative)]",
      };
    case "meso_or_point":
      return {
        label: "메소·메포",
        className:
          "border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] text-[var(--tone-warning)]",
      };
    default:
      return null;
  }
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "";
  const datePart = formatDate(value);
  return value.includes("T") ? `${datePart} ${value.slice(11, 16)}` : datePart;
}

function formatPeriodDetailed(event: MapleEventItem): string {
  const start = formatDateTime(event.eventStart);
  const end = formatDateTime(event.eventEnd);
  if (start && end) return `${start} ~ ${end}`;
  if (start) return `${start} ~ 진행 중`;
  if (end) return `~ ${end}`;
  return "기간 미안내";
}

interface EventCardProps {
  event: MapleEventItem;
  info: EventStatusInfo;
  nowMs: number;
  onSelect: (event: MapleEventItem) => void;
}

function EventCard({ event, info, nowMs, onSelect }: EventCardProps) {
  const category = getEventCategory(event);
  const costBadge = costBadgeMeta(event.costType);
  const tasks = event.tasks ?? [];
  const specRewards = event.specRewards ?? [];
  const cosmeticRewards = event.cosmeticRewards ?? [];
  const legacyRewards =
    specRewards.length === 0 && cosmeticRewards.length === 0
      ? (event.rewards ?? [])
      : [];
  const hasStructuredInfo =
    tasks.length > 0 ||
    specRewards.length > 0 ||
    cosmeticRewards.length > 0 ||
    Boolean(event.costSummary);

  return (
    <article
      role="button"
      tabIndex={0}
      onClick={() => onSelect(event)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(event);
        }
      }}
      aria-label={`${event.title} 상세 보기`}
      className="axios-article group flex flex-col overflow-hidden rounded-2xl cursor-pointer text-left transition-transform duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
    >
      <div className="relative aspect-[16/8] w-full overflow-hidden bg-[var(--bg-inset)] halftone-strip">
        {event.thumbnailUrl ? (
          <img
            src={event.thumbnailUrl}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            {category === "cashshop" ? (
              <ShoppingBag
                aria-hidden="true"
                className="h-9 w-9 text-[var(--accent)] opacity-60"
              />
            ) : (
              <Gift
                aria-hidden="true"
                className="h-9 w-9 text-[var(--accent)] opacity-60"
              />
            )}
          </div>
        )}
        <div className="absolute left-3 top-3 flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex items-center rounded-md border px-2 py-1 text-[11px] font-bold tracking-tight ${statusBadgeClass(info.status)}`}
          >
            {statusLabel(info.status)}
          </span>
          {info.status !== "ended" && (
            <span className="inline-flex items-center rounded-md bg-[var(--pill-active-bg)] px-2 py-1 text-[11px] font-bold tabular-nums text-[var(--pill-active-ink)] shadow-sm">
              {(info.status === "exchange_only" ||
                (info.urgentDaysLeft !== null &&
                  info.urgentDaysLeft <= 3)) && (
                <LiveBeaconDot tone="urgent" className="mr-1.5" />
              )}
              {info.deadlineLabel}
            </span>
          )}
        </div>
        <div className="absolute right-3 top-3 flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--line)] bg-[var(--bg-card)]/90 px-2 py-1 text-[11px] font-bold ui-ink backdrop-blur-xs">
            {category === "cashshop" ? (
              <>
                <ShoppingBag aria-hidden="true" className="h-3 w-3 text-[var(--tone-warning)]" />
                캐시샵
              </>
            ) : (
              <>
                <Gamepad2 aria-hidden="true" className="h-3 w-3 text-[var(--accent)]" />
                인게임
              </>
            )}
          </span>
          {costBadge && (
            <span
              className={`inline-flex items-center rounded-md border px-2 py-1 text-[11px] font-bold tracking-tight ${costBadge.className}`}
            >
              {costBadge.label}
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-3.5 p-5 sm:p-6">
        <div className="space-y-2">
          <h2 title={event.title} className="ko-heading line-clamp-2 text-[1.0625rem] sm:text-[1.125rem] font-bold leading-[1.4] tracking-[-0.02em] ui-ink transition-colors group-hover:text-[var(--accent)]">
            {event.title}
          </h2>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs ui-ink-sub">
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <CalendarDays aria-hidden="true" className="h-3.5 w-3.5 text-[var(--accent)]" />
              {formatPeriod(event)}
            </span>
            <span className="tabular-nums ui-ink-muted">
              공지 {formatDate(event.publishedAt)}
            </span>
          </div>
        </div>
        {info.status !== "ended" && (
          <EventTimelineGauge event={event} nowMs={nowMs} compact />
        )}

        {event.exchangeEnd && info.status !== "ended" && (
          <div
            className={`rounded-xl border px-3.5 py-3 space-y-1.5 ${
              info.status === "exchange_only"
                ? "border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)]"
                : "border-[var(--line)] bg-[var(--bg-inset-soft)]"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
              <span className="inline-flex items-center gap-1.5 text-[var(--tone-warning)]">
                <Clock3 aria-hidden="true" className="h-3.5 w-3.5" />
                보상 교환·수령 마감
              </span>
              <span className="tabular-nums text-[var(--tone-warning)]">
                {formatDateTime(event.exchangeEnd)}
                {info.exchangeDaysLeft !== null &&
                  ` · ${info.exchangeDaysLeft <= 0 ? "D-DAY" : `D-${info.exchangeDaysLeft}`}`}
              </span>
            </div>
            {event.exchangeEvidence && (
              <blockquote className="ko-wrap border-l-2 border-[var(--accent-vivid)] pl-2.5 text-[11px] leading-relaxed ui-ink-sub">
                “{event.exchangeEvidence}”
              </blockquote>
            )}
          </div>
        )}

        {hasStructuredInfo ? (
          <div className="space-y-2.5 rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] p-3.5 text-xs">
            {tasks.length > 0 && (
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 font-bold ui-ink">
                  <CheckSquare aria-hidden="true" className="h-3.5 w-3.5 text-[var(--accent)]" />
                  할 일
                </div>
                <ul className="space-y-1 pl-5 list-disc ui-ink-sub">
                  {tasks.slice(0, 2).map((task, idx) => (
                    <li key={idx} className="ko-wrap leading-relaxed line-clamp-2">
                      {task}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {(specRewards.length > 0 || cosmeticRewards.length > 0) && (
              <div className="space-y-1.5">
                {specRewards.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="inline-flex items-center gap-0.5 rounded bg-[var(--pill-active-bg)] px-1.5 py-0.5 text-[11px] font-bold text-[var(--pill-active-ink)]">
                      <Zap aria-hidden="true" className="h-2.5 w-2.5" />
                      스펙업
                    </span>
                    {specRewards.slice(0, 3).map((reward, idx) => (
                      <span
                        key={idx}
                        className="ko-wrap inline-flex max-w-full items-center rounded-md border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-2 py-0.5 text-[11px] font-semibold ui-ink"
                      >
                        {reward}
                      </span>
                    ))}
                    {specRewards.length > 3 && (
                      <span className="text-[11px] font-semibold tabular-nums ui-ink-muted">
                        +{specRewards.length - 3}
                      </span>
                    )}
                  </div>
                )}

                {cosmeticRewards.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="inline-flex items-center gap-0.5 rounded border border-[var(--line)] bg-[var(--pill-bg)] px-1.5 py-0.5 text-[11px] font-bold text-[var(--pill-ink)]">
                      <Sparkles aria-hidden="true" className="h-2.5 w-2.5" />
                      {specRewards.length === 0 ? "코디 (스펙 무관)" : "코디"}
                    </span>
                    {cosmeticRewards.slice(0, 3).map((reward, idx) => (
                      <span
                        key={idx}
                        className="ko-wrap inline-flex max-w-full items-center rounded-md bg-[var(--pill-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--pill-ink)]"
                      >
                        {reward}
                      </span>
                    ))}
                    {cosmeticRewards.length > 3 && (
                      <span className="text-[11px] font-semibold tabular-nums ui-ink-muted">
                        +{cosmeticRewards.length - 3}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {event.costSummary && (
              <div className="flex items-start gap-1.5 border-t border-[var(--line)] pt-2 ui-ink-sub">
                <Coins aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--tone-warning)]" />
                <span className="ko-wrap min-w-0 leading-relaxed">
                  <strong className="font-bold ui-ink">비용:</strong>{" "}
                  {event.costSummary}
                </span>
              </div>
            )}
          </div>
        ) : event.summaryLines.length > 0 ? (
          <ul className="space-y-1.5 text-[0.875rem] leading-[1.58] ui-ink-sub">
            {event.summaryLines.slice(0, 3).map((line, index) => (
              <li key={`${getEventKey(event)}-summary-${index}`} className="flex items-start gap-2">
                <span
                  aria-hidden="true"
                  className="mt-[0.58em] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-vivid)]"
                />
                <span className="ko-wrap min-w-0 line-clamp-2">{line}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ko-wrap text-xs ui-ink-muted">
            이미지 안내 중심 공지입니다. 상세 모달 또는 공식 공지에서 확인하세요.
          </p>
        )}

        {legacyRewards.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {legacyRewards.slice(0, 3).map((reward, index) => (
              <span
                key={`${getEventKey(event)}-reward-${index}`}
                className="ko-wrap inline-flex max-w-full items-center gap-1 rounded-md border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-2 py-0.5 text-[11px] font-semibold ui-ink"
              >
                <Gift aria-hidden="true" className="h-3 w-3 shrink-0 text-[var(--accent)]" />
                {reward}
              </span>
            ))}
          </div>
        )}

        {event.requirements.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {event.requirements.slice(0, 2).map((requirement, index) => (
              <span
                key={`${getEventKey(event)}-req-${index}`}
                className="ko-wrap inline-flex max-w-full items-center rounded-md bg-[var(--pill-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--pill-ink)]"
              >
                {requirement}
              </span>
            ))}
          </div>
        )}

        <div className="mt-auto flex items-center justify-between gap-3 border-t pt-3.5 ui-divider">
          <span className="inline-flex items-center gap-1 text-xs font-semibold ui-ink-sub group-hover:text-[var(--accent)] transition-colors">
            자세히 보기
            <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
          </span>
          <a
            href={event.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-1 text-xs font-bold text-[var(--accent)] transition-opacity hover:opacity-75"
          >
            공식 공지 보기
            <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>
    </article>
  );
}

interface EventDetailModalProps {
  event: MapleEventItem | null;
  info: EventStatusInfo | null;
  nowMs: number;
  onClose: () => void;
}

function EventDetailModal({ event, info, nowMs, onClose }: EventDetailModalProps) {
  const titleId = useId();
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!event) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const timer = window.setTimeout(() => closeBtnRef.current?.focus(), 0);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [event, onClose]);

  if (!event || !info || typeof document === "undefined") return null;

  const category = getEventCategory(event);
  const costBadge = costBadgeMeta(event.costType);
  const tasks = event.tasks ?? [];
  const specRewards = event.specRewards ?? [];
  const cosmeticRewards = event.cosmeticRewards ?? [];
  const legacyRewards =
    specRewards.length === 0 && cosmeticRewards.length === 0
      ? (event.rewards ?? [])
      : [];

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="ui-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-6"
    >
      <div className="ui-modal-panel relative flex w-full max-w-2xl max-h-[90dvh] flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-[var(--line)] bg-[var(--bg-inset-soft)] px-5 py-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-md border border-[var(--line)] bg-[var(--bg-card)] px-2 py-0.5 text-[11px] font-bold ui-ink">
                {category === "cashshop" ? "캐시샵 · 유료" : "인게임 이벤트"}
              </span>
              {costBadge && (
                <span
                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${costBadge.className}`}
                >
                  {costBadge.label}
                </span>
              )}
              <span
                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold tracking-tight ${statusBadgeClass(info.status)}`}
              >
                {statusLabel(info.status)}
              </span>
              {info.status !== "ended" && (
                <span className="inline-flex items-center rounded-md bg-[var(--pill-active-bg)] px-2 py-0.5 text-[11px] font-bold tabular-nums text-[var(--pill-active-ink)]">
                  {info.deadlineLabel}
                </span>
              )}
              <span className="text-[11px] tabular-nums ui-ink-muted">
                공식 공지 #{event.noticeId}
              </span>
            </div>
            <h2
              id={titleId}
              className="ko-heading text-lg sm:text-xl font-bold leading-snug ui-ink"
            >
              {event.title}
            </h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="ui-hit-44 inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg ui-ink-muted transition-colors hover:bg-[var(--pill-bg)] hover:ui-ink"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain space-y-5 p-5 sm:p-6">
          {event.thumbnailUrl && (
            <div className="aspect-[16/9] max-h-64 overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--bg-inset)]">
              <img
                src={event.thumbnailUrl}
                alt={event.title}
                width={800}
                height={450}
                decoding="async"
                className="h-full w-full object-cover"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] p-4 text-xs">
            <div className="space-y-1">
              <div className="font-semibold ui-ink-muted">
                {category === "cashshop" ? "판매 · 진행 기간" : "이벤트 진행 기간"}
              </div>
              <div className="font-bold tabular-nums ui-ink">
                {formatPeriodDetailed(event)}
              </div>
            </div>
            <div className="space-y-1">
              <div className="font-semibold ui-ink-muted">공지 등록일</div>
              <div className="font-bold tabular-nums ui-ink">
                {formatDate(event.publishedAt)}
              </div>
            </div>
            {info.status !== "ended" && (
              <div className="sm:col-span-2">
                <EventTimelineGauge event={event} nowMs={nowMs} />
              </div>
            )}
          </div>

          {event.costSummary && (
            <section className="rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] p-4 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="inline-flex items-center gap-1.5 text-xs font-bold tracking-tight ui-ink">
                  <Coins aria-hidden="true" className="h-4 w-4 text-[var(--tone-warning)]" />
                  얼마를 써야 하나요? (비용)
                </h3>
                {costBadge && (
                  <span
                    className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${costBadge.className}`}
                  >
                    {costBadge.label}
                  </span>
                )}
              </div>
              <p className="ko-wrap text-sm font-medium leading-relaxed ui-ink-sub">
                {event.costSummary}
              </p>
            </section>
          )}

          {tasks.length > 0 && (
            <section className="space-y-2">
              <h3 className="inline-flex items-center gap-1.5 text-xs font-bold tracking-tight ui-ink-muted">
                <CheckSquare aria-hidden="true" className="h-3.5 w-3.5 text-[var(--accent)]" />
                뭘 해야 하나요? (진행 방법 · 미션)
              </h3>
              <ul className="space-y-2 text-sm leading-relaxed ui-ink">
                {tasks.map((task, idx) => (
                  <li
                    key={idx}
                    className="flex items-start gap-2.5 rounded-lg border border-[var(--line)] bg-[var(--bg-inset-soft)] px-3.5 py-2.5"
                  >
                    <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--pill-active-bg)] text-[11px] font-bold tabular-nums text-[var(--pill-active-ink)]">
                      {idx + 1}
                    </span>
                    <span className="ko-wrap min-w-0">{task}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {(specRewards.length > 0 || cosmeticRewards.length > 0) && (
            <section className="space-y-3">
              <h3 className="text-xs font-bold tracking-tight ui-ink-muted">
                뭘 받나요? (보상 구분)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] p-3.5 space-y-2">
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold ui-ink">
                    <Zap aria-hidden="true" className="h-3.5 w-3.5 text-[var(--accent)]" />
                    스펙업 · 성장 보상
                  </div>
                  {specRewards.length > 0 ? (
                    <ul className="space-y-1.5 text-xs leading-relaxed ui-ink">
                      {specRewards.map((reward, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span
                            aria-hidden="true"
                            className="mt-[0.55em] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-vivid)]"
                          />
                          <span className="ko-wrap min-w-0 font-medium">{reward}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs ui-ink-muted">스펙에 직접 영향 주는 보상 없음</p>
                  )}
                </div>

                <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] p-3.5 space-y-2">
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold ui-ink">
                    <Sparkles aria-hidden="true" className="h-3.5 w-3.5 ui-ink-sub" />
                    코디 · 치장 보상 (스펙 무관)
                  </div>
                  {cosmeticRewards.length > 0 ? (
                    <ul className="space-y-1.5 text-xs leading-relaxed ui-ink-sub">
                      {cosmeticRewards.map((reward, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span
                            aria-hidden="true"
                            className="mt-[0.55em] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ink-muted)]"
                          />
                          <span className="ko-wrap min-w-0">{reward}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs ui-ink-muted">별도 코디·치장 보상 없음</p>
                  )}
                </div>
              </div>
            </section>
          )}

          {legacyRewards.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-xs font-bold tracking-tight ui-ink-muted">
                핵심 보상 · 혜택
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {legacyRewards.map((reward, idx) => (
                  <span
                    key={idx}
                    className="ko-wrap inline-flex max-w-full items-center gap-1 rounded-md border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-2.5 py-1 text-xs font-semibold ui-ink"
                  >
                    <Gift aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                    {reward}
                  </span>
                ))}
              </div>
            </section>
          )}

          {event.exchangeEnd && (
            <div className="rounded-xl border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
                <span className="inline-flex items-center gap-1.5 text-[var(--tone-warning)]">
                  <Clock3 aria-hidden="true" className="h-4 w-4" />
                  보상 교환·수령 마감
                </span>
                <span className="tabular-nums text-[var(--tone-warning)]">
                  {formatDateTime(event.exchangeEnd)}
                  {info.exchangeDaysLeft !== null &&
                    info.status !== "ended" &&
                    ` · ${info.exchangeDaysLeft <= 0 ? "D-DAY" : `D-${info.exchangeDaysLeft}`}`}
                </span>
              </div>
              {event.exchangeEvidence && (
                <blockquote className="ko-wrap border-l-2 border-[var(--accent-vivid)] pl-3 text-xs leading-relaxed ui-ink-sub">
                  “{event.exchangeEvidence}”
                </blockquote>
              )}
            </div>
          )}

          {event.summaryLines.length > 0 ? (
            <section className="space-y-2">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-bold tracking-tight ui-ink-muted">
                  핵심 요약
                </h3>
                {event.summarySource === "ai" && (
                  <span className="inline-flex items-center rounded bg-[var(--pill-bg)] px-1.5 py-0.5 text-[11px] font-semibold ui-ink-muted">
                    AI 정리
                  </span>
                )}
              </div>
              <ul className="space-y-2 text-sm leading-relaxed ui-ink-sub">
                {event.summaryLines.map((line, idx) => (
                  <li key={idx} className="flex items-start gap-2.5">
                    <span
                      aria-hidden="true"
                      className="mt-[0.55em] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-vivid)]"
                    />
                    <span className="ko-wrap min-w-0">{line}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <section className="rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] p-4 text-xs ui-ink-sub">
              텍스트 본문이 적은 이미지 중심 공지입니다. 아래 공식 공지 원문에서 배너 안내를 확인하세요.
            </section>
          )}

          {event.requirements.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-xs font-bold tracking-tight ui-ink-muted">
                참여 조건
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {event.requirements.map((req, idx) => (
                  <span
                    key={idx}
                    className="ko-wrap inline-flex max-w-full items-center rounded-md bg-[var(--pill-bg)] px-2.5 py-1 text-xs font-medium text-[var(--pill-ink)]"
                  >
                    {req}
                  </span>
                ))}
              </div>
            </section>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--line)] bg-[var(--bg-inset-soft)] px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="h-9 cursor-pointer rounded-lg border border-[var(--border-control)] bg-[var(--bg-surface)] px-3.5 text-xs font-semibold ui-ink-sub transition-colors hover:ui-ink"
          >
            닫기
          </button>
          <a
            href={event.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--pill-active-bg)] px-4 text-xs font-bold text-[var(--pill-active-ink)] transition-opacity hover:opacity-90"
          >
            공식 공지 원문 열기
            <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function EventsHub({ store }: EventsHubProps) {
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("game");
  const [filter, setFilter] = useState<EventFilter>("active");
  const [query, setQuery] = useState("");
  const [selectedEvent, setSelectedEvent] = useState<MapleEventItem | null>(null);

  const nowMs = useMemo(() => Date.now(), [store]);
  const annotated = useMemo(
    () =>
      store.events.map((event) => ({
        event,
        category: getEventCategory(event),
        info: computeEventStatusAndDday(event, nowMs),
      })),
    [store, nowMs],
  );

  const categoryCounts = useMemo(() => {
    const result: Record<CategoryFilter, number> = {
      game: 0,
      cashshop: 0,
      all: 0,
    };
    for (const { category, info } of annotated) {
      if (info.status === "ended") continue;
      result[category] += 1;
      result.all += 1;
    }
    return result;
  }, [annotated]);

  const categoryScoped = useMemo(
    () =>
      categoryFilter === "all"
        ? annotated
        : annotated.filter(({ category }) => category === categoryFilter),
    [annotated, categoryFilter],
  );

  const counts = useMemo(() => {
    const result: Record<EventFilter, number> = {
      active: 0,
      exchange_only: 0,
      ended: 0,
    };
    for (const { info } of categoryScoped) result[info.status] += 1;
    return result;
  }, [categoryScoped]);

  const visibleEvents = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const filtered = categoryScoped
      .filter(({ info }) => info.status === filter)
      .filter(({ event }) => {
        if (!normalized) return true;
        const haystack = [
          event.title,
          ...event.summaryLines,
          ...(event.tasks ?? []),
          ...(event.specRewards ?? []),
          ...(event.cosmeticRewards ?? []),
          ...(event.rewards ?? []),
          event.costSummary ?? "",
          ...event.requirements,
          event.exchangeEvidence ?? "",
        ]
          .join(" ")
          .toLowerCase();
        return haystack.includes(normalized);
      })
      .map((entry) => entry.event);
    return sortEventsByUrgency(filtered, nowMs);
  }, [categoryScoped, filter, query, nowMs]);

  const infoByKey = useMemo(
    () => new Map(annotated.map(({ event, info }) => [getEventKey(event), info])),
    [annotated],
  );

  return (
    <div className="space-y-6">
      <section className="space-y-3" aria-labelledby="events-hub-heading">
        <div className="inline-flex items-center gap-1.5 rounded-md bg-[var(--pill-bg)] px-2.5 py-1 text-[11px] font-bold tracking-tight text-[var(--pill-ink)]">
          <Ticket aria-hidden="true" className="h-3.5 w-3.5" />
          MAPLESTORY EVENT HUB
        </div>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1.5">
            <h1
              id="events-hub-heading"
              className="ko-heading text-2xl sm:text-3xl font-bold tracking-[-0.03em] ui-ink"
            >
              이벤트 허브
            </h1>
            <p className="ko-wrap text-sm ui-ink-sub">
              인게임 이벤트와 캐시샵 공지를 분리해 할 일·스펙/코디 보상·비용·마감을 한눈에 정리합니다.
            </p>
          </div>
          {store.updatedAt && (
            <p className="text-[11px] tabular-nums ui-ink-muted">
              최근 수집 {store.updatedAt.slice(0, 16).replace("T", " ")}
            </p>
          )}
        </div>

        <div
          role="group"
          aria-label="이벤트 유형 구분"
          className="flex flex-wrap items-center gap-2 pt-1"
        >
          {CATEGORY_TABS.map((tab) => {
            const active = categoryFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={active}
                onClick={() => setCategoryFilter(tab.id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition-colors ${
                  active
                    ? "border-[var(--accent)] bg-[var(--pill-active-bg)] text-[var(--pill-active-ink)] shadow-xs"
                    : "border-[var(--line)] bg-[var(--bg-card)] ui-ink-sub hover:border-[var(--accent)]/60 hover:ui-ink"
                }`}
              >
                {tab.id === "game" && (
                  <Gamepad2 aria-hidden="true" className="h-3.5 w-3.5" />
                )}
                {tab.id === "cashshop" && (
                  <ShoppingBag aria-hidden="true" className="h-3.5 w-3.5" />
                )}
                <span>{tab.label}</span>
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[11px] tabular-nums ${
                    active
                      ? "bg-white/20 text-[var(--pill-active-ink)]"
                      : "bg-[var(--pill-bg)] ui-ink"
                  }`}
                >
                  {categoryCounts[tab.id]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {FILTER_TABS.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(tab.id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs transition-colors ${
                  active
                    ? "border-[var(--accent)] bg-[var(--bg-inset-soft)] font-bold ui-ink"
                    : "border-[var(--line)] bg-[var(--bg-card)] hover:border-[var(--accent)]/60"
                }`}
              >
                <span className={active ? "ui-ink" : "ui-ink-muted"}>
                  {tab.label}
                </span>
                <strong className="tabular-nums ui-ink">{counts[tab.id]}</strong>
              </button>
            );
          })}
        </div>
      </section>

      <section className="space-y-4" aria-label="이벤트 목록">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3 ui-divider">
          <nav aria-label="이벤트 상태 필터" className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {FILTER_TABS.map((tab) => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-active={active ? "true" : "false"}
                  aria-pressed={active}
                  onClick={() => setFilter(tab.id)}
                  className={`obs-trigger-btn inline-flex flex-col items-center gap-1.5 text-xs sm:text-[13px] tracking-tight whitespace-nowrap cursor-pointer ${
                    active ? "font-bold" : "font-semibold"
                  }`}
                >
                  <span className="inline-flex items-baseline gap-1 leading-none">
                    <span>{tab.label}</span>
                    <span className="obs-trigger-count text-[11px] font-medium tabular-nums">
                      {counts[tab.id]}
                    </span>
                  </span>
                  <span className="obs-trigger-indicator" aria-hidden="true" />
                </button>
              );
            })}
          </nav>

          <div className="relative w-full sm:w-64">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="이벤트·할 일·스펙/코디 보상·비용 검색"
              aria-label="이벤트 검색"
              enterKeyHint="search"
              className="h-10 w-full rounded-lg border border-[var(--border-control)] bg-[var(--bg-surface)] pl-9 pr-9 text-base sm:h-9 sm:text-sm ui-ink outline-none placeholder:text-[var(--ink-muted)] transition-colors focus:border-[var(--accent)] focus:shadow-[0_0_0_2px_var(--accent-glow)] [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                type="button"
                aria-label="검색어 지우기"
                onClick={() => setQuery("")}
                className="ui-hit-44 absolute right-1.5 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-[var(--ink-muted)] transition-colors hover:bg-[var(--pill-bg)] hover:text-[var(--ink-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {visibleEvents.length > 0 ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
            {visibleEvents.map((event) => (
              <EventCard
                key={getEventKey(event)}
                event={event}
                info={
                  infoByKey.get(getEventKey(event)) ??
                  computeEventStatusAndDday(event, nowMs)
                }
                nowMs={nowMs}
                onSelect={setSelectedEvent}
              />
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] px-6 py-14 text-center space-y-2">
            <Gift aria-hidden="true" className="mx-auto h-8 w-8 text-[var(--accent)] opacity-60" />
            <p className="text-sm font-bold ui-ink">
              {query.trim() ? "검색 결과가 없습니다" : "표시할 이벤트가 없습니다"}
            </p>
            <p className="text-xs ui-ink-sub">
              {query.trim()
                ? "다른 검색어로 다시 찾아보세요."
                : "선택한 분류에 해당하는 공지가 수집되면 이곳에 정리됩니다."}
            </p>
          </div>
        )}
      </section>

      <EventDetailModal
        event={selectedEvent}
        info={
          selectedEvent
            ? (infoByKey.get(getEventKey(selectedEvent)) ??
              computeEventStatusAndDday(selectedEvent, nowMs))
            : null
        }
        nowMs={nowMs}
        onClose={() => setSelectedEvent(null)}
      />
    </div>
  );
}
