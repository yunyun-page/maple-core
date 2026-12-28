import type { DiffEntry, PatchItem, PatchSummary } from "@/lib/schema";

export type ThematicChunkKind =
  | "balance_skills"
  | "content_growth"
  | "events"
  | "qol_bugfix"
  | "general";

export interface PatchTextChunk {
  id: string;
  kind: ThematicChunkKind;
  label: string;
  text: string;
  charCount: number;
  sourceNoticeTitles: string[];
}

export const DEFAULT_CHUNK_THRESHOLD_CHARS = 85_000;
export const DEFAULT_MAX_CHUNKS = 5;

const THEMATIC_KIND_ORDER: ThematicChunkKind[] = [
  "balance_skills",
  "events",
  "content_growth",
  "qol_bugfix",
  "general",
];

const KIND_LABEL: Record<ThematicChunkKind, string> = {
  balance_skills: "직업 밸런스·스킬·리마스터",
  events: "이벤트·버닝·PC방",
  content_growth: "신규 콘텐츠·성장·시스템",
  qol_bugfix: "편의성 개선·UI·오류 수정",
  general: "패치 전반",
};

const SKILL_STRONG_RE = /스킬\s*수정/;
const EVENT_RE = /이벤트|버닝|챌린저스|콜라보|PC방/i;
const BALANCE_RE = /밸런스|리마스터|직업\s*개편/;
const QOL_RE =
  /개선\s*사항|개선$|오류\s*수정|UI\s*개편|UI\s*개선|캐시|MVP|XAudio2|버그\s*수정/i;
const CONTENT_GROWTH_RE =
  /신규\s*지역|레벨|보스|심볼|컨텐츠|콘텐츠|연무장|시스템|HEXA|헥사|어센틱|결정\s*개편|메소\s*페널티|도서관|아랫마을|월드\s*아카이브|핸즈|수련|럼블/i;

function matchesBuckets(text: string): Set<ThematicChunkKind> {
  const found = new Set<ThematicChunkKind>();
  if (SKILL_STRONG_RE.test(text) || BALANCE_RE.test(text)) {
    found.add("balance_skills");
  }
  if (EVENT_RE.test(text)) found.add("events");
  if (QOL_RE.test(text)) found.add("qol_bugfix");
  if (CONTENT_GROWTH_RE.test(text)) found.add("content_growth");
  return found;
}

/** Classify a section/subsection heading; returns null for generic headings (e.g. `공통`, `보상`). */
function classifyHeading(title: string): ThematicChunkKind | null {
  const clean = title
    .replace(/^[■ㅣ]\s*/, "")
    .replace(/^\d{1,2}[.)]\s*/, "")
    .trim();
  if (!clean || clean.length > 120) return null;
  // Long sentence-like bullets under ■ are body items, not thematic headings.
  if (clean.length > 45 || /(됩니다|합니다|습니다)[.。]?$/.test(clean)) {
    return null;
  }
  if (SKILL_STRONG_RE.test(clean)) return "balance_skills";
  if (EVENT_RE.test(clean)) return "events";
  if (BALANCE_RE.test(clean)) return "balance_skills";
  if (QOL_RE.test(clean)) return "qol_bugfix";
  if (CONTENT_GROWTH_RE.test(clean)) return "content_growth";
  return null;
}

/** Classify a top-level `##` notice title only when it points to a single unambiguous theme. */
function classifyNoticeTitle(title: string): ThematicChunkKind | null {
  const matched = matchesBuckets(title);
  return matched.size === 1 ? [...matched][0]! : null;
}

interface RawBlock {
  title: string;
  lines: string[];
  charCount: number;
  kind: ThematicChunkKind;
  noticeTitle: string | null;
}

function countChars(lines: string[]): number {
  return lines.reduce((sum, l) => sum + l.length, 0) + Math.max(0, lines.length - 1);
}

function isTableLine(line: string): boolean {
  return line.trim().startsWith("|");
}

function isTopSectionStart(
  line: string,
  nextLine: string | undefined,
): boolean {
  if (!line || /^[ \t\u00a0]/.test(line) || line.length > 80) return false;
  if (/^(#|■|ㅣ|\||※|·|-|\d{1,2}[.)])/.test(line)) return false;
  if (!nextLine || !/^[ \t\u00a0]+\S/.test(nextLine)) return false;
  return nextLine.trim() === line.trim();
}

function isNumberedSectionStart(line: string): boolean {
  const m = /^(\d{1,2})[.)]\s*(\S.*)$/.exec(line);
  return Boolean(m && m[2]!.trim().length <= 60 && !isTableLine(line));
}

function parseRawBlocks(rawText: string): RawBlock[] {
  const lines = rawText.replace(/\r\n?/g, "\n").split("\n");
  const blocks: RawBlock[] = [];
  let currentNoticeTitle: string | null = null;
  let noticeKind: ThematicChunkKind | null = null;
  let sectionKind: ThematicChunkKind | null = null;
  let inNoticePreamble = true;
  let buf: string[] = [];
  let bufTitle = "";
  let bufKind: ThematicChunkKind | null = null;
  let bufNotice: string | null = null;

  const flush = () => {
    if (buf.length === 0) return;
    const kind: ThematicChunkKind =
      bufKind ?? sectionKind ?? noticeKind ?? "general";
    blocks.push({
      title: bufTitle,
      lines: buf,
      charCount: countChars(buf),
      kind,
      noticeTitle: bufNotice,
    });
    buf = [];
    bufTitle = "";
    bufKind = null;
    bufNotice = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith("## ")) {
      flush();
      currentNoticeTitle = line.slice(3).trim();
      noticeKind = classifyNoticeTitle(currentNoticeTitle);
      sectionKind = null;
      inNoticePreamble = true;
      buf = [line];
      bufTitle = currentNoticeTitle;
      bufNotice = currentNoticeTitle;
      bufKind = noticeKind;
      continue;
    }

    let newHeading: string | null = null;
    let isSectionLevel = false;
    let isSubsectionLevel = false;

    const squareMatch = /^■\s*(.+?)\s*$/.exec(line);
    const verticalMatch = /^\s*ㅣ\s*(\S.{0,60}?)\s*$/.exec(line);
    if (isTopSectionStart(line, lines[i + 1])) {
      newHeading = line.trim();
      isSectionLevel = true;
      inNoticePreamble = false;
    } else if (!inNoticePreamble && squareMatch) {
      newHeading = squareMatch[1]!;
      isSubsectionLevel = true;
    } else if (!inNoticePreamble && verticalMatch) {
      newHeading = verticalMatch[1]!;
      isSubsectionLevel = true;
    } else if (!inNoticePreamble && isNumberedSectionStart(line)) {
      newHeading = line.replace(/^\d{1,2}[.)]\s*/, "").trim();
      isSectionLevel = true;
    }

    if (newHeading !== null) {
      flush();
      const headingKind = classifyHeading(newHeading);
      if (isSectionLevel) {
        sectionKind = headingKind ?? sectionKind;
      }
      bufTitle = newHeading;
      bufNotice = currentNoticeTitle;
      bufKind = isSubsectionLevel && !headingKind ? null : headingKind;
      // When subsection heading is generic (null), inherit active sectionKind on flush.
    }
    buf.push(line);
  }
  flush();
  return blocks;
}

/** Split oversized blocks at safe boundaries (never inside consecutive markdown table rows). */
function splitOversizedBlock(block: RawBlock, maxBlockChars: number): RawBlock[] {
  if (block.charCount <= maxBlockChars) return [block];
  const pieces: string[][] = [];
  let cur: string[] = [];
  let curChars = 0;

  const pushLine = (line: string) => {
    cur.push(line);
    curChars += line.length + 1;
  };

  const flush = () => {
    if (cur.length > 0) {
      pieces.push(cur);
      cur = [];
      curChars = 0;
    }
  };

  for (let i = 0; i < block.lines.length; i++) {
    const line = block.lines[i]!;
    const prevLine = i > 0 ? block.lines[i - 1]! : "";
    const inTableRun = isTableLine(line) && isTableLine(prevLine);
    const startsSubheading = /^(\s*■|\s*ㅣ)/.test(line) && !isTableLine(line);
    const blankBoundary = line.trim() === "" && curChars >= maxBlockChars * 0.6;
    if (
      curChars >= maxBlockChars &&
      !inTableRun &&
      (startsSubheading || blankBoundary || !isTableLine(prevLine))
    ) {
      flush();
    }
    pushLine(line);
  }
  flush();

  return pieces.map((piece) => ({
    title: block.title,
    lines: piece,
    charCount: countChars(piece),
    kind: block.kind,
    noticeTitle: block.noticeTitle,
  }));
}

function makeBlocksByKind(
  rawText: string,
  targetCount: number,
): Array<{ kind: ThematicChunkKind; blocks: RawBlock[] }> {
  const parsed = parseRawBlocks(rawText);
  const softMaxBlock = Math.max(8_000, Math.min(24_000, Math.floor((rawText.length / targetCount) * 0.55)));
  let blocks = parsed.flatMap((b) => splitOversizedBlock(b, softMaxBlock));

  // Ensure enough atomic blocks to fill the requested number of non-empty chunks.
  let guard = 0;
  while (blocks.length < targetCount && guard < 200) {
    guard++;
    let bestIdx = -1;
    let bestLen = 0;
    blocks.forEach((b, idx) => {
      if (b.lines.length >= 4 && b.charCount > bestLen) {
        bestIdx = idx;
        bestLen = b.charCount;
      }
    });
    if (bestIdx < 0) break;
    const target = blocks[bestIdx]!;
    const mid = Math.floor(target.lines.length / 2);
    const left = target.lines.slice(0, mid);
    const right = target.lines.slice(mid);
    const pieces: RawBlock[] = [left, right].map((pieceLines) => ({
      title: target.title,
      lines: pieceLines,
      charCount: countChars(pieceLines),
      kind: target.kind,
      noticeTitle: target.noticeTitle,
    }));
    blocks = [...blocks.slice(0, bestIdx), ...pieces, ...blocks.slice(bestIdx + 1)];
  }

  return THEMATIC_KIND_ORDER.map((kind) => ({
    kind,
    blocks: blocks.filter((b) => b.kind === kind),
  })).filter((g) => g.blocks.length > 0);
}

interface ChunkRun {
  kind: ThematicChunkKind;
  blocks: RawBlock[];
}

/** Merge tiny theme groups into neighbours so no output chunk is disproportionately tiny. */
function buildRuns(
  groups: Array<{ kind: ThematicChunkKind; blocks: RawBlock[] }>,
  totalChars: number,
  targetCount: number,
): ChunkRun[] {
  const targetSize = totalChars / targetCount;
  const smallThreshold = targetSize * 0.4;
  const runs: ChunkRun[] = groups.map((g) => ({ kind: g.kind, blocks: [...g.blocks] }));

  const runChars = (r: ChunkRun) =>
    r.blocks.reduce((sum, b) => sum + b.charCount, 0);

  // Merge undersized groups into a neighbour so every slice stays near targetSize.
  for (let i = 0; i < runs.length && runs.length > 1; ) {
    const a = runs[i]!;
    if (runChars(a) < smallThreshold) {
      if (i < runs.length - 1) {
        const b = runs[i + 1]!;
        runs[i + 1] = {
          kind: runChars(b) >= runChars(a) ? b.kind : a.kind,
          blocks: [...a.blocks, ...b.blocks],
        };
        runs.splice(i, 1);
        continue;
      }
      const prev = runs[i - 1]!;
      runs[i - 1] = {
        kind: runChars(prev) >= runChars(a) ? prev.kind : a.kind,
        blocks: [...prev.blocks, ...a.blocks],
      };
      runs.splice(i, 1);
      i = Math.max(0, i - 1);
      continue;
    }
    i++;
  }

  // If still more runs than targetCount, merge smallest adjacent pair until within targetCount.
  while (runs.length > targetCount) {
    let minPair = 0;
    let minSum = Infinity;
    for (let i = 0; i < runs.length - 1; i++) {
      const s = runChars(runs[i]!) + runChars(runs[i + 1]!);
      if (s < minSum) {
        minSum = s;
        minPair = i;
      }
    }
    runs[minPair]!.blocks = [
      ...runs[minPair]!.blocks,
      ...runs[minPair + 1]!.blocks,
    ];
    runs.splice(minPair + 1, 1);
  }

  return runs;
}

/** Apportion slice counts proportional to run character volume, min 1 per run, sum === desiredTotal. */
function apportionSlices(runs: ChunkRun[], desiredTotal: number): number[] {
  const total = runs.reduce(
    (sum, r) => sum + r.blocks.reduce((s, b) => s + b.charCount, 0),
    0,
  );
  const ideals = runs.map(
    (r) =>
      (r.blocks.reduce((s, b) => s + b.charCount, 0) / Math.max(1, total)) *
      desiredTotal,
  );
  const counts: number[] = runs.map((r) => (r.blocks.length > 0 ? 1 : 0));
  let sum = counts.reduce((a, b) => a + b, 0);
  while (sum < desiredTotal) {
    let best = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < runs.length; i++) {
      if (counts[i]! >= runs[i]!.blocks.length) continue;
      const score = ideals[i]! - counts[i]!;
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best < 0) break;
    counts[best]!++;
    sum++;
  }
  return counts;
}

function partitionRunBlocks(blocks: RawBlock[], slices: number): RawBlock[][] {
  const out: RawBlock[][] = [];
  let start = 0;
  const totalChars = blocks.reduce((s, b) => s + b.charCount, 0);
  const targetAvg = totalChars / slices;

  for (let s = 0; s < slices; s++) {
    const remainingSlices = slices - s;
    const maxEnd = blocks.length - remainingSlices + 1;
    if (s === slices - 1 || start >= maxEnd) {
      out.push(blocks.slice(start));
      start = blocks.length;
      continue;
    }
    let curChars = 0;
    let end = start;
    while (end < maxEnd) {
      const next = blocks[end]!;
      const after = curChars + next.charCount;
      if (curChars >= targetAvg && after > targetAvg * 1.25) break;
      if (curChars > 0 && Math.abs(targetAvg - curChars) <= Math.abs(targetAvg - after)) {
        break;
      }
      curChars = after;
      end++;
    }
    if (end === start) end = start + 1;
    out.push(blocks.slice(start, end));
    start = end;
  }
  return out.filter((slice) => slice.length > 0);
}

function toPatchTextChunk(
  id: string,
  kind: ThematicChunkKind,
  blocks: RawBlock[],
): PatchTextChunk {
  const text = blocks.map((b) => b.lines.join("\n")).join("\n\n");
  const noticeTitles: string[] = [];
  for (const b of blocks) {
    if (b.noticeTitle && !noticeTitles.includes(b.noticeTitle)) {
      noticeTitles.push(b.noticeTitle);
    }
  }
  return {
    id,
    kind,
    label: KIND_LABEL[kind],
    text,
    charCount: text.length,
    sourceNoticeTitles: noticeTitles,
  };
}

export function splitPatchIntoThematicChunks(
  rawText: string,
  options?: { thresholdChars?: number; maxChunks?: number },
): PatchTextChunk[] {
  const thresholdChars = options?.thresholdChars ?? DEFAULT_CHUNK_THRESHOLD_CHARS;
  const maxChunks = Math.max(
    3,
    Math.min(DEFAULT_MAX_CHUNKS, Math.round(options?.maxChunks ?? DEFAULT_MAX_CHUNKS)),
  );

  if (rawText.length < thresholdChars) {
    const noticeTitles: string[] = [];
    for (const line of rawText.split(/\r?\n/)) {
      if (line.startsWith("## ")) {
        const title = line.slice(3).trim();
        if (title && !noticeTitles.includes(title)) noticeTitles.push(title);
      }
    }
    return [
      {
        id: "chunk-1",
        kind: "general",
        label: "전체 패치 노트",
        text: rawText,
        charCount: rawText.length,
        sourceNoticeTitles: noticeTitles,
      },
    ];
  }

  const baseTargetCount = Math.min(
    maxChunks,
    Math.max(3, Math.ceil(rawText.length / thresholdChars)),
  );
  const initialGroups = makeBlocksByKind(rawText, baseTargetCount);
  const targetCount = Math.min(maxChunks, Math.max(baseTargetCount, initialGroups.length));
  const groups =
    targetCount === initialGroups.length
      ? initialGroups
      : makeBlocksByKind(rawText, targetCount);
  const runs = buildRuns(groups, rawText.length, targetCount);
  const counts = apportionSlices(runs, targetCount);

  const chunks: PatchTextChunk[] = [];
  runs.forEach((run, idx) => {
    const slices = partitionRunBlocks(run.blocks, counts[idx]!);
    for (const slice of slices) {
      chunks.push(toPatchTextChunk("", run.kind, slice));
    }
  });

  return chunks.map((chunk, idx) => ({
    ...chunk,
    id: `chunk-${idx + 1}`,
  }));
}

function normalizeTitleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[[\](){}<>〈〉「」『』【】!?.,:：·\-_/]/g, "");
}

function normalizeDiffKey(summary: string): string {
  return summary.toLowerCase().replace(/\s+/g, " ").trim();
}

function pickRicherItem(a: PatchItem, b: PatchItem): PatchItem {
  if (b.baseScore > a.baseScore) return b;
  if (a.baseScore > b.baseScore) return a;
  const aLen = a.details.join("").length + a.summary.length;
  const bLen = b.details.join("").length + b.summary.length;
  return bLen > aLen ? b : a;
}

function mergeItems(existing: PatchItem, incoming: PatchItem): PatchItem {
  const primary = pickRicherItem(existing, incoming);
  const details: string[] = [];
  for (const d of [...primary.details, ...existing.details, ...incoming.details]) {
    const trimmed = d.trim();
    if (trimmed && !details.some((x) => x.trim() === trimmed)) {
      details.push(d);
    }
  }

  const categories = [...existing.categories];
  for (const c of incoming.categories) {
    if (!categories.includes(c)) categories.push(c);
  }

  const warnings = [...existing.warnings];
  for (const w of incoming.warnings) {
    if (!warnings.includes(w)) warnings.push(w);
  }

  const persona_impacts = [...primary.persona_impacts];
  for (const pi of [...existing.persona_impacts, ...incoming.persona_impacts]) {
    const key = `${pi.group}|${pi.job ?? ""}|${pi.impact}`;
    if (!persona_impacts.some((p) => `${p.group}|${p.job ?? ""}|${p.impact}` === key)) {
      persona_impacts.push(pi);
    }
  }

  const merged: PatchItem = {
    ...primary,
    id: primary.id,
    baseScore: Math.max(existing.baseScore, incoming.baseScore),
    categories: categories.length > 0 ? categories : primary.categories,
    summary: primary.summary || existing.summary || incoming.summary,
    details: details.slice(0, 50),
    persona_impacts: persona_impacts.slice(0, 50),
    warnings: warnings.slice(0, 20),
    diff_from_prev: primary.diff_from_prev ?? existing.diff_from_prev ?? incoming.diff_from_prev,
  };

  const subtitle = primary.subtitle ?? existing.subtitle ?? incoming.subtitle;
  if (subtitle !== undefined) merged.subtitle = subtitle;
  const balance = primary.balance_analysis ?? existing.balance_analysis ?? incoming.balance_analysis;
  if (balance) merged.balance_analysis = balance;
  const bm = primary.bm_cost_breakdown ?? existing.bm_cost_breakdown ?? incoming.bm_cost_breakdown;
  if (bm) merged.bm_cost_breakdown = bm;
  const cosmetic = primary.cosmetic_meta ?? existing.cosmetic_meta ?? incoming.cosmetic_meta;
  if (cosmetic) merged.cosmetic_meta = cosmetic;
  const changeType = primary.changeType ?? existing.changeType ?? incoming.changeType;
  if (changeType) merged.changeType = changeType;

  return merged;
}

export function mergeChunkedPatchSummaries(
  partials: readonly PatchSummary[],
  meta: Pick<
    PatchSummary,
    | "id"
    | "version"
    | "server"
    | "title"
    | "publishedAt"
    | "updatedAt"
    | "sourceUrl"
    | "sourceNotices"
    | "previousVersionId"
    | "periodEnd"
  >,
): PatchSummary {
  const items: PatchItem[] = [];
  const indexById = new Map<string, number>();
  const indexByTitle = new Map<string, number>();

  for (const partial of partials) {
    for (const item of partial.items) {
      const titleKey = normalizeTitleKey(item.title);
      const idKey = item.id.toLowerCase();
      const byTitle = titleKey ? indexByTitle.get(titleKey) : undefined;
      const existingIdx = byTitle ?? indexById.get(idKey);

      if (existingIdx !== undefined) {
        items[existingIdx] = mergeItems(items[existingIdx]!, item);
        indexById.set(idKey, existingIdx);
        indexById.set(items[existingIdx]!.id.toLowerCase(), existingIdx);
        if (titleKey) indexByTitle.set(titleKey, existingIdx);
        const mergedTitleKey = normalizeTitleKey(items[existingIdx]!.title);
        if (mergedTitleKey) indexByTitle.set(mergedTitleKey, existingIdx);
      } else {
        const idx = items.length;
        items.push({ ...item });
        indexById.set(idKey, idx);
        if (titleKey) indexByTitle.set(titleKey, idx);
      }
    }
  }

  items.sort((a, b) => b.baseScore - a.baseScore);

  const diff_from_prev: DiffEntry[] = [];
  const seenDiffs = new Set<string>();
  for (const partial of partials) {
    for (const diff of partial.diff_from_prev) {
      const key = normalizeDiffKey(diff.summary);
      if (!key || seenDiffs.has(key)) continue;
      seenDiffs.add(key);
      diff_from_prev.push(diff);
    }
  }

  const tldrLines: string[] = [];
  const seenTldr = new Set<string>();
  const pushTldr = (raw: string | undefined) => {
    if (!raw) return;
    const clean = raw.trim().slice(0, 1000);
    if (!clean) return;
    const key = clean.replace(/\s+/g, "");
    if (seenTldr.has(key)) return;
    seenTldr.add(key);
    if (tldrLines.length < 3) tldrLines.push(clean);
  };

  for (const partial of partials) {
    for (const line of partial.tldr) pushTldr(line);
  }
  for (const item of items) {
    pushTldr(item.summary || item.title);
  }
  const fallbacks = [
    `${meta.title} 핵심 업데이트 내용 정리`,
    `${meta.version} 패치 주요 변경 사항 안내`,
    "자세한 항목별 변경 내용은 원문 공지를 확인해 주세요.",
  ];
  for (const fb of fallbacks) {
    if (tldrLines.length >= 3) break;
    pushTldr(fb);
  }
  while (tldrLines.length < 3) {
    tldrLines.push(`${meta.version} 패치 핵심 요약 ${tldrLines.length + 1}`);
  }

  const result: PatchSummary = {
    id: meta.id,
    version: meta.version,
    server: meta.server,
    title: meta.title,
    publishedAt: meta.publishedAt,
    updatedAt: meta.updatedAt,
    sourceUrl: meta.sourceUrl,
    previousVersionId: meta.previousVersionId,
    tldr: [tldrLines[0]!, tldrLines[1]!, tldrLines[2]!],
    diff_from_prev: diff_from_prev.slice(0, 50),
    items,
  };
  if (meta.sourceNotices !== undefined) {
    result.sourceNotices = meta.sourceNotices;
  }
  if (meta.periodEnd !== undefined) {
    result.periodEnd = meta.periodEnd;
  }
  return result;
}
