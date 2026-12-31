import { describe, expect, it, vi } from "vitest";
import {
  extractBattlePracticeSummary,
  extractDojangSummary,
  extractLatestReplayId,
  extractSymbolSummaries,
  extractUnionSummary,
  formatCombatPowerKorean,
  formatDojangTime,
  handleCharacterLookupRequest,
  inferProgressionTierFromStats,
  type CharacterLookupResult,
} from "@/lib/characterWorkerApi";

function createMemoryCache(): {
  cache: Cache;
  store: Map<string, Response>;
  matchSpy: ReturnType<typeof vi.fn>;
  putSpy: ReturnType<typeof vi.fn>;
} {
  const store = new Map<string, Response>();
  const matchSpy = vi.fn(async (req: RequestInfo | URL) => {
    const key = req instanceof Request ? req.url : String(req);
    const hit = store.get(key);
    return hit ? hit.clone() : undefined;
  });
  const putSpy = vi.fn(async (req: RequestInfo | URL, res: Response) => {
    const key = req instanceof Request ? req.url : String(req);
    store.set(key, res.clone());
  });
  const cache = {
    match: matchSpy,
    put: putSpy,
    add: vi.fn(),
    addAll: vi.fn(),
    delete: vi.fn(),
    keys: vi.fn(),
    matchAll: vi.fn(),
  } as unknown as Cache;
  return { cache, store, matchSpy, putSpy };
}

describe("inferProgressionTierFromStats", () => {
  it("classifies high_spec, mid_spec, and low_spec deterministically", () => {
    expect(
      inferProgressionTierFromStats({ level: 280, combatPower: 150_000_000 }),
    ).toBe("high_spec");
    expect(
      inferProgressionTierFromStats({ level: 285, combatPower: 10_000_000 }),
    ).toBe("high_spec");
    expect(
      inferProgressionTierFromStats({ level: 260, combatPower: 25_000_000 }),
    ).toBe("mid_spec");
    expect(
      inferProgressionTierFromStats({ level: 265, combatPower: null }),
    ).toBe("mid_spec");
    expect(
      inferProgressionTierFromStats({ level: 250, combatPower: 12_000_000 }),
    ).toBe("low_spec");
    expect(
      inferProgressionTierFromStats({ level: 220, combatPower: null }),
    ).toBe("low_spec");
  });
});

describe("formatCombatPowerKorean", () => {
  it("formats combat power in Korean 억/만 notation", () => {
    expect(formatCombatPowerKorean(245_300_000)).toBe("2억 4,530만");
    expect(formatCombatPowerKorean(100_000_000)).toBe("1억");
    expect(formatCombatPowerKorean(38_420_000)).toBe("3,842만");
    expect(formatCombatPowerKorean(9_500)).toBe("9,500");
    expect(formatCombatPowerKorean(null)).toBeNull();
  });
});

describe("formatDojangTime", () => {
  it("formats seconds into m:ss or h:mm:ss", () => {
    expect(formatDojangTime(245)).toBe("4:05");
    expect(formatDojangTime(59)).toBe("0:59");
    expect(formatDojangTime(3725)).toBe("1:02:05");
    expect(formatDojangTime(null)).toBeNull();
    expect(formatDojangTime(-1)).toBeNull();
  });
});

describe("extractors", () => {
  it("extracts union, dojang, and symbol summaries defensively", () => {
    expect(
      extractUnionSummary(
        { union_level: 8500, union_grade: "그랜드 마스터", union_artifact_level: 12 },
        { union_raider_stat: ["보스 몬스터 공격력 증가", " ", "경험치 획득량 증가"] },
      ),
    ).toEqual({
      level: 8500,
      grade: "그랜드 마스터",
      artifactLevel: 12,
      raiderStats: ["보스 몬스터 공격력 증가", "경험치 획득량 증가"],
    });
    expect(extractUnionSummary({}, null)).toBeNull();

    expect(
      extractDojangSummary({
        dojang_best_floor: 75,
        dojang_best_time: 245,
        date_dojang_record: "2026-12-30T00:00+09:00",
      }),
    ).toEqual({
      bestFloor: 75,
      bestTimeSeconds: 245,
      recordDate: "2026-12-30T00:00+09:00",
    });
    expect(extractDojangSummary({ dojang_best_floor: 0 })).toBeNull();

    expect(
      extractSymbolSummaries({
        symbol: [
          {
            symbol_name: "아케인심볼 : 소멸의 여로",
            symbol_icon: "https://open.api.nexon.com/static/maplestory/symbol.png",
            symbol_level: 20,
            symbol_force: "1000",
          },
          { symbol_name: "잘못된 아이콘", symbol_icon: "javascript:alert(1)", symbol_level: 5 },
          { symbol_level: 3 },
        ],
      }),
    ).toEqual([
      {
        name: "아케인심볼 : 소멸의 여로",
        icon: "https://open.api.nexon.com/static/maplestory/symbol.png",
        level: 20,
        force: "1000",
      },
      { name: "잘못된 아이콘", icon: null, level: 5, force: null },
    ]);
    expect(extractSymbolSummaries({ symbol: "invalid" })).toEqual([]);
  });

  it("picks the latest battle-practice replay and ranks top skills", () => {
    expect(
      extractLatestReplayId({
        replay_list: [
          { period_no: 1, register_date: "2026-12-20T00:00+09:00", replay_id: "replay-old" },
          { period_no: 2, register_date: "2026-12-30T00:00+09:00", replay_id: "replay-latest" },
          { period_no: 0, register_date: "2026-12-25T00:00+09:00", replay_id: "replay-mid" },
        ],
      }),
    ).toBe("replay-latest");
    expect(extractLatestReplayId({ replay_list: [] })).toBeNull();
    expect(extractLatestReplayId(null)).toBeNull();

    const summary = extractBattlePracticeSummary("replay-latest", {
      register_date: "2026-12-30T00:00+09:00",
      total_play_time: 180000,
      total_damage: 500000000000,
      total_dps: 2777777778,
      end_type: "1",
      like_count: 12,
      skill_statistic: [
        { skill_name: "스킬A", damage: 100, damage_percent: "10.0", dps: 10, use_count: 1 },
        { skill_name: "스킬B", damage: 500, damage_percent: "50.0", dps: 50, use_count: 5 },
        { skill_name: "스킬C", damage: 300, damage_percent: "30.0", dps: 30, use_count: 3 },
        { skill_name: "스킬D", damage: 50, damage_percent: "5.0", dps: 5, use_count: 1 },
        { skill_name: "스킬E", damage: 40, damage_percent: "4.0", dps: 4, use_count: 1 },
        { skill_name: "스킬F", damage: 10, damage_percent: "1.0", dps: 1, use_count: 1 },
      ],
    });
    expect(summary).toMatchObject({
      replayId: "replay-latest",
      totalPlayTimeMs: 180000,
      totalDamage: 500000000000,
      totalDps: 2777777778,
      endType: "1",
      likeCount: 12,
    });
    expect(summary?.topSkills.map((skill) => skill.name)).toEqual([
      "스킬B",
      "스킬C",
      "스킬A",
      "스킬D",
      "스킬E",
    ]);
    expect(summary?.topSkills[0]).toEqual({
      name: "스킬B",
      damage: 500,
      damagePercent: "50.0",
      dps: 50,
      useCount: 5,
    });
    expect(extractBattlePracticeSummary("replay-latest", {})).toBeNull();
  });
});

describe("handleCharacterLookupRequest", () => {
  it("returns 503 with configured: false when NEXON_OPEN_API_KEY is missing", async () => {
    const req = new Request("https://maplecore.yunyun.page/api/character?name=테스트");
    const res = await handleCharacterLookupRequest(req, {}, { cache: null });

    expect(res.status).toBe(503);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = (await res.json()) as { error: string; configured: boolean };
    expect(body).toEqual({
      error: "NEXON_OPEN_API_KEY가 설정되지 않았습니다.",
      configured: false,
    });
  });

  it("rejects non-GET methods and invalid character names", async () => {
    const postRes = await handleCharacterLookupRequest(
      new Request("https://maplecore.yunyun.page/api/character?name=테스트", {
        method: "POST",
      }),
      { NEXON_OPEN_API_KEY: "test-key" },
      { cache: null },
    );
    expect(postRes.status).toBe(405);

    const emptyRes = await handleCharacterLookupRequest(
      new Request("https://maplecore.yunyun.page/api/character?name=%20%20"),
      { NEXON_OPEN_API_KEY: "test-key" },
      { cache: null },
    );
    expect(emptyRes.status).toBe(400);

    const tooLongRes = await handleCharacterLookupRequest(
      new Request(
        `https://maplecore.yunyun.page/api/character?name=${"a".repeat(25)}`,
      ),
      { NEXON_OPEN_API_KEY: "test-key" },
      { cache: null },
    );
    expect(tooLongRes.status).toBe(400);

    const ctrlRes = await handleCharacterLookupRequest(
      new Request("https://maplecore.yunyun.page/api/character?name=abc%00def"),
      { NEXON_OPEN_API_KEY: "test-key" },
      { cache: null },
    );
    expect(ctrlRes.status).toBe(400);
  });

  it("resolves character basic & stat in parallel, maps job & tier, and caches for 15 minutes", async () => {
    const { cache, putSpy, matchSpy } = createMemoryCache();
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      expect(headers.get("x-nxopen-api-key")).toBe("live_secret_key");

      if (url.includes("/maplestory/v1/id?")) {
        return Response.json({ ocid: "ocid-12345" });
      }
      if (url.includes("/maplestory/v1/character/basic?ocid=ocid-12345")) {
        return Response.json({
          character_name: "단풍용사",
          world_name: "스카니아",
          character_class: "데몬어벤져",
          character_level: 282,
          character_image: "https://open.api.nexon.com/static/maplestory/char.png",
        });
      }
      if (url.includes("/maplestory/v1/character/stat?ocid=ocid-12345")) {
        return Response.json({
          final_stat: [
            { stat_name: "최대 스탯공격력", stat_value: "50000000" },
            { stat_name: "전투력", stat_value: "182450000" },
          ],
        });
      }
      if (url.includes("/maplestory/v1/user/union?ocid=ocid-12345")) {
        return Response.json({
          union_level: 8500,
          union_grade: "그랜드 마스터",
          union_artifact_level: 12,
        });
      }
      if (url.includes("/maplestory/v1/user/union-raider?ocid=ocid-12345")) {
        return Response.json({
          union_raider_stat: ["보스 몬스터 공격력 증가", "경험치 획득량 증가"],
        });
      }
      if (url.includes("/maplestory/v1/character/dojang?ocid=ocid-12345")) {
        return Response.json({
          dojang_best_floor: 75,
          dojang_best_time: 245,
          date_dojang_record: "2026-12-30T00:00+09:00",
        });
      }
      if (url.includes("/maplestory/v1/character/symbol-equipment?ocid=ocid-12345")) {
        return Response.json({
          symbol: [
            {
              symbol_name: "아케인심볼 : 소멸의 여로",
              symbol_icon: "https://open.api.nexon.com/static/maplestory/symbol.png",
              symbol_level: 20,
              symbol_force: "1000",
            },
          ],
        });
      }
      if (url.includes("/maplestory/v1/battle-practice/replay-id?ocid=ocid-12345")) {
        return Response.json({
          replay_list: [
            { period_no: 1, register_date: "2026-12-20T00:00+09:00", replay_id: "replay-old" },
            { period_no: 2, register_date: "2026-12-30T00:00+09:00", replay_id: "replay-latest" },
          ],
        });
      }
      if (
        url.includes(
          "/maplestory/v1/battle-practice/result?replay_id=replay-latest",
        )
      ) {
        return Response.json({
          register_date: "2026-12-30T00:00+09:00",
          total_play_time: 180000,
          total_damage: 500000000000,
          total_dps: 2777777778,
          end_type: "1",
          like_count: 12,
          skill_statistic: [
            {
              skill_name: "레이징 블로우",
              damage: 300000000000,
              damage_percent: "60.0",
              dps: 1666666667,
              use_count: 100,
            },
            {
              skill_name: "인피니티 스트라이크",
              damage: 200000000000,
              damage_percent: "40.0",
              dps: 1111111111,
              use_count: 20,
            },
          ],
        });
      }
      return new Response("unexpected", { status: 500 });
    });

    const req = new Request(
      "https://maplecore.yunyun.page/api/character?name=%EB%8B%A8%ED%92%8D%EC%9A%A9%EC%82%AC",
    );
    const firstRes = await handleCharacterLookupRequest(
      req,
      { NEXON_OPEN_API_KEY: "live_secret_key" },
      { fetchImpl: fetchMock, cache },
    );

    expect(firstRes.status).toBe(200);
    expect(firstRes.headers.get("Cache-Control")).toBe("public, max-age=900");
    const firstBody = (await firstRes.json()) as CharacterLookupResult;
    expect(firstBody.characterName).toBe("단풍용사");
    expect(firstBody.worldName).toBe("스카니아");
    expect(firstBody.characterClass).toBe("데몬어벤져");
    expect(firstBody.resolvedJobName).toBe("데몬 어벤져");
    expect(firstBody.resolvedJobSlug).toBe("demon-avenger");
    expect(firstBody.characterLevel).toBe(282);
    expect(firstBody.combatPower).toBe(182_450_000);
    expect(firstBody.inferredTier).toBe("high_spec");
    expect(firstBody.characterImageUrl).toBe(
      "https://open.api.nexon.com/static/maplestory/char.png",
    );
    expect(firstBody.union).toEqual({
      level: 8500,
      grade: "그랜드 마스터",
      artifactLevel: 12,
      raiderStats: ["보스 몬스터 공격력 증가", "경험치 획득량 증가"],
    });
    expect(firstBody.dojang).toEqual({
      bestFloor: 75,
      bestTimeSeconds: 245,
      recordDate: "2026-12-30T00:00+09:00",
    });
    expect(firstBody.symbols).toEqual([
      {
        name: "아케인심볼 : 소멸의 여로",
        icon: "https://open.api.nexon.com/static/maplestory/symbol.png",
        level: 20,
        force: "1000",
      },
    ]);
    expect(firstBody.battlePractice).toMatchObject({
      replayId: "replay-latest",
      totalPlayTimeMs: 180000,
      totalDamage: 500000000000,
      totalDps: 2777777778,
      endType: "1",
      likeCount: 12,
    });
    expect(firstBody.battlePractice?.topSkills[0]).toEqual({
      name: "레이징 블로우",
      damage: 300000000000,
      damagePercent: "60.0",
      dps: 1666666667,
      useCount: 100,
    });
    expect(firstBody.cached).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(9);
    expect(putSpy).toHaveBeenCalledTimes(1);

    // Second lookup hits edge cache without calling Nexon Open API
    const secondRes = await handleCharacterLookupRequest(
      req,
      { NEXON_OPEN_API_KEY: "live_secret_key" },
      { fetchImpl: fetchMock, cache },
    );
    expect(secondRes.status).toBe(200);
    expect(secondRes.headers.get("Cache-Control")).toBe("public, max-age=900");
    const secondBody = (await secondRes.json()) as CharacterLookupResult;
    expect(secondBody.cached).toBe(true);
    expect(secondBody.resolvedJobSlug).toBe("demon-avenger");
    expect(secondBody.union?.level).toBe(8500);
    expect(secondBody.battlePractice?.replayId).toBe("replay-latest");
    expect(fetchMock).toHaveBeenCalledTimes(9);
    expect(matchSpy).toHaveBeenCalledTimes(2);
  });

  it("keeps the lookup working when optional profile endpoints fail", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes("/maplestory/v1/id?")) {
        return Response.json({ ocid: "ocid-999" });
      }
      if (url.includes("/maplestory/v1/character/basic?ocid=ocid-999")) {
        return Response.json({
          character_name: "선택필드",
          world_name: "루나",
          character_class: "히어로",
          character_level: 270,
          character_image: "https://open.api.nexon.com/static/maplestory/hero.png",
        });
      }
      if (url.includes("/maplestory/v1/character/stat?ocid=ocid-999")) {
        return Response.json({ final_stat: [{ stat_name: "전투력", stat_value: 30000000 }] });
      }
      if (url.includes("/maplestory/v1/user/union?ocid=ocid-999")) {
        return Response.json({ union_level: 6000, union_grade: "마스터" });
      }
      if (url.includes("/maplestory/v1/character/dojang?ocid=ocid-999")) {
        return new Response("not found", { status: 404 });
      }
      return new Response("upstream error", { status: 500 });
    });

    const res = await handleCharacterLookupRequest(
      new Request("https://maplecore.yunyun.page/api/character?name=선택필드"),
      { NEXON_OPEN_API_KEY: "key" },
      { fetchImpl: fetchMock, cache: null },
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as CharacterLookupResult;
    expect(body.characterName).toBe("선택필드");
    expect(body.union).toEqual({
      level: 6000,
      grade: "마스터",
      artifactLevel: null,
      raiderStats: [],
    });
    expect(body.dojang).toBeNull();
    expect(body.symbols).toEqual([]);
    expect(body.battlePractice).toBeNull();
  });

  it("maps 404 not found, 429 rate limit, and 503 maintenance errors accurately", async () => {
    const req = new Request("https://maplecore.yunyun.page/api/character?name=없는캐릭");

    const notFoundFetch = vi.fn<typeof fetch>(async () =>
      Response.json(
        { error: { name: "OPENAPI00004", message: "Please input valid parameter" } },
        { status: 400 },
      ),
    );
    const notFoundRes = await handleCharacterLookupRequest(
      req,
      { NEXON_OPEN_API_KEY: "key" },
      { fetchImpl: notFoundFetch, cache: null },
    );
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.headers.get("Cache-Control")).toBe("no-store");

    const rateLimitFetch = vi.fn<typeof fetch>(async () =>
      Response.json(
        { error: { name: "OPENAPI00007", message: "Too many requests" } },
        { status: 429 },
      ),
    );
    const rateLimitRes = await handleCharacterLookupRequest(
      req,
      { NEXON_OPEN_API_KEY: "key" },
      { fetchImpl: rateLimitFetch, cache: null },
    );
    expect(rateLimitRes.status).toBe(429);

    for (const code of ["OPENAPI00010", "OPENAPI00011"]) {
      const maintFetch = vi.fn<typeof fetch>(async () =>
        Response.json(
          { error: { name: code, message: "Maintenance" } },
          { status: 503 },
        ),
      );
      const maintRes = await handleCharacterLookupRequest(
        req,
        { NEXON_OPEN_API_KEY: "key" },
        { fetchImpl: maintFetch, cache: null },
      );
      expect(maintRes.status).toBe(503);
      const body = (await maintRes.json()) as { code?: string };
      expect(body.code).toBe(code);
    }
  });
});
