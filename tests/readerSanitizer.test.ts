import { describe, expect, it } from "vitest";
import {
  buildReaderSectionsFromPlainText,
  sanitizePatchReaderHtml,
} from "@/pipeline/readerSanitizer";

describe("sanitizePatchReaderHtml", () => {
  const baseUrl = "https://maplestory.nexon.com/news/notice/1001";

  it("removes active content, event handlers, and presentational attributes", () => {
    const html = `
      <div class="qs_info_wrap"><p>99,999</p><p>2026.12.26</p></div>
      <script>alert("xss")</script>
      <style>.x { color: red; }</style>
      <noscript>noscript</noscript>
      <iframe src="https://evil.example"></iframe>
      <svg><circle /></svg>
      <form><input value="x" /><button>go</button></form>
      <p onclick="alert(1)" onmouseover="evil()" style="color:red" class="note" id="p1" width="100" align="center">본문 텍스트</p>
      <a href="javascript:alert(1)" onclick="evil()" class="link">나쁜 링크</a>
      <img src="javascript:alert(1)" onerror="alert(2)" alt="bad" />
      <img src="data:image/png;base64,AAAA" alt="data" />
      <a href="https://example.com/guide" onclick="evil()" style="color:red">좋은 링크</a>
    `;

    const { sections } = sanitizePatchReaderHtml(html, baseUrl);
    expect(sections).toHaveLength(1);
    const out = sections[0].html;

    expect(out).not.toMatch(/<script/i);
    expect(out).not.toMatch(/<style/i);
    expect(out).not.toMatch(/<iframe/i);
    expect(out).not.toMatch(/<svg/i);
    expect(out).not.toMatch(/<form/i);
    expect(out).not.toMatch(/<input/i);
    expect(out).not.toMatch(/<button/i);
    expect(out).not.toMatch(/onclick|onmouseover|onerror/i);
    expect(out).not.toContain("style=");
    expect(out).not.toContain("class=\"note\"");
    expect(out).not.toContain("id=");
    expect(out).not.toContain("width=");
    expect(out).not.toContain("align=");
    expect(out).not.toContain("99,999");
    expect(out).not.toContain("javascript:");
    expect(out).not.toContain("data:image");
    expect(out).not.toContain("<img");
    expect(out).toContain("<p>본문 텍스트</p>");
    expect(out).toContain("나쁜 링크");
    expect(out).toContain(
      '<a href="https://example.com/guide" rel="noopener noreferrer" target="_blank">좋은 링크</a>',
    );
  });

  it("sanitizes links and images, upgrades file.nexon.com to https, and adds lazy loading", () => {
    const html = `
      <p>
        <a href="/News/Notice/1002">상대 링크</a>
        <a href="http://maplestory.nexon.com/news/notice/1003">http 링크</a>
        <img src="/images/a.png" alt="로컬" class="pic" width="500" height="300" />
        <img src="http://file.nexon.com/File/abc.png" alt="파일" />
        <img src="ftp://example.com/a.png" alt="ftp" />
      </p>
    `;
    const { sections } = sanitizePatchReaderHtml(html, baseUrl);
    const out = sections[0].html;

    expect(out).toContain(
      '<a href="https://maplestory.nexon.com/News/Notice/1002" rel="noopener noreferrer" target="_blank">상대 링크</a>',
    );
    expect(out).toContain(
      '<a href="http://maplestory.nexon.com/news/notice/1003" rel="noopener noreferrer" target="_blank">http 링크</a>',
    );
    expect(out).toContain(
      '<img src="https://maplestory.nexon.com/images/a.png" alt="로컬" loading="lazy" decoding="async">',
    );
    expect(out).toContain(
      '<img src="https://file.nexon.com/File/abc.png" alt="파일" loading="lazy" decoding="async">',
    );
    expect(out).not.toContain("ftp://");
    expect(out).not.toContain("width=");
    expect(out).not.toContain("height=");
    expect(out).not.toContain("class=\"pic\"");
  });

  it("wraps tables, preserves safe colspan/rowspan, and unwraps disallowed structural tags", () => {
    const html = `
      <font color="red"><p>폰트 텍스트</p></font>
      <table border="1" cellpadding="4" cellspacing="0" bgcolor="#fff" class="tbl">
        <thead><tr><th colspan="2" onclick="evil()">헤더</th></tr></thead>
        <tbody><tr><td rowspan="2" style="width:10px">셀</td><td>값</td></tr></tbody>
      </table>
    `;
    const { sections } = sanitizePatchReaderHtml(html, baseUrl);
    const out = sections[0].html;

    expect(out).toContain('<div class="reader-table-wrap">');
    expect(out).toContain("<table>");
    expect(out).toContain('<th colspan="2">헤더</th>');
    expect(out).toContain('<td rowspan="2">셀</td>');
    expect(out).not.toContain("<font");
    expect(out).not.toContain("border=");
    expect(out).not.toContain("cellpadding=");
    expect(out).not.toContain("bgcolor=");
    expect(out).not.toContain("style=");
    expect(out).not.toContain("class=\"tbl\"");
    expect(out).toContain("폰트 텍스트");
  });

  it("splits sections by top-level h1, falling back to h2 and then single section", () => {
    const h1Html = `
      <h1>개선 사항</h1>
      <p>첫 번째 내용</p>
      <h1>오류 수정</h1>
      <p>두 번째 내용</p>
    `;
    const h1Result = sanitizePatchReaderHtml(h1Html, baseUrl);
    expect(h1Result.sections.map((s) => s.id)).toEqual(["sec-1", "sec-2"]);
    expect(h1Result.sections.map((s) => s.title)).toEqual([
      "개선 사항",
      "오류 수정",
    ]);
    expect(h1Result.sections[0].html).toContain("<h1>개선 사항</h1>");
    expect(h1Result.sections[0].html).toContain("첫 번째 내용");
    expect(h1Result.sections[1].html).toContain("<h1>오류 수정</h1>");
    expect(h1Result.sections[1].html).toContain("두 번째 내용");
    expect(h1Result.sections[0].textLength).toBeGreaterThan(0);

    const h2Html = `
      <div class="se-contents">
        <h2>파트 A</h2><p>A 내용</p>
        <h2>파트 B</h2><p>B 내용</p>
      </div>
    `;
    const h2Result = sanitizePatchReaderHtml(h2Html, baseUrl);
    expect(h2Result.sections.map((s) => s.title)).toEqual(["파트 A", "파트 B"]);

    const plainResult = sanitizePatchReaderHtml(
      "<p>제목 없는 본문</p><p>내용</p>",
      baseUrl,
    );
    expect(plainResult.sections).toHaveLength(1);
    expect(plainResult.sections[0].id).toBe("sec-1");
    expect(plainResult.sections[0].title).toBe("본문");
    expect(plainResult.sections[0].html).toContain("제목 없는 본문");
  });

  it("returns no sections for empty or whitespace-only input", () => {
    expect(sanitizePatchReaderHtml("   <p> </p> ", baseUrl).sections).toEqual(
      [],
    );
    expect(sanitizePatchReaderHtml("", baseUrl).sections).toEqual([]);
  });
});

describe("buildReaderSectionsFromPlainText", () => {
  it("splits markdown-style ## headings and escapes HTML safely", () => {
    const raw = [
      "## [패치완료] ver1.2.422 마이너(5) 패치",
      "■ 레테 오류가 수정되었습니다.",
      "<script>alert(1)</script>",
      "",
      "## 개선 사항",
      "보우마스터 데미지가 변경되었습니다.",
    ].join("\n");

    const sections = buildReaderSectionsFromPlainText(raw);
    expect(sections).toHaveLength(2);
    expect(sections[0].id).toBe("sec-1");
    expect(sections[0].title).toBe("[패치완료] ver1.2.422 마이너(5) 패치");
    expect(sections[0].html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(sections[0].html).not.toContain("<script>");
    expect(sections[1].title).toBe("개선 사항");
    expect(sections[1].html).toBe(
      "<p>보우마스터 데미지가 변경되었습니다.</p>",
    );
    expect(sections[1].textLength).toBe(
      "보우마스터 데미지가 변경되었습니다.".length,
    );
  });

  it("falls back to a single section and returns empty for blank input", () => {
    const sections = buildReaderSectionsFromPlainText(
      "첫 줄\n둘째 줄",
    );
    expect(sections).toHaveLength(1);
    expect(sections[0].title).toBe("본문");
    expect(sections[0].html).toBe("<p>첫 줄</p><p>둘째 줄</p>");
    expect(buildReaderSectionsFromPlainText("   \n  ")).toEqual([]);
  });
});
