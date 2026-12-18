/**
 * M0-1: Multi-City × Multi-Decade Unknown/Range Sellability Simulation
 *
 * Evaluates 10 global cities (including high-longitude-offset & half/45-min TZ cities)
 * across 7 decades (1955, 1975, 1986 China DST, 1995, 2005, 2015, 2025) = 25,570 day samples.
 * Uses exact second-level boundary detection (hourly framing + binary search on any transition).
 */
import { resolveLocalWindowUtc, scanWindowPillars } from './core-calc';

interface City {
  name: string;
  country: string;
  tz: string;
  lon: number;
  note: string;
}

const CITIES: City[] = [
  { name: 'New York', country: 'US', tz: 'America/New_York', lon: -74.006, note: 'US East + DST' },
  { name: 'Los Angeles', country: 'US', tz: 'America/Los_Angeles', lon: -118.2437, note: 'US West + DST' },
  { name: 'London', country: 'GB', tz: 'Europe/London', lon: -0.1276, note: 'Prime Meridian + BST' },
  { name: 'Madrid', country: 'ES', tz: 'Europe/Madrid', lon: -3.7038, note: 'High solar lag (UTC+1/+2 at 3.7°W, up to -2h15m)' },
  { name: 'Shanghai', country: 'CN', tz: 'Asia/Shanghai', lon: 121.4737, note: 'Near 120°E + 1986 China DST' },
  { name: 'Urumqi', country: 'CN', tz: 'Asia/Shanghai', lon: 87.6168, note: 'Extreme west in UTC+8 (~ -2h10m solar lag)' },
  { name: 'Jiamusi', country: 'CN', tz: 'Asia/Shanghai', lon: 130.3616, note: 'East offset in UTC+8 (~ +41m solar lead)' },
  { name: 'Mumbai', country: 'IN', tz: 'Asia/Kolkata', lon: 72.8777, note: 'Half-hour TZ (UTC+5:30, -38m lag)' },
  { name: 'Kathmandu', country: 'NP', tz: 'Asia/Kathmandu', lon: 85.324, note: '45-min TZ (UTC+5:45)' },
  { name: 'Sydney', country: 'AU', tz: 'Australia/Sydney', lon: 151.2093, note: 'Southern Hemisphere + DST' },
];

const YEARS = [1955, 1975, 1986, 1995, 2005, 2015, 2025];

const WINDOWS = [
  { id: 'unknown', label: 'Full Day (00-24)', sH: 0, eH: 24 },
  { id: 'morning', label: 'Morning (06-12)', sH: 6, eH: 12 },
  { id: 'afternoon', label: 'Afternoon (12-18)', sH: 12, eH: 18 },
  { id: 'evening', label: 'Evening (18-22)', sH: 18, eH: 22 },
  { id: 'daytime', label: 'Daytime (06-21)', sH: 6, eH: 21 },
  { id: 'late_night', label: 'Late Night (22-24)', sH: 22, eH: 24 },
];

interface Stat { total: number; dmOk: number; threeOk: number }

const overall: Record<string, Stat> = {};
const perCity: Record<string, Record<string, Stat>> = {};

for (const w of WINDOWS) overall[w.id] = { total: 0, dmOk: 0, threeOk: 0 };
for (const c of CITIES) {
  perCity[c.name] = {};
  for (const w of WINDOWS) perCity[c.name][w.id] = { total: 0, dmOk: 0, threeOk: 0 };
}

for (const city of CITIES) {
  for (const year of YEARS) {
    const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    const daysInYear = isLeap ? 366 : 365;
    for (let doy = 0; doy < daysInYear; doy++) {
      const dt = new Date(Date.UTC(year, 0, 1 + doy));
      const y = dt.getUTCFullYear(), m = dt.getUTCMonth() + 1, d = dt.getUTCDate();
      for (const w of WINDOWS) {
        const { startUtc, endUtc } = resolveLocalWindowUtc(y, m, d, w.sH, w.eH, city.tz);
        if (endUtc <= startUtc) continue;
        const res = scanWindowPillars(startUtc, endUtc, city.tz, city.lon);

        overall[w.id].total++;
        if (res.dayStable) overall[w.id].dmOk++;
        if (res.threePillarStable) overall[w.id].threeOk++;

        perCity[city.name][w.id].total++;
        if (res.dayStable) perCity[city.name][w.id].dmOk++;
        if (res.threePillarStable) perCity[city.name][w.id].threeOk++;
      }
    }
  }
}

console.log('=== M0-1 OVERALL (10 Cities × 7 Decades [1955,1975,1986,1995,2005,2015,2025]) ===');
for (const w of WINDOWS) {
  const s = overall[w.id];
  console.log(
    `${w.label.padEnd(20)} | N=${s.total} | DayMaster=${((100 * s.dmOk) / s.total).toFixed(2)}% (${s.dmOk}) | 3-Pillar=${((100 * s.threeOk) / s.total).toFixed(2)}% (${s.threeOk})`,
  );
}

console.log('\n=== PER-CITY 3-PILLAR STABILITY (%) ===');
const hdr = ['City'.padEnd(14), ...WINDOWS.map(w => w.id.padStart(11))].join(' | ');
console.log(hdr);
console.log('-'.repeat(hdr.length));
for (const city of CITIES) {
  const cells = WINDOWS.map(w => {
    const s = perCity[city.name][w.id];
    return `${((100 * s.threeOk) / s.total).toFixed(1)}%`.padStart(11);
  });
  console.log([city.name.padEnd(14), ...cells].join(' | '));
}

console.log('\n=== PER-CITY DAY-MASTER STABILITY (%) ===');
console.log(hdr);
console.log('-'.repeat(hdr.length));
for (const city of CITIES) {
  const cells = WINDOWS.map(w => {
    const s = perCity[city.name][w.id];
    return `${((100 * s.dmOk) / s.total).toFixed(1)}%`.padStart(11);
  });
  console.log([city.name.padEnd(14), ...cells].join(' | '));
}
