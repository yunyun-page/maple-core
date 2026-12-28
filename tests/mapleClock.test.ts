import { describe, expect, it } from "vitest";
import type { MapleEventItem } from "@/lib/eventSchema";
import {
  computeEventTimelineProgress,
  computeMapleClockSnapshot,
  findSundayMapleEvent,
  formatCountdownKorean,
  formatCountdownPrecise,
  SUNDAY_WEEK_LABELS,
  WEEKLY_CYCLE_LABELS,
} from "@/lib/mapleClock";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

// 2026-12-23 is a Wednesday, 12-24 Thursday, 12-26 Saturday, 12-27 Sunday (KST).
const WEDNESDAY_22_30_KST = Date.parse("2026-12-23T22:30:00+09:00");
const THURSDAY_00_30_KST = Date.parse("2026-12-24T00:30:00+09:00");
const SATURDAY_12_00_KST = Date.parse("2026-12-26T12:00:00+09:00");
const SUNDAY_10_00_KST = Date.parse("2026-12-27T10:00:00+09:00");
const MONDAY_12_00_KST = Date.parse("2026-12-28T12:00:00+09:00");

/** Percentages may be rounded or floored by the implementation; allow ±1. */
function expectPctNear(actual: number, expected: number) {
  expect(actual).toBeGreaterThanOrEqual(expected - 1);
  expect(actual).toBeLessThanOrEqual(expected + 1);
}

describe("formatCountdownKorean", () => {
  it("formats days and hours for >= 1 day remaining", () => {
    expect(formatCountdownKorean(2 * DAY_MS + 3 * HOUR_MS + 30 * MINUTE_MS)).toBe(
      "2일 3시간",
    );
    expect(formatCountdownKorean(26 * HOUR_MS)).toBe("1일 2시간");
  });

  it("formats hours and minutes for >= 1 hour remaining", () => {
    expect(formatCountdownKorean(2 * HOUR_MS + 15 * MINUTE_MS)).toBe("2시간 15분");
    expect(formatCountdownKorean(90 * MINUTE_MS)).toBe("1시간 30분");
  });

  it("formats minutes only for < 1 hour remaining", () => {
    expect(formatCountdownKorean(45 * MINUTE_MS)).toBe("45분");
    expect(formatCountdownKorean(0)).toBe("0분");
  });

  it("clamps negative remaining time to 0분", () => {
    expect(formatCountdownKorean(-1)).toBe("0분");
    expect(formatCountdownKorean(-HOUR_MS)).toBe("0분");
  });
});

describe("computeMapleClockSnapshot", () => {
  it("reports Wednesday 22:30 KST as <24h before the Thursday weekly reset", () => {
    const snapshot = computeMapleClockSnapshot(WEDNESDAY_22_30_KST);

    expect(snapshot.nowMs).toBe(WEDNESDAY_22_30_KST);
    expect(snapshot.isWeeklyResetSoon).toBe(true);
    expect(snapshot.weeklyResetRemainingMs).toBe(90 * MINUTE_MS);
    expect(snapshot.weeklyResetLabel).toBe("1시간 30분");
    expect(snapshot.dailyResetRemainingMs).toBe(90 * MINUTE_MS);
    expect(snapshot.dailyResetLabel).toBe("1시간 30분");
    expect(snapshot.isSundayKst).toBe(false);
    expect(snapshot.sundayStatusLabel).toBe("일요일까지 D-4");
  });

  it("rolls Thursday 00:30 KST over to ~6d 23h remaining until the next Thursday reset", () => {
    const snapshot = computeMapleClockSnapshot(THURSDAY_00_30_KST);

    expect(snapshot.isWeeklyResetSoon).toBe(false);
    expect(snapshot.weeklyResetRemainingMs).toBe(6 * DAY_MS + 23 * HOUR_MS + 30 * MINUTE_MS);
    expect(snapshot.weeklyResetLabel).toBe("6일 23시간");
    expect(snapshot.dailyResetLabel).toBe("23시간 30분");
    expect(snapshot.isSundayKst).toBe(false);
    expect(snapshot.sundayStatusLabel).toBe("일요일까지 D-3");
  });

  it("reports Saturday as the day before Sunday Maple", () => {
    const snapshot = computeMapleClockSnapshot(SATURDAY_12_00_KST);

    expect(snapshot.isSundayKst).toBe(false);
    expect(snapshot.sundayStatusLabel).toBe("이번 주 일요일 예정");
    expect(snapshot.sundayRemainingMs).toBeGreaterThan(0);
  });

  it("reports Sunday KST as Sunday Maple in progress until 23:59", () => {
    const snapshot = computeMapleClockSnapshot(SUNDAY_10_00_KST);

    expect(snapshot.isSundayKst).toBe(true);
    expect(snapshot.sundayStatusLabel).toBe("오늘 진행 중 (23:59 마감)");
    expect(snapshot.sundayRemainingMs).toBeGreaterThan(0);
    expect(snapshot.sundayRemainingMs).toBeLessThanOrEqual(DAY_MS);
  });
});

describe("computeEventTimelineProgress", () => {
  it("reports a mid-way active event at ~50% with no exchange extension", () => {
    const progress = computeEventTimelineProgress(
      {
        eventStart: "2026-12-01T09:00:00+09:00",
        eventEnd: "2026-12-21T09:00:00+09:00",
        exchangeEnd: null,
      },
      Date.parse("2026-12-11T09:00:00+09:00"),
    );

    expect(progress.phase).toBe("active");
    expect(progress.percent).not.toBeNull();
    expect(progress.percent!).toBeGreaterThanOrEqual(49);
    expect(progress.percent!).toBeLessThanOrEqual(51);
    expect(progress.eventPortionPct).toBe(100);
    expect(progress.hasExchangeExtension).toBe(false);
    expect(progress.exchangeShortLabel).toBeNull();
    expect(progress.periodShortLabel).toMatch(/\d{2}\.\d{2} ~ \d{2}\.\d{2}/);
  });

  it("reports an event ending within ~2 days as urgent", () => {
    const progress = computeEventTimelineProgress(
      {
        eventStart: "2026-12-20T09:00:00+09:00",
        eventEnd: "2026-12-30T23:59:00+09:00",
        exchangeEnd: null,
      },
      Date.parse("2026-12-28T12:00:00+09:00"),
    );

    expect(progress.phase).toBe("urgent");
  });

  it("reports an exchange-only event with a partial event portion and exchange label", () => {
    const progress = computeEventTimelineProgress(
      {
        eventStart: "2026-12-01T09:00:00+09:00",
        eventEnd: "2026-12-20T23:59:00+09:00",
        exchangeEnd: "2026-12-29T23:59:00+09:00",
      },
      Date.parse("2026-12-28T12:00:00+09:00"),
    );

    expect(progress.phase).toBe("exchange_only");
    expect(progress.hasExchangeExtension).toBe(true);
    expect(progress.eventPortionPct).toBeLessThan(100);
    expect(progress.eventPortionPct).toBeGreaterThan(0);
    expect(progress.percent).not.toBeNull();
    expect(progress.exchangeShortLabel).not.toBeNull();
    expect(progress.exchangeShortLabel!).toMatch(/^교환 ~/);
    expect(progress.exchangeShortLabel!).toContain("12.29");
  });

  it("returns null percent when eventStart is missing", () => {
    const progress = computeEventTimelineProgress(
      {
        eventStart: null,
        eventEnd: "2027-01-20T23:59:00+09:00",
        exchangeEnd: null,
      },
      Date.parse("2026-12-28T12:00:00+09:00"),
    );

    expect(progress.percent).toBeNull();
  });

  it("reports an ended event once the event (and any exchange) period has passed", () => {
    const progress = computeEventTimelineProgress(
      {
        eventStart: "2026-12-01T09:00:00+09:00",
        eventEnd: "2026-12-10T23:59:00+09:00",
        exchangeEnd: null,
      },
      Date.parse("2026-12-28T12:00:00+09:00"),
    );

    expect(progress.phase).toBe("ended");
  });
});

function makeSundayEvent(overrides: Partial<MapleEventItem>): MapleEventItem {
  return {
    noticeId: 900,
    sourceBoard: "event",
    eventCategory: "game",
    title: "썬데이 메이플",
    url: "https://maplestory.nexon.com/News/Event/900",
    publishedAt: "2026-12-20",
    eventStart: "2026-12-27T00:00:00+09:00",
    eventEnd: "2026-12-27T23:59:00+09:00",
    exchangeEnd: null,
    exchangeEvidence: null,
    summaryLines: [],
    tasks: [],
    specRewards: [],
    requirements: [],
    summarySource: "ai",
    archivedAt: null,
    updatedAt: "2026-12-27T00:00:00.000Z",
    ...overrides,
  };
}

describe("findSundayMapleEvent", () => {
  it("finds the first non-ended Sunday Maple event, skipping ended matches", () => {
    const endedSunday = makeSundayEvent({
      noticeId: 901,
      title: "지난 썬데이 메이플 이벤트",
      eventStart: "2026-12-20T00:00:00+09:00",
      eventEnd: "2026-12-20T23:59:00+09:00",
    });
    const activeSunday = makeSundayEvent({
      noticeId: 902,
      title: "이번 주 썬데이 메이플 진행 중",
    });
    const laterEnglish = makeSundayEvent({
      noticeId: 903,
      title: "Sunday Maple bonus",
    });

    const found = findSundayMapleEvent(
      [endedSunday, activeSunday, laterEnglish],
      SUNDAY_10_00_KST,
    );

    expect(found?.noticeId).toBe(902);
  });

  it("matches English Sunday Maple titles case-insensitively", () => {
    const englishSunday = makeSundayEvent({
      noticeId: 904,
      title: "SUNDAY MAPLE celebration",
    });

    const found = findSundayMapleEvent([englishSunday], SUNDAY_10_00_KST);

    expect(found?.noticeId).toBe(904);
  });

  it("returns null when no active Sunday Maple event exists", () => {
    const endedSunday = makeSundayEvent({
      noticeId: 905,
      eventStart: "2026-12-20T00:00:00+09:00",
      eventEnd: "2026-12-20T23:59:00+09:00",
    });
    const unrelated = makeSundayEvent({
      noticeId: 906,
      title: "일반 주말 이벤트",
    });

    expect(findSundayMapleEvent([endedSunday, unrelated], SUNDAY_10_00_KST)).toBeNull();
    expect(findSundayMapleEvent([], SUNDAY_10_00_KST)).toBeNull();
  });
});

describe("formatCountdownPrecise", () => {
  const SECOND_MS = 1000;

  it("formats days, hours and zero-padded minutes for >= 1 day remaining", () => {
    expect(formatCountdownPrecise(2 * DAY_MS + 3 * HOUR_MS + 5 * MINUTE_MS)).toBe(
      "2일 3시간 05분",
    );
    expect(formatCountdownPrecise(DAY_MS)).toBe("1일 0시간 00분");
    expect(formatCountdownPrecise(26 * HOUR_MS + 30 * MINUTE_MS)).toBe("1일 2시간 30분");
  });

  it("formats hours, zero-padded minutes and zero-padded seconds for >= 1 hour remaining", () => {
    expect(formatCountdownPrecise(2 * HOUR_MS + 5 * MINUTE_MS + 9 * SECOND_MS)).toBe(
      "2시간 05분 09초",
    );
    expect(formatCountdownPrecise(HOUR_MS)).toBe("1시간 00분 00초");
    expect(formatCountdownPrecise(90 * MINUTE_MS)).toBe("1시간 30분 00초");
  });

  it("formats minutes and zero-padded seconds for >= 1 minute remaining", () => {
    expect(formatCountdownPrecise(5 * MINUTE_MS + 9 * SECOND_MS)).toBe("5분 09초");
    expect(formatCountdownPrecise(MINUTE_MS)).toBe("1분 00초");
    expect(formatCountdownPrecise(45 * MINUTE_MS + 30 * SECOND_MS)).toBe("45분 30초");
  });

  it("formats seconds only for < 1 minute remaining", () => {
    expect(formatCountdownPrecise(9 * SECOND_MS)).toBe("9초");
    expect(formatCountdownPrecise(59 * SECOND_MS)).toBe("59초");
    expect(formatCountdownPrecise(0)).toBe("0초");
  });

  it("clamps negative and NaN remaining time to 0초", () => {
    expect(formatCountdownPrecise(-1)).toBe("0초");
    expect(formatCountdownPrecise(-HOUR_MS)).toBe("0초");
    expect(formatCountdownPrecise(Number.NaN)).toBe("0초");
  });
});

describe("weekly / sunday week labels", () => {
  it("WEEKLY_CYCLE_LABELS runs Thursday..Wednesday and SUNDAY_WEEK_LABELS runs Monday..Sunday", () => {
    expect([...WEEKLY_CYCLE_LABELS]).toEqual(["목", "금", "토", "일", "월", "화", "수"]);
    expect(WEEKLY_CYCLE_LABELS[0]).toBe("목");
    expect([...SUNDAY_WEEK_LABELS]).toEqual(["월", "화", "수", "목", "금", "토", "일"]);
    expect(SUNDAY_WEEK_LABELS[0]).toBe("월");
    expect(SUNDAY_WEEK_LABELS[SUNDAY_WEEK_LABELS.length - 1]).toBe("일");
  });
});

describe("computeMapleClockSnapshot precision fields", () => {
  it("Wednesday 22:30 KST: end of the Thu..Wed weekly cycle, mid Mon..Sun week", () => {
    const snapshot = computeMapleClockSnapshot(WEDNESDAY_22_30_KST);

    expect(snapshot.kstDayOfWeek).toBe(3); // Wednesday
    expectPctNear(snapshot.dailyProgressPct, 94); // 22.5h / 24h
    expectPctNear(snapshot.weeklyProgressPct, 99); // 166.5h / 168h since Thursday
    expect(snapshot.weeklyDayIndex).toBe(6); // Wed is the last Thu-cycle day
    expect(snapshot.sundayWeekDayIndex).toBe(2); // Mon=0, Tue=1, Wed=2
    expectPctNear(snapshot.sundayProgressPct, 42); // 70.5h / 168h since Monday
    expect(snapshot.dailyResetPreciseLabel).toBe("1시간 30분 00초");
    expect(snapshot.weeklyResetPreciseLabel).toBe("1시간 30분 00초");
  });

  it("Thursday 00:30 KST: weekly cycle just reset, daily progress near zero", () => {
    const snapshot = computeMapleClockSnapshot(THURSDAY_00_30_KST);

    expect(snapshot.kstDayOfWeek).toBe(4); // Thursday
    expectPctNear(snapshot.dailyProgressPct, 2); // 0.5h / 24h
    expectPctNear(snapshot.weeklyProgressPct, 0); // 0.5h / 168h since Thursday
    expect(snapshot.weeklyDayIndex).toBe(0); // Thursday starts the cycle
    expect(snapshot.sundayWeekDayIndex).toBe(3); // Mon=0 .. Thu=3
    expectPctNear(snapshot.sundayProgressPct, 43); // 72.5h / 168h since Monday
    expect(snapshot.dailyResetPreciseLabel).toBe("23시간 30분 00초");
    expect(snapshot.weeklyResetPreciseLabel).toBe("6일 23시간 30분");
  });

  it("Saturday 12:00 KST: weekly cycle at 2/7, Sunday week at 5/7", () => {
    const snapshot = computeMapleClockSnapshot(SATURDAY_12_00_KST);

    expect(snapshot.kstDayOfWeek).toBe(6); // Saturday
    expectPctNear(snapshot.dailyProgressPct, 50); // 12h / 24h
    expectPctNear(snapshot.weeklyProgressPct, 36); // 60h / 168h since Thursday
    expect(snapshot.weeklyDayIndex).toBe(2); // Thu=0, Fri=1, Sat=2
    expect(snapshot.sundayWeekDayIndex).toBe(5); // Mon=0 .. Sat=5
    expectPctNear(snapshot.sundayProgressPct, 79); // 132h / 168h since Monday
    expect(snapshot.dailyResetPreciseLabel).toBe("12시간 00분 00초");
    expect(snapshot.weeklyResetPreciseLabel).toBe("4일 12시간 00분");
  });

  it("Sunday 10:00 KST: Sunday-week index is last (6) with progress near the end", () => {
    const snapshot = computeMapleClockSnapshot(SUNDAY_10_00_KST);

    expect(snapshot.kstDayOfWeek).toBe(0); // Sunday
    expectPctNear(snapshot.dailyProgressPct, 42); // 10h / 24h
    expectPctNear(snapshot.weeklyProgressPct, 49); // 82h / 168h since Thursday
    expect(snapshot.weeklyDayIndex).toBe(3); // Thu=0, Fri=1, Sat=2, Sun=3
    expect(snapshot.sundayWeekDayIndex).toBe(6); // Mon=0 .. Sun=6
    expectPctNear(snapshot.sundayProgressPct, 92); // 154h / 168h since Monday
    expect(snapshot.dailyResetPreciseLabel).toBe("14시간 00분 00초");
    expect(snapshot.weeklyResetPreciseLabel).toBe("3일 14시간 00분");
  });

  it("Monday 12:00 KST: Sunday week just restarted, weekly cycle near its end", () => {
    const snapshot = computeMapleClockSnapshot(MONDAY_12_00_KST);

    expect(snapshot.kstDayOfWeek).toBe(1); // Monday
    expectPctNear(snapshot.dailyProgressPct, 50); // 12h / 24h
    expectPctNear(snapshot.weeklyProgressPct, 64); // 108h / 168h since Thursday
    expect(snapshot.weeklyDayIndex).toBe(4); // Thu=0 .. Mon=4
    expect(snapshot.sundayWeekDayIndex).toBe(0); // Monday starts the Mon..Sun week
    expectPctNear(snapshot.sundayProgressPct, 7); // 12h / 168h since Monday
    expect(snapshot.dailyResetPreciseLabel).toBe("12시간 00분 00초");
    expect(snapshot.weeklyResetPreciseLabel).toBe("2일 12시간 00분");
  });

  it("keeps every percentage field within 0..100 across the week", () => {
    for (const ts of [
      WEDNESDAY_22_30_KST,
      THURSDAY_00_30_KST,
      SATURDAY_12_00_KST,
      SUNDAY_10_00_KST,
      MONDAY_12_00_KST,
    ]) {
      const snapshot = computeMapleClockSnapshot(ts);
      for (const pct of [
        snapshot.dailyProgressPct,
        snapshot.weeklyProgressPct,
        snapshot.sundayProgressPct,
      ]) {
        expect(pct).toBeGreaterThanOrEqual(0);
        expect(pct).toBeLessThanOrEqual(100);
      }
      expect(snapshot.dailyResetPreciseLabel.length).toBeGreaterThan(0);
      expect(snapshot.weeklyResetPreciseLabel.length).toBeGreaterThan(0);
    }
  });
});
