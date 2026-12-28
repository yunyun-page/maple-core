import { readFile } from "node:fs/promises";
import path from "node:path";
import { parsePatchJobBalance } from "@/pipeline/jobBalanceParser";
import {
  JOB_BY_SLUG,
  JOB_REGISTRY,
  resolveJobByName,
} from "./jobRegistry";
import type {
  JobDetailData,
  JobMinorFixEntry,
  JobPatchEntry,
  JobsHubData,
  JobsHubPatchOption,
  PatchJobBalanceReport,
  PatchJobSummaryRow,
} from "./jobViewTypes";
import { loadPatchTimeline, type MinorPatchBulletView } from "./patchAuxData";
import { comparePatchRecency } from "./patchCycle";
import { isSafeId } from "./safeId";
import { PatchIndexSchema, type PatchIndexEntry } from "./schema";

export interface JobBalanceRepositoryOptions {
  patchesDir?: string;
  rawDir?: string;
  auxDir?: string;
}

interface RawPatchMeta {
  sourceUrl?: string;
  title?: string;
}

interface LoadedBalanceStore {
  reports: PatchJobBalanceReport[];
  minorFixesBySlug: Map<string, JobMinorFixEntry[]>;
  minorCountsBySlug: Record<string, number>;
}

const storeCache = new Map<string, Promise<LoadedBalanceStore>>();

function isEnoent(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: unknown }).code === "ENOENT"
  );
}

async function readTextIfExists(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, "utf-8");
  } catch (err) {
    if (isEnoent(err)) return null;
    throw err;
  }
}

function resolveInside(baseDir: string, fileName: string): string | null {
  const baseResolved = path.resolve(baseDir);
  const filePath = path.resolve(baseResolved, fileName);
  if (!filePath.startsWith(baseResolved + path.sep)) return null;
  return filePath;
}

async function loadSkillIconMap(
  rawDir: string,
): Promise<Readonly<Record<string, string>>> {
  const candidates = [
    path.resolve(rawDir, "../jobs/skill-icons.json"),
    path.resolve(process.cwd(), "data/jobs/skill-icons.json"),
  ];
  for (const candidate of candidates) {
    const raw = await readTextIfExists(candidate);
    if (raw === null) continue;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === "string" && v.trim()) {
            out[k] = v.trim();
          }
        }
        return out;
      }
    } catch {
      return {};
    }
  }
  return {};
}

async function loadPatchIndex(patchesDir: string): Promise<PatchIndexEntry[]> {
  const indexPath = path.join(path.resolve(patchesDir), "index.json");
  const raw = await readTextIfExists(indexPath);
  if (raw === null) return [];
  const parsed = PatchIndexSchema.parse(JSON.parse(raw));
  return parsed.sort(comparePatchRecency);
}

async function loadStore(
  options?: JobBalanceRepositoryOptions,
): Promise<LoadedBalanceStore> {
  const patchesDir = path.resolve(
    options?.patchesDir ?? path.resolve(process.cwd(), "data/patches"),
  );
  const rawDir = path.resolve(
    options?.rawDir ?? path.resolve(process.cwd(), "data/raw"),
  );
  const auxDir = path.resolve(
    options?.auxDir ?? path.resolve(process.cwd(), "data/patch-aux"),
  );

  const cacheKey = `${patchesDir}|${rawDir}|${auxDir}`;
  const cached = storeCache.get(cacheKey);
  if (cached) return cached;

  const promise = (async (): Promise<LoadedBalanceStore> => {
    const [indexEntries, skillIconMap] = await Promise.all([
      loadPatchIndex(patchesDir),
      loadSkillIconMap(rawDir),
    ]);

    const reports: PatchJobBalanceReport[] = [];
    const minorFixesBySlug = new Map<string, JobMinorFixEntry[]>();
    const minorCountsBySlug: Record<string, number> = {};

    for (const entry of indexEntries) {
      if (!isSafeId(entry.id)) continue;

      const txtPath = resolveInside(rawDir, `${entry.id}.txt`);
      const metaPath = resolveInside(rawDir, `${entry.id}.meta.json`);
      if (!txtPath || !metaPath) continue;

      const [rawText, metaRaw, timeline] = await Promise.all([
        readTextIfExists(txtPath),
        readTextIfExists(metaPath),
        loadPatchTimeline(entry.id, auxDir),
      ]);

      if (rawText !== null) {
        let meta: RawPatchMeta = {};
        if (metaRaw !== null) {
          try {
            meta = JSON.parse(metaRaw) as RawPatchMeta;
          } catch {
            meta = {};
          }
        }
        const sourceUrl =
          typeof meta.sourceUrl === "string" ? meta.sourceUrl : "";

        const report = parsePatchJobBalance({
          patchId: entry.id,
          version: entry.version,
          server: entry.server,
          publishedAt: entry.publishedAt,
          title: entry.title,
          sourceUrl,
          rawText,
          skillIconMap,
        });
        reports.push(report);
      }

      if (timeline && timeline.entries.length > 0) {
        for (const minorEntry of timeline.entries) {
          const bulletsBySlug = new Map<string, MinorPatchBulletView[]>();
          for (const bullet of minorEntry.bullets) {
            const matchedSlugs = new Set<string>();
            for (const tag of bullet.tags) {
              const job = resolveJobByName(tag);
              if (job) matchedSlugs.add(job.slug);
            }
            for (const slug of matchedSlugs) {
              let list = bulletsBySlug.get(slug);
              if (!list) {
                list = [];
                bulletsBySlug.set(slug, list);
              }
              list.push(bullet);
            }
          }

          for (const [slug, matchedBullets] of bulletsBySlug.entries()) {
            let list = minorFixesBySlug.get(slug);
            if (!list) {
              list = [];
              minorFixesBySlug.set(slug, list);
            }
            const fixEntry: JobMinorFixEntry = {
              patchId: entry.id,
              version: minorEntry.baseVersion || entry.version,
              minorSeq: minorEntry.minorSeq,
              title: minorEntry.title,
              url: minorEntry.url,
              publishedAt: minorEntry.publishedAt,
              bullets: matchedBullets,
            };
            if (minorEntry.appliedAtLabel) {
              fixEntry.appliedAtLabel = minorEntry.appliedAtLabel;
            }
            list.push(fixEntry);
            minorCountsBySlug[slug] =
              (minorCountsBySlug[slug] ?? 0) + matchedBullets.length;
          }
        }
      }
    }

    return { reports, minorFixesBySlug, minorCountsBySlug };
  })();

  storeCache.set(cacheKey, promise);
  return promise;
}

export function getAllJobSlugs(): string[] {
  return JOB_REGISTRY.map((job) => job.slug);
}

export async function getJobsHubData(
  options?: JobBalanceRepositoryOptions,
): Promise<JobsHubData> {
  const store = await loadStore(options);

  const patches: JobsHubPatchOption[] = store.reports.map((report) => {
    const jobRows: Record<string, PatchJobSummaryRow> = {};
    let numericJobCount = 0;

    for (const [slug, jobEntry] of Object.entries(report.jobs)) {
      if (jobEntry.numericCount > 0) {
        numericJobCount++;
      }
      let numericUpCount = 0;
      let numericDownCount = 0;
      for (const skill of jobEntry.skills) {
        for (const bullet of skill.bullets) {
          for (const diff of bullet.numericDiffs) {
            if (diff.direction === "up") numericUpCount++;
            else if (diff.direction === "down") numericDownCount++;
          }
        }
      }
      jobRows[slug] = {
        slug,
        numericCount: jobEntry.numericCount,
        numericUpCount,
        numericDownCount,
        functionalCount: jobEntry.functionalCount,
        bugfixCount: jobEntry.bugfixCount,
        totalCount: jobEntry.totalCount,
        skillNames: jobEntry.skills.map((s) => s.skillName),
      };
    }

    return {
      patchId: report.patchId,
      version: report.version,
      server: report.server,
      publishedAt: report.publishedAt,
      title: report.title,
      sourceUrl: report.sourceUrl,
      changedJobCount: Object.keys(jobRows).length,
      numericJobCount,
      commonChanges: report.commonChanges,
      jobRows,
    };
  });

  return {
    jobs: [...JOB_REGISTRY],
    patches,
    latestPatchId: patches[0]?.patchId ?? null,
    minorCountsBySlug: { ...store.minorCountsBySlug },
  };
}

export async function getJobDetailData(
  slug: string,
  options?: JobBalanceRepositoryOptions,
): Promise<JobDetailData | null> {
  const job = JOB_BY_SLUG.get(slug);
  if (!job) return null;

  const store = await loadStore(options);
  const history: JobPatchEntry[] = [];
  for (const report of store.reports) {
    const entry = report.jobs[job.slug];
    if (entry) {
      history.push(entry);
    }
  }

  const minorFixes = [...(store.minorFixesBySlug.get(job.slug) ?? [])];

  return {
    job,
    history,
    minorFixes,
  };
}
