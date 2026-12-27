import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MapleEventStoreSchema, type MapleEventStore } from "@/lib/eventSchema";
import { syncEventsFromApi } from "@/pipeline/eventSync";

export function parseSyncEventsArgs(argv: string[]): { dryRun: boolean } {
  return { dryRun: argv.includes("--dry-run") };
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
}): Promise<{ store: MapleEventStore; addedCount: number; updatedCount: number }> {
  const existingStore = await readExistingStore(options.filePath);
  const result = await syncEventsFromApi({ existingStore });
  const store = MapleEventStoreSchema.parse(result.store);

  if (!options.dryRun) {
    await mkdir(path.dirname(options.filePath), { recursive: true });
    const tmpPath = `${options.filePath}.tmp`;
    await writeFile(tmpPath, `${JSON.stringify(store, null, 2)}\n`, "utf-8");
    await rename(tmpPath, options.filePath);
  }

  return { store, addedCount: result.addedCount, updatedCount: result.updatedCount };
}

async function main(): Promise<void> {
  const { dryRun } = parseSyncEventsArgs(process.argv.slice(2));
  const filePath = path.resolve(process.cwd(), "data/events/events.json");
  const { store, addedCount, updatedCount } = await runSyncEvents({
    filePath,
    dryRun,
  });
  console.log(
    `[sync-events] ${dryRun ? "DRY RUN" : "저장 완료"}: 전체 ${store.events.length}건, 신규 ${addedCount}건, 갱신 ${updatedCount}건 (${store.updatedAt})`,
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
