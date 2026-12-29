import { describe, expect, it } from 'vitest';
import {
  analyzeNatalStructure,
  buildInterpretationEvidence,
  buildTimingInterpretationEvidence,
  calculateBaziChart,
  classifyStemPair,
  computeTransitToNatalInteractions,
  getAllKnowledgeCards,
  selectKnowledgeCards,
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

const LONDON_LOC: BirthInput['location'] = {
  displayName: 'London, GB',
  countryCode: 'GB',
  ianaTimeZone: 'Europe/London',
  latitude: 51.5072,
  longitude: -0.1276,
  precision: 'city_center',
  uncertaintyMinutes: 0,
};

describe('Deterministic BaZi Structural & Transit Interactions', () => {
  it('classifies classical stem combinations and stem clashes accurately', () => {
    expect(classifyStemPair('甲', '己')).toEqual({ kind: 'combine', resultElement: 'Earth' });
    expect(classifyStemPair('乙', '庚')).toEqual({ kind: 'combine', resultElement: 'Metal' });
    expect(classifyStemPair('丙', '辛')).toEqual({ kind: 'combine', resultElement: 'Water' });
    expect(classifyStemPair('丁', '壬')).toEqual({ kind: 'combine', resultElement: 'Wood' });
    expect(classifyStemPair('戊', '癸')).toEqual({ kind: 'combine', resultElement: 'Fire' });
    expect(classifyStemPair('甲', '庚')).toEqual({ kind: 'clash' });
    expect(classifyStemPair('丙', '壬')).toEqual({ kind: 'clash' });
    expect(classifyStemPair('甲', '乙')).toBeNull();
  });

  it('extracts natal structure (rooting, seasonal alignment, interactions, contrasts, signatures) and respects 3-pillar isolation', () => {
    // 4-pillar chart: 2025-02-03 22:11 Shanghai -> 乙巳 戊寅 癸卯 癸亥
    // Notable deterministic facts: 戊癸五合 (month-day & month-hour), 寅巳相害/相刑, 巳亥相冲, 亥卯半合木
    const chart4 = calculateBaziChart({
      date: { year: 2025, month: 2, day: 3 },
      time: { kind: 'exact', hour: 22, minute: 11 },
      location: SH_LOC,
    });
    const ev4 = buildInterpretationEvidence(chart4);
    expect(ev4.natalStructure).toBeDefined();
    const ns = ev4.natalStructure!;

    expect(ns.stemInteractions.some((s) => s.kind === 'combine' && s.involvesDayMaster)).toBe(true);
    expect(ns.branchInteractions.some((b) => b.kind === 'clash' && b.branchesZh.includes('巳') && b.branchesZh.includes('亥'))).toBe(true);
    expect(ns.branchInteractions.some((b) => b.kind === 'half_harmony' && b.resultElement === 'Wood')).toBe(true);
    expect(ns.dayMasterRoots.some((r) => r.position === 'hour' && r.branchZh === '亥')).toBe(true);
    expect(ns.structuralSignaturesZh.length).toBeGreaterThanOrEqual(2);
    expect(ns.structuralSignaturesEn.length).toBeGreaterThanOrEqual(2);

    // Chapter 1 allowedFacts should include structural signatures & rooting
    expect(ev4.chapters[0].allowedFacts.structuralSignaturesZh).toEqual(ns.structuralSignaturesZh);
    expect(ev4.chapters[1].allowedFacts.natalBranchInteractions).toEqual(ns.branchInteractions);

    // 3-pillar chart must NEVER reference hour position inside natalStructure
    const chart3 = calculateBaziChart({
      date: { year: 1988, month: 11, day: 15 },
      time: { kind: 'range', preset: 'afternoon', startHour: 12, endHour: 18 },
      location: LONDON_LOC,
    });
    expect(chart3.pillarCount).toBe(3);
    const ns3 = analyzeNatalStructure(chart3)!;
    expect(ns3.dayMasterRoots.every((r) => r.position !== 'hour')).toBe(true);
    expect(ns3.stemInteractions.every((s) => !s.positions.includes('hour'))).toBe(true);
    expect(ns3.branchInteractions.every((b) => !b.positions.includes('hour'))).toBe(true);
    expect(ns3.voidPlacements.every((v) => v.position !== 'hour')).toBe(true);
    const serialized3 = JSON.stringify(ns3);
    expect(serialized3).not.toMatch(/时柱|时支|时干|Hour Pillar|Hour Branch|Hour Stem/i);
  });

  it('detects transit stem combine with Day Master, FanYin (天克地冲), FuYin (伏吟), and annual×monthly overlaps', () => {
    const chart = calculateBaziChart({
      date: { year: 1992, month: 5, day: 14 },
      time: { kind: 'exact', hour: 9, minute: 30 },
      location: {
        displayName: 'New York, US',
        countryCode: 'US',
        ianaTimeZone: 'America/New_York',
        latitude: 40.7128,
        longitude: -74.006,
        precision: 'city_center',
        uncertaintyMinutes: 0,
      },
    });
    const activePillars = [
      chart.pillars.year!,
      chart.pillars.month!,
      chart.pillars.day!,
      chart.pillars.hour!,
    ];

    // Direct FuYin test with day pillar itself
    const fuYinRes = computeTransitToNatalInteractions(
      chart.pillars.day!.ganZhi,
      chart.pillars.day!.stemZh,
      chart.pillars.day!.branchZh,
      activePillars,
    );
    expect(fuYinRes.pillarDynamics.some((d) => d.kind === 'fu_yin' && d.natalPosition === 'day')).toBe(true);

    // Direct FanYin test against day pillar (庚 -> 甲 clash, 申/寅 or whatever opposite branch)
    // For 1992-05-14 09:30 NY, day pillar is 庚寅 -> 甲申 is 天克地冲!
    expect(chart.pillars.day!.ganZhi).toBe('庚寅');
    const fanYinRes = computeTransitToNatalInteractions('甲申', '甲', '申', activePillars);
    expect(fanYinRes.pillarDynamics.some((d) => d.kind === 'fan_yin' && d.natalPosition === 'day')).toBe(true);
    expect(fanYinRes.stemInteractions.some((s) => s.kind === 'clash' && s.involvesDayMaster)).toBe(true);

    // Stem combine with Day Master (庚合乙)
    const combRes = computeTransitToNatalInteractions('乙丑', '乙', '丑', activePillars);
    expect(combRes.stemInteractions.some((s) => s.kind === 'combine' && s.involvesDayMaster)).toBe(true);

    // Timing Almanac evidence includes enriched transit fields across all 12 months
    const timingEv = buildTimingInterpretationEvidence(chart, '2026-06-15T12:00:00Z');
    expect(timingEv.almanac).not.toBeNull();
    expect(timingEv.almanac!.rollingMonths).toHaveLength(12);
    expect(timingEv.almanac!.currentYear.stemInteractions).toBeDefined();
    expect(timingEv.almanac!.currentYear.pillarDynamics).toBeDefined();
    expect(timingEv.almanac!.rollingMonths.every((m) => Array.isArray(m.annualMonthOverlap))).toBe(true);
    expect(timingEv.knowledgeCards).toHaveLength(4);
  });

  it('provides complete 100-card classical Knowledge Cards library (60 JiaZi + 20 Climate + 20 Palace-TenGod) and selects 4 cards per chart', () => {
    const all = getAllKnowledgeCards();
    expect(all).toHaveLength(100);
    expect(all.filter((c) => c.category === 'day_pillar')).toHaveLength(60);
    expect(all.filter((c) => c.category === 'seasonal_climate')).toHaveLength(20);
    expect(all.filter((c) => c.category === 'month_ten_god')).toHaveLength(10);
    expect(all.filter((c) => c.category === 'day_branch_ten_god')).toHaveLength(10);

    // Every single card has non-empty bilingual content and unique ID
    const ids = new Set(all.map((c) => c.id));
    expect(ids.size).toBe(100);
    for (const c of all) {
      expect(c.titleZh.length).toBeGreaterThan(4);
      expect(c.titleEn.length).toBeGreaterThan(6);
      expect(c.classicalImageZh.length).toBeGreaterThan(10);
      expect(c.classicalImageEn.length).toBeGreaterThan(15);
      expect(c.behavioralInsightZh.length).toBeGreaterThan(10);
      expect(c.behavioralInsightEn.length).toBeGreaterThan(15);
      expect(c.guardrailHintZh.length).toBeGreaterThan(10);
      expect(c.guardrailHintEn.length).toBeGreaterThan(15);
    }

    // Exact selection for 1992-05-14 09:30 NY (庚寅日柱, 巳月 -> Metal:summer, 月干乙 -> 正财, 寅主气甲 -> 偏财)
    const chartNy = calculateBaziChart({
      date: { year: 1992, month: 5, day: 14 },
      time: { kind: 'exact', hour: 9, minute: 30 },
      location: {
        displayName: 'New York, US',
        countryCode: 'US',
        ianaTimeZone: 'America/New_York',
        latitude: 40.7128,
        longitude: -74.006,
        precision: 'city_center',
        uncertaintyMinutes: 0,
      },
    });
    const selected = selectKnowledgeCards(chartNy);
    expect(selected.map((c) => c.id)).toEqual([
      'day_pillar:庚寅',
      'seasonal_climate:Metal:summer',
      'month_ten_god:正财',
      'day_branch_ten_god:偏财',
    ]);

    const ev = buildInterpretationEvidence(chartNy);
    expect(ev.knowledgeCards).toHaveLength(4);
    expect((ev.chapters[0].allowedFacts.knowledgeCards as Array<{ id: string }>).map((c) => c.id)).toEqual([
      'day_pillar:庚寅',
      'seasonal_climate:Metal:summer',
    ]);
    expect((ev.chapters[2].allowedFacts.knowledgeCards as Array<{ id: string }>).map((c) => c.id)).toEqual([
      'month_ten_god:正财',
    ]);
    expect((ev.chapters[4].allowedFacts.knowledgeCards as Array<{ id: string }>).map((c) => c.id)).toEqual([
      'day_pillar:庚寅',
      'day_branch_ten_god:偏财',
    ]);

    // 3-pillar chart selects 4 valid cards with zero Hour Pillar leakage
    const chart3 = calculateBaziChart({
      date: { year: 1988, month: 11, day: 15 },
      time: { kind: 'range', preset: 'afternoon', startHour: 12, endHour: 18 },
      location: LONDON_LOC,
    });
    const cards3 = selectKnowledgeCards(chart3);
    expect(cards3).toHaveLength(4);
    expect(JSON.stringify(cards3)).not.toMatch(/时柱|晚年|子女宫|Hour Pillar|late-life/i);

    // PREVIEW_ONLY_BLOCKED chart returns []
    const blocked = calculateBaziChart({
      date: { year: 2025, month: 2, day: 3 },
      time: { kind: 'unknown' },
      location: SH_LOC,
    });
    expect(blocked.sellability).toBe('PREVIEW_ONLY_BLOCKED');
    expect(selectKnowledgeCards(blocked)).toEqual([]);
  });
});
