// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AxiosPatchFeed } from "@/components/AxiosPatchFeed";
import type { PatchFeedSummary } from "@/lib/feedSummary";

const patch: PatchFeedSummary = {
  id: "1.2.422-live",
  version: "1.2.422",
  server: "live",
  title: "테스트 패치 1.2.422",
  publishedAt: "2026-04-16",
  updatedAt: "2026-04-16",
  sourceUrl: "https://maplestory.nexon.com/News/Update/1",
  tldr: ["핵심 요약 1", "핵심 요약 2", "핵심 요약 3"],
  diff_from_prev: [],
  items: [
    {
      id: "item-0",
      title: "패치 항목 0",
      summary: "패치 항목 요약",
      details: [],
      categories: ["qol"],
      persona_impacts: [
        { group: "high_spec", impact: "buff" },
      ],
      warnings: [],
    },
  ],
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
  if (!HTMLElement.prototype.scrollIntoView) {
    HTMLElement.prototype.scrollIntoView = vi.fn();
  } else {
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  }
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.documentElement.removeAttribute("data-modal-open");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("AxiosPatchFeed overview action", () => {
  it("opens the overview when a secondary filter is active", () => {
    act(() => {
      root.render(
        <AxiosPatchFeed
          patch={patch}
          detailDataUrl="/patch-data/test-build/1.2.422-live.json"
        />,
      );
    });

    const filterButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="대상 필터"] button',
    );
    expect(filterButton).not.toBeNull();
    act(() => filterButton!.click());

    const overviewButton = container.querySelector<HTMLButtonElement>(
      "#patch-overview-open-btn",
    );
    expect(overviewButton).not.toBeNull();
    act(() => overviewButton!.click());

    expect(document.documentElement.getAttribute("data-modal-open")).toBe("true");
  });
});
