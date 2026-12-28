import { readFile } from "node:fs/promises";
import path from "node:path";
import { MapleEventStoreSchema, type MapleEventStore } from "./eventSchema";

export {
  computeEventStatusAndDday,
  parseKstDeadlineMs,
  sortEventsByUrgency,
  type EventStatusInfo,
} from "./eventUtils";

const EMPTY_STORE: MapleEventStore = { updatedAt: "", events: [] };

function isEnoent(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: unknown }).code === "ENOENT"
  );
}

export async function readEventStore(
  filePath = path.resolve(process.cwd(), "data/events/events.json"),
): Promise<MapleEventStore> {
  try {
    const raw = await readFile(filePath, "utf-8");
    return MapleEventStoreSchema.parse(JSON.parse(raw));
  } catch (err) {
    if (isEnoent(err)) return { ...EMPTY_STORE, events: [] };
    throw err;
  }
}

export interface EventRepository {
  getStore(): Promise<MapleEventStore>;
}

export class FileEventRepository implements EventRepository {
  private readonly filePath: string;
  private cache: Promise<MapleEventStore> | null = null;

  constructor(
    filePath = path.resolve(process.cwd(), "data/events/events.json"),
  ) {
    this.filePath = filePath;
  }

  getStore(): Promise<MapleEventStore> {
    if (!this.cache) {
      this.cache = readEventStore(this.filePath).catch((err) => {
        this.cache = null;
        throw err;
      });
    }
    return this.cache;
  }
}

export const eventRepository: EventRepository = new FileEventRepository();
