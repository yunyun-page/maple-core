import {
  ArrowRight,
  CheckSquare,
  FileText,
  Search,
  Sparkles,
  Swords,
  Ticket,
  X,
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
import { lifecycleToneClass } from "@/lib/patchCycle";
import { loadPlayerProfileState } from "@/lib/playerProfile";
import {
  matchHomeHubJob,
  resolveLegacyHomeRedirect,
  searchHomeHubJobs,
  type HomeHubData,
  type HomeHubEventSummary,
  type HomeHubJobCard,
  type HomeHubJobLookupEntry,
  type HomeHubPatchItem,
} from "@/lib/homeHubData";

function formatDate(value: string): string {
  return value.slice(0, 10).replace(/-/g, ".");
}

function serverLabel(server: "live" | "test"): string {
  return server === "live" ? "본섭" : "테섭";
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
}

function HomeEventCard({ summary, info }: HomeEventCardProps) {
  const costBadge = costBadgeMeta(summary.costType);
  const hasSpecRewards = summary.specRewards.length > 0;
  const rewardChips = hasSpecRewards
    ? summary.specRewards.slice(0, 2)
    : summary.cosmeticRewards.slice(0, 1);
  const highlight =
    info.status === "exchange_only" ||
    (info.urgentDaysLeft !== null && info.urgentDaysLeft <= 3);

  return (
    <a href="/events" className="axios-article group block rounded-xl p-3.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className={
            highlight
              ? "inline-flex items-center rounded-md border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-2 py-0.5 text-[11px] font-bold tabular-nums text-[var(--badge-highlight-ink)]"
              : "inline-flex items-center rounded-md bg-[var(--pill-active-bg)] px-2 py-0.5 text-[11px] font-bold tabular-nums text-[var(--pill-active-ink)] shadow-sm"
          }
        >
          {info.deadlineLabel}
        </span>
        {costBadge && (
          <span
            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold tracking-tight ${costBadge.className}`}
          >
            {costBadge.label}
          </span>
        )}
      </div>
      <h3 className="ko-heading mt-2 line-clamp-2 text-sm font-bold leading-snug tracking-[-0.02em] ui-ink transition-colors group-hover:text-[var(--accent)]">
        {summary.title}
      </h3>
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
        <div className="mt-2 flex flex-wrap items-center gap-1">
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
      className="axios-article group flex flex-col gap-2.5 rounded-2xl p-4"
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
  const [nowMs, setNowMs] = useState(data.referenceNowMs);
  const [mainJob, setMainJob] = useState("");
  const [jobQuery, setJobQuery] = useState("");

  useEffect(() => {
    const target = resolveLegacyHomeRedirect(
      window.location.search,
      data.latestPatch?.id ?? null,
    );
    if (target) {
      window.location.replace(target);
    }
  }, [data.latestPatch?.id]);

  useEffect(() => {
    setNowMs(Date.now());
    setMainJob(loadPlayerProfileState().profile.mainJob);
  }, []);

  const latestPatch = data.latestPatch;
  const jobsBriefing = data.jobs;

  const matchedMainJob = useMemo<HomeHubJobLookupEntry | null>(() => {
    if (!mainJob.trim()) return null;
    return matchHomeHubJob(data.jobLookup, mainJob);
  }, [data.jobLookup, mainJob]);

  const jobResults = useMemo(
    () =>
      jobQuery.trim() ? searchHomeHubJobs(data.jobLookup, jobQuery, 6) : [],
    [data.jobLookup, jobQuery],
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
      .slice(0, 5);
  }, [annotatedEvents, nowMs]);

  return (
    <div className="space-y-6 sm:space-y-8">
      <section aria-label="오늘의 브리핑" className="space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--pill-bg)] px-2.5 py-1 text-[11px] font-bold tracking-tight text-[var(--pill-ink)]">
            메이플 코어 · 오늘의 브리핑
          </span>
          {latestPatch && (
            <>
              <span className="inline-flex items-center rounded-md border border-[var(--line)] bg-[var(--bg-card)] px-2 py-1 text-[11px] font-bold tabular-nums ui-ink">
                v{latestPatch.version} {serverLabel(latestPatch.server)}
              </span>
              <span
                className={`inline-flex items-center rounded-md border border-[var(--line)] bg-[var(--bg-card)] px-2 py-1 text-[11px] font-bold ${lifecycleToneClass(latestPatch.lifecycle.status)}`}
              >
                {latestPatch.lifecycle.badgeLabel}
              </span>
              <span className="text-[11px] tabular-nums ui-ink-muted">
                {latestPatch.lifecycle.periodLabel}
              </span>
            </>
          )}
        </div>

        <h1 className="ko-heading text-2xl sm:text-3xl font-bold tracking-[-0.02em] ui-ink">
          {latestPatch
            ? latestPatch.title
            : "메이플스토리 패치·직업·이벤트 한눈에"}
        </h1>

        {data.activeTestPatch && (
          <a
            href={`/patches/${data.activeTestPatch.id}`}
            className="inline-flex items-center gap-1 rounded-full border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-3 py-1 text-xs font-bold text-[var(--badge-highlight-ink)] transition-colors hover:border-[var(--accent-vivid)]"
          >
            테섭 v{data.activeTestPatch.version} 진행 중
            <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
          </a>
        )}

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {latestPatch && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg-card)] px-3 py-1.5">
              <span className="ui-ink-muted">패치 항목</span>
              <strong className="tabular-nums ui-ink">
                {latestPatch.itemCount}
              </strong>
            </span>
          )}
          {jobsBriefing && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg-card)] px-3 py-1.5">
              <span className="ui-ink-muted">변경 직업</span>
              <strong className="tabular-nums ui-ink">
                {jobsBriefing.changedJobCount}
              </strong>
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg-card)] px-3 py-1.5">
            <span className="ui-ink-muted">진행 이벤트</span>
            <strong className="tabular-nums ui-ink">
              {data.events.activeCount}
            </strong>
          </span>
          {data.events.urgentCount > 0 && (
            <span className="inline-flex items-center rounded-lg border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-3 py-1.5 font-bold tabular-nums text-[var(--badge-highlight-ink)]">
              마감 임박 {data.events.urgentCount}건
            </span>
          )}
        </div>
      </section>

      <section
        aria-label="내 직업 및 빠른 검색"
        className="axios-article rounded-2xl p-4 sm:p-5"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          {matchedMainJob ? (
            <div className="flex min-w-0 items-start gap-3">
              <HomeJobAvatar
                name={matchedMainJob.name}
                avatarUrl={matchedMainJob.avatarUrl}
              />
              <div className="min-w-0 space-y-1.5">
                <a
                  href={`/jobs/${matchedMainJob.slug}`}
                  className="ko-heading block truncate text-sm font-bold ui-ink transition-colors hover:text-[var(--accent)]"
                >
                  내 직업 · {matchedMainJob.name}
                </a>
                <p className="truncate text-xs ui-ink-sub">
                  {matchedMainJob.branch} · {matchedMainJob.mainStat}
                </p>
                {matchedMainJob.totalCount > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {matchedMainJob.numericCount > 0 && (
                      <span className="story-badge-num">
                        수치 {matchedMainJob.numericCount}
                      </span>
                    )}
                    {matchedMainJob.functionalCount > 0 && (
                      <span className="inline-flex items-center rounded-md border border-[var(--line)] bg-[var(--bg-inset-soft)] px-2 py-0.5 text-xs font-bold tabular-nums text-[var(--tone-positive)]">
                        기능 {matchedMainJob.functionalCount}
                      </span>
                    )}
                    {matchedMainJob.bugfixCount > 0 && (
                      <span className="inline-flex items-center rounded-md border border-[var(--chip-border)] bg-[var(--bg-canvas)] px-2 py-0.5 text-xs font-semibold tabular-nums ui-ink-sub">
                        수정 {matchedMainJob.bugfixCount}
                      </span>
                    )}
                    {matchedMainJob.skillNames.slice(0, 2).map((skillName) => (
                      <span
                        key={skillName}
                        className="inline-flex max-w-full items-center truncate rounded-md bg-[var(--pill-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--pill-ink)]"
                      >
                        {skillName}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] ui-ink-muted">
                    최신 밸런스 패치 변경 없음
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-3 pt-0.5 text-xs font-bold">
                  <a
                    href={`/jobs/${matchedMainJob.slug}`}
                    className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
                  >
                    직업 상세
                    <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                  </a>
                  <a
                    href={`/patches?q=${encodeURIComponent(matchedMainJob.name)}`}
                    className="inline-flex items-center gap-1 ui-ink-sub transition-colors hover:ui-ink"
                  >
                    패치 검색
                    <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs ui-ink-sub">
              프로필에 등록된 주 직업이 없으면 아래 빠른 검색으로 48직업을
              찾아보세요.
            </p>
          )}

          <div className="w-full lg:max-w-sm">
            <div className="relative">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
              />
              <input
                type="search"
                value={jobQuery}
                onChange={(event) => setJobQuery(event.target.value)}
                placeholder="48직업 바로 찾기 (예: 아델, 비숍, 메르)..."
                aria-label="직업 빠른 검색"
                className="h-9 w-full rounded-lg border border-[var(--border-control)] bg-[var(--bg-surface)] pl-9 pr-9 text-sm ui-ink outline-none placeholder:text-[var(--ink-muted)] transition-colors focus:border-[var(--accent)] focus:shadow-[0_0_0_2px_var(--accent-glow)] [&::-webkit-search-cancel-button]:hidden"
              />
              {jobQuery && (
                <button
                  type="button"
                  aria-label="검색어 지우기"
                  onClick={() => setJobQuery("")}
                  className="absolute right-1.5 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-[var(--ink-muted)] transition-colors hover:bg-[var(--pill-bg)] hover:text-[var(--ink-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            {jobQuery.trim() && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {jobResults.length > 0 ? (
                  jobResults.map((job) => (
                    <a
                      key={job.slug}
                      href={`/jobs/${job.slug}`}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--chip-border)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-medium ui-ink-sub transition-colors hover:border-[var(--accent-vivid)] hover:ui-ink"
                    >
                      <span>{job.name}</span>
                      <span className="text-[11px] ui-ink-muted">
                        {job.branch}
                      </span>
                      {job.totalCount > 0 && (
                        <span className="rounded-full bg-[var(--bg-inset)] px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-[var(--tone-warning)]">
                          변경 {job.totalCount}
                        </span>
                      )}
                    </a>
                  ))
                ) : (
                  <p className="text-xs ui-ink-muted">
                    일치하는 직업이 없습니다.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section
          aria-labelledby="home-patch-heading"
          className="lg:col-span-7 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5 ui-divider">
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
              {latestPatch && (
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg-card)] px-2.5 py-1 text-[11px] font-semibold tabular-nums ui-ink-sub">
                  v{latestPatch.version} {serverLabel(latestPatch.server)} ·{" "}
                  {formatDate(latestPatch.publishedAt)}
                </span>
              )}
              <a
                href="/patches"
                className="inline-flex items-center gap-1 text-xs font-bold text-[var(--accent)] hover:underline"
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
          className="lg:col-span-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5 ui-divider">
            <h2
              id="home-events-heading"
              className="ko-heading inline-flex flex-wrap items-center gap-2 text-lg font-bold tracking-[-0.02em] ui-ink"
            >
              <Ticket
                aria-hidden="true"
                className="h-4.5 w-4.5 text-[var(--accent)]"
              />
              지금 챙길 이벤트
              <span className="rounded-md bg-[var(--pill-bg)] px-2 py-0.5 text-xs font-bold tabular-nums text-[var(--pill-ink)]">
                {data.events.activeCount}
              </span>
              {data.events.urgentCount > 0 && (
                <span className="rounded-md border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-2 py-0.5 text-[11px] font-bold tabular-nums text-[var(--badge-highlight-ink)]">
                  마감 임박 {data.events.urgentCount}건
                </span>
              )}
            </h2>
            <a
              href="/events"
              className="inline-flex items-center gap-1 text-xs font-bold text-[var(--accent)] hover:underline"
            >
              이벤트 전체 보기
              <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
            </a>
          </div>

          {visibleEvents.length > 0 ? (
            <div className="space-y-2.5">
              {visibleEvents.map(({ summary, info }) => (
                <HomeEventCard
                  key={summary.key}
                  summary={summary}
                  info={info}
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
              직업별 밸런스
            </h2>
            {jobsBriefing && (
              <span className="inline-flex items-center rounded-md bg-[var(--pill-bg)] px-2 py-0.5 text-[11px] font-bold tabular-nums text-[var(--pill-ink)]">
                v{jobsBriefing.version} {serverLabel(jobsBriefing.server)} ·{" "}
                {jobsBriefing.changedJobCount}개 직업 변경
              </span>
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
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {jobsBriefing.topChangedJobs.map((job) => (
                <HomeJobBalanceCard key={job.slug} job={job} />
              ))}
            </div>

            {jobsBriefing.commonChangeCount > 0 && (
              <a
                href="/jobs"
                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] px-4 py-3 text-xs font-semibold ui-ink-sub transition-colors hover:border-[var(--accent-vivid)] hover:ui-ink"
              >
                <span>
                  공통 스킬 변경 {jobsBriefing.commonChangeCount}건 함께 보기
                </span>
                <ArrowRight
                  aria-hidden="true"
                  className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                />
              </a>
            )}
          </>
        ) : (
          <div className="rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] px-5 py-7 text-center text-xs ui-ink-sub">
            집계된 직업 밸런스 데이터가 없습니다.
          </div>
        )}
      </section>
    </div>
  );
}
