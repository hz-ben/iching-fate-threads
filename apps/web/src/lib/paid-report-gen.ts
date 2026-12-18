import { buildTimingInterpretationEvidence, type ChapterEvidence, type ElementEn, type InterpretationEvidence } from '@iching/core';
import { Output, generateText } from 'ai';
import { z } from 'zod';
import { resolveLanguageModel } from './ai-provider';
import { deliverClaimedReportEmail } from './email';
import { ELEMENT_ZH, localeFromPromptVersion, STEM_ELEMENT_ZH, type Locale } from './i18n';
import { getOrderProductType } from './products';
import { findForbiddenViolations, PAID_ONLY_FORBIDDEN_PATTERNS } from './report-guardrails';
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

export function validatePaidChapterOutput(
  chapter: PaidReportChapter,
  evidence: InterpretationEvidence,
): { valid: true } | { valid: false; violations: string[] } {
  const text = collectChapterValidationText(chapter);
  const violations = findForbiddenViolations(
    text,
    PAID_ONLY_FORBIDDEN_PATTERNS,
    evidence.hourPillarOmitted,
  );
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
): PaidReportChapter {
  const facts = chEv.allowedFacts ?? {};
  const spec = CHAPTER_SUBSECTION_SPECS[chEv.chapter] ?? CHAPTER_SUBSECTION_SPECS[1];
  const counts = evidence.visibleElementCounts;
  const pillarCountLabelZh = evidence.hourPillarOmitted ? '3 柱 / 6 个明面干支' : '4 柱 / 8 个明面干支';
  const pillarCountLabelEn = evidence.hourPillarOmitted
    ? '3 verified pillars / 6 visible characters'
    : '4 verified pillars / 8 visible characters';

  if (locale === 'zh') {
    const dmZh = evidence.dayMaster
      ? `${evidence.dayMaster.stemZh}${STEM_ELEMENT_ZH[evidence.dayMaster.stemZh] ?? ''}`
      : '个人日主';
    const zhTitle = ZH_CHAPTER_TITLES[chEv.chapter] ?? chEv.title;
    // Note: Keep 3-pillar notice strictly free of forbidden terms (时柱/晚年/子女宫)
    const scopePrefix = evidence.hourPillarOmitted ? '【三柱稳定核验版 · 聚焦年/月/日 6 字】' : '';
    const elSummaryZh = formatElementCountsSummary(counts, 'zh');
    const seasonBranchZh = readStringFact(facts, 'seasonMonthBranchZh') || readStringFact(facts, 'birthSeasonBranchZh') || '当令月支';

    const anchorsZh: string[] = [
      `日主：${dmZh}`,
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

      return {
        chapter: 1,
        title: zhTitle,
        coreTakeaway: `你的底层基调围绕「${dmZh}」展开，明面五行呈现「${elSummaryZh}」的视觉重心，与购前画像「${lockedSample.profileContent.headline}」同源一致。`,
        evidenceAnchors: anchorsZh,
        body: `${scopePrefix}立足「${dmZh}」核心结构，并与你购前锁定的免费画像标题「${lockedSample.profileContent.headline}」保持一致。明面干支数量仅反映外显气质的比重与沟通第一印象，而非机械的强弱评分。`,
        subsections: [
          {
            heading: spec.subsectionHeadingsZh[0],
            content: `明面分布为「${elSummaryZh}」，其中出现次数较多的元素构成了你处理日常事务时最容易被外界看见的反应模式；而地支内部还包含更细腻的藏干线索（${hiddenList || '以已核验地支主气与中余气为主'}），决定了你在独处或深思时真正的优先级。`,
          },
          {
            heading: spec.subsectionHeadingsZh[1],
            content: `出生月支「${seasonBranchZh}」为你提供了底层的季节气氛。当外部日程长期偏离你的自然节奏时，顺着「${dmZh}」的意象去调整作息、物理环境与信息输入密度，通常比勉强模仿他人的工作方式更能稳定恢复精力。`,
          },
        ],
        actionableAdvice: [
          '记录未来一周中让你精力最集中与最易耗竭的两类任务，对照自身最显性的五行表达方式做日程微调。',
          '若某一五行在明面计数中为 0，请将其理解为“外显比重较低”，留意它是否藏在地支藏干中，切勿误解为缺运或购买改运物品。',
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

      return {
        chapter: 2,
        title: zhTitle,
        coreTakeaway: `天赋与盲区本质上是同一套「${dmZh}」反应机制在顺境与高压下的两面镜像。`,
        evidenceAnchors: anchorsZh,
        body: `${scopePrefix}结合已核验柱位的十神分布（${tenGodsArr.join('、') || '日主与月令对话'}），本节不给性格贴固定好坏标签，而是拆解“同一个优势在压力升高时如何滑向过度代偿”。`,
        subsections: [
          {
            heading: spec.subsectionHeadingsZh[0],
            content: `对照你购前画像中的核心优势，你在秩序可控、目标定义明确的情境里往往能保持专注、稳健推进，并将观察转化成实际产出。十神结构中的主导关系让你习惯先梳理内在标准，再对外做出承诺。`,
          },
          {
            heading: spec.subsectionHeadingsZh[1],
            content: `当节奏失控或外界反复催促时，原本审慎、负责或坚持标准的优势容易翻转为过度自我要求、犹豫或独自硬扛。留意“把所有细节都背在自己身上”的早期信号，比事后懊恼更有效。`,
          },
        ],
        actionableAdvice: [
          '在重要交付前先写下“做到 80 分即可先交付验证”的标准线，防止追求稳妥演变成行动拖延。',
          '每周安排一次 15 分钟复盘：区分哪些坚持基于真实标准，哪些只是压力下的惯性防御。',
        ],
        reflectionQuestions: [
          '最近一次感到疲惫时，你是在执行真正重要的事，还是在替别人的模糊要求兜底？',
        ],
      };
    }

    if (chEv.chapter === 3) {
      const monthPillar = facts.monthPillar as Record<string, unknown> | undefined;
      const monthTag = monthPillar ? `${readStringFact(monthPillar, 'ganZhi')} · ${readStringFact(monthPillar, 'tenGodZh')}` : '';
      if (monthTag) anchorsZh.push(`月柱焦点：${monthTag}`);

      return {
        chapter: 3,
        title: zhTitle,
        coreTakeaway: `${dmZh} 在权责边界清晰、反馈可衡量的协作土壤中最易释放长期复利。`,
        evidenceAnchors: anchorsZh,
        body: `${scopePrefix}${lockedSample.sampleChapter.body} 承接你购前看到的免费样章方向（${lockedSample.sampleChapter.hypotheticalScenarioNote}），${dmZh} 在成果标准清晰、反馈直接的协作环境中往往更容易发挥长期价值，而无需过度依赖模糊的职场表态。`,
        subsections: [
          {
            heading: spec.subsectionHeadingsZh[0],
            content: `月柱${monthTag ? `（${monthTag}）` : ''}揭示了你在工作场域里的自然分工偏好：比起高频无目的的社交对齐，你更适合有明确交付物、能沉淀个人方法论与专业信誉的协作结构。`,
          },
          {
            heading: spec.subsectionHeadingsZh[1],
            content: `假设情境：若你正评估跨部门统筹或新岗位机会，试着把模糊的“期待你多担待”拆解为可验证的里程碑与资源授权范围。明确边界不是挑剔，而是保护你的持续输出效率。`,
          },
        ],
        actionableAdvice: [
          '在接手新项目前，用一页纸写清三件事：唯一关键结果、反馈周期、需要他人配合的接口人。',
          '主动避开职责高度重叠却无决策权的“纯协调角色”，或先争取可量化的主导模块。',
        ],
        reflectionQuestions: [
          '当前工作环境里，哪一项日常汇报或会议流程最不符合你的自然节奏，能否简化？',
        ],
      };
    }

    if (chEv.chapter === 4) {
      return {
        chapter: 4,
        title: zhTitle,
        coreTakeaway: `建立与「${dmZh}」决策节奏匹配的规则型财务护栏，远胜于情绪化追逐短期波动。`,
        evidenceAnchors: anchorsZh,
        body: `${scopePrefix}基于已核验柱位中的财星与印星意象，本章节探讨你在安全感、资源储备与机会试错之间的天然偏好（仅供自我行为观察参考，不构成任何投资或理财建议）。`,
        subsections: [
          {
            heading: spec.subsectionHeadingsZh[0],
            content: `在你的结构中，稳健守成（对确定性的重视）与动态机会（对新路径的敏锐）各自占据不同权重。理解自己更容易“因为过度保守而错失窗口”还是“因为追求掌控而一次性投入过大”，有助于建立更冷静的资源习惯。`,
          },
          {
            heading: spec.subsectionHeadingsZh[1],
            content: `假设情境：面对一项需要持续投入时间或金钱的新尝试时，建议先设立“固定比例试用预算”与“72 小时冷静确认期”，避免在情绪高压或外部焦虑渲染下匆忙做大额承诺。`,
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
        coreTakeaway: `把「先确认彼此真正的需求，再提出解决方案」作为关键沟通开关，能显著降低亲密与协作摩擦。`,
        evidenceAnchors: anchorsZh,
        body: `${scopePrefix}结合日柱（${readStringFact(dayPillar, 'ganZhi') || dmZh}）与整体十神表达，本章检视你在亲密关系、密友与团队合作中的沟通温度、安全距离及冲突应对习惯（不预测婚期或具体伴侣身份）。`,
        subsections: [
          {
            heading: spec.subsectionHeadingsZh[0],
            content: `日支「${dayBranchZh}」往往折射你在卸下社会角色后最舒适的相处氛围。你对真诚、可靠与言行一致有较高期待，但有时未必习惯把情绪诉求直接说出口。`,
          },
          {
            heading: spec.subsectionHeadingsZh[1],
            content: `假设情境：当身边亲近的人倾诉困扰时，你可能本能地想快速帮对方梳理逻辑或给出方案。试着先确认一句“你现在希望我先倾听，还是想一起想办法？”，往往能立即缓解无意间的错位。`,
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
        coreTakeaway: `尊重四季自然的积蓄与展开韵律，把重心放在当下可掌控的节律切换，而非寻找宿命时间表。`,
        evidenceAnchors: anchorsZh,
        body: `${scopePrefix}严格立足已核验的出生月令与柱位结构，本章采用传统自然四季意象来讨论个人的积蓄期、推进期与收敛期切换原则（不包含任何特定年份或未核验岁运推演）。`,
        subsections: [
          {
            heading: spec.subsectionHeadingsZh[0],
            content: `你的月支「${seasonBranchZh}」在传统意象里代表特定的季节气候。自然界从未全年保持同一种扩张速度：有时适合向外伸展、建立连接，有时更适合向内夯实基础、修剪枝叶。`,
          },
          {
            heading: spec.subsectionHeadingsZh[1],
            content: `将「沉淀」视为蓄能而非停滞，将「推进」建立在前期整理之上。当你发现连续数周效率走低时，往往意味着需要从高频产出切换回信息整理与体力恢复阶段。`,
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
      coreTakeaway: `所有解读均锚定同一份确定性天文排盘快照（${evidence.rulesetVersion}），把文化启发转化为可检验的 30 天日常行动。`,
      evidenceAnchors: [
        `规则版本：${evidence.rulesetVersion}`,
        `核验范围：${pillarCountLabelZh}`,
        `日主：${dmZh}`,
      ],
      body: `${scopePrefix}计算透明度说明：本次采用规则版本 ${evidence.rulesetVersion}。全篇解读均直接锚定你的确定性命盘快照（${pillarCountLabelZh}），并严格与你购前锁定的免费画像保持一致，不包含未经独立校验的流年或岁运预测。`,
      subsections: [
        {
          heading: spec.subsectionHeadingsZh[0],
          content: `你的命盘经过双轨历法核验（年月按绝对交节瞬间切换，日时按当地真太阳时与 23:00 换日边界校验）。${evidence.hourPillarOmitted ? '由于精确出生时分暂未覆盖完整单柱范围，本版报告严格限定于年、月、日三柱稳定事实，确保每条论述均有客观依据。' : '四柱信息完整稳定，明面八字与地支藏干均已纳入对应章节的结构化依据。'}`,
        },
        {
          heading: spec.subsectionHeadingsZh[1],
          content: `建议在接下来 30 天里只挑 1 个微小实验开始：例如在工作或沟通中刻意设置一个更清晰边界，每周日晚花 10 分钟记录实际体感与结果反馈。真正的改变来自现实观察与微小校准。`,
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
  // Note: Keep 3-pillar notice strictly free of forbidden tokens (Hour Pillar / late-life / children palace)
  const scopePrefix = evidence.hourPillarOmitted
    ? '[Verified 3-Pillar Scope · Year, Month & Day Pillars] '
    : '';
  const elSummaryEn = formatElementCountsSummary(counts, 'en');
  const seasonBranchEn =
    readStringFact(facts, 'seasonMonthBranch') || readStringFact(facts, 'birthSeasonBranch') || 'your birth month branch';

  const anchorsEn: string[] = [
    `Day Master: ${dmShort}`,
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

    return {
      chapter: 1,
      title: chEv.title,
      coreTakeaway: `Your baseline temperament centers on ${dmShort}, expressed through a surface pattern of ${elSummaryEn}—directly aligned with "${lockedSample.profileContent.headline}".`,
      evidenceAnchors: anchorsEn,
      body: `${scopePrefix}Rooted in ${dm} and aligned with your verified preview (${lockedSample.profileContent.headline}), this chapter translates your surface character counts and underlying branch layers into plain everyday patterns.`,
      subsections: [
        {
          heading: spec.subsectionHeadingsEn[0],
          content: `Across your visible surface characters (${elSummaryEn}), the highest-frequency elements shape your immediate, outward style. Beneath that surface, hidden stems inside your branches (${hiddenList || 'documented in your pillar snapshot'}) show quieter inner drivers that explain why your private priorities can feel more nuanced than first impressions suggest.`,
        },
        {
          heading: spec.subsectionHeadingsEn[1],
          content: `Born in the ${seasonBranchEn} month, your chart carries a distinct seasonal climate. Adjusting your daily workspace, pacing, and recovery habits to suit ${dmShort}'s natural rhythm works far better than forcing yourself into someone else's productivity mold.`,
        },
      ],
      actionableAdvice: [
        'Track two tasks this week that noticeably recharge you versus two that drain you fastest, and note which elemental theme they echo.',
        'Treat any 0-count surface element purely as lower outward prominence—check whether it sits inside your hidden stems rather than assuming anything is lacking.',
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

    return {
      chapter: 2,
      title: chEv.title,
      coreTakeaway: `Your clearest strengths and recurring blind spots stem from the exact same ${dmShort} instinct operating at different stress levels.`,
      evidenceAnchors: anchorsEn,
      body: `${scopePrefix}Drawing from your verified Ten-God relationships (${tenGodsArr.join(', ') || dmShort}), this chapter maps how your natural strengths behave when things run smoothly versus when urgency spikes.`,
      subsections: [
        {
          heading: spec.subsectionHeadingsEn[0],
          content: `Echoing your pre-purchase profile, you bring recognizable steadiness and clarity when goals and ownership lines are tangible. Your visible Ten-God mix favors building trust through follow-through rather than empty theatrics.`,
        },
        {
          heading: spec.subsectionHeadingsEn[1],
          content: `Under sustained pressure, that same conscientiousness can tighten into over-preparation, reluctance to delegate, or absorbing ambiguous expectations silently. Catching that pivot early keeps high standards from turning into unnecessary friction.`,
        },
      ],
      actionableAdvice: [
        'Define an "80% ready to share" milestone before starting complex deliverables so carefulness does not stall momentum.',
        'Schedule a 10-minute Friday check-in to separate true quality standards from perfectionism triggered by stress.',
      ],
      reflectionQuestions: [
        'During your last exhausting week, were you solving the real bottleneck or quietly carrying someone else’s unclear expectations?',
      ],
    };
  }

  if (chEv.chapter === 3) {
    const monthPillar = facts.monthPillar as Record<string, unknown> | undefined;
    const monthTag = monthPillar
      ? `${readStringFact(monthPillar, 'ganZhi')} · ${readStringFact(monthPillar, 'tenGodEn').split('(')[0].trim()}`
      : '';
    if (monthTag) anchorsEn.push(`Month Pillar: ${monthTag}`);

    return {
      chapter: 3,
      title: chEv.title,
      coreTakeaway: `${dmShort} builds strongest long-term momentum in environments with clear deliverables and direct feedback loops.`,
      evidenceAnchors: anchorsEn,
      body: `${scopePrefix}${lockedSample.sampleChapter.body} Extending that preview (${lockedSample.sampleChapter.hypotheticalScenarioNote}), notice how ${dm} expresses clearest momentum when success criteria are concrete rather than purely political.`,
      subsections: [
        {
          heading: spec.subsectionHeadingsEn[0],
          content: `Your Month Pillar${monthTag ? ` (${monthTag})` : ''} points to how you prefer to collaborate: environments that reward tangible craft, clear accountability, and steady iteration energize you far more than vague consensus loops.`,
        },
        {
          heading: spec.subsectionHeadingsEn[1],
          content: `Hypothetical scenario: if you are weighing a cross-functional role or new project lead opportunity, translate fuzzy expectations into one concrete deliverable and explicit decision authority before committing.`,
        },
      ],
      actionableAdvice: [
        'Before taking on a new mandate, write a one-paragraph scope note naming the primary outcome, cadence, and decision owner.',
        'Limit open-ended coordination commitments that lack measurable ownership.',
      ],
      reflectionQuestions: [
        'Which recurring meeting or workflow in your current week adds noise without helping you ship clearer work?',
      ],
    };
  }

  if (chEv.chapter === 4) {
    return {
      chapter: 4,
      title: chEv.title,
      coreTakeaway: `Pairing simple automated guardrails with your natural ${dmShort} pacing reduces money friction far better than chasing short-term optics.`,
      evidenceAnchors: anchorsEn,
      body: `${scopePrefix}Grounded in your Wealth and Resource Ten-God placements, this chapter examines your natural habits around security, stewardship, and opportunity sizing (for cultural self-reflection only, not financial or investment advice).`,
      subsections: [
        {
          heading: spec.subsectionHeadingsEn[0],
          content: `Whether your Wealth and Resource indicators sit prominently on the surface or quietly inside branch hidden stems, they illuminate how easily you balance steady reserves against exploratory bets.`,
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
      coreTakeaway: `Checking whether someone wants listening or problem-solving first unlocks cleaner closeness for ${dmShort}.`,
      evidenceAnchors: anchorsEn,
      body: `${scopePrefix}Looking at your Day Branch (${dayBranchEn}) alongside your visible Ten-God signals, this chapter reflects on how you set boundaries, express care, and respond during interpersonal tension (without predicting partner identity or fate).`,
      subsections: [
        {
          heading: spec.subsectionHeadingsEn[0],
          content: `Your Day Branch reflects the private relational atmosphere you trust most: reliability, clarity, and mutual respect matter deeply to you, even when you prefer showing care through steady actions over dramatic declarations.`,
        },
        {
          heading: spec.subsectionHeadingsEn[1],
          content: `Hypothetical scenario: when someone close shares frustration, your instinct may jump straight to organizing fixes. Asking first—"Do you want a sounding board right now or help troubleshooting?"—prevents avoidable friction.`,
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
      coreTakeaway: `Aligning with natural seasons of preparation and outward action keeps momentum sustainable without fatalistic timelines.`,
      evidenceAnchors: anchorsEn,
      body: `${scopePrefix}Using your verified birth season (${seasonBranchEn}) and pillar structure as a nature metaphor, this chapter explores non-fatalistic pacing across accumulation, expansion, and consolidation phases (excluding specific calendar years or luck-cycle predictions).`,
      subsections: [
        {
          heading: spec.subsectionHeadingsEn[0],
          content: `In classical Five Elements imagery, ${seasonBranchEn} mirrors a distinct phase of the natural year. Just as seasons alternate between root-building and visible bloom, steady personal growth depends on recognizing when to deepen craft versus when to launch externally.`,
        },
        {
          heading: spec.subsectionHeadingsEn[1],
          content: `Treat quieter consolidation stretches as deliberate preparation rather than falling behind. When output starts feeling brittle, shifting back toward study, simplification, and physical recovery restores clear judgment.`,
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
    coreTakeaway: `Every insight traces directly to your deterministic snapshot (${evidence.rulesetVersion}), turning symbolism into a grounded 30-day self-observation plan.`,
    evidenceAnchors: [
      `Ruleset: ${evidence.rulesetVersion}`,
      `Scope: ${pillarCountLabelEn}`,
      `Day Master: ${dmShort}`,
    ],
    body: `${scopePrefix}Calculation transparency: Ruleset ${evidence.rulesetVersion}. All reflections trace directly to your deterministic chart snapshot (${pillarCountLabelEn}) and remain consistent with your locked pre-purchase preview, excluding unverified luck-cycle forecasts.`,
    subsections: [
      {
        heading: spec.subsectionHeadingsEn[0],
        content: `Your blueprint combines absolute UTC solar-term calculation for Year/Month with True Solar Time and the 23:00 day boundary for Day/Hour. ${evidence.hourPillarOmitted ? 'Because exact birth minutes could not narrow the fourth pillar to a single branch, this edition restricts every claim strictly to your three invariant pillars.' : 'All four pillars are verified, keeping surface element counts and branch hidden stems clearly distinguished.'}`,
      },
      {
        heading: spec.subsectionHeadingsEn[1],
        content: `Over the next 30 days, choose just one friction point from Chapters 1–6 and run a gentle weekly check-in. Real clarity comes from noticing concrete patterns in daily life rather than treating symbols as fixed fate.`,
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
  const evidence = storedChart.evidenceSnapshot;
  const resolved = resolveLanguageModel('paid');

  const completedChapters: PaidReportChapter[] = [];

  const systemPrompt =
    locale === 'zh'
      ? [
          '请使用温和、严谨、通俗易懂的简体中文撰写付费深度报告的单个章节，严格遵守 allowedFacts 且不得与购前锁定的免费样章自相矛盾。',
          '结构要求：先提炼一句核心洞察，再结合确定性依据展开主体论述，并分出 2 个结构清晰的子板块（如有具体生活/职场示例，必须明确标明“假设情境”），最后给出可落地的日常微调建议与反思问题。',
          '重要禁令：正文中任何字段都绝对不要出现“身旺”“身弱”“喜用神”“五行缺X”“十年大运”“起运年龄”“大运流年”等字眼（即便是否定或免责声明也不要出现）。如果 hourPillarOmitted 为 true，所有字段都绝对不要出现“时柱”“晚年”“子女宫”等字眼。',
          '严格只输出一个合法 JSON 对象（不要使用 Markdown 代码块，不要传 null 或空字符串），必须包含以下全部 7 个字段：',
          '- title (字符串，4~160字): 本章中文标题（例如“第一章 ...”）',
          '- coreTakeaway (字符串，15~240字): 一句话提炼本章最核心的可执行洞察',
          '- evidenceAnchors (字符串数组，2~4条，每条 4~70字): 直接摘自 allowedFacts 的客观锚点（如“日主：庚金”“月柱：乙巳 · 正财”）',
          '- body (字符串，80~1500字): 本章主干综述（第 3 章须自然承接并延展 lockedSampleChapter 的核心方向）',
          '- subsections (对象数组，2~3项，每项含 heading: 4~80字、content: 40~900字): 章节内子结构剖析',
          '- actionableAdvice (字符串数组，2~3条，每条 12~200字): 务实、非宿命论的日常微调建议',
          '- reflectionQuestions (字符串数组，每条 8~200字；第 1~6 章提供 1~2 条，第 7 章提供 3~4 条自省问题)',
        ].join('\n')
      : [
          'You write a grounded, plain-English cultural self-reflection dossier chapter. Strictly obey allowedFacts and never contradict the locked free preview.',
          'Structure each chapter clearly: start with a crisp executive takeaway, anchor claims to verified chart facts, unpack 2 focused subsections (explicitly label any concrete work/life example as a "hypothetical scenario"), and conclude with practical everyday adjustments and reflection prompts.',
          'Important: do NOT write words like "favorable element", "lucky element", "strong chart", "weak chart", "missing luck", "dayun", "10-year luck", "starting age", "身旺", "身弱", or "喜用神" anywhere in any field (not even in negative disclaimers). If hourPillarOmitted is true, do NOT write "Hour Pillar", "late-life", "late life", or "children palace" anywhere.',
          'Return strictly one valid JSON object (no markdown fences, no null values, no empty strings) containing ALL 7 required keys:',
          '- title (string, 4-160 chars)',
          '- coreTakeaway (string, 15-240 chars): one-sentence executive takeaway for this chapter',
          '- evidenceAnchors (array of 2-4 strings, 4-70 chars each): exact deterministic facts from allowedFacts',
          '- body (string, 80-1500 chars): cohesive chapter overview (Chapter 3 must naturally extend lockedSampleChapter without contradicting it)',
          '- subsections (array of 2-3 objects, each { heading: 4-80 chars, content: 40-900 chars }): clear intra-chapter sub-sections',
          '- actionableAdvice (array of 2-3 strings, 12-200 chars each): grounded, non-fatalistic practical steps',
          '- reflectionQuestions (array of strings, 8-200 chars each: 1-2 prompts for Chapters 1-6, and 3-4 prompts for Chapter 7)',
        ].join('\n');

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

      const spec = CHAPTER_SUBSECTION_SPECS[chEv.chapter] ?? CHAPTER_SUBSECTION_SPECS[1];

      let chapterObj!: PaidReportChapter;
      if (resolved) {
        const { model, modelId } = resolved;
        let lastChapterErr: unknown = null;
        for (let chapterTry = 1; chapterTry <= 2; chapterTry++) {
          try {
            const res = await generateText({
              model,
              maxOutputTokens: 6144,
              output: Output.object({ schema: PaidChapterOutputSchema }),
              system: systemPrompt,
              prompt: JSON.stringify({
                language: locale === 'zh' ? 'Simplified Chinese (简体中文)' : 'English',
                chapter: chEv,
                recommendedSubsectionHeadings:
                  locale === 'zh' ? spec.subsectionHeadingsZh : spec.subsectionHeadingsEn,
                lockedFreeProfile: lockedSample.profileContent,
                lockedSampleChapter: lockedSample.sampleChapter,
                hourPillarOmitted: evidence.hourPillarOmitted,
              }),
            });
            const usage = res.usage;
            const promptTokens = usage?.inputTokens ?? 0;
            const completionTokens = usage?.outputTokens ?? 0;
            const costMicros = Math.round(promptTokens * 0.15 + completionTokens * 0.6);

            if (!res.output) {
              await recordLlmCall({
                refType: 'paid',
                refId: order.id,
                section: key,
                model: modelId,
                promptTokens,
                completionTokens,
                costMicros,
                status: 'error',
              });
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
            const check = validatePaidChapterOutput(candidate, evidence);
            const structCheck = validateV2PaidChapterStructure(candidate);
            if (!check.valid || !structCheck.valid) {
              const reasonText = [
                ...(!check.valid ? check.violations : []),
                ...(!structCheck.valid ? [`Missing required v2 fields: ${structCheck.missing.join(', ')}`] : []),
              ].join('; ');
              await recordLlmCall({
                refType: 'paid',
                refId: order.id,
                section: key,
                model: modelId,
                promptTokens,
                completionTokens,
                costMicros,
                status: 'val_failed',
              });
              throw new Error(`Validator failed on ${key}: ${reasonText}`);
            }
            await recordLlmCall({
              refType: 'paid',
              refId: order.id,
              section: key,
              model: modelId,
              promptTokens,
              completionTokens,
              costMicros,
              status: 'ok',
            });
            chapterObj = candidate;
            lastChapterErr = null;
            break;
          } catch (attemptErr) {
            lastChapterErr = attemptErr;
            if (process.env.NODE_ENV !== 'test') {
              const reason = attemptErr instanceof Error ? attemptErr.message : String(attemptErr);
              console.warn(`[paid-report-gen] ${key} attempt ${chapterTry}/2 failed (${modelId}): ${reason}`);
            }
          }
        }
        if (lastChapterErr) {
          throw lastChapterErr;
        }
      } else {
        chapterObj = buildDeterministicPaidChapter(chEv, evidence, lockedSample, locale);
        const check = validatePaidChapterOutput(chapterObj, evidence);
        if (!check.valid) {
          throw new Error(`Fallback validator failed on ${key}: ${check.violations.join('; ')}`);
        }
        await recordLlmCall({
          refType: 'paid',
          refId: order.id,
          section: key,
          model: 'deterministic-template',
          promptTokens: 0,
          completionTokens: 0,
          costMicros: 0,
          status: 'fallback',
        });
      }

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
