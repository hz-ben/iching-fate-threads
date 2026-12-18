import { getTodayFreeLlmCostMicros } from './store';

interface RateBucket {
  hourly: number[];
  daily: number[];
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const g = globalThis as unknown as { __ichingRateMap?: Map<string, RateBucket> };
function rateMap(): Map<string, RateBucket> {
  if (!g.__ichingRateMap) g.__ichingRateMap = new Map();
  return g.__ichingRateMap;
}

export function __resetRateLimiterForTests(): void {
  g.__ichingRateMap = new Map();
}

export function getClientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return req.headers.get('x-real-ip')?.trim() || '127.0.0.1';
}

export function checkIpRateLimit(
  ip: string,
  limits: { perHour: number; perDay: number } = { perHour: 10, perDay: 30 },
): { allowed: true } | { allowed: false; retryAfterSec: number; reason: string } {
  const now = Date.now();
  const map = rateMap();
  const bucket = map.get(ip) ?? { hourly: [], daily: [] };

  bucket.hourly = bucket.hourly.filter((t) => now - t < HOUR_MS);
  bucket.daily = bucket.daily.filter((t) => now - t < DAY_MS);

  if (bucket.hourly.length >= limits.perHour) {
    const oldest = bucket.hourly[0];
    const retryAfterSec = Math.max(1, Math.ceil((HOUR_MS - (now - oldest)) / 1000));
    map.set(ip, bucket);
    return { allowed: false, retryAfterSec, reason: 'Hourly anonymous generation limit reached.' };
  }
  if (bucket.daily.length >= limits.perDay) {
    const oldest = bucket.daily[0];
    const retryAfterSec = Math.max(1, Math.ceil((DAY_MS - (now - oldest)) / 1000));
    map.set(ip, bucket);
    return { allowed: false, retryAfterSec, reason: 'Daily anonymous generation limit reached.' };
  }

  bucket.hourly.push(now);
  bucket.daily.push(now);
  map.set(ip, bucket);
  return { allowed: true };
}

export async function isFreeLlmBudgetExceeded(): Promise<{
  exceeded: boolean;
  usedUsd: number;
  budgetUsd: number;
}> {
  const budgetUsd = Number(process.env.FREE_LLM_DAILY_BUDGET_USD ?? 20);
  const usedMicros = await getTodayFreeLlmCostMicros();
  const usedUsd = usedMicros / 1_000_000;
  return {
    exceeded: Number.isFinite(budgetUsd) && usedUsd >= budgetUsd,
    usedUsd,
    budgetUsd,
  };
}
