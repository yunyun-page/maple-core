import { z } from "zod";
import { isAllowedNexonNoticeUrl } from "./schema";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_RE =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/;

export function isIsoDateString(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export function isIsoDateOrDateTimeString(value: string): boolean {
  if (isIsoDateString(value)) return true;
  if (!ISO_DATETIME_RE.test(value)) return false;
  const datePart = value.slice(0, 10);
  return isIsoDateString(datePart);
}

export function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export const MapleEventStatusSchema = z.enum([
  "active",
  "exchange_only",
  "ended",
]);
export type MapleEventStatus = z.infer<typeof MapleEventStatusSchema>;

export const MapleEventCategorySchema = z.enum(["game", "cashshop"]);
export type MapleEventCategory = z.infer<typeof MapleEventCategorySchema>;

export const MapleEventSourceBoardSchema = z.enum(["event", "cashshop"]);
export type MapleEventSourceBoard = z.infer<typeof MapleEventSourceBoardSchema>;

export const MapleEventCostTypeSchema = z.enum([
  "free",
  "partial_paid",
  "paid",
  "meso_or_point",
]);
export type MapleEventCostType = z.infer<typeof MapleEventCostTypeSchema>;

const IsoDateSchema = z
  .string()
  .refine(isIsoDateString, "invalid YYYY-MM-DD date");

const IsoDateOrDateTimeSchema = z
  .string()
  .refine(isIsoDateOrDateTimeString, "invalid ISO date or datetime");

const IsoTimestampSchema = z
  .string()
  .refine(isIsoDateOrDateTimeString, "invalid ISO timestamp");

const HttpsUrlSchema = z.url().refine(isHttpsUrl, "https URL only");

export const MapleEventItemSchema = z.object({
  noticeId: z.number().int().positive(),
  sourceBoard: MapleEventSourceBoardSchema.optional(),
  eventCategory: MapleEventCategorySchema.optional(),
  title: z.string().min(1).max(300),
  url: z
    .url()
    .refine(isAllowedNexonNoticeUrl, "https://maplestory.nexon.com URL only"),
  thumbnailUrl: HttpsUrlSchema.optional(),
  posterImages: z.array(HttpsUrlSchema).max(6).optional(),
  publishedAt: IsoDateSchema,
  eventStart: IsoDateOrDateTimeSchema.nullable(),
  eventEnd: IsoDateOrDateTimeSchema.nullable(),
  exchangeEnd: IsoDateOrDateTimeSchema.nullable(),
  exchangeEvidence: z.string().max(400).nullable(),
  summaryLines: z.array(z.string().max(240)).max(5),
  tasks: z.array(z.string().max(200)).max(5).optional(),
  specRewards: z.array(z.string().max(200)).max(6).optional(),
  cosmeticRewards: z.array(z.string().max(200)).max(6).optional(),
  costType: MapleEventCostTypeSchema.optional(),
  costSummary: z.string().max(240).nullable().optional(),
  rewards: z.array(z.string().max(200)).max(6).optional(),
  requirements: z.array(z.string().max(200)).max(5),
  contentHash: z.string().max(128).optional(),
  summarySource: z.enum(["ai", "rule"]).optional(),
  seriesKey: z.string().max(120).optional(),
  archivedAt: z.string().nullable().optional(),
  updatedAt: IsoTimestampSchema,
});
export type MapleEventItem = z.infer<typeof MapleEventItemSchema>;

export const MapleEventStoreSchema = z.object({
  updatedAt: IsoTimestampSchema,
  events: z.array(MapleEventItemSchema),
});
export type MapleEventStore = z.infer<typeof MapleEventStoreSchema>;
