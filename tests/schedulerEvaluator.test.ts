import { describe, expect, it } from "vitest";
import {
  FAIL_SAFE_SKIP_ERROR_CODES,
  evaluateSchedulerState,
  formatKstFreshnessDisclaimer,
  type SchedulerCharacterStatePayload,
} from "@/lib/schedulerEvaluator";

describe("schedulerEvaluator fail-safe behavior", () => {
  it("defines all mandatory fail-safe skip error codes", () => {
    expect(FAIL_SAFE_SKIP_ERROR_CODES.has("OPENAPI00007")).toBe(true);
    expect(FAIL_SAFE_SKIP_ERROR_CODES.has("OPENAPI00009")).toBe(true);
    expect(FAIL_SAFE_SKIP_ERROR_CODES.has("OPENAPI00010")).toBe(true);
    expect(FAIL_SAFE_SKIP_ERROR_CODES.has("OPENAPI00011")).toBe(true);
  });

  it("skips on every fail-safe error code without emitting false alerts", () => {
    const samplePayload: SchedulerCharacterStatePayload = {
      daily_contents: [
        {
          content_name: "몬스터파크",
          registration_flag: "true",
          quest_state: "0",
          now_count: 0,
          max_count: 2,
        },
      ],
    };

    for (const errorCode of [
      "OPENAPI00007",
      "OPENAPI00009",
      "OPENAPI00010",
      "OPENAPI00011",
    ]) {
      const result = evaluateSchedulerState(samplePayload, {
        errorCode,
        nowIso: "2026-12-27T02:30:00Z",
      });
      expect(result.action).toBe("skip");
      expect(result.reason).toBe("fail_safe_error_code");
      expect(result.errorCode).toBe(errorCode);
      expect(result.totalIncomplete).toBe(0);
      expect(result.freshnessDisclaimer).toBe(
        "조회 기준 시각 11:30 (게임 반영 최대 15분+, 지연 시 더 소요)",
      );
    }
  });

  it("skips on null or empty payload so unlogged-in characters are never alerted", () => {
    const nullResult = evaluateSchedulerState(null, {
      nowIso: "2026-12-27T15:05:00Z",
    });
    expect(nullResult.action).toBe("skip");
    expect(nullResult.reason).toBe("empty_response");
    expect(nullResult.totalIncomplete).toBe(0);
    expect(nullResult.freshnessDisclaimer).toBe(
      "조회 기준 시각 00:05 (게임 반영 최대 15분+, 지연 시 더 소요)",
    );

    const emptyObjectResult = evaluateSchedulerState(
      {},
      { nowIso: "2026-12-27T15:05:00Z" },
    );
    expect(emptyObjectResult.action).toBe("skip");
    expect(emptyObjectResult.reason).toBe("empty_response");

    const emptyArraysResult = evaluateSchedulerState(
      {
        daily_contents: [],
        weekly_contents: [],
        boss_contents: [],
      },
      { nowIso: "2026-12-27T15:05:00Z" },
    );
    expect(emptyArraysResult.action).toBe("skip");
    expect(emptyArraysResult.reason).toBe("empty_response");
  });
});

describe("schedulerEvaluator quest and boss filtering", () => {
  it("filters incomplete registered daily, weekly, and boss contents accurately", () => {
    const payload: SchedulerCharacterStatePayload = {
      character_name: "단풍용사",
      world_name: "스카니아",
      daily_contents: [
        // Incomplete: quest_state !== "2"
        {
          content_name: "아케인리버 일일 퀘스트",
          registration_flag: "true",
          quest_state: "1",
          now_count: 3,
          max_count: 6,
        },
        // Incomplete: quest_state === "2" but now_count < max_count
        {
          content_name: "몬스터파크",
          registration_flag: "true",
          quest_state: "2",
          now_count: 1,
          max_count: 2,
        },
        // Complete: quest_state === "2" and now_count === max_count
        {
          content_name: "그란디스 일일 퀘스트",
          registration_flag: "true",
          quest_state: "2",
          now_count: 5,
          max_count: 5,
        },
        // Ignored: registration_flag !== "true"
        {
          content_name: "유니온 일일 퀘스트",
          registration_flag: "false",
          quest_state: "0",
          now_count: 0,
          max_count: 1,
        },
      ],
      weekly_contents: [
        {
          content_name: "길드 지하 수로",
          registration_flag: "true",
          quest_state: "0",
          now_count: 0,
          max_count: 1,
        },
        {
          content_name: "에픽 던전: 하이마운틴",
          registration_flag: "true",
          quest_state: "2",
          now_count: 1,
          max_count: 1,
        },
        {
          content_name: "플래그 레이스",
          registration_flag: "false",
          quest_state: "0",
          now_count: 0,
          max_count: 1,
        },
      ],
      boss_contents: [
        {
          boss_name: "진 힐라",
          difficulty: "하드",
          registration_flag: "true",
          complete_flag: "false",
        },
        {
          boss_name: "선택받은 세렌",
          difficulty: "하드",
          registration_flag: "true",
          complete_flag: "true",
        },
        {
          boss_name: "카루타",
          difficulty: "카오스",
          registration_flag: "false",
          complete_flag: "false",
        },
      ],
    };

    const result = evaluateSchedulerState(payload, {
      nowIso: "2026-12-27T13:45:00Z", // 22:45 KST
    });

    expect(result.action).toBe("notify");
    expect(result.reason).toBe("incomplete_contents");
    expect(result.incompleteDaily).toEqual([
      {
        name: "아케인리버 일일 퀘스트",
        questState: "1",
        nowCount: 3,
        maxCount: 6,
      },
      {
        name: "몬스터파크",
        questState: "2",
        nowCount: 1,
        maxCount: 2,
      },
    ]);
    expect(result.incompleteWeekly).toEqual([
      {
        name: "길드 지하 수로",
        questState: "0",
        nowCount: 0,
        maxCount: 1,
      },
    ]);
    expect(result.incompleteBoss).toEqual([
      {
        name: "진 힐라",
        difficulty: "하드",
      },
    ]);
    expect(result.totalIncomplete).toBe(4);
    expect(result.freshnessDisclaimer).toBe(
      "조회 기준 시각 22:45 (게임 반영 최대 15분+, 지연 시 더 소요)",
    );
  });

  it("returns complete when all registered contents are finished", () => {
    const payload: SchedulerCharacterStatePayload = {
      daily_contents: [
        {
          content_name: "몬스터파크",
          registration_flag: "true",
          quest_state: "2",
          now_count: 2,
          max_count: 2,
        },
      ],
      boss_contents: [
        {
          boss_name: "검은 마법사",
          difficulty: "하드",
          registration_flag: "true",
          complete_flag: "true",
        },
      ],
    };

    const result = evaluateSchedulerState(payload, {
      nowIso: "2026-12-27T00:00:00Z", // 09:00 KST
    });

    expect(result.action).toBe("complete");
    expect(result.reason).toBe("all_completed");
    expect(result.totalIncomplete).toBe(0);
    expect(result.freshnessDisclaimer).toBe(
      "조회 기준 시각 09:00 (게임 반영 최대 15분+, 지연 시 더 소요)",
    );
  });
});

describe("formatKstFreshnessDisclaimer", () => {
  it("converts UTC timestamps to KST HH:MM reliably", () => {
    expect(formatKstFreshnessDisclaimer("2026-12-27T14:59:00Z")).toBe(
      "조회 기준 시각 23:59 (게임 반영 최대 15분+, 지연 시 더 소요)",
    );
    expect(formatKstFreshnessDisclaimer("2026-12-27T15:00:00Z")).toBe(
      "조회 기준 시각 00:00 (게임 반영 최대 15분+, 지연 시 더 소요)",
    );
  });
});
