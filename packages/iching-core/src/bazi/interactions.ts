import type {
  BaziChartResult,
  BranchInteractionFact,
  DayMasterRootFact,
  ElementEn,
  NatalBranchInteractionFact,
  NatalStemInteractionFact,
  NatalStructureSummary,
  NatalVoidPlacementFact,
  PillarFact,
  SurfaceHiddenContrastFact,
  TransitPillarDynamicFact,
  TransitStemInteractionFact,
} from '../types';
import { STEM_META, TEN_GOD_EN } from './pillars';

type PillarPosition = 'year' | 'month' | 'day' | 'hour';

const POSITION_STEM_ZH: Record<PillarPosition, string> = {
  year: '年干',
  month: '月干',
  day: '日主',
  hour: '时干',
};

const POSITION_STEM_EN: Record<PillarPosition, string> = {
  year: 'Year Stem',
  month: 'Month Stem',
  day: 'Day Master',
  hour: 'Hour Stem',
};

const POSITION_BRANCH_ZH: Record<PillarPosition, string> = {
  year: '年支',
  month: '月支',
  day: '日支',
  hour: '时支',
};

const POSITION_BRANCH_EN: Record<PillarPosition, string> = {
  year: 'Year Branch',
  month: 'Month Branch',
  day: 'Day Branch',
  hour: 'Hour Branch',
};

const POSITION_PILLAR_ZH: Record<PillarPosition, string> = {
  year: '年柱',
  month: '月柱',
  day: '日柱',
  hour: '时柱',
};

const POSITION_PILLAR_EN: Record<PillarPosition, string> = {
  year: 'Year Pillar',
  month: 'Month Pillar',
  day: 'Day Pillar',
  hour: 'Hour Pillar',
};

const ELEMENT_ZH: Record<ElementEn, string> = {
  Wood: '木',
  Fire: '火',
  Earth: '土',
  Metal: '金',
  Water: '水',
};

const GENERATES: Record<ElementEn, ElementEn> = {
  Wood: 'Fire',
  Fire: 'Earth',
  Earth: 'Metal',
  Metal: 'Water',
  Water: 'Wood',
};

const CONTROLS: Record<ElementEn, ElementEn> = {
  Wood: 'Earth',
  Earth: 'Water',
  Water: 'Fire',
  Fire: 'Metal',
  Metal: 'Wood',
};

/** 天干五合 */
const STEM_COMBINE_MAP: Record<string, { partner: string; result: ElementEn }> = {
  甲: { partner: '己', result: 'Earth' },
  己: { partner: '甲', result: 'Earth' },
  乙: { partner: '庚', result: 'Metal' },
  庚: { partner: '乙', result: 'Metal' },
  丙: { partner: '辛', result: 'Water' },
  辛: { partner: '丙', result: 'Water' },
  丁: { partner: '壬', result: 'Wood' },
  壬: { partner: '丁', result: 'Wood' },
  戊: { partner: '癸', result: 'Fire' },
  癸: { partner: '戊', result: 'Fire' },
};

/** 天干四冲 */
const STEM_CLASH_MAP: Record<string, string> = {
  甲: '庚',
  庚: '甲',
  乙: '辛',
  辛: '乙',
  丙: '壬',
  壬: '丙',
  丁: '癸',
  癸: '丁',
};

/** 地支六冲 */
const BRANCH_CLASH_MAP: Record<string, string> = {
  子: '午',
  午: '子',
  丑: '未',
  未: '丑',
  寅: '申',
  申: '寅',
  卯: '酉',
  酉: '卯',
  辰: '戌',
  戌: '辰',
  巳: '亥',
  亥: '巳',
};

/** 地支六合 */
const BRANCH_COMBINE_MAP: Record<string, string> = {
  子: '丑',
  丑: '子',
  寅: '亥',
  亥: '寅',
  卯: '戌',
  戌: '卯',
  辰: '酉',
  酉: '辰',
  巳: '申',
  申: '巳',
  午: '未',
  未: '午',
};

/** 地支六害 */
const BRANCH_HARM_MAP: Record<string, string> = {
  子: '未',
  未: '子',
  丑: '午',
  午: '丑',
  寅: '巳',
  巳: '寅',
  卯: '辰',
  辰: '卯',
  申: '亥',
  亥: '申',
  酉: '戌',
  戌: '酉',
};

/** 地支相刑（含无礼之刑、恃势之刑、无恩之刑与自刑） */
const BRANCH_PUNISHMENT_PAIRS = new Set<string>([
  '子卯',
  '卯子',
  '寅巳',
  '巳寅',
  '巳申',
  '申巳',
  '寅申',
  '申寅',
  '丑戌',
  '戌丑',
  '戌未',
  '未戌',
  '丑未',
  '未丑',
  '辰辰',
  '午午',
  '酉酉',
  '亥亥',
]);

/** 地支三合局与半合（含中神子午卯酉） */
const THREE_HARMONY_GROUPS: Array<{ members: [string, string, string]; cardinal: string; element: ElementEn }> = [
  { members: ['申', '子', '辰'], cardinal: '子', element: 'Water' },
  { members: ['寅', '午', '戌'], cardinal: '午', element: 'Fire' },
  { members: ['巳', '酉', '丑'], cardinal: '酉', element: 'Metal' },
  { members: ['亥', '卯', '未'], cardinal: '卯', element: 'Wood' },
];

function findHalfHarmony(a: string, b: string): ElementEn | null {
  if (a === b) return null;
  for (const g of THREE_HARMONY_GROUPS) {
    if (g.members.includes(a) && g.members.includes(b) && (a === g.cardinal || b === g.cardinal)) {
      return g.element;
    }
  }
  return null;
}

export function classifyStemPair(
  a: string,
  b: string,
): { kind: 'combine'; resultElement: ElementEn } | { kind: 'clash' } | null {
  const comb = STEM_COMBINE_MAP[a];
  if (comb && comb.partner === b) {
    return { kind: 'combine', resultElement: comb.result };
  }
  if (STEM_CLASH_MAP[a] === b) {
    return { kind: 'clash' };
  }
  return null;
}

export function isSamePolarityControlOrClash(stemA: string, stemB: string): boolean {
  if (STEM_CLASH_MAP[stemA] === stemB) return true;
  const metaA = STEM_META[stemA];
  const metaB = STEM_META[stemB];
  if (!metaA || !metaB) return false;
  if (metaA.polarity !== metaB.polarity) return false;
  return CONTROLS[metaA.element] === metaB.element || CONTROLS[metaB.element] === metaA.element;
}

/**
 * Computes transit (annual or monthly) stem, branch, and pillar-level interactions
 * against verified natal pillars. Shared across timing.ts to avoid duplicate interaction logic.
 */
export function computeTransitToNatalInteractions(
  transitGanZhi: string,
  transitStemZh: string,
  transitBranchZh: string,
  activePillars: PillarFact[],
): {
  branchInteractions: BranchInteractionFact[];
  stemInteractions: TransitStemInteractionFact[];
  pillarDynamics: TransitPillarDynamicFact[];
} {
  const branchInteractions: BranchInteractionFact[] = [];
  const stemInteractions: TransitStemInteractionFact[] = [];
  const pillarDynamics: TransitPillarDynamicFact[] = [];

  for (const p of activePillars) {
    const nStem = p.stemZh;
    const nBranch = p.branchZh;

    // 1. Stem interactions (combine / clash)
    const stemRel = classifyStemPair(transitStemZh, nStem);
    if (stemRel) {
      const involvesDayMaster = p.position === 'day';
      if (stemRel.kind === 'combine') {
        const resZh = ELEMENT_ZH[stemRel.resultElement];
        stemInteractions.push({
          natalPosition: p.position,
          natalStemZh: nStem,
          transitStemZh,
          kind: 'combine',
          involvesDayMaster,
          resultElement: stemRel.resultElement,
          labelZh: involvesDayMaster
            ? `${transitStemZh}${nStem}相合（合日主，呈${resZh}象牵引）`
            : `${transitStemZh}${nStem}相合（引动${POSITION_STEM_ZH[p.position]}）`,
          labelEn: involvesDayMaster
            ? `${transitStemZh}-${nStem} Stem Combine with Day Master (${stemRel.resultElement} pull)`
            : `${transitStemZh}-${nStem} Stem Combine (${POSITION_STEM_EN[p.position]})`,
        });
      } else {
        stemInteractions.push({
          natalPosition: p.position,
          natalStemZh: nStem,
          transitStemZh,
          kind: 'clash',
          involvesDayMaster,
          labelZh: involvesDayMaster
            ? `${transitStemZh}${nStem}天干相冲（直冲日主，决策张力增强）`
            : `${transitStemZh}${nStem}天干相冲（激荡${POSITION_STEM_ZH[p.position]}）`,
          labelEn: involvesDayMaster
            ? `${transitStemZh}-${nStem} Stem Clash against Day Master`
            : `${transitStemZh}-${nStem} Stem Clash (${POSITION_STEM_EN[p.position]})`,
        });
      }
    }

    // 2. Branch interactions (ordered by classical prominence)
    const isClash = BRANCH_CLASH_MAP[transitBranchZh] === nBranch;
    const isCombine = BRANCH_COMBINE_MAP[transitBranchZh] === nBranch;
    const isHarm = BRANCH_HARM_MAP[transitBranchZh] === nBranch;
    const isPunishment = BRANCH_PUNISHMENT_PAIRS.has(`${transitBranchZh}${nBranch}`);
    const halfEl = findHalfHarmony(transitBranchZh, nBranch);
    const isSame = transitBranchZh === nBranch;

    if (isClash) {
      branchInteractions.push({
        natalPosition: p.position,
        natalBranchZh: nBranch,
        transitBranchZh,
        kind: 'clash',
        labelZh: `${transitBranchZh}${nBranch}相冲（引动${POSITION_BRANCH_ZH[p.position]}）`,
        labelEn: `${transitBranchZh}-${nBranch} Clash (activates ${POSITION_BRANCH_EN[p.position]})`,
      });
    } else if (isCombine) {
      branchInteractions.push({
        natalPosition: p.position,
        natalBranchZh: nBranch,
        transitBranchZh,
        kind: 'combine',
        labelZh: `${transitBranchZh}${nBranch}六合（协和${POSITION_BRANCH_ZH[p.position]}）`,
        labelEn: `${transitBranchZh}-${nBranch} Combine (harmonizes ${POSITION_BRANCH_EN[p.position]})`,
      });
    } else if (isHarm) {
      branchInteractions.push({
        natalPosition: p.position,
        natalBranchZh: nBranch,
        transitBranchZh,
        kind: 'harm',
        labelZh: `${transitBranchZh}${nBranch}相害（留意${POSITION_BRANCH_ZH[p.position]}细节摩擦）`,
        labelEn: `${transitBranchZh}-${nBranch} Friction (watch ${POSITION_BRANCH_EN[p.position]} nuances)`,
      });
    } else if (isPunishment) {
      branchInteractions.push({
        natalPosition: p.position,
        natalBranchZh: nBranch,
        transitBranchZh,
        kind: 'punishment',
        labelZh: isSame
          ? `${transitBranchZh}${nBranch}自刑（留意${POSITION_BRANCH_ZH[p.position]}自我纠结）`
          : `${transitBranchZh}${nBranch}相刑（留意${POSITION_BRANCH_ZH[p.position]}内部磨合）`,
        labelEn: isSame
          ? `${transitBranchZh}-${nBranch} Self-Tension (watch overthinking around ${POSITION_BRANCH_EN[p.position]})`
          : `${transitBranchZh}-${nBranch} Tension (watch adjustment friction around ${POSITION_BRANCH_EN[p.position]})`,
      });
    } else if (halfEl) {
      branchInteractions.push({
        natalPosition: p.position,
        natalBranchZh: nBranch,
        transitBranchZh,
        kind: 'half_harmony',
        labelZh: `${transitBranchZh}${nBranch}半合${ELEMENT_ZH[halfEl]}（助推${POSITION_BRANCH_ZH[p.position]}协作）`,
        labelEn: `${transitBranchZh}-${nBranch} Half-Harmony (${halfEl} synergy with ${POSITION_BRANCH_EN[p.position]})`,
      });
    } else if (isSame) {
      branchInteractions.push({
        natalPosition: p.position,
        natalBranchZh: nBranch,
        transitBranchZh,
        kind: 'same',
        labelZh: `${transitBranchZh}${nBranch}同支共振（强化${POSITION_BRANCH_ZH[p.position]}议题）`,
        labelEn: `${transitBranchZh}-${nBranch} Resonance (amplifies ${POSITION_BRANCH_EN[p.position]})`,
      });
    }

    // 3. Pillar-level dynamics (天克地冲 / 伏吟)
    if (transitGanZhi === p.ganZhi) {
      pillarDynamics.push({
        natalPosition: p.position,
        natalGanZhi: p.ganZhi,
        transitGanZhi,
        kind: 'fu_yin',
        labelZh: `与${POSITION_PILLAR_ZH[p.position]}「${p.ganZhi}」伏吟同频（既有议题被放大重演）`,
        labelEn: `Identical Pillar Resonance (FuYin) with ${POSITION_PILLAR_EN[p.position]} ${p.ganZhi}`,
      });
    } else if (isClash && isSamePolarityControlOrClash(transitStemZh, nStem)) {
      pillarDynamics.push({
        natalPosition: p.position,
        natalGanZhi: p.ganZhi,
        transitGanZhi,
        kind: 'fan_yin',
        labelZh: `与${POSITION_PILLAR_ZH[p.position]}「${p.ganZhi}」天克地冲（强变动切换窗）`,
        labelEn: `Stem-and-Branch Clash (FanYin) with ${POSITION_PILLAR_EN[p.position]} ${p.ganZhi}`,
      });
    }
  }

  return { branchInteractions, stemInteractions, pillarDynamics };
}

/**
 * Computes rich, strictly deterministic structural facts within the natal chart itself
 * (no strength/favorable-element claims; respects 3-pillar isolation automatically).
 */
export function analyzeNatalStructure(chart: BaziChartResult): NatalStructureSummary | undefined {
  if (
    chart.sellability === 'PREVIEW_ONLY_BLOCKED' ||
    !chart.pillars.year ||
    !chart.pillars.month ||
    !chart.pillars.day ||
    !chart.dayMaster ||
    !chart.visibleElementCounts
  ) {
    return undefined;
  }

  const activePillars: PillarFact[] = [
    chart.pillars.year,
    chart.pillars.month,
    chart.pillars.day,
    ...(chart.pillars.hour ? [chart.pillars.hour] : []),
  ];

  const dmStemZh = chart.dayMaster.stemZh;
  const dmElement = STEM_META[dmStemZh].element;
  const monthBranchEl = chart.pillars.month.branchElement;

  // 1. Seasonal alignment (objective five-element relationship with birth month branch)
  let seasonalKind: NatalStructureSummary['seasonalRelation']['kind'];
  let seasonalZh: string;
  let seasonalEn: string;
  if (monthBranchEl === dmElement) {
    seasonalKind = 'same_element';
    seasonalZh = `生于${chart.pillars.month.branchZh}月（${ELEMENT_ZH[monthBranchEl]}令），月令五行与日主同气呼应`;
    seasonalEn = `Born in the ${chart.pillars.month.branchEn.split('(')[0].trim()} month (${monthBranchEl}), sharing the same seasonal element as the Day Master`;
  } else if (GENERATES[monthBranchEl] === dmElement) {
    seasonalKind = 'month_generates_dm';
    seasonalZh = `生于${chart.pillars.month.branchZh}月（${ELEMENT_ZH[monthBranchEl]}令），月令自然生助日主${ELEMENT_ZH[dmElement]}`;
    seasonalEn = `Born in the ${chart.pillars.month.branchEn.split('(')[0].trim()} month (${monthBranchEl}), whose seasonal climate naturally nourishes ${dmElement}`;
  } else if (GENERATES[dmElement] === monthBranchEl) {
    seasonalKind = 'dm_generates_month';
    seasonalZh = `生于${chart.pillars.month.branchZh}月（${ELEMENT_ZH[monthBranchEl]}令），日主${ELEMENT_ZH[dmElement]}向外生发输出至月令`;
    seasonalEn = `Born in the ${chart.pillars.month.branchEn.split('(')[0].trim()} month (${monthBranchEl}), drawing the Day Master (${dmElement}) into outward expression`;
  } else if (CONTROLS[dmElement] === monthBranchEl) {
    seasonalKind = 'dm_controls_month';
    seasonalZh = `生于${chart.pillars.month.branchZh}月（${ELEMENT_ZH[monthBranchEl]}令），日主${ELEMENT_ZH[dmElement]}直面月令务实资源课题`;
    seasonalEn = `Born in the ${chart.pillars.month.branchEn.split('(')[0].trim()} month (${monthBranchEl}), orienting the Day Master (${dmElement}) toward active resource stewardship`;
  } else {
    seasonalKind = 'month_controls_dm';
    seasonalZh = `生于${chart.pillars.month.branchZh}月（${ELEMENT_ZH[monthBranchEl]}令），月令${ELEMENT_ZH[monthBranchEl]}对日主形成外在秩序与淬炼`;
    seasonalEn = `Born in the ${chart.pillars.month.branchEn.split('(')[0].trim()} month (${monthBranchEl}), placing structured seasonal discipline around the Day Master (${dmElement})`;
  }

  // 2. Day Master rooting in verified branch hidden stems (strictly objective)
  const dayMasterRoots: DayMasterRootFact[] = [];
  for (const p of activePillars) {
    for (const h of p.hiddenStems) {
      if (STEM_META[h.stemZh]?.element === dmElement) {
        dayMasterRoots.push({
          position: p.position,
          branchZh: p.branchZh,
          hiddenStemZh: h.stemZh,
          role: h.role,
          tenGodZh: h.tenGodZh,
        });
      }
    }
  }

  // 3. Ten-God distribution (surface stems excluding Day Master + main hidden stems of each branch)
  const tenGodCounts: Record<string, number> = {};
  for (const p of activePillars) {
    if (p.position !== 'day') {
      tenGodCounts[p.tenGodZh] = (tenGodCounts[p.tenGodZh] ?? 0) + 1;
    }
    const mainHidden = p.hiddenStems.find((h) => h.role === 'MAIN');
    if (mainHidden) {
      tenGodCounts[mainHidden.tenGodZh] = (tenGodCounts[mainHidden.tenGodZh] ?? 0) + 1;
    }
  }
  const dominantTenGods = Object.entries(tenGodCounts)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 2)
    .map(([tenGodZh, count]) => ({
      tenGodZh,
      tenGodEn: TEN_GOD_EN[tenGodZh] ?? tenGodZh,
      count,
    }));

  // 4. Pairwise natal stem & branch interactions
  const stemInteractions: NatalStemInteractionFact[] = [];
  const branchInteractions: NatalBranchInteractionFact[] = [];
  const seenThreeHarmonies = new Set<string>();

  for (let i = 0; i < activePillars.length; i++) {
    for (let j = i + 1; j < activePillars.length; j++) {
      const a = activePillars[i];
      const b = activePillars[j];

      const sRel = classifyStemPair(a.stemZh, b.stemZh);
      if (sRel) {
        const involvesDayMaster = a.position === 'day' || b.position === 'day';
        if (sRel.kind === 'combine') {
          stemInteractions.push({
            positions: [a.position, b.position],
            stemsZh: [a.stemZh, b.stemZh],
            kind: 'combine',
            involvesDayMaster,
            resultElement: sRel.resultElement,
            labelZh: `${POSITION_STEM_ZH[a.position]}${a.stemZh}与${POSITION_STEM_ZH[b.position]}${b.stemZh}五合（呈${ELEMENT_ZH[sRel.resultElement]}象协同）`,
            labelEn: `${POSITION_STEM_EN[a.position]} (${a.stemZh}) & ${POSITION_STEM_EN[b.position]} (${b.stemZh}) Stem Combine (${sRel.resultElement} affinity)`,
          });
        } else {
          stemInteractions.push({
            positions: [a.position, b.position],
            stemsZh: [a.stemZh, b.stemZh],
            kind: 'clash',
            involvesDayMaster,
            labelZh: `${POSITION_STEM_ZH[a.position]}${a.stemZh}与${POSITION_STEM_ZH[b.position]}${b.stemZh}天干相冲`,
            labelEn: `${POSITION_STEM_EN[a.position]} (${a.stemZh}) & ${POSITION_STEM_EN[b.position]} (${b.stemZh}) Stem Clash`,
          });
        }
      }

      const bA = a.branchZh;
      const bB = b.branchZh;
      if (BRANCH_CLASH_MAP[bA] === bB) {
        branchInteractions.push({
          positions: [a.position, b.position],
          branchesZh: [bA, bB],
          kind: 'clash',
          labelZh: `${POSITION_BRANCH_ZH[a.position]}${bA}与${POSITION_BRANCH_ZH[b.position]}${bB}六冲（动态张力轴）`,
          labelEn: `${POSITION_BRANCH_EN[a.position]} (${bA}) & ${POSITION_BRANCH_EN[b.position]} (${bB}) Clash`,
        });
      } else if (BRANCH_COMBINE_MAP[bA] === bB) {
        branchInteractions.push({
          positions: [a.position, b.position],
          branchesZh: [bA, bB],
          kind: 'combine',
          labelZh: `${POSITION_BRANCH_ZH[a.position]}${bA}与${POSITION_BRANCH_ZH[b.position]}${bB}六合（内在粘合轴）`,
          labelEn: `${POSITION_BRANCH_EN[a.position]} (${bA}) & ${POSITION_BRANCH_EN[b.position]} (${bB}) Six-Combine`,
        });
      } else if (BRANCH_HARM_MAP[bA] === bB) {
        branchInteractions.push({
          positions: [a.position, b.position],
          branchesZh: [bA, bB],
          kind: 'harm',
          labelZh: `${POSITION_BRANCH_ZH[a.position]}${bA}与${POSITION_BRANCH_ZH[b.position]}${bB}相害（隐性磨合点）`,
          labelEn: `${POSITION_BRANCH_EN[a.position]} (${bA}) & ${POSITION_BRANCH_EN[b.position]} (${bB}) Harm/Friction`,
        });
      } else if (BRANCH_PUNISHMENT_PAIRS.has(`${bA}${bB}`)) {
        branchInteractions.push({
          positions: [a.position, b.position],
          branchesZh: [bA, bB],
          kind: 'punishment',
          labelZh: bA === bB
            ? `${POSITION_BRANCH_ZH[a.position]}与${POSITION_BRANCH_ZH[b.position]}双${bA}自刑（容易在同类议题上反复较真）`
            : `${POSITION_BRANCH_ZH[a.position]}${bA}与${POSITION_BRANCH_ZH[b.position]}${bB}相刑（内在标准拉扯）`,
          labelEn: bA === bB
            ? `${POSITION_BRANCH_EN[a.position]} & ${POSITION_BRANCH_EN[b.position]} Dual-${bA} Self-Tension`
            : `${POSITION_BRANCH_EN[a.position]} (${bA}) & ${POSITION_BRANCH_EN[b.position]} (${bB}) Tension`,
        });
      } else {
        const halfEl = findHalfHarmony(bA, bB);
        if (halfEl) {
          branchInteractions.push({
            positions: [a.position, b.position],
            branchesZh: [bA, bB],
            kind: 'half_harmony',
            resultElement: halfEl,
            labelZh: `${POSITION_BRANCH_ZH[a.position]}${bA}与${POSITION_BRANCH_ZH[b.position]}${bB}半合${ELEMENT_ZH[halfEl]}局`,
            labelEn: `${POSITION_BRANCH_EN[a.position]} (${bA}) & ${POSITION_BRANCH_EN[b.position]} (${bB}) Half-Harmony (${halfEl})`,
          });
        } else if (bA === bB) {
          branchInteractions.push({
            positions: [a.position, b.position],
            branchesZh: [bA, bB],
            kind: 'same',
            labelZh: `${POSITION_BRANCH_ZH[a.position]}与${POSITION_BRANCH_ZH[b.position]}同见「${bA}」（主题加倍凸显）`,
            labelEn: `${POSITION_BRANCH_EN[a.position]} & ${POSITION_BRANCH_EN[b.position]} Repeated Branch (${bA})`,
          });
        }
      }
    }
  }

  // Check full Three-Harmony (三合局) across active pillars
  const branchSet = new Set(activePillars.map((p) => p.branchZh));
  for (const g of THREE_HARMONY_GROUPS) {
    if (g.members.every((m) => branchSet.has(m)) && !seenThreeHarmonies.has(g.element)) {
      seenThreeHarmonies.add(g.element);
      const matched = activePillars.filter((p) => g.members.includes(p.branchZh));
      branchInteractions.unshift({
        positions: matched.map((p) => p.position),
        branchesZh: g.members,
        kind: 'three_harmony',
        resultElement: g.element,
        labelZh: `${g.members.join('')}三合${ELEMENT_ZH[g.element]}局（跨柱成势）`,
        labelEn: `${g.members.join('-')} Full Three-Harmony (${g.element} alliance)`,
      });
    }
  }

  // 5. Day-Pillar Void Branches (日柱空亡落宫)
  const dayVoids = new Set(chart.pillars.day.voidBranches);
  const voidPlacements: NatalVoidPlacementFact[] = [];
  for (const p of activePillars) {
    if (p.position !== 'day' && dayVoids.has(p.branchZh)) {
      voidPlacements.push({
        position: p.position,
        branchZh: p.branchZh,
        labelZh: `${POSITION_BRANCH_ZH[p.position]}「${p.branchZh}」落日柱空亡（对该宫位议题常带有疏离、理想化或先虚后实的体验）`,
        labelEn: `${POSITION_BRANCH_EN[p.position]} (${p.branchZh}) sits in Day-Pillar Void (detachment or unconventional framing in that life area)`,
      });
    }
  }

  // 6. Surface 0-count elements that actually exist in branch hidden stems
  const surfaceVsHiddenContrasts: SurfaceHiddenContrastFact[] = [];
  const allElements: ElementEn[] = ['Wood', 'Fire', 'Earth', 'Metal', 'Water'];
  for (const el of allElements) {
    if (chart.visibleElementCounts[el] === 0) {
      const hiddenLocations: SurfaceHiddenContrastFact['hiddenLocations'] = [];
      for (const p of activePillars) {
        for (const h of p.hiddenStems) {
          if (STEM_META[h.stemZh]?.element === el) {
            hiddenLocations.push({
              position: p.position,
              branchZh: p.branchZh,
              stemZh: h.stemZh,
              role: h.role,
              tenGodZh: h.tenGodZh,
            });
          }
        }
      }
      if (hiddenLocations.length > 0) {
        const locZh = hiddenLocations
          .map((l) => `${POSITION_BRANCH_ZH[l.position]}${l.branchZh}藏${l.stemZh}（${l.tenGodZh}）`)
          .join('、');
        const locEn = hiddenLocations
          .map((l) => `${POSITION_BRANCH_EN[l.position]} ${l.branchZh} (${l.stemZh} · ${TEN_GOD_EN[l.tenGodZh]?.split('(')[0].trim() ?? l.tenGodZh})`)
          .join(', ');
        surfaceVsHiddenContrasts.push({
          element: el,
          elementZh: ELEMENT_ZH[el],
          hiddenLocations,
          labelZh: `${ELEMENT_ZH[el]}在明面干支为 0，但暗藏于${locZh}（外显低调、内在有伏笔）`,
          labelEn: `${el} has 0 surface characters yet sits quietly inside ${locEn} (understated outwardly, active beneath the surface)`,
        });
      }
    }
  }

  // 7. Distill 3-5 high-specificity Structural Signatures (Anti-Barnum Chart Fingerprint)
  const structuralSignaturesZh: string[] = [];
  const structuralSignaturesEn: string[] = [];

  structuralSignaturesZh.push(
    `日主${dmStemZh}${ELEMENT_ZH[dmElement]}·${seasonalZh}${dayMasterRoots.length > 0 ? `，地支见 ${dayMasterRoots.length} 处同类通根（${dayMasterRoots.map((r) => `${POSITION_BRANCH_ZH[r.position]}${r.branchZh}藏${r.hiddenStemZh}`).join('、')}）` : '，已核验地支无同类藏干通根，更依赖外部协作与信息环境借力'}`,
  );
  structuralSignaturesEn.push(
    `Day Master ${chart.dayMaster.stemEn.split('(')[0].trim()}: ${seasonalEn}; ${dayMasterRoots.length > 0 ? `anchored by ${dayMasterRoots.length} hidden root(s) in ${dayMasterRoots.map((r) => `${POSITION_BRANCH_EN[r.position]} ${r.branchZh}`).join(', ')}` : 'no same-element hidden roots in verified branches, leaning more on adaptability and external ecosystems'}`,
  );

  if (dominantTenGods.length > 0) {
    structuralSignaturesZh.push(
      `核心十神主轴：${dominantTenGods.map((t) => `${t.tenGodZh}（${t.count}处）`).join(' + ')}，月柱呈现「${chart.pillars.month.ganZhi}·${chart.pillars.month.tenGodZh}」`,
    );
    structuralSignaturesEn.push(
      `Primary Ten-God Axis: ${dominantTenGods.map((t) => `${t.tenGodEn.split('(')[0].trim()} (${t.count})`).join(' + ')}, anchored by Month Pillar ${chart.pillars.month.ganZhi} (${chart.pillars.month.tenGodEn.split('(')[0].trim()})`,
    );
  }

  const topBranchInter = branchInteractions[0];
  if (topBranchInter) {
    structuralSignaturesZh.push(`原局显著地支关系：${topBranchInter.labelZh}`);
    structuralSignaturesEn.push(`Notable Natal Branch Dynamic: ${topBranchInter.labelEn}`);
  }
  const topStemInter = stemInteractions[0];
  if (topStemInter) {
    structuralSignaturesZh.push(`原局天干关系：${topStemInter.labelZh}`);
    structuralSignaturesEn.push(`Notable Natal Stem Dynamic: ${topStemInter.labelEn}`);
  }
  if (surfaceVsHiddenContrasts.length > 0) {
    structuralSignaturesZh.push(surfaceVsHiddenContrasts[0].labelZh);
    structuralSignaturesEn.push(surfaceVsHiddenContrasts[0].labelEn);
  }
  if (voidPlacements.length > 0) {
    structuralSignaturesZh.push(voidPlacements[0].labelZh);
    structuralSignaturesEn.push(voidPlacements[0].labelEn);
  }

  return {
    seasonalRelation: {
      kind: seasonalKind,
      labelZh: seasonalZh,
      labelEn: seasonalEn,
    },
    dayMasterRoots,
    tenGodCounts,
    dominantTenGods,
    stemInteractions,
    branchInteractions,
    voidPlacements,
    surfaceVsHiddenContrasts,
    structuralSignaturesZh: structuralSignaturesZh.slice(0, 5),
    structuralSignaturesEn: structuralSignaturesEn.slice(0, 5),
  };
}
