import {
  BarChart3,
  Clock,
  Gauge,
  Hexagon,
  Layers,
  Link2,
  Sparkles,
  Zap,
} from "lucide-react";
import type { ReactNode } from "react";
import type {
  AdoptionStatItem,
  JobSetupStats,
} from "@/lib/jobStatsSchema";

interface JobSetupStatsSectionProps {
  stats: JobSetupStats | null;
  jobName?: string;
}

const DISPLAY_LIMIT = 8;

function formatStatsDate(iso: string): string {
  if (!iso) return "-";
  return iso.slice(0, 10).replace(/-/g, ".");
}

function formatDeltaPill(deltaPct: number | null | undefined): {
  label: string;
  direction: "up" | "down";
} | null {
  if (typeof deltaPct !== "number" || !Number.isFinite(deltaPct)) return null;
  const rounded = Math.round(deltaPct * 10) / 10;
  if (rounded === 0) return null;
  if (rounded > 0) {
    return { label: `+${rounded.toFixed(1)}%p`, direction: "up" };
  }
  return { label: `${rounded.toFixed(1)}%p`, direction: "down" };
}

function AdoptionChartCard({
  title,
  subtitle,
  icon,
  items,
  limit = DISPLAY_LIMIT,
}: {
  title: string;
  subtitle: string;
  icon: ReactNode;
  items: readonly AdoptionStatItem[];
  limit?: number;
}) {
  const visibleItems = items.slice(0, limit);

  return (
    <article className="rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] p-4 sm:p-5 space-y-3.5">
      <header className="flex items-center justify-between gap-2 border-b pb-2.5 ui-divider">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-inset)] text-[var(--accent)]"
          >
            {icon}
          </span>
          <div className="min-w-0">
            <h3 className="ko-heading truncate text-sm font-bold ui-ink">
              {title}
            </h3>
            <p className="text-[11px] ui-ink-muted">{subtitle}</p>
          </div>
        </div>
        {items.length > 0 && (
          <span className="shrink-0 rounded-md bg-[var(--pill-bg)] px-2 py-0.5 text-[11px] font-bold tabular-nums text-[var(--pill-ink)]">
            TOP {visibleItems.length}
          </span>
        )}
      </header>

      {visibleItems.length === 0 ? (
        <p className="py-4 text-center text-xs ui-ink-muted">
          집계된 항목이 없습니다.
        </p>
      ) : (
        <ol className="space-y-2.5">
          {visibleItems.map((item, idx) => {
            const clampedPct = Math.max(0, Math.min(100, item.pct));
            const delta = formatDeltaPill(item.deltaPct);
            const isTop = idx === 0;

            return (
              <li key={`${title}-${item.name}`} className="space-y-1">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="w-4 shrink-0 text-[11px] font-bold tabular-nums ui-ink-muted">
                      {idx + 1}
                    </span>
                    <span
                      className="ko-wrap truncate font-semibold ui-ink"
                      title={item.name}
                    >
                      {item.name}
                    </span>
                    {delta && (
                      <span
                        data-delta-direction={delta.direction}
                        className={`inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.2 text-[11px] font-bold tabular-nums ${
                          delta.direction === "up"
                            ? "border-[var(--line)] bg-[var(--bg-inset-soft)] text-[var(--tone-positive)]"
                            : "border-[var(--line)] bg-[var(--bg-inset-soft)] text-[var(--tone-negative)]"
                        }`}
                      >
                        {delta.label}
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-baseline gap-1.5 tabular-nums">
                    <span className="font-bold ui-ink">
                      {clampedPct.toFixed(1)}%
                    </span>
                    <span className="text-[11px] ui-ink-muted">
                      ({item.count.toLocaleString("ko-KR")}명)
                    </span>
                  </div>
                </div>

                <div
                  role="progressbar"
                  aria-label={`${item.name} 채택률 ${clampedPct.toFixed(1)}%`}
                  aria-valuenow={clampedPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-inset)]"
                >
                  <div
                    className={`h-full w-full origin-left rounded-full transition-transform duration-300 ease-[var(--motion-ease)] ${
                      isTop
                        ? "bg-[var(--accent-vivid)]"
                        : "bg-[var(--accent)] opacity-80"
                    }`}
                    style={{ transform: `scaleX(${clampedPct / 100})` }}
                  />
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </article>
  );
}

export function JobSetupStatsSection({
  stats,
  jobName,
}: JobSetupStatsSectionProps) {
  if (!stats || stats.sampleSize === 0) {
    return (
      <section
        aria-labelledby="job-setup-stats-heading"
        className="rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3 ui-divider">
          <h2
            id="job-setup-stats-heading"
            className="ko-heading inline-flex items-center gap-2 text-lg font-bold tracking-[-0.02em] ui-ink"
          >
            <BarChart3
              aria-hidden="true"
              className="h-4.5 w-4.5 text-[var(--accent)]"
            />
            <span>상위 랭커 세팅 통계</span>
          </h2>
          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--badge-highlight-ink)]">
            <Clock aria-hidden="true" className="h-3 w-3" />
            <span>주간 집계 대기</span>
          </span>
        </div>

        <div className="space-y-3 text-xs sm:text-sm ui-ink-sub">
          <p className="ko-wrap leading-relaxed">
            {jobName ? `${jobName} ` : ""}상위 랭커의 링크 스킬·어빌리티·하이퍼
            패시브·HEXA 코어·하이퍼 스탯·5차 코어·HEXA 스탯 채택률 통계는 NEXON
            Open API 서비스 단계 APP 키 연동 후 주 1회 자동 집계됩니다.
          </p>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="story-badge-tag">보스 링크 스킬 TOP</span>
            <span className="story-badge-tag">어빌리티 옵션 TOP</span>
            <span className="story-badge-tag">하이퍼 패시브 TOP</span>
            <span className="story-badge-tag">HEXA 코어 TOP</span>
            <span className="story-badge-tag">하이퍼 스탯 TOP</span>
            <span className="story-badge-tag">5차 코어 TOP</span>
            <span className="story-badge-tag">HEXA 스탯 TOP</span>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="job-setup-stats-heading"
      className="space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5 ui-divider">
        <h2
          id="job-setup-stats-heading"
          className="ko-heading inline-flex items-center gap-2 text-lg font-bold tracking-[-0.02em] ui-ink"
        >
          <BarChart3
            aria-hidden="true"
            className="h-4.5 w-4.5 text-[var(--accent)]"
          />
          <span>상위 랭커 세팅 통계</span>
        </h2>
      </div>

      <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-card)] px-3.5 py-3">
          <dt className="text-[11px] font-semibold ui-ink-muted">직업 점유율</dt>
          <dd className="mt-1 text-lg font-bold tabular-nums text-[var(--accent)]">
            {stats.populationSharePct.toFixed(1)}%
          </dd>
        </div>

        <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-card)] px-3.5 py-3">
          <dt className="text-[11px] font-semibold ui-ink-muted">점유율 순위</dt>
          <dd className="mt-1 text-lg font-bold tabular-nums ui-ink">
            {stats.populationRank}위
          </dd>
        </div>

        <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-card)] px-3.5 py-3">
          <dt className="text-[11px] font-semibold ui-ink-muted">
            집계 표본{stats.minLevel > 0 ? ` (Lv.${stats.minLevel}+)` : ""}
          </dt>
          <dd className="mt-1 text-lg font-bold tabular-nums ui-ink">
            {stats.sampleSize.toLocaleString("ko-KR")}명
          </dd>
        </div>

        <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-card)] px-3.5 py-3">
          <dt className="text-[11px] font-semibold ui-ink-muted">갱신 일시</dt>
          <dd className="mt-1 text-base font-bold tabular-nums ui-ink">
            {formatStatsDate(stats.updatedAt)}
          </dd>
        </div>
      </dl>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <AdoptionChartCard
          title="링크 스킬 채택률 TOP"
          subtitle="직전 스냅샷 대비 증감(%p) 포함"
          icon={<Link2 className="h-4 w-4" />}
          items={stats.linkSkillsBoss}
        />

        <AdoptionChartCard
          title="어빌리티 옵션 채택률 TOP"
          subtitle="상위 랭커 주요 어빌리티 라인 분포"
          icon={<Sparkles className="h-4 w-4" />}
          items={stats.abilityOptions}
        />

        <AdoptionChartCard
          title="하이퍼 패시브 채택률 TOP"
          subtitle="활성화된 하이퍼 패시브 기준"
          icon={<Zap className="h-4 w-4" />}
          items={stats.hyperPassives}
        />

        <AdoptionChartCard
          title="HEXA 코어 채택률 TOP"
          subtitle="장착 중인 6차 HEXA 코어 기준"
          icon={<Hexagon className="h-4 w-4" />}
          items={stats.hexaCores}
        />

        <AdoptionChartCard
          title="하이퍼 스탯 채택률 TOP"
          subtitle="현재 적용 중인 하이퍼 스탯 프리셋 기준"
          icon={<Gauge className="h-4 w-4" />}
          items={stats.hyperStats ?? []}
        />

        <AdoptionChartCard
          title="5차 코어 채택률 TOP"
          subtitle="레벨 1 이상 보유 중인 V매트릭스 코어 기준"
          icon={<Layers className="h-4 w-4" />}
          items={stats.vCores ?? []}
        />

        <AdoptionChartCard
          title="HEXA 스탯 채택률 TOP"
          subtitle="HEXA 스탯 코어 메인 스탯 기준"
          icon={<Hexagon className="h-4 w-4" />}
          items={stats.hexaStats ?? []}
        />
      </div>
    </section>
  );
}
