import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  getAllJobSlugs,
  getJobDetailData,
  getJobsHubData,
} from "@/lib/jobBalanceRepository";
import {
  classifySkillBullet,
  extractNumericDiffs,
  parsePatchJobBalance,
} from "@/pipeline/jobBalanceParser";

function readRawPatch(filename: string): string {
  return fs.readFileSync(
    path.resolve(process.cwd(), "data/raw", filename),
    "utf-8",
  );
}

describe("jobBalanceParser primitives", () => {
  it("extracts numeric diffs from Korean range and arrow patterns", () => {
    expect(
      extractNumericDiffs(
        "데미지가 마스터 레벨 기준 1650%에서 1320%로 감소됩니다.",
      ),
    ).toEqual([{ from: "1650%", to: "1320%", direction: "down" }]);

    expect(
      extractNumericDiffs(
        "화살 충격의 데미지가 마스터 레벨 기준 5124%에서 5226%로 증가됩니다.",
      ),
    ).toEqual([{ from: "5124%", to: "5226%", direction: "up" }]);

    expect(
      extractNumericDiffs(
        "패시브 효과로 증가하는 분출 : 돌개바람의 데미지가 마스터 레벨 기준 35%p에서 24%p로 감소됩니다.",
      ),
    ).toEqual([{ from: "35%p", to: "24%p", direction: "down" }]);

    expect(
      extractNumericDiffs("재사용 대기시간이 25초에서 20초로 감소됩니다."),
    ).toEqual([{ from: "25초", to: "20초", direction: "down" }]);

    expect(
      extractNumericDiffs(
        "한 명의 적에 대한 최대 공격 횟수가 11회에서 8회로 감소됩니다.",
      ),
    ).toEqual([{ from: "11회", to: "8회", direction: "down" }]);

    expect(extractNumericDiffs("공격력 100 → 125, 쿨타임 10초 -> 8초")).toEqual(
      [
        { from: "100", to: "125", direction: "up" },
        { from: "10초", to: "8초", direction: "down" },
      ],
    );

    // Tier relocation should NOT be misclassified as numeric diff
    expect(
      extractNumericDiffs("3차 스킬에서 1차 스킬로 변경됩니다."),
    ).toEqual([]);
  });

  it("classifies skill bullets into numeric, functional, and bugfix", () => {
    expect(
      classifySkillBullet(
        "공격력 증가량이 마스터 레벨 기준 40에서 30으로 감소됩니다.",
      ),
    ).toBe("numeric");
    expect(classifySkillBullet("액션 딜레이가 약 19% 감소됩니다.")).toBe(
      "numeric",
    );
    expect(
      classifySkillBullet(
        "보스 몬스터 공격 시 데미지가 증가하는 기능이 추가됩니다.",
      ),
    ).toBe("functional");
    expect(
      classifySkillBullet(
        "스킬 시퀀스 사용 직후 엑스트라 퀴버 카트리지를 사용할 수 없는 현상이 수정됩니다.",
      ),
    ).toBe("bugfix");
    expect(
      classifySkillBullet(
        "사용 시 가끔 클라이언트가 멈추거나 종료되는 현상이 완화됩니다.",
      ),
    ).toBe("bugfix");
  });
});

describe("parsePatchJobBalance on real raw patch notes", () => {
  it("parses 1.2.421-live.txt including 보우마스터, 라라, 윈드브레이커, 레테, dev comments, and common reassignments", () => {
    const rawText = readRawPatch("1.2.421-live.txt");
    const report = parsePatchJobBalance({
      patchId: "1.2.421-live",
      version: "1.2.421",
      server: "live",
      publishedAt: "2026-11-19",
      title: "ver 1.2.421 업데이트",
      sourceUrl: "https://maplestory.nexon.com/news/update/816",
      rawText,
    });

    // 보우마스터: numeric nerfs + point zero buffs + dev comment
    const bowmaster = report.jobs["bowmaster"];
    expect(bowmaster).toBeDefined();
    expect(bowmaster!.numericCount).toBeGreaterThanOrEqual(6);
    expect(bowmaster!.devComments).toHaveLength(1);
    expect(bowmaster!.devComments[0]).toContain("9월 업데이트 반영 이후");
    expect(bowmaster!.devComments[0]).toContain("부득이하게 보우마스터의 일부 수치를 조정");

    const arrowRain = bowmaster!.skills.find((s) => s.skillName === "애로우 레인");
    expect(arrowRain).toBeDefined();
    expect(arrowRain!.bullets[0]!.numericDiffs).toEqual([
      { from: "1650%", to: "1320%", direction: "down" },
    ]);

    const pointZero = bowmaster!.skills.find((s) => s.skillName === "포인트 제로");
    expect(pointZero).toBeDefined();
    expect(
      pointZero!.bullets.some((b) =>
        b.numericDiffs.some((d) => d.from === "5124%" && d.to === "5226%"),
      ),
    ).toBe(true);

    // 라라: both common reassignment ("용맥의 자취") and dedicated numeric + functional changes + dev comment
    const lara = report.jobs["lara"];
    expect(lara).toBeDefined();
    expect(lara!.numericCount).toBeGreaterThanOrEqual(15);
    expect(lara!.functionalCount).toBeGreaterThanOrEqual(10);
    expect(lara!.devComments).toHaveLength(1);
    expect(lara!.devComments[0]).toContain("분출 스킬을 이용한 사냥");
    const dragonVein = lara!.skills.find((s) => s.skillName === "용맥의 자취");
    expect(dragonVein).toBeDefined();
    expect(
      dragonVein!.bullets.some((b) => b.text.includes("혼란 상태 이상")),
    ).toBe(true);

    // 윈드브레이커: numeric diffs + dev comment
    const windBreaker = report.jobs["wind-breaker"];
    expect(windBreaker).toBeDefined();
    expect(windBreaker!.devComments).toHaveLength(1);
    expect(windBreaker!.devComments[0]).toContain("볼텍스 스피어");

    // 레테: parsed accurately
    const lethe = report.jobs["lethe"];
    expect(lethe).toBeDefined();
    expect(lethe!.skills.map((s) => s.skillName)).toEqual(
      expect.arrayContaining(["임프린트", "레비테이트", "임프린트 VI"]),
    );

    // Common changes preserve shared bullets & named common skills ("솔 헤카테") without leaking individual jobs
    expect(report.commonChanges.length).toBeGreaterThan(0);
    expect(
      report.commonChanges.some((c) => c.title === "솔 헤카테"),
    ).toBe(true);
  });

  it("parses 1.2.422-live.txt including 스킬 수정 사항, common reassignments (레테 - 오버로드 : 이터널 게이즈), and dedicated 메카닉 리마스터 notice", () => {
    const rawText = readRawPatch("1.2.422-live.txt");
    const report = parsePatchJobBalance({
      patchId: "1.2.422-live",
      version: "1.2.422",
      server: "live",
      publishedAt: "2026-12-17",
      title: "클라이언트 1.2.422 업데이트",
      sourceUrl: "https://maplestory.nexon.com/news/update/819",
      rawText,
    });

    // 메카닉: dedicated remaster notice merged with common fixes
    const mechanic = report.jobs["mechanic"];
    expect(mechanic).toBeDefined();
    expect(mechanic!.skills.length).toBeGreaterThanOrEqual(30);
    expect(mechanic!.numericCount).toBeGreaterThanOrEqual(25);
    expect(mechanic!.skills.map((s) => s.skillName)).toEqual(
      expect.arrayContaining([
        "메탈아머",
        "개틀링 샷",
        "로봇 팩토리 : RM1",
        "디스토션 필드",
        "그라운드 제로",
        "V 코어 변경점",
        "HEXA 코어 변경점",
      ]),
    );
    const groundZero = mechanic!.skills.find(
      (s) => s.skillName === "그라운드 제로",
    );
    expect(groundZero).toBeDefined();
    expect(
      groundZero!.bullets.some((b) =>
        b.numericDiffs.some(
          (d) => d.from === "2040%" && d.to === "7249%" && d.direction === "up",
        ),
      ),
    ).toBe(true);

    // 레테: includes reassigned common bullet ("오버로드 : 이터널 게이즈") + en-dash ("보이드 오리진") + own block ("컨버지")
    const lethe = report.jobs["lethe"];
    expect(lethe).toBeDefined();
    expect(lethe!.skills.map((s) => s.skillName)).toEqual(
      expect.arrayContaining([
        "오버로드 : 이터널 게이즈",
        "보이드 오리진",
        "컨버지",
        "포티튜드",
        "체인 커맨드",
      ]),
    );

    // 팔라딘: numeric nerf on 한손검 크리티컬 데미지 (6% -> 5%)
    const paladin = report.jobs["paladin"];
    expect(paladin).toBeDefined();
    expect(paladin!.numericCount).toBeGreaterThanOrEqual(1);

    // 섀도어: 메소 익스플로젼 VI 15%p -> 131%p
    const shadower = report.jobs["shadower"];
    expect(shadower).toBeDefined();
    const mesoExp = shadower!.skills.find(
      (s) => s.skillName === "메소 익스플로젼 VI",
    );
    expect(mesoExp!.bullets[0]!.numericDiffs).toEqual([
      { from: "15%p", to: "131%p", direction: "up" },
    ]);
  });
});

describe("jobBalanceRepository", () => {
  it("loads hub data and job detail data from real workspace data", async () => {
    const slugs = getAllJobSlugs();
    expect(slugs).toHaveLength(48);
    expect(slugs).toContain("mechanic");
    expect(slugs).toContain("bowmaster");
    expect(slugs).toContain("lethe");

    const hub = await getJobsHubData();
    expect(hub.jobs).toHaveLength(48);
    expect(hub.patches.length).toBeGreaterThanOrEqual(2);
    expect(hub.latestPatchId).toBe("1.2.422-live");

    const patch422 = hub.patches.find((p) => p.patchId === "1.2.422-live");
    expect(patch422).toBeDefined();
    expect(patch422!.changedJobCount).toBeGreaterThan(20);
    expect(patch422!.jobRows["mechanic"]!.numericCount).toBeGreaterThan(20);

    const mechanicDetail = await getJobDetailData("mechanic");
    expect(mechanicDetail).not.toBeNull();
    expect(mechanicDetail!.job.slug).toBe("mechanic");
    expect(mechanicDetail!.history.length).toBeGreaterThanOrEqual(2);
    expect(mechanicDetail!.history[0]!.patchId).toBe("1.2.422-live");

    const missing = await getJobDetailData("non-existent-job");
    expect(missing).toBeNull();
  });

  it("populates minorFixes and minorCountsBySlug when optional timeline json exists", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "maple-job-repo-"));
    const patchesDir = path.join(tmpDir, "patches");
    const rawDir = path.join(tmpDir, "raw");
    const auxDir = path.join(tmpDir, "aux");
    fs.mkdirSync(patchesDir, { recursive: true });
    fs.mkdirSync(rawDir, { recursive: true });
    fs.mkdirSync(auxDir, { recursive: true });

    fs.writeFileSync(
      path.join(patchesDir, "index.json"),
      JSON.stringify([
        {
          id: "1.2.999-live",
          version: "1.2.999",
          server: "live",
          title: "테스트 패치",
          publishedAt: "2026-12-20",
          updatedAt: "2026-12-20",
          totalItems: 1,
        },
      ]),
    );

    fs.writeFileSync(
      path.join(rawDir, "1.2.999-live.txt"),
      [
        "스킬 수정 사항",
        "  스킬 수정 사항",
        "■ 히어로",
        "- 레이징 블로우",
        "  · 데미지가 300%에서 330%로 증가됩니다.",
      ].join("\n"),
    );

    fs.writeFileSync(
      path.join(auxDir, "1.2.999-live.timeline.json"),
      JSON.stringify({
        patchId: "1.2.999-live",
        version: "1.2.999",
        latestMinorSeq: 2,
        latestUpdatedLabel: "12/21 마이너(2)",
        updatedAt: "2026-12-21T00:00:00Z",
        entries: [
          {
            noticeId: 999,
            baseVersion: "1.2.999",
            minorSeq: 2,
            title: "ver1.2.999 마이너버전(2) 패치",
            url: "https://maplestory.nexon.com/news/notice/999",
            publishedAt: "2026-12-21",
            appliedAtLabel: "12/21 15:00",
            bullets: [
              {
                text: "히어로의 레이징 블로우 이펙트 오류가 수정되었습니다.",
                tags: ["히어로"],
                category: "bugfix",
              },
              {
                text: "데몬슬레이어 스킬 쿨타임 오류가 수정되었습니다.",
                tags: ["데몬슬레이어"],
                category: "bugfix",
              },
            ],
          },
        ],
      }),
    );

    try {
      const hub = await getJobsHubData({ patchesDir, rawDir, auxDir });
      expect(hub.minorCountsBySlug["hero"]).toBe(1);
      expect(hub.minorCountsBySlug["demon-slayer"]).toBe(1);

      const heroDetail = await getJobDetailData("hero", {
        patchesDir,
        rawDir,
        auxDir,
      });
      expect(heroDetail!.history).toHaveLength(1);
      expect(heroDetail!.minorFixes).toHaveLength(1);
      expect(heroDetail!.minorFixes[0]!.minorSeq).toBe(2);
      expect(heroDetail!.minorFixes[0]!.bullets[0]!.text).toContain("레이징 블로우");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
