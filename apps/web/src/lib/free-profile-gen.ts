import type { BaziChartResult, ElementEn, InterpretationEvidence } from '@iching/core';
import { Output, generateText } from 'ai';
import { z } from 'zod';
import { resolveLanguageModel } from './ai-provider';
import {
  getDayMasterProfile,
  getMonthSeasonProfile,
  getTenGodProfile,
} from './bazi-trait-bank';
import { FREE_PROMPT_BASE_VERSION, STEM_ELEMENT_ZH, type Locale } from './i18n';
import { isFreeLlmBudgetExceeded } from './guardrails';
import {
  FREE_ONLY_FORBIDDEN_PATTERNS,
  findForbiddenViolations,
  findGroundingViolations,
} from './report-guardrails';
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

function buildFreeGroundingTokens(evidence: InterpretationEvidence): {
  dayMasterTokens: string[];
  chapterFactTokens: string[];
} {
  const dayMasterTokens: string[] = [];
  if (evidence.dayMaster) {
    dayMasterTokens.push(evidence.dayMaster.stemZh);
    const shortEn = evidence.dayMaster.stemEn.split('(')[0].trim();
    if (shortEn) dayMasterTokens.push(shortEn);
    const elZh = STEM_ELEMENT_ZH[evidence.dayMaster.stemZh];
    if (elZh) dayMasterTokens.push(`${evidence.dayMaster.stemZh}${elZh}`);
  }
  const chapterFactTokens: string[] = [];
  const ch3Facts = evidence.chapters.find((c) => c.chapter === 3)?.allowedFacts;
  const mp = ch3Facts?.monthPillar as Record<string, unknown> | undefined;
  if (mp) {
    if (typeof mp.ganZhi === 'string') chapterFactTokens.push(mp.ganZhi);
    if (typeof mp.tenGodZh === 'string') chapterFactTokens.push(mp.tenGodZh);
    if (typeof mp.tenGodEn === 'string') chapterFactTokens.push(mp.tenGodEn.split('(')[0].trim());
  }
  return { dayMasterTokens, chapterFactTokens };
}

export function validateFreeProfileOutput(
  content: FreeProfileContent,
  evidence: InterpretationEvidence,
  locale: Locale = 'en',
  options?: { checkGrounding?: boolean },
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
  if (options?.checkGrounding) {
    const { dayMasterTokens, chapterFactTokens } = buildFreeGroundingTokens(evidence);
    violations.push(
      ...findGroundingViolations({
        text: combined,
        dayMasterTokens,
        chapterFactTokens,
      }),
    );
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
  const dmProfile = getDayMasterProfile(dm.stemZh);
  const monthTgProfile = getTenGodProfile(monthPillar.tenGodZh);
  const seasonProfile = getMonthSeasonProfile(monthPillar.branchZh);
  const structure = evidence.natalStructure;
  const dayPillarCard = evidence.knowledgeCards?.find((c) => c.category === 'day_pillar');
  const climateCard = evidence.knowledgeCards?.find((c) => c.category === 'seasonal_climate');

  if (locale === 'zh') {
    const dmZh = `${dm.stemZh}${STEM_ELEMENT_ZH[dm.stemZh] ?? ''}`;
    const hourClauseZh = evidence.hourPillarOmitted
      ? '由于本次输入为时段范围而非精确分钟，本解读严格依据已稳定核验的年、月、日三柱特征展开。'
      : `四柱均已核验确定，结合时干所体现的「${chart.pillars.hour!.tenGodZh}」面向，外在节奏与内在步调都能清晰对照。`;
    const contrastNoteZh = structure?.surfaceVsHiddenContrasts[0]
      ? `值得留意的是，${structure.surfaceVsHiddenContrasts[0].labelZh}。`
      : '';
    const interactionNoteZh = structure?.branchInteractions[0]
      ? `原局存在「${structure.branchInteractions[0].labelZh}」，`
      : '';

    return {
      headline: `${dmZh}日主 · ${dmProfile.archetypeZh}（${monthPillar.branchZh}月${monthPillar.tenGodZh}）`,
      dayMasterSummary: `你的日主为「${dmZh}」（${dmProfile.archetypeZh}），${dayPillarCard ? `日柱呈「${dayPillarCard.titleZh}」之象——${dayPillarCard.classicalImageZh}` : `${seasonProfile.seasonZh}。${dmProfile.temperamentZh}`}在可见的 ${totalChars} 个明面干支中，以${topDesc}最为显性；${contrastNoteZh || (climateCard ? `${climateCard.titleZh}：${climateCard.classicalImageZh}` : '地支藏干则保留了你独处时的深层动机。')}`,
      coreStrength: `月柱呈现「${monthPillar.ganZhi} · ${monthPillar.tenGodZh}」，与${dmZh}形成互补结构：${monthTgProfile.workStyleZh}在日常协作中，这构成了你最容易被他人识别的稳定竞争力。`,
      everydayTension: `${interactionNoteZh}${dmProfile.stressFlipZh}同时月柱「${monthPillar.tenGodZh}」在高压下也容易显露另一面：${monthTgProfile.blindSpotZh}`,
      shareCardQuote: `${dmZh}生于${monthPillar.branchZh}月：${dmProfile.archetypeZh.split(' · ')[1] ?? '明晰方向'}，顺势深耕而不被杂音牵引。`,
      sampleChapterTitle: `个人样章试读 · 第三章 事业节律与协作风格（${monthPillar.ganZhi} · ${monthPillar.tenGodZh}）`,
      sampleChapterBody: `在这段个人样章中，你的月柱（${monthPillar.ganZhi} · ${monthPillar.tenGodZh}）与「${dmZh}」日主直接对话：${monthTgProfile.workStyleZh}${hourClauseZh}\n\n假设情境：设想你正在评估一个自由度更高、但边界尚不清晰的新角色。结合你「${monthPillar.tenGodZh}」的职场惯性与「${dmZh}」的决策节奏，与其只凭新鲜感做决定，不如先确认日常反馈节奏与结果归属是否明确。行动前不妨先自问一句：「在前六个月里，哪一项具体成果是我可以端到端独立负责的？」`,
      hypotheticalScenarioNote: '假设情境说明：由于尚未提供具体职业履历，此处以常见职场假设情境辅助文化与自我反思（完整版 7 章报告将进一步展开结构洞察与落地建议）。',
    };
  }

  const seasonLabel = monthPillar.branchEn.split('(')[0].trim();
  const dmShort = dm.stemEn.split('(')[0].trim();
  const monthTgShort = monthPillar.tenGodEn.split('(')[0].trim();
  const hourClause = evidence.hourPillarOmitted
    ? 'Because your birth time is narrowed to a window rather than an exact minute, this reflection is grounded strictly in your three verified pillars (Year, Month, and Day).'
    : `With all four pillars verified—including your ${chart.pillars.hour!.tenGodEn.split('(')[0].trim()} theme in the Hour position—both outward style and private rhythm are anchored.`;
  const contrastNoteEn = structure?.surfaceVsHiddenContrasts[0]
    ? ` Notably, ${structure.surfaceVsHiddenContrasts[0].labelEn}.`
    : '';
  const interactionNoteEn = structure?.branchInteractions[0]
    ? `With ${structure.branchInteractions[0].labelEn} active in your chart, `
    : '';

  return {
    headline: `${dmShort} · ${dmProfile.archetypeEn} (${seasonLabel} Month · ${monthTgShort})`,
    dayMasterSummary: `Your Day Master is ${dm.stemEn} (${dmProfile.archetypeEn}), ${dayPillarCard ? `anchored by ${dayPillarCard.titleEn}—${dayPillarCard.classicalImageEn}` : `born in ${seasonProfile.seasonEn}. ${dmProfile.temperamentEn}`} Across your ${totalChars} visible characters, ${topDesc} stand out most on the surface.${contrastNoteEn || (climateCard ? ` ${climateCard.titleEn}: ${climateCard.classicalImageEn}` : '')}`,
    coreStrength: `Anchored by your Month Pillar (${monthPillar.ganZhi} · ${monthPillar.tenGodEn}), your clearest edge shows up in how you operate: ${monthTgProfile.workStyleEn}`,
    everydayTension: `${interactionNoteEn}${dmProfile.stressFlipEn} On the flip side of your ${monthTgShort} Month Pillar: ${monthTgProfile.blindSpotEn}`,
    shareCardQuote: `${dmShort} in ${seasonLabel} Month: ${dmProfile.archetypeEn.split(' · ')[1] ?? 'grounded clarity'}—built for steady craft over noise.`,
    sampleChapterTitle: `Sample Excerpt · Ch3 Work Style (${monthPillar.ganZhi} · ${monthTgShort})`,
    sampleChapterBody: `In this preview excerpt, your Month Pillar (${monthPillar.ganZhi} · ${monthPillar.tenGodEn}) interacts directly with your ${dm.stemEn} core nature: ${monthTgProfile.workStyleEn} ${hourClause}\n\nHypothetical scenario: imagine you are evaluating a new role with greater autonomy but loosely defined expectations. Given your ${dmShort} temperament and ${monthTgShort} work axis, checking whether daily feedback loops and ownership boundaries are explicit matters more than surface excitement. One grounded question to ask before committing is: "What single outcome will I own end-to-end in the first six months?"`,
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
          '你是一位兼具传统子平八字功底与现代认知心理学视野的文化解读者，正在用温和、精准、非宿命论的简体中文撰写免费个人画像与样章。',
          '【真实性与正确性红线】严格以输入的 evidence（特别是 dayMaster、monthPillar、visibleElementCounts、natalStructure.structuralSignaturesZh 以及匹配的古典知识卡片 knowledgeCards）为唯一事实来源；自然化用 knowledgeCards 中的六十甲子日柱意象与月令调候画面，但不要生硬照抄标签；不得捏造原局不存在的干支或冲合关系；严禁在任何字段出现“身旺”“身弱”“喜用神”“五行缺X”“买水晶改运”“必然发财/注定”等字眼（即便是否定或免责声明也不要出现）。若 hourPillarOmitted 为 true，绝对不要出现“时柱”“晚年”“子女宫”。',
          '【独特性 / 反巴纳姆效应法则】每一段必须体现“具体干支/十神/结构张力 → 行为机制 → 现实体感”的因果链。严禁写放之四海而皆准的星座套话（如“你外表冷静内心热情”“你重视真诚与平衡”）；如果删掉日主与月柱名后这段话能套在任何人身上，必须重写为只属于该命盘结构组合的精准描述。',
          '严格只输出一个合法 JSON 对象，必须包含且仅包含以下 8 个字符串字段（注意严格控制字数上限）：',
          '- headline (6~120字): 具备辨识度的个人画像标题，需点出日主或月令核心意象',
          '- dayMasterSummary (20~400字): 结合日主意象、出生月令气候、通根/明暗五行反差的立体概述',
          '- coreStrength (20~350字): 锚定月柱干支与主导十神的具体优势机制',
          '- everydayTension (20~350字): 锚定原局互动（冲/合/刑/害）或明暗反差的高压拉扯面',
          '- shareCardQuote (10~150字): 凝练且有辨识度的无隐私分享金句',
          '- sampleChapterTitle (6~100字): 样章试读标题',
          '- sampleChapterBody (60~900字): 个人样章正文，须紧扣月柱十神与日主互动，并明确写明“假设情境”作为示例',
          '- hypotheticalScenarioNote (10~200字): 假设情境说明（必须包含“假设”二字）',
        ].join('\n')
      : [
          'You are a refined BaZi & Five Elements cultural interpreter combining classical structural precision with grounded modern psychology.',
          'AUTHENTICITY & ACCURACY: Rely strictly on the verified evidence (dayMaster, monthPillar, visibleElementCounts, natalStructure.structuralSignaturesEn, and matched classical knowledgeCards). Weave the 60-JiaZi Day Pillar imagery and seasonal climate cues from knowledgeCards naturally into vivid prose without robotic copying. Never invent pillars or interactions absent from evidence. Never write "favorable element", "lucky element", "strong chart", "weak chart", "missing luck", "guaranteed wealth/marriage", "身旺", "身弱", or "喜用神" anywhere (not even in disclaimers). If hourPillarOmitted is true, NEVER write "Hour Pillar", "late-life", or "children palace" anywhere.',
          'UNIQUENESS (ANTI-BARNUM RULE): Every section must follow "Verified Chart Fact -> Behavioral Mechanism -> Concrete Everyday Pattern". Avoid generic horoscope filler ("calm outside, passionate inside"). If deleting the Day Master and Month Pillar names leaves a sentence that could describe anyone, rewrite it so it fits this specific structural signature.',
          'Return strictly one valid JSON object containing ONLY these exact 8 string keys (respect length limits):',
          '- headline (6-120 chars): distinctive title anchored to the Day Master & seasonal/Ten-God signature',
          '- dayMasterSummary (20-500 chars): Day Master imagery, seasonal climate, rooting, and surface-vs-hidden nuance',
          '- coreStrength (20-450 chars): concrete strength mechanism tied to Month Pillar & dominant Ten Gods',
          '- everydayTension (20-450 chars): specific pressure flip-side tied to natal interactions or surface-vs-hidden tension',
          '- shareCardQuote (10-160 chars): crisp, PII-free shareable quote',
          '- sampleChapterTitle (6-100 chars)',
          '- sampleChapterBody (60-1200 chars; tie directly to Month Pillar Ten God + Day Master, and explicitly include the word "hypothetical")',
          '- hypotheticalScenarioNote (10-200 chars; must include the word "hypothetical")',
        ].join('\n');

  let previousViolations: string[] = [];

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const promptPayload: Record<string, unknown> = {
        language: locale === 'zh' ? 'Simplified Chinese (简体中文)' : 'English',
        zodiac: chart.zodiac,
        evidence,
      };
      if (previousViolations.length > 0) {
        promptPayload.correctionRequired = {
          instruction:
            'Your previous output failed validation. Fix ALL of the following issues strictly while keeping full chart specificity:',
          violations: previousViolations,
        };
      }

      const res = await generateText({
        model,
        maxOutputTokens: 4096,
        temperature: attempt === 1 ? 0.55 : 0.3,
        output: Output.object({ schema: FreeProfileContentSchema }),
        system: systemPrompt,
        prompt: JSON.stringify(promptPayload),
      });

      const parsed = res.output;
      const usage = res.usage;
      const promptTokens = usage?.inputTokens ?? 0;
      const completionTokens = usage?.outputTokens ?? 0;
      const costMicros = Math.round(promptTokens * 0.1 + completionTokens * 0.4);

      if (!parsed) {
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
        previousViolations = ['Empty structured JSON output; return all 8 required fields cleanly.'];
        continue;
      }

      const check = validateFreeProfileOutput(parsed, evidence, locale, { checkGrounding: true });
      if (!check.valid) {
        if (process.env.NODE_ENV !== 'test') {
          console.warn(
            `[free-profile-gen] Validator failed attempt ${attempt}/2 for ${modelId}: ${check.violations.join('; ')}`,
          );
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
        previousViolations = check.violations;
        continue;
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
        console.warn(`[free-profile-gen] LLM call failed attempt ${attempt}/2 for ${modelId}: ${msg}`);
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
    }
  }

  return {
    content: buildDeterministicFreeProfile(chart, evidence, locale),
    source: 'deterministic_fallback',
    model: 'deterministic-template',
  };
}
