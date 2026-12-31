import { describe, expect, it, vi } from "vitest";
import {
  buildMinorPatchTimeline,
  extractMinorPatchEntry,
  isMinorPatchNoticeCandidate,
  normalizeMinorPatchDate,
  parseMinorVersionRef,
} from "@/pipeline/minorPatchParser";
import { fetchMinorNoticesForVersion } from "@/pipeline/fetcher";
import {
  extractAnyNoticeIdFromUrl,
  extractGeneralNoticeIdFromUrl,
} from "@/pipeline/nexonApi";
import type { MinorPatchEntry } from "@/lib/minorPatchSchema";

const MINOR_BODY_TEXT = `## [패치완료] 12/15(화) ver1.2.209 마이너(2) 패치 (15:40 적용)

[적용 일시]
2026년 12월 15일(화) 오후 3시 40분

[테스트 월드 작업 내역]
1) Ver 1.2.209 마이너버전(2) 패치
- 아래 오류가 수정되었습니다.
■ 직업 체험을 나갈 경우 가끔 클라이언트가 종료되는 현상이 완화됩니다.
`;

describe("parseMinorVersionRef", () => {
  it("parses all supported minor version reference formats", () => {
    expect(parseMinorVersionRef("ver1.2.422 마이너버전(5)")).toEqual({
      baseVersion: "1.2.422",
      minorSeq: 5,
    });
    expect(parseMinorVersionRef("1.2.422(5)")).toEqual({
      baseVersion: "1.2.422",
      minorSeq: 5,
    });
    expect(parseMinorVersionRef("1.2.422.(5)")).toEqual({
      baseVersion: "1.2.422",
      minorSeq: 5,
    });
    expect(parseMinorVersionRef("Ver 1.2.422 마이너(3)")).toEqual({
      baseVersion: "1.2.422",
      minorSeq: 3,
    });
    expect(parseMinorVersionRef("ver1.2.422 마이너 버전 (4)")).toEqual({
      baseVersion: "1.2.422",
      minorSeq: 4,
    });
  });

  it("falls back to body text when the title has no version", () => {
    expect(
      parseMinorVersionRef(
        "[패치완료] 테스트월드 마이너 패치",
        MINOR_BODY_TEXT,
      ),
    ).toEqual({ baseVersion: "1.2.209", minorSeq: 2 });
  });

  it("returns base version with null minorSeq when only a version is present", () => {
    expect(parseMinorVersionRef("클라이언트 1.2.422 업데이트 안내")).toEqual({
      baseVersion: "1.2.422",
      minorSeq: null,
    });
    expect(parseMinorVersionRef("메이플스토리 이벤트 안내")).toBeNull();
  });
});

describe("isMinorPatchNoticeCandidate", () => {
  it("accepts notices for the target base version with work items", () => {
    expect(
      isMinorPatchNoticeCandidate(
        "[패치완료] 12/15(화) ver1.2.209 마이너(2) 패치 (15:40 적용)",
        MINOR_BODY_TEXT,
        "1.2.209",
      ),
    ).toBe(true);
    expect(
      isMinorPatchNoticeCandidate(
        "[패치완료] 12/26(토) ver1.2.422 마이너버전(5) 패치",
        "[작업 내역]\n■ 레테 스킬 오류가 수정되었습니다.\n■ 일부 UI가 변경되었습니다.",
        "1.2.422",
      ),
    ).toBe(true);
  });

  it("rejects other versions and pure maintenance notices", () => {
    expect(
      isMinorPatchNoticeCandidate(
        "[패치완료] 12/15(화) ver1.2.209 마이너(2) 패치",
        MINOR_BODY_TEXT,
        "1.2.422",
      ),
    ).toBe(false);
    expect(
      isMinorPatchNoticeCandidate(
        "1.2.422 업데이트 서버 점검 안내",
        "안녕하세요. 1.2.422 업데이트를 위한 서버 점검이 진행됩니다.\n■ 점검 시간: 08:00 ~ 10:00\n점검이 완료되어 적용되었습니다.",
        "1.2.422",
      ),
    ).toBe(false);
    expect(
      isMinorPatchNoticeCandidate(
        "12/26(토) 경매장 이용 점검 안내",
        "경매장 점검이 적용되었습니다.",
        "1.2.422",
      ),
    ).toBe(false);
    expect(
      isMinorPatchNoticeCandidate(
        "클라이언트 1.2.422 업데이트 안내",
        "별도 작업 내역이 없습니다.",
        "1.2.422",
      ),
    ).toBe(false);
  });
});

describe("extractMinorPatchEntry", () => {
  it("extracts normalized bullets, categories, job/boss tags, and applied time", () => {
    const html = `<div class="se-contents">
      <p>[작업 내역]</p>
      <p>■&nbsp;레테의 오류가 수정되었습니다.</p>
      <p>■&nbsp;보우마스터 스킬 데미지가 변경되었습니다.</p>
      <p>■&nbsp;힐데 격파 보상 안내</p>
    </div>`;

    const entry = extractMinorPatchEntry({
      noticeId: 1001,
      title: "[패치완료] 12/26(토) ver1.2.422 마이너버전(5) 패치 (21:41 적용)",
      url: "https://maplestory.nexon.com/news/notice/1001",
      date: "2026-12-26T21:41+09:00",
      htmlOrText: html,
      baseVersion: "1.2.422",
    });

    expect(entry).not.toBeNull();
    expect(entry!.noticeId).toBe(1001);
    expect(entry!.baseVersion).toBe("1.2.422");
    expect(entry!.minorSeq).toBe(5);
    expect(entry!.publishedAt).toBe("2026-12-26");
    expect(entry!.appliedAtLabel).toBe("12/26 21:41");
    expect(entry!.bullets).toHaveLength(3);
    expect(entry!.bullets[0]).toEqual({
      text: "레테의 오류가 수정되었습니다.",
      tags: ["레테"],
      category: "bugfix",
    });
    expect(entry!.bullets[1]).toEqual({
      text: "보우마스터 스킬 데미지가 변경되었습니다.",
      tags: ["보우마스터"],
      category: "change",
    });
    expect(entry!.bullets[2]).toEqual({
      text: "힐데 격파 보상 안내",
      tags: ["힐데"],
      category: "notice",
    });
  });

  it("falls back to dash/dot bullets when no ■ marker exists and normalizes NBSP", () => {
    const plain = [
      "[작업 내역]",
      "- 아래 오류가 수정되었습니다.",
      "-\u00a0아크메이지(불,독) 스킬 설명이 수정되었습니다.",
      "· 최초의 대적자 패턴이 변경되었습니다.",
    ].join("\n");

    const entry = extractMinorPatchEntry({
      noticeId: 1002,
      title: "[패치완료] ver1.2.422 마이너(3) 패치",
      url: "https://maplestory.nexon.com/news/notice/1002",
      date: "2026-12-20",
      htmlOrText: plain,
      baseVersion: "1.2.422",
    });

    expect(entry).not.toBeNull();
    expect(entry!.minorSeq).toBe(3);
    expect(entry!.bullets.map((b) => b.text)).toEqual([
      "아크메이지(불,독) 스킬 설명이 수정되었습니다.",
      "최초의 대적자 패턴이 변경되었습니다.",
    ]);
    expect(entry!.bullets[0].tags).toEqual(["아크메이지(불,독)"]);
    expect(entry!.bullets[1].tags).toEqual(["최초의 대적자"]);
  });

  it("extracts applied time from title-only time and date, and returns null without bullets", () => {
    const entry = extractMinorPatchEntry({
      noticeId: 1003,
      title: "[패치완료] 12/15(화) ver1.2.209 마이너(2) 패치 (15:40 적용)",
      url: "https://maplestory.nexon.com/news/notice/1003",
      date: "2026-12-15T15:40+09:00",
      htmlOrText: MINOR_BODY_TEXT,
      baseVersion: "1.2.209",
    });
    expect(entry?.appliedAtLabel).toBe("12/15 15:40");

    expect(
      extractMinorPatchEntry({
        noticeId: 1004,
        title: "[패치완료] ver1.2.422 마이너(4) 패치",
        url: "https://maplestory.nexon.com/news/notice/1004",
        date: "2026-12-22",
        htmlOrText: "<p>작업 내역이 없습니다.</p>",
        baseVersion: "1.2.422",
      }),
    ).toBeNull();
  });
});

describe("buildMinorPatchTimeline", () => {
  it("sorts entries by minorSeq descending and derives latest metadata", () => {
    const makeEntry = (
      noticeId: number,
      minorSeq: number | null,
      appliedAtLabel?: string,
    ): MinorPatchEntry => ({
      noticeId,
      baseVersion: "1.2.422",
      minorSeq,
      title: `패치 ${noticeId}`,
      url: `https://maplestory.nexon.com/news/notice/${noticeId}`,
      publishedAt: "2026-12-20",
      ...(appliedAtLabel ? { appliedAtLabel } : {}),
      bullets: [{ text: "오류 수정", tags: [], category: "bugfix" }],
    });

    const timeline = buildMinorPatchTimeline("1.2.422-live", "1.2.422", [
      makeEntry(10, 2, "12/20 10:00"),
      makeEntry(12, null),
      makeEntry(11, 5, "12/26 21:41"),
    ]);

    expect(timeline.patchId).toBe("1.2.422-live");
    expect(timeline.version).toBe("1.2.422");
    expect(timeline.entries.map((e) => e.noticeId)).toEqual([11, 10, 12]);
    expect(timeline.latestMinorSeq).toBe(5);
    expect(timeline.latestUpdatedLabel).toBe("12/26 21:41");
    expect(typeof timeline.updatedAt).toBe("string");
  });
  it("normalizes timeline dates and rejects entries without a valid date", () => {
    const entry: MinorPatchEntry = {
      noticeId: 1,
      baseVersion: "1.2.422",
      minorSeq: 1,
      title: "마이너 패치",
      url: "https://maplestory.nexon.com/news/notice/1",
      publishedAt: "2026.12.20",
      bullets: [],
    };

    expect(
      buildMinorPatchTimeline("1.2.422-live", "1.2.422", [entry]).updatedAt,
    ).toBe("2026-12-20");
    expect(normalizeMinorPatchDate("2026-02-30")).toBeNull();
    expect(() =>
      buildMinorPatchTimeline("1.2.422-live", "1.2.422", [
        { ...entry, publishedAt: "not-a-date" },
      ]),
    ).toThrow("YYYY-MM-DD");
  });
});

describe("fetchMinorNoticesForVersion", () => {
  it("lists general notices, filters by version, fetches details, and parses entries", async () => {
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/notice")) {
        return new Response(
          JSON.stringify({
            notice: [
              {
                title: "[패치완료] 12/26(토) ver1.2.422 마이너버전(5) 패치",
                url: "https://maplestory.nexon.com/news/notice/1001",
                notice_id: 1001,
                date: "2026-12-26T21:41+09:00",
              },
              {
                title: "1.2.422 업데이트 서버 점검 안내",
                url: "https://maplestory.nexon.com/news/notice/1002",
                notice_id: 1002,
                date: "2026-12-26T08:00+09:00",
              },
              {
                title: "윈터 이벤트 안내",
                url: "https://maplestory.nexon.com/news/notice/1003",
                notice_id: 1003,
                date: "2026-12-26T10:00+09:00",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      const id = Number(new URL(url).searchParams.get("notice_id"));
      if (id === 1001) {
        return new Response(
          JSON.stringify({
            title: "[패치완료] 12/26(토) ver1.2.422 마이너버전(5) 패치",
            url: "https://maplestory.nexon.com/news/notice/1001",
            contents:
              '<div class="se-contents"><p>■ 레테 스킬 오류가 수정되었습니다.</p></div>',
            date: "2026-12-26T21:41+09:00",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          title: "1.2.422 업데이트 서버 점검 안내",
          url: `https://maplestory.nexon.com/news/notice/${id}`,
          contents: "<p>점검이 적용되었습니다.</p>",
          date: "2026-12-26T08:00+09:00",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const entries = await fetchMinorNoticesForVersion("1.2.422", {
      apiKey: "test_key",
      fetchImpl: mockFetch,
    });

    expect(entries).toHaveLength(1);
    expect(entries[0].noticeId).toBe(1001);
    expect(entries[0].minorSeq).toBe(5);
    expect(entries[0].bullets[0].tags).toEqual(["레테"]);
    // 1 list + 2 detail requests (event notice was filtered out before detail fetch)
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it("returns an empty list with a warning and error callback when the notice list request fails", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const onError = vi.fn();
    const failingFetch = vi.fn<typeof fetch>(async () => {
      return new Response("error", { status: 500 });
    });
    try {
      const entries = await fetchMinorNoticesForVersion("1.2.422", {
        apiKey: "test_key",
        fetchImpl: failingFetch,
        onError,
      });
      expect(entries).toEqual([]);
      expect(warnSpy).toHaveBeenCalled();
      expect(onError).toHaveBeenCalledTimes(1);
    } finally {
      warnSpy.mockRestore();
    }
  });
  it("reports detail failures instead of silently returning partial minor entries", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const onError = vi.fn();
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/notice")) {
        return new Response(
          JSON.stringify({
            notice: [
              {
                title: "[패치완료] ver1.2.422 마이너(1) 패치",
                url: "https://maplestory.nexon.com/news/notice/1001",
                notice_id: 1001,
                date: "2026-12-26",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("detail failed", { status: 500 });
    });

    try {
      const entries = await fetchMinorNoticesForVersion("1.2.422", {
        apiKey: "test_key",
        fetchImpl: mockFetch,
        onError,
      });
      expect(entries).toEqual([]);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe("notice URL ID extraction", () => {
  it("extracts general notice IDs across supported URL formats", () => {
    expect(
      extractGeneralNoticeIdFromUrl(
        "https://maplestory.nexon.com/News/Notice/All/1234",
      ),
    ).toBe(1234);
    expect(
      extractGeneralNoticeIdFromUrl(
        "https://maplestory.nexon.com/News/Notice/5678",
      ),
    ).toBe(5678);
    expect(
      extractGeneralNoticeIdFromUrl(
        "https://maplestory.nexon.com/news/notice/all/42/?page=1",
      ),
    ).toBe(42);
    expect(
      extractGeneralNoticeIdFromUrl(
        "https://maplestory.nexon.com/news/notice/99",
      ),
    ).toBe(99);
    expect(
      extractGeneralNoticeIdFromUrl(
        "https://maplestory.nexon.com/Testworld/News/All/123",
      ),
    ).toBeNull();
    expect(extractGeneralNoticeIdFromUrl("not-a-url")).toBeNull();
  });

  it("extracts category and ID for update and general notice URLs", () => {
    expect(
      extractAnyNoticeIdFromUrl(
        "https://maplestory.nexon.com/news/update/816",
      ),
    ).toEqual({ category: "notice-update", noticeId: 816 });
    expect(
      extractAnyNoticeIdFromUrl(
        "https://maplestory.nexon.com/News/Notice/All/1234",
      ),
    ).toEqual({ category: "notice", noticeId: 1234 });
    expect(
      extractAnyNoticeIdFromUrl("https://maplestory.nexon.com/news/event/1"),
    ).toBeNull();
  });
});
