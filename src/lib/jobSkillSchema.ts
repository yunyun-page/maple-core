import { z } from "zod";

/**
 * 직업별 공식 스킬 도감.
 * - 데이터 단일 소스: `data/jobs/skills.json`
 * - `scripts/sync-job-skills.ts`가 Nexon Open API `/character/skill`의
 *   전 직업 차수(0~6차, 하이퍼 패시브/액티브)를 한 직업당 한 캐릭터로 수집한다.
 */
export const OFFICIAL_SKILL_GRADES = [
  "0",
  "1",
  "1.5",
  "2",
  "2.5",
  "3",
  "4",
  "hyperpassive",
  "hyperactive",
  "5",
  "6",
] as const;
export type OfficialSkillGrade = (typeof OFFICIAL_SKILL_GRADES)[number];

const trimmedString = z.string().trim().min(1);

export const OfficialSkillSchema = z.object({
  name: trimmedString,
  grade: z.enum(OFFICIAL_SKILL_GRADES),
  icon: z
    .string()
    .trim()
    .regex(/^https:\/\//i, "skill icon must be https")
    .optional(),
  description: z.string().trim().min(1).max(400).optional(),
});
export type OfficialSkill = z.infer<typeof OfficialSkillSchema>;

export const JobSkillCatalogEntrySchema = z.object({
  jobName: trimmedString,
  skills: z.array(OfficialSkillSchema).max(400),
});
export type JobSkillCatalogEntry = z.infer<typeof JobSkillCatalogEntrySchema>;

export const JobSkillCatalogSchema = z.object({
  schemaVersion: z.literal(1),
  updatedAt: z.string().trim(),
  sourceNote: trimmedString,
  jobs: z.record(z.string(), JobSkillCatalogEntrySchema),
});
export type JobSkillCatalog = z.infer<typeof JobSkillCatalogSchema>;

export function createEmptyJobSkillCatalog(): JobSkillCatalog {
  return {
    schemaVersion: 1,
    updatedAt: "",
    sourceNote: "Data based on NEXON Open API",
    jobs: {},
  };
}
