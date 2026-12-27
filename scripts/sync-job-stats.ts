import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_JOB_STATS_PATH,
  readJobStatsStore,
} from "@/lib/jobStatsRepository";
import { JobStatsStoreSchema, type JobStatsStore } from "@/lib/jobStatsSchema";
import {
  syncJobStatsFromOpenApi,
  type SyncJobStatsOptions,
} from "@/pipeline/jobStatsAggregator";

export interface SyncJobStatsCliArgs {
  samplePerJob: number;
  minLevel: number;
  maxRequestsPerSecond: number;
  maxRankingPages: number;
  date?: string;
  snapshotLabel?: string;
  dryRun: boolean;
  skipIcons: boolean;
}

function readFlagValue(argv: string[], flag: string): string | undefined {
  const index = argv.indexOf(flag);
  if (index === -1 || index + 1 >= argv.length) return undefined;
  return argv[index + 1];
}

function parsePositiveInt(
  raw: string | undefined,
  fallback: number,
  flag: string,
): number {
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${flag} 옵션은 양의 정수여야 합니다: "${raw}"`);
  }
  return parsed;
}

function parsePositiveNumber(
  raw: string | undefined,
  fallback: number,
  flag: string,
): number {
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${flag} 옵션은 양수여야 합니다: "${raw}"`);
  }
  return parsed;
}

export function parseSyncJobStatsArgs(argv: string[]): SyncJobStatsCliArgs {
  return {
    samplePerJob: parsePositiveInt(
      readFlagValue(argv, "--sample-per-job"),
      100,
      "--sample-per-job",
    ),
    minLevel: parsePositiveInt(
      readFlagValue(argv, "--min-level"),
      260,
      "--min-level",
    ),
    maxRequestsPerSecond: parsePositiveNumber(
      readFlagValue(argv, "--max-rps"),
      4,
      "--max-rps",
    ),
    maxRankingPages: parsePositiveInt(
      readFlagValue(argv, "--max-pages"),
      50,
      "--max-pages",
    ),
    date: readFlagValue(argv, "--date"),
    snapshotLabel: readFlagValue(argv, "--snapshot-label"),
    dryRun: argv.includes("--dry-run"),
    skipIcons: argv.includes("--skip-icons"),
  };
}

async function atomicWriteJson(
  filePath: string,
  payload: unknown,
): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, "utf-8");
  await rename(tmpPath, filePath);
}

async function readExistingSkillIcons(
  filePath: string,
): Promise<Record<string, string>> {
  try {
    const raw = await readFile(filePath, "utf-8");
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (typeof value === "string" && value.trim()) {
        out[key] = value.trim();
      }
    }
    return out;
  } catch (err) {
    if ((err as { code?: unknown }).code === "ENOENT") return {};
    throw err;
  }
}

export async function runSyncJobStats(options: {
  statsPath?: string;
  skillIconsPath?: string;
  dryRun: boolean;
  skipIcons?: boolean;
  syncOptions?: Omit<SyncJobStatsOptions, "previousStore">;
}): Promise<{ store: JobStatsStore; skillIconCount: number }> {
  const statsPath = options.statsPath ?? DEFAULT_JOB_STATS_PATH;
  const skillIconsPath =
    options.skillIconsPath ??
    path.resolve(process.cwd(), "data/jobs/skill-icons.json");

  const previousStore = await readJobStatsStore(statsPath);
  const { store: rawStore, skillIcons } = await syncJobStatsFromOpenApi({
    ...options.syncOptions,
    previousStore: previousStore.totalSampleCount > 0 ? previousStore : null,
  });

  const store = JobStatsStoreSchema.parse(rawStore);
  let mergedIconCount = Object.keys(skillIcons).length;

  if (!options.dryRun) {
    await atomicWriteJson(statsPath, store);

    if (!options.skipIcons && Object.keys(skillIcons).length > 0) {
      const existingIcons = await readExistingSkillIcons(skillIconsPath);
      const merged: Record<string, string> = {
        ...existingIcons,
        ...skillIcons,
      };
      const sortedEntries = Object.entries(merged).sort(([a], [b]) =>
        a.localeCompare(b, "ko"),
      );
      const sortedIcons = Object.fromEntries(sortedEntries);
      mergedIconCount = sortedEntries.length;
      await atomicWriteJson(skillIconsPath, sortedIcons);
    }
  }

  return { store, skillIconCount: mergedIconCount };
}

async function main(): Promise<void> {
  const args = parseSyncJobStatsArgs(process.argv.slice(2));
  const { store, skillIconCount } = await runSyncJobStats({
    dryRun: args.dryRun,
    skipIcons: args.skipIcons,
    syncOptions: {
      samplePerJob: args.samplePerJob,
      minLevel: args.minLevel,
      maxRequestsPerSecond: args.maxRequestsPerSecond,
      maxRankingPages: args.maxRankingPages,
      date: args.date,
      snapshotLabel: args.snapshotLabel,
    },
  });

  const jobCount = Object.keys(store.jobs).length;
  console.log(
    `[sync-job-stats] ${args.dryRun ? "DRY RUN" : "저장 완료"}: 직업 ${jobCount}개, 총 표본 ${store.totalSampleCount}명, 스킬 아이콘 ${skillIconCount}개 (${store.snapshotLabel})`,
  );
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main().catch((err) => {
    console.error("[sync-job-stats] 오류:", err);
    process.exit(1);
  });
}
