import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MapleEventStoreSchema, type MapleEventStore } from "@/lib/eventSchema";
import { syncEventsFromApi } from "@/pipeline/eventSync";

export function parseSyncEventsArgs(argv: string[]): {
  dryRun: boolean;
  force: boolean;
} {
  return {
    dryRun: argv.includes("--dry-run"),
    force: argv.includes("--force"),
  };
}

function loadLocalEnvFileIfPresent(): void {
  try {
    const loadEnvFile = (
      process as NodeJS.Process & { loadEnvFile?: (filePath?: string) => void }
    ).loadEnvFile;
    loadEnvFile?.(".env");
  } catch (err) {
    if ((err as { code?: unknown }).code !== "ENOENT") {
      console.warn("[sync-events] .env 로드 건너뜀:", err);
    }
  }
}

async function readExistingStore(filePath: string): Promise<MapleEventStore | null> {
  let raw: string;
  try {
    raw = await readFile(filePath, "utf-8");
  } catch (err) {
    if ((err as { code?: unknown }).code === "ENOENT") return null;
    throw err;
  }
  return MapleEventStoreSchema.parse(JSON.parse(raw));
}

export async function runSyncEvents(options: {
  filePath: string;
  dryRun: boolean;
  force?: boolean;
  geminiApiKey?: string;
}): Promise<{
  store: MapleEventStore;
  addedCount: number;
  updatedCount: number;
  aiSummarizedCount: number;
  cachedAiCount: number;
  ruleFallbackCount: number;
}> {
  const existingStore = await readExistingStore(options.filePath);
  const result = await syncEventsFromApi({
    existingStore,
    geminiApiKey: options.geminiApiKey ?? process.env.GEMINI_API_KEY,
    includeCashshop: true,
    forceResummarize: options.force ?? false,
  });
  const store = MapleEventStoreSchema.parse(result.store);

  const hasChanges =
    existingStore === null || result.addedCount > 0 || result.updatedCount > 0;

  if (!options.dryRun && hasChanges) {
    await mkdir(path.dirname(options.filePath), { recursive: true });
    const tmpPath = `${options.filePath}.tmp`;
    await writeFile(tmpPath, `${JSON.stringify(store, null, 2)}\n`, "utf-8");
    await rename(tmpPath, options.filePath);
  }

  return {
    store,
    addedCount: result.addedCount,
    updatedCount: result.updatedCount,
    aiSummarizedCount: result.aiSummarizedCount,
    cachedAiCount: result.cachedAiCount,
    ruleFallbackCount: result.ruleFallbackCount,
  };
}

async function main(): Promise<void> {
  loadLocalEnvFileIfPresent();
  const { dryRun, force } = parseSyncEventsArgs(process.argv.slice(2));
  const filePath = path.resolve(process.cwd(), "data/events/events.json");
  const {
    store,
    addedCount,
    updatedCount,
    aiSummarizedCount,
    cachedAiCount,
    ruleFallbackCount,
  } = await runSyncEvents({
    filePath,
    dryRun,
    force,
  });
  console.log(
    `[sync-events] ${dryRun ? "DRY RUN" : "저장 완료"}: 전체 ${store.events.length}건, 신규 ${addedCount}건, 갱신 ${updatedCount}건 (AI 요약 ${aiSummarizedCount}건, AI 캐시 ${cachedAiCount}건, 규칙 폴백 ${ruleFallbackCount}건) (${store.updatedAt})`,
  );
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main().catch((err) => {
    console.error("[sync-events] 오류:", err);
    process.exit(1);
  });
}
