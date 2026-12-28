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

/** Parses the numeric factor out of the `--gauge-scale` CSS custom property. */
function parseGaugeScale(el: Element | null): number | null {
  if (!el) return null;
  const style = (el as HTMLElement).style;
  const direct = style.getPropertyValue("--gauge-scale").trim();
  const directMatch = /^([\d.]+)$/.exec(direct);
  if (directMatch) return Number(directMatch[1]);
  const match = /--gauge-scale\s*:\s*([\d.]+)/.exec(style.cssText ?? "");
  return match ? Number(match[1]) : null;
}

/** Mocks a 200px-wide track rect so pointer scrub ratios are deterministic. */
function mockGaugeRect(el: Element): void {
  const rect = {
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    width: 200,
    height: 8,
    right: 200,
    bottom: 8,
    toJSON: () => ({}),
  } as unknown as DOMRect;
  (el as HTMLElement).getBoundingClientRect = () => rect;
}

function dispatchPointer(
  el: Element,
  type: string,
  clientX = 0,
  pointer?: { pointerId: number; pointerType?: string },
): void {
  act(() => {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX,
    });
    if (pointer) {
      Object.defineProperties(event, {
        pointerId: { value: pointer.pointerId },
        pointerType: { value: pointer.pointerType ?? "mouse" },
      });
    }
    el.dispatchEvent(event);
  });
}

/**
 * Fires a pointer scrub at `clientX` over a gauge bar (200px-wide mock rect).
 * Falls back to dispatching on the fill child if the bar itself does not
 * surface a scrub tooltip (handlers may live on either element).
 */
function firePointerScrub(
  container: HTMLElement,
  bar: Element,
  clientX: number,
): void {
  mockGaugeRect(bar);
  const fill = bar.querySelector(".time-gauge-fill");
  if (fill) mockGaugeRect(fill);
  dispatchPointer(bar, "pointermove", clientX);
  dispatchPointer(bar, "pointerover", clientX);
  if (!container.querySelector('[data-scrub-tooltip="true"]') && fill) {
    dispatchPointer(fill, "pointermove", clientX);
    dispatchPointer(fill, "pointerover", clientX);
  }
}

/** Fires the pointer-leave variants so scrub state clears regardless of handler shape. */
function firePointerLeave(bar: Element): void {
  const targets = [bar, bar.querySelector(".time-gauge-fill")].filter(
    (el): el is Element => el !== null,
  );
  for (const target of targets) {
    for (const type of ["pointerleave", "pointerout", "mouseleave", "mouseout"]) {
      dispatchPointer(target, type, 0);
    }
  }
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

    it("omits shimmer and only renders beacons for live/urgent tones", () => {
      const tones = ["default", "urgent", "exchange", "live"] as const;
      for (const tone of tones) {
        act(() => {
          root.render(
            <InteractiveTimeGauge
              percent={50}
              ariaLabel={`${tone} 게이지`}
              tone={tone}
              showBeacon
            />,
          );
        });
        expect(container.querySelector(".time-gauge-fill")!.getAttribute("data-tone")).toBe(tone);
        expect(container.querySelector(".time-gauge-shimmer")).toBeNull();
        const beacon = container.querySelector(".time-gauge-beacon-anchor");
        if (tone === "live" || tone === "urgent") {
          expect(beacon).not.toBeNull();
        } else {
          expect(beacon).toBeNull();
        }
      }

      act(() => {
        root.render(
          <InteractiveTimeGauge
            percent={50}
            ariaLabel="비컨 비활성 게이지"
            tone="live"
            showBeacon={false}
          />,
        );
      });
      expect(container.querySelector(".time-gauge-beacon-anchor")).toBeNull();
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

    it('sets data-in-view="true" and --gauge-scale for the fill-up entrance animation', () => {
      // No IntersectionObserver available in this case: defaults to "true".
      vi.stubGlobal("IntersectionObserver", undefined);
      act(() => {
        root.render(<InteractiveTimeGauge percent={42} ariaLabel="입장 애니메이션 게이지" />);
      });

      const bar = container.querySelector('[role="progressbar"]');
      expect(bar).not.toBeNull();
      expect(bar!.getAttribute("data-in-view")).toBe("true");

      const fill = container.querySelector(".time-gauge-fill");
      expect(fill).not.toBeNull();
      expect(parseScaleX(fill)).toBeCloseTo(0.42, 5);
      const gaugeScale = parseGaugeScale(fill);
      expect(gaugeScale).not.toBeNull();
      expect(gaugeScale!).toBeCloseTo(0.42, 5);
    });

    it('starts data-in-view="false" with IntersectionObserver and flips to "true" when intersecting', () => {
      const instances: MockIntersectionObserver[] = [];

      class MockIntersectionObserver {
        target: Element | null = null;

        constructor(private readonly callback: IntersectionObserverCallback) {
          instances.push(this);
        }

        observe(target: Element): void {
          this.target = target;
        }

        unobserve(_target: Element): void {
          this.target = null;
        }

        disconnect(): void {
          this.target = null;
        }

        takeRecords(): IntersectionObserverEntry[] {
          return [];
        }

        trigger(isIntersecting: boolean): void {
          const entry = {
            isIntersecting,
            intersectionRatio: isIntersecting ? 1 : 0,
            target: this.target,
          } as IntersectionObserverEntry;
          this.callback([entry], this as unknown as IntersectionObserver);
        }
      }

      vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);

      act(() => {
        root.render(<InteractiveTimeGauge percent={42} ariaLabel="뷰포트 게이지" />);
      });

      const bar = container.querySelector('[role="progressbar"]');
      expect(bar).not.toBeNull();
      expect(bar!.getAttribute("data-in-view")).toBe("false");
      expect(instances.length).toBeGreaterThanOrEqual(1);

      act(() => {
        instances[0]!.trigger(true);
      });
      expect(bar!.getAttribute("data-in-view")).toBe("true");
    });

    it("renders scrub cursor/tooltip on pointermove with formatScrubLabel and clears on pointerleave", () => {
      vi.stubGlobal("IntersectionObserver", undefined);
      const formatScrubLabel = vi.fn(
        (ratio: number): string => `scrub ${Math.round(ratio * 100)}%`,
      );
      act(() => {
        root.render(
          <InteractiveTimeGauge
            percent={20}
            ariaLabel="스크럽 게이지"
            formatScrubLabel={formatScrubLabel}
          />,
        );
      });

      const bar = container.querySelector('[role="progressbar"]');
      expect(bar).not.toBeNull();
      expect(container.querySelector('[data-scrub-cursor="true"]')).toBeNull();
      expect(container.querySelector('[data-scrub-tooltip="true"]')).toBeNull();

      // 100px into a 200px-wide bar => ratio 0.5.
      firePointerScrub(container, bar!, 100);

      expect(formatScrubLabel).toHaveBeenCalledWith(0.5);
      expect(container.querySelector('[data-scrub-cursor="true"]')).not.toBeNull();
      const tooltip = container.querySelector('[data-scrub-tooltip="true"]');
      expect(tooltip).not.toBeNull();
      expect(tooltip!.textContent).toContain("scrub 50%");

      firePointerLeave(bar!);
      expect(container.querySelector('[data-scrub-cursor="true"]')).toBeNull();
      expect(container.querySelector('[data-scrub-tooltip="true"]')).toBeNull();
    });

    it("updates scrub transforms directly and manages pointer capture", () => {
      vi.stubGlobal("IntersectionObserver", undefined);
      const formatScrubLabel = vi.fn((): string => "same scrub label");
      act(() => {
        root.render(
          <InteractiveTimeGauge
            percent={20}
            ariaLabel="DOM 스크럽 게이지"
            formatScrubLabel={formatScrubLabel}
          />,
        );
      });

      const bar = container.querySelector<HTMLElement>('[role="progressbar"]');
      expect(bar).not.toBeNull();
      expect(bar!.classList.contains("touch-none")).toBe(true);
      mockGaugeRect(bar!);

      dispatchPointer(bar!, "pointermove", 50);
      const cursor = container.querySelector<HTMLElement>(
        '[data-scrub-cursor="true"]',
      );
      const tooltip = container.querySelector<HTMLElement>(
        '[data-scrub-tooltip="true"]',
      );
      expect(cursor).not.toBeNull();
      expect(tooltip).not.toBeNull();
      expect(cursor!.style.transform).toBe(
        "translate3d(50px, 0, 0) translateX(-50%)",
      );
      expect(tooltip!.style.transform).toBe(
        "translate3d(50px, 0, 0) translateX(-50%)",
      );

      dispatchPointer(bar!, "pointermove", 150);
      expect(container.querySelector('[data-scrub-cursor="true"]')).toBe(cursor);
      expect(cursor!.style.transform).toBe(
        "translate3d(150px, 0, 0) translateX(-50%)",
      );
      expect(tooltip!.style.transform).toBe(
        "translate3d(150px, 0, 0) translateX(-50%)",
      );
      expect(tooltip!.textContent).toBe("same scrub label");

      const setPointerCapture = vi.fn();
      const releasePointerCapture = vi.fn();
      Object.assign(bar!, {
        setPointerCapture,
        releasePointerCapture,
        hasPointerCapture: vi.fn(() => true),
      });
      dispatchPointer(bar!, "pointerdown", 50, { pointerId: 7 });
      expect(setPointerCapture).toHaveBeenCalledWith(7);
      dispatchPointer(bar!, "pointerup", 150, { pointerId: 7 });
      expect(releasePointerCapture).toHaveBeenCalledWith(7);
      firePointerLeave(bar!);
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

    it("scrub tooltip shows the midpoint date at 50% and 보상 교환 inside the exchange tail", () => {
      vi.stubGlobal("IntersectionObserver", undefined);
      const event = makeGaugeEvent({
        title: "스크럽 이벤트",
        eventStart: "2026-12-01T09:00:00+09:00",
        eventEnd: "2026-12-21T09:00:00+09:00",
        exchangeEnd: null,
      });
      act(() => {
        root.render(
          <EventTimelineGauge
            event={event}
            nowMs={Date.parse("2026-12-11T09:00:00+09:00")}
          />,
        );
      });

      let bar = progressbars(container)[0]!;
      expect(bar).toBeDefined();
      // Midpoint of 12.01 09:00 ~ 12.21 09:00 is 12.11.
      firePointerScrub(container, bar, 100);
      let tooltip = container.querySelector('[data-scrub-tooltip="true"]');
      expect(tooltip).not.toBeNull();
      expect(tooltip!.textContent).toContain("12.11");
      expect(tooltip!.textContent).toContain("50%");
      expect(tooltip!.textContent).not.toContain("보상 교환");
      firePointerLeave(bar);
      expect(container.querySelector('[data-scrub-tooltip="true"]')).toBeNull();

      // Exchange tail: event portion ends 12.11, exchange runs to 12.21.
      const exchangeEvent = makeGaugeEvent({
        title: "교환 연장 이벤트",
        eventStart: "2026-12-01T09:00:00+09:00",
        eventEnd: "2026-12-11T09:00:00+09:00",
        exchangeEnd: "2026-12-21T09:00:00+09:00",
      });
      act(() => {
        root.render(
          <EventTimelineGauge
            event={exchangeEvent}
            nowMs={Date.parse("2026-12-06T09:00:00+09:00")}
          />,
        );
      });

      bar = progressbars(container)[0]!;
      // 180px / 200px = 0.9, inside the exchange-only tail (past 50%).
      firePointerScrub(container, bar, 180);
      tooltip = container.querySelector('[data-scrub-tooltip="true"]');
      expect(tooltip).not.toBeNull();
      expect(tooltip!.textContent).toContain("보상 교환");
      expect(tooltip!.textContent).toMatch(/\d{2}\.\d{2}/);
      firePointerLeave(bar);
      expect(container.querySelector('[data-scrub-tooltip="true"]')).toBeNull();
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

    it("M6: tapping a day cell with pointerType touch reveals the day hint and toggles it off", () => {
      act(() => {
        root.render(<MapleResetClockStrip nowMs={MONDAY_NOON_KST} variant="home" />);
      });
      const cell = container.querySelector(".time-gauge-day-cell");
      expect(cell).not.toBeNull();
      expect(container.querySelector('[data-day-hint="true"]')).toBeNull();
      dispatchPointer(cell!, "pointerdown", 0, { pointerId: 1, pointerType: "mouse" });
      expect(container.querySelector('[data-day-hint="true"]')).toBeNull();
      dispatchPointer(cell!, "pointerdown", 0, { pointerId: 2, pointerType: "touch" });
      const hint = container.querySelector('[data-day-hint="true"]');
      expect(hint).not.toBeNull();
      expect(hint!.textContent).toContain("목요일 00:00");
      dispatchPointer(cell!, "pointerdown", 0, { pointerId: 3, pointerType: "touch" });
      expect(container.querySelector('[data-day-hint="true"]')).toBeNull();
    });

    it("M8: MapleResetClockStrip ticks its precise countdown every second without prop changes", () => {
      vi.useFakeTimers();
      vi.setSystemTime(MONDAY_NOON_KST);
      const originalVisibility = document.visibilityState;
      Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
      try {
        act(() => {
          root.render(<MapleResetClockStrip nowMs={MONDAY_NOON_KST} variant="home" />);
        });
        expect(container.textContent).toContain("12시간 00분 00초");
        act(() => { vi.advanceTimersByTime(1000); });
        expect(container.textContent).toContain("11시간 59분 59초");
        expect(container.textContent).not.toContain("12시간 00분 00초");
        act(() => { vi.advanceTimersByTime(1000); });
        expect(container.textContent).toContain("11시간 59분 58초");
      } finally {
        Object.defineProperty(document, "visibilityState", { value: originalVisibility, configurable: true });
        vi.useRealTimers();
      }
    });

    it("scrub previews show weekly/day KST times and hovering Friday exposes the 10:00 notice hint", () => {
      vi.stubGlobal("IntersectionObserver", undefined);
      act(() => {
        root.render(<MapleResetClockStrip nowMs={MONDAY_NOON_KST} variant="home" />);
      });

      const barByLabel = (label: string): Element | null =>
        container.querySelector(
          `[role="progressbar"][aria-label="${label}"]`,
        );

      // Weekly reset gauge: midpoint of the Thu-start week is a day label + time + 50%.
      const weeklyBar = barByLabel("주간 초기화 진행률");
      expect(weeklyBar).not.toBeNull();
      firePointerScrub(container, weeklyBar!, 100);
      let tooltip = container.querySelector('[data-scrub-tooltip="true"]');
      expect(tooltip).not.toBeNull();
      expect(tooltip!.textContent).toMatch(/[목금토일월화수]/);
      expect(tooltip!.textContent).toMatch(/\d{1,2}:\d{2}/);
      expect(tooltip!.textContent).toContain("50%");
      firePointerLeave(weeklyBar!);
      expect(container.querySelector('[data-scrub-tooltip="true"]')).toBeNull();

      // Daily reset gauge: midpoint of the KST day is 12:00 KST at 50%.
      const dailyBar = barByLabel("일일 초기화 진행률");
      expect(dailyBar).not.toBeNull();
      firePointerScrub(container, dailyBar!, 100);
      tooltip = container.querySelector('[data-scrub-tooltip="true"]');
      expect(tooltip).not.toBeNull();
      expect(tooltip!.textContent).toContain("12:00");
      expect(tooltip!.textContent).toContain("KST");
      expect(tooltip!.textContent).toContain("50%");
      firePointerLeave(dailyBar!);
      expect(container.querySelector('[data-scrub-tooltip="true"]')).toBeNull();

      // Friday cell in the Sunday week step bar exposes the Friday 10:00 notice hint.
      const sundayBar = container.querySelector(
        '[aria-label="썬데이 메이플 주간 진행률"]',
      );
      expect(sundayBar).not.toBeNull();
      const fridayLabel = Array.from(sundayBar!.querySelectorAll("*")).find(
        (el) => el.childElementCount === 0 && el.textContent?.trim() === "금",
      );
      expect(fridayLabel).toBeDefined();
      const fridayCell = fridayLabel!.parentElement ?? fridayLabel!;
      for (const target of [fridayLabel!, fridayCell]) {
        for (const type of [
          "pointerover",
          "pointerenter",
          "mouseover",
          "mouseenter",
          "focusin",
          "focus",
        ]) {
          dispatchPointer(target, type, 0);
        }
      }
      act(() => {
        (fridayCell as HTMLElement).focus?.();
        (fridayLabel! as HTMLElement).focus?.();
      });

      const hintEl = container.querySelector('[data-day-hint="true"]');
      const hintText =
        hintEl?.textContent?.trim() ||
        Array.from(sundayBar!.querySelectorAll("[title]"))
          .map((el) => el.getAttribute("title") ?? "")
          .join(" ");
      expect(hintText).toMatch(/10:00|10시|공지/);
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
