import { EarthBranch, HeavenStem, HideHeavenStemType, SixtyCycle, SolarDay, SolarTerm, SolarTime } from 'tyme4ts';
import type {
  AnnualCycleFact,
  BaziChartResult,
  BranchInteractionFact,
  MonthlyCycleFact,
  PillarFact,
  TimingAlmanacSnapshot,
  TimingChapterEvidence,
  TimingInterpretationEvidence,
} from '../types';
import { BRANCH_META, STEM_META, TEN_GOD_EN } from './pillars';

const JIE_NAME_EN: Record<string, string> = {
  立春: 'Start of Spring (LiChun)',
  惊蛰: 'Awakening of Insects (JingZhe)',
  清明: 'Clear & Bright (QingMing)',
  立夏: 'Start of Summer (LiXia)',
  芒种: 'Grain in Ear (MangZhong)',
  小暑: 'Minor Heat (XiaoShu)',
  立秋: 'Start of Autumn (LiQiu)',
  白露: 'White Dew (BaiLu)',
  寒露: 'Cold Dew (HanLu)',
  立冬: 'Start of Winter (LiDong)',
  大雪: 'Major Snow (DaXue)',
  小寒: 'Minor Cold (XiaoHan)',
};

const POSITION_ZH: Record<'year' | 'month' | 'day' | 'hour', string> = {
  year: '年支',
  month: '月支',
  day: '日支',
  hour: '时支',
};

const POSITION_EN: Record<'year' | 'month' | 'day' | 'hour', string> = {
  year: 'Year Branch',
  month: 'Month Branch',
  day: 'Day Branch',
  hour: 'Hour Branch',
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function solarTimeToUtcMs(st: SolarTime): number {
  return Date.UTC(
    st.getYear(),
    st.getMonth() - 1,
    st.getDay(),
    st.getHour() - 8,
    st.getMinute(),
    st.getSecond(),
  );
}

function utcMsToBjSolarTime(utcMs: number): SolarTime {
  const bj = new Date(utcMs + 8 * 3_600_000);
  return SolarTime.fromYmdHms(
    bj.getUTCFullYear(),
    bj.getUTCMonth() + 1,
    bj.getUTCDate(),
    bj.getUTCHours(),
    bj.getUTCMinutes(),
    bj.getUTCSeconds(),
  );
}

function formatYmd(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function findActiveJieTerm(refUtcMs: number): SolarTerm {
  const bj = utcMsToBjSolarTime(refUtcMs);
  const sd = SolarDay.fromYmd(bj.getYear(), bj.getMonth(), bj.getDay());
  let term = sd.getTerm();
  if (!term.isJie()) {
    term = term.next(-1);
  }
  while (refUtcMs < solarTimeToUtcMs(term.getJulianDay().getSolarTime())) {
    term = term.next(-2);
  }
  while (refUtcMs >= solarTimeToUtcMs(term.next(2).getJulianDay().getSolarTime())) {
    term = term.next(2);
  }
  return term;
}

function findLiChunDate(solarYear: number): string {
  // Feb 10 is always inside LiChun (which falls around Feb 3-5)
  const term = SolarDay.fromYmd(solarYear, 2, 10).getTerm();
  const jie = term.isJie() ? term : term.next(-1);
  const st = jie.getJulianDay().getSolarTime();
  return formatYmd(st.getYear(), st.getMonth(), st.getDay());
}

function computeNatalBranchInteractions(
  transitBranch: EarthBranch,
  activePillars: PillarFact[],
): BranchInteractionFact[] {
  const tName = transitBranch.getName();
  const oppName = transitBranch.getOpposite().getName();
  const combName = transitBranch.getCombine().getName();
  const harmName = transitBranch.getHarm().getName();

  const out: BranchInteractionFact[] = [];
  for (const p of activePillars) {
    const nName = p.branchZh;
    if (nName === oppName) {
      out.push({
        natalPosition: p.position,
        natalBranchZh: nName,
        transitBranchZh: tName,
        kind: 'clash',
        labelZh: `${tName}${nName}相冲（引动${POSITION_ZH[p.position]}）`,
        labelEn: `${tName}-${nName} Clash (activates ${POSITION_EN[p.position]})`,
      });
    } else if (nName === combName) {
      out.push({
        natalPosition: p.position,
        natalBranchZh: nName,
        transitBranchZh: tName,
        kind: 'combine',
        labelZh: `${tName}${nName}六合（协和${POSITION_ZH[p.position]}）`,
        labelEn: `${tName}-${nName} Combine (harmonizes ${POSITION_EN[p.position]})`,
      });
    } else if (nName === harmName) {
      out.push({
        natalPosition: p.position,
        natalBranchZh: nName,
        transitBranchZh: tName,
        kind: 'harm',
        labelZh: `${tName}${nName}相害（留意${POSITION_ZH[p.position]}细节摩擦）`,
        labelEn: `${tName}-${nName} Friction (watch ${POSITION_EN[p.position]} nuances)`,
      });
    } else if (nName === tName) {
      out.push({
        natalPosition: p.position,
        natalBranchZh: nName,
        transitBranchZh: tName,
        kind: 'same',
        labelZh: `${tName}${nName}同支共振（强化${POSITION_ZH[p.position]}议题）`,
        labelEn: `${tName}-${nName} Resonance (amplifies ${POSITION_EN[p.position]})`,
      });
    }
  }
  return out;
}

function summarizeSixtyCycleTransit(
  sc: SixtyCycle,
  dayStem: HeavenStem,
  activePillars: PillarFact[],
) {
  const stem = sc.getHeavenStem();
  const branch = sc.getEarthBranch();
  const stemZh = stem.getName();
  const branchZh = branch.getName();
  const stemMeta = STEM_META[stemZh];
  const branchMeta = BRANCH_META[branchZh];
  const tenGodZh = dayStem.getTenStar(stem).getName();
  const tenGodEn = TEN_GOD_EN[tenGodZh] ?? tenGodZh;

  const mainHidden =
    branch.getHideHeavenStems().find((h) => h.getType() === HideHeavenStemType.MAIN) ??
    branch.getHideHeavenStems()[0];
  const mainHiddenTgZh = dayStem.getTenStar(mainHidden.getHeavenStem()).getName();
  const mainHiddenTgEn = TEN_GOD_EN[mainHiddenTgZh] ?? mainHiddenTgZh;

  const natalInteractions = computeNatalBranchInteractions(branch, activePillars);

  return {
    ganZhi: sc.getName(),
    stemZh,
    stemEn: `${stemMeta.pinyin} (${stemMeta.polarity} ${stemMeta.element})`,
    stemElement: stemMeta.element,
    branchZh,
    branchEn: `${branchMeta.pinyin} (${branchMeta.animal} · ${branchMeta.element})`,
    branchElement: branchMeta.element,
    zodiacEn: branchMeta.animal,
    tenGodZh,
    tenGodEn,
    mainHiddenTenGodZh: mainHiddenTgZh,
    mainHiddenTenGodEn: mainHiddenTgEn,
    naYin: sc.getSound().getName(),
    natalInteractions,
  };
}

function classifyRhythmTag(
  interactions: BranchInteractionFact[],
): 'active_shift' | 'harmony_support' | 'steady_pace' {
  const hasHighShift = interactions.some(
    (i) => (i.kind === 'clash' || i.kind === 'harm') && (i.natalPosition === 'day' || i.natalPosition === 'month'),
  );
  if (hasHighShift) return 'active_shift';
  const hasAnyClash = interactions.some((i) => i.kind === 'clash');
  if (hasAnyClash) return 'active_shift';
  const hasCombine = interactions.some((i) => i.kind === 'combine');
  if (hasCombine) return 'harmony_support';
  return 'steady_pace';
}

/**
 * Deterministic Annual + Rolling 12 Solar-Term Months calculator.
 * Strictly anchored to UTC+8 astronomical solar terms (`tyme4ts`) and verified natal pillars.
 */
export function calculateTimingAlmanac(
  chart: BaziChartResult,
  referenceDate: Date | string = new Date(),
): TimingAlmanacSnapshot | null {
  if (
    chart.sellability === 'PREVIEW_ONLY_BLOCKED' ||
    !chart.pillars.year ||
    !chart.pillars.month ||
    !chart.pillars.day ||
    !chart.dayMaster
  ) {
    return null;
  }

  const refDate = typeof referenceDate === 'string' ? new Date(referenceDate) : referenceDate;
  const refUtcMs = Number.isNaN(refDate.getTime()) ? Date.now() : refDate.getTime();
  const bjNow = utcMsToBjSolarTime(refUtcMs);
  const asOfDate = formatYmd(bjNow.getYear(), bjNow.getMonth(), bjNow.getDay());

  const hourPillarOmitted = chart.pillarCount === 3 || chart.pillars.hour === null;
  const activePillars: PillarFact[] = [
    chart.pillars.year,
    chart.pillars.month,
    chart.pillars.day,
    ...(chart.pillars.hour ? [chart.pillars.hour] : []),
  ];
  const dayStem = HeavenStem.fromName(chart.dayMaster.stemZh);

  const startJie = findActiveJieTerm(refUtcMs);
  const nowEc = bjNow.getLunarHour().getEightChar();
  const curYearCycle = nowEc.getYear();

  // Determine the BaZi solar year integer (before LiChun in Jan/early Feb belongs to previous Gregorian year)
  const liChunThisGreg = SolarDay.fromYmd(bjNow.getYear(), 2, 10).getTerm();
  const liChunJie = liChunThisGreg.isJie() ? liChunThisGreg : liChunThisGreg.next(-1);
  const liChunUtcMs = solarTimeToUtcMs(liChunJie.getJulianDay().getSolarTime());
  const currentSolarYear = refUtcMs < liChunUtcMs ? bjNow.getYear() - 1 : bjNow.getYear();

  const curYearSummary = summarizeSixtyCycleTransit(curYearCycle, dayStem, activePillars);
  const currentYear: AnnualCycleFact = {
    solarYear: currentSolarYear,
    ganZhi: curYearSummary.ganZhi,
    stemZh: curYearSummary.stemZh,
    stemEn: curYearSummary.stemEn,
    stemElement: curYearSummary.stemElement,
    branchZh: curYearSummary.branchZh,
    branchEn: curYearSummary.branchEn,
    branchElement: curYearSummary.branchElement,
    zodiacEn: curYearSummary.zodiacEn,
    tenGodZh: curYearSummary.tenGodZh,
    tenGodEn: curYearSummary.tenGodEn,
    mainHiddenTenGodZh: curYearSummary.mainHiddenTenGodZh,
    mainHiddenTenGodEn: curYearSummary.mainHiddenTenGodEn,
    naYin: curYearSummary.naYin,
    liChunDate: findLiChunDate(currentSolarYear),
    natalInteractions: curYearSummary.natalInteractions,
  };

  let nextYearCycle: SixtyCycle | null = null;
  const rollingMonths: MonthlyCycleFact[] = [];

  for (let i = 0; i < 12; i++) {
    const curJie = startJie.next(i * 2);
    const nxtJie = startJie.next((i + 1) * 2);
    const curJieSt = curJie.getJulianDay().getSolarTime();
    const nxtJieSt = nxtJie.getJulianDay().getSolarTime();

    const midUtcMs = solarTimeToUtcMs(curJieSt) + 3 * 86_400_000;
    const midEc = utcMsToBjSolarTime(midUtcMs).getLunarHour().getEightChar();
    const monthYearCycle = midEc.getYear();
    const monthCycle = midEc.getMonth();

    const isSameSolarYear = monthYearCycle.getName() === curYearCycle.getName();
    const monthSolarYear = isSameSolarYear ? currentSolarYear : currentSolarYear + 1;
    if (!isSameSolarYear && !nextYearCycle) {
      nextYearCycle = monthYearCycle;
    }

    const mSum = summarizeSixtyCycleTransit(monthCycle, dayStem, activePillars);
    const jieZh = curJie.getName();

    rollingMonths.push({
      index: i + 1,
      solarYear: monthSolarYear,
      yearGanZhi: monthYearCycle.getName(),
      ganZhi: mSum.ganZhi,
      jieNameZh: jieZh,
      jieNameEn: JIE_NAME_EN[jieZh] ?? jieZh,
      startDate: formatYmd(curJieSt.getYear(), curJieSt.getMonth(), curJieSt.getDay()),
      endDate: formatYmd(nxtJieSt.getYear(), nxtJieSt.getMonth(), nxtJieSt.getDay()),
      stemZh: mSum.stemZh,
      stemEn: mSum.stemEn,
      stemElement: mSum.stemElement,
      branchZh: mSum.branchZh,
      branchEn: mSum.branchEn,
      branchElement: mSum.branchElement,
      tenGodZh: mSum.tenGodZh,
      tenGodEn: mSum.tenGodEn,
      mainHiddenTenGodZh: mSum.mainHiddenTenGodZh,
      mainHiddenTenGodEn: mSum.mainHiddenTenGodEn,
      natalInteractions: mSum.natalInteractions,
      rhythmTag: classifyRhythmTag(mSum.natalInteractions),
    });
  }

  let nextYear: AnnualCycleFact | null = null;
  if (nextYearCycle) {
    const nySum = summarizeSixtyCycleTransit(nextYearCycle, dayStem, activePillars);
    nextYear = {
      solarYear: currentSolarYear + 1,
      ganZhi: nySum.ganZhi,
      stemZh: nySum.stemZh,
      stemEn: nySum.stemEn,
      stemElement: nySum.stemElement,
      branchZh: nySum.branchZh,
      branchEn: nySum.branchEn,
      branchElement: nySum.branchElement,
      zodiacEn: nySum.zodiacEn,
      tenGodZh: nySum.tenGodZh,
      tenGodEn: nySum.tenGodEn,
      mainHiddenTenGodZh: nySum.mainHiddenTenGodZh,
      mainHiddenTenGodEn: nySum.mainHiddenTenGodEn,
      naYin: nySum.naYin,
      liChunDate: findLiChunDate(currentSolarYear + 1),
      natalInteractions: nySum.natalInteractions,
    };
  }

  return {
    rulesetVersion: chart.rulesetVersion,
    asOfDate,
    hourPillarOmitted,
    currentYear,
    nextYear,
    rollingMonths,
  };
}

/**
 * Builds the 5-chapter Timing Almanac (`岁时历 / The Timing Almanac`) evidence blueprint:
 * Ch1: Natal Core Essence (distilled from verified pillars)
 * Ch2: Annual Cycle Overview & Year-Shift Theme
 * Ch3: Rolling Months 1–6 Rhythm & Precautions
 * Ch4: Rolling Months 7–12 Rhythm & Precautions
 * Ch5: Key Precautions, Priority Playbook & Solar-Term Method Appendix
 */
export function buildTimingInterpretationEvidence(
  chart: BaziChartResult,
  referenceDate: Date | string = new Date(),
): TimingInterpretationEvidence {
  const almanac = calculateTimingAlmanac(chart, referenceDate);
  if (!almanac || !chart.pillars.year || !chart.pillars.month || !chart.pillars.day || !chart.dayMaster) {
    return {
      rulesetVersion: chart.rulesetVersion,
      chartFingerprint: chart.chartFingerprint,
      sellability: chart.sellability,
      hourPillarOmitted: true,
      dayMaster: null,
      visibleElementCounts: null,
      almanac: null,
      chapters: [],
    };
  }

  const hourPillarOmitted = almanac.hourPillarOmitted;
  const activePillars = [
    chart.pillars.year,
    chart.pillars.month,
    chart.pillars.day,
    ...(chart.pillars.hour ? [chart.pillars.hour] : []),
  ];

  const baseForbidden = [
    'Do NOT infer chart strength (身旺/身弱) or favorable element (喜用神) from raw character counts.',
    'Do NOT claim a 0-count surface element means "missing luck" or requires buying physical cures.',
    'Do NOT fabricate 10-year DaYun starting ages, medical advice, or stock/crypto/real-estate investment advice.',
    'Only discuss the verified annual cycle(s) and 12 rolling solar-term months provided in allowedFacts.',
  ];
  const threePillarForbidden = hourPillarOmitted
    ? [
        'Do NOT pad 6 visible characters to 8 or assume solar noon.',
        'Do NOT mention or infer Hour Pillar, late-life outcomes, or children-palace themes.',
      ]
    : [];

  const firstHalfMonths = almanac.rollingMonths.slice(0, 6);
  const secondHalfMonths = almanac.rollingMonths.slice(6, 12);
  const highActivityMonths = almanac.rollingMonths.filter((m) => m.rhythmTag === 'active_shift');
  const supportMonths = almanac.rollingMonths.filter((m) => m.rhythmTag === 'harmony_support');

  const basisSummary = {
    asOfDate: almanac.asOfDate,
    inputMode: chart.basis.inputMode,
    timeStandard: chart.basis.timeStandard,
    ianaTimeZone: chart.basis.ianaTimeZone,
    dayBoundaryRule: chart.basis.dayBoundaryRule,
    solarTermStandard: 'Astronomical 24 Solar Terms (UTC+8 Jie boundaries via tyme4ts)',
    hourPillarOmitted,
  };

  const chapters: TimingChapterEvidence[] = [
    {
      chapter: 1,
      title: 'Natal Core Essence & Leverage Baseline',
      allowedFacts: {
        dayMaster: chart.dayMaster,
        visibleCharacters: chart.visibleCharacters,
        visibleElementCounts: chart.visibleElementCounts,
        monthPillar: {
          ganZhi: chart.pillars.month.ganZhi,
          tenGodZh: chart.pillars.month.tenGodZh,
          tenGodEn: chart.pillars.month.tenGodEn,
          branchZh: chart.pillars.month.branchZh,
          branchEn: chart.pillars.month.branchEn,
        },
        pillarOverview: activePillars.map((p) => ({
          position: p.position,
          ganZhi: p.ganZhi,
          tenGodZh: p.tenGodZh,
          tenGodEn: p.tenGodEn,
          naYin: p.naYin,
        })),
        zodiac: chart.zodiac,
        hourPillarOmitted,
      },
      allowedThemes: [
        'Distilled Day Master temperament and Five Elements structural signature',
        'Top natural strength and primary stress blind spot to keep in mind across the upcoming 12 months',
        'Consistency with the pre-purchase locked free profile',
      ],
      forbiddenInferences: [...baseForbidden, ...threePillarForbidden],
    },
    {
      chapter: 2,
      title: 'Annual Cycle Theme & Year-Shift Dynamics',
      allowedFacts: {
        asOfDate: almanac.asOfDate,
        dayMaster: chart.dayMaster,
        currentYear: almanac.currentYear,
        nextYear: almanac.nextYear,
        hourPillarOmitted,
      },
      allowedThemes: [
        'How the current solar year Stem Ten God and Branch interactions shape key themes',
        'Transition pacing across the upcoming LiChun solar-year shift when nextYear is present',
        'Non-fatalistic framing of clashes (active adjustment cues) and combines (collaboration opportunities)',
      ],
      forbiddenInferences: [...baseForbidden, ...threePillarForbidden],
    },
    {
      chapter: 3,
      title: 'Upcoming 6 Solar-Term Months (Months 1–6)',
      allowedFacts: {
        dayMaster: chart.dayMaster,
        months: firstHalfMonths,
        hourPillarOmitted,
      },
      allowedThemes: [
        'Half-year momentum arc across Months 1–6 anchored to exact solar-term date windows',
        'Concrete monthly focus points and practical precautions (work pacing, communication, boundary hygiene)',
      ],
      forbiddenInferences: [...baseForbidden, ...threePillarForbidden],
    },
    {
      chapter: 4,
      title: 'Looking Ahead: Solar-Term Months 7–12',
      allowedFacts: {
        dayMaster: chart.dayMaster,
        months: secondHalfMonths,
        nextYear: almanac.nextYear,
        hourPillarOmitted,
      },
      allowedThemes: [
        'Second-half seasonal arc across Months 7–12 anchored to exact solar-term date windows',
        'Monthly focus points, inflection cues, and practical precautions for steady execution',
      ],
      forbiddenInferences: [...baseForbidden, ...threePillarForbidden],
    },
    {
      chapter: 5,
      title: 'Key Precautions, Priority Map & Solar-Term Appendix',
      allowedFacts: {
        dayMaster: chart.dayMaster,
        basis: basisSummary,
        rulesetVersion: chart.rulesetVersion,
        libVersions: chart.libVersions,
        currentYear: almanac.currentYear,
        nextYear: almanac.nextYear,
        highActivityMonths: highActivityMonths.map((m) => ({
          index: m.index,
          ganZhi: m.ganZhi,
          startDate: m.startDate,
          endDate: m.endDate,
          tenGodZh: m.tenGodZh,
          tenGodEn: m.tenGodEn,
          natalInteractions: m.natalInteractions,
        })),
        supportMonths: supportMonths.map((m) => ({
          index: m.index,
          ganZhi: m.ganZhi,
          startDate: m.startDate,
          endDate: m.endDate,
          tenGodZh: m.tenGodZh,
          tenGodEn: m.tenGodEn,
        })),
        hourPillarOmitted,
      },
      allowedThemes: [
        'Consolidated annual precaution checklist (pacing, communication boundaries, decision hygiene)',
        'Highlighting high-activity adjustment windows vs. smoother consolidation windows',
        '3–4 grounded reflection questions and full solar-term calculation transparency',
      ],
      forbiddenInferences: [...baseForbidden, ...threePillarForbidden],
    },
  ];

  return {
    rulesetVersion: chart.rulesetVersion,
    chartFingerprint: chart.chartFingerprint,
    sellability: chart.sellability,
    hourPillarOmitted,
    dayMaster: chart.dayMaster,
    visibleElementCounts: chart.visibleElementCounts,
    almanac,
    chapters,
  };
}
