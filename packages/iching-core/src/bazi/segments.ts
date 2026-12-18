import { formatInTz } from '../time/iana';
import { calcTrueSolarWall } from '../time/true-solar';
import { calcPillarsAtInstant } from './pillars';

export interface WindowSegment {
  startUtc: number;
  endUtc: number;
  ymd: string;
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
  segments: WindowSegment[];
}

/**
 * Exact second-level segmentation over `[startUtc, endUtc)` using 30-min framing
 * and binary search on any Year/Month/Day transition (plus collecting all candidate Hour pillars).
 */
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

  const segments: WindowSegment[] = [];
  let segStart = startUtc;
  let cur = evalAt(startUtc);
  const record = (r: ReturnType<typeof evalAt>) => {
    years.add(r.y);
    months.add(r.m);
    days.add(r.d);
    hours.add(r.h);
  };
  record(cur);

  // Use 30-minute step framing so every 2-hour Chinese shichen is visited multiple times
  const frameMs = 1_800_000;
  for (let left = startUtc; left < endUtc; ) {
    const right = Math.min(endUtc, left + frameMs);
    const lastTs = right - 1000;
    const endEval = evalAt(lastTs);
    if (endEval.ymd === cur.ymd) {
      record(endEval);
      left = right;
      continue;
    }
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
