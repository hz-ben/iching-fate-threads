import * as Astronomy from 'astronomy-engine';
import type { WallParts } from '../types';

/** Equation of Time (minutes) via astronomy-engine (aligned with Brhiza/mingyu/true-solar.ts). */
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

export function tstMsToWall(tstMs: number): WallParts {
  const d = new Date(tstMs);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
  };
}

export function calcTrueSolarWall(utcMs: number, longitude: number): { wall: WallParts; eotMin: number; tstMs: number } {
  const eotMin = calcEquationOfTimeMinutes(new Date(utcMs));
  const tstMs = utcMs + (longitude * 4 + eotMin) * 60_000;
  return {
    eotMin,
    tstMs,
    wall: tstMsToWall(tstMs),
  };
}

/** Shifts a True Solar timestamp by `deltaMinutes` (used exclusively for coordinate uncertainty evaluation while holding UTC constant). */
export function shiftTstMsToWall(tstMs: number, deltaMinutes: number): WallParts {
  return tstMsToWall(tstMs + deltaMinutes * 60_000);
}
