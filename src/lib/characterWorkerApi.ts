import { resolveJobByName } from "./jobRegistry";
import type { ProgressionTier } from "./playerProfile";

export interface CharacterApiEnv {
  NEXON_OPEN_API_KEY?: string;
}

export interface CharacterUnionSummary {
  level: number;
  grade: string;
  artifactLevel: number | null;
  raiderStats: string[];
}

export interface CharacterDojangSummary {
  bestFloor: number;
  bestTimeSeconds: number | null;
  recordDate: string | null;
}

export interface CharacterSymbolSummary {
  name: string;
  icon: string | null;
  level: number;
  force: string | null;
}

export interface CharacterBattlePracticeSkill {
  name: string;
  damage: number | null;
  damagePercent: string | null;
  dps: number | null;
  useCount: number | null;
}

export interface CharacterBattlePracticeSummary {
  replayId: string;
  registerDate: string | null;
  totalPlayTimeMs: number | null;
  totalDamage: number | null;
  totalDps: number | null;
  endType: string | null;
  likeCount: number | null;
  topSkills: CharacterBattlePracticeSkill[];
}

export interface CharacterLookupResult {
  characterName: string;
  worldName: string;
  characterClass: string;
  resolvedJobName: string;
  resolvedJobSlug: string | null;
  characterLevel: number;
  combatPower: number | null;
  inferredTier: ProgressionTier;
  characterImageUrl: string | null;
  union?: CharacterUnionSummary | null;
  dojang?: CharacterDojangSummary | null;
  symbols?: CharacterSymbolSummary[];
  battlePractice?: CharacterBattlePracticeSummary | null;
  fetchedAt: string;
  cached: boolean;
}

export interface CharacterLookupOptions {
  fetchImpl?: typeof fetch;
  cache?: Cache | null;
}

const NEXON_OPEN_API_BASE = "https://open.api.nexon.com/maplestory/v1";
const CACHE_TTL_SECONDS = 900; // 15 minutes (edge cache only, never persisted to D1)
const CACHE_CONTROL_PUBLIC = `public, max-age=${CACHE_TTL_SECONDS}`;
const MAX_CHARACTER_NAME_LENGTH = 24;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

const MAINTENANCE_ERROR_CODES = new Set(["OPENAPI00010", "OPENAPI00011"]);
const NOT_FOUND_ERROR_CODES = new Set(["OPENAPI00004", "OPENAPI00009"]);
const RATE_LIMIT_ERROR_CODE = "OPENAPI00007";

interface NexonErrorEnvelope {
  error?: {
    name?: unknown;
    message?: unknown;
  };
}

interface NexonIdPayload {
  ocid?: unknown;
}

interface NexonCharacterBasicPayload {
  character_name?: unknown;
  world_name?: unknown;
  character_class?: unknown;
  character_level?: unknown;
  character_image?: unknown;
}

interface NexonStatEntry {
  stat_name?: unknown;
  stat_value?: unknown;
}

interface NexonCharacterStatPayload {
  final_stat?: unknown;
}

interface NexonUnionPayload {
  union_level?: unknown;
  union_grade?: unknown;
  union_artifact_level?: unknown;
}

interface NexonUnionRaiderPayload {
  union_raider_stat?: unknown;
}

interface NexonDojangPayload {
  dojang_best_floor?: unknown;
  dojang_best_time?: unknown;
  date_dojang_record?: unknown;
}

interface NexonSymbolEquipmentPayload {
  symbol?: unknown;
}

interface NexonReplayIdPayload {
  replay_list?: unknown;
}

interface NexonBattlePracticeResultPayload {
  register_date?: unknown;
  total_play_time?: unknown;
  total_damage?: unknown;
  total_dps?: unknown;
  end_type?: unknown;
  like_count?: unknown;
  skill_statistic?: unknown;
}

const MAX_RAIDER_STATS = 15;
const MAX_SYMBOLS = 12;
const MAX_BATTLE_PRACTICE_SKILLS = 5;

/**
 * Transparent deterministic tier inference from level and combat power.
 * - high_spec: combatPower >= 1.5억 or level >= 285
 * - mid_spec:  combatPower >= 2,500만 or level >= 265
 * - low_spec:  otherwise
 */
export function inferProgressionTierFromStats(params: {
  level: number;
  combatPower: number | null;
}): ProgressionTier {
  const level = Number.isFinite(params.level) ? params.level : 0;
  const combatPower =
    typeof params.combatPower === "number" &&
    Number.isFinite(params.combatPower)
      ? params.combatPower
      : null;

  if ((combatPower !== null && combatPower >= 150_000_000) || level >= 285) {
    return "high_spec";
  }
  if ((combatPower !== null && combatPower >= 25_000_000) || level >= 265) {
    return "mid_spec";
  }
  return "low_spec";
}

/**
 * Formats MapleStory combat power into Korean 억/만 notation (e.g. "2억 4,530만").
 */
export function formatCombatPowerKorean(
  combatPower: number | null | undefined,
): string | null {
  if (
    typeof combatPower !== "number" ||
    !Number.isFinite(combatPower) ||
    combatPower < 0
  ) {
    return null;
  }
  const rounded = Math.floor(combatPower);
  const eok = Math.floor(rounded / 100_000_000);
  const man = Math.floor((rounded % 100_000_000) / 10_000);
  if (eok > 0 && man > 0) {
    return `${eok.toLocaleString("ko-KR")}억 ${man.toLocaleString("ko-KR")}만`;
  }
  if (eok > 0) {
    return `${eok.toLocaleString("ko-KR")}억`;
  }
  if (man > 0) {
    return `${man.toLocaleString("ko-KR")}만`;
  }
  return rounded.toLocaleString("ko-KR");
}

function noStoreJson(
  body: unknown,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function getDefaultWorkerCache(): Cache | null {
  try {
    if (typeof caches !== "undefined" && caches !== null && "default" in caches) {
      return (caches as unknown as { default?: Cache }).default ?? null;
    }
  } catch {
    // Non-Workers environment without caches.default
  }
  return null;
}

function validateCharacterName(raw: string | null): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (
    trimmed.length < 1 ||
    trimmed.length > MAX_CHARACTER_NAME_LENGTH ||
    CONTROL_CHAR_PATTERN.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

function sanitizeImageUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function extractCombatPower(payload: NexonCharacterStatPayload): number | null {
  if (!Array.isArray(payload.final_stat)) return null;
  for (const item of payload.final_stat) {
    if (!item || typeof item !== "object") continue;
    const entry = item as NexonStatEntry;
    if (entry.stat_name !== "전투력") continue;
    if (typeof entry.stat_value === "number" && Number.isFinite(entry.stat_value)) {
      return entry.stat_value >= 0 ? Math.floor(entry.stat_value) : null;
    }
    if (typeof entry.stat_value === "string") {
      const cleaned = entry.stat_value.replace(/[,\s]/g, "");
      if (!cleaned) return null;
      const parsed = Number(cleaned);
      return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : null;
    }
  }
  return null;
}

function toFiniteInt(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string" && !raw.trim()) return null;
  const parsed = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.floor(parsed);
}

export function formatDojangTime(seconds: number | null | undefined): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) {
    return null;
  }
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const paddedSecs = String(secs).padStart(2, "0");
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${paddedSecs}`;
  }
  return `${minutes}:${paddedSecs}`;
}

export function extractUnionSummary(
  unionPayload: unknown,
  raiderPayload: unknown,
): CharacterUnionSummary | null {
  if (!unionPayload || typeof unionPayload !== "object") return null;
  const union = unionPayload as NexonUnionPayload;
  const level = toFiniteInt(union.union_level);
  if (level === null) return null;
  const grade =
    typeof union.union_grade === "string" ? union.union_grade.trim() : "";
  const artifactLevel = toFiniteInt(union.union_artifact_level);
  const raiderStats: string[] = [];
  if (raiderPayload && typeof raiderPayload === "object") {
    const rawStats = (raiderPayload as NexonUnionRaiderPayload).union_raider_stat;
    if (Array.isArray(rawStats)) {
      for (const entry of rawStats) {
        if (typeof entry !== "string") continue;
        const trimmed = entry.trim();
        if (!trimmed) continue;
        raiderStats.push(trimmed);
        if (raiderStats.length >= MAX_RAIDER_STATS) break;
      }
    }
  }
  return { level, grade, artifactLevel, raiderStats };
}

export function extractDojangSummary(payload: unknown): CharacterDojangSummary | null {
  if (!payload || typeof payload !== "object") return null;
  const dojang = payload as NexonDojangPayload;
  const bestFloor = toFiniteInt(dojang.dojang_best_floor);
  if (bestFloor === null || bestFloor <= 0) return null;
  const bestTimeSeconds = toFiniteInt(dojang.dojang_best_time);
  const recordDate =
    typeof dojang.date_dojang_record === "string" &&
    dojang.date_dojang_record.trim()
      ? dojang.date_dojang_record.trim()
      : null;
  return { bestFloor, bestTimeSeconds, recordDate };
}

export function extractSymbolSummaries(payload: unknown): CharacterSymbolSummary[] {
  if (!payload || typeof payload !== "object") return [];
  const rawSymbols = (payload as NexonSymbolEquipmentPayload).symbol;
  if (!Array.isArray(rawSymbols)) return [];
  const summaries: CharacterSymbolSummary[] = [];
  for (const item of rawSymbols) {
    if (!item || typeof item !== "object") continue;
    const entry = item as {
      symbol_name?: unknown;
      symbol_icon?: unknown;
      symbol_level?: unknown;
      symbol_force?: unknown;
    };
    if (typeof entry.symbol_name !== "string" || !entry.symbol_name.trim()) {
      continue;
    }
    const level = toFiniteInt(entry.symbol_level) ?? 0;
    const force =
      typeof entry.symbol_force === "string" && entry.symbol_force.trim()
        ? entry.symbol_force.trim()
        : null;
    summaries.push({
      name: entry.symbol_name.trim(),
      icon: sanitizeImageUrl(entry.symbol_icon),
      level,
      force,
    });
    if (summaries.length >= MAX_SYMBOLS) break;
  }
  return summaries;
}

export function extractLatestReplayId(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const list = (payload as NexonReplayIdPayload).replay_list;
  if (!Array.isArray(list)) return null;
  let bestId: string | null = null;
  let bestDate = "";
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const entry = item as { replay_id?: unknown; register_date?: unknown };
    if (typeof entry.replay_id !== "string" || !entry.replay_id.trim()) continue;
    const id = entry.replay_id.trim();
    const date =
      typeof entry.register_date === "string" ? entry.register_date.trim() : "";
    if (bestId === null || date >= bestDate) {
      bestId = id;
      bestDate = date;
    }
  }
  return bestId;
}

export function extractBattlePracticeSummary(
  replayId: string,
  payload: unknown,
): CharacterBattlePracticeSummary | null {
  if (!replayId || !payload || typeof payload !== "object") return null;
  const result = payload as NexonBattlePracticeResultPayload;
  const totalDps = toFiniteInt(result.total_dps);
  const totalDamage = toFiniteInt(result.total_damage);
  const skills: CharacterBattlePracticeSkill[] = [];
  if (Array.isArray(result.skill_statistic)) {
    for (const item of result.skill_statistic) {
      if (!item || typeof item !== "object") continue;
      const entry = item as Record<string, unknown>;
      if (typeof entry.skill_name !== "string" || !entry.skill_name.trim()) {
        continue;
      }
      skills.push({
        name: entry.skill_name.trim(),
        damage: toFiniteInt(entry.damage),
        damagePercent:
          typeof entry.damage_percent === "string" && entry.damage_percent.trim()
            ? entry.damage_percent.trim()
            : null,
        dps: toFiniteInt(entry.dps),
        useCount: toFiniteInt(entry.use_count),
      });
    }
  }
  if (totalDps === null && totalDamage === null && skills.length === 0) {
    return null;
  }
  skills.sort((a, b) => (b.damage ?? 0) - (a.damage ?? 0));
  return {
    replayId,
    registerDate:
      typeof result.register_date === "string" && result.register_date.trim()
        ? result.register_date.trim()
        : null,
    totalPlayTimeMs: toFiniteInt(result.total_play_time),
    totalDamage,
    totalDps,
    endType:
      typeof result.end_type === "string" && result.end_type.trim()
        ? result.end_type.trim()
        : null,
    likeCount: toFiniteInt(result.like_count),
    topSkills: skills.slice(0, MAX_BATTLE_PRACTICE_SKILLS),
  };
}

async function fetchOptionalPayload(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
): Promise<unknown> {
  try {
    const res = await fetchImpl(url, { method: "GET", headers });
    if (!res.ok) return null;
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

async function readNexonErrorCode(res: Response): Promise<string | null> {
  try {
    const data = (await res.json()) as NexonErrorEnvelope | null;
    if (typeof data?.error?.name === "string" && data.error.name.trim()) {
      return data.error.name.trim().toUpperCase();
    }
  } catch {
    // Non-JSON upstream error body
  }
  return null;
}

async function mapUpstreamError(
  res: Response,
  options?: { treat400AsNotFound?: boolean },
): Promise<Response> {
  const code = await readNexonErrorCode(res);

  if (code === RATE_LIMIT_ERROR_CODE || res.status === 429) {
    return noStoreJson(
      {
        error: "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.",
        code: code ?? RATE_LIMIT_ERROR_CODE,
      },
      429,
    );
  }

  if (code && MAINTENANCE_ERROR_CODES.has(code)) {
    return noStoreJson(
      {
        error: "메이플스토리 Open API 점검 중입니다. 잠시 후 다시 시도해 주세요.",
        code,
      },
      503,
    );
  }

  if (
    res.status === 404 ||
    (code && NOT_FOUND_ERROR_CODES.has(code)) ||
    (options?.treat400AsNotFound && res.status === 400)
  ) {
    const message =
      code === "OPENAPI00009"
        ? "최근 접속 기록이 없어 캐릭터 정보를 불러올 수 없습니다."
        : "캐릭터를 찾을 수 없습니다. 닉네임을 확인해 주세요.";
    return noStoreJson(
      {
        error: message,
        code: code ?? "NOT_FOUND",
      },
      404,
    );
  }

  return noStoreJson(
    {
      error: "넥슨 Open API 조회 중 오류가 발생했습니다.",
      ...(code ? { code } : {}),
    },
    502,
  );
}

function buildCacheKey(origin: string, normalizedName: string): Request {
  return new Request(
    `${origin}/api/character?name=${encodeURIComponent(normalizedName)}`,
    { method: "GET" },
  );
}

/**
 * Cloudflare Worker handler for GET /api/character?name=<characterName>.
 * Uses edge Cache API with 15-minute TTL and NEVER persists character data in D1
 * (complying with Nexon Open API Terms Art. 5⑤).
 */
export async function handleCharacterLookupRequest(
  request: Request,
  env: CharacterApiEnv,
  options?: CharacterLookupOptions,
): Promise<Response> {
  if (request.method !== "GET") {
    return noStoreJson(
      { error: "허용되지 않은 요청 메서드입니다." },
      405,
      { Allow: "GET" },
    );
  }

  const apiKey = env.NEXON_OPEN_API_KEY?.trim();
  if (!apiKey) {
    return noStoreJson(
      {
        error: "NEXON_OPEN_API_KEY가 설정되지 않았습니다.",
        configured: false,
      },
      503,
    );
  }

  const url = new URL(request.url);
  const characterName = validateCharacterName(url.searchParams.get("name"));
  if (!characterName) {
    return noStoreJson(
      { error: "캐릭터 닉네임은 1~24자의 올바른 문자열이어야 합니다." },
      400,
    );
  }

  const cache =
    options?.cache !== undefined ? options.cache : getDefaultWorkerCache();
  const cacheKey = buildCacheKey(url.origin, characterName.toLowerCase());

  if (cache) {
    try {
      const cachedRes = await cache.match(cacheKey);
      if (cachedRes && cachedRes.ok) {
        const cachedData = (await cachedRes.json()) as CharacterLookupResult;
        return Response.json(
          { ...cachedData, cached: true },
          {
            status: 200,
            headers: {
              "Cache-Control": CACHE_CONTROL_PUBLIC,
            },
          },
        );
      }
    } catch {
      // Cache read error should not block live lookup.
    }
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const nexonHeaders: Record<string, string> = {
    "x-nxopen-api-key": apiKey,
    Accept: "application/json",
  };

  let idRes: Response;
  try {
    idRes = await fetchImpl(
      `${NEXON_OPEN_API_BASE}/id?character_name=${encodeURIComponent(characterName)}`,
      { method: "GET", headers: nexonHeaders },
    );
  } catch {
    return noStoreJson(
      { error: "넥슨 Open API에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요." },
      502,
    );
  }

  if (!idRes.ok) {
    return mapUpstreamError(idRes, { treat400AsNotFound: true });
  }

  let ocid = "";
  try {
    const idPayload = (await idRes.json()) as NexonIdPayload | null;
    ocid = typeof idPayload?.ocid === "string" ? idPayload.ocid.trim() : "";
  } catch {
    return noStoreJson(
      { error: "넥슨 Open API 응답을 해석하지 못했습니다." },
      502,
    );
  }

  if (!ocid) {
    return noStoreJson(
      { error: "캐릭터를 찾을 수 없습니다. 닉네임을 확인해 주세요.", code: "NOT_FOUND" },
      404,
    );
  }

  const encodedOcid = encodeURIComponent(ocid);
  const optionalUnion = fetchOptionalPayload(
    fetchImpl,
    `${NEXON_OPEN_API_BASE}/user/union?ocid=${encodedOcid}`,
    nexonHeaders,
  );
  const optionalUnionRaider = fetchOptionalPayload(
    fetchImpl,
    `${NEXON_OPEN_API_BASE}/user/union-raider?ocid=${encodedOcid}`,
    nexonHeaders,
  );
  const optionalDojang = fetchOptionalPayload(
    fetchImpl,
    `${NEXON_OPEN_API_BASE}/character/dojang?ocid=${encodedOcid}`,
    nexonHeaders,
  );
  const optionalSymbols = fetchOptionalPayload(
    fetchImpl,
    `${NEXON_OPEN_API_BASE}/character/symbol-equipment?ocid=${encodedOcid}`,
    nexonHeaders,
  );
  const optionalReplayId = fetchOptionalPayload(
    fetchImpl,
    `${NEXON_OPEN_API_BASE}/battle-practice/replay-id?ocid=${encodedOcid}`,
    nexonHeaders,
  );
  let basicRes: Response;
  let statRes: Response;
  try {
    [basicRes, statRes] = await Promise.all([
      fetchImpl(`${NEXON_OPEN_API_BASE}/character/basic?ocid=${encodedOcid}`, {
        method: "GET",
        headers: nexonHeaders,
      }),
      fetchImpl(`${NEXON_OPEN_API_BASE}/character/stat?ocid=${encodedOcid}`, {
        method: "GET",
        headers: nexonHeaders,
      }),
    ]);
  } catch {
    return noStoreJson(
      { error: "넥슨 Open API에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요." },
      502,
    );
  }

  if (!basicRes.ok) {
    return mapUpstreamError(basicRes);
  }
  if (!statRes.ok) {
    return mapUpstreamError(statRes);
  }

  let basicPayload: NexonCharacterBasicPayload;
  let statPayload: NexonCharacterStatPayload;
  try {
    [basicPayload, statPayload] = (await Promise.all([
      basicRes.json(),
      statRes.json(),
    ])) as [NexonCharacterBasicPayload, NexonCharacterStatPayload];
  } catch {
    return noStoreJson(
      { error: "넥슨 Open API 응답을 해석하지 못했습니다." },
      502,
    );
  }

  const resolvedNameFromApi =
    typeof basicPayload?.character_name === "string" &&
    basicPayload.character_name.trim()
      ? basicPayload.character_name.trim()
      : characterName;
  const worldName =
    typeof basicPayload?.world_name === "string"
      ? basicPayload.world_name.trim()
      : "";
  const characterClass =
    typeof basicPayload?.character_class === "string"
      ? basicPayload.character_class.trim()
      : "";
  const rawLevel = Number(basicPayload?.character_level);
  const characterLevel =
    Number.isFinite(rawLevel) && rawLevel >= 0 ? Math.floor(rawLevel) : 0;
  const characterImageUrl = sanitizeImageUrl(basicPayload?.character_image);
  const combatPower = extractCombatPower(statPayload ?? {});

  const resolvedJob = resolveJobByName(characterClass);
  const resolvedJobName = resolvedJob?.name ?? characterClass;
  const resolvedJobSlug = resolvedJob?.slug ?? null;
  const inferredTier = inferProgressionTierFromStats({
    level: characterLevel,
    combatPower,
  });
  const [
    unionPayload,
    unionRaiderPayload,
    dojangPayload,
    symbolPayload,
    replayIdPayload,
  ] = await Promise.all([
    optionalUnion,
    optionalUnionRaider,
    optionalDojang,
    optionalSymbols,
    optionalReplayId,
  ]);
  const union = extractUnionSummary(unionPayload, unionRaiderPayload);
  const dojang = extractDojangSummary(dojangPayload);
  const symbols = extractSymbolSummaries(symbolPayload);
  const replayId = extractLatestReplayId(replayIdPayload);
  const battlePractice = replayId
    ? extractBattlePracticeSummary(
        replayId,
        await fetchOptionalPayload(
          fetchImpl,
          `${NEXON_OPEN_API_BASE}/battle-practice/result?replay_id=${encodeURIComponent(replayId)}`,
          nexonHeaders,
        ),
      )
    : null;

  const result: CharacterLookupResult = {
    characterName: resolvedNameFromApi,
    worldName,
    characterClass,
    resolvedJobName,
    resolvedJobSlug,
    characterLevel,
    combatPower,
    inferredTier,
    characterImageUrl,
    union,
    dojang,
    symbols,
    battlePractice,
    fetchedAt: new Date().toISOString(),
    cached: false,
  };

  if (cache) {
    try {
      const cacheEntry = new Response(
        JSON.stringify({ ...result, cached: true }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": CACHE_CONTROL_PUBLIC,
          },
        },
      );
      await cache.put(cacheKey, cacheEntry);
    } catch {
      // Cache write failure should not fail the response.
    }
  }

  return Response.json(result, {
    status: 200,
    headers: {
      "Cache-Control": CACHE_CONTROL_PUBLIC,
    },
  });
}
