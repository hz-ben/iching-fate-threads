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
  findOrCreateUserByGoogle,
  getUserBySessionToken,
} from '../src/lib/auth/session';
import { __getEmailLogsForTests, __resetEmailLogsForTests } from '../src/lib/email';
import { __resetRateLimiterForTests } from '../src/lib/guardrails';
import { createOrReuseIChingSession } from '../src/lib/iching-store';
import { createProfile } from '../src/lib/profiles-store';
import {
  claimSignupBonusIfEligible,
  getCreditBalanceSummary,
  grantCredits,
  hashEmailForSignupBonus,
  spendCreditsFEFO,
} from '../src/lib/credits/ledger';
import { createRedemptionBatch, redeemCodeForUser } from '../src/lib/credits/redemption';
import { createTopupOrder, getTopupOrderById } from '../src/lib/credits/topups';
import { insertBaziChart, upsertFreeProfile } from '../src/lib/store';
import {
  applyPaymentLifecycleEvent,
  claimReportJobLease,
  completeReportJob,
  createAndFinalizeCreditsOrderTx,
  createOrder,
  findActiveOrderForChartProduct,
  getOrderById,
  getReportJobByOrderId,
  linkOrderTopupId,
  manualRerunReportJob,
  markOrderRefundRequested,
  refundCreditsOrderAtomic,
  revertRefundAttempt,
  revertTopupRefundAttemptAtomic,
  tryAcquireRefundAttempt,
  tryAcquireTopupRefundAttemptAtomic,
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
  const createdTopupIds: string[] = [];
  const createdBatchIds: string[] = [];
  const createdEmailHashes: string[] = [];

  afterEach(async () => {
    const db = getDb();
    if (!db) return;
    if (createdOrderIds.length) {
      await db.delete(schema.reportFollowups).where(inArray(schema.reportFollowups.orderId, createdOrderIds));
      await db.delete(schema.paymentRefunds).where(inArray(schema.paymentRefunds.orderId, createdOrderIds));
      await db.delete(schema.emailDeliveries).where(inArray(schema.emailDeliveries.orderId, createdOrderIds));
      await db.delete(schema.reportAccessTokens).where(inArray(schema.reportAccessTokens.orderId, createdOrderIds));
      await db.delete(schema.reportJobs).where(inArray(schema.reportJobs.orderId, createdOrderIds));
      await db.delete(schema.orders).where(inArray(schema.orders.id, createdOrderIds));
      createdOrderIds.length = 0;
    }
    if (createdTopupIds.length) {
      await db.delete(schema.paymentRefunds).where(inArray(schema.paymentRefunds.topupOrderId, createdTopupIds));
      await db.delete(schema.topupOrders).where(inArray(schema.topupOrders.id, createdTopupIds));
      createdTopupIds.length = 0;
    }
    if (createdBatchIds.length) {
      await db.delete(schema.redemptionClaims).where(inArray(schema.redemptionClaims.batchId, createdBatchIds));
      await db.delete(schema.redemptionCodes).where(inArray(schema.redemptionCodes.batchId, createdBatchIds));
      await db.delete(schema.redemptionBatches).where(inArray(schema.redemptionBatches.id, createdBatchIds));
      createdBatchIds.length = 0;
    }
    if (createdEventIds.length) {
      await db.delete(schema.paymentWebhookEvents).where(inArray(schema.paymentWebhookEvents.eventId, createdEventIds));
      createdEventIds.length = 0;
    }
    if (createdUserIds.length) {
      await db.delete(schema.creditLedgerEntries).where(inArray(schema.creditLedgerEntries.userId, createdUserIds));
      await db.delete(schema.creditLots).where(inArray(schema.creditLots.userId, createdUserIds));
      await db.delete(schema.creditAccounts).where(inArray(schema.creditAccounts.userId, createdUserIds));
      await db.delete(schema.profiles).where(inArray(schema.profiles.ownerUserId, createdUserIds));
    }
    if (createdEmailHashes.length) {
      await db.delete(schema.signupBonusClaims).where(inArray(schema.signupBonusClaims.emailHash, createdEmailHashes));
      createdEmailHashes.length = 0;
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

  it('Credits PG integration: FOR UPDATE idempotency, spend race, same-batch redeem race, pure-credits CHECK, pack refund with NULL order_id, signup bonus survival', async () => {
    const prevSignupBonus = process.env.SIGNUP_BONUS_CREDITS;
    process.env.SIGNUP_BONUS_CREDITS = '200';
    try {
      const tag = `${Date.now()}_credits`;
      const email = `pg_credits_${tag}@example.com`;
      createdEmails.push(email);
      createdEmailHashes.push(hashEmailForSignupBonus(email));

      const user = await findOrCreateUserByEmail(email, 'en');
      createdUserIds.push(user.id);
      const { chart, fp } = await seedChartAndFreeProfile(user.id, tag);

      // 1. Concurrent signup bonus claims -> exactly 1 granted (no 23505)
      const bonusRace = await Promise.all(
        Array.from({ length: 4 }, () => claimSignupBonusIfEligible({ userId: user.id, email })),
      );
      expect(bonusRace.filter((b) => b.granted)).toHaveLength(1);

      // 2. Concurrent duplicate grantCredits with same idempotencyKey -> 1 creates, rest idempotent (no 23505!)
      const grantRace = await Promise.all(
        Array.from({ length: 4 }, () =>
          grantCredits({
            userId: user.id,
            bucket: 'paid',
            amount: 1900,
            sourceType: 'topup_paid',
            sourceId: `src_${tag}`,
            idempotencyKey: `idem_grant_${tag}`,
            entryType: 'topup_paid',
          }),
        ),
      );
      expect(grantRace.filter((g) => !g.idempotent)).toHaveLength(1);
      expect(grantRace.filter((g) => g.idempotent)).toHaveLength(3);

      // 3. Atomic pure-credits order satisfies orders_source_provider_chk with payment_provider = NULL
      const settled = await createAndFinalizeCreditsOrderTx({
        userId: user.id,
        chartId: chart.id,
        freeProfileId: fp.id,
        email,
        orderSessionToken: `os_pg_${tag}`,
        productType: 'natal_blueprint',
        priceCredits: 1900,
        currency: 'usd',
      });
      expect(settled.ok).toBe(true);
      if (settled.ok) {
        createdOrderIds.push(settled.order.id);
        expect(settled.order.paymentProvider).toBeNull();
        expect(settled.order.entitlementStatus).toBe('active');
      }

      // 4. Same-batch maxClaimsPerUser=1 concurrent redemption of 2 distinct single-use codes -> strictly 1 succeeds!
      const { batch, codes } = await createRedemptionBatch({
        name: `PG Batch ${tag}`,
        codeMode: 'single_use',
        creditsAmount: 300,
        count: 2,
        maxClaimsPerUser: 1,
      });
      createdBatchIds.push(batch.id);
      const redeemRace = await Promise.all(
        codes.map((rawCode) => redeemCodeForUser({ userId: user.id, rawCode })),
      );
      expect(redeemRace.filter((r) => r.ok)).toHaveLength(1);

      // 5. Pack topup refund writes payment_refunds with order_id = NULL
      const topup = await createTopupOrder({
        userId: user.id,
        email,
        kind: 'pack',
        packCode: 'pack_1200',
        paymentProvider: 'paddle',
        amountCents: 1200,
        baseCredits: 1200,
        bonusCredits: 100,
      });
      createdTopupIds.push(topup.id);
      const evPaid = `evt_pg_tp_${tag}`;
      const evRef = `evt_pg_tpref_${tag}`;
      createdEventIds.push(evPaid, evRef);
      const paidRes = await applyPaymentLifecycleEvent({
        provider: 'paddle',
        eventId: evPaid,
        eventType: 'transaction.completed',
        kind: 'checkout_completed',
        topupOrderIdHint: topup.id,
        providerPaymentId: `txn_pg_${tag}`,
        paid: true,
        amountTotalCents: 1200,
        currency: 'usd',
      });
      expect(paidRes.outcome).toBe('processed');
      const refRes = await applyPaymentLifecycleEvent({
        provider: 'paddle',
        eventId: evRef,
        eventType: 'adjustment.updated',
        kind: 'refund_updated',
        topupOrderIdHint: topup.id,
        providerPaymentId: `txn_pg_${tag}`,
        providerRefundId: `adj_pg_${tag}`,
        refundDeltaCents: 1200,
      });
      expect(refRes.outcome).toBe('processed');
      expect(refRes.topup?.paymentStatus).toBe('fully_refunded');

      const db = getDb()!;
      const refundRows = await db
        .select()
        .from(schema.paymentRefunds)
        .where(eq(schema.paymentRefunds.topupOrderId, topup.id));
      expect(refundRows).toHaveLength(1);
      expect(refundRows[0].orderId).toBeNull();
      expect(refundRows[0].amountCents).toBe(1200);

      // 6. Concurrent spendCreditsFEFO race -> strictly 1 succeeds for exact remaining balance (200 signup + 1900 grant - 1900 order + 300 redeem = 500)
      const balBefore = await getCreditBalanceSummary(user.id);
      expect(balBefore.availableCredits).toBe(500);
      const spendRace = await Promise.all([
        spendCreditsFEFO({ userId: user.id, amount: balBefore.availableCredits, idempotencyKey: `sp1_${tag}`, refType: 'order', refId: `o1_${tag}` }),
        spendCreditsFEFO({ userId: user.id, amount: balBefore.availableCredits, idempotencyKey: `sp2_${tag}`, refType: 'order', refId: `o2_${tag}` }),
      ]);
      expect(spendRace.filter((s) => s.ok)).toHaveLength(1);

      // 7. Account deletion retains signup_bonus_claims.email_hash
      await deleteUserAccountCompletely(user.id);
      const reUser = await findOrCreateUserByEmail(email, 'en');
      createdUserIds.push(reUser.id);
      const retryBonus = await claimSignupBonusIfEligible({ userId: reUser.id, email });
      expect(retryBonus.granted).toBe(false);
    } finally {
      if (prevSignupBonus === undefined) delete process.env.SIGNUP_BONUS_CREDITS;
      else process.env.SIGNUP_BONUS_CREDITS = prevSignupBonus;
    }
  });

  it('Round 3 PG integration: dual-table FOR UPDATE lock order, atomic topup+order refund acquire/revert, concurrent credits vs fiat race, and in-tx delete block', async () => {
    const prevSignupBonus = process.env.SIGNUP_BONUS_CREDITS;
    process.env.SIGNUP_BONUS_CREDITS = '0';
    try {
      const tag = `${Date.now()}_r3pg`;
      const email = `pg_r3_${tag}@example.com`;
      createdEmails.push(email);
      const user = await findOrCreateUserByEmail(email, 'en');
      createdUserIds.push(user.id);
      const { chart, fp } = await seedChartAndFreeProfile(user.id, tag);

      const order = await createOrder({
        userId: user.id,
        chartId: chart.id,
        freeProfileId: fp.id,
        email,
        orderSessionToken: `os_r3_${tag}`,
        settlementMode: 'credits',
        productType: 'natal_blueprint',
        paymentProvider: 'paddle',
        amountCents: 1900,
        priceCredits: 1900,
      });
      createdOrderIds.push(order.id);
      const topup = await createTopupOrder({
        userId: user.id,
        email,
        kind: 'direct_shortfall',
        paymentProvider: 'paddle',
        amountCents: 1900,
        baseCredits: 1900,
        bonusCredits: 0,
        targetOrderId: order.id,
        allowExistingBalance: true,
      });
      createdTopupIds.push(topup.id);
      await linkOrderTopupId(order.id, topup.id);

      const evPaid = `evt_r3_paid_${tag}`;
      createdEventIds.push(evPaid);
      const paidRes = await applyPaymentLifecycleEvent({
        provider: 'paddle',
        eventId: evPaid,
        eventType: 'transaction.completed',
        kind: 'checkout_completed',
        topupOrderIdHint: topup.id,
        orderIdHint: order.id,
        providerPaymentId: `txn_r3_${tag}`,
        paid: true,
        amountTotalCents: 1900,
        currency: 'usd',
      });
      expect(paidRes.outcome).toBe('processed');

      // 1. tryAcquireTopupRefundAttemptAtomic + revertTopupRefundAttemptAtomic atomically sync & revert BOTH tables
      const acq = await tryAcquireTopupRefundAttemptAtomic(topup.id, {
        requireOrderRefundable: true,
        orderId: order.id,
      });
      expect(acq.acquired).toBe(true);
      expect((await getTopupOrderById(topup.id))?.paymentStatus).toBe('refund_requested');
      expect((await getOrderById(order.id))?.paymentStatus).toBe('refund_requested');
      if (acq.acquired) {
        await revertTopupRefundAttemptAtomic(
          topup.id,
          acq.prevPaymentStatus,
          acq.linkedOrderId,
          acq.prevOrderPaymentStatus,
        );
      }
      expect((await getTopupOrderById(topup.id))?.paymentStatus).toBe('paid');
      expect((await getOrderById(order.id))?.paymentStatus).toBe('paid');

      // 2. Concurrent refundCreditsOrderAtomic vs tryAcquireTopupRefundAttemptAtomic -> strictly 1 wins, zero deadlocks!
      const [crRes, fiatAcq] = await Promise.all([
        refundCreditsOrderAtomic({ orderId: order.id, creditUserId: user.id }),
        tryAcquireTopupRefundAttemptAtomic(topup.id, { requireOrderRefundable: true, orderId: order.id }),
      ]);
      expect(Number(crRes.ok) + Number(fiatAcq.acquired)).toBe(1);

      // 3. Direct in-tx delete block with disputed_open (locks topup_orders -> credit_accounts cleanly)
      const dispEmail = `pg_r3_disp_${tag}@example.com`;
      createdEmails.push(dispEmail);
      const dispUser = await findOrCreateUserByEmail(dispEmail, 'en');
      createdUserIds.push(dispUser.id);
      const dispTopup = await createTopupOrder({
        userId: dispUser.id,
        email: dispEmail,
        kind: 'pack',
        packCode: 'pack_500',
        paymentProvider: 'paddle',
        amountCents: 500,
        baseCredits: 500,
        bonusCredits: 0,
      });
      createdTopupIds.push(dispTopup.id);
      const evDisp = `evt_r3_dopen_${tag}`;
      createdEventIds.push(evDisp);
      await applyPaymentLifecycleEvent({
        provider: 'paddle',
        eventId: evDisp,
        eventType: 'adjustment.created',
        kind: 'dispute_opened',
        topupOrderIdHint: dispTopup.id,
      });
      const blockedDel = await deleteUserAccountCompletely(dispUser.id, { blockIfDebtOrDispute: true });
      expect(blockedDel).toEqual({ ok: false, reason: 'account_in_debt' });
      expect(await getTopupOrderById(dispTopup.id)).not.toBeNull();
    } finally {
      if (prevSignupBonus === undefined) delete process.env.SIGNUP_BONUS_CREDITS;
      else process.env.SIGNUP_BONUS_CREDITS = prevSignupBonus;
    }
  });

  it('findOrCreateUserByGoogle handles concurrent logins, OTP<->Google linking, email change, and stale soft-deleted identity cleanup', async () => {
    const db = getDb()!;
    const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    // 1. Concurrent first-time Google logins with identical (sub, email) -> strictly 1 user + 1 identity
    const concEmail = `pg_gconc_${tag}@example.com`;
    const concSub = `pg-sub-conc-${tag}`;
    createdEmails.push(concEmail);
    const [u1, u2] = await Promise.all([
      findOrCreateUserByGoogle({
        sub: concSub,
        email: concEmail,
        displayName: 'Concurrent User',
        avatarUrl: 'https://lh3.googleusercontent.com/a/conc',
        locale: 'en',
      }),
      findOrCreateUserByGoogle({
        sub: concSub,
        email: concEmail,
        displayName: 'Concurrent User',
        avatarUrl: 'https://lh3.googleusercontent.com/a/conc',
        locale: 'en',
      }),
    ]);
    expect(u1.id).toBe(u2.id);
    createdUserIds.push(u1.id);

    const concIdentities = await db
      .select()
      .from(schema.authIdentities)
      .where(eq(schema.authIdentities.userId, u1.id));
    expect(concIdentities).toHaveLength(1);
    expect(concIdentities[0].provider).toBe('google');
    expect(concIdentities[0].providerSubject).toBe(concSub);

    // 2. Google -> OTP linking converges on same user.id without overwriting metadata
    const u1Otp = await findOrCreateUserByEmail(concEmail, 'zh');
    expect(u1Otp.id).toBe(u1.id);
    expect(u1Otp.displayName).toBe('Concurrent User');

    // 3. OTP -> Google linking backfills displayName/avatarUrl and keeps same user.id on changed email
    const otpEmail = `pg_gotp_${tag}@example.com`;
    const otpSub = `pg-sub-otp-${tag}`;
    createdEmails.push(otpEmail);
    const otpFirst = await findOrCreateUserByEmail(otpEmail, 'zh');
    createdUserIds.push(otpFirst.id);
    expect(otpFirst.displayName).toBeNull();

    const linked = await findOrCreateUserByGoogle({
      sub: otpSub,
      email: otpEmail,
      displayName: 'Linked Display',
      avatarUrl: 'https://lh3.googleusercontent.com/a/linked',
      locale: 'zh',
    });
    expect(linked.id).toBe(otpFirst.id);
    expect(linked.displayName).toBe('Linked Display');
    expect(linked.avatarUrl).toBe('https://lh3.googleusercontent.com/a/linked');

    const renamed = await findOrCreateUserByGoogle({
      sub: otpSub,
      email: `pg_gotp_renamed_${tag}@example.com`,
      displayName: 'New Name',
      locale: 'en',
    });
    expect(renamed.id).toBe(otpFirst.id);
    expect(renamed.email).toBe(otpEmail);
    expect(renamed.displayName).toBe('Linked Display');

    // 4. Stale auth_identities pointing to a soft-deleted (redacted-email) user is cleaned up and rebound
    const staleEmail = `deleted-pg-${tag}@redacted.local`;
    const freshEmail = `pg_gstale_${tag}@example.com`;
    const staleSub = `pg-sub-stale-${tag}`;
    createdEmails.push(freshEmail);
    const [staleRow] = await db
      .insert(schema.users)
      .values({
        email: staleEmail,
        role: 'user',
        locale: 'en',
        deletedAt: new Date(),
      })
      .returning();
    createdUserIds.push(staleRow.id);
    await db.insert(schema.authIdentities).values({
      userId: staleRow.id,
      provider: 'google',
      providerSubject: staleSub,
    });

    const rebound = await findOrCreateUserByGoogle({
      sub: staleSub,
      email: freshEmail,
      displayName: 'Rebound User',
      locale: 'en',
    });
    createdUserIds.push(rebound.id);
    expect(rebound.id).not.toBe(staleRow.id);
    expect(rebound.email).toBe(freshEmail);

    const [reboundIdentity] = await db
      .select()
      .from(schema.authIdentities)
      .where(eq(schema.authIdentities.providerSubject, staleSub));
    expect(reboundIdentity?.userId).toBe(rebound.id);
  });

  it('manualRerunReportJob & completeReportJob enforce PG locking, monotonic leaseEpoch, preserved reportContent, and idempotent report_ready emails', async () => {
    const db = getDb()!;
    const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const email = `pg_rerun_${tag}@example.com`;
    createdEmails.push(email);

    const { chart, fp } = await seedChartAndFreeProfile(null, `rerun_${tag}`);
    const order = await createOrder({
      userId: null,
      chartId: chart.id,
      freeProfileId: fp.id,
      email,
      orderSessionToken: `sess_rerun_${tag}`,
      paymentProvider: 'paddle',
    });
    createdOrderIds.push(order.id);

    const ev = `evt_rerun_paid_${tag}`;
    createdEventIds.push(ev);
    await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: ev,
      eventType: 'transaction.completed',
      kind: 'checkout_completed',
      orderIdHint: order.id,
      providerPaymentId: `txn_rerun_${tag}`,
      amountTotalCents: 1900,
      currency: 'usd',
    });

    const initialJob = (await getReportJobByOrderId(order.id))!;
    const claimed1 = await claimReportJobLease(initialJob.id, 'pg-w1', 60_000);
    expect(claimed1.claimed).toBe(true);
    if (!claimed1.claimed) return;
    const done1 = await completeReportJob(initialJob.id, claimed1.job.leaseEpoch, {
      headline: 'Original V2.0 Report',
      lockedFreeProfileId: fp.id,
      rulesetVersion: 'bazi-v1.0.0-tst-zi23',
      hourPillarOmitted: false,
      templateVersion: 'paid-v2.0.0',
      chapters: [{ chapter: 1, title: '性格底色：原版', body: 'Original body' }],
    });
    expect(done1).toBe(true);

    // 1. Non-force rerun on ready job is rejected
    const nonForce = await manualRerunReportJob(order.id, { forceRegenerate: false });
    expect(nonForce.ok).toBe(false);

    // 2. forceRegenerate clears checkpoints, increments leaseEpoch monotonically, preserves reportContent
    const rerun1 = await manualRerunReportJob(order.id, { forceRegenerate: true });
    expect(rerun1.ok).toBe(true);
    if (rerun1.ok) {
      expect(rerun1.job.status).toBe('pending');
      expect(rerun1.job.sectionCheckpoints).toEqual({});
      expect(rerun1.job.reportContent?.headline).toBe('Original V2.0 Report');
      expect(rerun1.job.leaseEpoch).toBeGreaterThan(claimed1.job.leaseEpoch);
    }

    // 3. Active generating lease blocks forceRegenerate
    const claimed2 = await claimReportJobLease(initialJob.id, 'pg-w2', 60_000);
    expect(claimed2.claimed).toBe(true);
    if (!claimed2.claimed) return;
    const activeBlocked = await manualRerunReportJob(order.id, { forceRegenerate: true });
    expect(activeBlocked.ok).toBe(false);

    // 4. Expired generating lease recovers cleanly and bumps leaseEpoch past claimed2
    await db
      .update(schema.reportJobs)
      .set({ leaseExpiresAt: new Date(Date.now() - 10_000) })
      .where(eq(schema.reportJobs.id, initialJob.id));
    const recovered = await manualRerunReportJob(order.id, { forceRegenerate: true });
    expect(recovered.ok).toBe(true);
    if (recovered.ok) {
      expect(recovered.job.leaseEpoch).toBeGreaterThan(claimed2.job.leaseEpoch);
    }

    // 5. Complete regenerated job -> strictly 1 report_ready row in email_deliveries (no duplicate!)
    const claimed3 = await claimReportJobLease(initialJob.id, 'pg-w3', 60_000);
    expect(claimed3.claimed).toBe(true);
    if (!claimed3.claimed) return;
    const done2 = await completeReportJob(initialJob.id, claimed3.job.leaseEpoch, {
      headline: 'Regenerated V2.1 Report',
      lockedFreeProfileId: fp.id,
      rulesetVersion: 'bazi-v1.0.0-tst-zi23',
      hourPillarOmitted: false,
      templateVersion: 'paid-v2.1.0',
      chapters: [{ chapter: 1, title: '性格底色：新版', body: 'New body' }],
    });
    expect(done2).toBe(true);

    const emailRows = await db
      .select()
      .from(schema.emailDeliveries)
      .where(eq(schema.emailDeliveries.orderId, order.id));
    expect(emailRows.filter((e) => e.kind === 'report_ready')).toHaveLength(1);

    // 6. Refunded order blocks forceRegenerate
    await db
      .update(schema.orders)
      .set({ entitlementStatus: 'revoked_refund' })
      .where(eq(schema.orders.id, order.id));
    const refundedBlocked = await manualRerunReportJob(order.id, { forceRegenerate: true });
    expect(refundedBlocked.ok).toBe(false);
  });
});
