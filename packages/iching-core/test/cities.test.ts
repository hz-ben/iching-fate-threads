import { describe, expect, it } from 'vitest';
import { getCityById, getCityCount, searchCities } from '../src/index';

describe('M1 Offline GeoNames cities15000 Search & Disambiguation', () => {
  it('loads full GeoNames cities15000 dataset (>30,000 cities)', () => {
    expect(getCityCount()).toBeGreaterThan(30_000);
  });

  it('finds major global cities and populates lookup by geonameId', () => {
    const ny = searchCities('New York', { countryCode: 'US', limit: 3 });
    expect(ny.length).toBeGreaterThan(0);
    expect(ny[0].ianaTimeZone).toBe('America/New_York');
    expect(ny[0].recommendedUncertaintyMinutes).toBe(2);

    const ktm = searchCities('Kathmandu');
    expect(ktm[0].ianaTimeZone).toBe('Asia/Kathmandu');
    expect(ktm[0].recommendedUncertaintyMinutes).toBe(1);

    const byId = getCityById(ktm[0].geonameId);
    expect(byId?.name).toBe('Kathmandu');
  });

  it('disambiguates homonymous cities like Springfield by state/admin1', () => {
    const allSpringfields = searchCities('Springfield', { countryCode: 'US', limit: 10 });
    expect(allSpringfields.length).toBeGreaterThanOrEqual(3);

    const il = searchCities('Springfield, Illinois');
    expect(il[0].admin1Name).toBe('Illinois');
    expect(il[0].ianaTimeZone).toBe('America/Chicago');

    const ma = searchCities('Springfield, Massachusetts');
    expect(ma[0].admin1Name).toBe('Massachusetts');
    expect(ma[0].ianaTimeZone).toBe('America/New_York');
  });

  it('returns empty array for blank or unmatched queries', () => {
    expect(searchCities('   ')).toEqual([]);
    expect(searchCities('ZzzNonExistentCity12345')).toEqual([]);
  });
});
