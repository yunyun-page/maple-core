// @vitest-environment happy-dom
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { JobDetailView } from "@/components/JobDetailView";
import { JobGuideSection } from "@/components/JobGuideSection";
import { JOB_REGISTRY } from "@/lib/jobRegistry";
import { readJobGuideFile } from "@/lib/jobGuideRepository";
import { JobGuideSchema } from "@/lib/jobGuideSchema";
import type { JobGuide } from "@/lib/jobGuideSchema";
import { getSkillIconUrl } from "@/lib/skillIcons";
import type { JobDetailData } from "@/lib/jobViewTypes";

const GUIDES_DIR = path.resolve(process.cwd(), "data/jobs/guides");

function readGuideFixture(slug: string): JobGuide {
  const raw = readFileSync(path.join(GUIDES_DIR, `${slug}.json`), "utf-8");
  return JobGuideSchema.parse(JSON.parse(raw)) as JobGuide;
}

const HERO_META_FOR_DETAIL: JobDetailData["job"] = {
  id: 1,
  slug: "hero",
  name: "히어로",
  aliases: ["모전"],
  branch: "모험가",
  role: "전사",
  mainStat: "STR",
  weapon: "한손검",
  officialUrl: "https://maplestory.nexon.com/Guide/N23Job/1",
  avatarUrl: "/images/jobs/hero.png",
  bannerUrl: "https://example.com/banners/hero.png",
};

const EMPTY_DETAIL: JobDetailData = {
  job: HERO_META_FOR_DETAIL,
  history: [],
  minorFixes: [],
};

describe("job guide data integrity", () => {
  it("every registry job has a guide file that parses with matching slug", async () => {
    const files = readdirSync(GUIDES_DIR).filter((n) => n.endsWith(".json"));
    expect(files.length).toBeGreaterThanOrEqual(JOB_REGISTRY.length);
    for (const job of JOB_REGISTRY) {
      const guide = await readJobGuideFile(job.slug);
      expect(guide, `${job.slug} 가이드 누락 또는 스키마 오류`).not.toBeNull();
      expect(guide?.slug).toBe(job.slug);
    }
  });

  it("pathfinder gold guide keeps required sections", async () => {
    const guide = await readJobGuideFile("pathfinder");
    expect(guide).not.toBeNull();
    expect(guide?.sources.length).toBeGreaterThanOrEqual(3);
    expect(guide?.tips.length).toBeGreaterThanOrEqual(5);
    expect(guide?.rotation.normal).toBeDefined();
    expect(guide?.rotation.burst).toBeDefined();
    expect(guide?.ability?.boss?.recommended?.length).toBeGreaterThan(0);
    expect(guide?.hyper?.passives?.length).toBeGreaterThan(0);
    expect(guide?.linkSkills?.boss?.length).toBeGreaterThan(0);
    expect(guide?.cores?.hexaPriority?.length).toBeGreaterThan(0);
  });

  it("guide files carry unique source URLs with titles", async () => {
    for (const job of JOB_REGISTRY) {
      const guide = await readJobGuideFile(job.slug);
      if (!guide) continue;
      const urls = guide.sources.map((s) => s.url);
      expect(new Set(urls).size, `${job.slug} 중복 출처`).toBe(urls.length);
      for (const src of guide.sources) {
        expect(src.title.trim().length).toBeGreaterThanOrEqual(3);
        expect(src.url.startsWith("http")).toBe(true);
      }
    }
  });
});

describe("skill icon lookup", () => {
  it("resolves official Nexon icon URLs with normalized names", () => {
    const officialIconUrl =
      /^https:\/\/open\.api\.nexon\.com\/static\/maplestory\/skill\/icon\/[A-Z0-9]+$/;

    // Icon IDs are refreshed by the weekly Open API sync, so only the shape is fixed.
    expect(getSkillIconUrl("강체")).toMatch(officialIconUrl);

    // Whitespace and hyphen variants resolve to the same official icon.
    const ancientBossKiller = getSkillIconUrl("에인션트 포스 - 보스 킬러");
    expect(ancientBossKiller).toBe(getSkillIconUrl("에인션트 포스-보스 킬러"));
    expect(ancientBossKiller).toMatch(officialIconUrl);

    // A hyper passive suffix falls back to the base skill icon.
    expect(getSkillIconUrl("카디널 포스")).toBe(
      getSkillIconUrl("카디널 포스-리인포스"),
    );
    expect(getSkillIconUrl("카디널 포스")).toMatch(officialIconUrl);
    expect(getSkillIconUrl("존재하지 않는 스킬")).toBeUndefined();
  });
});

describe("JobGuideSection rendering", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => { root.unmount(); });
    container.remove();
  });

  it("renders overview, rotation, loadout and sources from the pathfinder gold guide", () => {
    const guide = readGuideFixture("pathfinder");
    act(() => {
      root.render(createElement(JobGuideSection, { guide }));
    });
    expect(container.textContent).toContain("직업 공략");
    expect(container.textContent).toContain(guide.tagline.slice(0, 10));
    expect(container.textContent).toContain("딜사이클·극딜");
    expect(container.textContent).toContain("추천 셋업");
    expect(container.textContent).toContain("출처·참고");
    for (const src of guide.sources) {
      const link = container.querySelector(`a[href="${src.url}"]`);
      expect(link, `출처 링크 ${src.url}`).not.toBeNull();
    }
    expect(container.querySelector("#guide-overview")).not.toBeNull();
    expect(container.querySelector("#guide-sources")).not.toBeNull();
  });

  it("renders official skill icons for matching guide skills", () => {
    const guide = readGuideFixture("pathfinder");
    act(() => {
      root.render(createElement(JobGuideSection, { guide }));
    });
    expect(
      container.querySelector(
        'img[src="https://open.api.nexon.com/static/maplestory/skill/icon/KFPBIFOBPB"]',
      ),
    ).not.toBeNull();
  });

  it("escapes nothing and keeps anchor nav links intact", () => {
    const guide = readGuideFixture("pathfinder");
    act(() => {
      root.render(createElement(JobGuideSection, { guide }));
    });
    const nav = container.querySelector('nav[aria-label="공략 목차"]');
    expect(nav).not.toBeNull();
    expect(nav?.querySelectorAll("a").length).toBeGreaterThan(5);
  });
});

describe("JobDetailView guide wiring", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => { root.unmount(); });
    container.remove();
  });

  it("renders the guide section and hero anchor when guide prop is provided", () => {
    const guide = readGuideFixture("pathfinder");
    act(() => {
      root.render(createElement(JobDetailView, { data: EMPTY_DETAIL, guide }));
    });
    expect(container.textContent).toContain("직업 공략");
    expect(container.querySelector('a[href="#job-guide"]')).not.toBeNull();
    expect(container.querySelector("#job-guide")).not.toBeNull();
  });

  it("renders without guide prop without the guide section", () => {
    act(() => {
      root.render(createElement(JobDetailView, { data: EMPTY_DETAIL }));
    });
    expect(container.textContent).not.toContain("커뮤니티 공략 요약");
    expect(container.querySelector("#job-guide")).toBeNull();
  });
});
