import {
  CalendarDays,
  Clock3,
  ExternalLink,
  Gift,
  Search,
  Ticket,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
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

interface EventCardProps {
  event: MapleEventItem;
  info: EventStatusInfo;
}

function EventCard({ event, info }: EventCardProps) {
  return (
    <article className="axios-article flex flex-col overflow-hidden rounded-2xl">
      <div className="relative aspect-[16/8] w-full overflow-hidden bg-[var(--bg-inset)] halftone-strip">
        {event.thumbnailUrl ? (
          <img
            src={event.thumbnailUrl}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover"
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
          <h2 className="ko-heading text-[1.0625rem] sm:text-[1.125rem] font-bold leading-[1.4] tracking-[-0.02em] ui-ink">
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
                {formatDate(event.exchangeEnd)}
                {event.exchangeEnd.includes("T")
                  ? ` ${event.exchangeEnd.slice(11, 16)}`
                  : ""}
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
          <span className="text-[11px] tabular-nums ui-ink-muted">
            공식 공지 #{event.noticeId}
          </span>
          <a
            href={event.url}
            target="_blank"
            rel="noopener noreferrer"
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

export function EventsHub({ store }: EventsHubProps) {
  const [filter, setFilter] = useState<EventFilter>("active");
  const [query, setQuery] = useState("");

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
          {FILTER_TABS.map((tab) => (
            <span
              key={tab.id}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg-card)] px-3 py-1.5 text-xs"
            >
              <span className="ui-ink-muted">{tab.label}</span>
              <strong className="tabular-nums ui-ink">{counts[tab.id]}</strong>
            </span>
          ))}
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
    </div>
  );
}
