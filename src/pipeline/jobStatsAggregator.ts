import { JOB_BY_SLUG, JOB_REGISTRY, resolveJobByName } from "@/lib/jobRegistry";
import { getJobRankingClasses } from "@/lib/jobRankingClass";
import {
  JobStatsStoreSchema,
  type AdoptionStatItem,
  type JobSetupStats,
  type JobStatsStore,
} from "@/lib/jobStatsSchema";
import type { JobMeta } from "@/lib/jobViewTypes";
import { normalizeRomanNumerals } from "@/lib/romanNumerals";
import {
  NEXON_OPEN_API_BASE,
  NexonApiError,
} from "./nexonApi";
import {
  NEXON_RATE_LIMIT_ERROR_CODE,
  PoliteRateLimiter,
  fetchNexonJsonWithBackoff,
  isHttpsUrl,
  isMaintenanceOrQuotaStopError,
} from "./nexonClient";

export { NEXON_RATE_LIMIT_ERROR_CODE };
export const DEFAULT_STATS_SOURCE_NOTE = "Data based on NEXON Open API";

export function getKstYesterdayDate(now: Date = new Date()): string {
  const kstMs = now.getTime() + 9 * 60 * 60 * 1000 - 24 * 60 * 60 * 1000;
  return new Date(kstMs).toISOString().slice(0, 10);
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const MAX_LINK_SKILLS = 20;
const MAX_ABILITY_OPTIONS = 20;
const MAX_HYPER_PASSIVES = 15;
const MAX_HEXA_CORES = 15;
const MAX_HYPER_STATS = 20;
const MAX_V_CORES = 20;
const MAX_HEXA_STATS = 20;
const MAX_CLASS_RANKING_PAGES = 5;

export interface CharacterBuildSample {
  /** Canonical job slug (e.g. "hero"). Resolved alongside jobName via jobRegistry. */
  jobSlug?: string;
  /** Raw job/class name (e.g. "히어로", "아크메이지(불,독)"). */
  jobName?: string;
  characterName?: string;
  level?: number;
  linkSkillsBoss: readonly string[];
  abilityOptions: readonly string[];
  hyperPassives: readonly string[];
  hexaCores: readonly string[];
  hyperStats?: readonly string[];
  vCores?: readonly string[];
  hexaStats?: readonly string[];
}

export interface AggregateCharacterSamplesParams {
  samples: readonly CharacterBuildSample[];
  previousStore?: JobStatsStore | null;
  minLevel?: number;
  snapshotLabel?: string;
  nowIso?: string;
  sourceNote?: string;
  /** Optional population counts per job slug (e.g., from wider ranking scan). */
  populationCountsBySlug?: Readonly<Record<string, number>>;
}

export interface SyncJobStatsOptions {
  apiKey?: string;
  samplePerJob?: number;
  minLevel?: number;
  maxRankingPages?: number;
  maxRequestsPerSecond?: number;
  concurrency?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  /** YYYY-MM-DD (KST) date for Nexon ranking endpoint. Defaults to KST yesterday. */
  date?: string;
  snapshotLabel?: string;
  sourceNote?: string;
  previousStore?: JobStatsStore | null;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  nowIso?: string;
}

export interface SyncJobStatsResult {
  store: JobStatsStore;
  skillIcons: Record<string, string>;
}

function round1(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, round1(value)));
}

function resolveSampleJob(sample: CharacterBuildSample): JobMeta | null {
  if (sample.jobSlug) {
    const direct = JOB_BY_SLUG.get(sample.jobSlug);
    if (direct) return direct;
    const fromSlug = resolveJobByName(sample.jobSlug);
    if (fromSlug) return fromSlug;
  }
  if (sample.jobName) {
    return resolveJobByName(sample.jobName);
  }
  return null;
}

function buildPrevPctMap(
  prevItems: readonly AdoptionStatItem[] | undefined,
): Map<string, number> {
  const map = new Map<string, number>();
  if (!prevItems) return map;
  for (const item of prevItems) {
    map.set(item.name, item.pct);
  }
  return map;
}

function computeAdoptionList(params: {
  samples: readonly CharacterBuildSample[];
  selector: (sample: CharacterBuildSample) => readonly string[];
  limit: number;
  previousItems?: readonly AdoptionStatItem[];
  hasPreviousJobBaseline: boolean;
}): AdoptionStatItem[] {
  const { samples, selector, limit, previousItems, hasPreviousJobBaseline } =
    params;
  const sampleSize = samples.length;
  if (sampleSize === 0) return [];

  const counts = new Map<string, number>();
  for (const sample of samples) {
    const seen = new Set<string>();
    for (const raw of selector(sample)) {
      const cleaned = raw.trim();
      if (!cleaned || seen.has(cleaned)) continue;
      seen.add(cleaned);
      counts.set(cleaned, (counts.get(cleaned) ?? 0) + 1);
    }
  }

  const prevPctByName = hasPreviousJobBaseline
    ? buildPrevPctMap(previousItems)
    : null;

  const entries: AdoptionStatItem[] = [];
  for (const [name, count] of counts.entries()) {
    const pct = clampPct((count / sampleSize) * 100);
    const prevPct = prevPctByName?.get(name);
    const deltaPct =
      prevPct !== undefined
        ? Math.max(-100, Math.min(100, round1(pct - prevPct)))
        : null;
    entries.push({ name, pct, count, deltaPct });
  }

  entries.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.name.localeCompare(b.name, "ko");
  });

  return entries.slice(0, limit);
}

/**
 * Pure aggregation function that computes per-job population share, rank,
 * setup adoption percentages, and deltaPct vs an optional previous snapshot.
 */
export function aggregateCharacterSamples(
  params: AggregateCharacterSamplesParams,
): JobStatsStore {
  const {
    samples,
    previousStore = null,
    minLevel,
    nowIso = new Date().toISOString(),
    snapshotLabel = `${nowIso.slice(0, 10)} 주간 스냅샷`,
    sourceNote = DEFAULT_STATS_SOURCE_NOTE,
    populationCountsBySlug,
  } = params;

  const grouped = new Map<
    string,
    { job: JobMeta; samples: CharacterBuildSample[] }
  >();

  let totalSampleCount = 0;
  let observedMinLevel = Number.POSITIVE_INFINITY;

  for (const sample of samples) {
    const job = resolveSampleJob(sample);
    if (!job) continue;

    if (
      minLevel !== undefined &&
      typeof sample.level === "number" &&
      sample.level < minLevel
    ) {
      continue;
    }

    if (typeof sample.level === "number" && sample.level >= 0) {
      if (sample.level < observedMinLevel) {
        observedMinLevel = sample.level;
      }
    }

    let bucket = grouped.get(job.slug);
    if (!bucket) {
      bucket = { job, samples: [] };
      grouped.set(job.slug, bucket);
    }
    bucket.samples.push(sample);
    totalSampleCount += 1;
  }

  const effectiveMinLevel =
    minLevel !== undefined
      ? Math.max(0, Math.floor(minLevel))
      : Number.isFinite(observedMinLevel)
        ? Math.floor(observedMinLevel)
        : 0;

  const useExternalPopulation =
    populationCountsBySlug !== undefined &&
    Object.values(populationCountsBySlug).some((v) => v > 0);

  const populationMetric = new Map<string, number>();
  let totalPopulationCount = 0;
  for (const [slug, bucket] of grouped.entries()) {
    const popCount = useExternalPopulation
      ? Math.max(0, populationCountsBySlug?.[slug] ?? bucket.samples.length)
      : bucket.samples.length;
    populationMetric.set(slug, popCount);
    totalPopulationCount += popCount;
  }

  const rankedSlugs = Array.from(grouped.keys()).sort((a, b) => {
    const popDiff =
      (populationMetric.get(b) ?? 0) - (populationMetric.get(a) ?? 0);
    if (popDiff !== 0) return popDiff;
    const sampleDiff =
      (grouped.get(b)?.samples.length ?? 0) -
      (grouped.get(a)?.samples.length ?? 0);
    if (sampleDiff !== 0) return sampleDiff;
    return a.localeCompare(b);
  });

  const rankBySlug = new Map<string, number>();
  let prevPop = -1;
  let prevRank = 1;
  rankedSlugs.forEach((slug, index) => {
    const pop = populationMetric.get(slug) ?? 0;
    const rank = index === 0 ? 1 : pop === prevPop ? prevRank : index + 1;
    rankBySlug.set(slug, rank);
    prevPop = pop;
    prevRank = rank;
  });

  const jobs: Record<string, JobSetupStats> = {};
  for (const slug of rankedSlugs) {
    const bucket = grouped.get(slug);
    if (!bucket) continue;

    const sampleSize = bucket.samples.length;
    const popCount = populationMetric.get(slug) ?? sampleSize;
    const populationSharePct =
      totalPopulationCount > 0
        ? clampPct((popCount / totalPopulationCount) * 100)
        : 0;
    const populationRank = rankBySlug.get(slug) ?? 1;

    const prevJob = previousStore?.jobs[slug];
    const hasPreviousJobBaseline = Boolean(prevJob && prevJob.sampleSize > 0);

    jobs[slug] = {
      slug,
      jobName: bucket.job.name,
      populationSharePct,
      populationRank,
      sampleSize,
      minLevel: effectiveMinLevel,
      linkSkillsBoss: computeAdoptionList({
        samples: bucket.samples,
        selector: (s) => s.linkSkillsBoss.map(normalizeRomanNumerals),
        limit: MAX_LINK_SKILLS,
        previousItems: prevJob?.linkSkillsBoss,
        hasPreviousJobBaseline,
      }),
      abilityOptions: computeAdoptionList({
        samples: bucket.samples,
        selector: (s) => s.abilityOptions,
        limit: MAX_ABILITY_OPTIONS,
        previousItems: prevJob?.abilityOptions,
        hasPreviousJobBaseline,
      }),
      hyperPassives: computeAdoptionList({
        samples: bucket.samples,
        selector: (s) => s.hyperPassives.map(normalizeRomanNumerals),
        limit: MAX_HYPER_PASSIVES,
        previousItems: prevJob?.hyperPassives,
        hasPreviousJobBaseline,
      }),
      hexaCores: computeAdoptionList({
        samples: bucket.samples,
        selector: (s) => s.hexaCores.map(normalizeRomanNumerals),
        limit: MAX_HEXA_CORES,
        previousItems: prevJob?.hexaCores,
        hasPreviousJobBaseline,
      }),
      hyperStats: computeAdoptionList({
        samples: bucket.samples,
        selector: (s) => (s.hyperStats ?? []).map(normalizeRomanNumerals),
        limit: MAX_HYPER_STATS,
        previousItems: prevJob?.hyperStats,
        hasPreviousJobBaseline,
      }),
      vCores: computeAdoptionList({
        samples: bucket.samples,
        selector: (s) => (s.vCores ?? []).map(normalizeRomanNumerals),
        limit: MAX_V_CORES,
        previousItems: prevJob?.vCores,
        hasPreviousJobBaseline,
      }),
      hexaStats: computeAdoptionList({
        samples: bucket.samples,
        selector: (s) => (s.hexaStats ?? []).map(normalizeRomanNumerals),
        limit: MAX_HEXA_STATS,
        previousItems: prevJob?.hexaStats,
        hasPreviousJobBaseline,
      }),
      updatedAt: nowIso,
    };
  }

  return JobStatsStoreSchema.parse({
    updatedAt: nowIso,
    snapshotLabel,
    totalSampleCount,
    sourceNote,
    jobs,
  });
}

/**
 * Normalizes a raw Nexon ability_value string by stripping variable roll
 * percentages (e.g., "보스 몬스터 공격 시 데미지 20% 증가" -> "보스 몬스터 공격 시 데미지 증가")
 * while keeping fixed discrete lines like "패시브 스킬 레벨 1 증가" intact.
 */
export function normalizeAbilityOption(raw: string): string {
  const trimmed = raw.replace(/\s+/g, " ").trim();
  if (!trimmed) return "";

  if (trimmed.includes("재사용 대기시간이 미적용")) {
    return "스킬 재사용 대기시간 미적용";
  }

  return trimmed
    .replace(/\s*\d+(?:\.\d+)?%\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

interface RankingRow {
  character_name?: string;
  class_name?: string;
  sub_class_name?: string;
  character_level?: number;
}

interface RankingResponse {
  ranking?: RankingRow[];
}

interface CharacterIdResponse {
  ocid?: string;
}

interface LinkSkillEntry {
  skill_name?: string;
  skill_icon?: string;
  skill_level?: number;
}

interface LinkSkillResponse {
  character_link_skill?: LinkSkillEntry[];
  character_link_skill_preset_1?: LinkSkillEntry[];
  character_link_skill_preset_2?: LinkSkillEntry[];
  character_link_skill_preset_3?: LinkSkillEntry[];
  character_owned_link_skill?: LinkSkillEntry | null;
}

interface AbilityInfoEntry {
  ability_value?: string;
}

interface AbilityPreset {
  ability_info?: AbilityInfoEntry[];
}

interface AbilityResponse {
  ability_info?: AbilityInfoEntry[];
  ability_preset_1?: AbilityPreset | null;
  ability_preset_2?: AbilityPreset | null;
  ability_preset_3?: AbilityPreset | null;
}

interface CharacterSkillEntry {
  skill_name?: string;
  skill_level?: number;
  skill_icon?: string;
}

interface CharacterSkillResponse {
  character_skill?: CharacterSkillEntry[];
}

interface HexaCoreEntry {
  hexa_core_name?: string;
  hexa_core_level?: number;
}

interface HexaMatrixResponse {
  character_hexa_core_equipment?: HexaCoreEntry[];
}

interface HyperStatEntry {
  stat_type?: string;
  stat_level?: number;
}

interface HyperStatResponse {
  use_preset_no?: string;
  hyper_stat_preset_1?: HyperStatEntry[];
  hyper_stat_preset_2?: HyperStatEntry[];
  hyper_stat_preset_3?: HyperStatEntry[];
}

interface VMatrixCoreEntry {
  v_core_name?: string;
  v_core_type?: string;
  v_core_level?: number;
}

interface VMatrixResponse {
  character_v_core_equipment?: VMatrixCoreEntry[];
}

interface HexaStatCoreEntry {
  main_stat_name?: string;
  main_stat_level?: number;
}

interface HexaMatrixStatResponse {
  character_hexa_stat_core?: HexaStatCoreEntry[];
  character_hexa_stat_core_2?: HexaStatCoreEntry[];
  character_hexa_stat_core_3?: HexaStatCoreEntry[];
  character_hexa_stat_core_4?: HexaStatCoreEntry[];
}

interface CandidateCharacter {
  characterName: string;
  job: JobMeta;
  level: number;
}

async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
  shouldStop: () => boolean,
): Promise<void> {
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  let cursor = 0;

  const runners = Array.from({ length: limit }, async () => {
    while (!shouldStop()) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) break;
      await worker(items[index]);
    }
  });

  await Promise.all(runners);
}

/**
 * Fetches high-level character builds from Nexon Open API (ranking/overall ->
 * /id -> link-skill, ability, hyperpassive, hexamatrix) with polite rate
 * limiting and 429/OPENAPI00007 backoff, then aggregates them into a JobStatsStore.
 */
export async function syncJobStatsFromOpenApi(
  options: SyncJobStatsOptions = {},
): Promise<SyncJobStatsResult> {
  const apiKey = (options.apiKey ?? process.env.NEXON_OPEN_API_KEY ?? "").trim();
  if (!apiKey) {
    throw new Error("NEXON_OPEN_API_KEY 환경변수가 설정되지 않았습니다.");
  }

  const samplePerJob = Math.max(1, options.samplePerJob ?? 100);
  const minLevel = Math.max(0, options.minLevel ?? 260);
  const maxRankingPages = Math.max(1, options.maxRankingPages ?? 50);
  const maxRequestsPerSecond = Math.max(0.5, options.maxRequestsPerSecond ?? 4);
  const concurrency = Math.max(
    1,
    options.concurrency ?? Math.min(4, Math.ceil(maxRequestsPerSecond)),
  );
  const maxRetries = Math.max(0, options.maxRetries ?? 3);
  const baseBackoffMs = Math.max(10, options.baseBackoffMs ?? 500);
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleepImpl = options.sleepImpl ?? defaultSleep;
  const nowIso = options.nowIso ?? new Date().toISOString();
  const date = options.date ?? getKstYesterdayDate(new Date(nowIso));

  const limiter = new PoliteRateLimiter(maxRequestsPerSecond, sleepImpl);
  const fetchJson = <T>(endpoint: string): Promise<T> =>
    fetchNexonJsonWithBackoff<T>({
      endpoint,
      apiKey,
      limiter,
      fetchImpl,
      sleepImpl,
      maxRetries,
      baseBackoffMs,
    });

  const candidates: CandidateCharacter[] = [];
  const seenCharacters = new Set<string>();
  const sampledCountBySlug = new Map<string, number>();
  const populationCountsBySlug: Record<string, number> = {};
  let stopEarly = false;

  // 1. Scan overall rankings to gather per-job population distribution and candidates
  for (let page = 1; page <= maxRankingPages && !stopEarly; page++) {
    const endpoint = `${NEXON_OPEN_API_BASE}/ranking/overall?date=${encodeURIComponent(date)}&page=${page}`;
    let response: RankingResponse;
    try {
      response = await fetchJson<RankingResponse>(endpoint);
    } catch (err) {
      if (isMaintenanceOrQuotaStopError(err)) {
        stopEarly = true;
        break;
      }
      throw err;
    }

    const rows = Array.isArray(response.ranking) ? response.ranking : [];
    if (rows.length === 0) break;

    let belowMinLevelCount = 0;
    for (const row of rows) {
      const level =
        typeof row.character_level === "number" ? row.character_level : 0;
      if (level < minLevel) {
        belowMinLevelCount += 1;
        continue;
      }

      const job =
        resolveJobByName(row.sub_class_name) ??
        resolveJobByName(row.class_name);
      if (!job) continue;

      const characterName = (row.character_name ?? "").trim();
      if (!characterName || seenCharacters.has(characterName)) continue;
      seenCharacters.add(characterName);

      populationCountsBySlug[job.slug] =
        (populationCountsBySlug[job.slug] ?? 0) + 1;

      const currentForJob = sampledCountBySlug.get(job.slug) ?? 0;
      if (currentForJob < samplePerJob) {
        sampledCountBySlug.set(job.slug, currentForJob + 1);
        candidates.push({ characterName, job, level });
      }
    }

    // Overall rankings are ordered by level descending; once an entire page is below minLevel we can stop.
    if (belowMinLevelCount === rows.length) {
      break;
    }
  }

  // 1b. Fill jobs missing from the unfiltered scan via class-filtered overall rankings
  if (!stopEarly) {
    for (const job of JOB_REGISTRY) {
      if ((sampledCountBySlug.get(job.slug) ?? 0) >= samplePerJob) continue;
      const rankingClasses = getJobRankingClasses(job.slug);
      if (rankingClasses.length === 0) continue;

      let classSucceeded = false;
      for (const rankingClass of rankingClasses) {
        if (stopEarly) break;
        for (let page = 1; page <= MAX_CLASS_RANKING_PAGES; page++) {
          if ((sampledCountBySlug.get(job.slug) ?? 0) >= samplePerJob) break;
          const endpoint = `${NEXON_OPEN_API_BASE}/ranking/overall?date=${encodeURIComponent(date)}&page=${page}&class=${encodeURIComponent(rankingClass)}`;
          let response: RankingResponse;
          try {
            response = await fetchJson<RankingResponse>(endpoint);
          } catch (err) {
            if (isMaintenanceOrQuotaStopError(err)) {
              stopEarly = true;
              break;
            }
            if (err instanceof NexonApiError && err.status === 400) {
              break;
            }
            throw err;
          }

          const rows = Array.isArray(response.ranking) ? response.ranking : [];
          if (rows.length === 0) break;
          classSucceeded = true;

          for (const row of rows) {
            const level =
              typeof row.character_level === "number" ? row.character_level : 0;
            if (level < minLevel) continue;

            const resolved =
              resolveJobByName(row.sub_class_name) ??
              resolveJobByName(row.class_name);
            if (resolved && resolved.slug !== job.slug) continue;

            const characterName = (row.character_name ?? "").trim();
            if (!characterName || seenCharacters.has(characterName)) continue;

            const currentForJob = sampledCountBySlug.get(job.slug) ?? 0;
            if (currentForJob >= samplePerJob) break;
            seenCharacters.add(characterName);
            sampledCountBySlug.set(job.slug, currentForJob + 1);
            candidates.push({ characterName, job, level });
          }
        }
        if (classSucceeded) break;
      }
    }
  }

  // 2. Fetch character details (ocid -> link-skill, ability, hyperpassive, hexamatrix, ...)
  const samples: CharacterBuildSample[] = [];
  const skillIcons: Record<string, string> = {};
  const fetchOptionalJson = async <T>(endpoint: string): Promise<T | null> => {
    try {
      return await fetchJson<T>(endpoint);
    } catch (err) {
      if (
        err instanceof NexonApiError &&
        (err.status === 400 || err.status === 404)
      ) {
        return null;
      }
      throw err;
    }
  };

  await runWithConcurrency(
    candidates,
    concurrency,
    async (candidate) => {
      if (stopEarly) return;
      try {
        const idRes = await fetchJson<CharacterIdResponse>(
          `${NEXON_OPEN_API_BASE}/id?character_name=${encodeURIComponent(candidate.characterName)}`,
        );
        const ocid = (idRes.ocid ?? "").trim();
        if (!ocid) return;

        const encodedOcid = encodeURIComponent(ocid);
        const [
          linkRes,
          abilityRes,
          hyperRes,
          hexaRes,
          hyperStatRes,
          vMatrixRes,
          hexaStatRes,
        ] = await Promise.all([
          fetchJson<LinkSkillResponse>(
            `${NEXON_OPEN_API_BASE}/character/link-skill?ocid=${encodedOcid}`,
          ),
          fetchJson<AbilityResponse>(
            `${NEXON_OPEN_API_BASE}/character/ability?ocid=${encodedOcid}`,
          ),
          fetchJson<CharacterSkillResponse>(
            `${NEXON_OPEN_API_BASE}/character/skill?ocid=${encodedOcid}&character_skill_grade=hyperpassive`,
          ),
          fetchJson<HexaMatrixResponse>(
            `${NEXON_OPEN_API_BASE}/character/hexamatrix?ocid=${encodedOcid}`,
          ),
          fetchOptionalJson<HyperStatResponse>(
            `${NEXON_OPEN_API_BASE}/character/hyper-stat?ocid=${encodedOcid}`,
          ),
          fetchOptionalJson<VMatrixResponse>(
            `${NEXON_OPEN_API_BASE}/character/vmatrix?ocid=${encodedOcid}`,
          ),
          fetchOptionalJson<HexaMatrixStatResponse>(
            `${NEXON_OPEN_API_BASE}/character/hexamatrix-stat?ocid=${encodedOcid}`,
          ),
        ]);

        const rawLinks =
          linkRes.character_link_skill && linkRes.character_link_skill.length > 0
            ? linkRes.character_link_skill
            : linkRes.character_link_skill_preset_1 &&
                linkRes.character_link_skill_preset_1.length > 0
              ? linkRes.character_link_skill_preset_1
              : linkRes.character_link_skill_preset_2 &&
                  linkRes.character_link_skill_preset_2.length > 0
                ? linkRes.character_link_skill_preset_2
                : (linkRes.character_link_skill_preset_3 ?? []);

        const linkSkillsBoss: string[] = [];
        for (const entry of rawLinks) {
          const name = (entry.skill_name ?? "").trim();
          if (!name) continue;
          linkSkillsBoss.push(name);
          if (isHttpsUrl(entry.skill_icon)) {
            skillIcons[name] = entry.skill_icon;
          }
        }
        if (
          linkRes.character_owned_link_skill?.skill_name &&
          isHttpsUrl(linkRes.character_owned_link_skill.skill_icon)
        ) {
          skillIcons[linkRes.character_owned_link_skill.skill_name.trim()] =
            linkRes.character_owned_link_skill.skill_icon;
        }

        const rawAbilityLines: AbilityInfoEntry[] = [
          ...(abilityRes.ability_info ?? []),
          ...(abilityRes.ability_preset_1?.ability_info ?? []),
          ...(abilityRes.ability_preset_2?.ability_info ?? []),
          ...(abilityRes.ability_preset_3?.ability_info ?? []),
        ];

        const abilityOptions: string[] = [];
        for (const entry of rawAbilityLines) {
          const normalized = normalizeAbilityOption(entry.ability_value ?? "");
          if (normalized) abilityOptions.push(normalized);
        }

        const hyperPassives: string[] = [];
        for (const entry of hyperRes.character_skill ?? []) {
          const name = (entry.skill_name ?? "").trim();
          const skillLevel =
            typeof entry.skill_level === "number" ? entry.skill_level : 0;
          if (!name) continue;
          if (isHttpsUrl(entry.skill_icon)) {
            skillIcons[name] = entry.skill_icon;
          }
          if (skillLevel > 0) {
            hyperPassives.push(name);
          }
        }

        const hexaCores: string[] = [];
        for (const entry of hexaRes.character_hexa_core_equipment ?? []) {
          const name = (entry.hexa_core_name ?? "").trim();
          const coreLevel =
            typeof entry.hexa_core_level === "number"
              ? entry.hexa_core_level
              : 0;
          if (name && coreLevel > 0) {
            hexaCores.push(name);
          }
        }

        const hyperStats: string[] = [];
        if (hyperStatRes) {
          const presetNo = (hyperStatRes.use_preset_no ?? "1").trim();
          const presetByNo: Record<string, HyperStatEntry[] | undefined> = {
            "1": hyperStatRes.hyper_stat_preset_1,
            "2": hyperStatRes.hyper_stat_preset_2,
            "3": hyperStatRes.hyper_stat_preset_3,
          };
          const activePreset =
            presetByNo[presetNo] ?? hyperStatRes.hyper_stat_preset_1 ?? [];
          for (const entry of activePreset) {
            const statType = (entry.stat_type ?? "").trim();
            const statLevel =
              typeof entry.stat_level === "number" ? entry.stat_level : 0;
            if (statType && statLevel > 0) hyperStats.push(statType);
          }
        }

        const vCores: string[] = [];
        for (const entry of vMatrixRes?.character_v_core_equipment ?? []) {
          const name = (entry.v_core_name ?? "").trim();
          const coreLevel =
            typeof entry.v_core_level === "number" ? entry.v_core_level : 0;
          if (name && coreLevel > 0) vCores.push(name);
        }

        const hexaStats: string[] = [];
        for (const coreList of [
          hexaStatRes?.character_hexa_stat_core,
          hexaStatRes?.character_hexa_stat_core_2,
          hexaStatRes?.character_hexa_stat_core_3,
          hexaStatRes?.character_hexa_stat_core_4,
        ]) {
          for (const entry of coreList ?? []) {
            const name = (entry.main_stat_name ?? "").trim();
            const mainLevel =
              typeof entry.main_stat_level === "number"
                ? entry.main_stat_level
                : 0;
            if (name && mainLevel > 0) hexaStats.push(name);
          }
        }

        samples.push({
          jobSlug: candidate.job.slug,
          jobName: candidate.job.name,
          characterName: candidate.characterName,
          level: candidate.level,
          linkSkillsBoss,
          abilityOptions,
          hyperPassives,
          hexaCores,
          hyperStats,
          vCores,
          hexaStats,
        });
      } catch (err) {
        if (isMaintenanceOrQuotaStopError(err)) {
          stopEarly = true;
          return;
        }
        // Individual character lookup errors (e.g. 400 private/renamed character) are skipped gracefully.
        if (err instanceof NexonApiError && err.status === 400) {
          return;
        }
        throw err;
      }
    },
    () => stopEarly,
  );

  if (stopEarly) {
    throw new Error(
      "Nexon API 부분 응답으로 직업 통계를 완성할 수 없어 스냅샷을 저장하지 않습니다.",
    );
  }
  if (samples.length === 0) {
    throw new Error(
      "수집된 직업 통계 표본이 없어 기존 스냅샷을 비우지 않습니다.",
    );
  }

  const store = aggregateCharacterSamples({
    samples,
    previousStore: options.previousStore ?? null,
    minLevel,
    snapshotLabel: options.snapshotLabel ?? `${date} 주간 스냅샷`,
    sourceNote: options.sourceNote ?? DEFAULT_STATS_SOURCE_NOTE,
    nowIso,
    populationCountsBySlug,
  });

  return { store, skillIcons };
}
