import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import * as cheerio from "cheerio";
import { JOB_REGISTRY, getOfficialJobUrl } from "../src/lib/jobRegistry";
import {
  JobIntroStoreSchema,
  type JobIntroStore,
  type JobOfficialIntro,
} from "../src/lib/jobIntroSchema";

const OUTPUT_PATH = path.resolve(process.cwd(), "data/jobs/official-intro.json");
const CONCURRENCY = 4;
const MAX_ATTEMPTS = 3;

function collapseWhitespace(value: string): string {
  return value.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function parseIntroPage(
  html: string,
  params: { slug: string; officialId: number; sourceUrl: string },
): JobOfficialIntro {
  const $ = cheerio.load(html);
  const root = $(".char_view").first();
  if (root.length === 0) {
    throw new Error(`.char_view section not found for ${params.slug}`);
  }

  const name = collapseWhitespace(root.find("h2").first().text());
  const branch = collapseWhitespace(root.find("em").first().text());
  const tagline = collapseWhitespace(root.find("h3").first().text());
  const descriptionHtml = root.find("p.char_v_txt").first().html() ?? "";
  const description = collapseWhitespace(
    cheerio.load(`<div>${descriptionHtml.replace(/<br\s*\/?>/gi, " ")}</div>`)(
      "div",
    ).text(),
  );

  const stats: Record<string, string> = {};
  root.find("ul.stat dl").each((_, dl) => {
    const key = collapseWhitespace($(dl).find("dt").first().text());
    const value = collapseWhitespace($(dl).find("dd").first().text());
    if (key && value) stats[key] = value;
  });

  const maxLevel = stats["최고레벨"] ?? "";
  const mainStat = stats["주요스탯"] ?? "";
  const weapon = stats["사용무기"] ?? "";

  if (!name || !tagline || !description || !maxLevel) {
    throw new Error(
      `incomplete official intro for ${params.slug}: name=${Boolean(name)} tagline=${Boolean(tagline)} description=${Boolean(description)} maxLevel=${Boolean(maxLevel)}`,
    );
  }

  return {
    officialId: params.officialId,
    slug: params.slug,
    name,
    branch,
    tagline,
    description,
    maxLevel,
    mainStat,
    weapon,
    sourceUrl: params.sourceUrl,
  };
}

async function fetchIntroHtml(url: string): Promise<string> {
  let lastError: unknown;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; maple-core/1.0; official-job-intro)",
          Accept: "text/html,application/xhtml+xml",
        },
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} for ${url}`);
      }
      return await res.text();
    } catch (err) {
      lastError = err;
      if (attempt < MAX_ATTEMPTS - 1) {
        await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function fetchIntro(
  job: (typeof JOB_REGISTRY)[number],
): Promise<JobOfficialIntro> {
  const sourceUrl = getOfficialJobUrl(job.id);
  const html = await fetchIntroHtml(sourceUrl);
  return parseIntroPage(html, {
    slug: job.slug,
    officialId: job.id,
    sourceUrl,
  });
}

async function main(): Promise<void> {
  const entries: Array<[string, JobOfficialIntro]> = [];
  const failures: Array<{ slug: string; error: string }> = [];

  for (let i = 0; i < JOB_REGISTRY.length; i += CONCURRENCY) {
    const batch = JOB_REGISTRY.slice(i, i + CONCURRENCY);
    const settled = await Promise.allSettled(batch.map(fetchIntro));
    settled.forEach((outcome, idx) => {
      const job = batch[idx]!;
      if (outcome.status === "fulfilled") {
        entries.push([job.slug, outcome.value]);
        if (outcome.value.name !== job.name) {
          console.warn(
            `[sync-job-intro] 이름 불일치 ${job.slug}: registry=${job.name} official=${outcome.value.name}`,
          );
        }
      } else {
        failures.push({
          slug: job.slug,
          error:
            outcome.reason instanceof Error
              ? outcome.reason.message
              : String(outcome.reason),
        });
      }
    });
  }

  if (failures.length > 0) {
    for (const failure of failures) {
      console.error(`[sync-job-intro] 실패 ${failure.slug}: ${failure.error}`);
    }
    throw new Error(
      `공식 직업 소개 ${failures.length}건 수집 실패로 저장하지 않습니다.`,
    );
  }

  const store: JobIntroStore = JobIntroStoreSchema.parse({
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    sourceNote: "메이플스토리 공식 가이드(N23Job) 직업소개 페이지",
    jobs: Object.fromEntries(entries),
  });

  await mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  const tmpPath = `${OUTPUT_PATH}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(store, null, 2)}\n`, "utf-8");
  await rename(tmpPath, OUTPUT_PATH);
  console.log(
    `[sync-job-intro] ${entries.length}/${JOB_REGISTRY.length}개 직업 공식 소개 저장 완료 → ${OUTPUT_PATH}`,
  );
}

main().catch((err) => {
  console.error("[sync-job-intro] 오류:", err);
  process.exitCode = 1;
});
