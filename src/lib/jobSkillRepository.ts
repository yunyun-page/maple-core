import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  JobSkillCatalogSchema,
  createEmptyJobSkillCatalog,
  type JobSkillCatalog,
  type JobSkillCatalogEntry,
} from "./jobSkillSchema";

export const DEFAULT_JOB_SKILLS_PATH = path.resolve(
  process.cwd(),
  "data/jobs/skills.json",
);

function isEnoent(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: unknown }).code === "ENOENT"
  );
}

export async function readJobSkillCatalog(
  filePath = DEFAULT_JOB_SKILLS_PATH,
): Promise<JobSkillCatalog> {
  try {
    const raw = await readFile(filePath, "utf-8");
    return JobSkillCatalogSchema.parse(JSON.parse(raw));
  } catch (err) {
    if (isEnoent(err)) return createEmptyJobSkillCatalog();
    throw err;
  }
}

let defaultCatalogCache: Promise<JobSkillCatalog> | null = null;

function readDefaultJobSkillCatalogCached(): Promise<JobSkillCatalog> {
  if (!defaultCatalogCache) {
    defaultCatalogCache = readJobSkillCatalog(DEFAULT_JOB_SKILLS_PATH).catch(
      (err) => {
        defaultCatalogCache = null;
        throw err;
      },
    );
  }
  return defaultCatalogCache;
}

export function resetJobSkillRepositoryCache(): void {
  defaultCatalogCache = null;
}

export async function getJobSkillCatalog(
  slug: string,
  filePath?: string,
): Promise<JobSkillCatalogEntry | null> {
  const store =
    filePath !== undefined
      ? await readJobSkillCatalog(filePath)
      : await readDefaultJobSkillCatalogCached();
  return store.jobs[slug] ?? null;
}
