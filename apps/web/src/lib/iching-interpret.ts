import type { IChingCastResult } from '@iching/core';
import { Output, generateText } from 'ai';
import { z } from 'zod';
import { resolveLanguageModel } from './ai-provider';
import type { Locale } from './i18n';
import { recordLlmCall } from './store';
import type { IChingInterpretation } from './iching-store';

const IChingInterpSchema = z.object({
  summary: z.string().min(20).max(500),
  primaryMeaning: z.string().min(40).max(1200),
  changingGuidance: z.string().max(900).nullable(),
  realityChecks: z.array(z.string().min(10).max(240)).min(2).max(4),
  disclaimer: z.string().min(10).max(240),
});

export function buildDeterministicIChingInterpretation(
  cast: IChingCastResult,
  questionText: string,
  locale: Locale = 'en',
): IChingInterpretation {
  const hasMoving = cast.movingCount > 0 && cast.relatingHexagram !== null;
  const qSnippet = `${questionText.slice(0, 80)}${questionText.length > 80 ? '...' : ''}`;

  if (locale === 'zh') {
    const primaryZh = `${cast.primaryHexagram.name}（${cast.primaryHexagram.pinyin}）`;
    const relatingZh = cast.relatingHexagram
      ? `${cast.relatingHexagram.name}（${cast.relatingHexagram.pinyin}）`
      : null;

    const primaryMeaning = `本次起卦所得本卦为「${primaryZh}」（主题：${cast.primaryHexagram.keyword}）。结合你所询问的问题「${qSnippet}」，周易本卦提示你先看清事物当下的真实结构与节奏，而不必急于强行扭转结果。经典取辞依据：${cast.readingRule.texts.map((t) => `${t.type}：「${t.text}」`).join(' ')}`;

    const changingGuidance = hasMoving
      ? `按传统朱熹取辞法则（${cast.readingRule.guide}），本次出现 ${cast.movingCount} 个动爻（第 ${cast.movingLines.map((i) => i + 1).join('、')} 爻），之卦指向「${relatingZh}」。请将之卦视作当前条件延续演进时的可能趋势，而非既定结局。`
      : null;

    return {
      summary: hasMoving
        ? `本卦「${primaryZh}」趋向之卦「${relatingZh}」：聚焦正在松动的关键节点，并以稳健试错替代焦虑臆测。`
        : `静卦「${primaryZh}」（无动爻）：当前重心在于立足当下处境、夯实基础，暂不宜频繁改弦更张。`,
      primaryMeaning,
      changingGuidance,
      realityChecks: [
        '写下这件事里真正不可改变的硬性约束（如时间节点或资源上限），再区分哪些只是自己当前的心理假设。',
        '设计一个可在 48 小时内完成、且成本可逆的小规模验证对话或试探动作，用现实反馈替代空想。',
        '站在三个月后的视角回看：哪条决策原则即便短期有波动，长期看依然站得住脚？',
      ],
      disclaimer: '基于传统朱熹《易学启蒙》取辞法则的文化哲学参考，旨在理清思绪与视角，不构成未来预言或医疗理财建议。',
    };
  }

  const primary = `${cast.primaryHexagram.pinyin} (${cast.primaryHexagram.keyword})`;
  const relating = cast.relatingHexagram
    ? `${cast.relatingHexagram.pinyin} (${cast.relatingHexagram.keyword})`
    : null;

  const primaryMeaning = `Your cast produced ${primary} (${cast.primaryHexagram.name}). In classical Zhouyi reflection, "${cast.primaryHexagram.keyword}" invites you to notice the current shape of your situation around "${qSnippet}"—without forcing an outcome prematurely. Classical text anchor: ${cast.readingRule.texts.map((t) => t.text).join(' ')}`;

  const changingGuidance = hasMoving
    ? `Moving line rule (${cast.readingRule.guide}): ${cast.movingCount} line(s) shifted (${cast.movingLines.map((i) => i + 1).join(', ')}), pointing toward ${relating}. Treat the shifted hexagram strictly as a possible direction if current conditions continue to evolve.`
    : null;

  return {
    summary: hasMoving
      ? `${primary} shifting toward ${relating}: focus on what is already moving, and test assumptions calmly.`
      : `${primary} (no changing lines): stay anchored to the present situation rather than chasing external pivots.`,
    primaryMeaning,
    changingGuidance,
    realityChecks: [
      'List the one concrete constraint or deadline in your situation that is fixed versus the part you are still assuming.',
      'Identify one reversible, low-cost experiment or conversation you can run within 48 hours to verify the facts.',
      'Check what decision criteria would still feel sound three months from now regardless of short-term pressure.',
    ],
    disclaimer: 'Cultural reflection based on traditional Zhu Xi text-selection rules; intended to clarify perspective, not predict outcomes.',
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

  const systemPrompt =
    locale === 'zh'
      ? [
          '请使用冷静、温和、易懂的简体中文，严格按照朱熹取辞法则提供易经文化与自我反思解读。禁止做出宿命论断或医疗理财建议。',
          '严格只输出一个合法 JSON 对象，必须包含且仅包含以下 5 个字段：',
          '- summary (字符串，20~400字): 核心结论摘要',
          '- primaryMeaning (字符串，40~1000字): 本卦及取辞依据解读',
          '- changingGuidance (字符串或 null): 当 movingCount === 0 时必须严格为 null 且仅解读本卦；有动爻时填 40~700 字变爻提示',
          '- realityChecks (字符串数组，2~4 条，每条 10~200字): 务实可检验的行动核查建议',
          '- disclaimer (字符串，10~200字): 文化参考免责说明',
        ].join('\n')
      : [
          'You provide calm, plain-English cultural self-reflection grounded in Zhu Xi I Ching reading rules. Never predict fate or give medical/financial advice.',
          'Return strictly one valid JSON object with ONLY these 5 keys:',
          '- summary (string, 20-400 chars)',
          '- primaryMeaning (string, 40-1000 chars)',
          '- changingGuidance (string up to 800 chars, or strictly null when movingCount === 0 in which case discuss ONLY the primary hexagram)',
          '- realityChecks (array of 2-4 strings, 10-200 chars each)',
          '- disclaimer (string, 10-200 chars)',
        ].join('\n');

  const res = await generateText({
    model,
    maxOutputTokens: 3072,
    output: Output.object({ schema: IChingInterpSchema }),
    system: systemPrompt,
    prompt: JSON.stringify({
      language: locale === 'zh' ? 'Simplified Chinese (简体中文)' : 'English',
      question: params.questionText,
      movingCount: params.cast.movingCount,
      primaryHexagram: params.cast.primaryHexagram,
      relatingHexagram: params.cast.relatingHexagram,
      readingRule: params.cast.readingRule,
    }),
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
    throw new Error('Empty LLM response for I Ching reading');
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

  return {
    ...res.output,
    changingGuidance: params.cast.movingCount === 0 ? null : res.output.changingGuidance,
  };
}
