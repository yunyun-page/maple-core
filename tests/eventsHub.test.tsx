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
      title: "[챌린저스 월드] - 챌린저스 월드 시즌 5",
      url: "https://maplestory.nexon.com/News/Event/1449",
      publishedAt: "2026-12-17",
      eventStart: "2026-12-17T09:00+09:00",
      eventEnd: "2099-03-18T04:00+09:00",
      exchangeEnd: "2099-03-25T23:59+09:00",
      exchangeEvidence: "코인샵은 3월 25일 오후 11시 59분까지 이용 가능합니다.",
      summaryLines: ["챌린저스 월드 특별 혜택", "주간 성장 미션"],
      requirements: ["200레벨 이상", "솔 야누스 스킬 강화권"],
      archivedAt: null,
      updatedAt: "2026-12-27T15:36:36.977Z",
    },
    {
      noticeId: 1400,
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

describe("EventsHub card click & modal interaction", () => {
  it("opens detail modal when clicking an event card and closes via Escape", () => {
    act(() => {
      root.render(<EventsHub store={SAMPLE_STORE} />);
    });

    const card = container.querySelector<HTMLElement>(
      'article[role="button"]',
    );
    expect(card).not.toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    act(() => {
      card!.click();
    });

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain("챌린저스 월드 시즌 5");
    expect(dialog!.textContent).toContain("코인샵은 3월 25일");
    expect(dialog!.querySelector('a[href="https://maplestory.nexon.com/News/Event/1449"]')).not.toBeNull();

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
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
});
