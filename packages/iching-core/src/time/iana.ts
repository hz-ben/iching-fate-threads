import { SUPPORTED_YEAR_MAX, SUPPORTED_YEAR_MIN } from '../constants';
import { BaziDomainError, type WallParts } from '../types';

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

export function validateSolarDate(year: number, month: number, day: number): void {
  if (!Number.isInteger(year) || year < SUPPORTED_YEAR_MIN || year > SUPPORTED_YEAR_MAX) {
    throw new BaziDomainError(
      'OUT_OF_SUPPORTED_YEAR_RANGE',
      `Supported birth years are ${SUPPORTED_YEAR_MIN}–${SUPPORTED_YEAR_MAX}; got ${year}.`,
      { year },
    );
  }
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(day) || day < 1 || day > daysInMonth) {
    throw new BaziDomainError(
      'INVALID_SOLAR_DATE',
      `Gregorian date ${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')} does not exist.`,
      { year, month, day, daysInMonth },
    );
  }
}

export function validateIanaTimeZone(timeZone: string): void {
  if (!timeZone || !timeZone.trim()) {
    throw new BaziDomainError('INVALID_IANA_TIMEZONE', 'IANA time zone identifier is empty.');
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
  } catch {
    throw new BaziDomainError('INVALID_IANA_TIMEZONE', `Invalid IANA time zone identifier: ${timeZone}`, { timeZone });
  }
}

export function formatInTz(utcMs: number, timeZone: string): WallParts {
  const parts = getDtf(timeZone).formatToParts(new Date(utcMs));
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;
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

export function formatWallString(w: WallParts): string {
  return `${w.year}-${String(w.month).padStart(2, '0')}-${String(w.day).padStart(2, '0')} ${String(w.hour).padStart(2, '0')}:${String(w.minute).padStart(2, '0')}:${String(w.second).padStart(2, '0')}`;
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

/**
 * Resolves a local civil half-open interval `[startHour:00, endHour:00)` in UTC.
 * Supports `endHour === 24` (midnight of the next civil day) and DST spring-forward / fall-back days.
 */
export function resolveLocalWindowUtc(
  y: number,
  m: number,
  d: number,
  startHour: number,
  endHour: number,
  timeZone: string,
): { startUtc: number; endUtc: number } {
  if (startHour < 0 || startHour > 23 || endHour <= startHour || endHour > 24) {
    throw new BaziDomainError(
      'INVALID_RANGE_WINDOW',
      `Invalid civil time range [${startHour}, ${endHour}). Expected 0 <= startHour < endHour <= 24.`,
      { startHour, endHour },
    );
  }
  const resolveEdge = (ey: number, em: number, ed: number, eh: number, pick: 'earlier' | 'later') => {
    const r = resolveWallTime({ year: ey, month: em, day: ed, hour: eh, minute: 0, second: 0 }, timeZone);
    if (r.kind === 'unique') return r.utcMs;
    if (r.kind === 'ambiguous') {
      return pick === 'earlier' ? r.candidates[0].utcMs : r.candidates[r.candidates.length - 1].utcMs;
    }
    const naive = Date.UTC(ey, em - 1, ed, eh, 0, 0);
    const est = formatInTz(naive, timeZone);
    const estOff = Date.UTC(est.year, est.month - 1, est.day, est.hour, est.minute, est.second) - naive;
    let t = naive - estOff - 3_600_000;
    const targetKey = ey * 1_000_000 + em * 10_000 + ed * 100 + eh;
    while (true) {
      const cur = formatInTz(t, timeZone);
      const curKey = cur.year * 1_000_000 + cur.month * 10_000 + cur.day * 100 + cur.hour;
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
