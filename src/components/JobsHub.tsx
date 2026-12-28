import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Layers,
  MessageSquareText,
  Search,
  Sparkles,
  Swords,
  Wrench,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  ALL_FILTER_VALUE,
  extractBranchOptions,
  extractRoleOptions,
  filterJobsForHub,
  formatNumericDiffBadge,
  getJobInitials,
  partitionJobsByPatchChange,
  type PartitionedPatchJob,
} from "@/lib/jobHubFilter";
import type {
  JobMeta,
  JobsHubData,
  NumericDiffToken,
} from "@/lib/jobViewTypes";

interface JobsHubProps {
  data: JobsHubData;
}

function formatDate(value: string): string {
  return value.slice(0, 10).replace(/-/g, ".");
}

function serverLabel(server: "live" | "test"): string {
  return server === "live" ? "본섭" : "테섭";
}

function diffDirectionClass(direction: NumericDiffToken["direction"]): string {
  if (direction === "up") {
    return "border-[var(--line)] bg-[var(--bg-inset-soft)] text-[var(--tone-positive)]";
  }
  if (direction === "down") {
    return "border-[var(--line)] bg-[var(--bg-inset-soft)] text-[var(--tone-negative)]";
  }
  return "border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] text-[var(--badge-highlight-ink)]";
}

interface JobAvatarProps {
  job: JobMeta;
}

function JobAvatar({ job }: JobAvatarProps) {
  const [failed, setFailed] = useState(false);

  if (!job.avatarUrl || failed) {
    return (
      <span
        aria-hidden="true"
        data-avatar-fallback="true"
        className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[var(--line)] bg-[var(--bg-inset)] text-sm font-bold tracking-tight text-[var(--accent)]"
      >
        {getJobInitials(job.name)}
      </span>
    );
  }

  return (
    <img
      src={job.avatarUrl}
      alt=""
      width={48}
      height={48}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className="h-12 w-12 shrink-0 rounded-xl border border-[var(--line)] bg-[var(--bg-inset)] object-cover"
    />
  );
}

interface ChangedJobCardProps {
  entry: PartitionedPatchJob;
  minorCount: number;
}

function ChangedJobCard({ entry, minorCount }: ChangedJobCardProps) {
  const { job, row } = entry;
  const visibleSkills = row.skillNames.slice(0, 3);
  const extraSkillCount = Math.max(0, row.skillNames.length - visibleSkills.length);

  return (
    <a
      href={`/jobs/${job.slug}`}
      className="axios-article group flex flex-col gap-3.5 rounded-2xl p-4 sm:p-5 text-left"
    >
      <div className="flex items-start gap-3.5">
        <JobAvatar job={job} />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="ko-heading truncate text-[1.0625rem] font-bold tracking-[-0.02em] ui-ink transition-colors group-hover:text-[var(--accent)]">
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
        {row.numericCount > 0 && (
          <span className="story-badge-num">수치 {row.numericCount}</span>
        )}
        {row.functionalCount > 0 && (
          <span className="inline-flex items-center rounded-md border border-[var(--line)] bg-[var(--bg-inset-soft)] px-2 py-0.5 text-xs font-bold tabular-nums text-[var(--tone-positive)]">
            기능 {row.functionalCount}
          </span>
        )}
        {row.bugfixCount > 0 && (
          <span className="inline-flex items-center rounded-md border border-[var(--chip-border)] bg-[var(--bg-canvas)] px-2 py-0.5 text-xs font-semibold tabular-nums ui-ink-sub">
            오류 {row.bugfixCount}
          </span>
        )}
        {minorCount > 0 && (
          <span className="inline-flex items-center rounded-md border border-[var(--line)] bg-[var(--bg-inset-soft)] px-2 py-0.5 text-xs font-semibold tabular-nums text-[var(--tone-warning)]">
            마이너 {minorCount}
          </span>
        )}
      </div>

      {visibleSkills.length > 0 && (
        <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t pt-3 ui-divider">
          {visibleSkills.map((skillName) => (
            <span
              key={`${job.slug}-${skillName}`}
              className="inline-flex max-w-full items-center truncate rounded-md bg-[var(--pill-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--pill-ink)]"
            >
              {skillName}
            </span>
          ))}
          {extraSkillCount > 0 && (
            <span className="text-[11px] font-semibold tabular-nums ui-ink-muted">
              +{extraSkillCount}
            </span>
          )}
        </div>
      )}
    </a>
  );
}

export function JobsHub({ data }: JobsHubProps) {
  const [selectedPatchId, setSelectedPatchId] = useState<string | null>(
    () => data.latestPatchId ?? data.patches[0]?.patchId ?? null,
  );
  const [query, setQuery] = useState("");
  const [branch, setBranch] = useState<string>(ALL_FILTER_VALUE);
  const [role, setRole] = useState<string>(ALL_FILTER_VALUE);
  const [commonExpanded, setCommonExpanded] = useState(false);

  const activePatch = useMemo(() => {
    if (!selectedPatchId) return data.patches[0] ?? null;
    return (
      data.patches.find((patch) => patch.patchId === selectedPatchId) ??
      data.patches[0] ??
      null
    );
  }, [data.patches, selectedPatchId]);

  const branchOptions = useMemo(
    () => extractBranchOptions(data.jobs),
    [data.jobs],
  );
  const roleOptions = useMemo(() => extractRoleOptions(data.jobs), [data.jobs]);

  const filteredJobs = useMemo(
    () =>
      filterJobsForHub({
        jobs: data.jobs,
        query,
        branch,
        role,
      }),
    [data.jobs, query, branch, role],
  );

  const { numericChanged, otherChanged, unchanged } = useMemo(
    () => partitionJobsByPatchChange(filteredJobs, activePatch),
    [filteredJobs, activePatch],
  );

  const hasActiveFilters =
    query.trim().length > 0 ||
    branch !== ALL_FILTER_VALUE ||
    role !== ALL_FILTER_VALUE;

  const resetFilters = () => {
    setQuery("");
    setBranch(ALL_FILTER_VALUE);
    setRole(ALL_FILTER_VALUE);
  };

  return (
    <div className="space-y-8">
      <section className="space-y-4" aria-labelledby="jobs-hub-heading">
        <div className="inline-flex items-center gap-1.5 rounded-md bg-[var(--pill-bg)] px-2.5 py-1 text-[11px] font-bold tracking-tight text-[var(--pill-ink)]">
          <Swords aria-hidden="true" className="h-3.5 w-3.5" />
          MAPLESTORY JOB BALANCE
        </div>

        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1.5">
            <h1
              id="jobs-hub-heading"
              className="ko-heading text-2xl sm:text-3xl font-bold tracking-[-0.03em] ui-ink"
            >
              직업별 밸런스
            </h1>
            <p className="ko-wrap text-sm ui-ink-sub">
              패치별 직업 수치 변경, 기능 개선, 오류 수정 내역을 직업 단위로 빠르게 확인하세요.
            </p>
          </div>
          {activePatch && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg-card)] px-3 py-1.5">
                <span className="ui-ink-muted">수치 변경</span>
                <strong className="tabular-nums text-[var(--accent)]">
                  {activePatch.numericJobCount}
                </strong>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg-card)] px-3 py-1.5">
                <span className="ui-ink-muted">변경 직업</span>
                <strong className="tabular-nums ui-ink">
                  {activePatch.changedJobCount}
                </strong>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg-card)] px-3 py-1.5">
                <span className="ui-ink-muted">전체 직업</span>
                <strong className="tabular-nums ui-ink">{data.jobs.length}</strong>
              </span>
            </div>
          )}
        </div>

        {data.patches.length > 0 && (
          <nav
            aria-label="패치 버전 선택"
            className="flex flex-wrap items-center gap-2 pt-1"
          >
            {data.patches.map((patch) => {
              const active = activePatch?.patchId === patch.patchId;
              return (
                <button
                  key={patch.patchId}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setSelectedPatchId(patch.patchId);
                    setCommonExpanded(false);
                  }}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold tabular-nums transition-colors ${
                    active
                      ? "border-transparent bg-[var(--pill-active-bg)] text-[var(--pill-active-ink)] shadow-sm"
                      : "border-[var(--line)] bg-[var(--bg-card)] ui-ink-sub hover:border-[var(--accent-vivid)] hover:ui-ink"
                  }`}
                >
                  <span>
                    v{patch.version} {serverLabel(patch.server)}
                  </span>
                  <span
                    className={`text-[11px] ${
                      active ? "opacity-85" : "ui-ink-muted"
                    }`}
                  >
                    {formatDate(patch.publishedAt)}
                  </span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                      active
                        ? "bg-black/15 text-[var(--pill-active-ink)]"
                        : "bg-[var(--pill-bg)] text-[var(--pill-ink)]"
                    }`}
                  >
                    {patch.changedJobCount}
                  </span>
                </button>
              );
            })}
          </nav>
        )}

        <div className="rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full sm:w-72">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
              />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="직업명·약어 검색"
                aria-label="직업명·약어 검색"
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

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--bg-inset-soft)] px-3 py-1.5 text-xs font-semibold ui-ink-sub transition-colors hover:border-[var(--accent-vivid)] hover:ui-ink"
              >
                <X aria-hidden="true" className="h-3.5 w-3.5" />
                필터 초기화
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            <div
              role="group"
              aria-label="직업군 필터"
              className="flex flex-wrap items-center gap-1.5"
            >
              <span className="mr-1 text-[11px] font-bold uppercase tracking-wider ui-ink-muted">
                계열
              </span>
              <button
                type="button"
                aria-pressed={branch === ALL_FILTER_VALUE}
                onClick={() => setBranch(ALL_FILTER_VALUE)}
                className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                  branch === ALL_FILTER_VALUE
                    ? "bg-[var(--pill-active-bg)] text-[var(--pill-active-ink)]"
                    : "bg-[var(--pill-bg)] text-[var(--pill-ink)] hover:bg-[var(--pill-hover)]"
                }`}
              >
                전체
              </button>
              {branchOptions.map((option) => {
                const active = branch === option;
                return (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setBranch(option)}
                    className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                      active
                        ? "bg-[var(--pill-active-bg)] text-[var(--pill-active-ink)]"
                        : "bg-[var(--pill-bg)] text-[var(--pill-ink)] hover:bg-[var(--pill-hover)]"
                    }`}
                  >
                    {option}
                  </button>
                );
              })}
            </div>

            <div
              role="group"
              aria-label="직업 역할 필터"
              className="flex flex-wrap items-center gap-1.5"
            >
              <span className="mr-1 text-[11px] font-bold uppercase tracking-wider ui-ink-muted">
                직군
              </span>
              <button
                type="button"
                aria-pressed={role === ALL_FILTER_VALUE}
                onClick={() => setRole(ALL_FILTER_VALUE)}
                className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                  role === ALL_FILTER_VALUE
                    ? "bg-[var(--pill-active-bg)] text-[var(--pill-active-ink)]"
                    : "bg-[var(--pill-bg)] text-[var(--pill-ink)] hover:bg-[var(--pill-hover)]"
                }`}
              >
                전체
              </button>
              {roleOptions.map((option) => {
                const active = role === option;
                return (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setRole(option)}
                    className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                      active
                        ? "bg-[var(--pill-active-bg)] text-[var(--pill-active-ink)]"
                        : "bg-[var(--pill-bg)] text-[var(--pill-ink)] hover:bg-[var(--pill-hover)]"
                    }`}
                  >
                    {option}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {filteredJobs.length === 0 ? (
        <section
          aria-label="검색 결과 없음"
          className="rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] px-6 py-14 text-center space-y-3"
        >
          <Swords
            aria-hidden="true"
            className="mx-auto h-8 w-8 text-[var(--accent)] opacity-60"
          />
          <p className="text-sm font-bold ui-ink">조건에 맞는 직업이 없습니다</p>
          <p className="text-xs ui-ink-sub">
            검색어 또는 계열·직군 필터를 조정해 다시 찾아보세요.
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--pill-active-bg)] px-3.5 py-2 text-xs font-bold text-[var(--pill-active-ink)]"
            >
              필터 초기화
            </button>
          )}
        </section>
      ) : (
        <>
          <section className="space-y-6" aria-label="이번 패치 변경 직업">
            <div className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5 ui-divider">
                <h2 className="ko-heading inline-flex items-center gap-2 text-lg font-bold tracking-[-0.02em] ui-ink">
                  <Sparkles
                    aria-hidden="true"
                    className="h-4.5 w-4.5 text-[var(--accent)]"
                  />
                  <span>수치 변경 직업</span>
                  <span className="rounded-md bg-[var(--badge-highlight-bg)] px-2 py-0.5 text-xs font-bold tabular-nums text-[var(--badge-highlight-ink)]">
                    {numericChanged.length}
                  </span>
                </h2>
                {activePatch && (
                  <span className="text-xs tabular-nums ui-ink-muted">
                    v{activePatch.version} {serverLabel(activePatch.server)} 기준
                  </span>
                )}
              </div>

              {numericChanged.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
                  {numericChanged.map((entry) => (
                    <ChangedJobCard
                      key={entry.job.slug}
                      entry={entry}
                      minorCount={data.minorCountsBySlug[entry.job.slug] ?? 0}
                    />
                  ))}
                </div>
              ) : (
                <div className="rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] px-5 py-7 text-center text-xs ui-ink-sub">
                  선택한 조건에서 수치 변경이 있는 직업이 없습니다.
                </div>
              )}
            </div>

            <div className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5 ui-divider">
                <h2 className="ko-heading inline-flex items-center gap-2 text-lg font-bold tracking-[-0.02em] ui-ink">
                  <Wrench
                    aria-hidden="true"
                    className="h-4.5 w-4.5 text-[var(--accent)]"
                  />
                  <span>기능·오류 수정 직업</span>
                  <span className="rounded-md bg-[var(--pill-bg)] px-2 py-0.5 text-xs font-bold tabular-nums text-[var(--pill-ink)]">
                    {otherChanged.length}
                  </span>
                </h2>
              </div>

              {otherChanged.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
                  {otherChanged.map((entry) => (
                    <ChangedJobCard
                      key={entry.job.slug}
                      entry={entry}
                      minorCount={data.minorCountsBySlug[entry.job.slug] ?? 0}
                    />
                  ))}
                </div>
              ) : (
                <div className="rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] px-5 py-7 text-center text-xs ui-ink-sub">
                  선택한 조건에서 기능·오류 수정만 있는 직업이 없습니다.
                </div>
              )}
            </div>
          </section>

          {activePatch && (
            <section
              className="grid grid-cols-1 lg:grid-cols-2 gap-4"
              aria-label="공통 변경 사항 및 패치 피드 이동"
            >
              <div className="rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] p-5 sm:p-6 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <h2 className="ko-heading inline-flex items-center gap-2 text-base sm:text-lg font-bold tracking-[-0.02em] ui-ink">
                      <Layers
                        aria-hidden="true"
                        className="h-4.5 w-4.5 text-[var(--accent)]"
                      />
                      <span>공통 변경 사항</span>
                      <span className="rounded-md bg-[var(--pill-bg)] px-2 py-0.5 text-xs font-bold tabular-nums text-[var(--pill-ink)]">
                        {activePatch.commonChanges.length}
                      </span>
                    </h2>
                    <p className="ko-wrap text-xs ui-ink-sub">
                      전 직업 공통 스킬, 6차 공용 코어 및 시스템 변경 항목을 펼쳐 확인합니다.
                    </p>
                  </div>
                  {activePatch.commonChanges.length > 0 && (
                    <button
                      type="button"
                      aria-expanded={commonExpanded}
                      onClick={() => setCommonExpanded((prev) => !prev)}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--bg-inset-soft)] px-3 py-1.5 text-xs font-bold ui-ink transition-colors hover:border-[var(--accent-vivid)] hover:text-[var(--accent)]"
                    >
                      <span>{commonExpanded ? "접기" : "펼쳐 보기"}</span>
                      {commonExpanded ? (
                        <ChevronUp aria-hidden="true" className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                </div>

                {activePatch.commonChanges.length === 0 ? (
                  <p className="rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] px-4 py-3 text-xs ui-ink-muted">
                    이번 패치에 기록된 공통 변경 사항이 없습니다.
                  </p>
                ) : commonExpanded ? (
                  <div className="space-y-3 border-t pt-4 ui-divider">
                    {activePatch.commonChanges.map((change, index) => (
                      <article
                        key={`${activePatch.patchId}-common-${index}`}
                        className="rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] p-3.5 space-y-2.5"
                      >
                        <h3 className="ko-heading text-sm font-bold ui-ink">
                          {change.title}
                        </h3>
                        <ul className="space-y-1.5 text-xs leading-relaxed ui-ink-sub">
                          {change.bullets.map((bullet, bulletIdx) => (
                            <li
                              key={`${activePatch.patchId}-common-${index}-${bulletIdx}`}
                              className="flex items-start gap-2"
                            >
                              <span
                                aria-hidden="true"
                                className="mt-[0.55em] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-vivid)]"
                              />
                              <span className="ko-wrap min-w-0 flex-1 space-x-1.5">
                                <span>{bullet.text}</span>
                                {bullet.numericDiffs.map((diff, diffIdx) => (
                                  <span
                                    key={`${activePatch.patchId}-common-${index}-${bulletIdx}-diff-${diffIdx}`}
                                    data-direction={diff.direction}
                                    className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${diffDirectionClass(diff.direction)}`}
                                  >
                                    {formatNumericDiffBadge(diff)}
                                  </span>
                                ))}
                              </span>
                            </li>
                          ))}
                        </ul>
                        {change.devComment && (
                          <details className="rounded-lg border border-[var(--line)] bg-[var(--bg-card)] px-3 py-2 text-xs">
                            <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 font-semibold text-[var(--accent)]">
                              <MessageSquareText
                                aria-hidden="true"
                                className="h-3.5 w-3.5"
                              />
                              <span>개발자 코멘트</span>
                            </summary>
                            <p className="ko-wrap mt-2 border-l-2 border-[var(--accent-vivid)] pl-2.5 leading-relaxed ui-ink-sub">
                              {change.devComment}
                            </p>
                          </details>
                        )}
                      </article>
                    ))}
                  </div>
                ) : null}
              </div>

              <a
                href={`/patches/${activePatch.patchId}`}
                className="axios-article group flex flex-col justify-between gap-4 rounded-2xl p-5 sm:p-6"
              >
                <div className="space-y-2">
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--pill-bg)] px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-[var(--pill-ink)]">
                    v{activePatch.version} · {serverLabel(activePatch.server)} ·{" "}
                    {formatDate(activePatch.publishedAt)}
                  </span>
                  <h2 className="ko-heading text-base sm:text-lg font-bold tracking-[-0.02em] ui-ink transition-colors group-hover:text-[var(--accent)]">
                    전체 패치 피드 보기
                  </h2>
                  <p className="ko-wrap text-xs sm:text-sm leading-relaxed ui-ink-sub">
                    {activePatch.title}의 콘텐츠·편의성·이벤트·오류 수정까지 전체 요약 피드에서 확인합니다.
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--accent)]">
                  <span>패치 피드로 이동</span>
                  <ArrowRight
                    aria-hidden="true"
                    className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
                  />
                </span>
              </a>
            </section>
          )}

          <section className="space-y-3.5" aria-labelledby="unchanged-jobs-heading">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5 ui-divider">
              <h2
                id="unchanged-jobs-heading"
                className="ko-heading inline-flex items-center gap-2 text-base sm:text-lg font-bold tracking-[-0.02em] ui-ink"
              >
                <span>이번 패치 언급 없는 직업</span>
                <span className="rounded-md bg-[var(--pill-bg)] px-2 py-0.5 text-xs font-bold tabular-nums text-[var(--pill-ink)]">
                  {unchanged.length}
                </span>
              </h2>
              <span className="text-xs ui-ink-muted">
                직업을 클릭하면 누적 밸런스 이력을 확인할 수 있습니다
              </span>
            </div>

            {unchanged.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                {unchanged.map((job) => {
                  const minorCount = data.minorCountsBySlug[job.slug] ?? 0;
                  return (
                    <a
                      key={job.slug}
                      href={`/jobs/${job.slug}`}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--chip-border)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-medium ui-ink-sub transition-colors hover:border-[var(--accent-vivid)] hover:ui-ink"
                    >
                      <span>{job.name}</span>
                      {minorCount > 0 && (
                        <span className="rounded-full bg-[var(--bg-inset)] px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-[var(--tone-warning)]">
                          마이너 {minorCount}
                        </span>
                      )}
                    </a>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs ui-ink-muted">
                필터 조건 내 모든 직업이 이번 패치에 포함되었습니다.
              </p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
