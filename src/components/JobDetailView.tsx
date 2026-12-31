import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ExternalLink,
  History,
  MessageSquareText,
  Sparkles,
  Wrench,
} from "lucide-react";
import {
  useMemo,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  formatNumericDiffBadge,
  getJobInitials,
  skillChangeKindLabel,
} from "@/lib/jobHubFilter";
import { JobSetupStatsSection } from "./JobSetupStatsSection";
import { JobGuideSection } from "./JobGuideSection";
import { JobSkillCatalogSection } from "./JobSkillCatalogSection";
import { SkillIcon } from "./SkillIcon";
import type { JobGuide } from "@/lib/jobGuideSchema";
import type { JobOfficialIntro } from "@/lib/jobIntroSchema";
import type { JobSkillCatalogEntry } from "@/lib/jobSkillSchema";
import type { JobSetupStats } from "@/lib/jobStatsSchema";
import type {
  JobDetailData,
  JobMeta,
  NumericDiffToken,
  SkillChangeCard,
  SkillChangeKind,
} from "@/lib/jobViewTypes";

interface JobDetailViewProps {
  data: JobDetailData;
  setupStats?: JobSetupStats | null;
  guide?: JobGuide | null;
  officialIntro?: JobOfficialIntro | null;
  skillCatalog?: JobSkillCatalogEntry | null;
}

function formatDate(value: string): string {
  return value.slice(0, 10).replace(/-/g, ".");
}

function serverLabel(server: "live" | "test"): string {
  return server === "live" ? "본섭" : "테섭";
}

function kindPillClass(kind: SkillChangeKind): string {
  if (kind === "numeric") {
    return "border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] text-[var(--badge-highlight-ink)]";
  }
  if (kind === "functional") {
    return "border-[var(--line)] bg-[var(--bg-inset-soft)] text-[var(--tone-positive)]";
  }
  return "border-[var(--chip-border)] bg-[var(--bg-canvas)] ui-ink-sub";
}

function diffBadgeClass(direction: NumericDiffToken["direction"]): string {
  if (direction === "up") {
    return "border-[var(--line)] bg-[var(--bg-inset-soft)] text-[var(--tone-positive)]";
  }
  if (direction === "down") {
    return "border-[var(--line)] bg-[var(--bg-inset-soft)] text-[var(--tone-negative)]";
  }
  return "border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] text-[var(--badge-highlight-ink)]";
}

function minorCategoryLabel(category: "bugfix" | "change" | "notice"): string {
  if (category === "bugfix") return "오류 수정";
  if (category === "change") return "변경";
  return "안내";
}

function JobHeroAvatar({ job }: { job: JobMeta }) {
  const [failed, setFailed] = useState(false);

  if (!job.avatarUrl || failed) {
    return (
      <span
        aria-hidden="true"
        data-avatar-fallback="true"
        className="inline-flex h-[72px] w-[72px] shrink-0 items-center justify-center rounded-2xl border border-[var(--line)] bg-[var(--bg-inset)] text-lg font-bold tracking-tight text-[var(--accent)]"
      >
        {getJobInitials(job.name)}
      </span>
    );
  }

  return (
    <img
      src={job.avatarUrl}
      alt=""
      width={72}
      height={72}
      decoding="async"
      onError={() => setFailed(true)}
      className="h-[72px] w-[72px] shrink-0 rounded-2xl border border-[var(--line)] bg-[var(--bg-inset)] object-cover"
    />
  );
}

function SkillChangeCardView({ card }: { card: SkillChangeCard }) {
  return (
    <article className="axios-article rounded-2xl p-5 sm:p-6 space-y-3.5">
      <header className="flex flex-wrap items-center justify-between gap-2.5 border-b pb-3 ui-divider">
        <div className="flex min-w-0 items-center gap-2.5">
          <SkillIcon url={card.iconUrl} />
          <h3 className="ko-heading truncate text-base sm:text-[1.0625rem] font-bold tracking-[-0.02em] ui-ink">
            {card.skillName}
          </h3>
        </div>
        {card.kinds.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {card.kinds.map((kind) => (
              <span
                key={`${card.skillName}-${kind}`}
                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${kindPillClass(kind)}`}
              >
                {skillChangeKindLabel(kind)}
              </span>
            ))}
          </div>
        )}
      </header>

      <ul className="space-y-2 text-[0.9rem] leading-[1.6] ui-ink-sub">
        {card.bullets.map((bullet, idx) => (
          <li
            key={`${card.skillName}-bullet-${idx}`}
            className="flex items-start gap-2"
          >
            <span
              aria-hidden="true"
              className="mt-[0.58em] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-vivid)]"
            />
            <div className="ko-wrap min-w-0 flex-1 space-y-1.5">
              <span>{bullet.text}</span>
              {bullet.numericDiffs.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {bullet.numericDiffs.map((diff, diffIdx) => (
                    <span
                      key={`${card.skillName}-bullet-${idx}-diff-${diffIdx}`}
                      data-direction={diff.direction}
                      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-bold tabular-nums ${diffBadgeClass(diff.direction)}`}
                    >
                      {formatNumericDiffBadge(diff)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>

      {card.devComment && (
        <details className="rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] px-3.5 py-2.5 text-xs">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 font-bold text-[var(--accent)]">
            <MessageSquareText aria-hidden="true" className="h-3.5 w-3.5" />
            <span>개발자 코멘트</span>
          </summary>
          <p className="ko-wrap mt-2 border-l-2 border-[var(--accent-vivid)] pl-3 leading-relaxed ui-ink-sub">
            {card.devComment}
          </p>
        </details>
      )}
    </article>
  );
}

export function JobDetailView({
  data,
  setupStats = null,
  guide = null,
  officialIntro = null,
  skillCatalog = null,
}: JobDetailViewProps) {
  const { job, history, minorFixes } = data;
  const [selectedPatchId, setSelectedPatchId] = useState<string | null>(
    () => history[0]?.patchId ?? null,
  );
  const [bannerFailed, setBannerFailed] = useState(false);

  const activeEntry = useMemo(() => {
    if (history.length === 0) return null;
    if (!selectedPatchId) return history[0] ?? null;
    return (
      history.find((entry) => entry.patchId === selectedPatchId) ??
      history[0] ??
      null
    );
  }, [history, selectedPatchId]);

  const feedSearchHref = `/?q=${encodeURIComponent(job.name)}`;

  const handlePatchTabKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
      return;
    }
    event.preventDefault();
    const tabs = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    );
    if (tabs.length === 0) return;

    const focusedIndex = tabs.indexOf(document.activeElement as HTMLButtonElement);
    const selectedIndex = history.findIndex(
      (entry) => entry.patchId === activeEntry?.patchId,
    );
    const baseIndex =
      focusedIndex >= 0 ? focusedIndex : selectedIndex >= 0 ? selectedIndex : 0;
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? tabs.length - 1
          : event.key === "ArrowRight"
            ? (baseIndex + 1) % tabs.length
            : (baseIndex - 1 + tabs.length) % tabs.length;
    const nextEntry = history[nextIndex];
    if (!nextEntry) return;
    setSelectedPatchId(nextEntry.patchId);
    tabs[nextIndex]?.focus();
  };

  return (
    <div className="space-y-8">
      <div>
        <a
          href="/jobs"
          className="inline-flex items-center gap-1.5 text-xs font-bold ui-ink-sub transition-colors hover:text-[var(--accent)]"
        >
          <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
          <span>전체 직업</span>
        </a>
      </div>

      <section
        aria-labelledby="job-detail-heading"
        className="relative overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] p-5 sm:p-7"
      >
        {job.bannerUrl && !bannerFailed && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 hidden sm:block w-64 md:w-80 overflow-hidden opacity-20 dark:opacity-25"
          >
            <img
              src={job.bannerUrl}
              alt=""
              loading="lazy"
              decoding="async"
              onError={() => setBannerFailed(true)}
              className="h-full w-full object-cover object-top"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[var(--bg-card)] via-[var(--bg-card)]/60 to-transparent" />
          </div>
        )}

        <div className="relative z-[1] flex flex-col gap-5">
          <div className="flex flex-wrap items-start gap-4">
            <JobHeroAvatar job={job} />
            <div className="min-w-0 flex-1 space-y-2.5">
              <div className="space-y-1">
                <h1
                  id="job-detail-heading"
                  className="ko-heading text-2xl sm:text-3xl font-bold tracking-[-0.03em] ui-ink"
                >
                  {job.name}
                </h1>
                {officialIntro?.tagline && (
                  <p className="text-sm font-semibold text-[var(--accent)]">
                    {officialIntro.tagline}
                  </p>
                )}
                {job.aliases.length > 0 && (
                  <p className="text-xs ui-ink-muted">
                    약어·별칭: {job.aliases.slice(0, 5).join(", ")}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="story-cat">{job.branch}</span>
                <span className="story-badge-tag">{job.role}</span>
                <span className="story-badge-tag">{job.mainStat}</span>
                <span className="story-badge-tag">{job.weapon}</span>
              </div>
            </div>
          </div>

          {officialIntro?.description && (
            <p className="ko-wrap max-w-3xl text-xs leading-relaxed ui-ink-sub sm:text-sm">
              {officialIntro.description}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2.5 border-t pt-4 ui-divider">
            <a
              href={job.officialUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg-inset-soft)] px-3.5 py-2 text-xs font-bold ui-ink transition-colors hover:border-[var(--accent-vivid)] hover:text-[var(--accent)]"
            >
              <span>공식 직업 가이드</span>
              <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
            </a>
            {guide && (
              <a
                href="#job-guide"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg-inset-soft)] px-3.5 py-2 text-xs font-bold ui-ink transition-colors hover:border-[var(--accent-vivid)] hover:text-[var(--accent)]"
              >
                <BookOpen aria-hidden="true" className="h-3.5 w-3.5" />
                <span>직업 공략</span>
              </a>
            )}
            <a
              href={feedSearchHref}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--pill-active-bg)] px-3.5 py-2 text-xs font-bold text-[var(--pill-active-ink)] transition-opacity hover:opacity-90"
            >
              <span>패치 피드에서 보기</span>
              <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </section>

      {guide && <JobGuideSection guide={guide} skillCatalog={skillCatalog} />}

      {skillCatalog && <JobSkillCatalogSection catalog={skillCatalog} />}

      {history.length === 0 ? (
        <section
          aria-label="밸런스 변경 이력 없음"
          className="rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] px-6 py-14 text-center space-y-3"
        >
          <Sparkles
            aria-hidden="true"
            className="mx-auto h-8 w-8 text-[var(--accent)] opacity-60"
          />
          <p className="text-sm font-bold ui-ink">
            아직 기록된 밸런스 패치 변경 내역이 없습니다
          </p>
          <p className="ko-wrap text-xs ui-ink-sub">
            {job.name}의 스킬 조정 내역이 공식 패치노트에 포함되면 이곳에 패치별로 정리됩니다.
          </p>
        </section>
      ) : (
        <>
          <section className="space-y-4" aria-label="패치별 스킬 변경 내역">
            <div
              role="tablist"
              aria-label="패치 탭"
              onKeyDown={handlePatchTabKeyDown}
              className="flex flex-wrap items-center gap-2 border-b pb-3 ui-divider"
            >
              {history.map((entry) => {
                const active = activeEntry?.patchId === entry.patchId;
                return (
                  <button
                    key={entry.patchId}
                    type="button"
                    id={`job-patch-tab-${entry.patchId}`}
                    role="tab"
                    aria-selected={active}
                    aria-controls="job-patch-panel"
                    tabIndex={active ? 0 : -1}
                    onClick={() => setSelectedPatchId(entry.patchId)}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-semibold tabular-nums transition-colors ${
                      active
                        ? "border-transparent bg-[var(--pill-active-bg)] text-[var(--pill-active-ink)] shadow-sm"
                        : "border-[var(--line)] bg-[var(--bg-card)] ui-ink-sub hover:border-[var(--accent-vivid)] hover:ui-ink"
                    }`}
                  >
                    <span>
                      v{entry.version} {serverLabel(entry.server)}
                    </span>
                    <span className={active ? "opacity-85" : "ui-ink-muted"}>
                      {formatDate(entry.publishedAt)}
                    </span>
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold ${
                        active
                          ? "bg-black/15 text-[var(--pill-active-ink)]"
                          : "bg-[var(--pill-bg)] text-[var(--pill-ink)]"
                      }`}
                    >
                      {entry.totalCount}
                    </span>
                  </button>
                );
              })}
            </div>

            {activeEntry && (
              <div
                id="job-patch-panel"
                role="tabpanel"
                aria-labelledby={
                  activeEntry ? `job-patch-tab-${activeEntry.patchId}` : undefined
                }
                className="space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] px-4 py-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    {activeEntry.numericCount > 0 && (
                      <span className="story-badge-num">
                        수치 {activeEntry.numericCount}
                      </span>
                    )}
                    {activeEntry.functionalCount > 0 && (
                      <span className="inline-flex items-center rounded-md border border-[var(--line)] bg-[var(--bg-card)] px-2 py-0.5 font-bold tabular-nums text-[var(--tone-positive)]">
                        기능 {activeEntry.functionalCount}
                      </span>
                    )}
                    {activeEntry.bugfixCount > 0 && (
                      <span className="inline-flex items-center rounded-md border border-[var(--chip-border)] bg-[var(--bg-card)] px-2 py-0.5 font-semibold tabular-nums ui-ink-sub">
                        오류 {activeEntry.bugfixCount}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <a
                      href={`/patches/${activeEntry.patchId}`}
                      className="inline-flex items-center gap-1 font-bold text-[var(--accent)] hover:opacity-80"
                    >
                      <span>전체 패치 보기</span>
                      <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                    </a>
                    {activeEntry.sourceUrl && (
                      <a
                        href={activeEntry.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-semibold ui-ink-sub hover:text-[var(--accent)]"
                      >
                        <span>공식 원문</span>
                        <ExternalLink aria-hidden="true" className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>

                {activeEntry.devComments.length > 0 && (
                  <details className="rounded-xl border border-[var(--line)] bg-[var(--bg-card)] px-4 py-3 text-xs">
                    <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 font-bold text-[var(--accent)]">
                      <MessageSquareText aria-hidden="true" className="h-4 w-4" />
                      <span>
                        패치 개발자 코멘트 ({activeEntry.devComments.length})
                      </span>
                    </summary>
                    <div className="mt-2.5 space-y-2">
                      {activeEntry.devComments.map((comment, idx) => (
                        <p
                          key={`${activeEntry.patchId}-dev-${idx}`}
                          className="ko-wrap border-l-2 border-[var(--accent-vivid)] pl-3 leading-relaxed ui-ink-sub"
                        >
                          {comment}
                        </p>
                      ))}
                    </div>
                  </details>
                )}

                <div className="space-y-3.5">
                  {activeEntry.skills.map((skill, idx) => (
                    <SkillChangeCardView
                      key={`${activeEntry.patchId}-${skill.skillName}-${idx}`}
                      card={skill}
                    />
                  ))}
                </div>
              </div>
            )}
          </section>
        </>
      )}

      <JobSetupStatsSection stats={setupStats} jobName={job.name} />

      {minorFixes.length > 0 && (
        <section className="space-y-3.5" aria-labelledby="minor-fixes-heading">
          <div className="flex items-center justify-between gap-2 border-b pb-2.5 ui-divider">
            <h2
              id="minor-fixes-heading"
              className="ko-heading inline-flex items-center gap-2 text-lg font-bold tracking-[-0.02em] ui-ink"
            >
              <Wrench
                aria-hidden="true"
                className="h-4.5 w-4.5 text-[var(--tone-warning)]"
              />
              <span>마이너 패치·오류 수정</span>
              <span className="rounded-md bg-[var(--bg-inset)] px-2 py-0.5 text-xs font-bold tabular-nums text-[var(--tone-warning)]">
                {minorFixes.length}
              </span>
            </h2>
          </div>

          <div className="space-y-3">
            {minorFixes.map((fix, idx) => (
              <article
                key={`${fix.patchId}-${fix.minorSeq ?? idx}`}
                className="rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] p-4 sm:p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-[var(--pill-bg)] px-2 py-0.5 text-[11px] font-bold tabular-nums text-[var(--pill-ink)]">
                      v{fix.version}
                      {fix.minorSeq !== null ? ` #${fix.minorSeq}` : ""}
                    </span>
                    <h3 className="ko-heading text-sm font-bold ui-ink">
                      {fix.title}
                    </h3>
                  </div>
                  <div className="flex items-center gap-2.5 text-xs">
                    <span className="tabular-nums ui-ink-muted">
                      {fix.appliedAtLabel ?? formatDate(fix.publishedAt)}
                    </span>
                    <a
                      href={fix.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-[var(--accent)] hover:opacity-80"
                    >
                      <span>공지</span>
                      <ExternalLink aria-hidden="true" className="h-3 w-3" />
                    </a>
                  </div>
                </div>

                <ul className="space-y-1.5 text-xs sm:text-sm leading-relaxed ui-ink-sub">
                  {fix.bullets.map((bullet, bIdx) => (
                    <li
                      key={`${fix.patchId}-${idx}-bullet-${bIdx}`}
                      className="flex items-start gap-2"
                    >
                      <span className="mt-0.5 shrink-0 rounded border border-[var(--chip-border)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[11px] font-semibold ui-ink-muted">
                        {minorCategoryLabel(bullet.category)}
                      </span>
                      <span className="ko-wrap min-w-0 flex-1">{bullet.text}</span>
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </section>
      )}

      {history.length > 0 && (
        <section
          className="space-y-3.5"
          aria-labelledby="balance-timeline-heading"
        >
          <div className="flex items-center justify-between gap-2 border-b pb-2.5 ui-divider">
            <h2
              id="balance-timeline-heading"
              className="ko-heading inline-flex items-center gap-2 text-lg font-bold tracking-[-0.02em] ui-ink"
            >
              <History
                aria-hidden="true"
                className="h-4.5 w-4.5 text-[var(--accent)]"
              />
              <span>누적 밸런스 히스토리</span>
              <span className="rounded-md bg-[var(--pill-bg)] px-2 py-0.5 text-xs font-bold tabular-nums text-[var(--pill-ink)]">
                {history.length}
              </span>
            </h2>
          </div>

          <ol className="space-y-2.5">
            {history.map((entry) => {
              const active = activeEntry?.patchId === entry.patchId;
              return (
                <li
                  key={`timeline-${entry.patchId}`}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 transition-colors ${
                    active
                      ? "border-[var(--accent-vivid)] bg-[var(--bg-inset-soft)]"
                      : "border-[var(--line)] bg-[var(--bg-card)]"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-bold ${
                        entry.server === "live"
                          ? "bg-[var(--pill-bg)] text-[var(--pill-ink)]"
                          : "border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] text-[var(--badge-highlight-ink)]"
                      }`}
                    >
                      {serverLabel(entry.server)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedPatchId(entry.patchId)}
                      aria-pressed={active}
                      className="cursor-pointer font-bold tabular-nums ui-ink hover:text-[var(--accent)]"
                    >
                      v{entry.version}
                    </button>
                    <span className="tabular-nums ui-ink-muted">
                      {formatDate(entry.publishedAt)}
                    </span>
                    <span className="ui-ink-sub tabular-nums">
                      총 {entry.totalCount}건
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </div>
  );
}
