import { getHexagramClassicalRef, type IChingCastResult } from '@iching/core';
import { Output, generateText } from 'ai';
import { z } from 'zod';
import { resolveLanguageModel } from './ai-provider';
import type { Locale } from './i18n';
import type { IChingInterpretation } from './iching-store';
import {
  ICHING_ONLY_FORBIDDEN_PATTERNS,
  findForbiddenViolations,
  findIChingGroundingViolations,
  scrubForbiddenTerms,
} from './report-guardrails';
import { recordLlmCall } from './store';

export type IChingQuestionIntent =
  | 'career_work'
  | 'relationship'
  | 'wealth_resource'
  | 'decision_change'
  | 'inner_clarity';

/**
 * Strict JSON Schema compliant (all properties required, zero null unions) for
 * both Google Gemini OpenAI endpoint (`strictJsonSchema: true`) and DeepSeek (`json_object`).
 * When movingCount === 0, the model returns `""` and the parser normalizes it to `null`.
 */
export const IChingInterpSchema = z.object({
  summary: z.string().min(20).max(500),
  primaryMeaning: z.string().min(40).max(1200),
  changingGuidance: z.string().max(900),
  realityChecks: z.array(z.string().min(10).max(240)).min(2).max(4),
  disclaimer: z.string().min(10).max(240),
});

export function classifyIChingQuestionIntent(questionText: string): IChingQuestionIntent {
  const q = questionText.toLowerCase();
  if (
    /感情|恋爱|伴侣|婚姻|分手|复合|表白|朋友|关系|家庭|父母|\b(love|partner|marriage|relationship|dating|breakup|friend|family|spouse)\b/i.test(
      q,
    )
  ) {
    return 'relationship';
  }
  if (
    /工作|职场|跳槽|升职|岗位|创业|合伙|项目|老板|团队|\b(offer|job|career|role|workplace|coworker|promotion|startup|founder|business|manager|team)\b/i.test(
      q,
    )
  ) {
    return 'career_work';
  }
  if (
    /钱|财务|理财|投资|买房|预算|收入|薪资|报酬|\b(money|finance|budget|salary|invest|housing|pricing|income|savings)\b/i.test(
      q,
    )
  ) {
    return 'wealth_resource';
  }
  if (
    /搬家|出国|移居|换城市|选择|决定|要不要|是否应该|\b(relocate|relocating|relocation|city|decide|decision|should i|switch|leave|stay|change)\b/i.test(
      q,
    )
  ) {
    return 'decision_change';
  }
  return 'inner_clarity';
}

function buildIntentRealityChecks(
  intent: IChingQuestionIntent,
  cautionText: string,
  locale: Locale,
): string[] {
  if (locale === 'zh') {
    const map: Record<IChingQuestionIntent, string[]> = {
      career_work: [
        '在 48 小时内列出该岗位/项目的三项硬指标：核心交付权、直接汇报对象风格、以及 6 个月后的可迁移能力增量。',
        '约一位已经在该领域或目标团队内部工作的人做 15 分钟信息访谈，用一手现实校准自己的想象。',
        `结合本卦提醒（${cautionText}），写下“若推进不顺，我在第 90 天的止损或调整信号是什么”。`,
      ],
      relationship: [
        '区分“对方实际做过的事”与“我脑中对对方动机的猜测”，把最核心的一条感受用“我”字句坦诚表达一次。',
        '确认这段关系里你真正不可妥协的一条边界，观察对方在被清晰告知后的实际行动而非口头表态。',
        `结合本卦提醒（${cautionText}），留出 48 小时冷静观察期再决定是否升级或结束对话。`,
      ],
      wealth_resource: [
        '把本次涉及的资金/时间投入拆出“最坏可承受损失上限”，确保不会动摇未来 6 个月的基本生活安全垫。',
        '设置 72 小时冷静核验期，请一位没有利益牵涉的理性朋友帮你挑出方案里最薄弱的两个假设。',
        `结合本卦提醒（${cautionText}），优先用一个最小可逆试水额度验证真实反馈，而非一次性重仓。`,
      ],
      decision_change: [
        '在一张纸上并排写下“继续现状 6 个月”与“立刻改变 6 个月”各自最真实的机会成本与风险。',
        '设计一个可在 48 小时内完成、且成本可逆的小规模实地试探动作，用真实体感替代脑中推演。',
        `结合本卦提醒（${cautionText}），明确本次选择中哪一项条件一旦核实就可以果断拍板。`,
      ],
      inner_clarity: [
        '写下这件事里真正不可改变的硬性约束（时间节点或资源上限），再区分哪些只是当前的心理假设。',
        '设计一个可在 48 小时内完成的小规模验证对话或试探动作，用现实反馈替代焦虑空想。',
        `结合本卦提醒（${cautionText}），站在三个月后的视角确认哪条原则长期依然站得住脚。`,
      ],
    };
    return map[intent];
  }

  const mapEn: Record<IChingQuestionIntent, string[]> = {
    career_work: [
      'Within 48 hours, list three concrete facts about this role or project: decision ownership, manager/team style, and skills gained in 6 months.',
      'Hold one 15-minute candid conversation with someone close to the actual work to test your assumptions against ground truth.',
      `Anchored to this hexagram’s caution (${cautionText}), define one clear 90-day checkpoint to evaluate whether the path fits.`,
    ],
    relationship: [
      'Separate observable actions from assumed motives, and voice one core need plainly in calm, non-blaming language.',
      'Name one practical boundary that matters most to you and observe consistent follow-through rather than one-off promises.',
      `Keeping this hexagram’s caution in mind (${cautionText}), give yourself 48 hours of quiet clarity before making any major relational shift.`,
    ],
    wealth_resource: [
      'Cap your downside explicitly so this choice never threatens your 6-month baseline reserve.',
      'Apply a 72-hour cooling window and ask one disinterested, pragmatic peer to stress-test your two riskiest assumptions.',
      `Anchored to this hexagram’s caution (${cautionText}), test a small reversible slice before committing full resources.`,
    ],
    decision_change: [
      'Put "stay the course for 6 months" and "make the shift now" side by side and list the concrete opportunity cost of each.',
      'Run one low-cost, reversible real-world test within 48 hours so tangible feedback replaces mental loops.',
      `Guided by this hexagram’s caution (${cautionText}), pick the single missing fact that would let you decide cleanly.`,
    ],
    inner_clarity: [
      'List the one fixed constraint or deadline in your situation versus the parts you are still assuming.',
      'Identify one reversible, low-cost experiment or conversation you can run within 48 hours to verify the facts.',
      `Keeping this hexagram’s caution in mind (${cautionText}), check which principle will still feel sound three months from now.`,
    ],
  };
  return mapEn[intent];
}

export function validateIChingOutput(
  interp: IChingInterpretation,
  cast: IChingCastResult,
): { valid: true } | { valid: false; violations: string[] } {
  const combined = [
    interp.summary,
    interp.primaryMeaning,
    interp.changingGuidance ?? '',
    ...interp.realityChecks,
    interp.disclaimer,
  ].join('\n');

  const violations = findForbiddenViolations(combined, ICHING_ONLY_FORBIDDEN_PATTERNS, false);

  const primaryTokens = [
    cast.primaryHexagram.name,
    cast.primaryHexagram.pinyin,
    cast.primaryHexagram.keyword,
  ];
  const relatingTokens = cast.relatingHexagram
    ? [
        cast.relatingHexagram.name,
        cast.relatingHexagram.pinyin,
        cast.relatingHexagram.keyword,
      ]
    : [];

  violations.push(
    ...findIChingGroundingViolations({
      summary: interp.summary,
      primaryMeaning: interp.primaryMeaning,
      changingGuidance: interp.changingGuidance,
      movingCount: cast.movingCount,
      primaryTokens,
      relatingTokens,
    }),
  );

  return violations.length === 0 ? { valid: true } : { valid: false, violations };
}

export function buildDeterministicIChingInterpretation(
  cast: IChingCastResult,
  questionText: string,
  locale: Locale = 'en',
): IChingInterpretation {
  const hasMoving = cast.movingCount > 0 && cast.relatingHexagram !== null;
  const cleanedQ = scrubForbiddenTerms(questionText, ICHING_ONLY_FORBIDDEN_PATTERNS, false);
  const safeQ = cleanedQ || (locale === 'zh' ? '你当前所关切的问题' : 'your current question');
  const qSnippet = `${safeQ.slice(0, 80)}${safeQ.length > 80 ? '...' : ''}`;
  const intent = classifyIChingQuestionIntent(questionText);
  const primaryRef = cast.primaryHexagram.classicalRef ?? getHexagramClassicalRef(cast.primaryHexagram.id);
  const relatingRef =
    hasMoving && cast.relatingHexagram
      ? (cast.relatingHexagram.classicalRef ?? getHexagramClassicalRef(cast.relatingHexagram.id))
      : null;

  if (locale === 'zh') {
    const primaryZh = `${cast.primaryHexagram.name}（${cast.primaryHexagram.pinyin}）`;
    const relatingZh = cast.relatingHexagram
      ? `${cast.relatingHexagram.name}（${cast.relatingHexagram.pinyin}）`
      : null;

    const imageNoteZh = primaryRef ? `大象传云「${primaryRef.imageZh}」` : '';
    const guidanceZh = primaryRef
      ? primaryRef.guidanceZh
      : '先看清事物当下的真实结构与节奏，而不必急于强行扭转结果。';
    const cautionZh = primaryRef ? primaryRef.cautionZh : '保持冷静观察，避免在信息不全时情绪化拍板。';

    const primaryMeaning = `本次起卦所得本卦为「${primaryZh}」（主题：${cast.primaryHexagram.keyword}）。${imageNoteZh}针对你询问的「${qSnippet}」，本卦核心提示：${guidanceZh}${cautionZh} 经典取辞依据：${cast.readingRule.texts.map((t) => `${t.type}：「${t.text}」`).join(' ')}`;

    const changingGuidance = hasMoving
      ? `按传统朱熹取辞法则（${cast.readingRule.guide}），本次出现 ${cast.movingCount} 个动爻（第 ${cast.movingLines.map((i) => i + 1).join('、')} 爻），之卦指向「${relatingZh}」。${relatingRef ? `之卦象意「${relatingRef.imageZh}」提示：${relatingRef.guidanceZh}` : ''}请将之卦视作当前条件延续演进时的可能趋势，而非既定结局。`
      : null;

    return {
      summary: hasMoving
        ? `本卦「${primaryZh}」趋向之卦「${relatingZh}」：${primaryRef ? primaryRef.guidanceZh.slice(0, 48) : '聚焦正在松动的关键节点，以稳健试错替代焦虑臆测。'}`
        : `静卦「${primaryZh}」（无动爻）：${primaryRef ? primaryRef.guidanceZh.slice(0, 56) : '立足当下处境、夯实基础，暂不宜频繁改弦更张。'}`,
      primaryMeaning,
      changingGuidance,
      realityChecks: buildIntentRealityChecks(intent, cautionZh, 'zh'),
      disclaimer: '基于传统朱熹《易学启蒙》取辞法则的文化哲学参考，旨在理清思绪与视角，不构成未来预言或医疗理财建议。',
    };
  }

  const primary = `${cast.primaryHexagram.pinyin} (${cast.primaryHexagram.keyword})`;
  const relating = cast.relatingHexagram
    ? `${cast.relatingHexagram.pinyin} (${cast.relatingHexagram.keyword})`
    : null;

  const leggeAnchor = primaryRef
    ? `Classical Judgment (Legge, 1882): "${primaryRef.leggeJudgment}" Great Image: ${primaryRef.imageEn}`
    : `Classical text anchor: ${cast.readingRule.texts.map((t) => t.text).join(' ')}`;
  const guidanceEn = primaryRef
    ? primaryRef.guidanceEn
    : 'Notice the current shape of your situation without forcing an outcome prematurely.';
  const cautionEn = primaryRef
    ? primaryRef.cautionEn
    : 'Verify assumptions calmly before locking in irreversible commitments.';

  const primaryMeaning = `Your cast produced ${primary} (${cast.primaryHexagram.name}). ${leggeAnchor} Applied to "${qSnippet}": ${guidanceEn} ${cautionEn}`;

  const changingGuidance = hasMoving
    ? `Moving line rule (${cast.readingRule.guide}): ${cast.movingCount} line(s) shifted (${cast.movingLines.map((i) => i + 1).join(', ')}), pointing toward ${relating}. ${relatingRef ? `Relating hexagram perspective (${relatingRef.imageEn}): ${relatingRef.guidanceEn} ` : ''}Treat the shifted hexagram strictly as a possible direction if current conditions continue to evolve.`
    : null;

  return {
    summary: hasMoving
      ? `${primary} shifting toward ${relating}: ${primaryRef ? primaryRef.guidanceEn : 'focus on what is already moving, and test assumptions calmly.'}`
      : `${primary} (no changing lines): ${primaryRef ? primaryRef.guidanceEn : 'stay anchored to the present situation rather than chasing external pivots.'}`,
    primaryMeaning,
    changingGuidance,
    realityChecks: buildIntentRealityChecks(intent, cautionEn, 'en'),
    disclaimer: 'Cultural reflection based on traditional Zhu Xi text-selection rules and public-domain Legge (1882) reference; intended to clarify perspective, not predict outcomes.',
  };
}

export async function generateIChingInterpretation(params: {
  sessionId: string;
  cast: IChingCastResult;
  questionText: string;
  locale?: Locale;
  forceFailForTest?: boolean;
}): Promise<IChingInterpretation> {
  if (params.forceFailForTest) {
    throw new Error('Injected LLM timeout on I Ching interpretation');
  }

  const locale = params.locale ?? 'en';
  const resolved = resolveLanguageModel('free');

  if (!resolved) {
    const fallback = buildDeterministicIChingInterpretation(params.cast, params.questionText, locale);
    const check = validateIChingOutput(fallback, params.cast);
    if (!check.valid) {
      throw new Error(`I Ching fallback validator failed: ${check.violations.join('; ')}`);
    }
    await recordLlmCall({
      refType: 'iching',
      refId: params.sessionId,
      section: 'iching_reading',
      model: 'deterministic-template',
      promptTokens: 0,
      completionTokens: 0,
      costMicros: 0,
      status: 'fallback',
    });
    return fallback;
  }

  const { model, modelId } = resolved;
  const questionIntent = classifyIChingQuestionIntent(params.questionText);
  const primaryRef =
    params.cast.primaryHexagram.classicalRef ?? getHexagramClassicalRef(params.cast.primaryHexagram.id);
  const relatingRef =
    params.cast.relatingHexagram
      ? (params.cast.relatingHexagram.classicalRef ?? getHexagramClassicalRef(params.cast.relatingHexagram.id))
      : null;

  const systemPrompt =
    locale === 'zh'
      ? [
          '你是一位兼具传统周易朱熹《易学启蒙》功底与现代理性决策思维的文化解读者，正在用冷静、精准、非宿命论的简体中文回应用户的「一事一问」。',
          '【真实性与正确性红线】严格以输入的本卦（primaryHexagram）、大象传/古典指引（primaryClassicalRef）、朱熹取辞规则与原辞（readingRule）为唯一依据；必须在 summary 与 primaryMeaning 中明确点出本卦卦名与核心象意；当 movingCount === 0 时，changingGuidance 必须严格为空字符串 "" 且绝对不要臆造或讨论变卦；当 movingCount > 0 时，changingGuidance 必须紧扣动爻与之卦（relatingHexagram）给出趋势推演。严禁做出必然成功/必然发财/注定复合或分手等宿命论断，严禁推销改运物品，切勿原样复述用户提问中的违禁命理或宿命词汇，不提供医疗或投资建议。',
          '【独特性与针对性】结合用户具体问题（question）与问题类型（questionIntent），把卦象结构直接映射到用户当下的真实两难，给出 2–4 条可在 48–72 小时内验证的务实行动核查（realityChecks），拒绝空泛心灵鸡汤。',
          '严格只输出一个合法 JSON 对象（不要使用 null），必须包含且仅包含以下 5 个字段：',
          '- summary (字符串，20~400字): 核心结论摘要（须点明本卦卦名）',
          '- primaryMeaning (字符串，40~1000字): 结合大象传与朱熹取辞原辞对用户问题的深度结构剖析',
          '- changingGuidance (字符串): movingCount === 0 时必须返回空字符串 ""；有动爻时填 40~700 字紧扣动爻与之卦的趋势提示',
          '- realityChecks (字符串数组，2~4 条，每条 10~200字): 紧贴用户具体问题的 48–72 小时可检验行动核查',
          '- disclaimer (字符串，10~200字): 文化哲学参考免责说明',
        ].join('\n')
      : [
          'You are a grounded I Ching cultural interpreter uniting classical Zhu Xi reading rules (and public-domain James Legge 1882 references) with clear modern decision reflection.',
          'AUTHENTICITY & ACCURACY: Rely strictly on primaryHexagram, primaryClassicalRef (Legge Judgment & Great Image), and readingRule. You MUST explicitly reference the primary hexagram name/pinyin/keyword in summary or primaryMeaning. When movingCount === 0, changingGuidance MUST be an empty string "" and you must discuss ONLY the primary hexagram. When movingCount > 0, changingGuidance MUST substantively reference the relatingHexagram and moving lines. NEVER promise guaranteed outcomes (wealth, marriage, cure, success) or echo forbidden/fatalistic wording from the user’s question verbatim; no medical or financial advice.',
          'UNIQUENESS & RELEVANCE: Map the exact hexagram structure onto the user’s concrete question and questionIntent, delivering 2-4 crisp 48-72 hour realityChecks tailored to their situation—zero fortune-cookie clichés.',
          'Return strictly one valid JSON object (no null values) with ONLY these 5 keys:',
          '- summary (string, 20-400 chars; must reference primary hexagram)',
          '- primaryMeaning (string, 40-1000 chars; weave Legge Judgment, Great Image, and Zhu Xi text anchor directly into the user’s dilemma)',
          '- changingGuidance (string: strictly "" when movingCount === 0; 40-800 chars referencing relatingHexagram/moving lines when movingCount > 0)',
          '- realityChecks (array of 2-4 strings, 10-200 chars each; concrete 48-72 hour tests tailored to questionIntent)',
          '- disclaimer (string, 10-200 chars)',
        ].join('\n');

  let lastErr: unknown = null;
  let previousViolations: string[] = [];

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const promptPayload: Record<string, unknown> = {
        language: locale === 'zh' ? 'Simplified Chinese (简体中文)' : 'English',
        question: params.questionText,
        questionIntent,
        movingCount: params.cast.movingCount,
        movingLinesOneIndexed: params.cast.movingLines.map((i) => i + 1),
        primaryHexagram: params.cast.primaryHexagram,
        primaryClassicalRef: primaryRef,
        relatingHexagram: params.cast.relatingHexagram,
        relatingClassicalRef: relatingRef,
        readingRule: params.cast.readingRule,
      };
      if (previousViolations.length > 0) {
        promptPayload.correctionRequired = {
          instruction:
            'Your previous output failed verification. Fix ALL of the following issues strictly while staying grounded in the exact cast:',
          violations: previousViolations,
        };
      }

      const res = await generateText({
        model,
        maxOutputTokens: 3072,
        temperature: attempt === 1 ? 0.55 : 0.25,
        output: Output.object({ schema: IChingInterpSchema }),
        system: systemPrompt,
        prompt: JSON.stringify(promptPayload),
      });

      const usage = res.usage;
      const promptTokens = usage?.inputTokens ?? 0;
      const completionTokens = usage?.outputTokens ?? 0;
      const costMicros = Math.round(promptTokens * 0.1 + completionTokens * 0.4);

      if (!res.output) {
        await recordLlmCall({
          refType: 'iching',
          refId: params.sessionId,
          section: 'iching_reading',
          model: modelId,
          promptTokens,
          completionTokens,
          costMicros,
          status: 'error',
        });
        previousViolations = ['Empty LLM output; return all 5 required JSON fields cleanly.'];
        throw new Error('Empty LLM response for I Ching reading');
      }

      const rawCg = res.output.changingGuidance.trim();
      const candidate: IChingInterpretation = {
        ...res.output,
        changingGuidance: rawCg.length === 0 ? null : rawCg,
      };

      const check = validateIChingOutput(candidate, params.cast);
      if (!check.valid) {
        previousViolations = check.violations;
        await recordLlmCall({
          refType: 'iching',
          refId: params.sessionId,
          section: 'iching_reading',
          model: modelId,
          promptTokens,
          completionTokens,
          costMicros,
          status: 'val_failed',
        });
        throw new Error(`I Ching validator failed: ${check.violations.join('; ')}`);
      }

      await recordLlmCall({
        refType: 'iching',
        refId: params.sessionId,
        section: 'iching_reading',
        model: modelId,
        promptTokens,
        completionTokens,
        costMicros,
        status: 'ok',
      });

      return candidate;
    } catch (err) {
      lastErr = err;
      if (process.env.NODE_ENV !== 'test') {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[iching-interpret] attempt ${attempt}/2 failed (${modelId}): ${msg}`);
      }
    }
  }

  throw lastErr;
}
