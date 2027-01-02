import type { Locale } from './i18n';
import type { PaidReportChapter } from './store-commercial';

export interface SplitChapterTitle {
  theme: string | null;
  subtitle: string;
}

export interface ReadableBlock {
  kind: 'prose' | 'scenario';
  text: string;
}

export interface ExecutiveSummaryData {
  keywords: string[];
  chapterOutlines: Array<{
    chapter: number;
    theme: string;
    conclusion: string;
  }>;
  topActions: Array<{
    chapter: number;
    lead: string | null;
    rest: string;
    full: string;
  }>;
}

const CHAPTER_PREFIX_RE = /^(?:第\s*[一二三四五六七1-7]\s*章\s*[:：·、\-—.]?\s*|Chapter\s*\d+\s*[:：\-—.]?\s*)/i;
const INLINE_SCENARIO_RE = /(假设情境[：:]|Hypothetical scenario[：:])/i;
const EN_ABBREV_END_RE = /(?:^|\s)(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|U\.S|No)\.$/i;
const LIST_MARKER_END_RE = /(?:^|\s)\d+\.$/;
const CJK_SENTENCE_END_RE = /[。！？][”’」』）】]*$/;

export function splitChapterTitle(title: string): SplitChapterTitle {
  let stripped = title.trim();
  while (CHAPTER_PREFIX_RE.test(stripped)) {
    stripped = stripped.replace(CHAPTER_PREFIX_RE, '').trim();
  }
  const zhColonIdx = stripped.indexOf('：');
  const enSpacedIdx = stripped.indexOf(': ');
  const enRawIdx = stripped.indexOf(':');

  let sepIdx = -1;
  let sepLen = 1;
  if (zhColonIdx >= 0 && (enSpacedIdx < 0 || zhColonIdx < enSpacedIdx)) {
    sepIdx = zhColonIdx;
    sepLen = 1;
  } else if (enSpacedIdx >= 0) {
    sepIdx = enSpacedIdx;
    sepLen = 2;
  } else if (enRawIdx > 0 && stripped.slice(enRawIdx + 1, enRawIdx + 3) !== '//') {
    sepIdx = enRawIdx;
    sepLen = 1;
  }

  if (sepIdx > 0) {
    const prefix = stripped.slice(0, sepIdx).trim();
    const rest = stripped.slice(sepIdx + sepLen).trim();
    if (prefix.length >= 2 && prefix.length <= 32 && rest.length > 0) {
      return { theme: prefix, subtitle: rest };
    }
  }
  return { theme: null, subtitle: stripped };
}

function splitIntoSentences(text: string): string[] {
  const sentences: string[] = [];
  let start = 0;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];
    if (ch === '。' || ch === '！' || ch === '？') {
      let end = i + 1;
      while (end < text.length && /[”’」』）】]/.test(text[end])) {
        end += 1;
      }
      const chunk = text.slice(start, end).trim();
      if (chunk) sentences.push(chunk);
      start = end;
      while (start < text.length && /\s/.test(text[start])) start += 1;
      i = start;
      continue;
    }

    if (ch === '.' || ch === '!' || ch === '?') {
      let end = i + 1;
      while (end < text.length && /["'”’)\]]/.test(text[end])) {
        end += 1;
      }
      const candidate = text.slice(start, end);
      const nextSpace = end < text.length && /\s/.test(text[end]);
      let afterSpace = end;
      while (afterSpace < text.length && /\s/.test(text[afterSpace])) afterSpace += 1;
      const startsNewSentence =
        afterSpace >= text.length || /[A-Z"“'(\[]/.test(text[afterSpace]);

      if (
        nextSpace &&
        startsNewSentence &&
        !(ch === '.' && (EN_ABBREV_END_RE.test(candidate) || LIST_MARKER_END_RE.test(candidate)))
      ) {
        const chunk = candidate.trim();
        if (chunk) sentences.push(chunk);
        start = afterSpace;
        i = start;
        continue;
      }
    }
    i += 1;
  }

  const tail = text.slice(start).trim();
  if (tail) sentences.push(tail);
  return sentences;
}

export function splitReadableParagraphs(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.includes('\n')) {
    return trimmed
      .split(/\n+/)
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
  }

  const asciiLetters = (trimmed.match(/[A-Za-z]/g) ?? []).length;
  const isLatinDominant = asciiLetters / trimmed.length > 0.4;
  const minSplitLen = isLatinDominant ? 280 : 140;
  if (trimmed.length <= minSplitLen) return [trimmed];

  const sentences = splitIntoSentences(trimmed);
  if (sentences.length < 3) return [trimmed];

  const targetSize = isLatinDominant
    ? Math.min(420, Math.max(260, Math.ceil(trimmed.length / Math.ceil(trimmed.length / 340))))
    : Math.min(135, Math.max(95, Math.ceil(trimmed.length / Math.ceil(trimmed.length / 120))));

  const paragraphs: string[] = [];
  let current = '';

  for (let i = 0; i < sentences.length; i += 1) {
    const sentence = sentences[i];
    const joiner = CJK_SENTENCE_END_RE.test(current) ? '' : ' ';
    const candidate = current ? `${current}${joiner}${sentence}` : sentence;
    if (current && candidate.length > targetSize) {
      paragraphs.push(current);
      current = sentence;
    } else {
      current = candidate;
    }
  }
  if (current) paragraphs.push(current);

  if (paragraphs.length === 1 && sentences.length >= 3) {
    const mid = Math.ceil(sentences.length / 2);
    const joinGroup = (group: string[]) =>
      group.reduce((acc, s) => {
        if (!acc) return s;
        return `${acc}${CJK_SENTENCE_END_RE.test(acc) ? '' : ' '}${s}`;
      }, '');
    return [joinGroup(sentences.slice(0, mid)), joinGroup(sentences.slice(mid))];
  }
  return paragraphs;
}

export function extractInlineScenario(text: string): { main: string; scenario: string | null } {
  const trimmed = text.trim();
  const match = INLINE_SCENARIO_RE.exec(trimmed);
  if (!match || match.index === undefined || match.index === 0) {
    return { main: trimmed, scenario: null };
  }
  const main = trimmed.slice(0, match.index).trim();
  const scenario = trimmed.slice(match.index).trim();
  if (!main || !scenario) return { main: trimmed, scenario: null };
  return { main, scenario };
}

export function parseReadableBlocks(text: string): ReadableBlock[] {
  const paragraphs = splitReadableParagraphs(text);
  const blocks: ReadableBlock[] = [];

  for (const para of paragraphs) {
    const match = INLINE_SCENARIO_RE.exec(para);
    if (!match || match.index === undefined) {
      blocks.push({ kind: 'prose', text: para });
      continue;
    }
    if (match.index === 0) {
      blocks.push({ kind: 'scenario', text: para });
      continue;
    }
    const before = para.slice(0, match.index).trim();
    const after = para.slice(match.index).trim();
    if (before) blocks.push({ kind: 'prose', text: before });
    if (after) blocks.push({ kind: 'scenario', text: after });
  }
  return blocks;
}

export function splitAdviceLead(step: string): { lead: string | null; rest: string } {
  const trimmed = step.trim();

  // Find first Chinese full-width colon that is NOT flanked by digits (avoids "23：00", "1：3")
  let zhColonIdx = -1;
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === '：') {
      const prevIsDigit = i > 0 && /\d/.test(trimmed[i - 1]);
      const nextIsDigit = i + 1 < trimmed.length && /\d/.test(trimmed[i + 1]);
      if (!prevIsDigit || !nextIsDigit) {
        zhColonIdx = i;
        break;
      }
    }
  }
  const enColonIdx = trimmed.indexOf(': ');

  let sepIdx = -1;
  let sepLen = 1;
  if (zhColonIdx >= 0 && (enColonIdx < 0 || zhColonIdx < enColonIdx)) {
    sepIdx = zhColonIdx;
    sepLen = 1;
  } else if (enColonIdx >= 0) {
    sepIdx = enColonIdx;
    sepLen = 2;
  }

  if (sepIdx > 0) {
    const lead = trimmed.slice(0, sepIdx).trim();
    const rest = trimmed.slice(sepIdx + sepLen).trim();
    const isAsciiLead = /^[\x20-\x7E]+$/.test(lead);
    const maxLen = isAsciiLead ? 32 : 24;
    if (lead.length >= 2 && lead.length <= maxLen && rest.length > 0) {
      return { lead, rest };
    }
  }
  return { lead: null, rest: trimmed };
}

export function buildExecutiveSummary(
  chapters: PaidReportChapter[],
  locale: Locale,
): ExecutiveSummaryData {
  const seenKeywords = new Set<string>();
  const keywords: string[] = [];
  for (const ch of chapters) {
    for (const kw of ch.keywords ?? []) {
      const clean = kw.trim();
      if (clean && !seenKeywords.has(clean)) {
        seenKeywords.add(clean);
        keywords.push(clean);
      }
      if (keywords.length >= 6) break;
    }
    if (keywords.length >= 6) break;
  }

  const chapterOutlines = chapters.map((ch) => {
    const parsed = splitChapterTitle(ch.title);
    const fallbackTheme = locale === 'zh' ? `第 ${ch.chapter} 章` : `Chapter ${ch.chapter}`;
    return {
      chapter: ch.chapter,
      theme: parsed.theme ?? fallbackTheme,
      conclusion: parsed.subtitle || ch.coreTakeaway?.trim() || '',
    };
  });

  const preferredOrder = [1, 2, 3, 7, 4, 5, 6];
  const seenActions = new Set<string>();
  const topActions: ExecutiveSummaryData['topActions'] = [];
  for (const chNum of preferredOrder) {
    const ch = chapters.find((c) => c.chapter === chNum);
    const firstAdvice = ch?.actionableAdvice?.[0]?.trim();
    if (!firstAdvice || seenActions.has(firstAdvice)) continue;
    seenActions.add(firstAdvice);
    const parsed = splitAdviceLead(firstAdvice);
    topActions.push({
      chapter: ch!.chapter,
      lead: parsed.lead,
      rest: parsed.rest,
      full: firstAdvice,
    });
    if (topActions.length >= 3) break;
  }

  return { keywords, chapterOutlines, topActions };
}
