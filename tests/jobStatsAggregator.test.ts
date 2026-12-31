// @vitest-environment happy-dom
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JobSetupStatsSection } from "@/components/JobSetupStatsSection";
import {
  DEFAULT_JOB_STATS_PATH,
  getJobSetupStats,
  readJobStatsStore,
} from "@/lib/jobStatsRepository";
import {
  JobSetupStatsSchema,
  JobStatsStoreSchema,
  type JobSetupStats,
  type JobStatsStore,
} from "@/lib/jobStatsSchema";
import {
  aggregateCharacterSamples,
  normalizeAbilityOption,
  syncJobStatsFromOpenApi,
  type CharacterBuildSample,
} from "@/pipeline/jobStatsAggregator";

describe("aggregateCharacterSamples", () => {
  it("computes population share, rank, adoption percentages, and deduplicates per character", () => {
    const samples: CharacterBuildSample[] = [
      {
        jobName: "히어로",
        level: 285,
        linkSkillsBoss: ["소울 컨트랙트", "데몬스 퓨리", "소울 컨트랙트"],
        abilityOptions: ["보스 몬스터 공격 시 데미지 증가", "크리티컬 확률 증가"],
        hyperPassives: ["레이징 블로우-리인포스", "레이징 블로우-보너스 어택"],
        hexaCores: ["스피릿 칼리버", "레이징 블로우 VI"],
      },
      {
        jobSlug: "hero",
        level: 280,
        linkSkillsBoss: ["소울 컨트랙트", "시프 커닝"],
        abilityOptions: ["보스 몬스터 공격 시 데미지 증가"],
        hyperPassives: ["레이징 블로우-리인포스"],
        hexaCores: ["스피릿 칼리버"],
      },
      {
        jobName: "불독", // alias -> arch-mage-fp
        level: 290,
        linkSkillsBoss: ["소울 컨트랙트"],
        abilityOptions: ["버프 스킬의 지속 시간 증가"],
        hyperPassives: ["플레임 스윕-리인포스"],
        hexaCores: ["인페르날 베놈"],
      },
      {
        jobName: "아델",
        level: 250, // below minLevel=260, should be excluded
        linkSkillsBoss: ["소울 컨트랙트"],
        abilityOptions: ["보스 몬스터 공격 시 데미지 증가"],
        hyperPassives: ["디바이드-리인포스"],
        hexaCores: ["마에스트로"],
      },
    ];

    const store = aggregateCharacterSamples({
      samples,
      minLevel: 260,
      snapshotLabel: "2026-04-16 주간 스냅샷",
      nowIso: "2026-04-16T00:00:00.000Z",
    });

    expect(() => JobStatsStoreSchema.parse(store)).not.toThrow();
    expect(store.totalSampleCount).toBe(3);
    expect(Object.keys(store.jobs).sort()).toEqual(["arch-mage-fp", "hero"]);

    const hero = store.jobs.hero;
    expect(hero.jobName).toBe("히어로");
    expect(hero.sampleSize).toBe(2);
    expect(hero.minLevel).toBe(260);
    expect(hero.populationRank).toBe(1);
    expect(hero.populationSharePct).toBe(66.7);

    // Duplicate "소울 컨트랙트" on same character must not exceed 100%
    expect(hero.linkSkillsBoss[0]).toEqual({
      name: "소울 컨트랙트",
      pct: 100,
      count: 2,
      deltaPct: null,
    });
    expect(hero.linkSkillsBoss.find((i) => i.name === "데몬스 퓨리")).toEqual({
      name: "데몬스 퓨리",
      pct: 50,
      count: 1,
      deltaPct: null,
    });
    expect(hero.abilityOptions[0]).toEqual({
      name: "보스 몬스터 공격 시 데미지 증가",
      pct: 100,
      count: 2,
      deltaPct: null,
    });
    expect(hero.hyperPassives[0]).toEqual({
      name: "레이징 블로우-리인포스",
      pct: 100,
      count: 2,
      deltaPct: null,
    });
    expect(hero.hexaCores[0]).toEqual({
      name: "스피릿 칼리버",
      pct: 100,
      count: 2,
      deltaPct: null,
    });

    const fp = store.jobs["arch-mage-fp"];
    expect(fp.jobName).toBe("아크메이지(불,독)");
    expect(fp.populationRank).toBe(2);
    expect(fp.populationSharePct).toBe(33.3);
  });

  it("aggregates hyper stats, V cores, and HEXA stats with adoption percentages", () => {
    const store = aggregateCharacterSamples({
      samples: [
        {
          jobSlug: "hero",
          level: 285,
          linkSkillsBoss: [],
          abilityOptions: [],
          hyperPassives: [],
          hexaCores: [],
          hyperStats: ["보스 몬스터 데미지", "크리티컬 확률", "보스 몬스터 데미지"],
          vCores: ["레이징 블로우 강화", "발할라 강화"],
          hexaStats: ["보스 몬스터 데미지"],
        },
        {
          jobSlug: "hero",
          level: 280,
          linkSkillsBoss: [],
          abilityOptions: [],
          hyperPassives: [],
          hexaCores: [],
          hyperStats: ["보스 몬스터 데미지"],
          vCores: ["레이징 블로우 강화"],
          hexaStats: ["보스 몬스터 데미지", "크리티컬 데미지"],
        },
      ],
      minLevel: 260,
      nowIso: "2026-04-16T00:00:00.000Z",
    });

    const hero = store.jobs.hero;
    expect(hero.hyperStats).toEqual([
      { name: "보스 몬스터 데미지", pct: 100, count: 2, deltaPct: null },
      { name: "크리티컬 확률", pct: 50, count: 1, deltaPct: null },
    ]);
    expect(hero.vCores).toEqual([
      { name: "레이징 블로우 강화", pct: 100, count: 2, deltaPct: null },
      { name: "발할라 강화", pct: 50, count: 1, deltaPct: null },
    ]);
    expect(hero.hexaStats).toEqual([
      { name: "보스 몬스터 데미지", pct: 100, count: 2, deltaPct: null },
      { name: "크리티컬 데미지", pct: 50, count: 1, deltaPct: null },
    ]);
  });

  it("computes deltaPct accurately against previousStore", () => {
    const previousStore: JobStatsStore = JobStatsStoreSchema.parse({
      updatedAt: "2026-04-09T00:00:00.000Z",
      snapshotLabel: "2026-04-09 주간 스냅샷",
      totalSampleCount: 10,
      sourceNote: "Data based on NEXON Open API",
      jobs: {
        hero: {
          slug: "hero",
          jobName: "히어로",
          populationSharePct: 100,
          populationRank: 1,
          sampleSize: 10,
          minLevel: 260,
          linkSkillsBoss: [
            { name: "소울 컨트랙트", pct: 97.6, count: 10, deltaPct: null },
            { name: "데몬스 퓨리", pct: 51.8, count: 5, deltaPct: null },
          ],
          abilityOptions: [
            { name: "보스 몬스터 공격 시 데미지 증가", pct: 100, count: 10, deltaPct: null },
          ],
          hyperPassives: [],
          hexaCores: [],
          updatedAt: "2026-04-09T00:00:00.000Z",
        },
      },
    });

    const samples: CharacterBuildSample[] = [
      {
        jobSlug: "hero",
        level: 280,
        linkSkillsBoss: ["소울 컨트랙트", "데몬스 퓨리", "신규 링크"],
        abilityOptions: ["보스 몬스터 공격 시 데미지 증가"],
        hyperPassives: [],
        hexaCores: [],
      },
      {
        jobSlug: "hero",
        level: 282,
        linkSkillsBoss: ["소울 컨트랙트"],
        abilityOptions: ["보스 몬스터 공격 시 데미지 증가"],
        hyperPassives: [],
        hexaCores: [],
      },
    ];

    const nextStore = aggregateCharacterSamples({
      samples,
      previousStore,
      minLevel: 260,
      nowIso: "2026-04-16T00:00:00.000Z",
    });

    const links = nextStore.jobs.hero.linkSkillsBoss;
    expect(links.find((item) => item.name === "소울 컨트랙트")?.deltaPct).toBe(2.4);
    expect(links.find((item) => item.name === "데몬스 퓨리")?.deltaPct).toBe(-1.8);
    // Unseen item in previous snapshot has null deltaPct
    expect(links.find((item) => item.name === "신규 링크")?.deltaPct).toBeNull();
    // Unchanged item has 0 deltaPct
    expect(
      nextStore.jobs.hero.abilityOptions.find(
        (item) => item.name === "보스 몬스터 공격 시 데미지 증가",
      )?.deltaPct,
    ).toBe(0);
  });

  it("normalizes Nexon ability option strings cleanly", () => {
    expect(
      normalizeAbilityOption("보스 몬스터 공격 시 데미지 20% 증가"),
    ).toBe("보스 몬스터 공격 시 데미지 증가");
    expect(
      normalizeAbilityOption("스킬 사용 시 20% 확률로 재사용 대기시간이 미적용"),
    ).toBe("스킬 재사용 대기시간 미적용");
    expect(normalizeAbilityOption("패시브 스킬 레벨 1 증가")).toBe(
      "패시브 스킬 레벨 1 증가",
    );
  });
});

describe("jobStatsRepository", () => {
  it("falls back to an empty schema-valid store on ENOENT", async () => {
    const missingPath = path.join(
      os.tmpdir(),
      `maple-nonexistent-${Date.now()}-${Math.random().toString(16).slice(2)}.json`,
    );
    const store = await readJobStatsStore(missingPath);
    expect(() => JobStatsStoreSchema.parse(store)).not.toThrow();
    expect(store.totalSampleCount).toBe(0);
    expect(store.jobs).toEqual({});

    const heroStats = await getJobSetupStats("hero", missingPath);
    expect(heroStats).toBeNull();
  });

  it("reads the repository initial data/jobs/stats.json and custom files", async () => {
    const initialStore = await readJobStatsStore(DEFAULT_JOB_STATS_PATH);
    expect(() => JobStatsStoreSchema.parse(initialStore)).not.toThrow();
    expect(initialStore.totalSampleCount).toBeGreaterThanOrEqual(0);

    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "maple-job-stats-"));
    try {
      const tmpFile = path.join(tmpDir, "stats.json");
      const sampleStore = aggregateCharacterSamples({
        samples: [
          {
            jobSlug: "hero",
            level: 280,
            linkSkillsBoss: ["소울 컨트랙트"],
            abilityOptions: ["보스 몬스터 공격 시 데미지 증가"],
            hyperPassives: ["레이징 블로우-리인포스"],
            hexaCores: ["스피릿 칼리버"],
          },
        ],
        minLevel: 260,
        nowIso: "2026-04-16T00:00:00.000Z",
      });
      await writeFile(tmpFile, JSON.stringify(sampleStore), "utf-8");

      const heroStats = await getJobSetupStats("hero", tmpFile);
      expect(heroStats).not.toBeNull();
      expect(heroStats?.jobName).toBe("히어로");
      expect(heroStats?.sampleSize).toBe(1);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("syncJobStatsFromOpenApi", () => {
  it("fetches rankings and character builds, retries on 429/OPENAPI00007, and collects skill icons", async () => {
    let abilityAttempts = 0;

    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.includes("/ranking/overall")) {
        const page = new URL(url).searchParams.get("page");
        if (page === "1") {
          return new Response(
            JSON.stringify({
              ranking: [
                {
                  character_name: "히어로장인",
                  class_name: "전사",
                  sub_class_name: "히어로",
                  character_level: 290,
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ ranking: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url.includes("/id?")) {
        return new Response(JSON.stringify({ ocid: "ocid-hero-1" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url.includes("/character/link-skill")) {
        return new Response(
          JSON.stringify({
            character_link_skill: [
              {
                skill_name: "소울 컨트랙트",
                skill_icon: "https://open.api.nexon.com/static/icon/soul.png",
                skill_level: 2,
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.includes("/character/ability")) {
        abilityAttempts += 1;
        if (abilityAttempts === 1) {
          return new Response(
            JSON.stringify({
              error: { name: "OPENAPI00007", message: "Too many requests" },
            }),
            { status: 429, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            ability_info: [
              { ability_value: "보스 몬스터 공격 시 데미지 20% 증가" },
            ],
            ability_preset_2: {
              ability_info: [
                { ability_value: "아이템 드롭률 20% 증가" },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.includes("/character/hyper-stat")) {
        return new Response(
          JSON.stringify({
            use_preset_no: "1",
            hyper_stat_preset_1: [
              { stat_type: "보스 몬스터 데미지", stat_level: 10 },
              { stat_type: "방어율 무시", stat_level: 0 },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.includes("/character/vmatrix")) {
        return new Response(
          JSON.stringify({
            character_v_core_equipment: [
              { v_core_name: "레이징 블로우 강화", v_core_level: 25 },
              { v_core_name: "미강화 코어", v_core_level: 0 },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.includes("/character/hexamatrix-stat")) {
        return new Response(
          JSON.stringify({
            character_hexa_stat_core: [
              { main_stat_name: "보스 몬스터 데미지", main_stat_level: 10 },
            ],
            character_hexa_stat_core_2: [
              { main_stat_name: "크리티컬 데미지", main_stat_level: 7 },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.includes("/character/skill")) {
        return new Response(
          JSON.stringify({
            character_skill: [
              {
                skill_name: "레이징 블로우-리인포스",
                skill_level: 1,
                skill_icon: "https://open.api.nexon.com/static/icon/rb.png",
              },
              {
                skill_name: "미습득 패시브",
                skill_level: 0,
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.includes("/character/hexamatrix")) {
        return new Response(
          JSON.stringify({
            character_hexa_core_equipment: [
              { hexa_core_name: "스피릿 칼리버", hexa_core_level: 30 },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      return new Response("Not Found", { status: 404 });
    });

    const sleepCalls: number[] = [];
    const { store, skillIcons } = await syncJobStatsFromOpenApi({
      apiKey: "test-api-key",
      samplePerJob: 5,
      minLevel: 260,
      maxRankingPages: 2,
      maxRequestsPerSecond: 1000,
      baseBackoffMs: 25,
      date: "2026-04-15",
      nowIso: "2026-04-16T00:00:00.000Z",
      fetchImpl: mockFetch as unknown as typeof fetch,
      sleepImpl: async (ms) => {
        sleepCalls.push(ms);
      },
    });

    expect(abilityAttempts).toBe(2);
    expect(sleepCalls.some((ms) => ms >= 25)).toBe(true);
    expect(store.totalSampleCount).toBe(1);
    expect(store.jobs.hero.abilityOptions[0]?.name).toBe(
      "보스 몬스터 공격 시 데미지 증가",
    );
    expect(store.jobs.hero.hyperPassives.map((i) => i.name)).toEqual([
      "레이징 블로우-리인포스",
    ]);
    expect(store.jobs.hero.hexaCores.map((i) => i.name)).toEqual([
      "스피릿 칼리버",
    ]);
    expect(store.jobs.hero.abilityOptions.map((i) => i.name)).toEqual(
      expect.arrayContaining([
        "보스 몬스터 공격 시 데미지 증가",
        "아이템 드롭률 증가",
      ]),
    );
    expect(store.jobs.hero.hyperStats.map((i) => i.name)).toEqual([
      "보스 몬스터 데미지",
    ]);
    expect(store.jobs.hero.vCores.map((i) => i.name)).toEqual([
      "레이징 블로우 강화",
    ]);
    expect(store.jobs.hero.hexaStats.map((i) => i.name)).toEqual([
      "보스 몬스터 데미지",
      "크리티컬 데미지",
    ]);
    expect(skillIcons["소울 컨트랙트"]).toBe(
      "https://open.api.nexon.com/static/icon/soul.png",
    );
    expect(skillIcons["레이징 블로우-리인포스"]).toBe(
      "https://open.api.nexon.com/static/icon/rb.png",
    );
  });

  it("fills jobs missing from the unfiltered scan via class-filtered rankings", async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      const parsed = new URL(url);
      if (url.includes("/ranking/overall")) {
        const rankingClass = parsed.searchParams.get("class");
        if (rankingClass === "전사-팔라딘" && parsed.searchParams.get("page") === "1") {
          return new Response(
            JSON.stringify({
              ranking: [
                {
                  character_name: "팔라딘장인",
                  class_name: "전사",
                  sub_class_name: "팔라딘",
                  character_level: 288,
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (!rankingClass && parsed.searchParams.get("page") === "1") {
          return new Response(
            JSON.stringify({
              ranking: [
                {
                  character_name: "히어로장인",
                  class_name: "전사",
                  sub_class_name: "히어로",
                  character_level: 290,
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ ranking: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/id?")) {
        const name = parsed.searchParams.get("character_name");
        return new Response(JSON.stringify({ ocid: `ocid-${name}` }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/character/link-skill")) {
        return new Response(JSON.stringify({ character_link_skill: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/character/ability")) {
        return new Response(
          JSON.stringify({ ability_info: [{ ability_value: "공격력 20% 증가" }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("/character/skill")) {
        return new Response(JSON.stringify({ character_skill: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/character/hexamatrix")) {
        return new Response(
          JSON.stringify({ character_hexa_core_equipment: [] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    const { store } = await syncJobStatsFromOpenApi({
      apiKey: "test-api-key",
      samplePerJob: 1,
      minLevel: 260,
      maxRankingPages: 1,
      maxRequestsPerSecond: 1000,
      date: "2026-04-15",
      nowIso: "2026-04-16T00:00:00.000Z",
      fetchImpl: mockFetch as unknown as typeof fetch,
      sleepImpl: async () => {},
    });

    expect(store.jobs.hero.sampleSize).toBe(1);
    expect(store.jobs.paladin.sampleSize).toBe(1);
    expect(store.jobs.paladin.abilityOptions[0]?.name).toBe("공격력 증가");
  });

  it("rejects an empty ranking snapshot instead of saving an empty store", async () => {
    const mockFetch = vi.fn(async () =>
      new Response(JSON.stringify({ ranking: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    await expect(
      syncJobStatsFromOpenApi({
        apiKey: "test-api-key",
        maxRankingPages: 1,
        maxRequestsPerSecond: 1000,
        fetchImpl: mockFetch as unknown as typeof fetch,
      }),
    ).rejects.toThrow("표본");
  });

  it("rejects a partial snapshot when the ranking API stops early", async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("page=1")) {
        return new Response(
          JSON.stringify({
            ranking: [
              {
                character_name: "히어로장인",
                class_name: "전사",
                sub_class_name: "히어로",
                character_level: 290,
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("rate limited", { status: 429 });
    });

    await expect(
      syncJobStatsFromOpenApi({
        apiKey: "test-api-key",
        maxRankingPages: 2,
        maxRetries: 0,
        maxRequestsPerSecond: 1000,
        fetchImpl: mockFetch as unknown as typeof fetch,
        sleepImpl: async () => {},
      }),
    ).rejects.toThrow("부분 응답");
  });
});

describe("JobSetupStatsSection component", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("renders a clean waiting notice when stats is null", () => {
    act(() => {
      root.render(
        createElement(JobSetupStatsSection, { stats: null, jobName: "히어로" }),
      );
    });

    expect(container.textContent).toContain("상위 랭커 세팅 통계");
    expect(container.textContent).toContain("주간 집계 대기");
    expect(container.textContent).toContain("서비스 단계 APP");
  });

  it("renders adoption bar charts, KPI summary, and deltaPct pills when stats are present", () => {
    const sampleStats: JobSetupStats = JobSetupStatsSchema.parse({
      slug: "hero",
      jobName: "히어로",
      populationSharePct: 4.8,
      populationRank: 5,
      sampleSize: 100,
      minLevel: 270,
      linkSkillsBoss: [
        { name: "소울 컨트랙트", pct: 98.4, count: 98, deltaPct: 2.4 },
        { name: "데몬스 퓨리", pct: 86.2, count: 86, deltaPct: -1.8 },
      ],
      abilityOptions: [
        { name: "보스 몬스터 공격 시 데미지 증가", pct: 94.0, count: 94, deltaPct: 0 },
      ],
      hyperPassives: [
        { name: "레이징 블로우-리인포스", pct: 100, count: 100, deltaPct: null },
      ],
      hexaCores: [
        { name: "스피릿 칼리버", pct: 99.0, count: 99, deltaPct: 1.5 },
      ],
      hyperStats: [
        { name: "보스 몬스터 데미지", pct: 92.0, count: 92, deltaPct: null },
      ],
      vCores: [
        { name: "레이징 블로우 강화", pct: 100, count: 100, deltaPct: null },
      ],
      hexaStats: [
        { name: "보스 몬스터 데미지", pct: 88.0, count: 88, deltaPct: null },
      ],
      updatedAt: "2026-04-16T00:00:00.000Z",
    });

    act(() => {
      root.render(
        createElement(JobSetupStatsSection, {
          stats: sampleStats,
          jobName: "히어로",
        }),
      );
    });

    expect(container.textContent).toContain("4.8%");
    expect(container.textContent).toContain("5위");
    expect(container.textContent).toContain("100명");
    expect(container.textContent).toContain("2026.04.16");
    expect(container.textContent).toContain("링크 스킬 채택률 TOP");
    expect(container.textContent).toContain("어빌리티 옵션 채택률 TOP");
    expect(container.textContent).toContain("하이퍼 패시브 채택률 TOP");
    expect(container.textContent).toContain("HEXA 코어 채택률 TOP");
    expect(container.textContent).toContain("하이퍼 스탯 채택률 TOP");
    expect(container.textContent).toContain("5차 코어 채택률 TOP");
    expect(container.textContent).toContain("HEXA 스탯 채택률 TOP");
    expect(container.textContent).toContain("+2.4%p");
    expect(container.textContent).toContain("-1.8%p");
    expect(container.querySelector('[data-delta-direction="up"]')).not.toBeNull();
    expect(
      container.querySelector('[data-delta-direction="down"]'),
    ).not.toBeNull();
    expect(
      container.querySelectorAll('[role="progressbar"]').length,
    ).toBeGreaterThanOrEqual(5);
  });
});
