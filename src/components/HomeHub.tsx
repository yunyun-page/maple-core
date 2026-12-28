import {
  ArrowRight,
  CheckSquare,
  FileText,
  Sparkles,
  Swords,
  Ticket,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  computeEventStatusAndDday,
  sortEventsByUrgency,
  type EventStatusInfo,
} from "@/lib/eventUtils";
import type { MapleEventCostType, MapleEventItem } from "@/lib/eventSchema";
import { getJobInitials } from "@/lib/jobHubFilter";
import {
  CATEGORY_LABEL,
  IMPACT_LABEL,
  PERSONA_GROUP_LABEL,
  revisionKindLabel,
  revisionToneClass,
} from "@/lib/labels";
import { findSundayMapleEvent } from "@/lib/mapleClock";
import {
  resolveLegacyHomeRedirect,
  type HomeHubData,
  type HomeHubEventSummary,
  type HomeHubJobCard,
  type HomeHubPatchItem,
} from "@/lib/homeHubData";
import {
  EventTimelineGauge,
  LiveBeaconDot,
  MapleResetClockStrip,
  useLiveNowMs,
} from "./TimeGauges";

function formatDate(value: string): string {
  return value.slice(0, 10).replace(/-/g, ".");
}

/**
 * computeEventStatusAndDday/sortEventsByUrgency는 eventEnd·exchangeEnd만 읽습니다.
 * MapleEventItem이 요구하는 나머지 필드는 렌더링에 사용되지 않는 플레이스홀더로 채웁니다.
 */
function toStatusEvent(summary: HomeHubEventSummary): MapleEventItem {
  return {
    noticeId: summary.noticeId,
    title: summary.title,
    url: summary.url,
    publishedAt: "",
    eventStart: summary.eventStart,
    eventEnd: summary.eventEnd,
    exchangeEnd: summary.exchangeEnd,
    exchangeEvidence: null,
    summaryLines: [],
    requirements: [],
    updatedAt: "",
  };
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

interface HomeJobAvatarProps {
  name: string;
  avatarUrl: string;
}

function HomeJobAvatar({ name, avatarUrl }: HomeJobAvatarProps) {
  const [failed, setFailed] = useState(false);

  if (!avatarUrl || failed) {
    return (
      <span
        aria-hidden="true"
        data-avatar-fallback="true"
        className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--line)] bg-[var(--bg-inset)] text-xs font-bold tracking-tight text-[var(--accent)]"
      >
        {getJobInitials(name)}
      </span>
    );
  }

  return (
    <img
      src={avatarUrl}
      alt=""
      width={40}
      height={40}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className="h-10 w-10 shrink-0 rounded-xl border border-[var(--line)] bg-[var(--bg-inset)] object-cover"
    />
  );
}

interface HomePatchItemCardProps {
  patchId: string;
  item: HomeHubPatchItem;
}

function HomePatchItemCard({ patchId, item }: HomePatchItemCardProps) {
  const topImpact = item.topImpact ?? null;
  const impactMeta = topImpact ? IMPACT_LABEL[topImpact.impact] : null;
  const impactWho = topImpact
    ? topImpact.group === "job_specific" && topImpact.job
      ? topImpact.job
      : PERSONA_GROUP_LABEL[topImpact.group]
    : null;

  return (
    <a
      href={`/patches/${patchId}?item=${encodeURIComponent(item.id)}`}
      className="axios-article group flex flex-col gap-2 rounded-xl p-3.5"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {item.categories.slice(0, 2).map((cat) => (
          <span
            key={cat}
            className="inline-flex items-center rounded bg-[var(--pill-bg)] px-1.5 py-0.5 text-[11px] font-bold tracking-[-0.01em] text-[var(--pill-ink)]"
          >
            {CATEGORY_LABEL[cat]}
          </span>
        ))}
        {impactMeta && topImpact && impactWho && (
          <span
            className={`inline-flex min-w-0 items-center rounded bg-[var(--pill-bg)] px-1.5 py-0.5 text-[11px] font-semibold ${impactMeta.toneClass}`}
          >
            <span className="truncate">
              [{impactMeta.label}] {impactWho}
            </span>
          </span>
        )}
        {item.revision && (
          <span
            className={`text-[11px] font-bold tabular-nums ${revisionToneClass(item.revision.kind)}`}
          >
            {revisionKindLabel(item.revision.kind)}
          </span>
        )}
      </div>
      <h3 className="ko-heading line-clamp-2 text-sm font-bold leading-snug tracking-[-0.02em] ui-ink transition-colors group-hover:text-[var(--accent)]">
        {item.title}
      </h3>
      <p className="ko-wrap line-clamp-2 text-xs leading-relaxed ui-ink-sub">
        {item.summary}
      </p>
    </a>
  );
}

interface HomeEventCardProps {
  summary: HomeHubEventSummary;
  info: EventStatusInfo;
  nowMs: number;
}

function HomeEventCard({ summary, info, nowMs }: HomeEventCardProps) {
  const costBadge = costBadgeMeta(summary.costType);
  const hasSpecRewards = summary.specRewards.length > 0;
  const rewardChips = hasSpecRewards
    ? summary.specRewards.slice(0, 2)
    : summary.cosmeticRewards.slice(0, 1);
  const highlight =
    info.status === "exchange_only" ||
    (info.urgentDaysLeft !== null && info.urgentDaysLeft <= 3);
  const isSundayMaple = /썬데이|일요일|sunday/i.test(summary.title);

  return (
    <a
      href={isSundayMaple ? `/sunday/${summary.noticeId}` : "/events"}
      className="axios-article group block rounded-xl p-3"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className={
            highlight
              ? "inline-flex items-center rounded-md border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-2 py-0.5 text-[11px] font-bold tabular-nums text-[var(--badge-highlight-ink)]"
              : "inline-flex items-center rounded-md bg-[var(--pill-active-bg)] px-2 py-0.5 text-[11px] font-bold tabular-nums text-[var(--pill-active-ink)] shadow-sm"
          }
        >
          {highlight && <LiveBeaconDot tone="urgent" className="mr-1" />}
          {info.deadlineLabel}
        </span>
        {isSundayMaple && (
          <span className="inline-flex items-center rounded-md border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--badge-highlight-ink)]">
            썬데이 메이플
          </span>
        )}
        {costBadge && (
          <span
            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold tracking-tight ${costBadge.className}`}
          >
            {costBadge.label}
          </span>
        )}
      </div>
      <h3 className="ko-heading mt-1.5 line-clamp-2 text-sm font-bold leading-snug tracking-[-0.02em] ui-ink transition-colors group-hover:text-[var(--accent)]">
        {summary.title}
      </h3>
      <EventTimelineGauge event={summary} nowMs={nowMs} compact className="mt-1.5" />
      {summary.primaryTask && (
        <p className="mt-1.5 flex items-start gap-1.5 text-xs ui-ink-sub">
          <CheckSquare
            aria-hidden="true"
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
          />
          <span className="ko-wrap line-clamp-1">
            <span className="font-semibold ui-ink-muted">할 일</span> ·{" "}
            {summary.primaryTask}
          </span>
        </p>
      )}
      {rewardChips.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          <span className="inline-flex items-center gap-0.5 rounded bg-[var(--pill-bg)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--pill-ink)]">
            {hasSpecRewards ? (
              <>
                <Zap aria-hidden="true" className="h-2.5 w-2.5" />
                스펙업
              </>
            ) : (
              <>
                <Sparkles aria-hidden="true" className="h-2.5 w-2.5" />
                코디
              </>
            )}
          </span>
          {rewardChips.map((reward, idx) => (
            <span
              key={idx}
              className="ko-wrap inline-flex max-w-full items-center rounded-md border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-2 py-0.5 text-[11px] font-semibold ui-ink"
            >
              {reward}
            </span>
          ))}
        </div>
      )}
    </a>
  );
}

interface HomeJobBalanceCardProps {
  job: HomeHubJobCard;
}

function HomeJobBalanceCard({ job }: HomeJobBalanceCardProps) {
  return (
    <a
      href={`/jobs/${job.slug}`}
      className="axios-article group flex h-full flex-col gap-2.5 rounded-2xl p-4"
    >
      <div className="flex items-start gap-3">
        <HomeJobAvatar name={job.name} avatarUrl={job.avatarUrl} />
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="ko-heading truncate text-sm font-bold tracking-[-0.02em] ui-ink transition-colors group-hover:text-[var(--accent)]">
              {job.name}
            </h3>
            <ArrowRight
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-[var(--ink-muted)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--accent)]"
            />
          </div>
          <p className="truncate text-xs ui-ink-sub">
            {job.branch} · {job.mainStat}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {job.numericCount > 0 && (
          <span className="story-badge-num">수치 {job.numericCount}</span>
        )}
        {(job.numericUpCount ?? 0) > 0 && (
          <span className="inline-flex items-center rounded-md border border-[var(--line)] bg-[var(--bg-inset-soft)] px-2 py-0.5 text-xs font-bold tabular-nums text-[var(--tone-positive)]">
            ▲ {job.numericUpCount}
          </span>
        )}
        {(job.numericDownCount ?? 0) > 0 && (
          <span className="inline-flex items-center rounded-md border border-[var(--line)] bg-[var(--bg-inset-soft)] px-2 py-0.5 text-xs font-bold tabular-nums text-[var(--tone-negative)]">
            ▼ {job.numericDownCount}
          </span>
        )}
        {job.functionalCount > 0 && (
          <span className="inline-flex items-center rounded-md border border-[var(--line)] bg-[var(--bg-inset-soft)] px-2 py-0.5 text-xs font-bold tabular-nums text-[var(--tone-positive)]">
            기능 {job.functionalCount}
          </span>
        )}
        {job.bugfixCount > 0 && (
          <span className="inline-flex items-center rounded-md border border-[var(--chip-border)] bg-[var(--bg-canvas)] px-2 py-0.5 text-xs font-semibold tabular-nums ui-ink-sub">
            수정 {job.bugfixCount}
          </span>
        )}
      </div>

      {job.skillNames.length > 0 && (
        <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t pt-2.5 ui-divider">
          {job.skillNames.slice(0, 2).map((skillName) => (
            <span
              key={skillName}
              className="inline-flex max-w-full items-center truncate rounded-md bg-[var(--pill-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--pill-ink)]"
            >
              {skillName}
            </span>
          ))}
        </div>
      )}
    </a>
  );
}

export function HomeHub({ data }: { data: HomeHubData }) {
  const nowMs = useLiveNowMs(data.referenceNowMs, 60_000);

  useEffect(() => {
    const target = resolveLegacyHomeRedirect(
      window.location.search,
      data.latestPatch?.id ?? null,
    );
    if (target) {
      window.location.replace(target);
    }
  }, [data.latestPatch?.id]);

  const latestPatch = data.latestPatch;
  const jobsBriefing = data.jobs;

  const sundayEvent = useMemo(
    () => findSundayMapleEvent(data.events.items, nowMs),
    [data.events.items, nowMs],
  );

  const annotatedEvents = useMemo(
    () =>
      data.events.items.map((summary) => {
        const event = toStatusEvent(summary);
        return {
          summary,
          event,
          info: computeEventStatusAndDday(event, nowMs),
        };
      }),
    [data.events.items, nowMs],
  );

  const visibleEvents = useMemo(() => {
    const active = annotatedEvents.filter(
      ({ info }) => info.status !== "ended",
    );
    if (active.length === 0) return [];
    // sortEventsByUrgency는 입력 객체 참조를 그대로 반환하므로 참조로 순서를 복원합니다.
    const order = new Map<MapleEventItem, number>();
    sortEventsByUrgency(
      active.map(({ event }) => event),
      nowMs,
    ).forEach((event, index) => order.set(event, index));
    return [...active]
      .sort(
        (a, b) => (order.get(a.event) ?? 0) - (order.get(b.event) ?? 0),
      )
      .slice(0, 3);
  }, [annotatedEvents, nowMs]);

  return (
    <div className="space-y-5 sm:space-y-6">
      <section aria-label="오늘의 브리핑" className="space-y-3">
        {(latestPatch || data.activeTestPatch) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {latestPatch && (
              <span className="text-[11px] tabular-nums ui-ink-muted">
                {latestPatch.lifecycle.periodLabel}
              </span>
            )}
            {data.activeTestPatch && (
              <a
                href={`/patches/${data.activeTestPatch.id}`}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-3 py-1 text-xs font-bold text-[var(--badge-highlight-ink)] transition-colors hover:border-[var(--accent-vivid)]"
              >
                테섭 v{data.activeTestPatch.version} 진행 중
                <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        )}

        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-end lg:justify-between lg:gap-4">
          <h1 className="ko-heading min-w-0 text-2xl sm:text-3xl font-bold tracking-[-0.02em] ui-ink">
            {latestPatch
              ? latestPatch.title
              : "메이플스토리 패치·직업·이벤트 한눈에"}
          </h1>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5 text-xs">
            {latestPatch && (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg-card)] px-2.5 py-1">
                <span className="ui-ink-muted">패치 항목</span>
                <strong className="tabular-nums ui-ink">
                  {latestPatch.itemCount}
                </strong>
              </span>
            )}
            {jobsBriefing && (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg-card)] px-2.5 py-1">
                <span className="ui-ink-muted">변경 직업</span>
                <strong className="tabular-nums ui-ink">
                  {jobsBriefing.changedJobCount}
                </strong>
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg-card)] px-2.5 py-1">
              <span className="ui-ink-muted">진행 이벤트</span>
              <strong className="tabular-nums ui-ink">
                {data.events.activeCount}
              </strong>
            </span>
            {data.events.urgentCount > 0 && (
              <span className="inline-flex items-center rounded-lg border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-2.5 py-1 font-bold tabular-nums text-[var(--badge-highlight-ink)]">
                마감 임박 {data.events.urgentCount}건
              </span>
            )}
          </div>
        </div>

        <MapleResetClockStrip
          nowMs={nowMs}
          sundayEvent={sundayEvent}
          variant="home"
        />
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section
          aria-labelledby="home-patch-heading"
          className="lg:col-span-6 space-y-3.5"
        >
          <div className="flex min-h-[2.25rem] flex-wrap items-center justify-between gap-2 border-b pb-2.5 ui-divider lg:flex-nowrap">
            <h2
              id="home-patch-heading"
              className="ko-heading inline-flex items-center gap-2 text-lg font-bold tracking-[-0.02em] ui-ink"
            >
              <FileText
                aria-hidden="true"
                className="h-4.5 w-4.5 text-[var(--accent)]"
              />
              최신 패치 핵심
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href="/patches"
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-bold text-[var(--accent)] hover:underline"
              >
                전체 패치 보기
                <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>

          {latestPatch ? (
            <>
              <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] p-4">
                <ul className="space-y-1.5 text-sm leading-relaxed ui-ink-sub">
                  {latestPatch.tldr.map((line, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span
                        aria-hidden="true"
                        className="mt-[0.55em] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-vivid)]"
                      />
                      <span className="ko-wrap min-w-0">{line}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {latestPatch.topItems.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {latestPatch.topItems.map((item) => (
                    <HomePatchItemCard
                      key={item.id}
                      patchId={latestPatch.id}
                      item={item}
                    />
                  ))}
                </div>
              )}

              {latestPatch.minorEntries.length > 0 && (
                <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-card)] p-4 space-y-2">
                  <p className="text-xs font-bold ui-ink">
                    마이너 패치 {latestPatch.minorUpdateCount}건
                  </p>
                  <ul className="space-y-1.5">
                    {latestPatch.minorEntries.map((entry) => (
                      <li key={entry.id}>
                        <a
                          href={`/patches/${latestPatch.id}`}
                          className="group/item flex flex-wrap items-baseline gap-x-2 gap-y-0.5"
                        >
                          <span className="text-xs font-semibold ui-ink transition-colors group-hover/item:text-[var(--accent)]">
                            {entry.title}
                          </span>
                          <span className="text-[11px] tabular-nums ui-ink-muted">
                            {formatDate(entry.publishedAt)}
                            {entry.highlightText
                              ? ` · ${entry.highlightText}`
                              : ""}
                          </span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : (
            <div className="rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] px-5 py-7 text-center text-xs ui-ink-sub">
              아직 등록된 패치가 없습니다. 패치가 수집되면 이곳에 핵심 요약이
              표시됩니다.
            </div>
          )}
        </section>

        <section
          aria-labelledby="home-events-heading"
          className="lg:col-span-6 space-y-3.5"
        >
          <div className="flex min-h-[2.25rem] flex-wrap items-center justify-between gap-2 border-b pb-2.5 ui-divider lg:flex-nowrap">
            <h2
              id="home-events-heading"
              className="ko-heading inline-flex flex-wrap items-center gap-2 whitespace-nowrap text-lg font-bold tracking-[-0.02em] ui-ink"
            >
              <Ticket
                aria-hidden="true"
                className="h-4.5 w-4.5 text-[var(--accent)]"
              />
              지금 챙길 이벤트
              <span className="shrink-0 rounded-md bg-[var(--pill-bg)] px-2 py-0.5 text-xs font-bold tabular-nums text-[var(--pill-ink)]">
                {data.events.activeCount}
              </span>
              {data.events.urgentCount > 0 && (
                <span className="shrink-0 rounded-md border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-2 py-0.5 text-[11px] font-bold tabular-nums text-[var(--badge-highlight-ink)]">
                  마감 임박 {data.events.urgentCount}건
                </span>
              )}
            </h2>
            <a
              href="/events"
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-bold text-[var(--accent)] hover:underline"
            >
              이벤트 전체 보기
              <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
            </a>
          </div>

          {visibleEvents.length > 0 ? (
            <div className="space-y-2">
              {visibleEvents.map(({ summary, info }) => (
                <HomeEventCard
                  key={summary.key}
                  summary={summary}
                  info={info}
                  nowMs={nowMs}
                />
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] px-5 py-7 text-center text-xs ui-ink-sub">
              현재 진행 중인 이벤트가 없습니다.
            </div>
          )}
        </section>
      </div>

      <section aria-labelledby="home-jobs-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5 ui-divider">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              id="home-jobs-heading"
              className="ko-heading inline-flex items-center gap-2 text-lg font-bold tracking-[-0.02em] ui-ink"
            >
              <Swords
                aria-hidden="true"
                className="h-4.5 w-4.5 text-[var(--accent)]"
              />
              직업 위키
            </h2>
            {jobsBriefing && (
              <span className="inline-flex items-center rounded-md bg-[var(--pill-bg)] px-2 py-0.5 text-[11px] font-bold tabular-nums text-[var(--pill-ink)]">
                {jobsBriefing.changedJobCount}개 직업 변경
              </span>
            )}
            {jobsBriefing && jobsBriefing.commonChangeCount > 0 && (
              <a
                href="/jobs"
                className="inline-flex items-center gap-1 rounded-md border border-[var(--line)] bg-[var(--bg-card)] px-2 py-0.5 text-[11px] font-semibold ui-ink-sub transition-colors hover:border-[var(--accent-vivid)] hover:ui-ink"
              >
                공통 스킬 변경 {jobsBriefing.commonChangeCount}건
                <ArrowRight aria-hidden="true" className="h-3 w-3 text-[var(--accent)]" />
              </a>
            )}
          </div>
          <a
            href="/jobs"
            className="inline-flex items-center gap-1 text-xs font-bold text-[var(--accent)] hover:underline"
          >
            48직업 전체 보기
            <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
          </a>
        </div>

        {jobsBriefing ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {jobsBriefing.topChangedJobs.map((job) => (
              <HomeJobBalanceCard key={job.slug} job={job} />
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] px-5 py-7 text-center text-xs ui-ink-sub">
            집계된 직업 밸런스 데이터가 없습니다.
          </div>
        )}
      </section>

    </div>
  );
}
