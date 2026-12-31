// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EventsHub } from "@/components/EventsHub";
import type { MapleEventStore } from "@/lib/eventSchema";

const SAMPLE_STORE: MapleEventStore = {
  updatedAt: "2026-12-27T15:36:36.977Z",
  events: [
    {
      noticeId: 1449,
      sourceBoard: "event",
      eventCategory: "game",
      title: "[챌린저스 월드] - 챌린저스 월드 시즌 5",
      url: "https://maplestory.nexon.com/News/Event/1449",
      publishedAt: "2026-12-17",
      eventStart: "2026-12-17T09:00+09:00",
      eventEnd: "2099-03-18T04:00+09:00",
      exchangeEnd: "2099-03-25T23:59+09:00",
      exchangeEvidence: "코인샵은 3월 25일 오후 11시 59분까지 이용 가능합니다.",
      summaryLines: ["챌린저스 월드 특별 혜택", "주간 성장 미션"],
      tasks: ["매일 레벨 범위 몬스터 1,000마리 처치", "주간 보스 처치 미션 달성"],
      specRewards: [
        "솔 야누스 스킬 강화권 (20레벨)",
        "챌린저스 4레벨 특수 스킬 반지",
      ],
      cosmeticRewards: ["챌린저스 시즌 5 칭호·의자"],
      costType: "free",
      costSummary: "무료 (과금 없음)",
      requirements: ["200레벨 이상"],
      summarySource: "ai",
      archivedAt: null,
      updatedAt: "2026-12-27T15:36:36.977Z",
    },
    {
      noticeId: 1441,
      sourceBoard: "cashshop",
      eventCategory: "cashshop",
      title: "루나 쁘띠 링크",
      url: "https://maplestory.nexon.com/News/CashShop/Sale/1441",
      publishedAt: "2026-12-17",
      eventStart: "2026-12-17T09:00+09:00",
      eventEnd: "2099-03-17T23:59+09:00",
      exchangeEnd: null,
      exchangeEvidence: null,
      summaryLines: ["루나 쁘띠 펫 및 링크 패키지 판매 공지입니다."],
      tasks: ["캐시샵에서 루나 쁘띠 패키지 구매"],
      specRewards: [],
      cosmeticRewards: ["루나 쁘띠 펫 세트"],
      costType: "paid",
      costSummary: "캐시 / 메이플포인트 유료 구매 필요",
      requirements: [],
      summarySource: "ai",
      archivedAt: null,
      updatedAt: "2026-12-27T15:36:36.977Z",
    },
    {
      noticeId: 1400,
      sourceBoard: "event",
      eventCategory: "game",
      title: "종료된 테스트 이벤트",
      url: "https://maplestory.nexon.com/News/Event/1400",
      publishedAt: "2025-01-01",
      eventStart: "2025-01-01T00:00+09:00",
      eventEnd: "2025-01-10T23:59+09:00",
      exchangeEnd: null,
      exchangeEvidence: null,
      summaryLines: ["종료 이벤트 요약"],
      requirements: [],
      archivedAt: null,
      updatedAt: "2026-12-27T15:36:36.977Z",
    },
  ],
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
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

describe("EventsHub category separation, structured summary & modal interaction", () => {
  it("defaults to in-game events and separates cashshop events into their own tab", () => {
    act(() => {
      root.render(<EventsHub store={SAMPLE_STORE} />);
    });

    // Default tab is "인게임 이벤트": shows game event, hides cashshop event
    expect(container.textContent).toContain("챌린저스 월드 시즌 5");
    expect(container.textContent).not.toContain("루나 쁘띠 링크");
    expect(container.textContent).toContain("매일 레벨 범위 몬스터 1,000마리 처치");
    expect(container.textContent).toContain("스펙업");
    expect(container.textContent).toContain("코디");
    expect(container.textContent).toContain("무료 (과금 없음)");

    // Click "캐시샵 · 유료" tab
    const cashshopBtn = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.includes("캐시샵 · 유료"),
    );
    expect(cashshopBtn).not.toBeUndefined();
    act(() => {
      cashshopBtn!.click();
    });

    expect(container.textContent).toContain("루나 쁘띠 링크");
    expect(container.textContent).not.toContain("챌린저스 월드 시즌 5");
    expect(container.textContent).toContain("코디 (스펙 무관)");
    expect(container.textContent).toContain("캐시 / 메이플포인트 유료 구매 필요");
  });

  it("opens detail modal with tasks, spec vs cosmetic rewards, and cost, then closes via Escape", () => {
    act(() => {
      root.render(<EventsHub store={SAMPLE_STORE} />);
    });

    const openButton = Array.from(container.querySelectorAll("button")).find(
      (button) =>
        button.getAttribute("aria-label") ===
        "[챌린저스 월드] - 챌린저스 월드 시즌 5 상세 보기",
    );
    expect(openButton).toBeDefined();
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    act(() => {
      openButton!.focus();
      openButton!.click();
    });

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(container.hasAttribute("inert")).toBe(true);
    expect(dialog!.textContent).toContain("챌린저스 월드 시즌 5");
    expect(dialog!.textContent).toContain("얼마를 써야 하나요? (비용)");
    expect(dialog!.textContent).toContain("뭘 해야 하나요? (진행 방법 · 미션)");
    expect(dialog!.textContent).toContain("스펙업 · 성장 보상");
    expect(dialog!.textContent).toContain("코디 · 치장 보상 (스펙 무관)");
    expect(dialog!.textContent).toContain("솔 야누스 스킬 강화권 (20레벨)");
    expect(dialog!.textContent).toContain("챌린저스 시즌 5 칭호·의자");
    expect(dialog!.textContent).toContain("AI 정리");
    expect(
      dialog!.querySelector(
        'a[href="https://maplestory.nexon.com/News/Event/1449"]',
      ),
    ).not.toBeNull();

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(openButton);
  });

  it("switches status filter when clicking top summary count buttons", () => {
    act(() => {
      root.render(<EventsHub store={SAMPLE_STORE} />);
    });

    const endedSummaryBtn = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.includes("종료 아카이브"),
    );
    expect(endedSummaryBtn).not.toBeUndefined();

    act(() => {
      endedSummaryBtn!.click();
    });

    expect(container.textContent).toContain("종료된 테스트 이벤트");
  });

  it("does not open modal when clicking the direct official notice link", () => {
    act(() => {
      root.render(<EventsHub store={SAMPLE_STORE} />);
    });

    const link = container.querySelector<HTMLAnchorElement>(
      'a[href="https://maplestory.nexon.com/News/Event/1449"]',
    );
    expect(link).not.toBeNull();

    act(() => {
      link!.click();
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("filters events with whitespace-varied and typo search queries", () => {
    act(() => {
      root.render(<EventsHub store={SAMPLE_STORE} />);
    });

    const input = container.querySelector<HTMLInputElement>('input[type="search"]');
    expect(input).not.toBeNull();

    const setVal = (value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )?.set;
      act(() => {
        setter?.call(input, value);
        input!.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };

    for (const q of ["챌린저스월드", "챌린저쓰", "솔야누스", "솔 야누쓰"]) {
      setVal(q);
      expect(container.textContent).toContain("챌린저스 월드 시즌 5");
    }
  });
});
