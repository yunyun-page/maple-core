import { z } from "zod";

export const MinorPatchBulletCategorySchema = z.enum([
  "bugfix",
  "change",
  "notice",
]);

export const MinorPatchBulletSchema = z.object({
  text: z.string(),
  tags: z.array(z.string()),
  category: MinorPatchBulletCategorySchema,
});
export type MinorPatchBullet = z.infer<typeof MinorPatchBulletSchema>;

export const MinorPatchEntrySchema = z.object({
  noticeId: z.number().int().positive(),
  baseVersion: z.string(),
  minorSeq: z.number().int().nonnegative().nullable(),
  title: z.string(),
  url: z.string(),
  publishedAt: z.string(),
  appliedAtLabel: z.string().optional(),
  bullets: z.array(MinorPatchBulletSchema),
});
export type MinorPatchEntry = z.infer<typeof MinorPatchEntrySchema>;

export const MinorPatchTimelineSchema = z.object({
  patchId: z.string(),
  version: z.string(),
  latestMinorSeq: z.number().int().nonnegative().nullable(),
  latestUpdatedLabel: z.string().nullable(),
  entries: z.array(MinorPatchEntrySchema),
  updatedAt: z.string(),
});
export type MinorPatchTimeline = z.infer<typeof MinorPatchTimelineSchema>;

export const PatchReaderSectionSchema = z.object({
  id: z.string(),
  title: z.string(),
  noticeTitle: z.string().optional(),
  html: z.string(),
  textLength: z.number().int().nonnegative(),
});
export type PatchReaderSection = z.infer<typeof PatchReaderSectionSchema>;

export const PatchReaderDocumentSchema = z.object({
  patchId: z.string(),
  version: z.string(),
  title: z.string(),
  sourceNotices: z.array(
    z.object({
      title: z.string(),
      url: z.string(),
    }),
  ),
  sections: z.array(PatchReaderSectionSchema),
  generatedAt: z.string(),
});
export type PatchReaderDocument = z.infer<typeof PatchReaderDocumentSchema>;
