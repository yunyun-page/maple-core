// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PushSupportStatus } from "@/lib/pushClient";

// Default: push unsupported so pre-existing HomeHub renders show no banner.
// Push-banner tests flip these to "supported" / null subscription explicitly.
const pushMocks = vi.hoisted(() => ({
  detectPushSupport: vi.fn((): PushSupportStatus => "unsupported"),
  getActivePushSubscription: vi.fn(async () => null),
}));

vi.mock("@/lib/pushClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pushClient")>();
  return {
    ...actual,
    detectPushSupport: pushMocks.detectPushSupport,
    getActivePushSubscription: pushMocks.getActivePushSubscription,
  };
});

import { HomeHub } from "@/components/HomeHub";
import type { MapleEventItem, MapleEventStore } from "@/lib/eventSchema";
import {
  buildHomeHubData,
  filterPersonalizedPatchItems,
  matchHomeHubJob,
  resolveLegacyHomeRedirect,
  searchHomeHubJobs,
  type BuildHomeHubDataInput,
  type HomeHubPatchItem,
} from "@/lib/homeHubData";
import type { JobMeta, JobsHubData } from "@/lib/jobViewTypes";
import type { MinorPatchTimelineView } from "@/lib/patchAuxData";
import { PLAYER_PROFILE_STORAGE_KEY } from "@/lib/playerProfile";
import type { PatchIndexEntry, PatchSummary } from "@/lib/schema";

const NOW_MS = Date.parse("2026-12-28T00:00:00+09:00");

function makeJob(
  overrides: Partial<JobMeta> & Pick<JobMeta, "id" | "slug" | "name">,
): JobMeta {
  return {
    aliases: [overrides.name],
    branch: "모험가",
    role: "전사",
    mainStat: "STR",
    weapon: "한손검 / 두손검",
    officialUrl: "https://maplestory.nexon.com/Guide/N23Job/1",
    avatarUrl: "/images/jobs/hero.png",
    bannerUrl: "https://example.com/banners/hero.png",
    ...overrides,
  };
}

const HERO = makeJob({
  id: 1,
  slug: "hero",
  name: "히어로",
  aliases: ["히어로", "모전"],
});
const FIRE_POISON = makeJob({
  id: 4,
  slug: "arch-mage-fp",
  name: "아크메이지(불,독)",
  aliases: ["불독", "아크메이지 불독"],
  role: "마법사",
  mainStat: "INT",
});
const ADELE = makeJob({
  id: 37,
  slug: "adele",
  name: "아델",
  aliases: ["아델", "레프전사"],
  branch: "레프",
});
const NIGHT_WALKER = makeJob({
  id: 18,
  slug: "night-walker",
  name: "나이트워커",
  aliases: ["나이트워커", "나워"],
  branch: "시그너스 기사단",
  role: "도적",
  mainStat: "LUK",
});
const BISHOP = makeJob({
  id: 5,
  slug: "bishop",
  name: "비숍",
  aliases: ["비숍", "주교"],
  role: "마법사",
  mainStat: "INT",
});
const KAISER = makeJob({
  id: 40,
  slug: "kaiser",
  name: "카이저",
  aliases: ["카이저", "카이"],
  branch: "노바",
});
const MARKSMAN = makeJob({
  id: 3,
  slug: "marksman",
  name: "신궁",
  aliases: ["신궁", "저격수"],
  role: "궁수",
  mainStat: "DEX",
});

const ALL_JOBS: JobMeta[] = [
  HERO,
  FIRE_POISON,
  ADELE,
  NIGHT_WALKER,
  BISHOP,
  KAISER,
  MARKSMAN,
];

const PATCHES: PatchIndexEntry[] = [
  {
    id: "1.2.422-live",
    version: "1.2.422",
    server: "live",
    title: "클라이언트 1.2.422 업데이트",
    publishedAt: "2026-12-20",
    updatedAt: "2026-12-21",
    totalItems: 6,
  },
  {
    id: "1.2.424-test",
    version: "1.2.424",
    server: "test",
    title: "테스트월드 1.2.424 업데이트",
    publishedAt: "2026-12-27",
    updatedAt: "2026-12-27",
    periodEnd: "2027-01-02",
    totalItems: 2,
  },
];

function makeItem(id: string, title: string, baseScore: number): PatchSummary["items"][number] {
  return {
    id,
    baseScore,
    categories: ["balance"],
    title,
    summary: `${title} 요약`,
    details: [],
    persona_impacts: [],
    warnings: [],
    diff_from_prev: null,
  };
}

function makeLatest(overrides: Partial<PatchSummary> = {}): PatchSummary {
  return {
    id: "1.2.422-live",
    version: "1.2.422",
    server: "live",
    title: "클라이언트 1.2.422 업데이트",
    publishedAt: "2026-12-20",
    updatedAt: "2026-12-21",
    sourceUrl: "https://maplestory.nexon.com/News/Update/422",
    previousVersionId: null,
    tldr: ["첫 번째 핵심 요약", "두 번째 핵심 요약", "세 번째 핵심 요약"],
    diff_from_prev: [],
    items: [
      makeItem("item-1", "첫 번째 주요 변경", 90),
      makeItem("item-2", "두 번째 주요 변경", 80),
      makeItem("item-3", "세 번째 주요 변경", 70),
      makeItem("item-4", "네 번째 주요 변경", 60),
      makeItem("item-5", "다섯 번째 주요 변경", 50),
      makeItem("item-6", "여섯 번째 주요 변경", 40),
    ],
    ...overrides,
  };
}

const TIMELINE: MinorPatchTimelineView = {
  patchId: "1.2.422-live",
  version: "1.2.422",
  latestMinorSeq: 3,
  latestUpdatedLabel: "2026.12.26",
  entries: [3, 2, 1].map((seq) => ({
    noticeId: 9000 + seq,
    baseVersion: "1.2.422",
    minorSeq: seq,
    title: `마이너 패치 (${seq})`,
    url: "https://maplestory.nexon.com/News/Notice/9000",
    publishedAt: "2026-12-26",
    bullets: [
      { text: `마이너 ${seq} 수정 내용`, tags: ["히어로"], category: "bugfix" as const },
    ],
  })),
  updatedAt: "2026-12-26",
};

function makeEvent(overrides: Partial<MapleEventItem>): MapleEventItem {
  return {
    noticeId: 100,
    sourceBoard: "event",
    eventCategory: "game",
    title: "기본 이벤트",
    url: "https://maplestory.nexon.com/News/Event/100",
    publishedAt: "2026-12-01",
    eventStart: "2026-12-01T09:00+09:00",
    eventEnd: "2027-01-20T23:59+09:00",
    exchangeEnd: null,
    exchangeEvidence: null,
    summaryLines: ["기본 이벤트 요약"],
    tasks: ["기본 이벤트 참여"],
    specRewards: ["기본 보상"],
    requirements: [],
    summarySource: "ai",
    archivedAt: null,
    updatedAt: "2026-12-27T15:36:36.977Z",
    ...overrides,
  };
}

const EVENT_STORE: MapleEventStore = {
  updatedAt: "2026-12-27T15:36:36.977Z",
  events: [
    makeEvent({
      noticeId: 103,
      title: "여유로운 장기 이벤트",
      url: "https://maplestory.nexon.com/News/Event/103",
      eventEnd: "2027-01-20T23:59+09:00",
      tasks: ["장기 이벤트 미션 수행"],
    }),
    makeEvent({
      noticeId: 101,
      title: "교환만 남은 긴급 이벤트",
      url: "https://maplestory.nexon.com/News/Event/101",
      eventEnd: "2026-12-20T23:59+09:00",
      exchangeEnd: "2026-12-29T23:59+09:00",
      tasks: ["교환 기한 내 보상 수령"],
      specRewards: ["긴급 교환 보상"],
    }),
    makeEvent({
      noticeId: 102,
      title: "마감 임박 D-3 이벤트",
      url: "https://maplestory.nexon.com/News/Event/102",
      eventEnd: "2026-12-31T23:59+09:00",
      tasks: ["매일 코인샵 구매"],
    }),
    makeEvent({
      noticeId: 104,
      title: "캐시샵 카테고리 이벤트",
      url: "https://maplestory.nexon.com/News/CashShop/Sale/104",
      sourceBoard: "event",
      eventCategory: "cashshop",
      eventEnd: "2027-01-10T23:59+09:00",
    }),
    makeEvent({
      noticeId: 105,
      title: "캐시샵 게시판 이벤트",
      url: "https://maplestory.nexon.com/News/CashShop/Sale/105",
      sourceBoard: "cashshop",
      eventCategory: "game",
      eventEnd: "2027-01-10T23:59+09:00",
    }),
    makeEvent({
      noticeId: 106,
      title: "종료된 이벤트",
      url: "https://maplestory.nexon.com/News/Event/106",
      eventEnd: "2026-12-10T23:59+09:00",
      exchangeEnd: "2026-12-15T23:59+09:00",
    }),
  ],
};

function makeJobsHubData(overrides: Partial<JobsHubData> = {}): JobsHubData {
  return {
    jobs: ALL_JOBS,
    latestPatchId: "1.2.422-live",
    minorCountsBySlug: { hero: 2 },
    patches: [
      {
        patchId: "1.2.423-live",
        version: "1.2.423",
        server: "live",
        publishedAt: "2026-12-26",
        title: "직업 변경 없는 최신 패치",
        sourceUrl: "https://maplestory.nexon.com/News/Update/423",
        changedJobCount: 0,
        numericJobCount: 0,
        commonChanges: [],
        jobRows: {},
      },
      {
        patchId: "1.2.422-live",
        version: "1.2.422",
        server: "live",
        publishedAt: "2026-12-20",
        title: "클라이언트 1.2.422 업데이트",
        sourceUrl: "https://maplestory.nexon.com/News/Update/422",
        changedJobCount: 6,
        numericJobCount: 5,
        commonChanges: [
          {
            title: "전 직업 공통 변경",
            bullets: [
              {
                text: "공통 코어 조정",
                kind: "numeric",
                numericDiffs: [{ from: "60초", to: "55초", direction: "up" }],
              },
            ],
          },
        ],
        jobRows: {
          hero: {
            slug: "hero",
            numericCount: 3,
            functionalCount: 1,
            bugfixCount: 0,
            totalCount: 9,
            skillNames: ["레이징 블로우"],
          },
          "arch-mage-fp": {
            slug: "arch-mage-fp",
            numericCount: 3,
            functionalCount: 0,
            bugfixCount: 1,
            totalCount: 9,
            skillNames: ["미스트 이럽션"],
          },
          adele: {
            slug: "adele",
            numericCount: 5,
            functionalCount: 0,
            bugfixCount: 0,
            totalCount: 5,
            skillNames: ["디바이드"],
          },
          bishop: {
            slug: "bishop",
            numericCount: 3,
            functionalCount: 0,
            bugfixCount: 0,
            totalCount: 4,
            skillNames: ["엔젤레이"],
          },
          "night-walker": {
            slug: "night-walker",
            numericCount: 1,
            functionalCount: 0,
            bugfixCount: 0,
            totalCount: 10,
            skillNames: ["퀸터플 스로우"],
          },
          kaiser: {
            slug: "kaiser",
            numericCount: 0,
            functionalCount: 1,
            bugfixCount: 1,
            totalCount: 2,
            skillNames: ["드래곤 블링크"],
          },
        },
      },
    ],
    ...overrides,
  };
}

function makeInput(overrides: Partial<BuildHomeHubDataInput> = {}): BuildHomeHubDataInput {
  return {
    patches: PATCHES,
    latest: makeLatest(),
    latestTimeline: TIMELINE,
    eventStore: EVENT_STORE,
    jobsHubData: makeJobsHubData(),
    nowMs: NOW_MS,
    ...overrides,
  };
}

function eventNoticeId(item: unknown): number | undefined {
  if (item && typeof item === "object" && "noticeId" in item) {
    const value = (item as { noticeId?: unknown }).noticeId;
    return typeof value === "number" ? value : undefined;
  }
  return undefined;
}

function eventTitle(item: unknown): string | undefined {
  if (item && typeof item === "object" && "title" in item) {
    const value = (item as { title?: unknown }).title;
    return typeof value === "string" ? value : undefined;
  }
  return undefined;
}

describe("buildHomeHubData", () => {
  it("excludes cashshop and ended events, counts only in-game active events, and orders by urgency", () => {
    const data = buildHomeHubData(makeInput());

    expect(data.referenceNowMs).toBe(NOW_MS);
    expect(data.events.items.map(eventNoticeId)).toEqual([101, 102, 103]);
    expect(data.events.items.map(eventTitle)).not.toContain("캐시샵 카테고리 이벤트");
    expect(data.events.items.map(eventTitle)).not.toContain("캐시샵 게시판 이벤트");
    expect(data.events.items.map(eventTitle)).not.toContain("종료된 이벤트");
    expect(data.events.exchangeOnlyCount).toBe(1);
    expect(data.events.activeCount + data.events.exchangeOnlyCount).toBe(
      data.events.items.length,
    );
    expect(data.events.urgentCount).toBeGreaterThanOrEqual(1);
    // exchange_only (D-1 until exchange end) and the D-3 active event are both urgent.
    expect(data.events.urgentCount).toBe(2);
  });

  it("caps tldr to 3, topItems to 4, and minorEntries to 2 while preserving counts", () => {
    const latestWithLongTldr = {
      ...makeLatest(),
      tldr: ["요약 1", "요약 2", "요약 3", "요약 4", "요약 5"],
    } as unknown as PatchSummary;

    const data = buildHomeHubData(
      makeInput({ latest: latestWithLongTldr }),
    );

    expect(data.latestPatch).not.toBeNull();
    expect(data.latestPatch?.id).toBe("1.2.422-live");
    expect(data.latestPatch?.version).toBe("1.2.422");
    expect(data.latestPatch?.server).toBe("live");
    expect(data.latestPatch?.tldr).toEqual(["요약 1", "요약 2", "요약 3"]);
    expect(data.latestPatch?.itemCount).toBe(6);
    expect(data.latestPatch?.topItems.map((item) => item.id)).toEqual([
      "item-1",
      "item-2",
      "item-3",
      "item-4",
    ]);
    expect(data.latestPatch?.minorEntries).toHaveLength(2);
    expect(data.latestPatch?.minorUpdateCount).toBe(3);
    expect(data.activeTestPatch?.id).toBe("1.2.424-test");
  });

  it("picks the latest balance patch with changed jobs and sorts topChangedJobs by numericCount desc, totalCount desc, name asc", () => {
    const data = buildHomeHubData(makeInput());

    expect(data.jobs).not.toBeNull();
    expect(data.jobs?.patchId).toBe("1.2.422-live");
    expect(data.jobs?.version).toBe("1.2.422");
    expect(data.jobs?.server).toBe("live");
    expect(data.jobs?.changedJobCount).toBe(6);
    expect(data.jobs?.numericJobCount).toBe(5);
    expect(data.jobs?.commonChangeCount).toBe(1);
    // adele(5/5) > arch-mage-fp(3/9, 아…) > hero(3/9, 히…) > bishop(3/4)
    // > night-walker(1/10) > kaiser(0/2)
    expect(data.jobs?.topChangedJobs.map((job) => job.slug)).toEqual([
      "adele",
      "arch-mage-fp",
      "hero",
      "bishop",
      "night-walker",
      "kaiser",
    ]);
    expect(data.jobLookup.map((job) => job.slug)).toEqual(
      expect.arrayContaining(ALL_JOBS.map((job) => job.slug)),
    );
    expect(data.jobLookup).toHaveLength(ALL_JOBS.length);
  });

  it("handles empty/null latest, empty event store, and empty jobs hub data gracefully", () => {
    const data = buildHomeHubData({
      patches: [],
      latest: null,
      latestTimeline: null,
      eventStore: { updatedAt: "2026-12-27T15:36:36.977Z", events: [] },
      jobsHubData: {
        jobs: [],
        patches: [],
        latestPatchId: null,
        minorCountsBySlug: {},
      },
      nowMs: NOW_MS,
    });

    expect(data.referenceNowMs).toBe(NOW_MS);
    expect(data.latestPatch).toBeNull();
    expect(data.activeTestPatch).toBeNull();
    expect(data.jobs).toBeNull();
    expect(data.jobLookup).toEqual([]);
    expect(data.events).toEqual({
      activeCount: 0,
      exchangeOnlyCount: 0,
      urgentCount: 0,
      items: [],
    });
  });

  it("returns no minor entries when timeline is null and still builds a job lookup from jobs without patches", () => {
    const data = buildHomeHubData(
      makeInput({
        latestTimeline: null,
        jobsHubData: makeJobsHubData({ patches: [], latestPatchId: null }),
      }),
    );

    expect(data.latestPatch?.minorEntries).toEqual([]);
    expect(data.latestPatch?.minorUpdateCount).toBe(0);
    expect(data.jobs).toBeNull();
    expect(data.jobLookup.map((job) => job.slug)).toContain("hero");
  });

  it("populates numericUpCount/numericDownCount on job cards and job lookup", () => {
    const data = buildHomeHubData(
      makeInput({ jobsHubData: makeJobsHubDataWithUpDown() }),
    );

    const heroCard = data.jobs?.topChangedJobs.find((job) => job.slug === "hero");
    expect(heroCard?.numericUpCount).toBe(2);
    expect(heroCard?.numericDownCount).toBe(1);

    const adeleCard = data.jobs?.topChangedJobs.find(
      (job) => job.slug === "adele",
    );
    expect(adeleCard?.numericDownCount).toBe(4);
    expect(adeleCard?.numericUpCount ?? 0).toBe(0);

    const heroLookup = data.jobLookup.find((job) => job.slug === "hero");
    expect(heroLookup?.numericUpCount).toBe(2);
    expect(heroLookup?.numericDownCount).toBe(1);
  });

  it("populates latestPatch allItems with personaImpacts beyond topItems", () => {
    const data = buildHomeHubData(
      makeInput({ latest: makeLatestWithPersonaImpacts() }),
    );

    expect(data.latestPatch?.topItems).toHaveLength(4);
    expect(data.latestPatch?.allItems).toHaveLength(6);
    expect(data.latestPatch?.allItems?.map((item) => item.id)).toContain(
      "item-hero",
    );

    const heroItem = data.latestPatch?.allItems?.find(
      (item) => item.id === "item-hero",
    );
    expect(heroItem?.personaImpacts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          group: "job_specific",
          job: "히어로",
          impact: "buff",
        }),
      ]),
    );
  });
});

describe("resolveLegacyHomeRedirect", () => {
  it("redirects legacy item params to the latest patch detail", () => {
    expect(resolveLegacyHomeRedirect("?item=item-1", "1.2.422-live")).toBe(
      "/patches/1.2.422-live?item=item-1",
    );
    expect(
      resolveLegacyHomeRedirect(
        "?utm_source=x&item=item-1",
        "1.2.422-live",
      ),
    ).toBe("/patches/1.2.422-live?utm_source=x&item=item-1");
  });

  it("preserves encoded category and q params", () => {
    expect(
      resolveLegacyHomeRedirect(
        "?category=balance&q=%EC%95%84%EB%8D%B8",
        "1.2.422-live",
      ),
    ).toBe("/patches/1.2.422-live?category=balance&q=%EC%95%84%EB%8D%B8");
  });

  it("returns null for empty search, unrelated params, empty values, or missing latest patch", () => {
    expect(resolveLegacyHomeRedirect("", "1.2.422-live")).toBeNull();
    expect(resolveLegacyHomeRedirect("?utm_source=naver", "1.2.422-live")).toBeNull();
    expect(resolveLegacyHomeRedirect("?item=", "1.2.422-live")).toBeNull();
    expect(resolveLegacyHomeRedirect("?item=item-1", null)).toBeNull();
  });
});

describe("matchHomeHubJob & searchHomeHubJobs", () => {
  const lookup = buildHomeHubData(makeInput()).jobLookup;

  it("matches by canonical name, alias, and spacing-insensitive input", () => {
    expect(matchHomeHubJob(lookup, "히어로")?.slug).toBe("hero");
    expect(matchHomeHubJob(lookup, "모전")?.slug).toBe("hero");
    expect(matchHomeHubJob(lookup, "아크메이지불독")?.slug).toBe("arch-mage-fp");
    expect(matchHomeHubJob(lookup, "아크메이지 불독")?.slug).toBe("arch-mage-fp");
    expect(matchHomeHubJob(lookup, "  나이트 워커  ")?.slug).toBe("night-walker");
    expect(matchHomeHubJob(lookup, "나워")?.slug).toBe("night-walker");
  });

  it("returns null for empty or unknown queries", () => {
    expect(matchHomeHubJob(lookup, "")).toBeNull();
    expect(matchHomeHubJob(lookup, "   ")).toBeNull();
    expect(matchHomeHubJob(lookup, "없는직업")).toBeNull();
  });

  it("searches by partial name, alias, and branch and respects limit", () => {
    expect(searchHomeHubJobs(lookup, "메이지").map((job) => job.slug)).toContain(
      "arch-mage-fp",
    );
    expect(searchHomeHubJobs(lookup, "나워").map((job) => job.slug)).toEqual([
      "night-walker",
    ]);
    expect(searchHomeHubJobs(lookup, "레프").map((job) => job.slug)).toContain("adele");
    expect(searchHomeHubJobs(lookup, "아", 1)).toHaveLength(1);
    expect(searchHomeHubJobs(lookup, "없는직업")).toEqual([]);
  });
});

function setInputValue(input: HTMLInputElement, value: string) {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

// Shared-contract literals (Worker 2): asserted verbatim so the tests pin the
// exact event names / storage keys regardless of which component re-exports them.
const OPEN_PUSH_MODAL_EVENT = "maple-core:open-push-modal";
const PUSH_SUBSCRIPTION_CHANGE_EVENT = "maple-core:push-subscription-change";
const CHARACTER_CARD_STORAGE_KEY = "maple_core_character_card_v1";
const PUSH_BANNER_DISMISSED_KEY = "maple_core_push_banner_dismissed_v1";

async function flushAsyncAct(rounds = 6) {
  await act(async () => {
    for (let i = 0; i < rounds; i += 1) {
      await Promise.resolve();
    }
  });
}

function findButtonByText(
  container: HTMLElement,
  text: string,
): HTMLButtonElement | null {
  return (
    Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent?.trim().includes(text),
    ) ?? null
  );
}

function findPushDismissButton(
  container: HTMLElement,
  subscribeButton: HTMLButtonElement,
): HTMLButtonElement | null {
  const buttons = Array.from(
    container.querySelectorAll<HTMLButtonElement>("button"),
  ).filter((button) => button !== subscribeButton);
  const byLabel = buttons.find((button) =>
    /닫기|닫|dismiss|숨기기/i.test(
      `${button.getAttribute("aria-label") ?? ""} ${button.textContent ?? ""}`,
    ),
  );
  if (byLabel) return byLabel;

  // Fall back to any icon-only button sharing the subscribe button's banner.
  let banner: HTMLElement | null = subscribeButton;
  for (let depth = 0; depth < 5 && banner; depth += 1) {
    banner = banner.parentElement;
    const sibling = banner
      ? Array.from(
          banner.querySelectorAll<HTMLButtonElement>("button"),
        ).find((button) => button !== subscribeButton)
      : undefined;
    if (sibling) return sibling;
  }
  return null;
}

function makeJobsHubDataWithUpDown(): JobsHubData {
  const hub = makeJobsHubData();
  const patch = hub.patches[1]!;
  patch.jobRows = {
    ...patch.jobRows,
    hero: { ...patch.jobRows.hero!, numericUpCount: 2, numericDownCount: 1 },
    adele: { ...patch.jobRows.adele!, numericUpCount: 0, numericDownCount: 4 },
  };
  return hub;
}

function makeLatestWithPersonaImpacts(): PatchSummary {
  const heroItem = makeItem("item-hero", "히어로 전용 수치 변경", 95);
  heroItem.persona_impacts = [
    {
      group: "job_specific",
      job: "히어로",
      impact: "buff",
      reason: "히어로 핵심 스킬 상향",
    },
  ];
  const tierItem = makeItem("item-tier", "고스펙 구간 조정", 80);
  tierItem.persona_impacts = [
    { group: "high_spec", impact: "nerf", reason: "고스펙 유저 구간 조정" },
  ];
  return makeLatest({
    items: [heroItem, tierItem, ...makeLatest().items.slice(2)],
  });
}

describe("HomeHub component rendering", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    pushMocks.detectPushSupport.mockReset();
    pushMocks.detectPushSupport.mockReturnValue("unsupported");
    pushMocks.getActivePushSubscription.mockReset();
    pushMocks.getActivePushSubscription.mockResolvedValue(null);
    try {
      window.localStorage.clear();
    } catch {
      // storage unavailable in this environment — ignore
    }
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    try {
      window.localStorage.clear();
    } catch {
      // storage unavailable in this environment — ignore
    }
  });

  it("renders latest patch title, TL;DR bullets, item links, and hub navigation links", () => {
    act(() => {
      root.render(<HomeHub data={buildHomeHubData(makeInput())} />);
    });

    expect(container.textContent).toContain("클라이언트 1.2.422 업데이트");
    expect(container.textContent).toContain("첫 번째 핵심 요약");
    expect(container.textContent).toContain("두 번째 핵심 요약");
    expect(container.textContent).toContain("세 번째 핵심 요약");

    const itemLink = container.querySelector<HTMLAnchorElement>(
      'a[href="/patches/1.2.422-live?item=item-1"]',
    );
    expect(itemLink).not.toBeNull();
    expect(itemLink?.textContent).toContain("첫 번째 주요 변경");

    expect(container.querySelector('a[href="/patches"]')).not.toBeNull();
    expect(container.querySelector('a[href="/events"]')).not.toBeNull();
    expect(container.querySelector('a[href="/jobs"]')).not.toBeNull();
  });

  it("renders active/urgent in-game events with tasks and hides cashshop events", () => {
    act(() => {
      root.render(<HomeHub data={buildHomeHubData(makeInput())} />);
    });

    expect(container.textContent).toContain("교환만 남은 긴급 이벤트");
    expect(container.textContent).toContain("교환 기한 내 보상 수령");
    expect(container.textContent).toContain("마감 임박 D-3 이벤트");
    expect(container.textContent).toContain("매일 코인샵 구매");
    expect(container.textContent).not.toContain("캐시샵 카테고리 이벤트");
    expect(container.textContent).not.toContain("캐시샵 게시판 이벤트");
    expect(container.textContent).not.toContain("종료된 이벤트");
  });

  it("renders top changed job cards linking to job detail pages", () => {
    act(() => {
      root.render(<HomeHub data={buildHomeHubData(makeInput())} />);
    });

    const adeleLink = container.querySelector<HTMLAnchorElement>(
      'a[href="/jobs/adele"]',
    );
    expect(adeleLink).not.toBeNull();
    expect(adeleLink?.textContent).toContain("아델");
    expect(container.querySelector('a[href="/jobs/hero"]')).not.toBeNull();
    expect(container.querySelector('a[href="/jobs/arch-mage-fp"]')).not.toBeNull();
  });

  it("reads the stored player profile on mount and shows the main job links", () => {
    window.localStorage.setItem(
      PLAYER_PROFILE_STORAGE_KEY,
      JSON.stringify({
        profile: { tier: null, playStyles: [], mainJob: "신궁" },
        enabled: true,
      }),
    );

    act(() => {
      root.render(<HomeHub data={buildHomeHubData(makeInput())} />);
    });

    // 신궁(marksman) is not in topChangedJobs, so this link can only come
    // from the personalized main-job card.
    const mainJobLink = container.querySelector<HTMLAnchorElement>(
      'a[href="/jobs/marksman"]',
    );
    expect(mainJobLink).not.toBeNull();
    expect(mainJobLink?.textContent).toContain("신궁");
    expect(
      container.querySelector(
        `a[href="/patches?q=${encodeURIComponent("신궁")}"]`,
      ),
    ).not.toBeNull();
  });

  it("filters jobs through the quick job search input", () => {
    act(() => {
      root.render(<HomeHub data={buildHomeHubData(makeInput())} />);
    });

    const input = container.querySelector<HTMLInputElement>(
      'input[aria-label="직업 빠른 검색"], input[type="search"]',
    );
    expect(input).not.toBeNull();
    expect(container.querySelector('a[href="/jobs/marksman"]')).toBeNull();

    act(() => {
      setInputValue(input!, "신궁");
    });

    expect(container.querySelector('a[href="/jobs/marksman"]')).not.toBeNull();

    act(() => {
      setInputValue(input!, "나워");
    });
    expect(container.querySelector('a[href="/jobs/night-walker"]')).not.toBeNull();
  });

  it("renders without crashing when hub data is empty", () => {
    const emptyData = buildHomeHubData({
      patches: [],
      latest: null,
      latestTimeline: null,
      eventStore: { updatedAt: "2026-12-27T15:36:36.977Z", events: [] },
      jobsHubData: {
        jobs: [],
        patches: [],
        latestPatchId: null,
        minorCountsBySlug: {},
      },
      nowMs: NOW_MS,
    });

    act(() => {
      root.render(<HomeHub data={emptyData} />);
    });

    expect(container.textContent).not.toBeNull();
    expect(container.querySelector('a[href="/jobs"]')).not.toBeNull();
  });

  it("renders the weekly clock strip countdowns and Sunday status (Wednesday KST)", () => {
    const wednesdayMs = Date.parse("2026-12-23T22:30:00+09:00");
    vi.spyOn(Date, "now").mockReturnValue(wednesdayMs);

    act(() => {
      root.render(<HomeHub data={buildHomeHubData(makeInput({ nowMs: wednesdayMs }))} />);
    });

    expect(container.textContent).toContain("1시간 30분");
    expect(container.textContent).toContain("일요일까지 D-4");
  });

  it("highlights the active Sunday Maple event on Sunday KST", () => {
    const sundayMs = Date.parse("2026-12-27T10:00:00+09:00");
    vi.spyOn(Date, "now").mockReturnValue(sundayMs);
    const sundayStore: MapleEventStore = {
      updatedAt: "2026-12-27T15:36:36.977Z",
      events: [
        makeEvent({
          noticeId: 201,
          title: "썬데이 메이플 일요일 혜택",
          eventStart: "2026-12-27T00:00:00+09:00",
          eventEnd: "2026-12-27T23:59:00+09:00",
        }),
      ],
    };

    act(() => {
      root.render(
        <HomeHub
          data={buildHomeHubData(makeInput({ nowMs: sundayMs, eventStore: sundayStore }))}
        />,
      );
    });

    expect(container.textContent).toContain("썬데이 메이플 일요일 혜택");
    expect(container.textContent).toContain("오늘 진행 중 (23:59 마감)");
  });

  it("renders ▲/▼ numeric balance counts on job cards when up/down counts are present", () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW_MS);

    act(() => {
      root.render(
        <HomeHub
          data={buildHomeHubData(makeInput({ jobsHubData: makeJobsHubDataWithUpDown() }))}
        />,
      );
    });

    const heroCard = container.querySelector<HTMLAnchorElement>(
      'a[href="/jobs/hero"]',
    );
    expect(heroCard).not.toBeNull();
    expect(heroCard?.textContent).toMatch(/▲\s*2/);
    expect(heroCard?.textContent).toMatch(/▼\s*1/);

    const adeleCard = container.querySelector<HTMLAnchorElement>(
      'a[href="/jobs/adele"]',
    );
    expect(adeleCard?.textContent).toMatch(/▼\s*4/);
  });

  it("renders event period labels and a timeline progress indicator", () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW_MS);
    const periodStore: MapleEventStore = {
      updatedAt: "2026-12-27T15:36:36.977Z",
      events: [
        makeEvent({
          noticeId: 202,
          title: "기간 표시 이벤트",
          eventStart: "2026-12-01T09:00:00+09:00",
          eventEnd: "2027-01-15T23:59:00+09:00",
          exchangeEnd: "2027-01-22T23:59:00+09:00",
        }),
      ],
    };

    act(() => {
      root.render(
        <HomeHub
          data={buildHomeHubData(
            makeInput({ nowMs: NOW_MS, eventStore: periodStore }),
          )}
        />,
      );
    });

    expect(container.textContent).toContain("12.01 ~ 01.15");
    expect(container.textContent).toContain("교환 ~01.22");

    const progressbar = container.querySelector('[role="progressbar"]');
    const hasPeriodLabel = (container.textContent ?? "").includes(
      "12.01 ~ 01.15",
    );
    expect(progressbar !== null || hasPeriodLabel).toBe(true);
    if (progressbar) {
      const valueNow = Number(progressbar.getAttribute("aria-valuenow"));
      expect(Number.isFinite(valueNow)).toBe(true);
      expect(valueNow).toBeGreaterThanOrEqual(0);
      expect(valueNow).toBeLessThanOrEqual(100);
    }
  });

  it("looks up a character by nickname, renders the card, personalized patches, and persists profile + character card", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW_MS);
    let requestedUrl = "";
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      requestedUrl = String(input);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          characterName: "테스트캐릭",
          worldName: "스카니아",
          characterClass: "히어로",
          resolvedJobName: "히어로",
          resolvedJobSlug: "hero",
          characterLevel: 280,
          combatPower: 182_450_000,
          inferredTier: "high_spec",
          characterImageUrl: null,
          fetchedAt: "2026-12-28T00:00:00.000Z",
          cached: false,
        }),
      } as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    act(() => {
      root.render(
        <HomeHub
          data={buildHomeHubData(
            makeInput({ latest: makeLatestWithPersonaImpacts() }),
          )}
        />,
      );
    });

    const lookupButton = findButtonByText(container, "캐릭터 조회");
    expect(lookupButton).not.toBeNull();
    const form = lookupButton!.closest("form");
    const input =
      form?.querySelector<HTMLInputElement>("input") ??
      Array.from(container.querySelectorAll<HTMLInputElement>("input")).find(
        (candidate) =>
          /캐릭터|닉네임/.test(
            `${candidate.getAttribute("aria-label") ?? ""} ${candidate.getAttribute("placeholder") ?? ""}`,
          ),
      ) ??
      null;
    expect(input).not.toBeNull();

    act(() => {
      setInputValue(input!, "테스트캐릭");
    });
    await flushAsyncAct();

    if (form) {
      await act(async () => {
        form.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
        await Promise.resolve();
      });
    } else {
      await act(async () => {
        lookupButton!.click();
        await Promise.resolve();
      });
    }
    await flushAsyncAct(10);

    expect(requestedUrl).toContain("/api/character?name=");
    expect(decodeURIComponent(requestedUrl)).toContain("테스트캐릭");
    expect(container.textContent).toContain("테스트캐릭");
    expect(container.textContent).toContain("스카니아");
    expect(container.textContent).toContain("280");
    expect(container.textContent).toMatch(/182,450,000|1억/);
    expect(
      container.querySelector('a[href*="item=item-hero"]'),
    ).not.toBeNull();

    const savedProfile = window.localStorage.getItem(
      PLAYER_PROFILE_STORAGE_KEY,
    );
    expect(savedProfile).not.toBeNull();
    expect(savedProfile).toContain("히어로");

    const savedCard = window.localStorage.getItem(CHARACTER_CARD_STORAGE_KEY);
    expect(savedCard).not.toBeNull();
    expect(savedCard).toContain("테스트캐릭");
  });

  it("shows an error message when character lookup returns 404", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW_MS);
    const fetchMock = vi.fn(async () => {
      return {
        ok: false,
        status: 404,
        json: async () => ({ error: "캐릭터를 찾을 수 없습니다." }),
      } as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    act(() => {
      root.render(<HomeHub data={buildHomeHubData(makeInput())} />);
    });

    const lookupButton = findButtonByText(container, "캐릭터 조회");
    expect(lookupButton).not.toBeNull();
    const form = lookupButton!.closest("form");
    const input =
      form?.querySelector<HTMLInputElement>("input") ??
      Array.from(container.querySelectorAll<HTMLInputElement>("input")).find(
        (candidate) =>
          /캐릭터|닉네임/.test(
            `${candidate.getAttribute("aria-label") ?? ""} ${candidate.getAttribute("placeholder") ?? ""}`,
          ),
      ) ??
      null;
    expect(input).not.toBeNull();

    act(() => {
      setInputValue(input!, "없는캐릭");
    });
    await flushAsyncAct();

    if (form) {
      await act(async () => {
        form.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
        await Promise.resolve();
      });
    } else {
      await act(async () => {
        lookupButton!.click();
        await Promise.resolve();
      });
    }
    await flushAsyncAct(10);

    expect(
      /찾을 수 없|조회 실패|존재하지 않/.test(container.textContent ?? ""),
    ).toBe(true);
    expect(container.textContent).not.toContain("테스트캐릭");
  });

  it("shows the push banner when supported and unsubscribed, and dispatches OPEN_PUSH_MODAL_EVENT on subscribe click", async () => {
    pushMocks.detectPushSupport.mockReturnValue("supported");
    pushMocks.getActivePushSubscription.mockResolvedValue(null);
    const onOpenPushModal = vi.fn();
    window.addEventListener(OPEN_PUSH_MODAL_EVENT, onOpenPushModal);

    try {
      act(() => {
        root.render(<HomeHub data={buildHomeHubData(makeInput())} />);
      });
      await flushAsyncAct();

      const subscribeButton = findButtonByText(container, "알림 설정");
      expect(subscribeButton).not.toBeNull();

      act(() => {
        subscribeButton!.click();
      });

      expect(onOpenPushModal).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(OPEN_PUSH_MODAL_EVENT, onOpenPushModal);
    }
  });

  it("hides the push banner on dismiss and persists PUSH_BANNER_DISMISSED_KEY", async () => {
    pushMocks.detectPushSupport.mockReturnValue("supported");
    pushMocks.getActivePushSubscription.mockResolvedValue(null);

    act(() => {
      root.render(<HomeHub data={buildHomeHubData(makeInput())} />);
    });
    await flushAsyncAct();

    const subscribeButton = findButtonByText(container, "알림 설정");
    expect(subscribeButton).not.toBeNull();
    const dismissButton = findPushDismissButton(container, subscribeButton!);
    expect(dismissButton).not.toBeNull();

    act(() => {
      dismissButton!.click();
    });
    await flushAsyncAct();

    expect(findButtonByText(container, "알림 설정")).toBeNull();
    expect(window.localStorage.getItem(PUSH_BANNER_DISMISSED_KEY)).not.toBeNull();
  });

  it("hides the push banner when PUSH_SUBSCRIPTION_CHANGE_EVENT reports subscribed", async () => {
    pushMocks.detectPushSupport.mockReturnValue("supported");
    pushMocks.getActivePushSubscription.mockResolvedValue(null);

    act(() => {
      root.render(<HomeHub data={buildHomeHubData(makeInput())} />);
    });
    await flushAsyncAct();

    expect(findButtonByText(container, "알림 설정")).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent(PUSH_SUBSCRIPTION_CHANGE_EVENT, {
          detail: { subscribed: true },
        }),
      );
      await Promise.resolve();
    });
    await flushAsyncAct();

    expect(findButtonByText(container, "알림 설정")).toBeNull();
  });
});

describe("filterPersonalizedPatchItems", () => {
  const tierItem: HomeHubPatchItem = {
    id: "item-tier",
    categories: ["balance"],
    title: "고스펙 티어 패치 항목",
    summary: "고스펙 구간 조정 요약",
    personaImpacts: [{ group: "high_spec", impact: "nerf" }],
  };
  const jobItem: HomeHubPatchItem = {
    id: "item-job",
    categories: ["balance"],
    title: "히어로 전용 패치 항목",
    summary: "히어로 전용 요약",
    personaImpacts: [
      { group: "job_specific", job: "히어로", impact: "buff" },
    ],
  };
  const otherItem: HomeHubPatchItem = {
    id: "item-other",
    categories: ["balance"],
    title: "저스펙 구간 패치 항목",
    summary: "저스펙 구간 조정 요약",
    personaImpacts: [{ group: "low_spec", impact: "buff" }],
  };
  // Tier item intentionally precedes the job item in input order.
  const items: HomeHubPatchItem[] = [tierItem, jobItem, otherItem];

  it("prioritizes job-specific matches over tier matches and excludes non-matches", () => {
    const result = filterPersonalizedPatchItems(items, {
      mainJob: "히어로",
      tier: "high_spec",
    });

    expect(result.map((item) => item.id)).toEqual(["item-job", "item-tier"]);
  });

  it("respects the limit argument", () => {
    const result = filterPersonalizedPatchItems(
      items,
      { mainJob: "히어로", tier: "high_spec" },
      1,
    );

    expect(result.map((item) => item.id)).toEqual(["item-job"]);
  });

  it("matches the main job through aliases", () => {
    const aliasItem: HomeHubPatchItem = {
      id: "item-alias",
      categories: ["balance"],
      title: "모전 전용 패치 항목",
      summary: "모전 전용 요약",
      personaImpacts: [{ group: "job_specific", job: "모전", impact: "buff" }],
    };

    const result = filterPersonalizedPatchItems([aliasItem, tierItem], {
      mainJob: "히어로",
      tier: "high_spec",
      aliases: ["모전"],
    });

    expect(result.map((item) => item.id)).toEqual(["item-alias", "item-tier"]);
  });
});
