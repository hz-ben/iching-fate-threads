export const RULESET_VERSION = 'bazi-v1.0.0-tst-zi23';
export const ICHING_RULESET_VERSION = 'iching-v1.0.0-zhuxi';

export const LIB_VERSIONS = {
  tyme4ts: '1.5.6',
  astronomyEngine: '2.1.19',
  ichingKit: '0.1.0',
} as const;

export const SUPPORTED_YEAR_MIN = 1900;
export const SUPPORTED_YEAR_MAX = 2100;

/**
 * Sovereign countries/territories spanning multiple civil timezones (excluding uninhabited/overseas edge cases
 * where mainland is single TZ, while including major multi-zone consumer markets).
 * In `region_or_tz_only` mode without a city, callers must explicitly supply a specific IANA timezone.
 */
export const MULTI_TZ_COUNTRIES = new Set<string>([
  'US', // United States
  'CA', // Canada
  'AU', // Australia
  'RU', // Russia
  'BR', // Brazil
  'MX', // Mexico
  'ID', // Indonesia
  'KZ', // Kazakhstan
  'MN', // Mongolia
  'ES', // Spain (Mainland vs Canary Islands)
  'PT', // Portugal (Mainland vs Azores)
  'CL', // Chile
  'AR', // Argentina
  'EC', // Ecuador
  'CD', // DR Congo
  'FM', // Micronesia
  'KI', // Kiribati
  'PG', // Papua New Guinea
  'NZ', // New Zealand (Mainland vs Chatham)
  'GL', // Greenland
]);
