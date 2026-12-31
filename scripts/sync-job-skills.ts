import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_JOB_SKILLS_PATH,
  readJobSkillCatalog,
} from "@/lib/jobSkillRepository";
import {
  JobSkillCatalogSchema,
  type JobSkillCatalog,
} from "@/lib/jobSkillSchema";
import {
  syncJobSkillCatalogFromOpenApi,
  type SyncJobSkillCatalogOptions,
} from "@/pipeline/jobSkillCatalog";

export interface SyncJobSkillsCliArgs {
  maxRequestsPerSecond: number;
  date?: string;
  dryRun: boolean;
}

function readFlagValue(argv: string[], flag: string): string | undefined {
  const index = argv.indexOf(flag);
  if (index === -1 || index + 1 >= argv.length) return undefined;
  return argv[index + 1];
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

export function parseSyncJobSkillsArgs(argv: string[]): SyncJobSkillsCliArgs {
  return {
    maxRequestsPerSecond: parsePositiveNumber(
      readFlagValue(argv, "--max-rps"),
      4,
      "--max-rps",
    ),
    date: readFlagValue(argv, "--date"),
    dryRun: argv.includes("--dry-run"),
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

export async function runSyncJobSkills(options: {
  skillsPath?: string;
  skillIconsPath?: string;
  dryRun: boolean;
  syncOptions?: Omit<SyncJobSkillCatalogOptions, "previousCatalog">;
}): Promise<{
  catalog: JobSkillCatalog;
  skillCount: number;
  skillIconCount: number;
  failures: Array<{ slug: string; error: string }>;
}> {
  const skillsPath = options.skillsPath ?? DEFAULT_JOB_SKILLS_PATH;
  const skillIconsPath =
    options.skillIconsPath ??
    path.resolve(process.cwd(), "data/jobs/skill-icons.json");

  const previousCatalog = await readJobSkillCatalog(skillsPath);
  const { catalog: rawCatalog, skillIcons, failures } =
    await syncJobSkillCatalogFromOpenApi({
      ...options.syncOptions,
      previousCatalog:
        Object.keys(previousCatalog.jobs).length > 0
          ? previousCatalog
          : null,
    });

  const catalog = JobSkillCatalogSchema.parse(rawCatalog);
  const skillCount = Object.values(catalog.jobs).reduce(
    (sum, entry) => sum + entry.skills.length,
    0,
  );
  let mergedIconCount = Object.keys(skillIcons).length;

  if (!options.dryRun) {
    await atomicWriteJson(skillsPath, catalog);

    if (Object.keys(skillIcons).length > 0) {
      const existingIcons = await readExistingSkillIcons(skillIconsPath);
      const merged: Record<string, string> = {
        ...existingIcons,
        ...skillIcons,
      };
      const sortedEntries = Object.entries(merged).sort(([a], [b]) =>
        a.localeCompare(b, "ko"),
      );
      mergedIconCount = sortedEntries.length;
      await atomicWriteJson(
        skillIconsPath,
        Object.fromEntries(sortedEntries),
      );
    }
  }

  return { catalog, skillCount, skillIconCount: mergedIconCount, failures };
}

async function main(): Promise<void> {
  const args = parseSyncJobSkillsArgs(process.argv.slice(2));
  const { catalog, skillCount, skillIconCount, failures } =
    await runSyncJobSkills({
      dryRun: args.dryRun,
      syncOptions: {
        maxRequestsPerSecond: args.maxRequestsPerSecond,
        date: args.date,
      },
    });

  for (const failure of failures) {
    console.warn(`[sync-job-skills] 건너뜀 ${failure.slug}: ${failure.error}`);
  }
  const jobCount = Object.keys(catalog.jobs).length;
  console.log(
    `[sync-job-skills] ${args.dryRun ? "DRY RUN" : "저장 완료"}: 직업 ${jobCount}개, 스킬 ${skillCount}개, 스킬 아이콘 ${skillIconCount}개 (${catalog.updatedAt.slice(0, 10)})`,
  );
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main().catch((err) => {
    console.error("[sync-job-skills] 오류:", err);
    process.exit(1);
  });
}
