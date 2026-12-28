/**
 * Future-ready fail-safe evaluator for Nexon Friends OpenID
 * `scheduler/character-state` responses.
 *
 * Safety invariants:
 * 1. Never falsely alert unlogged-in characters or transient API failures as incomplete.
 * 2. Always return `{ action: "skip", ... }` on fail-safe error codes or null/empty payloads.
 * 3. Respect `registration_flag === "true"` so unregistered contents are ignored.
 * 4. Always attach a KST freshness disclaimer reflecting API propagation lag.
 */

export const FAIL_SAFE_SKIP_ERROR_CODES = new Set<string>([
  "OPENAPI00007", // API 호출량 초과 (Rate limit)
  "OPENAPI00009", // 데이터 준비 중 / 최근 접속 이력 없음
  "OPENAPI00010", // 게임 점검 중
  "OPENAPI00011", // API 점검 중
]);

export interface SchedulerQuestContent {
  content_name: string;
  registration_flag?: string | boolean | null;
  quest_state?: string | null;
  now_count?: number | string | null;
  max_count?: number | string | null;
}

export interface SchedulerBossContent {
  boss_name?: string;
  content_name?: string;
  difficulty?: string | null;
  registration_flag?: string | boolean | null;
  complete_flag?: string | boolean | null;
  now_count?: number | string | null;
  max_count?: number | string | null;
}

export interface SchedulerCharacterStatePayload {
  date?: string | null;
  character_name?: string | null;
  world_name?: string | null;
  daily_contents?: readonly SchedulerQuestContent[] | null;
  weekly_contents?: readonly SchedulerQuestContent[] | null;
  boss_contents?: readonly SchedulerBossContent[] | null;
}

export interface EvaluateSchedulerStateOptions {
  errorCode?: string;
  nowIso?: string;
}

export interface IncompleteQuestItem {
  name: string;
  questState: string | null;
  nowCount: number | null;
  maxCount: number | null;
}

export interface IncompleteBossItem {
  name: string;
  difficulty: string | null;
}

export type SchedulerEvaluationAction = "skip" | "notify" | "complete";

export type SchedulerEvaluationReason =
  | "fail_safe_error_code"
  | "empty_response"
  | "incomplete_contents"
  | "all_completed";

export interface SchedulerEvaluationResult {
  action: SchedulerEvaluationAction;
  reason: SchedulerEvaluationReason;
  errorCode?: string;
  incompleteDaily: IncompleteQuestItem[];
  incompleteWeekly: IncompleteQuestItem[];
  incompleteBoss: IncompleteBossItem[];
  totalIncomplete: number;
  freshnessDisclaimer: string;
}

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Formats the mandatory KST freshness disclaimer:
 * `조회 기준 시각 HH:MM (게임 반영 최대 15분+, 지연 시 더 소요)`
 */
export function formatKstFreshnessDisclaimer(nowIso?: string): string {
  let date = nowIso ? new Date(nowIso) : new Date();
  if (Number.isNaN(date.getTime())) {
    date = new Date();
  }
  const kst = new Date(date.getTime() + KST_OFFSET_MS);
  const hh = pad2(kst.getUTCHours());
  const mm = pad2(kst.getUTCMinutes());
  return `조회 기준 시각 ${hh}:${mm} (게임 반영 최대 15분+, 지연 시 더 소요)`;
}

function isFlagTrue(value: string | boolean | null | undefined): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return value.trim().toLowerCase() === "true";
  return false;
}

function toFiniteNumber(value: number | string | null | undefined): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function isQuestIncomplete(item: SchedulerQuestContent): boolean {
  const questState =
    item.quest_state !== undefined && item.quest_state !== null
      ? String(item.quest_state).trim()
      : null;

  if (questState !== "2") {
    return true;
  }

  const nowCount = toFiniteNumber(item.now_count);
  const maxCount = toFiniteNumber(item.max_count);
  if (nowCount !== null && maxCount !== null && nowCount < maxCount) {
    return true;
  }

  return false;
}

function filterIncompleteQuests(
  items: readonly SchedulerQuestContent[] | null | undefined,
): IncompleteQuestItem[] {
  if (!Array.isArray(items)) return [];
  const incomplete: IncompleteQuestItem[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    if (!isFlagTrue(item.registration_flag)) continue;
    if (!isQuestIncomplete(item)) continue;
    incomplete.push({
      name: typeof item.content_name === "string" ? item.content_name.trim() : "",
      questState:
        item.quest_state !== undefined && item.quest_state !== null
          ? String(item.quest_state).trim()
          : null,
      nowCount: toFiniteNumber(item.now_count),
      maxCount: toFiniteNumber(item.max_count),
    });
  }
  return incomplete;
}

function filterIncompleteBosses(
  items: readonly SchedulerBossContent[] | null | undefined,
): IncompleteBossItem[] {
  if (!Array.isArray(items)) return [];
  const incomplete: IncompleteBossItem[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    if (!isFlagTrue(item.registration_flag)) continue;
    if (isFlagTrue(item.complete_flag)) continue;
    const rawName =
      typeof item.boss_name === "string" && item.boss_name.trim()
        ? item.boss_name.trim()
        : typeof item.content_name === "string"
          ? item.content_name.trim()
          : "";
    incomplete.push({
      name: rawName,
      difficulty:
        typeof item.difficulty === "string" && item.difficulty.trim()
          ? item.difficulty.trim()
          : null,
    });
  }
  return incomplete;
}

export function evaluateSchedulerState(
  response: SchedulerCharacterStatePayload | null,
  options?: EvaluateSchedulerStateOptions,
): SchedulerEvaluationResult {
  const freshnessDisclaimer = formatKstFreshnessDisclaimer(options?.nowIso);
  const normalizedErrorCode = options?.errorCode?.trim().toUpperCase();

  if (
    normalizedErrorCode &&
    FAIL_SAFE_SKIP_ERROR_CODES.has(normalizedErrorCode)
  ) {
    return {
      action: "skip",
      reason: "fail_safe_error_code",
      errorCode: normalizedErrorCode,
      incompleteDaily: [],
      incompleteWeekly: [],
      incompleteBoss: [],
      totalIncomplete: 0,
      freshnessDisclaimer,
    };
  }

  if (!response || typeof response !== "object") {
    return {
      action: "skip",
      reason: "empty_response",
      ...(normalizedErrorCode ? { errorCode: normalizedErrorCode } : {}),
      incompleteDaily: [],
      incompleteWeekly: [],
      incompleteBoss: [],
      totalIncomplete: 0,
      freshnessDisclaimer,
    };
  }

  const dailyList = Array.isArray(response.daily_contents)
    ? response.daily_contents
    : [];
  const weeklyList = Array.isArray(response.weekly_contents)
    ? response.weekly_contents
    : [];
  const bossList = Array.isArray(response.boss_contents)
    ? response.boss_contents
    : [];

  if (
    dailyList.length === 0 &&
    weeklyList.length === 0 &&
    bossList.length === 0
  ) {
    return {
      action: "skip",
      reason: "empty_response",
      ...(normalizedErrorCode ? { errorCode: normalizedErrorCode } : {}),
      incompleteDaily: [],
      incompleteWeekly: [],
      incompleteBoss: [],
      totalIncomplete: 0,
      freshnessDisclaimer,
    };
  }

  const incompleteDaily = filterIncompleteQuests(dailyList);
  const incompleteWeekly = filterIncompleteQuests(weeklyList);
  const incompleteBoss = filterIncompleteBosses(bossList);
  const totalIncomplete =
    incompleteDaily.length + incompleteWeekly.length + incompleteBoss.length;

  return {
    action: totalIncomplete > 0 ? "notify" : "complete",
    reason: totalIncomplete > 0 ? "incomplete_contents" : "all_completed",
    incompleteDaily,
    incompleteWeekly,
    incompleteBoss,
    totalIncomplete,
    freshnessDisclaimer,
  };
}
