import type { BaziChartResult, ChapterEvidence, InterpretationEvidence, KnowledgeCard } from '../types';
import { analyzeNatalStructure } from './interactions';
import { selectKnowledgeCards } from './knowledge-cards';

export function buildInterpretationEvidence(chart: BaziChartResult): InterpretationEvidence {
  if (chart.sellability === 'PREVIEW_ONLY_BLOCKED' || !chart.pillars.year || !chart.pillars.month || !chart.pillars.day || !chart.dayMaster) {
    return {
      rulesetVersion: chart.rulesetVersion,
      chartFingerprint: chart.chartFingerprint,
      sellability: chart.sellability,
      hourPillarOmitted: true,
      dayMaster: null,
      visibleElementCounts: null,
      chapters: [],
    };
  }

  const hourPillarOmitted = chart.pillarCount === 3 || chart.pillars.hour === null;
  const activePillars = [
    chart.pillars.year,
    chart.pillars.month,
    chart.pillars.day,
    ...(chart.pillars.hour ? [chart.pillars.hour] : []),
  ];
  const natalStructure = analyzeNatalStructure(chart);
  const knowledgeCards = selectKnowledgeCards(chart);
  const cardsByCategory = (...cats: KnowledgeCard['category'][]) =>
    knowledgeCards.filter((c) => cats.includes(c.category));

  const pillarOverview = activePillars.map((p) => ({
    position: p.position,
    ganZhi: p.ganZhi,
    stemZh: p.stemZh,
    stemEn: p.stemEn,
    stemElement: p.stemElement,
    branchZh: p.branchZh,
    branchEn: p.branchEn,
    branchElement: p.branchElement,
    tenGodZh: p.tenGodZh,
    tenGodEn: p.tenGodEn,
    naYin: p.naYin,
  }));

  const baseForbidden = [
    'Do NOT infer chart strength (身旺/身弱) or favorable element (喜用神) from raw character counts.',
    'Do NOT claim a 0-count surface element means "missing luck" or requires buying physical cures.',
    'Do NOT fabricate 10-year DaYun starting ages, annual luck predictions, medical advice, or investment advice.',
    'Label any concrete work or life scenario as hypothetical unless explicitly supplied by the user.',
  ];
  const threePillarForbidden = hourPillarOmitted
    ? [
        'Do NOT pad 6 visible characters to 8 or assume solar noon.',
        'Do NOT mention or infer Hour Pillar, late-life outcomes, or children-palace themes.',
      ]
    : [];

  const basisSummary = {
    inputMode: chart.basis.inputMode,
    timeStandard: chart.basis.timeStandard,
    ianaTimeZone: chart.basis.ianaTimeZone,
    dayBoundaryRule: chart.basis.dayBoundaryRule,
    trueSolarAppliesToDayPillar: chart.basis.trueSolarAppliesToDayPillar,
    hasLongitudeCorrection: chart.basis.longitude !== undefined,
    ...(hourPillarOmitted
      ? {
          scopeNote:
            'Only Year, Month, and Day pillars verified; fourth birth-time branch omitted due to boundary or window uncertainty.',
        }
      : {
          solarOffsetShiftedPillar: Boolean(chart.basis.civilClockComparison),
          ...(chart.basis.civilClockComparison
            ? { totalOffsetMinutes: chart.basis.civilClockComparison.totalOffsetMinutes }
            : {}),
        }),
    ...(chart.basis.precisionLimitation ? { precisionLimitation: chart.basis.precisionLimitation } : {}),
  };

  const chapters: ChapterEvidence[] = [
    {
      chapter: 1,
      title: 'Core Nature & Five Elements',
      allowedFacts: {
        dayMaster: chart.dayMaster,
        visibleCharacters: chart.visibleCharacters,
        visibleElementCounts: chart.visibleElementCounts,
        seasonMonthBranch: chart.pillars.month.branchEn,
        seasonMonthBranchZh: chart.pillars.month.branchZh,
        seasonMonthElement: chart.pillars.month.branchElement,
        pillarOverview,
        hiddenStemsByPillar: activePillars.map((p) => ({
          position: p.position,
          ganZhi: p.ganZhi,
          hiddenStems: p.hiddenStems,
        })),
        seasonalRelation: natalStructure?.seasonalRelation,
        dayMasterRoots: natalStructure?.dayMasterRoots ?? [],
        surfaceVsHiddenContrasts: natalStructure?.surfaceVsHiddenContrasts ?? [],
        structuralSignaturesZh: natalStructure?.structuralSignaturesZh ?? [],
        structuralSignaturesEn: natalStructure?.structuralSignaturesEn ?? [],
        knowledgeCards: cardsByCategory('day_pillar', 'seasonal_climate'),
        zodiac: chart.zodiac,
        hourPillarOmitted,
      },
      allowedThemes: [
        'Day Master natural element imagery and core temperament',
        'Visible surface element distribution vs. hidden inner motivations inside branches',
        'Seasonal climate of the birth month branch and how the Day Master recharges',
        'Clarify Lunar New Year Zodiac vs. LiChun solar Year Pillar when relevant',
      ],
      forbiddenInferences: [...baseForbidden, ...threePillarForbidden],
    },
    {
      chapter: 2,
      title: 'Strengths & Blind Spots',
      allowedFacts: {
        dayMaster: chart.dayMaster,
        tenGods: activePillars.map((p) => ({
          position: p.position,
          ganZhi: p.ganZhi,
          tenGodZh: p.tenGodZh,
          tenGodEn: p.tenGodEn,
          stemElement: p.stemElement,
          branchElement: p.branchElement,
        })),
        mainHiddenTenGods: activePillars.map((p) => ({
          position: p.position,
          ganZhi: p.ganZhi,
          mainHidden: p.hiddenStems.find((h) => h.role === 'MAIN'),
        })),
        dominantTenGods: natalStructure?.dominantTenGods ?? [],
        tenGodCounts: natalStructure?.tenGodCounts ?? {},
        natalStemInteractions: natalStructure?.stemInteractions ?? [],
        natalBranchInteractions: natalStructure?.branchInteractions ?? [],
        voidPlacements: natalStructure?.voidPlacements ?? [],
        knowledgeCards: cardsByCategory('day_pillar', 'month_ten_god'),
        hourPillarOmitted,
      },
      allowedThemes: [
        'Everyday behavioral strengths tied to Day Master and Ten Gods',
        'Overextension blind spots (flip side of those same strengths under pressure)',
        'Self-check cues for noticing when an instinct crosses from helpful to rigid',
      ],
      forbiddenInferences: [...baseForbidden, ...threePillarForbidden],
    },
    {
      chapter: 3,
      title: 'Career & Work Style',
      allowedFacts: {
        dayMaster: chart.dayMaster,
        monthPillar: chart.pillars.month,
        visibleTenGods: activePillars.map((p) => ({
          position: p.position,
          ganZhi: p.ganZhi,
          tenGodZh: p.tenGodZh,
          tenGodEn: p.tenGodEn,
        })),
        monthRelatedInteractions: [
          ...(natalStructure?.stemInteractions.filter((s) => s.positions.includes('month')) ?? []),
          ...(natalStructure?.branchInteractions.filter((b) => b.positions.includes('month')) ?? []),
        ],
        monthVoidNote: natalStructure?.voidPlacements.find((v) => v.position === 'month') ?? null,
        dominantTenGods: natalStructure?.dominantTenGods ?? [],
        knowledgeCards: cardsByCategory('month_ten_god'),
        hourPillarOmitted,
      },
      allowedThemes: [
        'Work rhythm, collaboration style, autonomy vs. structure preferences',
        'Alignment with the locked pre-purchase sample career theme',
        'Practical self-reflection questions for hypothetical job or role transitions',
      ],
      forbiddenInferences: [
        ...baseForbidden,
        ...threePillarForbidden,
        'Do NOT guarantee promotions, riches, or specific industry destiny.',
      ],
    },
    {
      chapter: 4,
      title: 'Money & Resource Habits',
      allowedFacts: {
        dayMaster: chart.dayMaster,
        visibleCharacters: chart.visibleCharacters,
        wealthAndResourceTenGods: activePillars.flatMap((p) => [
          { source: `${p.position}.stem`, ganZhi: p.ganZhi, tenGodZh: p.tenGodZh, tenGodEn: p.tenGodEn },
          ...p.hiddenStems.map((h) => ({
            source: `${p.position}.hidden.${h.role}`,
            stemZh: h.stemZh,
            tenGodZh: h.tenGodZh,
            tenGodEn: h.tenGodEn,
          })),
        ]),
        visibleElementCounts: chart.visibleElementCounts,
        surfaceVsHiddenContrasts: natalStructure?.surfaceVsHiddenContrasts ?? [],
        natalBranchInteractions: natalStructure?.branchInteractions ?? [],
        knowledgeCards: cardsByCategory('month_ten_god', 'day_pillar'),
        hourPillarOmitted,
      },
      allowedThemes: [
        'Attitudes toward security, steady stewardship vs. dynamic opportunity, and decision pacing',
        'Surface vs. hidden Wealth and Resource signals in everyday budgeting habits',
        'Hypothetical financial decision hygiene without investment or asset advice',
      ],
      forbiddenInferences: [
        ...baseForbidden,
        ...threePillarForbidden,
        'Do NOT give stock, crypto, real-estate, or tax/financial advice.',
      ],
    },
    {
      chapter: 5,
      title: 'Relationships & Communication',
      allowedFacts: {
        dayMaster: chart.dayMaster,
        dayPillar: {
          ganZhi: chart.pillars.day.ganZhi,
          stemZh: chart.pillars.day.stemZh,
          stemEn: chart.pillars.day.stemEn,
          branchZh: chart.pillars.day.branchZh,
          branchEn: chart.pillars.day.branchEn,
          naYin: chart.pillars.day.naYin,
        },
        dayBranchSpousePalace: {
          branch: chart.pillars.day.branchEn,
          branchZh: chart.pillars.day.branchZh,
          hiddenStems: chart.pillars.day.hiddenStems,
        },
        dayRelatedInteractions: [
          ...(natalStructure?.stemInteractions.filter((s) => s.involvesDayMaster) ?? []),
          ...(natalStructure?.branchInteractions.filter((b) => b.positions.includes('day')) ?? []),
        ],
        knowledgeCards: cardsByCategory('day_branch_ten_god', 'day_pillar'),
        visibleTenGods: activePillars.map((p) => ({
          position: p.position,
          ganZhi: p.ganZhi,
          tenGodZh: p.tenGodZh,
          tenGodEn: p.tenGodEn,
        })),
        hourPillarOmitted,
      },
      allowedThemes: [
        'Communication style, boundary setting, and conflict response patterns',
        'Day Branch inner relationship tone vs. outward Ten God social expression',
        'Hypothetical relationship friction check-ins without predicting partner identity or fate',
      ],
      forbiddenInferences: [
        ...baseForbidden,
        ...threePillarForbidden,
        'Do NOT predict marriage timing, divorce, infidelity, or partner identity.',
      ],
    },
    {
      chapter: 6,
      title: 'Life Rhythm & Seasonal Themes',
      allowedFacts: {
        dayMaster: chart.dayMaster,
        birthSeasonBranch: chart.pillars.month.branchEn,
        birthSeasonBranchZh: chart.pillars.month.branchZh,
        birthSeasonElement: chart.pillars.month.branchElement,
        pillarStagesPresent: activePillars.map((p) => p.position),
        naYinByPillar: activePillars.map((p) => ({
          position: p.position,
          ganZhi: p.ganZhi,
          naYin: p.naYin,
        })),
        visibleElementCounts: chart.visibleElementCounts,
        seasonalRelation: natalStructure?.seasonalRelation,
        voidPlacements: natalStructure?.voidPlacements ?? [],
        natalBranchInteractions: natalStructure?.branchInteractions ?? [],
        knowledgeCards: cardsByCategory('seasonal_climate'),
        hourPillarOmitted,
      },
      allowedThemes: [
        'Seasonal nature metaphor (spring growth, summer warmth, autumn clarity, winter storage)',
        'Reflective pacing across accumulation, expansion, and consolidation phases (strictly non-fatalistic)',
        'How verified pillar stages and NaYin imagery frame personal cadence without predicting specific years',
      ],
      forbiddenInferences: [
        ...baseForbidden,
        ...threePillarForbidden,
        'Do NOT mention specific calendar years or luck-cycle ages.',
      ],
    },
    {
      chapter: 7,
      title: 'Grounded Reflection & Method Appendix',
      allowedFacts: {
        basis: basisSummary,
        rulesetVersion: chart.rulesetVersion,
        libVersions: chart.libVersions,
        hourPillarOmitted,
        pillarCount: chart.pillarCount,
        visibleCharacters: chart.visibleCharacters,
        zodiac: chart.zodiac,
        dayMaster: chart.dayMaster,
        visibleElementCounts: chart.visibleElementCounts,
        pillarsSummary: activePillars.map((p) => ({
          position: p.position,
          ganZhi: p.ganZhi,
          naYin: p.naYin,
        })),
      },
      allowedThemes: [
        '3-5 actionable self-reflection questions grounded in Chapters 1-6',
        '30-day low-friction personal observation experiment anchored to chart tendencies',
        'Full transparency on Civil vs. True Solar Time, 23:00 rollover, and verified pillar scope',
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
    natalStructure,
    knowledgeCards,
    chapters,
  };
}
