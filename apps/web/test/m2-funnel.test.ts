import { buildInterpretationEvidence, calculateBaziChart } from '@iching/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { GET as getChartRoute } from '../src/app/api/bazi/charts/[id]/route';
import { POST as postProfileRoute } from '../src/app/api/bazi/profile/route';
import { GET as getCitiesRoute } from '../src/app/api/cities/route';
import { GET as getShareCardRoute } from '../src/app/api/share-card/[chartId]/route';
import {
  buildDeterministicFreeProfile,
  validateFreeProfileOutput,
} from '../src/lib/free-profile-gen';
import { __resetRateLimiterForTests, checkIpRateLimit, isFreeLlmBudgetExceeded } from '../src/lib/guardrails';
import {
  __getMemoryAnalyticsForTests,
  __resetMemoryStoreForTests,
  recordLlmCall,
} from '../src/lib/store';

function extractCookie(res: Response): string {
  const sc = res.headers.get('set-cookie');
  if (!sc) return '';
  return sc.split(';')[0];
}

describe('M2 Path A Funnel, Guardrails, Caching & Privacy', () => {
  beforeEach(() => {
    __resetMemoryStoreForTests();
    __resetRateLimiterForTests();
    delete process.env.AI_GATEWAY_API_KEY;
    delete process.env.FREE_LLM_DAILY_BUDGET_USD;
  });

  it('Validator rejects unverified strength/favorable-element claims and Hour-Pillar claims in 3-pillar mode', () => {
    const london = calculateBaziChart({
      date: { year: 1988, month: 11, day: 15 },
      time: { kind: 'range', preset: 'afternoon', startHour: 12, endHour: 18 },
      location: {
        displayName: 'London, GB',
        countryCode: 'GB',
        ianaTimeZone: 'Europe/London',
        longitude: -0.1276,
        precision: 'city_center',
      },
    });
    const ev3 = buildInterpretationEvidence(london);
    const valid = buildDeterministicFreeProfile(london, ev3);
    expect(validateFreeProfileOutput(valid, ev3)).toEqual({ valid: true });

    const invalidStrength = { ...valid, coreStrength: 'Your chart has a favorable element of Fire and missing luck.' };
    const r1 = validateFreeProfileOutput(invalidStrength, ev3);
    expect(r1.valid).toBe(false);

    const invalidHour = { ...valid, everydayTension: 'Your Hour Pillar suggests late-life restlessness.' };
    const r2 = validateFreeProfileOutput(invalidHour, ev3);
    expect(r2.valid).toBe(false);
    if (!r2.valid) {
      expect(r2.violations.some((v) => v.includes('Hour Pillar'))).toBe(true);
    }
  });

  it('Enforces IP hourly/daily rate limits and daily free LLM budget circuit breaker', async () => {
    for (let i = 0; i < 10; i++) {
      expect(checkIpRateLimit('1.2.3.4').allowed).toBe(true);
    }
    const blocked = checkIpRateLimit('1.2.3.4');
    expect(blocked.allowed).toBe(false);

    process.env.FREE_LLM_DAILY_BUDGET_USD = '0.05';
    expect((await isFreeLlmBudgetExceeded()).exceeded).toBe(false);
    await recordLlmCall({
      refType: 'free',
      refId: 'test',
      section: 'free_profile',
      model: 'test',
      promptTokens: 100,
      completionTokens: 100,
      costMicros: 50_000,
      status: 'ok',
    });
    expect((await isFreeLlmBudgetExceeded()).exceeded).toBe(true);
  });

  it('Cities API disambiguates Springfield and enriches birth chart calculation', async () => {
    const cityRes = await getCitiesRoute(new Request('http://localhost/api/cities?q=Springfield,%20Illinois'));
    expect(cityRes.status).toBe(200);
    const { cities } = await cityRes.json();
    expect(cities[0].admin1Name).toBe('Illinois');
    expect(cities[0].ianaTimeZone).toBe('America/Chicago');
  });

  it('End-to-end Path A: Maya 4-pillar, DST 422 prompt, Blocked analytics, AC-20 isolation & PII-free share card', async () => {
    // 1. Maya exact 4-pillar
    const rMaya = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.1' },
        body: JSON.stringify({
          birthInput: {
            date: { year: 1992, month: 5, day: 14 },
            time: { kind: 'exact', hour: 9, minute: 30 },
            location: {
              displayName: 'New York, US',
              countryCode: 'US',
              ianaTimeZone: 'America/New_York',
              longitude: -74.006,
              precision: 'city_center',
            },
          },
          attribution: { utmSource: 'reddit', utmMedium: 'organic' },
        }),
      }),
    );
    expect(rMaya.status).toBe(200);
    const cookieA = extractCookie(rMaya);
    expect(cookieA).toContain('iching_vid=');
    const mayaData = await rMaya.json();
    expect(mayaData.sellability).toBe('FULL_REPORT_ELIGIBLE');
    expect(mayaData.cacheHit).toBe(false);
    expect(mayaData.freeProfile.profileContent.headline).toContain('Geng');

    // 2. Visitor A can fetch chart & PII-free share card SVG; Visitor B (no/other cookie) is rejected (404)
    const getOwned = await getChartRoute(
      new Request(`http://localhost/api/bazi/charts/${mayaData.chartId}`, { headers: { cookie: cookieA } }),
      { params: Promise.resolve({ id: mayaData.chartId }) },
    );
    expect(getOwned.status).toBe(200);

    const getForeign = await getChartRoute(
      new Request(`http://localhost/api/bazi/charts/${mayaData.chartId}`),
      { params: Promise.resolve({ id: mayaData.chartId }) },
    );
    expect(getForeign.status).toBe(404);

    const svgRes = await getShareCardRoute(
      new Request(`http://localhost/api/share-card/${mayaData.chartId}`, { headers: { cookie: cookieA } }),
      { params: Promise.resolve({ chartId: mayaData.chartId }) },
    );
    expect(svgRes.status).toBe(200);
    expect(svgRes.headers.get('content-type')).toContain('image/svg+xml');
    const svgText = await svgRes.text();
    expect(svgText).toContain('Geng');
    expect(svgText).not.toContain('1992');
    expect(svgText).not.toContain('09:30');
    expect(svgText).not.toContain('New York');

    // 3. AC-20: Another visitor with different minute (09:35) landing on identical 4 pillars hits free_profiles cache
    //    while storing an isolated bazi_charts row with distinct chartId
    const rOther = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.2' },
        body: JSON.stringify({
          birthInput: {
            date: { year: 1992, month: 5, day: 14 },
            time: { kind: 'exact', hour: 9, minute: 35 },
            location: {
              displayName: 'New York, US',
              countryCode: 'US',
              ianaTimeZone: 'America/New_York',
              longitude: -74.006,
              precision: 'city_center',
            },
          },
        }),
      }),
    );
    expect(rOther.status).toBe(200);
    const otherData = await rOther.json();
    expect(otherData.chartId).not.toBe(mayaData.chartId);
    expect(otherData.cacheHit).toBe(true);
    expect(otherData.freeProfile.id).toBe(mayaData.freeProfile.id);

    // 4. NY DST fall-back ambiguous returns 422 DST_AMBIGUOUS_TIME
    const rDst = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.3' },
        body: JSON.stringify({
          birthInput: {
            date: { year: 2025, month: 11, day: 2 },
            time: { kind: 'exact', hour: 1, minute: 30 },
            location: {
              displayName: 'New York, US',
              countryCode: 'US',
              ianaTimeZone: 'America/New_York',
              longitude: -74.006,
              precision: 'city_center',
            },
          },
        }),
      }),
    );
    expect(rDst.status).toBe(422);
    const dstErr = await rDst.json();
    expect(dstErr.code).toBe('DST_AMBIGUOUS_TIME');
    expect(dstErr.details.candidates).toHaveLength(2);

    // 5. Blocked Shanghai LiChun Day Unknown logs `checkout_blocked_insufficient_data`
    const rBlocked = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.4' },
        body: JSON.stringify({
          birthInput: {
            date: { year: 2025, month: 2, day: 3 },
            time: { kind: 'unknown' },
            location: {
              displayName: 'Shanghai, CN',
              countryCode: 'CN',
              ianaTimeZone: 'Asia/Shanghai',
              longitude: 121.4737,
              precision: 'city_center',
            },
          },
        }),
      }),
    );
    expect(rBlocked.status).toBe(200);
    const blockedData = await rBlocked.json();
    expect(blockedData.sellability).toBe('PREVIEW_ONLY_BLOCKED');

    const events = __getMemoryAnalyticsForTests().map((e) => e.eventName);
    expect(events).toContain('bazi_profile_generated');
    expect(events).toContain('checkout_blocked_insufficient_data');
  });
});
