import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  JobIntroStoreSchema,
  type JobIntroStore,
  type JobOfficialIntro,
} from "./jobIntroSchema";

export const DEFAULT_JOB_INTRO_PATH = path.resolve(
  process.cwd(),
  "data/jobs/official-intro.json",
);

export function createEmptyJobIntroStore(): JobIntroStore {
  return {
    schemaVersion: 1,
    updatedAt: "",
    sourceNote: "메이플스토리 공식 가이드(N23Job) 직업소개 페이지",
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

export async function readJobIntroStore(
  filePath = DEFAULT_JOB_INTRO_PATH,
): Promise<JobIntroStore> {
  try {
    const raw = await readFile(filePath, "utf-8");
    return JobIntroStoreSchema.parse(JSON.parse(raw));
  } catch (err) {
    if (isEnoent(err)) return createEmptyJobIntroStore();
    throw err;
  }
}

let defaultStoreCache: Promise<JobIntroStore> | null = null;

function readDefaultJobIntroStoreCached(): Promise<JobIntroStore> {
  if (!defaultStoreCache) {
    defaultStoreCache = readJobIntroStore(DEFAULT_JOB_INTRO_PATH).catch(
      (err) => {
        defaultStoreCache = null;
        throw err;
      },
    );
  }
  return defaultStoreCache;
}

export function resetJobIntroRepositoryCache(): void {
  defaultStoreCache = null;
}

export async function getJobOfficialIntro(
  slug: string,
  filePath?: string,
): Promise<JobOfficialIntro | null> {
  const store =
    filePath !== undefined
      ? await readJobIntroStore(filePath)
      : await readDefaultJobIntroStoreCached();
  return store.jobs[slug] ?? null;
}
