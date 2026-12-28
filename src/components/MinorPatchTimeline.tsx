import { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  History,
} from "lucide-react";
import type {
  MinorPatchEntryView,
  MinorPatchTimelineView,
} from "@/lib/patchAuxData";

export interface MinorPatchTimelineProps {
  timeline: MinorPatchTimelineView | null;
  onSelectTag?: (tag: string) => void;
}

function formatVersionBadge(entry: MinorPatchEntryView): string {
  return entry.minorSeq !== null ? `마이너(${entry.minorSeq})` : "본섭";
}

function formatEntryDate(entry: MinorPatchEntryView): string {
  return entry.appliedAtLabel
    ? `${entry.publishedAt} · ${entry.appliedAtLabel}`
    : entry.publishedAt;
}

function MinorEntryCard({
  entry,
  defaultOpen,
  onSelectTag,
}: {
  entry: MinorPatchEntryView;
  defaultOpen: boolean;
  onSelectTag?: (tag: string) => void;
}) {
  const [bulletsOpen, setBulletsOpen] = useState(defaultOpen);
  const visibleBullets = bulletsOpen ? entry.bullets : entry.bullets.slice(0, 3);

  return (
    <li className="list-none rounded-lg border border-[var(--line)] bg-[var(--bg-inset-soft)] px-3.5 py-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[var(--pill-bg)] text-[11px] font-bold text-[var(--pill-ink)] tabular-nums">
            {formatVersionBadge(entry)}
          </span>
          <span className="text-xs font-medium ui-ink-muted tabular-nums">
            {formatEntryDate(entry)}
          </span>
        </div>
        <a
          href={entry.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline shrink-0"
        >
          <span>공지 원문</span>
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      </div>
      <p className="text-xs sm:text-[13px] font-semibold ui-ink ko-wrap">
        {entry.title}
      </p>
      {visibleBullets.length > 0 && (
        <ul
          className={`space-y-2 pt-0.5 ${bulletsOpen ? "ui-panel-reveal" : ""}`}
        >
          {visibleBullets.map((bullet, idx) => (
            <li key={idx} className="text-xs sm:text-[13px] leading-[1.65] ui-ink-sub ko-wrap">
              <div className="flex items-start gap-2">
                <span className="text-[var(--accent)] font-bold shrink-0" aria-hidden="true">
                  ■
                </span>
                <span className="min-w-0 flex-1">{bullet.text}</span>
              </div>
              {bullet.tags.length > 0 && (
                <div className="mt-1.5 ml-4 flex flex-wrap gap-1.5">
                  {bullet.tags.map((tag) =>
                    onSelectTag ? (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => onSelectTag(tag)}
                        className="inline-flex items-center px-2 py-0.5 rounded-md bg-[var(--pill-bg)] text-[11px] font-medium text-[var(--pill-ink)] hover:bg-[var(--pill-active-bg)] hover:text-[var(--pill-active-ink)] transition-colors cursor-pointer"
                      >
                        #{tag}
                      </button>
                    ) : (
                      <span
                        key={tag}
                        className="inline-flex items-center px-2 py-0.5 rounded-md bg-[var(--pill-bg)] text-[11px] font-medium text-[var(--pill-ink)]"
                      >
                        #{tag}
                      </span>
                    ),
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {entry.bullets.length > 3 && (
        <button
          type="button"
          onClick={() => setBulletsOpen((v) => !v)}
          className="text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
        >
          {bulletsOpen
            ? "내역 접기"
            : `나머지 ${entry.bullets.length - 3}개 내역 더 보기`}
        </button>
      )}
    </li>
  );
}

export function MinorPatchTimeline({
  timeline,
  onSelectTag,
}: MinorPatchTimelineProps) {
  const [expanded, setExpanded] = useState(false);

  const chronological = useMemo(() => {
    if (!timeline) return [];
    return [...timeline.entries].sort((a, b) => {
      const byDate = a.publishedAt.localeCompare(b.publishedAt);
      if (byDate !== 0) return byDate;
      if (a.minorSeq !== null && b.minorSeq !== null) return a.minorSeq - b.minorSeq;
      return a.noticeId - b.noticeId;
    });
  }, [timeline]);

  if (!timeline || timeline.entries.length === 0) return null;

  const latestEntry = chronological[chronological.length - 1]!;
  const updatedLabel = timeline.latestUpdatedLabel ?? latestEntry.publishedAt;
  const minorSeq = timeline.latestMinorSeq ?? latestEntry.minorSeq;
  const latestSummary = minorSeq !== null ? `(마이너 ${minorSeq})` : null;

  return (
    <section
      aria-label="마이너 패치 수정 타임라인"
      className="rounded-xl border border-[var(--line)] bg-[var(--bg-card)] overflow-hidden"
    >
      <div className="bg-[var(--bg-inset-soft)] px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5 text-sm font-bold ui-ink ko-wrap">
            <History
              className="h-4 w-4 text-[var(--accent)] shrink-0"
              aria-hidden="true"
            />
            <span>
              {`최신 수정 반영: ${updatedLabel}`}
              {latestSummary ? ` ${latestSummary}` : ""}
            </span>
          </div>
          <p className="text-xs font-medium ui-ink-muted">
            총 {timeline.entries.length}회 마이너 수정 공지가 반영되어 있습니다.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--pill-bg)] text-xs font-semibold text-[var(--pill-ink)] hover:opacity-90 transition-opacity cursor-pointer shrink-0"
        >
          <span>{expanded ? "타임라인 접기" : "전체 타임라인 보기"}</span>
          {expanded ? (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      </div>

      <div className="px-3.5 sm:px-4 py-3.5">
        {expanded ? (
          <ol className="list-none ui-panel-reveal space-y-3">
            {chronological.map((entry) => (
              <MinorEntryCard
                key={`${entry.noticeId}-${entry.minorSeq ?? "base"}`}
                entry={entry}
                defaultOpen={false}
                {...(onSelectTag ? { onSelectTag } : {})}
              />
            ))}
          </ol>
        ) : (
          <ol className="list-none space-y-3">
            <MinorEntryCard
              entry={latestEntry}
              defaultOpen={false}
              {...(onSelectTag ? { onSelectTag } : {})}
            />
          </ol>
        )}
      </div>
    </section>
  );
}

export default MinorPatchTimeline;
