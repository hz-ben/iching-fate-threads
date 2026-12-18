import { describe, expect, it } from 'vitest';
import {
  BaziDomainError,
  buildInterpretationEvidence,
  buildTimingInterpretationEvidence,
  calculateBaziChart,
  calculateTimingAlmanac,
  type BirthInput,
} from '../src/index';

const SH_LOC: BirthInput['location'] = {
  displayName: 'Shanghai, CN',
  countryCode: 'CN',
  ianaTimeZone: 'Asia/Shanghai',
  latitude: 31.23,
  longitude: 121.4737,
  precision: 'city_center',
  uncertaintyMinutes: 0,
};

const NY_LOC: BirthInput['location'] = {
  displayName: 'New York, NY, US',
  countryCode: 'US',
  ianaTimeZone: 'America/New_York',
  latitude: 40.7128,
  longitude: -74.006,
  precision: 'city_center',
  uncertaintyMinutes: 0,
};

describe('M1 Golden Acceptance Suite (BaZi Dual-Track & Boundaries)', () => {
  it('AC-01: Cross-continent same instant at LiChun (civil + NY ±1m vs ±2m uncertainty)', () => {
    const sh = calculateBaziChart({
      date: { year: 2025, month: 2, day: 3 },
      time: { kind: 'exact', hour: 22, minute: 11 },
      location: SH_LOC,
    });
    expect(sh.sellability).toBe('FULL_REPORT_ELIGIBLE');
    expect(sh.pillars.year?.ganZhi).toBe('乙巳');
    expect(sh.pillars.month?.ganZhi).toBe('戊寅');
    expect(sh.pillars.day?.ganZhi).toBe('癸卯');
    expect(sh.pillars.hour?.ganZhi).toBe('癸亥');

    // NY 09:11 EST (-74°W) with ±1m uncertainty: TST ~ 09:01:11, uniquely 丁巳
    const ny1 = calculateBaziChart({
      date: { year: 2025, month: 2, day: 3 },
      time: { kind: 'exact', hour: 9, minute: 11 },
      location: { ...NY_LOC, longitude: -74, uncertaintyMinutes: 1 },
    });
    expect(ny1.sellability).toBe('FULL_REPORT_ELIGIBLE');
    expect(ny1.pillars.year?.ganZhi).toBe('乙巳');
    expect(ny1.pillars.month?.ganZhi).toBe('戊寅');
    expect(ny1.pillars.day?.ganZhi).toBe('癸卯');
    expect(ny1.pillars.hour?.ganZhi).toBe('丁巳');
    expect(ny1.pillars.month?.tenGodZh).toBe('正官');

    // AC-01 & AC-26: NY ±2m crosses 09:00 shichen boundary (丙辰 / 丁巳), Year/Month strictly unchanged!
    const ny2 = calculateBaziChart({
      date: { year: 2025, month: 2, day: 3 },
      time: { kind: 'exact', hour: 9, minute: 11 },
      location: { ...NY_LOC, longitude: -74, uncertaintyMinutes: 2 },
    });
    expect(ny2.sellability).toBe('THREE_PILLAR_REPORT_ELIGIBLE');
    expect(ny2.pillarCount).toBe(3);
    expect(ny2.visibleCharacters).toBe(6);
    expect(ny2.pillars.year?.ganZhi).toBe('乙巳');
    expect(ny2.pillars.month?.ganZhi).toBe('戊寅');
    expect(ny2.pillars.day?.ganZhi).toBe('癸卯');
    expect(ny2.pillars.hour).toBeNull();
    expect(new Set(ny2.candidateSummary?.candidateHours)).toEqual(new Set(['丙辰', '丁巳']));
  });

  it('AC-02: True Solar Time + 23:00 day boundary in New York (-74°W)', () => {
    // 2025-02-04 00:05 EST -> TST 2025-02-03 23:55:07 (>=23:00 -> still 甲辰日 甲子时)
    const afterMidnight = calculateBaziChart({
      date: { year: 2025, month: 2, day: 4 },
      time: { kind: 'exact', hour: 0, minute: 5 },
      location: { ...NY_LOC, longitude: -74 },
    });
    expect(afterMidnight.basis.civilDateTime).toBe('2025-02-04 00:05:00');
    expect(afterMidnight.basis.trueSolarDateTime).toBe('2025-02-03 23:55:07');
    expect(afterMidnight.pillars.day?.ganZhi).toBe('甲辰');
    expect(afterMidnight.pillars.hour?.ganZhi).toBe('甲子');

    // 2025-02-03 23:05 EST -> TST 2025-02-03 22:55:07 (<23:00 -> 癸卯日 癸亥时)
    const beforeMidnight = calculateBaziChart({
      date: { year: 2025, month: 2, day: 3 },
      time: { kind: 'exact', hour: 23, minute: 5 },
      location: { ...NY_LOC, longitude: -74 },
    });
    expect(beforeMidnight.basis.trueSolarDateTime).toBe('2025-02-03 22:55:07');
    expect(beforeMidnight.pillars.day?.ganZhi).toBe('癸卯');
    expect(beforeMidnight.pillars.hour?.ganZhi).toBe('癸亥');
  });

  it('AC-03: DST nonexistent gap, ambiguous overlap, non-integer TZ (Kathmandu), and China 1986 DST', () => {
    // NY spring-forward gap 2025-03-09 02:30
    expect(() =>
      calculateBaziChart({
        date: { year: 2025, month: 3, day: 9 },
        time: { kind: 'exact', hour: 2, minute: 30 },
        location: NY_LOC,
      }),
    ).toThrowError(BaziDomainError);

    try {
      calculateBaziChart({
        date: { year: 2025, month: 3, day: 9 },
        time: { kind: 'exact', hour: 2, minute: 30 },
        location: NY_LOC,
      });
    } catch (e) {
      expect((e as BaziDomainError).code).toBe('DST_NONEXISTENT_TIME');
    }

    // NY fall-back overlap 2025-11-02 01:30 requires dstChoice
    try {
      calculateBaziChart({
        date: { year: 2025, month: 11, day: 2 },
        time: { kind: 'exact', hour: 1, minute: 30 },
        location: NY_LOC,
      });
      expect.unreachable('Should have thrown DST_AMBIGUOUS_TIME');
    } catch (e) {
      const err = e as BaziDomainError;
      expect(err.code).toBe('DST_AMBIGUOUS_TIME');
      expect((err.details?.candidates as Array<{ utcOffsetMinutes: number }>).map((c) => c.utcOffsetMinutes)).toEqual([
        -240, -300,
      ]);
    }

    const earlier = calculateBaziChart({
      date: { year: 2025, month: 11, day: 2 },
      time: { kind: 'exact', hour: 1, minute: 30, dstChoice: 'earlier' },
      location: NY_LOC,
    });
    const later = calculateBaziChart({
      date: { year: 2025, month: 11, day: 2 },
      time: { kind: 'exact', hour: 1, minute: 30, dstChoice: 'later' },
      location: NY_LOC,
    });
    expect(earlier.basis.utcOffsetMinutes).toBe(-240);
    expect(later.basis.utcOffsetMinutes).toBe(-300);

    // Kathmandu UTC+5:45
    const ktm = calculateBaziChart({
      date: { year: 2025, month: 1, day: 15 },
      time: { kind: 'exact', hour: 12, minute: 0 },
      location: {
        displayName: 'Kathmandu, NP',
        countryCode: 'NP',
        ianaTimeZone: 'Asia/Kathmandu',
        longitude: 85.32,
        precision: 'city_center',
        uncertaintyMinutes: 0,
      },
    });
    expect(ktm.basis.utcOffsetMinutes).toBe(345);
    expect(ktm.basis.trueSolarDateTime).toBe('2025-01-15 11:46:52');
    expect(ktm.pillars.hour?.ganZhi).toBe('庚午');

    // China 1986 DST (UTC+9)
    const sh86 = calculateBaziChart({
      date: { year: 1986, month: 7, day: 15 },
      time: { kind: 'exact', hour: 12, minute: 0 },
      location: SH_LOC,
    });
    expect(sh86.basis.utcOffsetMinutes).toBe(540);
    // 1986-07-15 12:00 CST (UTC+9) at 121.4737°E -> EoT -5.861m -> 11:00:02 (2.04s)
    expect(sh86.basis.trueSolarDateTime).toBe('1986-07-15 11:00:02');
    expect(sh86.pillars.year?.ganZhi).toBe('丙寅');
    expect(sh86.pillars.hour?.ganZhi).toBe('壬午');
  });

  it('AC-04, AC-09, AC-10: Unknown time windows (LiChun day, normal 24h day crossing 23:00, NY 23h & 25h DST days)', () => {
    // Shanghai 2025-02-03 LiChun unknown -> Year/Month/Day all unstable -> BLOCKED
    const shUnknown = calculateBaziChart({
      date: { year: 2025, month: 2, day: 3 },
      time: { kind: 'unknown' },
      location: SH_LOC,
    });
    expect(shUnknown.sellability).toBe('PREVIEW_ONLY_BLOCKED');
    expect(shUnknown.candidateSummary?.candidateYears).toEqual(['甲辰', '乙巳']);
    expect(shUnknown.candidateSummary?.candidateMonths).toEqual(['丁丑', '戊寅']);
    expect(shUnknown.candidateSummary?.candidateDays).toEqual(['癸卯', '甲辰']);

    // AC-09: NY ordinary non-solar-term 24h day (2025-06-15) crosses TST 23:00 -> BLOCKED
    const nyJune = calculateBaziChart({
      date: { year: 2025, month: 6, day: 15 },
      time: { kind: 'unknown' },
      location: NY_LOC,
    });
    expect(nyJune.sellability).toBe('PREVIEW_ONLY_BLOCKED');
    expect(nyJune.candidateSummary?.candidateDays).toEqual(['乙卯', '丙辰']);

    // AC-04: NY 2025-03-09 (23h spring-forward day, unknown) -> 3-Pillar stable (乙巳 己卯 丁丑)
    const ny23h = calculateBaziChart({
      date: { year: 2025, month: 3, day: 9 },
      time: { kind: 'unknown' },
      location: NY_LOC,
    });
    expect(ny23h.sellability).toBe('THREE_PILLAR_REPORT_ELIGIBLE');
    expect(ny23h.pillarCount).toBe(3);
    expect(ny23h.visibleCharacters).toBe(6);
    expect(ny23h.pillars.year?.ganZhi).toBe('乙巳');
    expect(ny23h.pillars.month?.ganZhi).toBe('己卯');
    expect(ny23h.pillars.day?.ganZhi).toBe('丁丑');
    expect(ny23h.pillars.hour).toBeNull();

    // AC-10: NY 2025-11-02 (25h fall-back day, unknown) -> Day Pillar changes (乙亥 / 丙子) -> BLOCKED
    const ny25h = calculateBaziChart({
      date: { year: 2025, month: 11, day: 2 },
      time: { kind: 'unknown' },
      location: NY_LOC,
    });
    expect(ny25h.sellability).toBe('PREVIEW_ONLY_BLOCKED');
    expect(ny25h.candidateSummary?.candidateDays).toEqual(['乙亥', '丙子']);
  });

  it('AC-11 & AC-27: Range windows (morning eligible vs high-east-longitude evening crossing 23:00 blocked)', () => {
    // AC-11: NY 2025-06-15 morning (06:00-12:00) -> 3-Pillar eligible
    const nyMorning = calculateBaziChart({
      date: { year: 2025, month: 6, day: 15 },
      time: { kind: 'range', preset: 'morning', startHour: 6, endHour: 12 },
      location: NY_LOC,
    });
    expect(nyMorning.sellability).toBe('THREE_PILLAR_REPORT_ELIGIBLE');
    expect(nyMorning.pillars.day?.ganZhi).toBe('乙卯');

    // AC-27: UTC+8 at 134.3°E on 2025-11-03 evening (18:00-22:00) -> TST 19:13:38 to 23:12:38 -> crosses 23:00 (丙子/丁丑)
    const eastEvening = calculateBaziChart({
      date: { year: 2025, month: 11, day: 3 },
      time: { kind: 'range', preset: 'evening', startHour: 18, endHour: 22 },
      location: {
        displayName: 'Fuyuan East Edge, CN',
        countryCode: 'CN',
        ianaTimeZone: 'Asia/Shanghai',
        longitude: 134.3,
        precision: 'city_center',
        uncertaintyMinutes: 0,
      },
    });
    expect(eastEvening.sellability).toBe('PREVIEW_ONLY_BLOCKED');
    expect(eastEvening.candidateSummary?.candidateDays).toEqual(['丙子', '丁丑']);
  });

  it('AC-12: Coordinate uncertainty ±1 min crossing 23:00 day boundary blocks Day Master', () => {
    // Construct a civil time where TST is ~22:59:40 at lon=-74 on 2025-02-03:
    // At 23:09:33 EST, EoT ≈ -13.88m, lon*4 + (-300 offset? wait: local=23:09:33 + (-74*4 - (-300)) = +4m - 13.88m = -9.88m -> 22:59:40!)
    const nearDayBoundary = calculateBaziChart({
      date: { year: 2025, month: 2, day: 3 },
      time: { kind: 'exact', hour: 23, minute: 9 },
      location: { ...NY_LOC, longitude: -74, uncertaintyMinutes: 1 },
    });
    expect(nearDayBoundary.basis.trueSolarDateTime).toMatch(/^2025-02-03 22:59:/);
    expect(nearDayBoundary.sellability).toBe('PREVIEW_ONLY_BLOCKED');
    expect(nearDayBoundary.candidateSummary?.candidateDays).toEqual(['癸卯', '甲辰']);
  });

  it('AC-20 & InterpretationEvidence: Identical pillars yield identical chartFingerprint without PII leakage; 3-pillar omits Hour rules', () => {
    const a = calculateBaziChart({
      date: { year: 1992, month: 5, day: 14 },
      time: { kind: 'exact', hour: 9, minute: 30 },
      location: NY_LOC,
    });
    // Different city/civil time that lands in same 辰 hour of same 壬申 乙巳 庚寅 庚辰 chart (e.g. 09:35 civil NY)
    const b = calculateBaziChart({
      date: { year: 1992, month: 5, day: 14 },
      time: { kind: 'exact', hour: 9, minute: 35 },
      location: NY_LOC,
    });
    expect(a.chartFingerprint).toBe(b.chartFingerprint);
    expect(a.basis.civilDateTime).not.toBe(b.basis.civilDateTime);

    const ev4 = buildInterpretationEvidence(a);
    expect(ev4.hourPillarOmitted).toBe(false);
    expect(ev4.chapters).toHaveLength(7);
    const ev4Ch1Facts = ev4.chapters[0].allowedFacts as {
      pillarOverview?: Array<{ position: string; naYin: string; tenGodZh: string }>;
      hourPillarOmitted?: boolean;
    };
    expect(ev4Ch1Facts.hourPillarOmitted).toBe(false);
    expect(ev4Ch1Facts.pillarOverview).toHaveLength(4);
    expect(ev4Ch1Facts.pillarOverview?.[0].naYin).toBeTruthy();
    expect(Object.values(ev4.visibleElementCounts ?? {}).reduce((s, v) => s + v, 0)).toBe(8);
    expect((ev4.chapters[6].allowedFacts.pillarsSummary as unknown[])?.length).toBe(4);
    // Evidence snapshot and chartFingerprint must not embed raw birth date/time/coordinate PII
    const ev4Serialized = JSON.stringify(ev4);
    expect(ev4Serialized).not.toContain('1992-05-14');
    expect(ev4Serialized).not.toContain('09:30');
    expect(ev4Serialized).not.toContain('-74.006');
    expect(ev4.chartFingerprint).not.toContain('1992');

    const london3 = calculateBaziChart({
      date: { year: 1988, month: 11, day: 15 },
      time: { kind: 'range', preset: 'afternoon', startHour: 12, endHour: 18 },
      location: {
        displayName: 'London, GB',
        countryCode: 'GB',
        ianaTimeZone: 'Europe/London',
        longitude: -0.1276,
        precision: 'city_center',
      },
    });
    const ev3 = buildInterpretationEvidence(london3);
    expect(ev3.hourPillarOmitted).toBe(true);
    expect(ev3.chapters).toHaveLength(7);
    expect(Object.values(ev3.visibleElementCounts ?? {}).reduce((s, v) => s + v, 0)).toBe(6);
    for (const ch of ev3.chapters) {
      expect(ch.forbiddenInferences.some((s) => s.includes('Hour Pillar'))).toBe(true);
    }
    const ev3Ch1Facts = ev3.chapters[0].allowedFacts as {
      pillarOverview?: Array<{ position: string }>;
      hourPillarOmitted?: boolean;
    };
    expect(ev3Ch1Facts.hourPillarOmitted).toBe(true);
    expect(ev3Ch1Facts.pillarOverview?.map((p) => p.position)).toEqual(['year', 'month', 'day']);
    expect((ev3.chapters[1].allowedFacts.tenGods as Array<{ position: string; tenGodZh: string }>).map((p) => p.position)).toEqual([
      'year',
      'month',
      'day',
    ]);
    expect((ev3.chapters[3].allowedFacts.wealthAndResourceTenGods as Array<{ source: string }>).some((x) => x.source.startsWith('hour'))).toBe(false);
    expect(ev3.chapters[5].allowedFacts.pillarStagesPresent).toEqual(['year', 'month', 'day']);
    expect((ev3.chapters[6].allowedFacts.pillarsSummary as unknown[])?.length).toBe(3);

    // Case 1b exact-time uncertainty 3-pillar (ny2 from AC-01) must sanitize Hour Pillar comparison & boundary wording out of evidence
    const ny2 = calculateBaziChart({
      date: { year: 2025, month: 2, day: 3 },
      time: { kind: 'exact', hour: 9, minute: 11 },
      location: { ...NY_LOC, longitude: -74, uncertaintyMinutes: 2 },
    });
    const evNy2 = buildInterpretationEvidence(ny2);
    expect(evNy2.hourPillarOmitted).toBe(true);
    const ch7BasisStr = JSON.stringify(evNy2.chapters[6].allowedFacts.basis);
    expect(ch7BasisStr).not.toContain('Hour Pillar');
    expect(ch7BasisStr).not.toContain('civilHourPillar');
    expect(ch7BasisStr).not.toContain('trueSolarHourPillar');
    expect(ch7BasisStr).not.toContain('2025-02-03');

    // PREVIEW_ONLY_BLOCKED returns empty chapters & null Day Master
    const shBlocked = calculateBaziChart({
      date: { year: 2025, month: 2, day: 3 },
      time: { kind: 'unknown' },
      location: SH_LOC,
    });
    const evBlocked = buildInterpretationEvidence(shBlocked);
    expect(evBlocked.sellability).toBe('PREVIEW_ONLY_BLOCKED');
    expect(evBlocked.hourPillarOmitted).toBe(true);
    expect(evBlocked.dayMaster).toBeNull();
    expect(evBlocked.visibleElementCounts).toBeNull();
    expect(evBlocked.chapters).toEqual([]);
  });

  it('Extra boundaries: invalid solar date, multi-TZ country without TZ, no-longitude civil fallback, LNY Zodiac vs LiChun separation', () => {
    expect(() =>
      calculateBaziChart({
        date: { year: 2025, month: 2, day: 29 },
        time: { kind: 'exact', hour: 10, minute: 0 },
        location: SH_LOC,
      }),
    ).toThrowError(BaziDomainError);

    expect(() =>
      calculateBaziChart({
        date: { year: 2025, month: 5, day: 1 },
        time: { kind: 'exact', hour: 10, minute: 0 },
        location: { displayName: 'United States', countryCode: 'US', precision: 'region_or_tz_only' },
      }),
    ).toThrowError(BaziDomainError);

    // No longitude -> civil time fallback with precisionLimitation
    const noLon = calculateBaziChart({
      date: { year: 2025, month: 5, day: 1 },
      time: { kind: 'exact', hour: 10, minute: 0 },
      location: { displayName: 'Japan', countryCode: 'JP', ianaTimeZone: 'Asia/Tokyo', precision: 'region_or_tz_only' },
    });
    expect(noLon.basis.timeStandard).toBe('civil');
    expect(noLon.basis.precisionLimitation).toBeTruthy();

    // 2025-02-01 (after Lunar New Year Jan 29 Snake, before LiChun Feb 3 Dragon)
    const betweenLnyAndLiChun = calculateBaziChart({
      date: { year: 2025, month: 2, day: 1 },
      time: { kind: 'exact', hour: 12, minute: 0 },
      location: SH_LOC,
    });
    expect(betweenLnyAndLiChun.zodiac.lunarNewYearZodiac).toBe('Snake');
    expect(betweenLnyAndLiChun.zodiac.liChunYearBranchAnimal).toBe('Dragon');
    expect(betweenLnyAndLiChun.zodiac.matches).toBe(false);
    expect(betweenLnyAndLiChun.pillars.year?.ganZhi).toBe('甲辰');
  });

  it('Civil Clock vs True Solar Comparison: surfaces comparison when solar offset shifts Hour Pillar (Baotou 1978-10-14 21:00)', () => {
    const baotou = calculateBaziChart({
      date: { year: 1978, month: 10, day: 14 },
      time: { kind: 'exact', hour: 21, minute: 0 },
      location: {
        displayName: 'Baotou, Inner Mongolia, CN',
        countryCode: 'CN',
        ianaTimeZone: 'Asia/Shanghai',
        latitude: 40.6516,
        longitude: 109.84389,
        precision: 'city_center',
        uncertaintyMinutes: 1,
      },
    });
    expect(baotou.basis.trueSolarDateTime).toBe('1978-10-14 20:33:17');
    expect(baotou.pillars.year?.ganZhi).toBe('戊午');
    expect(baotou.pillars.month?.ganZhi).toBe('壬戌');
    expect(baotou.pillars.day?.ganZhi).toBe('己酉');
    expect(baotou.pillars.hour?.ganZhi).toBe('甲戌');
    expect(baotou.basis.civilClockComparison).toEqual({
      civilDayPillar: '己酉',
      civilHourPillar: '乙亥',
      trueSolarDayPillar: '己酉',
      trueSolarHourPillar: '甲戌',
      dayPillarDiffers: false,
      hourPillarDiffers: true,
      totalOffsetMinutes: -26.7,
    });

    // Mid-hour sample where civil clock and True Solar share same Day & Hour -> comparison omitted
    const midHour = calculateBaziChart({
      date: { year: 1992, month: 5, day: 14 },
      time: { kind: 'exact', hour: 10, minute: 0 },
      location: SH_LOC,
    });
    expect(midHour.basis.civilClockComparison).toBeUndefined();
  });

  it('Timing Almanac: computes deterministic current/next solar year, 12 rolling solar-term months, exact Jie boundary, and 3-pillar isolation', () => {
    const ny4 = calculateBaziChart({
      date: { year: 1992, month: 5, day: 14 },
      time: { kind: 'exact', hour: 9, minute: 30 },
      location: NY_LOC,
    });
    // Reference: 2026-12-18 (inside 大雪 庚子月 of 丙午 2026 -> crosses LiChun 2027-02-04 into 丁未 2027)
    const ev = buildTimingInterpretationEvidence(ny4, '2026-12-18T04:00:00Z');
    expect(ev.hourPillarOmitted).toBe(false);
    expect(ev.almanac).not.toBeNull();
    expect(ev.almanac!.currentYear.solarYear).toBe(2026);
    expect(ev.almanac!.currentYear.ganZhi).toBe('丙午');
    expect(ev.almanac!.nextYear?.solarYear).toBe(2027);
    expect(ev.almanac!.nextYear?.ganZhi).toBe('丁未');
    expect(ev.almanac!.nextYear?.liChunDate).toBe('2027-02-04');
    expect(ev.almanac!.rollingMonths).toHaveLength(12);
    expect(ev.almanac!.rollingMonths[0].ganZhi).toBe('庚子');
    expect(ev.almanac!.rollingMonths[0].jieNameZh).toBe('大雪');
    expect(ev.almanac!.rollingMonths[1].ganZhi).toBe('辛丑');
    expect(ev.almanac!.rollingMonths[2].ganZhi).toBe('壬寅');
    expect(ev.almanac!.rollingMonths[2].solarYear).toBe(2027);
    expect(ev.chapters).toHaveLength(5);

    // Exact solar-term minute boundary: 大雪 2026 is 2026-12-07 10:52:32 UTC+8 (02:52:32Z)
    const beforeDaXue = calculateTimingAlmanac(ny4, '2026-12-07T02:30:00Z')!;
    const afterDaXue = calculateTimingAlmanac(ny4, '2026-12-07T03:00:00Z')!;
    expect(beforeDaXue.rollingMonths[0].jieNameZh).toBe('立冬');
    expect(beforeDaXue.rollingMonths[0].ganZhi).toBe('己亥');
    expect(afterDaXue.rollingMonths[0].jieNameZh).toBe('大雪');
    expect(afterDaXue.rollingMonths[0].ganZhi).toBe('庚子');

    // 3-pillar chart never exposes Hour branch interactions
    const london3 = calculateBaziChart({
      date: { year: 1988, month: 11, day: 15 },
      time: { kind: 'range', preset: 'afternoon', startHour: 12, endHour: 18 },
      location: {
        displayName: 'London, GB',
        countryCode: 'GB',
        ianaTimeZone: 'Europe/London',
        longitude: -0.1276,
        precision: 'city_center',
      },
    });
    const ev3 = buildTimingInterpretationEvidence(london3, '2026-12-18T04:00:00Z');
    expect(ev3.hourPillarOmitted).toBe(true);
    for (const m of ev3.almanac!.rollingMonths) {
      expect(m.natalInteractions.some((i) => i.natalPosition === 'hour')).toBe(false);
    }

    // Blocked chart returns null almanac & empty chapters
    const blocked = calculateBaziChart({
      date: { year: 2025, month: 2, day: 3 },
      time: { kind: 'unknown' },
      location: SH_LOC,
    });
    const evBlocked = buildTimingInterpretationEvidence(blocked, '2026-12-18T04:00:00Z');
    expect(evBlocked.almanac).toBeNull();
    expect(evBlocked.chapters).toEqual([]);
  });
});
