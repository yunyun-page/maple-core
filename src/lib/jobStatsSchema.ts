import { z } from "zod";

export const AdoptionStatItemSchema = z.object({
  name: z.string().min(1),
  pct: z.number().min(0).max(100),
  count: z.number().int().nonnegative(),
  deltaPct: z.number().min(-100).max(100).nullable().optional(),
});
export type AdoptionStatItem = z.infer<typeof AdoptionStatItemSchema>;

export const JobSetupStatsSchema = z.object({
  slug: z.string().min(1),
  jobName: z.string().min(1),
  populationSharePct: z.number().min(0).max(100),
  populationRank: z.number().int().positive(),
  sampleSize: z.number().int().nonnegative(),
  minLevel: z.number().int().nonnegative(),
  linkSkillsBoss: z.array(AdoptionStatItemSchema).max(20),
  abilityOptions: z.array(AdoptionStatItemSchema).max(20),
  hyperPassives: z.array(AdoptionStatItemSchema).max(15),
  hexaCores: z.array(AdoptionStatItemSchema).max(15),
  hyperStats: z.array(AdoptionStatItemSchema).max(20).default([]),
  vCores: z.array(AdoptionStatItemSchema).max(20).default([]),
  hexaStats: z.array(AdoptionStatItemSchema).max(20).default([]),
  updatedAt: z.string(),
});
export type JobSetupStats = z.infer<typeof JobSetupStatsSchema>;

export const JobStatsStoreSchema = z.object({
  updatedAt: z.string(),
  snapshotLabel: z.string(),
  totalSampleCount: z.number().int().nonnegative(),
  sourceNote: z.string(),
  jobs: z.record(z.string(), JobSetupStatsSchema),
});
export type JobStatsStore = z.infer<typeof JobStatsStoreSchema>;
