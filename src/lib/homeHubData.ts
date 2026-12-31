import { computeEventStatusAndDday, sortEventsByUrgency } from "@/lib/eventUtils";
import type { MapleEventCostType, MapleEventStore } from "@/lib/eventSchema";
import {
  projectPatchFeedSummary,
  type PatchFeedItem,
  type PatchFeedPersonaBadge,
  type PatchFeedRevisionBadge,
} from "@/lib/feedSummary";
import type {
  JobMeta,
  JobRole,
  JobsHubData,
  PatchJobSummaryRow,
} from "@/lib/jobViewTypes";
import type { MinorPatchTimelineView } from "@/lib/patchAuxData";
import type { ProgressionTier } from "@/lib/playerProfile";
import {
  findActiveTestworldPatch,
  getKstDateIso,
  resolvePatchLifecycle,
  type PatchLifecycleInfo,
} from "@/lib/patchCycle";
import type {
  Category,
  PatchIndexEntry,
  PatchSummary,
  PersonaGroup,
  PersonaImpact,
} from "@/lib/schema";

export interface HomeHubPatchItem {
  id: string;
  categories: Category[];
  title: string;
  summary: string;
  topImpact?: {
    group: PersonaGroup;
    job?: string;
    impact: PersonaImpact["impact"];
  };
  personaImpacts?: PatchFeedPersonaBadge[];
  revision?: PatchFeedRevisionBadge;
}

export interface HomeHubMinorEntry {
  id: string;
  version: string;
  minorSeq: number | null;
  title: string;
  publishedAt: string;
  url: string;
  bulletCount: number;
  highlightText?: string;
}

export interface HomeHubLatestPatch {
  id: string;
  version: string;
  server: "live" | "test";
  title: string;
  publishedAt: string;
  updatedAt: string;
  lifecycle: PatchLifecycleInfo;
  tldr: string[];
  itemCount: number;
  topItems: HomeHubPatchItem[];
  allItems?: HomeHubPatchItem[];
  minorUpdateCount: number;
  minorEntries: HomeHubMinorEntry[];
}

export interface HomeHubEventSummary {
  key: string;
  noticeId: number;
  title: string;
  url: string;
  eventStart: string | null;
  eventEnd: string | null;
  exchangeEnd: string | null;
  costType?: MapleEventCostType;
  costSummary?: string | null;
  primaryTask: string | null;
  specRewards: string[];
  cosmeticRewards: string[];
}

export interface HomeHubJobCard {
  slug: string;
  name: string;
  branch: string;
  role: JobRole;
  mainStat: string;
  avatarUrl: string;
  numericCount: number;
  numericUpCount?: number;
  numericDownCount?: number;
  functionalCount: number;
  bugfixCount: number;
  totalCount: number;
  skillNames: string[];
  minorCount: number;
}

export interface HomeHubJobLookupEntry {
  slug: string;
  name: string;
  aliases: string[];
  branch: string;
  role: JobRole;
  mainStat: string;
  avatarUrl: string;
  numericCount: number;
  numericUpCount?: number;
  numericDownCount?: number;
  functionalCount: number;
  bugfixCount: number;
  totalCount: number;
  skillNames: string[];
  minorCount: number;
}

export interface HomeHubJobsBriefing {
  patchId: string;
  version: string;
  server: "live" | "test";
  publishedAt: string;
  changedJobCount: number;
  numericJobCount: number;
  commonChangeCount: number;
  topChangedJobs: HomeHubJobCard[];
}

export interface HomeHubData {
  referenceNowMs: number;
  latestPatch: HomeHubLatestPatch | null;
  activeTestPatch: PatchIndexEntry | null;
  events: {
    activeCount: number;
    exchangeOnlyCount: number;
    urgentCount: number;
    items: HomeHubEventSummary[];
  };
  jobs: HomeHubJobsBriefing | null;
  jobLookup: HomeHubJobLookupEntry[];
}

export interface BuildHomeHubDataInput {
  patches: PatchIndexEntry[];
  latest: PatchSummary | null;
  latestTimeline: MinorPatchTimelineView | null;
  eventStore: MapleEventStore;
  jobsHubData: JobsHubData;
  nowMs?: number;
}

const IMPACT_PRIORITY: Record<PersonaImpact["impact"], number> = {
  nerf: 0,
  mixed: 1,
  buff: 2,
  neutral: 3,
};

function selectTopImpact(
  impacts: PatchFeedItem["persona_impacts"],
): HomeHubPatchItem["topImpact"] {
  if (!impacts || impacts.length === 0) return undefined;
  let best = impacts[0]!;
  for (let i = 1; i < impacts.length; i++) {
    const candidate = impacts[i]!;
    if (IMPACT_PRIORITY[candidate.impact] < IMPACT_PRIORITY[best.impact]) {
      best = candidate;
    }
  }
  return best.job
    ? { group: best.group, job: best.job, impact: best.impact }
    : { group: best.group, impact: best.impact };
}

function toHomeHubPatchItem(item: PatchFeedItem): HomeHubPatchItem {
  const result: HomeHubPatchItem = {
    id: item.id,
    categories: item.categories,
    title: item.title,
    summary: item.summary,
  };
  const topImpact = selectTopImpact(item.persona_impacts);
  if (topImpact) result.topImpact = topImpact;
  if (item.persona_impacts?.length) {
    result.personaImpacts = item.persona_impacts.map((impact) =>
      impact.job
        ? { group: impact.group, job: impact.job, impact: impact.impact }
        : { group: impact.group, impact: impact.impact },
    );
  }
  if (item.revision) result.revision = item.revision;
  return result;
}

function buildJobCard(
  job: JobMeta,
  row: PatchJobSummaryRow | undefined,
  minorCount: number,
): HomeHubJobCard {
  return {
    slug: job.slug,
    name: job.name,
    branch: job.branch,
    role: job.role,
    mainStat: job.mainStat,
    avatarUrl: job.avatarUrl,
    numericCount: row?.numericCount ?? 0,
    numericUpCount: row?.numericUpCount ?? 0,
    numericDownCount: row?.numericDownCount ?? 0,
    functionalCount: row?.functionalCount ?? 0,
    bugfixCount: row?.bugfixCount ?? 0,
    totalCount: row?.totalCount ?? 0,
    skillNames: row ? [...row.skillNames] : [],
    minorCount,
  };
}

function buildLatestPatch(
  latest: PatchSummary | null,
  patches: PatchIndexEntry[],
  latestTimeline: MinorPatchTimelineView | null,
  referenceDate = getKstDateIso(),
): HomeHubLatestPatch | null {
  if (!latest) return null;
  const feed = projectPatchFeedSummary(latest);
  const lifecycle = resolvePatchLifecycle(latest, patches, referenceDate);
  const minorEntries: HomeHubMinorEntry[] = (
    latestTimeline?.entries ?? []
  )
    .slice(0, 2)
    .map((entry) => {
      const firstBullet = entry.bullets[0];
      const mapped: HomeHubMinorEntry = {
        id: String(entry.noticeId),
        version: entry.baseVersion,
        minorSeq: entry.minorSeq,
        title: entry.title,
        publishedAt: entry.publishedAt,
        url: entry.url,
        bulletCount: entry.bullets.length,
      };
      if (firstBullet) mapped.highlightText = firstBullet.text;
      return mapped;
    });

  return {
    id: latest.id,
    version: latest.version,
    server: latest.server,
    title: latest.title,
    publishedAt: latest.publishedAt,
    updatedAt: feed.updatedAt,
    lifecycle,
    tldr: feed.tldr.slice(0, 3),
    itemCount: feed.items.length,
    topItems: feed.items.slice(0, 4).map(toHomeHubPatchItem),
    allItems: feed.items.map(toHomeHubPatchItem),
    minorUpdateCount: latestTimeline?.entries.length ?? 0,
    minorEntries,
  };
}

function buildEvents(
  eventStore: MapleEventStore,
  referenceNowMs: number,
): HomeHubData["events"] {
  const gameEvents = eventStore.events.filter(
    (event) =>
      (event.eventCategory ?? "game") !== "cashshop" &&
      event.sourceBoard !== "cashshop",
  );
  const sortedEvents = sortEventsByUrgency(gameEvents, referenceNowMs);

  let activeCount = 0;
  let exchangeOnlyCount = 0;
  let urgentCount = 0;
  const items: HomeHubEventSummary[] = [];

  for (const event of sortedEvents) {
    const info = computeEventStatusAndDday(event, referenceNowMs);
    if (info.status === "active") activeCount++;
    else if (info.status === "exchange_only") exchangeOnlyCount++;

    if (
      info.status !== "ended" &&
      info.urgentDaysLeft !== null &&
      info.urgentDaysLeft <= 3
    ) {
      urgentCount++;
    }

    if (info.status === "ended" || items.length >= 12) continue;

    const item: HomeHubEventSummary = {
      key: `${event.sourceBoard ?? "event"}:${event.noticeId}`,
      noticeId: event.noticeId,
      title: event.title,
      url: event.url,
      eventStart: event.eventStart,
      eventEnd: event.eventEnd,
      exchangeEnd: event.exchangeEnd,
      primaryTask:
        event.tasks?.[0] ?? event.summaryLines[0] ?? null,
      specRewards: (event.specRewards ?? []).slice(0, 3),
      cosmeticRewards: (event.cosmeticRewards ?? []).slice(0, 2),
    };
    if (event.costType !== undefined) item.costType = event.costType;
    if (event.costSummary !== undefined) item.costSummary = event.costSummary;
    items.push(item);
  }

  return { activeCount, exchangeOnlyCount, urgentCount, items };
}

function buildJobsData(jobsHubData: JobsHubData): {
  jobs: HomeHubJobsBriefing | null;
  jobLookup: HomeHubJobLookupEntry[];
} {
  const selectedPatch =
    jobsHubData.patches.find((patch) => patch.changedJobCount > 0) ??
    jobsHubData.patches[0] ??
    null;
  const jobBySlug = new Map(jobsHubData.jobs.map((job) => [job.slug, job]));
  const minorCounts = jobsHubData.minorCountsBySlug;

  const jobLookup: HomeHubJobLookupEntry[] = jobsHubData.jobs.map((job) => {
    const row = selectedPatch?.jobRows[job.slug];
    const minorCount = minorCounts[job.slug] ?? 0;
    return {
      slug: job.slug,
      name: job.name,
      aliases: [...job.aliases],
      branch: job.branch,
      role: job.role,
      mainStat: job.mainStat,
      avatarUrl: job.avatarUrl,
      numericCount: row?.numericCount ?? 0,
      numericUpCount: row?.numericUpCount ?? 0,
      numericDownCount: row?.numericDownCount ?? 0,
      functionalCount: row?.functionalCount ?? 0,
      bugfixCount: row?.bugfixCount ?? 0,
      totalCount: row?.totalCount ?? 0,
      skillNames: row ? [...row.skillNames] : [],
      minorCount,
    };
  });

  if (!selectedPatch) {
    return { jobs: null, jobLookup };
  }

  const topChangedJobs = Object.values(selectedPatch.jobRows)
    .map((row): HomeHubJobCard | null => {
      const job = jobBySlug.get(row.slug);
      if (!job) return null;
      return buildJobCard(job, row, minorCounts[job.slug] ?? 0);
    })
    .filter((card): card is HomeHubJobCard => card !== null)
    .sort(
      (a, b) =>
        b.numericCount - a.numericCount ||
        b.totalCount - a.totalCount ||
        a.name.localeCompare(b.name, "ko"),
    )
    .slice(0, 8);

  return {
    jobs: {
      patchId: selectedPatch.patchId,
      version: selectedPatch.version,
      server: selectedPatch.server,
      publishedAt: selectedPatch.publishedAt,
      changedJobCount: selectedPatch.changedJobCount,
      numericJobCount: selectedPatch.numericJobCount,
      commonChangeCount: selectedPatch.commonChanges.length,
      topChangedJobs,
    },
    jobLookup,
  };
}

export function buildHomeHubData(input: BuildHomeHubDataInput): HomeHubData {
  const referenceNowMs = input.nowMs ?? Date.now();
  const latestPatch = buildLatestPatch(
    input.latest,
    input.patches,
    input.latestTimeline,
    getKstDateIso(new Date(referenceNowMs)),
  );
  const activeTestPatch =
    input.latest && input.latest.server === "live"
      ? findActiveTestworldPatch(
          input.patches,
          getKstDateIso(new Date(referenceNowMs)),
        )
      : null;
  const events = buildEvents(input.eventStore, referenceNowMs);
  const { jobs, jobLookup } = buildJobsData(input.jobsHubData);

  return {
    referenceNowMs,
    latestPatch,
    activeTestPatch,
    events,
    jobs,
    jobLookup,
  };
}

export function resolveLegacyHomeRedirect(
  search: string,
  latestPatchId: string | null,
): string | null {
  if (!latestPatchId || !search) return null;
  const hasLeadingQuestionMark = search.startsWith("?");
  const params = new URLSearchParams(
    hasLeadingQuestionMark ? search.slice(1) : search,
  );
  const hasLegacyParam = ["item", "category", "q"].some((key) => {
    const value = params.get(key);
    return value !== null && value.trim() !== "";
  });
  if (!hasLegacyParam) return null;
  const suffix = hasLeadingQuestionMark ? search : `?${search}`;
  return `/patches/${encodeURIComponent(latestPatchId)}${suffix}`;
}

function normalizeJobQuery(value: string): string {
  return value
    .replace(/\u00a0/g, " ")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");
}

export function filterPersonalizedPatchItems(
  items: readonly HomeHubPatchItem[],
  profile: {
    mainJob?: string;
    tier?: ProgressionTier | null;
    aliases?: readonly string[];
  },
  limit: number = 3,
): HomeHubPatchItem[] {
  if (limit <= 0 || items.length === 0) return [];

  const jobTargets = new Set<string>();
  if (profile.mainJob) {
    const normalizedMainJob = normalizeJobQuery(profile.mainJob);
    if (normalizedMainJob) jobTargets.add(normalizedMainJob);
  }
  for (const alias of profile.aliases ?? []) {
    const normalizedAlias = normalizeJobQuery(alias);
    if (normalizedAlias) jobTargets.add(normalizedAlias);
  }
  const tier = profile.tier ?? null;

  const scored: Array<{
    item: HomeHubPatchItem;
    priority: number;
    bestImpactPriority: number;
    index: number;
  }> = [];

  items.forEach((item, index) => {
    const impacts = item.personaImpacts?.length
      ? item.personaImpacts
      : item.topImpact
        ? [item.topImpact]
        : [];

    let bestPriority: number | null = null;
    let bestImpactPriority: number | null = null;

    for (const impact of impacts) {
      let priority: number | null = null;
      if (impact.group === "job_specific") {
        const impactJob = impact.job ? normalizeJobQuery(impact.job) : "";
        if (impactJob) {
          for (const target of jobTargets) {
            if (impactJob === target || impactJob.includes(target)) {
              priority = 0;
              break;
            }
          }
        }
      }
      if (priority === null && tier !== null && impact.group === tier) {
        priority = 1;
      }
      if (priority === null) continue;

      const impactPriority = IMPACT_PRIORITY[impact.impact];
      if (
        bestPriority === null ||
        bestImpactPriority === null ||
        priority < bestPriority ||
        (priority === bestPriority && impactPriority < bestImpactPriority)
      ) {
        bestPriority = priority;
        bestImpactPriority = impactPriority;
      }
    }

    if (bestPriority === null || bestImpactPriority === null) return;
    scored.push({
      item,
      priority: bestPriority,
      bestImpactPriority,
      index,
    });
  });

  scored.sort(
    (a, b) =>
      a.priority - b.priority ||
      a.bestImpactPriority - b.bestImpactPriority ||
      a.index - b.index,
  );

  return scored.slice(0, limit).map((entry) => entry.item);
}

export function matchHomeHubJob(
  lookup: readonly HomeHubJobLookupEntry[],
  query: string,
): HomeHubJobLookupEntry | null {
  const normalizedQuery = normalizeJobQuery(query);
  if (!normalizedQuery) return null;
  for (const entry of lookup) {
    if (
      normalizeJobQuery(entry.slug) === normalizedQuery ||
      normalizeJobQuery(entry.name) === normalizedQuery ||
      entry.aliases.some(
        (alias) => normalizeJobQuery(alias) === normalizedQuery,
      )
    ) {
      return entry;
    }
  }
  return null;
}

function jobSearchRank(
  entry: HomeHubJobLookupEntry,
  normalizedQuery: string,
): number {
  const fields = [
    entry.name,
    entry.slug,
    entry.branch,
    entry.role,
    ...entry.aliases,
  ].map(normalizeJobQuery);

  if (fields.some((field) => field === normalizedQuery)) return 0;
  if (fields.some((field) => field.startsWith(normalizedQuery))) return 1;
  if (fields.some((field) => field.includes(normalizedQuery))) return 2;
  return -1;
}

export function searchHomeHubJobs(
  lookup: readonly HomeHubJobLookupEntry[],
  query: string,
  limit: number = 8,
): HomeHubJobLookupEntry[] {
  const normalizedQuery = normalizeJobQuery(query);
  if (!normalizedQuery || limit <= 0) return [];

  const ranked: Array<{
    entry: HomeHubJobLookupEntry;
    rank: number;
    index: number;
  }> = [];

  lookup.forEach((entry, index) => {
    const rank = jobSearchRank(entry, normalizedQuery);
    if (rank >= 0) ranked.push({ entry, rank, index });
  });

  ranked.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return ranked.slice(0, limit).map((item) => item.entry);
}
