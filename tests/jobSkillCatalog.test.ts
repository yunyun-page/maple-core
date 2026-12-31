// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { JobSkillCatalogSection } from "@/components/JobSkillCatalogSection";
import {
  createEmptyJobSkillCatalog,
  JobSkillCatalogSchema,
  type JobSkillCatalogEntry,
} from "@/lib/jobSkillSchema";
import {
  parseCharacterSkillEntries,
  syncJobSkillCatalogFromOpenApi,
} from "@/pipeline/jobSkillCatalog";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("parseCharacterSkillEntries", () => {
  it("dedupes names, sanitizes descriptions, and keeps only https icons", () => {
    const skills = parseCharacterSkillEntries(
      [
        {
          skill_name: "레이징 블로우",
          skill_description: "<b>강력한</b> 일격을 가합니다.",
          skill_icon: "https://open.api.nexon.com/static/skill/a.png",
        },
        {
          skill_name: "레이징 블로우",
          skill_description: "중복",
          skill_icon: "https://open.api.nexon.com/static/skill/b.png",
        },
        {
          skill_name: "이미지 없음",
          skill_description: "",
          skill_icon: "http://insecure.example.com/icon.png",
        },
      ],
      "4",
    );

    expect(skills).toEqual([
      {
        name: "레이징 블로우",
        grade: "4",
        icon: "https://open.api.nexon.com/static/skill/a.png",
        description: "강력한 일격을 가합니다.",
      },
      {
        name: "이미지 없음",
        grade: "4",
      },
    ]);
  });

  it("truncates overly long descriptions to the schema limit", () => {
    const skills = parseCharacterSkillEntries(
      [{ skill_name: "긴 설명", skill_description: "가".repeat(500) }],
      "5",
    );
    expect(skills[0]?.description?.length).toBe(400);
    expect(skills[0]?.description?.endsWith("…")).toBe(true);
  });
});

describe("syncJobSkillCatalogFromOpenApi", () => {
  it("collects all advancement grades via class-filtered ranking and merges icons", async () => {
    const requestedUrls: string[] = [];
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      requestedUrls.push(url);

      if (url.includes("/ranking/overall")) {
        const parsed = new URL(url);
        const rankingClass = parsed.searchParams.get("class");
        if (rankingClass === "전사-히어로") {
          return jsonResponse({
            ranking: [
              {
                character_name: "히어로장인",
                class_name: "전사",
                sub_class_name: "히어로",
                character_level: 295,
              },
            ],
          });
        }
        if (rankingClass === "해적-캐논마스터") {
          return jsonResponse({ ranking: [] });
        }
        if (rankingClass === "해적-캐논슈터") {
          return jsonResponse({
            ranking: [
              {
                character_name: "캐논장인",
                class_name: "해적",
                sub_class_name: "캐논슈터",
                character_level: 280,
              },
            ],
          });
        }
        return jsonResponse({ ranking: [] });
      }

      if (url.includes("/id?")) {
        const name = new URL(url).searchParams.get("character_name");
        return jsonResponse({ ocid: `ocid-${name}` });
      }

      if (url.includes("/character/skill")) {
        const grade = new URL(url).searchParams.get("character_skill_grade");
        if (grade === "4") {
          return jsonResponse({
            character_skill: [
              {
                skill_name: "레이징 블로우",
                skill_description: "강력한 일격",
                skill_icon: "https://open.api.nexon.com/static/skill/rb.png",
              },
            ],
          });
        }
        if (grade === "6") {
          return jsonResponse({
            character_skill: [
              {
                skill_name: "레이징 블로우 VI",
                skill_description: "강화된 일격",
                skill_icon: "https://open.api.nexon.com/static/skill/rb6.png",
              },
            ],
          });
        }
        return jsonResponse({ character_skill: [] });
      }

      return new Response("Not Found", { status: 404 });
    });

    const result = await syncJobSkillCatalogFromOpenApi({
      apiKey: "test-api-key",
      slugs: ["hero", "cannon-shooter"],
      date: "2026-12-30",
      maxRequestsPerSecond: 1000,
      nowIso: "2026-12-31T00:00:00.000Z",
      fetchImpl: mockFetch as unknown as typeof fetch,
      sleepImpl: async () => {},
    });

    expect(result.failures).toEqual([]);
    expect(Object.keys(result.catalog.jobs).sort()).toEqual([
      "cannon-shooter",
      "hero",
    ]);
    expect(result.catalog.jobs.hero.skills.map((s) => s.name)).toEqual([
      "레이징 블로우",
      "레이징 블로우 VI",
    ]);
    expect(result.catalog.jobs["cannon-shooter"].jobName).toBe("캐논슈터");
    expect(result.skillIcons).toEqual({
      "레이징 블로우": "https://open.api.nexon.com/static/skill/rb.png",
      "레이징 블로우 VI": "https://open.api.nexon.com/static/skill/rb6.png",
    });
    expect(() => JobSkillCatalogSchema.parse(result.catalog)).not.toThrow();
    expect(
      requestedUrls.some((url) => url.includes("class=%ED%95%B4%EC%A0%81-%EC%BA%90%EB%85%BC%EC%8A%88%ED%84%B0")),
    ).toBe(true);
  });

  it("records per-job failures while keeping previous catalog entries", async () => {
    const previous = createEmptyJobSkillCatalog();
    previous.jobs.hero = {
      jobName: "히어로",
      skills: [{ name: "기존 스킬", grade: "4" }],
    };

    const mockFetch = vi.fn(async () =>
      jsonResponse({ ranking: [] }),
    );

    const result = await syncJobSkillCatalogFromOpenApi({
      apiKey: "test-api-key",
      slugs: ["hero", "paladin"],
      maxRequestsPerSecond: 1000,
      fetchImpl: mockFetch as unknown as typeof fetch,
      sleepImpl: async () => {},
      previousCatalog: previous,
    });

    expect(result.failures.map((f) => f.slug).sort()).toEqual([
      "hero",
      "paladin",
    ]);
    expect(result.catalog.jobs.hero.skills[0]?.name).toBe("기존 스킬");
  });

  it("requires an API key", async () => {
    await expect(
      syncJobSkillCatalogFromOpenApi({ apiKey: " ", slugs: ["hero"] }),
    ).rejects.toThrow("NEXON_OPEN_API_KEY");
  });
});

describe("JobSkillCatalogSection rendering", () => {
  it("renders grouped official skills with icons and descriptions", () => {
    const catalog: JobSkillCatalogEntry = {
      jobName: "히어로",
      skills: [
        {
          name: "레이징 블로우",
          grade: "4",
          icon: "https://open.api.nexon.com/static/skill/rb.png",
          description: "강력한 일격을 가합니다.",
        },
        { name: "레이징 블로우 VI", grade: "6", description: "강화된 일격" },
      ],
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      act(() => {
        root.render(createElement(JobSkillCatalogSection, { catalog }));
      });
      expect(container.textContent).toContain("공식 스킬 정보");
      expect(container.textContent).toContain("4차");
      expect(container.textContent).toContain("6차");
      expect(container.textContent).toContain("강력한 일격을 가합니다.");
      expect(container.textContent).toContain("레이징 블로우 VI");
      expect(
        container.querySelector(
          'img[src="https://open.api.nexon.com/static/skill/rb.png"]',
        ),
      ).not.toBeNull();
    } finally {
      act(() => {
        root.unmount();
      });
      container.remove();
    }
  });
});
