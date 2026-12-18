import { createHash } from 'node:crypto';
import { LIB_VERSIONS, MULTI_TZ_COUNTRIES, RULESET_VERSION } from '../constants';
import {
  formatInTz,
  formatWallString,
  resolveLocalWindowUtc,
  resolveWallTime,
  validateIanaTimeZone,
  validateSolarDate,
} from '../time/iana';
import { calcTrueSolarWall, shiftTstMsToWall } from '../time/true-solar';
import {
  BaziDomainError,
  BirthInputSchema,
  type BaziChartResult,
  type BirthInput,
  type CandidateFourPillars,
  type WallParts,
} from '../types';
import {
  STEM_META,
  calcDayHourFromWall,
  calcPillarsAtInstant,
  countVisibleElements,
  summarizePillar,
} from './pillars';
import { scanWindowPillars } from './segments';

function computeFingerprint(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function getNearBoundaryWarning(wall: WallParts): string | undefined {
  // Hour boundaries are odd hours: 01:00, 03:00, ..., 23:00 (where 23:00 is also the day boundary)
  const minsOfDay = wall.hour * 60 + wall.minute + wall.second / 60;
  let minDiff = Infinity;
  let nearestBoundaryHour = 0;
  for (let h = 1; h <= 23; h += 2) {
    const bMin = h * 60;
    const diff = Math.abs(minsOfDay - bMin);
    if (diff < minDiff) {
      minDiff = diff;
      nearestBoundaryHour = h;
    }
  }
  const wrapDiff = Math.abs(minsOfDay + 60 - 1440); // distance to next day's 23:00 is covered above; check 23:00 wrap from 00:00+
  if (wrapDiff < minDiff) {
    minDiff = wrapDiff;
    nearestBoundaryHour = 23;
  }
  if (minDiff < 5) {
    if (nearestBoundaryHour === 23) {
      return `True Solar / calculation time is within ${minDiff.toFixed(1)} min of the 23:00 day boundary. Verify exact birth place or time.`;
    }
    return `Calculation time is within ${minDiff.toFixed(1)} min of a two-hour shichen boundary (${String(nearestBoundaryHour).padStart(2, '0')}:00).`;
  }
  return undefined;
}

export function calculateBaziChart(rawInput: BirthInput): BaziChartResult {
  const input = BirthInputSchema.parse(rawInput);
  const { date, time, location } = input;

  validateSolarDate(date.year, date.month, date.day);

  const tz = location.ianaTimeZone?.trim();
  if (!tz) {
    if (location.precision === 'region_or_tz_only' && MULTI_TZ_COUNTRIES.has(location.countryCode)) {
      throw new BaziDomainError(
        'MULTI_TZ_COUNTRY_REQUIRES_TIMEZONE',
        `Country ${location.countryCode} spans multiple time zones; please select a state/region or IANA time zone.`,
        { countryCode: location.countryCode },
      );
    }
    throw new BaziDomainError('INVALID_IANA_TIMEZONE', 'An IANA time zone identifier is required.');
  }
  validateIanaTimeZone(tz);

  const hasLon = location.longitude !== undefined;

  // === Mode 1: Exact birth time ===
  if (time.kind === 'exact') {
    const civilWall: WallParts = {
      year: date.year,
      month: date.month,
      day: date.day,
      hour: time.hour,
      minute: time.minute,
      second: 0,
    };
    const resolved = resolveWallTime(civilWall, tz);
    if (resolved.kind === 'nonexistent') {
      throw new BaziDomainError(
        'DST_NONEXISTENT_TIME',
        `Local wall time ${formatWallString(civilWall)} does not exist in ${tz} due to a Daylight Saving Time spring-forward gap.`,
        { civilDateTime: formatWallString(civilWall), ianaTimeZone: tz },
      );
    }
    let chosen: { utcMs: number; offsetMin: number };
    if (resolved.kind === 'ambiguous') {
      if (!time.dstChoice) {
        throw new BaziDomainError(
          'DST_AMBIGUOUS_TIME',
          `Local wall time ${formatWallString(civilWall)} occurred twice in ${tz} due to a DST fall-back transition. Please choose earlier or later offset.`,
          {
            civilDateTime: formatWallString(civilWall),
            ianaTimeZone: tz,
            candidates: resolved.candidates.map((c) => ({
              utcTimestamp: new Date(c.utcMs).toISOString(),
              utcOffsetMinutes: c.offsetMin,
            })),
          },
        );
      }
      chosen = time.dstChoice === 'earlier' ? resolved.candidates[0] : resolved.candidates[resolved.candidates.length - 1];
    } else {
      chosen = { utcMs: resolved.utcMs, offsetMin: resolved.offsetMin };
    }

    const tst = hasLon ? calcTrueSolarWall(chosen.utcMs, location.longitude!) : undefined;
    const calcWall = tst ? tst.wall : civilWall;
    const centerPillars = calcPillarsAtInstant(chosen.utcMs, calcWall);

    // Coordinate uncertainty band (ONLY shifts Day & Hour via longitude/tst; Year & Month stay anchored to absolute UTC instant!)
    const deltaMin =
      hasLon && location.uncertaintyMinutes !== undefined
        ? location.uncertaintyMinutes
        : hasLon && location.precision === 'city_center'
          ? 1
          : 0;

    const candidateChartsMap = new Map<string, CandidateFourPillars>();
    const addCandidate = (dayName: string, hourName: string) => {
      const y = centerPillars.year.getName();
      const m = centerPillars.month.getName();
      const key = `${y}|${m}|${dayName}|${hourName}`;
      if (!candidateChartsMap.has(key)) {
        candidateChartsMap.set(key, {
          year: y,
          month: m,
          day: dayName,
          hour: hourName,
          dayMasterStemZh: dayName[0],
        });
      }
    };
    addCandidate(centerPillars.day.getName(), centerPillars.hour.getName());

    if (tst && deltaMin > 0) {
      for (const shift of [-deltaMin, deltaMin]) {
        const shiftedWall = shiftTstMsToWall(tst.tstMs, shift);
        const dh = calcDayHourFromWall(shiftedWall);
        addCandidate(dh.day.getName(), dh.hour.getName());
      }
    }

    const candidates = [...candidateChartsMap.values()];
    const distinctDays = new Set(candidates.map((c) => c.day));
    const distinctHours = new Set(candidates.map((c) => c.hour));

    const civilClockComparison = (() => {
      if (!tst || !hasLon || typeof location.longitude !== 'number') return undefined;
      const civilDh = calcDayHourFromWall(civilWall);
      const civilDay = civilDh.day.getName();
      const civilHour = civilDh.hour.getName();
      const trueSolarDay = centerPillars.day.getName();
      const trueSolarHour = centerPillars.hour.getName();
      const dayPillarDiffers = civilDay !== trueSolarDay;
      const hourPillarDiffers = civilHour !== trueSolarHour;
      if (!dayPillarDiffers && !hourPillarDiffers) return undefined;
      const totalOffsetMinutes = Number(
        (location.longitude * 4 - chosen.offsetMin + tst.eotMin).toFixed(1),
      );
      return {
        civilDayPillar: civilDay,
        civilHourPillar: civilHour,
        trueSolarDayPillar: trueSolarDay,
        trueSolarHourPillar: trueSolarHour,
        dayPillarDiffers,
        hourPillarDiffers,
        totalOffsetMinutes,
      };
    })();

    const basisBase = {
      inputMode: 'exact' as const,
      civilDateTime: formatWallString(civilWall),
      ianaTimeZone: tz,
      utcOffsetMinutes: chosen.offsetMin,
      utcTimestamp: new Date(chosen.utcMs).toISOString(),
      timeStandard: tst ? ('true-solar' as const) : ('civil' as const),
      ...(hasLon ? { longitude: location.longitude } : {}),
      ...(tst
        ? {
            eotMinutes: Number(tst.eotMin.toFixed(3)),
            trueSolarDateTime: formatWallString(tst.wall),
          }
        : {}),
      dayBoundaryRule: '23:00' as const,
      trueSolarAppliesToDayPillar: Boolean(tst),
      ...(tst ? { uncertaintyMinutesChecked: deltaMin } : {}),
      ...(civilClockComparison ? { civilClockComparison } : {}),
      ...(hasLon ? {} : { precisionLimitation: 'No city longitude provided; civil clock time used without solar correction.' }),
      nearBoundaryWarning: getNearBoundaryWarning(calcWall),
    };

    const zodiac = {
      lunarNewYearZodiac: centerPillars.lunarNewYearZodiacEn,
      liChunYearBranchAnimal: centerPillars.liChunYearBranchAnimalEn,
      matches: centerPillars.lunarNewYearZodiacEn === centerPillars.liChunYearBranchAnimalEn,
    };

    // Case 1a: Coordinate uncertainty crosses 23:00 day boundary -> Day Master is ambiguous -> BLOCKED
    if (distinctDays.size > 1) {
      const candidateDays = [...distinctDays];
      const candidateHours = [...distinctHours];
      const fingerprint = computeFingerprint({
        mode: 'blocked_coord_day',
        year: centerPillars.year.getName(),
        month: centerPillars.month.getName(),
        candidateDays,
        candidateHours,
        rulesetVersion: RULESET_VERSION,
      });
      return {
        rulesetVersion: RULESET_VERSION,
        libVersions: { tyme4ts: LIB_VERSIONS.tyme4ts, astronomyEngine: LIB_VERSIONS.astronomyEngine },
        sellability: 'PREVIEW_ONLY_BLOCKED',
        chartFingerprint: fingerprint,
        basis: basisBase,
        zodiac,
        pillarCount: 0,
        visibleCharacters: 0,
        pillars: { year: null, month: null, day: null, hour: null },
        dayMaster: null,
        visibleElementCounts: null,
        candidateSummary: {
          candidateYears: [centerPillars.year.getName()],
          candidateMonths: [centerPillars.month.getName()],
          candidateDays,
          candidateHours,
          candidateCharts: candidates,
          blockedReason:
            'Coordinate longitude uncertainty (±' +
            deltaMin +
            ' min) crosses the 23:00 day boundary, making the Day Master non-unique.',
        },
      };
    }

    // Case 1b: Day Master is unique, but coordinate uncertainty crosses a regular shichen boundary -> 3-Pillar fallback
    if (distinctHours.size > 1) {
      const dayStem = centerPillars.day.getHeavenStem();
      const yFact = summarizePillar('year', centerPillars.year, dayStem);
      const mFact = summarizePillar('month', centerPillars.month, dayStem);
      const dFact = summarizePillar('day', centerPillars.day, dayStem);
      const visibleCounts = countVisibleElements([yFact, mFact, dFact]);
      const dmZh = dayStem.getName();
      const fingerprint = computeFingerprint({
        mode: 'three_pillar',
        y: yFact.ganZhi,
        m: mFact.ganZhi,
        d: dFact.ganZhi,
        lny: zodiac.lunarNewYearZodiac,
        rulesetVersion: RULESET_VERSION,
      });
      return {
        rulesetVersion: RULESET_VERSION,
        libVersions: { tyme4ts: LIB_VERSIONS.tyme4ts, astronomyEngine: LIB_VERSIONS.astronomyEngine },
        sellability: 'THREE_PILLAR_REPORT_ELIGIBLE',
        chartFingerprint: fingerprint,
        basis: {
          ...basisBase,
          nearBoundaryWarning:
            `Coordinate uncertainty (±${deltaMin} min) spans ${distinctHours.size} Hour Pillars while Year/Month/Day remain identical.`,
        },
        zodiac,
        pillarCount: 3,
        visibleCharacters: 6,
        pillars: { year: yFact, month: mFact, day: dFact, hour: null },
        dayMaster: {
          ganZhi: dFact.ganZhi,
          stemZh: dmZh,
          stemEn: `${STEM_META[dmZh].pinyin} (${STEM_META[dmZh].polarity} ${STEM_META[dmZh].element})`,
          imagery: STEM_META[dmZh].imagery,
        },
        visibleElementCounts: visibleCounts,
        candidateSummary: {
          candidateYears: [yFact.ganZhi],
          candidateMonths: [mFact.ganZhi],
          candidateDays: [dFact.ganZhi],
          candidateHours: [...distinctHours],
          candidateCharts: candidates,
        },
      };
    }

    // Case 1c: Full 4-Pillar unique chart
    const dayStem = centerPillars.day.getHeavenStem();
    const yFact = summarizePillar('year', centerPillars.year, dayStem);
    const mFact = summarizePillar('month', centerPillars.month, dayStem);
    const dFact = summarizePillar('day', centerPillars.day, dayStem);
    const hFact = summarizePillar('hour', centerPillars.hour, dayStem);
    const visibleCounts = countVisibleElements([yFact, mFact, dFact, hFact]);
    const dmZh = dayStem.getName();
    const fingerprint = computeFingerprint({
      mode: 'four_pillar',
      y: yFact.ganZhi,
      m: mFact.ganZhi,
      d: dFact.ganZhi,
      h: hFact.ganZhi,
      lny: zodiac.lunarNewYearZodiac,
      rulesetVersion: RULESET_VERSION,
    });
    return {
      rulesetVersion: RULESET_VERSION,
      libVersions: { tyme4ts: LIB_VERSIONS.tyme4ts, astronomyEngine: LIB_VERSIONS.astronomyEngine },
      sellability: 'FULL_REPORT_ELIGIBLE',
      chartFingerprint: fingerprint,
      basis: basisBase,
      zodiac,
      pillarCount: 4,
      visibleCharacters: 8,
      pillars: { year: yFact, month: mFact, day: dFact, hour: hFact },
      dayMaster: {
        ganZhi: dFact.ganZhi,
        stemZh: dmZh,
        stemEn: `${STEM_META[dmZh].pinyin} (${STEM_META[dmZh].polarity} ${STEM_META[dmZh].element})`,
        imagery: STEM_META[dmZh].imagery,
      },
      visibleElementCounts: visibleCounts,
    };
  }

  // === Mode 2: Range or Unknown Birth Time ===
  const startH = time.kind === 'range' ? time.startHour : 0;
  const endH = time.kind === 'range' ? time.endHour : 24;
  const { startUtc, endUtc } = resolveLocalWindowUtc(date.year, date.month, date.day, startH, endH, tz);
  const scan = scanWindowPillars(startUtc, endUtc, tz, location.longitude);

  const repWall = hasLon
    ? calcTrueSolarWall(scan.representativeInstantUtc, location.longitude!).wall
    : formatInTz(scan.representativeInstantUtc, tz);
  const repPillars = calcPillarsAtInstant(scan.representativeInstantUtc, repWall);

  const basisWindow = {
    inputMode: time.kind,
    windowLabel: time.kind === 'range' ? (time.preset ?? `${startH}:00-${endH}:00`) : 'unknown (full civil day)',
    windowUtc: [new Date(startUtc).toISOString(), new Date(endUtc).toISOString()] as [string, string],
    ianaTimeZone: tz,
    timeStandard: hasLon ? ('true-solar' as const) : ('civil' as const),
    ...(hasLon ? { longitude: location.longitude } : {}),
    dayBoundaryRule: '23:00' as const,
    trueSolarAppliesToDayPillar: hasLon,
    ...(hasLon ? {} : { precisionLimitation: 'No city longitude provided; civil clock time used without solar correction.' }),
  };

  const zodiac = {
    lunarNewYearZodiac: repPillars.lunarNewYearZodiacEn,
    liChunYearBranchAnimal: repPillars.liChunYearBranchAnimalEn,
    matches: repPillars.lunarNewYearZodiacEn === repPillars.liChunYearBranchAnimalEn,
  };

  if (!scan.threePillarStable) {
    const fingerprint = computeFingerprint({
      mode: 'blocked_window',
      candidateYears: scan.candidateYears,
      candidateMonths: scan.candidateMonths,
      candidateDays: scan.candidateDays,
      rulesetVersion: RULESET_VERSION,
    });
    return {
      rulesetVersion: RULESET_VERSION,
      libVersions: { tyme4ts: LIB_VERSIONS.tyme4ts, astronomyEngine: LIB_VERSIONS.astronomyEngine },
      sellability: 'PREVIEW_ONLY_BLOCKED',
      chartFingerprint: fingerprint,
      basis: basisWindow,
      zodiac,
      pillarCount: 0,
      visibleCharacters: 0,
      pillars: { year: null, month: null, day: null, hour: null },
      dayMaster: null,
      visibleElementCounts: null,
      candidateSummary: {
        candidateYears: scan.candidateYears,
        candidateMonths: scan.candidateMonths,
        candidateDays: scan.candidateDays,
        candidateHours: scan.candidateHours,
        segments: scan.segments.map((s) => ({
          startUtc: new Date(s.startUtc).toISOString(),
          endUtc: new Date(s.endUtc).toISOString(),
          ymd: s.ymd,
        })),
        blockedReason: 'Year, Month, or Day Master pillar changes inside the specified time window.',
      },
    };
  }

  const dayStem = repPillars.day.getHeavenStem();
  const yFact = summarizePillar('year', repPillars.year, dayStem);
  const mFact = summarizePillar('month', repPillars.month, dayStem);
  const dFact = summarizePillar('day', repPillars.day, dayStem);
  const visibleCounts = countVisibleElements([yFact, mFact, dFact]);
  const dmZh = dayStem.getName();
  const fingerprint = computeFingerprint({
    mode: 'three_pillar',
    y: yFact.ganZhi,
    m: mFact.ganZhi,
    d: dFact.ganZhi,
    lny: zodiac.lunarNewYearZodiac,
    rulesetVersion: RULESET_VERSION,
  });

  return {
    rulesetVersion: RULESET_VERSION,
    libVersions: { tyme4ts: LIB_VERSIONS.tyme4ts, astronomyEngine: LIB_VERSIONS.astronomyEngine },
    sellability: 'THREE_PILLAR_REPORT_ELIGIBLE',
    chartFingerprint: fingerprint,
    basis: basisWindow,
    zodiac,
    pillarCount: 3,
    visibleCharacters: 6,
    pillars: { year: yFact, month: mFact, day: dFact, hour: null },
    dayMaster: {
      ganZhi: dFact.ganZhi,
      stemZh: dmZh,
      stemEn: `${STEM_META[dmZh].pinyin} (${STEM_META[dmZh].polarity} ${STEM_META[dmZh].element})`,
      imagery: STEM_META[dmZh].imagery,
    },
    visibleElementCounts: visibleCounts,
    candidateSummary: {
      candidateYears: scan.candidateYears,
      candidateMonths: scan.candidateMonths,
      candidateDays: scan.candidateDays,
      candidateHours: scan.candidateHours,
    },
  };
}
