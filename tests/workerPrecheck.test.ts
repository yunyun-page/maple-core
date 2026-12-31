import { describe, expect, it, vi } from "vitest";
import type { MapleEventItem } from "@/lib/eventSchema";
import {
  checkEventsChanged,
  checkLivePatchChanged,
  checkTestworldPatchChanged,
  isActiveTestworldWindow,
  type PatchIndexLike,
} from "@/lib/workerPrecheck";

function makeEvent(overrides: Partial<MapleEventItem> = {}): MapleEventItem {
  return {
    noticeId: 1454,
    sourceBoard: "event",
    title: "스페셜 썬데이 메이플",
    url: "https://maplestory.nexon.com/News/Event/1454",
    publishedAt: "2026-12-31",
    eventStart: "2027-01-03T00:00+09:00",
    eventEnd: "2027-01-03T23:59+09:00",
    exchangeEnd: null,
    exchangeEvidence: null,
    summaryLines: ["요약"],
    requirements: [],
    updatedAt: "2026-12-31T01:00:00.000Z",
    ...overrides,
  };
}

const SAMPLE_INDEX: PatchIndexLike[] = [
  {
    id: "1.2.422-live",
    version: "1.2.422",
    server: "live",
    publishedAt: "2026-12-17",
    updatedAt: "2026-12-17",
  },
  {
    id: "1.2.209-test",
    version: "1.2.209",
    server: "test",
    publishedAt: "2026-12-13",
    updatedAt: "2026-12-17",
    periodEnd: "2026-12-20",
  },
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("checkEventsChanged", () => {
  it("returns missing_api_key when apiKey is empty", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const result = await checkEventsChanged([makeEvent()], "", fetchMock);
    expect(result).toEqual({ status: "missing_api_key" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns unchanged when normalized titles and dates match existing store", async () => {
    const existing = [
      makeEvent({
        noticeId: 100,
        title: "겨울 이벤트 시즌 2",
      }),
    ];
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/notice-event")) {
        return jsonResponse({
          event_notice: [
            {
              notice_id: 100,
              title: "겨울 이벤트 시즌 II",
              date_event_start: "2027-01-03 00:00+09:00",
              date_event_end: "2027-01-03 23:59+09:00",
            },
          ],
        });
      }
      return jsonResponse({ cashshop_notice: [] });
    });

    const result = await checkEventsChanged(existing, "nx_key", fetchMock);
    expect(result).toEqual({ status: "unchanged" });
  });

  it("detects new event, changed title, changed end date, and new cashshop notice", async () => {
    const existing = [makeEvent()];

    // New event
    let result = await checkEventsChanged(
      existing,
      "nx_key",
      vi.fn<typeof fetch>(async (input) =>
        String(input).endsWith("/notice-event")
          ? jsonResponse({
              event_notice: [
                { notice_id: 1454, title: "스페셜 썬데이 메이플" },
                { notice_id: 1455, title: "신규 이벤트" },
              ],
            })
          : jsonResponse({ cashshop_notice: [] }),
      ),
    );
    expect(result).toEqual({
      status: "changed",
      reason: "new_event_notice:1455",
    });

    // Changed title
    result = await checkEventsChanged(
      existing,
      "nx_key",
      vi.fn<typeof fetch>(async (input) =>
        String(input).endsWith("/notice-event")
          ? jsonResponse({
              event_notice: [
                { notice_id: 1454, title: "스페셜 썬데이 메이플 (연장)" },
              ],
            })
          : jsonResponse({ cashshop_notice: [] }),
      ),
    );
    expect(result).toEqual({
      status: "changed",
      reason: "updated_event_title:1454",
    });

    // Changed end date
    result = await checkEventsChanged(
      existing,
      "nx_key",
      vi.fn<typeof fetch>(async (input) =>
        String(input).endsWith("/notice-event")
          ? jsonResponse({
              event_notice: [
                {
                  notice_id: 1454,
                  title: "스페셜 썬데이 메이플",
                  date_event_start: "2027-01-03T00:00+09:00",
                  date_event_end: "2027-01-04T23:59+09:00",
                },
              ],
            })
          : jsonResponse({ cashshop_notice: [] }),
      ),
    );
    expect(result).toEqual({
      status: "changed",
      reason: "updated_event_end:1454",
    });

    // New cashshop notice
    result = await checkEventsChanged(
      existing,
      "nx_key",
      vi.fn<typeof fetch>(async (input) =>
        String(input).endsWith("/notice-event")
          ? jsonResponse({
              event_notice: [{ notice_id: 1454, title: "스페셜 썬데이 메이플" }],
            })
          : jsonResponse({
              cashshop_notice: [{ notice_id: 9001, title: "로얄 스타일" }],
            }),
      ),
    );
    expect(result).toEqual({
      status: "changed",
      reason: "new_cashshop_notice:9001",
    });
  });

  it("returns error when notice-event API fails", async () => {
    const result = await checkEventsChanged(
      [makeEvent()],
      "nx_key",
      vi.fn<typeof fetch>(async (input) =>
        String(input).endsWith("/notice-event")
          ? new Response("rate limit", { status: 429 })
          : jsonResponse({ cashshop_notice: [] }),
      ),
    );
    expect(result).toMatchObject({ status: "error", httpStatus: 429 });
  });

  it("returns error when the cashshop API fails instead of reporting unchanged", async () => {
    const result = await checkEventsChanged(
      [makeEvent()],
      "nx_key",
      vi.fn<typeof fetch>(async (input) =>
        String(input).endsWith("/notice-event")
          ? jsonResponse({ event_notice: [] })
          : new Response("unavailable", { status: 503 }),
      ),
    );
    expect(result).toMatchObject({ status: "error", httpStatus: 503 });
  });

  it("returns error when a successful response has no expected list key", async () => {
    const result = await checkEventsChanged(
      [makeEvent()],
      "nx_key",
      vi.fn<typeof fetch>(async (input) =>
        String(input).endsWith("/notice-event")
          ? jsonResponse({})
          : jsonResponse({ cashshop_notice: [] }),
      ),
    );
    expect(result).toMatchObject({
      status: "error",
      reason: "notice-event_missing_event_notice",
    });
  });
});

describe("checkLivePatchChanged", () => {
  it("returns unchanged when latest version and dates match and ignores non-patch notices", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/notice-update")) {
        return jsonResponse({
          update_notice: [
            {
              notice_id: 900,
              title: "클라이언트 1.2.423 업데이트 미리보기",
              date: "2026-12-30T10:00+09:00",
            },
            {
              notice_id: 819,
              title: "클라이언트 1.2.422 업데이트 안내",
              date: "2026-12-17T10:00+09:00",
            },
          ],
        });
      }
      return jsonResponse({
        notice: [
          {
            notice_id: 1,
            title: "12월 정기 점검 안내",
            date: "2026-12-30T10:00+09:00",
          },
        ],
      });
    });

    expect(await checkLivePatchChanged(SAMPLE_INDEX, "nx_key", fetchMock)).toEqual({
      status: "unchanged",
    });
  });

  it("returns error when the general notice API fails", async () => {
    const result = await checkLivePatchChanged(
      SAMPLE_INDEX,
      "nx_key",
      vi.fn<typeof fetch>(async (input) =>
        String(input).endsWith("/notice-update")
          ? jsonResponse({ update_notice: [] })
          : new Response("unavailable", { status: 503 }),
      ),
    );
    expect(result).toMatchObject({ status: "error", httpStatus: 503 });
  });

  it("detects new live version, updated same-version notice, and minor patch notice", async () => {
    let result = await checkLivePatchChanged(
      SAMPLE_INDEX,
      "nx_key",
      vi.fn<typeof fetch>(async (input) =>
        String(input).endsWith("/notice-update")
          ? jsonResponse({
              update_notice: [
                {
                  notice_id: 820,
                  title: "클라이언트 1.2.423 업데이트 안내",
                  date: "2027-01-14T10:00+09:00",
                },
              ],
            })
          : jsonResponse({ notice: [] }),
      ),
    );
    expect(result).toEqual({
      status: "changed",
      reason: "new_live_version:1.2.423",
    });

    result = await checkLivePatchChanged(
      SAMPLE_INDEX,
      "nx_key",
      vi.fn<typeof fetch>(async (input) =>
        String(input).endsWith("/notice-update")
          ? jsonResponse({
              update_notice: [
                {
                  notice_id: 819,
                  title: "클라이언트 1.2.422 업데이트 안내",
                  date: "2026-12-19T10:00+09:00",
                },
              ],
            })
          : jsonResponse({ notice: [] }),
      ),
    );
    expect(result).toEqual({
      status: "changed",
      reason: "updated_live_notice:1.2.422",
    });

    result = await checkLivePatchChanged(
      SAMPLE_INDEX,
      "nx_key",
      vi.fn<typeof fetch>(async (input) =>
        String(input).endsWith("/notice-update")
          ? jsonResponse({
              update_notice: [
                {
                  notice_id: 819,
                  title: "클라이언트 1.2.422 업데이트 안내",
                  date: "2026-12-17T10:00+09:00",
                },
              ],
            })
          : jsonResponse({
              notice: [
                {
                  notice_id: 777,
                  title: "[패치완료] 12/20(일) ver1.2.422 마이너 패치",
                  date: "2026-12-20T15:00+09:00",
                },
              ],
            }),
      ),
    );
    expect(result).toEqual({
      status: "changed",
      reason: "new_minor_notice:777",
      minorPatch: {
        noticeId: 777,
        title: "[패치완료] 12/20(일) ver1.2.422 마이너 패치",
        publishedAt: "2026-12-20",
      },
    });
  });
});

describe("checkTestworldPatchChanged", () => {
  it("detects new testworld version and returns unchanged for same version", async () => {
    const newHtml = `
      <ul class="test_world_list01">
        <li><a href="/testworld/news/all/220">클라이언트 1.2.210 릴리즈(이벤트)</a></li>
        <li><a href="/testworld/news/all/219">테스트월드 감사 인사</a></li>
      </ul>`;
    expect(
      await checkTestworldPatchChanged(
        SAMPLE_INDEX,
        vi.fn<typeof fetch>(async () => new Response(newHtml, { status: 200 })),
      ),
    ).toEqual({
      status: "changed",
      reason: "new_test_version:1.2.210",
    });

    const sameHtml = `
      <ul class="test_world_list01">
        <li><a href="/testworld/news/all/213"><span>[패치완료]</span> ver1.2.209 마이너 패치</a></li>
      </ul>`;
    expect(
      await checkTestworldPatchChanged(
        SAMPLE_INDEX,
        vi.fn<typeof fetch>(async () => new Response(sameHtml, { status: 200 })),
      ),
    ).toEqual({ status: "unchanged" });
  });

  it("maps HTTP 403 to blocked_403 and challenge pages to error", async () => {
    expect(
      await checkTestworldPatchChanged(
        SAMPLE_INDEX,
        vi.fn<typeof fetch>(async () => new Response("Forbidden", { status: 403 })),
      ),
    ).toMatchObject({ status: "blocked_403", httpStatus: 403 });

    expect(
      await checkTestworldPatchChanged(
        SAMPLE_INDEX,
        vi.fn<typeof fetch>(
          async () => new Response("<html>Just a moment...</html>", { status: 200 }),
        ),
      ),
    ).toMatchObject({ status: "error", reason: "no_testworld_notices_parsed" });
  });

  it("evaluates active testworld operation window in KST", () => {
    expect(
      isActiveTestworldWindow(SAMPLE_INDEX, Date.parse("2026-12-20T14:59:59Z")),
    ).toBe(true); // 2026-12-20 23:59:59 KST
    expect(
      isActiveTestworldWindow(SAMPLE_INDEX, Date.parse("2026-12-20T15:00:00Z")),
    ).toBe(false); // 2026-12-21 00:00:00 KST
  });
});
