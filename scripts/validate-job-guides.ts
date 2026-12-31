/**
 * 직업 공략 데이터 검증/리포트 스크립트.
 *
 * 사용:
 *   npx tsx scripts/validate-job-guides.ts                 # 전체 리포트(누락=경고)
 *   npx tsx scripts/validate-job-guides.ts --strict       # 누락·품질 미달 시 exit 1
 *   npx tsx scripts/validate-job-guides.ts --slug=hero    # 단일 파일 상세 검증
 *   npx tsx scripts/validate-job-guides.ts --json         # 기계 판독 JSON
 *
 * 검증 계층:
 *   1) JSON 파싱 + Zod 스키마(구조)
 *   2) 파일명/slug 일치, 플레이스홀더·중복 출처(무결성)
 *   3) 섹션 완성도(품질). --strict 에서만 실패 처리
 */
import { JOB_REGISTRY } from "@/lib/jobRegistry";
import {
  listGuideSlugs,
  readJobGuideFile,
} from "@/lib/jobGuideRepository";
import type { JobGuide } from "@/lib/jobGuideSchema";

interface CliArgs {
  strict: boolean;
  json: boolean;
  slug?: string;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { strict: false, json: false };
  for (const arg of argv) {
    if (arg === "--strict") args.strict = true;
    else if (arg === "--json") args.json = true;
    else if (arg.startsWith("--slug=")) args.slug = arg.slice("--slug=".length);
  }
  return args;
}

const PLACEHOLDER_RE =
  /\b(TODO|TBD|FIXME|XXX|placeholder|lorem ipsum)\b|작성\s*예정|준비\s*중|추후\s*작성|내용\s*없음|샘플\s*데이터/i;

interface GuideReport {
  slug: string;
  name: string;
  status: "ok" | "invalid" | "missing";
  errors: string[];
  warnings: string[];
  stats: {
    sources: number;
    tips: number;
    pros: number;
    cons: number;
    mechanics: number;
    utility: number;
    sections: string[];
    chars: number;
  } | null;
}

function collectStrings(value: unknown, acc: string[] = []): string[] {
  if (typeof value === "string") {
    acc.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, acc);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectStrings(v, acc);
    }
  }
  return acc;
}

function validateGuideContent(guide: JobGuide): {
  errors: string[];
  warnings: string[];
  sections: string[];
} {
  const errors: string[] = [];
  const warnings: string[] = [];
  const sections: string[] = [];

  // 무결성: 플레이스홀더
  for (const text of collectStrings(guide)) {
    if (PLACEHOLDER_RE.test(text)) {
      errors.push(`플레이스홀더/미작성 표현이 포함됨: "${text.slice(0, 60)}"`);
      break;
    }
  }

  // 출처
  if (guide.sources.length < 3) {
    warnings.push(`출처 ${guide.sources.length}개(3개 이상 권장)`);
  }
  const urls = guide.sources.map((s) => s.url);
  if (new Set(urls).size !== urls.length) {
    errors.push("중복된 source URL이 있습니다.");
  }
  for (const src of guide.sources) {
    if (!src.title.trim() || src.title.length < 3) {
      warnings.push(`출처 제목이 짧음: ${src.url}`);
    }
  }
  sections.push("sources");

  // 품질 기준
  if (guide.pros.length < 3) warnings.push(`장점 ${guide.pros.length}개(3개 이상 권장)`);
  if (guide.cons.length < 3) warnings.push(`단점 ${guide.cons.length}개(3개 이상 권장)`);
  if (guide.mechanics.length < 3)
    warnings.push(`핵심 메커니즘 ${guide.mechanics.length}개(3개 이상 권장)`);
  if (guide.utility.length < 3)
    warnings.push(`유틸 ${guide.utility.length}개(3개 이상 권장)`);
  if (guide.tips.length < 5) warnings.push(`팁 ${guide.tips.length}개(5개 이상 권장)`);

  if (guide.settings && guide.settings.items.length >= 2) sections.push("settings");
  else warnings.push("기본 세팅(settings) 부족");

  if (guide.ability?.boss?.recommended?.length) sections.push("ability-boss");
  else warnings.push("보스 어빌리티(ability.boss) 없음");
  if (guide.ability?.hunting?.recommended?.length) sections.push("ability-hunt");

  if (guide.hyper?.passives?.length) sections.push("hyper-passive");
  else warnings.push("하이퍼 패시브(hyper.passives) 없음");
  if (guide.hyper?.stats?.length) sections.push("hyper-stats");
  else warnings.push("하이퍼 스탯(hyper.stats) 없음");

  if (guide.linkSkills?.boss?.length) sections.push("link-boss");
  else warnings.push("보스 링크(linkSkills.boss) 없음");
  if (guide.linkSkills?.hunting?.length) sections.push("link-hunt");

  if (guide.cores?.priority?.length || guide.cores?.required?.length)
    sections.push("cores");
  else warnings.push("코어 강화(cores) 없음");
  if (guide.cores?.hexaPriority?.length) sections.push("hexa");
  else warnings.push("6차 HEXA 우선순위(cores.hexaPriority) 없음");

  if (guide.rotation.normal) sections.push("rotation-normal");
  if (guide.rotation.burst) sections.push("rotation-burst");
  if (!guide.rotation.normal && !guide.rotation.burst)
    errors.push("rotation.normal 또는 rotation.burst 중 하나는 필요합니다.");

  if (guide.leveling?.tips || guide.leveling?.grounds?.length)
    sections.push("leveling");
  if (guide.gear?.weapon || guide.gear?.note) sections.push("gear");

  // 날짜 유효성
  const d = new Date(`${guide.updatedAt}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) errors.push("updatedAt가 유효한 날짜가 아닙니다.");

  return { errors, warnings, sections };
}

async function buildReport(slug: string, name: string): Promise<GuideReport> {
  try {
    const guide = await readJobGuideFile(slug);
    if (!guide) {
      return {
        slug,
        name,
        status: "missing",
        errors: ["가이드 파일 없음"],
        warnings: [],
        stats: null,
      };
    }
    const { errors, warnings, sections } = validateGuideContent(guide);
    const chars = [
      guide.summary,
      guide.playstyle,
      ...guide.pros,
      ...guide.cons,
      ...guide.tips,
    ].join("").length;
    return {
      slug,
      name,
      status: errors.length ? "invalid" : "ok",
      errors,
      warnings,
      stats: {
        sources: guide.sources.length,
        tips: guide.tips.length,
        pros: guide.pros.length,
        cons: guide.cons.length,
        mechanics: guide.mechanics.length,
        utility: guide.utility.length,
        sections,
        chars,
      },
    };
  } catch (err) {
    return {
      slug,
      name,
      status: "invalid",
      errors: [err instanceof Error ? err.message : String(err)],
      warnings: [],
      stats: null,
    };
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const registry = [...JOB_REGISTRY];

  if (args.slug) {
    const job = registry.find((j) => j.slug === args.slug);
    const report = await buildReport(args.slug, job?.name ?? args.slug);
    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`\n[${report.name} / ${report.slug}] ${report.status.toUpperCase()}`);
      if (report.stats) console.log(report.stats);
      for (const e of report.errors) console.log("  ✖ ERROR:", e);
      for (const w of report.warnings) console.log("  ⚠ WARN :", w);
      if (!report.errors.length && !report.warnings.length)
        console.log("  ✓ 모든 검증 통과");
    }
    process.exitCode = report.errors.length ? 1 : 0;
    return;
  }

  const existing = new Set(await listGuideSlugs());
  const reports: GuideReport[] = [];
  for (const job of registry) {
    reports.push(await buildReport(job.slug, job.name));
  }
  // 레지스트리에 없는 고아 파일
  const registrySlugs = new Set(registry.map((j) => j.slug));
  const orphans = [...existing].filter((s) => !registrySlugs.has(s));

  if (args.json) {
    console.log(
      JSON.stringify(
        {
          total: registry.length,
          present: reports.filter((r) => r.status !== "missing").length,
          ok: reports.filter((r) => r.status === "ok").length,
          invalid: reports.filter((r) => r.status === "invalid").length,
          missing: reports.filter((r) => r.status === "missing").length,
          orphans,
          reports,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(
      `\n직업 공략 검증: ${registry.length}직업 중 ` +
        `${reports.filter((r) => r.status !== "missing").length}개 존재, ` +
        `${reports.filter((r) => r.status === "ok").length}개 OK, ` +
        `${reports.filter((r) => r.status === "invalid").length}개 오류, ` +
        `${reports.filter((r) => r.status === "missing").length}개 누락\n`,
    );
    console.log(
      "slug".padEnd(20) +
        "상태".padEnd(9) +
        "출처 팁 장단 기계 유틸 글자  섹션",
    );
    for (const r of reports) {
      const s = r.stats;
      const line = s
        ? `${r.slug.padEnd(20)}${r.status.padEnd(9)}${String(s.sources).padStart(2)} ${String(s.tips).padStart(2)} ${String(s.pros).padStart(2)}/${String(s.cons).padStart(2)}  ${String(s.mechanics).padStart(2)}  ${String(s.utility).padStart(2)}  ${String(s.chars).padStart(5)}  ${s.sections.join(",")}`
        : `${r.slug.padEnd(20)}${r.status.padEnd(9)}-`;
      console.log(line);
      for (const e of r.errors) console.log(`    ✖ ${e}`);
      if (args.strict) for (const w of r.warnings) console.log(`    ⚠ ${w}`);
    }
    if (orphans.length) {
      console.log("\n레지스트리에 없는 고아 가이드 파일:", orphans.join(", "));
    }
    const missing = reports.filter((r) => r.status === "missing");
    const invalid = reports.filter((r) => r.status === "invalid");
    const warningCount = reports.reduce((n, r) => n + r.warnings.length, 0);
    console.log(
      `\n요약: 오류 ${invalid.length} · 누락 ${missing.length} · 경고 ${warningCount}`,
    );
    if (missing.length)
      console.log("누락:", missing.map((r) => r.slug).join(", "));
  }

  const hasErrors =
    reports.some((r) => r.errors.length > 0) || orphans.length > 0;
  const hasMissing = reports.some((r) => r.status === "missing");
  const hasQualityWarnings = reports.some((r) => r.warnings.length > 0);

  if (hasErrors) process.exitCode = 1;
  else if (args.strict && (hasMissing || hasQualityWarnings))
    process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
