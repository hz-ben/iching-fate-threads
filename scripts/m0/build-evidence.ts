/**
 * M0-3: Deterministic InterpretationEvidence Extractor
 *
 * Computes full chart_snapshot + basis_snapshot + strict InterpretationEvidence JSON
 * for 3 English sample personas (Full 4-Pillar NY, Three-Pillar Range London, Pre-LiChun Sydney)
 * plus 1 Blocked control case (Shanghai LiChun Day Unknown).
 */
import { HideHeavenStemType, SixtyCycle } from 'tyme4ts';
import {
  LIB_VERSIONS,
  RULESET_VERSION,
  calcPillarsAtInstant,
  calcTrueSolarWall,
  formatInTz,
  resolveLocalWindowUtc,
  resolveWallTime,
  scanWindowPillars,
  type WallParts,
} from './core-calc';

type ElementEn = 'Wood' | 'Fire' | 'Earth' | 'Metal' | 'Water';
const ELEMENT_ZH_TO_EN: Record<string, ElementEn> = {
  木: 'Wood',
  火: 'Fire',
  土: 'Earth',
  金: 'Metal',
  水: 'Water',
};

const STEM_META: Record<string, { pinyin: string; polarity: 'Yang' | 'Yin'; element: ElementEn; imagery: string }> = {
  甲: { pinyin: 'Jia', polarity: 'Yang', element: 'Wood', imagery: 'A tall, upright tree growing steadily toward the light' },
  乙: { pinyin: 'Yi', polarity: 'Yin', element: 'Wood', imagery: 'Flexible vines and wildflowers thriving through adaptation' },
  丙: { pinyin: 'Bing', polarity: 'Yang', element: 'Fire', imagery: 'The open midday sun radiating warmth and visibility' },
  丁: { pinyin: 'Ding', polarity: 'Yin', element: 'Fire', imagery: 'A steady hearth or lantern flame offering focused light' },
  戊: { pinyin: 'Wu', polarity: 'Yang', element: 'Earth', imagery: 'A solid mountain ridge providing stability and shelter' },
  己: { pinyin: 'Ji', polarity: 'Yin', element: 'Earth', imagery: 'Rich garden soil nurturing growth quietly beneath the surface' },
  庚: { pinyin: 'Geng', polarity: 'Yang', element: 'Metal', imagery: 'Unforged steel or a sharp axe shaped by decisive action' },
  辛: { pinyin: 'Xin', polarity: 'Yin', element: 'Metal', imagery: 'Refined jewelry or precision craft forged through detail' },
  壬: { pinyin: 'Ren', polarity: 'Yang', element: 'Water', imagery: 'A wide, fast-moving river finding its way around obstacles' },
  癸: { pinyin: 'Gui', polarity: 'Yin', element: 'Water', imagery: 'Morning rain or mist nourishing roots gently over time' },
};

const BRANCH_META: Record<string, { pinyin: string; animal: string; element: ElementEn }> = {
  子: { pinyin: 'Zi', animal: 'Rat', element: 'Water' },
  丑: { pinyin: 'Chou', animal: 'Ox', element: 'Earth' },
  寅: { pinyin: 'Yin', animal: 'Tiger', element: 'Wood' },
  卯: { pinyin: 'Mao', animal: 'Rabbit', element: 'Wood' },
  辰: { pinyin: 'Chen', animal: 'Dragon', element: 'Earth' },
  巳: { pinyin: 'Si', animal: 'Snake', element: 'Fire' },
  午: { pinyin: 'Wu', animal: 'Horse', element: 'Fire' },
  未: { pinyin: 'Wei', animal: 'Goat', element: 'Earth' },
  申: { pinyin: 'Shen', animal: 'Monkey', element: 'Metal' },
  酉: { pinyin: 'You', animal: 'Rooster', element: 'Metal' },
  戌: { pinyin: 'Xu', animal: 'Dog', element: 'Earth' },
  亥: { pinyin: 'Hai', animal: 'Pig', element: 'Water' },
};

const TEN_GOD_EN: Record<string, string> = {
  比肩: 'Friend (Companion)',
  劫财: 'Rob Wealth (Peer Rival)',
  食神: 'Eating God (Gentle Expression)',
  伤官: 'Hurting Officer (Bold Expression)',
  偏财: 'Indirect Wealth (Dynamic Opportunity)',
  正财: 'Direct Wealth (Steady Stewardship)',
  七杀: 'Seven Killings (Decisive Pressure)',
  正官: 'Direct Officer (Structure & Duty)',
  偏印: 'Indirect Resource (Unconventional Insight)',
  正印: 'Direct Resource (Support & Study)',
  日主: 'Day Master (Self)',
};

const ZODIAC_ZH_TO_EN: Record<string, string> = {
  鼠: 'Rat', 牛: 'Ox', 虎: 'Tiger', 兔: 'Rabbit', 龙: 'Dragon', 蛇: 'Snake',
  马: 'Horse', 羊: 'Goat', 猴: 'Monkey', 鸡: 'Rooster', 狗: 'Dog', 猪: 'Pig',
};

type PersonaInput = {
  id: string;
  name: string;
  city: string;
  country: string;
  tz: string;
  lon: number;
  date: { year: number; month: number; day: number };
  time:
    | { kind: 'exact'; hour: number; minute: number }
    | { kind: 'range'; label: string; startHour: number; endHour: number }
    | { kind: 'unknown' };
};

function fmtWall(w: WallParts) {
  return `${w.year}-${String(w.month).padStart(2, '0')}-${String(w.day).padStart(2, '0')} ${String(w.hour).padStart(2, '0')}:${String(w.minute).padStart(2, '0')}:${String(w.second).padStart(2, '0')}`;
}

function summarizePillar(pos: 'year' | 'month' | 'day' | 'hour', sc: SixtyCycle, dayStem: ReturnType<SixtyCycle['getHeavenStem']>) {
  const stemZh = sc.getHeavenStem().getName();
  const branchZh = sc.getEarthBranch().getName();
  const stemMeta = STEM_META[stemZh];
  const branchMeta = BRANCH_META[branchZh];
  const tenGodZh = pos === 'day' ? '日主' : dayStem.getTenStar(sc.getHeavenStem()).getName();
  const hidden = sc.getEarthBranch().getHideHeavenStems().map((h) => {
    const hZh = h.getHeavenStem().getName();
    const hTgZh = dayStem.getTenStar(h.getHeavenStem()).getName();
    return {
      stemZh: hZh,
      stemEn: `${STEM_META[hZh].pinyin} (${STEM_META[hZh].polarity} ${STEM_META[hZh].element})`,
      role: HideHeavenStemType[h.getType()] ?? String(h.getType()),
      tenGodZh: hTgZh,
      tenGodEn: TEN_GOD_EN[hTgZh] ?? hTgZh,
    };
  });
  return {
    position: pos,
    ganZhi: sc.getName(),
    stemZh,
    stemEn: `${stemMeta.pinyin} (${stemMeta.polarity} ${stemMeta.element})`,
    stemElement: stemMeta.element,
    branchZh,
    branchEn: `${branchMeta.pinyin} (${branchMeta.animal} · ${branchMeta.element})`,
    branchElement: branchMeta.element,
    tenGodZh,
    tenGodEn: TEN_GOD_EN[tenGodZh] ?? tenGodZh,
    hiddenStems: hidden,
    naYin: sc.getSound().getName(),
  };
}

function countVisibleElements(pillars: Array<ReturnType<typeof summarizePillar>>) {
  const counts: Record<ElementEn, number> = { Wood: 0, Fire: 0, Earth: 0, Metal: 0, Water: 0 };
  for (const p of pillars) {
    counts[p.stemElement]++;
    counts[p.branchElement]++;
  }
  return counts;
}

function buildEvidence(persona: PersonaInput) {
  if (persona.time.kind === 'exact') {
    const civilWall: WallParts = { ...persona.date, hour: persona.time.hour, minute: persona.time.minute, second: 0 };
    const r = resolveWallTime(civilWall, persona.tz);
    if (r.kind !== 'unique') {
      throw new Error(`Unexpected DST status ${r.kind} for ${persona.id}`);
    }
    const tst = calcTrueSolarWall(r.utcMs, persona.lon);
    const p = calcPillarsAtInstant(r.utcMs, tst.wall);
    const dayStem = p.day.getHeavenStem();
    const pillars = [
      summarizePillar('year', p.year, dayStem),
      summarizePillar('month', p.month, dayStem),
      summarizePillar('day', p.day, dayStem),
      summarizePillar('hour', p.hour, dayStem),
    ];
    const visibleCounts = countVisibleElements(pillars);
    const lnyZodiacEn = ZODIAC_ZH_TO_EN[p.lunarNewYearZodiac] ?? p.lunarNewYearZodiac;
    const liChunBranchEn = BRANCH_META[p.year.getEarthBranch().getName()].animal;
    const dmStem = p.day.getHeavenStem().getName();

    return {
      persona: { id: persona.id, name: persona.name, city: persona.city, country: persona.country },
      rulesetVersion: RULESET_VERSION,
      libVersions: LIB_VERSIONS,
      sellability: 'FULL_REPORT_ELIGIBLE' as const,
      basisSnapshot: {
        inputMode: 'exact',
        civilDateTime: fmtWall(civilWall),
        ianaTimeZone: persona.tz,
        utcOffsetMinutes: r.offsetMin,
        utcTimestamp: new Date(r.utcMs).toISOString(),
        longitude: persona.lon,
        eotMinutes: Number(tst.eotMin.toFixed(3)),
        trueSolarDateTime: fmtWall(tst.wall),
        dayBoundaryRule: '23:00 (Early Zi / 子初换日)',
        trueSolarAppliesToDayPillar: true,
      },
      zodiacComparison: {
        lunarNewYearZodiac: lnyZodiacEn,
        liChunYearBranchAnimal: liChunBranchEn,
        matches: lnyZodiacEn === liChunBranchEn,
      },
      pillarCount: 4,
      visibleCharacters: 8,
      pillars,
      dayMaster: {
        ganZhi: p.day.getName(),
        stemZh: dmStem,
        stemEn: `${STEM_META[dmStem].pinyin} (${STEM_META[dmStem].polarity} ${STEM_META[dmStem].element})`,
        imagery: STEM_META[dmStem].imagery,
      },
      visibleElementCounts: visibleCounts,
      ch1ToCh7EvidenceSummary: {
        seasonBranch: pillars[1].branchEn,
        topVisibleElements: Object.entries(visibleCounts).sort((a, b) => b[1] - a[1]),
        tenGodsPresent: pillars.map((x) => `${x.position}: ${x.tenGodEn}`),
        dayBranchSpousePalace: pillars[2].branchEn,
        forbiddenInferences: [
          'Do NOT infer 身旺/身弱 (chart strength) or 喜用神 (favorable element) from raw 8-char counts',
          'Do NOT fabricate DaYun (10-year luck pillar) starting ages or specific annual fortune events',
          'Do NOT make deterministic life predictions, medical claims, or financial advice',
          'Label any work/life scenario as hypothetical unless explicitly supplied by the user',
        ],
      },
    };
  }

  // range or unknown
  const startH = persona.time.kind === 'range' ? persona.time.startHour : 0;
  const endH = persona.time.kind === 'range' ? persona.time.endHour : 24;
  const { startUtc, endUtc } = resolveLocalWindowUtc(persona.date.year, persona.date.month, persona.date.day, startH, endH, persona.tz);
  const scan = scanWindowPillars(startUtc, endUtc, persona.tz, persona.lon);

  if (!scan.threePillarStable) {
    return {
      persona: { id: persona.id, name: persona.name, city: persona.city, country: persona.country },
      rulesetVersion: RULESET_VERSION,
      libVersions: LIB_VERSIONS,
      sellability: 'PREVIEW_ONLY_BLOCKED' as const,
      basisSnapshot: {
        inputMode: persona.time.kind,
        windowUtc: [new Date(startUtc).toISOString(), new Date(endUtc).toISOString()],
        ianaTimeZone: persona.tz,
        longitude: persona.lon,
        dayBoundaryRule: '23:00 (Early Zi / 子初换日)',
      },
      scanSummary: {
        yearStable: scan.yearStable,
        monthStable: scan.monthStable,
        dayStable: scan.dayStable,
        candidateYears: scan.candidateYears,
        candidateMonths: scan.candidateMonths,
        candidateDays: scan.candidateDays,
        segmentCount: scan.segments.length,
        segments: scan.segments.map((s) => ({
          startUtc: new Date(s.startUtc).toISOString(),
          endUtc: new Date(s.endUtc).toISOString(),
          ymd: s.ymd,
        })),
      },
      blockedReason: 'Day Master (Day Pillar) or Year/Month Pillar is not unique across the requested window.',
    };
  }

  const repUtc = scan.representativeInstantUtc;
  const tstRep = calcTrueSolarWall(repUtc, persona.lon);
  const p = calcPillarsAtInstant(repUtc, tstRep.wall);
  const dayStem = p.day.getHeavenStem();
  const threePillars = [
    summarizePillar('year', p.year, dayStem),
    summarizePillar('month', p.month, dayStem),
    summarizePillar('day', p.day, dayStem),
  ];
  const visibleCounts = countVisibleElements(threePillars);
  const lnyZodiacEn = ZODIAC_ZH_TO_EN[p.lunarNewYearZodiac] ?? p.lunarNewYearZodiac;
  const liChunBranchEn = BRANCH_META[p.year.getEarthBranch().getName()].animal;
  const dmStem = p.day.getHeavenStem().getName();

  return {
    persona: { id: persona.id, name: persona.name, city: persona.city, country: persona.country },
    rulesetVersion: RULESET_VERSION,
    libVersions: LIB_VERSIONS,
    sellability: 'THREE_PILLAR_REPORT_ELIGIBLE' as const,
    basisSnapshot: {
      inputMode: persona.time.kind,
      windowLabel: persona.time.kind === 'range' ? persona.time.label : 'unknown',
      windowUtc: [new Date(startUtc).toISOString(), new Date(endUtc).toISOString()],
      ianaTimeZone: persona.tz,
      longitude: persona.lon,
      dayBoundaryRule: '23:00 (Early Zi / 子初换日)',
      trueSolarAppliesToDayPillar: true,
      hourPillarOmitted: true,
      candidateHourPillarsCount: scan.candidateHours.length,
    },
    zodiacComparison: {
      lunarNewYearZodiac: lnyZodiacEn,
      liChunYearBranchAnimal: liChunBranchEn,
      matches: lnyZodiacEn === liChunBranchEn,
    },
    pillarCount: 3,
    visibleCharacters: 6,
    pillars: threePillars,
    dayMaster: {
      ganZhi: p.day.getName(),
      stemZh: dmStem,
      stemEn: `${STEM_META[dmStem].pinyin} (${STEM_META[dmStem].polarity} ${STEM_META[dmStem].element})`,
      imagery: STEM_META[dmStem].imagery,
    },
    visibleElementCounts: visibleCounts,
    ch1ToCh7EvidenceSummary: {
      seasonBranch: threePillars[1].branchEn,
      topVisibleElements: Object.entries(visibleCounts).sort((a, b) => b[1] - a[1]),
      tenGodsPresent: threePillars.map((x) => `${x.position}: ${x.tenGodEn}`),
      dayBranchSpousePalace: threePillars[2].branchEn,
      omittedScopeNote: 'Hour Pillar (2 of 8 characters) is omitted because birth time is only narrowed to a daytime window. Late-life / private-drive / children-palace themes tied to the Hour Pillar are excluded.',
      forbiddenInferences: [
        'Do NOT pad 6 characters to 8 characters or assume solar noon',
        'Do NOT mention or infer Hour Pillar / late-life / children-palace traits',
        'Do NOT infer 身旺/身弱 or 喜用神 from 6-char counts',
        'Label any work/life scenario as hypothetical unless explicitly supplied by the user',
      ],
    },
  };
}

const CASES: PersonaInput[] = [
  {
    id: 'persona-1-maya',
    name: 'Maya (US East · Exact 4-Pillar)',
    city: 'New York',
    country: 'US',
    tz: 'America/New_York',
    lon: -74.006,
    date: { year: 1992, month: 5, day: 14 },
    time: { kind: 'exact', hour: 9, minute: 30 },
  },
  {
    id: 'persona-2-oliver',
    name: 'Oliver (UK · Afternoon Range · 3-Pillar)',
    city: 'London',
    country: 'GB',
    tz: 'Europe/London',
    lon: -0.1276,
    date: { year: 1988, month: 11, day: 15 },
    time: { kind: 'range', label: 'Afternoon (12:00–18:00)', startHour: 12, endHour: 18 },
  },
  {
    id: 'persona-3-claire',
    name: 'Claire (Australia · Pre-LiChun / Pre-LNY 4-Pillar)',
    city: 'Sydney',
    country: 'AU',
    tz: 'Australia/Sydney',
    lon: 151.2093,
    date: { year: 1996, month: 1, day: 20 },
    time: { kind: 'exact', hour: 21, minute: 40 },
  },
  {
    id: 'control-blocked-shanghai',
    name: 'Control (Shanghai LiChun Day · Unknown)',
    city: 'Shanghai',
    country: 'CN',
    tz: 'Asia/Shanghai',
    lon: 121.4737,
    date: { year: 2025, month: 2, day: 3 },
    time: { kind: 'unknown' },
  },
];

for (const c of CASES) {
  console.log(`\n==================== ${c.id} ====================`);
  console.log(JSON.stringify(buildEvidence(c), null, 2));
}
