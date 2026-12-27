import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  JobStatsStoreSchema,
  type JobSetupStats,
  type JobStatsStore,
} from "./jobStatsSchema";

export const DEFAULT_JOB_STATS_PATH = path.resolve(
  process.cwd(),
  "data/jobs/stats.json",
);

export const DEFAULT_JOB_STATS_SOURCE_NOTE =
  "Data based on NEXON Open API (서비스 단계 APP 등록 후 주 1회 자동 집계)";

export function createEmptyJobStatsStore(): JobStatsStore {
  return {
    updatedAt: "",
    snapshotLabel: "초기 스냅샷 대기",
    totalSampleCount: 0,
    sourceNote: DEFAULT_JOB_STATS_SOURCE_NOTE,
    jobs: {},
  };
}

function isEnoent(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: unknown }).code === "ENOENT"
  );
}

export async function readJobStatsStore(
  filePath = DEFAULT_JOB_STATS_PATH,
): Promise<JobStatsStore> {
  try {
    const raw = await readFile(filePath, "utf-8");
    return JobStatsStoreSchema.parse(JSON.parse(raw));
  } catch (err) {
    if (isEnoent(err)) return createEmptyJobStatsStore();
    throw err;
  }
}

let defaultStoreCache: Promise<JobStatsStore> | null = null;

function readDefaultJobStatsStoreCached(): Promise<JobStatsStore> {
  if (!defaultStoreCache) {
    defaultStoreCache = readJobStatsStore(DEFAULT_JOB_STATS_PATH).catch(
      (err) => {
        defaultStoreCache = null;
        throw err;
      },
    );
  }
  return defaultStoreCache;
}

export function resetJobStatsRepositoryCache(): void {
  defaultStoreCache = null;
}

export async function getJobSetupStats(
  slug: string,
  filePath?: string,
): Promise<JobSetupStats | null> {
  const store =
    filePath !== undefined
      ? await readJobStatsStore(filePath)
      : await readDefaultJobStatsStoreCached();
  return store.jobs[slug] ?? null;
}
