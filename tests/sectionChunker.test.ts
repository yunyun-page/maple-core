import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_CHUNK_THRESHOLD_CHARS,
  mergeChunkedPatchSummaries,
  splitPatchIntoThematicChunks,
} from "../src/pipeline/sectionChunker";
import { PatchSummarySchema, type PatchItem, type PatchSummary } from "../src/lib/schema";

function buildSyntheticLargePatch(): string {
  const notices = [
    {
      title: "클이언트 9.9.999 업데이트 안내 (이벤트)",
      sections: [
        ["겨울 버닝 이벤트", "버닝"],
        ["챌린저스 월드", "챌린저스"],
        ["PC방 접속 이벤트", "PC방"],
      ],
    },
    {
      title: "클이언트 9.9.999 업데이트 안내 (직업 밸런스)",
      sections: [
        ["스킬 수정 사항", "밸런스"],
        ["메카닉 리마스터", "리마스터"],
      ],
    },
    {
      title: "클이언트 9.9.999 업데이트 안내 (컨텐츠 및 개선사항)",
      sections: [
        ["신규 지역 <테스트폴리스>", "컨텐츠"],
        ["연무장", "시스템"],
        ["개선 사항", "개선"],
        ["오류 수정", "오류"],
      ],
    },
  ];

  const chunks: string[] = [];
  for (const [nIdx, notice] of notices.entries()) {
    chunks.push(`## ${notice.title}\n\n1.${notice.sections[0]![0]}\n\n안녕하세요 용사님`);
    for (const [sIdx, [title, tag]] of notice.sections.entries()) {
      const lines: string[] = [title, `  ${title}`, "■ 공통"];
      for (let b = 0; b < 12; b++) {
        lines.push(`- ${tag} 내용 ${nIdx}-${sIdx}-${b} `.padEnd(120, "가"));
      }
      lines.push("");
      const tableId = `T${nIdx}${sIdx}`;
      for (let r = 0; r < 8; r++) {
        lines.push(`| ${tableId}_ROW_${r} | ${tag} 수치 ${r} | 설명 텍스트 |`);
      }
      lines.push(`| --- | --- | --- |`);
      for (let b = 0; b < 60; b++) {
        lines.push(`- ${tag} 상세 설명 ${nIdx}-${sIdx}-${b} `.padEnd(220, "나"));
      }
      chunks.push(lines.join("\n"));
    }
  }
  return chunks.join("\n\n");
}

function makeItem(
  id: string,
  title: string,
  baseScore: number,
  details: string[],
): PatchItem {
  return {
    id,
    baseScore,
    categories: ["balance"],
    title,
    summary: `${title} 요약`,
    details,
    persona_impacts: [],
    warnings: [],
    diff_from_prev: null,
  };
}

function makePartial(
  items: PatchItem[],
  tldr: [string, string, string],
  diffSummaries: string[],
): PatchSummary {
  return {
    id: "9.9.999-live",
    version: "9.9.999",
    server: "live",
    title: "클이언트 9.9.999 업데이트 안내",
    publishedAt: "2026-12-17",
    updatedAt: "2026-12-17",
    sourceUrl: "https://maplestory.nexon.com/news/update/819",
    previousVersionId: "1.2.421-live",
    tldr,
    diff_from_prev: diffSummaries.map((summary) => ({
      categories: ["balance"],
      summary,
      detail: summary,
      severity: "major" as const,
    })),
    items,
  };
}

describe("splitPatchIntoThematicChunks", () => {
  it("passes small text through as a single general chunk verbatim", () => {
    const raw = "## 공지\n\n작은 패치 내용입니다.";
    const chunks = splitPatchIntoThematicChunks(raw, {
      thresholdChars: DEFAULT_CHUNK_THRESHOLD_CHARS,
    });
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.kind).toBe("general");
    expect(chunks[0]!.text).toBe(raw);
    expect(chunks[0]!.charCount).toBe(raw.length);
    expect(chunks[0]!.sourceNoticeTitles).toEqual(["공지"]);
  });

  it("splits a large multi-notice patch into 3~5 non-empty balanced thematic chunks", () => {
    const raw = buildSyntheticLargePatch();
    expect(raw.length).toBeGreaterThan(DEFAULT_CHUNK_THRESHOLD_CHARS);
    const chunks = splitPatchIntoThematicChunks(raw, { maxChunks: 5 });

    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(chunks.length).toBeLessThanOrEqual(5);
    expect(new Set(chunks.map((c) => c.id)).size).toBe(chunks.length);

    const kinds = new Set(chunks.map((c) => c.kind));
    expect(kinds.size).toBeGreaterThanOrEqual(2);

    for (const c of chunks) {
      expect(c.text.trim().length).toBeGreaterThan(0);
      expect(c.charCount).toBe(c.text.length);
      expect(c.label.length).toBeGreaterThan(0);
      expect(c.charCount).toBeLessThan(raw.length * 0.85);
    }
  });

  it("splits real 1.2.422 raw text into thematic chunks covering skill balance and events", () => {
    const raw = readFileSync("data/raw/1.2.422-live.txt", "utf-8");
    const chunks = splitPatchIntoThematicChunks(raw);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(chunks.length).toBeLessThanOrEqual(5);
    const kinds = chunks.map((c) => c.kind);
    expect(kinds).toContain("balance_skills");
    expect(kinds).toContain("events");
    for (const c of chunks) {
      expect(c.sourceNoticeTitles.length).toBeGreaterThan(0);
    }
  });

  it("never splits markdown tables across chunk boundaries", () => {
    // Repeating table rows so each table spans far beyond a naive character cut.
    const tableRows = (id: string, n: number) =>
      [
        `| ${id}_COL_A | ${id}_COL_B |`,
        `| --- | --- |`,
        ...Array.from(
          { length: n },
          (_, r) => `| ${id}_ROW_${r} | ${"값".repeat(80)} |`,
        ),
      ].join("\n");

    let body = "## 이벤트 공지\n\n";
    for (let t = 0; t < 10; t++) {
      body += `이벤트 테이블 ${t}\n  이벤트 테이블 ${t}\n■ 이벤트 기간\n- 기간 안내 텍스트\n\n`;
      body += tableRows(`TB${t}`, 25) + "\n\n";
      body += "오류 수정\n  오류 수정\n";
      for (let b = 0; b < 80; b++) {
        body += `- 버그 수정 내역 ${t}-${b} `.padEnd(180, "나") + "\n";
      }
    }

    const chunks = splitPatchIntoThematicChunks(body, {
      thresholdChars: 30_000,
      maxChunks: 5,
    });
    expect(chunks.length).toBeGreaterThanOrEqual(3);

    for (let t = 0; t < 10; t++) {
      const prefix = `TB${t}_ROW_`;
      const countsPerChunk = chunks.map(
        (c) => c.text.split(prefix).length - 1,
      );
      const nonZero = countsPerChunk.filter((n) => n > 0);
      expect(nonZero).toEqual([25]);
    }
  });
});

describe("mergeChunkedPatchSummaries", () => {
  const meta = {
    id: "9.9.999-live",
    version: "9.9.999",
    server: "live" as const,
    title: "클이언트 9.9.999 업데이트 안내",
    publishedAt: "2026-12-17",
    updatedAt: "2026-12-18",
    sourceUrl: "https://maplestory.nexon.com/news/update/819",
    sourceNotices: [
      { title: "이벤트 공지", url: "https://maplestory.nexon.com/news/update/819" },
    ],
    previousVersionId: "1.2.421-live",
    periodEnd: "2027-01-14",
  };

  it("deduplicates items by title/id, keeps richer details and higher baseScore, and merges tldr/diffs", () => {
    const p1 = makePartial(
      [
        makeItem("event-burning", "버닝 이벤트", 70, ["상세 1"]),
        makeItem("shared-skill", "스킬 수정 A", 60, ["스킬 상세"]),
      ],
      ["핵심 요약 1", "핵심 요약 2", "핵심 요약 3"],
      ["밸런스 수치가 상향되었습니다."],
    );
    const p2 = makePartial(
      [
        makeItem("event-burning-2", " 버닝  이벤트 ", 85, ["상세 2", "상세 3"]),
        makeItem("shared-skill", "스킬 수정 A", 50, ["스킬 상세 추가"]),
      ],
      ["핵심 요약 1", "이벤트 특전 안내", "밸런스 변경 안내"],
      ["밸런스 수치가 상향되었습니다.", "이벤트 기간이 연장되었습니다."],
    );

    const merged = mergeChunkedPatchSummaries([p1, p2], meta);
    expect(merged.items).toHaveLength(2);
    expect(merged.items[0]!.baseScore).toBe(85);
    expect(merged.items.map((i) => i.baseScore)).toEqual([85, 60]);
    expect(merged.items[0]!.details).toEqual(
      expect.arrayContaining(["상세 1", "상세 2", "상세 3"]),
    );
    expect(merged.diff_from_prev).toHaveLength(2);
    expect(merged.tldr).toHaveLength(3);
    for (const line of merged.tldr) {
      expect(typeof line).toBe("string");
      expect(line.length).toBeGreaterThan(0);
    }
    expect(merged.periodEnd).toBe("2027-01-14");
    expect(merged.previousVersionId).toBe("1.2.421-live");
    expect(() => PatchSummarySchema.parse(merged)).not.toThrow();
  });

  it("always synthesizes a 3-tuple non-empty tldr even with sparse partials", () => {
    const p = makePartial(
      [makeItem("item-a", "보스 추가", 80, [])],
      ["", "", ""],
      [],
    );
    const merged = mergeChunkedPatchSummaries([p], {
      ...meta,
      sourceNotices: undefined,
      periodEnd: undefined,
    });
    expect(merged.tldr).toHaveLength(3);
    expect(merged.tldr.every((s) => s.trim().length > 0)).toBe(true);
    expect(() => PatchSummarySchema.parse(merged)).not.toThrow();
  });
});
