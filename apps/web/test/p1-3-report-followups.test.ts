import { buildInterpretationEvidence, calculateBaziChart, calculateTimingAlmanac } from '@iching/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { POST as postProfileRoute } from '../src/app/api/bazi/profile/route';
import { POST as postCheckoutRoute } from '../src/app/api/checkout/route';
import {
  GET as getFollowupsRoute,
  POST as postFollowupRoute,
} from '../src/app/api/reports/[orderId]/followups/route';
import { POST as postStripeWebhookRoute } from '../src/app/api/webhooks/stripe/route';
import { deleteUserAccountCompletely } from '../src/lib/auth/account-delete';
import { isRetryableUpstreamModelError, resolveFallbackLanguageModel } from '../src/lib/ai-provider';
import { createAuthSession, findOrCreateUserByEmail, sessionCookieHeader } from '../src/lib/auth/session';
import {
  __resetCreditsMemoryForTests,
  clawbackTopupCredits,
  getCreditBalanceSummary,
  grantCredits,
} from '../src/lib/credits/ledger';
import { __resetEmailLogsForTests } from '../src/lib/email';
import { __resetRateLimiterForTests } from '../src/lib/guardrails';
import {
  ReportFollowupOutputSchema,
  buildDeterministicReportFollowup,
  generateReportFollowup,
  validateReportFollowupOutput,
} from '../src/lib/report-followup-gen';
import {
  MAX_FOLLOWUPS_PER_ORDER,
  __resetReportFollowupsMemoryForTests,
  insertReportFollowup,
  listReportFollowupsByOrderId,
} from '../src/lib/report-followup-store';
import {
  PAID_ONLY_FORBIDDEN_PATTERNS,
  scrubForbiddenTerms,
} from '../src/lib/report-guardrails';
import { __getMemoryAnalyticsForTests, __resetMemoryStoreForTests } from '../src/lib/store';
import {
  __resetCommercialMemoryForTests,
  confirmUserDataDeletion,
  issueReportAccessToken,
  type PaidReportContent,
} from '../src/lib/store-commercial';

const generateTextMock = vi.fn();

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>();
  return {
    ...actual,
    generateText: (...args: unknown[]) => generateTextMock(...args),
  };
});

async function createDeliveredPaidOrder(email: string, ip = '70.0.0.1') {
  const user = await findOrCreateUserByEmail(email, 'en');
  const sess = await createAuthSession(user.id);
  const authCookie = sessionCookieHeader(sess.rawToken).split(';')[0];

  const profRes = await postProfileRoute(
    new Request('http://localhost/api/bazi/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip, cookie: authCookie },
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
        locale: 'en',
      }),
    }),
  );
  const prof = await profRes.json();

  const chkRes = await postCheckoutRoute(
    new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: authCookie },
      body: JSON.stringify({ chartId: prof.chartId, locale: 'en' }),
    }),
  );
  const { orderId } = await chkRes.json();

  await postStripeWebhookRoute(
    new Request('http://localhost/api/webhooks/stripe', {
      method: 'POST',
      body: JSON.stringify({
        eventId: `evt_fu_${orderId}`,
        eventType: 'checkout.session.completed',
        orderIdHint: orderId,
        paymentStatus: 'paid',
        amountTotalCents: 1900,
        currency: 'usd',
      }),
    }),
  );

  const shareToken = (await issueReportAccessToken(orderId, 'email'))!.rawToken;
  return { user, authCookie, orderId, chartId: prof.chartId as string, shareToken };
}

describe('P1-3: Ask Your Dossier — Controlled Report Follow-Ups & Credits Billing', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    __resetMemoryStoreForTests();
    __resetCommercialMemoryForTests();
    __resetEmailLogsForTests();
    __resetRateLimiterForTests();
    __resetCreditsMemoryForTests();
    __resetReportFollowupsMemoryForTests();
    generateTextMock.mockReset();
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

  it('ReportFollowupOutputSchema satisfies strict JSON Schema (all required, zero null unions)', () => {
    const jsonSchema = z.toJSONSchema(ReportFollowupOutputSchema) as {
      properties?: Record<string, unknown>;
      required?: string[];
    };
    const keys = Object.keys(jsonSchema.properties ?? {});
    expect(keys).toEqual([
      'headlineConclusion',
      'directAnswer',
      'keyPoints',
      'watchouts',
      'evidenceBasis',
      'practicalNextSteps',
      'reflectionPrompt',
      'disclaimer',
    ]);
    expect(new Set(jsonSchema.required ?? [])).toEqual(new Set(keys));
    expect(JSON.stringify(jsonSchema)).not.toContain('"type":"null"');
  });

  it('scrubForbiddenTerms removes nested bypass substrings to fixed-point convergence', () => {
    const scrubbedNested = scrubForbiddenTerms('这是身身旺旺和时时柱柱测试', PAID_ONLY_FORBIDDEN_PATTERNS, true);
    expect(scrubbedNested).not.toContain('身旺');
    expect(scrubbedNested).not.toContain('时柱');
  });

  it('Enforces access control, 1 free follow-up, owner-only Credits spend, auto-refund ledger refType, zero-PII analytics, and deletion purge', async () => {
    const { user, authCookie, orderId, shareToken } = await createDeliveredPaidOrder(
      'followup-owner@example.com',
      '70.0.0.1',
    );

    // 1. Unauthorized caller -> 403
    const unauthGet = await getFollowupsRoute(
      new Request(`http://localhost/api/reports/${orderId}/followups`),
      { params: Promise.resolve({ orderId }) },
    );
    expect(unauthGet.status).toBe(403);

    // 2. Short question (< 4 chars) -> 400
    const shortPost = await postFollowupRoute(
      new Request(`http://localhost/api/reports/${orderId}/followups?token=${encodeURIComponent(shareToken)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '70.0.0.2' },
        body: JSON.stringify({ questionText: 'hi', locale: 'en' }),
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(shortPost.status).toBe(400);

    // 3. First follow-up (free included) succeeds via share token even with forbidden words in questionText
    const secretQuestion = 'Is this a weak chart? How should I negotiate my staff architect offer?';
    const firstPost = await postFollowupRoute(
      new Request(`http://localhost/api/reports/${orderId}/followups?token=${encodeURIComponent(shareToken)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '70.0.0.2' },
        body: JSON.stringify({ questionText: secretQuestion, locale: 'en' }),
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(firstPost.status).toBe(200);
    const firstJson = await firstPost.json();
    expect(firstJson.followup.billingMode).toBe('free_included');
    expect(firstJson.followup.creditsCharged).toBe(0);
    expect(firstJson.followup.answer.directAnswer).toContain('Geng');
    expect(JSON.stringify(firstJson.followup.answer)).not.toMatch(/weak chart/i);
    expect(firstJson.quota.freeRemaining).toBe(0);
    expect(firstJson.quota.totalUsed).toBe(1);

    // 4. Share-token-only caller (unauthenticated) CANNOT spend owner's Credits on follow-up #2 -> 401
    const guestSecond = await postFollowupRoute(
      new Request(`http://localhost/api/reports/${orderId}/followups?token=${encodeURIComponent(shareToken)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '70.0.0.2' },
        body: JSON.stringify({ questionText: 'Second question via share token only', locale: 'en' }),
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(guestSecond.status).toBe(401);
    expect((await guestSecond.json()).code).toBe('SIGN_IN_REQUIRED_FOR_PAID_FOLLOWUP');

    // 5. Signed-in owner with 0 Credits -> 402 INSUFFICIENT_CREDITS
    const ownerNoCredits = await postFollowupRoute(
      new Request(`http://localhost/api/reports/${orderId}/followups`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: authCookie, 'x-forwarded-for': '70.0.0.3' },
        body: JSON.stringify({ questionText: 'Second question without credits balance', locale: 'en' }),
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(ownerNoCredits.status).toBe(402);
    expect((await ownerNoCredits.json()).code).toBe('INSUFFICIENT_CREDITS');

    // 6. Grant 250 Credits -> 2nd follow-up succeeds and deducts exactly 100 Credits (250 -> 150)
    await grantCredits({
      userId: user.id,
      amount: 250,
      bucket: 'paid',
      entryType: 'topup_paid',
      sourceType: 'topup_paid',
      sourceId: 'topup_fu_test_1',
      idempotencyKey: 'grant_fu_test_1',
      refType: 'topup',
      refId: 'topup_fu_test_1',
    });

    const ownerPaid = await postFollowupRoute(
      new Request(`http://localhost/api/reports/${orderId}/followups`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: authCookie, 'x-forwarded-for': '70.0.0.3' },
        body: JSON.stringify({ questionText: 'How can I pace delegation without losing quality?', locale: 'en' }),
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(ownerPaid.status).toBe(200);
    const paidJson = await ownerPaid.json();
    expect(paidJson.followup.billingMode).toBe('credits');
    expect(paidJson.followup.creditsCharged).toBe(100);
    expect(paidJson.quota.availableCredits).toBe(150);
    expect(paidJson.quota.totalUsed).toBe(2);

    // 7. 3rd follow-up fails during LLM generation -> 503 AND auto-refunds 100 Credits with refType='report_followup'
    const ownerFail = await postFollowupRoute(
      new Request(`http://localhost/api/reports/${orderId}/followups`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: authCookie,
          'x-forwarded-for': '70.0.0.3',
          'x-force-followup-fail': '1',
        },
        body: JSON.stringify({ questionText: 'This request will fail and auto-refund credits', locale: 'en' }),
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(ownerFail.status).toBe(503);
    const balanceAfterFail = await getCreditBalanceSummary(user.id);
    expect(balanceAfterFail.availableCredits).toBe(150);
    const refundEntry = balanceAfterFail.recentLedger.find(
      (e) => e.entryType === 'order_failure_refund',
    );
    expect(refundEntry).toBeDefined();
    expect(refundEntry?.refType).toBe('report_followup');
    expect(refundEntry?.deltaTotal).toBe(100);

    // 8. Analytics recorded report_followup_asked without leaking raw questionText
    const analytics = __getMemoryAnalyticsForTests();
    const fuEvents = analytics.filter((e) => e.eventName === 'report_followup_asked');
    expect(fuEvents).toHaveLength(2);
    expect(JSON.stringify(analytics)).not.toContain('staff architect offer');

    // 9. GET returns both ready follow-ups (excludes failed row)
    const listRes = await getFollowupsRoute(
      new Request(`http://localhost/api/reports/${orderId}/followups`, {
        headers: { cookie: authCookie },
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    expect(listJson.followups).toHaveLength(2);
    expect(listJson.quota.availableCredits).toBe(150);

    // 10. Privacy deletion purges all report_followups for the order
    await confirmUserDataDeletion(orderId);
    expect(await listReportFollowupsByOrderId(orderId)).toEqual([]);
  });

  it('Prevents concurrent POST TOCTOU race on free_included slot (at most 1 succeeds)', async () => {
    const { orderId, shareToken } = await createDeliveredPaidOrder(
      'followup-race@example.com',
      '70.0.1.1',
    );

    const [resA, resB] = await Promise.all([
      postFollowupRoute(
        new Request(`http://localhost/api/reports/${orderId}/followups?token=${encodeURIComponent(shareToken)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '70.0.1.2' },
          body: JSON.stringify({ questionText: 'Concurrent free question A about my career', locale: 'en' }),
        }),
        { params: Promise.resolve({ orderId }) },
      ),
      postFollowupRoute(
        new Request(`http://localhost/api/reports/${orderId}/followups?token=${encodeURIComponent(shareToken)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '70.0.1.3' },
          body: JSON.stringify({ questionText: 'Concurrent free question B about my career', locale: 'en' }),
        }),
        { params: Promise.resolve({ orderId }) },
      ),
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 401]);

    const stored = await listReportFollowupsByOrderId(orderId);
    const freeReady = stored.filter((f) => f.billingMode === 'free_included' && f.status === 'ready');
    expect(freeReady).toHaveLength(1);
  });

  it('Enforces 409 ACCOUNT_IN_DEBT, 429 FOLLOWUP_LIMIT_REACHED, and direct account deletion purge', async () => {
    const { user, authCookie, orderId } = await createDeliveredPaidOrder(
      'followup-limits@example.com',
      '70.0.2.1',
    );

    // Use up the 1 free slot
    const first = await postFollowupRoute(
      new Request(`http://localhost/api/reports/${orderId}/followups`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: authCookie, 'x-forwarded-for': '70.0.2.2' },
        body: JSON.stringify({ questionText: '我今年在工作协作上最该注意哪一点？', locale: 'zh' }),
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(first.status).toBe(200);
    const firstZh = await first.json();
    expect(firstZh.followup.locale).toBe('zh');
    expect(firstZh.followup.answer.directAnswer).toContain('庚');

    // Push account into debt -> 409 ACCOUNT_IN_DEBT
    await clawbackTopupCredits({
      userId: user.id,
      topupOrderId: 'topup_debt_fu',
      paidClawbackCredits: 200,
      clawbackBonus: false,
      entryType: 'chargeback_clawback',
      idempotencyKey: 'debt_fu_1',
    });

    const debtRes = await postFollowupRoute(
      new Request(`http://localhost/api/reports/${orderId}/followups`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: authCookie, 'x-forwarded-for': '70.0.2.2' },
        body: JSON.stringify({ questionText: 'Question while account is in debt', locale: 'en' }),
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(debtRes.status).toBe(409);
    expect((await debtRes.json()).code).toBe('ACCOUNT_IN_DEBT');

    // Fill up to MAX_FOLLOWUPS_PER_ORDER ready rows -> 429 FOLLOWUP_LIMIT_REACHED
    for (let i = 1; i < MAX_FOLLOWUPS_PER_ORDER; i++) {
      await insertReportFollowup({
        orderId,
        userId: user.id,
        questionText: `Seeded follow-up #${i}`,
        answer: null,
        locale: 'en',
        creditsCharged: 100,
        billingMode: 'credits',
        status: 'ready',
        model: 'deterministic-template',
      });
    }

    const limitRes = await postFollowupRoute(
      new Request(`http://localhost/api/reports/${orderId}/followups`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: authCookie, 'x-forwarded-for': '70.0.2.2' },
        body: JSON.stringify({ questionText: 'Question exceeding max followups per order', locale: 'en' }),
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(limitRes.status).toBe(429);
    expect((await limitRes.json()).code).toBe('FOLLOWUP_LIMIT_REACHED');

    // Full account deletion purges report_followups directly
    await deleteUserAccountCompletely(user.id);
    expect(await listReportFollowupsByOrderId(orderId)).toEqual([]);
  });

  it('Validates 3-pillar (hourPillarOmitted) and timing_almanac deterministic follow-ups without guardrail violations', () => {
    // 1. 3-pillar sellable chart (hour boundary uncertainty -> THREE_PILLAR_REPORT_ELIGIBLE)
    const threePillarChart = calculateBaziChart({
      date: { year: 2025, month: 2, day: 4 },
      time: { kind: 'exact', hour: 9, minute: 11 },
      location: {
        displayName: 'New York, US',
        countryCode: 'US',
        ianaTimeZone: 'America/New_York',
        longitude: -74,
        precision: 'city_center',
        uncertaintyMinutes: 2,
      },
    });
    expect(threePillarChart.sellability).toBe('THREE_PILLAR_REPORT_ELIGIBLE');
    const threeEv = buildInterpretationEvidence(threePillarChart);
    expect(threeEv.hourPillarOmitted).toBe(true);
    expect(threeEv.dayMaster).not.toBeNull();

    const dummyNatalReport: PaidReportContent = {
      headline: 'Three-pillar natal report',
      lockedFreeProfileId: 'fp_3p',
      rulesetVersion: threeEv.rulesetVersion,
      hourPillarOmitted: true,
      productType: 'natal_blueprint',
      chapters: [],
    };
    const threeAns = buildDeterministicReportFollowup({
      questionText: '请结合我的时柱和晚年子女宫分析一下事业',
      evidence: threeEv,
      report: dummyNatalReport,
      productType: 'natal_blueprint',
      locale: 'zh',
    });
    expect(
      validateReportFollowupOutput(threeAns, threeEv, dummyNatalReport, 'natal_blueprint'),
    ).toEqual({ valid: true });
    expect(JSON.stringify(threeAns)).not.toContain('时柱');

    // 2. Timing Almanac follow-up anchored to almanacSnapshot
    const fourPillarChart = calculateBaziChart({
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
    const fourEv = buildInterpretationEvidence(fourPillarChart);
    const almanac = calculateTimingAlmanac(fourPillarChart, new Date('2026-06-15T12:00:00Z'));
    expect(almanac).not.toBeNull();
    if (!almanac) throw new Error('Expected non-null almanac');
    const dummyTimingReport: PaidReportContent = {
      headline: 'Timing Almanac',
      lockedFreeProfileId: 'fp_timing',
      rulesetVersion: fourEv.rulesetVersion,
      hourPillarOmitted: false,
      productType: 'timing_almanac',
      chapters: [],
      almanacSnapshot: almanac,
    };
    const timingAns = buildDeterministicReportFollowup({
      questionText: 'When should I schedule my major product launch this year?',
      evidence: fourEv,
      report: dummyTimingReport,
      productType: 'timing_almanac',
      locale: 'en',
    });
    expect(
      validateReportFollowupOutput(timingAns, fourEv, dummyTimingReport, 'timing_almanac'),
    ).toEqual({ valid: true });
    expect(timingAns.directAnswer).toContain(String(almanac.currentYear.solarYear));
  });

  it('Retries LLM generation with correctionRequired when attempt 1 fails guardrails', async () => {
    process.env.AI_GATEWAY_API_KEY = 'test-gateway-key';

    const chart = calculateBaziChart({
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
    const evidence = buildInterpretationEvidence(chart);
    const dummyReport: PaidReportContent = {
      headline: 'Natal Blueprint',
      lockedFreeProfileId: 'fp_retry',
      rulesetVersion: evidence.rulesetVersion,
      hourPillarOmitted: false,
      productType: 'natal_blueprint',
      chapters: [
        {
          chapter: 1,
          title: 'Core Nature',
          body: 'Geng Yang Metal Day Master.',
          coreTakeaway: 'Structured Geng Metal cadence.',
        },
      ],
    };

    // Attempt 1 violates forbidden term ('weak chart') -> Attempt 2 succeeds cleanly
    generateTextMock
      .mockResolvedValueOnce({
        output: {
          headlineConclusion: 'Wait before negotiating because your Geng chart needs balance.',
          directAnswer: 'Your Geng Metal is a weak chart so you should wait before negotiating.',
          keyPoints: [
            { label: 'Scope First', detail: 'Clarify role deliverables before talking numbers.' },
            { label: 'Pace Slowly', detail: 'Avoid rushing into a verbal acceptance.' },
          ],
          watchouts: ['Do not skip written scope confirmation.'],
          evidenceBasis: ['Day Master: Geng Metal'],
          practicalNextSteps: [
            'Preparation: Write down your compensation benchmarks before the meeting.',
            'Alignment: Review role expectations with the hiring manager in writing.',
          ],
          reflectionPrompt: 'Which structural boundary matters most in your next role?',
          disclaimer: 'For cultural self-reflection and structured planning only.',
        },
        usage: { inputTokens: 120, outputTokens: 80 },
      })
      .mockResolvedValueOnce({
        output: {
          headlineConclusion: 'Anchor your Geng Metal negotiation around written scope and measurable milestones.',
          directAnswer:
            'Anchored in your **Geng (Yang Metal)** Day Master, structure your negotiation around clear scope milestones and measurable deliverables.',
          keyPoints: [
            { label: 'Scope Clarity', detail: 'Define **first-90-day deliverables** before locking comp.' },
            { label: 'Written Cadence', detail: 'Confirm decision authority and review checkpoints early.' },
          ],
          watchouts: ['Avoid blunt ultimatums under pressure—keep terms factual and collaborative.'],
          evidenceBasis: ['Day Master: Geng (Yang Metal)'],
          practicalNextSteps: [
            'Within 48h: Write down your top three scope milestones and compensation anchors before the call.',
            'Before signing: Confirm decision cadence and review checkpoints with your future manager in writing.',
          ],
          reflectionPrompt: 'Which scope boundary will best protect your focus in the first 90 days?',
          disclaimer: 'For cultural self-reflection and structured planning only.',
        },
        usage: { inputTokens: 150, outputTokens: 90 },
      });

    const result = await generateReportFollowup({
      orderId: 'order_retry_test',
      followupId: 'fu_retry_test',
      questionText: 'How should I negotiate my staff architect offer?',
      chartSnapshot: chart,
      evidenceSnapshot: evidence,
      report: dummyReport,
      productType: 'natal_blueprint',
      priorFollowups: [],
      locale: 'en',
    });

    expect(generateTextMock).toHaveBeenCalledTimes(2);
    const secondCallArg = generateTextMock.mock.calls[1][0] as { prompt: string };
    expect(secondCallArg.prompt).toContain('correctionRequired');
    expect(result.answer.directAnswer).toContain('Geng');
    expect(result.answer.directAnswer).not.toMatch(/weak chart/i);
  });

  it('Automatically falls back to AI_FALLBACK_MODEL / FREE_PROFILE_MODEL when primary model returns 503', async () => {
    process.env.AI_GATEWAY_API_KEY = 'test-gateway-key';
    process.env.PAID_REPORT_MODEL = 'gemini-3-flash-preview';
    process.env.FREE_PROFILE_MODEL = 'gemini-3.5-flash-lite';

    const chart = calculateBaziChart({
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
    const evidence = buildInterpretationEvidence(chart);
    const dummyReport: PaidReportContent = {
      headline: 'Natal Blueprint',
      lockedFreeProfileId: 'fp_fb',
      rulesetVersion: evidence.rulesetVersion,
      hourPillarOmitted: false,
      productType: 'natal_blueprint',
      chapters: [],
    };

    generateTextMock
      .mockRejectedValueOnce(new Error('AI_APICallError: Service Unavailable (503 high demand)'))
      .mockResolvedValueOnce({
        output: {
          headlineConclusion: 'Use your Geng Metal structure to test your independent offer with a small pilot.',
          directAnswer:
            'Anchored in your **Geng (Yang Metal)** Day Master, validate a lightweight independent consulting offer before committing full-time.',
          keyPoints: [
            { label: 'Clear Deliverables', detail: 'Package your core expertise into a fixed-scope pilot.' },
            { label: 'Low-Risk Validation', detail: 'Confirm 2-3 paying early clients before leaving your current role.' },
          ],
          watchouts: ['Avoid heavy upfront fixed costs before validating demand.'],
          evidenceBasis: ['Day Master: Geng (Yang Metal)'],
          practicalNextSteps: [
            'Next 48h: Write a 1-page offer outline with concrete deliverables.',
            'Next 72h: Reach out to 3 trusted peers for candid feedback on pricing and scope.',
          ],
          reflectionPrompt: 'Which specific problem are clients already asking you to solve?',
          disclaimer: 'For cultural self-reflection and structured planning only.',
        },
        usage: { inputTokens: 120, outputTokens: 85 },
      });

    const result = await generateReportFollowup({
      orderId: 'order_fallback_test',
      followupId: 'fu_fallback_test',
      questionText: 'Should I start an independent consulting business?',
      chartSnapshot: chart,
      evidenceSnapshot: evidence,
      report: dummyReport,
      productType: 'natal_blueprint',
      priorFollowups: [],
      locale: 'en',
    });

    expect(generateTextMock).toHaveBeenCalledTimes(2);
    expect(result.model).toBe('gemini-3.5-flash-lite');
    expect(result.answer.headlineConclusion).toContain('Geng');
  });

  it('Resolves cross-provider DeepSeek fallback with json_object mode (supportsStructuredOutputs=false)', () => {
    process.env.AI_GATEWAY_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
    process.env.AI_GATEWAY_API_KEY = 'gemini-test-key';
    process.env.AI_SUPPORTS_STRUCTURED_OUTPUTS = 'true';
    process.env.AI_FALLBACK_BASE_URL = 'https://api.deepseek.com/v1';
    process.env.AI_FALLBACK_API_KEY = 'deepseek-test-key';
    process.env.AI_FALLBACK_MODEL = 'deepseek-chat';

    const fb = resolveFallbackLanguageModel('gemini-3-flash-preview');
    expect(fb).not.toBeNull();
    expect(fb?.modelId).toBe('deepseek-chat');
    expect(fb?.supportsStructuredOutputs).toBe(false);

    // Without AI_FALLBACK_API_KEY on remote fallback URL, returns null (never leaks primary key to another vendor)
    delete process.env.AI_FALLBACK_API_KEY;
    expect(resolveFallbackLanguageModel('gemini-3-flash-preview')).toBeNull();

    // Structured AI SDK 404 error without numeric status in message still triggers fallback
    const apiErr = Object.assign(
      new Error('This model models/gemini-2.5-pro is no longer available to new users.'),
      { name: 'AI_APICallError', statusCode: 404 },
    );
    expect(isRetryableUpstreamModelError(apiErr)).toBe(true);
    expect(isRetryableUpstreamModelError(new Error('Follow-up validator failed: bad term'))).toBe(false);
  });
});
