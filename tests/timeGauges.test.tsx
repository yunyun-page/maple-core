// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EventTimelineGauge,
  InteractiveTimeGauge,
  MapleResetClockStrip,
  useLiveNowMs,
} from "@/components/TimeGauges";
import type { MapleEventItem } from "@/lib/eventSchema";
import type { HomeHubEventSummary } from "@/lib/homeHubData";

// The gauge/strip components accept either the raw event item or the home-hub
// summary shape; an intersection fixture stays assignable to both.
type GaugeEvent = MapleEventItem & HomeHubEventSummary;

const MONDAY_NOON_KST = Date.parse("2026-12-28T12:00:00+09:00"); // Monday
const SUNDAY_NOON_KST = Date.parse("2026-12-27T12:00:00+09:00"); // Sunday

function makeGaugeEvent(overrides: Partial<GaugeEvent> = {}): GaugeEvent {
  return {
    key: "event:9001",
    noticeId: 9001,
    sourceBoard: "event",
    eventCategory: "game",
    title: "썬데이 메이플",
    url: "https://maplestory.nexon.com/News/Event/9001",
    thumbnailUrl: "https://example.com/sunday-thumb.png",
    publishedAt: "2026-12-20",
    eventStart: "2026-12-27T00:00:00+09:00",
    eventEnd: "2026-12-27T23:59:00+09:00",
    exchangeEnd: null,
    exchangeEvidence: null,
    summaryLines: ["일요일 한정 경험치 혜택 안내"],
    tasks: ["썬데이 사냥터 입장"],
    specRewards: ["경험치 2배 쿠폰"],
    cosmeticRewards: [],
    requirements: [],
    primaryTask: "썬데이 사냥터 입장",
    summarySource: "ai",
    archivedAt: null,
    updatedAt: "2026-12-27T00:00:00.000Z",
    ...overrides,
  };
}

/** Parses the numeric factor out of a `scaleX(...)` transform, if present. */
function parseScaleX(el: Element | null): number | null {
  if (!el) return null;
  const match = /scaleX\(([\d.]+)\)/.exec((el as HTMLElement).style.transform ?? "");
  return match ? Number(match[1]) : null;
}

function hasExactText(container: HTMLElement, text: string): boolean {
  return Array.from(container.querySelectorAll("*")).some(
    (el) => el.childElementCount === 0 && el.textContent?.trim() === text,
  );
}

function progressbars(container: HTMLElement): Element[] {
  return Array.from(container.querySelectorAll('[role="progressbar"]'));
}

describe("TimeGauges", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    vi.spyOn(Date, "now").mockReturnValue(MONDAY_NOON_KST);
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
    vi.useRealTimers();
  });

  describe("InteractiveTimeGauge", () => {
    it("renders a progressbar with aria attributes, scaleX fill and data-tone", () => {
      act(() => {
        root.render(
          <InteractiveTimeGauge percent={42} ariaLabel="주간 초기화 진행률" tone="default" />,
        );
      });

      const bar = container.querySelector('[role="progressbar"]');
      expect(bar).not.toBeNull();
      expect(bar!.getAttribute("aria-label")).toBe("주간 초기화 진행률");
      expect(bar!.getAttribute("aria-valuemin")).toBe("0");
      expect(bar!.getAttribute("aria-valuemax")).toBe("100");
      expect(bar!.getAttribute("aria-valuenow")).toBe("42");

      const fill = container.querySelector("[data-tone]");
      expect(fill).not.toBeNull();
      expect(fill!.getAttribute("data-tone")).toBe("default");
      expect(parseScaleX(fill)).not.toBeNull();
      expect(parseScaleX(fill)!).toBeCloseTo(0.42, 5);
    });

    it("clamps aria-valuenow and the fill to 0..100", () => {
      act(() => {
        root.render(<InteractiveTimeGauge percent={150} ariaLabel="초과 진행률" />);
      });
      let bar = container.querySelector('[role="progressbar"]');
      expect(bar!.getAttribute("aria-valuenow")).toBe("100");
      expect(parseScaleX(container.querySelector("[data-tone]"))).toBeCloseTo(1, 5);

      act(() => {
        root.render(<InteractiveTimeGauge percent={-20} ariaLabel="미만 진행률" />);
      });
      bar = container.querySelector('[role="progressbar"]');
      expect(bar!.getAttribute("aria-valuenow")).toBe("0");
      expect(parseScaleX(container.querySelector("[data-tone]"))).toBeCloseTo(0, 5);
    });

    it("renders .time-gauge-shimmer only for urgent/exchange/live tones", () => {
      const tones = ["urgent", "exchange", "live"] as const;
      for (const tone of tones) {
        act(() => {
          root.render(
            <InteractiveTimeGauge percent={50} ariaLabel={`${tone} 게이지`} tone={tone} />,
          );
        });
        expect(container.querySelector("[data-tone]")!.getAttribute("data-tone")).toBe(tone);
        expect(container.querySelector(".time-gauge-shimmer")).not.toBeNull();
      }

      act(() => {
        root.render(
          <InteractiveTimeGauge percent={50} ariaLabel="기본 게이지" tone="default" />,
        );
      });
      expect(container.querySelector(".time-gauge-shimmer")).toBeNull();
    });

    it('renders [data-exchange-segment="true"] only when hasExchangeExtension is true', () => {
      act(() => {
        root.render(
          <InteractiveTimeGauge
            percent={90}
            ariaLabel="교환 기간 포함 진행률"
            tone="exchange"
            hasExchangeExtension
            eventPortionPct={60}
          />,
        );
      });
      expect(container.querySelector('[data-exchange-segment="true"]')).not.toBeNull();

      act(() => {
        root.render(
          <InteractiveTimeGauge
            percent={90}
            ariaLabel="교환 기간 포함 진행률"
            tone="exchange"
            hasExchangeExtension={false}
          />,
        );
      });
      expect(container.querySelector('[data-exchange-segment="true"]')).toBeNull();
    });
  });

  describe("EventTimelineGauge", () => {
    it("renders progressbar, short period label and % 경과 for an active event", () => {
      const event = makeGaugeEvent({
        title: "겨울 코인샵 이벤트",
        eventStart: "2026-12-01T09:00:00+09:00",
        eventEnd: "2026-12-21T09:00:00+09:00",
      });
      act(() => {
        root.render(
          <EventTimelineGauge
            event={event}
            nowMs={Date.parse("2026-12-11T09:00:00+09:00")}
          />,
        );
      });

      expect(progressbars(container).length).toBeGreaterThanOrEqual(1);
      expect(container.textContent).toContain("12.01 ~ 12.21");
      expect(container.textContent).toMatch(/\d+% 경과/);
      const now = Number(
        progressbars(container)[0]!.getAttribute("aria-valuenow"),
      );
      expect(Number.isFinite(now)).toBe(true);
      expect(now).toBeGreaterThanOrEqual(49);
      expect(now).toBeLessThanOrEqual(51);
    });

    it("renders progressbar and % 경과 for an urgent event", () => {
      const event = makeGaugeEvent({
        title: "마감 임박 이벤트",
        eventStart: "2026-12-20T09:00:00+09:00",
        eventEnd: "2026-12-30T23:59:00+09:00",
      });
      act(() => {
        root.render(<EventTimelineGauge event={event} nowMs={MONDAY_NOON_KST} />);
      });

      expect(progressbars(container).length).toBeGreaterThanOrEqual(1);
      expect(container.textContent).toContain("12.20 ~ 12.30");
      expect(container.textContent).toMatch(/\d+% 경과/);
    });

    it("renders progressbar and % 경과 for an exchange_only event", () => {
      const event = makeGaugeEvent({
        title: "교환 전용 이벤트",
        eventStart: "2026-12-01T09:00:00+09:00",
        eventEnd: "2026-12-20T23:59:00+09:00",
        exchangeEnd: "2026-12-29T23:59:00+09:00",
      });
      act(() => {
        root.render(<EventTimelineGauge event={event} nowMs={MONDAY_NOON_KST} />);
      });

      expect(progressbars(container).length).toBeGreaterThanOrEqual(1);
      expect(container.textContent).toContain("12.01 ~ 12.20");
      expect(container.textContent).toMatch(/\d+% 경과/);
    });

    it("renders fallback text without a progressbar when eventStart is missing", () => {
      const event = makeGaugeEvent({
        title: "시작일 미안내 이벤트",
        eventStart: null,
        eventEnd: "2027-01-20T23:59:00+09:00",
      });
      act(() => {
        root.render(<EventTimelineGauge event={event} nowMs={MONDAY_NOON_KST} />);
      });

      expect(container.querySelector('[role="progressbar"]')).toBeNull();
      expect(container.textContent).not.toMatch(/\d+% 경과/);
      expect(container.textContent?.trim().length).toBeGreaterThan(0);
    });
  });

  describe("MapleResetClockStrip", () => {
    it('variant="home" on a weekday renders weekly/daily/Sunday cards with ticks, ring and /sunday link', () => {
      act(() => {
        root.render(
          <MapleResetClockStrip nowMs={MONDAY_NOON_KST} variant="home" />,
        );
      });

      // Weekly reset card: 7-day ticks 목..수
      for (const label of ["목", "금", "토", "일", "월", "화", "수"]) {
        expect(hasExactText(container, label)).toBe(true);
      }

      // Daily reset card: SVG ring + precise countdown (12h remaining at noon)
      expect(container.querySelector("svg")).not.toBeNull();
      expect(container.textContent).toContain("12시간 00분 00초");

      // Sunday card: links to /sunday, 월..일 steps, 아카이브 fallback
      expect(container.querySelector('a[href="/sunday"]')).not.toBeNull();
      for (const label of ["월", "화", "수", "목", "금", "토", "일"]) {
        expect(hasExactText(container, label)).toBe(true);
      }
      expect(container.textContent).toContain("아카이브");
    });

    it('variant="home" toggles aria-pressed on the weekly reset button', () => {
      act(() => {
        root.render(
          <MapleResetClockStrip nowMs={MONDAY_NOON_KST} variant="home" />,
        );
      });

      const toggleable = Array.from(
        container.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"),
      );
      expect(toggleable.length).toBeGreaterThanOrEqual(1);

      const button = toggleable[0]!;
      const initial = button.getAttribute("aria-pressed");
      expect(["true", "false"]).toContain(initial);

      act(() => {
        button.click();
      });
      expect(button.getAttribute("aria-pressed")).toBe(
        initial === "true" ? "false" : "true",
      );

      act(() => {
        button.click();
      });
      expect(button.getAttribute("aria-pressed")).toBe(initial);
    });

    it('variant="home" on Sunday renders LIVE, a Sunday progressbar and the event primaryTask', () => {
      vi.spyOn(Date, "now").mockReturnValue(SUNDAY_NOON_KST);
      const sundayEvent = makeGaugeEvent({
        primaryTask: "썬데이 사냥터 입장하고 보상 받기",
      });
      act(() => {
        root.render(
          <MapleResetClockStrip
            nowMs={SUNDAY_NOON_KST}
            sundayEvent={sundayEvent}
            variant="home"
          />,
        );
      });

      expect(container.textContent).toContain("LIVE");
      expect(progressbars(container).length).toBeGreaterThanOrEqual(1);
      expect(container.textContent).toContain("썬데이 사냥터 입장하고 보상 받기");
    });

    it('variant="sunday-waiting" renders next-Sunday + weekly cards without a /sunday link', () => {
      act(() => {
        root.render(
          <MapleResetClockStrip nowMs={MONDAY_NOON_KST} variant="sunday-waiting" />,
        );
      });

      expect(container.querySelector('a[href="/sunday"]')).toBeNull();
      expect(progressbars(container).length).toBeGreaterThanOrEqual(2);
      expect(container.textContent).toMatch(/다음 썬데이/);
      expect(container.textContent).toMatch(/주간/);
    });
  });

  describe("useLiveNowMs", () => {
    function LiveNowProbe({
      referenceNowMs,
      intervalMs,
    }: {
      referenceNowMs: number;
      intervalMs?: number;
    }) {
      const nowMs = useLiveNowMs(referenceNowMs, intervalMs);
      return <div data-testid="live-now">{nowMs}</div>;
    }

    function setVisibility(state: "visible" | "hidden") {
      Object.defineProperty(document, "visibilityState", {
        value: state,
        configurable: true,
      });
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
    }

    function readLiveNow(): number {
      return Number(container.querySelector('[data-testid="live-now"]')!.textContent);
    }

    it("syncs on mount, ticks while visible, pauses while hidden and resyncs on visibilitychange", () => {
      const START_MS = Date.parse("2026-12-28T12:00:00+09:00");
      vi.useFakeTimers();
      vi.setSystemTime(START_MS);
      const originalVisibility = document.visibilityState;
      setVisibility("visible");

      try {
        act(() => {
          root.render(
            <LiveNowProbe referenceNowMs={START_MS - 60_000} intervalMs={1000} />,
          );
        });
        // Mount sync replaces the reference value with Date.now().
        expect(readLiveNow()).toBe(START_MS);

        // Ticks every intervalMs while visible.
        act(() => {
          vi.advanceTimersByTime(1000);
        });
        expect(readLiveNow()).toBe(START_MS + 1000);

        act(() => {
          vi.advanceTimersByTime(2000);
        });
        expect(readLiveNow()).toBe(START_MS + 3000);

        // Paused while hidden: advancing time must not update the value.
        setVisibility("hidden");
        act(() => {
          vi.advanceTimersByTime(5000);
        });
        expect(readLiveNow()).toBe(START_MS + 3000);

        // Returning to visible syncs immediately to Date.now()...
        setVisibility("visible");
        expect(readLiveNow()).toBe(START_MS + 8000);

        // ...and ticking resumes.
        act(() => {
          vi.advanceTimersByTime(1000);
        });
        expect(readLiveNow()).toBe(START_MS + 9000);

        // Unmount cleans up the interval: no further updates or errors.
        act(() => {
          root.unmount();
        });
        act(() => {
          vi.advanceTimersByTime(5000);
        });
        expect(container.querySelector('[data-testid="live-now"]')).toBeNull();
      } finally {
        Object.defineProperty(document, "visibilityState", {
          value: originalVisibility,
          configurable: true,
        });
        vi.useRealTimers();
      }
    });
  });
});
