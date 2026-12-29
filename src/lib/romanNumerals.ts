const UNICODE_ROMAN_MAP: Readonly<Record<string, string>> = {
  "\u2160": "1", // Ⅰ
  "\u2161": "2", // Ⅱ
  "\u2162": "3", // Ⅲ
  "\u2163": "4", // Ⅳ
  "\u2164": "5", // Ⅴ
  "\u2165": "6", // Ⅵ
  "\u2166": "7", // Ⅶ
  "\u2167": "8", // Ⅷ
  "\u2168": "9", // Ⅸ
  "\u2169": "10", // Ⅹ
  "\u216A": "11", // Ⅺ
  "\u216B": "12", // Ⅻ
  "\u2170": "1", // ⅰ
  "\u2171": "2", // ⅱ
  "\u2172": "3", // ⅲ
  "\u2173": "4", // ⅳ
  "\u2174": "5", // ⅴ
  "\u2175": "6", // ⅵ
  "\u2176": "7", // ⅶ
  "\u2177": "8", // ⅷ
  "\u2178": "9", // ⅸ
  "\u2179": "10", // ⅹ
  "\u217A": "11", // ⅺ
  "\u217B": "12", // ⅻ
};

const ASCII_ROMAN_MAP: Readonly<Record<string, string>> = {
  I: "1",
  II: "2",
  III: "3",
  IV: "4",
  V: "5",
  VI: "6",
  VII: "7",
  VIII: "8",
  IX: "9",
  X: "10",
  XI: "11",
  XII: "12",
};

const URL_SPLIT_RE = /(https?:\/\/\S+)/g;
const HTML_TAG_SPLIT_RE = /(<[^>]+>)/g;

const KOREAN_BEFORE_UNICODE_ROMAN_RE =
  /([가-힣])([\u2160-\u216B\u2170-\u217B])/g;
const UNICODE_ROMAN_RE = /[\u2160-\u216B\u2170-\u217B]/g;

const ROMAN_LIST_START_RE =
  /(?<![A-Za-z0-9])(I|V)(\s*(?:,|~|-|·|\/)\s*)(II|III|IV|V|VI|VII|VIII|IX|X|XI|XII)(?![A-Za-z0-9])/g;

const NOUN_SINGLE_ROMAN_RE =
  /(스탯|코어|단계|시즌|티어|액트|챕터|등급|마크|에피소드|파트|스킬|레벨|세트|심볼|버전)(\s*)(I|V|X)(?![A-Za-z0-9])/g;

const FIFTH_JOB_V_RE = /(?<![A-Za-z0-9])V(\s*)(코어|매트릭스|포인트)/g;

const KOREAN_BEFORE_MULTI_ROMAN_RE =
  /([가-힣])(VIII|VII|XII|III|II|IV|VI|IX|XI)(?![A-Za-z0-9])/g;

const MULTI_ROMAN_RE =
  /(?<![A-Za-z0-9])(VIII|VII|XII|III|II|IV|VI|IX|XI)(?![A-Za-z0-9])/g;

function normalizeRomanNumeralsInSegment(segment: string): string {
  if (!segment) return segment;
  return segment
    .replace(
      KOREAN_BEFORE_UNICODE_ROMAN_RE,
      (_, hangul: string, roman: string) =>
        `${hangul} ${UNICODE_ROMAN_MAP[roman] ?? roman}`,
    )
    .replace(UNICODE_ROMAN_RE, (roman) => UNICODE_ROMAN_MAP[roman] ?? roman)
    .replace(
      ROMAN_LIST_START_RE,
      (_, first: string, sep: string, second: string) =>
        `${ASCII_ROMAN_MAP[first] ?? first}${sep}${ASCII_ROMAN_MAP[second] ?? second}`,
    )
    .replace(
      NOUN_SINGLE_ROMAN_RE,
      (_, noun: string, space: string, roman: string) =>
        `${noun}${space || " "}${ASCII_ROMAN_MAP[roman] ?? roman}`,
    )
    .replace(
      FIFTH_JOB_V_RE,
      (_, space: string, noun: string) => `5차${space}${noun}`,
    )
    .replace(
      KOREAN_BEFORE_MULTI_ROMAN_RE,
      (_, hangul: string, roman: string) =>
        `${hangul} ${ASCII_ROMAN_MAP[roman] ?? roman}`,
    )
    .replace(MULTI_ROMAN_RE, (roman) => ASCII_ROMAN_MAP[roman] ?? roman);
}

/**
 * Converts Unicode and ASCII Roman numerals used in MapleStory patch text into
 * Arabic numerals while leaving URLs and English acronyms untouched.
 */
export function normalizeRomanNumerals(text: string): string {
  if (!text) return text;
  if (!text.includes("http://") && !text.includes("https://")) {
    return normalizeRomanNumeralsInSegment(text);
  }
  return text
    .split(URL_SPLIT_RE)
    .map((part) =>
      part.startsWith("http://") || part.startsWith("https://")
        ? part
        : normalizeRomanNumeralsInSegment(part),
    )
    .join("");
}

/**
 * Applies `normalizeRomanNumerals` strictly to text nodes outside HTML tags.
 */
export function normalizeRomanNumeralsInHtml(html: string): string {
  if (!html) return html;
  return html
    .split(HTML_TAG_SPLIT_RE)
    .map((chunk) =>
      chunk.startsWith("<") && chunk.endsWith(">")
        ? chunk
        : normalizeRomanNumerals(chunk),
    )
    .join("");
}
