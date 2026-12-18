import { SolarTime, SixtyCycle, EightChar, HeavenStem, EarthBranch } from 'tyme4ts';
import * as Astronomy from 'astronomy-engine';

export type WallParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

export const RULESET_VERSION = 'bazi-v1.0.0-tst-zi23';
export const LIB_VERSIONS = {
  tyme4ts: '1.5.6',
  astronomyEngine: '2.1.19',
} as const;

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function getDtf(timeZone: string): Intl.DateTimeFormat {
  let dtf = dtfCache.get(timeZone);
  if (!dtf) {
    dtf = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    dtfCache.set(timeZone, dtf);
  }
  return dtf;
}

export function formatInTz(utcMs: number, timeZone: string): WallParts {
  const parts = getDtf(timeZone).formatToParts(new Date(utcMs));
  let year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0;
  for (const p of parts) {
    if (p.type === 'year') year = Number(p.value);
    else if (p.type === 'month') month = Number(p.value);
    else if (p.type === 'day') day = Number(p.value);
    else if (p.type === 'hour') hour = Number(p.value) % 24;
    else if (p.type === 'minute') minute = Number(p.value);
    else if (p.type === 'second') second = Number(p.value);
  }
  return { year, month, day, hour, minute, second };
}

export function sameWall(a: WallParts, b: WallParts): boolean {
  return (
    a.year === b.year &&
    a.month === b.month &&
    a.day === b.day &&
    a.hour === b.hour &&
    a.minute === b.minute &&
    a.second === b.second
  );
}

export function resolveWallTime(
  wall: WallParts,
  timeZone: string,
):
  | { kind: 'unique'; utcMs: number; offsetMin: number }
  | { kind: 'nonexistent' }
  | { kind: 'ambiguous'; candidates: Array<{ utcMs: number; offsetMin: number }> } {
  const naiveUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  const found = new Map<number, number>();
  const est = formatInTz(naiveUtc, timeZone);
  const estUtc = Date.UTC(est.year, est.month - 1, est.day, est.hour, est.minute, est.second);
  const estOff = estUtc - naiveUtc;
  for (const deltaH of [-2, -1, 0, 1, 2]) {
    const probe = naiveUtc - estOff + deltaH * 3_600_000;
    const p = formatInTz(probe, timeZone);
    const pUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const cand = naiveUtc - (pUtc - probe);
    if (sameWall(formatInTz(cand, timeZone), wall)) {
      found.set(cand, Math.round((naiveUtc - cand) / 60_000));
    }
  }
  const arr = [...found.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([utcMs, offsetMin]) => ({ utcMs, offsetMin }));
  if (arr.length === 0) return { kind: 'nonexistent' };
  if (arr.length > 1) return { kind: 'ambiguous', candidates: arr };
  return { kind: 'unique', ...arr[0] };
}

/** Resolve local civil [startHour, endHour) in UTC (supports endHour === 24 for next day 00:00). */
export function resolveLocalWindowUtc(
  y: number,
  m: number,
  d: number,
  startHour: number,
  endHour: number,
  timeZone: string,
): { startUtc: number; endUtc: number } {
  const resolveEdge = (ey: number, em: number, ed: number, eh: number, pick: 'earlier' | 'later') => {
    const r = resolveWallTime({ year: ey, month: em, day: ed, hour: eh, minute: 0, second: 0 }, timeZone);
    if (r.kind === 'unique') return r.utcMs;
    if (r.kind === 'ambiguous') return pick === 'earlier' ? r.candidates[0].utcMs : r.candidates[r.candidates.length - 1].utcMs;
    const naive = Date.UTC(ey, em - 1, ed, eh, 0, 0);
    const est = formatInTz(naive, timeZone);
    const estOff = Date.UTC(est.year, est.month - 1, est.day, est.hour, est.minute, est.second) - naive;
    let t = naive - estOff - 3_600_000;
    const targetKey = ey * 1000000 + em * 10000 + ed * 100 + eh;
    while (true) {
      const cur = formatInTz(t, timeZone);
      const curKey = cur.year * 1000000 + cur.month * 10000 + cur.day * 100 + cur.hour;
      if (curKey >= targetKey) return t;
      t += 60_000;
    }
  };
  const startUtc = resolveEdge(y, m, d, startHour, 'earlier');
  let endUtc: number;
  if (endHour === 24) {
    const next = new Date(Date.UTC(y, m - 1, d + 1));
    endUtc = resolveEdge(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, 'earlier');
  } else {
    endUtc = resolveEdge(y, m, d, endHour, 'later');
  }
  return { startUtc, endUtc };
}

/** Equation of Time (minutes) via astronomy-engine (same formula as Brhiza/mingyu/true-solar.ts). */
export function calcEquationOfTimeMinutes(utcDate: Date): number {
  const time = Astronomy.MakeTime(utcDate);
  const geo = Astronomy.GeoVector(Astronomy.Body.Sun, time, true);
  const eq = Astronomy.EquatorFromVector(Astronomy.RotateVector(Astronomy.Rotation_EQJ_EQD(time), geo));
  const utcMin =
    utcDate.getUTCHours() * 60 +
    utcDate.getUTCMinutes() +
    utcDate.getUTCSeconds() / 60 +
    utcDate.getUTCMilliseconds() / 60_000;
  const diff = (Astronomy.SiderealTime(time) - eq.ra) * 60 + 720 - utcMin;
  return ((((diff + 720) % 1440) + 1440) % 1440) - 720;
}

export function calcTrueSolarWall(utcMs: number, longitude: number): { wall: WallParts; eotMin: number; tstMs: number } {
  const eotMin = calcEquationOfTimeMinutes(new Date(utcMs));
  const tstMs = utcMs + (longitude * 4 + eotMin) * 60_000;
  const d = new Date(tstMs);
  return {
    eotMin,
    tstMs,
    wall: {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      second: d.getUTCSeconds(),
    },
  };
}

/** Compute dual-track Four Pillars under finalized rules:
 *  - Year/Month from absolute UTC instant -> Beijing UTC+8 solar terms (tyme4ts)
 *  - Day/Hour from calcWall (True Solar Time when longitude provided, else Civil Time), with 23:00 rollover
 */
export function calcPillarsAtInstant(utcMs: number, calcWall: WallParts): {
  year: SixtyCycle;
  month: SixtyCycle;
  day: SixtyCycle;
  hour: SixtyCycle;
  eightChar: EightChar;
  lunarNewYearZodiac: string;
} {
  const bj = new Date(utcMs + 8 * 3_600_000);
  const bjSolar = SolarTime.fromYmdHms(
    bj.getUTCFullYear(),
    bj.getUTCMonth() + 1,
    bj.getUTCDate(),
    bj.getUTCHours(),
    bj.getUTCMinutes(),
    bj.getUTCSeconds(),
  );
  const bjLunarHour = bjSolar.getLunarHour();
  const bjEc = bjLunarHour.getEightChar();
  const lunarNewYearZodiac = bjSolar
    .getSolarDay()
    .getLunarDay()
    .getLunarMonth()
    .getLunarYear()
    .getSixtyCycle()
    .getEarthBranch()
    .getZodiac()
    .getName();

  // Day & Hour strictly from calcWall with 23:00 day boundary (no global static LunarHour.provider mutation!)
  let dayCycle = SolarTime.fromYmdHms(calcWall.year, calcWall.month, calcWall.day, 12, 0, 0)
    .getSolarDay()
    .getSixtyCycleDay()
    .getSixtyCycle();
  if (calcWall.hour >= 23) {
    dayCycle = dayCycle.next(1);
  }
  const hourBranchIdx = Math.floor(((calcWall.hour + 1) % 24) / 2);
  const hourStemIdx = ((dayCycle.getHeavenStem().getIndex() % 5) * 2 + hourBranchIdx) % 10;
  const hourCycle = SixtyCycle.fromName(
    HeavenStem.fromIndex(hourStemIdx).getName() + EarthBranch.fromIndex(hourBranchIdx).getName(),
  );
  const eightChar = new EightChar(bjEc.getYear(), bjEc.getMonth(), dayCycle, hourCycle);
  return {
    year: bjEc.getYear(),
    month: bjEc.getMonth(),
    day: dayCycle,
    hour: hourCycle,
    eightChar,
    lunarNewYearZodiac,
  };
}

export interface WindowScanResult {
  candidateYears: string[];
  candidateMonths: string[];
  candidateDays: string[];
  candidateHours: string[];
  yearStable: boolean;
  monthStable: boolean;
  dayStable: boolean;
  threePillarStable: boolean;
  representativeInstantUtc: number;
  segments: Array<{ startUtc: number; endUtc: number; ymd: string }>;
}

/** Exact second-level segmentation over [startUtc, endUtc) using hourly framing + binary search on boundaries. */
export function scanWindowPillars(
  startUtc: number,
  endUtc: number,
  timeZone: string,
  longitude?: number,
): WindowScanResult {
  const years = new Set<string>();
  const months = new Set<string>();
  const days = new Set<string>();
  const hours = new Set<string>();

  const evalAt = (utcMs: number) => {
    const wall = longitude !== undefined ? calcTrueSolarWall(utcMs, longitude).wall : formatInTz(utcMs, timeZone);
    const p = calcPillarsAtInstant(utcMs, wall);
    const y = p.year.getName();
    const m = p.month.getName();
    const d = p.day.getName();
    const h = p.hour.getName();
    return { y, m, d, h, ymd: `${y}-${m}-${d}` };
  };

  const segments: Array<{ startUtc: number; endUtc: number; ymd: string }> = [];
  let segStart = startUtc;
  let cur = evalAt(startUtc);
  const record = (r: ReturnType<typeof evalAt>) => {
    years.add(r.y);
    months.add(r.m);
    days.add(r.d);
    hours.add(r.h);
  };
  record(cur);

  for (let left = startUtc; left < endUtc; ) {
    const right = Math.min(endUtc, left + 3_600_000);
    const lastTs = right - 1000;
    const endEval = evalAt(lastTs);
    if (endEval.ymd === cur.ymd) {
      record(endEval);
      left = right;
      continue;
    }
    // Binary search exact second of YMD transition inside [left, right - 1000]
    let lo = Math.floor(Math.max(left, segStart) / 1000);
    let hi = Math.floor(lastTs / 1000);
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      const me = evalAt(mid * 1000);
      if (me.ymd === cur.ymd) lo = mid;
      else hi = mid;
    }
    const boundary = hi * 1000;
    segments.push({ startUtc: segStart, endUtc: boundary, ymd: cur.ymd });
    segStart = boundary;
    cur = evalAt(boundary);
    record(cur);
    left = boundary;
  }
  segments.push({ startUtc: segStart, endUtc, ymd: cur.ymd });

  return {
    candidateYears: [...years],
    candidateMonths: [...months],
    candidateDays: [...days],
    candidateHours: [...hours],
    yearStable: years.size === 1,
    monthStable: months.size === 1,
    dayStable: days.size === 1,
    threePillarStable: years.size === 1 && months.size === 1 && days.size === 1,
    representativeInstantUtc: Math.floor((startUtc + endUtc) / 2),
    segments,
  };
}
