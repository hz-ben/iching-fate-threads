import {
  buildInterpretationEvidence,
  buildTimingInterpretationEvidence,
  type ChapterEvidence,
  type ElementEn,
  type InterpretationEvidence,
} from '@iching/core';
import { Output, generateText } from 'ai';
import { z } from 'zod';
import {
  isRetryableUpstreamModelError,
  resolveFallbackLanguageModel,
  resolveLanguageModel,
  resolvePaidChapterTier,
} from './ai-provider';
import {
  getDayMasterProfile,
  getMonthSeasonProfile,
  getTenGodProfile,
} from './bazi-trait-bank';
import { deliverClaimedReportEmail } from './email';
import {
  formatFocusContextForPrompt,
  formatFocusTopicsLabel,
  getOrderFocusContext,
  type FocusContext,
} from './focus-context';
import { ELEMENT_ZH, localeFromPromptVersion, STEM_ELEMENT_ZH, type Locale } from './i18n';
import { getOrderProductType } from './products';
import {
  PAID_ONLY_FORBIDDEN_PATTERNS,
  findForbiddenViolations,
  findGroundingViolations,
} from './report-guardrails';
import { getBaziChartById, getFreeProfileById, recordLlmCall, type StoredFreeProfile } from './store';
import {
  claimReportJobLease,
  completeReportJob,
  failReportJobAttempt,
  getOrderById,
  getReportJobById,
  renewReportJobLease,
  saveReportChapterCheckpoint,
  type PaidChapterHighlightPair,
  type PaidChapterScenarioCard,
  type PaidChapterSubsection,
  type PaidReportChapter,
  type PaidReportContent,
} from './store-commercial';
import {
  generateTimingAlmanacChapter,
  TIMING_REPORT_TEMPLATE_VERSION,
  type PriorChapterSummary,
} from './timing-report-gen';

export const PAID_REPORT_TEMPLATE_VERSION = 'paid-v2.1.0';

const PaidChapterSubsectionSchema = z.object({
  heading: z.string().min(2).max(120),
  content: z.string().min(20).max(2000),
});

const PaidChapterHighlightPairSchema = z.object({
  strength: z.string().min(8).max(400),
  risk: z.string().min(8).max(400),
});

const PaidChapterScenarioCardSchema = z.object({
  situation: z.string().min(8).max(450),
  instinct: z.string().min(8).max(450),
  betterMove: z.string().min(8).max(450),
});

/**
 * All 10 top-level fields and nested object fields are strictly required (no .optional() / .nullish())
 * so providers with `strictJsonSchema: true` (Google Gemini OpenAI endpoint, OpenAI) accept the schema
 * and DeepSeek `json_object` mode populates the full v2.1 chapter structure.
 */
export const PaidChapterOutputSchema = z.object({
  title: z.string().min(4).max(160),
  keywords: z.array(z.string().min(1).max(60)).min(1).max(6),
  coreTakeaway: z.string().min(8).max(400),
  highlightPair: PaidChapterHighlightPairSchema,
  evidenceAnchors: z.array(z.string().min(2).max(200)).min(1).max(6),
  body: z.string().min(40).max(4000),
  subsections: z.array(PaidChapterSubsectionSchema).min(1).max(5),
  scenarioCard: PaidChapterScenarioCardSchema,
  actionableAdvice: z.array(z.string().min(6).max(400)).min(1).max(5),
  reflectionQuestions: z.array(z.string().min(4).max(360)).min(1).max(6),
});

const ZH_CHAPTER_THEMES: Record<number, string> = {
  1: '性格底色',
  2: '优势与盲区',
  3: '事业与职场',
  4: '财务与资源',
  5: '人际与关系',
  6: '节奏与恢复',
  7: '行动指南',
};

const EN_CHAPTER_THEMES: Record<number, string> = {
  1: 'Core Nature',
  2: 'Strengths & Blind Spots',
  3: 'Career & Work Rhythm',
  4: 'Money & Resources',
  5: 'Relationships & Boundaries',
  6: 'Pacing & Recovery',
  7: 'Action Playbook',
};

const CHAPTER_SCOPE_RULES_ZH: Record<number, string> = {
  1: '只讲你的核心性格底色、外显第一印象与内在反差，不要展开职场 SOP、财务策略或亲密关系。',
  2: '只讲稳定优势与高压下的惯性盲区（同一机制的两面），不要重复第一章的四季/日柱意象综述，也不要写具体岗位管理。',
  3: '只讲工作环境偏好、协作分工、向上沟通与角色边界，不要重复前两章已写过的通用性格或压力习惯。',
  4: '只讲资源储备态度、消费与投入决策节奏、试错预算防护栏，不要重复职场交付或完美主义细节。',
  5: '只讲亲密关系、密友与家庭社交中的安全距离、表达温度与分歧处理，不要重复职场或财务比喻。',
  6: '只讲长期精力分配、积蓄期/推进期/收敛期切换与日常回血方式，不要复述前五章的职场/关系/财务议题。',
  7: '只做全书排盘口径透明说明与 30 天低摩擦实践总表（挑选 1 个具体行为观察），不要重写前六章分析正文。',
};

const CHAPTER_SCOPE_RULES_EN: Record<number, string> = {
  1: 'Focus strictly on core temperament, outward first impression vs. private depth. Do NOT expand into career SOPs, money rules, or dating/relationships.',
  2: 'Focus strictly on core strengths and their stress-induced flip sides (same mechanism). Do NOT re-introduce Chapter 1 seasonal imagery or dive into specific job roles.',
  3: 'Focus strictly on work environment fit, collaboration rhythm, managing up, and role boundaries. Do NOT repeat general personality traits from Chapters 1–2.',
  4: 'Focus strictly on resource habits, risk sizing, cooling windows, and stewardship guardrails. Do NOT repeat workplace delivery or perfectionism advice.',
  5: 'Focus strictly on intimacy, close friendships, personal boundaries, and handling friction. Do NOT reuse career or finance metaphors.',
  6: 'Focus strictly on long-horizon energy pacing, consolidation vs. expansion modes, and recovery habits. Do NOT re-analyze earlier chapter topics.',
  7: 'Focus strictly on transparent calculation methodology and a concrete 30-day low-friction observation plan. Do NOT re-summarize Chapters 1–6 in full.',
};

const ENGLISH_ONLY_FACT_KEYS = new Set([
  'imagery',
  'tenGodEn',
  'labelEn',
  'titleEn',
  'classicalImageEn',
  'behavioralInsightEn',
  'guardrailHintEn',
  'structuralSignaturesEn',
  'stemEn',
  'branchEn',
  'birthSeasonBranch',
  'seasonMonthBranch',
  'scopeNote',
  'elementEn',
]);

const LEAKED_EN_PHRASE_RE = /[A-Za-z][A-Za-z\s,'-]{22,}/;
const CHAPTER_PREFIX_NORMALIZE_RE = /^(?:第\s*[一二三四五六七1-7]\s*章\s*[:：·、\-—.]?\s*|Chapter\s*\d+\s*[:：\-—.]?\s*)/i;

export function sanitizeFactsForLocale<T>(value: T, locale: Locale): T {
  if (locale !== 'zh' || value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeFactsForLocale(item, locale)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (ENGLISH_ONLY_FACT_KEYS.has(k) || /En$/.test(k)) continue;
    out[k] = sanitizeFactsForLocale(v, locale);
  }
  return out as T;
}

export function normalizePaidChapterTitle(
  rawTitle: string,
  chapter: number,
  locale: Locale,
): string {
  const theme = (locale === 'zh' ? ZH_CHAPTER_THEMES[chapter] : EN_CHAPTER_THEMES[chapter]) ?? '';
  const fallbackFull =
    (locale === 'zh' ? ZH_CHAPTER_TITLES[chapter] : EN_CHAPTER_TITLES[chapter]) ?? theme;
  let cleaned = rawTitle.trim();
  while (CHAPTER_PREFIX_NORMALIZE_RE.test(cleaned)) {
    cleaned = cleaned.replace(CHAPTER_PREFIX_NORMALIZE_RE, '').trim();
  }

  if (!theme) return cleaned || fallbackFull;
  const sep = locale === 'zh' ? '：' : ': ';

  // Loop-strip repeated leading canonical theme prefixes (e.g. "性格底色：性格底色：...")
  let matchedCanonical = false;
  while (cleaned.startsWith(`${theme}：`) || cleaned.startsWith(`${theme}:`)) {
    matchedCanonical = true;
    cleaned = cleaned.slice(theme.length + 1).trim();
  }
  if (matchedCanonical) {
    if (!cleaned || cleaned === theme) {
      return fallbackFull;
    }
    return `${theme}${sep}${cleaned}`;
  }

  // Strip non-canonical poetic/ad-hoc prefix up to 32 chars before colon
  const zhIdx = cleaned.indexOf('：');
  const enSpacedIdx = cleaned.indexOf(': ');
  const enRawIdx = cleaned.indexOf(':');
  let sepIdx = -1;
  let sepLen = 1;
  if (zhIdx >= 0 && (enSpacedIdx < 0 || zhIdx < enSpacedIdx)) {
    sepIdx = zhIdx;
    sepLen = 1;
  } else if (enSpacedIdx >= 0) {
    sepIdx = enSpacedIdx;
    sepLen = 2;
  } else if (enRawIdx > 0 && cleaned.slice(enRawIdx + 1, enRawIdx + 3) !== '//') {
    sepIdx = enRawIdx;
    sepLen = 1;
  }

  const conclusion =
    sepIdx > 0 && sepIdx <= 32 ? cleaned.slice(sepIdx + sepLen).trim() : cleaned;
  // Re-strip canonical theme if it appeared immediately after a stripped non-canonical prefix
  let finalConclusion = conclusion;
  while (finalConclusion.startsWith(`${theme}：`) || finalConclusion.startsWith(`${theme}:`)) {
    finalConclusion = finalConclusion.slice(theme.length + 1).trim();
  }
  if (!finalConclusion || finalConclusion === theme) {
    return fallbackFull;
  }
  return `${theme}${sep}${finalConclusion}`;
}

function collectChapterValidationText(chapter: PaidReportChapter): string {
  const parts: string[] = [chapter.title];
  if (chapter.keywords?.length) parts.push(...chapter.keywords);
  if (chapter.coreTakeaway) parts.push(chapter.coreTakeaway);
  if (chapter.highlightPair) parts.push(chapter.highlightPair.strength, chapter.highlightPair.risk);
  if (chapter.evidenceAnchors?.length) parts.push(...chapter.evidenceAnchors);
  parts.push(chapter.body);
  if (chapter.subsections?.length) {
    for (const sub of chapter.subsections) {
      parts.push(sub.heading, sub.content);
    }
  }
  if (chapter.scenarioCard) {
    parts.push(
      chapter.scenarioCard.situation,
      chapter.scenarioCard.instinct,
      chapter.scenarioCard.betterMove,
    );
  }
  if (chapter.actionableAdvice?.length) parts.push(...chapter.actionableAdvice);
  if (chapter.reflectionQuestions?.length) parts.push(...chapter.reflectionQuestions);
  return parts.join('\n');
}

function buildPaidGroundingTokens(
  chEv: ChapterEvidence | undefined,
  evidence: InterpretationEvidence,
): { dayMasterTokens: string[]; anchorFactTokens: string[] } {
  const dayMasterTokens: string[] = [];
  if (evidence.dayMaster) {
    dayMasterTokens.push(evidence.dayMaster.stemZh);
    const shortEn = evidence.dayMaster.stemEn.split('(')[0].trim();
    if (shortEn) dayMasterTokens.push(shortEn);
    const elZh = STEM_ELEMENT_ZH[evidence.dayMaster.stemZh];
    if (elZh) dayMasterTokens.push(`${evidence.dayMaster.stemZh}${elZh}`);
  }
  const anchorFactTokens: string[] = [...dayMasterTokens, evidence.rulesetVersion];
  const facts = chEv?.allowedFacts ?? {};
  const addStr = (val: unknown) => {
    if (typeof val === 'string' && val.trim().length > 0) {
      anchorFactTokens.push(val.trim());
    }
  };
  for (const key of [
    'pillarOverview',
    'tenGods',
    'visibleTenGods',
    'wealthAndResourceTenGods',
    'pillarsSummary',
    'naYinByPillar',
  ]) {
    const arr = facts[key];
    if (Array.isArray(arr)) {
      for (const item of arr as Array<Record<string, unknown>>) {
        addStr(item.ganZhi);
        addStr(item.tenGodZh);
        if (typeof item.tenGodEn === 'string') addStr(item.tenGodEn.split('(')[0]);
      }
    }
  }
  addStr(facts.birthSeasonBranchZh);
  addStr(facts.birthSeasonBranch);
  const mp = facts.monthPillar as Record<string, unknown> | undefined;
  if (mp) {
    addStr(mp.ganZhi);
    addStr(mp.tenGodZh);
  }
  const dp = facts.dayPillar as Record<string, unknown> | undefined;
  if (dp) {
    addStr(dp.ganZhi);
    addStr(dp.branchZh);
  }
  return { dayMasterTokens, anchorFactTokens: [...new Set(anchorFactTokens)] };
}

function summarizePriorChapters(chapters: PaidReportChapter[]): PriorChapterSummary[] {
  return chapters
    .slice()
    .sort((a, b) => a.chapter - b.chapter)
    .map((c) => ({
      chapter: c.chapter,
      title: c.title,
      coreTakeaway: c.coreTakeaway ?? c.body.slice(0, 140),
      ...(c.keywords?.length ? { keywords: c.keywords } : {}),
      usedAdvice: c.actionableAdvice ?? [],
      ...(c.scenarioCard?.situation ? { usedScenario: c.scenarioCard.situation } : {}),
    }));
}

export function validatePaidChapterOutput(
  chapter: PaidReportChapter,
  evidence: InterpretationEvidence,
  options?: { checkGrounding?: boolean; chEv?: ChapterEvidence; locale?: Locale },
): { valid: true } | { valid: false; violations: string[] } {
  const text = collectChapterValidationText(chapter);
  const violations = findForbiddenViolations(
    text,
    PAID_ONLY_FORBIDDEN_PATTERNS,
    evidence.hourPillarOmitted,
  );
  if (options?.locale === 'zh' && chapter.evidenceAnchors?.length) {
    for (const anchor of chapter.evidenceAnchors) {
      if (LEAKED_EN_PHRASE_RE.test(anchor)) {
        violations.push(`Chinese evidenceAnchors must not contain leaked English phrase: "${anchor.slice(0, 48)}"`);
      }
    }
  }
  if (options?.checkGrounding) {
    const { dayMasterTokens, anchorFactTokens } = buildPaidGroundingTokens(options.chEv, evidence);
    violations.push(
      ...findGroundingViolations({
        text,
        evidenceAnchors: chapter.evidenceAnchors,
        dayMasterTokens,
        chapterFactTokens: anchorFactTokens,
      }),
    );
  }
  return violations.length === 0 ? { valid: true } : { valid: false, violations };
}

export function validateV2PaidChapterStructure(
  chapter: PaidReportChapter,
): { valid: true } | { valid: false; missing: string[] } {
  const missing: string[] = [];
  if (!chapter.coreTakeaway?.trim()) missing.push('coreTakeaway');
  if (!chapter.evidenceAnchors?.length) missing.push('evidenceAnchors');
  if (!chapter.subsections?.length) missing.push('subsections');
  if (!chapter.actionableAdvice?.length) missing.push('actionableAdvice');
  if (!chapter.reflectionQuestions?.length) missing.push('reflectionQuestions');
  return missing.length === 0 ? { valid: true } : { valid: false, missing };
}

export function validateV21PaidChapterStructure(
  chapter: PaidReportChapter,
): { valid: true } | { valid: false; missing: string[] } {
  const missing: string[] = [];
  if (!chapter.keywords?.length) missing.push('keywords');
  if (!chapter.highlightPair?.strength?.trim() || !chapter.highlightPair?.risk?.trim()) {
    missing.push('highlightPair');
  }
  if (
    !chapter.scenarioCard?.situation?.trim() ||
    !chapter.scenarioCard?.instinct?.trim() ||
    !chapter.scenarioCard?.betterMove?.trim()
  ) {
    missing.push('scenarioCard');
  }
  return missing.length === 0 ? { valid: true } : { valid: false, missing };
}

const ZH_CHAPTER_TITLES: Record<number, string> = {
  1: '性格底色：稳重外表下的精细判断力',
  2: '优势与盲区：你的长板在高压下怎么反噬',
  3: '事业与职场：适合你的分工与沟通方式',
  4: '财务与资源：怎么管好钱和机会的节奏',
  5: '人际与关系：舒适的距离感与表达开关',
  6: '节奏与恢复：发力、沉淀与回血的切换原则',
  7: '行动指南：排盘口径说明与 30 天观察实验',
};

const EN_CHAPTER_TITLES: Record<number, string> = {
  1: 'Core Nature: Steady exterior, discerning core',
  2: 'Strengths & Blind Spots: When your edge turns into pressure',
  3: 'Career & Work Rhythm: Where your effort compounds cleanly',
  4: 'Money & Resources: Simple guardrails over noisy bets',
  5: 'Relationships & Boundaries: Clearer closeness without guesswork',
  6: 'Pacing & Recovery: Balancing focus, rest, and resets',
  7: 'Action Playbook: Calculation basis & 30-day experiment',
};

interface ChapterStructureSpec {
  subsectionHeadingsZh: [string, string];
  subsectionHeadingsEn: [string, string];
}

const CHAPTER_SUBSECTION_SPECS: Record<number, ChapterStructureSpec> = {
  1: {
    subsectionHeadingsZh: ['表层五行与地支藏干对话', '月令气候与日常回血方式'],
    subsectionHeadingsEn: ['Surface Elements vs. Hidden Stems', 'Seasonal Climate & Energy Recharge'],
  },
  2: {
    subsectionHeadingsZh: ['日主与十神呈现的稳定优势', '高压场景下的惯性盲区'],
    subsectionHeadingsEn: ['Behavioral Strengths from Day Master & Ten Gods', 'Flip-Side Blind Spots Under Pressure'],
  },
  3: {
    subsectionHeadingsZh: ['工作节律与协作偏好', '假设情境：新角色与权责边界'],
    subsectionHeadingsEn: ['Work Rhythm & Collaboration Mechanics', 'Hypothetical Scenario: Role & Ownership Check'],
  },
  4: {
    subsectionHeadingsZh: ['财星与印星线索的资源态度', '假设情境：财务决策节奏与防护栏'],
    subsectionHeadingsEn: ['Stewardship vs. Opportunity Signals', 'Hypothetical Scenario: Decision Pacing Guardrails'],
  },
  5: {
    subsectionHeadingsZh: ['日支内景与沟通边界', '假设情境：关系磨合与分歧应对'],
    subsectionHeadingsEn: ['Day Branch Tone & Communication Boundaries', 'Hypothetical Scenario: Navigating Friction'],
  },
  6: {
    subsectionHeadingsZh: ['出生月令的自然意象', '积蓄、推进与收敛的节奏原则'],
    subsectionHeadingsEn: ['Seasonal Nature Metaphor', 'Consolidation vs. Expansion Cadence'],
  },
  7: {
    subsectionHeadingsZh: ['排盘口径与可核验边界说明', '30 天低摩擦自我观察实验'],
    subsectionHeadingsEn: ['Calculation Scope & Verification Basis', '30-Day Grounded Observation Experiment'],
  },
};

function cleanStringList(items: string[] | null | undefined): string[] | undefined {
  if (!items || items.length === 0) return undefined;
  const cleaned = items.map((s) => s.trim()).filter((s) => s.length > 0);
  return cleaned.length > 0 ? cleaned : undefined;
}

function cleanHighlightPair(
  pair: PaidChapterHighlightPair | null | undefined,
): PaidChapterHighlightPair | undefined {
  if (!pair) return undefined;
  const strength = pair.strength.trim();
  const risk = pair.risk.trim();
  if (!strength || !risk) return undefined;
  return { strength, risk };
}

function cleanScenarioCard(
  card: PaidChapterScenarioCard | null | undefined,
): PaidChapterScenarioCard | undefined {
  if (!card) return undefined;
  const situation = card.situation.trim();
  const instinct = card.instinct.trim();
  const betterMove = card.betterMove.trim();
  if (!situation || !instinct || !betterMove) return undefined;
  return { situation, instinct, betterMove };
}

function cleanSubsections(items: PaidChapterSubsection[] | null | undefined): PaidChapterSubsection[] | undefined {
  if (!items || items.length === 0) return undefined;
  const cleaned = items
    .map((s) => ({ heading: s.heading.trim(), content: s.content.trim() }))
    .filter((s) => s.heading.length > 0 && s.content.length > 0);
  return cleaned.length > 0 ? cleaned : undefined;
}

function formatElementCountsSummary(
  counts: Record<ElementEn, number> | null,
  locale: Locale,
): string {
  if (!counts) return locale === 'zh' ? '明面干支分布已核验' : 'Surface distribution verified';
  const sorted = (Object.entries(counts) as Array<[ElementEn, number]>).sort((a, b) => b[1] - a[1]);
  return sorted
    .map(([el, n]) => (locale === 'zh' ? `${ELEMENT_ZH[el]} ${n}` : `${el} ${n}`))
    .join(' · ');
}

function extractFactArray(facts: Record<string, unknown>, key: string): Array<Record<string, unknown>> {
  const val = facts[key];
  return Array.isArray(val) ? (val as Array<Record<string, unknown>>) : [];
}

function readStringFact(obj: Record<string, unknown> | undefined, key: string, fallback = ''): string {
  if (!obj) return fallback;
  const val = obj[key];
  return typeof val === 'string' ? val : fallback;
}

export function buildDeterministicPaidChapter(
  chEv: ChapterEvidence,
  evidence: InterpretationEvidence,
  lockedSample: StoredFreeProfile,
  locale: Locale = localeFromPromptVersion(lockedSample.promptVersion),
  focusContext?: FocusContext,
): PaidReportChapter {
  const facts = chEv.allowedFacts ?? {};
  const spec = CHAPTER_SUBSECTION_SPECS[chEv.chapter] ?? CHAPTER_SUBSECTION_SPECS[1];
  const counts = evidence.visibleElementCounts;
  const pillarCountLabelZh = evidence.hourPillarOmitted ? '3 柱 / 6 个明面干支' : '4 柱 / 8 个明面干支';
  const pillarCountLabelEn = evidence.hourPillarOmitted
    ? '3 verified pillars / 6 visible characters'
    : '4 verified pillars / 8 visible characters';
  const dmProfile = getDayMasterProfile(evidence.dayMaster?.stemZh);
  const structure = evidence.natalStructure;
  const dayPillarCard = evidence.knowledgeCards?.find((c) => c.category === 'day_pillar');
  const climateCard = evidence.knowledgeCards?.find((c) => c.category === 'seasonal_climate');
  const monthTgCard = evidence.knowledgeCards?.find((c) => c.category === 'month_ten_god');
  const dayBranchCard = evidence.knowledgeCards?.find((c) => c.category === 'day_branch_ten_god');
  const focusLabel = formatFocusTopicsLabel(focusContext, locale);
  const dominantTgZh = structure?.dominantTenGods[0]?.tenGodZh;
  const monthPillarObj = facts.monthPillar as Record<string, unknown> | undefined;
  const monthTgZh = readStringFact(monthPillarObj, 'tenGodZh') || dominantTgZh;
  const monthTgProfile = getTenGodProfile(monthTgZh);
  const dominantTgProfile = getTenGodProfile(dominantTgZh ?? monthTgZh);
  const seasonBranchRawZh =
    readStringFact(facts, 'seasonMonthBranchZh') || readStringFact(facts, 'birthSeasonBranchZh') || '';
  const seasonProfile = getMonthSeasonProfile(seasonBranchRawZh);

  if (locale === 'zh') {
    const dmZh = evidence.dayMaster
      ? `${evidence.dayMaster.stemZh}${STEM_ELEMENT_ZH[evidence.dayMaster.stemZh] ?? ''}`
      : '个人日主';
    const zhTitle = ZH_CHAPTER_TITLES[chEv.chapter] ?? chEv.title;
    // Note: Keep 3-pillar notice strictly free of forbidden terms (时柱/晚年/子女宫)
    const scopePrefix = evidence.hourPillarOmitted ? '【三柱稳定核验版 · 聚焦年/月/日 6 字】' : '';
    const elSummaryZh = formatElementCountsSummary(counts, 'zh');
    const seasonBranchZh = seasonBranchRawZh || '当令月支';
    const contrastZh = structure?.surfaceVsHiddenContrasts[0]?.labelZh ?? '';
    const branchInterZh = structure?.branchInteractions[0]?.labelZh ?? '';
    const stemInterZh = structure?.stemInteractions[0]?.labelZh ?? '';
    const voidNoteZh = structure?.voidPlacements[0]?.labelZh ?? '';
    const seasonalRelZh = structure?.seasonalRelation.labelZh ?? `${seasonProfile.seasonZh}`;

    const anchorsZh: string[] = [
      `日主：${dmZh}（${dmProfile.archetypeZh}）`,
      `核验范围：${pillarCountLabelZh}`,
    ];
    if (counts) anchorsZh.push(`明面五行：${elSummaryZh}`);

    if (chEv.chapter === 1) {
      const hiddenList = extractFactArray(facts, 'hiddenStemsByPillar')
        .map((p) => {
          const pos = readStringFact(p, 'position');
          const posZh = pos === 'year' ? '年支' : pos === 'month' ? '月支' : pos === 'day' ? '日支' : '第四柱支';
          const hs = Array.isArray(p.hiddenStems) ? (p.hiddenStems as Array<Record<string, unknown>>) : [];
          const names = hs.map((h) => `${readStringFact(h, 'stemZh')}（${readStringFact(h, 'tenGodZh')}）`).join('、');
          return names ? `${posZh}藏${names}` : '';
        })
        .filter(Boolean)
        .join('；');
      const rootCount = structure?.dayMasterRoots.length ?? 0;

      return {
        chapter: 1,
        title: zhTitle,
        keywords: [dmProfile.archetypeZh, seasonProfile.seasonZh, '表里层次'],
        coreTakeaway: `你的底层基调是「${dmZh} · ${dmProfile.archetypeZh}」，外显第一印象与独处时的真实优先级并不相同。`,
        highlightPair: {
          strength: `顺着「${dmZh}」的天然质感，你在熟悉节奏里沉稳可靠，自带让人放心的信誉感。`,
          risk: '若长期忽略内在真实偏好去迎合外部标准，容易表面随和、内心积累无声疲惫。',
        },
        evidenceAnchors: [
          `日主：${dmZh}`,
          `范围：${pillarCountLabelZh}`,
          ...(counts ? [`五行：${elSummaryZh}`] : []),
        ],
        body: `${scopePrefix}先说结论：${dayPillarCard ? `${dayPillarCard.behavioralInsightZh}` : dmProfile.temperamentZh}\n\n${dayPillarCard ? `传统意象将你的日柱比作「${dayPillarCard.titleZh}」——${dayPillarCard.classicalImageZh}` : ''}已核验地支中见 ${rootCount} 处同类通根，明面五行数量只反映外显比重，不是简单打分。`,
        subsections: [
          {
            heading: spec.subsectionHeadingsZh[0],
            content: `明面分布为「${elSummaryZh}」；地支藏干则保留着你独处或深思时的真实优先级（${hiddenList || '以已核验地支主气与中余气为主'}）。\n\n${contrastZh ? `特别留意：${contrastZh}。` : '表里相互制衡，让你比第一眼看起来更有主见。'}`,
          },
          {
            heading: spec.subsectionHeadingsZh[1],
            content: `出生月支「${seasonBranchZh}」对应${climateCard ? `${climateCard.titleZh}：${climateCard.behavioralInsightZh}` : `${seasonProfile.seasonZh}（${seasonalRelZh}）。`}\n\n当日程长期偏离你的自然节奏时，${dmProfile.rechargeZh}`,
          },
        ],
        scenarioCard: {
          situation: '假设情境：连续几天日程排满、还要同时顾及多方期待时。',
          instinct: `先维持「${dmZh}」表面稳妥与配合，把自己的疲惫和想法往后压。`,
          betterMove: `每天提前留出 20 分钟独处切换窗口，用你的回血方式把状态拉回基准线。`,
        },
        actionableAdvice: [
          `记录耗能与回血清单：未来一周记下最提神与最消耗的两类事，顺着「${dmZh}」回血方式调整日程。`,
          contrastZh
            ? `正确看待 0 计数五行：结合「${contrastZh}」，把它理解为外显低调、内藏伏笔，不必焦虑补运。`
            : '正确看待 0 计数五行：仅代表外显比重较低，先查看地支藏干，不必误解为缺失。',
        ],
        reflectionQuestions: [
          `当外在期待与你的「${dmZh}」直觉节奏冲突时，你最先妥协的通常是哪一环？`,
        ],
      };
    }

    if (chEv.chapter === 2) {
      const tenGodsArr = extractFactArray(facts, 'tenGods')
        .map((t) => `${readStringFact(t, 'ganZhi')}（${readStringFact(t, 'tenGodZh') || readStringFact(t, 'tenGodEn')}）`)
        .filter(Boolean);
      const ch2Anchors = [`日主：${dmZh}`, `范围：${pillarCountLabelZh}`];
      if (dominantTgZh) ch2Anchors.push(`主导十神：${dominantTgZh}`);
      if (branchInterZh) ch2Anchors.push(`互动：${branchInterZh.split('（')[0]}`);

      return {
        chapter: 2,
        title: zhTitle,
        keywords: [dominantTgZh ?? '核心驱动', '压力翻转', '边界觉察'],
        coreTakeaway: `围绕「${dominantTgZh ?? '月令主气'}」，你的最大长板和高压下的坑点，其实是同一套本能的两面。`,
        highlightPair: {
          strength: dominantTgProfile.workStyleZh,
          risk: dmProfile.stressFlipZh,
        },
        evidenceAnchors: ch2Anchors,
        body: `${scopePrefix}你越擅长的能力，在赶进度或心累时越容易用力过猛。结合已核验十神（${tenGodsArr.slice(0, 3).join('、') || dmZh}）${branchInterZh ? `与「${branchInterZh}」` : ''}，这一章帮你看清优势怎么滑向内耗。\n\n认出触发点，比事后硬扛更有效：当你开始觉得“非我亲手做不可”时，就是该松手减速的信号。`,
        subsections: [
          {
            heading: spec.subsectionHeadingsZh[0],
            content: `主导十神「${dominantTgZh ?? '核心结构'}」为你带来清晰的处事优势：${dominantTgProfile.workStyleZh}\n\n${stemInterZh ? `加上原局「${stemInterZh}」，你在需要默契协作的场合更容易赢得信任。` : '这种稳定性在长周期事务里最显价值。'}`,
          },
          {
            heading: spec.subsectionHeadingsZh[1],
            content: `高压之下，「${dmZh}」容易出现惯性翻转：${dmProfile.stressFlipZh}\n\n同时「${dominantTgZh ?? '主导十神'}」的另一面也会浮现：${dominantTgProfile.blindSpotZh}${voidNoteZh ? `此外，${voidNoteZh}。` : ''}`,
          },
        ],
        scenarioCard: {
          situation: '假设情境：临时插单、时间被压缩，且合作方标准表达模糊时。',
          instinct: '为了确保不出差错，习惯默默兜底或独自扛下额外返工，结果越做越紧绷。',
          betterMove: '先停 30 秒对齐底线：“这件事先保哪一个核心标准？”把责任重新摆回桌面上。',
        },
        actionableAdvice: [
          dmProfile.experimentZh.includes('：') ? dmProfile.experimentZh : `做一次小实验：${dmProfile.experimentZh}`,
          '每周五 15 分钟复盘：分清哪些坚持来自真实价值，哪些只是压力下的惯性防御。',
        ],
        reflectionQuestions: [
          `最近一次感到疲惫时，你是否触发了「${dmZh}」的高压惯性，把本可拆分或拒绝的事独自扛了下来？`,
        ],
      };
    }

    if (chEv.chapter === 3) {
      const monthTag = monthPillarObj ? `${readStringFact(monthPillarObj, 'ganZhi')} · ${readStringFact(monthPillarObj, 'tenGodZh')}` : '';
      const ch3Anchors = [`日主：${dmZh}`];
      if (monthTag) ch3Anchors.push(`月柱：${monthTag}`);
      ch3Anchors.push(`范围：${pillarCountLabelZh}`);

      return {
        chapter: 3,
        title: zhTitle,
        keywords: [monthTgZh ?? '协作节奏', '权责清晰', '长期复利'],
        coreTakeaway: `配月柱「${monthTgZh ?? '当令主轴'}」，在权责透明、反馈清楚的环境里，你的产出最容易形成长期复利。`,
        highlightPair: {
          strength: monthTgProfile.workStyleZh,
          risk: monthTgProfile.blindSpotZh,
        },
        evidenceAnchors: ch3Anchors,
        body: `${scopePrefix}${lockedSample.sampleChapter.body}\n\n承接你购前看到的样章方向（${lockedSample.sampleChapter.hypotheticalScenarioNote}），以下把你的职场优势翻译成可直接用的协作与汇报方式。`,
        subsections: [
          {
            heading: spec.subsectionHeadingsZh[0],
            content: `月柱${monthTag ? `（${monthTag}）` : ''}决定了你在工作场域里的自然分工：${monthTgCard ? `${monthTgCard.behavioralInsightZh}` : monthTgProfile.workStyleZh}\n\n${branchInterZh ? `留意原局「${branchInterZh}」带来的切换感，主动提前对齐职责比被动补位更顺手。` : '明确阶段目标后，你的执行韧性会非常突出。'}`,
          },
          {
            heading: spec.subsectionHeadingsZh[1],
            content: `${focusLabel ? `结合你重点关注的「${focusLabel}」：` : '假设情境：'}评估跨部门统筹或新岗位时，先问清谁拍板、多久对齐一次、什么算做到位。\n\n提前把这些说清楚，能直接绕开「${monthTgZh ?? '月柱十神'}」最常见的隐性盲区。`,
          },
        ],
        scenarioCard: {
          situation: '假设情境：上级口头交代“你先帮着推进一下”，但没给明确目标和权限。',
          instinct: '凭责任心直接开干，中途不断按自己的标准补充细节，最后容易吃力不讨好。',
          betterMove: '花 10 分钟发一条确认消息：列出核心交付物、截止时间和需要对方拍板的点。',
        },
        actionableAdvice: [
          '新项目写一页纸边界：开工前明确唯一关键结果、反馈频率和配合接口人。',
          `争取可量化的主导模块：对照「${monthTgZh ?? '月柱'}」特点，减少只有责任没有决策权的纯消耗协调。`,
        ],
        reflectionQuestions: [
          `当前工作里，哪一项模糊分工最消耗你的「${dmZh} · ${monthTgZh ?? '月令'}」节奏，本周能否重新对齐？`,
        ],
      };
    }

    if (chEv.chapter === 4) {
      return {
        chapter: 4,
        title: zhTitle,
        keywords: [dominantTgZh ?? '稳健储备', '规则护栏', '理性试错'],
        coreTakeaway: `结合「${dmZh} · ${dominantTgZh ?? '财印线索'}」，先设好自动化储蓄与试错上限，比追逐短期波动更踏实。`,
        highlightPair: {
          strength: dominantTgProfile.moneyHabitZh,
          risk: '在情绪压力或外部催促下，容易要么过于保守错过机会，要么冲动为“面子/安心”多花钱。',
        },
        evidenceAnchors: [`日主：${dmZh}`, `主导十神：${dominantTgZh ?? '财印线索'}`, `范围：${pillarCountLabelZh}`],
        body: `${scopePrefix}你在花钱与资源分配上更看重“可控感”和长期踏实，而不是刺激的短期赌注。\n\n本章仅基于财星与印星线索做行为习惯观察，帮你减少反复纠结和情绪化开支（不构成投资或理财建议）。`,
        subsections: [
          {
            heading: spec.subsectionHeadingsZh[0],
            content: `从主导十神「${dominantTgZh ?? '核心结构'}」看：${dominantTgProfile.moneyHabitZh}\n\n${contrastZh ? `结合「${contrastZh}」，你在储备与试错之间往往比外界看到的更有盘算。` : '只要规则透明，你很容易守住长期现金流纪律。'}`,
          },
          {
            heading: spec.subsectionHeadingsZh[1],
            content: `假设情境：遇到需要持续投入金钱或时间的新项目时，先划出“亏了也不影响心态”的小额试用预算。\n\n再加上 72 小时冷静确认期，能帮你在「${dmZh}」高压惯性下避开仓促决策。`,
          },
        ],
        scenarioCard: {
          situation: '假设情境：看到同行都在投入某项高价课程、工具或合作机会，对方催促“名额有限”。',
          instinct: '担心错过或掉队，倾向当场决定或反复内耗到熬夜查资料。',
          betterMove: '强制启动 72 小时冷静期，并在纸上写下“最坏可承受损失”与“退出条件”。',
        },
        actionableAdvice: [
          '自动化固定储备：把每月储蓄和固定支出设为自动划转，减少日常做微小金钱决定的心力消耗。',
          '大额投入写退出线：任何重要支出或合作前，先写清止损点与复盘日期。',
        ],
        reflectionQuestions: [
          '上一次让你事后觉得冲动或过度犹豫的资源决定，当时驱动你的是事实依据还是情绪压力？',
        ],
      };
    }

    if (chEv.chapter === 5) {
      const dayPillar = facts.dayPillar as Record<string, unknown> | undefined;
      const dayBranchZh = readStringFact(dayPillar, 'branchZh') || '日支';

      return {
        chapter: 5,
        title: zhTitle,
        keywords: [`日支${dayBranchZh}`, '温和界限', '先听后解'],
        coreTakeaway: `立足「${dmZh} · 日支${dayBranchZh}」，开口前先确认“要倾听还是要方案”，能省掉一半沟通摩擦。`,
        highlightPair: {
          strength: dmProfile.relationStyleZh,
          risk: '容易把体贴藏在行动里，期待对方自己看懂；一旦界限被越过，又可能突然变冷或沉默。',
        },
        evidenceAnchors: [`日主：${dmZh}`, `日支：${dayBranchZh}`, `范围：${pillarCountLabelZh}`],
        body: `${scopePrefix}你在社交和亲密关系里重分寸、讲诚意，卸下外在角色后最需要的是松弛与被理解。\n\n本章结合日柱（${readStringFact(dayPillar, 'ganZhi') || dmZh}）讨论沟通温度、安全距离与分歧应对习惯（不预测婚期或具体伴侣身份）。`,
        subsections: [
          {
            heading: spec.subsectionHeadingsZh[0],
            content: `日支「${dayBranchZh}」折射你私下最舒适的相处氛围。${dayBranchCard ? `${dayBranchCard.titleZh}：${dayBranchCard.behavioralInsightZh}` : dmProfile.relationStyleZh}\n\n${stemInterZh ? `原局「${stemInterZh}」也说明你很看重彼此的默契和回应感。` : '清晰表达底线，比默默忍耐更容易维系长久温度。'}`,
          },
          {
            heading: spec.subsectionHeadingsZh[1],
            content: `假设情境：亲近的人倾诉烦恼时，你的第一反应往往是帮对方想办法、修问题。\n\n先多问一句“你现在想让我先陪你聊聊，还是一起想方案？”，就能立即对齐节奏。`,
          },
        ],
        scenarioCard: {
          situation: '假设情境：聚会或家庭相处时精力见底，但对方仍希望你继续配合热闹互动。',
          instinct: '怕扫兴于是硬撑，结果语气不自觉带刺或事后独自生闷气。',
          betterMove: '用平和且具体的话设界限：“我今天精力只能再待 30 分钟，之后想早点回家休息。”',
        },
        actionableAdvice: [
          '提前说出小边界：在重要互动开始前先讲清楚时间与精力上限，减少彼此猜测。',
          '用感受替代评判：分歧时多用“我现在的感受是……”开头，给双方留出缓冲空间。',
        ],
        reflectionQuestions: [
          '在最在意的一段关系里，有哪些需求你以为“对方应该懂”，其实从未清晰说过？',
        ],
      };
    }

    if (chEv.chapter === 6) {
      return {
        chapter: 6,
        title: zhTitle,
        keywords: [seasonProfile.seasonZh, '阶段取舍', '主动回血'],
        coreTakeaway: `顺应「${seasonBranchZh}月 · ${seasonProfile.seasonZh}」的自然韵律，主动区分“蓄力期”和“展开期”，别要求自己全年满速。`,
        highlightPair: {
          strength: '能耐得住沉淀和整理，一旦进入展开期，基础扎实、续航力远高于短期冲刺型节奏。',
          risk: '容易在状态走低时误以为自己落后了，越焦虑越加码，结果拖慢真正恢复速度。',
        },
        evidenceAnchors: [`日主：${dmZh}`, `月令：${seasonBranchZh}月`, `范围：${pillarCountLabelZh}`],
        body: `${scopePrefix}你的长期效率不是一条直线，而是“积蓄—推进—收敛”的自然呼吸。\n\n本章用出生月令（${seasonBranchZh}月）的自然四季意象讨论精力分配原则，不提供任何宿命时间表或未核验岁运预测。`,
        subsections: [
          {
            heading: spec.subsectionHeadingsZh[0],
            content: `你的月支「${seasonBranchZh}」对应${seasonProfile.seasonZh}：${seasonProfile.metaphorZh}\n\n${voidNoteZh ? `同时结合「${voidNoteZh}」，在对应领域更适合保持轻盈试错，不必强求一步到位。` : '把季节感放进日程里，能减少无谓的紧绷。'}`,
          },
          {
            heading: spec.subsectionHeadingsZh[1],
            content: `当你连续几周觉得提不起劲、思路变窄时，往往不是能力问题，而是到了该收敛整理的节点。\n\n回到「${dmZh}」的自然回血方式（${dmProfile.rechargeZh}），先清空冗余承诺，下一轮推进会顺得多。`,
          },
        ],
        scenarioCard: {
          situation: '假设情境：连续高强度推进一个季度后，开始出现拖延、易烦躁或效率下滑。',
          instinct: '给自己施加更大压力，硬逼自己像上个月一样满负荷运转。',
          betterMove: '主动安排两周“只做减法”的收敛窗口：暂停低价值支线，只保留核心习惯与休息。',
        },
        actionableAdvice: [
          '设定季度主旋律：每 90 天只选一个重心——要么专心蓄力打基础，要么集中对外推进。',
          '每周留白 1 小时：固定保留一段不回消息的整理时间，清理低价值承诺。',
        ],
        reflectionQuestions: [
          '回顾过去三个月，你现在更需要“集中推进一个目标”，还是“先做减法恢复精力”？',
        ],
      };
    }

    // Chapter 7 (ZH)
    return {
      chapter: 7,
      title: zhTitle,
      keywords: ['口径透明', '30天实验', '轻盈迭代'],
      coreTakeaway: `锚定确定性排盘（${evidence.rulesetVersion}），接下来 30 天先挑 1 个适合「${dmZh}」的小动作做观察验证。`,
      highlightPair: {
        strength: '排盘时间、节气交节与日主干支均可复现核验，文化比喻与客观事实边界清晰。',
        risk: '如果一次想改五件事、或者把符号当成绝对宿命，反而会增加新的心理负担。',
      },
      evidenceAnchors: [
        `规则：${evidence.rulesetVersion}`,
        `范围：${pillarCountLabelZh}`,
        `日主：${dmZh}`,
      ],
      body: `${scopePrefix}本章公开底层的天文历法口径，帮你区分“确定性事实”与“文化自省建议”。\n\n不必一口气改变所有习惯：把前六章当成一份可随时翻看的自我观察清单，先验证最戳中你当下状态的那一条。`,
      subsections: [
        {
          heading: spec.subsectionHeadingsZh[0],
          content: `你的命盘经过双轨历法核验：年月按精确交节瞬间切换，日时按当地真太阳时与 23:00 换日边界校验。\n\n${evidence.hourPillarOmitted ? '由于出生时分范围无法锁定单柱，本版严格限定于年、月、日三柱稳定事实，确保每条论述有据可查。' : '四柱信息完整稳定，明面五行、地支藏干与原局互动均已写入对应依据。'}`,
        },
        {
          heading: spec.subsectionHeadingsZh[1],
          content: `接下来 30 天只做 1 个低摩擦实验：${dmProfile.experimentZh}\n\n每周日晚花 5 分钟记下现实体感，真实的改变来自小步反馈，而不是玄学宿命。`,
        },
      ],
      scenarioCard: {
        situation: '假设情境：刚读完报告很有共鸣，想立刻把所有建议都列入下周待办。',
        instinct: '一次性立下五六个宏大目标，第三天就因为精力不够放弃。',
        betterMove: '用荧光笔只圈出 1 条最具体的微调建议，连续执行四周后再挑下一条。',
      },
      actionableAdvice: [
        '启动 30 天单点观察：从前六章只选 1 条提示作为本月唯一实验，每晚花 2 分钟记下触发与反应。',
        '每季度回看一次：把这份档案当作对照笔记本，三个月后复查哪些卡点已经变轻。',
      ],
      reflectionQuestions: [
        `最近一周里，哪些场景让你的「${dmZh}」特质感到最顺畅、有掌控感？`,
        '目前最关键的一段协作或关系里，哪一个明确边界最有助于减少猜测？',
        '当你犹豫不决时，真正缺少的是关键事实，还是无法提前获得的绝对确定性？',
      ],
    };
  }

  // === English deterministic template ===
  const dm = evidence.dayMaster?.stemEn ?? 'your Day Master';
  const dmShort = dm.split('(')[0].trim();
  const enTitle = EN_CHAPTER_TITLES[chEv.chapter] ?? normalizePaidChapterTitle(chEv.title, chEv.chapter, 'en');
  const scopePrefix = evidence.hourPillarOmitted
    ? '[Verified 3-Pillar Scope · Year, Month & Day Pillars] '
    : '';
  const elSummaryEn = formatElementCountsSummary(counts, 'en');
  const seasonBranchEn =
    readStringFact(facts, 'seasonMonthBranch') || readStringFact(facts, 'birthSeasonBranch') || 'birth month branch';
  const contrastEn = structure?.surfaceVsHiddenContrasts[0]?.labelEn ?? '';
  const branchInterEn = structure?.branchInteractions[0]?.labelEn ?? '';
  const stemInterEn = structure?.stemInteractions[0]?.labelEn ?? '';
  const voidNoteEn = structure?.voidPlacements[0]?.labelEn ?? '';
  const seasonalRelEn = structure?.seasonalRelation.labelEn ?? seasonProfile.seasonEn;
  const dominantTgEn = structure?.dominantTenGods[0]?.tenGodEn.split('(')[0].trim() ?? 'primary Ten God';

  const anchorsEn: string[] = [
    `Day Master: ${dmShort}`,
    `Scope: ${evidence.hourPillarOmitted ? '3 Pillars' : '4 Pillars'}`,
  ];
  if (counts) anchorsEn.push(`Elements: ${elSummaryEn}`);

  if (chEv.chapter === 1) {
    const hiddenList = extractFactArray(facts, 'hiddenStemsByPillar')
      .map((p) => {
        const pos = readStringFact(p, 'position');
        const hs = Array.isArray(p.hiddenStems) ? (p.hiddenStems as Array<Record<string, unknown>>) : [];
        const names = hs.map((h) => `${readStringFact(h, 'stemEn').split('(')[0].trim()} (${readStringFact(h, 'tenGodEn').split('(')[0].trim()})`).join(', ');
        return names ? `${pos} branch holds ${names}` : '';
      })
      .filter(Boolean)
      .join('; ');
    const rootCount = structure?.dayMasterRoots.length ?? 0;

    return {
      chapter: 1,
      title: enTitle,
      keywords: [dmProfile.archetypeEn, seasonProfile.seasonEn, 'Surface vs. Depth'],
      coreTakeaway: `Your baseline centers on ${dmShort} (${dmProfile.archetypeEn})—how you come across outwardly differs subtly from how you recharge privately.`,
      highlightPair: {
        strength: dmProfile.temperamentEn,
        risk: 'Adapting too long to external expectations without honoring private pacing quietly drains energy.',
      },
      evidenceAnchors: anchorsEn,
      body: `${scopePrefix}Start with the takeaway: ${dayPillarCard ? dayPillarCard.behavioralInsightEn : dmProfile.temperamentEn}\n\n${dayPillarCard ? `Classical imagery frames your Day Pillar as "${dayPillarCard.titleEn}"—${dayPillarCard.classicalImageEn} ` : ''}With ${rootCount} same-element hidden root(s), surface counts describe first impressions, not a simplistic score.`,
      subsections: [
        {
          heading: spec.subsectionHeadingsEn[0],
          content: `Visible surface characters (${elSummaryEn}) set outward impressions, while hidden stems (${hiddenList || 'in your pillar snapshot'}) carry quieter priorities.\n\n${contrastEn ? `Notably, ${contrastEn}.` : 'Together they show why your discernment runs deeper than appearances.'}`,
        },
        {
          heading: spec.subsectionHeadingsEn[1],
          content: `Born in the ${seasonBranchEn} month (${climateCard ? `${climateCard.titleEn}: ${climateCard.behavioralInsightEn}` : `${seasonProfile.seasonEn} · ${seasonalRelEn}`}).\n\n${dmProfile.rechargeEn}`,
        },
      ],
      scenarioCard: {
        situation: 'Hypothetical scenario: Back-to-back days packed with competing requests from others.',
        instinct: `Keep ${dmShort}'s steady outward composure and push private fatigue aside.`,
        betterMove: 'Block a 20-minute daily reset window aligned with your natural recharge habit.',
      },
      actionableAdvice: [
        `Log energy drains: Track two tasks this week that recharge ${dmShort} focus versus two that drain it fastest.`,
        contrastEn
          ? `Reframe 0-count elements: Remember ${contrastEn}—treat 0 surface counts as quiet presence, never a deficit.`
          : 'Reframe 0-count elements: Treat 0 surface counts as quiet outward presence rather than anything missing.',
      ],
      reflectionQuestions: [
        `When outside demands clash with your ${dmShort} pacing, which part of your routine do you drop first?`,
      ],
    };
  }

  if (chEv.chapter === 2) {
    const ch2Anchors = [`Day Master: ${dmShort}`, `Ten God: ${dominantTgEn}`];
    if (branchInterEn) ch2Anchors.push(branchInterEn);

    return {
      chapter: 2,
      title: enTitle,
      keywords: [dominantTgEn, 'Pressure Flip', 'Early Warning'],
      coreTakeaway: `With ${dominantTgEn}, your sharpest strength and your stress-triggered blind spot come from the exact same reflex.`,
      highlightPair: {
        strength: dominantTgProfile.workStyleEn,
        risk: dmProfile.stressFlipEn,
      },
      evidenceAnchors: ch2Anchors,
      body: `${scopePrefix}The qualities people rely on most in you are the same ones that tighten up under urgency.\n\nNotice when steady ownership turns into quiet overcompensating—that shift is your earliest cue to pause and reset.`,
      subsections: [
        {
          heading: spec.subsectionHeadingsEn[0],
          content: `Your primary ${dominantTgEn} axis drives dependable value: ${dominantTgProfile.workStyleEn}\n\n${stemInterEn ? `Meanwhile, ${stemInterEn} reinforces your pull toward aligned collaboration.` : 'This consistency shines brightest across longer projects.'}`,
        },
        {
          heading: spec.subsectionHeadingsEn[1],
          content: `Under sustained pressure, ${dmShort} tightens: ${dmProfile.stressFlipEn}\n\nThe flip side of ${dominantTgEn} also surfaces: ${dominantTgProfile.blindSpotEn}${voidNoteEn ? ` Note also: ${voidNoteEn}.` : ''}`,
        },
      ],
      scenarioCard: {
        situation: 'Hypothetical scenario: A rushed request lands with unclear success criteria.',
        instinct: 'Absorb the ambiguity quietly and shoulder extra rework to avoid friction.',
        betterMove: 'Pause 30 seconds and ask for the single priority metric before diving in.',
      },
      actionableAdvice: [
        dmProfile.experimentEn.includes(': ') ? dmProfile.experimentEn : `Run one small check: ${dmProfile.experimentEn}`,
        'Hold a Friday check-in: Spend 10 minutes separating true quality standards from stress-driven perfectionism.',
      ],
      reflectionQuestions: [
        `During your last exhausting week, did your ${dmShort} reflex lead you to carry someone else’s unclear expectations?`,
      ],
    };
  }

  if (chEv.chapter === 3) {
    const monthTag = monthPillarObj
      ? `${readStringFact(monthPillarObj, 'ganZhi')} · ${readStringFact(monthPillarObj, 'tenGodEn').split('(')[0].trim()}`
      : '';
    const ch3Anchors = [`Day Master: ${dmShort}`];
    if (monthTag) ch3Anchors.push(`Month: ${monthTag}`);

    return {
      chapter: 3,
      title: enTitle,
      keywords: [monthTag ? monthTag.split('·')[1]?.trim() || 'Work Cadence' : 'Work Cadence', 'Clear Scope', 'Ownership'],
      coreTakeaway: `With Month Pillar ${monthTag || 'dynamics'}, clear ownership and steady feedback unlock your strongest compounding output.`,
      highlightPair: {
        strength: monthTgProfile.workStyleEn,
        risk: monthTgProfile.blindSpotEn,
      },
      evidenceAnchors: ch3Anchors,
      body: `${scopePrefix}${lockedSample.sampleChapter.body}\n\nBuilding on your preview (${lockedSample.sampleChapter.hypotheticalScenarioNote}), here is how to turn your Month Pillar cadence into clearer role boundaries.`,
      subsections: [
        {
          heading: spec.subsectionHeadingsEn[0],
          content: `Your Month Pillar${monthTag ? ` (${monthTag})` : ''} shapes how you operate: ${monthTgCard ? monthTgCard.behavioralInsightEn : monthTgProfile.workStyleEn}\n\n${branchInterEn ? `With ${branchInterEn}, proactively aligning scope beats waiting for vague consensus.` : 'Clear targets let your follow-through shine.'}`,
        },
        {
          heading: spec.subsectionHeadingsEn[1],
          content: `${focusLabel ? `Tailored to your focus (${focusLabel}): ` : 'Hypothetical scenario: '}when weighing a new mandate, confirm decision rights, milestone cadence, and what "good enough" looks like.\n\nNaming those upfront avoids the classic ${dominantTgEn} blind spot.`,
        },
      ],
      scenarioCard: {
        situation: 'Hypothetical scenario: A stakeholder asks you to "drive this forward" without defining ownership.',
        instinct: 'Jump straight into execution and fill every gap yourself.',
        betterMove: 'Send a 3-line scope check confirming outcome, deadline, and decision owner.',
      },
      actionableAdvice: [
        'Write a one-paragraph brief: Before accepting a new mandate, name the core outcome, cadence, and key partner.',
        'Trim ownerless coordination: Say no to open-ended tasks where you carry accountability without authority.',
      ],
      reflectionQuestions: [
        `Which recurring meeting or fuzzy handoff clashes most with your ${dmShort} work rhythm this week?`,
      ],
    };
  }

  if (chEv.chapter === 4) {
    return {
      chapter: 4,
      title: enTitle,
      keywords: [dominantTgEn, 'Guardrails', 'Reversible Bets'],
      coreTakeaway: `Automated savings and trial caps suit your ${dmShort} (${dominantTgEn}) habits far better than noisy short-term bets.`,
      highlightPair: {
        strength: dominantTgProfile.moneyHabitEn,
        risk: 'Under pressure or urgency, you can swing between overly cautious hesitation and stress-driven spending.',
      },
      evidenceAnchors: [`Day Master: ${dmShort}`, `Axis: ${dominantTgEn}`],
      body: `${scopePrefix}Your money habits prioritize predictability and clean stewardship over flashy speculation.\n\nFor cultural self-reflection only (not financial advice), this chapter maps simple guardrails that reduce decision fatigue.`,
      subsections: [
        {
          heading: spec.subsectionHeadingsEn[0],
          content: `Through your ${dominantTgEn} lens: ${dominantTgProfile.moneyHabitEn}\n\n${contrastEn ? `Moreover, ${contrastEn} adds nuance between outward restraint and private ambition.` : 'Transparent rules make long-term discipline feel effortless.'}`,
        },
        {
          heading: spec.subsectionHeadingsEn[1],
          content: 'Hypothetical scenario: Before funding a new tool, course, or side project, cap the first step as a reversible trial.\n\nAdding a 72-hour cooling window protects you from urgency bias.',
        },
      ],
      scenarioCard: {
        situation: 'Hypothetical scenario: Peers rush into a pricey program claiming spots are closing fast.',
        instinct: 'Either commit impulsively out of FOMO or spiral into late-night over-analysis.',
        betterMove: 'Apply a 72-hour pause and write down your max acceptable downside and exit rule.',
      },
      actionableAdvice: [
        'Automate baseline savings: Set recurring transfers once so daily energy stays focused on meaningful work.',
        'Pre-define exit rules: Note clear stop-loss criteria before committing money or time to open-ended ventures.',
      ],
      reflectionQuestions: [
        'Think of a recent money decision you rushed or delayed—was missing data the real issue, or emotional pressure?',
      ],
    };
  }

  if (chEv.chapter === 5) {
    const dayPillar = facts.dayPillar as Record<string, unknown> | undefined;
    const dayBranchEn = (readStringFact(dayPillar, 'branchEn') || 'Day Branch').split('(')[0].trim();

    return {
      chapter: 5,
      title: enTitle,
      keywords: [dayBranchEn, 'Clear Boundaries', 'Listen First'],
      coreTakeaway: `For ${dmShort} (${dayBranchEn}), checking "listening or problem-solving?" first cuts half of your closest friction.`,
      highlightPair: {
        strength: dmProfile.relationStyleEn,
        risk: 'Expecting quiet care to speak for itself can turn unspoken frustration into sudden emotional distance.',
      },
      evidenceAnchors: [`Day Master: ${dmShort}`, `Day Branch: ${dayBranchEn}`],
      body: `${scopePrefix}Privately, you value sincerity, respect, and emotional breathing room over performative small talk.\n\nLooking at your Day Branch (${dayBranchEn}), this chapter explores healthy boundaries and friction repair without predicting partner fate.`,
      subsections: [
        {
          heading: spec.subsectionHeadingsEn[0],
          content: `Your Day Branch reflects the private tone you trust most. ${dayBranchCard ? `${dayBranchCard.titleEn}: ${dayBranchCard.behavioralInsightEn}` : dmProfile.relationStyleEn}\n\n${stemInterEn ? `Your natal ${stemInterEn} reinforces a pull toward mutual resonance.` : 'Clear words keep warmth sustainable.'}`,
        },
        {
          heading: spec.subsectionHeadingsEn[1],
          content: `Hypothetical scenario: When someone close vents frustration, your instinct may be to diagnose and fix it immediately.\n\nChecking first—"Sounding board or troubleshooting?"—keeps ${dmShort} clarity warm and welcome.`,
        },
      ],
      scenarioCard: {
        situation: 'Hypothetical scenario: Social energy runs low, yet a partner or friend expects you to stay engaged.',
        instinct: 'Push through politely until irritation leaks into tone or silence.',
        betterMove: 'Name a warm, concrete boundary: "I have about 30 minutes left in me tonight, then I need to recharge."',
      },
      actionableAdvice: [
        'State limits early: Share time and bandwidth boundaries upfront before resentment builds quietly.',
        'Lead with feelings: Swap blunt critiques for "I feel..." phrasing so directness lands as care.',
      ],
      reflectionQuestions: [
        'In your closest relationship, what need have you assumed the other person knows without stating it plainly?',
      ],
    };
  }

  if (chEv.chapter === 6) {
    return {
      chapter: 6,
      title: enTitle,
      keywords: [seasonProfile.seasonEn, 'Seasonal Pacing', 'Deliberate Reset'],
      coreTakeaway: `Aligned with ${dmShort} in ${seasonProfile.seasonEn}, alternate consolidation and expansion instead of expecting peak output weekly.`,
      highlightPair: {
        strength: 'Patient groundwork builds durable momentum once you choose to move outward.',
        risk: 'Mistaking normal recovery dips for falling behind triggers anxious overwork.',
      },
      evidenceAnchors: [`Day Master: ${dmShort}`, `Season: ${seasonProfile.seasonEn}`],
      body: `${scopePrefix}Your sustainable pace follows a natural cycle of gathering, shipping, and pruning—not a flat sprint.\n\nUsing your birth month (${seasonBranchEn}) as a nature metaphor, this chapter outlines non-fatalistic pacing principles without calendar forecasts.`,
      subsections: [
        {
          heading: spec.subsectionHeadingsEn[0],
          content: `Your ${seasonBranchEn} month mirrors ${seasonProfile.seasonEn}: ${seasonProfile.metaphorEn}\n\n${voidNoteEn ? `Keep ${voidNoteEn} in mind—light iteration beats rigid perfection.` : 'Honoring seasonality cuts unnecessary tension.'}`,
        },
        {
          heading: spec.subsectionHeadingsEn[1],
          content: `When focus narrows for several weeks straight, treat it as a signal to simplify rather than push harder.\n\nReturn to ${dmShort}'s reset: ${dmProfile.rechargeEn}`,
        },
      ],
      scenarioCard: {
        situation: 'Hypothetical scenario: After a heavy quarter, motivation dips and routine tasks drag.',
        instinct: 'Add stricter goals and try to brute-force last month’s output.',
        betterMove: 'Schedule a two-week consolidation stretch: pause low-value side tracks and restore baseline rest.',
      },
      actionableAdvice: [
        'Pick one 90-day mode: Dedicate each quarter either to Consolidation (skills & systems) or Expansion (shipping & reach).',
        'Protect weekly white space: Keep one uninterrupted hour each week to prune low-value commitments.',
      ],
      reflectionQuestions: [
        'After the last three months, do you need one focused push outward or a deliberate simplification stretch?',
      ],
    };
  }

  // Chapter 7 (EN)
  return {
    chapter: 7,
    title: enTitle,
    keywords: ['Transparent Basis', '30-Day Test', 'Small Steps'],
    coreTakeaway: `Anchored strictly to ${evidence.rulesetVersion}, pick one ${dmShort}-aligned habit to observe over 30 days.`,
    highlightPair: {
      strength: 'Every timestamp, solar-term boundary, and pillar is deterministic and independently reproducible.',
      risk: 'Trying to fix five patterns at once—or treating symbols as fixed fate—creates needless pressure.',
    },
    evidenceAnchors: [
      `Ruleset: ${evidence.rulesetVersion}`,
      `Scope: ${evidence.hourPillarOmitted ? '3 Pillars' : '4 Pillars'}`,
      `Day Master: ${dmShort}`,
    ],
    body: `${scopePrefix}This closing chapter documents your exact astronomical calculation basis so facts stay distinct from reflection.\n\nDon’t try to change everything overnight: treat Chapters 1–6 as a field guide and test just one adjustment this month.`,
    subsections: [
      {
        heading: spec.subsectionHeadingsEn[0],
        content: `Year and Month follow exact UTC solar-term transitions, while Day and Hour use True Solar Time with the 23:00 day boundary.\n\n${evidence.hourPillarOmitted ? 'Because birth minutes span multiple branches, every claim stays strictly within your three invariant pillars.' : 'All four pillars, hidden stems, and natal interactions are verified and traceable.'}`,
      },
      {
        heading: spec.subsectionHeadingsEn[1],
        content: `For the next 30 days, run one low-friction experiment tailored to ${dmShort}: ${dmProfile.experimentEn}\n\nReal clarity grows from observing patterns in daily life, never fatalism.`,
      },
    ],
    scenarioCard: {
      situation: 'Hypothetical scenario: Finishing the dossier feeling energized to overhaul every habit tomorrow.',
      instinct: 'Stack six ambitious resolutions at once and burn out by mid-week.',
      betterMove: 'Circle exactly one concrete tweak and track it lightly for four straight weeks.',
    },
    actionableAdvice: [
      'Run one 30-day test: Pick a single takeaway from Chapters 1–6 and jot down one quick note each evening.',
      'Revisit quarterly: Re-read your reflection answers in 90 days to see what genuinely shifted.',
    ],
    reflectionQuestions: [
      `Where in your week does your ${dmShort} instinct feel most energized and natural?`,
      'Which single boundary would clarify expectations in your closest collaboration right now?',
      'When you hesitate, are you waiting for truly missing data or for certainty that cannot exist upfront?',
    ],
  };
}

export async function generatePaidBlueprintChapter(params: {
  chEv: ChapterEvidence;
  evidence: InterpretationEvidence;
  lockedSample: StoredFreeProfile;
  locale: Locale;
  orderId: string;
  priorChapters?: PriorChapterSummary[];
  focusContext?: FocusContext;
}): Promise<PaidReportChapter> {
  const { chEv, evidence, lockedSample, locale, orderId, priorChapters = [], focusContext } = params;
  const key = `ch${chEv.chapter}`;
  const spec = CHAPTER_SUBSECTION_SPECS[chEv.chapter] ?? CHAPTER_SUBSECTION_SPECS[1];
  const chapterResolved = resolveLanguageModel(resolvePaidChapterTier('natal_blueprint', chEv.chapter));

  if (!chapterResolved) {
    const chapterObj = buildDeterministicPaidChapter(chEv, evidence, lockedSample, locale, focusContext);
    const check = validatePaidChapterOutput(chapterObj, evidence, { checkGrounding: true, chEv, locale });
    if (!check.valid) {
      throw new Error(`Fallback validator failed on ${key}: ${check.violations.join('; ')}`);
    }
    await recordLlmCall({
      refType: 'paid',
      refId: orderId,
      section: key,
      model: 'deterministic-template',
      promptTokens: 0,
      completionTokens: 0,
      costMicros: 0,
      status: 'fallback',
    });
    return chapterObj;
  }

  const focusPromptBlock = formatFocusContextForPrompt(focusContext, locale, evidence.hourPillarOmitted);
  const canonicalTheme =
    (locale === 'zh' ? ZH_CHAPTER_THEMES[chEv.chapter] : EN_CHAPTER_THEMES[chEv.chapter]) ?? '';
  const chapterScopeRule =
    (locale === 'zh' ? CHAPTER_SCOPE_RULES_ZH[chEv.chapter] : CHAPTER_SCOPE_RULES_EN[chEv.chapter]) ?? '';
  const sanitizedChEv = sanitizeFactsForLocale(chEv, locale);

  const systemPrompt =
    locale === 'zh'
      ? [
          '你是一位兼具传统子平八字功底与现代认知心理学视野的资深撰稿人，正在撰写《本命典》付费深度档案的单个章节。',
          '【文风比例：15% 文艺感 + 85% 清晰现代白话】保留东方意象的点睛质感（可用在开篇比喻或气质点题），但核心结论、对比卡、场景卡与建议必须直接、清爽、大白话，普通读者不查词典也能一眼看懂。',
          '【标题规范（强制）】title 必须严格采用“简单主题词：简短人话结论”的格式，禁止加“第一章”前缀，禁止四字成语猜谜。本章主题词固定为：「' + canonicalTheme + '」（例如：“' + canonicalTheme + '：……”）。结论控制在 8~18 字。',
          '【真实性与红线】严格以输入的 allowedFacts 与 knowledgeCards 为唯一事实依据，不得捏造原局不存在的干支或互动，不得与 lockedFreeProfile / lockedSampleChapter 矛盾。严禁在任何字段出现违禁命理词汇（哪怕免责声明也不提及）；若 hourPillarOmitted 为 true，所有字段绝对不要出现“时柱”“晚年”“子女宫”。中文模式下任何字段（尤其是 evidenceAnchors）禁止夹杂英文句子。',
          '【结论先行 + 短段易读】coreTakeaway 必须 25~50 字纯人话，最多出现 1 个干支/十神词；body 控制在 160~280 字，必须用 \\n\\n 分成 2~3 个短段，第一句直接抛结论（严禁“在子平命理的意象中…”“在《本命典》的视角下…”等教科书式开头）。',
          '【去黑话行动建议】actionableAdvice 严禁用命理词给动作命名（禁止“激活午火缓冲带”“用壬水打破土气”），必须写成“动作短标题：具体人话做法”，干支依据如确需提及只放句末括号里。',
          '【跨章互斥与严禁复读】严格遵守 chapterScopeRule 定义的本章职责边界，并对照 priorChapters 禁止重复前章用过的 coreTakeaway、keywords、usedScenario、usedAdvice、相同比喻或口头禅（例如“最后 5% 细节”“SOP”“琢玉”全书最多只在最贴切的那 1 章出现一次）。',
          '严格只输出一个合法 JSON 对象（不要使用 Markdown 代码块，不要传 null 或空字符串），必须包含以下全部 10 个字段：',
          `- title (字符串，6~60字): 严格格式 "${canonicalTheme}：<简短人话结论>"`,
          '- keywords (字符串数组，2~3项，每项 2~6 字): 本章核心关键词短标签',
          '- coreTakeaway (字符串，20~90字): 一句话大白话核心结论（最多 1 个干支/十神词）',
          '- highlightPair (对象): { strength: "18~75字，顺境红利", risk: "18~75字，高压坑点" }',
          '- evidenceAnchors (字符串数组，2~4条，每条 4~28 字): 简短客观中文锚点（如“日主：己土”“月柱：壬戌·正财”，禁英文长句）',
          '- body (字符串，140~340字): 2~3 个 \\n\\n 分隔的短段，结论先行',
          '- subsections (对象数组，2项，每项含 heading: 4~40字、content: 100~260字，可含 \\n\\n 短分段): 清晰子剖析',
          '- scenarioCard (对象): { situation: "典型场景（带‘假设情境：’前缀）", instinct: "本能反应（15~65字）", betterMove: "更好做法（15~80字）" }',
          '- actionableAdvice (字符串数组，2~3条，每条 16~120字): 严格格式 "动作短标题：具体人话做法"',
          '- reflectionQuestions (字符串数组，每条 8~120字；第 1~6 章 1~2 条，第 7 章 3 条)',
        ].join('\n')
      : [
          'You are a senior BaZi & Five Elements cultural analyst combining classical precision with clear modern psychology to write one chapter of "The Natal Blueprint".',
          'VOICE (15% LITERARY + 85% CRISP PLAIN ENGLISH): Keep subtle Eastern imagery as a tasteful accent, while making takeaways, contrast cards, scenario cards, and advice immediately scannable in plain everyday English.',
          `TITLE FORMAT (STRICT): title MUST follow "${canonicalTheme}: <Short plain-language conclusion>" with NO "Chapter X" prefix and NO cryptic metaphors. Keep the conclusion under 10 words.`,
          'AUTHENTICITY & GUARDRAILS: Rely strictly on allowedFacts and knowledgeCards. Never invent pillars or interactions absent from allowedFacts, and never contradict lockedFreeProfile or lockedSampleChapter. NEVER write "favorable element", "lucky element", "strong chart", "weak chart", "missing luck", "dayun", "10-year luck", "starting age", "身旺", "身弱", or "喜用神" anywhere (not even in disclaimers). If hourPillarOmitted is true, NEVER write "Hour Pillar", "late-life", "late life", or "children palace" anywhere.',
          'CONCLUSION-FIRST & SCANNABLE: Start body with the core insight directly (no textbook openings). Keep body 90-180 words split into 2-3 short paragraphs separated by \\n\\n. Keep coreTakeaway 1 crisp sentence (max 1 BaZi term). Name actionableAdvice in plain English ("Short Action Label: concrete step"), not jargon.',
          'CROSS-CHAPTER SCOPE & ANTI-REPETITION: Strictly stay inside chapterScopeRule. Check priorChapters and do NOT repeat earlier takeaways, keywords, usedScenario, usedAdvice, or overused metaphors.',
          'Return strictly one valid JSON object (no markdown fences, no null values, no empty strings) containing ALL 10 required keys:',
          `- title (string, 8-80 chars): strictly "${canonicalTheme}: <Short conclusion>"`,
          '- keywords (array of 2-3 short strings, 2-24 chars each)',
          '- coreTakeaway (string, 15-160 chars): one plain-English takeaway sentence',
          '- highlightPair (object): { strength: "15-180 chars", risk: "15-180 chars" }',
          '- evidenceAnchors (array of 2-4 crisp strings, 4-48 chars each): exact facts from allowedFacts',
          '- body (string, 80-900 chars): 2-3 short paragraphs separated by \\n\\n',
          '- subsections (array of 2 objects, each { heading: 4-50 chars, content: 60-480 chars })',
          '- scenarioCard (object): { situation: "Hypothetical scenario: ...", instinct: "15-180 chars", betterMove: "15-200 chars" }',
          '- actionableAdvice (array of 2-3 strings, 16-200 chars each): strictly "Short Action Label: concrete step"',
          '- reflectionQuestions (array of strings, 8-180 chars each: 1-2 for Chapters 1-6, 3 for Chapter 7)',
        ].join('\n');

  let activeChapterResolved = chapterResolved;
  let lastChapterErr: unknown = null;
  let previousViolations: string[] = [];

  for (let chapterTry = 1; chapterTry <= 2; chapterTry++) {
    const model = activeChapterResolved.model;
    const modelId = activeChapterResolved.modelId;
    let loggedThisAttempt = false;
    try {
      const promptPayload: Record<string, unknown> = {
        language: locale === 'zh' ? 'Simplified Chinese (简体中文)' : 'English',
        chapter: sanitizedChEv,
        canonicalTitleTheme: canonicalTheme,
        chapterScopeRule,
        recommendedSubsectionHeadings:
          locale === 'zh' ? spec.subsectionHeadingsZh : spec.subsectionHeadingsEn,
        lockedFreeProfile: lockedSample.profileContent,
        lockedSampleChapter: lockedSample.sampleChapter,
        hourPillarOmitted: evidence.hourPillarOmitted,
        ...(priorChapters.length > 0 ? { priorChapters } : {}),
        ...(focusPromptBlock ? { userFocusContext: focusPromptBlock } : {}),
      };
      if (previousViolations.length > 0) {
        promptPayload.correctionRequired = {
          instruction:
            'Your previous output failed verification. Fix ALL of the following issues strictly. CRITICAL: Never write disclaimers mentioning banned concepts—omit them completely. In Chinese mode, NEVER include English phrases in evidenceAnchors. Always cite the Day Master stem/name explicitly in body and evidenceAnchors:',
          violations: previousViolations,
        };
      }

      const res = await generateText({
        model,
        maxOutputTokens: 6144,
        temperature: chapterTry === 1 ? 0.45 : 0.2,
        output: Output.object({ schema: PaidChapterOutputSchema }),
        system: systemPrompt,
        prompt: JSON.stringify(promptPayload),
      });
      const usage = res.usage;
      const promptTokens = usage?.inputTokens ?? 0;
      const completionTokens = usage?.outputTokens ?? 0;
      const costMicros = Math.round(promptTokens * 0.15 + completionTokens * 0.6);

      if (!res.output) {
        loggedThisAttempt = true;
        await recordLlmCall({
          refType: 'paid',
          refId: orderId,
          section: key,
          model: modelId,
          promptTokens,
          completionTokens,
          costMicros,
          status: 'error',
        });
        previousViolations = ['Empty LLM output; return all 10 required JSON fields cleanly.'];
        throw new Error(`Empty LLM output on ${key}`);
      }

      const keywords = cleanStringList(res.output.keywords)?.slice(0, 4);
      const coreTakeaway = res.output.coreTakeaway?.trim() || undefined;
      const highlightPair = cleanHighlightPair(res.output.highlightPair);
      const scenarioCard = cleanScenarioCard(res.output.scenarioCard);
      const evidenceAnchors = cleanStringList(res.output.evidenceAnchors);
      const subsections = cleanSubsections(res.output.subsections);
      const actionableAdvice = cleanStringList(res.output.actionableAdvice);
      const reflectionQuestions = cleanStringList(res.output.reflectionQuestions);

      const candidate: PaidReportChapter = {
        chapter: chEv.chapter,
        title: normalizePaidChapterTitle(res.output.title, chEv.chapter, locale),
        ...(keywords ? { keywords } : {}),
        ...(coreTakeaway ? { coreTakeaway } : {}),
        ...(highlightPair ? { highlightPair } : {}),
        ...(evidenceAnchors ? { evidenceAnchors } : {}),
        body: res.output.body.trim(),
        ...(subsections ? { subsections } : {}),
        ...(scenarioCard ? { scenarioCard } : {}),
        ...(actionableAdvice ? { actionableAdvice } : {}),
        ...(reflectionQuestions ? { reflectionQuestions } : {}),
      };
      const check = validatePaidChapterOutput(candidate, evidence, {
        checkGrounding: true,
        chEv,
        locale,
      });
      const structCheck = validateV2PaidChapterStructure(candidate);
      const v21Check = validateV21PaidChapterStructure(candidate);
      if (!check.valid || !structCheck.valid || !v21Check.valid) {
        const missingFields = [
          ...(!structCheck.valid ? structCheck.missing : []),
          ...(!v21Check.valid ? v21Check.missing : []),
        ];
        const reasons = [
          ...(!check.valid ? check.violations : []),
          ...(missingFields.length > 0
            ? [`Missing required v2.1 fields: ${missingFields.join(', ')}`]
            : []),
        ];
        previousViolations = reasons;
        loggedThisAttempt = true;
        await recordLlmCall({
          refType: 'paid',
          refId: orderId,
          section: key,
          model: modelId,
          promptTokens,
          completionTokens,
          costMicros,
          status: 'val_failed',
        });
        throw new Error(`Validator failed on ${key}: ${reasons.join('; ')}`);
      }
      await recordLlmCall({
        refType: 'paid',
        refId: orderId,
        section: key,
        model: modelId,
        promptTokens,
        completionTokens,
        costMicros,
        status: 'ok',
      });
      return candidate;
    } catch (attemptErr) {
      lastChapterErr = attemptErr;
      if (!loggedThisAttempt) {
        const errText = attemptErr instanceof Error ? attemptErr.message : String(attemptErr);
        previousViolations = [
          `Schema or generation error: ${errText.slice(0, 300)}. Return all 10 required JSON fields matching the exact schema constraints.`,
        ];
        await recordLlmCall({
          refType: 'paid',
          refId: orderId,
          section: key,
          model: modelId,
          promptTokens: 0,
          completionTokens: 0,
          costMicros: 0,
          status: 'error',
        }).catch(() => {});
      }
      if (process.env.NODE_ENV !== 'test') {
        const reason = attemptErr instanceof Error ? attemptErr.message : String(attemptErr);
        console.warn(`[paid-report-gen] ${key} attempt ${chapterTry}/2 failed (${modelId}): ${reason}`);
      }
      if (chapterTry === 1 && isRetryableUpstreamModelError(attemptErr)) {
        const fallbackModel = resolveFallbackLanguageModel(modelId);
        if (fallbackModel) {
          activeChapterResolved = fallbackModel;
          if (process.env.NODE_ENV !== 'test') {
            console.warn(
              `[paid-report-gen] ${key} switching to fallback model ${fallbackModel.modelId} for attempt 2`,
            );
          }
        }
      }
    }
  }
  throw lastChapterErr;
}

export interface WorkerRunHooks {
  ttlMs?: number;
  maxRetries?: number;
  forceFailChapter?: number;
  onBeforeWriteChapter?: (chapter: number, epoch: number) => Promise<void>;
  skipEmailDelivery?: boolean;
}

export async function runReportJobWorker(
  jobId: string,
  hooks: WorkerRunHooks = {},
): Promise<{ status: 'completed' | 'retryable' | 'terminal' | 'skipped'; epoch?: number }> {
  const workerId = `worker_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  const claimed = await claimReportJobLease(jobId, workerId, hooks.ttlMs ?? 120_000);
  if (!claimed.claimed) {
    return { status: 'skipped' };
  }

  const { job, order } = claimed;
  const epoch = job.leaseEpoch;
  const storedChart = await getBaziChartById(order.chartId);
  const lockedSample = await getFreeProfileById(order.freeProfileId);

  if (!storedChart || !lockedSample || !storedChart.evidenceSnapshot?.chapters?.length) {
    await failReportJobAttempt(
      job.id,
      epoch,
      'Missing chart, locked free profile snapshot, or verifiable chapter evidence.',
      hooks.maxRetries ?? 3,
    );
    return { status: 'terminal', epoch };
  }

  const locale = localeFromPromptVersion(lockedSample.promptVersion);
  const productType = getOrderProductType(order);
  const focusContext = getOrderFocusContext(order);

  // === Branch A: P1 Timing Almanac (岁时历 / The Timing Almanac — 5 Chapters + Rolling 12 Months) ===
  if (productType === 'timing_almanac') {
    const timingEv = buildTimingInterpretationEvidence(storedChart.chartSnapshot, order.createdAt);
    if (!timingEv.almanac || !timingEv.chapters.length) {
      await failReportJobAttempt(
        job.id,
        epoch,
        'Unable to build deterministic Timing Almanac evidence for this chart.',
        hooks.maxRetries ?? 3,
      );
      return { status: 'terminal', epoch };
    }

    const completedTiming: PaidReportChapter[] = [];
    for (const chEv of timingEv.chapters) {
      const key = `ch${chEv.chapter}`;
      const existing = job.sectionCheckpoints[key];
      if (existing) {
        completedTiming.push(existing);
        continue;
      }

      const freshOrder = await getOrderById(order.id);
      if (!freshOrder || freshOrder.deletedAt || freshOrder.entitlementStatus !== 'active') {
        return { status: 'skipped', epoch };
      }

      await renewReportJobLease(job.id, epoch, hooks.ttlMs ?? 120_000);

      try {
        if (hooks.forceFailChapter === chEv.chapter) {
          throw new Error(`Injected failure at timing chapter ${chEv.chapter}`);
        }
        const chapterObj = await generateTimingAlmanacChapter({
          chEv,
          evidence: timingEv,
          lockedSample,
          locale,
          orderId: order.id,
          priorChapters: summarizePriorChapters(completedTiming),
          focusContext,
        });
        if (hooks.onBeforeWriteChapter) {
          await hooks.onBeforeWriteChapter(chEv.chapter, epoch);
        }
        const saved = await saveReportChapterCheckpoint(job.id, epoch, key, chapterObj);
        if (!saved) {
          return { status: 'skipped', epoch };
        }
        completedTiming.push(chapterObj);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Timing chapter generation failed';
        const outcome = await failReportJobAttempt(job.id, epoch, msg, hooks.maxRetries ?? 3);
        return {
          status: outcome === 'terminal' ? 'terminal' : outcome === 'retryable' ? 'retryable' : 'skipped',
          epoch,
        };
      }
    }

    const curYr = timingEv.almanac.currentYear;
    const nxtYr = timingEv.almanac.nextYear;
    const almanacHeadline =
      locale === 'zh'
        ? nxtYr
          ? `岁时历 · ${curYr.solarYear} ${curYr.ganZhi} → ${nxtYr.solarYear} ${nxtYr.ganZhi} 滚动十二月指南`
          : `岁时历 · ${curYr.solarYear} ${curYr.ganZhi} 流年与十二节气流月指南`
        : nxtYr
          ? `The Timing Almanac · ${curYr.solarYear}–${nxtYr.solarYear} Rolling 12-Month Guide`
          : `The Timing Almanac · ${curYr.solarYear} Annual & 12-Month Solar-Term Guide`;

    const finalTimingReport: PaidReportContent = {
      headline: almanacHeadline,
      lockedFreeProfileId: lockedSample.id,
      rulesetVersion: timingEv.rulesetVersion,
      hourPillarOmitted: timingEv.hourPillarOmitted,
      productType: 'timing_almanac',
      templateVersion: TIMING_REPORT_TEMPLATE_VERSION,
      almanacSnapshot: timingEv.almanac,
      chapters: completedTiming.sort((a, b) => a.chapter - b.chapter),
    };

    const finalized = await completeReportJob(job.id, epoch, finalTimingReport);
    if (!finalized) return { status: 'skipped', epoch };

    if (!hooks.skipEmailDelivery) {
      const latestJob = await getReportJobById(job.id);
      if (latestJob?.status === 'ready') {
        const { findSweepableJobsAndEmails } = await import('./store-commercial');
        const { emailIds } = await findSweepableJobsAndEmails();
        for (const eid of emailIds) {
          await deliverClaimedReportEmail(eid);
        }
      }
    }
    return { status: 'completed', epoch };
  }

  // === Branch B: P0 Natal Blueprint (本命典 / The Natal Blueprint — 7 Chapters) ===
  const rawEvidence = storedChart.evidenceSnapshot;
  const evidence =
    (!rawEvidence.knowledgeCards?.length || !rawEvidence.natalStructure) &&
    storedChart.chartSnapshot?.sellability !== 'PREVIEW_ONLY_BLOCKED' &&
    storedChart.chartSnapshot?.pillars?.day
      ? buildInterpretationEvidence(storedChart.chartSnapshot)
      : rawEvidence;

  const completedChapters: PaidReportChapter[] = [];

  for (const chEv of evidence.chapters) {
    const key = `ch${chEv.chapter}`;
    const existing = job.sectionCheckpoints[key];
    if (existing) {
      completedChapters.push(existing);
      continue;
    }

    // Re-check entitlement before each chapter
    const freshOrder = await getOrderById(order.id);
    if (!freshOrder || freshOrder.deletedAt || freshOrder.entitlementStatus !== 'active') {
      return { status: 'skipped', epoch };
    }

    await renewReportJobLease(job.id, epoch, hooks.ttlMs ?? 120_000);

    try {
      if (hooks.forceFailChapter === chEv.chapter) {
        throw new Error(`Injected failure at chapter ${chEv.chapter}`);
      }

      const chapterObj = await generatePaidBlueprintChapter({
        chEv,
        evidence,
        lockedSample,
        locale,
        orderId: order.id,
        priorChapters: summarizePriorChapters(completedChapters),
        focusContext,
      });

      if (hooks.onBeforeWriteChapter) {
        await hooks.onBeforeWriteChapter(chEv.chapter, epoch);
      }

      const saved = await saveReportChapterCheckpoint(job.id, epoch, key, chapterObj);
      if (!saved) {
        return { status: 'skipped', epoch };
      }
      completedChapters.push(chapterObj);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Chapter generation failed';
      const outcome = await failReportJobAttempt(job.id, epoch, msg, hooks.maxRetries ?? 3);
      return { status: outcome === 'terminal' ? 'terminal' : outcome === 'retryable' ? 'retryable' : 'skipped', epoch };
    }
  }

  const finalReport: PaidReportContent = {
    headline: lockedSample.profileContent.headline,
    lockedFreeProfileId: lockedSample.id,
    rulesetVersion: evidence.rulesetVersion,
    hourPillarOmitted: evidence.hourPillarOmitted,
    productType: 'natal_blueprint',
    templateVersion: PAID_REPORT_TEMPLATE_VERSION,
    chapters: completedChapters.sort((a, b) => a.chapter - b.chapter),
  };

  const finalized = await completeReportJob(job.id, epoch, finalReport);
  if (!finalized) return { status: 'skipped', epoch };

  if (!hooks.skipEmailDelivery) {
    const latestJob = await getReportJobById(job.id);
    if (latestJob?.status === 'ready') {
      const { findSweepableJobsAndEmails } = await import('./store-commercial');
      const { emailIds } = await findSweepableJobsAndEmails();
      for (const eid of emailIds) {
        await deliverClaimedReportEmail(eid);
      }
    }
  }

  return { status: 'completed', epoch };
}
