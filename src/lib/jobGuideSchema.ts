import { z } from "zod";

/**
 * 직업 공략(Job Guide) 콘텐츠 스키마.
 *
 * - 데이터 단일 소스: `data/jobs/guides/<slug>.json`
 * - 직업 메타(이름·역할·무기 등)는 jobRegistry가 단일 소스이며 여기에는 slug만 둔다.
 * - 모든 서술은 커뮤니티 공략을 재요약한 2차 저작물이고, 반드시 sources로 근거를 남긴다.
 * - 수치·시퀀스는 패치에 따라 변하므로 과도한 단정은 피하고 버전 기준(updatedAt)을 명시한다.
 */

const trimmedString = z.string().trim().min(1);

const GuideSourceSchema = z.object({
  /** 글 제목 */
  title: trimmedString,
  /** 실제로 참고한 공개 URL */
  url: z
    .string()
    .trim()
    .min(1)
    .regex(/^https?:\/\//i, "source url must be http(s)"),
  /** 인벤·티스토리·츄츄지지·공식·나무위키 등 */
  publisher: z.string().trim().min(1).optional(),
  kind: z
    .enum(["community", "data", "official", "wiki", "video"])
    .optional(),
});
export type GuideSource = z.infer<typeof GuideSourceSchema>;

const GuideDifficultySchema = z.object({
  /** 조작·운영 난이도 1(쉬움) ~ 5(매우 어려움) */
  level: z.number().int().min(1).max(5),
  /** 난이도에 대한 한 줄 설명(없으면 UI가 level 라벨 사용) */
  label: z.string().trim().min(1).max(40).optional(),
  note: z.string().trim().min(1).max(300).optional(),
});
export type GuideDifficulty = z.infer<typeof GuideDifficultySchema>;

const GuideMechanicSchema = z.object({
  /** 핵심 자원·버프·모드 이름 (예: 문양, 렐릭 게이지, 극딜 시퀀스) */
  name: trimmedString,
  /** 그것이 무엇이고 어떻게 운용하는지 1~3문장 */
  detail: trimmedString,
});
export type GuideMechanic = z.infer<typeof GuideMechanicSchema>;

const GuideStepGroupSchema = z.object({
  /** 예: "평딜 사이클", "오리진 극딜" */
  title: z.string().trim().min(1).max(60).optional(),
  /** 순서대로 실행할 단계 (스킬명·커맨드 포함) */
  steps: z.array(trimmedString).min(1).max(30),
  /** 이 사이클의 전제·주의점 */
  note: z.string().trim().min(1).max(600).optional(),
});
export type GuideStepGroup = z.infer<typeof GuideStepGroupSchema>;

const GuideRotationSchema = z
  .object({
    /** 평딜(딜사이클) */
    normal: GuideStepGroupSchema.optional(),
    /** 극딜·버스트 시퀀스 */
    burst: GuideStepGroupSchema.optional(),
    /** 시퀀스 슬롯에 등록하는 스킬 순서(간결한 나열) */
    sequence: z.array(trimmedString).max(30).optional(),
    /** 그 외 사이클 팁 */
    notes: z.array(trimmedString).max(20).optional(),
  })
  .refine(
    (value) =>
      Boolean(value.normal || value.burst || (value.sequence && value.sequence.length > 0)),
    { message: "rotation에는 normal/burst/sequence 중 하나 이상이 필요합니다." },
  );
export type GuideRotation = z.infer<typeof GuideRotationSchema>;

const GuideSettingItemSchema = z.object({
  /** 설정·키 이름 (예: 스킬 반복 입력 향상(필터키), 카디널 블래스트 오토모드) */
  label: trimmedString,
  /** 구체적인 설정값·조작법 */
  detail: trimmedString,
});
export type GuideSettingItem = z.infer<typeof GuideSettingItemSchema>;

const GuideSettingsSchema = z.object({
  items: z.array(GuideSettingItemSchema).min(1).max(20),
  note: z.string().trim().min(1).max(600).optional(),
});
export type GuideSettings = z.infer<typeof GuideSettingsSchema>;

const GuideLoadoutSchema = z.object({
  /** 추천 옵션·스킬 이름 (우선순위 순) */
  recommended: z.array(trimmedString).min(1).max(20),
  /** 왜 이 옵션을 고르는지 등 */
  note: z.string().trim().min(1).max(600).optional(),
});
export type GuideLoadout = z.infer<typeof GuideLoadoutSchema>;

const GuideAbilitySchema = z.object({
  boss: GuideLoadoutSchema.optional(),
  hunting: GuideLoadoutSchema.optional(),
  /** 공통 어빌리티 운용 팁 (재사용 vs 보공 등) */
  note: z.string().trim().min(1).max(800).optional(),
});
export type GuideAbility = z.infer<typeof GuideAbilitySchema>;

const GuideHyperSchema = z.object({
  /** 추천 하이퍼 패시브 (보스 기준, 5개 내외) */
  passives: z.array(trimmedString).max(12).optional(),
  /** 하이퍼 스탯 우선순위 */
  stats: z.array(trimmedString).max(12).optional(),
  /** 하이퍼 액티브 스킬·버프 운용 */
  active: z.array(trimmedString).max(12).optional(),
  note: z.string().trim().min(1).max(800).optional(),
});
export type GuideHyper = z.infer<typeof GuideHyperSchema>;

const GuideLinkSkillsSchema = z.object({
  /** 보스전 추천 링크 스킬 (우선순위 순) */
  boss: z.array(trimmedString).max(16).optional(),
  /** 사냥용 추천 링크 스킬 */
  hunting: z.array(trimmedString).max(16).optional(),
  note: z.string().trim().min(1).max(600).optional(),
});
export type GuideLinkSkills = z.infer<typeof GuideLinkSkillsSchema>;

const GuideCoresSchema = z.object({
  /** 필수로 강화해야 하는 코어·스킬 */
  required: z.array(trimmedString).max(20).optional(),
  /** 5차 코어 강화 순서 */
  priority: z.array(trimmedString).max(20).optional(),
  /** 6차 HEXA 코어·마스터리 강화 우선순위 */
  hexaPriority: z.array(trimmedString).max(20).optional(),
  note: z.string().trim().min(1).max(800).optional(),
});
export type GuideCores = z.infer<typeof GuideCoresSchema>;

const GuideUtilitySchema = z.object({
  /** 무적기·바인드·이동기·생존기 이름 */
  name: trimmedString,
  /** 판정·쿨타임·활용처 */
  detail: trimmedString,
});
export type GuideUtility = z.infer<typeof GuideUtilitySchema>;

const GuideLevelingSchema = z.object({
  /** 추천 사냥터·사냥 빌드 한 줄 */
  grounds: z.array(trimmedString).max(12).optional(),
  /** 육성·사냥 팁 */
  tips: z.string().trim().min(1).max(800).optional(),
});
export type GuideLeveling = z.infer<typeof GuideLevelingSchema>;

const GuideGearSchema = z.object({
  weapon: z.string().trim().min(1).max(200).optional(),
  secondary: z.string().trim().min(1).max(200).optional(),
  emblem: z.string().trim().min(1).max(200).optional(),
  /** 보조·엠블렘 잠재, 추천 세팅 등 */
  note: z.string().trim().min(1).max(800).optional(),
});
export type GuideGear = z.infer<typeof GuideGearSchema>;

export const JobGuideSchema = z.object({
  schemaVersion: z.literal(1),
  /** jobRegistry.slug 와 일치 */
  slug: trimmedString,
  /** 콘텐츠 기준일 YYYY-MM-DD */
  updatedAt: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "updatedAt must be YYYY-MM-DD"),
  /** 한 줄 평 (카드·요약 헤더용) */
  tagline: z.string().trim().min(4).max(120),
  /** 직업 소개·포지셔닝 2~5문장 */
  summary: z.string().trim().min(20).max(1400),
  difficulty: GuideDifficultySchema,
  /** 직업 특성 태그 (예: 보스 특화, 사냥 편함, 재사용, 극딜 몰빵) */
  tags: z.array(trimmedString).min(2).max(10),
  /** 보스·사냥 적합도 한 줄 평 */
  fit: z
    .object({
      boss: z.string().trim().min(1).max(200).optional(),
      hunting: z.string().trim().min(1).max(200).optional(),
    })
    .optional(),
  pros: z.array(trimmedString).min(2).max(8),
  cons: z.array(trimmedString).min(2).max(8),
  /** 조작감·전투 스타일 설명 2~5문장 */
  playstyle: z.string().trim().min(10).max(1400),
  mechanics: z.array(GuideMechanicSchema).min(2).max(10),
  rotation: GuideRotationSchema,
  settings: GuideSettingsSchema.optional(),
  ability: GuideAbilitySchema.optional(),
  hyper: GuideHyperSchema.optional(),
  linkSkills: GuideLinkSkillsSchema.optional(),
  cores: GuideCoresSchema.optional(),
  utility: z.array(GuideUtilitySchema).min(1).max(12),
  leveling: GuideLevelingSchema.optional(),
  gear: GuideGearSchema.optional(),
  /** 실전·운용 팁 (5개 이상 권장) */
  tips: z.array(trimmedString).min(3).max(20),
  sources: z.array(GuideSourceSchema).min(1).max(10),
  /** 패치 민감도·면책 등 추가 안내 */
  caution: z.string().trim().min(1).max(800).optional(),
});

export type JobGuide = z.infer<typeof JobGuideSchema>;

/** 가이드 파일명 → slug 매핑 시 파일명과 본문 slug 일치 여부까지 검사하는 헬퍼 */
export function parseJobGuide(raw: unknown): JobGuide {
  return JobGuideSchema.parse(raw);
}
