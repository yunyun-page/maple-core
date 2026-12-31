import { describe, expect, it, vi } from "vitest";
import { MapleEventStoreSchema, type MapleEventItem } from "@/lib/eventSchema";
import {
  computeEventContentHash,
  extractEventHighlights,
  extractEventImageUrls,
  extractExchangeDeadline,
  htmlToPlainText,
  inferEventCategoryAndCost,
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

  it("filters out bare section headings, TOC labels, and reward item names from requirements", () => {
    const noisyText = [
      "아이템 버닝 PLUS",
      "{ 이벤트 기간 }",
      "{ 이벤트 참여 대상 }",
      "{ 이벤트 참여 방법 }",
      "옥션 오픈 기간",
      "이벤트 참여 대상",
      "200레벨 달성의 비약",
      "챌린저스 3레벨 특수 스킬 반지 선택권",
      "참여 대상: 200레벨 이상 챌린저스 월드 캐릭터",
      "보스 몬스터를 처치해 도전자의 장비를 단계별로 성장시킬 수 있습니다.",
      "아래 안내 문구가 추가되었습니다.",
    ].join("\n");
    const result = extractEventHighlights(noisyText, "[챌린저스 월드] - 아이템 버닝 PLUS");
    expect(result.requirements).toEqual([
      "참여 대상: 200레벨 이상 챌린저스 월드 캐릭터",
    ]);
    expect(result.summaryLines).toEqual([
      "보스 몬스터를 처치해 도전자의 장비를 단계별로 성장시킬 수 있습니다.",
    ]);
  });
});

describe("extractEventImageUrls", () => {
  it("extracts and upgrades official Nexon image URLs while skipping untrusted hosts", () => {
    const html = `
      <div>
        <img src="http://file.nexon.com/NxFile/banner1.png" />
        <img data-src="https://lwi.nexon.com/maple/banner2.jpg" />
        <img src="http://file.nexon.com/NxFile/banner1.png" />
        <img src="https://evil.example.com/tracker.png" />
        <img src="data:image/png;base64,AAAA" />
      </div>
    `;
    expect(extractEventImageUrls(html)).toEqual([
      "https://file.nexon.com/NxFile/banner1.png",
      "https://lwi.nexon.com/maple/banner2.jpg",
    ]);
  });
});

describe("computeEventContentHash", () => {
  it("includes event metadata in the AI cache fingerprint", () => {
    const metadata = {
      publishedAt: "2026-01-01",
      eventStart: "2026-01-01T10:00+09:00",
      eventEnd: "2026-01-10T23:59+09:00",
      fallbackYear: 2026,
    };
    const before = computeEventContentHash("이벤트", "본문", [], metadata);
    const after = computeEventContentHash("이벤트", "본문", [], {
      ...metadata,
      eventEnd: "2026-01-11T23:59+09:00",
    });

    expect(after).not.toBe(before);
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
    expect(second.store.updatedAt).toBe("2026-01-03T00:00:00.000Z");
  });

  it("uses AI summary with tasks, spec/cosmetic rewards, cost, and caches by contentHash", async () => {
    const aiSpy = vi.fn(async () => ({
      eventCategory: "game" as const,
      summaryLines: [
        "매일 출석 체크를 통해 이벤트 코인을 모으고 코인샵 보상으로 교환하는 겨울 이벤트입니다.",
        "누적 출석 달성 시 성장 지원 아이템을 추가로 수령할 수 있습니다.",
      ],
      tasks: ["매일 레벨 범위 몬스터 1,000마리 처치 후 출석 버튼 클릭"],
      specRewards: ["솔 에르다 조각", "경험치 4배 쿠폰 (30분)"],
      cosmeticRewards: ["겨울 눈꽃 코디 세트 교환권"],
      costType: "free" as const,
      costSummary: "무료 (과금 없음)",
      requirements: ["100레벨 이상 캐릭터", "선행 퀘스트 완료 필수"],
      exchangeEnd: null,
      exchangeEvidence: null,
    }));

    const first = await syncEventsFromApi({
      existingStore: null,
      apiKey: "test-key",
      fetchImpl: createFetchImpl("겨울 이벤트 안내"),
      summarizeEventImpl: aiSpy,
      nowIso: "2026-01-02T00:00:00.000Z",
    });

    expect(aiSpy).toHaveBeenCalledTimes(1);
    expect(first.aiSummarizedCount).toBe(1);
    expect(first.cachedAiCount).toBe(0);
    expect(first.store.events[0].summarySource).toBe("ai");
    expect(first.store.events[0].eventCategory).toBe("game");
    expect(first.store.events[0].tasks).toEqual([
      "매일 레벨 범위 몬스터 1,000마리 처치 후 출석 버튼 클릭",
    ]);
    expect(first.store.events[0].specRewards).toEqual([
      "솔 에르다 조각",
      "경험치 4배 쿠폰 (30분)",
    ]);
    expect(first.store.events[0].cosmeticRewards).toEqual([
      "겨울 눈꽃 코디 세트 교환권",
    ]);
    expect(first.store.events[0].costType).toBe("free");
    expect(first.store.events[0].costSummary).toBe("무료 (과금 없음)");
    expect(first.store.events[0].contentHash).toBe(
      computeEventContentHash(
        "겨울 이벤트 안내",
        htmlToPlainText(DETAIL_HTML),
        [],
        {
          publishedAt: "2026-01-01",
          eventStart: "2026-01-01T10:00+09:00",
          eventEnd: "2026-01-10T23:59+09:00",
          fallbackYear: 2026,
        },
      ),
    );

    // Same notice content -> cached AI summary, 0 new AI calls
    const second = await syncEventsFromApi({
      existingStore: first.store,
      apiKey: "test-key",
      fetchImpl: createFetchImpl("겨울 이벤트 안내"),
      summarizeEventImpl: aiSpy,
      nowIso: "2026-01-03T00:00:00.000Z",
    });

    expect(aiSpy).toHaveBeenCalledTimes(1);
    expect(second.cachedAiCount).toBe(1);
    expect(second.aiSummarizedCount).toBe(0);
    expect(second.updatedCount).toBe(0);
    expect(second.store.updatedAt).toBe(first.store.updatedAt);

    // forceResummarize -> bypasses cache and invokes AI again
    const third = await syncEventsFromApi({
      existingStore: second.store,
      apiKey: "test-key",
      fetchImpl: createFetchImpl("겨울 이벤트 안내"),
      summarizeEventImpl: aiSpy,
      forceResummarize: true,
      nowIso: "2026-01-04T00:00:00.000Z",
    });

    expect(aiSpy).toHaveBeenCalledTimes(2);
    expect(third.aiSummarizedCount).toBe(1);
  });

  it("separates cashshop notices from game events without noticeId collision", async () => {
    const fetchWithCashshop = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/notice-event")) {
        return new Response(
          JSON.stringify({
            event_notice: [
              {
                title: "겨울 사냥 이벤트",
                url: "https://maplestory.nexon.com/news/event/1001",
                notice_id: 1001,
                date: "2026-01-01T09:00+09:00",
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
            title: "겨울 사냥 이벤트",
            url: "https://maplestory.nexon.com/news/event/1001",
            contents: DETAIL_HTML,
            date: "2026-01-01T09:00+09:00",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/notice-cashshop")) {
        return new Response(
          JSON.stringify({
            cashshop_notice: [
              {
                title: "로얄 스타일 150기 출시",
                url: "https://maplestory.nexon.com/News/CashShop/Sale/1001",
                notice_id: 1001,
                date: "2026-01-01T09:00+09:00",
                date_sale_start: "2026-01-01T10:00+09:00",
                date_sale_end: "2026-01-20T23:59+09:00",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/notice-cashshop/detail?notice_id=1001")) {
        return new Response(
          JSON.stringify({
            title: "로얄 스타일 150기 출시",
            url: "https://maplestory.nexon.com/News/CashShop/Sale/1001",
            contents: "<p>캐시샵에서 2,200 캐시로 구매할 수 있습니다.</p>",
            date: "2026-01-01T09:00+09:00",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const result = await syncEventsFromApi({
      existingStore: null,
      apiKey: "test-key",
      includeCashshop: true,
      fetchImpl: fetchWithCashshop,
      nowIso: "2026-01-02T00:00:00.000Z",
    });

    expect(result.store.events).toHaveLength(2);
    const gameEvent = result.store.events.find((e) => e.sourceBoard === "event");
    const cashEvent = result.store.events.find((e) => e.sourceBoard === "cashshop");
    expect(gameEvent?.eventCategory).toBe("game");
    expect(cashEvent?.eventCategory).toBe("cashshop");
    expect(cashEvent?.costType).toBe("paid");
    expect(inferEventCategoryAndCost({
      sourceBoard: "event",
      title: "루나 쁘띠 링크",
      plainText: "",
    }).eventCategory).toBe("cashshop");
  });

  it("bounds forced AI summarization concurrency while preserving deterministic order, separation, and caching", async () => {
    const eventIds = [1001, 1002, 1003, 1004];
    const cashshopIds = [2001, 2002];
    const fetchMany = vi.fn<typeof fetch>(async (input) => {
      const parsed = new URL(String(input));
      const url = parsed.toString();
      if (url.endsWith("/notice-event")) {
        return new Response(
          JSON.stringify({
            event_notice: eventIds.map((id) => ({
              title: `이벤트 ${id}`,
              url: `https://maplestory.nexon.com/news/event/${id}`,
              notice_id: id,
              date: "2026-01-01T09:00+09:00",
              date_event_start: "2026-01-01T10:00+09:00",
              date_event_end: "2026-01-10T23:59+09:00",
            })),
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/notice-event/detail")) {
        const id = Number(parsed.searchParams.get("notice_id"));
        return new Response(
          JSON.stringify({
            title: `이벤트 ${id}`,
            url: `https://maplestory.nexon.com/news/event/${id}`,
            contents: `<p>이벤트 ${id} 본문: 매일 출석 체크로 이벤트 코인을 획득하세요.</p>`,
            date: "2026-01-01T09:00+09:00",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/notice-cashshop")) {
        return new Response(
          JSON.stringify({
            cashshop_notice: cashshopIds.map((id) => ({
              title: `캐시샵 ${id}`,
              url: `https://maplestory.nexon.com/News/CashShop/Sale/${id}`,
              notice_id: id,
              date: "2026-01-01T09:00+09:00",
              date_sale_start: "2026-01-01T10:00+09:00",
              date_sale_end: "2026-01-20T23:59+09:00",
            })),
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/notice-cashshop/detail")) {
        const id = Number(parsed.searchParams.get("notice_id"));
        return new Response(
          JSON.stringify({
            title: `캐시샵 ${id}`,
            url: `https://maplestory.nexon.com/News/CashShop/Sale/${id}`,
            contents: `<p>캐시샵 ${id} 상품은 2,200 캐시로 구매할 수 있습니다.</p>`,
            date: "2026-01-01T09:00+09:00",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    });

    let active = 0;
    let maxActive = 0;
    const delaysById = new Map<number, number>([
      [1001, 40],
      [1002, 5],
      [1003, 20],
      [1004, 5],
      [2001, 15],
      [2002, 5],
    ]);
    const aiSpy = vi.fn(async (params) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      const id = Number(params.title.split(" ").at(-1));
      await new Promise((resolve) => setTimeout(resolve, delaysById.get(id) ?? 5));
      active -= 1;
      return {
        eventCategory: params.sourceBoard === "cashshop" ? ("cashshop" as const) : ("game" as const),
        summaryLines: [`${params.title} 핵심 요약입니다.`],
        tasks: ["매일 이벤트에 참여하세요."],
        specRewards: [],
        cosmeticRewards: [],
        costType: params.sourceBoard === "cashshop" ? ("paid" as const) : ("free" as const),
        costSummary: params.sourceBoard === "cashshop" ? "유료 상품" : "무료 (과금 없음)",
        requirements: [],
        exchangeEnd: null,
        exchangeEvidence: null,
      };
    });

    const titles = [
      ...eventIds.map((id) => `이벤트 ${id}`),
      ...cashshopIds.map((id) => `캐시샵 ${id}`),
    ];
    const expectedKeys = [
      ...eventIds.map((id) => `event:${id}`),
      ...cashshopIds.map((id) => `cashshop:${id}`),
    ];

    const first = await syncEventsFromApi({
      existingStore: null,
      apiKey: "test-key",
      includeCashshop: true,
      fetchImpl: fetchMany,
      summarizeEventImpl: aiSpy,
      concurrency: 2,
      nowIso: "2026-01-02T00:00:00.000Z",
    });

    expect(aiSpy).toHaveBeenCalledTimes(6);
    expect(maxActive).toBe(2);
    expect(active).toBe(0);
    expect(first.aiSummarizedCount).toBe(6);
    expect(first.store.events.map((e) => `${e.sourceBoard}:${e.noticeId}`)).toEqual(
      expectedKeys,
    );
    expect(first.store.events.map((e) => e.title)).toEqual(titles);
    expect(first.store.events.map((e) => e.summaryLines[0])).toEqual(
      titles.map((title) => `${title} 핵심 요약입니다.`),
    );
    expect(
      first.store.events
        .filter((e) => e.sourceBoard === "cashshop")
        .every((e) => e.eventCategory === "cashshop" && e.costType === "paid"),
    ).toBe(true);
    expect(
      first.store.events
        .filter((e) => e.sourceBoard === "event")
        .every((e) => e.eventCategory === "game"),
    ).toBe(true);

    const cached = await syncEventsFromApi({
      existingStore: first.store,
      apiKey: "test-key",
      includeCashshop: true,
      fetchImpl: fetchMany,
      summarizeEventImpl: aiSpy,
      concurrency: 2,
      nowIso: "2026-01-03T00:00:00.000Z",
    });
    expect(aiSpy).toHaveBeenCalledTimes(6);
    expect(cached.cachedAiCount).toBe(6);
    expect(cached.aiSummarizedCount).toBe(0);
    expect(cached.updatedCount).toBe(0);
    expect(cached.store.events.map((e) => `${e.sourceBoard}:${e.noticeId}`)).toEqual(
      expectedKeys,
    );

    const forced = await syncEventsFromApi({
      existingStore: cached.store,
      apiKey: "test-key",
      includeCashshop: true,
      fetchImpl: fetchMany,
      summarizeEventImpl: aiSpy,
      forceResummarize: true,
      concurrency: 2,
      nowIso: "2026-01-04T00:00:00.000Z",
    });
    expect(aiSpy).toHaveBeenCalledTimes(12);
    expect(forced.aiSummarizedCount).toBe(6);
    expect(forced.store.events.map((e) => `${e.sourceBoard}:${e.noticeId}`)).toEqual(
      expectedKeys,
    );
  });

  it("falls back to rule-based highlights when AI summarizer returns null", async () => {
    const result = await syncEventsFromApi({
      existingStore: null,
      apiKey: "test-key",
      fetchImpl: createFetchImpl("겨울 이벤트 안내"),
      summarizeEventImpl: async () => null,
      nowIso: "2026-01-02T00:00:00.000Z",
    });

    expect(result.ruleFallbackCount).toBe(1);
    expect(result.store.events[0].summarySource).toBe("rule");
    expect(result.store.events[0].summaryLines.length).toBeGreaterThan(0);
  });
});
