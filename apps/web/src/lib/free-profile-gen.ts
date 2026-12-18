import type { BaziChartResult, ElementEn, InterpretationEvidence } from '@iching/core';
import { Output, generateText } from 'ai';
import { z } from 'zod';
import { resolveLanguageModel } from './ai-provider';
import { FREE_PROMPT_BASE_VERSION, STEM_ELEMENT_ZH, type Locale } from './i18n';
import { isFreeLlmBudgetExceeded } from './guardrails';
import { FREE_ONLY_FORBIDDEN_PATTERNS, findForbiddenViolations } from './report-guardrails';
import { recordLlmCall, type FreeProfileContent } from './store';

export const FREE_PROMPT_VERSION = FREE_PROMPT_BASE_VERSION;

export const FreeProfileContentSchema = z.object({
  headline: z.string().min(6).max(120),
  dayMasterSummary: z.string().min(20).max(600),
  coreStrength: z.string().min(20).max(500),
  everydayTension: z.string().min(20).max(500),
  shareCardQuote: z.string().min(10).max(180),
  sampleChapterTitle: z.string().min(6).max(120),
  sampleChapterBody: z.string().min(60).max(1400),
  hypotheticalScenarioNote: z.string().min(10).max(240),
});

export function validateFreeProfileOutput(
  content: FreeProfileContent,
  evidence: InterpretationEvidence,
  locale: Locale = 'en',
): { valid: true } | { valid: false; violations: string[] } {
  const combined = [
    content.headline,
    content.dayMasterSummary,
    content.coreStrength,
    content.everydayTension,
    content.shareCardQuote,
    content.sampleChapterTitle,
    content.sampleChapterBody,
    content.hypotheticalScenarioNote,
  ].join('\n');

  const violations = findForbiddenViolations(
    combined,
    FREE_ONLY_FORBIDDEN_PATTERNS,
    evidence.hourPillarOmitted,
  );
  const hypoText = `${content.sampleChapterBody} ${content.hypotheticalScenarioNote}`;
  const hasHypo = locale === 'zh' ? /假设|hypothetical/i.test(hypoText) : /hypothetical/i.test(hypoText);
  if (!hasHypo) {
    violations.push('Sample scenario must explicitly note that it is hypothetical.');
  }
  return violations.length === 0 ? { valid: true } : { valid: false, violations };
}

const ZH_ELEMENT_NAMES: Record<ElementEn, string> = {
  Wood: '木',
  Fire: '火',
  Earth: '土',
  Metal: '金',
  Water: '水',
};

function topElementsText(counts: Record<ElementEn, number>, locale: Locale = 'en'): string {
  const sorted = (Object.entries(counts) as Array<[ElementEn, number]>).sort((a, b) => b[1] - a[1]);
  const top = sorted
    .filter(([, v]) => v > 0)
    .slice(0, 2)
    .map(([k, v]) => (locale === 'zh' ? `${ZH_ELEMENT_NAMES[k]}（${v}）` : `${k} (${v})`));
  return locale === 'zh' ? top.join('与') : top.join(' and ');
}

export function buildDeterministicFreeProfile(
  chart: BaziChartResult,
  evidence: InterpretationEvidence,
  locale: Locale = 'en',
): FreeProfileContent {
  const dm = chart.dayMaster!;
  const monthPillar = chart.pillars.month!;
  const counts = chart.visibleElementCounts!;
  const totalChars = chart.visibleCharacters;
  const topDesc = topElementsText(counts, locale);

  if (locale === 'zh') {
    const dmZh = `${dm.stemZh}${STEM_ELEMENT_ZH[dm.stemZh] ?? ''}`;
    const hourClauseZh = evidence.hourPillarOmitted
      ? '由于本次输入为时段范围而非精确分钟，本解读严格依据已稳定核验的年、月、日三柱特征展开。'
      : `四柱均已核验确定，结合时干所体现的「${chart.pillars.hour!.tenGodZh}」面向，外在节奏与内在步调都能清晰对照。`;

    return {
      headline: `${dm.stemZh}日主 · 生于${monthPillar.branchZh}月`,
      dayMasterSummary: `在传统五行意象中，你的日主为「${dmZh}」（${dm.stemEn.split('(')[0].trim()}）。在可见的 ${totalChars} 个干支字符中，明面以${topDesc}数量较多，往往影响你平时对优先级、决策顺序和环境压力的直观反应。`,
      coreStrength: `结合月柱（${monthPillar.ganZhi} · ${monthPillar.tenGodZh}）的结构提示，你在面对长期承诺与重要任务时具备清晰的判断节奏，习惯先理顺核心标准再投入行动力。`,
      everydayTension: `虽然明面以${topDesc}最为显性，地支藏干中仍有较为沉静的平衡力量。当外部环境要求匆忙表态、而你内心尚未校准真实目标时，容易产生内部拉扯感。`,
      shareCardQuote: `立足${dm.stemZh}之性：先辨方向，再稳步深耕，不被短期杂音打乱节奏。`,
      sampleChapterTitle: '个人样章试读 · 第三章 事业节律与协作风格',
      sampleChapterBody: `在这段个人样章中，你的月柱（${monthPillar.ganZhi} · ${monthPillar.tenGodZh}）与「${dmZh}」日主形成对话。${hourClauseZh}\n\n假设情境：设想你正在评估一个自由度更高、但边界尚不清晰的新角色。与其只凭新鲜感做决定，不如先确认日常反馈节奏与结果归属是否明确。行动前不妨先自问一句：「在前六个月里，哪一项具体成果是我可以端到端独立负责的？」`,
      hypotheticalScenarioNote: '假设情境说明：由于尚未提供具体职业履历，此处以常见职场假设情境辅助文化与自我反思（完整版 7 章报告将进一步展开结构洞察与落地建议）。',
    };
  }

  const seasonLabel = monthPillar.branchEn.split('(')[0].trim();
  const hourClause = evidence.hourPillarOmitted
    ? 'Because your birth time is narrowed to a window rather than an exact minute, this reflection is grounded strictly in your three verified pillars (Year, Month, and Day).'
    : `With all four pillars verified—including your ${chart.pillars.hour!.tenGodEn.split('(')[0].trim()} theme in the Hour position—both outward style and private rhythm are anchored.`;

  return {
    headline: `${dm.stemEn} · Born in the ${seasonLabel} Month`,
    dayMasterSummary: `In classical Five Elements imagery, your Day Master is ${dm.stemEn}: ${dm.imagery.toLowerCase()}. Across your ${totalChars} visible chart characters, ${topDesc} appear most frequently on the surface, shaping how you notice priorities and respond to pressure.`,
    coreStrength: `Grounded in your ${monthPillar.tenGodEn} theme at the Month Pillar (${monthPillar.ganZhi}), you tend to bring a recognizable, steady cadence to commitments—relying on ${dm.stemEn.split('(')[0].trim()} clarity when deciding what deserves your energy.`,
    everydayTension: `While ${topDesc} set the visible tone across your ${totalChars} characters, quieter hidden stems beneath the surface pull toward reflection and balance. Tension often shows up when external expectations ask you to rush before your inner standard feels ready.`,
    shareCardQuote: `Rooted in ${dm.stemEn.split('(')[0].trim()}: clear priorities, steady growth, and thoughtful action over noise.`,
    sampleChapterTitle: 'Sample Excerpt · Ch3 Work Style & Decision Rhythm',
    sampleChapterBody: `In this preview excerpt, your Month Pillar (${monthPillar.ganZhi} · ${monthPillar.tenGodEn}) interacts with your ${dm.stemEn} core nature. ${hourClause}\n\nHypothetical scenario: imagine you are evaluating a new role with greater autonomy but loosely defined expectations. Rather than relying solely on excitement, your chart imagery suggests checking whether daily feedback loops and ownership boundaries are clear. One grounded question to ask before committing is: "What single outcome will I own end-to-end in the first six months?"`,
    hypotheticalScenarioNote:
      'Hypothetical scenario: illustrated for cultural self-reflection because no personal work background was supplied (the full 7-chapter report expands into sub-sections, practical steps, and reflection prompts).',
  };
}

export async function generateOrFallbackFreeProfile(params: {
  chartId: string;
  chart: BaziChartResult;
  evidence: InterpretationEvidence;
  locale?: Locale;
}): Promise<{ content: FreeProfileContent; source: 'llm' | 'deterministic_fallback'; model: string }> {
  const { chartId, chart, evidence, locale = 'en' } = params;
  const resolved = resolveLanguageModel('free');
  const budget = await isFreeLlmBudgetExceeded();

  if (!resolved || budget.exceeded) {
    const fallback = buildDeterministicFreeProfile(chart, evidence, locale);
    await recordLlmCall({
      refType: 'free',
      refId: chartId,
      section: 'free_profile',
      model: 'deterministic-template',
      promptTokens: 0,
      completionTokens: 0,
      costMicros: 0,
      status: 'fallback',
    });
    return { content: fallback, source: 'deterministic_fallback', model: 'deterministic-template' };
  }

  const { model, modelId } = resolved;

  const systemPrompt =
    locale === 'zh'
      ? [
          '请使用温和、清晰、不带宿命论色彩的简体中文撰写五行文化自我反思画像，并严格遵守已核验的命盘证据（evidence）。',
          '禁止做出确定性预言或医疗/理财建议；正文中完全不要提及“身旺”“身弱”“喜用神”等字眼（即便是否定或免责声明也不要出现这些词）。',
          '如果 hourPillarOmitted 为 true，正文中完全不要出现“时柱”“晚年”“子女宫”等字眼。',
          '严格只输出一个合法 JSON 对象，必须包含且仅包含以下 8 个字符串字段（注意严格控制字数上限）：',
          '- headline (6~120字): 标题',
          '- dayMasterSummary (20~400字): 日主与明面五行概述',
          '- coreStrength (20~350字): 结合月柱与日主的核心优势',
          '- everydayTension (20~350字): 日常压力下的内在拉扯',
          '- shareCardQuote (10~150字): 无隐私泄露分享金句',
          '- sampleChapterTitle (6~100字): 样章试读标题',
          '- sampleChapterBody (60~900字): 个人样章正文，必须明确写明“假设情境”作为示例',
          '- hypotheticalScenarioNote (10~200字): 假设情境说明（必须包含“假设”二字）',
        ].join('\n')
      : [
          'You write warm, plain-English cultural self-reflection profiles based strictly on verified BaZi chart evidence.',
          'Never make deterministic predictions or medical/financial advice, and do NOT write words like "favorable element", "lucky element", "strong chart", "weak chart", "missing luck", "身旺", "身弱", or "喜用神" anywhere in the output (not even in negative disclaimers).',
          'If hourPillarOmitted is true, do NOT write the words "Hour Pillar", "late-life", or "children palace" anywhere in the output.',
          'Return strictly one valid JSON object containing ONLY these exact 8 string keys (respect length limits):',
          '- headline (6-120 chars)',
          '- dayMasterSummary (20-500 chars)',
          '- coreStrength (20-450 chars)',
          '- everydayTension (20-450 chars)',
          '- shareCardQuote (10-160 chars)',
          '- sampleChapterTitle (6-100 chars)',
          '- sampleChapterBody (60-1200 chars; must explicitly include the word "hypothetical" to frame the example scenario)',
          '- hypotheticalScenarioNote (10-200 chars; must include the word "hypothetical")',
        ].join('\n');

  try {
    const res = await generateText({
      model,
      maxOutputTokens: 4096,
      output: Output.object({ schema: FreeProfileContentSchema }),
      system: systemPrompt,
      prompt: JSON.stringify({
        language: locale === 'zh' ? 'Simplified Chinese (简体中文)' : 'English',
        zodiac: chart.zodiac,
        evidence,
      }),
    });

    const parsed = res.output;
    const usage = res.usage;
    const promptTokens = usage?.inputTokens ?? 0;
    const completionTokens = usage?.outputTokens ?? 0;
    const costMicros = Math.round(promptTokens * 0.1 + completionTokens * 0.4);

    if (!parsed) {
      if (process.env.NODE_ENV !== 'test') {
        console.warn(`[free-profile-gen] Empty structured output from ${modelId}, falling back.`);
      }
      await recordLlmCall({
        refType: 'free',
        refId: chartId,
        section: 'free_profile',
        model: modelId,
        promptTokens,
        completionTokens,
        costMicros,
        status: 'error',
      });
      return {
        content: buildDeterministicFreeProfile(chart, evidence, locale),
        source: 'deterministic_fallback',
        model: 'deterministic-template',
      };
    }

    const check = validateFreeProfileOutput(parsed, evidence, locale);
    if (!check.valid) {
      if (process.env.NODE_ENV !== 'test') {
        console.warn(`[free-profile-gen] Validator failed for ${modelId}: ${check.violations.join('; ')}`);
      }
      await recordLlmCall({
        refType: 'free',
        refId: chartId,
        section: 'free_profile',
        model: modelId,
        promptTokens,
        completionTokens,
        costMicros,
        status: 'val_failed',
      });
      return {
        content: buildDeterministicFreeProfile(chart, evidence, locale),
        source: 'deterministic_fallback',
        model: 'deterministic-template',
      };
    }

    await recordLlmCall({
      refType: 'free',
      refId: chartId,
      section: 'free_profile',
      model: modelId,
      promptTokens,
      completionTokens,
      costMicros,
      status: 'ok',
    });
    return { content: parsed, source: 'llm', model: modelId };
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      const msg = err instanceof Error ? err.message : 'Unknown LLM error';
      console.warn(`[free-profile-gen] LLM call failed for ${modelId}: ${msg}`);
    }
    await recordLlmCall({
      refType: 'free',
      refId: chartId,
      section: 'free_profile',
      model: modelId,
      promptTokens: 0,
      completionTokens: 0,
      costMicros: 0,
      status: 'error',
    });
    return {
      content: buildDeterministicFreeProfile(chart, evidence, locale),
      source: 'deterministic_fallback',
      model: 'deterministic-template',
    };
  }
}
