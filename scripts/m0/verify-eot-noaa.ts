/**
 * M0-2: Independent Equation of Time (EoT) Verification
 *
 * Compares astronomy-engine@2.1.19 EoT against the official NOAA Solar Calculator
 * orbital equations (https://gml.noaa.gov/grad/solcalc/solareqns.PDF & calcdetails.html)
 * across 1950–2030 (81 years × 12 monthly dates = 972 instants).
 */
import { calcEquationOfTimeMinutes } from './core-calc';

/** Official NOAA Solar Calculator spreadsheet formula (Meeus low-precision solar orbital elements).
 *  Reference: https://gml.noaa.gov/grad/solcalc/calcdetails.html
 */
function noaaEquationOfTimeMinutes(utcDate: Date): number {
  const deg2rad = (d: number) => (d * Math.PI) / 180;
  const rad2deg = (r: number) => (r * 180) / Math.PI;
  const jd = utcDate.getTime() / 86_400_000 + 2440587.5;
  const T = (jd - 2451545.0) / 36525.0;
  const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const omega = 125.04 - 1934.136 * T;
  const eps = eps0 + 0.00256 * Math.cos(deg2rad(omega));
  const y = Math.tan(deg2rad(eps / 2)) ** 2;

  const sin2L0 = Math.sin(2 * deg2rad(L0));
  const sinM = Math.sin(deg2rad(M));
  const cos2L0 = Math.cos(2 * deg2rad(L0));
  const sin4L0 = Math.sin(4 * deg2rad(L0));
  const sin2M = Math.sin(2 * deg2rad(M));

  const eotRad =
    y * sin2L0 -
    2 * e * sinM +
    4 * e * y * sinM * cos2L0 -
    0.5 * y * y * sin4L0 -
    1.25 * e * e * sin2M;
  return 4 * rad2deg(eotRad);
}

let count = 0;
let sumAbsSec = 0;
let maxAbsSec = 0;
let maxCase = '';
const perDecade: Record<string, { n: number; maxSec: number; sumSec: number }> = {};

for (let year = 1950; year <= 2030; year++) {
  const decade = `${Math.floor(year / 10) * 10}s`;
  if (!perDecade[decade]) perDecade[decade] = { n: 0, maxSec: 0, sumSec: 0 };
  for (let month = 1; month <= 12; month++) {
    const dt = new Date(Date.UTC(year, month - 1, 15, 12, 0, 0));
    const ae = calcEquationOfTimeMinutes(dt);
    const noaa = noaaEquationOfTimeMinutes(dt);
    const diffSec = Math.abs(ae - noaa) * 60;
    count++;
    sumAbsSec += diffSec;
    if (diffSec > maxAbsSec) {
      maxAbsSec = diffSec;
      maxCase = `${dt.toISOString().slice(0, 10)} (ae=${ae.toFixed(4)}m, noaa=${noaa.toFixed(4)}m, diff=${diffSec.toFixed(2)}s)`;
    }
    perDecade[decade].n++;
    perDecade[decade].sumSec += diffSec;
    if (diffSec > perDecade[decade].maxSec) perDecade[decade].maxSec = diffSec;
  }
}

console.log(`=== M0-2: astronomy-engine@2.1.19 vs NOAA Solar Calculator (1950–2030, N=${count}) ===`);
console.log(`Mean |diff|: ${(sumAbsSec / count).toFixed(3)} seconds`);
console.log(`Max  |diff|: ${maxAbsSec.toFixed(3)} seconds at ${maxCase}`);
console.log('\nPer-decade breakdown:');
for (const [dec, st] of Object.entries(perDecade)) {
  console.log(`  ${dec}: N=${st.n} | mean=${(st.sumSec / st.n).toFixed(3)}s | max=${st.maxSec.toFixed(3)}s`);
}

console.log('\nKey reference points:');
for (const iso of [
  '2000-01-15T16:05:00Z',
  '2000-01-15T17:00:00Z',
  '2025-01-15T06:15:00Z',
  '2025-02-04T05:05:00Z',
  '1986-07-15T03:00:00Z',
]) {
  const dt = new Date(iso);
  const ae = calcEquationOfTimeMinutes(dt);
  const noaa = noaaEquationOfTimeMinutes(dt);
  console.log(`  ${iso}: ae=${ae.toFixed(4)}m | noaa=${noaa.toFixed(4)}m | diff=${(Math.abs(ae - noaa) * 60).toFixed(2)}s`);
}
