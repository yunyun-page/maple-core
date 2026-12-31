import { createHash } from "node:crypto";
import { GoogleGenAI, Type, type Schema } from "@google/genai";
import { load } from "cheerio";
import {
  MapleEventItemSchema,
  isHttpsUrl,
  isIsoDateOrDateTimeString,
  type MapleEventCategory,
  type MapleEventCostType,
  type MapleEventItem,
  type MapleEventSourceBoard,
  type MapleEventStore,
} from "@/lib/eventSchema";
import { normalizeRomanNumerals } from "@/lib/romanNumerals";
import { isAllowedNexonNoticeUrl } from "@/lib/schema";
import { DEFAULT_GEMINI_FALLBACK_MODELS } from "./analyzer";
import {
  fetchCashshopNoticeDetail,
  fetchEventNoticeDetail,
  listCashshopNotices,
  listEventNotices,
} from "./nexonApi";

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const CONTENT_HASH_VERSION = "v3";
const MAX_AI_TEXT_CHARS = 18_000;
const MULTIMODAL_TEXT_THRESHOLD = 1_000;
const MAX_MULTIMODAL_IMAGES = 4;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const IMAGE_FETCH_TIMEOUT_MS = 10_000;
const GEMINI_EVENT_TIMEOUT_MS = 60_000;
const GEMINI_EVENT_PACING_MS = 1_200;
const MAX_CASHSHOP_NOTICES = 15;
const DEFAULT_EVENT_SUMMARY_CONCURRENCY = 4;

const ALLOWED_EVENT_IMAGE_HOSTS = new Set([
  "file.nexon.com",
  "lwi.nexon.com",
  "maplestory.nexon.com",
  "nxfs.nexon.com",
  "ssl.nexon.com",
]);

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);

interface TextSegment {
  text: string;
  start: number;
  end: number;
}

interface ParsedDateToken {
  iso: string;
  ms: number;
  end: number;
}

export interface EventAiSummary {
  eventCategory?: MapleEventCategory;
  summaryLines: string[];
  tasks?: string[];
  specRewards?: string[];
  cosmeticRewards?: string[];
  costType?: MapleEventCostType;
  costSummary?: string | null;
  rewards?: string[];
  requirements: string[];
  exchangeEnd?: string | null;
  exchangeEvidence?: string | null;
}

export interface SummarizeEventParams {
  sourceBoard: MapleEventSourceBoard;
  title: string;
  eventStart: string | null;
  eventEnd: string | null;
  publishedAt: string;
  plainText: string;
  imageUrls: string[];
  fallbackYear: number;
}

export type SummarizeEventImpl = (
  params: SummarizeEventParams,
) => Promise<EventAiSummary | null>;

const DATE_TOKEN_RE =
  /(?:(?<y1>\d{4})\s*[년./-]\s*)?(?<m1>\d{1,2})\s*월\s*(?<d1>\d{1,2})\s*일?(?:\s*\([^)]*\))?|(?<y2>\d{4})\s*[./-]\s*(?<m2>\d{1,2})\s*[./-]\s*(?<d2>\d{1,2})(?:\s*\([^)]*\))?/g;

const TIME_TOKEN_RE =
  /^\s*(?:(오전|오후|AM|PM)\s*)?(\d{1,2})\s*(?::|시)\s*(\d{1,2})?\s*분?/i;

const EXCHANGE_CONTEXT_RE =
  /(보상\s*수령|수령\s*(?:가능\s*)?기간|수령\s*마감|교환\s*(?:가능\s*)?기간|교환\s*마감|교환\s*가능|코인\s*샵|코인샵|코인\s*상점|코인\s*교환|상점\s*이용|샵\s*이용|상품\s*교환|보상\s*교환|상점\s*운영|교환처|보상\s*지급|수령처)/;

const STRONG_DEADLINE_RE =
  /(수령\s*(?:가능\s*)?기간|교환\s*(?:가능\s*)?기간|수령\s*마감|교환\s*마감|상점\s*이용\s*기간|샵\s*이용\s*기간|이용\s*기간|마감|까지)/;

const REQUIREMENT_CONTEXT_RE =
  /(참여\s*대상\s*[:：]|참여\s*조건|참여\s*자격|선행\s*퀘스트|사전\s*퀘스트|스토리\s*퀘스트|\d+\s*레벨\s*이상|레벨\s*\d+\s*이상|Lv\.?\s*\d+\s*이상|\d+\s*이상(?:인)?\s*(?:캐릭터|플레이어|유저)|캐릭터\s*제한|메이플\s*ID당|계정당|월드당|월드\s*전용)/i;

const REWARD_ITEM_NOISE_RE =
  /(선택권|교환권|달성의\s*비약|강화권|심볼\s*[:：]|스킬\s*반지|쿠폰\s*\(|헤드셋|슈트)/;

const HIGHLIGHT_SIGNAL_RE =
  /(보상|획득|참여|이벤트|미션|출석|코인|교환|상품|증정|지급|매일|주간|누적|퀘스트|혜택|스페셜|선물|경험치|메소|아이템|스탬프|완료|할인|강화|버프|사냥)/;

const BOILERPLATE_RE =
  /(자세한\s*내용|공지사항|문의|copyright|https?:\/\/|이용약관|개인정보|서비스\s*이용|원활한\s*서비스|점검|유의사항\s*안내|아래\s*안내\s*문구가\s*(?:추가|수정|변경)되었습니다)/i;

const BARE_HEADING_RE =
  /^(?:[\[\{\(\<〈《『「]\s*)?(?:(?:이벤트|옥션|격파\s*미션|길드\s*아레나|챌린저스\s*월드|도전자의\s*장비\s*성장|하이퍼\s*버닝(?:\s*MAX)?\s*캐릭터|캐릭터\s*이름)\s*)?(?:오픈\s*기간|진행\s*기간|기간|참여\s*대상|참여\s*조건|참여\s*방법|진행\s*방법|판매\s*방법|구매\s*방법|보상\s*안내|보상|특별\s*혜택|혜택\s*알아보기|혜택|미션|주간\s*성장\s*미션|성장\s*미션|유의사항|참고사항|안내)(?:\s*[\]\}\)\>〉》』」])?$/i;

const WRAPPED_HEADING_RE =
  /^[\{\[\(\<〈《『「][^}\]\)\>〉》』」]{2,40}[\}\]\)\>〉》』」]$/;

const SENTENCE_ACTION_RE =
  /(?:습니다|합니다|됩니다|하세요|드립니다|할\s*수\s*있|받을\s*수\s*있|지급|획득|증정|교환할|교환\s*가능|적용되|진행되|완료\s*시|할인|제공|수령|까지|기간\s*[:：]|대상\s*[:：])/;

const CASHSHOP_TITLE_RE =
  /(캐시샵|로얄\s*스타일|원더베리|루나\s*쁘띠|루나\s*크리스탈|마스터\s*라벨|스페셜\s*라벨|골드애플|뷰티\s*어워즈|헤어\s*쿠폰|성형외과\s*쿠폰|패키지\s*판매|선데이\s*패키지|큐브\s*패키지|메이플\s*로얄|프리미엄\s*PC방|MVP\s*스페셜)/i;

const PARTIAL_PAID_HINT_RE =
  /(패스\s*구매|프리미엄\s*패스|챌린저스\s*패스|유료\s*패스|패스\s*활성화|스페셜\s*패스)/i;

const MESO_OR_POINT_HINT_RE =
  /(뉴네임\s*옥션|닉네임\s*익스프레스|메이플\s*옥션|입찰|낙찰|메이플\s*포인트)/i;

const EVENT_SUMMARY_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    eventCategory: {
      type: Type.STRING,
      enum: ["game", "cashshop"],
      description:
        "인게임 플레이 이벤트면 'game', 캐시샵 상품 판매·과금/유료 상품 중심 프로모션(루나 쁘띠, 로얄, 원더베리, 큐브·패키지, 유료 닉네임 서비스 등)이면 'cashshop'. 기본 무료 인게임 이벤트에 선택형 유료 패스가 붙은 경우는 'game'.",
    },
    summaryLines: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        "2~4개의 구체적인 핵심 요약 문장. 단순 목차·소제목·공지 제목 반복 절대 금지.",
    },
    tasks: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        "유저가 실제로 해야 할 일 1~5개 (예: '레벨 범위 몬스터 1,000마리 처치 (매일)', '시즌 보스 힐데 1회 격파', '캐시샵에서 루나 쁘띠 패키지 구매'). 구체적 횟수/주기가 공지에 있으면 포함.",
    },
    specRewards: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        "스펙업·육성에 직접 도움이 되는 보상 최대 6개 (예: '솔 에르다 / 솔 에르다 조각', '솔 야누스 스킬 강화권 (20레벨)', '아케인/어센틱 심볼', '경험치 4배 쿠폰', '스타포스 1+1 / 강화 비용 30% 할인', '특수 스킬 반지'). 없으면 빈 배열.",
    },
    cosmeticRewards: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        "스펙에 영향 없는 코디·치장 보상 최대 6개 (예: 'D.Va 헤드셋·메카 슈트 코디 세트', '메카닉 체키로이드', '데미지 스킨', '의자', '라이딩', '치장 펫'). 없으면 빈 배열.",
    },
    costType: {
      type: Type.STRING,
      enum: ["free", "partial_paid", "paid", "meso_or_point"],
      description:
        "비용 유형: 무료 참여='free', 기본 무료+유료 패스/추가 과금 선택='partial_paid', 캐시/메이플포인트 구매 필수='paid', 메소·메이플포인트 입찰/수수료='meso_or_point'.",
    },
    costSummary: {
      type: Type.STRING,
      nullable: true,
      description:
        "얼마를 써야 하는지 1줄 요약 (140자 이내). 무료면 '무료 (과금 없음)', 공지에 실제 가격(캐시/메이플포인트/메소)이 있으면 정확히 명시, 유료인데 가격이 본문에 없으면 '캐시 또는 메이플포인트 유료 구매 필요 (상세 가격 공지 참고)'. 없는 가격을 지어내지 말 것.",
    },
    requirements: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        "참여 조건(레벨, 월드, 선행 퀘스트, 메이플 ID/캐릭터당 제한 등) 최대 5개. 보상 아이템명이나 단순 '이벤트 참여 대상' 헤더 금지.",
    },
    exchangeEnd: {
      type: Type.STRING,
      nullable: true,
      description:
        "코인샵·보상 수령/교환 마감 일시 (KST ISO 형식 'YYYY-MM-DDTHH:mm:00+09:00' 또는 'YYYY-MM-DD'). 본문/이미지에 명시되지 않으면 null.",
    },
    exchangeEvidence: {
      type: Type.STRING,
      nullable: true,
      description:
        "exchangeEnd의 근거가 되는 공지 원문/이미지 문구 (최대 300자). exchangeEnd가 null이면 null.",
    },
  },
  required: [
    "eventCategory",
    "summaryLines",
    "tasks",
    "specRewards",
    "cosmeticRewards",
    "costType",
    "costSummary",
    "requirements",
  ],
};

const EVENT_SUMMARY_SYSTEM_PROMPT = `당신은 메이플스토리 공식 이벤트·캐시샵 공지를 유저가 10초 안에 판단할 수 있게 정리하는 편집자입니다.

유저가 가장 궁금한 4가지를 빠짐없이, 사실만 근거로 정리하세요:
1. [구분] eventCategory:
   - "game": 사냥·보스·출석·육성·버닝·썬데이·협동 등 인게임 이벤트 (기본 무료에 선택형 유료 패스가 붙은 챌린저스 패스 포함).
   - "cashshop": 캐시샵 판매 공지, 루나 쁘띠·로얄스타일·원더베리·골드애플·패키지·큐브·유료 닉네임 서비스 등 캐시/유료 상품 중심 이벤트.
2. [뭘 해야 하나요?] tasks (1~5개, 각 150자 이내):
   - "레벨 범위 몬스터 1,000마리 처치 (매일)", "시즌 보스 힐데 격파", "매일 출석 체크", "챌린저스 월드 260레벨 달성", "캐시샵에서 상품 구매"처럼 구체적인 행동·횟수·주기를 적으세요.
   - "이벤트 참여 방법", "{ 이벤트 기간 }" 같은 목차·소제목은 절대 금지입니다.
3. [뭘 받나요? — 스펙 vs 코디 분리]
   - specRewards (0~6개): 솔 에르다, 솔 에르다 조각, 심볼, 강화권, 경험치 쿠폰, 스타포스/강화 할인, 특수 스킬 반지, 챌린저스 장비 등 **스펙·육성에 도움 되는 보상**만.
   - cosmeticRewards (0~6개): 의상·무기 코디, 헤어/성형, 의자, 데미지 스킨, 라이딩, 안드로이드, 스킨 등 **스펙에 영향 없는 코디·치장 보상**만.
4. [얼마를 써야 하나요?] costType & costSummary:
   - 무료 이벤트는 costType="free", costSummary="무료 (과금 없음)".
   - 기본 무료 + 선택 유료 패스(예: 챌린저스 패스)는 costType="partial_paid", 공지에 적힌 패스 가격(캐시/메이플포인트)을 명시.
   - 캐시샵 상품/유료 이벤트는 costType="paid", 공지에 적힌 정확한 가격을 적고 가격이 이미지/본문에 안 보이면 "캐시/메이플포인트 구매 필요 (상세 가격 공지 확인)"로 작성.
   - 옥션/메소/메포 입찰·수수료 이벤트는 costType="meso_or_point" + 실제 수수료/재화 안내.
   - 공지에 없는 가격은 절대 지어내지 마세요.
5. [summaryLines & requirements & exchangeEnd]:
   - summaryLines (2~4문장): 전체 핵심 요약. 단순 목차·공지 제목 반복 금지.
   - requirements (0~5개): 레벨·월드·선행 퀘스트·계정당 제한 등 참여 자격만 (보상 아이템명이나 '이벤트 참여 대상' 헤더 금지).
   - exchangeEnd / exchangeEvidence: 별도 코인샵·보상 수령 마감 기한이 있을 때만 KST ISO 형식과 근거 문구 추출, 없으면 null.
6. 반드시 지정된 JSON 스키마만 출력하세요.
7. 모든 출력 텍스트에서 로마 숫자(I, II, III, IV, V, VI / Ⅰ~Ⅻ)를 쓰지 말고 아라비아 숫자(1, 2, 3, 4, 5, 6)로 표기하세요.`;

/** Returns a stable compound key so event and cashshop notice IDs never collide. */
export function getEventRecordKey(
  event: Pick<MapleEventItem, "noticeId" | "sourceBoard">,
): string {
  return `${event.sourceBoard ?? "event"}:${event.noticeId}`;
}

/** Converts Nexon notice HTML into newline-separated plain text. */
export function htmlToPlainText(html: string): string {
  if (!html) return "";
  const $ = load(html);
  $("script, style, noscript").remove();
  $("br").replaceWith("\n");
  $("td, th").each((_, el) => {
    $(el).append(" ");
  });
  $(
    "p, div, li, tr, h1, h2, h3, h4, h5, h6, section, article, table, blockquote",
  ).each((_, el) => {
    $(el).append("\n");
  });
  return $.root()
    .text()
    .replace(/\u00a0/g, " ")
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

/** Extracts deduplicated HTTPS Nexon image URLs from notice HTML. */
export function extractEventImageUrls(html: string): string[] {
  if (!html) return [];
  const $ = load(html);
  const urls: string[] = [];
  const seen = new Set<string>();

  $("img").each((_, el) => {
    const raw = ($(el).attr("src") ?? $(el).attr("data-src") ?? "").trim();
    if (!raw || raw.startsWith("data:")) return;
    let normalized = raw;
    if (normalized.startsWith("//")) {
      normalized = `https:${normalized}`;
    } else if (/^http:\/\//i.test(normalized)) {
      normalized = normalized.replace(/^http:\/\//i, "https://");
    }
    let parsed: URL;
    try {
      parsed = new URL(normalized);
    } catch {
      return;
    }
    if (parsed.protocol !== "https:") return;
    if (!ALLOWED_EVENT_IMAGE_HOSTS.has(parsed.hostname.toLowerCase())) return;
    const href = parsed.toString();
    if (seen.has(href)) return;
    seen.add(href);
    urls.push(href);
  });

  return urls;
}

export interface EventContentHashMetadata {
  publishedAt?: string;
  eventStart?: string | null;
  eventEnd?: string | null;
  fallbackYear?: number;
}

/** Computes a deterministic content fingerprint for AI summary caching. */
export function computeEventContentHash(
  title: string,
  plainText: string,
  imageUrls: string[],
  metadata: EventContentHashMetadata = {},
): string {
  const metadataInput = JSON.stringify({
    publishedAt: metadata.publishedAt ?? "",
    eventStart: metadata.eventStart ?? "",
    eventEnd: metadata.eventEnd ?? "",
    fallbackYear: metadata.fallbackYear ?? "",
  });
  const digest = createHash("sha256")
    .update(
      `${CONTENT_HASH_VERSION}\n${EVENT_SUMMARY_SYSTEM_PROMPT}\n---\n${title.trim()}\n---\n${plainText}\n---\n${imageUrls.join("\n")}\n---\n${metadataInput}`,
    )
    .digest("hex");
  return `${CONTENT_HASH_VERSION}:${digest}`;
}

/** Deterministic fallback classifier for eventCategory and cost metadata. */
export function inferEventCategoryAndCost(params: {
  sourceBoard: MapleEventSourceBoard;
  title: string;
  plainText: string;
}): {
  eventCategory: MapleEventCategory;
  costType: MapleEventCostType;
  costSummary: string;
} {
  if (params.sourceBoard === "cashshop" || CASHSHOP_TITLE_RE.test(params.title)) {
    return {
      eventCategory: "cashshop",
      costType: "paid",
      costSummary: "캐시 / 메이플포인트 유료 상품 (상세 가격 공지 확인)",
    };
  }
  const combined = `${params.title}\n${params.plainText.slice(0, 2_000)}`;
  if (PARTIAL_PAID_HINT_RE.test(combined)) {
    return {
      eventCategory: "game",
      costType: "partial_paid",
      costSummary: "기본 무료 참여 / 유료 패스 선택 구매 시 추가 보상",
    };
  }
  if (MESO_OR_POINT_HINT_RE.test(params.title)) {
    return {
      eventCategory: "cashshop",
      costType: "meso_or_point",
      costSummary: "메이플포인트 또는 메소 사용 (입찰·수수료 발생)",
    };
  }
  return {
    eventCategory: "game",
    costType: "free",
    costSummary: "무료 (과금 없음)",
  };
}

function splitSentences(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  const lineRe = /[^\r\n]+/g;
  let lineMatch: RegExpExecArray | null;
  while ((lineMatch = lineRe.exec(text)) !== null) {
    const lineStart = lineMatch.index;
    const line = lineMatch[0];
    let partStart = 0;
    const boundaryRe = /[.?!](?=\s|$)/g;
    let boundary: RegExpExecArray | null;
    while ((boundary = boundaryRe.exec(line)) !== null) {
      const raw = line.slice(partStart, boundary.index + 1);
      appendSegment(segments, raw, lineStart + partStart);
      partStart = boundary.index + 1;
    }
    appendSegment(segments, line.slice(partStart), lineStart + partStart);
  }
  return segments;
}

function appendSegment(
  segments: TextSegment[],
  raw: string,
  absoluteStart: number,
): void {
  const leading = raw.length - raw.trimStart().length;
  const trailing = raw.length - raw.trimEnd().length;
  const text = raw.trim();
  if (!text) return;
  segments.push({
    text,
    start: absoluteStart + leading,
    end: absoluteStart + raw.length - trailing,
  });
}

function isValidYmd(year: number, month: number, day: number): boolean {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function parseDateTokens(sentence: string, fallbackYear: number): ParsedDateToken[] {
  const tokens: ParsedDateToken[] = [];
  DATE_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DATE_TOKEN_RE.exec(sentence)) !== null) {
    const groups = match.groups ?? {};
    const year = Number(groups.y1 ?? groups.y2 ?? fallbackYear);
    const month = Number(groups.m1 ?? groups.m2);
    const day = Number(groups.d1 ?? groups.d2);
    if (!isValidYmd(year, month, day)) continue;

    const afterDate = sentence.slice(match.index + match[0].length);
    const timeMatch = TIME_TOKEN_RE.exec(afterDate);
    let hour: number | null = null;
    let minute = 0;
    if (timeMatch) {
      const meridiem = timeMatch[1]?.toLowerCase();
      hour = Number(timeMatch[2]);
      minute = Number(timeMatch[3] ?? 0);
      if (hour > 23 || minute > 59) {
        hour = null;
      } else if (meridiem === "오후" || meridiem === "pm") {
        if (hour < 12) hour += 12;
      } else if (meridiem === "오전" || meridiem === "am") {
        if (hour === 12) hour = 0;
      }
    }

    const datePart = `${year}-${pad2(month)}-${pad2(day)}`;
    const iso =
      hour === null
        ? datePart
        : `${datePart}T${pad2(hour)}:${pad2(minute)}:00+09:00`;
    const ms =
      hour === null
        ? Date.parse(`${datePart}T23:59:59.999+09:00`)
        : Date.parse(iso);
    if (!Number.isFinite(ms)) continue;

    tokens.push({
      iso,
      ms,
      end: match.index + match[0].length + (timeMatch ? timeMatch[0].length : 0),
    });
  }
  return tokens;
}

function clipEvidence(
  plainText: string,
  segment: TextSegment,
  dateEndOffset: number,
): string {
  const full = plainText.slice(segment.start, segment.end);
  if (full.length <= 400) return full;
  const relativeDateEnd = Math.max(0, dateEndOffset - segment.start);
  const start = Math.max(0, Math.min(relativeDateEnd - 350, full.length - 400));
  return full.slice(start, start + 400).trim();
}

/**
 * Finds a reward/coin/shop exchange or claim deadline in notice body text.
 * Returns the ISO KST deadline and the exact verbatim sentence backing it.
 */
export function extractExchangeDeadline(
  plainText: string,
  fallbackYear: number,
): { exchangeEnd: string | null; evidence: string | null } {
  const candidates: Array<{
    iso: string;
    ms: number;
    evidence: string;
    priority: number;
  }> = [];

  for (const segment of splitSentences(plainText)) {
    if (!EXCHANGE_CONTEXT_RE.test(segment.text)) continue;
    const dates = parseDateTokens(segment.text, fallbackYear);
    if (dates.length === 0) continue;
    const latest = dates.reduce((a, b) => (b.ms > a.ms ? b : a));
    const priority = STRONG_DEADLINE_RE.test(segment.text) ? 2 : 1;
    candidates.push({
      iso: latest.iso,
      ms: latest.ms,
      evidence: clipEvidence(plainText, segment, segment.start + latest.end),
      priority,
    });
  }

  if (candidates.length === 0) {
    return { exchangeEnd: null, evidence: null };
  }
  candidates.sort(
    (a, b) =>
      b.priority - a.priority ||
      b.ms - a.ms ||
      a.evidence.localeCompare(b.evidence),
  );
  return {
    exchangeEnd: candidates[0].iso,
    evidence: candidates[0].evidence,
  };
}

function cleanHighlightLine(raw: string, maxLength: number): string {
  return raw
    .replace(/^[\s•·▪◦\-–—*○●◇◆▶▷※]+/, "")
    .replace(/^\d{1,2}\s*[.)]\s*/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength)
    .trim();
}

function normalizeForComparison(text: string): string {
  return text
    .replace(/[\[\{\(\<〈《『「\]\}\)\>〉》』」\-–—_:：]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function isBareHeadingNoise(text: string, normalizedTitle: string): boolean {
  if (!text) return true;
  if (WRAPPED_HEADING_RE.test(text)) return true;
  if (BARE_HEADING_RE.test(text)) return true;
  const norm = normalizeForComparison(text);
  if (!norm) return true;
  if (normalizedTitle && (norm === normalizedTitle || normalizedTitle.endsWith(norm))) {
    return true;
  }
  if (text.length < 18 && !SENTENCE_ACTION_RE.test(text) && !/\d/.test(text)) {
    return true;
  }
  return false;
}

function isBareItemLabel(text: string): boolean {
  return REWARD_ITEM_NOISE_RE.test(text) && !SENTENCE_ACTION_RE.test(text);
}

/** Extracts explicit participation conditions and up to 3 reward/event bullets (rule fallback). */
export function extractEventHighlights(
  plainText: string,
  title?: string,
): {
  summaryLines: string[];
  requirements: string[];
} {
  const normalizedTitle = title ? normalizeForComparison(title) : "";

  const cleaned = splitSentences(plainText)
    .map((segment) => ({
      text: cleanHighlightLine(segment.text, 240),
      raw: segment.text,
    }))
    .filter(
      ({ text }) =>
        text.length >= 8 &&
        !BOILERPLATE_RE.test(text) &&
        !/^\d{4}[.-]\d{1,2}[.-]\d{1,2}$/.test(text) &&
        !isBareHeadingNoise(text, normalizedTitle),
    );

  const requirements: string[] = [];
  const seenRequirements = new Set<string>();
  for (const { text } of cleaned) {
    if (!REQUIREMENT_CONTEXT_RE.test(text)) continue;
    if (
      REWARD_ITEM_NOISE_RE.test(text) &&
      !/참여\s*(?:대상|조건|자격)|선행\s*퀘스트|사전\s*퀘스트|이상\s*(?:캐릭터|참여)/.test(text)
    ) {
      continue;
    }
    if (
      /보상|획득|지급|증정/.test(text) &&
      !/참여\s*대상|참여\s*조건|참여\s*자격|필수|선행|사전/.test(text)
    ) {
      continue;
    }
    const value = text.slice(0, 200).trim();
    if (seenRequirements.has(value)) continue;
    seenRequirements.add(value);
    requirements.push(value);
    if (requirements.length >= 5) break;
  }

  const summaryLines: string[] = [];
  const seenSummaries = new Set<string>();
  for (const { text } of cleaned) {
    if (!HIGHLIGHT_SIGNAL_RE.test(text)) continue;
    if (isBareItemLabel(text)) continue;
    if (seenRequirements.has(text)) continue;
    if (seenSummaries.has(text)) continue;
    seenSummaries.add(text);
    summaryLines.push(text);
    if (summaryLines.length >= 3) break;
  }

  if (summaryLines.length < 3) {
    for (const { text } of cleaned) {
      if (isBareItemLabel(text)) continue;
      if (seenSummaries.has(text) || seenRequirements.has(text)) continue;
      seenSummaries.add(text);
      summaryLines.push(text);
      if (summaryLines.length >= 3) break;
    }
  }

  return { summaryLines, requirements };
}

function normalizeDateField(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const normalized = trimmed
    .replace(
      /^(\d{4})\.(\d{1,2})\.(\d{1,2})$/,
      (_, y, m, d) => `${y}-${pad2(Number(m))}-${pad2(Number(d))}`,
    )
    .replace(" ", "T");
  return isIsoDateOrDateTimeString(normalized) ? normalized : null;
}

function kstDatePart(value: string, fallback: string): string {
  const matched = value.match(/^(\d{4})[-.](\d{1,2})[-.](\d{1,2})/);
  if (matched) {
    return `${matched[1]}-${pad2(Number(matched[2]))}-${pad2(Number(matched[3]))}`;
  }
  const ms = Date.parse(value);
  if (Number.isFinite(ms)) {
    return new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 10);
  }
  const fallbackMatch = fallback.match(/^\d{4}-\d{2}-\d{2}/);
  return fallbackMatch ? fallbackMatch[0] : fallback.slice(0, 10);
}

function sanitizeStringList(
  raw: unknown,
  maxItems: number,
  maxLength: number,
  options: { normalizedTitle?: string; skipShortHeadingCheck?: boolean } = {},
): string[] {
  if (!Array.isArray(raw)) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  const normalizedTitle = options.normalizedTitle ?? "";
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const cleaned = cleanHighlightLine(entry, maxLength);
    if (cleaned.length < 2) continue;
    if (WRAPPED_HEADING_RE.test(cleaned) || BARE_HEADING_RE.test(cleaned)) continue;
    if (
      !options.skipShortHeadingCheck &&
      isBareHeadingNoise(cleaned, normalizedTitle)
    ) {
      continue;
    }
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
    if (result.length >= maxItems) break;
  }
  return result;
}

async function fetchInlineImagePart(
  url: string,
  fetchImpl: typeof fetch,
): Promise<{ inlineData: { mimeType: string; data: string } } | null> {
  try {
    const parsedUrl = new URL(url);
    if (
      parsedUrl.protocol !== "https:" ||
      !ALLOWED_EVENT_IMAGE_HOSTS.has(parsedUrl.hostname.toLowerCase()) ||
      parsedUrl.username ||
      parsedUrl.password ||
      parsedUrl.port
    ) {
      return null;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), IMAGE_FETCH_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetchImpl(url, {
        signal: controller.signal,
        redirect: "error",
        headers: {
          "User-Agent": "maple-core/1.0 (+https://maplecore.yunyun.page)",
        },
      });
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) return null;
    const rawType = (response.headers.get("content-type") ?? "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    const mimeType = rawType === "image/jpg" ? "image/jpeg" : rawType;
    if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) return null;
    const contentLength = Number(response.headers.get("content-length") ?? "0");
    if (contentLength > MAX_IMAGE_BYTES) return null;

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_IMAGE_BYTES) {
      return null;
    }
    return {
      inlineData: {
        mimeType,
        data: buffer.toString("base64"),
      },
    };
  } catch {
    return null;
  }
}

function resolveEventGeminiModels(overrideModel?: string): string[] {
  const candidates = [
    overrideModel?.trim() ?? "",
    process.env.GEMINI_EVENT_MODEL?.trim() ?? "",
    ...DEFAULT_GEMINI_FALLBACK_MODELS,
  ].filter(Boolean);
  return [...new Set(candidates)];
}

/**
 * Summarizes an official MapleStory event/cashshop notice with Gemini Flash
 * (multimodal when the notice body is image-heavy). Returns null on total
 * failure so callers can safely fall back to rule-based extraction.
 */
export async function summarizeEventWithGemini(
  params: SummarizeEventParams,
  options: {
    apiKey: string;
    models?: string[];
    fetchImpl?: typeof fetch;
  },
): Promise<EventAiSummary | null> {
  const apiKey = options.apiKey.trim();
  if (!apiKey) return null;

  const fetchImpl = options.fetchImpl ?? fetch;
  const models =
    options.models && options.models.length > 0
      ? options.models
      : resolveEventGeminiModels();

  const textBody = params.plainText.slice(0, MAX_AI_TEXT_CHARS).trim();
  const inlineParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];

  if (textBody.length < MULTIMODAL_TEXT_THRESHOLD && params.imageUrls.length > 0) {
    for (const imgUrl of params.imageUrls.slice(0, MAX_MULTIMODAL_IMAGES)) {
      const part = await fetchInlineImagePart(imgUrl, fetchImpl);
      if (part) inlineParts.push(part);
    }
  }

  if (!textBody && inlineParts.length === 0) {
    return null;
  }

  const promptText = [
    `공지 게시판: ${params.sourceBoard === "cashshop" ? "캐시샵 공지" : "이벤트 공지"}`,
    `공지 제목: ${params.title}`,
    `공지 등록일: ${params.publishedAt}`,
    `진행/판매 기간: ${params.eventStart ?? "미안내"} ~ ${params.eventEnd ?? "미안내"}`,
    `기준 연도: ${params.fallbackYear}`,
    textBody
      ? `\n[공지 본문 텍스트]\n${textBody}`
      : "\n[공지 본문 텍스트 없음 — 첨부된 공식 안내 이미지의 내용을 읽고 요약해 주세요.]",
  ].join("\n");

  const contents =
    inlineParts.length > 0 ? [{ text: promptText }, ...inlineParts] : promptText;

  const client = new GoogleGenAI({ apiKey });
  const normalizedTitle = normalizeForComparison(params.title);

  for (const model of models) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GEMINI_EVENT_TIMEOUT_MS);
    try {
      const response = await client.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction: EVENT_SUMMARY_SYSTEM_PROMPT,
          responseMimeType: "application/json",
          responseSchema: EVENT_SUMMARY_RESPONSE_SCHEMA,
          temperature: 0.2,
          maxOutputTokens: 2_048,
          abortSignal: controller.signal,
        },
      });
      const rawText = response.text?.trim();
      if (!rawText) continue;

      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const summaryLines = sanitizeStringList(parsed.summaryLines, 5, 240, {
        normalizedTitle,
      });
      const tasks = sanitizeStringList(parsed.tasks, 5, 200, {
        normalizedTitle,
        skipShortHeadingCheck: true,
      });
      const specRewards = sanitizeStringList(parsed.specRewards, 6, 200, {
        skipShortHeadingCheck: true,
      });
      const cosmeticRewards = sanitizeStringList(parsed.cosmeticRewards, 6, 200, {
        skipShortHeadingCheck: true,
      });

      if (summaryLines.length === 0 && tasks.length === 0) continue;

      const requirements = sanitizeStringList(parsed.requirements, 5, 200, {
        skipShortHeadingCheck: true,
      });
      const rawCategory =
        parsed.eventCategory === "cashshop" || parsed.eventCategory === "game"
          ? parsed.eventCategory
          : undefined;
      const rawCostType =
        parsed.costType === "free" ||
        parsed.costType === "partial_paid" ||
        parsed.costType === "paid" ||
        parsed.costType === "meso_or_point"
          ? parsed.costType
          : undefined;
      const costSummary =
        typeof parsed.costSummary === "string"
          ? parsed.costSummary.trim().slice(0, 240) || null
          : null;
      const exchangeEnd = normalizeDateField(
        typeof parsed.exchangeEnd === "string" ? parsed.exchangeEnd : null,
      );
      const exchangeEvidence =
        exchangeEnd && typeof parsed.exchangeEvidence === "string"
          ? parsed.exchangeEvidence.trim().slice(0, 400) || null
          : null;

      return {
        eventCategory: rawCategory,
        summaryLines,
        tasks,
        specRewards,
        cosmeticRewards,
        costType: rawCostType,
        costSummary,
        requirements,
        exchangeEnd,
        exchangeEvidence,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(
        `[eventSync] Gemini 이벤트 요약 실패 (model=${model}, title=${params.title}): ${message}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

/** Preserves archived/older records while refreshing fetched items (keyed by board + noticeId). */
export function mergeEventStore(
  existing: MapleEventStore | null,
  fetchedItems: MapleEventItem[],
  nowIso?: string,
): MapleEventStore {
  const byKey = new Map<string, MapleEventItem>();
  for (const item of existing?.events ?? []) {
    byKey.set(getEventRecordKey(item), item);
  }
  for (const item of fetchedItems) {
    byKey.set(getEventRecordKey(item), item);
  }
  return {
    updatedAt: nowIso ?? new Date().toISOString(),
    events: [...byKey.values()],
  };
}

function normalizePosterImages(raw: string[] | undefined): string[] {
  if (!raw || raw.length === 0) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const value = entry.trim();
    if (!value || !/^https:\/\//i.test(value) || !isHttpsUrl(value)) continue;
    if (seen.has(value)) continue;
    seen.add(value);
    result.push(value);
    if (result.length >= 6) break;
  }
  return result;
}

function buildEventItem(params: {
  noticeId: number;
  sourceBoard: MapleEventSourceBoard;
  eventCategory: MapleEventCategory;
  title: string;
  url: string;
  thumbnailUrl?: string;
  posterImages?: string[];
  publishedAt: string;
  eventStart: string | null;
  eventEnd: string | null;
  exchangeEnd: string | null;
  exchangeEvidence: string | null;
  summaryLines: string[];
  tasks?: string[];
  specRewards?: string[];
  cosmeticRewards?: string[];
  costType?: MapleEventCostType;
  costSummary?: string | null;
  rewards?: string[];
  requirements: string[];
  contentHash: string;
  summarySource: "ai" | "rule";
  nowIso: string;
}): MapleEventItem | null {
  if (!isAllowedNexonNoticeUrl(params.url)) return null;
  const thumbnailUrl =
    params.thumbnailUrl && /^https:\/\//i.test(params.thumbnailUrl)
      ? params.thumbnailUrl
      : undefined;
  const posterImages = normalizePosterImages(params.posterImages);

  const combinedRewards =
    params.rewards && params.rewards.length > 0
      ? params.rewards
      : [...(params.specRewards ?? []), ...(params.cosmeticRewards ?? [])].slice(0, 6);

  const parsed = MapleEventItemSchema.safeParse({
    noticeId: params.noticeId,
    sourceBoard: params.sourceBoard,
    eventCategory: params.eventCategory,
    title: normalizeRomanNumerals(params.title).slice(0, 300),
    url: params.url,
    thumbnailUrl,
    ...(posterImages.length > 0 ? { posterImages } : {}),
    publishedAt: params.publishedAt,
    eventStart: params.eventStart,
    eventEnd: params.eventEnd,
    exchangeEnd: params.exchangeEnd,
    exchangeEvidence: params.exchangeEvidence
      ? normalizeRomanNumerals(params.exchangeEvidence)
      : params.exchangeEvidence,
    summaryLines: params.summaryLines.map(normalizeRomanNumerals),
    tasks:
      params.tasks && params.tasks.length > 0
        ? params.tasks.map(normalizeRomanNumerals)
        : undefined,
    specRewards:
      params.specRewards && params.specRewards.length > 0
        ? params.specRewards.map(normalizeRomanNumerals)
        : undefined,
    cosmeticRewards:
      params.cosmeticRewards && params.cosmeticRewards.length > 0
        ? params.cosmeticRewards.map(normalizeRomanNumerals)
        : undefined,
    costType: params.costType,
    costSummary: params.costSummary
      ? normalizeRomanNumerals(params.costSummary)
      : undefined,
    rewards:
      combinedRewards.length > 0
        ? combinedRewards.map(normalizeRomanNumerals)
        : undefined,
    requirements: params.requirements.map(normalizeRomanNumerals),
    contentHash: params.contentHash,
    summarySource: params.summarySource,
    archivedAt: null,
    updatedAt: params.nowIso,
  });
  if (!parsed.success) return null;
  return parsed.data;
}

function isSameEventPayload(a: MapleEventItem, b: MapleEventItem): boolean {
  const normalize = (item: MapleEventItem) => {
    const { updatedAt: _ignored, posterImages, ...rest } = item;
    return {
      ...rest,
      posterImages:
        posterImages && posterImages.length > 0 ? [...posterImages] : [],
    };
  };
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
}

interface RawFetchedNotice {
  sourceBoard: MapleEventSourceBoard;
  noticeId: number;
  title: string;
  url: string;
  thumbnailUrl?: string;
  publishedAt: string;
  eventStart: string | null;
  eventEnd: string | null;
  contents: string;
}

export async function syncEventsFromApi(options: {
  existingStore: MapleEventStore | null;
  apiKey?: string;
  geminiApiKey?: string;
  geminiModels?: string[];
  includeCashshop?: boolean;
  fetchImpl?: typeof fetch;
  summarizeEventImpl?: SummarizeEventImpl;
  forceResummarize?: boolean;
  pacingMs?: number;
  concurrency?: number;
  nowIso?: string;
}): Promise<{
  store: MapleEventStore;
  addedCount: number;
  updatedCount: number;
  aiSummarizedCount: number;
  cachedAiCount: number;
  ruleFallbackCount: number;
}> {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const fallbackDate = new Date(Date.parse(nowIso) + KST_OFFSET_MS)
    .toISOString()
    .slice(0, 10);

  const rawNotices: RawFetchedNotice[] = [];

  // 1. Official /News/Event notices
  const eventNotices = await listEventNotices(options.apiKey, options.fetchImpl);
  for (const notice of eventNotices) {
    try {
      const detail = await fetchEventNoticeDetail(
        notice.notice_id,
        options.apiKey,
        options.fetchImpl,
      );
      rawNotices.push({
        sourceBoard: "event",
        noticeId: notice.notice_id,
        title: detail.title || notice.title,
        url: detail.url || notice.url,
        thumbnailUrl: notice.thumbnail_url,
        publishedAt: kstDatePart(notice.date || detail.date, fallbackDate),
        eventStart: normalizeDateField(
          notice.date_event_start ?? detail.date_event_start,
        ),
        eventEnd: normalizeDateField(
          notice.date_event_end ?? detail.date_event_end,
        ),
        contents: detail.contents,
      });
    } catch (err) {
      console.warn(
        `[eventSync] 이벤트 상세 조회 실패 (notice_id=${notice.notice_id}):`,
        err,
      );
    }
  }

  // 2. Official /News/CashShop notices (separated under eventCategory="cashshop")
  if (options.includeCashshop) {
    try {
      const cashshopNotices = await listCashshopNotices(
        options.apiKey,
        options.fetchImpl,
      );
      for (const notice of cashshopNotices.slice(0, MAX_CASHSHOP_NOTICES)) {
        try {
          const detail = await fetchCashshopNoticeDetail(
            notice.notice_id,
            options.apiKey,
            options.fetchImpl,
          );
          rawNotices.push({
            sourceBoard: "cashshop",
            noticeId: notice.notice_id,
            title: detail.title || notice.title,
            url: detail.url || notice.url,
            thumbnailUrl: notice.thumbnail_url,
            publishedAt: kstDatePart(notice.date || detail.date, fallbackDate),
            eventStart: normalizeDateField(
              notice.date_sale_start ?? detail.date_sale_start,
            ),
            eventEnd: normalizeDateField(
              notice.date_sale_end ?? detail.date_sale_end,
            ),
            contents: detail.contents,
          });
        } catch (err) {
          console.warn(
            `[eventSync] 캐시샵 상세 조회 실패 (notice_id=${notice.notice_id}):`,
            err,
          );
        }
      }
    } catch (err) {
      console.warn("[eventSync] 캐시샵 공지 목록 조회 실패:", err);
    }
  }

  const previousByKey = new Map(
    (options.existingStore?.events ?? []).map((item) => [
      getEventRecordKey(item),
      item,
    ]),
  );
  const geminiApiKey = options.geminiApiKey?.trim() ?? "";
  const summarizer: SummarizeEventImpl | null =
    options.summarizeEventImpl ??
    (geminiApiKey
      ? (params) =>
          summarizeEventWithGemini(params, {
            apiKey: geminiApiKey,
            models: options.geminiModels,
            fetchImpl: options.fetchImpl,
          })
      : null);

  let aiSummarizedCount = 0;
  let cachedAiCount = 0;
  let ruleFallbackCount = 0;
  const pacingMs =
    options.pacingMs ?? (options.summarizeEventImpl ? 0 : GEMINI_EVENT_PACING_MS);
  const concurrency = Math.max(
    1,
    Math.min(
      Math.floor(options.concurrency ?? DEFAULT_EVENT_SUMMARY_CONCURRENCY),
      rawNotices.length || 1,
    ),
  );
  let nextAiStartAt = 0;

  const waitForAiStartSlot = async (): Promise<void> => {
    if (pacingMs <= 0) return;
    const now = Date.now();
    const scheduledAt = Math.max(now, nextAiStartAt);
    nextAiStartAt = scheduledAt + pacingMs;
    const waitMs = scheduledAt - now;
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  };

  const processNotice = async (
    notice: RawFetchedNotice,
  ): Promise<MapleEventItem | null> => {
    const plainText = htmlToPlainText(notice.contents);
    const imageUrls = extractEventImageUrls(notice.contents);
    const fallbackYear =
      Number(notice.publishedAt.slice(0, 4)) || new Date().getUTCFullYear();
    const contentHash = computeEventContentHash(
      notice.title,
      plainText,
      imageUrls,
      {
        publishedAt: notice.publishedAt,
        eventStart: notice.eventStart,
        eventEnd: notice.eventEnd,
        fallbackYear,
      },
    );
    const ruleExchange = extractExchangeDeadline(plainText, fallbackYear);
    const inferred = inferEventCategoryAndCost({
      sourceBoard: notice.sourceBoard,
      title: notice.title,
      plainText,
    });
    const recordKey = getEventRecordKey(notice);
    const previous = previousByKey.get(recordKey);

    let eventCategory: MapleEventCategory = inferred.eventCategory;
    let summaryLines: string[];
    let tasks: string[] | undefined;
    let specRewards: string[] | undefined;
    let cosmeticRewards: string[] | undefined;
    let rewards: string[] | undefined;
    let costType: MapleEventCostType = inferred.costType;
    let costSummary: string | null = inferred.costSummary;
    let requirements: string[];
    let exchangeEnd = ruleExchange.exchangeEnd;
    let exchangeEvidence = ruleExchange.evidence;
    let summarySource: "ai" | "rule";

    const canReuseCachedAi =
      !options.forceResummarize &&
      previous !== undefined &&
      previous.contentHash === contentHash &&
      previous.summarySource === "ai" &&
      previous.summaryLines.length > 0;

    if (canReuseCachedAi) {
      eventCategory =
        notice.sourceBoard === "cashshop"
          ? "cashshop"
          : (previous.eventCategory ?? inferred.eventCategory);
      summaryLines = previous.summaryLines;
      tasks = previous.tasks;
      specRewards = previous.specRewards;
      cosmeticRewards = previous.cosmeticRewards;
      rewards = previous.rewards;
      costType = previous.costType ?? inferred.costType;
      costSummary = previous.costSummary ?? inferred.costSummary;
      requirements = previous.requirements;
      if (!exchangeEnd && previous.exchangeEnd) {
        exchangeEnd = previous.exchangeEnd;
        exchangeEvidence = previous.exchangeEvidence;
      }
      summarySource = "ai";
      cachedAiCount += 1;
    } else {
      let aiResult: EventAiSummary | null = null;
      if (summarizer) {
        await waitForAiStartSlot();
        try {
          aiResult = await summarizer({
            sourceBoard: notice.sourceBoard,
            title: notice.title,
            eventStart: notice.eventStart,
            eventEnd: notice.eventEnd,
            publishedAt: notice.publishedAt,
            plainText,
            imageUrls,
            fallbackYear,
          });
        } catch (err) {
          console.warn(
            `[eventSync] 이벤트 AI 요약 오류 (${recordKey}):`,
            err,
          );
        }
      }

      if (
        aiResult &&
        (aiResult.summaryLines.length > 0 || (aiResult.tasks?.length ?? 0) > 0)
      ) {
        eventCategory =
          notice.sourceBoard === "cashshop" || CASHSHOP_TITLE_RE.test(notice.title)
            ? "cashshop"
            : (aiResult.eventCategory ?? inferred.eventCategory);
        summaryLines = aiResult.summaryLines;
        tasks = aiResult.tasks;
        specRewards = aiResult.specRewards;
        cosmeticRewards = aiResult.cosmeticRewards;
        rewards = aiResult.rewards;
        costType = aiResult.costType ?? inferred.costType;
        costSummary = aiResult.costSummary ?? inferred.costSummary;
        requirements = aiResult.requirements;
        if (!exchangeEnd && aiResult.exchangeEnd) {
          const normalizedAiEnd = normalizeDateField(aiResult.exchangeEnd);
          if (normalizedAiEnd) {
            exchangeEnd = normalizedAiEnd;
            exchangeEvidence =
              aiResult.exchangeEvidence?.trim().slice(0, 400) || null;
          }
        }
        summarySource = "ai";
        aiSummarizedCount += 1;
      } else {
        const ruleHighlights = extractEventHighlights(plainText, notice.title);
        summaryLines = ruleHighlights.summaryLines;
        tasks = undefined;
        specRewards = undefined;
        cosmeticRewards = undefined;
        rewards = undefined;
        requirements = ruleHighlights.requirements;
        summarySource = "rule";
        ruleFallbackCount += 1;
      }
    }

    const item = buildEventItem({
      noticeId: notice.noticeId,
      sourceBoard: notice.sourceBoard,
      eventCategory,
      title: notice.title,
      url: notice.url,
      thumbnailUrl: notice.thumbnailUrl,
      posterImages: imageUrls.slice(0, 6),
      publishedAt: notice.publishedAt,
      eventStart: notice.eventStart,
      eventEnd: notice.eventEnd,
      exchangeEnd,
      exchangeEvidence,
      summaryLines,
      tasks,
      specRewards,
      cosmeticRewards,
      costType,
      costSummary,
      rewards,
      requirements,
      contentHash,
      summarySource,
      nowIso,
    });
    if (!item) return null;
    if (previous && isSameEventPayload(previous, item)) {
      return { ...item, updatedAt: previous.updatedAt };
    }
    return item;
  };

  const processedItems: Array<MapleEventItem | null> = new Array(
    rawNotices.length,
  ).fill(null);
  let cursor = 0;
  const workers = Array.from({ length: concurrency }, async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= rawNotices.length) break;
      processedItems[index] = await processNotice(rawNotices[index]!);
    }
  });
  await Promise.all(workers);

  const fetchedItems = processedItems.filter(
    (item): item is MapleEventItem => item !== null,
  );

  const addedCount = fetchedItems.filter(
    (item) => !previousByKey.has(getEventRecordKey(item)),
  ).length;
  const updatedCount = fetchedItems.filter((item) => {
    const previous = previousByKey.get(getEventRecordKey(item));
    return previous !== undefined && !isSameEventPayload(previous, item);
  }).length;

  const storeUpdatedAt =
    options.existingStore !== null && addedCount === 0 && updatedCount === 0
      ? options.existingStore.updatedAt
      : nowIso;

  return {
    store: mergeEventStore(options.existingStore, fetchedItems, storeUpdatedAt),
    addedCount,
    updatedCount,
    aiSummarizedCount,
    cachedAiCount,
    ruleFallbackCount,
  };
}
