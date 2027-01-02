import type {
  MonthlyCycleFact,
  TimingChapterEvidence,
  TimingInterpretationEvidence,
} from '@iching/core';
import { Output, generateText } from 'ai';
import { z } from 'zod';
import {
  isRetryableUpstreamModelError,
  resolveFallbackLanguageModel,
  resolveLanguageModel,
  resolvePaidChapterTier,
} from './ai-provider';
import { getDayMasterProfile } from './bazi-trait-bank';
import {
  formatFocusContextForPrompt,
  formatFocusTopicsLabel,
  type FocusContext,
} from './focus-context';
import { ELEMENT_ZH, STEM_ELEMENT_ZH, type Locale } from './i18n';
import {
  TIMING_ONLY_FORBIDDEN_PATTERNS,
  findForbiddenViolations,
  findGroundingViolations,
  findMonthlyGuidanceViolations,
} from './report-guardrails';
import { recordLlmCall, type StoredFreeProfile } from './store';
import type {
  PaidChapterSubsection,
  PaidReportChapter,
  TimingMonthlyCard,
} from './store-commercial';

export const TIMING_REPORT_TEMPLATE_VERSION = 'timing-v1.0.0';

export interface PriorChapterSummary {
  chapter: number;
  title: string;
  coreTakeaway: string;
  keywords?: string[];
  usedAdvice: string[];
  usedScenario?: string;
}

const TimingSubsectionSchema = z.object({
  heading: z.string().min(2).max(120),
  content: z.string().min(20).max(2000),
});

const TimingMonthlyGuidanceItemSchema = z.object({
  index: z.number().int().min(1).max(12),
  focus: z.string().min(8).max(280),
  precaution: z.string().min(8).max(280),
});

/**
 * Strict JSON Schema compliant (all properties required, zero null unions) for
 * both Google Gemini OpenAI endpoint (`strictJsonSchema: true`) and DeepSeek (`json_object`).
 */
export const TimingChapterOutputSchema = z.object({
  title: z.string().min(4).max(160),
  coreTakeaway: z.string().min(8).max(360),
  evidenceAnchors: z.array(z.string().min(2).max(160)).min(1).max(6),
  body: z.string().min(40).max(4000),
  subsections: z.array(TimingSubsectionSchema).min(1).max(5),
  monthlyGuidance: z.array(TimingMonthlyGuidanceItemSchema).max(6),
  actionableAdvice: z.array(z.string().min(6).max(360)).min(1).max(5),
  reflectionQuestions: z.array(z.string().min(4).max(320)).min(1).max(6),
});

const ZH_TIMING_TITLES: Record<number, string> = {
  1: '第一章 本命精华底色与核心杠杆',
  2: '第二章 本年流年总纲与跨年主题',
  3: '第三章 近半年逐月节律与注意事项（第 1–6 流月）',
  4: '第四章 后半年逐月节律与注意事项（第 7–12 流月）',
  5: '第五章 全年避坑清单、优先事项与历法口径',
};

function collectTimingValidationText(chapter: PaidReportChapter): string {
  const parts: string[] = [chapter.title];
  if (chapter.coreTakeaway) parts.push(chapter.coreTakeaway);
  if (chapter.evidenceAnchors?.length) parts.push(...chapter.evidenceAnchors);
  parts.push(chapter.body);
  if (chapter.subsections?.length) {
    for (const sub of chapter.subsections) {
      parts.push(sub.heading, sub.content);
    }
  }
  if (chapter.monthlyCards?.length) {
    for (const card of chapter.monthlyCards) {
      parts.push(card.ganZhi, card.jieName, card.tenGodLabel, card.focus, card.precaution);
    }
  }
  if (chapter.actionableAdvice?.length) parts.push(...chapter.actionableAdvice);
  if (chapter.reflectionQuestions?.length) parts.push(...chapter.reflectionQuestions);
  return parts.join('\n');
}

function buildTimingGroundingTokens(
  chEv: TimingChapterEvidence,
  evidence: TimingInterpretationEvidence,
): { dayMasterTokens: string[]; chapterFactTokens: string[] } {
  const dayMasterTokens: string[] = [];
  if (evidence.dayMaster) {
    dayMasterTokens.push(evidence.dayMaster.stemZh);
    const shortEn = evidence.dayMaster.stemEn.split('(')[0].trim();
    if (shortEn) dayMasterTokens.push(shortEn);
    const elZh = STEM_ELEMENT_ZH[evidence.dayMaster.stemZh];
    if (elZh) dayMasterTokens.push(`${evidence.dayMaster.stemZh}${elZh}`);
  }

  const chapterFactTokens: string[] = [];
  const almanac = evidence.almanac;
  if (almanac) {
    if (chEv.chapter === 2 || chEv.chapter === 5) {
      chapterFactTokens.push(almanac.currentYear.ganZhi, String(almanac.currentYear.solarYear));
      if (almanac.nextYear) {
        chapterFactTokens.push(almanac.nextYear.ganZhi, String(almanac.nextYear.solarYear));
      }
    } else if (chEv.chapter === 3) {
      for (const m of almanac.rollingMonths.slice(0, 6)) {
        chapterFactTokens.push(m.ganZhi, m.jieNameZh, m.jieNameEn.split('(')[0].trim());
      }
    } else if (chEv.chapter === 4) {
      for (const m of almanac.rollingMonths.slice(6, 12)) {
        chapterFactTokens.push(m.ganZhi, m.jieNameZh, m.jieNameEn.split('(')[0].trim());
      }
    }
  }
  return { dayMasterTokens, chapterFactTokens };
}

export function validateTimingChapterOutput(
  chapter: PaidReportChapter,
  evidence: TimingInterpretationEvidence,
  options?: {
    chEv?: TimingChapterEvidence;
    rawMonthlyGuidance?: Array<{ index: number; focus: string; precaution: string }>;
    expectedMonthIndices?: number[];
  },
): { valid: true } | { valid: false; violations: string[] } {
  const text = collectTimingValidationText(chapter);
  const violations = findForbiddenViolations(
    text,
    TIMING_ONLY_FORBIDDEN_PATTERNS,
    evidence.hourPillarOmitted,
  );
  if (options?.chEv) {
    const { dayMasterTokens, chapterFactTokens } = buildTimingGroundingTokens(options.chEv, evidence);
    violations.push(
      ...findGroundingViolations({
        text,
        evidenceAnchors: chapter.evidenceAnchors,
        dayMasterTokens,
        chapterFactTokens,
      }),
    );
  }
  if (options?.expectedMonthIndices && options.expectedMonthIndices.length > 0) {
    violations.push(
      ...findMonthlyGuidanceViolations(options.rawMonthlyGuidance, options.expectedMonthIndices),
    );
  }
  return violations.length === 0 ? { valid: true } : { valid: false, violations };
}

function defaultMonthFocusAndPrecaution(
  m: MonthlyCycleFact,
  locale: Locale,
): { focus: string; precaution: string } {
  const firstInteraction = m.natalInteractions[0];
  const firstStemInter = m.stemInteractions?.[0];
  const firstPillarDyn = m.pillarDynamics?.[0];
  const firstOverlap = m.annualMonthOverlap?.[0];

  if (locale === 'zh') {
    const tg = m.tenGodZh;
    const focusMap: Record<string, string> = {
      比肩: `围绕「${m.ganZhi}·比肩」主题推进独立负责的核心事项，适合与同频伙伴清晰分工。`,
      劫财: `借「${m.ganZhi}·劫财」行动力做主动拓展与外部协作，把精力聚焦在边界明确的共同目标上。`,
      食神: `顺应「${m.ganZhi}·食神」节奏打磨专业作品、内容表达与生活节律修复，靠质感建立口碑。`,
      伤官: `借「${m.ganZhi}·伤官」锐度重构旧流程、提出差异化新方案并做小步原型验证。`,
      偏财: `把握「${m.ganZhi}·偏财」资源流动窗，适合小步快跑的渠道拓展与务实价值交换。`,
      正财: `立足「${m.ganZhi}·正财」回归扎实交付、现金流梳理与基础盘沉淀。`,
      七杀: `集中「${m.ganZhi}·七杀」攻坚火力啃下一项关键硬骨头，用里程碑拆解高压任务。`,
      正官: `借「${m.ganZhi}·正官」秩序感确立权责边界、对齐长期承诺与专业规范。`,
      偏印: `利用「${m.ganZhi}·偏印」沉静洞察做深度研究、独立复盘与非共识策略推演。`,
      正印: `借「${m.ganZhi}·正印」蓄能期系统充电、沉淀方法论并向信任的前辈/伙伴请益。`,
    };
    const stemBonusZh =
      firstStemInter?.kind === 'combine' && firstStemInter.involvesDayMaster
        ? `（${firstStemInter.labelZh}，机会与协作牵引感增强）`
        : '';
    const baseFocus = `${focusMap[tg] ?? `围绕「${m.ganZhi}·${tg}」推进当月重点任务。`}${stemBonusZh}`;

    const signalsZh: string[] = [];
    if (firstPillarDyn) signalsZh.push(firstPillarDyn.labelZh);
    else if (firstInteraction) signalsZh.push(firstInteraction.labelZh);
    if (firstOverlap) signalsZh.push(firstOverlap.labelZh);
    if (firstStemInter?.kind === 'clash') signalsZh.push(firstStemInter.labelZh);
    const signalPrefix = signalsZh.length > 0 ? `本月${signalsZh.join('；')}，` : '';

    const precaution =
      m.rhythmTag === 'active_shift'
        ? `${signalPrefix}日程变动或沟通摩擦概率升高，重要承诺务必书面确认并预留 72 小时冷静期，避免情绪上头仓促拍板。`
        : m.rhythmTag === 'harmony_support'
          ? `${signalPrefix}协作顺滑、外部邀约增多，需防范过度承诺或分散带宽，优先守住 1–2 个高复利里程碑。`
          : `${signalPrefix}整体节奏平稳，注意防范“缺乏紧迫感而拖延重要维护事项”，建议每周固定复盘一次进度。`;
    return { focus: baseFocus, precaution };
  }

  const tgShort = m.tenGodEn.split('(')[0].trim();
  const focusMapEn: Record<string, string> = {
    Friend: `Lean into ${m.ganZhi} (${tgShort}) to advance self-owned deliverables with clean peer boundaries.`,
    'Rob Wealth': `Channel ${m.ganZhi} (${tgShort}) initiative into active outreach with explicit ownership terms.`,
    'Eating God': `Use ${m.ganZhi} (${tgShort}) for craft quality, steady creative output, and sustainable daily pacing.`,
    'Hurting Officer': `Apply ${m.ganZhi} (${tgShort}) momentum to redesign stale workflows and prototype original ideas.`,
    'Indirect Wealth': `Explore practical ${m.ganZhi} (${tgShort}) opportunities and network exchanges with capped downside.`,
    'Direct Wealth': `Focus ${m.ganZhi} (${tgShort}) energy on reliable execution, clean budgeting, and core deliverables.`,
    'Seven Killings': `Direct ${m.ganZhi} (${tgShort}) intensity at one demanding bottleneck with structured recovery buffers.`,
    'Direct Officer': `Use ${m.ganZhi} (${tgShort}) structure to formalize expectations, governance, and durable commitments.`,
    'Indirect Resource': `Protect deep-work blocks under ${m.ganZhi} (${tgShort}) for research, synthesis, and strategy.`,
    'Direct Resource': `Invest ${m.ganZhi} (${tgShort}) in learning, mentorship conversations, and restoring baseline reserves.`,
  };
  const stemBonusEn =
    firstStemInter?.kind === 'combine' && firstStemInter.involvesDayMaster
      ? ` (${firstStemInter.labelEn} adds noticeable pull toward collaboration).`
      : '';
  const baseFocus = `${focusMapEn[tgShort] ?? `Anchor ${m.ganZhi} around ${tgShort} priorities.`}${stemBonusEn}`;

  const signalsEn: string[] = [];
  if (firstPillarDyn) signalsEn.push(firstPillarDyn.labelEn);
  else if (firstInteraction) signalsEn.push(firstInteraction.labelEn);
  if (firstOverlap) signalsEn.push(firstOverlap.labelEn);
  if (firstStemInter?.kind === 'clash') signalsEn.push(firstStemInter.labelEn);
  const signalPrefixEn = signalsEn.length > 0 ? `${signalsEn.join('; ')} — ` : '';

  const precaution =
    m.rhythmTag === 'active_shift'
      ? `${signalPrefixEn}expect faster shifts or friction; confirm key terms in writing and apply a 72-hour pause on irreversible calls.`
      : m.rhythmTag === 'harmony_support'
        ? `${signalPrefixEn}collaboration flows smoothly, so guard against over-committing your calendar beyond 1–2 core milestones.`
        : `${signalPrefixEn}steady cadence; watch out for quiet procrastination on maintenance work and run a brief weekly check-in.`;
  return { focus: baseFocus, precaution };
}

function buildMonthlyCards(
  months: MonthlyCycleFact[],
  locale: Locale,
  llmGuidance?: Array<{ index: number; focus: string; precaution: string }>,
): TimingMonthlyCard[] {
  const byIndex = new Map((llmGuidance ?? []).map((g) => [g.index, g]));
  return months.map((m) => {
    const fallback = defaultMonthFocusAndPrecaution(m, locale);
    const llm = byIndex.get(m.index);
    const focus = llm?.focus?.trim() || fallback.focus;
    const precaution = llm?.precaution?.trim() || fallback.precaution;
    return {
      index: m.index,
      ganZhi: m.ganZhi,
      jieName: locale === 'zh' ? m.jieNameZh : m.jieNameEn.split('(')[0].trim(),
      dateRange: `${m.startDate} ~ ${m.endDate}`,
      tenGodLabel:
        locale === 'zh'
          ? `${m.tenGodZh} · ${ELEMENT_ZH[m.stemElement]}/${ELEMENT_ZH[m.branchElement]}`
          : `${m.tenGodEn.split('(')[0].trim()} · ${m.stemElement}/${m.branchElement}`,
      rhythmTag: m.rhythmTag,
      focus,
      precaution,
    };
  });
}

export function buildDeterministicTimingChapter(
  chEv: TimingChapterEvidence,
  evidence: TimingInterpretationEvidence,
  lockedSample: StoredFreeProfile,
  locale: Locale,
  focusContext?: FocusContext,
): PaidReportChapter {
  const almanac = evidence.almanac!;
  const scopePrefixZh = evidence.hourPillarOmitted ? '【三柱稳定核验版 · 聚焦年/月/日 6 字】' : '';
  const scopePrefixEn = evidence.hourPillarOmitted ? '[Verified 3-Pillar Scope · Year, Month & Day Pillars] ' : '';
  const dmProfile = getDayMasterProfile(evidence.dayMaster?.stemZh);
  const dayPillarCard = evidence.knowledgeCards?.find((c) => c.category === 'day_pillar');
  const climateCard = evidence.knowledgeCards?.find((c) => c.category === 'seasonal_climate');
  const focusLabel = formatFocusTopicsLabel(focusContext, locale);

  if (locale === 'zh') {
    const dmZh = evidence.dayMaster
      ? `${evidence.dayMaster.stemZh}${STEM_ELEMENT_ZH[evidence.dayMaster.stemZh] ?? ''}`
      : '个人日主';
    const title = ZH_TIMING_TITLES[chEv.chapter] ?? chEv.title;
    const curYr = almanac.currentYear;
    const nxtYr = almanac.nextYear;

    if (chEv.chapter === 1) {
      const sigs = (chEv.allowedFacts?.structuralSignaturesZh as string[] | undefined) ?? [];
      return {
        chapter: 1,
        title,
        coreTakeaway: `在看流年流月前，先锚定你的「${dmZh} · ${dmProfile.archetypeZh}」底色——外部时间节律始终是通过这套结构产生共鸣。`,
        evidenceAnchors: [
          `日主：${dmZh}（${dmProfile.archetypeZh}）`,
          `基准日期：${almanac.asOfDate}`,
          evidence.hourPillarOmitted ? '核验范围：3 柱 / 6 字' : '核验范围：4 柱 / 8 字',
        ],
        body: `${scopePrefixZh}本节浓缩你本命结构中最具实用价值的精华，并与购前锁定画像「${lockedSample.profileContent.headline}」保持完全一致。${dayPillarCard ? `你的日柱呈现「${dayPillarCard.titleZh}」意象：${dayPillarCard.classicalImageZh}` : lockedSample.profileContent.dayMasterSummary}${sigs[0] ? `核心结构坐标：${sigs[0]}。` : ''}`,
        subsections: [
          {
            heading: '核心优势杠杆（顺风月如何放大）',
            content: `${lockedSample.profileContent.coreStrength} 结合「${dmZh}」回血方式：${dmProfile.rechargeZh}`,
          },
          {
            heading: '高频盲区预警（变动月如何止损）',
            content: `${lockedSample.profileContent.everydayTension} 在接下来 12 个节气流月中，凡遇到节奏偏快的变动月份，最先要留意的正是「${dmZh}」的压力翻转点：${dmProfile.stressFlipZh}`,
          },
        ],
        actionableAdvice: [
          `把「${dmZh}」核心优势当成未来 12 个月的主发力点，不跟风切换陌生赛道。`,
          dmProfile.experimentZh,
        ],
        reflectionQuestions: [
          `过去一年里，哪一次顺利推进最直接体现了你「${dmZh}」的顺势发力方式？`,
        ],
      };
    }

    if (chEv.chapter === 2) {
      const curInter = [
        ...(curYr.pillarDynamics ?? []).map((d) => d.labelZh),
        ...(curYr.stemInteractions ?? []).map((s) => s.labelZh),
        ...curYr.natalInteractions.map((i) => i.labelZh),
      ].join('；') || '与原局干支无强烈冲害，整体偏向平顺展开';
      const nxtInter = nxtYr
        ? [
            ...(nxtYr.pillarDynamics ?? []).map((d) => d.labelZh),
            ...(nxtYr.stemInteractions ?? []).map((s) => s.labelZh),
            ...nxtYr.natalInteractions.map((i) => i.labelZh),
          ].join('；') || '与原局干支互动温和，适合稳步切换节奏'
        : '';

      return {
        chapter: 2,
        title,
        coreTakeaway: nxtYr
          ? `当前处于 ${curYr.solarYear} ${curYr.ganZhi}年（${curYr.tenGodZh}主调），并将于 ${nxtYr.liChunDate} 立春切入 ${nxtYr.solarYear} ${nxtYr.ganZhi}年（${nxtYr.tenGodZh}主调），核心课题是从收尾整理平稳过渡到新周期部署。`
          : `本年度 ${curYr.solarYear} ${curYr.ganZhi}年以「${curYr.tenGodZh}」为核心主题，顺着「${dmZh}」节奏聚焦 2–3 件主线更省力。`,
        evidenceAnchors: [
          `当前流年：${curYr.solarYear} ${curYr.ganZhi}（${curYr.tenGodZh}）`,
          ...(nxtYr ? [`跨年立春：${nxtYr.liChunDate} → ${nxtYr.ganZhi}（${nxtYr.tenGodZh}）`] : []),
          `日主：${dmZh}`,
        ],
        body: `${scopePrefixZh}本年流年按天文立春精确界定。${curYr.solarYear} ${curYr.ganZhi}年天干呈现「${curYr.tenGodZh}」（纳音${curYr.naYin}），地支主气引动「${curYr.mainHiddenTenGodZh}」；${nxtYr ? `随着 ${nxtYr.liChunDate} 立春交节，将切换至 ${nxtYr.solarYear} ${nxtYr.ganZhi}年（${nxtYr.tenGodZh} / 地支主气${nxtYr.mainHiddenTenGodZh}），` : ''}以下从确定性干支关系拆解你的年度发力与防护重点。`,
        subsections: [
          {
            heading: `${curYr.solarYear} ${curYr.ganZhi}年核心主题与原局互动`,
            content: `本年天干「${curYr.tenGodZh}」决定了外部最容易推到你面前的任务类型，干支与原局的完整互动为：${curInter}。请将“相冲/相害/相刑”理解为需要主动调整结构与沟通方式的提醒，而非消极宿命。`,
          },
          {
            heading: nxtYr ? `${nxtYr.solarYear} ${nxtYr.ganZhi}年跨年衔接（${nxtYr.liChunDate} 立春起）` : '年度核心节奏分配原则',
            content: nxtYr
              ? `${nxtYr.liChunDate} 立春后进入 ${nxtYr.ganZhi}年，主题切换为「${nxtYr.tenGodZh}」（原局互动：${nxtInter}）。建议在立春前完成旧项目的阶段性复盘与清理，立春后再集中推进新周期的目标。`
              : `围绕「${curYr.tenGodZh}」主题，将全年目标收拢为 2–3 件可量化交付的关键事项，减少在非核心事务上的分散消耗。`,
          },
        ],
        actionableAdvice: [
          nxtYr
            ? `在 ${nxtYr.liChunDate} 立春前后预留一次半天复盘，明确哪些旧承诺需要体面收尾，哪些新方向值得投入。`
            : `每季度对照 ${curYr.ganZhi} 年「${curYr.tenGodZh}」主题复盘一次，确保精力优先分配给高复利事项。`,
          focusLabel
            ? `结合你当下重点关注的「${focusLabel}」，把年度核心动作拆成 2 个可衡量里程碑，在变动留心月优先守稳底线、在顺行月集中推进。`
            : '遇到与原局产生相冲/相刑/天克地冲的节点时，优先通过书面确认、拆分步骤和预留缓冲时间来降低摩擦。',
        ],
        reflectionQuestions: [
          `面对当前 ${curYr.ganZhi} 年「${curYr.tenGodZh}」流年主题，你最想在接下来 12 个月里夯实哪一项长期能力？`,
        ],
      };
    }

    if (chEv.chapter === 3 || chEv.chapter === 4) {
      const slice = chEv.chapter === 3 ? almanac.rollingMonths.slice(0, 6) : almanac.rollingMonths.slice(6, 12);
      const cards = buildMonthlyCards(slice, 'zh');
      const activeCount = slice.filter((m) => m.rhythmTag === 'active_shift').length;
      const overlapMonths = slice.filter((m) => (m.annualMonthOverlap?.length ?? 0) > 0);
      const rangeLabel = `${slice[0].startDate} 至 ${slice[slice.length - 1].endDate}`;

      return {
        chapter: chEv.chapter,
        title,
        coreTakeaway: `${chEv.chapter === 3 ? '近半年' : '后半年'}（${rangeLabel}）共覆盖 6 个节气流月，其中 ${activeCount} 个月属于重点变动/留心窗口${overlapMonths.length > 0 ? `（含 ${overlapMonths.map((m) => m.ganZhi).join('、')} 岁/月双重引动月）` : ''}，其余月份适合稳步推进与沉淀。`,
        evidenceAnchors: [
          `日主：${dmZh}`,
          `时间跨度：${rangeLabel}`,
          `流月序列：${slice.map((m) => m.ganZhi).join(' → ')}`,
        ],
        body: `${scopePrefixZh}以下严格按照天文十二节气（而非农历初一或公历 1 号）划分这 6 个流月的精确起止时间。请重点对照每个月的「发力重点」与「注意事项」，提前做好精力与日程预留。`,
        subsections: [
          {
            heading: `${chEv.chapter === 3 ? '近半年' : '后半年'}整体节奏走势`,
            content: `这六个月依次经历 ${slice.map((m) => `${m.ganZhi}（${m.tenGodZh}）`).join('、')}。${overlapMonths.length > 0 ? `其中 ${overlapMonths.map((m) => `${m.ganZhi}月（${m.annualMonthOverlap![0].labelZh}）`).join('；')} 属于流年与流月叠加共振节点，最值得提前排期护航。` : '变动提示较明显的月份适合放慢重大拍板速度、加强复核；配合度高的月份适合推进协作与关键交付。'}`,
          },
          {
            heading: '月度切换实用提醒',
            content: '节气交节前后 2–3 天往往是日程或情绪节奏容易波动的过渡窗，重要签约、大额决策或关键谈判尽量避开仓促临时决定。',
          },
        ],
        monthlyCards: cards,
        actionableAdvice: [
          '在日历中标出标注为「变动留心」的节气月份起止日，提前一周安排缓冲时间。',
          '在「协和顺行」或「稳步推进」月份集中推进核心交付与关键对话。',
        ],
        reflectionQuestions: [
          `在这六个月（${slice[0].ganZhi}至${slice[slice.length - 1].ganZhi}）中，哪一个时间窗最适合安排你今年最重要的一次阶段性推进？`,
        ],
      };
    }

    // Chapter 5 (ZH)
    const activeMonths = almanac.rollingMonths.filter((m) => m.rhythmTag === 'active_shift');
    const supportMonths = almanac.rollingMonths.filter((m) => m.rhythmTag === 'harmony_support');
    return {
      chapter: 5,
      title,
      coreTakeaway: `围绕「${dmZh}」与 ${curYr.ganZhi} 流年主轴，未来 12 个月的核心策略是：在重点变动月守好边界与节奏，在顺行月集中交付。`,
      evidenceAnchors: [
        `日主：${dmZh}`,
        `流年：${curYr.solarYear} ${curYr.ganZhi}`,
        `变动留心月：${activeMonths.length} 个`,
        `协和顺行月：${supportMonths.length} 个`,
      ],
      body: `${scopePrefixZh}本章节汇总未来 12 个节气流月的关键避坑提醒与优先级建议，并完整披露天文节气与排盘规则版本（${evidence.rulesetVersion}）。所有提醒均用于自我管理与日程规划参考，不构成医疗、法律或投资建议。`,
      subsections: [
        {
          heading: '全年重点避坑与留意月份清单',
          content:
            activeMonths.length > 0
              ? `重点留心月份包括：${activeMonths.map((m) => `${m.ganZhi}月（${m.startDate}–${m.endDate}，${[...(m.pillarDynamics ?? []).map((d) => d.labelZh), ...m.natalInteractions.map((i) => i.labelZh)].join('、') || m.tenGodZh}）`).join('；')}。这些阶段更容易出现日程突发调整、意见分歧或节奏加快，核心应对原则是“先核对事实、放慢拍板、留足余量”。`
              : '未来 12 个月内原局无强烈冲害节点，整体以平稳演进为主，最需防范的是因舒适区惯性而错失主动升级的窗口。',
        },
        {
          heading: '顺势发力窗口与历法透明度说明',
          content: `${supportMonths.length > 0 ? `协和顺行窗口：${supportMonths.map((m) => `${m.ganZhi}月（${m.startDate}–${m.endDate}）`).join('、')}，适合主动推进合作与对外连接。` : '各月节奏均衡，适合按季度节奏稳步复利。'} 所有流年按立春切换、流月按天文十二节气（UTC+8 交节时刻）确定性计算，不含未经校验的十年岁运推演。`,
        },
      ],
      actionableAdvice: [
        '每月初交节前后花 15 分钟回看对应月份卡片，写下本月“必须做成的一件事”与“必须避开的一个坑”。',
        '重要决策统一采用“72 小时冷静核验 + 书面确认核心条款”机制，尤其在变动留心月份严格执行。',
      ],
      reflectionQuestions: [
        `对照未来 12 个月的节奏分布，哪一件一直拖延的重要事项最适合放在下一个顺行月启动？`,
        `结合你「${dmZh}」高压下容易出现的惯性，在变动月份里你能提前设置哪一条沟通或时间边界？`,
        '三个月后回看这份《岁时历》，你希望自己在哪一个习惯上看到最明显的改善？',
      ],
    };
  }

  // === English deterministic template ===
  const dm = evidence.dayMaster?.stemEn ?? 'your Day Master';
  const dmShort = dm.split('(')[0].trim();
  const curYr = almanac.currentYear;
  const nxtYr = almanac.nextYear;

  if (chEv.chapter === 1) {
    const sigs = (chEv.allowedFacts?.structuralSignaturesEn as string[] | undefined) ?? [];
    return {
      chapter: 1,
      title: chEv.title,
      coreTakeaway: `Before reading annual or monthly cycles, anchor to your ${dmShort} (${dmProfile.archetypeEn}) baseline—external timing always resonates through this core structure first.`,
      evidenceAnchors: [
        `Day Master: ${dmShort} (${dmProfile.archetypeEn})`,
        `Reference Date: ${almanac.asOfDate}`,
        evidence.hourPillarOmitted ? 'Scope: 3 Pillars / 6 Chars' : 'Scope: 4 Pillars / 8 Chars',
      ],
      body: `${scopePrefixEn}This opening chapter distills the highest-signal essentials from your natal chart, aligned verbatim with "${lockedSample.profileContent.headline}". ${dayPillarCard ? `${dayPillarCard.titleEn}: ${dayPillarCard.classicalImageEn}` : lockedSample.profileContent.dayMasterSummary}${climateCard ? ` (${climateCard.titleEn}).` : ''}${sigs[0] ? ` Key structural coordinate: ${sigs[0]}.` : ''}`,
      subsections: [
        {
          heading: 'Primary Leverage Strength (What to Compound)',
          content: `${lockedSample.profileContent.coreStrength} Your natural ${dmShort} recharge pattern: ${dmProfile.rechargeEn}`,
        },
        {
          heading: 'Core Stress Blind Spot (What to Guard in Busy Months)',
          content: `${lockedSample.profileContent.everydayTension} Across the next 12 solar-term months, watch this specific ${dmShort} pressure flip-side: ${dmProfile.stressFlipEn}`,
        },
      ],
      actionableAdvice: [
        `Build your upcoming 12-month priorities around your ${dmShort} leverage rather than chasing reactive pivots.`,
        dmProfile.experimentEn,
      ],
      reflectionQuestions: [
        `Which moment over the past year best demonstrated your ${dmShort} strength working smoothly?`,
      ],
    };
  }

  if (chEv.chapter === 2) {
    const curInter = [
      ...(curYr.pillarDynamics ?? []).map((d) => d.labelEn),
      ...(curYr.stemInteractions ?? []).map((s) => s.labelEn),
      ...curYr.natalInteractions.map((i) => i.labelEn),
    ].join('; ') || 'No sharp clashes with your verified natal pillars, favoring steady execution';
    const nxtInter = nxtYr
      ? [
          ...(nxtYr.pillarDynamics ?? []).map((d) => d.labelEn),
          ...(nxtYr.stemInteractions ?? []).map((s) => s.labelEn),
          ...nxtYr.natalInteractions.map((i) => i.labelEn),
        ].join('; ') || 'Gentle pillar interaction supporting measured transitions'
      : '';

    return {
      chapter: 2,
      title: chEv.title,
      coreTakeaway: nxtYr
        ? `You are closing out ${curYr.solarYear} (${curYr.ganZhi} · ${curYr.tenGodEn.split('(')[0].trim()}) and stepping into ${nxtYr.solarYear} (${nxtYr.ganZhi} · ${nxtYr.tenGodEn.split('(')[0].trim()}) at LiChun on ${nxtYr.liChunDate}.`
        : `${curYr.solarYear} (${curYr.ganZhi}) highlights ${curYr.tenGodEn.split('(')[0].trim()} themes for ${dmShort}—pacing with this current yields steadier momentum.`,
      evidenceAnchors: [
        `Current Solar Year: ${curYr.solarYear} ${curYr.ganZhi} (${curYr.tenGodEn.split('(')[0].trim()})`,
        ...(nxtYr ? [`LiChun Shift: ${nxtYr.liChunDate} → ${nxtYr.ganZhi} (${nxtYr.tenGodEn.split('(')[0].trim()})`] : []),
        `Day Master: ${dmShort}`,
      ],
      body: `${scopePrefixEn}Solar years shift strictly at astronomical LiChun. ${curYr.solarYear} ${curYr.ganZhi} brings a ${curYr.tenGodEn} surface theme alongside ${curYr.mainHiddenTenGodEn} beneath the branch${nxtYr ? `, transitioning on ${nxtYr.liChunDate} into ${nxtYr.solarYear} ${nxtYr.ganZhi} (${nxtYr.tenGodEn})` : ''}.`,
      subsections: [
        {
          heading: `${curYr.solarYear} ${curYr.ganZhi} Theme & Natal Interactions`,
          content: `This year's ${curYr.tenGodEn} signature shapes the responsibilities surfacing most visibly. Verified stem/branch interactions: ${curInter}. Treat clash or tension notes as proactive adjustment cues rather than fatalistic warnings.`,
        },
        {
          heading: nxtYr ? `Crossing LiChun into ${nxtYr.solarYear} ${nxtYr.ganZhi} (${nxtYr.liChunDate})` : 'Annual Pacing Framework',
          content: nxtYr
            ? `From ${nxtYr.liChunDate}, ${nxtYr.ganZhi} introduces ${nxtYr.tenGodEn} themes (${nxtInter}). Use the weeks before LiChun to close loose loops cleanly so you enter the new cycle with uncluttered bandwidth.`
            : `Channel ${curYr.tenGodEn} energy into 2–3 tangible priorities rather than spreading effort thinly across low-impact commitments.`,
        },
      ],
      actionableAdvice: [
        nxtYr
          ? `Schedule a half-day review around ${nxtYr.liChunDate} (LiChun) to close outdated commitments and set 2–3 clear focus goals.`
          : `Run a brief quarterly review anchored to ${curYr.ganZhi}'s ${curYr.tenGodEn.split('(')[0].trim()} theme to prune distractions.`,
        focusLabel
          ? `Anchored to your stated focus (${focusLabel}), translate this year’s rhythm into two measurable milestones—shipping in supportive months and verifying carefully in active-shift windows.`
          : 'During active clash or FanYin windows, slow down irreversible agreements and confirm expectations in writing.',
      ],
      reflectionQuestions: [
        `How can you align your top goal over the next 12 months with this ${curYr.ganZhi} ${curYr.tenGodEn.split('(')[0].trim()} theme?`,
      ],
    };
  }

  if (chEv.chapter === 3 || chEv.chapter === 4) {
    const slice = chEv.chapter === 3 ? almanac.rollingMonths.slice(0, 6) : almanac.rollingMonths.slice(6, 12);
    const cards = buildMonthlyCards(slice, 'en');
    const activeCount = slice.filter((m) => m.rhythmTag === 'active_shift').length;
    const overlapMonths = slice.filter((m) => (m.annualMonthOverlap?.length ?? 0) > 0);
    const rangeLabel = `${slice[0].startDate} to ${slice[slice.length - 1].endDate}`;

    return {
      chapter: chEv.chapter,
      title: chEv.title,
      coreTakeaway: `Across these 6 solar-term months (${rangeLabel}), ${activeCount} window(s) call for extra pacing & precaution${overlapMonths.length > 0 ? ` (including dual annual×monthly resonance in ${overlapMonths.map((m) => m.ganZhi).join(', ')})` : ''} while the rest favor steady execution.`,
      evidenceAnchors: [
        `Day Master: ${dmShort}`,
        `Window: ${rangeLabel}`,
        `Months: ${slice.map((m) => m.ganZhi).join(' → ')}`,
      ],
      body: `${scopePrefixEn}Each monthly card below follows exact astronomical solar-term boundaries (Jie dates) rather than Gregorian calendar months. Pair each month's primary focus with its practical precaution to plan ahead calmly.`,
      subsections: [
        {
          heading: `${chEv.chapter === 3 ? 'First-Half' : 'Second-Half'} Momentum Arc`,
          content: `These six months move through ${slice.map((m) => `${m.ganZhi} (${m.tenGodEn.split('(')[0].trim()})`).join(', ')}. ${overlapMonths.length > 0 ? `Pay special attention to ${overlapMonths.map((m) => `${m.ganZhi} (${m.annualMonthOverlap![0].labelEn})`).join('; ')}, where annual and monthly cycles activate the same natal pillar simultaneously.` : 'Treat active-shift windows as checkpoints to verify assumptions, and harmony/steady windows as stretches for visible shipping.'}`,
        },
        {
          heading: 'Solar-Term Transition Hygiene',
          content: 'The 2–3 days surrounding each solar-term handoff often feel slightly noisier in schedule or energy—avoid stacking high-stakes deadlines right on top of back-to-back transitions.',
        },
      ],
      monthlyCards: cards,
      actionableAdvice: [
        'Mark the start dates of any "Active Shift" months in your calendar and leave 15–20% schedule buffer.',
        'Batch major launches or sensitive conversations inside steadier or harmony-support windows.',
      ],
      reflectionQuestions: [
        `Which upcoming solar-term month between ${slice[0].ganZhi} and ${slice[slice.length - 1].ganZhi} looks best suited for your most important milestone?`,
      ],
    };
  }

  // Chapter 5 (EN)
  const activeMonths = almanac.rollingMonths.filter((m) => m.rhythmTag === 'active_shift');
  const supportMonths = almanac.rollingMonths.filter((m) => m.rhythmTag === 'harmony_support');
  return {
    chapter: 5,
    title: chEv.title,
    coreTakeaway: `For ${dmShort} moving through ${curYr.ganZhi}, protect margins during active-shift months, ship decisively during supportive windows, and revisit this Almanac at each solar-term shift.`,
    evidenceAnchors: [
      `Day Master: ${dmShort}`,
      `Solar Year: ${curYr.solarYear} ${curYr.ganZhi}`,
      `Active-Shift Months: ${activeMonths.length}`,
      `Harmony-Support Months: ${supportMonths.length}`,
    ],
    body: `${scopePrefixEn}This closing chapter consolidates your key precautions across the rolling 12-month horizon alongside full solar-term calculation transparency (${evidence.rulesetVersion}). Intended strictly for cultural self-reflection and personal planning—not medical, legal, or financial advice.`,
    subsections: [
      {
        heading: 'Priority Precaution Windows (When to Slow Down & Verify)',
        content:
          activeMonths.length > 0
            ? `Key adjustment windows: ${activeMonths.map((m) => `${m.ganZhi} (${m.startDate}–${m.endDate}: ${[...(m.pillarDynamics ?? []).map((d) => d.labelEn), ...m.natalInteractions.map((i) => i.labelEn)].join(', ') || m.tenGodEn.split('(')[0].trim()})`).join('; ')}. In these windows, double-check details, avoid impulsive commitments, and communicate boundaries early.`
            : 'No sharp natal branch clashes appear in this 12-month window—the main precaution is guarding against quiet drift by setting concrete quarterly milestones.',
      },
      {
        heading: 'Supportive Windows & Astronomical Basis',
        content: `${supportMonths.length > 0 ? `Harmony-support windows: ${supportMonths.map((m) => `${m.ganZhi} (${m.startDate}–${m.endDate})`).join(', ')}—well suited for partnerships and steady consolidation.` : 'Cadence stays balanced across the year, rewarding consistent weekly habits.'} Annual transitions follow exact LiChun and monthly windows follow UTC+8 astronomical Jie solar terms without speculative multi-decade forecasts.`,
      },
    ],
    actionableAdvice: [
      'Spend 15 minutes near each solar-term shift reviewing the new month card: pick one primary focus and one clear guardrail.',
      'Apply a 72-hour cooling rule on major commitments during active-shift months.',
    ],
    reflectionQuestions: [
      'Which postponed priority deserves a dedicated slot in your next supportive solar-term month?',
      `Knowing your ${dmShort} pressure reflex, what single communication or schedule boundary will best protect your focus during active-shift windows?`,
      'Three months from now, what concrete habit shift would tell you this Timing Almanac paid off?',
    ],
  };
}

export async function generateTimingAlmanacChapter(params: {
  chEv: TimingChapterEvidence;
  evidence: TimingInterpretationEvidence;
  lockedSample: StoredFreeProfile;
  locale: Locale;
  orderId: string;
  priorChapters?: PriorChapterSummary[];
  focusContext?: FocusContext;
}): Promise<PaidReportChapter> {
  const { chEv, evidence, lockedSample, locale, orderId, priorChapters = [], focusContext } = params;
  const key = `ch${chEv.chapter}`;
  const resolved = resolveLanguageModel(resolvePaidChapterTier('timing_almanac', chEv.chapter));

  if (!resolved) {
    const chObj = buildDeterministicTimingChapter(chEv, evidence, lockedSample, locale, focusContext);
    const check = validateTimingChapterOutput(chObj, evidence, { chEv });
    if (!check.valid) {
      throw new Error(`Timing fallback validator failed on ${key}: ${check.violations.join('; ')}`);
    }
    await recordLlmCall({
      refType: 'paid',
      refId: orderId,
      section: `timing_${key}`,
      model: 'deterministic-template',
      promptTokens: 0,
      completionTokens: 0,
      costMicros: 0,
      status: 'fallback',
    });
    return chObj;
  }

  const isMonthlyChapter = chEv.chapter === 3 || chEv.chapter === 4;
  const monthsSlice =
    chEv.chapter === 3
      ? evidence.almanac!.rollingMonths.slice(0, 6)
      : chEv.chapter === 4
        ? evidence.almanac!.rollingMonths.slice(6, 12)
        : [];
  const expectedMonthIndices = monthsSlice.map((m) => m.index);

  const systemPrompt =
    locale === 'zh'
      ? [
          '你是一位兼具传统子平历法功底与现代时间管理视野的资深撰稿人，正在用温和、锐利、务实、非宿命论的简体中文撰写《岁时历》（流年与滚动 12 个节气流月指南）的单个章节。',
          '【真实性与正确性红线】严格以输入的 allowedFacts（日主、古典知识卡片 knowledgeCards、流年/跨年立春干支、流月十神、地支冲合害刑/半合、天干五合/相冲、天克地冲/伏吟、以及 annualMonthOverlap 岁/月双重引动）为唯一事实依据；第 1 章须自然化用 knowledgeCards 中的六十甲子日柱与月令调候意象；不得捏造任何未在 allowedFacts 中出现的冲合或年份；必须保持与 lockedFreeProfile 同源一致。严禁在任何字段出现“身旺”“身弱”“喜用神”“五行缺X”“十年大运”“起运年龄”等字眼；不提供投资/医疗诊断建议。若 hourPillarOmitted 为 true，绝对不要出现“时柱”“晚年”“子女宫”。',
          '【独特性与专业推演法则】严格按“具体流年/流月干支十神与原局互动 → 引动对应宫位（年=外部环境/长辈，月=事业工作节奏，日=个人心态与亲密协作）的机制 → 现实生活/职场具体体现 → 可执行应对策略”展开。严禁千篇一律的星座/鸡汤套话（如“保持心态平稳、多复盘”）；逐月卡片的 focus 与 precaution 必须结合该月真实干支、十神与互动信号（尤其是天克地冲、合日主、岁/月双重引动）写出明显区分度。',
          '【跨章连贯与去重】参考 priorChapters 中前序章节已写过的核心结论与建议，本章严禁重复相同建议或相同比喻，确保整本 5 章读起来如同一部结构递进的完整年历手册。',
          '严格只输出一个合法 JSON 对象（不要使用 Markdown 代码块，不要传 null 或空字符串），必须包含以下全部 8 个字段：',
          '- title (字符串，4~160字): 本章中文标题',
          '- coreTakeaway (字符串，15~240字): 一句话提炼本章最具辨识度的行动洞察（须锚定真实干支/十神）',
          '- evidenceAnchors (字符串数组，2~4条，每条 4~70字): 直接摘自 allowedFacts 的客观干支/节气/互动锚点',
          '- body (字符串，80~1500字): 本章主干综述',
          '- subsections (对象数组，2~3项，每项含 heading: 4~80字、content: 40~900字): 章节内子结构深度剖析',
          isMonthlyChapter
            ? `- monthlyGuidance (对象数组，必须恰好覆盖 allowedFacts.months 中的全部 6 个月序号 [${expectedMonthIndices.join(', ')}]，每项含 index: 对应月序号、focus: 15~220字紧扣该月干支十神的发力重点、precaution: 15~220字紧扣该月原局互动的精准注意事项)`
            : '- monthlyGuidance (空数组 []): 非逐月章节请返回 []',
          '- actionableAdvice (字符串数组，2~3条，每条 12~200字): 具体、可落地的日程与决策护栏（不得与前章重复）',
          '- reflectionQuestions (字符串数组，每条 8~200字；第 1~4 章 1~2 条，第 5 章 3~4 条)',
        ].join('\n')
      : [
          'You are a senior BaZi & solar-term strategist writing one chapter of "The Timing Almanac" (Annual & Rolling 12-Month Solar-Term Guide) in grounded, vivid, plain English.',
          'AUTHENTICITY & ACCURACY: Rely strictly on allowedFacts (Day Master, matched classical knowledgeCards, current/next solar-year GanZhi, monthly Ten Gods, branch clash/combine/harm/punishment/half-harmony, stem combinations/clashes, FanYin/FuYin, and annualMonthOverlap dual activations). In Chapter 1, weave the 60-JiaZi Day Pillar and seasonal climate imagery from knowledgeCards naturally into the natal baseline. Never invent interactions absent from allowedFacts, and stay aligned with lockedFreeProfile. NEVER write "favorable element", "lucky element", "strong chart", "weak chart", "missing luck", "dayun", "10-year luck", "starting age", "身旺", "身弱", or "喜用神" anywhere; never give medical or investment advice. If hourPillarOmitted is true, NEVER write "Hour Pillar", "late-life", "late life", or "children palace" anywhere.',
          'UNIQUENESS (ANTI-BARNUM METHOD): Follow "Verified Transit Fact & Natal Palace Activated (Year=outer environment, Month=career/work rhythm, Day=self & close ties) -> Behavioral Mechanism -> Concrete Action/Guardrail". Avoid generic calendar clichés ("stay calm and reflect"). In monthly chapters, make every month’s focus and precaution distinctly reflect its exact GanZhi, Ten God, and interactions (especially FanYin, Day-Master stem combines, and Annual×Monthly overlaps).',
          'CROSS-CHAPTER COHERENCE: Review priorChapters and do NOT repeat earlier takeaways, metaphors, or action items—build progressively across Chapters 1–5.',
          'Return strictly one valid JSON object (no markdown fences, no null values, no empty strings) with ALL 8 required keys:',
          '- title (string, 4-160 chars)',
          '- coreTakeaway (string, 15-240 chars): one-sentence executive takeaway anchored to real GanZhi/Ten-God facts',
          '- evidenceAnchors (array of 2-4 strings, 4-70 chars each): deterministic facts from allowedFacts',
          '- body (string, 80-1500 chars): cohesive chapter overview',
          '- subsections (array of 2-3 objects, each { heading: 4-80 chars, content: 40-900 chars })',
          isMonthlyChapter
            ? `- monthlyGuidance (array of 6 objects covering EXACTLY indices [${expectedMonthIndices.join(', ')}]: { index: number, focus: 15-240 chars tied to that month's GanZhi/Ten God, precaution: 15-240 chars tied to that month's natal interactions })`
            : '- monthlyGuidance (empty array []): return [] for non-monthly chapters',
          '- actionableAdvice (array of 2-3 strings, 12-200 chars each; distinct from priorChapters)',
          '- reflectionQuestions (array of strings, 8-200 chars each: 1-2 for Ch1-4, 3-4 for Ch5)',
        ].join('\n');

  let activeResolved = resolved;
  const focusPromptBlock = formatFocusContextForPrompt(focusContext, locale, evidence.hourPillarOmitted);
  let lastErr: unknown = null;
  let previousViolations: string[] = [];

  for (let attempt = 1; attempt <= 2; attempt++) {
    const model = activeResolved.model;
    const modelId = activeResolved.modelId;
    let loggedThisAttempt = false;
    try {
      const promptPayload: Record<string, unknown> = {
        language: locale === 'zh' ? 'Simplified Chinese (简体中文)' : 'English',
        chapter: chEv,
        lockedFreeProfile: lockedSample.profileContent,
        hourPillarOmitted: evidence.hourPillarOmitted,
        ...(priorChapters.length > 0 ? { priorChapters } : {}),
        ...(focusPromptBlock ? { userFocusContext: focusPromptBlock } : {}),
      };
      if (previousViolations.length > 0) {
        promptPayload.correctionRequired = {
          instruction:
            'Your previous output failed verification. Fix ALL of the following issues strictly while keeping rich chart-specific depth:',
          violations: previousViolations,
        };
      }

      const res = await generateText({
        model,
        maxOutputTokens: 6144,
        temperature: attempt === 1 ? 0.55 : 0.25,
        output: Output.object({ schema: TimingChapterOutputSchema }),
        system: systemPrompt,
        prompt: JSON.stringify(promptPayload),
      });
      const promptTokens = res.usage?.inputTokens ?? 0;
      const completionTokens = res.usage?.outputTokens ?? 0;
      const costMicros = Math.round(promptTokens * 0.15 + completionTokens * 0.6);

      if (!res.output) {
        loggedThisAttempt = true;
        await recordLlmCall({
          refType: 'paid',
          refId: orderId,
          section: `timing_${key}`,
          model: modelId,
          promptTokens,
          completionTokens,
          costMicros,
          status: 'error',
        });
        previousViolations = ['Empty LLM output; return all 8 required JSON fields.'];
        throw new Error(`Empty LLM output on timing_${key}`);
      }

      const subsections: PaidChapterSubsection[] = res.output.subsections
        .map((s) => ({ heading: s.heading.trim(), content: s.content.trim() }))
        .filter((s) => s.heading.length > 0 && s.content.length > 0);
      const evidenceAnchors = res.output.evidenceAnchors.map((s) => s.trim()).filter(Boolean);
      const actionableAdvice = res.output.actionableAdvice.map((s) => s.trim()).filter(Boolean);
      const reflectionQuestions = res.output.reflectionQuestions.map((s) => s.trim()).filter(Boolean);

      const monthlyCards = isMonthlyChapter
        ? buildMonthlyCards(monthsSlice, locale, res.output.monthlyGuidance)
        : undefined;

      const candidate: PaidReportChapter = {
        chapter: chEv.chapter,
        title: res.output.title.trim(),
        coreTakeaway: res.output.coreTakeaway.trim(),
        evidenceAnchors,
        body: res.output.body.trim(),
        subsections,
        ...(monthlyCards ? { monthlyCards } : {}),
        actionableAdvice,
        reflectionQuestions,
      };

      const check = validateTimingChapterOutput(candidate, evidence, {
        chEv,
        rawMonthlyGuidance: res.output.monthlyGuidance,
        expectedMonthIndices,
      });
      const missingCore =
        !candidate.coreTakeaway ||
        evidenceAnchors.length === 0 ||
        subsections.length === 0 ||
        actionableAdvice.length === 0 ||
        reflectionQuestions.length === 0;

      if (!check.valid || missingCore) {
        const allReasons = [
          ...(!check.valid ? check.violations : []),
          ...(missingCore ? ['Missing required v2 fields'] : []),
        ];
        previousViolations = allReasons;
        loggedThisAttempt = true;
        await recordLlmCall({
          refType: 'paid',
          refId: orderId,
          section: `timing_${key}`,
          model: modelId,
          promptTokens,
          completionTokens,
          costMicros,
          status: 'val_failed',
        });
        throw new Error(`Timing validator failed on ${key}: ${allReasons.join('; ')}`);
      }

      await recordLlmCall({
        refType: 'paid',
        refId: orderId,
        section: `timing_${key}`,
        model: modelId,
        promptTokens,
        completionTokens,
        costMicros,
        status: 'ok',
      });
      return candidate;
    } catch (err) {
      lastErr = err;
      if (!loggedThisAttempt) {
        await recordLlmCall({
          refType: 'paid',
          refId: orderId,
          section: `timing_${key}`,
          model: modelId,
          promptTokens: 0,
          completionTokens: 0,
          costMicros: 0,
          status: 'error',
        }).catch(() => {});
      }
      if (process.env.NODE_ENV !== 'test') {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[timing-report-gen] ${key} attempt ${attempt}/2 failed (${modelId}): ${msg}`);
      }
      if (attempt === 1 && isRetryableUpstreamModelError(err)) {
        const fallbackModel = resolveFallbackLanguageModel(modelId);
        if (fallbackModel) {
          activeResolved = fallbackModel;
          if (process.env.NODE_ENV !== 'test') {
            console.warn(
              `[timing-report-gen] ${key} switching to fallback model ${fallbackModel.modelId} for attempt 2`,
            );
          }
        }
      }
    }
  }
  throw lastErr;
}
