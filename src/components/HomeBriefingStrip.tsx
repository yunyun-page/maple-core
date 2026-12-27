import { CalendarDays, FileText, Swords } from "lucide-react";

export interface HomeBriefingStripProps {
  latestVersion: string;
  latestServer: "live" | "test";
  latestPatchId: string;
  minorUpdateCount: number;
  activeEventCount: number;
  urgentEventCount: number;
}

export function HomeBriefingStrip({
  latestVersion,
  latestServer,
  latestPatchId,
  minorUpdateCount,
  activeEventCount,
  urgentEventCount,
}: HomeBriefingStripProps) {
  const serverLabel = latestServer === "live" ? "본섭" : "테섭";

  return (
    <section
      aria-label="메이플 코어 핵심 요약"
      className="mb-5 sm:mb-6 grid grid-cols-1 md:grid-cols-3 gap-2.5 sm:gap-3"
    >
      <a
        href={`/patches/${latestPatchId}`}
        className="axios-article group flex flex-col justify-between gap-1.5 rounded-xl px-4 py-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-tight ui-ink-muted">
            <FileText
              aria-hidden="true"
              className="h-3.5 w-3.5 text-[var(--accent)]"
            />
            최신 패치
          </span>
          <span className="text-[11px] font-semibold tabular-nums ui-ink-muted">
            마이너 수정 {minorUpdateCount}건
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-sm sm:text-[15px] font-bold tabular-nums tracking-tight ui-ink group-hover:text-[var(--accent)] transition-colors">
            v{latestVersion} {serverLabel}
          </p>
          <span className="text-xs font-semibold text-[var(--accent)] shrink-0">
            보기 →
          </span>
        </div>
      </a>

      <a
        href="/jobs"
        className="axios-article group flex flex-col justify-between gap-1.5 rounded-xl px-4 py-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-tight ui-ink-muted">
            <Swords
              aria-hidden="true"
              className="h-3.5 w-3.5 text-[var(--accent)]"
            />
            직업별 밸런스
          </span>
          <span className="text-[11px] font-semibold tabular-nums text-[var(--accent)]">
            48직업
          </span>
        </div>
        <p className="ko-wrap text-sm sm:text-[15px] font-bold tracking-tight ui-ink group-hover:text-[var(--accent)] transition-colors">
          48직업 밸런스·스킬 변경 한눈에 →
        </p>
      </a>

      <a
        href="/events"
        className="axios-article group flex flex-col justify-between gap-1.5 rounded-xl px-4 py-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-tight ui-ink-muted">
            <CalendarDays
              aria-hidden="true"
              className="h-3.5 w-3.5 text-[var(--accent)]"
            />
            진행 중 이벤트
          </span>
          {urgentEventCount > 0 && (
            <span className="inline-flex items-center rounded-md border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-[var(--badge-highlight-ink)]">
              마감 임박 {urgentEventCount}건
            </span>
          )}
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-sm sm:text-[15px] font-bold tabular-nums tracking-tight ui-ink group-hover:text-[var(--accent)] transition-colors">
            진행 중 {activeEventCount}건
          </p>
          <span className="text-xs font-semibold text-[var(--accent)] shrink-0">
            일정 보기 →
          </span>
        </div>
      </a>
    </section>
  );
}
