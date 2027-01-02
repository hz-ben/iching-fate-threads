import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  buildInterpretationEvidence,
  buildTimingInterpretationEvidence,
  calculateBaziChart,
  castAndReadHexagram,
  getAllHexagramClassicalRefs,
  getAllKnowledgeCards,
} from '@iching/core';

const { mockGenerateText } = vi.hoisted(() => ({
  mockGenerateText: vi.fn(),
}));

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>();
  return {
    ...actual,
    generateText: mockGenerateText,
  };
});

import { POST as postProfileRoute } from '../src/app/api/bazi/profile/route';
import { POST as postCheckoutRoute } from '../src/app/api/checkout/route';
import { POST as postStripeWebhookRoute } from '../src/app/api/webhooks/stripe/route';
import { __resetCreditsMemoryForTests } from '../src/lib/credits/ledger';
import { getAiModelId, resolvePaidChapterTier } from '../src/lib/ai-provider';
import { __resetEmailLogsForTests } from '../src/lib/email';
import { normalizeFocusContext } from '../src/lib/focus-context';
import { buildDeterministicFreeProfile } from '../src/lib/free-profile-gen';
import { __resetRateLimiterForTests } from '../src/lib/guardrails';
import {
  buildDeterministicPaidChapter,
  runReportJobWorker,
  validatePaidChapterOutput,
} from '../src/lib/paid-report-gen';
import {
  FREE_ONLY_FORBIDDEN_PATTERNS,
  ICHING_ONLY_FORBIDDEN_PATTERNS,
  PAID_ONLY_FORBIDDEN_PATTERNS,
  TIMING_ONLY_FORBIDDEN_PATTERNS,
  findForbiddenViolations,
  findGroundingViolations,
  findMonthlyGuidanceViolations,
} from '../src/lib/report-guardrails';
import {
  IChingInterpSchema,
  buildDeterministicIChingInterpretation,
  classifyIChingQuestionIntent,
  generateIChingInterpretation,
  validateIChingOutput,
} from '../src/lib/iching-interpret';
import { __getMemoryAnalyticsForTests, __getMemoryLlmLogsForTests, __resetMemoryStoreForTests } from '../src/lib/store';
import {
  __resetCommercialMemoryForTests,
  confirmUserDataDeletion,
  getOrderById,
  getReportJobByOrderId,
} from '../src/lib/store-commercial';
import {
  buildDeterministicTimingChapter,
  validateTimingChapterOutput,
} from '../src/lib/timing-report-gen';

function extractCookieValue(res: Response, name: string): string {
  const sc = res.headers.get('set-cookie') ?? '';
  for (const part of sc.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${name}=`)) return trimmed;
  }
  return '';
}

describe('Content Quality Optimization: Groundedness, Self-Correction, Cross-Chapter Memory & Uniqueness', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    __resetMemoryStoreForTests();
    __resetCommercialMemoryForTests();
    __resetEmailLogsForTests();
    __resetRateLimiterForTests();
    __resetCreditsMemoryForTests();
    mockGenerateText.mockReset();
    delete process.env.PAYMENT_PROVIDER;
    delete process.env.PADDLE_API_KEY;
    delete process.env.CREEM_API_KEY;
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.AI_GATEWAY_API_KEY;
    delete process.env.AI_GATEWAY_BASE_URL;
    delete process.env.RESEND_API_KEY;
  });

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  it('findGroundingViolations & findMonthlyGuidanceViolations reject ungrounded or hallucinated outputs', () => {
    // 1. Generic Barnum text with no Day Master token -> fails grounding
    const genericViolations = findGroundingViolations({
      text: 'You are thoughtful and value authenticity in work and relationships.',
      evidenceAnchors: ['General Temperament', 'Work Balance'],
      dayMasterTokens: ['庚', 'Geng', '庚金'],
      chapterFactTokens: ['乙巳', '正财'],
    });
    expect(genericViolations.length).toBe(3);

    // 2. Properly grounded text -> passes
    const groundedViolations = findGroundingViolations({
      text: 'As a Geng Metal Day Master paired with Month Pillar 乙巳 (正财), you thrive on crisp deliverables.',
      evidenceAnchors: ['Day Master: Geng Metal', 'Month Pillar: 乙巳'],
      dayMasterTokens: ['庚', 'Geng', '庚金'],
      chapterFactTokens: ['乙巳', '正财'],
    });
    expect(groundedViolations).toEqual([]);

    // 3. Monthly guidance coverage: missing index 6 & hallucinated index 9
    const monthlyViolations = findMonthlyGuidanceViolations(
      [
        { index: 1, focus: 'f1', precaution: 'p1' },
        { index: 2, focus: 'f2', precaution: 'p2' },
        { index: 3, focus: 'f3', precaution: 'p3' },
        { index: 4, focus: 'f4', precaution: 'p4' },
        { index: 5, focus: 'f5', precaution: 'p5' },
        { index: 9, focus: 'f9', precaution: 'p9' },
      ],
      [1, 2, 3, 4, 5, 6],
    );
    expect(monthlyViolations.some((v) => v.includes('Hallucinated'))).toBe(true);
    expect(monthlyViolations.some((v) => v.includes('Missing'))).toBe(true);

    // Exact 6 indices -> passes
    expect(
      findMonthlyGuidanceViolations(
        [1, 2, 3, 4, 5, 6].map((index) => ({ index, focus: `focus ${index}`, precaution: `prec ${index}` })),
        [1, 2, 3, 4, 5, 6],
      ),
    ).toEqual([]);
  });

  it('Feeds validation violations back on retry (self-correction) and passes priorChapters to subsequent chapters', async () => {
    const profRes = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '60.0.0.1' },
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
        }),
      }),
    );
    const visitorCookie = extractCookieValue(profRes, 'iching_vid');
    const prof = await profRes.json();

    const chkRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: visitorCookie },
        body: JSON.stringify({ chartId: prof.chartId, email: 'self-correct@example.com' }),
      }),
    );
    const { orderId } = await chkRes.json();

    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'x-skip-worker-dispatch': '1' },
        body: JSON.stringify({
          eventId: `evt_sc_${orderId}`,
          eventType: 'checkout.session.completed',
          orderIdHint: orderId,
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );
    const job = (await getReportJobByOrderId(orderId))!;

    process.env.AI_GATEWAY_BASE_URL = 'http://127.0.0.1:4000/v1';
    process.env.PAID_REPORT_MODEL = 'test-model';

    const capturedPayloads: Array<Record<string, unknown>> = [];
    let ch1Attempt = 0;

    mockGenerateText.mockImplementation(async (args: { prompt: string }) => {
      const payload = JSON.parse(args.prompt) as Record<string, unknown>;
      capturedPayloads.push(payload);
      const chNum = (payload.chapter as { chapter: number; title: string }).chapter;

      if (chNum === 1 && ch1Attempt === 0) {
        ch1Attempt++;
        // Ungrounded generic output (omits Geng / 庚 completely!) -> must fail grounding & retry with correctionRequired
        return {
          output: {
            title: 'Chapter 1: Core Personality',
            keywords: ['Harmony', 'Steady Pace'],
            coreTakeaway: 'You value harmony and steady personal progress in daily life.',
            highlightPair: {
              strength: 'Calm consistency builds steady everyday trust.',
              risk: 'Avoiding friction quietly accumulates hidden stress.',
            },
            evidenceAnchors: ['General Balance'],
            body: 'A long enough generic paragraph that mentions no real Day Master or pillar characters at all.',
            subsections: [{ heading: 'Overview', content: 'Generic overview without concrete chart grounding.' }],
            scenarioCard: {
              situation: 'Hypothetical scenario: Multiple competing requests arrive on the same day.',
              instinct: 'Try to keep everyone satisfied immediately.',
              betterMove: 'Pause and clarify the single highest priority first.',
            },
            actionableAdvice: ['Take a walk: Step outside every afternoon to clear your mind.'],
            reflectionQuestions: ['What brings you calm?'],
          },
          usage: { inputTokens: 100, outputTokens: 80 },
        };
      }

      return {
        output: {
          title: `Chapter ${chNum}: Grounded Analysis`,
          keywords: ['Geng Metal', `Focus ${chNum}`],
          coreTakeaway: `Geng Metal insight for chapter ${chNum} anchored to verified pillars.`,
          highlightPair: {
            strength: `Clear Geng Metal judgment supports chapter ${chNum}.`,
            risk: `Over-tightening Geng Metal standards slows chapter ${chNum}.`,
          },
          evidenceAnchors: ['Day Master: Geng (Yang Metal)', 'Verified 4-Pillar Snapshot'],
          body: `Grounded narrative for Geng Metal in chapter ${chNum}, avoiding any repetition of earlier chapters.`,
          subsections: [
            { heading: `Dynamic ${chNum}.1`, content: 'Specific Geng Metal structural mechanism in everyday work.' },
            { heading: `Hypothetical Scenario ${chNum}.2`, content: 'Hypothetical scenario tailored to Geng Metal pacing.' },
          ],
          scenarioCard: {
            situation: `Hypothetical scenario for Geng Metal in chapter ${chNum}.`,
            instinct: 'Tighten control immediately under time pressure.',
            betterMove: 'Align clear priorities before stepping in.',
          },
          actionableAdvice: [`Experiment ${chNum}: Unique Geng Metal test for chapter ${chNum}.`],
          reflectionQuestions:
            chNum === 7
              ? ['Q1 for Geng?', 'Q2 for Geng?', 'Q3 for Geng?']
              : [`Focused question for chapter ${chNum}?`],
        },
        usage: { inputTokens: 120, outputTokens: 160 },
      };
    });

    const res = await runReportJobWorker(job.id, { skipEmailDelivery: true });
    expect(res.status).toBe('completed');

    // Attempt 2 of Ch1 must contain correctionRequired referencing Day Master grounding
    const ch1RetryPayload = capturedPayloads[1];
    expect(ch1RetryPayload.correctionRequired).toBeDefined();
    const violations = (ch1RetryPayload.correctionRequired as { violations: string[] }).violations;
    expect(violations.some((v) => v.includes('Missing Day Master grounding'))).toBe(true);

    // Ch2 payload must contain priorChapters with Ch1's summary
    const ch2Payload = capturedPayloads[2];
    const prior = ch2Payload.priorChapters as Array<{ chapter: number; coreTakeaway: string }>;
    expect(prior).toHaveLength(1);
    expect(prior[0].chapter).toBe(1);
    expect(prior[0].coreTakeaway).toContain('Geng Metal');
  });

  it('Produces genuinely differentiated deterministic content across distinct Day Masters (Geng vs Gui) in both ZH and EN', () => {
    const chartGeng = calculateBaziChart({
      date: { year: 1992, month: 5, day: 14 },
      time: { kind: 'exact', hour: 9, minute: 30 },
      location: {
        displayName: 'New York, US',
        countryCode: 'US',
        ianaTimeZone: 'America/New_York',
        longitude: -74.006,
        precision: 'city_center',
      },
    });
    const chartGui = calculateBaziChart({
      date: { year: 1995, month: 8, day: 20 },
      time: { kind: 'exact', hour: 14, minute: 20 },
      location: {
        displayName: 'Shanghai, CN',
        countryCode: 'CN',
        ianaTimeZone: 'Asia/Shanghai',
        longitude: 121.4737,
        precision: 'city_center',
      },
    });

    const evGeng = buildInterpretationEvidence(chartGeng);
    const evGui = buildInterpretationEvidence(chartGui);

    for (const locale of ['zh', 'en'] as const) {
      const freeGeng = buildDeterministicFreeProfile(chartGeng, evGeng, locale);
      const freeGui = buildDeterministicFreeProfile(chartGui, evGui, locale);

      expect(freeGeng.headline).not.toBe(freeGui.headline);
      expect(freeGeng.dayMasterSummary).not.toBe(freeGui.dayMasterSummary);
      expect(freeGeng.everydayTension).not.toBe(freeGui.everydayTension);

      const lockedGeng = {
        id: 'fp_geng',
        chartId: 'c_geng',
        chartFingerprint: chartGeng.chartFingerprint,
        promptVersion: `free-v1.0.0:${locale}`,
        profileContent: freeGeng,
        sampleChapter: {
          title: freeGeng.sampleChapterTitle,
          body: freeGeng.sampleChapterBody,
          hypotheticalScenarioNote: freeGeng.hypotheticalScenarioNote,
        },
        model: 'deterministic-template',
        createdAt: new Date(),
      };
      const lockedGui = {
        ...lockedGeng,
        id: 'fp_gui',
        chartId: 'c_gui',
        chartFingerprint: chartGui.chartFingerprint,
        profileContent: freeGui,
        sampleChapter: {
          title: freeGui.sampleChapterTitle,
          body: freeGui.sampleChapterBody,
          hypotheticalScenarioNote: freeGui.hypotheticalScenarioNote,
        },
      };

      // Every single Natal Blueprint chapter passes strict validation & differs meaningfully
      for (let i = 0; i < 7; i++) {
        const chGeng = buildDeterministicPaidChapter(evGeng.chapters[i], evGeng, lockedGeng, locale);
        const chGui = buildDeterministicPaidChapter(evGui.chapters[i], evGui, lockedGui, locale);
        expect(validatePaidChapterOutput(chGeng, evGeng, { checkGrounding: true })).toEqual({ valid: true });
        expect(validatePaidChapterOutput(chGui, evGui, { checkGrounding: true })).toEqual({ valid: true });
        expect(chGeng.coreTakeaway).not.toBe(chGui.coreTakeaway);
        const subTextGeng = (chGeng.subsections ?? []).map((s) => s.content).join('\n');
        const subTextGui = (chGui.subsections ?? []).map((s) => s.content).join('\n');
        expect(subTextGeng).not.toBe(subTextGui);
      }

      // Every single Timing Almanac chapter passes strict validation & differs meaningfully
      const tEvGeng = buildTimingInterpretationEvidence(chartGeng, '2026-06-15T12:00:00Z');
      const tEvGui = buildTimingInterpretationEvidence(chartGui, '2026-06-15T12:00:00Z');
      for (let i = 0; i < 5; i++) {
        const tGeng = buildDeterministicTimingChapter(tEvGeng.chapters[i], tEvGeng, lockedGeng, locale);
        const tGui = buildDeterministicTimingChapter(tEvGui.chapters[i], tEvGui, lockedGui, locale);
        expect(validateTimingChapterOutput(tGeng, tEvGeng, { chEv: tEvGeng.chapters[i] })).toEqual({ valid: true });
        expect(validateTimingChapterOutput(tGui, tEvGui, { chEv: tEvGui.chapters[i] })).toEqual({ valid: true });
        expect(tGeng.coreTakeaway).not.toBe(tGui.coreTakeaway);
      }
    }
  });

  it('Audits all 100 classical Knowledge Cards against strictest 3-pillar guardrails (zero violations)', () => {
    const allCards = getAllKnowledgeCards();
    expect(allCards).toHaveLength(100);
    const allExtraRules = [
      ...FREE_ONLY_FORBIDDEN_PATTERNS,
      ...PAID_ONLY_FORBIDDEN_PATTERNS,
      ...TIMING_ONLY_FORBIDDEN_PATTERNS,
    ];
    for (const card of allCards) {
      const combined = [
        card.titleZh,
        card.titleEn,
        card.classicalImageZh,
        card.classicalImageEn,
        card.behavioralInsightZh,
        card.behavioralInsightEn,
        card.guardrailHintZh,
        card.guardrailHintEn,
      ].join('\n');
      const violations = findForbiddenViolations(combined, allExtraRules, true);
      expect(violations, `Card ${card.id} violated guardrails`).toEqual([]);
    }
  });

  it('Audits all 64 I Ching classical references, intent classification, guardrails, and self-correction retry', async () => {
    // 1. Strict JSON Schema compliance for IChingInterpSchema (no null unions for Gemini strict: true)
    const icJsonSchema = z.toJSONSchema(IChingInterpSchema) as {
      properties?: Record<string, unknown>;
      required?: string[];
    };
    expect(JSON.stringify(icJsonSchema)).not.toContain('"type":"null"');
    expect(new Set(icJsonSchema.required ?? [])).toEqual(new Set(Object.keys(icJsonSchema.properties ?? {})));

    // 2. All 64 hexagram classical references pass I Ching guardrails with zero violations
    const refs = getAllHexagramClassicalRefs();
    expect(refs).toHaveLength(64);
    for (const r of refs) {
      const text = [r.leggeJudgment, r.imageZh, r.imageEn, r.guidanceZh, r.guidanceEn, r.cautionZh, r.cautionEn].join('\n');
      expect(findForbiddenViolations(text, ICHING_ONLY_FORBIDDEN_PATTERNS, false)).toEqual([]);
    }

    // 3. Question intent classification works across ZH and EN (including relationship questions containing "work")
    expect(classifyIChingQuestionIntent('Should I accept this engineering manager job offer?')).toBe('career_work');
    expect(classifyIChingQuestionIntent('Will this relationship work?')).toBe('relationship');
    expect(classifyIChingQuestionIntent('这段感情要不要继续磨合？')).toBe('relationship');
    expect(classifyIChingQuestionIntent('今年买房预算是否应该保守一点？')).toBe('wealth_resource');
    expect(classifyIChingQuestionIntent('Should I relocate to another city next year?')).toBe('decision_change');
    expect(classifyIChingQuestionIntent('How can I regain focus?')).toBe('inner_clarity');

    // 4. Deterministic fallback scrubs forbidden phrases in user questionText (never crashes with 503)
    const castQianStatic = castAndReadHexagram([7, 7, 7, 7, 7, 7]);
    const castKunStatic = castAndReadHexagram([8, 8, 8, 8, 8, 8]);
    const castMoving = castAndReadHexagram([9, 7, 8, 7, 8, 7]);

    const zhForbiddenQ = await generateIChingInterpretation({
      sessionId: 'sess_ic_forbid_zh',
      cast: castQianStatic,
      questionText: '我是不是身弱，这次跳槽必然成功吗？',
      locale: 'zh',
    });
    expect(validateIChingOutput(zhForbiddenQ, castQianStatic)).toEqual({ valid: true });

    const enForbiddenQ = await generateIChingInterpretation({
      sessionId: 'sess_ic_forbid_en',
      cast: castKunStatic,
      questionText: 'Is this a guaranteed success or weak chart?',
      locale: 'en',
    });
    expect(validateIChingOutput(enForbiddenQ, castKunStatic)).toEqual({ valid: true });

    // 5. Reverse-verified classicalRef differentiation: two distinct STATIC hexagrams with the SAME question
    const sameQuestion = 'How should I approach the next quarter?';
    for (const locale of ['zh', 'en'] as const) {
      const qianInterp = buildDeterministicIChingInterpretation(castQianStatic, sameQuestion, locale);
      const kunInterp = buildDeterministicIChingInterpretation(castKunStatic, sameQuestion, locale);
      expect(validateIChingOutput(qianInterp, castQianStatic)).toEqual({ valid: true });
      expect(validateIChingOutput(kunInterp, castKunStatic)).toEqual({ valid: true });
      expect(qianInterp.changingGuidance).toBeNull();
      expect(kunInterp.changingGuidance).toBeNull();
      expect(qianInterp.summary).not.toBe(kunInterp.summary);
      expect(qianInterp.primaryMeaning).not.toBe(kunInterp.primaryMeaning);
    }

    // 6. Static hexagram (movingCount === 0): LLM hallucinating non-empty changingGuidance triggers self-correction retry!
    process.env.AI_GATEWAY_BASE_URL = 'http://127.0.0.1:4000/v1';
    process.env.FREE_PROFILE_MODEL = 'test-iching-model';

    const staticCaptured: Array<Record<string, unknown>> = [];
    let staticAttempt = 0;
    mockGenerateText.mockImplementation(async (args: { prompt: string }) => {
      staticCaptured.push(JSON.parse(args.prompt) as Record<string, unknown>);
      if (staticAttempt === 0) {
        staticAttempt++;
        return {
          output: {
            summary: 'Kun (Receptive) invites steady groundwork.',
            primaryMeaning: 'Kun (坤为地) encourages patient stewardship of your foundation.',
            changingGuidance: 'Line 1 shifts toward another hexagram with major changes.',
            realityChecks: ['Check one fixed constraint.', 'Run a small 48h test.'],
            disclaimer: 'Cultural reflection only.',
          },
          usage: { inputTokens: 80, outputTokens: 60 },
        };
      }
      return {
        output: {
          summary: 'Kun (Receptive) invites steady groundwork.',
          primaryMeaning: 'Kun (坤为地) encourages patient stewardship of your foundation.',
          changingGuidance: '',
          realityChecks: ['Check one fixed constraint.', 'Run a small 48h test.'],
          disclaimer: 'Cultural reflection only.',
        },
        usage: { inputTokens: 80, outputTokens: 60 },
      };
    });

    const staticRes = await generateIChingInterpretation({
      sessionId: 'sess_ic_static_retry',
      cast: castKunStatic,
      questionText: 'How to pace this project?',
      locale: 'en',
    });
    expect(staticRes.changingGuidance).toBeNull();
    expect(staticCaptured).toHaveLength(2);
    expect(
      (staticCaptured[1].correctionRequired as { violations: string[] }).violations.some((v) =>
        v.includes('movingCount === 0'),
      ),
    ).toBe(true);

    // 7. Moving hexagram LLM self-correction retry: attempt 1 ungrounded + fatalistic -> attempt 2 fixes
    mockGenerateText.mockReset();
    const captured: Array<Record<string, unknown>> = [];
    let attempt = 0;
    mockGenerateText.mockImplementation(async (args: { prompt: string }) => {
      const payload = JSON.parse(args.prompt) as Record<string, unknown>;
      captured.push(payload);
      if (attempt === 0) {
        attempt++;
        return {
          output: {
            summary: 'Everything will end in guaranteed success soon.',
            primaryMeaning: 'A generic message that never mentions the actual cast hexagram name at all.',
            changingGuidance: 'Things will get better soon.',
            realityChecks: ['Stay positive every morning.', 'Wait patiently for luck.'],
            disclaimer: 'For reflection only.',
          },
          usage: { inputTokens: 80, outputTokens: 60 },
        };
      }
      return {
        output: {
          summary: `${castMoving.primaryHexagram.pinyin} (${castMoving.primaryHexagram.keyword}) invites calm sequencing.`,
          primaryMeaning: `Anchored to ${castMoving.primaryHexagram.pinyin} (${castMoving.primaryHexagram.name}), test one core assumption before changing roles.`,
          changingGuidance: `With line 1 shifting toward ${castMoving.relatingHexagram!.pinyin}, treat the transition as an adjustable direction rather than fixed fate.`,
          realityChecks: [
            'List three concrete role criteria within 48 hours.',
            'Speak with one peer inside the target team to verify day-to-day reality.',
          ],
          disclaimer: 'Cultural reflection based on Zhu Xi rules; not a prediction.',
        },
        usage: { inputTokens: 90, outputTokens: 110 },
      };
    });

    const result = await generateIChingInterpretation({
      sessionId: 'sess_ic_sc',
      cast: castMoving,
      questionText: 'Should I take the new product lead role?',
      locale: 'en',
    });
    expect(result.summary).toContain(castMoving.primaryHexagram.pinyin);
    expect(captured).toHaveLength(2);
    const corr = captured[1].correctionRequired as { violations: string[] } | undefined;
    expect(corr).toBeDefined();
    expect(corr!.violations.some((v) => v.includes('Fatalistic outcome guarantee'))).toBe(true);
    expect(corr!.violations.some((v) => v.includes('Missing primary hexagram grounding'))).toBe(true);
  });

  it('P1-1 & P1-2: Routes core/standard/appendix chapters to distinct models and injects optional focusContext without leaking PII to analytics', async () => {
    // 1. Unit verification of P1-1 chapter-level routing + fallback to PAID_REPORT_MODEL
    process.env.PAID_REPORT_MODEL = 'model-standard';
    delete process.env.PAID_CORE_CHAPTER_MODEL;
    delete process.env.PAID_APPENDIX_MODEL;
    expect(getAiModelId(resolvePaidChapterTier('natal_blueprint', 1))).toBe('model-standard');
    expect(getAiModelId(resolvePaidChapterTier('natal_blueprint', 7))).toBe('model-standard');

    process.env.PAID_CORE_CHAPTER_MODEL = 'model-flagship-core';
    process.env.PAID_APPENDIX_MODEL = 'model-lite-appendix';
    expect(getAiModelId(resolvePaidChapterTier('natal_blueprint', 1))).toBe('model-flagship-core');
    expect(getAiModelId(resolvePaidChapterTier('natal_blueprint', 3))).toBe('model-flagship-core');
    expect(getAiModelId(resolvePaidChapterTier('natal_blueprint', 4))).toBe('model-standard');
    expect(getAiModelId(resolvePaidChapterTier('natal_blueprint', 7))).toBe('model-lite-appendix');
    expect(getAiModelId(resolvePaidChapterTier('timing_almanac', 1))).toBe('model-standard');
    expect(getAiModelId(resolvePaidChapterTier('timing_almanac', 2))).toBe('model-flagship-core');
    expect(getAiModelId(resolvePaidChapterTier('timing_almanac', 4))).toBe('model-flagship-core');
    expect(getAiModelId(resolvePaidChapterTier('timing_almanac', 5))).toBe('model-lite-appendix');

    // 2. Unit verification of P1-2 focusContext normalization & sanitization
    expect(normalizeFocusContext({ topics: [], note: '   ' })).toBeUndefined();
    expect(
      normalizeFocusContext({
        topics: ['career_transition', 'career_transition'],
        note: '  Weighing a\nstaff role\tshift  ',
      }),
    ).toEqual({
      topics: ['career_transition'],
      note: 'Weighing a staff role shift',
    });

    // 2b. Validation boundaries: >2 topics and >120 char note rejected with focus-specific 400
    expect(normalizeFocusContext({ topics: ['career_transition', 'energy_rhythm', 'money_decisions'] })).toBeUndefined();
    expect(normalizeFocusContext({ topics: [], note: 'a'.repeat(121) })).toBeUndefined();

    // 3. E2E Checkout + Worker with P1-1 tiered models + P1-2 focusContext + deletion scrubbing
    const profRes = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '60.0.0.9' },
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
        }),
      }),
    );
    const visitorCookie = extractCookieValue(profRes, 'iching_vid');
    const prof = await profRes.json();

    const badFocusRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: visitorCookie },
        body: JSON.stringify({
          chartId: prof.chartId,
          email: 'p1-focus@example.com',
          focusContext: {
            topics: ['career_transition', 'energy_rhythm', 'money_decisions'],
          },
        }),
      }),
    );
    expect(badFocusRes.status).toBe(400);
    expect((await badFocusRes.json()).error).toContain('Focus context');

    const secretNote = 'Considering a move to principal architect role (favorable element?)';
    const chkRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: visitorCookie },
        body: JSON.stringify({
          chartId: prof.chartId,
          email: 'p1-focus@example.com',
          focusContext: {
            topics: ['career_transition', 'energy_rhythm'],
            note: secretNote,
          },
        }),
      }),
    );
    expect(chkRes.status).toBe(200);
    const { orderId } = await chkRes.json();

    // Non-vacuous analytics check: checkout_started recorded with metadata, never raw note
    const analyticsEvents = __getMemoryAnalyticsForTests();
    const chkEvent = analyticsEvents.find(
      (e) => e.eventName === 'checkout_started' && e.properties?.orderId === orderId,
    );
    expect(chkEvent).toBeDefined();
    expect(chkEvent?.properties?.hasFocusContext).toBe(true);
    expect(chkEvent?.properties?.focusTopicCount).toBe(2);
    expect(JSON.stringify(analyticsEvents)).not.toContain('principal architect');

    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'x-skip-worker-dispatch': '1' },
        body: JSON.stringify({
          eventId: `evt_p1_${orderId}`,
          eventType: 'checkout.session.completed',
          orderIdHint: orderId,
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );
    const job = (await getReportJobByOrderId(orderId))!;

    process.env.AI_GATEWAY_BASE_URL = 'http://127.0.0.1:4000/v1';
    const capturedPrompts: Array<Record<string, unknown>> = [];

    mockGenerateText.mockImplementation(async (args: { prompt: string }) => {
      const payload = JSON.parse(args.prompt) as Record<string, unknown>;
      capturedPrompts.push(payload);
      const chNum = (payload.chapter as { chapter: number }).chapter;
      return {
        output: {
          title: `Chapter ${chNum}: Geng Focus`,
          keywords: ['Geng Metal', `Topic ${chNum}`],
          coreTakeaway: `Geng Metal takeaway for chapter ${chNum}.`,
          highlightPair: {
            strength: `Focused Geng Metal clarity in chapter ${chNum}.`,
            risk: `Pushing Geng Metal standards too hard in chapter ${chNum}.`,
          },
          evidenceAnchors: ['Day Master: Geng (Yang Metal)'],
          body: `Grounded Geng Metal reflection for chapter ${chNum}.`,
          subsections: [
            { heading: `Section ${chNum}.1`, content: 'Grounded Geng Metal detail tailored to user focus.' },
          ],
          scenarioCard: {
            situation: `Hypothetical scenario focusing on Geng Metal priority ${chNum}.`,
            instinct: 'Fix everything immediately without pausing.',
            betterMove: 'Confirm the single decisive outcome first.',
          },
          actionableAdvice: [`Action ${chNum}: Concrete step for Geng chapter ${chNum}.`],
          reflectionQuestions:
            chNum === 7 ? ['Q1?', 'Q2?', 'Q3?'] : [`Question for chapter ${chNum}?`],
        },
        usage: { inputTokens: 100, outputTokens: 120 },
      };
    });

    const workerRes = await runReportJobWorker(job.id, { skipEmailDelivery: true });
    expect(workerRes.status).toBe('completed');

    // Verify userFocusContext was passed into prompts with forbidden terms scrubbed from untrustedUserNote
    const firstFocus = capturedPrompts[0].userFocusContext as {
      selectedTopics: Array<{ id: string }>;
      untrustedUserNote: string;
    };
    expect(firstFocus.selectedTopics.map((t) => t.id)).toEqual(['career_transition', 'energy_rhythm']);
    expect(firstFocus.untrustedUserNote).toContain('principal architect');
    expect(firstFocus.untrustedUserNote).not.toMatch(/favorable element/i);

    // Verify LLM call logs recorded exact tiered models per chapter!
    const logs = __getMemoryLlmLogsForTests().filter((l) => l.refId === orderId);
    const bySection = Object.fromEntries(logs.map((l) => [l.section, l.model]));
    expect(bySection.ch1).toBe('model-flagship-core');
    expect(bySection.ch2).toBe('model-flagship-core');
    expect(bySection.ch3).toBe('model-flagship-core');
    expect(bySection.ch4).toBe('model-standard');
    expect(bySection.ch5).toBe('model-standard');
    expect(bySection.ch6).toBe('model-standard');
    expect(bySection.ch7).toBe('model-lite-appendix');

    // Verify privacy deletion scrubs orders.attribution.focusContext completely!
    await confirmUserDataDeletion(orderId);
    const deletedOrder = await getOrderById(orderId);
    expect(deletedOrder?.attribution?.focusContext).toBeUndefined();
  });
});
