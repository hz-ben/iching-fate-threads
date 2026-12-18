import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CityRecord } from '../types';

const __dirname = dirname(fileURLToPath(import.meta.url));

function resolveCitiesDataPath(): string {
  const candidates = [
    resolve(__dirname, '../../data/cities15000.tsv'),
    resolve(process.cwd(), '../../packages/iching-core/data/cities15000.tsv'),
    resolve(process.cwd(), 'packages/iching-core/data/cities15000.tsv'),
  ];
  for (const p of candidates) {
    if (existsSync(/*turbopackIgnore: true*/ p)) return p;
  }
  throw new Error(`Unable to locate cities15000.tsv. Checked: ${candidates.join(', ')}`);
}

let cachedCities: CityRecord[] | null = null;
let cachedById: Map<number, CityRecord> | null = null;

function formatDisplayName(name: string, admin1Name: string, countryCode: string): string {
  if (admin1Name && admin1Name.toLowerCase() !== name.toLowerCase()) {
    return `${name}, ${admin1Name}, ${countryCode}`;
  }
  return `${name}, ${countryCode}`;
}

function loadCities(): { list: CityRecord[]; byId: Map<number, CityRecord> } {
  if (cachedCities && cachedById) {
    return { list: cachedCities, byId: cachedById };
  }
  const raw = readFileSync(/*turbopackIgnore: true*/ resolveCitiesDataPath(), 'utf8');
  const lines = raw.split('\n');
  const list: CityRecord[] = [];
  const byId = new Map<number, CityRecord>();

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const cols = line.split('\t');
    if (cols.length < 10) continue;
    const geonameId = Number(cols[0]);
    const name = cols[1];
    const asciiName = cols[2];
    const admin1Code = cols[3];
    const admin1Name = cols[4];
    const countryCode = cols[5];
    const lat = Number(cols[6]);
    const lon = Number(cols[7]);
    const population = Number(cols[8]);
    const ianaTimeZone = cols[9];
    const rec: CityRecord = {
      geonameId,
      name,
      asciiName,
      admin1Code,
      admin1Name,
      countryCode,
      lat,
      lon,
      population,
      ianaTimeZone,
      displayName: formatDisplayName(name, admin1Name, countryCode),
      recommendedUncertaintyMinutes: population >= 5_000_000 ? 2 : 1,
    };
    list.push(rec);
    byId.set(geonameId, rec);
  }
  cachedCities = list;
  cachedById = byId;
  return { list, byId };
}

export function getCityById(geonameId: number): CityRecord | undefined {
  return loadCities().byId.get(geonameId);
}

export function getCityCount(): number {
  return loadCities().list.length;
}

export function searchCities(
  query: string,
  opts?: { countryCode?: string; limit?: number },
): CityRecord[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const limit = opts?.limit ?? 10;
  const countryFilter = opts?.countryCode?.trim().toUpperCase();

  // Support comma-separated queries like "Springfield, Illinois" or "Springfield, IL"
  const parts = q.split(',').map((s) => s.trim()).filter(Boolean);
  const cityTerm = parts[0];
  const qualifier = parts[1];

  const { list } = loadCities();
  const scored: Array<{ score: number; rec: CityRecord }> = [];

  for (const rec of list) {
    if (countryFilter && rec.countryCode !== countryFilter) continue;
    const nameL = rec.name.toLowerCase();
    const asciiL = rec.asciiName.toLowerCase();

    let matchScore = 0;
    if (nameL === cityTerm || asciiL === cityTerm) matchScore = 100;
    else if (nameL.startsWith(cityTerm) || asciiL.startsWith(cityTerm)) matchScore = 60;
    else if (nameL.includes(cityTerm) || asciiL.includes(cityTerm)) matchScore = 20;
    else continue;

    if (qualifier) {
      const adminL = rec.admin1Name.toLowerCase();
      const adminCodeL = rec.admin1Code.toLowerCase();
      const countryL = rec.countryCode.toLowerCase();
      if (
        adminL.startsWith(qualifier) ||
        adminCodeL === qualifier ||
        countryL === qualifier
      ) {
        matchScore += 50;
      } else {
        continue;
      }
    }

    scored.push({ score: matchScore, rec });
  }

  scored.sort((a, b) => b.score - a.score || b.rec.population - a.rec.population);
  return scored.slice(0, limit).map((s) => s.rec);
}
