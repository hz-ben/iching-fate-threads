import {
  BaziDomainError,
  BirthInputSchema,
  buildInterpretationEvidence,
  calculateBaziChart,
  getCityById,
} from '@iching/core';
import { NextResponse } from 'next/server';
import { z, ZodError } from 'zod';
import { FREE_PROMPT_VERSION, generateOrFallbackFreeProfile } from '@/lib/free-profile-gen';
import { getFreePromptVersion, getLocaleFromRequest } from '@/lib/i18n';
import { checkIpRateLimit, getClientIp } from '@/lib/guardrails';
import {
  getCachedFreeProfile,
  insertBaziChart,
  recordAnalyticsEvent,
  upsertFreeProfile,
} from '@/lib/store';
import { resolveActorFromRequest } from '@/lib/access/actor';
import {
  createVisitorToken,
  extractVisitorTokenFromHeader,
  hashVisitorToken,
  visitorCookieHeaderValue,
} from '@/lib/visitor';

export const runtime = 'nodejs';

const RequestBodySchema = z.object({
  birthInput: BirthInputSchema,
  locale: z.enum(['en', 'zh']).optional(),
  attribution: z
    .object({
      utmSource: z.string().max(100).optional(),
      utmMedium: z.string().max(100).optional(),
      utmCampaign: z.string().max(100).optional(),
      referrer: z.string().max(300).optional(),
    })
    .optional(),
});

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const rl = checkIpRateLimit(ip);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: rl.reason, code: 'RATE_LIMITED' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
    );
  }

  let body: z.infer<typeof RequestBodySchema>;
  try {
    body = RequestBodySchema.parse(await req.json());
  } catch (err) {
    const reqLocale = getLocaleFromRequest(req);
    if (err instanceof ZodError) {
      return NextResponse.json(
        {
          error: reqLocale === 'zh' ? '出生资料格式无效，请检查日期、时间或城市。' : 'Invalid birth input format.',
          code: 'VALIDATION_ERROR',
          issues: err.issues,
        },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: reqLocale === 'zh' ? '请求体 JSON 格式错误。' : 'Malformed JSON body.', code: 'BAD_REQUEST' },
      { status: 400 },
    );
  }

  const locale = getLocaleFromRequest(req, body.locale);
  const promptVersion = getFreePromptVersion(locale);

  // Enrich from offline GeoNames record if cityId is supplied
  const rawLoc = { ...body.birthInput.location };
  if (rawLoc.cityId !== undefined) {
    const city = getCityById(rawLoc.cityId);
    if (city) {
      rawLoc.displayName = city.displayName;
      rawLoc.countryCode = city.countryCode;
      rawLoc.ianaTimeZone = city.ianaTimeZone;
      rawLoc.latitude = city.lat;
      rawLoc.longitude = city.lon;
      rawLoc.precision = 'city_center';
      if (rawLoc.uncertaintyMinutes === undefined) {
        rawLoc.uncertaintyMinutes = city.recommendedUncertaintyMinutes;
      }
    }
  }
  const normalizedInput = { ...body.birthInput, location: rawLoc };

  let chart;
  try {
    chart = calculateBaziChart(normalizedInput);
  } catch (err) {
    if (err instanceof BaziDomainError) {
      return NextResponse.json(
        { error: err.message, code: err.code, details: err.details ?? {} },
        { status: 422 },
      );
    }
    throw err;
  }

  const evidence = buildInterpretationEvidence(chart);

  const actor = await resolveActorFromRequest(req);
  const existingToken = extractVisitorTokenFromHeader(req);
  const visitorToken = existingToken ?? createVisitorToken();
  const visitorTokenHash = hashVisitorToken(visitorToken);

  const storedChart = await insertBaziChart({
    userId: actor.userId,
    visitorTokenHash,
    inputSnapshot: normalizedInput,
    chart,
    evidence,
  });

  const headers: Record<string, string> = {};
  if (!existingToken) {
    headers['Set-Cookie'] = visitorCookieHeaderValue(visitorToken);
  }

  const attr = body.attribution ?? {};

  if (chart.sellability === 'PREVIEW_ONLY_BLOCKED') {
    await recordAnalyticsEvent({
      eventName: 'checkout_blocked_insufficient_data',
      visitorAnonId: visitorTokenHash.slice(0, 16),
      chartId: storedChart.id,
      properties: {
        inputMode: chart.basis.inputMode,
        countryCode: normalizedInput.location.countryCode,
        ...attr,
      },
    });
    return NextResponse.json(
      {
        chartId: storedChart.id,
        sellability: chart.sellability,
        chart,
        freeProfile: null,
        cacheHit: false,
      },
      { status: 200, headers },
    );
  }

  // Lookup or generate cached Free Profile by (chartFingerprint, promptVersion)
  let freeProfile = await getCachedFreeProfile(chart.chartFingerprint, promptVersion);
  let cacheHit = true;
  if (!freeProfile) {
    cacheHit = false;
    const gen = await generateOrFallbackFreeProfile({
      chartId: storedChart.id,
      chart,
      evidence,
      locale,
    });
    freeProfile = await upsertFreeProfile({
      chartFingerprint: chart.chartFingerprint,
      promptVersion,
      content: gen.content,
    });
  }

  // Keep reference so unused import lint doesn't trigger if FREE_PROMPT_VERSION used downstream
  void FREE_PROMPT_VERSION;

  await recordAnalyticsEvent({
    eventName: 'bazi_profile_generated',
    visitorAnonId: visitorTokenHash.slice(0, 16),
    chartId: storedChart.id,
    properties: {
      inputMode: chart.basis.inputMode,
      sellability: chart.sellability,
      cacheHit,
      countryCode: normalizedInput.location.countryCode,
      ...attr,
    },
  });

  return NextResponse.json(
    {
      chartId: storedChart.id,
      sellability: chart.sellability,
      chart,
      freeProfile,
      cacheHit,
    },
    { status: 200, headers },
  );
}
