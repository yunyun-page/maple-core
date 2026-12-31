// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SundayHub } from "@/components/SundayHub";
import type { MapleEventItem } from "@/lib/eventSchema";
import {
  buildSundayShareText,
  buildSundayShareUrl,
  filterSundayArchive,
  formatSundayDateTitle,
  formatSundayShortPeriod,
  getSundayBadgeState,
  getSundayPosterImages,
  isSundayMapleEvent,
  partitionSundayEvents,
  SUNDAY_BADGE_LABEL,
  SUNDAY_SITE_ORIGIN,
} from "@/lib/sundayMaple";

// Worker 1 owns the schema; posterImages may live on MapleEventItem itself or
// on an extended Sunday type — declaring it here keeps these fixtures valid
// (and assignable) under either shape.
type SundayEvent = MapleEventItem & { posterImages?: string[] };

const SUNDAY_START = "2026-12-27T00:00:00+09:00";
const SUNDAY_END = "2026-12-27T23:59:00+09:00";
const START_MS = Date.parse(SUNDAY_START);
const END_MS = Date.parse(SUNDAY_END);
const DURING_MS = Date.parse("2026-12-27T10:00:00+09:00");

function makeEvent(overrides: Partial<SundayEvent> = {}): SundayEvent {
  return {
    noticeId: 1453,
    sourceBoard: "event",
    eventCategory: "game",
    title: "썬데이 메이플 일요일 혜택",
    url: "https://maplestory.nexon.com/News/Event/1453",
    thumbnailUrl: "https://example.com/sunday-thumb.png",
    posterImages: [
      "https://example.com/sunday-poster-1.png",
      "https://example.com/sunday-poster-2.png",
    ],
    publishedAt: "2026-12-20",
    eventStart: SUNDAY_START,
    eventEnd: SUNDAY_END,
    exchangeEnd: null,
    exchangeEvidence: null,
    summaryLines: ["일요일 한정 경험치 혜택 안내", "코인샵 보상 안내"],
    tasks: ["썬데이 사냥터 입장"],
    specRewards: ["경험치 2배 쿠폰"],
    cosmeticRewards: ["황금 라이딩"],
    requirements: ["레벨 200 이상"],
    contentHash: "hash-v1",
    summarySource: "ai",
    archivedAt: null,
    updatedAt: "2026-12-27T00:00:00+09:00",
    ...overrides,
  };
}

describe("sundayMaple constants", () => {
  it("exposes the badge labels and canonical site origin", () => {
    expect(SUNDAY_BADGE_LABEL).toEqual({
      upcoming: "예정",
      ongoing: "진행 중",
      ended: "종료됨",
    });
    expect(SUNDAY_SITE_ORIGIN).toBe("https://maplecore.yunyun.page");
  });
});

describe("isSundayMapleEvent", () => {
  it("matches 썬데이 / 일요일 / sunday titles for non-cashshop events", () => {
    expect(isSundayMapleEvent(makeEvent({ title: "썬데이 메이플" }))).toBe(true);
    expect(isSundayMapleEvent(makeEvent({ title: "일요일 한정 메이플 혜택" }))).toBe(true);
    expect(isSundayMapleEvent(makeEvent({ title: "Sunday Maple Event" }))).toBe(true);
    expect(isSundayMapleEvent(makeEvent({ title: "SUNDAY MAPLE" }))).toBe(true);
  });

  it("rejects cashshop events even when the title mentions Sunday", () => {
    expect(
      isSundayMapleEvent(makeEvent({ title: "썬데이 메이플", eventCategory: "cashshop" })),
    ).toBe(false);
    expect(
      isSundayMapleEvent(makeEvent({ title: "썬데이 메이플", sourceBoard: "cashshop" })),
    ).toBe(false);
  });

  it("rejects non-Sunday in-game events", () => {
    expect(isSundayMapleEvent(makeEvent({ title: "겨울 코인샵 이벤트" }))).toBe(false);
  });
});

describe("getSundayBadgeState", () => {
  const event = makeEvent();

  it("is upcoming before eventStart and ongoing during the event window", () => {
    expect(getSundayBadgeState(event, START_MS - 1)).toBe("upcoming");
    expect(getSundayBadgeState(event, START_MS)).toBe("ongoing");
    expect(getSundayBadgeState(event, DURING_MS)).toBe("ongoing");
    expect(getSundayBadgeState(event, END_MS)).toBe("ongoing");
  });

  it("is ended after eventEnd and whenever archived is true", () => {
    expect(getSundayBadgeState(event, END_MS + 1)).toBe("ended");
    expect(getSundayBadgeState(event, DURING_MS, true)).toBe("ended");
    expect(getSundayBadgeState(event, DURING_MS, false)).toBe("ongoing");
  });
});

describe("formatSundayDateTitle / formatSundayShortPeriod", () => {
  it("formats the KST date title with weekday", () => {
    expect(formatSundayDateTitle(SUNDAY_START)).toBe("12월 27일(일) 썬데이 메이플");
  });

  it("falls back to the supplied title when the start date is missing", () => {
    expect(formatSundayDateTitle(null, "대체 제목")).toBe("대체 제목");
    expect(formatSundayDateTitle(undefined, "대체 제목")).toBe("대체 제목");
  });

  it("formats a single-day short period", () => {
    expect(formatSundayShortPeriod(SUNDAY_START, SUNDAY_END)).toBe("12.27 (일)");
  });

  it("formats a multi-day short period range", () => {
    expect(
      formatSundayShortPeriod(SUNDAY_START, "2026-12-28T23:59:00+09:00"),
    ).toBe("12.27 (일) ~ 12.28 (월)");
  });
});

describe("getSundayPosterImages", () => {
  it("prefers posterImages over the thumbnail", () => {
    expect(getSundayPosterImages(makeEvent())).toEqual([
      "https://example.com/sunday-poster-1.png",
      "https://example.com/sunday-poster-2.png",
    ]);
  });

  it("falls back to [thumbnailUrl] when posterImages is absent or empty", () => {
    expect(getSundayPosterImages(makeEvent({ posterImages: undefined }))).toEqual([
      "https://example.com/sunday-thumb.png",
    ]);
    expect(getSundayPosterImages(makeEvent({ posterImages: [] }))).toEqual([
      "https://example.com/sunday-thumb.png",
    ]);
  });

  it("returns [] when neither posterImages nor a thumbnail exists", () => {
    expect(
      getSundayPosterImages(makeEvent({ posterImages: undefined, thumbnailUrl: undefined })),
    ).toEqual([]);
  });
});

describe("buildSundayShareUrl / buildSundayShareText", () => {
  it("builds a featured share URL with ?notice= and an archived /sunday/<id> URL", () => {
    expect(buildSundayShareUrl(1453)).toBe(
      "https://maplecore.yunyun.page/sunday?notice=1453",
    );
    expect(buildSundayShareUrl(1453, { archived: true })).toBe(
      "https://maplecore.yunyun.page/sunday/1453",
    );
    expect(buildSundayShareUrl(1453, { origin: "https://example.org" })).toBe(
      "https://example.org/sunday?notice=1453",
    );
  });

  it("builds KakaoTalk-compatible share text: title section, summary, bullets, blank line, URL", () => {
    const event = makeEvent();
    const text = buildSundayShareText(event);

    expect(
      text.startsWith(`${formatSundayDateTitle(event.eventStart, event.title)} - 메이플 코어`),
    ).toBe(true);
    expect(text).toContain(event.summaryLines[0]);
    expect(text).toMatch(/• .+/);
    expect(text).toContain("\n\n");
    expect(text.endsWith("https://maplecore.yunyun.page/sunday?notice=1453")).toBe(true);
  });

  it("points archived share text at the /sunday/<id> detail URL", () => {
    const text = buildSundayShareText(makeEvent(), { archived: true });
    expect(text.endsWith("https://maplecore.yunyun.page/sunday/1453")).toBe(true);
    expect(text).toContain(
      `${formatSundayDateTitle(makeEvent().eventStart, makeEvent().title)} - 메이플 코어`,
    );
  });
});

describe("partitionSundayEvents", () => {
  it("splits Sunday events into featured (upcoming/ongoing) and archived (ended), excluding non-Sunday/cashshop", () => {
    const upcoming = makeEvent({
      noticeId: 2001,
      title: "썬데이 메이플 다음 주",
      eventStart: "2027-01-03T00:00:00+09:00",
      eventEnd: "2027-01-03T23:59:00+09:00",
    });
    const ongoing = makeEvent({ noticeId: 2002 });
    const ended = makeEvent({
      noticeId: 2003,
      title: "썬데이 메이플 지난 주",
      eventStart: "2026-12-20T00:00:00+09:00",
      eventEnd: "2026-12-20T23:59:00+09:00",
    });
    const nonSunday = makeEvent({ noticeId: 2004, title: "겨울 코인샵 이벤트" });
    const cashshopSunday = makeEvent({
      noticeId: 2005,
      title: "썬데이 메이플 캐시샵",
      eventCategory: "cashshop",
    });

    const partitioned = partitionSundayEvents(
      [ended, upcoming, nonSunday, ongoing, cashshopSunday],
      DURING_MS,
    );

    expect(partitioned.featured?.noticeId).toBe(2001);
    expect(partitioned.others.map((e: SundayEvent) => e.noticeId)).toEqual([2002]);
    expect(partitioned.archived.map((e: SundayEvent) => e.noticeId)).toEqual([2003]);
    expect(partitioned.all.map((e: SundayEvent) => e.noticeId)).toHaveLength(3);
    expect(partitioned.all.map((e: SundayEvent) => e.noticeId)).toEqual(
      expect.arrayContaining([2001, 2002, 2003]),
    );
  });
});

describe("filterSundayArchive", () => {
  const archived = [
    makeEvent({
      noticeId: 3001,
      title: "썬데이 메이플 12월 셋째 주",
      summaryLines: ["셋째 주 요약 문구"],
      tasks: ["셋째 주 할 일"],
      specRewards: ["황금 라이딩 상자"],
      cosmeticRewards: [],
      requirements: [],
    }),
    makeEvent({
      noticeId: 3002,
      title: "썬데이 메이플 12월 둘째 주",
      summaryLines: ["둘째 주 요약 문구"],
      tasks: ["핑크빈 사냥"],
      specRewards: ["경험치 쿠폰"],
      cosmeticRewards: ["핑크 라이딩"],
      requirements: ["길드 가입"],
    }),
  ];

  it("returns every archived event for an empty query", () => {
    expect(filterSundayArchive(archived, "").map((e: SundayEvent) => e.noticeId)).toEqual([3001, 3002]);
  });

  it("searches title, summaryLines, tasks, specRewards, cosmeticRewards and requirements", () => {
    expect(filterSundayArchive(archived, "둘째 주").map((e: SundayEvent) => e.noticeId)).toEqual([3002]);
    expect(filterSundayArchive(archived, "셋째 주 요약").map((e: SundayEvent) => e.noticeId)).toEqual([3001]);
    expect(filterSundayArchive(archived, "핑크빈 사냥").map((e: SundayEvent) => e.noticeId)).toEqual([3002]);
    expect(filterSundayArchive(archived, "황금 라이딩").map((e: SundayEvent) => e.noticeId)).toEqual([3001]);
    expect(filterSundayArchive(archived, "핑크 라이딩").map((e: SundayEvent) => e.noticeId)).toEqual([3002]);
    expect(filterSundayArchive(archived, "길드 가입").map((e: SundayEvent) => e.noticeId)).toEqual([3002]);
  });

  it("returns [] when nothing matches", () => {
    expect(filterSundayArchive(archived, "절대없는검색어")).toEqual([]);
  });

  it("matches whitespace variations, typos, and synonyms", () => {
    expect(filterSundayArchive(archived, "핑크빈사냥").map((e: SundayEvent) => e.noticeId)).toEqual([3002]);
    expect(filterSundayArchive(archived, "황 금 라이딩").map((e: SundayEvent) => e.noticeId)).toEqual([3001]);
    expect(filterSundayArchive(archived, "둘째주").map((e: SundayEvent) => e.noticeId)).toEqual([3002]);
    expect(filterSundayArchive(archived, "핑크빈 샤냥").map((e: SundayEvent) => e.noticeId)).toEqual([3002]);
    expect(filterSundayArchive(archived, "황금 라아딩").map((e: SundayEvent) => e.noticeId)).toEqual([3001]);
    expect(filterSundayArchive(archived, "경쿠").map((e: SundayEvent) => e.noticeId)).toEqual([3002]);
  });
});

// --- SundayHub component -------------------------------------------------------

function setInputValue(input: HTMLInputElement, value: string) {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function findButtonByText(
  container: HTMLElement,
  text: string,
): HTMLButtonElement | null {
  return (
    Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) =>
      button.textContent?.trim().includes(text),
    ) ?? null
  );
}

async function flushAsyncAct(rounds = 6) {
  await act(async () => {
    for (let i = 0; i < rounds; i += 1) {
      await Promise.resolve();
    }
  });
}

function featuredSunday(): SundayEvent {
  return makeEvent({
    noticeId: 1453,
    title: "썬데이 메이플 일요일 혜택",
    summaryLines: ["일요일 한정 경험치 혜택 안내"],
    tasks: ["썬데이 사냥터 입장"],
    specRewards: ["경험치 2배 쿠폰"],
    cosmeticRewards: ["황금 라이딩"],
  });
}

function archivedSunday(noticeId: number, title: string): SundayEvent {
  return makeEvent({
    noticeId,
    title,
    url: `https://maplestory.nexon.com/News/Event/${noticeId}`,
    eventStart: "2026-12-20T00:00:00+09:00",
    eventEnd: "2026-12-20T23:59:00+09:00",
    summaryLines: ["지난 썬데이 요약"],
    tasks: ["지난 썬데이 할 일"],
    specRewards: ["지난 썬데이 보상"],
    cosmeticRewards: [],
  });
}

describe("SundayHub component", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    vi.spyOn(Date, "now").mockReturnValue(DURING_MS);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    Reflect.deleteProperty(navigator, "share");
    Reflect.deleteProperty(navigator, "clipboard");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('mode="index" renders featured badge, date title, summary/tasks/specRewards, poster, official link and archive links', () => {
    act(() => {
      root.render(
        <SundayHub
          mode="index"
          events={[featuredSunday(), archivedSunday(1400, "썬데이 메이플 지난 주 혜택")]}
          referenceNowMs={DURING_MS}
        />,
      );
    });

    expect(container.textContent).toContain("진행 중");
    expect(container.textContent).toContain("12월 27일(일) 썬데이 메이플");
    expect(container.textContent).toContain("일요일 한정 경험치 혜택 안내");
    expect(container.textContent).toContain("썬데이 사냥터 입장");
    expect(container.textContent).toContain("경험치 2배 쿠폰");

    const poster = container.querySelector<HTMLImageElement>(
      'img[src="https://example.com/sunday-poster-1.png"]',
    );
    expect(poster).not.toBeNull();

    expect(
      container.querySelector('a[href="https://maplestory.nexon.com/News/Event/1453"]'),
    ).not.toBeNull();

    const archiveLink = container.querySelector<HTMLAnchorElement>('a[href="/sunday/1400"]');
    expect(archiveLink).not.toBeNull();
    expect(archiveLink?.textContent).toContain("12월 20일(일) 썬데이 메이플");

    expect(findButtonByText(container, "공유")).not.toBeNull();
    expect(findButtonByText(container, "알림 설정")).toBeNull();
  });

  it("renders additional ongoing Sunday events outside the archive", () => {
    const additional = makeEvent({
      noticeId: 1454,
      title: "썬데이 메이플 두 번째 진행 혜택",
    });

    act(() => {
      root.render(
        <SundayHub
          mode="index"
          events={[featuredSunday(), additional]}
          referenceNowMs={DURING_MS}
        />,
      );
    });

    expect(container.textContent).toContain("진행 중·예정 썬데이");
    expect(container.querySelector('a[href="/sunday/1453"]')).not.toBeNull();
    expect(container.textContent).toContain("두 번째 진행 혜택");
    expect(
      container
        .querySelector('section[aria-labelledby="sunday-archive-heading"]')
        ?.textContent,
    ).not.toContain("두 번째 진행 혜택");
  });

  it('mode="index" redirects legacy notice query links to the detail route', () => {
    window.history.replaceState(null, "", "/sunday?notice=1453");
    const replaceSpy = vi
      .spyOn(window.location, "replace")
      .mockImplementation(() => {});
    try {
      act(() => {
        root.render(
          <SundayHub
            mode="index"
            events={[featuredSunday()]}
            referenceNowMs={DURING_MS}
          />,
        );
      });
      expect(replaceSpy).toHaveBeenCalledWith("/sunday/1453");
    } finally {
      window.history.replaceState(null, "", "/sunday");
    }
  });

  it('mode="index" shows the 예정 badge before the Sunday event starts', () => {
    const upcoming = makeEvent({
      noticeId: 1454,
      title: "썬데이 메이플 다음 일요일 혜택",
      eventStart: "2027-01-03T00:00:00+09:00",
      eventEnd: "2027-01-03T23:59:00+09:00",
    });
    act(() => {
      root.render(
        <SundayHub mode="index" events={[upcoming]} referenceNowMs={DURING_MS} />,
      );
    });

    expect(container.textContent).toContain("예정");
    expect(container.textContent).toContain("1월 3일(일) 썬데이 메이플");
  });

  it('mode="index" with only ended Sundays renders the waiting card with 금요일 오전 10시 guidance and a recent archive link', () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-28T10:00:00+09:00"));
    act(() => {
      root.render(
        <SundayHub
          mode="index"
          events={[archivedSunday(1400, "썬데이 메이플 지난 주 혜택")]}
          referenceNowMs={Date.parse("2026-12-28T10:00:00+09:00")}
        />,
      );
    });

    expect(container.textContent).toContain("금요일 오전 10시");
    expect(findButtonByText(container, "알림 설정")).toBeNull();
    expect(container.querySelector('a[href="/sunday/1400"]')).not.toBeNull();
  });

  it("filters archived Sunday cards live through the 지난 썬데이 검색 input", () => {
    const golden = archivedSunday(1401, "썬데이 메이플 황금 라이딩 주간");
    golden.specRewards = ["황금 라이딩 선물 상자"];
    const pink = archivedSunday(1402, "썬데이 메이플 핑크 주간");
    pink.specRewards = ["핑크 라이딩 선물 상자"];

    act(() => {
      root.render(
        <SundayHub
          mode="index"
          events={[featuredSunday(), golden, pink]}
          referenceNowMs={DURING_MS}
        />,
      );
    });

    const input = container.querySelector<HTMLInputElement>(
      'input[aria-label="지난 썬데이 검색"]',
    );
    expect(input).not.toBeNull();
    expect(container.querySelector('a[href="/sunday/1401"]')).not.toBeNull();
    expect(container.querySelector('a[href="/sunday/1402"]')).not.toBeNull();

    act(() => {
      setInputValue(input!, "황금");
    });

    expect(container.querySelector('a[href="/sunday/1401"]')).not.toBeNull();
    expect(container.querySelector('a[href="/sunday/1402"]')).toBeNull();
    expect(container.textContent).not.toContain("썬데이 메이플 핑크 주간");
  });

  it("share button calls navigator.share with only a { text } payload containing the featured share URL", async () => {
    const shareMock = vi.fn(async (_data: ShareData) => {});
    Object.defineProperty(navigator, "share", {
      value: shareMock,
      configurable: true,
      writable: true,
    });

    act(() => {
      root.render(
        <SundayHub mode="index" events={[featuredSunday()]} referenceNowMs={DURING_MS} />,
      );
    });

    const shareButton = findButtonByText(container, "공유");
    expect(shareButton).not.toBeNull();

    await act(async () => {
      shareButton!.click();
      await Promise.resolve();
    });
    await flushAsyncAct();

    expect(shareMock).toHaveBeenCalledTimes(1);
    const [data] = shareMock.mock.calls[0]!;
    expect(Object.keys(data).sort()).toEqual(["text"]);
    expect(data.text).toContain("12월 27일(일) 썬데이 메이플 - 메이플 코어");
    expect(data.text).toContain("https://maplecore.yunyun.page/sunday?notice=1453");
    expect(data.text).not.toContain("https://maplecore.yunyun.page/sunday/1453");
  });

  it("share button falls back to navigator.clipboard.writeText when navigator.share is unavailable", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
      writable: true,
    });

    act(() => {
      root.render(
        <SundayHub mode="index" events={[featuredSunday()]} referenceNowMs={DURING_MS} />,
      );
    });

    const shareButton = findButtonByText(container, "공유");
    expect(shareButton).not.toBeNull();

    await act(async () => {
      shareButton!.click();
      await Promise.resolve();
    });
    await flushAsyncAct();

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0]![0]).toContain(
      "https://maplecore.yunyun.page/sunday?notice=1453",
    );
  });

  it("does not render a duplicate in-page notification settings button", () => {
    act(() => {
      root.render(
        <SundayHub mode="index" events={[featuredSunday()]} referenceNowMs={DURING_MS} />,
      );
    });

    expect(findButtonByText(container, "알림 설정")).toBeNull();
  });

  it("opens the poster lightbox on click and closes it with Escape", () => {
    act(() => {
      root.render(
        <SundayHub mode="index" events={[featuredSunday()]} referenceNowMs={DURING_MS} />,
      );
    });

    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-label*="공식 포스터 1 크게 보기"]',
    );
    expect(trigger).not.toBeNull();

    act(() => {
      trigger!.focus();
      trigger!.click();
    });

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("원본 열기");
    expect(
      dialog?.querySelector('img[src="https://example.com/sunday-poster-1.png"]'),
    ).not.toBeNull();
    expect(container.hasAttribute("inert")).toBe(true);

    const focusables = Array.from(
      dialog!.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]'),
    );
    expect(focusables.length).toBeGreaterThan(1);
    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;
    act(() => last.focus());
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
      );
    });
    expect(document.activeElement).toBe(first);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.style.overflow).toBe("");
    expect(container.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it('mode="detail" renders the focused notice with poster/benefits and a back link to /sunday', () => {
    const focused = archivedSunday(1400, "썬데이 메이플 지난 주 혜택");
    const other = archivedSunday(1399, "썬데이 메이플 다른 주 혜택");

    act(() => {
      root.render(
        <SundayHub
          mode="detail"
          events={[other, focused]}
          focusNoticeId={1400}
          referenceNowMs={DURING_MS}
        />,
      );
    });

    expect(container.textContent).toContain("썬데이 메이플 지난 주 혜택");
    expect(container.textContent).toContain("지난 썬데이 요약");
    expect(container.textContent).toContain("지난 썬데이 보상");
    expect(container.textContent).not.toContain("썬데이 메이플 다른 주 혜택");
    expect(
      container.querySelector<HTMLImageElement>(
        'img[src="https://example.com/sunday-poster-1.png"]',
      ),
    ).not.toBeNull();

    const backLink = container.querySelector<HTMLAnchorElement>('a[href="/sunday"]');
    expect(backLink).not.toBeNull();
  });
});
