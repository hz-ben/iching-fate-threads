import { buildInterpretationEvidence, calculateBaziChart } from '@iching/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GET as getCronSweeperRoute } from '../src/app/api/cron/sweeper/route';
import { POST as postCheckoutRoute } from '../src/app/api/checkout/route';
import { POST as postRefundRoute } from '../src/app/api/orders/[orderId]/refund/route';
import { GET as getOrderStatusRoute } from '../src/app/api/orders/[orderId]/status/route';
import { POST as postPrivacyConfirmRoute } from '../src/app/api/privacy/delete/confirm/route';
import { POST as postPrivacyDeleteRoute } from '../src/app/api/privacy/delete/route';
import { POST as postRecoverRoute } from '../src/app/api/recover/route';
import { GET as getReportRoute } from '../src/app/api/reports/[orderId]/route';
import { POST as postStripeWebhookRoute } from '../src/app/api/webhooks/stripe/route';
import { POST as postProfileRoute } from '../src/app/api/bazi/profile/route';
import { __getEmailLogsForTests, __resetEmailLogsForTests, deliverClaimedReportEmail } from '../src/lib/email';
import { __resetCreditsMemoryForTests } from '../src/lib/credits/ledger';
import { __resetRateLimiterForTests } from '../src/lib/guardrails';
import { runReportJobWorker, validatePaidChapterOutput } from '../src/lib/paid-report-gen';
import {
  __getMemoryLlmLogsForTests,
  __resetMemoryStoreForTests,
  getBaziChartById,
  getCachedFreeProfile,
  upsertFreeProfile,
} from '../src/lib/store';
import { getFreePromptVersion } from '../src/lib/i18n';
import {
  __getCommercialMemorySnapshotForTests,
  __resetCommercialMemoryForTests,
  getOrderById,
  getReportJobByOrderId,
  manualRerunReportJob,
  saveReportChapterCheckpoint,
} from '../src/lib/store-commercial';

function extractCookieValue(res: Response, name: string): string {
  const sc = res.headers.get('set-cookie') ?? '';
  for (const part of sc.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${name}=`)) return trimmed;
  }
  return '';
}

async function createChartAndCheckout(ip = '20.0.0.1', email = 'maya@example.com') {
  const profRes = await postProfileRoute(
    new Request('http://localhost/api/bazi/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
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
      body: JSON.stringify({ chartId: prof.chartId, email }),
    }),
  );
  const orderSessCookie = extractCookieValue(chkRes, 'iching_order_sess');
  const chk = await chkRes.json();
  return {
    visitorCookie,
    orderSessCookie,
    chartId: prof.chartId as string,
    freeProfileId: prof.freeProfile.id as string,
    orderId: chk.orderId as string,
  };
}

describe('M3 Commercial Delivery, State Machine & Fault Injection (AC-05~28)', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    __resetMemoryStoreForTests();
    __resetCommercialMemoryForTests();
    __resetEmailLogsForTests();
    __resetRateLimiterForTests();
    __resetCreditsMemoryForTests();
    delete process.env.PAYMENT_PROVIDER;
    delete process.env.PADDLE_API_KEY;
    delete process.env.PADDLE_WEBHOOK_SECRET;
    delete process.env.PADDLE_ENV;
    delete process.env.PADDLE_CLIENT_TOKEN;
    delete process.env.PADDLE_PRICE_ID_NATAL_BLUEPRINT;
    delete process.env.PADDLE_PRICE_ID_TIMING_ALMANAC;
    delete process.env.CREEM_API_KEY;
    delete process.env.CREEM_WEBHOOK_SECRET;
    delete process.env.CREEM_ENV;
    delete process.env.CREEM_PRODUCT_ID_NATAL_BLUEPRINT;
    delete process.env.CREEM_PRODUCT_ID_TIMING_ALMANAC;
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;
    delete process.env.RESEND_API_KEY;
    delete process.env.AI_GATEWAY_API_KEY;
    delete process.env.AI_GATEWAY_BASE_URL;
    delete process.env.CRON_SECRET;
    process.env.OPS_ADMIN_SECRET = 'ops_test_secret';
  });

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  it('AC-05 & AC-18: Paid report locks pre-purchase free_profile_id even after prompt upgrade & rejects unverified claims', async () => {
    const london = calculateBaziChart({
      date: { year: 1988, month: 11, day: 15 },
      time: { kind: 'range', preset: 'afternoon', startHour: 12, endHour: 18 },
      location: { displayName: 'London, GB', countryCode: 'GB', ianaTimeZone: 'Europe/London', longitude: -0.1276, precision: 'city_center' },
    });
    const ev3 = buildInterpretationEvidence(london);
    expect(
      validatePaidChapterOutput({ chapter: 1, title: 'T', body: 'Your favorable element is Fire and DaYun starting age is 5.' }, ev3).valid,
    ).toBe(false);
    expect(
      validatePaidChapterOutput({ chapter: 3, title: 'T', body: 'Your Hour Pillar drives late-life ambition.' }, ev3).valid,
    ).toBe(false);
    // Validator must also enforce guardrails across ALL 8 structured fields/subfields
    expect(
      validatePaidChapterOutput(
        {
          chapter: 1,
          title: 'Favorable Element Guide',
          body: 'Plain overview paragraph without forbidden phrasing inside body.',
        },
        ev3,
      ).valid,
    ).toBe(false);
    expect(
      validatePaidChapterOutput(
        {
          chapter: 2,
          title: 'T',
          coreTakeaway: 'Your strong chart benefits from a favorable element.',
          body: 'Plain overview paragraph without forbidden phrasing inside body.',
        },
        ev3,
      ).valid,
    ).toBe(false);
    expect(
      validatePaidChapterOutput(
        {
          chapter: 3,
          title: 'T',
          evidenceAnchors: ['Hour Pillar: Jia-Zi'],
          body: 'Plain overview paragraph without forbidden phrasing inside body.',
        },
        ev3,
      ).valid,
    ).toBe(false);
    expect(
      validatePaidChapterOutput(
        {
          chapter: 4,
          title: 'T',
          body: 'Plain overview paragraph without forbidden phrasing inside body.',
          subsections: [{ heading: 'Children Palace Focus', content: 'Plain valid subsection body text over 20 chars.' }],
        },
        ev3,
      ).valid,
    ).toBe(false);
    expect(
      validatePaidChapterOutput(
        {
          chapter: 4,
          title: 'T',
          body: 'Plain overview paragraph without forbidden phrasing inside body.',
          subsections: [
            {
              heading: 'Sub',
              content: 'Your Hour Pillar points to late-life resource preservation habits.',
            },
          ],
        },
        ev3,
      ).valid,
    ).toBe(false);
    expect(
      validatePaidChapterOutput(
        {
          chapter: 5,
          title: 'T',
          body: 'Plain overview paragraph without forbidden phrasing inside body.',
          actionableAdvice: ['Consider checking your 10-year luck cycle starting age first.'],
        },
        ev3,
      ).valid,
    ).toBe(false);
    expect(
      validatePaidChapterOutput(
        {
          chapter: 6,
          title: 'T',
          body: 'Plain overview paragraph without forbidden phrasing inside body.',
          reflectionQuestions: ['What does your late-life rhythm suggest?'],
        },
        ev3,
      ).valid,
    ).toBe(false);
    // Minimal legacy v1 chapter & 4-pillar mode allowing "Hour Pillar" while still blocking forbidden patterns
    const ny4 = calculateBaziChart({
      date: { year: 1992, month: 5, day: 14 },
      time: { kind: 'exact', hour: 9, minute: 30 },
      location: { displayName: 'New York, US', countryCode: 'US', ianaTimeZone: 'America/New_York', longitude: -74.006, precision: 'city_center' },
    });
    const ev4 = buildInterpretationEvidence(ny4);
    expect(
      validatePaidChapterOutput(
        { chapter: 1, title: 'Legacy Chapter 1', body: 'Your Hour Pillar complements your Day Master cleanly.' },
        ev4,
      ),
    ).toEqual({ valid: true });
    expect(
      validatePaidChapterOutput(
        { chapter: 1, title: 'T', body: 'Your Hour Pillar has missing luck and needs a lucky element.' },
        ev4,
      ).valid,
    ).toBe(false);

    // 3-Pillar full end-to-end checkout + deterministic fallback generation must succeed cleanly without Hour-Pillar violations
    const prof3Res = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '20.0.1.99' },
        body: JSON.stringify({
          birthInput: {
            date: { year: 1988, month: 11, day: 15 },
            time: { kind: 'range', preset: 'afternoon', startHour: 12, endHour: 18 },
            location: {
              displayName: 'London, GB',
              countryCode: 'GB',
              ianaTimeZone: 'Europe/London',
              longitude: -0.1276,
              precision: 'city_center',
            },
          },
        }),
      }),
    );
    const cookie3 = extractCookieValue(prof3Res, 'iching_vid');
    const prof3 = await prof3Res.json();
    expect(prof3.sellability).toBe('THREE_PILLAR_REPORT_ELIGIBLE');
    const chk3Res = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: cookie3 },
        body: JSON.stringify({ chartId: prof3.chartId, email: 'three-pillar@example.com', threePillarAcknowledged: true }),
      }),
    );
    expect(chk3Res.status).toBe(200);
    const chk3 = await chk3Res.json();
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: `evt_3p_${chk3.orderId}`,
          eventType: 'checkout.session.completed',
          orderIdHint: chk3.orderId,
          stripePaymentIntentId: `pi_3p_${chk3.orderId}`,
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );
    const job3 = await getReportJobByOrderId(chk3.orderId);
    expect(job3?.status).toBe('ready');
    expect(job3?.reportContent?.templateVersion).toBe('paid-v2.0.0');
    expect(job3?.reportContent?.hourPillarOmitted).toBe(true);
    expect(job3?.reportContent?.chapters.map((c) => c.chapter)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    for (const ch of job3!.reportContent!.chapters) {
      expect(validatePaidChapterOutput(ch, ev3)).toEqual({ valid: true });
      expect(ch.title.length).toBeGreaterThan(4);
      expect(ch.body.length).toBeGreaterThan(40);
      expect(ch.coreTakeaway).toBeTruthy();
      expect(ch.evidenceAnchors?.length).toBeGreaterThanOrEqual(2);
      expect(ch.subsections?.length).toBeGreaterThanOrEqual(2);
      expect(ch.actionableAdvice?.length).toBeGreaterThanOrEqual(2);
      expect(ch.reflectionQuestions?.length).toBeGreaterThanOrEqual(ch.chapter === 7 ? 3 : 1);
    }

    // AC-18: Buyer views prompt_v1 sample -> checkout -> prompt upgrades -> paid report still matches locked v1 sample
    const buyer = await createChartAndCheckout('20.0.1.1', 'ac18@example.com');
    const chart = (await getBaziChartById(buyer.chartId))!;
    // Simulate prompt upgrade in free_profiles under a new version
    await upsertFreeProfile({
      chartFingerprint: chart.chartFingerprint,
      promptVersion: 'free-v2.0.0',
      content: {
        headline: 'UPGRADED V2 HEADLINE',
        dayMasterSummary: 'v2 summary text that must NOT replace buyer v1 sample',
        coreStrength: 'v2 strength text over 20 chars long',
        everydayTension: 'v2 tension text over 20 chars long',
        shareCardQuote: 'v2 quote text here',
        sampleChapterTitle: 'v2 sample',
        sampleChapterBody: 'v2 body '.repeat(12),
        hypotheticalScenarioNote: 'Hypothetical v2 note',
      },
    });

    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: 'evt_ac18_paid',
          eventType: 'checkout.session.completed',
          orderIdHint: buyer.orderId,
          stripePaymentIntentId: 'pi_ac18',
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );

    const job = await getReportJobByOrderId(buyer.orderId);
    expect(job?.status).toBe('ready');
    expect(job?.reportContent?.templateVersion).toBe('paid-v2.0.0');
    expect(job?.reportContent?.lockedFreeProfileId).toBe(buyer.freeProfileId);
    expect(job?.reportContent?.chapters.map((c) => c.chapter)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    for (const ch of job!.reportContent!.chapters) {
      expect(validatePaidChapterOutput(ch, ev4)).toEqual({ valid: true });
      expect(ch.coreTakeaway).toBeTruthy();
      expect(ch.evidenceAnchors?.length).toBeGreaterThanOrEqual(2);
      expect(ch.subsections?.length).toBeGreaterThanOrEqual(2);
      expect(ch.actionableAdvice?.length).toBeGreaterThanOrEqual(2);
      expect(ch.reflectionQuestions?.length).toBeGreaterThanOrEqual(ch.chapter === 7 ? 3 : 1);
    }
    const ch3 = job?.reportContent?.chapters.find((c) => c.chapter === 3);
    const v1Sample = await getCachedFreeProfile(chart.chartFingerprint, getFreePromptVersion('en'));
    expect(ch3?.body).toContain(v1Sample!.sampleChapter.body);
  });

  it('AC-07 & AC-28: Webhook replay 3x creates only 1 job; order_id without token is strictly denied', async () => {
    const buyer = await createChartAndCheckout('20.0.1.2', 'ac07@example.com');
    const payload = JSON.stringify({
      eventId: 'evt_ac07_dup',
      eventType: 'checkout.session.completed',
      orderIdHint: buyer.orderId,
      stripePaymentIntentId: 'pi_ac07',
      paymentStatus: 'paid',
      amountTotalCents: 1900,
      currency: 'usd',
    });
    for (let i = 0; i < 3; i++) {
      const r = await postStripeWebhookRoute(
        new Request('http://localhost/api/webhooks/stripe', { method: 'POST', body: payload }),
      );
      expect(r.status).toBe(200);
    }
    const snap = __getCommercialMemorySnapshotForTests();
    expect(snap.jobs.filter((j) => j.orderId === buyer.orderId)).toHaveLength(1);
    expect(__getMemoryLlmLogsForTests().filter((l) => l.refId === buyer.orderId)).toHaveLength(7);

    // AC-28: order_id alone (no cookie/token) is rejected on both status & report endpoints
    const noTokStatus = await getOrderStatusRoute(
      new Request(`http://localhost/api/orders/${buyer.orderId}/status`),
      { params: Promise.resolve({ orderId: buyer.orderId }) },
    );
    expect(noTokStatus.status).toBe(403);

    const noTokReport = await getReportRoute(
      new Request(`http://localhost/api/reports/${buyer.orderId}`),
      { params: Promise.resolve({ orderId: buyer.orderId }) },
    );
    expect(noTokReport.status).toBe(403);
  });

  it('AC-08 & AC-17: Checkpoint resume after crash & Fencing Token blocks stale Worker overwrite', async () => {
    const buyer = await createChartAndCheckout('20.0.1.3', 'ac08@example.com');
    // Payment succeeds without dispatching worker yet
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'x-skip-worker-dispatch': '1' },
        body: JSON.stringify({
          eventId: 'evt_ac08_paid',
          eventType: 'checkout.session.completed',
          orderIdHint: buyer.orderId,
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );
    const job = (await getReportJobByOrderId(buyer.orderId))!;

    // Worker A runs Ch1-3, then fails at Ch4
    const resA = await runReportJobWorker(job.id, { forceFailChapter: 4, maxRetries: 3 });
    expect(resA.status).toBe('retryable');
    const afterA = (await getReportJobByOrderId(buyer.orderId))!;
    expect(Object.keys(afterA.sectionCheckpoints)).toEqual(['ch1', 'ch2', 'ch3']);
    const staleEpoch = resA.epoch!;

    // Worker B takes over (epoch=2) and resumes from Ch4 -> completes Ch4-7 without redoing Ch1-3!
    const logsBeforeB = __getMemoryLlmLogsForTests().filter((l) => l.refId === buyer.orderId).length;
    const resB = await runReportJobWorker(job.id);
    expect(resB.status).toBe('completed');
    expect(resB.epoch).toBeGreaterThan(staleEpoch);
    const logsAfterB = __getMemoryLlmLogsForTests().filter((l) => l.refId === buyer.orderId).length;
    expect(logsAfterB - logsBeforeB).toBe(4); // Only Ch4, Ch5, Ch6, Ch7 ran!

    // AC-17: Stale Worker A wakes up and tries to overwrite Ch3/Ch4 using staleEpoch -> blocked (returns false)
    const staleWrite = await saveReportChapterCheckpoint(job.id, staleEpoch, 'ch4', {
      chapter: 4,
      title: 'STALE',
      body: 'Stale worker overwrite attempt that must be rejected.',
    });
    expect(staleWrite).toBe(false);
    const finalJob = (await getReportJobByOrderId(buyer.orderId))!;
    expect(finalJob.sectionCheckpoints.ch4.title).not.toBe('STALE');
    expect(finalJob.reportContent?.chapters.map((c) => c.chapter)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(finalJob.reportContent?.chapters[0].title).toBe(afterA.sectionCheckpoints.ch1.title);

    // Mixed legacy v1 checkpoints (ch1-ch3 without v2 optional fields) + zombie expired-lease takeover
    const legacyBuyer = await createChartAndCheckout('20.0.1.33', 'legacy-resume@example.com');
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'x-skip-worker-dispatch': '1' },
        body: JSON.stringify({
          eventId: 'evt_legacy_resume',
          eventType: 'checkout.session.completed',
          orderIdHint: legacyBuyer.orderId,
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );
    const legacyJob = (await getReportJobByOrderId(legacyBuyer.orderId))!;
    legacyJob.sectionCheckpoints = {
      ch1: { chapter: 1, title: 'Legacy V1 Ch1', body: 'Legacy minimal chapter 1 body preserved verbatim.' },
      ch2: { chapter: 2, title: 'Legacy V1 Ch2', body: 'Legacy minimal chapter 2 body preserved verbatim.' },
      ch3: { chapter: 3, title: 'Legacy V1 Ch3', body: 'Legacy minimal chapter 3 body preserved verbatim.' },
    };
    // Simulate crashed zombie worker holding an expired lease in `generating` state
    legacyJob.status = 'generating';
    legacyJob.leaseOwner = 'dead_worker';
    legacyJob.leaseEpoch = 5;
    legacyJob.leaseExpiresAt = new Date(Date.now() - 10_000);

    const rescueRes = await runReportJobWorker(legacyJob.id);
    expect(rescueRes.status).toBe('completed');
    expect(rescueRes.epoch).toBe(6);
    const rescued = (await getReportJobByOrderId(legacyBuyer.orderId))!;
    expect(rescued.reportContent?.chapters.map((c) => c.chapter)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(rescued.reportContent?.chapters[0].title).toBe('Legacy V1 Ch1');
    expect(rescued.reportContent?.chapters[3].coreTakeaway).toBeTruthy();
  });

  it('AC-13 & AC-14: Sweeper rescues orphan pending job & recovers browser/webhook out-of-order return', async () => {
    const buyer = await createChartAndCheckout('20.0.1.4', 'ac13@example.com');

    // AC-14: Browser returns BEFORE webhook -> order still unpaid -> status ok (200) but canReadReport=false & no token
    const earlyReturn = await getOrderStatusRoute(
      new Request(`http://localhost/api/orders/${buyer.orderId}/status`, { headers: { cookie: buyer.orderSessCookie } }),
      { params: Promise.resolve({ orderId: buyer.orderId }) },
    );
    expect(earlyReturn.status).toBe(200);
    expect(earlyReturn.headers.get('set-cookie')).toBeNull();

    // AC-13: Webhook commits transaction, crashes before worker dispatch
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'x-skip-worker-dispatch': '1' },
        body: JSON.stringify({
          eventId: 'evt_ac13_paid',
          eventType: 'checkout.session.completed',
          orderIdHint: buyer.orderId,
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );

    // Backdate job.createdAt by 70 seconds to simulate >60s orphan window
    const job = (await getReportJobByOrderId(buyer.orderId))!;
    job.createdAt = new Date(Date.now() - 70_000);

    const sweepRes = await getCronSweeperRoute(new Request('http://localhost/api/cron/sweeper'));
    expect(sweepRes.status).toBe(200);
    const sweepData = await sweepRes.json();
    expect(sweepData.jobsProcessed).toBe(1);
    expect(__getEmailLogsForTests()).toHaveLength(1);

    // AC-14: Browser now polls status -> gets formal browser token cookie -> reads report!
    const readyReturn = await getOrderStatusRoute(
      new Request(`http://localhost/api/orders/${buyer.orderId}/status`, { headers: { cookie: buyer.orderSessCookie } }),
      { params: Promise.resolve({ orderId: buyer.orderId }) },
    );
    const rtokCookie = extractCookieValue(readyReturn, 'iching_rtok');
    expect(rtokCookie).toContain('iching_rtok=');

    const repRes = await getReportRoute(
      new Request(`http://localhost/api/reports/${buyer.orderId}`, { headers: { cookie: rtokCookie } }),
      { params: Promise.resolve({ orderId: buyer.orderId }) },
    );
    expect(repRes.status).toBe(200);
    const repData = await repRes.json();
    expect(repData.report.chapters).toHaveLength(7);

    // Email atomic claim lock prevents duplicate delivery if swept twice
    const { emailIds } = { emailIds: __getCommercialMemorySnapshotForTests().emails.map((e) => e.id) };
    const dupClaim = await deliverClaimedReportEmail(emailIds[0]);
    expect(dupClaim).toBe(false);
    expect(__getEmailLogsForTests()).toHaveLength(1);
  });

  it('AC-15 & AC-21: Out-of-order refunds (Full refund BEFORE paid stays revoked; Partial refund BEFORE paid stays active)', async () => {
    // AC-15: Full refund arrives BEFORE checkout.session.completed
    const fullBuyer = await createChartAndCheckout('20.0.1.5', 'ac15@example.com');
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        body: JSON.stringify({
          eventId: 'evt_ac15_refund_first',
          eventType: 'charge.refunded',
          orderIdHint: fullBuyer.orderId,
          stripePaymentIntentId: 'pi_ac15',
          refundedCentsTotal: 1900,
        }),
      }),
    );
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        body: JSON.stringify({
          eventId: 'evt_ac15_paid_late',
          eventType: 'checkout.session.completed',
          orderIdHint: fullBuyer.orderId,
          stripePaymentIntentId: 'pi_ac15',
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );
    const fullOrder = (await getOrderById(fullBuyer.orderId))!;
    expect(fullOrder.entitlementStatus).toBe('revoked_refund');
    expect(await getReportJobByOrderId(fullBuyer.orderId)).toBeNull();

    // AC-21: Partial refund ($5.00) arrives BEFORE checkout.session.completed ($19.99) -> keeps active entitlement!
    const partBuyer = await createChartAndCheckout('20.0.1.6', 'ac21@example.com');
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        body: JSON.stringify({
          eventId: 'evt_ac21_partial_first',
          eventType: 'charge.refunded',
          orderIdHint: partBuyer.orderId,
          stripePaymentIntentId: 'pi_ac21',
          refundedCentsTotal: 500,
        }),
      }),
    );
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        body: JSON.stringify({
          eventId: 'evt_ac21_paid_late',
          eventType: 'checkout.session.completed',
          orderIdHint: partBuyer.orderId,
          stripePaymentIntentId: 'pi_ac21',
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );
    const partOrder = (await getOrderById(partBuyer.orderId))!;
    expect(partOrder.paymentStatus).toBe('partially_refunded');
    expect(partOrder.refundedCents).toBe(500);
    expect(partOrder.entitlementStatus).toBe('active');
    const partJob = (await getReportJobByOrderId(partBuyer.orderId))!;
    expect(partJob.status).toBe('ready');
  });

  it('AC-16 & AC-22: Refund mid-generation stops delivery; Dispute mid-generation pauses & resumes on win', async () => {
    // AC-22: Dispute during Ch4 -> paused_dispute -> won -> resumes from Ch4
    const dispBuyer = await createChartAndCheckout('20.0.1.7', 'ac22@example.com');
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'x-skip-worker-dispatch': '1' },
        body: JSON.stringify({
          eventId: 'evt_ac22_paid',
          eventType: 'checkout.session.completed',
          orderIdHint: dispBuyer.orderId,
          stripePaymentIntentId: 'pi_ac22',
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );
    const dispJob = (await getReportJobByOrderId(dispBuyer.orderId))!;
    await runReportJobWorker(dispJob.id, {
      onBeforeWriteChapter: async (ch) => {
        if (ch === 4) {
          // Dispute arrives right before Ch4 writes
          await postStripeWebhookRoute(
            new Request('http://localhost/api/webhooks/stripe', {
              method: 'POST',
              body: JSON.stringify({
                eventId: 'evt_ac22_dispute_open',
                eventType: 'charge.dispute.created',
                orderIdHint: dispBuyer.orderId,
                stripePaymentIntentId: 'pi_ac22',
              }),
            }),
          );
        }
      },
    });
    const pausedJob = (await getReportJobByOrderId(dispBuyer.orderId))!;
    expect(pausedJob.status).toBe('paused_dispute');
    expect(Object.keys(pausedJob.sectionCheckpoints)).toEqual(['ch1', 'ch2', 'ch3']);

    // Merchant wins dispute -> resumes and finishes Ch4-7!
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        body: JSON.stringify({
          eventId: 'evt_ac22_dispute_won',
          eventType: 'charge.dispute.closed',
          orderIdHint: dispBuyer.orderId,
          stripePaymentIntentId: 'pi_ac22',
          disputeStatus: 'won',
        }),
      }),
    );
    const wonJob = (await getReportJobByOrderId(dispBuyer.orderId))!;
    expect(wonJob.status).toBe('ready');
    expect(wonJob.reportContent?.chapters).toHaveLength(7);

    // AC-16: Refund mid-generation cancels job & blocks /recover
    const refBuyer = await createChartAndCheckout('20.0.1.8', 'ac16@example.com');
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'x-skip-worker-dispatch': '1' },
        body: JSON.stringify({
          eventId: 'evt_ac16_paid',
          eventType: 'checkout.session.completed',
          orderIdHint: refBuyer.orderId,
          stripePaymentIntentId: 'pi_ac16',
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );
    const refJob = (await getReportJobByOrderId(refBuyer.orderId))!;
    await runReportJobWorker(refJob.id, {
      onBeforeWriteChapter: async (ch) => {
        if (ch === 5) {
          await postStripeWebhookRoute(
            new Request('http://localhost/api/webhooks/stripe', {
              method: 'POST',
              body: JSON.stringify({
                eventId: 'evt_ac16_refund_mid',
                eventType: 'charge.refunded',
                orderIdHint: refBuyer.orderId,
                stripePaymentIntentId: 'pi_ac16',
                refundedCentsTotal: 1900,
              }),
            }),
          );
        }
      },
    });
    const cancelledJob = (await getReportJobByOrderId(refBuyer.orderId))!;
    expect(cancelledJob.status).toBe('cancelled_entitlement');
    __resetEmailLogsForTests();
    await postRecoverRoute(
      new Request('http://localhost/api/recover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '20.0.1.8' },
        body: JSON.stringify({ email: 'ac16@example.com' }),
      }),
    );
    expect(__getEmailLogsForTests()).toHaveLength(0);
  });

  it('AC-23 & AC-24: Exhausted retries enter failed_terminal with self-refund & ops rerun mutex; user deletion blocks in-flight job', async () => {
    // AC-23: 3 failures -> failed_terminal -> buyer self-refunds -> ops rerun rejected!
    const failBuyer = await createChartAndCheckout('20.0.1.9', 'ac23@example.com');
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'x-skip-worker-dispatch': '1' },
        body: JSON.stringify({
          eventId: 'evt_ac23_paid',
          eventType: 'checkout.session.completed',
          orderIdHint: failBuyer.orderId,
          stripePaymentIntentId: 'pi_ac23',
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );
    const job = (await getReportJobByOrderId(failBuyer.orderId))!;
    for (let attempt = 0; attempt < 3; attempt++) {
      await runReportJobWorker(job.id, { forceFailChapter: 6, maxRetries: 3 });
    }
    const termJob = (await getReportJobByOrderId(failBuyer.orderId))!;
    expect(termJob.status).toBe('failed_terminal');

    const statusRes = await getOrderStatusRoute(
      new Request(`http://localhost/api/orders/${failBuyer.orderId}/status`, { headers: { cookie: failBuyer.orderSessCookie } }),
      { params: Promise.resolve({ orderId: failBuyer.orderId }) },
    );
    expect((await statusRes.json()).canSelfRefund).toBe(true);

    const refRes = await postRefundRoute(
      new Request(`http://localhost/api/orders/${failBuyer.orderId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: failBuyer.orderSessCookie },
        body: JSON.stringify({ action: 'refund' }),
      }),
      { params: Promise.resolve({ orderId: failBuyer.orderId }) },
    );
    expect(refRes.status).toBe(200);
    const refJson = await refRes.json();
    expect(refJson.mode).toBe('automated');
    expect(refJson.paymentStatus).toBe('fully_refunded');
    expect(refJson.entitlementStatus).toBe('revoked_refund');

    // Mutex: Ops rerun cannot revive a refunded order
    const rerunAttempt = await manualRerunReportJob(failBuyer.orderId);
    expect(rerunAttempt.ok).toBe(false);

    // AC-24: User deletes data while Ch7 is in flight -> old worker cannot write, emails/recover blocked, free_profiles cache preserved
    const delBuyer = await createChartAndCheckout('20.0.1.10', 'ac24@example.com');
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'x-skip-worker-dispatch': '1' },
        body: JSON.stringify({
          eventId: 'evt_ac24_paid',
          eventType: 'checkout.session.completed',
          orderIdHint: delBuyer.orderId,
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );
    const delJob = (await getReportJobByOrderId(delBuyer.orderId))!;
    __resetEmailLogsForTests();
    await runReportJobWorker(delJob.id, {
      onBeforeWriteChapter: async (ch) => {
        if (ch === 7) {
          await postPrivacyDeleteRoute(
            new Request('http://localhost/api/privacy/delete', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '20.0.1.10' },
              body: JSON.stringify({ email: 'ac24@example.com' }),
            }),
          );
          const mail = __getEmailLogsForTests().find((m) => m.kind === 'privacy_delete_confirm');
          const m = mail?.html.match(/confirm_token=([a-f0-9]+)/);
          expect(m?.[1]).toBeTruthy();
          const confirmRes = await postPrivacyConfirmRoute(
            new Request('http://localhost/api/privacy/delete/confirm', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ token: m![1] }),
            }),
          );
          expect(confirmRes.status).toBe(200);
        }
      },
    });

    const purgedOrder = (await getOrderById(delBuyer.orderId))!;
    const purgedJob = (await getReportJobByOrderId(delBuyer.orderId))!;
    expect(purgedOrder.deletedAt).not.toBeNull();
    expect(purgedOrder.entitlementStatus).toBe('revoked_deleted');
    expect(purgedJob.status).toBe('cancelled_deleted');
    expect(purgedJob.reportContent).toBeNull();
    expect(Object.keys(purgedJob.sectionCheckpoints)).toHaveLength(0);

    // Recover email finds zero active orders
    __resetEmailLogsForTests();
    await postRecoverRoute(
      new Request('http://localhost/api/recover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '20.0.1.11' },
        body: JSON.stringify({ email: 'ac24@example.com' }),
      }),
    );
    expect(__getEmailLogsForTests()).toHaveLength(0);
  });
});
