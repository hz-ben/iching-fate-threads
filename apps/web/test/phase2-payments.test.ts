import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as postProfileRoute } from '../src/app/api/bazi/profile/route';
import { POST as postCheckoutRoute } from '../src/app/api/checkout/route';
import { GET as getCronSweeperRoute } from '../src/app/api/cron/sweeper/route';
import { GET as getOrderStatusRoute } from '../src/app/api/orders/[orderId]/status/route';
import { POST as postRefundRoute } from '../src/app/api/orders/[orderId]/refund/route';
import { POST as postProviderWebhookRoute } from '../src/app/api/webhooks/[provider]/route';
import { __resetAuthMemoryForTests, findOrCreateUserByEmail } from '../src/lib/auth/session';
import { __resetCreditsMemoryForTests } from '../src/lib/credits/ledger';
import { createTopupOrder } from '../src/lib/credits/topups';
import { __getEmailLogsForTests, __resetEmailLogsForTests } from '../src/lib/email';
import { __resetRateLimiterForTests } from '../src/lib/guardrails';
import { buildMeOverview } from '../src/lib/me-overview';
import { computeCreemWebhookSignature } from '../src/lib/payments/providers/creem';
import { computePaddleWebhookSignature } from '../src/lib/payments/providers/paddle';
import { executeOrderRefund } from '../src/lib/payments/refund';
import { __resetMemoryStoreForTests } from '../src/lib/store';
import {
  __getCommercialMemorySnapshotForTests,
  __resetCommercialMemoryForTests,
  applyPaymentLifecycleEvent,
  createOrder,
  getOrderById,
  getReportJobByOrderId,
  markOrderRefundRequested,
} from '../src/lib/store-commercial';

function extractCookiePair(res: Response, name: string): string {
  const list =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (res.headers.get('set-cookie') ?? '').split(/,(?=\s*[a-zA-Z0-9_]+=)/);
  for (const header of list) {
    const firstPart = header.split(';')[0].trim();
    if (firstPart.startsWith(`${name}=`)) return firstPart;
  }
  return '';
}

const SAMPLE_BIRTH_INPUT = {
  date: { year: 1992, month: 5, day: 14 },
  time: { kind: 'exact', hour: 9, minute: 30 },
  location: {
    displayName: 'New York, US',
    countryCode: 'US',
    ianaTimeZone: 'America/New_York',
    longitude: -74.006,
    precision: 'city_center',
  },
};

async function createSampleChart(ip = '40.0.0.1') {
  const res = await postProfileRoute(
    new Request('http://localhost/api/bazi/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify({ birthInput: SAMPLE_BIRTH_INPUT }),
    }),
  );
  const visitorCookie = extractCookiePair(res, 'iching_vid');
  const body = await res.json();
  return {
    visitorCookie,
    chartId: body.chartId as string,
    freeProfileId: body.freeProfile.id as string,
  };
}

function signedCreemWebhookRequest(payload: Record<string, unknown>, secret = 'whsec_creem_test_123') {
  const rawBody = JSON.stringify(payload);
  const sig = computeCreemWebhookSignature(rawBody, secret);
  return new Request('http://localhost/api/webhooks/creem', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'creem-signature': sig,
    },
    body: rawBody,
  });
}

function signedPaddleWebhookRequest(
  payload: Record<string, unknown>,
  secret = 'pdl_ntfset_test_secret_123',
  timestampSeconds?: number,
) {
  const rawBody = JSON.stringify(payload);
  const sig = computePaddleWebhookSignature(rawBody, secret, timestampSeconds);
  return new Request('http://localhost/api/webhooks/paddle', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'paddle-signature': sig,
    },
    body: rawBody,
  });
}

describe('Phase 2: Multi-Provider Payments, Creem.io & Consistency', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    __resetMemoryStoreForTests();
    __resetCommercialMemoryForTests();
    __resetEmailLogsForTests();
    __resetRateLimiterForTests();
    __resetAuthMemoryForTests();
    __resetCreditsMemoryForTests();
    delete process.env.PAYMENT_PROVIDER;
    delete process.env.PADDLE_API_KEY;
    delete process.env.PADDLE_WEBHOOK_SECRET;
    delete process.env.PADDLE_ENV;
    delete process.env.PADDLE_CLIENT_TOKEN;
    delete process.env.PADDLE_PRICE_ID_NATAL_BLUEPRINT;
    delete process.env.PADDLE_PRICE_ID_TIMING_ALMANAC;
    delete process.env.PADDLE_CREDITS_PRODUCT_ID;
    delete process.env.CREEM_API_KEY;
    delete process.env.CREEM_WEBHOOK_SECRET;
    delete process.env.CREEM_ENV;
    delete process.env.CREEM_PRODUCT_ID_NATAL_BLUEPRINT;
    delete process.env.CREEM_PRODUCT_ID_TIMING_ALMANAC;
    delete process.env.CREEM_CREDITS_PRODUCT_ID;
    delete process.env.SIGNUP_BONUS_CREDITS;
    delete process.env.SIGNUP_BONUS_EXPIRES_DAYS;
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;
    delete process.env.OPS_ADMIN_SECRET;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    process.env = { ...savedEnv };
  });

  it('Creem checkout & HMAC-SHA256 webhook verification (valid 200, invalid/missing 400)', async () => {
    process.env.PAYMENT_PROVIDER = 'creem';
    process.env.CREEM_API_KEY = 'creem_test_key_123';
    process.env.CREEM_WEBHOOK_SECRET = 'whsec_creem_test_123';
    process.env.CREEM_PRODUCT_ID_NATAL_BLUEPRINT = 'prod_creem_natal';

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 'ch_creem_001',
          checkout_url: 'https://checkout.creem.io/test/ch_creem_001',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const { visitorCookie, chartId } = await createSampleChart('41.0.0.1');
    const chkRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: visitorCookie },
        body: JSON.stringify({ chartId, email: 'creem-buyer@example.com' }),
      }),
    );
    expect(chkRes.status).toBe(200);
    const chk = await chkRes.json();
    expect(chk.mode).toBe('creem');
    expect(chk.checkoutUrl).toBe('https://checkout.creem.io/test/ch_creem_001');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const fetchUrl = String(fetchSpy.mock.calls[0][0]);
    expect(fetchUrl).toBe('https://test-api.creem.io/v1/checkouts');

    const storedOrder = await getOrderById(chk.orderId);
    expect(storedOrder?.paymentProvider).toBe('creem');
    expect(storedOrder?.providerCheckoutId).toBe('ch_creem_001');

    // Invalid signature -> 400
    const badSigRes = await postProviderWebhookRoute(
      new Request('http://localhost/api/webhooks/creem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'creem-signature': 'deadbeef' },
        body: JSON.stringify({ id: 'evt_bad', eventType: 'checkout.completed', object: {} }),
      }),
      { params: Promise.resolve({ provider: 'creem' }) },
    );
    expect(badSigRes.status).toBe(400);

    // Valid signature -> 200 & active entitlement
    const goodSigRes = await postProviderWebhookRoute(
      signedCreemWebhookRequest({
        id: 'evt_creem_ok_1',
        eventType: 'checkout.completed',
        object: {
          id: 'ch_creem_001',
          status: 'completed',
          order: { id: 'ord_creem_1', transaction: 'tx_creem_1', amount: 1900, currency: 'usd' },
          metadata: { order_id: chk.orderId },
        },
      }),
      { params: Promise.resolve({ provider: 'creem' }) },
    );
    expect(goodSigRes.status).toBe(200);
    const afterPaid = await getOrderById(chk.orderId);
    expect(afterPaid?.paymentStatus).toBe('paid');
    expect(afterPaid?.entitlementStatus).toBe('active');
    expect(afterPaid?.providerPaymentId).toBe('tx_creem_1');
  });

  it('AC-06: Out-of-order Creem refund arriving BEFORE checkout.completed is auto-replayed and revokes entitlement', async () => {
    process.env.CREEM_WEBHOOK_SECRET = 'whsec_creem_test_123';
    const { chartId, freeProfileId } = await createSampleChart('42.0.0.1');
    const order = await createOrder({
      chartId,
      freeProfileId,
      email: 'ooo-creem@example.com',
      orderSessionToken: 'os_ooo_1',
      paymentProvider: 'creem',
      amountCents: 1999,
    });

    // 1. Refund arrives FIRST using only providerPaymentId (transaction not yet linked on order!)
    const earlyRefundRes = await postProviderWebhookRoute(
      signedCreemWebhookRequest({
        id: 'evt_early_refund_1',
        eventType: 'refund.created',
        object: {
          id: 'ref_early_1',
          refund_amount: 1999,
          transaction: { id: 'tx_early_999' },
        },
      }),
      { params: Promise.resolve({ provider: 'creem' }) },
    );
    expect(earlyRefundRes.status).toBe(200);
    const earlyBody = await earlyRefundRes.json();
    expect(earlyBody.outcome).toBe('unmatched_retry');

    // 2. checkout.completed arrives later linking tx_early_999 -> automatically replays unmatched refund!
    const lateCheckoutRes = await postProviderWebhookRoute(
      signedCreemWebhookRequest({
        id: 'evt_late_checkout_1',
        eventType: 'checkout.completed',
        object: {
          id: 'ch_late_1',
          status: 'completed',
          order: { id: 'ord_c', transaction: 'tx_early_999', amount: 1999, currency: 'usd' },
          metadata: { order_id: order.id },
        },
      }),
      { params: Promise.resolve({ provider: 'creem' }) },
    );
    expect(lateCheckoutRes.status).toBe(200);

    const finalOrder = await getOrderById(order.id);
    expect(finalOrder?.paymentStatus).toBe('fully_refunded');
    expect(finalOrder?.entitlementStatus).toBe('revoked_refund');
    const job = await getReportJobByOrderId(order.id);
    expect(job?.status).toBe('cancelled_entitlement');
  });

  it('AC-07: Concurrent checkout.completed and full refund serialize cleanly and never reactivate entitlement', async () => {
    const { chartId, freeProfileId } = await createSampleChart('43.0.0.1');
    const order = await createOrder({
      chartId,
      freeProfileId,
      email: 'concurrent@example.com',
      orderSessionToken: 'os_conc',
      paymentProvider: 'creem',
      amountCents: 1999,
    });

    await Promise.all([
      applyPaymentLifecycleEvent({
        provider: 'creem',
        eventId: 'evt_conc_paid',
        eventType: 'checkout.completed',
        kind: 'checkout_completed',
        orderIdHint: order.id,
        providerCheckoutId: 'ch_conc',
        providerPaymentId: 'tx_conc',
        paid: true,
        amountTotalCents: 1999,
        currency: 'usd',
      }),
      applyPaymentLifecycleEvent({
        provider: 'creem',
        eventId: 'evt_conc_ref',
        eventType: 'refund.created',
        kind: 'refund_updated',
        orderIdHint: order.id,
        providerPaymentId: 'tx_conc',
        providerRefundId: 'ref_conc_1',
        refundDeltaCents: 1999,
      }),
    ]);

    const finalOrder = await getOrderById(order.id);
    expect(finalOrder?.paymentStatus).toBe('fully_refunded');
    expect(finalOrder?.entitlementStatus).toBe('revoked_refund');
    expect(finalOrder?.refundedCents).toBe(1999);
  });

  it('AC-08 & AC-14: Partial refunds sum deterministically by refundId, never double-count, and never roll back on stale events', async () => {
    const { chartId, freeProfileId } = await createSampleChart('44.0.0.1');
    const order = await createOrder({
      chartId,
      freeProfileId,
      email: 'partial@example.com',
      orderSessionToken: 'os_partial',
      paymentProvider: 'creem',
      amountCents: 1999,
    });

    await applyPaymentLifecycleEvent({
      provider: 'creem',
      eventId: 'evt_part_paid',
      eventType: 'checkout.completed',
      kind: 'checkout_completed',
      orderIdHint: order.id,
      providerPaymentId: 'tx_part',
      paid: true,
      amountTotalCents: 1999,
      currency: 'usd',
    });

    // Refund #1: $10.00
    await applyPaymentLifecycleEvent({
      provider: 'creem',
      eventId: 'evt_part_ref_1',
      eventType: 'refund.created',
      kind: 'refund_updated',
      orderIdHint: order.id,
      providerRefundId: 'ref_p1',
      refundDeltaCents: 1000,
    });
    // Duplicate of same refund ID with different eventId must NOT double-count
    await applyPaymentLifecycleEvent({
      provider: 'creem',
      eventId: 'evt_part_ref_1_dup',
      eventType: 'refund.created',
      kind: 'refund_updated',
      orderIdHint: order.id,
      providerRefundId: 'ref_p1',
      refundDeltaCents: 1000,
    });

    let cur = await getOrderById(order.id);
    expect(cur?.refundedCents).toBe(1000);
    expect(cur?.paymentStatus).toBe('partially_refunded');
    expect(cur?.entitlementStatus).toBe('active');

    // Refund #2: $9.99 -> total 1999 -> fully_refunded + revoked_refund
    await applyPaymentLifecycleEvent({
      provider: 'creem',
      eventId: 'evt_part_ref_2',
      eventType: 'refund.created',
      kind: 'refund_updated',
      orderIdHint: order.id,
      providerRefundId: 'ref_p2',
      refundDeltaCents: 999,
    });

    cur = await getOrderById(order.id);
    expect(cur?.refundedCents).toBe(1999);
    expect(cur?.paymentStatus).toBe('fully_refunded');
    expect(cur?.entitlementStatus).toBe('revoked_refund');

    // AC-14: Stale partial cumulative refund ($10.00) on the same Creem order MUST NOT roll back!
    await applyPaymentLifecycleEvent({
      provider: 'creem',
      eventId: 'evt_stale_partial',
      eventType: 'refund.created',
      kind: 'refund_updated',
      orderIdHint: order.id,
      refundedCentsTotal: 1000,
    });
    // P2-1: Cross-provider Stripe event targeting a Creem order MUST be ignored!
    const crossProviderRes = await applyPaymentLifecycleEvent({
      provider: 'stripe',
      eventId: 'evt_cross_provider_dispute',
      eventType: 'charge.dispute.closed',
      kind: 'dispute_closed',
      orderIdHint: order.id,
      disputeStatus: 'won',
    });
    expect(crossProviderRes.outcome).toBe('ignored');

    cur = await getOrderById(order.id);
    expect(cur?.refundedCents).toBe(1999);
    expect(cur?.paymentStatus).toBe('fully_refunded');
    expect(cur?.entitlementStatus).toBe('revoked_refund');

    // P1-2: Calling markOrderRefundRequested on a fully_refunded order MUST NOT overwrite refundedCents or reactivate
    await markOrderRefundRequested(order.id);
    cur = await getOrderById(order.id);
    expect(cur?.refundedCents).toBe(1999);
    expect(cur?.paymentStatus).toBe('fully_refunded');
    expect(cur?.entitlementStatus).toBe('revoked_refund');
  });

  it('P1-5: Paid checkout webhook with amount/currency mismatch flags needs_review and alerts ops instead of silently ignoring', async () => {
    const { chartId, freeProfileId } = await createSampleChart('44.0.0.99');
    const order = await createOrder({
      chartId,
      freeProfileId,
      email: 'mismatch@example.com',
      orderSessionToken: 'os_mm',
      paymentProvider: 'creem',
      amountCents: 1999,
    });

    const mismatchRes = await applyPaymentLifecycleEvent({
      provider: 'creem',
      eventId: 'evt_creem_mismatch',
      eventType: 'checkout.completed',
      kind: 'checkout_completed',
      orderIdHint: order.id,
      providerCheckoutId: 'ch_mm_1',
      providerPaymentId: 'tx_mm_1',
      paid: true,
      amountTotalCents: 2150, // tax/coupon altered amount
      currency: 'usd',
    });
    expect(mismatchRes.outcome).toBe('needs_review');
    expect(
      __getCommercialMemorySnapshotForTests().webhookEvents.find((w) => w.eventId === 'evt_creem_mismatch')?.status,
    ).toBe('needs_review');
    expect(__getEmailLogsForTests().some((m) => m.kind === 'ops_payment_review')).toBe(true);
  });

  it('AC-09 & AC-10 & AC-18: Routes refunds strictly by order.paymentProvider, blocks missing credentials in prod/stripe, and blocks redeem refunds', async () => {
    const { chartId, freeProfileId } = await createSampleChart('45.0.0.1');
    process.env.OPS_ADMIN_SECRET = 'ops_secret_test';
    // Site switched default provider to Creem
    process.env.PAYMENT_PROVIDER = 'creem';

    // 1. Historical Stripe order missing STRIPE_SECRET_KEY -> must fail with 503 (never fake re_demo_*!)
    const stripeOrderNoKey = await createOrder({
      chartId,
      freeProfileId,
      email: 'hist-stripe@example.com',
      orderSessionToken: 'os_hs1',
      paymentProvider: 'stripe',
      amountCents: 1999,
    });
    stripeOrderNoKey.providerPaymentId = 'pi_hist_123';
    stripeOrderNoKey.stripePaymentIntentId = 'pi_hist_123';
    await applyPaymentLifecycleEvent({
      provider: 'stripe',
      eventId: 'evt_hs_paid',
      eventType: 'checkout.session.completed',
      kind: 'checkout_completed',
      orderIdHint: stripeOrderNoKey.id,
      providerPaymentId: 'pi_hist_123',
      paid: true,
      amountTotalCents: 1999,
      currency: 'usd',
    });

    const missingKeyRefund = await postRefundRoute(
      new Request(`http://localhost/api/orders/${stripeOrderNoKey.id}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_secret_test' },
        body: JSON.stringify({ action: 'refund' }),
      }),
      { params: Promise.resolve({ orderId: stripeOrderNoKey.id }) },
    );
    expect(missingKeyRefund.status).toBe(503);
    const unchangedOrder = await getOrderById(stripeOrderNoKey.id);
    expect(unchangedOrder?.entitlementStatus).toBe('active');
    expect(unchangedOrder?.paymentStatus).toBe('paid');

    // 2. AC-09: With STRIPE_SECRET_KEY set while PAYMENT_PROVIDER='creem', historical Stripe order refunds via Stripe API (never Creem!)
    process.env.STRIPE_SECRET_KEY = 'sk_test_fake_stripe_key';
    const stripeRefundFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('api.stripe.com/v1/refunds')) {
        return new Response(JSON.stringify({ id: 're_stripe_real_1', object: 'refund', status: 'succeeded' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch to ${url}`);
    });

    const okStripeRefund = await postRefundRoute(
      new Request(`http://localhost/api/orders/${stripeOrderNoKey.id}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_secret_test' },
        body: JSON.stringify({ action: 'refund' }),
      }),
      { params: Promise.resolve({ orderId: stripeOrderNoKey.id }) },
    );
    expect(okStripeRefund.status).toBe(200);
    const okStripeBody = await okStripeRefund.json();
    expect(okStripeBody.refundId).toBe('re_stripe_real_1');
    expect(okStripeBody.entitlementStatus).toBe('revoked_refund');
    expect(stripeRefundFetch).toHaveBeenCalled();

    // 3. Creem order refund enters manual_requested (202) without prematurely revoking entitlement
    const creemOrder = await createOrder({
      chartId,
      freeProfileId,
      email: 'creem-man@example.com',
      orderSessionToken: 'os_cm1',
      paymentProvider: 'creem',
      amountCents: 1999,
    });
    await applyPaymentLifecycleEvent({
      provider: 'creem',
      eventId: 'evt_cm_paid',
      eventType: 'checkout.completed',
      kind: 'checkout_completed',
      orderIdHint: creemOrder.id,
      providerPaymentId: 'tx_cm_1',
      paid: true,
      amountTotalCents: 1999,
      currency: 'usd',
    });
    const creemRefundRes = await postRefundRoute(
      new Request(`http://localhost/api/orders/${creemOrder.id}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_secret_test' },
        body: JSON.stringify({ action: 'refund' }),
      }),
      { params: Promise.resolve({ orderId: creemOrder.id }) },
    );
    expect(creemRefundRes.status).toBe(202);
    const creemAfter = await getOrderById(creemOrder.id);
    expect(creemAfter?.paymentStatus).toBe('refund_requested');
    expect(creemAfter?.entitlementStatus).toBe('active');
    expect(__getEmailLogsForTests().some((m) => m.kind === 'ops_refund_requested')).toBe(true);

    // 4. AC-18: Redeem order (orderSource='redeem', paymentProvider=null) cannot be refunded via payment provider
    const redeemOrder = await createOrder({
      chartId,
      freeProfileId,
      email: 'redeem@example.com',
      orderSessionToken: 'os_red',
      orderSource: 'redeem',
      paymentProvider: null,
      amountCents: 0,
    });
    const redeemRefundRes = await postRefundRoute(
      new Request(`http://localhost/api/orders/${redeemOrder.id}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_secret_test' },
        body: JSON.stringify({ action: 'refund' }),
      }),
      { params: Promise.resolve({ orderId: redeemOrder.id }) },
    );
    expect(redeemRefundRes.status).toBe(400);

    // 5. AC-10: Production forbids demo refunds
    const demoOrder = await createOrder({
      chartId,
      freeProfileId,
      email: 'demo-prod@example.com',
      orderSessionToken: 'os_dp',
      paymentProvider: 'demo',
      amountCents: 1999,
    });
    vi.stubEnv('NODE_ENV', 'production');
    const prodDemoRefund = await executeOrderRefund(demoOrder);
    expect(prodDemoRefund.ok).toBe(false);
    if (!prodDemoRefund.ok) {
      expect(prodDemoRefund.status).toBe(503);
    }
  });

  it('Sweeper compensates and replays unmatched_retry payment events', async () => {
    const { chartId, freeProfileId } = await createSampleChart('46.0.0.1');
    // Pre-create order with providerPaymentId that was NOT known when an unmatched event arrived earlier (e.g. via orderIdHint race)
    const order = await createOrder({
      chartId,
      freeProfileId,
      email: 'sweep-replay@example.com',
      orderSessionToken: 'os_sr',
      paymentProvider: 'creem',
      amountCents: 1999,
    });
    await applyPaymentLifecycleEvent({
      provider: 'creem',
      eventId: 'evt_sr_paid',
      eventType: 'checkout.completed',
      kind: 'checkout_completed',
      orderIdHint: order.id,
      providerPaymentId: 'tx_sr_1',
      paid: true,
      amountTotalCents: 1999,
      currency: 'usd',
    });

    // Simulate an unmatched_retry refund event arriving before tx_sr_2 was attached, then attach tx_sr_2 and run sweeper
    await applyPaymentLifecycleEvent({
      provider: 'creem',
      eventId: 'evt_sr_unmatched',
      eventType: 'refund.created',
      kind: 'refund_updated',
      providerPaymentId: 'tx_sr_2',
      providerRefundId: 'ref_sr_2',
      refundDeltaCents: 1999,
    });
    expect(__getCommercialMemorySnapshotForTests().webhookEvents.find((w) => w.eventId === 'evt_sr_unmatched')?.status).toBe('unmatched_retry');

    const fresh = (await getOrderById(order.id))!;
    fresh.providerPaymentId = 'tx_sr_2';

    const sweepRes = await getCronSweeperRoute(new Request('http://localhost/api/cron/sweeper'));
    expect(sweepRes.status).toBe(200);
    const sweepBody = await sweepRes.json();
    expect(sweepBody.unmatchedScanned).toBe(1);
    expect(sweepBody.unmatchedReplayed).toBe(1);

    const afterSweep = await getOrderById(order.id);
    expect(afterSweep?.paymentStatus).toBe('fully_refunded');
    expect(afterSweep?.entitlementStatus).toBe('revoked_refund');
  });

  it('P2-4, P2-5 & P2-9: Refund missing amounts and unknown dispute statuses go to needs_review; warning_closed restores; checkout rejects bad attribution', async () => {
    process.env.CREEM_WEBHOOK_SECRET = 'whsec_creem_test_123';
    const { visitorCookie, chartId, freeProfileId } = await createSampleChart('47.0.0.1');

    // P2-9: Non-whitelisted attribution keys are strictly rejected
    const badAttrRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: visitorCookie },
        body: JSON.stringify({
          chartId,
          email: 'attr-check@example.com',
          attribution: { evilKey: 'x' },
        }),
      }),
    );
    expect(badAttrRes.status).toBe(400);

    // Legitimate whitelisted attribution succeeds & stores productType
    const goodAttrRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: visitorCookie },
        body: JSON.stringify({
          chartId,
          email: 'attr-check@example.com',
          productType: 'timing_almanac',
          attribution: { utmSource: 'newsletter', utmCampaign: 'spring' },
        }),
      }),
    );
    expect(goodAttrRes.status).toBe(200);
    const goodBody = await goodAttrRes.json();
    const created = await getOrderById(goodBody.orderId);
    expect(created?.productType).toBe('timing_almanac');

    // P2-4: Missing status in Creem checkout.completed does NOT default paid=true; missing refund amounts -> needs_review
    const order = await createOrder({
      chartId,
      freeProfileId,
      email: 'p2-45@example.com',
      orderSessionToken: 'os_p2_45',
      paymentProvider: 'creem',
      amountCents: 1999,
    });
    const missingStatusWebhook = await postProviderWebhookRoute(
      signedCreemWebhookRequest({
        id: 'evt_creem_no_status',
        eventType: 'checkout.completed',
        object: {
          id: 'ch_no_status',
          order: { id: 'ord_ns', transaction: 'tx_ns', amount: 1999, currency: 'usd' },
          metadata: { order_id: order.id },
        },
      }),
      { params: Promise.resolve({ provider: 'creem' }) },
    );
    expect(missingStatusWebhook.status).toBe(200);
    expect((await getOrderById(order.id))?.entitlementStatus).toBe('inactive');

    // Activate order properly
    await applyPaymentLifecycleEvent({
      provider: 'creem',
      eventId: 'evt_p245_paid',
      eventType: 'checkout.completed',
      kind: 'checkout_completed',
      orderIdHint: order.id,
      providerPaymentId: 'tx_p245',
      paid: true,
      amountTotalCents: 1999,
      currency: 'usd',
    });

    // P2-4: Refund webhook missing both refundedCentsTotal and refundDeltaCents -> needs_review, preserves entitlement
    const emptyRefundRes = await applyPaymentLifecycleEvent({
      provider: 'creem',
      eventId: 'evt_empty_refund',
      eventType: 'refund.created',
      kind: 'refund_updated',
      orderIdHint: order.id,
      providerRefundId: 'ref_empty',
    });
    expect(emptyRefundRes.outcome).toBe('needs_review');
    expect((await getOrderById(order.id))?.entitlementStatus).toBe('active');
    expect((await getOrderById(order.id))?.refundedCents).toBe(0);

    // P2-5: Dispute opened -> suspended; unknown close status -> needs_review; warning_closed -> restored; lost -> revoked
    await applyPaymentLifecycleEvent({
      provider: 'creem',
      eventId: 'evt_disp_open',
      eventType: 'dispute.created',
      kind: 'dispute_opened',
      orderIdHint: order.id,
      disputeStatus: 'open',
    });
    expect((await getOrderById(order.id))?.entitlementStatus).toBe('suspended_dispute');

    const unknownClose = await applyPaymentLifecycleEvent({
      provider: 'creem',
      eventId: 'evt_disp_unk',
      eventType: 'dispute.closed',
      kind: 'dispute_closed',
      orderIdHint: order.id,
      disputeStatus: 'weird_unknown_state',
    });
    expect(unknownClose.outcome).toBe('needs_review');
    expect((await getOrderById(order.id))?.entitlementStatus).toBe('suspended_dispute');

    const warningClosed = await applyPaymentLifecycleEvent({
      provider: 'creem',
      eventId: 'evt_disp_warn_closed',
      eventType: 'charge.dispute.closed',
      kind: 'dispute_closed',
      orderIdHint: order.id,
      disputeStatus: 'warning_closed',
    });
    expect(warningClosed.outcome).toBe('processed');
    expect((await getOrderById(order.id))?.entitlementStatus).toBe('active');
    expect((await getOrderById(order.id))?.paymentStatus).toBe('disputed_won');

    const lostWebhook = await postProviderWebhookRoute(
      signedCreemWebhookRequest({
        id: 'evt_creem_disp_lost',
        eventType: 'dispute.closed',
        object: {
          status: 'lost',
          order: { transaction: 'tx_p245' },
          metadata: { order_id: order.id },
        },
      }),
      { params: Promise.resolve({ provider: 'creem' }) },
    );
    expect(lostWebhook.status).toBe(200);
    expect((await getOrderById(order.id))?.entitlementStatus).toBe('revoked_refund');
    expect((await getOrderById(order.id))?.paymentStatus).toBe('disputed_lost');
  });

  it('Paddle Billing checkout, Paddle-Signature verification, MoR tax totals, adjustments & refund lifecycle', async () => {
    process.env.PAYMENT_PROVIDER = 'paddle';
    process.env.PADDLE_API_KEY = 'pdl_sdbx_apikey_test_123';
    process.env.PADDLE_WEBHOOK_SECRET = 'pdl_ntfset_test_secret_123';
    process.env.PADDLE_PRICE_ID_NATAL_BLUEPRINT = 'pri_paddle_natal_1999';
    process.env.OPS_ADMIN_SECRET = 'ops_secret_paddle';

    let capturedUrl = '';
    let capturedBody: Record<string, unknown> = {};
    const checkoutFetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async (url, init) => {
      capturedUrl = String(url);
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          data: {
            id: 'txn_paddle_001',
            checkout: {
              url: `https://app.ichingnames.com/checkout?order_id=${(capturedBody.custom_data as Record<string, string>)?.order_id}&_ptxn=txn_paddle_001`,
            },
          },
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const { visitorCookie, chartId } = await createSampleChart('48.0.0.1');
    const chkRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: visitorCookie },
        body: JSON.stringify({ chartId, email: 'paddle-buyer@example.com' }),
      }),
    );
    expect(chkRes.status).toBe(200);
    const chk = await chkRes.json();
    expect(chk.mode).toBe('paddle');
    expect(chk.checkoutUrl).toContain('/checkout?order_id=');
    expect(chk.checkoutUrl).toContain('_ptxn=txn_paddle_001');
    expect(capturedUrl).toBe('https://sandbox-api.paddle.com/transactions');
    expect((capturedBody.items as Array<{ price_id: string }>)[0]?.price_id).toBe('pri_paddle_natal_1999');
    checkoutFetchSpy.mockRestore();

    const storedOrder = await getOrderById(chk.orderId);
    expect(storedOrder?.paymentProvider).toBe('paddle');
    expect(storedOrder?.providerCheckoutId).toBe('txn_paddle_001');

    // Invalid signature -> 400
    const badSig = await postProviderWebhookRoute(
      new Request('http://localhost/api/webhooks/paddle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'paddle-signature': 'ts=1700000000;h1=deadbeef' },
        body: JSON.stringify({ event_id: 'evt_bad', event_type: 'transaction.completed', data: {} }),
      }),
      { params: Promise.resolve({ provider: 'paddle' }) },
    );
    expect(badSig.status).toBe(400);

    // Expired timestamp (>300s) -> 400
    const staleTs = Math.floor(Date.now() / 1000) - 600;
    const staleSig = await postProviderWebhookRoute(
      signedPaddleWebhookRequest(
        { event_id: 'evt_stale', event_type: 'transaction.completed', data: { id: 'txn_paddle_001' } },
        'pdl_ntfset_test_secret_123',
        staleTs,
      ),
      { params: Promise.resolve({ provider: 'paddle' }) },
    );
    expect(staleSig.status).toBe(400);

    // Mismatched price (e.g. $12.99 subtotal + tax instead of $19.99) -> needs_review, entitlement stays inactive
    const mismatchWh = await postProviderWebhookRoute(
      signedPaddleWebhookRequest({
        event_id: 'evt_paddle_mismatch',
        event_type: 'transaction.completed',
        data: {
          id: 'txn_paddle_001',
          status: 'completed',
          currency_code: 'USD',
          custom_data: { order_id: chk.orderId },
          details: {
            totals: { subtotal: '1299', tax: '200', total: '1499', currency_code: 'USD' },
          },
        },
      }),
      { params: Promise.resolve({ provider: 'paddle' }) },
    );
    expect(mismatchWh.status).toBe(200);
    const mismatchBody = await mismatchWh.json();
    expect(mismatchBody.outcome).toBe('needs_review');
    expect((await getOrderById(chk.orderId))?.entitlementStatus).toBe('inactive');

    // Valid transaction.completed with MoR VAT added (subtotal=1999, tax=380, total=2379) -> processed & active
    const paidWh = await postProviderWebhookRoute(
      signedPaddleWebhookRequest({
        event_id: 'evt_paddle_paid_1',
        event_type: 'transaction.completed',
        data: {
          id: 'txn_paddle_001',
          status: 'completed',
          currency_code: 'USD',
          custom_data: { order_id: chk.orderId },
          details: {
            totals: { subtotal: '1900', tax: '380', total: '2280', currency_code: 'USD' },
          },
        },
      }),
      { params: Promise.resolve({ provider: 'paddle' }) },
    );
    expect(paidWh.status).toBe(200);
    const paidBody = await paidWh.json();
    expect(paidBody.outcome).toBe('processed');

    const afterPaid = await getOrderById(chk.orderId);
    expect(afterPaid?.paymentStatus).toBe('paid');
    expect(afterPaid?.entitlementStatus).toBe('active');
    expect(afterPaid?.providerPaymentId).toBe('txn_paddle_001');

    // Chargeback created -> suspended_dispute; chargeback_reverse approved -> restored active
    const cbOpen = await postProviderWebhookRoute(
      signedPaddleWebhookRequest({
        event_id: 'evt_paddle_cb_open',
        event_type: 'adjustment.created',
        data: {
          id: 'adj_cb_1',
          transaction_id: 'txn_paddle_001',
          action: 'chargeback',
          status: 'approved',
        },
      }),
      { params: Promise.resolve({ provider: 'paddle' }) },
    );
    expect(cbOpen.status).toBe(200);
    expect((await getOrderById(chk.orderId))?.entitlementStatus).toBe('suspended_dispute');

    const cbReverse = await postProviderWebhookRoute(
      signedPaddleWebhookRequest({
        event_id: 'evt_paddle_cb_rev',
        event_type: 'adjustment.updated',
        data: {
          id: 'adj_cb_rev_1',
          transaction_id: 'txn_paddle_001',
          action: 'chargeback_reverse',
          status: 'approved',
        },
      }),
      { params: Promise.resolve({ provider: 'paddle' }) },
    );
    expect(cbReverse.status).toBe(200);
    expect((await getOrderById(chk.orderId))?.entitlementStatus).toBe('active');
    expect((await getOrderById(chk.orderId))?.paymentStatus).toBe('disputed_won');

    // Unapproved refund (pending_approval) does not revoke prematurely
    const pendingAdj = await postProviderWebhookRoute(
      signedPaddleWebhookRequest({
        event_id: 'evt_paddle_ref_pending',
        event_type: 'adjustment.created',
        data: {
          id: 'adj_ref_1',
          transaction_id: 'txn_paddle_001',
          action: 'refund',
          type: 'full',
          status: 'pending_approval',
          totals: { subtotal: '1900', tax: '380', total: '2280', currency_code: 'USD' },
        },
      }),
      { params: Promise.resolve({ provider: 'paddle' }) },
    );
    expect(pendingAdj.status).toBe(200);
    expect((await pendingAdj.json()).outcome).toBe('ignored_event_type');
    expect((await getOrderById(chk.orderId))?.entitlementStatus).toBe('active');

    // Ops initiates refund via API -> Paddle returns pending_approval -> 202 refund_requested & idempotent on retry
    const adjFetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url) === 'https://sandbox-api.paddle.com/adjustments') {
        return new Response(
          JSON.stringify({ data: { id: 'adj_ref_api_1', status: 'pending_approval' } }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch to ${String(url)}`);
    });
    try {
      // Concurrent double-click calls only fire 1 external POST /adjustments
      const [refundApiRes1, refundApiRes2] = await Promise.all([
        postRefundRoute(
          new Request(`http://localhost/api/orders/${chk.orderId}/refund`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_secret_paddle' },
            body: JSON.stringify({ action: 'refund' }),
          }),
          { params: Promise.resolve({ orderId: chk.orderId }) },
        ),
        postRefundRoute(
          new Request(`http://localhost/api/orders/${chk.orderId}/refund`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_secret_paddle' },
            body: JSON.stringify({ action: 'refund' }),
          }),
          { params: Promise.resolve({ orderId: chk.orderId }) },
        ),
      ]);
      expect(refundApiRes1.status).toBe(202);
      expect(refundApiRes2.status).toBe(202);
      const body1 = await refundApiRes1.json();
      const body2 = await refundApiRes2.json();
      expect(body1.mode).toBe('manual_requested');
      expect(body2.mode).toBe('manual_requested');
      expect((await getOrderById(chk.orderId))?.paymentStatus).toBe('refund_requested');
      expect((await getOrderById(chk.orderId))?.entitlementStatus).toBe('active');
      expect(adjFetchSpy).toHaveBeenCalledTimes(1);
      expect(__getEmailLogsForTests().some((m) => m.kind === 'ops_refund_requested')).toBe(true);

      // Third repeat refund API call while refund_requested returns idempotent 202
      const refundApiRes3 = await postRefundRoute(
        new Request(`http://localhost/api/orders/${chk.orderId}/refund`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_secret_paddle' },
          body: JSON.stringify({ action: 'refund' }),
        }),
        { params: Promise.resolve({ orderId: chk.orderId }) },
      );
      expect(refundApiRes3.status).toBe(202);
      const body3 = await refundApiRes3.json();
      expect(body3.idempotent).toBe(true);
      expect(adjFetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      adjFetchSpy.mockRestore();
    }

    // Status route reports canSelfRefund: false while paymentStatus === 'refund_requested'
    const statusWhilePending = await getOrderStatusRoute(
      new Request(`http://localhost/api/orders/${chk.orderId}/status`, {
        headers: { cookie: extractCookiePair(chkRes, 'iching_order_sess') },
      }),
      { params: Promise.resolve({ orderId: chk.orderId }) },
    );
    expect(statusWhilePending.status).toBe(200);
    expect((await statusWhilePending.json()).canSelfRefund).toBe(false);

    // Rejected adjustment restores paymentStatus so order is not trapped in refund_requested
    const rejectedAdj = await postProviderWebhookRoute(
      signedPaddleWebhookRequest({
        event_id: 'evt_paddle_ref_rejected',
        event_type: 'adjustment.updated',
        data: {
          id: 'adj_ref_api_1',
          transaction_id: 'txn_paddle_001',
          action: 'refund',
          type: 'full',
          status: 'rejected',
        },
      }),
      { params: Promise.resolve({ provider: 'paddle' }) },
    );
    expect(rejectedAdj.status).toBe(200);
    expect((await getOrderById(chk.orderId))?.paymentStatus).toBe('paid');

    // Approved adjustment.updated finalizes refund and revokes entitlement
    const approvedAdj = await postProviderWebhookRoute(
      signedPaddleWebhookRequest({
        event_id: 'evt_paddle_ref_approved',
        event_type: 'adjustment.updated',
        data: {
          id: 'adj_ref_api_1',
          transaction_id: 'txn_paddle_001',
          action: 'refund',
          type: 'full',
          status: 'approved',
          totals: { subtotal: '1900', tax: '380', total: '2280', currency_code: 'USD' },
        },
      }),
      { params: Promise.resolve({ provider: 'paddle' }) },
    );
    expect(approvedAdj.status).toBe(200);
    const afterRefund = await getOrderById(chk.orderId);
    expect(afterRefund?.paymentStatus).toBe('fully_refunded');
    expect(afterRefund?.refundedCents).toBe(1900);
    expect(afterRefund?.entitlementStatus).toBe('revoked_refund');
  });

  it('Paddle edge paths: tax-inclusive totals, checkout.url fallback, out-of-order replay, chargeback_warning, partial & immediate approved refunds, negative & conflict safety', async () => {
    process.env.PAYMENT_PROVIDER = 'paddle';
    process.env.PADDLE_API_KEY = 'pdl_sdbx_apikey_test_456';
    process.env.PADDLE_WEBHOOK_SECRET = 'pdl_ntfset_test_secret_456';
    process.env.PADDLE_PRICE_ID_TIMING_ALMANAC = 'pri_paddle_almanac_1299';
    process.env.OPS_ADMIN_SECRET = 'ops_secret_paddle_edge';

    // 1. createCheckout fallback when data.checkout is null + timing_almanac price ID
    const fbFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url) === 'https://sandbox-api.paddle.com/transactions') {
        return new Response(
          JSON.stringify({ data: { id: 'txn_fallback_001', checkout: null } }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch to ${String(url)}`);
    });
    const { visitorCookie, chartId, freeProfileId } = await createSampleChart('49.0.0.1');
    let fallbackOrderId = '';
    try {
      const chkRes = await postCheckoutRoute(
        new Request('http://localhost/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: visitorCookie },
          body: JSON.stringify({
            chartId,
            email: 'paddle-almanac@example.com',
            productType: 'timing_almanac',
          }),
        }),
      );
      expect(chkRes.status).toBe(200);
      const chkBody = await chkRes.json();
      fallbackOrderId = chkBody.orderId;
      expect(chkBody.checkoutUrl).toContain(`/checkout?order_id=${encodeURIComponent(fallbackOrderId)}&_ptxn=txn_fallback_001`);
    } finally {
      fbFetch.mockRestore();
    }

    // 2. Signature boundaries: future ts (+600) -> 400, -301s -> 400, -299s & multi-h1 -> 200
    const secret = 'pdl_ntfset_test_secret_456';
    const nowSec = Math.floor(Date.now() / 1000);
    // Deterministic clock around Paddle 300s signature tolerance boundary
    const fixedNowMs = Date.parse('2026-06-01T12:00:00Z');
    const fixedNowSec = Math.floor(fixedNowMs / 1000);
    vi.useFakeTimers();
    vi.setSystemTime(fixedNowMs);
    try {
      const futureRes = await postProviderWebhookRoute(
        signedPaddleWebhookRequest(
          { event_id: 'evt_fut', event_type: 'transaction.completed', data: { id: 'txn_fallback_001' } },
          secret,
          fixedNowSec + 301,
        ),
        { params: Promise.resolve({ provider: 'paddle' }) },
      );
      expect(futureRes.status).toBe(400);

      const exactExpiredRes = await postProviderWebhookRoute(
        signedPaddleWebhookRequest(
          { event_id: 'evt_exp_301', event_type: 'transaction.completed', data: { id: 'txn_fallback_001' } },
          secret,
          fixedNowSec - 301,
        ),
        { params: Promise.resolve({ provider: 'paddle' }) },
      );
      expect(exactExpiredRes.status).toBe(400);

      const validBoundaryRaw = JSON.stringify({
        event_id: 'evt_tax_inc_paid',
        event_type: 'transaction.completed',
        data: {
          id: 'txn_fallback_001',
          status: 'completed',
          currency_code: 'USD',
          custom_data: { order_id: fallbackOrderId },
          details: {
            // Tax-inclusive pricing: subtotal (1008) < order.amountCents (1200) === total (1200)
            totals: { subtotal: '1008', tax: '192', total: '1200', currency_code: 'USD' },
          },
        },
      });
      const validBoundarySig = computePaddleWebhookSignature(validBoundaryRaw, secret, fixedNowSec - 300);
      const h1Only = validBoundarySig.split(';')[1];
      const multiSigHeader = `ts=${fixedNowSec - 300};h1=0000000000000000000000000000000000000000000000000000000000000000;${h1Only}`;
      const taxIncRes = await postProviderWebhookRoute(
        new Request('http://localhost/api/webhooks/paddle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'paddle-signature': multiSigHeader },
          body: validBoundaryRaw,
        }),
        { params: Promise.resolve({ provider: 'paddle' }) },
      );
      expect(taxIncRes.status).toBe(200);
      expect((await taxIncRes.json()).outcome).toBe('processed');
      expect((await getOrderById(fallbackOrderId))?.entitlementStatus).toBe('active');
    } finally {
      vi.useRealTimers();
    }

    // 3. Conflicting orderIdHint pointing to another order while txn_fallback_001 belongs to fallbackOrderId -> needs_review (matching amount 1200!)
    const otherOrder = await createOrder({
      chartId,
      freeProfileId,
      email: 'other-paddle@example.com',
      orderSessionToken: 'os_other_pdl',
      paymentProvider: 'paddle',
      amountCents: 1200,
    });
    const conflictRes = await postProviderWebhookRoute(
      signedPaddleWebhookRequest(
        {
          event_id: 'evt_conflict_txn',
          event_type: 'transaction.completed',
          data: {
            id: 'txn_fallback_001',
            status: 'completed',
            currency_code: 'USD',
            custom_data: { order_id: otherOrder.id },
            details: { totals: { subtotal: '1200', total: '1200', currency_code: 'USD' } },
          },
        },
        secret,
      ),
      { params: Promise.resolve({ provider: 'paddle' }) },
    );
    expect(conflictRes.status).toBe(200);
    expect((await conflictRes.json()).outcome).toBe('needs_review');
    const conflictMail = [...__getEmailLogsForTests()].reverse().find((m) => m.kind === 'ops_payment_review');
    expect(conflictMail?.html).toMatch(/Conflicting provider(Checkout|Payment)Id/);

    // 3b. Cross-table conflict in BOTH directions:
    // - legacy order colliding with a pack-only topup_order's providerPaymentId -> needs_review
    // - pack topup_order colliding with a legacy order's providerPaymentId -> needs_review
    const crossUser = await findOrCreateUserByEmail('cross-table@example.com', 'en');
    const packOnly = await createTopupOrder({
      userId: crossUser.id,
      email: 'cross-table@example.com',
      kind: 'pack',
      packCode: 'pack_1200',
      paymentProvider: 'paddle',
      amountCents: 1200,
      baseCredits: 1200,
      bonusCredits: 100,
    });
    const packPaid = await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: 'evt_pack_only_bind',
      eventType: 'transaction.completed',
      kind: 'checkout_completed',
      topupOrderIdHint: packOnly.id,
      providerPaymentId: 'txn_pack_only_999',
      paid: true,
      amountTotalCents: 1200,
      currency: 'usd',
    });
    expect(packPaid.outcome).toBe('processed');

    const legacyVsPack = await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: 'evt_legacy_hits_pack',
      eventType: 'transaction.completed',
      kind: 'checkout_completed',
      orderIdHint: otherOrder.id,
      providerPaymentId: 'txn_pack_only_999',
      paid: true,
      amountTotalCents: 1200,
      currency: 'usd',
    });
    expect(legacyVsPack.outcome).toBe('needs_review');
    const legacyVsPackMail = [...__getEmailLogsForTests()].reverse().find((m) => m.kind === 'ops_payment_review');
    expect(legacyVsPackMail?.html).toContain(`already bound to topup ${packOnly.id}`);

    // Genuine orders-only legacy order (topupOrderId === null) -> exercises reverse cross-table `orders` conflict check!
    const legacyOnlyOrder = await createOrder({
      chartId,
      freeProfileId,
      email: 'legacy-only@example.com',
      orderSessionToken: 'os_legacy_only',
      paymentProvider: 'paddle',
      amountCents: 1200,
    });
    const legacyOnlyPaid = await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: 'evt_legacy_only_bind',
      eventType: 'transaction.completed',
      kind: 'checkout_completed',
      orderIdHint: legacyOnlyOrder.id,
      providerPaymentId: 'txn_legacy_only_888',
      paid: true,
      amountTotalCents: 1200,
      currency: 'usd',
    });
    expect(legacyOnlyPaid.outcome).toBe('processed');

    const packOnly2 = await createTopupOrder({
      userId: crossUser.id,
      email: 'cross-table@example.com',
      kind: 'pack',
      packCode: 'pack_1200',
      paymentProvider: 'paddle',
      amountCents: 1200,
      baseCredits: 1200,
      bonusCredits: 100,
    });
    const packVsLegacy = await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: 'evt_pack_hits_legacy',
      eventType: 'transaction.completed',
      kind: 'checkout_completed',
      topupOrderIdHint: packOnly2.id,
      providerPaymentId: 'txn_legacy_only_888',
      paid: true,
      amountTotalCents: 1200,
      currency: 'usd',
    });
    expect(packVsLegacy.outcome).toBe('needs_review');
    const packVsLegacyMail = [...__getEmailLogsForTests()].reverse().find((m) => m.kind === 'ops_payment_review');
    expect(packVsLegacyMail?.html).toContain(`already bound to order ${legacyOnlyOrder.id}`);

    // 4. chargeback_warning suspends dispute (not permanent refund), chargeback_warning_reverse restores active
    const warnOpen = await postProviderWebhookRoute(
      signedPaddleWebhookRequest(
        {
          event_id: 'evt_cb_warn_open',
          event_type: 'adjustment.created',
          data: {
            id: 'adj_warn_1',
            transaction_id: 'txn_fallback_001',
            action: 'chargeback_warning',
            status: 'approved',
          },
        },
        secret,
      ),
      { params: Promise.resolve({ provider: 'paddle' }) },
    );
    expect(warnOpen.status).toBe(200);
    expect((await getOrderById(fallbackOrderId))?.entitlementStatus).toBe('suspended_dispute');

    const warnRev = await postProviderWebhookRoute(
      signedPaddleWebhookRequest(
        {
          event_id: 'evt_cb_warn_rev',
          event_type: 'adjustment.updated',
          data: {
            id: 'adj_warn_rev_1',
            transaction_id: 'txn_fallback_001',
            action: 'chargeback_warning_reverse',
            status: 'approved',
          },
        },
        secret,
      ),
      { params: Promise.resolve({ provider: 'paddle' }) },
    );
    expect(warnRev.status).toBe(200);
    expect((await getOrderById(fallbackOrderId))?.entitlementStatus).toBe('active');

    // 5. Partial refund webhook -> partially_refunded; negative refund amount -> needs_review
    const negRefund = await postProviderWebhookRoute(
      signedPaddleWebhookRequest(
        {
          event_id: 'evt_neg_ref',
          event_type: 'adjustment.created',
          data: {
            id: 'adj_neg_1',
            transaction_id: 'txn_fallback_001',
            action: 'refund',
            type: 'partial',
            status: 'approved',
            totals: { subtotal: '-200', total: '-200' },
          },
        },
        secret,
      ),
      { params: Promise.resolve({ provider: 'paddle' }) },
    );
    expect(negRefund.status).toBe(200);
    expect((await negRefund.json()).outcome).toBe('needs_review');

    const partRefWh = await postProviderWebhookRoute(
      signedPaddleWebhookRequest(
        {
          event_id: 'evt_part_ref_1',
          event_type: 'adjustment.created',
          data: {
            id: 'adj_part_1',
            transaction_id: 'txn_fallback_001',
            action: 'refund',
            type: 'partial',
            status: 'approved',
            totals: { subtotal: '500', total: '500' },
          },
        },
        secret,
      ),
      { params: Promise.resolve({ provider: 'paddle' }) },
    );
    expect(partRefWh.status).toBe(200);
    expect((await getOrderById(fallbackOrderId))?.paymentStatus).toBe('partially_refunded');
    expect((await getOrderById(fallbackOrderId))?.refundedCents).toBe(500);

    // 6. issueRefund provider 503 failure rolls back refund_requested -> partially_refunded; retry partial refund returning approved -> 200 fully_refunded
    const failFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response('upstream error', { status: 500 });
    });
    try {
      const failRes = await postRefundRoute(
        new Request(`http://localhost/api/orders/${fallbackOrderId}/refund`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_secret_paddle_edge' },
          body: JSON.stringify({ action: 'refund' }),
        }),
        { params: Promise.resolve({ orderId: fallbackOrderId }) },
      );
      expect(failRes.status).toBe(503);
      expect((await getOrderById(fallbackOrderId))?.paymentStatus).toBe('partially_refunded');
    } finally {
      failFetch.mockRestore();
    }

    let seenAdjPayload: Record<string, unknown> = {};
    const partialApiFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const u = String(url);
      if (u === 'https://sandbox-api.paddle.com/transactions/txn_fallback_001') {
        return new Response(
          JSON.stringify({
            data: {
              items: [{ price: { tax_mode: 'external' } }],
              details: { line_items: [{ id: 'txnitm_001' }] },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (u === 'https://sandbox-api.paddle.com/adjustments') {
        seenAdjPayload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({ data: { id: 'adj_part_api_2', status: 'approved' } }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch to ${u}`);
    });
    try {
      const okPartialRefund = await postRefundRoute(
        new Request(`http://localhost/api/orders/${fallbackOrderId}/refund`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_secret_paddle_edge' },
          body: JSON.stringify({ action: 'refund' }),
        }),
        { params: Promise.resolve({ orderId: fallbackOrderId }) },
      );
      expect(okPartialRefund.status).toBe(200);
      const okBody = await okPartialRefund.json();
      expect(okBody.mode).toBe('automated');
      expect(okBody.paymentStatus).toBe('fully_refunded');
      expect(okBody.entitlementStatus).toBe('revoked_refund');
      expect(seenAdjPayload.type).toBe('partial');
      expect((seenAdjPayload.items as Array<{ item_id: string; amount: string; tax_mode: string }>)[0]).toEqual({
        item_id: 'txnitm_001',
        type: 'partial',
        amount: '700',
        tax_mode: 'external',
      });
    } finally {
      partialApiFetch.mockRestore();
    }

    // 7. Out-of-order Paddle adjustment arriving before transaction.completed is replayed cleanly
    const oooOrder = await createOrder({
      chartId,
      freeProfileId,
      email: 'paddle-ooo@example.com',
      orderSessionToken: 'os_pdl_ooo',
      paymentProvider: 'paddle',
      amountCents: 1299,
    });
    const earlyAdjRes = await postProviderWebhookRoute(
      signedPaddleWebhookRequest(
        {
          event_id: 'evt_pdl_ooo_adj',
          event_type: 'adjustment.created',
          data: {
            id: 'adj_ooo_1',
            transaction_id: 'txn_ooo_001',
            action: 'refund',
            type: 'full',
            status: 'approved',
            totals: { subtotal: '1299', total: '1299' },
          },
        },
        secret,
      ),
      { params: Promise.resolve({ provider: 'paddle' }) },
    );
    expect((await earlyAdjRes.json()).outcome).toBe('unmatched_retry');

    const paidOooRes = await postProviderWebhookRoute(
      signedPaddleWebhookRequest(
        {
          event_id: 'evt_pdl_ooo_paid',
          event_type: 'transaction.completed',
          data: {
            id: 'txn_ooo_001',
            status: 'completed',
            currency_code: 'USD',
            custom_data: { order_id: oooOrder.id },
            details: { totals: { subtotal: '1299', total: '1299', currency_code: 'USD' } },
          },
        },
        secret,
      ),
      { params: Promise.resolve({ provider: 'paddle' }) },
    );
    expect((await paidOooRes.json()).outcome).toBe('processed');
    expect((await getOrderById(oooOrder.id))?.entitlementStatus).toBe('revoked_refund');
    expect((await getOrderById(oooOrder.id))?.paymentStatus).toBe('fully_refunded');

    expect(typeof buildMeOverview).toBe('function');
  });
});
