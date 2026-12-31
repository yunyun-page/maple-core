import { JOB_REGISTRY, resolveJobByName } from "@/lib/jobRegistry";
import { getJobRankingClasses } from "@/lib/jobRankingClass";
import {
  OFFICIAL_SKILL_GRADES,
  JobSkillCatalogSchema,
  type JobSkillCatalog,
  type JobSkillCatalogEntry,
  type OfficialSkill,
  type OfficialSkillGrade,
} from "@/lib/jobSkillSchema";
import { NEXON_OPEN_API_BASE, NexonApiError } from "./nexonApi";
import {
  PoliteRateLimiter,
  fetchNexonJsonWithBackoff,
  isHttpsUrl,
  isMaintenanceOrQuotaStopError,
} from "./nexonClient";

export const DEFAULT_SKILL_CATALOG_SOURCE_NOTE =
  "Data based on NEXON Open API (직업별 공식 스킬 도감)";

const MAX_DESCRIPTION_LENGTH = 400;
const MIN_LEVEL_FOR_SIXTH_JOB = 260;

export interface SyncJobSkillCatalogOptions {
  apiKey?: string;
  /** YYYY-MM-DD (KST) ranking date. Defaults to KST yesterday. */
  date?: string;
  maxRequestsPerSecond?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  nowIso?: string;
  /** Optional subset of job slugs for targeted runs/tests. */
  slugs?: readonly string[];
  previousCatalog?: JobSkillCatalog | null;
}

export interface SyncJobSkillCatalogResult {
  catalog: JobSkillCatalog;
  skillIcons: Record<string, string>;
  failures: Array<{ slug: string; error: string }>;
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

interface CharacterSkillEntry {
  skill_name?: string;
  skill_description?: string;
  skill_icon?: string;
}

interface CharacterSkillResponse {
  character_skill?: CharacterSkillEntry[];
}

function getKstYesterdayDate(now: Date): string {
  const kstMs = now.getTime() + 9 * 60 * 60 * 1000 - 24 * 60 * 60 * 1000;
  return new Date(kstMs).toISOString().slice(0, 10);
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeDescription(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return undefined;
  if (cleaned.length <= MAX_DESCRIPTION_LENGTH) return cleaned;
  return `${cleaned.slice(0, MAX_DESCRIPTION_LENGTH - 1)}…`;
}

export function parseCharacterSkillEntries(
  entries: readonly CharacterSkillEntry[] | undefined,
  grade: OfficialSkillGrade,
): OfficialSkill[] {
  if (!Array.isArray(entries)) return [];
  const seen = new Set<string>();
  const out: OfficialSkill[] = [];
  for (const entry of entries) {
    const name = (entry?.skill_name ?? "").trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const skill: OfficialSkill = { name, grade };
    if (isHttpsUrl(entry.skill_icon)) {
      skill.icon = entry.skill_icon.trim();
    }
    const description = sanitizeDescription(entry.skill_description);
    if (description) {
      skill.description = description;
    }
    out.push(skill);
  }
  return out;
}

function resolveCandidateFromRanking(
  rows: readonly RankingRow[] | undefined,
): { characterName: string; level: number } | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const parsed = rows
    .map((row) => ({
      characterName: (row.character_name ?? "").trim(),
      level:
        typeof row.character_level === "number" &&
        Number.isFinite(row.character_level)
          ? row.character_level
          : 0,
    }))
    .filter((row) => row.characterName.length > 0);
  if (parsed.length === 0) return null;
  const highLevel = parsed.find(
    (row) => row.level >= MIN_LEVEL_FOR_SIXTH_JOB,
  );
  return highLevel ?? parsed[0]!;
}

/**
 * Collects the complete official skill list (all advancement grades) for each
 * job by sampling one high-level character per job via class-filtered overall
 * rankings, then calling `/character/skill` for every grade.
 */
export async function syncJobSkillCatalogFromOpenApi(
  options: SyncJobSkillCatalogOptions = {},
): Promise<SyncJobSkillCatalogResult> {
  const apiKey = (options.apiKey ?? process.env.NEXON_OPEN_API_KEY ?? "").trim();
  if (!apiKey) {
    throw new Error("NEXON_OPEN_API_KEY 환경변수가 설정되지 않았습니다.");
  }

  const nowIso = options.nowIso ?? new Date().toISOString();
  const date = options.date ?? getKstYesterdayDate(new Date(nowIso));
  const maxRequestsPerSecond = Math.max(0.5, options.maxRequestsPerSecond ?? 4);
  const maxRetries = Math.max(0, options.maxRetries ?? 3);
  const baseBackoffMs = Math.max(10, options.baseBackoffMs ?? 500);
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleepImpl = options.sleepImpl ?? defaultSleep;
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

  const targetSlugs = options.slugs
    ? new Set(options.slugs)
    : new Set(JOB_REGISTRY.map((job) => job.slug));
  const jobs = JOB_REGISTRY.filter((job) => targetSlugs.has(job.slug));

  const collected: Record<string, JobSkillCatalogEntry> = {};
  const skillIcons: Record<string, string> = {};
  const failures: Array<{ slug: string; error: string }> = [];
  let stopEarly = false;

  for (const job of jobs) {
    if (stopEarly) break;
    try {
      const rankingClasses = getJobRankingClasses(job.slug);
      let candidate: { characterName: string; level: number } | null = null;
      let lastRankingError: unknown;

      for (const rankingClass of rankingClasses) {
        try {
          const rankingRes = await fetchJson<RankingResponse>(
            `${NEXON_OPEN_API_BASE}/ranking/overall?date=${encodeURIComponent(date)}&page=1&class=${encodeURIComponent(rankingClass)}`,
          );
          candidate = resolveCandidateFromRanking(rankingRes.ranking);
          if (candidate) break;
        } catch (err) {
          lastRankingError = err;
          if (isMaintenanceOrQuotaStopError(err)) throw err;
          if (err instanceof NexonApiError && err.status === 400) continue;
          throw err;
        }
      }

      if (!candidate) {
        // Fallback: unfiltered top page may still contain the job.
        const fallbackRes = await fetchJson<RankingResponse>(
          `${NEXON_OPEN_API_BASE}/ranking/overall?date=${encodeURIComponent(date)}&page=1`,
        );
        const rows = Array.isArray(fallbackRes.ranking)
          ? fallbackRes.ranking
          : [];
        const match = rows.find((row) => {
          const resolved =
            resolveJobByName(row.sub_class_name) ??
            resolveJobByName(row.class_name);
          return resolved?.slug === job.slug;
        });
        if (match) {
          candidate = {
            characterName: (match.character_name ?? "").trim(),
            level:
              typeof match.character_level === "number"
                ? match.character_level
                : 0,
          };
        }
      }

      if (!candidate) {
        const reason =
          lastRankingError instanceof Error
            ? lastRankingError.message
            : "class-filtered ranking returned no candidate";
        failures.push({ slug: job.slug, error: reason });
        continue;
      }

      const idRes = await fetchJson<CharacterIdResponse>(
        `${NEXON_OPEN_API_BASE}/id?character_name=${encodeURIComponent(candidate.characterName)}`,
      );
      const ocid = (idRes.ocid ?? "").trim();
      if (!ocid) {
        failures.push({
          slug: job.slug,
          error: `ocid not found for ${candidate.characterName}`,
        });
        continue;
      }

      const encodedOcid = encodeURIComponent(ocid);
      const gradeResults = await Promise.all(
        OFFICIAL_SKILL_GRADES.map(async (grade) => {
          try {
            const res = await fetchJson<CharacterSkillResponse>(
              `${NEXON_OPEN_API_BASE}/character/skill?ocid=${encodedOcid}&character_skill_grade=${encodeURIComponent(grade)}`,
            );
            return { grade, entries: res.character_skill };
          } catch (err) {
            if (err instanceof NexonApiError && err.status === 400) {
              return { grade, entries: [] as CharacterSkillEntry[] };
            }
            throw err;
          }
        }),
      );

      const skills: OfficialSkill[] = [];
      for (const { grade, entries } of gradeResults) {
        const parsed = parseCharacterSkillEntries(entries, grade);
        for (const skill of parsed) {
          skills.push(skill);
          if (skill.icon) {
            skillIcons[skill.name] = skill.icon;
          }
        }
      }

      if (skills.length === 0) {
        failures.push({
          slug: job.slug,
          error: `no skills returned for ${candidate.characterName}`,
        });
        continue;
      }

      collected[job.slug] = {
        jobName: job.name,
        skills,
      };
    } catch (err) {
      if (isMaintenanceOrQuotaStopError(err)) {
        stopEarly = true;
        break;
      }
      failures.push({
        slug: job.slug,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (stopEarly) {
    throw new Error(
      "Nexon API 할당량/점검으로 공식 스킬 도감 수집이 중단되어 저장하지 않습니다.",
    );
  }
  const previousCatalog =
    options.previousCatalog && Object.keys(options.previousCatalog.jobs).length > 0
      ? options.previousCatalog
      : null;
  if (Object.keys(collected).length === 0) {
    if (previousCatalog) {
      return { catalog: previousCatalog, skillIcons: {}, failures };
    }
    throw new Error(
      "수집된 공식 스킬 도감이 없어 기존 데이터를 비우지 않습니다.",
    );
  }

  const previousJobs = previousCatalog?.jobs ?? {};
  const catalog: JobSkillCatalog = JobSkillCatalogSchema.parse({
    schemaVersion: 1,
    updatedAt: nowIso,
    sourceNote: DEFAULT_SKILL_CATALOG_SOURCE_NOTE,
    jobs: {
      ...previousJobs,
      ...collected,
    },
  });

  return { catalog, skillIcons, failures };
}
