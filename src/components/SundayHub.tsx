import {
  CalendarDays,
  CheckSquare,
  ChevronRight,
  ExternalLink,
  ImageOff,
  Maximize2,
  Search,
  Share2,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { MapleEventItem } from "@/lib/eventSchema";
import {
  SUNDAY_BADGE_LABEL,
  buildSundayShareText,
  filterSundayArchive,
  formatSundayDateTitle,
  formatSundayShortPeriod,
  getSundayBadgeState,
  getSundayPosterImages,
  partitionSundayEvents,
  type SundayBadgeState,
} from "@/lib/sundayMaple";
import {
  LiveBeaconDot,
  MapleResetClockStrip,
  useLiveNowMs,
} from "./TimeGauges";
import { useModalAccessibility } from "./useModalAccessibility";

export interface SundayHubProps {
  mode: "index" | "detail";
  events: MapleEventItem[];
  focusNoticeId?: number | null;
  referenceNowMs: number;
}

function badgeClass(state: SundayBadgeState): string {
  if (state === "ongoing") {
    return "border-[var(--line)] bg-[var(--bg-inset-soft)] text-[var(--tone-positive)]";
  }
  if (state === "upcoming") {
    return "border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] text-[var(--tone-warning)]";
  }
  return "border-[var(--line)] bg-[var(--pill-bg)] ui-ink-muted";
}

function SundayBadge({ state }: { state: SundayBadgeState }) {
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold tracking-tight ${badgeClass(state)}`}
    >
      {state === "ongoing" && (
        <LiveBeaconDot tone="live" className="mr-1.5" />
      )}
      {SUNDAY_BADGE_LABEL[state]}
    </span>
  );
}

interface EventHeaderProps {
  event: MapleEventItem;
  nowMs: number;
  archived: boolean;
  onShare: (event: MapleEventItem, archived: boolean) => void;
}

function EventHeader({ event, nowMs, archived, onShare }: EventHeaderProps) {
  const badgeState = getSundayBadgeState(event, nowMs, archived);
  const dateTitle = formatSundayDateTitle(event.eventStart, event.title);
  const shortPeriod = formatSundayShortPeriod(event.eventStart, event.eventEnd);
  const titleHasDate =
    Boolean(event.eventStart) && dateTitle.includes("썬데이 메이플");
  const trimmedTitle = event.title.trim();
  const titleCore = trimmedTitle
    .replace(/썬데이\s*메이플/gi, "")
    .replace(/일요일/gi, "")
    .replace(/[\s·\-|]/g, "");
  const showSubtitle = trimmedTitle !== dateTitle && titleCore.length > 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] px-3.5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <SundayBadge state={badgeState} />
          {!titleHasDate && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold tabular-nums ui-ink-sub">
              <CalendarDays aria-hidden="true" className="h-3.5 w-3.5 text-[var(--accent)]" />
              {shortPeriod}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onShare(event, archived)}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-control)] bg-[var(--bg-inset)] px-3 text-xs font-semibold ui-ink-sub transition-colors hover:ui-ink"
          >
            <Share2 aria-hidden="true" className="h-3.5 w-3.5" />
            공유
          </button>
          <a
            href={event.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--pill-active-bg)] px-3 text-xs font-bold text-[var(--pill-active-ink)] transition-opacity hover:opacity-90"
          >
            공식 공지
            <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>
      <div className="space-y-1.5">
        <h1 className="ko-heading text-2xl font-bold leading-tight tracking-[-0.03em] ui-ink sm:text-3xl">
          {dateTitle}
        </h1>
        {showSubtitle && (
          <p className="ko-wrap text-sm ui-ink-sub">{event.title}</p>
        )}
      </div>
    </div>
  );
}

function EventSummarySections({ event }: { event: MapleEventItem }) {
  const tasks = event.tasks ?? [];
  const specRewards = event.specRewards ?? [];
  const cosmeticRewards = event.cosmeticRewards ?? [];
  const requirements = event.requirements ?? [];
  const summaryLines = event.summaryLines ?? [];
  const hasGroups =
    tasks.length > 0 ||
    specRewards.length > 0 ||
    cosmeticRewards.length > 0 ||
    requirements.length > 0;

  return (
    <section
      aria-label="혜택 핵심 요약"
      className="overflow-hidden rounded-2xl border-2 border-[var(--accent-vivid)] bg-[var(--bg-card)] shadow-[0_0_0_4px_var(--accent-glow)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-4 py-3.5 sm:px-6 sm:py-4">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--pill-active-bg)] text-[var(--pill-active-ink)]">
            <Sparkles aria-hidden="true" className="h-4 w-4" />
          </span>
          <h2 className="ko-heading text-lg font-bold tracking-[-0.02em] ui-ink sm:text-xl">
            혜택 핵심 요약
          </h2>
        </div>
        {event.summarySource === "ai" && (
          <span className="inline-flex items-center rounded-md border border-[var(--badge-highlight-border)] bg-[var(--bg-card)] px-2 py-0.5 text-[11px] font-semibold text-[var(--badge-highlight-ink)]">
            AI 정리
          </span>
        )}
      </div>

      <div className="space-y-5 px-4 py-4 sm:px-6 sm:py-5">
        {summaryLines.length > 0 ? (
          <ul className="space-y-2.5">
            {summaryLines.map((line, index) => (
              <li
                key={index}
                className="flex items-start gap-2.5 text-[15px] font-semibold leading-relaxed tracking-[-0.01em] ui-ink"
              >
                <span
                  aria-hidden="true"
                  className="mt-[0.55em] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-vivid)]"
                />
                <span className="ko-wrap min-w-0">{line}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ko-wrap text-sm leading-relaxed ui-ink-sub">
            텍스트 요약이 없는 이미지 중심 공지입니다. 공식 포스터와 공지를 함께 확인하세요.
          </p>
        )}

        {hasGroups && (
          <div className="space-y-5 border-t border-[var(--line-inner)] pt-5">
            {tasks.length > 0 && (
              <section className="space-y-2" aria-label="할 일">
                <h3 className="inline-flex items-center gap-1.5 text-sm font-bold ui-ink">
                  <CheckSquare aria-hidden="true" className="h-4 w-4 text-[var(--accent)]" />
                  할 일
                </h3>
                <ol
                  className={`grid grid-cols-1 gap-2 ${
                    tasks.length > 1 ? "sm:grid-cols-2" : ""
                  }`}
                >
                  {tasks.map((task, index) => (
                    <li
                      key={index}
                      className="flex items-start gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] px-3.5 py-2.5 text-sm leading-relaxed ui-ink-sub"
                    >
                      <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--pill-active-bg)] text-[11px] font-bold tabular-nums text-[var(--pill-active-ink)]">
                        {index + 1}
                      </span>
                      <span className="ko-wrap min-w-0">{task}</span>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {(specRewards.length > 0 || cosmeticRewards.length > 0) && (
              <div
                className={
                  specRewards.length > 0 && cosmeticRewards.length > 0
                    ? "grid grid-cols-1 gap-5 lg:grid-cols-2"
                    : "space-y-5"
                }
              >
                {specRewards.length > 0 && (
                  <section className="space-y-2" aria-label="스펙업 혜택">
                    <h3 className="inline-flex items-center gap-1.5 text-sm font-bold ui-ink">
                      <Zap aria-hidden="true" className="h-4 w-4 text-[var(--accent)]" />
                      스펙업 혜택
                    </h3>
                    <div className="flex flex-wrap gap-1.5">
                      {specRewards.map((reward, index) => (
                        <span
                          key={index}
                          className="ko-wrap inline-flex max-w-full items-center rounded-md border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-2.5 py-1 text-xs font-semibold ui-ink"
                        >
                          {reward}
                        </span>
                      ))}
                    </div>
                  </section>
                )}

                {cosmeticRewards.length > 0 && (
                  <section className="space-y-2" aria-label="코디·치장 혜택">
                    <h3 className="inline-flex items-center gap-1.5 text-sm font-bold ui-ink">
                      <Sparkles aria-hidden="true" className="h-4 w-4 text-[var(--accent)]" />
                      코디·치장 혜택
                    </h3>
                    <div className="flex flex-wrap gap-1.5">
                      {cosmeticRewards.map((reward, index) => (
                        <span
                          key={index}
                          className="ko-wrap inline-flex max-w-full items-center rounded-md bg-[var(--pill-bg)] px-2.5 py-1 text-xs font-medium text-[var(--pill-ink)]"
                        >
                          {reward}
                        </span>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            )}

            {requirements.length > 0 && (
              <section className="space-y-2" aria-label="참여 조건·유의">
                <h3 className="text-sm font-bold ui-ink">참여 조건·유의</h3>
                <ul className="space-y-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] px-3.5 py-3 text-xs leading-relaxed ui-ink-sub">
                  {requirements.map((requirement, index) => (
                    <li key={index} className="flex items-start gap-2">
                      <span
                        aria-hidden="true"
                        className="mt-[0.55em] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]"
                      />
                      <span className="ko-wrap min-w-0">{requirement}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function PosterViewer({ event }: { event: MapleEventItem }) {
  const images = useMemo(
    () => Array.from(new Set(getSundayPosterImages(event))),
    [event],
  );
  const [failedImages, setFailedImages] = useState<Set<string>>(
    () => new Set<string>(),
  );
  const [activeImage, setActiveImage] = useState<string | null>(null);
  const visibleImages = images.filter((image) => !failedImages.has(image));
  const posterTitle = formatSundayDateTitle(event.eventStart, event.title);
  const activeIndex = activeImage ? visibleImages.indexOf(activeImage) : -1;

  const overlayRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useModalAccessibility({
    open: Boolean(activeImage),
    onClose: () => setActiveImage(null),
    overlayRef,
    initialFocusRef: closeButtonRef,
  });

  if (images.length === 0) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] px-4 py-8 text-xs ui-ink-muted">
        <ImageOff aria-hidden="true" className="h-4 w-4" />
        공식 포스터 이미지가 없습니다.
      </div>
    );
  }

  if (visibleImages.length === 0) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] px-4 py-8 text-xs ui-ink-muted">
        <ImageOff aria-hidden="true" className="h-4 w-4" />
        포스터 이미지를 불러오지 못했습니다. 공식 공지에서 확인하세요.
      </div>
    );
  }

  return (
    <>
      <section
        className="space-y-3 lg:sticky lg:top-[calc(var(--site-header-h)+1rem)]"
        aria-label="공식 포스터 이미지"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold ui-ink">공식 포스터</h2>
          <span className="text-[11px] ui-ink-muted">눌러서 크게 보기</span>
        </div>
        <div className="space-y-3">
          {visibleImages.map((image, index) => (
            <button
              key={image}
              type="button"
              onClick={() => setActiveImage(image)}
              aria-label={`${posterTitle} 공식 포스터 ${index + 1} 크게 보기`}
              className="group relative block w-full cursor-zoom-in overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--bg-inset)] text-left transition-colors hover:border-[var(--accent-vivid)]"
            >
              <span className="block max-h-[420px] overflow-hidden sm:max-h-[560px]">
                <img
                  src={image}
                  alt={`${posterTitle} 공식 포스터 ${index + 1}`}
                  loading={index === 0 ? "eager" : "lazy"}
                  decoding="async"
                  onError={() =>
                    setFailedImages((previous) => new Set(previous).add(image))
                  }
                  className="block h-auto w-full"
                />
              </span>
              <span className="pointer-events-none absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded-full bg-slate-950/75 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-sm transition-colors group-hover:bg-[var(--pill-active-bg)]">
                <Maximize2 aria-hidden="true" className="h-3 w-3" />
                크게 보기
              </span>
            </button>
          ))}
        </div>
      </section>
      {activeImage &&
        createPortal(
          <div
            ref={overlayRef}
            role="dialog"
            aria-modal="true"
            aria-label={`${posterTitle} 공식 포스터 크게 보기`}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-3 backdrop-blur-sm sm:p-6"
            onClick={() => setActiveImage(null)}
          >
            <div
              className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-[920px] flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--bg-surface)] shadow-2xl sm:max-h-[calc(100dvh-3rem)]"
              onClick={(clickEvent) => clickEvent.stopPropagation()}
            >
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-3">
                <div className="min-w-0">
                  <p className="ko-wrap truncate text-sm font-bold ui-ink">
                    {posterTitle} 공식 포스터
                  </p>
                  {visibleImages.length > 1 && (
                    <p className="text-[11px] tabular-nums ui-ink-muted">
                      {activeIndex + 1} / {visibleImages.length}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <a
                    href={activeImage}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-control)] bg-[var(--bg-inset)] px-3 text-xs font-semibold ui-ink-sub transition-colors hover:ui-ink"
                  >
                    원본 열기
                    <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
                  </a>
                  <button
                    ref={closeButtonRef}
                    type="button"
                    aria-label="포스터 닫기"
                    onClick={() => setActiveImage(null)}
                    className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-[var(--border-control)] bg-[var(--bg-inset)] ui-ink-sub transition-colors hover:ui-ink"
                  >
                    <X aria-hidden="true" className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[var(--bg-inset)] p-3 sm:p-5">
                <img
                  src={activeImage}
                  alt={`${posterTitle} 공식 포스터 ${activeIndex + 1}`}
                  decoding="async"
                  className="mx-auto block h-auto w-full max-w-[876px] rounded-lg"
                />
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

function ArchiveCard({ event }: { event: MapleEventItem }) {
  const [imageFailed, setImageFailed] = useState(false);
  const poster = getSundayPosterImages(event)[0] ?? event.thumbnailUrl;
  const specRewards = event.specRewards ?? [];
  const summary =
    event.summaryLines[0] ?? "썬데이 메이플 혜택과 공식 공지를 확인하세요.";
  const shortPeriod = formatSundayShortPeriod(event.eventStart, event.eventEnd);
  const showPeriodRange = shortPeriod.includes("~");

  return (
    <a
      href={`/sunday/${event.noticeId}`}
      className="axios-article group flex h-full flex-col overflow-hidden rounded-2xl"
    >
      {poster && !imageFailed ? (
        <div className="aspect-[16/9] w-full overflow-hidden bg-[var(--bg-inset)] halftone-strip">
          <img
            src={poster}
            alt={`${event.title} 썬데이 포스터`}
            loading="lazy"
            decoding="async"
            onError={() => setImageFailed(true)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        </div>
      ) : (
        <div className="flex aspect-[16/9] w-full items-center justify-center gap-2 bg-[var(--bg-inset)] text-xs ui-ink-muted halftone-strip">
          <ImageOff aria-hidden="true" className="h-4 w-4" />
          포스터 준비 중
        </div>
      )}
      <div className="flex flex-1 flex-col gap-2.5 p-4">
        {showPeriodRange && (
          <span className="text-[11px] tabular-nums ui-ink-muted">
            {shortPeriod}
          </span>
        )}
        <h3 className="ko-heading line-clamp-2 text-sm font-bold leading-snug tracking-[-0.02em] ui-ink transition-colors group-hover:text-[var(--accent)]">
          {formatSundayDateTitle(event.eventStart, event.title)}
        </h3>
        <p className="ko-wrap line-clamp-1 text-xs leading-relaxed ui-ink-sub">
          {summary}
        </p>
        {specRewards.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {specRewards.slice(0, 3).map((reward, index) => (
              <span
                key={index}
                className="ko-wrap inline-flex max-w-full items-center rounded-md border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-2 py-0.5 text-[11px] font-semibold ui-ink"
              >
                {reward}
              </span>
            ))}
          </div>
        )}
        <span className="mt-auto inline-flex items-center gap-1 pt-1 text-xs font-semibold text-[var(--accent)]">
          자세히 보기
          <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
        </span>
      </div>
    </a>
  );
}

interface ArchiveSectionProps {
  archived: MapleEventItem[];
  archiveQuery: string;
  onArchiveQueryChange: (query: string) => void;
}

function ArchiveSection({
  archived,
  archiveQuery,
  onArchiveQueryChange,
}: ArchiveSectionProps) {
  const filtered = useMemo(
    () => filterSundayArchive(archived, archiveQuery),
    [archived, archiveQuery],
  );

  return (
    <section aria-labelledby="sunday-archive-heading" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b pb-3 ui-divider">
        <div className="flex flex-wrap items-center gap-2">
          <h2
            id="sunday-archive-heading"
            className="ko-heading text-lg font-bold tracking-[-0.02em] ui-ink"
          >
            지난 썬데이 아카이브
          </h2>
          <span className="inline-flex items-center rounded-md bg-[var(--pill-bg)] px-2 py-0.5 text-xs font-bold tabular-nums text-[var(--pill-ink)]">
            {filtered.length}
          </span>
        </div>
        <div className="relative w-full sm:w-80">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
          />
          <input
            type="search"
            value={archiveQuery}
            onChange={(event) => onArchiveQueryChange(event.target.value)}
            aria-label="지난 썬데이 검색"
            enterKeyHint="search"
            placeholder="혜택 키워드 검색 (예: 스타포스, 어빌리티, 몬스터파크)..."
            className="h-10 w-full rounded-lg border border-[var(--border-control)] bg-[var(--bg-surface)] pl-9 pr-9 text-base sm:h-9 sm:text-sm ui-ink outline-none placeholder:text-[var(--ink-muted)] transition-colors focus:border-[var(--accent)] focus:shadow-[0_0_0_2px_var(--accent-glow)] [&::-webkit-search-cancel-button]:hidden"
          />
          {archiveQuery && (
            <button
              type="button"
              aria-label="검색어 지우기"
              onClick={() => onArchiveQueryChange("")}
              className="ui-hit-44 absolute right-1.5 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-[var(--ink-muted)] transition-colors hover:bg-[var(--pill-bg)] hover:text-[var(--ink-primary)]"
            >
              <X aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {filtered.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((event) => (
            <ArchiveCard key={event.noticeId} event={event} />
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] px-6 py-12 text-center">
          <p className="text-sm font-bold ui-ink">
            {archiveQuery.trim()
              ? "일치하는 지난 썬데이 공지가 없습니다."
              : "아직 저장된 지난 썬데이 공지가 없습니다."}
          </p>
          <p className="mt-1.5 text-xs ui-ink-sub">
            {archiveQuery.trim()
              ? "다른 혜택 키워드로 다시 검색해 보세요."
              : "새 썬데이 공지가 수집되면 이곳에 모아 보여드릴게요."}
          </p>
        </div>
      )}
    </section>
  );
}

function OtherSundaySection({
  events,
  nowMs,
}: {
  events: MapleEventItem[];
  nowMs: number;
}) {
  if (events.length === 0) return null;

  return (
    <section aria-labelledby="sunday-other-heading" className="space-y-4">
      <div className="flex items-center gap-2 border-b pb-3 ui-divider">
        <h2
          id="sunday-other-heading"
          className="ko-heading text-lg font-bold tracking-[-0.02em] ui-ink"
        >
          진행 중·예정 썬데이
        </h2>
        <span className="inline-flex items-center rounded-md bg-[var(--pill-bg)] px-2 py-0.5 text-xs font-bold tabular-nums text-[var(--pill-ink)]">
          {events.length}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {events.map((event) => (
          <div key={event.noticeId} className="space-y-2">
            <SundayBadge state={getSundayBadgeState(event, nowMs)} />
            <ArchiveCard event={event} />
          </div>
        ))}
      </div>
    </section>
  );
}

function WaitingCard({ nowMs }: { nowMs: number }) {
  return (
    <section className="axios-article space-y-5 rounded-2xl p-5 sm:p-7">
      <div className="space-y-2">
        <h1 className="ko-heading text-2xl font-bold tracking-[-0.03em] ui-ink sm:text-3xl">
          이번 주 썬데이 메이플 대기 중
        </h1>
        <p className="ko-wrap text-sm ui-ink-sub">
          보통 매주 금요일 오전 10시에 공식 공지가 공개됩니다.
        </p>
      </div>

      <MapleResetClockStrip nowMs={nowMs} variant="sunday-waiting" />

      <p className="text-xs ui-ink-muted">
        공지가 올라오면 바로 알려드릴게요.
      </p>
    </section>
  );
}

function DetailNavigation({
  events,
  focusNoticeId,
}: {
  events: MapleEventItem[];
  focusNoticeId: number;
}) {
  const index = events.findIndex((event) => event.noticeId === focusNoticeId);
  if (index < 0) return null;
  const previous = index > 0 ? events[index - 1] : null;
  const next = index < events.length - 1 ? events[index + 1] : null;
  if (!previous && !next) return null;

  return (
    <nav
      aria-label="이전·다음 썬데이"
      className="grid grid-cols-1 gap-2 sm:grid-cols-2"
    >
      {previous ? (
        <a
          href={`/sunday/${previous.noticeId}`}
          className="rounded-xl border border-[var(--line)] bg-[var(--bg-card)] px-4 py-3 transition-colors hover:border-[var(--accent-vivid)]"
        >
          <span className="block text-xs font-semibold text-[var(--accent)]">
            ← 이전 썬데이
          </span>
          <span className="ko-wrap mt-1 block truncate text-xs ui-ink-sub">
            {formatSundayDateTitle(previous.eventStart, previous.title)}
          </span>
        </a>
      ) : (
        <span aria-hidden="true" className="hidden sm:block" />
      )}
      {next && (
        <a
          href={`/sunday/${next.noticeId}`}
          className="rounded-xl border border-[var(--line)] bg-[var(--bg-card)] px-4 py-3 text-right transition-colors hover:border-[var(--accent-vivid)]"
        >
          <span className="block text-xs font-semibold text-[var(--accent)]">
            다음 썬데이 →
          </span>
          <span className="ko-wrap mt-1 block truncate text-xs ui-ink-sub">
            {formatSundayDateTitle(next.eventStart, next.title)}
          </span>
        </a>
      )}
    </nav>
  );
}

export function SundayHub({
  mode,
  events,
  focusNoticeId = null,
  referenceNowMs,
}: SundayHubProps) {
  const nowMs = useLiveNowMs(referenceNowMs, 60_000);
  const [archiveQuery, setArchiveQuery] = useState("");
  const [archiveQueryReady, setArchiveQueryReady] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (mode !== "index") return;
    const params = new URLSearchParams(window.location.search);
    const noticeId = Number(params.get("notice"));
    if (Number.isInteger(noticeId) && noticeId > 0) {
      // 기존 공유 링크도 상세 라우트로 이동시켜 요청한 공지를 열어줍니다.
      window.location.replace(`/sunday/${noticeId}`);
      return;
    }
    setArchiveQuery(params.get("q") ?? "");
    setArchiveQueryReady(true);
  }, [mode]);

  useEffect(() => {
    if (mode !== "index" || !archiveQueryReady) return;
    const url = new URL(window.location.href);
    if (archiveQuery) {
      url.searchParams.set("q", archiveQuery);
    } else {
      url.searchParams.delete("q");
    }
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
  }, [archiveQuery, archiveQueryReady, mode]);

  useEffect(
    () => () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    },
    [],
  );

  const partitioned = useMemo(
    () => partitionSundayEvents(events, nowMs),
    [events, nowMs],
  );

  const showShareFeedback = (message: string) => {
    setShareFeedback(message);
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setShareFeedback(null);
      feedbackTimerRef.current = null;
    }, 3_000);
  };

  const handleShare = async (
    event: MapleEventItem,
    archived: boolean,
  ) => {
    const text = buildSundayShareText(event, { archived });
    if (navigator.share) {
      try {
        await navigator.share({ text });
        return;
      } catch (error) {
        if ((error as { name?: string } | null)?.name === "AbortError") return;
      }
    }

    try {
      await navigator.clipboard.writeText(text);
      showShareFeedback("공유 문구를 복사했습니다");
    } catch {
      showShareFeedback("공유에 실패했습니다");
    }
  };

  const feedback = shareFeedback ? (
    <p
      role="status"
      aria-live="polite"
      className="rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] px-3.5 py-2.5 text-xs font-medium ui-ink-sub"
    >
      {shareFeedback}
    </p>
  ) : null;

  if (mode === "detail") {
    const target =
      events.find((event) => event.noticeId === focusNoticeId) ?? null;
    if (!target) {
      return (
        <div className="space-y-4">
          <a href="/sunday" className="text-xs font-semibold text-[var(--accent)] hover:underline">
            ← 썬데이 메이플 목록
          </a>
          <div className="rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] px-6 py-12 text-center">
            <h1 className="ko-heading text-xl font-bold ui-ink">
              썬데이 공지를 찾을 수 없습니다.
            </h1>
            <p className="mt-2 text-sm ui-ink-sub">
              주소가 잘못되었거나 더 이상 제공되지 않는 공지입니다.
            </p>
          </div>
        </div>
      );
    }

    const isArchived =
      partitioned.archived.some((event) => event.noticeId === target.noticeId) ||
      target.archivedAt !== null && target.archivedAt !== undefined;

    return (
      <div className="space-y-6 sm:space-y-8">
        <a
          href="/sunday"
          className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent)] hover:underline"
        >
          ← 썬데이 메이플 목록
        </a>
        {feedback}
        <section className="space-y-6" aria-label="썬데이 메이플 상세">
          <EventHeader
            event={target}
            nowMs={nowMs}
            archived={isArchived}
            onShare={handleShare}
          />
          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
            <EventSummarySections event={target} />
            <PosterViewer key={target.noticeId} event={target} />
          </div>
        </section>
        <DetailNavigation
          events={partitioned.all}
          focusNoticeId={target.noticeId}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6 sm:space-y-8">
      {feedback}
      {partitioned.featured ? (
        <section className="space-y-6" aria-label="이번 주 썬데이">
          <EventHeader
            event={partitioned.featured}
            nowMs={nowMs}
            archived={false}
            onShare={handleShare}
          />
          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
            <EventSummarySections event={partitioned.featured} />
            <PosterViewer
              key={partitioned.featured.noticeId}
              event={partitioned.featured}
            />
          </div>
        </section>
      ) : (
        <WaitingCard nowMs={nowMs} />
      )}
      <OtherSundaySection events={partitioned.others} nowMs={nowMs} />
      <ArchiveSection
        archived={partitioned.archived}
        archiveQuery={archiveQuery}
        onArchiveQueryChange={setArchiveQuery}
      />
    </div>
  );
}
