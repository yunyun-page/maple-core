import { describe, expect, it, vi } from "vitest";
import {
  formatCombatPowerKorean,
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

describe("handleCharacterLookupRequest", () => {
  it("returns 503 with configured: false when NEXON_OPEN_API_KEY is missing", async () => {
    const req = new Request("https://maplepatch.yunyun.page/api/character?name=테스트");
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
      new Request("https://maplepatch.yunyun.page/api/character?name=테스트", {
        method: "POST",
      }),
      { NEXON_OPEN_API_KEY: "test-key" },
      { cache: null },
    );
    expect(postRes.status).toBe(405);

    const emptyRes = await handleCharacterLookupRequest(
      new Request("https://maplepatch.yunyun.page/api/character?name=%20%20"),
      { NEXON_OPEN_API_KEY: "test-key" },
      { cache: null },
    );
    expect(emptyRes.status).toBe(400);

    const tooLongRes = await handleCharacterLookupRequest(
      new Request(
        `https://maplepatch.yunyun.page/api/character?name=${"a".repeat(25)}`,
      ),
      { NEXON_OPEN_API_KEY: "test-key" },
      { cache: null },
    );
    expect(tooLongRes.status).toBe(400);

    const ctrlRes = await handleCharacterLookupRequest(
      new Request("https://maplepatch.yunyun.page/api/character?name=abc%00def"),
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
      return new Response("unexpected", { status: 500 });
    });

    const req = new Request(
      "https://maplepatch.yunyun.page/api/character?name=%EB%8B%A8%ED%92%8D%EC%9A%A9%EC%82%AC",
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
    expect(firstBody.cached).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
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
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(matchSpy).toHaveBeenCalledTimes(2);
  });

  it("maps 404 not found, 429 rate limit, and 503 maintenance errors accurately", async () => {
    const req = new Request("https://maplepatch.yunyun.page/api/character?name=없는캐릭");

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
