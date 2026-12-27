import type {
  JobMeta,
  JobRole,
  JobsHubPatchOption,
  NumericDiffToken,
  PatchJobSummaryRow,
  SkillChangeKind,
} from "@/lib/jobViewTypes";

export const ALL_FILTER_VALUE = "all";

const CANONICAL_ROLE_ORDER: readonly JobRole[] = [
  "전사",
  "마법사",
  "궁수",
  "도적",
  "해적",
  "하이브리드",
];

export interface FilterJobsParams {
  jobs: readonly JobMeta[];
  query: string;
  branch: string;
  role: string;
}

export interface PartitionedPatchJob {
  job: JobMeta;
  row: PatchJobSummaryRow;
}

export interface PartitionedJobsResult {
  numericChanged: PartitionedPatchJob[];
  otherChanged: PartitionedPatchJob[];
  unchanged: JobMeta[];
}

function normalizeSearchText(value: string): string {
  return value.trim().toLowerCase();
}

function compactSearchText(value: string): string {
  return value.toLowerCase().replace(/[\s()·,./-]+/g, "");
}

function isUnfiltered(value: string): boolean {
  const trimmed = value.trim();
  return trimmed === "" || trimmed === ALL_FILTER_VALUE || trimmed === "전체";
}

export function filterJobsForHub({
  jobs,
  query,
  branch,
  role,
}: FilterJobsParams): JobMeta[] {
  const normalizedQuery = normalizeSearchText(query);
  const compactQuery = compactSearchText(query);
  const shouldFilterBranch = !isUnfiltered(branch);
  const shouldFilterRole = !isUnfiltered(role);

  return jobs.filter((job) => {
    if (shouldFilterBranch && job.branch !== branch) {
      return false;
    }
    if (shouldFilterRole && job.role !== role) {
      return false;
    }
    if (!normalizedQuery) {
      return true;
    }

    const candidates = [job.name, job.slug, ...job.aliases];
    return candidates.some((candidate) => {
      const lower = candidate.toLowerCase();
      if (lower.includes(normalizedQuery)) {
        return true;
      }
      if (
        compactQuery.length > 0 &&
        compactSearchText(candidate).includes(compactQuery)
      ) {
        return true;
      }
      return false;
    });
  });
}

export function partitionJobsByPatchChange(
  jobs: readonly JobMeta[],
  patch: JobsHubPatchOption | null,
): PartitionedJobsResult {
  if (!patch) {
    return {
      numericChanged: [],
      otherChanged: [],
      unchanged: [...jobs],
    };
  }

  const numericChanged: PartitionedPatchJob[] = [];
  const otherChanged: PartitionedPatchJob[] = [];
  const unchanged: JobMeta[] = [];

  for (const job of jobs) {
    const row = patch.jobRows[job.slug];
    if (!row || row.totalCount <= 0) {
      unchanged.push(job);
      continue;
    }
    if (row.numericCount > 0) {
      numericChanged.push({ job, row });
    } else {
      otherChanged.push({ job, row });
    }
  }

  numericChanged.sort(
    (a, b) =>
      b.row.numericCount - a.row.numericCount ||
      b.row.totalCount - a.row.totalCount ||
      a.job.name.localeCompare(b.job.name, "ko"),
  );

  otherChanged.sort(
    (a, b) =>
      b.row.totalCount - a.row.totalCount ||
      b.row.functionalCount - a.row.functionalCount ||
      a.job.name.localeCompare(b.job.name, "ko"),
  );

  return {
    numericChanged,
    otherChanged,
    unchanged,
  };
}

export function formatNumericDiffBadge(diff: NumericDiffToken): string {
  return `${diff.from} → ${diff.to}`;
}

export function getJobInitials(name: string): string {
  const base = name.replace(/\(.*?\)/g, "").trim();
  if (!base) return "?";
  const chars = Array.from(base.replace(/\s+/g, ""));
  return chars.slice(0, 2).join("");
}

export function skillChangeKindLabel(kind: SkillChangeKind): string {
  if (kind === "numeric") return "수치 변경";
  if (kind === "functional") return "기능 개선";
  return "오류 수정";
}

export function extractBranchOptions(jobs: readonly JobMeta[]): string[] {
  const seen = new Set<string>();
  const branches: string[] = [];
  for (const job of jobs) {
    if (!seen.has(job.branch)) {
      seen.add(job.branch);
      branches.push(job.branch);
    }
  }
  return branches;
}

export function extractRoleOptions(jobs: readonly JobMeta[]): JobRole[] {
  const present = new Set<JobRole>(jobs.map((job) => job.role));
  const ordered: JobRole[] = [];
  for (const role of CANONICAL_ROLE_ORDER) {
    if (present.has(role)) {
      ordered.push(role);
    }
  }
  for (const role of present) {
    if (!ordered.includes(role)) {
      ordered.push(role);
    }
  }
  return ordered;
}
