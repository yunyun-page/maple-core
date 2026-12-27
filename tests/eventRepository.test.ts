import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  computeEventStatusAndDday,
  parseKstDeadlineMs,
  readEventStore,
  sortEventsByUrgency,
} from "@/lib/eventRepository";
import type { MapleEventItem } from "@/lib/eventSchema";

const NOW = Date.parse("2026-01-12T00:00:00+09:00");

function makeEvent(
  overrides: Partial<MapleEventItem> & { noticeId: number },
): MapleEventItem {
  return {
    title: `이벤트 ${overrides.noticeId}`,
    url: `https://maplestory.nexon.com/news/event/${overrides.noticeId}`,
    publishedAt: "2026-01-01",
    eventStart: "2026-01-01T10:00+09:00",
    eventEnd: "2026-01-15T23:59+09:00",
    exchangeEnd: null,
    exchangeEvidence: null,
    summaryLines: [],
    requirements: [],
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("parseKstDeadlineMs", () => {
  it("treats date-only values as end of day in KST", () => {
    expect(parseKstDeadlineMs("2026-01-15", "end")).toBe(
      Date.parse("2026-01-15T23:59:59.999+09:00"),
    );
    expect(parseKstDeadlineMs("2026-01-15", "start")).toBe(
      Date.parse("2026-01-15T00:00:00.000+09:00"),
    );
  });

  it("assumes KST for datetimes without an explicit timezone", () => {
    expect(parseKstDeadlineMs("2026-01-15 23:59", "end")).toBe(
      Date.parse("2026-01-15T23:59:00+09:00"),
    );
    expect(parseKstDeadlineMs(null)).toBeNull();
  });
});

describe("computeEventStatusAndDday", () => {
  it("computes active status and KST calendar D-day", () => {
    const info = computeEventStatusAndDday(
      makeEvent({ noticeId: 1, eventEnd: "2026-01-15" }),
      NOW,
    );
    expect(info.status).toBe("active");
    expect(info.eventDaysLeft).toBe(3);
    expect(info.exchangeDaysLeft).toBeNull();
    expect(info.urgentDaysLeft).toBe(3);
    expect(info.deadlineLabel).toBe("D-3");
  });

  it("keeps date-only events active through the final KST day", () => {
    const info = computeEventStatusAndDday(
      makeEvent({ noticeId: 1, eventEnd: "2026-01-15" }),
      Date.parse("2026-01-15T23:00:00+09:00"),
    );
    expect(info.status).toBe("active");
    expect(info.eventDaysLeft).toBe(0);
    expect(info.deadlineLabel).toBe("D-DAY");
  });

  it("detects exchange_only when reward claim outlives the event", () => {
    const info = computeEventStatusAndDday(
      makeEvent({
        noticeId: 2,
        eventEnd: "2026-01-10T23:59+09:00",
        exchangeEnd: "2026-01-15T23:59:00+09:00",
      }),
      NOW,
    );
    expect(info.status).toBe("exchange_only");
    expect(info.eventDaysLeft).toBe(-2);
    expect(info.exchangeDaysLeft).toBe(3);
    expect(info.urgentDaysLeft).toBe(3);
    expect(info.deadlineLabel).toBe("보상 수령 D-3");
  });

  it("marks events ended once both event and exchange deadlines pass", () => {
    const info = computeEventStatusAndDday(
      makeEvent({
        noticeId: 3,
        eventEnd: "2026-01-05T23:59+09:00",
        exchangeEnd: "2026-01-10T23:59:00+09:00",
      }),
      NOW,
    );
    expect(info.status).toBe("ended");
    expect(info.urgentDaysLeft).toBeNull();
    expect(info.deadlineLabel).toBe("종료");
  });

  it("treats missing eventEnd as ongoing", () => {
    const info = computeEventStatusAndDday(
      makeEvent({ noticeId: 4, eventEnd: null }),
      NOW,
    );
    expect(info.status).toBe("active");
    expect(info.eventDaysLeft).toBeNull();
    expect(info.deadlineLabel).toBe("진행 중");
  });
});

describe("sortEventsByUrgency", () => {
  it("orders exchange_only first, then active, then most recently ended", () => {
    const events = [
      makeEvent({ noticeId: 10, eventEnd: "2026-01-01T23:59+09:00" }), // ended old
      makeEvent({ noticeId: 20, eventEnd: "2026-01-20T23:59+09:00" }), // active later
      makeEvent({
        noticeId: 30,
        eventEnd: "2026-01-10T23:59+09:00",
        exchangeEnd: "2026-01-18T23:59+09:00",
      }), // exchange_only later
      makeEvent({ noticeId: 40, eventEnd: null }), // active ongoing
      makeEvent({
        noticeId: 50,
        eventEnd: "2026-01-09T23:59+09:00",
        exchangeEnd: "2026-01-14T23:59+09:00",
      }), // exchange_only sooner
      makeEvent({ noticeId: 60, eventEnd: "2026-01-14T23:59+09:00" }), // active sooner
      makeEvent({ noticeId: 70, eventEnd: "2026-01-09T23:59+09:00" }), // ended recent
    ];
    const snapshot = [...events];

    const sorted = sortEventsByUrgency(events, NOW);
    expect(sorted.map((e) => e.noticeId)).toEqual([50, 30, 60, 20, 40, 70, 10]);
    expect(events).toEqual(snapshot);
  });
});

describe("readEventStore", () => {
  it("falls back to an empty store on ENOENT", async () => {
    const store = await readEventStore(path.resolve("data/events/__missing__.json"));
    expect(store).toEqual({ updatedAt: "", events: [] });
  });

  it("reads and validates the committed event store", async () => {
    const store = await readEventStore(
      path.resolve("data/events/events.json"),
    );
    expect(typeof store.updatedAt).toBe("string");
    expect(store.updatedAt.length).toBeGreaterThan(0);
    expect(Array.isArray(store.events)).toBe(true);
  });
});
