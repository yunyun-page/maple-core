import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { JOB_REGISTRY, getOfficialJobIconUrl } from "../src/lib/jobRegistry";

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const OUTPUT_DIR = path.resolve(process.cwd(), "public/images/jobs");
const CONCURRENCY = 8;

async function downloadIcon(job: (typeof JOB_REGISTRY)[number]): Promise<{
  slug: string;
  id: number;
  bytes: number;
}> {
  const url = getOfficialJobIconUrl(job.id);
  const res = await fetch(url, {
    headers: {
      "User-Agent": "maple-patch-core/1.0 (official-job-assets)",
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${job.slug} (${url})`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < PNG_MAGIC.length || !buf.subarray(0, 8).equals(PNG_MAGIC)) {
    throw new Error(`Invalid PNG signature for ${job.slug} (${url})`);
  }
  const destPath = path.join(OUTPUT_DIR, `${job.slug}.png`);
  await writeFile(destPath, buf);
  return { slug: job.slug, id: job.id, bytes: buf.length };
}

async function main(): Promise<void> {
  await mkdir(OUTPUT_DIR, { recursive: true });
  const results: Array<{ slug: string; id: number; bytes: number }> = [];
  const failures: Array<{ slug: string; id: number; error: string }> = [];

  for (let i = 0; i < JOB_REGISTRY.length; i += CONCURRENCY) {
    const batch = JOB_REGISTRY.slice(i, i + CONCURRENCY);
    const settled = await Promise.allSettled(batch.map(downloadIcon));
    settled.forEach((outcome, idx) => {
      const job = batch[idx]!;
      if (outcome.status === "fulfilled") {
        results.push(outcome.value);
      } else {
        failures.push({
          slug: job.slug,
          id: job.id,
          error:
            outcome.reason instanceof Error
              ? outcome.reason.message
              : String(outcome.reason),
        });
      }
    });
  }

  console.log(
    `Downloaded ${results.length}/${JOB_REGISTRY.length} official job PNG icons into ${OUTPUT_DIR}`,
  );
  if (failures.length > 0) {
    for (const f of failures) {
      console.error(`  FAIL [${f.id}] ${f.slug}: ${f.error}`);
    }
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
