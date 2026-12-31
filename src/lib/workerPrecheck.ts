import type { MapleEventItem } from "./eventSchema";
import { normalizeRomanNumerals } from "./romanNumerals";
import type { MinorPatchNotice } from "./pushScheduler";

const NEXON_OPEN_API_BASE = "https://open.api.nexon.com/maplestory/v1";
const TESTWORLD_MAIN_URL = "https://maplestory.nexon.com/testworld/main";
const PRECHECK_TIMEOUT_MS = 8_000;
const MAX_CASHSHOP_NOTICES = 15;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

const LIVE_NON_PATCH_RE =
  /감사|보상\s*지급|당첨|선정|설문|점검\s*안내|오픈\s*안내|종료\s*안내|미리보기|사전\s*안내|쇼케이스/;
const MINOR_NOTICE_KEYWORD_RE = /마이너|패치완료|패치\s*완료|핫픽스|긴급\s*패치/;
const TESTWORLD_NON_PATCH_RE =
  /감사|테스터\s*보상|보상\s*지급|당첨|선정|설문|점검\s*안내|오픈\s*안내|종료\s*안내/;
const TESTWORLD_PATCH_KEYWORD_RE = /릴리즈|업데이트|패치|마이너/;
const VERSION_EXTRACT_RE = /(\d+\.\d+\.\d+)/;
const TESTWORLD_LINK_RE =
  /<a\b[^>]*href=["']([^"']*\/testworld\/news\/all\/\d+\/?)["'][^>]*>([\s\S]*?)<\/a>/gi;

export interface PrecheckResult {
  status: "changed" | "unchanged" | "blocked_403" | "error" | "missing_api_key";
  reason?: string;
  httpStatus?: number;
  minorPatch?: MinorPatchNotice;
}

export interface PatchIndexLike {
  id: string;
  version: string;
  server: string;
  publishedAt: string;
  updatedAt: string;
  periodEnd?: string;
}

interface NexonNoticeListItem {
  notice_id: number;
  title?: string;
  url?: string;
  date?: string;
  date_event_start?: string | null;
  date_event_end?: string | null;
  date_sale_start?: string | null;
  date_sale_end?: string | null;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function extractVersion(title: string): string | null {
  const match = VERSION_EXTRACT_RE.exec(title);
  return match ? match[1] : null;
}

function normalizeTitle(title: string): string {
  return normalizeRomanNumerals(title).trim().slice(0, 300);
}

function normalizeDateField(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed
    .replace(
      /^(\d{4})\.(\d{1,2})\.(\d{1,2})$/,
      (_, y: string, m: string, d: string) =>
        `${y}-${pad2(Number(m))}-${pad2(Number(d))}`,
    )
    .replace(" ", "T");
}

function toKstDate(rawDate: string | undefined): string | null {
  if (!rawDate) return null;
  const trimmed = rawDate.trim();
  const ymd = /^(\d{4})[-.](\d{1,2})[-.](\d{1,2})/.exec(trimmed);
  if (ymd) {
    return `${ymd[1]}-${pad2(Number(ymd[2]))}-${pad2(Number(ymd[3]))}`;
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 10);
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ");
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchNexonList(
  category: "notice-event" | "notice-cashshop" | "notice-update" | "notice",
  listKey: string,
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<{ ok: true; items: NexonNoticeListItem[] } | { ok: false; httpStatus?: number; reason: string }> {
  try {
    const res = await fetchImpl(`${NEXON_OPEN_API_BASE}/${category}`, {
      headers: {
        "x-nxopen-api-key": apiKey,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(PRECHECK_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.text().catch(() => "");
      return {
        ok: false,
        httpStatus: res.status,
        reason: `${category}_http_${res.status}`,
      };
    }
    const data = (await res.json()) as Record<string, unknown>;
    const rawItems = data[listKey];
    if (!Array.isArray(rawItems)) {
      return { ok: false, reason: `${category}_missing_${listKey}` };
    }
    return { ok: true, items: rawItems as NexonNoticeListItem[] };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

function compareNoticeWithExisting(
  existingMap: Map<string, MapleEventItem>,
  board: "event" | "cashshop",
  notice: NexonNoticeListItem,
): string | null {
  if (typeof notice.notice_id !== "number" || !Number.isFinite(notice.notice_id)) {
    return null;
  }
  const key = `${board}:${notice.notice_id}`;
  const existing = existingMap.get(key);
  if (!existing) {
    return `new_${board}_notice:${notice.notice_id}`;
  }
  const incomingTitle = normalizeTitle(notice.title ?? "");
  if (incomingTitle && incomingTitle !== existing.title) {
    return `updated_${board}_title:${notice.notice_id}`;
  }
  const incomingStart = normalizeDateField(
    board === "cashshop" ? notice.date_sale_start : notice.date_event_start,
  );
  const incomingEnd = normalizeDateField(
    board === "cashshop" ? notice.date_sale_end : notice.date_event_end,
  );
  if (incomingStart !== null && incomingStart !== existing.eventStart) {
    return `updated_${board}_start:${notice.notice_id}`;
  }
  if (incomingEnd !== null && incomingEnd !== existing.eventEnd) {
    return `updated_${board}_end:${notice.notice_id}`;
  }
  return null;
}

/**
 * Checks Nexon Open API event & cashshop notice lists against the bundled
 * `events.json` snapshot without fetching individual notice details.
 */
export async function checkEventsChanged(
  existingEvents: readonly MapleEventItem[],
  apiKey: string | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<PrecheckResult> {
  const key = apiKey?.trim();
  if (!key) {
    return { status: "missing_api_key" };
  }

  const [eventRes, cashshopRes] = await Promise.all([
    fetchNexonList("notice-event", "event_notice", key, fetchImpl),
    fetchNexonList("notice-cashshop", "cashshop_notice", key, fetchImpl),
  ]);

  if (!eventRes.ok) {
    return {
      status: "error",
      httpStatus: eventRes.httpStatus,
      reason: eventRes.reason,
    };
  }

  const existingMap = new Map<string, MapleEventItem>();
  for (const item of existingEvents) {
    existingMap.set(`${item.sourceBoard ?? "event"}:${item.noticeId}`, item);
  }

  for (const notice of eventRes.items) {
    const reason = compareNoticeWithExisting(existingMap, "event", notice);
    if (reason) return { status: "changed", reason };
  }

  if (cashshopRes.ok) {
    for (const notice of cashshopRes.items.slice(0, MAX_CASHSHOP_NOTICES)) {
      const reason = compareNoticeWithExisting(existingMap, "cashshop", notice);
      if (reason) return { status: "changed", reason };
    }
  } else {
    console.warn(
      JSON.stringify({
        event: "cron_precheck_warn",
        workflow: "sync-events.yml",
        reason: cashshopRes.reason,
        httpStatus: cashshopRes.httpStatus ?? null,
      }),
    );
    return {
      status: "error",
      httpStatus: cashshopRes.httpStatus,
      reason: cashshopRes.reason,
    };
  }

  return { status: "unchanged" };
}

function getLatestPatchForServer(
  patchIndex: readonly PatchIndexLike[],
  server: "live" | "test",
): PatchIndexLike | null {
  let latest: PatchIndexLike | null = null;
  for (const entry of patchIndex) {
    if (entry.server !== server) continue;
    if (!latest || entry.publishedAt > latest.publishedAt) {
      latest = entry;
    }
  }
  return latest;
}

/**
 * Checks Nexon Open API live update & general notice lists against the bundled
 * `data/patches/index.json` snapshot.
 */
export async function checkLivePatchChanged(
  patchIndex: readonly PatchIndexLike[],
  apiKey: string | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<PrecheckResult> {
  const key = apiKey?.trim();
  if (!key) {
    return { status: "missing_api_key" };
  }

  const latestLive = getLatestPatchForServer(patchIndex, "live");
  const [updateRes, generalRes] = await Promise.all([
    fetchNexonList("notice-update", "update_notice", key, fetchImpl),
    fetchNexonList("notice", "notice", key, fetchImpl),
  ]);

  if (!updateRes.ok) {
    return {
      status: "error",
      httpStatus: updateRes.httpStatus,
      reason: updateRes.reason,
    };
  }

  const qualifyingUpdates = updateRes.items.filter((notice) => {
    const title = (notice.title ?? "").trim();
    return Boolean(title && extractVersion(title) && !LIVE_NON_PATCH_RE.test(title));
  });

  if (qualifyingUpdates.length > 0) {
    const latestVersion = extractVersion(qualifyingUpdates[0].title ?? "")!;
    if (!latestLive || latestVersion !== latestLive.version) {
      return {
        status: "changed",
        reason: `new_live_version:${latestVersion}`,
      };
    }
    const sameVersion = qualifyingUpdates.filter(
      (n) => extractVersion(n.title ?? "") === latestVersion,
    );
    for (const notice of sameVersion) {
      const noticeDate = toKstDate(notice.date);
      if (noticeDate && noticeDate > latestLive.updatedAt) {
        return {
          status: "changed",
          reason: `updated_live_notice:${latestVersion}`,
        };
      }
    }
  }

  if (!generalRes.ok) {
    return {
      status: "error",
      httpStatus: generalRes.httpStatus,
      reason: generalRes.reason,
    };
  }

  if (latestLive) {
    for (const notice of generalRes.items) {
      if (!Number.isFinite(notice.notice_id)) continue;
      const title = normalizeTitle(notice.title ?? "");
      if (!title || !MINOR_NOTICE_KEYWORD_RE.test(title)) continue;
      const versionInTitle = extractVersion(title);
      const matchesCurrentVersion =
        versionInTitle === latestLive.version ||
        title.includes(latestLive.version);
      if (!matchesCurrentVersion) continue;
      const noticeDate = toKstDate(notice.date);
      if (
        noticeDate &&
        noticeDate > latestLive.updatedAt &&
        noticeDate >= latestLive.publishedAt
      ) {
        return {
          status: "changed",
          reason: `new_minor_notice:${notice.notice_id}`,
          minorPatch: {
            noticeId: notice.notice_id,
            title,
            publishedAt: noticeDate,
            ...(notice.url ? { url: notice.url } : {}),
          },
        };
      }
    }
  }

  return { status: "unchanged" };
}

/**
 * Checks whether today (KST) falls within the latest testworld patch's
 * active operation window (`periodEnd`).
 */
export function isActiveTestworldWindow(
  patchIndex: readonly PatchIndexLike[],
  nowMs: number = Date.now(),
): boolean {
  const latestTest = getLatestPatchForServer(patchIndex, "test");
  if (!latestTest?.periodEnd) return false;
  const todayKst = new Date(nowMs + KST_OFFSET_MS).toISOString().slice(0, 10);
  return todayKst <= latestTest.periodEnd;
}

/**
 * Lightweight HTML check against `maplestory.nexon.com/testworld/main`
 * (no cheerio / Node.js APIs). Returns `blocked_403` when Cloudflare blocks
 * the Worker egress IP so the caller can fall back to the hourly Actions run.
 */
export async function checkTestworldPatchChanged(
  patchIndex: readonly PatchIndexLike[],
  fetchImpl: typeof fetch = fetch,
): Promise<PrecheckResult> {
  const latestTest = getLatestPatchForServer(patchIndex, "test");
  let res: Response;
  try {
    res = await fetchImpl(TESTWORLD_MAIN_URL, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.8",
      },
      signal: AbortSignal.timeout(PRECHECK_TIMEOUT_MS),
    });
  } catch (err) {
    return {
      status: "error",
      reason: err instanceof Error ? err.message : String(err),
    };
  }

  if (res.status === 403) {
    await res.text().catch(() => "");
    return {
      status: "blocked_403",
      httpStatus: 403,
      reason: "cloudflare_403",
    };
  }

  if (!res.ok) {
    await res.text().catch(() => "");
    return {
      status: "error",
      httpStatus: res.status,
      reason: `http_${res.status}`,
    };
  }

  const html = await res.text();
  const versions: string[] = [];
  TESTWORLD_LINK_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TESTWORLD_LINK_RE.exec(html)) !== null) {
    const title = stripTags(match[2] ?? "");
    if (!title) continue;
    const version = extractVersion(title);
    if (!version) continue;
    if (TESTWORLD_NON_PATCH_RE.test(title)) continue;
    if (!TESTWORLD_PATCH_KEYWORD_RE.test(title)) continue;
    versions.push(version);
  }

  if (versions.length === 0) {
    return {
      status: "error",
      httpStatus: res.status,
      reason: "no_testworld_notices_parsed",
    };
  }

  const latestVersion = versions[0];
  if (!latestTest || latestVersion !== latestTest.version) {
    return {
      status: "changed",
      reason: `new_test_version:${latestVersion}`,
    };
  }

  return { status: "unchanged" };
}
