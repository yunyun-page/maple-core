import type { MinorPatchBulletView } from "./patchAuxData";

export type JobRole =
  | "전사"
  | "마법사"
  | "궁수"
  | "도적"
  | "해적"
  | "하이브리드";

export interface JobMeta {
  /** Official Nexon N23Job numeric ID (1..43, 45..49). */
  id: number;
  /** URL-safe kebab-case slug used in /jobs/[slug]. */
  slug: string;
  /** Canonical Korean job name. */
  name: string;
  /** Spacing variants, legacy labels, and community abbreviations. */
  aliases: readonly string[];
  /** Faction / branch (모험가, 시그너스 기사단, 영웅, 레지스탕스, 노바, 레프, 아니마 등). */
  branch: string;
  role: JobRole;
  mainStat: string;
  weapon: string;
  officialUrl: string;
  /** Local optimized asset path (/images/jobs/<slug>.png) or official HTTPS fallback. */
  avatarUrl: string;
  /** Official character illustration URL. */
  bannerUrl: string;
}

export type SkillChangeKind = "numeric" | "functional" | "bugfix";

export interface NumericDiffToken {
  from: string;
  to: string;
  direction: "up" | "down" | "change";
}

export interface SkillChangeBullet {
  text: string;
  kind: SkillChangeKind;
  numericDiffs: NumericDiffToken[];
}

export interface SkillChangeCard {
  skillName: string;
  iconUrl?: string;
  bullets: SkillChangeBullet[];
  kinds: SkillChangeKind[];
  devComment?: string;
}

export interface JobPatchEntry {
  patchId: string;
  version: string;
  server: "live" | "test";
  publishedAt: string;
  sourceUrl: string;
  skills: SkillChangeCard[];
  devComments: string[];
  numericCount: number;
  functionalCount: number;
  bugfixCount: number;
  totalCount: number;
}

export interface JobMinorFixEntry {
  patchId: string;
  version: string;
  minorSeq: number | null;
  title: string;
  url: string;
  publishedAt: string;
  appliedAtLabel?: string;
  bullets: MinorPatchBulletView[];
}

export interface PatchJobSummaryRow {
  slug: string;
  numericCount: number;
  numericUpCount?: number;
  numericDownCount?: number;
  functionalCount: number;
  bugfixCount: number;
  totalCount: number;
  skillNames: string[];
}

export interface PatchCommonChange {
  title: string;
  bullets: SkillChangeBullet[];
  devComment?: string;
}

export interface PatchJobBalanceReport {
  patchId: string;
  version: string;
  server: "live" | "test";
  publishedAt: string;
  title: string;
  sourceUrl: string;
  jobs: Record<string, JobPatchEntry>;
  commonChanges: PatchCommonChange[];
}

export interface JobsHubPatchOption {
  patchId: string;
  version: string;
  server: "live" | "test";
  publishedAt: string;
  title: string;
  sourceUrl: string;
  changedJobCount: number;
  numericJobCount: number;
  commonChanges: PatchCommonChange[];
  jobRows: Record<string, PatchJobSummaryRow>;
}

export interface JobsHubData {
  jobs: JobMeta[];
  patches: JobsHubPatchOption[];
  latestPatchId: string | null;
  minorCountsBySlug: Record<string, number>;
}

export interface JobDetailData {
  job: JobMeta;
  history: JobPatchEntry[];
  minorFixes: JobMinorFixEntry[];
}
