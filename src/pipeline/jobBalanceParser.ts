import { resolveJobByName } from "@/lib/jobRegistry";
import { normalizeRomanNumerals } from "@/lib/romanNumerals";
import type {
  JobPatchEntry,
  NumericDiffToken,
  PatchCommonChange,
  PatchJobBalanceReport,
  SkillChangeBullet,
  SkillChangeCard,
  SkillChangeKind,
} from "@/lib/jobViewTypes";

export interface ParsePatchJobBalanceParams {
  patchId: string;
  version: string;
  server: "live" | "test";
  publishedAt: string;
  title: string;
  sourceUrl: string;
  rawText: string;
  skillIconMap?: Readonly<Record<string, string>>;
}

const VALUE_UNIT = "(?:%p|%|초|분|회|번|명|마리|발|개|단계|레벨|px|m)?";
const NUMBER_PART = "\\d+(?:,\\d{3})*(?:\\.\\d+)?";

// Matches Korean range transitions such as:
// "40에서 30으로 감소", "16%에서 15%로 감소", "35%p에서 24%p로 감소",
// "11회에서 8회로 감소", "5초에서 3초로 감소", "30에서 20으로 변경"
const KOREAN_DIFF_RE = new RegExp(
  `(${NUMBER_PART}\\s*${VALUE_UNIT})에서\\s+(${NUMBER_PART}\\s*${VALUE_UNIT})(?:으)?로(?:\\s*(증가|감소|상향|하향|단축|연장|변경|조정))?`,
  "g",
);

// Matches arrow transitions such as "100% → 120%", "10초 -> 8초", "5회 → 6회"
const ARROW_DIFF_RE = new RegExp(
  `(${NUMBER_PART}\\s*${VALUE_UNIT})\\s*(?:→|->)\\s*(${NUMBER_PART}\\s*${VALUE_UNIT})`,
  "g",
);

// Matches relative numeric adjustments without explicit before/after values, e.g.:
// "액션 딜레이가 약 19% 감소됩니다", "공격 범위가 180% 증가됩니다", "무적 시간이 약 43% 증가됩니다"
const RELATIVE_NUMERIC_RE =
  /(?:약\s*)?\d+(?:,\d{3})*(?:\.\d+)?\s*(?:%p|%|초|분|회|번|명|마리|발|개|칸|px)?\s*(?:증가|감소|상향|하향|단축|연장)(?:됩니다|합니다|되며|되고|됨)/;

const BUGFIX_RE =
  /(?:현상|오류|버그|문제)(?:이|가)?\s*(?:수정|완화|해결)|비정상적으로\s+[^\n]{0,40}수정/;

const KIND_PRIORITY: readonly SkillChangeKind[] = [
  "numeric",
  "functional",
  "bugfix",
];

function parseNumericValue(token: string): number {
  const match = token.replace(/,/g, "").match(/\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : Number.NaN;
}

function resolveDirection(
  from: string,
  to: string,
  verb?: string,
): NumericDiffToken["direction"] {
  if (verb === "증가" || verb === "상향" || verb === "연장") return "up";
  if (verb === "감소" || verb === "하향" || verb === "단축") return "down";
  const a = parseNumericValue(from);
  const b = parseNumericValue(to);
  if (Number.isFinite(a) && Number.isFinite(b)) {
    if (b > a) return "up";
    if (b < a) return "down";
  }
  return "change";
}

function compactValueToken(raw: string): string {
  return raw.replace(/\s+/g, "").trim();
}

/**
 * Extracts structured before/after numeric diff tokens from a Korean skill patch bullet.
 */
export function extractNumericDiffs(text: string): NumericDiffToken[] {
  const normalized = text.replace(/\u00a0/g, " ");
  const matches: Array<{ index: number; token: NumericDiffToken }> = [];

  for (const m of normalized.matchAll(KOREAN_DIFF_RE)) {
    const from = compactValueToken(m[1] ?? "");
    const to = compactValueToken(m[2] ?? "");
    if (!from || !to) continue;
    matches.push({
      index: m.index ?? 0,
      token: {
        from,
        to,
        direction: resolveDirection(from, to, m[3]),
      },
    });
  }

  for (const m of normalized.matchAll(ARROW_DIFF_RE)) {
    const from = compactValueToken(m[1] ?? "");
    const to = compactValueToken(m[2] ?? "");
    if (!from || !to) continue;
    matches.push({
      index: m.index ?? 0,
      token: {
        from,
        to,
        direction: resolveDirection(from, to),
      },
    });
  }

  matches.sort((a, b) => a.index - b.index);
  return matches.map((m) => m.token);
}

/**
 * Classifies a skill change bullet deterministically as bugfix, numeric, or functional.
 */
export function classifySkillBullet(text: string): SkillChangeKind {
  const normalized = text.replace(/\u00a0/g, " ").trim();
  if (BUGFIX_RE.test(normalized)) {
    return "bugfix";
  }
  if (
    extractNumericDiffs(normalized).length > 0 ||
    RELATIVE_NUMERIC_RE.test(normalized)
  ) {
    return "numeric";
  }
  return "functional";
}

function makeBullet(text: string): SkillChangeBullet {
  const cleaned = text.replace(/\s+/g, " ").trim();
  const numericDiffs = extractNumericDiffs(cleaned);
  const kind = classifySkillBullet(cleaned);
  return { text: cleaned, kind, numericDiffs };
}

function normalizeRawLines(rawText: string): string[] {
  return rawText
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .split("\n");
}

function isDoubleLineSectionTitle(lines: string[], index: number): boolean {
  const line = lines[index];
  const nextLine = lines[index + 1];
  if (line === undefined || nextLine === undefined) return false;
  if (!line || /^[ \t]/.test(line) || line.length > 80) return false;
  if (/^(#|■|ㅣ|\||※|·|-|\d{1,2}[.)])/.test(line)) return false;
  if (!/^[ \t]+\S/.test(nextLine)) return false;
  return nextLine.trim() === line.trim();
}

function detectRemasterJobFromTitle(title: string): string | null {
  const trimmed = title.trim();
  // Match "(메카닉 리마스터)" inside a notice header or standalone "메카닉 리마스터"
  const parenMatch = trimmed.match(/\(([^()]+?)\s*리마스터\)/);
  if (parenMatch) {
    const job = resolveJobByName(parenMatch[1]);
    if (job) return job.slug;
  }
  const directMatch = trimmed.match(/^(.+?)\s*리마스터$/);
  if (directMatch) {
    const job = resolveJobByName(directMatch[1]);
    if (job) return job.slug;
  }
  return null;
}

function cleanCommonLeadSentence(sentence: string): string {
  return sentence
    .replace(/\s*(?:수정|변경)되는\s*(?:스킬|직업)은\s*아래와\s*같습니다\.?\s*$/, "")
    .trim();
}

function splitSkillNames(rawList: string): string[] {
  const result: string[] = [];
  let buf = "";
  let depth = 0;
  for (const ch of rawList) {
    if (ch === "(" || ch === "[" || ch === "<") depth++;
    else if ((ch === ")" || ch === "]" || ch === ">") && depth > 0) depth--;

    if (ch === "," && depth === 0) {
      const item = buf.trim();
      if (item) result.push(item);
      buf = "";
    } else {
      buf += ch;
    }
  }
  const tail = buf.trim();
  if (tail) result.push(tail);
  return result;
}

function parseJobPrefixedSubBullet(
  text: string,
): { slug: string; skillNames: string[] } | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // Case 1: "<직업명> - <스킬1>, <스킬2>" (supports ASCII -, en-dash –, em-dash —)
  const sepMatch = trimmed.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (sepMatch) {
    const prefix = sepMatch[1]!.trim();
    const rest = sepMatch[2]!.trim();
    const job = resolveJobByName(prefix);
    if (job) {
      const skillNames = splitSkillNames(rest);
      return {
        slug: job.slug,
        skillNames: skillNames.length > 0 ? skillNames : ["공통"],
      };
    }
    return null;
  }

  // Case 2: Bare job name sub-bullet (e.g. "· 메카닉" under "수정되는 직업은 아래와 같습니다.")
  const bareJob = resolveJobByName(trimmed);
  if (bareJob) {
    return { slug: bareJob.slug, skillNames: ["공통"] };
  }

  return null;
}

interface MutableSkillCard {
  skillName: string;
  bullets: SkillChangeBullet[];
  seenBullets: Set<string>;
  devComment?: string;
}

interface MutableJobBucket {
  cards: MutableSkillCard[];
  cardsByName: Map<string, MutableSkillCard>;
  devComments: string[];
  seenDevComments: Set<string>;
}

interface MutableCommonBucket {
  entries: PatchCommonChange[];
  standaloneBullets: SkillChangeBullet[];
  seenStandalone: Set<string>;
}

function getOrCreateJobBucket(
  buckets: Map<string, MutableJobBucket>,
  slug: string,
): MutableJobBucket {
  let bucket = buckets.get(slug);
  if (!bucket) {
    bucket = {
      cards: [],
      cardsByName: new Map(),
      devComments: [],
      seenDevComments: new Set(),
    };
    buckets.set(slug, bucket);
  }
  return bucket;
}

function addSkillBullet(
  bucket: MutableJobBucket,
  skillName: string,
  bullet: SkillChangeBullet,
): MutableSkillCard {
  const cleanName = skillName.trim() || "공통";
  let card = bucket.cardsByName.get(cleanName);
  if (!card) {
    card = {
      skillName: cleanName,
      bullets: [],
      seenBullets: new Set(),
    };
    bucket.cardsByName.set(cleanName, card);
    bucket.cards.push(card);
  }
  if (!card.seenBullets.has(bullet.text)) {
    card.seenBullets.add(bullet.text);
    card.bullets.push(bullet);
  }
  return card;
}

function addJobDevComment(
  bucket: MutableJobBucket,
  comment: string,
  targetCard?: MutableSkillCard | null,
): void {
  const cleaned = comment.trim();
  if (!cleaned) return;
  if (!bucket.seenDevComments.has(cleaned)) {
    bucket.seenDevComments.add(cleaned);
    bucket.devComments.push(cleaned);
  }
  if (targetCard && !targetCard.devComment) {
    targetCard.devComment = cleaned;
  }
}

interface ParsedItemBlock {
  head: string;
  subBullets: string[];
  devComment?: string;
}

/**
 * Parses lines within a single `■ ...` block into `- <head>` items, `· <subBullet>` lists,
 * and `개발자 의견 :` blocks (both item-level and block-level).
 */
function parseSquareBlockItems(lines: string[]): {
  items: ParsedItemBlock[];
  trailingDevComments: string[];
} {
  const items: ParsedItemBlock[] = [];
  const trailingDevComments: string[] = [];
  let currentItem: ParsedItemBlock | null = null;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (!trimmed) {
      i++;
      continue;
    }

    // Developer comment block: "개발자 의견 :" (may continue across indented / plain lines)
    const devMatch = trimmed.match(/^개발자\s*의견\s*:\s*(.*)$/);
    if (devMatch) {
      const commentLines: string[] = [];
      if (devMatch[1]?.trim()) {
        commentLines.push(devMatch[1].trim());
      }
      i++;
      while (i < lines.length) {
        const nextTrimmed = lines[i]!.trim();
        if (!nextTrimmed) {
          i++;
          continue;
        }
        if (
          nextTrimmed.startsWith("■") ||
          nextTrimmed.startsWith("-") ||
          nextTrimmed.startsWith("·") ||
          nextTrimmed.startsWith("## ") ||
          /^개발자\s*의견\s*:/.test(nextTrimmed)
        ) {
          break;
        }
        commentLines.push(nextTrimmed);
        i++;
      }
      const fullComment = commentLines.join("\n").trim();
      if (fullComment) {
        // Check if another `- ` item follows in this block; if not, it's a block-level dev comment
        let hasFollowingItem = false;
        for (let j = i; j < lines.length; j++) {
          const probe = lines[j]!.trim();
          if (!probe) continue;
          if (probe.startsWith("-")) {
            hasFollowingItem = true;
          }
          break;
        }
        if (hasFollowingItem && currentItem) {
          currentItem.devComment = currentItem.devComment
            ? `${currentItem.devComment}\n${fullComment}`
            : fullComment;
        } else {
          trailingDevComments.push(fullComment);
        }
      }
      continue;
    }

    // Sub-bullet: "· ..." (middle dot / bullet)
    const subMatch = trimmed.match(/^[·•]\s*(.+)$/);
    if (subMatch) {
      if (currentItem) {
        currentItem.subBullets.push(subMatch[1]!.trim());
      }
      i++;
      continue;
    }

    // Primary item: "- ..."
    const itemMatch = trimmed.match(/^-\s*(.+)$/);
    if (itemMatch) {
      currentItem = {
        head: itemMatch[1]!.trim(),
        subBullets: [],
      };
      items.push(currentItem);
      i++;
      continue;
    }

    // Note / continuation line
    i++;
  }

  return { items, trailingDevComments };
}

function processCommonBlock(
  blockLines: string[],
  jobBuckets: Map<string, MutableJobBucket>,
  commonBucket: MutableCommonBucket,
): void {
  const { items, trailingDevComments } = parseSquareBlockItems(blockLines);

  for (const item of items) {
    if (item.subBullets.length === 0) {
      const bullet = makeBullet(item.head);
      if (!commonBucket.seenStandalone.has(bullet.text)) {
        commonBucket.seenStandalone.add(bullet.text);
        commonBucket.standaloneBullets.push(bullet);
      }
      continue;
    }

    // Inspect whether sub-bullets contain job-prefixed reassignments (e.g. "· 라라 - 용맥의 자취")
    const leadSentence = cleanCommonLeadSentence(item.head);
    const remainingShared: SkillChangeBullet[] = [];
    let reassignedCount = 0;

    for (const sub of item.subBullets) {
      const reassigned = parseJobPrefixedSubBullet(sub);
      if (reassigned) {
        reassignedCount++;
        const bucket = getOrCreateJobBucket(jobBuckets, reassigned.slug);
        const bullet = makeBullet(leadSentence);
        for (const skillName of reassigned.skillNames) {
          addSkillBullet(bucket, skillName, bullet);
        }
      } else {
        remainingShared.push(makeBullet(sub));
      }
    }

    if (reassignedCount === 0) {
      // Pure common skill/topic block (e.g. "- 솔 헤카테" -> "· 1단계 성장한 ...")
      const entry: PatchCommonChange = {
        title: item.head,
        bullets: remainingShared,
      };
      if (item.devComment) entry.devComment = item.devComment;
      commonBucket.entries.push(entry);
    } else if (remainingShared.length > 0) {
      // Mixed block: job-specific sub-bullets were reassigned; keep shared sub-bullets ("공통 - ...", "데몬 공통 - ...")
      const entry: PatchCommonChange = {
        title: leadSentence,
        bullets: remainingShared,
      };
      if (item.devComment) entry.devComment = item.devComment;
      commonBucket.entries.push(entry);
    }
  }

  if (trailingDevComments.length > 0) {
    const joined = trailingDevComments.join("\n");
    const lastEntry = commonBucket.entries[commonBucket.entries.length - 1];
    if (lastEntry && !lastEntry.devComment) {
      lastEntry.devComment = joined;
    } else {
      commonBucket.entries.push({
        title: "공통 개발자 의견",
        bullets: [],
        devComment: joined,
      });
    }
  }
}

function processJobBlock(
  slug: string,
  defaultSkillName: string,
  blockLines: string[],
  jobBuckets: Map<string, MutableJobBucket>,
): void {
  const bucket = getOrCreateJobBucket(jobBuckets, slug);
  const { items, trailingDevComments } = parseSquareBlockItems(blockLines);

  for (const item of items) {
    if (item.subBullets.length === 0) {
      const card = addSkillBullet(bucket, defaultSkillName, makeBullet(item.head));
      if (item.devComment) {
        addJobDevComment(bucket, item.devComment, card);
      }
    } else {
      let card: MutableSkillCard | null = null;
      for (const sub of item.subBullets) {
        card = addSkillBullet(bucket, item.head, makeBullet(sub));
      }
      if (item.devComment) {
        addJobDevComment(bucket, item.devComment, card);
      }
    }
  }

  for (const comment of trailingDevComments) {
    addJobDevComment(bucket, comment, null);
  }
}

interface ExtractedSection {
  mode: "skill_balance" | "remaster";
  remasterSlug?: string;
  lines: string[];
}

function isSkillBalanceStartSquareLine(lines: string[], idx: number): boolean {
  const trimmed = lines[idx]!.trim();
  if (!/^■\s*스킬\s*수정\s*사항\s*$/.test(trimmed)) return false;
  // Distinguish actual section body from TOC ("목차\n■ 스킬 수정 사항\n■ 연무장")
  for (let j = idx + 1; j < Math.min(lines.length, idx + 8); j++) {
    const next = lines[j]!.trim();
    if (!next) continue;
    if (/^■\s*공통\s*$/.test(next)) return true;
    const sqMatch = next.match(/^■\s*(.+)$/);
    if (sqMatch) {
      return resolveJobByName(sqMatch[1]) !== null;
    }
    if (next.startsWith("-")) return true;
    return false;
  }
  return false;
}

function extractRelevantSections(lines: string[]): ExtractedSection[] {
  const sections: ExtractedSection[] = [];
  let currentNoticeRemasterSlug: string | null = null;
  let inToc = false;
  let active: ExtractedSection | null = null;

  const flush = () => {
    if (active && active.lines.length > 0) {
      sections.push(active);
    }
    active = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (trimmed.startsWith("## ")) {
      flush();
      inToc = false;
      const noticeTitle = trimmed.slice(3).trim();
      currentNoticeRemasterSlug = detectRemasterJobFromTitle(noticeTitle);
      continue;
    }

    if (trimmed === "목차") {
      flush();
      inToc = true;
      continue;
    }

    if (trimmed === "GM소리 올림") {
      flush();
      inToc = false;
      continue;
    }

    // Check double-line Nexon major section header
    if (isDoubleLineSectionTitle(lines, i)) {
      flush();
      inToc = false;
      const sectionTitle = trimmed;
      if (/^스킬\s*수정\s*사항$/.test(sectionTitle)) {
        active = { mode: "skill_balance", lines: [] };
      } else {
        const remasterSlug = detectRemasterJobFromTitle(sectionTitle);
        if (remasterSlug) {
          active = { mode: "remaster", remasterSlug, lines: [] };
        }
      }
      i++; // skip duplicated indented title line
      continue;
    }

    if (inToc) {
      // TOC ends on a blank line
      if (!trimmed) {
        inToc = false;
      }
      continue;
    }

    // Standalone "■ 스킬 수정 사항" heading (synthetic or single-heading notices)
    if (!active && isSkillBalanceStartSquareLine(lines, i)) {
      active = { mode: "skill_balance", lines: [] };
      continue;
    }

    // Notice-level remaster fallback when notice header named a remaster job
    // and content begins directly with "■ 1차 스킬 변경점" / "■ 공통" without a double-line header
    if (
      !active &&
      currentNoticeRemasterSlug &&
      /^■\s*(?:공통|퀘스트|초보자\s*스킬|[1-6]차\s*스킬|하이퍼\s*스킬|V\s*코어|HEXA\s*코어)/.test(
        trimmed,
      )
    ) {
      active = {
        mode: "remaster",
        remasterSlug: currentNoticeRemasterSlug,
        lines: [line],
      };
      continue;
    }

    if (active) {
      active.lines.push(line);
    }
  }

  flush();
  return sections;
}

function splitBySquareHeadings(
  lines: string[],
): Array<{ heading: string; lines: string[] }> {
  const blocks: Array<{ heading: string; lines: string[] }> = [];
  let current: { heading: string; lines: string[] } | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    const sqMatch = trimmed.match(/^■\s*(.+)$/);
    if (sqMatch) {
      if (current) blocks.push(current);
      current = { heading: sqMatch[1]!.trim(), lines: [] };
      continue;
    }
    if (current) {
      current.lines.push(line);
    }
  }
  if (current) blocks.push(current);
  return blocks;
}

function lookupSkillIcon(
  skillName: string,
  skillIconMap?: Readonly<Record<string, string>>,
): string | undefined {
  if (!skillIconMap) return undefined;
  if (skillIconMap[skillName]) return skillIconMap[skillName];
  const compact = skillName.replace(/\s+/g, " ").trim();
  return skillIconMap[compact];
}

/**
 * Deterministic zero-LLM parser extracting per-job skill balance updates,
 * developer comments, numeric diffs, and common skill updates from raw patch text.
 */
export function parsePatchJobBalance(
  params: ParsePatchJobBalanceParams,
): PatchJobBalanceReport {
  const lines = normalizeRawLines(params.rawText);
  const sections = extractRelevantSections(lines);

  const jobBuckets = new Map<string, MutableJobBucket>();
  const commonBucket: MutableCommonBucket = {
    entries: [],
    standaloneBullets: [],
    seenStandalone: new Set(),
  };

  for (const section of sections) {
    const blocks = splitBySquareHeadings(section.lines);
    if (section.mode === "skill_balance") {
      for (const block of blocks) {
        if (block.heading === "공통") {
          processCommonBlock(block.lines, jobBuckets, commonBucket);
          continue;
        }
        const job = resolveJobByName(block.heading);
        if (job) {
          processJobBlock(job.slug, "공통", block.lines, jobBuckets);
        }
      }
    } else if (section.mode === "remaster" && section.remasterSlug) {
      for (const block of blocks) {
        processJobBlock(
          section.remasterSlug,
          block.heading,
          block.lines,
          jobBuckets,
        );
      }
    }
  }

  const jobs: Record<string, JobPatchEntry> = {};
  for (const [slug, bucket] of jobBuckets.entries()) {
    let numericCount = 0;
    let functionalCount = 0;
    let bugfixCount = 0;

    const skills: SkillChangeCard[] = bucket.cards
      .filter((card) => card.bullets.length > 0)
      .map((card) => {
        const kindSet = new Set<SkillChangeKind>();
        for (const bullet of card.bullets) {
          kindSet.add(bullet.kind);
          if (bullet.kind === "numeric") numericCount++;
          else if (bullet.kind === "functional") functionalCount++;
          else bugfixCount++;
        }
        const kinds = KIND_PRIORITY.filter((k) => kindSet.has(k));
        const iconUrl = lookupSkillIcon(card.skillName, params.skillIconMap);
        const out: SkillChangeCard = {
          skillName: normalizeRomanNumerals(card.skillName),
          bullets: card.bullets.map((bullet) => ({
            ...bullet,
            text: normalizeRomanNumerals(bullet.text),
          })),
          kinds,
        };
        if (iconUrl) out.iconUrl = iconUrl;
        if (card.devComment) {
          out.devComment = normalizeRomanNumerals(card.devComment);
        }
        return out;
      });

    const totalCount = numericCount + functionalCount + bugfixCount;
    if (totalCount === 0 && bucket.devComments.length === 0) continue;

    jobs[slug] = {
      patchId: params.patchId,
      version: params.version,
      server: params.server,
      publishedAt: params.publishedAt,
      sourceUrl: params.sourceUrl,
      skills,
      devComments: bucket.devComments.map(normalizeRomanNumerals),
      numericCount,
      functionalCount,
      bugfixCount,
      totalCount,
    };
  }

  const commonChanges: PatchCommonChange[] = [];
  if (commonBucket.standaloneBullets.length > 0) {
    commonChanges.push({
      title: "공통 변경 사항",
      bullets: commonBucket.standaloneBullets.map((bullet) => ({
        ...bullet,
        text: normalizeRomanNumerals(bullet.text),
      })),
    });
  }
  commonChanges.push(
    ...commonBucket.entries.map((entry) => ({
      ...entry,
      title: normalizeRomanNumerals(entry.title),
      bullets: entry.bullets.map((bullet) => ({
        ...bullet,
        text: normalizeRomanNumerals(bullet.text),
      })),
    })),
  );

  return {
    patchId: params.patchId,
    version: params.version,
    server: params.server,
    publishedAt: params.publishedAt,
    title: params.title,
    sourceUrl: params.sourceUrl,
    jobs,
    commonChanges,
  };
}
