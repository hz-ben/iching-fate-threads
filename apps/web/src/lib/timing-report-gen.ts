import type {
  MonthlyCycleFact,
  TimingChapterEvidence,
  TimingInterpretationEvidence,
} from '@iching/core';
import { Output, generateText } from 'ai';
import { z } from 'zod';
import { resolveLanguageModel } from './ai-provider';
import { ELEMENT_ZH, STEM_ELEMENT_ZH, type Locale } from './i18n';
import { findForbiddenViolations, TIMING_ONLY_FORBIDDEN_PATTERNS } from './report-guardrails';
import { recordLlmCall, type StoredFreeProfile } from './store';
import type {
  PaidChapterSubsection,
  PaidReportChapter,
  TimingMonthlyCard,
} from './store-commercial';

export const TIMING_REPORT_TEMPLATE_VERSION = 'timing-v1.0.0';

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

export function validateTimingChapterOutput(
  chapter: PaidReportChapter,
  evidence: TimingInterpretationEvidence,
): { valid: true } | { valid: false; violations: string[] } {
  const text = collectTimingValidationText(chapter);
  const violations = findForbiddenViolations(
    text,
    TIMING_ONLY_FORBIDDEN_PATTERNS,
    evidence.hourPillarOmitted,
  );
  return violations.length === 0 ? { valid: true } : { valid: false, violations };
}

function defaultMonthFocusAndPrecaution(
  m: MonthlyCycleFact,
  locale: Locale,
): { focus: string; precaution: string } {
  const firstInteraction = m.natalInteractions[0];
  if (locale === 'zh') {
    const tg = m.tenGodZh;
    const focusMap: Record<string, string> = {
      比肩: '围绕独立负责的核心事项稳步推进，适合与同频伙伴清晰分工。',
      劫财: '聚焦主动拓展与外部协作，把精力放在有明确边界的共同目标上。',
      食神: '适合打磨专业产出、内容表达与生活节奏修复，靠稳定作品建立口碑。',
      伤官: '创意与突破欲望较强，适合重构旧流程、提出新方案并验证可行性。',
      偏财: '对外机会与资源流动感增强，适合做小步快跑的渠道拓展与价值交换。',
      正财: '回归务实交付、现金流管理与长期积累，把基础盘做扎实。',
      七杀: '执行压力与攻坚任务集中，适合集中火力啃下一项关键硬骨头。',
      正官: '秩序感与规则意识提升，适合确立权责边界、对齐目标与长期承诺。',
      偏印: '适合深度研究、独立复盘与非传统视角破题，给自己留出思考空间。',
      正印: '学习吸收与贵人支持感较好，适合系统充电、整理方法论与恢复精力。',
    };
    const baseFocus = focusMap[tg] ?? `围绕「${tg}」主题推进当月重点任务，保持节奏清晰。`;
    const precaution =
      m.rhythmTag === 'active_shift'
        ? `${firstInteraction ? `本月${firstInteraction.labelZh}，` : ''}变动与沟通摩擦概率略高，重要承诺先书面确认，避免在情绪上头时仓促拍板。`
        : m.rhythmTag === 'harmony_support'
          ? `${firstInteraction ? `本月${firstInteraction.labelZh}，` : ''}配合度较顺，但也要防过度承诺或分散精力，优先守住 1–2 个核心里程碑。`
          : '节奏相对平稳，注意防范“因为没有紧迫感而拖延重要小事”，建议每周固定复盘一次进度。';
    return { focus: baseFocus, precaution };
  }

  const tgShort = m.tenGodEn.split('(')[0].trim();
  const focusMapEn: Record<string, string> = {
    Friend: 'Advance self-owned deliverables steadily and align with peers through clear division of work.',
    'Rob Wealth': 'Channel active social momentum into collaborative projects with explicit ownership lines.',
    'Eating God': 'Prioritize craft quality, steady creative output, and sustainable daily pacing.',
    'Hurting Officer': 'Ideal window to refresh stale workflows, voice original ideas, and test bold prototypes.',
    'Indirect Wealth': 'Stay alert to practical side opportunities and network exchanges with capped downside.',
    'Direct Wealth': 'Focus on reliable execution, clean budgeting, and compounding core responsibilities.',
    'Seven Killings': 'Tackle one demanding bottleneck head-on with structured milestones and recovery buffers.',
    'Direct Officer': 'Clarify expectations, formalize commitments, and lean into structured leadership.',
    'Indirect Resource': 'Protect deep-work blocks for unconventional research, synthesis, and strategy.',
    'Direct Resource': 'Invest in learning, mentorship conversations, and rebuilding baseline energy.',
  };
  const baseFocus = focusMapEn[tgShort] ?? `Anchor this month around ${tgShort} themes with clear priorities.`;
  const precaution =
    m.rhythmTag === 'active_shift'
      ? `${firstInteraction ? `${firstInteraction.labelEn} — ` : ''}Expect faster shifts or friction; confirm key terms in writing and avoid reactive decisions.`
      : m.rhythmTag === 'harmony_support'
        ? `${firstInteraction ? `${firstInteraction.labelEn} — ` : ''}Collaboration flows smoothly, so guard against over-committing your bandwidth.`
        : 'Steady cadence; watch out for quiet procrastination on important maintenance tasks and run a brief weekly check-in.';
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
      tenGodLabel: locale === 'zh' ? `${m.tenGodZh} · ${ELEMENT_ZH[m.stemElement]}/${ELEMENT_ZH[m.branchElement]}` : `${m.tenGodEn.split('(')[0].trim()} · ${m.stemElement}/${m.branchElement}`,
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
): PaidReportChapter {
  const almanac = evidence.almanac!;
  const scopePrefixZh = evidence.hourPillarOmitted ? '【三柱稳定核验版 · 聚焦年/月/日 6 字】' : '';
  const scopePrefixEn = evidence.hourPillarOmitted ? '[Verified 3-Pillar Scope · Year, Month & Day Pillars] ' : '';

  if (locale === 'zh') {
    const dmZh = evidence.dayMaster
      ? `${evidence.dayMaster.stemZh}${STEM_ELEMENT_ZH[evidence.dayMaster.stemZh] ?? ''}`
      : '个人日主';
    const title = ZH_TIMING_TITLES[chEv.chapter] ?? chEv.title;
    const curYr = almanac.currentYear;
    const nxtYr = almanac.nextYear;

    if (chEv.chapter === 1) {
      return {
        chapter: 1,
        title,
        coreTakeaway: `在看流年流月前，先锚定你的「${dmZh}」本命底色与核心杠杆——所有外部时间节奏，都是在这套底色上产生共鸣。`,
        evidenceAnchors: [
          `日主：${dmZh}`,
          `基准日期：${almanac.asOfDate}`,
          evidence.hourPillarOmitted ? '核验范围：3 柱 / 6 字' : '核验范围：4 柱 / 8 字',
        ],
        body: `${scopePrefixZh}本节浓缩你本命结构中最具实用价值的精华，并与购前锁定画像「${lockedSample.profileContent.headline}」保持完全一致。${lockedSample.profileContent.dayMasterSummary}`,
        subsections: [
          {
            heading: '核心优势杠杆（顺风期如何放大）',
            content: lockedSample.profileContent.coreStrength,
          },
          {
            heading: '高频盲区预警（高压月如何止损）',
            content: `${lockedSample.profileContent.everydayTension} 在接下来 12 个节气流月中，凡遇到节奏偏快的变动月份，最先要留意的正是这条内在张力。`,
          },
        ],
        actionableAdvice: [
          '把本命核心优势当成未来一年的主发力点，不跟风切换陌生赛道。',
          '为自己的高压盲区准备一条固定“刹车信号”（如连续两天睡眠或耐心下降即主动减负）。',
        ],
        reflectionQuestions: [
          `过去一年里，哪一次顺利推进最直接体现了你的「${dmZh}」优势？`,
        ],
      };
    }

    if (chEv.chapter === 2) {
      const curInter = curYr.natalInteractions.map((i) => i.labelZh).join('；') || '与原局地支无强烈冲害，整体偏向平顺展开';
      const nxtInter = nxtYr
        ? nxtYr.natalInteractions.map((i) => i.labelZh).join('；') || '与原局地支互动温和，适合稳步切换节奏'
        : '';

      return {
        chapter: 2,
        title,
        coreTakeaway: nxtYr
          ? `当前处于 ${curYr.solarYear} ${curYr.ganZhi}年（${curYr.tenGodZh}主调），并将于 ${nxtYr.liChunDate} 立春切入 ${nxtYr.solarYear} ${nxtYr.ganZhi}年（${nxtYr.tenGodZh}主调），核心课题是从收尾整理平稳过渡到新周期部署。`
          : `本年度 ${curYr.solarYear} ${curYr.ganZhi}年以「${curYr.tenGodZh}」为核心主题，顺势而为比硬碰硬更省力。`,
        evidenceAnchors: [
          `当前流年：${curYr.solarYear} ${curYr.ganZhi}（${curYr.tenGodZh}）`,
          ...(nxtYr ? [`跨年立春：${nxtYr.liChunDate} → ${nxtYr.ganZhi}（${nxtYr.tenGodZh}）`] : []),
          `日主：${dmZh}`,
        ],
        body: `${scopePrefixZh}本年流年按天文立春精确界定。${curYr.solarYear} ${curYr.ganZhi}年天干呈现「${curYr.tenGodZh}」（纳音${curYr.naYin}），地支主气引动「${curYr.mainHiddenTenGodZh}」；${nxtYr ? `随着 ${nxtYr.liChunDate} 立春交节，将切换至 ${nxtYr.solarYear} ${nxtYr.ganZhi}年（${nxtYr.tenGodZh} / 地支主气${nxtYr.mainHiddenTenGodZh}），` : ''}以下从确定性干支关系拆解你的年度发力与防护重点。`,
        subsections: [
          {
            heading: `${curYr.solarYear} ${curYr.ganZhi}年核心主题与原局互动`,
            content: `本年天干「${curYr.tenGodZh}」决定了外部最容易推到你面前的任务类型，地支与原局互动为：${curInter}。请将“相冲/相害”理解为需要主动调整结构与沟通方式的提醒，而非消极宿命。`,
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
            : '每季度对照本年流年十神主题复盘一次，确保精力优先分配给高复利事项。',
          '遇到与原局产生相冲/相害的节点时，优先通过书面确认、拆分步骤和预留缓冲时间来降低摩擦。',
        ],
        reflectionQuestions: [
          `面对当前「${curYr.tenGodZh}」流年主题，你最想在接下来 12 个月里夯实哪一项长期能力？`,
        ],
      };
    }

    if (chEv.chapter === 3 || chEv.chapter === 4) {
      const slice = chEv.chapter === 3 ? almanac.rollingMonths.slice(0, 6) : almanac.rollingMonths.slice(6, 12);
      const cards = buildMonthlyCards(slice, 'zh');
      const activeCount = slice.filter((m) => m.rhythmTag === 'active_shift').length;
      const rangeLabel = `${slice[0].startDate} 至 ${slice[slice.length - 1].endDate}`;

      return {
        chapter: chEv.chapter,
        title,
        coreTakeaway: `${chEv.chapter === 3 ? '近半年' : '后半年'}（${rangeLabel}）共覆盖 6 个节气流月，其中 ${activeCount} 个月属于重点变动/留心窗口，其余月份适合稳步推进与沉淀。`,
        evidenceAnchors: [
          `时间跨度：${rangeLabel}`,
          `流月序列：${slice.map((m) => m.ganZhi).join(' → ')}`,
        ],
        body: `${scopePrefixZh}以下严格按照天文十二节气（而非农历初一或公历 1 号）划分这 6 个流月的精确起止时间。请重点对照每个月的「发力重点」与「注意事项」，提前做好精力与日程预留。`,
        subsections: [
          {
            heading: `${chEv.chapter === 3 ? '近半年' : '后半年'}整体节奏走势`,
            content: `这六个月依次经历 ${slice.map((m) => `${m.ganZhi}（${m.tenGodZh}）`).join('、')}。变动提示较明显的月份适合放慢重大拍板速度、加强复核；配合度高的月份适合推进协作与关键交付。`,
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
          `在这六个月中，哪一个时间窗最适合安排你今年最重要的一次阶段性推进？`,
        ],
      };
    }

    // Chapter 5 (ZH)
    const activeMonths = almanac.rollingMonths.filter((m) => m.rhythmTag === 'active_shift');
    const supportMonths = almanac.rollingMonths.filter((m) => m.rhythmTag === 'harmony_support');
    return {
      chapter: 5,
      title,
      coreTakeaway: `未来 12 个月的核心策略是：在重点变动月守好边界与节奏，在顺行月集中交付，把历法节律变成可执行的季度行动表。`,
      evidenceAnchors: [
        `基准日期：${almanac.asOfDate}`,
        `变动留心月：${activeMonths.length} 个`,
        `协和顺行月：${supportMonths.length} 个`,
      ],
      body: `${scopePrefixZh}本章节汇总未来 12 个节气流月的关键避坑提醒与优先级建议，并完整披露天文节气与排盘规则版本（${evidence.rulesetVersion}）。所有提醒均用于自我管理与日程规划参考，不构成医疗、法律或投资建议。`,
      subsections: [
        {
          heading: '全年重点避坑与留意月份清单',
          content:
            activeMonths.length > 0
              ? `重点留心月份包括：${activeMonths.map((m) => `${m.ganZhi}月（${m.startDate}–${m.endDate}，${m.natalInteractions.map((i) => i.labelZh).join('、')}）`).join('；')}。这些阶段更容易出现日程突发调整、意见分歧或节奏加快，核心应对原则是“先核对事实、放慢拍板、留足余量”。`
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
        '在可能出现摩擦的变动月份里，你能提前设置哪一条沟通或时间边界来保护自己？',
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
    return {
      chapter: 1,
      title: chEv.title,
      coreTakeaway: `Before reading annual or monthly cycles, anchor to your ${dmShort} baseline—external timing always interacts with your core temperament first.`,
      evidenceAnchors: [
        `Day Master: ${dmShort}`,
        `Reference Date: ${almanac.asOfDate}`,
        evidence.hourPillarOmitted ? 'Scope: 3 Pillars / 6 Chars' : 'Scope: 4 Pillars / 8 Chars',
      ],
      body: `${scopePrefixEn}This opening chapter distills the highest-signal essentials from your natal chart, aligned verbatim with "${lockedSample.profileContent.headline}". ${lockedSample.profileContent.dayMasterSummary}`,
      subsections: [
        {
          heading: 'Primary Leverage Strength (What to Compound)',
          content: lockedSample.profileContent.coreStrength,
        },
        {
          heading: 'Core Stress Blind Spot (What to Guard in Busy Months)',
          content: `${lockedSample.profileContent.everydayTension} Across the next 12 solar-term months, watching this exact tension during high-activity windows protects both focus and relationships.`,
        },
      ],
      actionableAdvice: [
        'Build your upcoming 12-month priorities around your natural core strength rather than chasing reactive pivots.',
        'Pick one concrete early-warning cue (e.g., rushing commitments when fatigued) to trigger a deliberate pause.',
      ],
      reflectionQuestions: [
        `Which moment over the past year best demonstrated your ${dmShort} strength working smoothly?`,
      ],
    };
  }

  if (chEv.chapter === 2) {
    const curInter = curYr.natalInteractions.map((i) => i.labelEn).join('; ') || 'No sharp clashes with your verified natal branches, favoring steady execution';
    const nxtInter = nxtYr
      ? nxtYr.natalInteractions.map((i) => i.labelEn).join('; ') || 'Gentle branch interaction supporting measured transitions'
      : '';

    return {
      chapter: 2,
      title: chEv.title,
      coreTakeaway: nxtYr
        ? `You are closing out ${curYr.solarYear} (${curYr.ganZhi} · ${curYr.tenGodEn.split('(')[0].trim()}) and stepping into ${nxtYr.solarYear} (${nxtYr.ganZhi} · ${nxtYr.tenGodEn.split('(')[0].trim()}) at LiChun on ${nxtYr.liChunDate}.`
        : `${curYr.solarYear} (${curYr.ganZhi}) highlights ${curYr.tenGodEn.split('(')[0].trim()} themes—pacing with this current yields steadier momentum.`,
      evidenceAnchors: [
        `Current Solar Year: ${curYr.solarYear} ${curYr.ganZhi} (${curYr.tenGodEn.split('(')[0].trim()})`,
        ...(nxtYr ? [`LiChun Shift: ${nxtYr.liChunDate} → ${nxtYr.ganZhi} (${nxtYr.tenGodEn.split('(')[0].trim()})`] : []),
        `Day Master: ${dmShort}`,
      ],
      body: `${scopePrefixEn}Solar years shift strictly at astronomical LiChun. ${curYr.solarYear} ${curYr.ganZhi} brings a ${curYr.tenGodEn} surface theme alongside ${curYr.mainHiddenTenGodEn} beneath the branch${nxtYr ? `, transitioning on ${nxtYr.liChunDate} into ${nxtYr.solarYear} ${nxtYr.ganZhi} (${nxtYr.tenGodEn})` : ''}.`,
      subsections: [
        {
          heading: `${curYr.solarYear} ${curYr.ganZhi} Theme & Natal Interactions`,
          content: `This year's ${curYr.tenGodEn} signature shapes the types of responsibilities and opportunities surfacing most visibly. Branch interaction notes: ${curInter}. Treat clash or friction notes as proactive adjustment cues rather than fatalistic warnings.`,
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
          : 'Run a brief quarterly review anchored to this year’s Ten-God theme to prune distractions.',
        'During active branch-clash windows, slow down irreversible agreements and confirm expectations in writing.',
      ],
      reflectionQuestions: [
        `How can you align your top goal over the next 12 months with this ${curYr.tenGodEn.split('(')[0].trim()} theme?`,
      ],
    };
  }

  if (chEv.chapter === 3 || chEv.chapter === 4) {
    const slice = chEv.chapter === 3 ? almanac.rollingMonths.slice(0, 6) : almanac.rollingMonths.slice(6, 12);
    const cards = buildMonthlyCards(slice, 'en');
    const activeCount = slice.filter((m) => m.rhythmTag === 'active_shift').length;
    const rangeLabel = `${slice[0].startDate} to ${slice[slice.length - 1].endDate}`;

    return {
      chapter: chEv.chapter,
      title: chEv.title,
      coreTakeaway: `Across these 6 solar-term months (${rangeLabel}), ${activeCount} window(s) call for extra pacing & precaution while the remaining months favor steady execution.`,
      evidenceAnchors: [
        `Window: ${rangeLabel}`,
        `Months: ${slice.map((m) => m.ganZhi).join(' → ')}`,
      ],
      body: `${scopePrefixEn}Each monthly card below follows exact astronomical solar-term boundaries (Jie dates) rather than Gregorian calendar months. Pair each month's primary focus with its practical precaution to plan ahead calmly.`,
      subsections: [
        {
          heading: `${chEv.chapter === 3 ? 'First-Half' : 'Second-Half'} Momentum Arc`,
          content: `These six months move through ${slice.map((m) => `${m.ganZhi} (${m.tenGodEn.split('(')[0].trim()})`).join(', ')}. Treat active-shift windows as checkpoints to verify assumptions, and harmony/steady windows as stretches for visible shipping.`,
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
        'Which upcoming solar-term month in this 6-month stretch looks best suited for your most important milestone?',
      ],
    };
  }

  // Chapter 5 (EN)
  const activeMonths = almanac.rollingMonths.filter((m) => m.rhythmTag === 'active_shift');
  const supportMonths = almanac.rollingMonths.filter((m) => m.rhythmTag === 'harmony_support');
  return {
    chapter: 5,
    title: chEv.title,
    coreTakeaway: 'Protect margins during active-shift months, ship decisively during supportive windows, and revisit this Almanac at each solar-term change.',
    evidenceAnchors: [
      `As of: ${almanac.asOfDate}`,
      `Active-Shift Months: ${activeMonths.length}`,
      `Harmony-Support Months: ${supportMonths.length}`,
    ],
    body: `${scopePrefixEn}This closing chapter consolidates your key precautions across the rolling 12-month horizon alongside full solar-term calculation transparency (${evidence.rulesetVersion}). Intended strictly for cultural self-reflection and personal planning—not medical, legal, or financial advice.`,
    subsections: [
      {
        heading: 'Priority Precaution Windows (When to Slow Down & Verify)',
        content:
          activeMonths.length > 0
            ? `Key adjustment windows: ${activeMonths.map((m) => `${m.ganZhi} (${m.startDate}–${m.endDate}: ${m.natalInteractions.map((i) => i.labelEn).join(', ')})`).join('; ')}. In these windows, double-check details, avoid impulsive commitments, and communicate boundaries early.`
            : 'No sharp natal branch clashes appear in this 12-month window—the main precaution is guarding against quiet drift by setting concrete quarterly milestones.',
      },
      {
        heading: 'Supportive Windows & Astronomical Basis',
        content: `${supportMonths.length > 0 ? `Harmony-support windows: ${supportMonths.map((m) => `${m.ganZhi} (${m.startDate}–${m.endDate})`).join(', ')}—well suited for partnerships and steady consolidation.` : 'Cadence stays balanced across the year, rewarding consistent weekly habits.'} Annual transitions follow exact LiChun and monthly windows follow UTC+8 astronomical Jie solar terms without speculative 10-year luck forecasts.`,
      },
    ],
    actionableAdvice: [
      'Spend 15 minutes near each solar-term shift reviewing the new month card: pick one primary focus and one clear guardrail.',
      'Apply a 72-hour cooling rule on major commitments during active-shift months.',
    ],
    reflectionQuestions: [
      'Which postponed priority deserves a dedicated slot in your next supportive solar-term month?',
      'What single communication or schedule boundary will best protect your focus during active-shift windows?',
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
}): Promise<PaidReportChapter> {
  const { chEv, evidence, lockedSample, locale, orderId } = params;
  const key = `ch${chEv.chapter}`;
  const resolved = resolveLanguageModel('paid');

  if (!resolved) {
    const chObj = buildDeterministicTimingChapter(chEv, evidence, lockedSample, locale);
    const check = validateTimingChapterOutput(chObj, evidence);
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

  const { model, modelId } = resolved;
  const isMonthlyChapter = chEv.chapter === 3 || chEv.chapter === 4;
  const monthsSlice =
    chEv.chapter === 3
      ? evidence.almanac!.rollingMonths.slice(0, 6)
      : chEv.chapter === 4
        ? evidence.almanac!.rollingMonths.slice(6, 12)
        : [];

  const systemPrompt =
    locale === 'zh'
      ? [
          '请使用温和、务实、非宿命论的简体中文撰写《岁时历》（流年与滚动 12 个节气流月指南）的单个章节，严格遵守 allowedFacts 且不得与购前锁定画像矛盾。',
          '重要禁令：任何字段都绝对不要出现“身旺”“身弱”“喜用神”“五行缺X”“十年大运”“起运年龄”等字眼；不提供投资、炒股、买房或医疗诊断建议。如果 hourPillarOmitted 为 true，所有字段绝对不要出现“时柱”“晚年”“子女宫”等字眼。',
          '严格只输出一个合法 JSON 对象（不要使用 Markdown 代码块，不要传 null 或空字符串），必须包含以下全部 8 个字段：',
          '- title (字符串，4~160字): 本章中文标题',
          '- coreTakeaway (字符串，15~240字): 一句话提炼本章最核心的行动洞察',
          '- evidenceAnchors (字符串数组，2~4条，每条 4~70字): 直接摘自 allowedFacts 的客观干支/节气锚点',
          '- body (字符串，80~1500字): 本章主干综述',
          '- subsections (对象数组，2~3项，每项含 heading: 4~80字、content: 40~900字): 章节内子结构分析',
          isMonthlyChapter
            ? '- monthlyGuidance (对象数组，必须恰好覆盖 allowedFacts.months 中的 6 个月份，每项含 index: 对应月序号 1..12、focus: 15~180字当月发力重点、precaution: 15~180字当月注意事项与避坑提示)'
            : '- monthlyGuidance (空数组 []): 非逐月章节请返回 []',
          '- actionableAdvice (字符串数组，2~3条，每条 12~200字): 可落地的节奏与避坑建议',
          '- reflectionQuestions (字符串数组，每条 8~200字；第 1~4 章 1~2 条，第 5 章 3~4 条)',
        ].join('\n')
      : [
          'You write a grounded, plain-English chapter of "The Timing Almanac" (Annual & Rolling 12-Month Solar-Term Guide). Strictly obey allowedFacts and never contradict the locked free preview.',
          'Important: do NOT write "favorable element", "lucky element", "strong chart", "weak chart", "missing luck", "dayun", "10-year luck", "starting age", "身旺", "身弱", or "喜用神" anywhere; never give medical or financial advice. If hourPillarOmitted is true, do NOT write "Hour Pillar", "late-life", "late life", or "children palace" anywhere.',
          'Return strictly one valid JSON object (no markdown fences, no null values, no empty strings) with ALL 8 required keys:',
          '- title (string, 4-160 chars)',
          '- coreTakeaway (string, 15-240 chars): one-sentence executive takeaway',
          '- evidenceAnchors (array of 2-4 strings, 4-70 chars each): deterministic facts from allowedFacts',
          '- body (string, 80-1500 chars): cohesive chapter overview',
          '- subsections (array of 2-3 objects, each { heading: 4-80 chars, content: 40-900 chars })',
          isMonthlyChapter
            ? '- monthlyGuidance (array of 6 objects matching allowedFacts.months indices: { index: number, focus: 15-220 chars, precaution: 15-220 chars })'
            : '- monthlyGuidance (empty array []): return [] for non-monthly chapters',
          '- actionableAdvice (array of 2-3 strings, 12-200 chars each)',
          '- reflectionQuestions (array of strings, 8-200 chars each: 1-2 for Ch1-4, 3-4 for Ch5)',
        ].join('\n');

  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await generateText({
        model,
        maxOutputTokens: 6144,
        output: Output.object({ schema: TimingChapterOutputSchema }),
        system: systemPrompt,
        prompt: JSON.stringify({
          language: locale === 'zh' ? 'Simplified Chinese (简体中文)' : 'English',
          chapter: chEv,
          lockedFreeProfile: lockedSample.profileContent,
          hourPillarOmitted: evidence.hourPillarOmitted,
        }),
      });
      const promptTokens = res.usage?.inputTokens ?? 0;
      const completionTokens = res.usage?.outputTokens ?? 0;
      const costMicros = Math.round(promptTokens * 0.15 + completionTokens * 0.6);

      if (!res.output) {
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

      const check = validateTimingChapterOutput(candidate, evidence);
      const missingCore =
        !candidate.coreTakeaway ||
        evidenceAnchors.length === 0 ||
        subsections.length === 0 ||
        actionableAdvice.length === 0 ||
        reflectionQuestions.length === 0;

      if (!check.valid || missingCore) {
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
        throw new Error(
          `Timing validator failed on ${key}: ${!check.valid ? check.violations.join('; ') : 'Missing required v2 fields'}`,
        );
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
      if (process.env.NODE_ENV !== 'test') {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[timing-report-gen] ${key} attempt ${attempt}/2 failed (${modelId}): ${msg}`);
      }
    }
  }
  throw lastErr;
}
