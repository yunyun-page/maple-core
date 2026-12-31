// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { JobDetailView } from "@/components/JobDetailView";
import { JobsHub } from "@/components/JobsHub";
import {
  ALL_FILTER_VALUE,
  extractBranchOptions,
  extractRoleOptions,
  filterJobsForHub,
  formatNumericDiffBadge,
  getJobInitials,
  partitionJobsByPatchChange,
} from "@/lib/jobHubFilter";
import type {
  JobDetailData,
  JobMeta,
  JobsHubData,
  JobsHubPatchOption,
} from "@/lib/jobViewTypes";

const HERO: JobMeta = {
  id: 1,
  slug: "hero",
  name: "히어로",
  aliases: ["히어로", "모전"],
  branch: "모험가",
  role: "전사",
  mainStat: "STR",
  weapon: "한손검 / 두손검",
  officialUrl: "https://maplestory.nexon.com/Guide/N23Job/1",
  avatarUrl: "/images/jobs/hero.png",
  bannerUrl: "https://example.com/banners/hero.png",
};

const FIRE_POISON: JobMeta = {
  id: 4,
  slug: "arch-mage-fp",
  name: "아크메이지(불,독)",
  aliases: ["불독", "아크메이지 불독"],
  branch: "모험가",
  role: "마법사",
  mainStat: "INT",
  weapon: "스태프 / 완드",
  officialUrl: "https://maplestory.nexon.com/Guide/N23Job/4",
  avatarUrl: "/images/jobs/arch-mage-fp.png",
  bannerUrl: "https://example.com/banners/fp.png",
};

const ADELE: JobMeta = {
  id: 37,
  slug: "adele",
  name: "아델",
  aliases: ["아델", "레프전사"],
  branch: "레프",
  role: "전사",
  mainStat: "STR",
  weapon: "튜너",
  officialUrl: "https://maplestory.nexon.com/Guide/N23Job/37",
  avatarUrl: "/images/jobs/adele.png",
  bannerUrl: "https://example.com/banners/adele.png",
};

const NIGHT_WALKER: JobMeta = {
  id: 18,
  slug: "night-walker",
  name: "나이트워커",
  aliases: ["나워"],
  branch: "시그너스 기사단",
  role: "도적",
  mainStat: "LUK",
  weapon: "아대",
  officialUrl: "https://maplestory.nexon.com/Guide/N23Job/18",
  avatarUrl: "/images/jobs/night-walker.png",
  bannerUrl: "https://example.com/banners/nw.png",
};

const SAMPLE_JOBS: JobMeta[] = [HERO, FIRE_POISON, ADELE, NIGHT_WALKER];

const PATCH_LATEST: JobsHubPatchOption = {
  patchId: "1.2.422-live",
  version: "1.2.422",
  server: "live",
  publishedAt: "2026-04-16",
  title: "클라이언트 1.2.422 업데이트",
  sourceUrl: "https://maplestory.nexon.com/News/Update/422",
  changedJobCount: 3,
  numericJobCount: 2,
  commonChanges: [
    {
      title: "전 직업 6차 공용 코어 조정",
      bullets: [
        {
          text: "솔 야누스 재사용 대기시간이 조정됩니다.",
          kind: "numeric",
          numericDiffs: [{ from: "60초", to: "55초", direction: "up" }],
        },
      ],
      devComment: "사냥 피로도를 완화하기 위한 공통 조정입니다.",
    },
  ],
  jobRows: {
    hero: {
      slug: "hero",
      numericCount: 2,
      functionalCount: 1,
      bugfixCount: 0,
      totalCount: 3,
      skillNames: ["레이징 블로우", "소드 일루전", "인사이징", "콤보 데스폴트"],
    },
    "arch-mage-fp": {
      slug: "arch-mage-fp",
      numericCount: 3,
      functionalCount: 0,
      bugfixCount: 1,
      totalCount: 4,
      skillNames: ["플레임 스윕", "미스트 이럽션"],
    },
    adele: {
      slug: "adele",
      numericCount: 0,
      functionalCount: 1,
      bugfixCount: 1,
      totalCount: 2,
      skillNames: ["디바이드", "오더"],
    },
  },
};

const PATCH_OLDER: JobsHubPatchOption = {
  patchId: "1.2.421-test",
  version: "1.2.421",
  server: "test",
  publishedAt: "2026-04-09",
  title: "테스트월드 1.2.421 업데이트",
  sourceUrl: "https://maplestory.nexon.com/Testworld/Update/421",
  changedJobCount: 1,
  numericJobCount: 1,
  commonChanges: [],
  jobRows: {
    "night-walker": {
      slug: "night-walker",
      numericCount: 1,
      functionalCount: 0,
      bugfixCount: 0,
      totalCount: 1,
      skillNames: ["퀸터플 스로우"],
    },
  },
};

const SAMPLE_HUB_DATA: JobsHubData = {
  jobs: SAMPLE_JOBS,
  patches: [PATCH_LATEST, PATCH_OLDER],
  latestPatchId: "1.2.422-live",
  minorCountsBySlug: {
    hero: 2,
    "night-walker": 1,
  },
};

const SAMPLE_DETAIL_DATA: JobDetailData = {
  job: HERO,
  history: [
    {
      patchId: "1.2.422-live",
      version: "1.2.422",
      server: "live",
      publishedAt: "2026-04-16",
      sourceUrl: "https://maplestory.nexon.com/News/Update/422",
      skills: [
        {
          skillName: "레이징 블로우",
          iconUrl: "https://example.com/skills/raging-blow.png",
          kinds: ["numeric", "functional"],
          bullets: [
            {
              text: "데미지가 증가합니다.",
              kind: "numeric",
              numericDiffs: [
                { from: "285%", to: "310%", direction: "up" },
                { from: "120초", to: "110초", direction: "down" },
              ],
            },
            {
              text: "공격 판정이 변경됩니다.",
              kind: "functional",
              numericDiffs: [
                { from: "8명", to: "10명", direction: "change" },
              ],
            },
          ],
          devComment: "평딜 비중을 보강하기 위해 주력기 퍼뎀을 상향했습니다.",
        },
      ],
      devComments: ["전반적인 전투 템포를 개선했습니다."],
      numericCount: 2,
      functionalCount: 1,
      bugfixCount: 0,
      totalCount: 3,
    },
    {
      patchId: "1.2.421-test",
      version: "1.2.421",
      server: "test",
      publishedAt: "2026-04-09",
      sourceUrl: "https://maplestory.nexon.com/Testworld/Update/421",
      skills: [
        {
          skillName: "인사이징",
          kinds: ["bugfix"],
          bullets: [
            {
              text: "간헐적으로 디버프가 갱신되지 않는 오류를 수정했습니다.",
              kind: "bugfix",
              numericDiffs: [],
            },
          ],
        },
      ],
      devComments: [],
      numericCount: 0,
      functionalCount: 0,
      bugfixCount: 1,
      totalCount: 1,
    },
  ],
  minorFixes: [
    {
      patchId: "1.2.422-live",
      version: "1.2.422",
      minorSeq: 2,
      title: "클라이언트 1.2.422(2) 마이너 패치",
      url: "https://maplestory.nexon.com/News/Notice/999",
      publishedAt: "2026-04-17",
      appliedAtLabel: "2026.04.17 18:00 적용",
      bullets: [
        {
          text: "히어로의 소드 일루전 이펙트가 비정상 출력되는 현상 수정",
          tags: ["히어로"],
          category: "bugfix",
        },
      ],
    },
  ],
};

function setInputValue(input: HTMLInputElement, value: string) {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("jobHubFilter pure helpers", () => {
  it("contains zero node:* imports so it stays browser-safe", () => {
    const source = readFileSync(
      path.resolve(process.cwd(), "src/lib/jobHubFilter.ts"),
      "utf-8",
    );
    expect(source).not.toMatch(/from\s+["']node:/);
    expect(source).not.toMatch(/require\(["']node:/);
  });

  it("filters jobs by name, alias/abbreviation, spacing-insensitive query, slug, branch, and role", () => {
    expect(
      filterJobsForHub({
        jobs: SAMPLE_JOBS,
        query: "",
        branch: ALL_FILTER_VALUE,
        role: ALL_FILTER_VALUE,
      }),
    ).toHaveLength(4);

    expect(
      filterJobsForHub({
        jobs: SAMPLE_JOBS,
        query: "불독",
        branch: "전체",
        role: "",
      }).map((j) => j.slug),
    ).toEqual(["arch-mage-fp"]);

    expect(
      filterJobsForHub({
        jobs: SAMPLE_JOBS,
        query: "아크메이지불독",
        branch: ALL_FILTER_VALUE,
        role: ALL_FILTER_VALUE,
      }).map((j) => j.slug),
    ).toEqual(["arch-mage-fp"]);

    expect(
      filterJobsForHub({
        jobs: SAMPLE_JOBS,
        query: "night-walker",
        branch: ALL_FILTER_VALUE,
        role: ALL_FILTER_VALUE,
      }).map((j) => j.slug),
    ).toEqual(["night-walker"]);

    expect(
      filterJobsForHub({
        jobs: SAMPLE_JOBS,
        query: "",
        branch: "모험가",
        role: "전사",
      }).map((j) => j.slug),
    ).toEqual(["hero"]);

    // Typos, extra/omitted spaces, and choseong matching
    expect(
      filterJobsForHub({
        jobs: SAMPLE_JOBS,
        query: "아크매이지",
        branch: ALL_FILTER_VALUE,
        role: ALL_FILTER_VALUE,
      }).map((j) => j.slug),
    ).toEqual(["arch-mage-fp"]);
    expect(
      filterJobsForHub({
        jobs: SAMPLE_JOBS,
        query: "나이트워카",
        branch: ALL_FILTER_VALUE,
        role: ALL_FILTER_VALUE,
      }).map((j) => j.slug),
    ).toEqual(["night-walker"]);
    expect(
      filterJobsForHub({
        jobs: SAMPLE_JOBS,
        query: "아크 메이지 불독",
        branch: ALL_FILTER_VALUE,
        role: ALL_FILTER_VALUE,
      }).map((j) => j.slug),
    ).toEqual(["arch-mage-fp"]);
    expect(
      filterJobsForHub({
        jobs: SAMPLE_JOBS,
        query: "ㄴㅇㅌㅇㅋ",
        branch: ALL_FILTER_VALUE,
        role: ALL_FILTER_VALUE,
      }).map((j) => j.slug),
    ).toEqual(["night-walker"]);
    expect(
      filterJobsForHub({
        jobs: SAMPLE_JOBS,
        query: "ㅎㅇㄹ",
        branch: ALL_FILTER_VALUE,
        role: ALL_FILTER_VALUE,
      }).map((j) => j.slug),
    ).toEqual(["hero"]);
  });

  it("partitions jobs by numeric change, functional/bugfix-only change, and unchanged", () => {
    const partitioned = partitionJobsByPatchChange(SAMPLE_JOBS, PATCH_LATEST);
    expect(partitioned.numericChanged.map((item) => item.job.slug)).toEqual([
      "arch-mage-fp",
      "hero",
    ]);
    expect(partitioned.otherChanged.map((item) => item.job.slug)).toEqual([
      "adele",
    ]);
    expect(partitioned.unchanged.map((job) => job.slug)).toEqual([
      "night-walker",
    ]);

    const whenNull = partitionJobsByPatchChange(SAMPLE_JOBS, null);
    expect(whenNull.numericChanged).toEqual([]);
    expect(whenNull.otherChanged).toEqual([]);
    expect(whenNull.unchanged).toHaveLength(4);
  });

  it("formats numeric diff badges and helper metadata consistently", () => {
    expect(
      formatNumericDiffBadge({ from: "285%", to: "310%", direction: "up" }),
    ).toBe("285% → 310%");
    expect(
      formatNumericDiffBadge({ from: "60초", to: "55초", direction: "down" }),
    ).toBe("60초 → 55초");
    expect(getJobInitials("아크메이지(불,독)")).toBe("아크");
    expect(extractBranchOptions(SAMPLE_JOBS)).toEqual([
      "모험가",
      "레프",
      "시그너스 기사단",
    ]);
    expect(extractRoleOptions(SAMPLE_JOBS)).toEqual(["전사", "마법사", "도적"]);
  });
});

describe("JobsHub and JobDetailView React components", () => {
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

  it("renders JobsHub sections, switches patches, filters jobs, expands common changes, and falls back avatar on error", () => {
    act(() => {
      root.render(createElement(JobsHub, { data: SAMPLE_HUB_DATA }));
    });

    expect(container.textContent).toContain("수치 변경 직업");
    expect(container.textContent).toContain("기능·오류 수정 직업");
    expect(container.textContent).toContain("공통 변경 사항");
    expect(container.textContent).toContain("이번 패치 언급 없는 직업");

    // Verify job card link & count badges & top 3 skill chips + overflow
    const heroCard = container.querySelector(
      'a[href="/jobs/hero"]',
    ) as HTMLAnchorElement | null;
    expect(heroCard).not.toBeNull();
    expect(heroCard?.textContent).toContain("히어로");
    expect(heroCard?.textContent).toContain("모험가 · STR");
    expect(heroCard?.textContent).toContain("수치 2");
    expect(heroCard?.textContent).toContain("기능 1");
    expect(heroCard?.textContent).toContain("마이너 2");
    expect(heroCard?.textContent).toContain("레이징 블로우");
    expect(heroCard?.textContent).toContain("+1");

    // Verify avatar fallback on image error
    const firstAvatar = heroCard?.querySelector("img") as HTMLImageElement | null;
    expect(firstAvatar).not.toBeNull();
    act(() => {
      firstAvatar?.dispatchEvent(new Event("error"));
    });
    expect(
      heroCard?.querySelector('[data-avatar-fallback="true"]')?.textContent,
    ).toBe("히어");

    // Expand common changes accordion & inspect devComment details
    const expandBtn = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.includes("펼쳐 보기"),
    );
    expect(expandBtn).toBeDefined();
    act(() => {
      expandBtn?.click();
    });
    expect(container.textContent).toContain("전 직업 6차 공용 코어 조정");
    expect(container.textContent).toContain("60초 → 55초");
    expect(container.textContent).toContain(
      "사냥 피로도를 완화하기 위한 공통 조정입니다.",
    );

    // Search by alias ("나워")
    const searchInput = container.querySelector(
      'input[type="search"]',
    ) as HTMLInputElement;
    act(() => {
      setInputValue(searchInput, "나워");
    });
    expect(container.querySelector('a[href="/jobs/night-walker"]')).not.toBeNull();
    expect(container.querySelector('a[href="/jobs/hero"]')).toBeNull();

    // Switch patch pill to 1.2.421-test where 나이트워커 has numeric change
    const testPatchPill = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.includes("v1.2.421 테섭"),
    );
    expect(testPatchPill).toBeDefined();
    act(() => {
      testPatchPill?.click();
    });
    expect(container.textContent).toContain("퀸터플 스로우");
  });

  it("renders JobDetailView hero, patch tabs, diff badges, devComment, minorFixes, and cumulative timeline", () => {
    act(() => {
      root.render(createElement(JobDetailView, { data: SAMPLE_DETAIL_DATA }));
    });

    expect(container.querySelector('a[href="/jobs"]')?.textContent).toContain(
      "전체 직업",
    );
    expect(
      container.querySelector(
        `a[href="${HERO.officialUrl}"]`,
      )?.textContent,
    ).toContain("공식 직업 가이드");
    expect(
      container.querySelector(
        `a[href="/?q=${encodeURIComponent(HERO.name)}"]`,
      )?.textContent,
    ).toContain("패치 피드에서 보기");

    // SkillChangeCard details for latest patch
    expect(container.textContent).toContain("레이징 블로우");
    expect(container.textContent).toContain("285% → 310%");
    expect(container.textContent).toContain("120초 → 110초");
    expect(container.textContent).toContain("8명 → 10명");
    expect(container.querySelector('[data-direction="up"]')).not.toBeNull();
    expect(container.querySelector('[data-direction="down"]')).not.toBeNull();
    expect(container.querySelector('[data-direction="change"]')).not.toBeNull();
    expect(container.querySelector("details")?.textContent).toContain(
      "개발자 코멘트",
    );

    // minorFixes section
    expect(container.textContent).toContain("마이너 패치·오류 수정");
    expect(container.textContent).toContain("클라이언트 1.2.422(2) 마이너 패치");

    // Cumulative timeline rows / patch links
    expect(container.textContent).toContain("누적 밸런스 히스토리");
    expect(
      container.querySelector('a[href="/patches/1.2.422-live"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('a[href="/patches/1.2.421-test"]'),
    ).toBeNull();

    // Switch patch tab to 1.2.421-test
    const olderTab = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button[role="tab"]'),
    ).find((btn) => btn.textContent?.includes("v1.2.421"));
    expect(olderTab).toBeDefined();
    act(() => {
      olderTab?.click();
    });
    expect(container.textContent).toContain("인사이징");
    expect(container.textContent).toContain("오류 수정");

    // Verify 72x72 hero avatar falls back to initials on error
    const heroAvatar = container.querySelector(
      'img[width="72"]',
    ) as HTMLImageElement | null;
    expect(heroAvatar).not.toBeNull();
    act(() => {
      heroAvatar?.dispatchEvent(new Event("error"));
    });
    expect(
      container.querySelector('[data-avatar-fallback="true"]')?.textContent,
    ).toBe("히어");
  });

  it("supports arrow-key navigation and labelling for JobDetailView patch tabs", () => {
    act(() => {
      root.render(createElement(JobDetailView, { data: SAMPLE_DETAIL_DATA }));
    });

    const tabs = container.querySelectorAll<HTMLButtonElement>(
      'button[role="tab"]',
    );
    expect(tabs.length).toBeGreaterThan(1);
    const first = tabs[0];
    const second = tabs[1];
    act(() => first.focus());
    act(() => {
      first.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      );
    });

    expect(document.activeElement).toBe(second);
    expect(second.getAttribute("aria-selected")).toBe("true");
    expect(
      container
        .querySelector("#job-patch-panel")
        ?.getAttribute("aria-labelledby"),
    ).toBe(second.id);
  });

  it("renders a clean empty state in JobDetailView when history is empty", () => {
    const emptyData: JobDetailData = {
      job: NIGHT_WALKER,
      history: [],
      minorFixes: [],
    };
    act(() => {
      root.render(createElement(JobDetailView, { data: emptyData }));
    });

    expect(container.textContent).toContain("나이트워커");
    expect(container.textContent).toContain(
      "아직 기록된 밸런스 패치 변경 내역이 없습니다",
    );
    expect(container.textContent).not.toContain("누적 밸런스 히스토리");
    expect(container.textContent).not.toContain("마이너 패치·오류 수정");
  });
});
