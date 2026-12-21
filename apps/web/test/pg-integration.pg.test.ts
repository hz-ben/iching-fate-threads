import { buildInterpretationEvidence, calculateBaziChart } from '@iching/core';
import { eq, inArray } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { getDb } from '../src/db/client';
import * as schema from '../src/db/schema';
import { deleteUserAccountCompletely } from '../src/lib/auth/account-delete';
import { requestEmailOtp, verifyAndConsumeEmailOtp } from '../src/lib/auth/otp';
import {
  createAuthSession,
  findOrCreateUserByEmail,
  getUserBySessionToken,
} from '../src/lib/auth/session';
import { __getEmailLogsForTests, __resetEmailLogsForTests } from '../src/lib/email';
import { __resetRateLimiterForTests } from '../src/lib/guardrails';
import { createOrReuseIChingSession } from '../src/lib/iching-store';
import { createProfile } from '../src/lib/profiles-store';
import { insertBaziChart, upsertFreeProfile } from '../src/lib/store';
import {
  applyPaymentLifecycleEvent,
  createOrder,
  findActiveOrderForChartProduct,
  getOrderById,
  getReportJobByOrderId,
  markOrderRefundRequested,
  revertRefundAttempt,
  tryAcquireRefundAttempt,
} from '../src/lib/store-commercial';

const hasRealDb = Boolean(process.env.DATABASE_URL?.trim());
const describePg = hasRealDb ? describe : describe.skip;

const SAMPLE_BIRTH = {
  date: { year: 1992, month: 5, day: 14 },
  time: { kind: 'exact' as const, hour: 9, minute: 30 },
  location: {
    displayName: 'New York, US',
    countryCode: 'US',
    ianaTimeZone: 'America/New_York',
    longitude: -74.006,
    precision: 'city_center' as const,
  },
};

describePg('Real PostgreSQL Integration Suite (P0/P1/AC Coverage)', () => {
  const createdUserIds: string[] = [];
  const createdChartIds: string[] = [];
  const createdOrderIds: string[] = [];
  const createdReadingIds: string[] = [];
  const createdEmails: string[] = [];
  const createdEventIds: string[] = [];
  const createdFpIds: string[] = [];

  afterEach(async () => {
    const db = getDb();
    if (!db) return;
    if (createdOrderIds.length) {
      await db.delete(schema.paymentRefunds).where(inArray(schema.paymentRefunds.orderId, createdOrderIds));
      await db.delete(schema.emailDeliveries).where(inArray(schema.emailDeliveries.orderId, createdOrderIds));
      await db.delete(schema.reportAccessTokens).where(inArray(schema.reportAccessTokens.orderId, createdOrderIds));
      await db.delete(schema.reportJobs).where(inArray(schema.reportJobs.orderId, createdOrderIds));
      await db.delete(schema.orders).where(inArray(schema.orders.id, createdOrderIds));
      createdOrderIds.length = 0;
    }
    if (createdEventIds.length) {
      await db.delete(schema.paymentWebhookEvents).where(inArray(schema.paymentWebhookEvents.eventId, createdEventIds));
      createdEventIds.length = 0;
    }
    if (createdUserIds.length) {
      await db.delete(schema.profiles).where(inArray(schema.profiles.ownerUserId, createdUserIds));
    }
    if (createdReadingIds.length) {
      await db.delete(schema.ichingReadings).where(inArray(schema.ichingReadings.id, createdReadingIds));
      createdReadingIds.length = 0;
    }
    if (createdChartIds.length) {
      await db.delete(schema.baziCharts).where(inArray(schema.baziCharts.id, createdChartIds));
      createdChartIds.length = 0;
    }
    if (createdUserIds.length) {
      await db.delete(schema.authSessions).where(inArray(schema.authSessions.userId, createdUserIds));
      await db.delete(schema.authIdentities).where(inArray(schema.authIdentities.userId, createdUserIds));
      await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds));
      createdUserIds.length = 0;
    }
    if (createdEmails.length) {
      await db.delete(schema.emailOtpChallenges).where(inArray(schema.emailOtpChallenges.email, createdEmails));
      createdEmails.length = 0;
    }
    if (createdFpIds.length) {
      await db.delete(schema.freeProfiles).where(inArray(schema.freeProfiles.id, createdFpIds));
      createdFpIds.length = 0;
    }
    __resetEmailLogsForTests();
    __resetRateLimiterForTests();
  });

  async function seedChartAndFreeProfile(userId: string | null, tag: string) {
    const chart = calculateBaziChart(SAMPLE_BIRTH);
    const evidence = buildInterpretationEvidence(chart);
    const fp = await upsertFreeProfile({
      chartFingerprint: `${chart.chartFingerprint}_${tag}`,
      promptVersion: `pg-test-${tag}`,
      content: {
        headline: 'h',
        dayMasterSummary: 'd',
        coreStrength: 'c',
        everydayTension: 'e',
        shareCardQuote: 'q',
        sampleChapterTitle: 't',
        sampleChapterBody: 'b',
        hypotheticalScenarioNote: 'n',
      },
    });
    createdFpIds.push(fp.id);
    const stored = await insertBaziChart({
      userId,
      visitorTokenHash: `vh_${tag}`,
      inputSnapshot: SAMPLE_BIRTH,
      chart,
      evidence,
    });
    createdChartIds.push(stored.id);
    return { chart: stored, fp };
  }

  it('P1-1 & AC-05: Concurrent wrong OTP guesses exhaust 5 attempts atomically in PostgreSQL; concurrent valid guesses succeed once', async () => {
    const tag = `${Date.now()}_otp`;
    const email1 = `pg_otp_brute_${tag}@example.com`;
    createdEmails.push(email1);

    const req1 = await requestEmailOtp({ email: email1, ip: '10.1.1.1', locale: 'en' });
    expect(req1.ok).toBe(true);
    const mail1 = __getEmailLogsForTests().find((m) => m.to === email1 && m.kind === 'auth_otp')!;
    const realCode1 = mail1.html.match(/<strong>(\d{6})<\/strong>/)![1];
    const wrongCode = realCode1 === '000000' ? '111111' : '000000';

    // Fire 10 concurrent wrong guesses -> attempts cap at 5; subsequent real code MUST be rejected!
    await Promise.all(
      Array.from({ length: 10 }, () => verifyAndConsumeEmailOtp({ email: email1, code: wrongCode })),
    );
    const afterBrute = await verifyAndConsumeEmailOtp({ email: email1, code: realCode1 });
    expect(afterBrute.ok).toBe(false);
    if (!afterBrute.ok) {
      expect(afterBrute.reason).toBe('too_many_attempts');
    }

    // Fire 5 concurrent valid guesses -> exactly 1 succeeds
    const email2 = `pg_otp_race_${tag}@example.com`;
    createdEmails.push(email2);
    await requestEmailOtp({ email: email2, ip: '10.1.1.2', locale: 'en' });
    const mail2 = __getEmailLogsForTests().find((m) => m.to === email2 && m.kind === 'auth_otp')!;
    const realCode2 = mail2.html.match(/<strong>(\d{6})<\/strong>/)![1];

    const raceResults = await Promise.all(
      Array.from({ length: 5 }, () => verifyAndConsumeEmailOtp({ email: email2, code: realCode2 })),
    );
    expect(raceResults.filter((r) => r.ok)).toHaveLength(1);
  });

  it('P1-2, AC-06, AC-08, AC-14 & P2-1: Concurrent webhooks, unmatched_retry replay, partial refund sum, cross-provider rejection, and atomic markOrderRefundRequested in PG', async () => {
    const db = getDb()!;
    const tag = `${Date.now()}_pay`;
    const { chart, fp } = await seedChartAndFreeProfile(null, tag);

    const order = await createOrder({
      chartId: chart.id,
      freeProfileId: fp.id,
      email: `pg_pay_${tag}@example.com`,
      orderSessionToken: 'os_pg_1',
      orderSource: 'purchase',
      paymentProvider: 'creem',
      amountCents: 1999,
    });
    createdOrderIds.push(order.id);

    const txId = `tx_pg_${tag}`;
    const evEarly = `evt_pg_early_${tag}`;
    const evPaid = `evt_pg_paid_${tag}`;
    const evRef2 = `evt_pg_ref2_${tag}`;
    const evCross = `evt_pg_cross_${tag}`;
    createdEventIds.push(evEarly, evPaid, evRef2, evCross);

    // 1. Out-of-order partial refund ($10.00) arrives before checkout.completed
    const rEarly = await applyPaymentLifecycleEvent({
      provider: 'creem',
      eventId: evEarly,
      eventType: 'refund.created',
      kind: 'refund_updated',
      providerPaymentId: txId,
      providerRefundId: `ref_pg1_${tag}`,
      refundDeltaCents: 1000,
    });
    expect(rEarly.outcome).toBe('unmatched_retry');

    // 2. checkout.completed arrives -> links txId and auto-replays evEarly inside PG
    const rPaid = await applyPaymentLifecycleEvent({
      provider: 'creem',
      eventId: evPaid,
      eventType: 'checkout.completed',
      kind: 'checkout_completed',
      orderIdHint: order.id,
      providerCheckoutId: `ch_pg_${tag}`,
      providerPaymentId: txId,
      paid: true,
      amountTotalCents: 1999,
      currency: 'usd',
    });
    expect(rPaid.outcome).toBe('processed');
    let cur = (await getOrderById(order.id))!;
    expect(cur.paymentStatus).toBe('partially_refunded');
    expect(cur.refundedCents).toBe(1000);
    expect(cur.entitlementStatus).toBe('active');

    // 3. Cross-provider stripe webhook targeting creem order is rejected (P2-1)
    const cross = await applyPaymentLifecycleEvent({
      provider: 'stripe',
      eventId: evCross,
      eventType: 'charge.dispute.closed',
      kind: 'dispute_closed',
      orderIdHint: order.id,
      disputeStatus: 'won',
    });
    expect(cross.outcome).toBe('ignored');

    // 4. Second partial refund ($9.99) -> sums to 1999 -> fully_refunded + revoked_refund
    await applyPaymentLifecycleEvent({
      provider: 'creem',
      eventId: evRef2,
      eventType: 'refund.created',
      kind: 'refund_updated',
      orderIdHint: order.id,
      providerPaymentId: txId,
      providerRefundId: `ref_pg2_${tag}`,
      refundDeltaCents: 999,
    });

    // 5. P1-2: markOrderRefundRequested on fully_refunded order MUST NOT overwrite refundedCents or reactivate
    await markOrderRefundRequested(order.id);
    cur = (await getOrderById(order.id))!;
    expect(cur.refundedCents).toBe(1999);
    expect(cur.paymentStatus).toBe('fully_refunded');
    expect(cur.entitlementStatus).toBe('revoked_refund');

    const job = (await getReportJobByOrderId(order.id))!;
    expect(job.status).toBe('cancelled_entitlement');

    const refundRows = await db
      .select()
      .from(schema.paymentRefunds)
      .where(eq(schema.paymentRefunds.orderId, order.id));
    expect(refundRows).toHaveLength(2);
  });

  it('P1-3, P2-7 & AC-11: Account deletion in PG scrubs chart_snapshot PII, clears OTP challenges, randomizes email, and isolates axb@example.com', async () => {
    const db = getDb()!;
    const tag = `${Date.now()}_del`;
    const emailUnderscore = `pg_a_b_${tag}@example.com`;
    const emailSimilar = `pg_axb_${tag}@example.com`;
    createdEmails.push(emailUnderscore, emailSimilar);

    const userA = await findOrCreateUserByEmail(emailUnderscore, 'zh');
    const userB = await findOrCreateUserByEmail(emailSimilar, 'en');
    createdUserIds.push(userA.id, userB.id);

    const { rawToken: sessA } = await createAuthSession(userA.id);
    await requestEmailOtp({ email: emailUnderscore, ip: '10.2.2.1', locale: 'zh' });

    const { chart: chartA } = await seedChartAndFreeProfile(userA.id, `${tag}_a`);
    const actorA = { userId: userA.id, email: userA.email, visitorTokenHash: null, role: 'user' as const };
    await createProfile(actorA, { label: 'Self', isPrimary: true, latestChartId: chartA.id });

    const { session: readingA } = await createOrReuseIChingSession({
      userId: userA.id,
      visitorTokenHash: `vh_${tag}_a`,
      questionText: 'Sensitive PG question text to purge',
    });
    createdReadingIds.push(readingA.id);

    // Similar user axb owns an active order that MUST remain untouched
    const { chart: chartB, fp: fpB } = await seedChartAndFreeProfile(userB.id, `${tag}_b`);
    const orderB = await createOrder({
      userId: userB.id,
      chartId: chartB.id,
      freeProfileId: fpB.id,
      email: emailSimilar,
      orderSessionToken: 'os_b',
      orderSource: 'purchase',
      paymentProvider: 'creem',
      amountCents: 1999,
    });
    createdOrderIds.push(orderB.id);

    const summary = await deleteUserAccountCompletely(userA.id);
    expect(summary).toMatchObject({
      ok: true,
      deletedOrders: 0,
      deletedProfiles: 1,
      deletedCharts: 1,
      deletedReadings: 1,
    });

    // Session revoked
    expect(await getUserBySessionToken(sessA)).toBeNull();

    // OTP challenges deleted
    const otpRows = await db
      .select()
      .from(schema.emailOtpChallenges)
      .where(eq(schema.emailOtpChallenges.email, emailUnderscore));
    expect(otpRows).toHaveLength(0);

    // chart_snapshot & evidence_snapshot completely scrubbed (no civilDateTime / longitude / timezone)
    const [chartRow] = await db
      .select()
      .from(schema.baziCharts)
      .where(eq(schema.baziCharts.id, chartA.id));
    expect(chartRow.deletedAt).not.toBeNull();
    expect(chartRow.inputSnapshot).toBeNull();
    expect(chartRow.basisSnapshot).toBeNull();
    expect(JSON.stringify(chartRow.chartSnapshot)).not.toContain('civilDateTime');
    expect(JSON.stringify(chartRow.chartSnapshot)).not.toContain('America/New_York');
    expect(JSON.stringify(chartRow.evidenceSnapshot)).not.toContain('1992-05-14');

    // Similar user axb order is untouched
    const curOrderB = await getOrderById(orderB.id);
    expect(curOrderB?.deletedAt).toBeNull();
    expect(curOrderB?.email).toBe(emailSimilar);
  });

  it('P2-8 & P2-9: Concurrent I Ching idempotency produces 1 PG row and orders.product_type queries cleanly in SQL', async () => {
    const db = getDb()!;
    const tag = `${Date.now()}_p289`;
    const email = `pg_p289_${tag}@example.com`;
    createdEmails.push(email);
    const user = await findOrCreateUserByEmail(email, 'en');
    createdUserIds.push(user.id);

    // 1. P2-8: Fire 5 concurrent createOrReuseIChingSession with identical idempotencyKey -> partial unique index enforces 1 row
    const idempKey = `conc_idemp_${tag}`;
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        createOrReuseIChingSession({
          userId: user.id,
          visitorTokenHash: `vh_${tag}`,
          questionText: 'Concurrent idempotency test',
          idempotencyKey: idempKey,
        }),
      ),
    );
    const uniqueIds = new Set(results.map((r) => r.session.id));
    expect(uniqueIds.size).toBe(1);
    const readingId = results[0].session.id;
    createdReadingIds.push(readingId);

    // 2. P2-9: Dedicated orders.product_type column query via findActiveOrderForChartProduct
    const { chart, fp } = await seedChartAndFreeProfile(user.id, tag);
    const order = await createOrder({
      userId: user.id,
      chartId: chart.id,
      freeProfileId: fp.id,
      email,
      orderSessionToken: `os_${tag}`,
      orderSource: 'purchase',
      productType: 'timing_almanac',
      paymentProvider: 'creem',
      amountCents: 1299,
    });
    createdOrderIds.push(order.id);
    expect(order.productType).toBe('timing_almanac');

    await applyPaymentLifecycleEvent({
      provider: 'creem',
      eventId: `evt_p29_${tag}`,
      eventType: 'checkout.completed',
      kind: 'checkout_completed',
      orderIdHint: order.id,
      providerPaymentId: `tx_p29_${tag}`,
      paid: true,
      amountTotalCents: 1299,
      currency: 'usd',
    });
    createdEventIds.push(`evt_p29_${tag}`);

    const [dbOrderRow] = await db
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.id, order.id));
    expect(dbOrderRow.productType).toBe('timing_almanac');

    expect(await findActiveOrderForChartProduct(user.id, chart.id, 'natal_blueprint')).toBeNull();
    const almanacOrder = await findActiveOrderForChartProduct(user.id, chart.id, 'timing_almanac');
    expect(almanacOrder?.id).toBe(order.id);
  });

  it('Paddle PG constraint, disputed_won -> markOrderRefundRequested, tryAcquireRefundAttempt & refund_rejected', async () => {
    const tag = `${Date.now()}_paddle`;
    const { chart, fp } = await seedChartAndFreeProfile(null, tag);

    const order = await createOrder({
      chartId: chart.id,
      freeProfileId: fp.id,
      email: `pg_paddle_${tag}@example.com`,
      orderSessionToken: `os_pdl_${tag}`,
      orderSource: 'purchase',
      paymentProvider: 'paddle',
      amountCents: 1999,
    });
    createdOrderIds.push(order.id);

    const txnId = `txn_pg_${tag}`;
    const evPaid = `evt_pdl_paid_${tag}`;
    const evCbOpen = `evt_pdl_cb_open_${tag}`;
    const evCbWon = `evt_pdl_cb_won_${tag}`;
    const evRejected = `evt_pdl_rej_${tag}`;
    createdEventIds.push(evPaid, evCbOpen, evCbWon, evRejected);

    await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: evPaid,
      eventType: 'transaction.completed',
      kind: 'checkout_completed',
      orderIdHint: order.id,
      providerCheckoutId: txnId,
      providerPaymentId: txnId,
      paid: true,
      amountTotalCents: 1999,
      currency: 'usd',
    });

    await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: evCbOpen,
      eventType: 'adjustment.created',
      kind: 'dispute_opened',
      providerPaymentId: txnId,
      disputeStatus: 'open',
    });
    await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: evCbWon,
      eventType: 'adjustment.updated',
      kind: 'dispute_closed',
      providerPaymentId: txnId,
      disputeStatus: 'won',
    });
    expect((await getOrderById(order.id))?.paymentStatus).toBe('disputed_won');

    const acquired = await tryAcquireRefundAttempt(order.id);
    expect(acquired.acquired).toBe(true);
    expect((await getOrderById(order.id))?.paymentStatus).toBe('refund_requested');

    const secondAttempt = await tryAcquireRefundAttempt(order.id);
    expect(secondAttempt.acquired).toBe(false);

    // Rejected adjustment webhook restores paid/partially_refunded; revertRefundAttempt also restores prev status
    await revertRefundAttempt(order.id, 'disputed_won');
    expect((await getOrderById(order.id))?.paymentStatus).toBe('disputed_won');

    await markOrderRefundRequested(order.id);
    expect((await getOrderById(order.id))?.paymentStatus).toBe('refund_requested');

    await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: evRejected,
      eventType: 'adjustment.updated',
      kind: 'refund_rejected',
      providerPaymentId: txnId,
    });
    expect((await getOrderById(order.id))?.paymentStatus).toBe('paid');
  });
});
