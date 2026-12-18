import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as postProfileRoute } from '../src/app/api/bazi/profile/route';
import { POST as postCheckoutRoute } from '../src/app/api/checkout/route';
import { GET as getCronSweeperRoute } from '../src/app/api/cron/sweeper/route';
import { POST as postRefundRoute } from '../src/app/api/orders/[orderId]/refund/route';
import { POST as postProviderWebhookRoute } from '../src/app/api/webhooks/[provider]/route';
import { __resetAuthMemoryForTests } from '../src/lib/auth/session';
import { __getEmailLogsForTests, __resetEmailLogsForTests } from '../src/lib/email';
import { __resetRateLimiterForTests } from '../src/lib/guardrails';
import { computeCreemWebhookSignature } from '../src/lib/payments/providers/creem';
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

describe('Phase 2: Multi-Provider Payments, Creem.io & Consistency', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    __resetMemoryStoreForTests();
    __resetCommercialMemoryForTests();
    __resetEmailLogsForTests();
    __resetRateLimiterForTests();
    __resetAuthMemoryForTests();
    delete process.env.PAYMENT_PROVIDER;
    delete process.env.CREEM_API_KEY;
    delete process.env.CREEM_WEBHOOK_SECRET;
    delete process.env.CREEM_ENV;
    delete process.env.CREEM_PRODUCT_ID_NATAL_BLUEPRINT;
    delete process.env.CREEM_PRODUCT_ID_TIMING_ALMANAC;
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
          order: { id: 'ord_creem_1', transaction: 'tx_creem_1', amount: 1999, currency: 'usd' },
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
});
