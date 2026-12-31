import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { JobGuideSchema, type JobGuide } from "./jobGuideSchema";

export const DEFAULT_JOB_GUIDES_DIR = path.resolve(
  process.cwd(),
  "data/jobs/guides",
);

function isEnoent(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: unknown }).code === "ENOENT"
  );
}

function resolveGuideFile(dir: string, slug: string): string {
  // slug는 레지스트리 kebab-case지만 경로 이탈을 한 번 더 막는다.
  const safeSlug = slug.replace(/[^a-z0-9-]/g, "");
  return path.join(path.resolve(dir), `${safeSlug}.json`);
}

/** data/jobs/guides 아래 존재하는 모든 가이드 slug(파일명) */
export async function listGuideSlugs(
  dir: string = DEFAULT_JOB_GUIDES_DIR,
): Promise<string[]> {
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch (err) {
    if (isEnoent(err)) return [];
    throw err;
  }
  return entries
    .filter((name) => name.endsWith(".json"))
    .map((name) => name.slice(0, -".json".length))
    .sort();
}

/**
 * 가이드 파일을 엄격하게 읽고 파싱한다.
 * - 파일이 없으면 null
 * - 스키마 오류면 throw (검증 스크립트/테스트가 사용)
 */
export async function readJobGuideFile(
  slug: string,
  dir: string = DEFAULT_JOB_GUIDES_DIR,
): Promise<JobGuide | null> {
  const filePath = resolveGuideFile(dir, slug);
  let raw: string;
  try {
    raw = await readFile(filePath, "utf-8");
  } catch (err) {
    if (isEnoent(err)) return null;
    throw err;
  }
  const parsed: unknown = JSON.parse(raw);
  const guide = JobGuideSchema.parse(parsed);
  if (guide.slug !== slug) {
    throw new Error(
      `job guide slug mismatch: file=${slug}.json but body.slug=${guide.slug}`,
    );
  }
  return guide;
}

const guideCache = new Map<string, Promise<JobGuide | null>>();

/**
 * 페이지 렌더링용 안전 로더.
 * - 파일 없음: null (가이드 미제공 직업)
 * - 파싱/스키마 오류: 빌드 전체를 깨지 않고 null + 경고.
 *   (CI의 jobGuides 테스트와 validate 스크립트가 잘못된 파일을 먼저 잡는다.)
 */
export function getJobGuide(
  slug: string,
  dir: string = DEFAULT_JOB_GUIDES_DIR,
): Promise<JobGuide | null> {
  const key = `${path.resolve(dir)}|${slug}`;
  const cached = guideCache.get(key);
  if (cached) return cached;

  const promise = readJobGuideFile(slug, dir).catch((err) => {
    console.error(
      `[jobGuideRepository] 가이드 로드 실패: ${slug} (${key})`,
      err,
    );
    return null;
  });
  guideCache.set(key, promise);
  return promise;
}

export function resetJobGuideCache(): void {
  guideCache.clear();
}
