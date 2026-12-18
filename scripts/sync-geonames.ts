/**
 * Downloads GeoNames cities15000.zip & admin1CodesASCII.txt into a temp directory,
 * joins admin1 names (e.g., Illinois / Massachusetts / California), and outputs
 * a compact, deterministic TSV sorted by population descending to:
 *   packages/iching-core/data/cities15000.tsv
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_TSV = resolve(__dirname, '../packages/iching-core/data/cities15000.tsv');
const OUT_ATTR = resolve(__dirname, '../packages/iching-core/data/ATTRIBUTION.md');

const tmp = mkdtempSync(join(tmpdir(), 'geonames-sync-'));
try {
  const zipPath = join(tmp, 'cities15000.zip');
  const adminPath = join(tmp, 'admin1CodesASCII.txt');

  console.log('Downloading GeoNames cities15000.zip & admin1CodesASCII.txt...');
  execFileSync('curl', ['-fsSL', 'https://download.geonames.org/export/dump/cities15000.zip', '-o', zipPath], { stdio: 'inherit' });
  execFileSync('curl', ['-fsSL', 'https://download.geonames.org/export/dump/admin1CodesASCII.txt', '-o', adminPath], { stdio: 'inherit' });
  execFileSync('unzip', ['-o', '-q', zipPath, 'cities15000.txt', '-d', tmp]);

  const adminMap = new Map<string, string>();
  for (const line of readFileSync(adminPath, 'utf8').split('\n')) {
    if (!line) continue;
    const [code, , asciiName] = line.split('\t');
    if (code && asciiName) adminMap.set(code, asciiName.trim());
  }

  interface Row {
    geonameId: number;
    name: string;
    asciiName: string;
    admin1Code: string;
    admin1Name: string;
    countryCode: string;
    lat: number;
    lon: number;
    population: number;
    ianaTimeZone: string;
  }

  const rows: Row[] = [];
  const raw = readFileSync(join(tmp, 'cities15000.txt'), 'utf8');
  for (const line of raw.split('\n')) {
    if (!line) continue;
    const cols = line.split('\t');
    if (cols.length < 18) continue;
    const geonameId = Number(cols[0]);
    const name = cols[1].trim();
    const asciiName = cols[2].trim();
    const lat = Number(cols[4]);
    const lon = Number(cols[5]);
    const countryCode = cols[8].trim();
    const admin1Code = cols[10].trim();
    const population = Number(cols[14]) || 0;
    const ianaTimeZone = cols[17].trim();
    if (!Number.isFinite(geonameId) || !ianaTimeZone || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const admin1Name = adminMap.get(`${countryCode}.${admin1Code}`) ?? '';
    rows.push({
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
    });
  }

  rows.sort((a, b) => b.population - a.population || a.geonameId - b.geonameId);
  mkdirSync(dirname(OUT_TSV), { recursive: true });
  const header = 'geonameId\tname\tasciiName\tadmin1Code\tadmin1Name\tcountryCode\tlat\tlon\tpopulation\tianaTimeZone';
  const body = rows.map(
    (r) =>
      `${r.geonameId}\t${r.name}\t${r.asciiName}\t${r.admin1Code}\t${r.admin1Name}\t${r.countryCode}\t${r.lat}\t${r.lon}\t${r.population}\t${r.ianaTimeZone}`,
  );
  writeFileSync(OUT_TSV, [header, ...body].join('\n') + '\n', 'utf8');

  const today = new Date().toISOString().slice(0, 10);
  writeFileSync(
    OUT_ATTR,
    `# GeoNames Data Attribution\n\n- **Source**: [GeoNames](https://www.geonames.org/) (\`cities15000.zip\` & \`admin1CodesASCII.txt\`)\n- **License**: Creative Commons Attribution 4.0 License (CC-BY-4.0)\n- **Export Date**: ${today}\n- **Records**: ${rows.length} cities (population >= 15,000 or regional capitals, sorted by population descending)\n`,
    'utf8',
  );
  console.log(`Wrote ${rows.length} cities to ${OUT_TSV}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
