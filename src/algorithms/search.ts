import {
  CATEGORY_LABEL,
  IMPACT_LABEL,
  PERSONA_GROUP_LABEL,
  formatKrw,
  formatStructuralTag,
  personaWhoLabel,
  revisionKindLabel,
} from "../lib/labels";
import { normalizeRomanNumerals } from "../lib/romanNumerals";
import type { ResolvedItemRevision } from "./revisions";
import type { PatchSummary } from "../lib/schema";

/**
 * Client-side patch search: whitespace-tolerant multi-token AND matching
 * over weighted fields, bounded Hangul choseong (initial jamo) matching,
 * phonetic Hangul jamo typo tolerance (Damerau-Levenshtein), compound/extra-space
 * fallback plans, and a curated MapleStory job/domain synonym map.
 */

const CHOSEONG = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const CHOSEONG_SET = new Set(Array.from(CHOSEONG));
const JUNGSEONG = [
  "ㅏ",
  "ㅔ", // ㅐ -> ㅔ (phonetic canonicalization)
  "ㅑ",
  "ㅖ", // ㅒ -> ㅖ
  "ㅓ",
  "ㅔ",
  "ㅕ",
  "ㅖ",
  "ㅗ",
  "ㅗㅏ", // ㅘ
  "ㅞ", // ㅙ -> ㅞ
  "ㅞ", // ㅚ -> ㅞ
  "ㅛ",
  "ㅜ",
  "ㅜㅓ", // ㅝ
  "ㅞ", // ㅞ
  "ㅜㅣ", // ㅟ
  "ㅠ",
  "ㅡ",
  "ㅡㅣ", // ㅢ
  "ㅣ",
] as const;
const JONGSEONG = [
  "",
  "ㄱ",
  "ㄲ",
  "ㄱㅅ", // ㄳ
  "ㄴ",
  "ㄴㅈ", // ㄵ
  "ㄴㅎ", // ㄶ
  "ㄷ",
  "ㄹ",
  "ㄹㄱ", // ㄺ
  "ㄹㅁ", // ㄻ
  "ㄹㅂ", // ㄼ
  "ㄹㅅ", // ㄽ
  "ㄹㅌ", // ㄾ
  "ㄹㅍ", // ㄿ
  "ㄹㅎ", // ㅀ
  "ㅁ",
  "ㅂ",
  "ㅂㅅ", // ㅄ
  "ㅅ",
  "ㅆ",
  "ㅇ",
  "ㅈ",
  "ㅊ",
  "ㅋ",
  "ㅌ",
  "ㅍ",
  "ㅎ",
] as const;
const STANDALONE_JAMO_CANONICAL: Record<string, string> = {
  ㅐ: "ㅔ",
  ㅒ: "ㅖ",
  ㅙ: "ㅞ",
  ㅚ: "ㅞ",
  ㅘ: "ㅗㅏ",
  ㅝ: "ㅜㅓ",
  ㅟ: "ㅜㅣ",
  ㅢ: "ㅡㅣ",
  ㄳ: "ㄱㅅ",
  ㄵ: "ㄴㅈ",
  ㄶ: "ㄴㅎ",
  ㄺ: "ㄹㄱ",
  ㄻ: "ㄹㅁ",
  ㄼ: "ㄹㅂ",
  ㄽ: "ㄹㅅ",
  ㄾ: "ㄹㅌ",
  ㄿ: "ㄹㅍ",
  ㅀ: "ㄹㅎ",
  ㅄ: "ㅂㅅ",
};
const PURE_ASCII_RE = /^[a-z0-9]+$/;
const SEPARATOR_SPLIT_RE = /[\s·,\./\-()\[\]{}'"'‘’“”~:;!?]+/;

/** Lowercase, normalize Roman numerals to Arabic, and strip whitespace / common separators. */
export function normalizeSearchText(text: string): string {
  return normalizeRomanNumerals(text)
    .toLowerCase()
    .replace(/[\s·,\./\-()\[\]{}'"'‘’“”~:;!?]/g, "");
}

/**
 * Decompose Hangul syllables into phonetic jamo sequence with vowel canonicalization
 * (ㅐ≡ㅔ, ㅒ≡ㅖ, ㅙ≡ㅚ≡ㅞ) and compound vowel/final expansion. Keeps ASCII alphanumerics.
 * E.g. "스탯" & "스텟" both -> "ㅅㅡㅌㅔㅅ".
 */
export function decomposeHangulJamo(text: string): string {
  const norm = normalizeSearchText(text);
  let out = "";
  for (let i = 0; i < norm.length; i++) {
    const ch = norm[i];
    const code = norm.charCodeAt(i);
    if (code >= 0xac00 && code <= 0xd7a3) {
      const s = code - 0xac00;
      const cho = Math.floor(s / 588);
      const jung = Math.floor((s % 588) / 28);
      const jong = s % 28;
      out += CHOSEONG[cho] + JUNGSEONG[jung] + JONGSEONG[jong];
    } else if (STANDALONE_JAMO_CANONICAL[ch] !== undefined) {
      out += STANDALONE_JAMO_CANONICAL[ch];
    } else if (
      (code >= 48 && code <= 57) ||
      (code >= 97 && code <= 122) ||
      (code >= 0x3131 && code <= 0x3163)
    ) {
      out += ch;
    }
  }
  return out;
}

/**
 * Bounded Optimal String Alignment (Damerau-Levenshtein) distance.
 * Counts insertion, deletion, substitution, and adjacent transposition as cost 1.
 * Returns `maxDist + 1` immediately when distance exceeds `maxDist`.
 */
function boundedEditDistance(a: string, b: string, maxDist: number): number {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;

  let prevPrev = new Int32Array(lb + 1);
  let prev = new Int32Array(lb + 1);
  let curr = new Int32Array(lb + 1);

  for (let j = 0; j <= lb; j++) prev[j] = j;

  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      let val = Math.min(
        prev[j] + 1, // deletion
        curr[j - 1] + 1, // insertion
        prev[j - 1] + cost, // substitution
      );
      if (
        i > 1 &&
        j > 1 &&
        ca === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === b.charCodeAt(j - 1)
      ) {
        val = Math.min(val, prevPrev[j - 2] + 1); // adjacent transposition
      }
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prevPrev;
    prevPrev = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[lb] <= maxDist ? prev[lb] : maxDist + 1;
}

function getFuzzyMaxDist(
  qJamo: string,
  pureChoseong: boolean,
): { maxDist: number; requireSameFirst: boolean } {
  if (pureChoseong || qJamo.length < 4) {
    return { maxDist: -1, requireSameFirst: false };
  }
  const len = qJamo.length;
  if (PURE_ASCII_RE.test(qJamo)) {
    if (len >= 8) return { maxDist: 2, requireSameFirst: false };
    if (len >= 5) return { maxDist: 1, requireSameFirst: false };
    return { maxDist: 1, requireSameFirst: true }; // len === 4 (e.g. hxea -> hexa)
  }
  if (len >= 9) return { maxDist: 2, requireSameFirst: false };
  if (len >= 6) return { maxDist: 1, requireSameFirst: false };
  if (len === 5) return { maxDist: 1, requireSameFirst: true }; // 헷사 -> 헥사
  return { maxDist: 0, requireSameFirst: false }; // len === 4: phonetic exact only
}

/**
 * Prefix-aware fuzzy match of a query jamo string against a word (or 2-word bigram)
 * jamo string. Returns the best distance (0..maxDist) or `maxDist + 1` if no match.
 */
function fuzzyMatchWordJamo(
  qJamo: string,
  wordJamo: string,
  maxDist: number,
  requireSameFirst: boolean,
): number {
  if (maxDist < 0 || wordJamo.length < 4) return maxDist + 1;
  if (requireSameFirst && qJamo[0] !== wordJamo[0]) return maxDist + 1;

  const qLen = qJamo.length;
  const wLen = wordJamo.length;
  let best = maxDist + 1;

  if (Math.abs(qLen - wLen) <= maxDist) {
    const d = boundedEditDistance(qJamo, wordJamo, maxDist);
    if (d <= maxDist && d / Math.max(qLen, wLen) <= 0.25) {
      best = d;
    }
  }

  // Korean particles (보우마스터의, 스타포스를) or compound words: check prefixes
  if (best > 1 && wLen > qLen) {
    const minP = Math.max(4, qLen - maxDist);
    const maxP = Math.min(wLen, qLen + maxDist);
    for (let pLen = minP; pLen <= maxP; pLen++) {
      const prefix = wordJamo.slice(0, pLen);
      const d = boundedEditDistance(qJamo, prefix, Math.min(maxDist, best - 1));
      if (d <= maxDist && d / Math.max(qLen, pLen) <= 0.25 && d < best) {
        best = d;
      }
    }
  }

  return best;
}

/**
 * Decompose Hangul syllables to their initial jamo (choseong), keeping
 * standalone jamo and alphanumerics. E.g. "보우마스터" -> "ㅂㅇㅁㅅㅌ".
 */
export function decomposeChoseong(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xac00 && code <= 0xd7a3) {
      out += CHOSEONG[Math.floor((code - 0xac00) / 588)];
    } else if (code >= 0x3131 && code <= 0x314e && CHOSEONG_SET.has(text[i])) {
      out += text[i];
    } else if ((code >= 48 && code <= 57) || (code >= 97 && code <= 122)) {
      out += text[i];
    } else if (code >= 65 && code <= 90) {
      out += String.fromCharCode(code + 32);
    }
  }
  return out;
}

function hasChoseong(token: string): boolean {
  for (let i = 0; i < token.length; i++) {
    if (CHOSEONG_SET.has(token[i])) return true;
  }
  return false;
}

function isPureChoseong(token: string): boolean {
  if (token.length === 0) return false;
  for (let i = 0; i < token.length; i++) {
    if (!CHOSEONG_SET.has(token[i])) return false;
  }
  return true;
}

/**
 * Bounded ordered subsequence check inside a single word's choseong string.
 * Prevents short 2-jamo queries like "ㅂㅁ" from matching across unrelated
 * words separated by a wide gap, while still matching "ㅂㅁ" inside "ㅂㅇㅁㅅㅌ".
 */
function isBoundedSubsequence(
  needle: string,
  haystack: string,
  maxExtraGap = 2,
): boolean {
  if (!needle || needle.length > haystack.length) return false;
  const maxSpan = needle.length - 1 + maxExtraGap;

  for (let start = 0; start < haystack.length; start++) {
    if (haystack[start] !== needle[0]) continue;
    let ni = 1;
    let lastPos = start;
    for (
      let hi = start + 1;
      hi < haystack.length && hi - start <= maxSpan && ni < needle.length;
      hi++
    ) {
      if (haystack[hi] === needle[ni]) {
        ni += 1;
        lastPos = hi;
      }
    }
    if (ni >= needle.length && lastPos - start <= maxSpan) {
      return true;
    }
  }
  return false;
}

/** Split the query on whitespace and normalize each token. */
export function tokenizeSearchQuery(query: string): string[] {
  return query
    .split(/\s+/)
    .map(normalizeSearchText)
    .filter(Boolean);
}

/**
 * MapleStory job / boss / currency / system synonym map (normalized key ->
 * canonical terms as they appear in official patch text).
 */
export const SEARCH_SYNONYMS: Record<string, readonly string[]> = {
  // 직업 약어
  보마: ["보우마스터"],
  윈브: ["윈드브레이커"],
  나로: ["나이트로드"],
  섀도: ["섀도어"],
  듀블: ["듀얼블레이드"],
  불독: ["아크메이지(불,독)", "불독"],
  썬콜: ["아크메이지(썬,콜)", "썬콜"],
  숍: ["비숍"],
  비숍: ["비숍"],
  히로: ["히어로"],
  히어로: ["히어로"],
  닼나: ["다크나이트"],
  팔라: ["팔라딘"],
  패파: ["패스파인더"],
  소마: ["소울마스터"],
  플위: ["플레임위자드"],
  나워: ["나이트워커"],
  메르: ["메르세데스"],
  루미: ["루미너스"],
  팬텀: ["팬텀"],
  데벤: ["데몬어벤져"],
  데슬: ["데몬슬레이어"],
  배메: ["배틀메이지"],
  와헌: ["와일드헌터"],
  엔버: ["엔젤릭버스터"],
  카인: ["카인"],
  칼리: ["칼리"],
  일리움: ["일리움"],
  카데나: ["카데나"],
  호영: ["호영"],
  라라: ["라라"],
  아델: ["아델"],
  아크: ["아크"],
  제로: ["제로"],
  블래: ["블래스터"],
  메카: ["메카닉"],
  제논: ["제논"],
  은월: ["은월"],
  신궁: ["신궁"],
  미하: ["미하일"],
  키네: ["키네시스"],
  아란: ["아란"],
  에반: ["에반"],
  스트: ["스트라이커"],
  스커: ["스트라이커"],
  캐논: ["캐논슈터"],
  캐슈: ["캐논슈터"],
  캡틴: ["캡틴"],
  카이저: ["카이저"],
  바이퍼: ["바이퍼"],
  레테: ["레테"],
  렌: ["렌"],

  // 재화·경제·BM
  결정석: ["강렬한힘의결정", "결정석"],
  강렬한힘의결정: ["강렬한힘의결정", "결정석"],
  메포: ["메이플포인트", "메포"],
  조각: ["솔에르다조각", "조각"],
  에르다: ["솔에르다", "에르다"],
  경쿠: ["경험치쿠폰"],
  성비: ["성장의비약"],
  익성비: ["익스트림성장의비약"],
  상급exp: ["상급exp교환권", "상급exp"],
  경매장: ["메이플옥션", "옥션", "경매장"],
  메이플옥션: ["메이플옥션", "옥션", "경매장"],
  블큐: ["큐브", "잠재능력재설정"],
  에큐: ["큐브", "에디셔널큐브", "잠재능력재설정"],
  화큐: ["큐브", "잠재능력재설정"],
  플카가: ["플래티넘카르마의가위"],
  직변: ["직업변경권", "직업변경"],
  자전: ["직업변경권", "자유전직"],
  체스: ["체인지스크롤"],
  제네패스: ["제네시스패스"],
  제패: ["제네시스패스"],

  // 보스·콘텐츠·시스템 (SELECTION 1.2.209 포함)
  검마: ["검은마법사"],
  세렌: ["선택받은세렌", "세렌"],
  칼로스: ["감시자칼로스", "칼로스"],
  카링: ["카링"],
  림보: ["림보"],
  익림: ["익스트림림보", "림보"],
  발드: ["발드릭스"],
  익발: ["익스트림발드릭스", "발드릭스"],
  벨로나: ["벨로나"],
  힐데: ["힐데"],
  하보크: ["하보크"],
  대적자: ["최초의대적자", "대적자"],
  에픽: ["에픽던전"],
  에던: ["에픽던전"],
  챌섭: ["챌린저스월드"],
  아즈모스: ["아즈모스협곡"],
  하버: ["하이퍼버닝"],
  블아: ["블루아카이브"],
  티니핑: ["티니핑"],
  피방: ["pc방"],
  보돌: ["멀티월드보돌", "주간보스"],
  울폴: ["울티마폴리스"],
  프어심: ["프라임어센틱심볼"],
  어셈블: ["어셈블"],
  디바: ["dva", "디바"],
  dva: ["dva", "디바"],
  몬파핸즈: ["몬스터파크핸즈"],
  아스트라: ["아스트라보조무기", "아스트라"],
  헥사: ["hexa", "헥사", "6차"],
  hexa: ["hexa", "헥사", "6차"],
  "6차": ["6차", "hexa", "헥사"],
  헥사코어: ["hexa코어", "스탯코어", "마스터리코어", "스킬코어", "공용코어"],
  헥사스탯: ["hexa스탯", "스탯코어"],
  헥사스킬: ["hexa스킬", "마스터리코어", "오리진스킬", "어센트스킬"],
  마스터리코어: ["마스터리코어", "hexa"],
  스탯코어: ["스탯코어", "hexa스탯", "hexa코어"],
  솔야누스: ["솔야누스", "공용코어"],
  야누스: ["솔야누스"],

  // 영향(버프/너프)·유저 세그먼트(스펙/플레이 스타일)
  너프: ["하향"],
  버프: ["상향"],
  복합영향: ["복합"],
  유지: ["변동없음"],
  중스펙: ["중간스펙"],
  뉴비: ["저스펙", "메린이"],
  복귀: ["저스펙", "메린이"],
  초보: ["저스펙", "메린이"],
  보스돌이: ["멀티월드보돌", "주간보스"],
  주보돌이: ["멀티월드보돌", "주간보스"],
  엔드스펙: ["고스펙"],

  // 썬데이·이벤트·강화·보상 약어
  몬파: ["몬스터파크", "몬파"],
  어빌: ["어빌리티", "어빌"],
  스파: ["스타포스"],
  코젬: ["코어젬스톤", "코젬"],
  아케인: ["아케인심볼", "아케인리버", "아케인"],
  어센틱: ["어센틱심볼", "어센틱"],
  주흔: ["주문의흔적"],
  선데이: ["썬데이", "선데이"],
  칠흑: ["칠흑의보스세트", "칠흑"],
  광휘: ["광휘의보스세트", "광휘"],
};

/** Curated pure-choseong abbreviations mapped to canonical terms. */
export const CHOSEONG_ALIASES: Record<string, readonly string[]> = {
  ㅂㅁ: ["보우마스터"],
  ㄴㄹ: ["나이트로드"],
  ㅇㅂ: ["윈드브레이커", "엔젤릭버스터"],
  ㄷㄴ: ["다크나이트"],
  ㅍㅍ: ["패스파인더"],
  ㅁㅅ: ["메소"],
  ㄱㅈㅅ: ["강렬한힘의결정", "결정석"],
  ㅂㅅ: ["보스", "비숍"],
  ㅁㅍ: ["메이플포인트", "메포"],
  ㅈㅂ: ["직업변경권", "직업변경"],
  ㅊㅅ: ["챌린저스월드", "체인지스크롤"],
  ㄴㅍ: ["하향"],
  ㅂㅍ: ["상향"],
  ㄴㅂ: ["저스펙", "메린이"],
  ㅁㄹㅇ: ["메린이", "저스펙"],
  ㅎㅅ: ["hexa", "헥사"],
};

const NORMALIZED_SYNONYMS = new Map<string, readonly string[]>(
  Object.entries(SEARCH_SYNONYMS).map(
    ([k, list]): [string, readonly string[]] => [
      normalizeSearchText(k),
      list.map(normalizeSearchText).filter(Boolean),
    ],
  ),
);

interface SynonymEntry {
  key: string;
  keyJamo: string;
  targets: readonly string[];
}

const SYNONYM_ENTRIES: readonly SynonymEntry[] = Array.from(
  NORMALIZED_SYNONYMS.entries(),
).map(([key, targets]) => ({
  key,
  keyJamo: decomposeHangulJamo(key),
  targets,
}));

const SYNONYM_KEYS_BY_JAMO = new Map<string, string[]>();
for (const entry of SYNONYM_ENTRIES) {
  if (!entry.keyJamo) continue;
  const list = SYNONYM_KEYS_BY_JAMO.get(entry.keyJamo);
  if (list) list.push(entry.key);
  else SYNONYM_KEYS_BY_JAMO.set(entry.keyJamo, [entry.key]);
}

const SORTED_SYNONYM_KEYS = [...NORMALIZED_SYNONYMS.keys()]
  .filter((k) => k.length >= 2)
  .sort((a, b) => b.length - a.length);

const NORMALIZED_CHOSEONG_ALIASES = new Map<string, readonly string[]>(
  Object.entries(CHOSEONG_ALIASES).map(
    ([k, list]): [string, readonly string[]] => [
      k,
      list.map(normalizeSearchText).filter(Boolean),
    ],
  ),
);

/**
 * Expand a normalized search token into itself plus any domain synonyms.
 * Shared with revisions.ts for consistent diff-to-item matching.
 */
export function expandSearchSynonyms(rawToken: string): string[] {
  const norm = normalizeSearchText(rawToken);
  if (!norm) return [];
  const expanded = NORMALIZED_SYNONYMS.get(norm);
  if (!expanded) return [norm];
  const out = new Set<string>([norm, ...expanded]);
  return [...out];
}

export interface SearchField {
  weight: number;
  /** Normalized text (lowercase, separators stripped). */
  text: string;
  /** Phonetic Hangul jamo decomposition of `text`. */
  jamo: string;
  /** Choseong decomposition of the same text. */
  choseong: string;
  /** True for short, high-precision fields (title, job, skill). */
  highPrecision: boolean;
  /** Per-word choseong strings (populated only for highPrecision fields). */
  wordChoseongs: string[];
  /** Deduplicated word and adjacent 2-word bigram jamo strings (len >= 4). */
  wordJamos: string[];
}

export interface SearchIndexEntry {
  /** Normalized title / summary, used for multi-token phrase bonuses. */
  title: string;
  summary: string;
  fields: SearchField[];
}

export type SearchIndex = Map<string, SearchIndexEntry>;

function collectWordJamos(rawJoined: string): string[] {
  const words = rawJoined
    .split(SEPARATOR_SPLIT_RE)
    .map(normalizeSearchText)
    .filter(Boolean);
  const seen = new Set<string>();
  for (let i = 0; i < words.length; i++) {
    const wj = decomposeHangulJamo(words[i]);
    if (wj.length >= 4) seen.add(wj);
    if (i + 1 < words.length) {
      const bi = decomposeHangulJamo(words[i] + words[i + 1]);
      if (bi.length >= 4 && bi.length <= 40) seen.add(bi);
    }
  }
  return [...seen];
}

function addField(
  fields: SearchField[],
  weight: number,
  highPrecision: boolean,
  ...texts: Array<string | undefined | null>
): string {
  const joined = texts.filter(Boolean).join(" ");
  const text = normalizeSearchText(joined);
  if (!text) return "";
  const wordChoseongs = highPrecision
    ? joined
        .split(SEPARATOR_SPLIT_RE)
        .map(decomposeChoseong)
        .filter((w) => w.length >= 2)
    : [];
  fields.push({
    weight,
    text,
    jamo: decomposeHangulJamo(text),
    choseong: decomposeChoseong(joined),
    highPrecision,
    wordChoseongs,
    wordJamos: collectWordJamos(joined),
  });
  return text;
}

/**
 * Create weighted SearchField entries from arbitrary text groups.
 * Shared across Patch feed, Events hub, Sunday Maple archive, and Jobs hub.
 */
export function createTextSearchFields(
  groups: ReadonlyArray<{
    weight: number;
    highPrecision?: boolean;
    texts: ReadonlyArray<string | null | undefined>;
  }>,
): SearchField[] {
  const fields: SearchField[] = [];
  for (const group of groups) {
    addField(fields, group.weight, Boolean(group.highPrecision), ...group.texts);
  }
  return fields;
}

/**
 * Precompute the weighted, normalized search index for every patch item.
 * Fields MUST be appended in non-increasing weight order so `searchItems`
 * can safely short-circuit once `best >= field.weight`.
 */
export function buildSearchIndex(
  patch: PatchSummary,
  revisionMap: Map<string, ResolvedItemRevision>,
): SearchIndex {
  const index: SearchIndex = new Map();

  for (const item of patch.items) {
    const fields: SearchField[] = [];

    const normalizedTitle = addField(fields, 100, true, item.title);
    if (item.balance_analysis) {
      addField(
        fields,
        60,
        true,
        item.balance_analysis.job,
        item.balance_analysis.skill,
      );
    }
    if (item.subtitle) addField(fields, 50, false, item.subtitle);
    const normalizedSummary = addField(fields, 35, false, item.summary);
    addField(fields, 30, false, ...item.warnings);
    addField(fields, 25, false, ...item.details);

    for (const pi of item.persona_impacts) {
      addField(
        fields,
        20,
        false,
        personaWhoLabel(pi),
        PERSONA_GROUP_LABEL[pi.group],
        IMPACT_LABEL[pi.impact].label,
        pi.reason,
      );
    }

    addField(
      fields,
      10,
      false,
      ...item.categories.flatMap((cat) => [cat, CATEGORY_LABEL[cat]]),
    );

    if (item.balance_analysis) {
      const pct = item.balance_analysis.theoretical_damage_delta_pct;
      addField(
        fields,
        10,
        false,
        item.balance_analysis.verdict,
        ...item.balance_analysis.structural_tags.map(formatStructuralTag),
        pct !== null ? `${pct > 0 ? "+" : ""}${pct}%` : "",
      );
    }

    if (item.bm_cost_breakdown) {
      const bm = item.bm_cost_breakdown;
      addField(
        fields,
        10,
        false,
        bm.item_name,
        bm.auction_note,
        formatKrw(bm.max_milestone_total),
        formatKrw(bm.unit_price),
        String(bm.max_milestone_total),
        String(bm.unit_price),
        bm.maple_point_allowed ? "메포 가능" : "메포 불가",
        bm.tradable ? "거래 가능" : "교환 불가",
      );
    }

    if (item.cosmetic_meta) {
      const cm = item.cosmetic_meta;
      addField(
        fields,
        10,
        false,
        cm.shared_scope,
        cm.dyeable ? "염색 가능" : "염색 불가",
        cm.tradable ? "거래 가능" : "교환 불가",
      );
    }

    const revision = revisionMap.get(item.id);
    addField(
      fields,
      10,
      false,
      item.diff_from_prev,
      revision?.text,
      revision ? revisionKindLabel(revision.kind) : "",
      revision?.dateShort,
    );

    index.set(item.id, {
      title: normalizedTitle,
      summary: normalizedSummary,
      fields,
    });
  }

  return index;
}

interface CompiledQueryToken {
  raw: string;
  jamo: string;
  fuzzyMaxDist: number;
  requireSameFirst: boolean;
  synonyms: readonly string[] | undefined;
  phoneticSynonyms: readonly string[];
  fuzzySynonyms1: readonly string[];
  fuzzySynonyms2: readonly string[];
  isPureChoseong: boolean;
  aliasTargets: readonly string[] | undefined;
  mixedChoseong: string | null;
  compoundParts: readonly CompiledQueryToken[] | null;
}

export interface CompiledSearchQuery {
  primary: readonly CompiledQueryToken[];
  merged: readonly CompiledQueryToken[] | null;
  compact: readonly CompiledQueryToken[] | null;
  phrase: string;
}

function isKnownSynonymKey(token: string): boolean {
  if (NORMALIZED_SYNONYMS.has(token)) return true;
  const jamo = decomposeHangulJamo(token);
  return Boolean(jamo && SYNONYM_KEYS_BY_JAMO.has(jamo));
}

function splitBySynonymPrefix(token: string, depth = 0): string[] | null {
  if (depth >= 2 || token.length < 4 || NORMALIZED_SYNONYMS.has(token)) {
    return null;
  }
  for (const key of SORTED_SYNONYM_KEYS) {
    if (key.length >= token.length) continue;
    if (token.startsWith(key)) {
      const rest = token.slice(key.length);
      if (rest.length >= 2) {
        const sub = splitBySynonymPrefix(rest, depth + 1);
        return sub ? [key, ...sub] : [key, rest];
      }
    }
    if (token.endsWith(key)) {
      const head = token.slice(0, token.length - key.length);
      if (head.length >= 2) {
        return [head, key];
      }
    }
  }
  return null;
}

function decomposeCompoundToken(token: string): string[] | null {
  const digitParts = token.match(/6차|[0-9]+|[^0-9]+/g);
  if (digitParts && digitParts.length >= 2) {
    const out: string[] = [];
    for (const part of digitParts) {
      if (part === "6차" || /^[0-9]+$/.test(part)) {
        out.push(part);
        continue;
      }
      const sub = splitBySynonymPrefix(part);
      if (sub) out.push(...sub);
      else out.push(part);
    }
    return out;
  }
  return splitBySynonymPrefix(token);
}

function compileQueryToken(
  token: string,
  allowCompound = true,
): CompiledQueryToken {
  const pureChoseong = isPureChoseong(token);
  let mixedChoseong: string | null = null;
  if (!pureChoseong && hasChoseong(token)) {
    const decomposed = decomposeChoseong(token);
    if (decomposed.length >= 2) {
      mixedChoseong = decomposed;
    }
  }
  const jamo = pureChoseong ? "" : decomposeHangulJamo(token);
  const { maxDist, requireSameFirst } = getFuzzyMaxDist(jamo, pureChoseong);
  const exactSynonyms = NORMALIZED_SYNONYMS.get(token);

  const phoneticSet = new Set<string>();
  const fuzzy1Set = new Set<string>();
  const fuzzy2Set = new Set<string>();
  const exactSet = new Set<string>(exactSynonyms ?? []);

  if (!pureChoseong && jamo.length >= 4) {
    for (let i = 0; i < SYNONYM_ENTRIES.length; i++) {
      const entry = SYNONYM_ENTRIES[i];
      if (entry.key === token) continue;
      if (entry.keyJamo === jamo) {
        for (const t of entry.targets) {
          if (!exactSet.has(t)) phoneticSet.add(t);
        }
        continue;
      }
      if (maxDist >= 1 && entry.keyJamo.length >= 4) {
        const d = boundedEditDistance(jamo, entry.keyJamo, maxDist);
        if (
          d <= maxDist &&
          (!requireSameFirst || jamo[0] === entry.keyJamo[0]) &&
          d / Math.max(jamo.length, entry.keyJamo.length) <= 0.25
        ) {
          const dest = d === 1 ? fuzzy1Set : fuzzy2Set;
          for (const t of entry.targets) {
            if (!exactSet.has(t) && !phoneticSet.has(t)) dest.add(t);
          }
        }
      }
    }
  }

  let compoundParts: CompiledQueryToken[] | null = null;
  if (allowCompound && !pureChoseong && token.length >= 3) {
    const parts = decomposeCompoundToken(token);
    if (parts && parts.length >= 2) {
      compoundParts = parts.map((p) => compileQueryToken(p, false));
    }
  }

  return {
    raw: token,
    jamo,
    fuzzyMaxDist: maxDist,
    requireSameFirst,
    synonyms: exactSynonyms,
    phoneticSynonyms: [...phoneticSet],
    fuzzySynonyms1: [...fuzzy1Set],
    fuzzySynonyms2: [...fuzzy2Set],
    isPureChoseong: pureChoseong,
    aliasTargets:
      pureChoseong && token.length >= 2
        ? NORMALIZED_CHOSEONG_ALIASES.get(token)
        : undefined,
    mixedChoseong,
    compoundParts,
  };
}

function buildMergedTokens(rawTokens: readonly string[]): string[] | null {
  if (rawTokens.length < 2) return null;
  const out: string[] = [];
  let changed = false;
  let i = 0;

  while (i < rawTokens.length) {
    let matchedSpan = 0;
    const maxSpan = Math.min(4, rawTokens.length - i);
    for (let span = maxSpan; span >= 2; span--) {
      const joined = rawTokens.slice(i, i + span).join("");
      if (isKnownSynonymKey(joined)) {
        out.push(joined);
        i += span;
        matchedSpan = span;
        changed = true;
        break;
      }
    }
    if (matchedSpan > 0) continue;

    // Merge consecutive 1-char non-digit fragments (e.g. "보 우" / "스 탯")
    if (
      rawTokens[i].length === 1 &&
      !/^[0-9]$/.test(rawTokens[i]) &&
      i + 1 < rawTokens.length &&
      !/^[0-9]+$/.test(rawTokens[i + 1])
    ) {
      let end = i + 1;
      while (
        end < rawTokens.length &&
        rawTokens[end].length === 1 &&
        !/^[0-9]$/.test(rawTokens[end])
      ) {
        end += 1;
      }
      out.push(rawTokens.slice(i, end).join(""));
      i = end;
      changed = true;
      continue;
    }

    out.push(rawTokens[i]);
    i += 1;
  }

  return changed ? out : null;
}

/**
 * Compile a raw query string once into primary, synonym-merged, and compact
 * fallback token plans so repeated scoring over many items stays fast.
 */
export function compileSearchQuery(query: string): CompiledSearchQuery {
  const rawTokens = tokenizeSearchQuery(query);
  if (rawTokens.length === 0) {
    return { primary: [], merged: null, compact: null, phrase: "" };
  }
  const primary = rawTokens.map((t) => compileQueryToken(t, true));
  const mergedRaw = buildMergedTokens(rawTokens);
  const compactStr = rawTokens.length >= 2 ? normalizeSearchText(query) : "";
  const mergedKey = mergedRaw ? mergedRaw.join("\0") : "";
  const primaryKey = rawTokens.join("\0");

  const merged =
    mergedRaw && mergedKey !== primaryKey && mergedKey !== compactStr
      ? mergedRaw.map((t) => compileQueryToken(t, true))
      : null;
  const compact =
    compactStr && compactStr !== primaryKey && compactStr !== mergedKey
      ? [compileQueryToken(compactStr, true)]
      : null;

  return {
    primary,
    merged,
    compact,
    phrase: compactStr,
  };
}

function matchFieldWeight(token: CompiledQueryToken, field: SearchField): number {
  if (field.text.includes(token.raw)) return field.weight;

  if (token.synonyms) {
    for (let i = 0; i < token.synonyms.length; i++) {
      if (field.text.includes(token.synonyms[i])) {
        return field.weight * 0.9;
      }
    }
  }

  if (token.isPureChoseong) {
    if (token.raw.length < 2) return 0;

    // 1. Curated pure-choseong alias match (e.g. "ㅂㅁ" -> "보우마스터")
    if (token.aliasTargets) {
      for (let i = 0; i < token.aliasTargets.length; i++) {
        if (field.text.includes(token.aliasTargets[i])) {
          return field.weight * 0.85;
        }
      }
    }

    // 2. Contiguous choseong substring match on any field
    if (field.choseong.includes(token.raw)) {
      return field.weight * 0.5;
    }

    // 3. Bounded subsequence only inside single words of high-precision fields
    if (field.highPrecision) {
      for (let i = 0; i < field.wordChoseongs.length; i++) {
        if (isBoundedSubsequence(token.raw, field.wordChoseongs[i], 2)) {
          return field.weight * 0.5;
        }
      }
    }

    return 0;
  }

  if (
    token.mixedChoseong !== null &&
    field.choseong.includes(token.mixedChoseong)
  ) {
    return field.weight * 0.5;
  }

  // Phonetic Hangul jamo exact substring match (e.g. 스텟 -> 스탯, 핵사 -> 헥사)
  if (token.jamo.length >= 4 && field.jamo.includes(token.jamo)) {
    return field.weight * 0.8;
  }

  // Phonetic synonym match (e.g. 스텟코어 -> 스탯코어)
  for (let i = 0; i < token.phoneticSynonyms.length; i++) {
    if (field.text.includes(token.phoneticSynonyms[i])) {
      return field.weight * 0.75;
    }
  }

  // Bounded Damerau-Levenshtein fuzzy match on precomputed word/bigram jamo
  if (token.fuzzyMaxDist >= 1) {
    let bestDist = token.fuzzyMaxDist + 1;
    for (let i = 0; i < field.wordJamos.length; i++) {
      const d = fuzzyMatchWordJamo(
        token.jamo,
        field.wordJamos[i],
        token.fuzzyMaxDist,
        token.requireSameFirst,
      );
      if (d < bestDist) {
        bestDist = d;
        if (bestDist === 1) break;
      }
    }
    if (bestDist <= token.fuzzyMaxDist) {
      if (bestDist === 1) return field.weight * 0.6;
      if (bestDist === 2) return field.weight * 0.4;
    }

    for (let i = 0; i < token.fuzzySynonyms1.length; i++) {
      if (field.text.includes(token.fuzzySynonyms1[i])) {
        return field.weight * 0.55;
      }
    }
    for (let i = 0; i < token.fuzzySynonyms2.length; i++) {
      if (field.text.includes(token.fuzzySynonyms2[i])) {
        return field.weight * 0.4;
      }
    }
  }

  return 0;
}

function bestTokenScore(
  token: CompiledQueryToken,
  fields: readonly SearchField[],
): number {
  let best = 0;
  for (const field of fields) {
    if (best >= field.weight) break;
    const w = matchFieldWeight(token, field);
    if (w > best) best = w;
  }
  return best;
}

function scorePlan(
  tokens: readonly CompiledQueryToken[],
  fields: readonly SearchField[],
  allowCompound: boolean,
): number {
  let total = 0;
  for (const token of tokens) {
    let best = bestTokenScore(token, fields);
    if (best === 0 && allowCompound && token.compoundParts) {
      let partTotal = 0;
      let allHit = true;
      for (const part of token.compoundParts) {
        const partScore = bestTokenScore(part, fields);
        if (partScore === 0) {
          allHit = false;
          break;
        }
        partTotal += partScore;
      }
      if (allHit) {
        best = (partTotal / token.compoundParts.length) * 0.85;
      }
    }
    if (best === 0) return 0; // AND semantics: every token must hit somewhere
    total += best;
  }
  return total;
}

/**
 * Score arbitrary weighted SearchFields against a compiled query using
 * primary -> merged-whitespace -> compact-whitespace fallback plans.
 * Returns 0 when the query does not match.
 */
export function scoreSearchFields(
  fields: readonly SearchField[],
  compiledQuery: CompiledSearchQuery,
): number {
  if (compiledQuery.primary.length === 0) return 1;
  const primaryScore = scorePlan(compiledQuery.primary, fields, true);
  if (primaryScore > 0) return primaryScore;

  if (compiledQuery.merged) {
    const mergedScore = scorePlan(compiledQuery.merged, fields, true);
    if (mergedScore > 0) return mergedScore * 0.9;
  }

  if (compiledQuery.compact) {
    const compactScore = scorePlan(compiledQuery.compact, fields, true);
    if (compactScore > 0) return compactScore * 0.85;
  }

  return 0;
}

/**
 * Filter items by multi-token AND matching (with Hangul jamo typo tolerance
 * and extra/omitted whitespace fallbacks) and rank by weighted score
 * (title matches first), falling back to the incoming order on ties.
 * An empty query returns the items in their original order.
 */
export function searchItems<T extends { id: string }>(
  items: readonly T[],
  query: string,
  index: SearchIndex,
): T[] {
  const compiled = compileSearchQuery(query);
  if (compiled.primary.length === 0) return [...items];

  const scored: Array<{ item: T; score: number; order: number }> = [];

  items.forEach((item, order) => {
    const entry = index.get(item.id);
    if (!entry) return;

    let total = scoreSearchFields(entry.fields, compiled);
    if (total === 0) return;

    if (compiled.phrase) {
      if (entry.title.includes(compiled.phrase)) total += 40;
      if (entry.summary.includes(compiled.phrase)) total += 15;
    }

    scored.push({ item, score: total, order });
  });

  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.map((s) => s.item);
}
