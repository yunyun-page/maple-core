import {
  CalendarDays,
  ChevronRight,
  Clock3,
  ExternalLink,
  Gift,
  Search,
  Ticket,
  X,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  computeEventStatusAndDday,
  sortEventsByUrgency,
  type EventStatusInfo,
} from "@/lib/eventUtils";
import type {
  MapleEventItem,
  MapleEventStatus,
  MapleEventStore,
} from "@/lib/eventSchema";

type EventFilter = MapleEventStatus;

interface EventsHubProps {
  store: MapleEventStore;
}

interface FilterTab {
  id: EventFilter;
  label: string;
}

const FILTER_TABS: readonly FilterTab[] = [
  { id: "active", label: "진행 중" },
  { id: "exchange_only", label: "보상 교환만 남음" },
  { id: "ended", label: "종료 아카이브" },
];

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
  onSelect: (event: MapleEventItem) => void;
}

function EventCard({ event, info, onSelect }: EventCardProps) {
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
            <Gift aria-hidden="true" className="h-9 w-9 text-[var(--accent)] opacity-60" />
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
              {info.deadlineLabel}
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-3.5 p-5 sm:p-6">
        <div className="space-y-2">
          <h2 className="ko-heading text-[1.0625rem] sm:text-[1.125rem] font-bold leading-[1.4] tracking-[-0.02em] ui-ink transition-colors group-hover:text-[var(--accent)]">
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

        {event.summaryLines.length > 0 && (
          <ul className="space-y-1.5 text-[0.875rem] leading-[1.58] ui-ink-sub">
            {event.summaryLines.slice(0, 3).map((line, index) => (
              <li key={`${event.noticeId}-summary-${index}`} className="flex items-start gap-2">
                <span
                  aria-hidden="true"
                  className="mt-[0.58em] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-vivid)]"
                />
                <span className="ko-wrap min-w-0 line-clamp-2">{line}</span>
              </li>
            ))}
          </ul>
        )}

        {event.requirements.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {event.requirements.slice(0, 5).map((requirement, index) => (
              <span
                key={`${event.noticeId}-req-${index}`}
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
  onClose: () => void;
}

function EventDetailModal({ event, info, onClose }: EventDetailModalProps) {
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

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-3 sm:p-6"
    >
      <div className="relative flex w-full max-w-2xl max-h-[90vh] flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-[var(--line)] bg-[var(--bg-inset-soft)] px-5 py-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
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
            className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg ui-ink-muted transition-colors hover:bg-[var(--pill-bg)] hover:ui-ink"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain space-y-5 p-5 sm:p-6">
          {event.thumbnailUrl && (
            <div className="overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--bg-inset)]">
              <img
                src={event.thumbnailUrl}
                alt={event.title}
                className="w-full max-h-64 object-cover"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] p-4 text-xs">
            <div className="space-y-1">
              <div className="font-semibold ui-ink-muted">이벤트 진행 기간</div>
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
          </div>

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

          {event.summaryLines.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-xs font-bold tracking-tight ui-ink-muted">
                핵심 요약
              </h3>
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
          )}

          {event.requirements.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-xs font-bold tracking-tight ui-ink-muted">
                참여 조건 · 주요 보상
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
  const [filter, setFilter] = useState<EventFilter>("active");
  const [query, setQuery] = useState("");
  const [selectedEvent, setSelectedEvent] = useState<MapleEventItem | null>(null);

  // Store data is build-time static; compute status once per store instance.
  const nowMs = useMemo(() => Date.now(), [store]);
  const annotated = useMemo(
    () =>
      store.events.map((event) => ({
        event,
        info: computeEventStatusAndDday(event, nowMs),
      })),
    [store, nowMs],
  );

  const counts = useMemo(() => {
    const result: Record<EventFilter, number> = {
      active: 0,
      exchange_only: 0,
      ended: 0,
    };
    for (const { info } of annotated) result[info.status] += 1;
    return result;
  }, [annotated]);

  const visibleEvents = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const filtered = annotated
      .filter(({ info }) => info.status === filter)
      .filter(({ event }) => {
        if (!normalized) return true;
        const haystack = [
          event.title,
          ...event.summaryLines,
          ...event.requirements,
          event.exchangeEvidence ?? "",
        ]
          .join(" ")
          .toLowerCase();
        return haystack.includes(normalized);
      })
      .map((entry) => entry.event);
    return sortEventsByUrgency(filtered, nowMs);
  }, [annotated, filter, query, nowMs]);

  const infoById = useMemo(
    () => new Map(annotated.map(({ event, info }) => [event.noticeId, info])),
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
              공식 이벤트 공지의 진행 기간과 보상 교환 마감을 한눈에 확인하세요.
            </p>
          </div>
          {store.updatedAt && (
            <p className="text-[11px] tabular-nums ui-ink-muted">
              최근 수집 {store.updatedAt.slice(0, 16).replace("T", " ")}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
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
                    ? "border-[var(--accent)] bg-[var(--pill-active-bg)] text-[var(--pill-active-ink)]"
                    : "border-[var(--line)] bg-[var(--bg-card)] hover:border-[var(--accent)]/60"
                }`}
              >
                <span className={active ? "opacity-90" : "ui-ink-muted"}>
                  {tab.label}
                </span>
                <strong className={`tabular-nums ${active ? "" : "ui-ink"}`}>
                  {counts[tab.id]}
                </strong>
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

          <div className="relative w-full sm:w-60">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="이벤트·보상·조건 검색"
              aria-label="이벤트 검색"
              className="h-9 w-full rounded-lg border border-[var(--border-control)] bg-[var(--bg-surface)] pl-9 pr-9 text-sm ui-ink outline-none placeholder:text-[var(--ink-muted)] transition-colors focus:border-[var(--accent)] focus:shadow-[0_0_0_2px_var(--accent-glow)] [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                type="button"
                aria-label="검색어 지우기"
                onClick={() => setQuery("")}
                className="absolute right-1.5 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-[var(--ink-muted)] transition-colors hover:bg-[var(--pill-bg)] hover:text-[var(--ink-primary)]"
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
                key={event.noticeId}
                event={event}
                info={infoById.get(event.noticeId) ?? computeEventStatusAndDday(event, nowMs)}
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
                : "이벤트 공지가 수집되면 이곳에 정리됩니다."}
            </p>
          </div>
        )}
      </section>

      <EventDetailModal
        event={selectedEvent}
        info={
          selectedEvent
            ? (infoById.get(selectedEvent.noticeId) ??
              computeEventStatusAndDday(selectedEvent, nowMs))
            : null
        }
        onClose={() => setSelectedEvent(null)}
      />
    </div>
  );
}
