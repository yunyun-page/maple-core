import {
  AlertTriangle,
  BookOpen,
  ChevronRight,
  CircleCheck,
  Crosshair,
  ExternalLink,
  Info,
  Layers,
  Lightbulb,
  Link2,
  ListOrdered,
  Map,
  Minus,
  Plus,
  Quote,
  Settings2,
  ShieldCheck,
  Sparkles,
  Swords,
  Target,
  Wrench,
  Zap,
  Gauge,
  Hexagon,
} from "lucide-react";
import type { JobGuide } from "@/lib/jobGuideSchema";
import type { GuideSource } from "@/lib/jobGuideSchema";
import type { JobSkillCatalogEntry } from "@/lib/jobSkillSchema";
import { buildInlineSkillEntries } from "@/lib/inlineSkillText";
import { getSkillIconUrl } from "@/lib/skillIcons";
import { InlineSkillText } from "./InlineSkillText";
import { SkillIcon } from "./SkillIcon";

interface JobGuideSectionProps {
  guide: JobGuide;
  skillCatalog?: JobSkillCatalogEntry | null;
}

const DIFFICULTY_LABELS: readonly string[] = [
  "입문",
  "쉬움",
  "보통",
  "어려움",
  "매우 어려움",
];

function formatDate(iso: string): string {
  return `${iso.slice(0, 4)}.${iso.slice(5, 7)}.${iso.slice(8, 10)}`;
}

function ExternalSourceLink({ source }: { source: GuideSource }) {
  return (
    <a
      href={source.url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-start gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg-inset-soft)] px-3 py-2 text-xs font-semibold ui-ink transition-colors hover:border-[var(--accent-vivid)] hover:text-[var(--accent)]"
    >
      <span className="ko-wrap min-w-0 break-all">{source.title}</span>
      <ExternalLink aria-hidden="true" className="mt-0.5 h-3 w-3 shrink-0" />
    </a>
  );
}

function SectionCard({
  id,
  title,
  icon,
  children,
}: {
  id: string;
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <article id={id} aria-labelledby={`${id}-heading`}>
      <div className="rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] p-5 sm:p-6 space-y-4">
        <h3
          id={`${id}-heading`}
          className="ko-heading inline-flex items-center gap-2 text-lg font-bold tracking-[-0.02em] ui-ink"
        >
          <span aria-hidden="true" className="text-[var(--accent)]">
            {icon}
          </span>
          <span>{title}</span>
        </h3>
        {children}
      </div>
    </article>
  );
}

function OrderedNameList({
  items,
  limit,
}: {
  items: readonly string[];
  limit?: number;
}) {
  const shown = limit ? items.slice(0, limit) : items;
  const rest = limit && items.length > limit ? items.length - limit : 0;
  return (
    <ol className="space-y-1.5">
      {shown.map((item, idx) => (
        <li key={`${item}-${idx}`} className="flex items-baseline gap-2 text-sm">
          <span className="shrink-0 font-mono text-[11px] font-bold tabular-nums text-[var(--accent-vivid)]">
            {String(idx + 1).padStart(2, "0")}
          </span>
          <span className="ko-wrap min-w-0 ui-ink">
            <span className="inline-flex items-center gap-2">
              <SkillIcon url={getSkillIconUrl(item)} />
              <span>{item}</span>
            </span>
          </span>
        </li>
      ))}
      {rest > 0 && (
        <li className="flex items-baseline gap-2 text-xs ui-ink-muted">
          <span className="shrink-0 font-mono text-[11px] tabular-nums">…</span>
          <span>외 {rest}개</span>
        </li>
      )}
    </ol>
  );
}

export function JobGuideSection({ guide, skillCatalog }: JobGuideSectionProps) {
  const inlineSkills = buildInlineSkillEntries(guide, skillCatalog);
  const hasLeveling = Boolean(guide.leveling?.tips || guide.leveling?.grounds?.length);
  const hasGear = Boolean(guide.gear?.weapon || guide.gear?.note);

  return (
    <section id="job-guide" aria-labelledby="job-guide-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5 ui-divider">
        <h2
          id="job-guide-heading"
          className="ko-heading inline-flex items-center gap-2 text-lg font-bold tracking-[-0.02em] ui-ink"
        >
          <BookOpen aria-hidden="true" className="h-4.5 w-4.5 text-[var(--accent)]" />
          <span>직업 공략</span>
          <span className="rounded-md bg-[var(--pill-bg)] px-2 py-0.5 text-xs font-bold tabular-nums text-[var(--pill-ink)]">
            {formatDate(guide.updatedAt)} 기준
          </span>
        </h2>
        <span className="inline-flex items-center gap-1 rounded-md border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--badge-highlight-ink)]">
          <Info aria-hidden="true" className="h-3 w-3" />
          <span>커뮤니티 공략 요약 · 참고용</span>
        </span>
      </div>

      <p className="ko-wrap text-xs leading-relaxed ui-ink-sub">
        아래 내용은 커뮤니티 공략과 상위 랭커 채택 통계를 재요약한 2차 자료입니다.
        패치에 따라 수치·순서가 달라질 수 있으며, 정확한 정보는 인게임 툴팁과
        공식 패치노트를 함께 확인하세요.
      </p>

      <nav aria-label="공략 목차" className="flex flex-wrap gap-1.5">
        {[
          ["#guide-overview", "개요"],
          ["#guide-proscons", "장단점"],
          ["#guide-mechanics", "핵심 메커니즘"],
          ["#guide-rotation", "딜사이클·극딜"],
          ["#guide-settings", "기본 세팅"],
          ["#guide-loadout", "추천 셋업"],
          ["#guide-utility", "유틸·생존"],
          hasLeveling || hasGear ? ["#guide-growth", "사냥·장비"] : null,
          ["#guide-tips", "실전 팁"],
          ["#guide-sources", "출처"],
        ]
          .filter((item): item is [string, string] => item !== null)
          .map(([href, label]) => (
            <a
              key={href}
              href={href}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--chip-border)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] font-medium ui-ink-sub transition-colors hover:border-[var(--accent-vivid)] hover:text-[var(--accent)]"
            >
              <span>{label}</span>
              <ChevronRight aria-hidden="true" className="h-3 w-3" />
            </a>
          ))}
      </nav>

      {/* 개요 */}
      <SectionCard id="guide-overview" title="직업 개요" icon={<Target aria-hidden="true" className="h-4 w-4" />}>
        <div className="space-y-3.5">
          {guide.tagline && (
            <p className="ko-wrap border-l-2 border-[var(--accent-vivid)] pl-3 text-sm font-bold leading-relaxed ui-ink">
              <InlineSkillText text={guide.tagline} skills={inlineSkills} />
            </p>
          )}
          <p className="ko-wrap text-sm leading-relaxed ui-ink-sub">
            <InlineSkillText text={guide.summary} skills={inlineSkills} />
          </p>
          <div className="flex flex-wrap gap-1.5">
            {guide.tags.map((tag) => (
              <span key={tag} className="story-badge-tag">
                {tag}
              </span>
            ))}
          </div>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] px-3.5 py-2.5">
              <dt className="flex items-center gap-1 text-[11px] font-semibold ui-ink-muted">
                <Gauge aria-hidden="true" className="h-3 w-3" />
                <span>조작 난이도</span>
              </dt>
              <dd className="mt-1 flex items-baseline gap-2">
                <span className="text-base font-bold tabular-nums ui-ink">
                  {guide.difficulty.level} / 5
                </span>
                <span aria-hidden="true" className="flex gap-0.5">
                  {Array.from({ length: 5 }, (_, i) => (
                    <span
                      key={i}
                      className={`h-1.5 w-4 rounded-full ${
                        i < guide.difficulty.level
                          ? "bg-[var(--accent-vivid)]"
                          : "bg-[var(--bg-inset)]"
                      }`}
                    />
                  ))}
                </span>
                <span className="sr-only">
                  {DIFFICULTY_LABELS[guide.difficulty.level - 1] ?? "보통"}
                </span>
              </dd>
            </div>
            {guide.difficulty.label && (
              <div className="col-span-2 rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] px-3.5 py-2.5 sm:col-span-1">
                <dt className="text-[11px] font-semibold ui-ink-muted">난이도 한 줄</dt>
                <dd className="mt-1 text-xs leading-relaxed ui-ink-sub ko-wrap">
                  {guide.difficulty.label}
                  {guide.difficulty.note ? ` · ${guide.difficulty.note}` : ""}
                </dd>
              </div>
            )}
            {guide.fit?.boss && (
              <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] px-3.5 py-2.5">
                <dt className="flex items-center gap-1 text-[11px] font-semibold ui-ink-muted">
                  <Swords aria-hidden="true" className="h-3 w-3" />
                  <span>보스 적합</span>
                </dt>
                <dd className="mt-1 text-xs leading-relaxed ui-ink-sub ko-wrap">
                  <InlineSkillText text={guide.fit.boss} skills={inlineSkills} />
                </dd>
              </div>
            )}
            {guide.fit?.hunting && (
              <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] px-3.5 py-2.5">
                <dt className="flex items-center gap-1 text-[11px] font-semibold ui-ink-muted">
                  <Crosshair aria-hidden="true" className="h-3 w-3" />
                  <span>사냥 적합</span>
                </dt>
                <dd className="mt-1 text-xs leading-relaxed ui-ink-sub ko-wrap">
                  <InlineSkillText text={guide.fit.hunting} skills={inlineSkills} />
                </dd>
              </div>
            )}
          </dl>
        </div>
      </SectionCard>

      {/* 장단점 */}
      <SectionCard id="guide-proscons" title="장단점" icon={<Layers aria-hidden="true" className="h-4 w-4" />}>
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-2.5">
            <h4 className="flex items-center gap-1.5 text-sm font-bold text-[var(--tone-positive)]">
              <Plus aria-hidden="true" className="h-4 w-4" />
              <span>장점</span>
            </h4>
            <ul className="space-y-2">
              {guide.pros.map((item) => (
                <li key={item} className="flex items-start gap-2 text-sm leading-relaxed ui-ink-sub">
                  <span aria-hidden="true" className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--tone-positive)]" />
                  <span className="ko-wrap min-w-0">
                    <InlineSkillText text={item} skills={inlineSkills} />
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className="space-y-2.5">
            <h4 className="flex items-center gap-1.5 text-sm font-bold text-[var(--tone-negative)]">
              <Minus aria-hidden="true" className="h-4 w-4" />
              <span>단점</span>
            </h4>
            <ul className="space-y-2">
              {guide.cons.map((item) => (
                <li key={item} className="flex items-start gap-2 text-sm leading-relaxed ui-ink-sub">
                  <AlertTriangle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--tone-warning)]" />
                  <span className="ko-wrap min-w-0">
                    <InlineSkillText text={item} skills={inlineSkills} />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </SectionCard>

      {/* 핵심 메커니즘 */}
      <SectionCard id="guide-mechanics" title="핵심 메커니즘" icon={<Zap aria-hidden="true" className="h-4 w-4" />}>
        <ul className="space-y-3.5">
          {guide.mechanics.map((item) => (
            <li key={item.name} className="rounded-xl border border-[var(--line-inner)] bg-[var(--bg-inset-soft)] p-3.5 space-y-1.5">
              <h4 className="flex items-center gap-2 text-sm font-bold ui-ink ko-heading">
                <SkillIcon url={getSkillIconUrl(item.name)} />
                <span className="min-w-0 truncate">{item.name}</span>
              </h4>
              <p className="ko-wrap text-xs leading-relaxed ui-ink-sub">
                <InlineSkillText text={item.detail} skills={inlineSkills} />
              </p>
            </li>
          ))}
        </ul>
      </SectionCard>

      {/* 딜사이클 */}
      <SectionCard id="guide-rotation" title="딜사이클·극딜" icon={<ListOrdered aria-hidden="true" className="h-4 w-4" />}>
        <div className="space-y-4">
          {guide.rotation.normal && (
            <div className="space-y-2.5">
              <h4 className="text-sm font-bold ui-ink">
                {guide.rotation.normal.title ?? "평딜 사이클"}
              </h4>
              <ol className="space-y-2">
                {guide.rotation.normal.steps.map((step, idx) => (
                  <li key={`normal-${idx}`} className="flex gap-2.5 text-sm leading-relaxed">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--bg-inset)] text-[11px] font-bold tabular-nums text-[var(--accent)]">
                      {idx + 1}
                    </span>
                    <span className="ko-wrap min-w-0 ui-ink-sub">
                      <InlineSkillText text={step} skills={inlineSkills} />
                    </span>
                  </li>
                ))}
              </ol>
              {guide.rotation.normal.note && (
                <p className="ko-wrap rounded-md border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-3 py-2 text-xs leading-relaxed text-[var(--badge-highlight-ink)]">
                  <InlineSkillText text={guide.rotation.normal.note} skills={inlineSkills} />
                </p>
              )}
            </div>
          )}
          {guide.rotation.burst && (
            <div className="space-y-2.5">
              <h4 className="text-sm font-bold ui-ink">
                {guide.rotation.burst.title ?? "극딜(버스트)"}
              </h4>
              <ol className="space-y-2">
                {guide.rotation.burst.steps.map((step, idx) => (
                  <li key={`burst-${idx}`} className="flex gap-2.5 text-sm leading-relaxed">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] text-[11px] font-bold tabular-nums text-[var(--badge-highlight-ink)]">
                      {idx + 1}
                    </span>
                    <span className="ko-wrap min-w-0 ui-ink-sub">
                      <InlineSkillText text={step} skills={inlineSkills} />
                    </span>
                  </li>
                ))}
              </ol>
              {guide.rotation.burst.note && (
                <p className="ko-wrap rounded-md border border-[var(--badge-highlight-border)] bg-[var(--badge-highlight-bg)] px-3 py-2 text-xs leading-relaxed text-[var(--badge-highlight-ink)]">
                  <InlineSkillText text={guide.rotation.burst.note} skills={inlineSkills} />
                </p>
              )}
            </div>
          )}
          {guide.rotation.sequence && guide.rotation.sequence.length > 0 && (
            <div className="space-y-1.5">
              <h4 className="text-sm font-bold ui-ink">시퀀스 등록 순서</h4>
              <div className="flex flex-wrap gap-1.5">
                {guide.rotation.sequence.map((name, idx) => (
                  <span key={`seq-${name}-${idx}`} className="story-badge-tag inline-flex items-center gap-1.5 tabular-nums">
                    <SkillIcon url={getSkillIconUrl(name)} />
                    <span>{idx + 1}. {name}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
          {guide.rotation.notes && guide.rotation.notes.length > 0 && (
            <ul className="space-y-1.5 text-xs ui-ink-sub">
              {guide.rotation.notes.map((note, idx) => (
                <li key={`rotnote-${idx}`} className="flex items-start gap-2">
                  <span aria-hidden="true" className="mt-[0.42em] h-1 w-1 shrink-0 rounded-full bg-[var(--accent-vivid)]" />
                  <span className="ko-wrap min-w-0">
                    <InlineSkillText text={note} skills={inlineSkills} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SectionCard>

      {/* 기본 세팅 */}
      {guide.settings && guide.settings.items.length > 0 && (
        <SectionCard id="guide-settings" title="기본 세팅·조작" icon={<Settings2 aria-hidden="true" className="h-4 w-4" />}>
          <div className="space-y-3">
            <dl className="divide-y divide-[var(--line-inner)] rounded-xl border border-[var(--line)]">
              {guide.settings.items.map((item) => (
                <div key={item.label} className="flex flex-col gap-1 px-3.5 py-2.5 sm:flex-row sm:gap-4">
                  <dt className="shrink-0 text-sm font-bold ui-ink sm:w-44 sm:truncate">{item.label}</dt>
                  <dd className="ko-wrap min-w-0 flex-1 text-sm leading-relaxed ui-ink-sub">
                    <InlineSkillText text={item.detail} skills={inlineSkills} />
                  </dd>
                </div>
              ))}
            </dl>
            {guide.settings.note && (
              <p className="ko-wrap rounded-md bg-[var(--bg-inset-soft)] px-3.5 py-2.5 text-xs leading-relaxed ui-ink-sub">
                <InlineSkillText text={guide.settings.note} skills={inlineSkills} />
              </p>
            )}
          </div>
        </SectionCard>
      )}

      {/* 추천 셋업 */}
      <SectionCard id="guide-loadout" title="추천 셋업" icon={<Sparkles aria-hidden="true" className="h-4 w-4" />}>
        <div className="grid gap-4 sm:grid-cols-2">
          {guide.ability && (
            <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] p-3.5 space-y-2.5">
              <h4 className="flex items-center gap-1.5 text-sm font-bold ui-ink">
                <Wrench aria-hidden="true" className="h-4 w-4 text-[var(--accent)]" />
                <span>어빌리티</span>
              </h4>
              {guide.ability.boss?.recommended && (
                <div className="space-y-1">
                  <span className="text-[11px] font-semibold ui-ink-muted">보스용</span>
                  <OrderedNameList items={guide.ability.boss.recommended} />
                </div>
              )}
              {guide.ability.hunting?.recommended && (
                <div className="space-y-1">
                  <span className="text-[11px] font-semibold ui-ink-muted">사냥용</span>
                  <OrderedNameList items={guide.ability.hunting.recommended} />
                </div>
              )}
              {guide.ability.boss?.note && (
                <p className="ko-wrap text-xs leading-relaxed ui-ink-sub">
                  <InlineSkillText text={guide.ability.boss.note} skills={inlineSkills} />
                </p>
              )}
              {guide.ability.note && (
                <p className="ko-wrap rounded-md border border-[var(--chip-border)] px-2.5 py-1.5 text-xs leading-relaxed ui-ink-sub">
                  <InlineSkillText text={guide.ability.note} skills={inlineSkills} />
                </p>
              )}
            </div>
          )}
          {guide.hyper && (
            <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] p-3.5 space-y-2.5">
              <h4 className="flex items-center gap-1.5 text-sm font-bold ui-ink">
                <Zap aria-hidden="true" className="h-4 w-4 text-[var(--accent)]" />
                <span>하이퍼</span>
              </h4>
              {guide.hyper.passives && guide.hyper.passives.length > 0 && (
                <div className="space-y-1">
                  <span className="text-[11px] font-semibold ui-ink-muted">패시브 우선순위</span>
                  <OrderedNameList items={guide.hyper.passives} />
                </div>
              )}
              {guide.hyper.stats && guide.hyper.stats.length > 0 && (
                <div className="space-y-1">
                  <span className="text-[11px] font-semibold ui-ink-muted">하이퍼 스탯 우선순위</span>
                  <OrderedNameList items={guide.hyper.stats} />
                </div>
              )}
              {guide.hyper.active && guide.hyper.active.length > 0 && (
                <div className="space-y-1">
                  <span className="text-[11px] font-semibold ui-ink-muted">액티브 운용</span>
                  <OrderedNameList items={guide.hyper.active} />
                </div>
              )}
              {guide.hyper.note && (
                <p className="ko-wrap rounded-md border border-[var(--chip-border)] px-2.5 py-1.5 text-xs leading-relaxed ui-ink-sub">
                  <InlineSkillText text={guide.hyper.note} skills={inlineSkills} />
                </p>
              )}
            </div>
          )}
          {guide.linkSkills && (
            <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] p-3.5 space-y-2.5">
              <h4 className="flex items-center gap-1.5 text-sm font-bold ui-ink">
                <Link2 aria-hidden="true" className="h-4 w-4 text-[var(--accent)]" />
                <span>링크 스킬</span>
              </h4>
              {guide.linkSkills.boss && guide.linkSkills.boss.length > 0 && (
                <div className="space-y-1">
                  <span className="text-[11px] font-semibold ui-ink-muted">보스용</span>
                  <OrderedNameList items={guide.linkSkills.boss} limit={8} />
                </div>
              )}
              {guide.linkSkills.hunting && guide.linkSkills.hunting.length > 0 && (
                <div className="space-y-1">
                  <span className="text-[11px] font-semibold ui-ink-muted">사냥용</span>
                  <OrderedNameList items={guide.linkSkills.hunting} limit={8} />
                </div>
              )}
              {guide.linkSkills.note && (
                <p className="ko-wrap rounded-md border border-[var(--chip-border)] px-2.5 py-1.5 text-xs leading-relaxed ui-ink-sub">
                  <InlineSkillText text={guide.linkSkills.note} skills={inlineSkills} />
                </p>
              )}
            </div>
          )}
          {guide.cores && (
            <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-inset-soft)] p-3.5 space-y-2.5">
              <h4 className="flex items-center gap-1.5 text-sm font-bold ui-ink">
                <Hexagon aria-hidden="true" className="h-4 w-4 text-[var(--accent)]" />
                <span>코어 강화·6차</span>
              </h4>
              {guide.cores.required && guide.cores.required.length > 0 && (
                <div className="space-y-1">
                  <span className="text-[11px] font-semibold ui-ink-muted">필수 코어</span>
                  <OrderedNameList items={guide.cores.required} />
                </div>
              )}
              {guide.cores.priority && guide.cores.priority.length > 0 && (
                <div className="space-y-1">
                  <span className="text-[11px] font-semibold ui-ink-muted">강화 순서</span>
                  <OrderedNameList items={guide.cores.priority} />
                </div>
              )}
              {guide.cores.hexaPriority && guide.cores.hexaPriority.length > 0 && (
                <div className="space-y-1">
                  <span className="text-[11px] font-semibold ui-ink-muted">6차 HEXA 우선순위</span>
                  <OrderedNameList items={guide.cores.hexaPriority} />
                </div>
              )}
              {guide.cores.note && (
                <p className="ko-wrap rounded-md border border-[var(--chip-border)] px-2.5 py-1.5 text-xs leading-relaxed ui-ink-sub">
                  <InlineSkillText text={guide.cores.note} skills={inlineSkills} />
                </p>
              )}
            </div>
          )}
        </div>
        <p className="ko-wrap text-xs ui-ink-muted">
          이 페이지의 <a href="#job-setup-stats-heading" className="font-semibold text-[var(--accent)] underline-offset-2 hover:underline">상위 랭커 세팅 통계</a> 섹션에서 실제 채택률을 함께 참고하세요.
        </p>
      </SectionCard>

      {/* 유틸 */}
      <SectionCard id="guide-utility" title="유틸리티·생존" icon={<ShieldCheck aria-hidden="true" className="h-4 w-4" />}>
        <ul className="grid gap-3 sm:grid-cols-2">
          {guide.utility.map((item) => (
            <li key={item.name} className="rounded-xl border border-[var(--line-inner)] bg-[var(--bg-inset-soft)] p-3.5 space-y-1.5">
              <h4 className="flex items-center gap-2 text-sm font-bold ui-ink ko-heading">
                <SkillIcon url={getSkillIconUrl(item.name)} />
                <span className="min-w-0 truncate">{item.name}</span>
              </h4>
              <p className="ko-wrap text-xs leading-relaxed ui-ink-sub">
                <InlineSkillText text={item.detail} skills={inlineSkills} />
              </p>
            </li>
          ))}
        </ul>
      </SectionCard>

      {/* 사냥·장비 */}
      {(hasLeveling || hasGear) && (
        <SectionCard id="guide-growth" title="사냥·육성·장비" icon={<Map aria-hidden="true" className="h-4 w-4" />}>
          <div className="space-y-4">
            {hasLeveling && (
              <div className="space-y-2">
                {guide.leveling?.grounds && guide.leveling.grounds.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {guide.leveling.grounds.map((g) => (
                      <span key={g} className="story-badge-tag">
                        {g}
                      </span>
                    ))}
                  </div>
                )}
                {guide.leveling?.tips && (
                  <p className="ko-wrap text-sm leading-relaxed ui-ink-sub">
                    <InlineSkillText text={guide.leveling.tips} skills={inlineSkills} />
                  </p>
                )}
              </div>
            )}
            {hasGear && (
              <dl className="rounded-xl border border-[var(--line)] divide-y divide-[var(--line-inner)]">
                {guide.gear?.weapon && (
                  <div className="flex gap-3 px-3.5 py-2.5">
                    <dt className="shrink-0 text-xs font-semibold ui-ink-muted">무기</dt>
                    <dd className="ko-wrap min-w-0 flex-1 text-sm ui-ink">{guide.gear.weapon}</dd>
                  </div>
                )}
                {guide.gear?.secondary && (
                  <div className="flex gap-3 px-3.5 py-2.5">
                    <dt className="shrink-0 text-xs font-semibold ui-ink-muted">보조 무기</dt>
                    <dd className="ko-wrap min-w-0 flex-1 text-sm ui-ink">{guide.gear.secondary}</dd>
                  </div>
                )}
                {guide.gear?.emblem && (
                  <div className="flex gap-3 px-3.5 py-2.5">
                    <dt className="shrink-0 text-xs font-semibold ui-ink-muted">엠블렘</dt>
                    <dd className="ko-wrap min-w-0 flex-1 text-sm ui-ink">{guide.gear.emblem}</dd>
                  </div>
                )}
                {guide.gear?.note && (
                  <div className="px-3.5 py-2.5">
                    <p className="ko-wrap text-xs leading-relaxed ui-ink-sub">
                      <InlineSkillText text={guide.gear.note} skills={inlineSkills} />
                    </p>
                  </div>
                )}
              </dl>
            )}
          </div>
        </SectionCard>
      )}

      {/* 팁 */}
      <SectionCard id="guide-tips" title="실전 팁" icon={<Lightbulb aria-hidden="true" className="h-4 w-4" />}>
        <ul className="space-y-2">
          {guide.tips.map((tip, idx) => (
            <li key={`tip-${idx}`} className="flex items-start gap-2.5 text-sm leading-relaxed">
              <CircleCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-vivid)]" />
              <span className="ko-wrap min-w-0 ui-ink-sub">
                <InlineSkillText text={tip} skills={inlineSkills} />
              </span>
            </li>
          ))}
        </ul>
      </SectionCard>

      {/* 출처 */}
      <SectionCard id="guide-sources" title="출처·참고" icon={<Quote aria-hidden="true" className="h-4 w-4" />}>
        <div className="space-y-3.5">
          <div className="flex flex-wrap gap-2">
            {guide.sources.map((source) => (
              <ExternalSourceLink key={source.url} source={source} />
            ))}
          </div>
          {guide.caution && (
            <p className="ko-wrap rounded-md border border-[var(--tone-warning)] bg-[var(--bg-accent-soft)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--tone-warning)]">
              <Info aria-hidden="true" className="mr-1 inline h-3 w-3" />
              <InlineSkillText text={guide.caution} skills={inlineSkills} />
            </p>
          )}
          <p className="ko-wrap text-xs ui-ink-muted">
            공략에 쓰인 직업 메타 정보는 커뮤니티 게시글 기준이며, 츄츄지지·인벤·티스토리 등에
            게재된 글의 의견을 요약한 것입니다. 밸런스 패치 이후에는 최신 공략을 다시 확인하세요.
          </p>
        </div>
      </SectionCard>
    </section>
  );
}
