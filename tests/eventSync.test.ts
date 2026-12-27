import { describe, expect, it, vi } from "vitest";
import { MapleEventStoreSchema, type MapleEventItem } from "@/lib/eventSchema";
import {
  extractEventHighlights,
  extractExchangeDeadline,
  htmlToPlainText,
  mergeEventStore,
  syncEventsFromApi,
} from "@/pipeline/eventSync";

const DETAIL_HTML = `
<div class="se-contents">
  <p>참여 대상: 100레벨 이상 캐릭터</p>
  <p>선행 퀘스트 완료 후 참여할 수 있습니다.</p>
  <p>매일 출석 체크로 이벤트 코인을 획득하세요.</p>
  <p>코인샵에서 다양한 보상 상품을 교환할 수 있습니다.</p>
  <p>보상 수령 기간: 2026년 1월 15일(목) 오후 11시 59분까지</p>
  <p>자세한 내용은 공식 공지를 확인해 주세요.</p>
</div>`;

function makeItem(overrides: Partial<MapleEventItem> = {}): MapleEventItem {
  return {
    noticeId: 1001,
    title: "겨울 이벤트 안내",
    url: "https://maplestory.nexon.com/news/event/1001",
    publishedAt: "2026-01-01",
    eventStart: "2026-01-01T10:00+09:00",
    eventEnd: "2026-01-10T23:59+09:00",
    exchangeEnd: "2026-01-15T23:59:00+09:00",
    exchangeEvidence: "보상 수령 기간: 2026년 1월 15일(목) 오후 11시 59분까지",
    summaryLines: ["매일 출석 체크로 이벤트 코인을 획득하세요."],
    requirements: ["참여 대상: 100레벨 이상 캐릭터"],
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("htmlToPlainText", () => {
  it("converts block tags and entities into plain lines", () => {
    const text = htmlToPlainText(
      '<div><p>첫 번째 <b>문장</b>&nbsp;입니다.</p><br><p>두 번째 문장</p></div>',
    );
    expect(text).toBe("첫 번째 문장 입니다.\n두 번째 문장");
  });

  it("ignores script and style contents", () => {
    const text = htmlToPlainText(
      "<div><style>.a{color:red}</style><p>본문만 남김</p><script>alert(1)</script></div>",
    );
    expect(text).toBe("본문만 남김");
  });
});

describe("extractExchangeDeadline", () => {
  it("extracts a Korean AM/PM deadline with verbatim evidence", () => {
    const text = "이벤트 기간: 2026년 1월 1일 ~ 1월 10일\n보상 수령 기간: 2026년 1월 15일(목) 오후 11시 59분까지";
    const result = extractExchangeDeadline(text, 2026);
    expect(result.exchangeEnd).toBe("2026-01-15T23:59:00+09:00");
    expect(result.evidence).toBe(
      "보상 수령 기간: 2026년 1월 15일(목) 오후 11시 59분까지",
    );
    expect(text).toContain(result.evidence ?? "");
  });

  it("supports dot-separated dates and 24-hour times", () => {
    const result = extractExchangeDeadline(
      "코인샵 이용 기간은 2026.01.15 23:59까지입니다.",
      2026,
    );
    expect(result.exchangeEnd).toBe("2026-01-15T23:59:00+09:00");
    expect(result.evidence).toBe("코인샵 이용 기간은 2026.01.15 23:59까지입니다.");
  });

  it("uses fallbackYear for month/day-only Korean dates and picks the range end", () => {
    const result = extractExchangeDeadline(
      "교환 가능 기간: 1월 1일(목) ~ 1월 15일(목) 23시 59분",
      2026,
    );
    expect(result.exchangeEnd).toBe("2026-01-15T23:59:00+09:00");
    expect(result.evidence).toContain("교환 가능 기간");
  });

  it("returns nulls when no exchange or reward deadline exists", () => {
    expect(
      extractExchangeDeadline("이벤트 기간: 2026년 1월 1일 ~ 1월 10일", 2026),
    ).toEqual({ exchangeEnd: null, evidence: null });
  });

  it("caps evidence length at 400 characters", () => {
    const longSentence = `상점 이용 기간: 2026년 1월 15일(목) 오후 11시 59분까지 ${"안내 ".repeat(200)}`;
    const result = extractExchangeDeadline(longSentence, 2026);
    expect(result.evidence?.length).toBeLessThanOrEqual(400);
    expect(longSentence).toContain(result.evidence ?? "");
  });
});

describe("extractEventHighlights", () => {
  it("extracts requirements and up to 3 reward/event bullets", () => {
    const result = extractEventHighlights(htmlToPlainText(DETAIL_HTML));
    expect(result.requirements).toContain("참여 대상: 100레벨 이상 캐릭터");
    expect(result.requirements).toContain("선행 퀘스트 완료 후 참여할 수 있습니다.");
    expect(result.summaryLines).toHaveLength(3);
    expect(result.summaryLines).toContain(
      "매일 출석 체크로 이벤트 코인을 획득하세요.",
    );
    expect(result.summaryLines.join(" ")).not.toContain("자세한 내용");
    expect(result.summaryLines.every((line) => line.length <= 240)).toBe(true);
  });

  it("handles empty notice bodies", () => {
    expect(extractEventHighlights("")).toEqual({
      summaryLines: [],
      requirements: [],
    });
  });
});

describe("mergeEventStore", () => {
  it("preserves archived records and refreshes fetched noticeIds", () => {
    const archived = makeItem({
      noticeId: 900,
      title: "지난 이벤트",
      archivedAt: "2025-12-01T00:00:00.000Z",
    });
    const existing = {
      updatedAt: "2025-12-01T00:00:00.000Z",
      events: [archived, makeItem({ title: "이전 제목" })],
    };
    const refreshed = makeItem({ title: "갱신된 제목", updatedAt: "2026-01-02T00:00:00.000Z" });
    const store = mergeEventStore(existing, [refreshed], "2026-01-02T00:00:00.000Z");

    expect(store.updatedAt).toBe("2026-01-02T00:00:00.000Z");
    expect(store.events).toHaveLength(2);
    expect(store.events.find((e) => e.noticeId === 900)?.archivedAt).toBe(
      "2025-12-01T00:00:00.000Z",
    );
    expect(store.events.find((e) => e.noticeId === 1001)?.title).toBe("갱신된 제목");
  });

  it("starts from an empty store when none exists", () => {
    const store = mergeEventStore(null, [makeItem()], "2026-01-01T00:00:00.000Z");
    expect(store.events).toHaveLength(1);
  });
});

describe("syncEventsFromApi", () => {
  function createFetchImpl(title: string): typeof fetch {
    return vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/notice-event")) {
        return new Response(
          JSON.stringify({
            event_notice: [
              {
                title,
                url: "https://maplestory.nexon.com/news/event/1001",
                notice_id: 1001,
                date: "2026-01-01T09:00+09:00",
                thumbnail_url: "https://example.com/thumb.png",
                date_event_start: "2026-01-01T10:00+09:00",
                date_event_end: "2026-01-10T23:59+09:00",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/notice-event/detail?notice_id=1001")) {
        return new Response(
          JSON.stringify({
            title,
            url: "https://maplestory.nexon.com/news/event/1001",
            contents: DETAIL_HTML,
            date: "2026-01-01T09:00+09:00",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    });
  }

  it("builds a schema-valid store from the Nexon event API", async () => {
    const result = await syncEventsFromApi({
      existingStore: null,
      apiKey: "test-key",
      fetchImpl: createFetchImpl("겨울 이벤트 안내"),
      nowIso: "2026-01-02T00:00:00.000Z",
    });

    expect(result.addedCount).toBe(1);
    expect(result.updatedCount).toBe(0);
    expect(() => MapleEventStoreSchema.parse(result.store)).not.toThrow();
    const item = result.store.events[0];
    expect(item.noticeId).toBe(1001);
    expect(item.publishedAt).toBe("2026-01-01");
    expect(item.eventEnd).toBe("2026-01-10T23:59+09:00");
    expect(item.exchangeEnd).toBe("2026-01-15T23:59:00+09:00");
    expect(item.exchangeEvidence).toBe(
      "보상 수령 기간: 2026년 1월 15일(목) 오후 11시 59분까지",
    );
    expect(item.requirements).toContain("참여 대상: 100레벨 이상 캐릭터");
    expect(result.store.updatedAt).toBe("2026-01-02T00:00:00.000Z");
  });

  it("reports updatedCount when an existing notice changes", async () => {
    const first = await syncEventsFromApi({
      existingStore: null,
      apiKey: "test-key",
      fetchImpl: createFetchImpl("겨울 이벤트 안내"),
      nowIso: "2026-01-02T00:00:00.000Z",
    });
    const second = await syncEventsFromApi({
      existingStore: first.store,
      apiKey: "test-key",
      fetchImpl: createFetchImpl("겨울 이벤트 안내 (수정)"),
      nowIso: "2026-01-03T00:00:00.000Z",
    });

    expect(second.addedCount).toBe(0);
    expect(second.updatedCount).toBe(1);
    expect(second.store.events[0].title).toBe("겨울 이벤트 안내 (수정)");
  });
});
