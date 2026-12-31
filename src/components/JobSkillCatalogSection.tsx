import { BookOpen } from "lucide-react";
import {
  OFFICIAL_SKILL_GRADES,
  type JobSkillCatalogEntry,
  type OfficialSkillGrade,
} from "@/lib/jobSkillSchema";
import { SkillIcon } from "./SkillIcon";

interface JobSkillCatalogSectionProps {
  catalog: JobSkillCatalogEntry;
}

const GRADE_LABELS: Record<OfficialSkillGrade, string> = {
  "0": "0차",
  "1": "1차",
  "1.5": "1.5차",
  "2": "2차",
  "2.5": "2.5차",
  "3": "3차",
  "4": "4차",
  hyperpassive: "하이퍼 패시브",
  hyperactive: "하이퍼 액티브",
  "5": "5차",
  "6": "6차",
};

export function JobSkillCatalogSection({ catalog }: JobSkillCatalogSectionProps) {
  const groups = OFFICIAL_SKILL_GRADES.map((grade) => ({
    grade,
    skills: catalog.skills.filter((skill) => skill.grade === grade),
  })).filter((group) => group.skills.length > 0);

  if (groups.length === 0) return null;

  return (
    <section
      id="job-skills"
      aria-labelledby="job-skills-heading"
      className="space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5 ui-divider">
        <h2
          id="job-skills-heading"
          className="ko-heading inline-flex items-center gap-2 text-lg font-bold tracking-[-0.02em] ui-ink"
        >
          <BookOpen
            aria-hidden="true"
            className="h-4.5 w-4.5 text-[var(--accent)]"
          />
          <span>공식 스킬 정보</span>
        </h2>
        <span className="text-[11px] ui-ink-muted">
          Data based on NEXON Open API · {catalog.jobName}
        </span>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {groups.map(({ grade, skills }) => (
          <article
            key={grade}
            className="rounded-2xl border border-[var(--line)] bg-[var(--bg-card)] p-4 sm:p-5 space-y-3"
          >
            <header className="flex items-center justify-between gap-2 border-b pb-2.5 ui-divider">
              <h3 className="ko-heading text-sm font-bold ui-ink">
                {GRADE_LABELS[grade]}
              </h3>
              <span className="shrink-0 rounded-md bg-[var(--pill-bg)] px-2 py-0.5 text-[11px] font-bold tabular-nums text-[var(--pill-ink)]">
                {skills.length}개
              </span>
            </header>
            <ul className="space-y-2.5">
              {skills.map((skill) => (
                <li
                  key={`${grade}-${skill.name}`}
                  className="flex items-start gap-2.5"
                >
                  <SkillIcon url={skill.icon} />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="ko-wrap text-sm font-semibold ui-ink">
                      {skill.name}
                    </p>
                    {skill.description && (
                      <p className="ko-wrap text-xs leading-relaxed ui-ink-sub">
                        {skill.description}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </section>
  );
}
