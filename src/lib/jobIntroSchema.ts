import { z } from "zod";

/**
 * 메이플스토리 공식 가이드(N23Job) 직업소개 페이지에서 수집한 메타데이터.
 * - 데이터 단일 소스: `data/jobs/official-intro.json`
 * - `scripts/sync-job-intro.ts`가 48직업 페이지를 파싱해 생성한다.
 */
const trimmedString = z.string().trim().min(1);

export const JobOfficialIntroSchema = z.object({
  officialId: z.number().int().positive(),
  slug: trimmedString,
  name: trimmedString,
  branch: trimmedString,
  /** 공식 캐치프레이즈 (예: "전투의 극의") */
  tagline: trimmedString,
  /** 공식 직업 소개문 */
  description: trimmedString,
  /** 공식 표기 최고레벨 (예: "Lv.350") */
  maxLevel: trimmedString,
  mainStat: trimmedString,
  weapon: trimmedString,
  sourceUrl: z
    .string()
    .trim()
    .regex(/^https:\/\/maplestory\.nexon\.com\/Guide\/N23Job\/View\/\d+$/, "official N23Job url only"),
});
export type JobOfficialIntro = z.infer<typeof JobOfficialIntroSchema>;

export const JobIntroStoreSchema = z.object({
  schemaVersion: z.literal(1),
  updatedAt: z.string().trim().min(1),
  sourceNote: trimmedString,
  jobs: z.record(z.string(), JobOfficialIntroSchema),
});
export type JobIntroStore = z.infer<typeof JobIntroStoreSchema>;
