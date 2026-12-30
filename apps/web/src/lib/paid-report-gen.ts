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
  type PaidChapterSubsection,
  type PaidReportChapter,
  type PaidReportContent,
} from './store-commercial';
import {
  generateTimingAlmanacChapter,
  TIMING_REPORT_TEMPLATE_VERSION,
  type PriorChapterSummary,
} from './timing-report-gen';

export const PAID_REPORT_TEMPLATE_VERSION = 'paid-v2.0.0';

const PaidChapterSubsectionSchema = z.object({
  heading: z.string().min(2).max(120),
  content: z.string().min(20).max(2000),
});

/**
 * All 7 fields are strictly required (no .optional() / .nullish()) so providers with
 * `strictJsonSchema: true` (Google Gemini OpenAI endpoint, OpenAI) accept the schema
 * and DeepSeek `json_object` mode populates the full v2 chapter structure.
 */
export const PaidChapterOutputSchema = z.object({
  title: z.string().min(4).max(160),
  coreTakeaway: z.string().min(8).max(360),
  evidenceAnchors: z.array(z.string().min(2).max(160)).min(1).max(6),
  body: z.string().min(40).max(4000),
  subsections: z.array(PaidChapterSubsectionSchema).min(1).max(5),
  actionableAdvice: z.array(z.string().min(6).max(360)).min(1).max(5),
  reflectionQuestions: z.array(z.string().min(4).max(320)).min(1).max(6),
});

function collectChapterValidationText(chapter: PaidReportChapter): string {
  const parts: string[] = [chapter.title];
  if (chapter.coreTakeaway) parts.push(chapter.coreTakeaway);
  if (chapter.evidenceAnchors?.length) parts.push(...chapter.evidenceAnchors);
  parts.push(chapter.body);
  if (chapter.subsections?.length) {
    for (const sub of chapter.subsections) {
      parts.push(sub.heading, sub.content);
    }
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
      usedAdvice: (c.actionableAdvice ?? []).slice(0, 2),
    }));
}

export function validatePaidChapterOutput(
  chapter: PaidReportChapter,
  evidence: InterpretationEvidence,
  options?: { checkGrounding?: boolean; chEv?: ChapterEvidence },
): { valid: true } | { valid: false; violations: string[] } {
  const text = collectChapterValidationText(chapter);
  const violations = findForbiddenViolations(
    text,
    PAID_ONLY_FORBIDDEN_PATTERNS,
    evidence.hourPillarOmitted,
  );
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

const ZH_CHAPTER_TITLES: Record<number, string> = {
  1: '第一章 核心性格底色与五行结构',
  2: '第二章 天赋优势与结构盲区',
  3: '第三章 事业发展与工作环境节律',
  4: '第四章 财务习惯与金钱决策倾向',
  5: '第五章 人际互动与沟通方式',
  6: '第六章 结构性人生节律（非宿命论）',
  7: '第七章 务实反思与可落地行动建议',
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
        coreTakeaway: `你的底层基调围绕「${dmZh} · ${dmProfile.archetypeZh}」展开，${seasonalRelZh}，与购前画像「${lockedSample.profileContent.headline}」同源一致。`,
        evidenceAnchors: anchorsZh,
        body: `${scopePrefix}立足「${dmZh}」（${dmProfile.archetypeZh}）核心结构：${dayPillarCard ? `你的日柱为「${dayPillarCard.titleZh}」——${dayPillarCard.classicalImageZh}${dayPillarCard.behavioralInsightZh}` : dmProfile.temperamentZh}已核验地支中见 ${rootCount} 处同类通根，明面干支数量反映外显气质的比重与第一印象，而非机械的强弱评分。`,
        subsections: [
          {
            heading: spec.subsectionHeadingsZh[0],
            content: `明面分布为「${elSummaryZh}」；地支藏干则保留着你独处或深思时的深层优先级（${hiddenList || '以已核验地支主气与中余气为主'}）。${contrastZh ? `特别值得留意：${contrastZh}。` : '表里之间相互制衡，构成你外显与内在的立体层次。'}`,
          },
          {
            heading: spec.subsectionHeadingsZh[1],
            content: `出生月支「${seasonBranchZh}」对应${climateCard ? `${climateCard.titleZh}：${climateCard.classicalImageZh}${climateCard.behavioralInsightZh}` : `${seasonProfile.seasonZh}（${seasonalRelZh}）。`}当外部日程长期偏离你的自然节奏时，${dmProfile.rechargeZh}`,
          },
        ],
        actionableAdvice: [
          `记录未来一周中让你精力最集中与最易耗竭的两类任务，顺着「${dmZh}」的回血方式（${dmProfile.rechargeZh}）做日程微调。`,
          contrastZh
            ? `结合「${contrastZh}」，将明面 0 计数理解为“外显低调、内藏伏笔”，切勿误解为缺运或购买改运物品。`
            : '若某一五行在明面计数中为 0，请将其理解为“外显比重较低”，留意它是否藏在地支藏干中，切勿误解为缺运。',
        ],
        reflectionQuestions: [
          `当外在期待与你的「${dmZh}」直觉节奏发生冲突时，你最先妥协的通常是哪一环？`,
        ],
      };
    }

    if (chEv.chapter === 2) {
      const tenGodsArr = extractFactArray(facts, 'tenGods')
        .map((t) => `${readStringFact(t, 'ganZhi')}（${readStringFact(t, 'tenGodZh') || readStringFact(t, 'tenGodEn')}）`)
        .filter(Boolean);
      if (tenGodsArr.length > 0) anchorsZh.push(`十神线索：${tenGodsArr.slice(0, 3).join(' · ')}`);
      if (branchInterZh) anchorsZh.push(`原局互动：${branchInterZh.split('（')[0]}`);

      return {
        chapter: 2,
        title: zhTitle,
        coreTakeaway: `围绕「${dmZh}」与主导十神「${dominantTgZh ?? '月令主气'}」，你的天赋优势与高压盲区本质上是同一套反应机制的两面镜像。`,
        evidenceAnchors: anchorsZh,
        body: `${scopePrefix}结合已核验柱位的十神分布（${tenGodsArr.join('、') || '日主与月令对话'}），${branchInterZh ? `以及原局「${branchInterZh}」的结构张力，` : ''}本节拆解“同一个优势在压力升高时如何滑向过度代偿”。`,
        subsections: [
          {
            heading: spec.subsectionHeadingsZh[0],
            content: `主导十神「${dominantTgZh ?? '核心结构'}」与「${dmZh}」叠加，赋予你清晰的行为长板：${dominantTgProfile.workStyleZh}${stemInterZh ? `同时原局存在「${stemInterZh}」，进一步强化了你在相关场景下的协作牵引力。` : ''}`,
          },
          {
            heading: spec.subsectionHeadingsZh[1],
            content: `高压之下，「${dmZh}」容易触发惯性翻转：${dmProfile.stressFlipZh}同时「${dominantTgZh ?? '主导十神'}」的另一面也会浮现：${dominantTgProfile.blindSpotZh}${voidNoteZh ? `此外，${voidNoteZh}。` : ''}`,
          },
        ],
        actionableAdvice: [
          dmProfile.experimentZh,
          '每周安排一次 15 分钟复盘：区分哪些坚持基于真实标准，哪些只是压力下的惯性防御。',
        ],
        reflectionQuestions: [
          `最近一次感到疲惫时，你是否触发了「${dmZh}」的高压惯性，把本可拆分或拒绝的负担独自扛了下来？`,
        ],
      };
    }

    if (chEv.chapter === 3) {
      const monthTag = monthPillarObj ? `${readStringFact(monthPillarObj, 'ganZhi')} · ${readStringFact(monthPillarObj, 'tenGodZh')}` : '';
      if (monthTag) anchorsZh.push(`月柱焦点：${monthTag}`);

      return {
        chapter: 3,
        title: zhTitle,
        coreTakeaway: `${dmZh} 配月柱「${monthTag || '当令主轴'}」，在契合自身分工节奏的土壤中最易释放长期复利。`,
        evidenceAnchors: anchorsZh,
        body: `${scopePrefix}${lockedSample.sampleChapter.body} 承接你购前看到的免费样章方向（${lockedSample.sampleChapter.hypotheticalScenarioNote}），以下从月柱十神与协作边界进一步展开。`,
        subsections: [
          {
            heading: spec.subsectionHeadingsZh[0],
            content: `月柱${monthTag ? `（${monthTag}）` : ''}揭示了你在工作场域里的自然分工偏好：${monthTgCard ? `${monthTgCard.classicalImageZh}${monthTgCard.behavioralInsightZh}` : monthTgProfile.workStyleZh}${branchInterZh ? `留意原局「${branchInterZh}」带来的动态切换需求，定期主动校准职责边界比被动等待安排更顺手。` : ''}`,
          },
          {
            heading: spec.subsectionHeadingsZh[1],
            content: `${focusLabel ? `结合你重点关注的「${focusLabel}」：` : '假设情境：'}若你正评估跨部门统筹或新岗位机会，试着把模糊的“期待你多担待”拆解为可验证的里程碑与资源授权范围，并提前防范「${monthTgZh ?? '月柱十神'}」的职场盲区：${monthTgProfile.blindSpotZh}`,
          },
        ],
        actionableAdvice: [
          '在接手新项目前，用一页纸写清三件事：唯一关键结果、反馈周期、需要他人配合的接口人。',
          `对照月柱「${monthTgZh ?? '主轴'}」特质，主动为自己争取可量化的主导模块，减少无决策权的纯消耗协调。`,
        ],
        reflectionQuestions: [
          `当前工作环境里，哪一项日常流程最不符合你「${dmZh} · ${monthTgZh ?? '月令'}」的自然节奏，能否简化？`,
        ],
      };
    }

    if (chEv.chapter === 4) {
      return {
        chapter: 4,
        title: zhTitle,
        coreTakeaway: `结合「${dmZh}」与「${dominantTgZh ?? '财印结构'}」的资源态度，建立规则型财务护栏远胜于情绪化追逐短期波动。`,
        evidenceAnchors: anchorsZh,
        body: `${scopePrefix}基于已核验柱位中的财星与印星意象，本章节探讨你在安全感、资源储备与机会试错之间的天然偏好（仅供自我行为观察参考，不构成任何投资或理财建议）。`,
        subsections: [
          {
            heading: spec.subsectionHeadingsZh[0],
            content: `从主导十神「${dominantTgZh ?? '核心结构'}」的资源视角看：${dominantTgProfile.moneyHabitZh}${contrastZh ? `结合「${contrastZh}」，你对资源储备或机会试错的态度往往比外界看到的更有层次。` : ''}`,
          },
          {
            heading: spec.subsectionHeadingsZh[1],
            content: `假设情境：面对一项需要持续投入时间或金钱的新尝试时，建议先设立“固定比例试用预算”与“72 小时冷静确认期”，避免在「${dmZh}」高压惯性或外部焦虑渲染下匆忙做大额承诺。`,
          },
        ],
        actionableAdvice: [
          '把每月固定储蓄与必要开支自动化，减少日常反复做微小金钱决策消耗心力。',
          '在重大消费或合作投入前，写下“最坏可承受后果”与“退出止损条件”。',
        ],
        reflectionQuestions: [
          '上一次让你事后觉得冲动或过于犹豫的资源决定，当时驱动你的是事实依据还是情绪压力？',
        ],
      };
    }

    if (chEv.chapter === 5) {
      const dayPillar = facts.dayPillar as Record<string, unknown> | undefined;
      const dayBranchZh = readStringFact(dayPillar, 'branchZh') || '日支';
      anchorsZh.push(`日支互动底色：${dayBranchZh}`);

      return {
        chapter: 5,
        title: zhTitle,
        coreTakeaway: `立足「${dmZh}」与日支「${dayBranchZh}」的相处底色，把「先确认需求再给方案」作为关键沟通开关能显著降低摩擦。`,
        evidenceAnchors: anchorsZh,
        body: `${scopePrefix}结合日柱（${readStringFact(dayPillar, 'ganZhi') || dmZh}）与整体十神表达，本章检视你在亲密关系、密友与团队合作中的沟通温度、安全距离及冲突应对习惯（不预测婚期或具体伴侣身份）。`,
        subsections: [
          {
            heading: spec.subsectionHeadingsZh[0],
            content: `日支「${dayBranchZh}」折射你在卸下社会角色后最舒适的相处氛围。${dayBranchCard ? `${dayBranchCard.titleZh}：${dayBranchCard.classicalImageZh}${dayBranchCard.behavioralInsightZh}` : `结合「${dmZh}」的关系习惯：${dmProfile.relationStyleZh}`}${stemInterZh ? `原局「${stemInterZh}」也提示你在重要关系中更看重默契与相互呼应。` : ''}`,
          },
          {
            heading: spec.subsectionHeadingsZh[1],
            content: `假设情境：当身边亲近的人倾诉困扰时，试着先确认一句“你现在希望我先倾听，还是想一起想办法？”，往往能立即缓解「${dmZh}」与对方表达节奏不同步带来的错位。`,
          },
        ],
        actionableAdvice: [
          '在重要对话开始前先说出自己的情绪底线或时间边界，减少对方猜测你的真实立场。',
          '练习用“我现在的感受是……”替代单向评判，保留彼此调整的缓冲空间。',
        ],
        reflectionQuestions: [
          '在最在意的一段关系里，有哪些话你以为“对方应该懂”，却其实从未清晰表达过？',
        ],
      };
    }

    if (chEv.chapter === 6) {
      return {
        chapter: 6,
        title: zhTitle,
        coreTakeaway: `顺应「${seasonBranchZh}月 · ${seasonProfile.seasonZh}」的自然韵律，把重心放在当下可掌控的积蓄与展开切换，而非寻找宿命时间表。`,
        evidenceAnchors: anchorsZh,
        body: `${scopePrefix}严格立足已核验的出生月令（${seasonBranchZh}月）与柱位结构，本章采用传统自然四季意象来讨论个人的积蓄期、推进期与收敛期切换原则（不包含任何特定年份或未核验岁运推演）。`,
        subsections: [
          {
            heading: spec.subsectionHeadingsZh[0],
            content: `你的月支「${seasonBranchZh}」对应${seasonProfile.seasonZh}：${seasonProfile.metaphorZh}${voidNoteZh ? `同时结合「${voidNoteZh}」，在对应领域更适合以开放心态迭代，而不必执着于一步到位的完美蓝图。` : ''}`,
          },
          {
            heading: spec.subsectionHeadingsZh[1],
            content: `将「沉淀」视为蓄能而非停滞，将「推进」建立在前期整理之上。当你发现连续数周效率走低时，往往意味着需要回到「${dmZh}」的自然回血方式（${dmProfile.rechargeZh}）完成阶段切换。`,
          },
        ],
        actionableAdvice: [
          '按季度为自己设定“聚焦主题”：明确本阶段是优先打磨基础技能，还是集中对外交付与扩展连接。',
          '每周保留一段不被消息打断的“留白整理时间”，用来校准方向与清理低价值承诺。',
        ],
        reflectionQuestions: [
          '回顾过去三个月，你当前更需要“向外推进一个具体目标”，还是“向内收敛并砍掉冗余消耗”？',
        ],
      };
    }

    // Chapter 7 (ZH)
    return {
      chapter: 7,
      title: zhTitle,
      coreTakeaway: `所有解读均锚定同一份确定性天文排盘快照（${evidence.rulesetVersion}），把「${dmZh}」文化启发转化为可检验的 30 天日常行动。`,
      evidenceAnchors: [
        `规则版本：${evidence.rulesetVersion}`,
        `核验范围：${pillarCountLabelZh}`,
        `日主：${dmZh}`,
      ],
      body: `${scopePrefix}计算透明度说明：本次采用规则版本 ${evidence.rulesetVersion}。全篇解读均直接锚定你的确定性命盘快照（${pillarCountLabelZh}），并严格与你购前锁定的免费画像保持一致，不包含未经独立校验的流年或岁运预测。`,
      subsections: [
        {
          heading: spec.subsectionHeadingsZh[0],
          content: `你的命盘经过双轨历法核验（年月按绝对交节瞬间切换，日时按当地真太阳时与 23:00 换日边界校验）。${evidence.hourPillarOmitted ? '由于精确出生时分暂未覆盖完整单柱范围，本版报告严格限定于年、月、日三柱稳定事实，确保每条论述均有客观依据。' : '四柱信息完整稳定，明面八字、地支藏干与原局干支互动均已纳入对应章节的结构化依据。'}`,
        },
        {
          heading: spec.subsectionHeadingsZh[1],
          content: `建议在接下来 30 天里只挑 1 个微小实验开始：${dmProfile.experimentZh}每周日晚花 10 分钟记录实际体感与结果反馈，真正的改变来自现实观察与微小校准。`,
        },
      ],
      actionableAdvice: [
        '从第 1~6 章中圈出最击中你当下状态的一条盲区提示，设为未来四周的唯一重点观察项。',
        '保留这份报告作为季度复盘对照手册，每三个月重读一次标注过的问题。',
      ],
      reflectionQuestions: [
        `回顾最近一周，哪些场景让你的「${dmZh}」特质感到最顺畅、有掌控感，又有哪些琐事正在消耗你的注意力？`,
        '在目前最关键的一段协作或关系里，哪一个明确边界最有助于减少无谓猜测？',
        '当你犹豫不决时，你真正缺少的是关键事实信息，还是在等待本就无法提前获得的绝对确定性？',
      ],
    };
  }

  // === English deterministic template ===
  const dm = evidence.dayMaster?.stemEn ?? 'your Day Master';
  const dmShort = dm.split('(')[0].trim();
  const scopePrefix = evidence.hourPillarOmitted
    ? '[Verified 3-Pillar Scope · Year, Month & Day Pillars] '
    : '';
  const elSummaryEn = formatElementCountsSummary(counts, 'en');
  const seasonBranchEn =
    readStringFact(facts, 'seasonMonthBranch') || readStringFact(facts, 'birthSeasonBranch') || 'your birth month branch';
  const contrastEn = structure?.surfaceVsHiddenContrasts[0]?.labelEn ?? '';
  const branchInterEn = structure?.branchInteractions[0]?.labelEn ?? '';
  const stemInterEn = structure?.stemInteractions[0]?.labelEn ?? '';
  const voidNoteEn = structure?.voidPlacements[0]?.labelEn ?? '';
  const seasonalRelEn = structure?.seasonalRelation.labelEn ?? seasonProfile.seasonEn;
  const dominantTgEn = structure?.dominantTenGods[0]?.tenGodEn.split('(')[0].trim() ?? 'primary Ten God';

  const anchorsEn: string[] = [
    `Day Master: ${dmShort} (${dmProfile.archetypeEn})`,
    `Verified Scope: ${pillarCountLabelEn}`,
  ];
  if (counts) anchorsEn.push(`Surface Elements: ${elSummaryEn}`);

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
      title: chEv.title,
      coreTakeaway: `Your baseline temperament centers on ${dmShort} (${dmProfile.archetypeEn})—${seasonalRelEn}, directly aligned with "${lockedSample.profileContent.headline}".`,
      evidenceAnchors: anchorsEn,
      body: `${scopePrefix}Rooted in ${dm} (${dmProfile.archetypeEn}): ${dayPillarCard ? `${dayPillarCard.titleEn}—${dayPillarCard.classicalImageEn} ${dayPillarCard.behavioralInsightEn}` : dmProfile.temperamentEn} With ${rootCount} same-element hidden root(s) in your verified branches, your surface counts describe outward visibility rather than a simplistic strength score.`,
      subsections: [
        {
          heading: spec.subsectionHeadingsEn[0],
          content: `Across your visible surface characters (${elSummaryEn}), outward frequency sets first impressions while hidden stems inside your branches (${hiddenList || 'documented in your pillar snapshot'}) carry quieter private priorities. ${contrastEn ? `Notably, ${contrastEn}.` : 'Together they explain why your inner discernment runs deeper than surface appearances.'}`,
        },
        {
          heading: spec.subsectionHeadingsEn[1],
          content: `Born in the ${seasonBranchEn} month (${climateCard ? `${climateCard.titleEn}: ${climateCard.classicalImageEn} ${climateCard.behavioralInsightEn}` : seasonProfile.seasonEn}), your chart carries a distinct seasonal climate. ${dmProfile.rechargeEn}`,
        },
      ],
      actionableAdvice: [
        `Track two tasks this week that noticeably recharge your ${dmShort} focus versus two that drain you fastest, and adjust your schedule accordingly.`,
        contrastEn
          ? `Remember that ${contrastEn}—treat 0-count surface elements purely as quiet outward presence rather than anything lacking.`
          : 'Treat any 0-count surface element purely as lower outward prominence—check whether it sits inside your hidden stems rather than assuming anything is lacking.',
      ],
      reflectionQuestions: [
        `When outside demands clash with your ${dmShort} pacing, which part of your routine do you usually sacrifice first?`,
      ],
    };
  }

  if (chEv.chapter === 2) {
    const tenGodsArr = extractFactArray(facts, 'tenGods')
      .map((t) => `${readStringFact(t, 'ganZhi')} (${readStringFact(t, 'tenGodEn').split('(')[0].trim()})`)
      .filter(Boolean);
    if (tenGodsArr.length > 0) anchorsEn.push(`Ten Gods: ${tenGodsArr.slice(0, 3).join(' · ')}`);
    if (branchInterEn) anchorsEn.push(`Natal Dynamic: ${branchInterEn}`);

    return {
      chapter: 2,
      title: chEv.title,
      coreTakeaway: `With ${dmShort} paired alongside ${dominantTgEn}, your clearest strengths and recurring blind spots stem from the exact same instinct at different stress levels.`,
      evidenceAnchors: anchorsEn,
      body: `${scopePrefix}Drawing from your verified Ten-God relationships (${tenGodsArr.join(', ') || dmShort})${branchInterEn ? ` and your natal ${branchInterEn}` : ''}, this chapter maps how your natural strengths behave smoothly versus under urgency.`,
      subsections: [
        {
          heading: spec.subsectionHeadingsEn[0],
          content: `Your primary ${dominantTgEn} axis shapes how you create reliable value: ${dominantTgProfile.workStyleEn}${stemInterEn ? ` Meanwhile, ${stemInterEn} reinforces your pull toward aligned collaboration.` : ''}`,
        },
        {
          heading: spec.subsectionHeadingsEn[1],
          content: `Under sustained pressure, ${dmShort} tends to tighten: ${dmProfile.stressFlipEn} At the same time, the flip side of ${dominantTgEn} surfaces: ${dominantTgProfile.blindSpotEn}${voidNoteEn ? ` Also note: ${voidNoteEn}.` : ''}`,
        },
      ],
      actionableAdvice: [
        dmProfile.experimentEn,
        'Schedule a 10-minute Friday check-in to separate true quality standards from stress-triggered overcompensation.',
      ],
      reflectionQuestions: [
        `During your last exhausting week, did your ${dmShort} pressure reflex lead you to carry someone else’s unclear expectations silently?`,
      ],
    };
  }

  if (chEv.chapter === 3) {
    const monthTag = monthPillarObj
      ? `${readStringFact(monthPillarObj, 'ganZhi')} · ${readStringFact(monthPillarObj, 'tenGodEn').split('(')[0].trim()}`
      : '';
    if (monthTag) anchorsEn.push(`Month Pillar: ${monthTag}`);

    return {
      chapter: 3,
      title: chEv.title,
      coreTakeaway: `${dmShort} paired with Month Pillar ${monthTag || 'dynamics'} builds strongest momentum when accountability matches your natural work cadence.`,
      evidenceAnchors: anchorsEn,
      body: `${scopePrefix}${lockedSample.sampleChapter.body} Extending that preview (${lockedSample.sampleChapter.hypotheticalScenarioNote}), below we unpack how your Month Pillar shapes collaboration and role boundaries.`,
      subsections: [
        {
          heading: spec.subsectionHeadingsEn[0],
          content: `Your Month Pillar${monthTag ? ` (${monthTag})` : ''} highlights how you operate best: ${monthTgCard ? `${monthTgCard.classicalImageEn} ${monthTgCard.behavioralInsightEn}` : monthTgProfile.workStyleEn}${branchInterEn ? ` With ${branchInterEn} in your natal structure, proactively renegotiating scope beats waiting for vague consensus.` : ''}`,
        },
        {
          heading: spec.subsectionHeadingsEn[1],
          content: `${focusLabel ? `Tailored to your focus (${focusLabel}): ` : 'Hypothetical scenario: '}if you are weighing a cross-functional role or new project lead opportunity, translate fuzzy expectations into one concrete deliverable and watch out for the ${dominantTgEn} blind spot: ${monthTgProfile.blindSpotEn}`,
        },
      ],
      actionableAdvice: [
        'Before taking on a new mandate, write a one-paragraph scope note naming the primary outcome, cadence, and decision owner.',
        'Limit open-ended coordination commitments that lack measurable ownership.',
      ],
      reflectionQuestions: [
        `Which recurring meeting or workflow in your current week clashes most with your ${dmShort} work rhythm?`,
      ],
    };
  }

  if (chEv.chapter === 4) {
    return {
      chapter: 4,
      title: chEv.title,
      coreTakeaway: `Pairing simple automated guardrails with your ${dmShort} and ${dominantTgEn} stewardship habits reduces money friction far better than chasing short-term optics.`,
      evidenceAnchors: anchorsEn,
      body: `${scopePrefix}Grounded in your Wealth and Resource Ten-God placements, this chapter examines your natural habits around security, stewardship, and opportunity sizing (for cultural self-reflection only, not financial or investment advice).`,
      subsections: [
        {
          heading: spec.subsectionHeadingsEn[0],
          content: `Through your ${dominantTgEn} lens: ${dominantTgProfile.moneyHabitEn}${contrastEn ? ` Moreover, ${contrastEn} adds nuance between outward restraint and private ambition.` : ''}`,
        },
        {
          heading: spec.subsectionHeadingsEn[1],
          content: `Hypothetical scenario: when considering a major purchase, course, or career leap, apply a 72-hour cooling window and cap initial commitments to a reversible trial slice.`,
        },
      ],
      actionableAdvice: [
        'Automate baseline savings and recurring obligations so day-to-day mental energy stays focused on creative or strategic work.',
        'Write down explicit exit criteria before committing time or money to any open-ended venture.',
      ],
      reflectionQuestions: [
        'Think of a recent money decision you either rushed or over-delayed—was missing data the issue, or emotional pressure?',
      ],
    };
  }

  if (chEv.chapter === 5) {
    const dayPillar = facts.dayPillar as Record<string, unknown> | undefined;
    const dayBranchEn = readStringFact(dayPillar, 'branchEn') || 'Day Branch';
    anchorsEn.push(`Day Branch Tone: ${dayBranchEn.split('(')[0].trim()}`);

    return {
      chapter: 5,
      title: chEv.title,
      coreTakeaway: `Rooted in ${dmShort} and your ${dayBranchEn.split('(')[0].trim()} Day Branch, checking whether someone wants listening or problem-solving first unlocks cleaner closeness.`,
      evidenceAnchors: anchorsEn,
      body: `${scopePrefix}Looking at your Day Branch (${dayBranchEn}) alongside your visible Ten-God signals, this chapter reflects on how you set boundaries, express care, and respond during interpersonal tension (without predicting partner identity or fate).`,
      subsections: [
        {
          heading: spec.subsectionHeadingsEn[0],
          content: `Your Day Branch reflects the private relational atmosphere you trust most. ${dayBranchCard ? `${dayBranchCard.titleEn}: ${dayBranchCard.classicalImageEn} ${dayBranchCard.behavioralInsightEn}` : `For ${dmShort}: ${dmProfile.relationStyleEn}`}${stemInterEn ? ` Your natal ${stemInterEn} further highlights a natural pull toward mutual resonance.` : ''}`,
        },
        {
          heading: spec.subsectionHeadingsEn[1],
          content: `Hypothetical scenario: when someone close shares frustration, asking first—"Do you want a sounding board right now or help troubleshooting?"—prevents avoidable mismatch with your ${dmShort} instinct.`,
        },
      ],
      actionableAdvice: [
        'State practical boundaries early (timing, bandwidth, expectations) before quiet resentment accumulates.',
        'Pair honest observations with explicit appreciation so directness lands as care rather than critique.',
      ],
      reflectionQuestions: [
        'In your closest partnership or collaboration, what boundary or need have you assumed the other person already knows without stating it plainly?',
      ],
    };
  }

  if (chEv.chapter === 6) {
    return {
      chapter: 6,
      title: chEv.title,
      coreTakeaway: `Aligning with your ${seasonProfile.seasonEn} birth climate keeps momentum sustainable without fatalistic timelines.`,
      evidenceAnchors: anchorsEn,
      body: `${scopePrefix}Using your verified birth season (${seasonBranchEn}) and pillar structure as a nature metaphor, this chapter explores non-fatalistic pacing across accumulation, expansion, and consolidation phases (excluding specific calendar years or luck-cycle predictions).`,
      subsections: [
        {
          heading: spec.subsectionHeadingsEn[0],
          content: `In classical Five Elements imagery, ${seasonBranchEn} mirrors ${seasonProfile.seasonEn}: ${seasonProfile.metaphorEn}${voidNoteEn ? ` Keep in mind ${voidNoteEn}, which invites lighter experimentation rather than rigid perfection.` : ''}`,
        },
        {
          heading: spec.subsectionHeadingsEn[1],
          content: `Treat quieter consolidation stretches as deliberate preparation rather than falling behind. When output starts feeling brittle, return to ${dmShort}'s natural reset: ${dmProfile.rechargeEn}`,
        },
      ],
      actionableAdvice: [
        'Give the next 90 days a single primary mode—either Consolidation (deepening skills and systems) or Expansion (shipping and outreach).',
        'Protect one weekly unscheduled review block to prune low-value commitments.',
      ],
      reflectionQuestions: [
        'Looking at your energy over the past quarter, do you need one focused outward push right now or a deliberate simplification phase?',
      ],
    };
  }

  // Chapter 7 (EN)
  return {
    chapter: 7,
    title: chEv.title,
    coreTakeaway: `Every insight traces directly to your deterministic snapshot (${evidence.rulesetVersion}), turning ${dmShort} symbolism into a grounded 30-day self-observation plan.`,
    evidenceAnchors: [
      `Ruleset: ${evidence.rulesetVersion}`,
      `Scope: ${pillarCountLabelEn}`,
      `Day Master: ${dmShort}`,
    ],
    body: `${scopePrefix}Calculation transparency: Ruleset ${evidence.rulesetVersion}. All reflections trace directly to your deterministic chart snapshot (${pillarCountLabelEn}) and remain consistent with your locked pre-purchase preview, excluding unverified luck-cycle forecasts.`,
    subsections: [
      {
        heading: spec.subsectionHeadingsEn[0],
        content: `Your blueprint combines absolute UTC solar-term calculation for Year/Month with True Solar Time and the 23:00 day boundary for Day/Hour. ${evidence.hourPillarOmitted ? 'Because exact birth minutes could not narrow the fourth pillar to a single branch, this edition restricts every claim strictly to your three invariant pillars.' : 'All four pillars are verified, keeping surface element counts, hidden stems, and natal stem/branch dynamics clearly distinguished.'}`,
      },
      {
        heading: spec.subsectionHeadingsEn[1],
        content: `Over the next 30 days, run one gentle experiment tailored to ${dmShort}: ${dmProfile.experimentEn} Real clarity comes from noticing concrete patterns in daily life rather than treating symbols as fixed fate.`,
      },
    ],
    actionableAdvice: [
      'Highlight one blind spot and one practical guardrail from earlier chapters to test consistently over the next four weeks.',
      'Revisit the three reflection questions below at the end of each month to observe what shifted.',
    ],
    reflectionQuestions: [
      `Where in your current week does your ${dmShort} instinct feel most energized—and where does it feel stretched thin?`,
      'Which single boundary would clarify expectations in your closest collaboration right now?',
      'When you feel stuck deciding, are you waiting for truly missing information or simply for certainty that cannot exist upfront?',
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
    const check = validatePaidChapterOutput(chapterObj, evidence, { checkGrounding: true, chEv });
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
  const systemPrompt =
    locale === 'zh'
      ? [
          '你是一位兼具传统子平八字功底与现代认知心理学视野的资深撰稿人，正在用温和、锐利、通俗且非宿命论的简体中文撰写《本命典》付费深度档案的单个章节。',
          '【真实性与正确性红线】严格以输入的 allowedFacts（日主、各柱干支十神、地支藏干、通根、月令气候、原局天干五合/相冲、地支冲合害刑/三合半合、空亡落宫、明暗五行反差，以及匹配的古典知识卡片 knowledgeCards）为唯一事实依据；须将 knowledgeCards 中的六十甲子日柱意象、十神宫位组合与季节调候意象自然融入行文，增添古典底蕴与辨识度（切忌机械粘贴）；不得捏造原局不存在的干支或互动，且不得与 lockedFreeProfile / lockedSampleChapter 自相矛盾。严禁在任何字段出现违禁命理词汇（哪怕写免责声明也不要提及任何被排除的概念，第 7 章只需正面说明采用的真太阳时、交节口径与 30 天观察法即可）。若 hourPillarOmitted 为 true，所有字段绝对不要出现“时柱”“晚年”“子女宫”。',
          '【独特性 / 反巴纳姆效应与专业推演法则】每一节严格遵循“确定性命盘事实（具体干支/十神/宫位：年=背景社交气场，月=事业工作节奏，日=核心自我与亲密氛围）→ 结构机制推演 → 顺境表现 → 高压翻转盲区 → 可落地微调”的逻辑链。严禁写放之四海而皆准的星座/鸡汤套话（如果删掉干支和十神名后这段话能套在任何人身上，必须重写）。如有具体生活/职场示例，必须明确标明“假设情境”。',
          '【跨章连贯与去重】参考 priorChapters 中前序章节已写过的核心结论与建议，本章严禁重复相同建议、相同比喻或车轱辘话，确保全书 7 章层次递进。',
          '严格只输出一个合法 JSON 对象（不要使用 Markdown 代码块，不要传 null 或空字符串），必须包含以下全部 7 个字段：',
          '- title (字符串，4~160字): 本章中文标题（例如“第一章 ...”）',
          '- coreTakeaway (字符串，15~240字): 一句话提炼本章最具辨识度的可执行洞察（须锚定真实干支/十神）',
          '- evidenceAnchors (字符串数组，2~4条，每条 4~70字): 直接摘自 allowedFacts 的客观锚点（如“日主：庚金”“月柱：乙巳 · 正财”“原局互动：寅申相冲”）',
          '- body (字符串，80~1500字): 本章主干综述（第 3 章须自然承接并延展 lockedSampleChapter 的核心方向）',
          '- subsections (对象数组，2~3项，每项含 heading: 4~80字、content: 40~900字): 章节内子结构深度剖析',
          '- actionableAdvice (字符串数组，2~3条，每条 12~200字): 务实、非宿命论且不与前章重复的日常微调建议',
          '- reflectionQuestions (字符串数组，每条 8~200字；第 1~6 章提供 1~2 条，第 7 章提供 3~4 条自省问题)',
        ].join('\n')
      : [
          'You are a senior BaZi & Five Elements cultural analyst combining classical structural precision with grounded modern psychology to write one chapter of "The Natal Blueprint" dossier in vivid, plain English.',
          'AUTHENTICITY & ACCURACY: Rely strictly on allowedFacts (Day Master, pillars, Ten Gods, hidden stems, rooting, seasonal alignment, natal stem/branch interactions, void placements, surface-vs-hidden contrasts, and matched classical knowledgeCards). Naturally weave the 60-JiaZi Day Pillar imagery, Ten-God × Palace nuances, and seasonal climate metaphors from knowledgeCards into rich prose without robotic copying. Never invent pillars or interactions absent from allowedFacts, and never contradict lockedFreeProfile or lockedSampleChapter. NEVER write "favorable element", "lucky element", "strong chart", "weak chart", "missing luck", "dayun", "10-year luck", "starting age", "身旺", "身弱", or "喜用神" anywhere (not even in disclaimers). If hourPillarOmitted is true, NEVER write "Hour Pillar", "late-life", "late life", or "children palace" anywhere.',
          'UNIQUENESS (ANTI-BARNUM METHOD): Follow "Verified Chart Fact & Palace Context (Year=outer aura/roots, Month=career/work rhythm, Day=self & private relational tone) -> Structural Mechanism -> Healthy Expression -> Pressure Flip-Side -> Concrete Adjustment". Eliminate generic horoscope filler: if deleting the Day Master and pillar names leaves a sentence that could describe anyone, rewrite it specifically for this chart. Explicitly label any concrete work/life example as a "hypothetical scenario".',
          'CROSS-CHAPTER COHERENCE: Review priorChapters and do NOT repeat earlier takeaways, metaphors, or action steps—make Chapters 1–7 read as one cohesive, progressive personal dossier.',
          'Return strictly one valid JSON object (no markdown fences, no null values, no empty strings) containing ALL 7 required keys:',
          '- title (string, 4-160 chars)',
          '- coreTakeaway (string, 15-240 chars): one-sentence executive takeaway anchored to verified chart facts',
          '- evidenceAnchors (array of 2-4 strings, 4-70 chars each): exact deterministic facts from allowedFacts',
          '- body (string, 80-1500 chars): cohesive chapter overview (Chapter 3 must naturally extend lockedSampleChapter without contradicting it)',
          '- subsections (array of 2-3 objects, each { heading: 4-80 chars, content: 40-900 chars }): clear intra-chapter sub-sections',
          '- actionableAdvice (array of 2-3 strings, 12-200 chars each): grounded, non-fatalistic steps distinct from priorChapters',
          '- reflectionQuestions (array of strings, 8-200 chars each: 1-2 prompts for Chapters 1-6, and 3-4 prompts for Chapter 7)',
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
        chapter: chEv,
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
            'Your previous output failed verification. Fix ALL of the following issues strictly. CRITICAL: Never write disclaimers mentioning banned concepts—omit them completely and state only what IS verified in allowedFacts. Always cite the Day Master stem/name explicitly in body and evidenceAnchors:',
          violations: previousViolations,
        };
      }

      const res = await generateText({
        model,
        maxOutputTokens: 6144,
        temperature: chapterTry === 1 ? 0.55 : 0.25,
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
        previousViolations = ['Empty LLM output; return all 7 required JSON fields cleanly.'];
        throw new Error(`Empty LLM output on ${key}`);
      }

      const coreTakeaway = res.output.coreTakeaway?.trim() || undefined;
      const evidenceAnchors = cleanStringList(res.output.evidenceAnchors);
      const subsections = cleanSubsections(res.output.subsections);
      const actionableAdvice = cleanStringList(res.output.actionableAdvice);
      const reflectionQuestions = cleanStringList(res.output.reflectionQuestions);

      const candidate: PaidReportChapter = {
        chapter: chEv.chapter,
        title: res.output.title.trim(),
        ...(coreTakeaway ? { coreTakeaway } : {}),
        ...(evidenceAnchors ? { evidenceAnchors } : {}),
        body: res.output.body.trim(),
        ...(subsections ? { subsections } : {}),
        ...(actionableAdvice ? { actionableAdvice } : {}),
        ...(reflectionQuestions ? { reflectionQuestions } : {}),
      };
      const check = validatePaidChapterOutput(candidate, evidence, { checkGrounding: true, chEv });
      const structCheck = validateV2PaidChapterStructure(candidate);
      if (!check.valid || !structCheck.valid) {
        const reasons = [
          ...(!check.valid ? check.violations : []),
          ...(!structCheck.valid ? [`Missing required v2 fields: ${structCheck.missing.join(', ')}`] : []),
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
