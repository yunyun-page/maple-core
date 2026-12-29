import { describe, expect, it } from "vitest";
import {
  normalizeRomanNumerals,
  normalizeRomanNumeralsInHtml,
} from "@/lib/romanNumerals";

describe("normalizeRomanNumerals", () => {
  it("normalizes MapleStory HEXA stat, core, and skill Roman numerals", () => {
    expect(normalizeRomanNumerals("HEXA 스탯 코어 IV 개방")).toBe(
      "HEXA 스탯 코어 4 개방",
    );
    expect(normalizeRomanNumerals("스탯 코어 Ⅲ의 코어 레벨이 20 이상")).toBe(
      "스탯 코어 3의 코어 레벨이 20 이상",
    );
    expect(normalizeRomanNumerals("HEXA 스탯I ~ HEXA 스탯IV")).toBe(
      "HEXA 스탯 1 ~ HEXA 스탯 4",
    );
    expect(normalizeRomanNumerals("HEXA 스탯 코어 I, II, III, IV 20레벨")).toBe(
      "HEXA 스탯 코어 1, 2, 3, 4 20레벨",
    );
    expect(normalizeRomanNumerals("빅뱅 VI/트라이엄프 페더 VI")).toBe(
      "빅뱅 6/트라이엄프 페더 6",
    );
    expect(normalizeRomanNumerals("크래프트:자벨린Ⅱ")).toBe(
      "크래프트:자벨린 2",
    );
    expect(normalizeRomanNumerals("멀티플 옵션 : M-FL VI의 데미지")).toBe(
      "멀티플 옵션 : M-FL 6의 데미지",
    );
    expect(normalizeRomanNumerals("V 코어 및 V 매트릭스 V포인트")).toBe(
      "5차 코어 및 5차 매트릭스 5차포인트",
    );
  });

  it("preserves URLs and non-Roman English words/acronyms", () => {
    const url = "https://maplestory.nexon.com/News/Update/818?part=IV&x=II";
    expect(normalizeRomanNumerals(`원문 ${url} 참고 (스탯 IV)`)).toBe(
      `원문 ${url} 참고 (스탯 4)`,
    );
    expect(
      normalizeRomanNumerals("VIP MVP LIVE MAX UI AI I/O GreenID"),
    ).toBe("VIP MVP LIVE MAX UI AI I/O GreenID");
  });

  it("normalizes only text content inside HTML without mutating tags or attributes", () => {
    const input =
      '<p data-core="IV"><a href="https://example.com/II/III">스탯 코어 Ⅳ</a> · <span>빅뱅 VI</span></p>';
    expect(normalizeRomanNumeralsInHtml(input)).toBe(
      '<p data-core="IV"><a href="https://example.com/II/III">스탯 코어 4</a> · <span>빅뱅 6</span></p>',
    );
  });
});
