import { copyFile, mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildPatchReaderDataUrl,
  loadPatchReaderDocument,
  loadPatchTimeline,
  type MinorPatchTimelineView,
} from "../src/lib/patchAuxData";

let workDir = "";
let patchesDir = "";
let rawDir = "";

beforeEach(async () => {
  workDir = await mkdtemp(path.join(tmpdir(), "maple-aux-"));
  patchesDir = path.join(workDir, "patches");
  rawDir = path.join(workDir, "raw");
  await mkdir(patchesDir, { recursive: true });
  await mkdir(rawDir, { recursive: true });
});

afterEach(async () => {
  if (workDir) await rm(workDir, { recursive: true, force: true });
});

describe("buildPatchReaderDataUrl", () => {
  it("builds encoded reader data URLs with explicit or default buildId", () => {
    expect(buildPatchReaderDataUrl("1.2.421-live", "abc123")).toBe(
      "/patch-data/abc123/1.2.421-live.reader.json",
    );
    const withDefault = buildPatchReaderDataUrl("1.2.421-live");
    expect(withDefault).toMatch(/^\/patch-data\/[^/]+\/1\.2\.421-live\.reader\.json$/);
  });
});

describe("loadPatchTimeline", () => {
  it("returns null on ENOENT and unsafe patch ids", async () => {
    expect(await loadPatchTimeline("1.2.421-live", patchesDir)).toBeNull();

    // Even when a file exists outside baseDir, traversal ids must be rejected.
    const outsidePath = path.join(workDir, "secret.timeline.json");
    await writeFile(
      outsidePath,
      JSON.stringify({ patchId: "secret", entries: [] }),
      "utf-8",
    );
    for (const badId of [
      "../secret",
      "..",
      "foo/bar",
      "foo\\bar",
      "a b",
      "",
      "x".repeat(80),
    ]) {
      expect(await loadPatchTimeline(badId, patchesDir)).toBeNull();
    }
  });

  it("loads an existing timeline json from baseDir", async () => {
    const view: MinorPatchTimelineView = {
      patchId: "1.2.421-live",
      version: "1.2.421",
      latestMinorSeq: 3,
      latestUpdatedLabel: "2026-11-26 오후 3시",
      updatedAt: "2026-11-26",
      entries: [
        {
          noticeId: 820,
          baseVersion: "1.2.421",
          minorSeq: 3,
          title: "마이너(3) 패치",
          url: "https://maplestory.nexon.com/news/update/820",
          publishedAt: "2026-11-26",
          bullets: [{ text: "오류 수정", tags: ["버그"], category: "bugfix" }],
        },
      ],
    };
    await writeFile(
      path.join(patchesDir, "1.2.421-live.timeline.json"),
      JSON.stringify(view),
      "utf-8",
    );
    const loaded = await loadPatchTimeline("1.2.421-live", patchesDir);
    expect(loaded).toEqual(view);
  });
  it("returns null for malformed timeline JSON or invalid entries", async () => {
    const timelinePath = path.join(patchesDir, "1.2.421-live.timeline.json");
    await writeFile(timelinePath, "{not-json", "utf-8");
    expect(await loadPatchTimeline("1.2.421-live", patchesDir)).toBeNull();

    await writeFile(
      timelinePath,
      JSON.stringify({ patchId: "1.2.421-live", entries: [{ noticeId: 1 }] }),
      "utf-8",
    );
    expect(await loadPatchTimeline("1.2.421-live", patchesDir)).toBeNull();
  });
});

describe("loadPatchReaderDocument", () => {
  it("rejects unsafe ids and returns null when raw text is missing", async () => {
    expect(
      await loadPatchReaderDocument("../1.2.421-live", { patchesDir, rawDir }),
    ).toBeNull();
    expect(
      await loadPatchReaderDocument("1.2.421-live", { patchesDir, rawDir }),
    ).toBeNull();
  });

  it("falls back to data/raw txt + meta and converts tables & sections cleanly (real 1.2.421)", async () => {
    await copyFile(
      "data/raw/1.2.421-live.txt",
      path.join(rawDir, "1.2.421-live.txt"),
    );
    await copyFile(
      "data/raw/1.2.421-live.meta.json",
      path.join(rawDir, "1.2.421-live.meta.json"),
    );

    const doc = await loadPatchReaderDocument("1.2.421-live", {
      patchesDir,
      rawDir,
    });
    expect(doc).not.toBeNull();
    expect(doc!.patchId).toBe("1.2.421-live");
    expect(doc!.version).toBe("1.2.421");
    expect(doc!.title).toContain("1.2.421");
    expect(doc!.sourceNotices.length).toBeGreaterThan(0);
    expect(doc!.sections.length).toBeGreaterThan(5);

    const allHtml = doc!.sections.map((s) => s.html).join("\n");
    expect(allHtml).toContain("<h2>");
    expect(allHtml).toContain("<h3>");
    expect(allHtml).toContain('<div class="reader-table-wrap"><table>');
    expect(allHtml).toContain("<td>");
    expect(allHtml).toContain("<ul>");
    for (const s of doc!.sections) {
      expect(s.id.length).toBeGreaterThan(0);
      expect(s.title.length).toBeGreaterThan(0);
      expect(s.textLength).toBeGreaterThan(0);
      expect(s.html).not.toContain("<script");
    }
  });

  it("HTML-escapes raw text and converts markdown tables without XSS", async () => {
    const raw = [
      "개요",
      "  개요",
      '<script>alert("xss")</script>',
      '- <img src=x onerror="alert(1)"> 아이템',
      "ㅣ소제목 & 확인",
      "| 이름 | 설명 |",
      "| --- | --- |",
      "| <b>치명상</b> | 공격력 & 방어력 <10> |",
    ].join("\n");
    await writeFile(path.join(rawDir, "9.9.999-live.txt"), raw, "utf-8");
    await writeFile(
      path.join(rawDir, "9.9.999-live.meta.json"),
      JSON.stringify({
        patchId: "9.9.999-live",
        title: "<테스트> 업데이트",
        sourceUrl: "https://maplestory.nexon.com/news/update/900",
        fetchedAt: "2026-12-01T00:00:00.000Z",
      }),
      "utf-8",
    );

    const doc = await loadPatchReaderDocument("9.9.999-live", {
      patchesDir,
      rawDir,
    });
    expect(doc).not.toBeNull();
    expect(doc!.title).toBe("<테스트> 업데이트");
    expect(doc!.sourceNotices).toEqual([
      { title: "<테스트> 업데이트", url: "https://maplestory.nexon.com/news/update/900" },
    ]);

    const allHtml = doc!.sections.map((s) => s.html).join("\n");
    expect(allHtml).not.toContain("<script");
    expect(allHtml).not.toContain("<img");
    expect(allHtml).not.toContain("<b>");
    expect(allHtml).toContain("&lt;script&gt;");
    expect(allHtml).toContain("&lt;img");
    expect(allHtml).toContain('<div class="reader-table-wrap"><table>');
    expect(allHtml).toContain("<td>");
    expect(allHtml).toContain("<h2>");
    expect(allHtml).toContain("<h3>");
    expect(allHtml).toContain("<ul>");
  });

  it("prefers a prebuilt .reader.json in patchesDir when present", async () => {
    const prebuilt = {
      patchId: "1.2.421-live",
      version: "1.2.421",
      title: "사전 생성된 리더 문서",
      sourceNotices: [],
      sections: [
        { id: "sec-a", title: "섹션 A", html: "<h2>섹션 A</h2>", textLength: 4 },
      ],
      generatedAt: "2026-12-01T00:00:00.000Z",
    };
    await writeFile(
      path.join(patchesDir, "1.2.421-live.reader.json"),
      JSON.stringify(prebuilt),
      "utf-8",
    );
    const doc = await loadPatchReaderDocument("1.2.421-live", {
      patchesDir,
      rawDir,
    });
    expect(doc).toEqual(prebuilt);
  });

  it("falls back safely when prebuilt reader or metadata JSON is malformed", async () => {
    await writeFile(
      path.join(patchesDir, "1.2.421-live.reader.json"),
      "{not-json",
      "utf-8",
    );
    await writeFile(path.join(rawDir, "1.2.421-live.txt"), "raw text", "utf-8");
    await writeFile(path.join(rawDir, "1.2.421-live.meta.json"), "{not-json", "utf-8");

    const doc = await loadPatchReaderDocument("1.2.421-live", {
      patchesDir,
      rawDir,
    });
    expect(doc).not.toBeNull();
    expect(doc!.sourceNotices).toEqual([]);
  });
});
