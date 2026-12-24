import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as postAccountDeleteRoute } from '../src/app/api/account/delete/route';
import { POST as postOtpRequestRoute } from '../src/app/api/auth/otp/request/route';
import { POST as postOtpVerifyRoute } from '../src/app/api/auth/otp/verify/route';
import { POST as postProfileRoute } from '../src/app/api/bazi/profile/route';
import { POST as postCheckoutRoute } from '../src/app/api/checkout/route';
import { GET as getCreditsMeRoute } from '../src/app/api/credits/me/route';
import { POST as postRedeemRoute } from '../src/app/api/credits/redeem/route';
import { POST as postTopupRoute } from '../src/app/api/credits/topup/route';
import { GET as getCronSweeperRoute } from '../src/app/api/cron/sweeper/route';
import { POST as postOpsAdjustRoute } from '../src/app/api/ops/credits/adjust/route';
import {
  GET as getOpsBatchesRoute,
  PATCH as patchOpsBatchesRoute,
  POST as postOpsBatchesRoute,
} from '../src/app/api/ops/redemption-batches/route';
import { POST as postOpsTopupRefundRoute } from '../src/app/api/ops/topups/[topupOrderId]/refund/route';
import { POST as postRefundRoute } from '../src/app/api/orders/[orderId]/refund/route';
import { GET as getOrderStatusRoute } from '../src/app/api/orders/[orderId]/status/route';
import { GET as getReportRoute } from '../src/app/api/reports/[orderId]/route';
import { GET as getTopupStatusRoute } from '../src/app/api/topups/[topupOrderId]/status/route';
import { POST as postProviderWebhookRoute } from '../src/app/api/webhooks/[provider]/route';
import { __resetAuthMemoryForTests, findOrCreateUserByEmail } from '../src/lib/auth/session';
import { deleteUserAccountCompletely } from '../src/lib/auth/account-delete';
import {
  __getCreditsMemorySnapshotForTests,
  __resetCreditsMemoryForTests,
  clawbackTopupCredits,
  expireDueBonusLots,
  getCreditBalanceSummary,
  grantCredits,
  hasActiveDebtOrOpenDispute,
  opsAdjustCredits,
  refundOrderCredits,
  restoreDisputeHeldTopupCredits,
  spendCreditsFEFO,
} from '../src/lib/credits/ledger';
import { computePackBonusCredits, TOPUP_PACKS } from '../src/lib/credits/packs';
import { createRedemptionBatch, redeemCodeForUser } from '../src/lib/credits/redemption';
import { createTopupOrder, getTopupOrderById } from '../src/lib/credits/topups';
import { __getEmailLogsForTests, __resetEmailLogsForTests } from '../src/lib/email';
import { __resetRateLimiterForTests } from '../src/lib/guardrails';
import { __resetIChingMemoryForTests } from '../src/lib/iching-store';
import { computeCreemWebhookSignature } from '../src/lib/payments/providers/creem';
import { computePaddleWebhookSignature } from '../src/lib/payments/providers/paddle';
import { getPaymentProvider } from '../src/lib/payments';
import { executeTopupRefund } from '../src/lib/payments/refund';
import { REPORT_PRODUCTS } from '../src/lib/products';
import { __resetProfilesMemoryForTests } from '../src/lib/profiles-store';
import { __resetMemoryStoreForTests } from '../src/lib/store';
import {
  __resetCommercialMemoryForTests,
  applyPaymentLifecycleEvent,
  claimReportJobLease,
  failReportJobAttempt,
  getOrderById,
  getReportJobByOrderId,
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

function mergeCookies(...pairs: string[]): string {
  return pairs.filter(Boolean).join('; ');
}

async function loginOtp(email: string, ip = '60.0.0.1') {
  const reqRes = await postOtpRequestRoute(
    new Request('http://localhost/api/auth/otp/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify({ email }),
    }),
  );
  expect(reqRes.status).toBe(200);
  const mail = [...__getEmailLogsForTests()]
    .reverse()
    .find((m) => m.to === email.trim().toLowerCase() && m.kind === 'auth_otp')!;
  const code = mail.html.match(/<strong>(\d{6})<\/strong>/)![1];
  const verifyRes = await postOtpVerifyRoute(
    new Request('http://localhost/api/auth/otp/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify({ email, code }),
    }),
  );
  expect(verifyRes.status).toBe(200);
  return {
    sessionCookie: extractCookiePair(verifyRes, 'iching_sess'),
    body: await verifyRes.json(),
  };
}

async function createChart(cookie = '', ip = '60.0.1.1') {
  const res = await postProfileRoute(
    new Request('http://localhost/api/bazi/profile', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': ip,
        ...(cookie ? { cookie } : {}),
      },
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
  const visitorCookie = extractCookiePair(res, 'iching_vid');
  const body = await res.json();
  return { chartId: body.chartId as string, visitorCookie };
}

function signedPaddleWebhookRequest(payload: Record<string, unknown>, secret = 'pdl_ntfset_credits_test') {
  const rawBody = JSON.stringify(payload);
  const sig = computePaddleWebhookSignature(rawBody, secret);
  return new Request('http://localhost/api/webhooks/paddle', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'paddle-signature': sig },
    body: rawBody,
  });
}

function signedCreemWebhookRequest(payload: Record<string, unknown>, secret = 'whsec_creem_credits_test') {
  const rawBody = JSON.stringify(payload);
  const sig = computeCreemWebhookSignature(rawBody, secret);
  return new Request('http://localhost/api/webhooks/creem', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'creem-signature': sig },
    body: rawBody,
  });
}

describe('Phase 4: Credits System, Bonuses, Redemption Codes & Plan B Direct Purchase', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    __resetMemoryStoreForTests();
    __resetCommercialMemoryForTests();
    __resetCreditsMemoryForTests();
    __resetAuthMemoryForTests();
    __resetProfilesMemoryForTests();
    __resetIChingMemoryForTests();
    __resetEmailLogsForTests();
    __resetRateLimiterForTests();
    delete process.env.PAYMENT_PROVIDER;
    delete process.env.PADDLE_API_KEY;
    delete process.env.PADDLE_WEBHOOK_SECRET;
    delete process.env.PADDLE_ENV;
    delete process.env.PADDLE_CREDITS_PRODUCT_ID;
    delete process.env.PADDLE_PRICE_ID_NATAL_BLUEPRINT;
    delete process.env.PADDLE_PRICE_ID_TIMING_ALMANAC;
    delete process.env.CREEM_API_KEY;
    delete process.env.CREEM_WEBHOOK_SECRET;
    delete process.env.CREEM_ENV;
    delete process.env.CREEM_CREDITS_PRODUCT_ID;
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;
    delete process.env.SIGNUP_BONUS_CREDITS;
    delete process.env.SIGNUP_BONUS_EXPIRES_DAYS;
    delete process.env.OPS_ADMIN_SECRET;
    delete process.env.CRON_SECRET;
    delete process.env.AUTH_OTP_PEPPER;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...savedEnv };
  });

  it('Product pricing and pack bonus rules match confirmed spec (1900 / 1200 credits, 100 credits = $1)', () => {
    expect(REPORT_PRODUCTS.natal_blueprint.priceCredits).toBe(1900);
    expect(REPORT_PRODUCTS.natal_blueprint.amountCents).toBe(1900);
    expect(REPORT_PRODUCTS.timing_almanac.priceCredits).toBe(1200);
    expect(REPORT_PRODUCTS.timing_almanac.amountCents).toBe(1200);

    expect(computePackBonusCredits(TOPUP_PACKS.pack_500)).toBe(0);
    expect(computePackBonusCredits(TOPUP_PACKS.pack_1200)).toBe(100);
    expect(computePackBonusCredits(TOPUP_PACKS.pack_2000)).toBe(300);
    expect(computePackBonusCredits(TOPUP_PACKS.pack_5000)).toBe(1250);
  });

  it('Signup bonus: granted once with expiry, idempotent on re-login, blocked after account delete + re-register, old user scrubbed', async () => {
    process.env.SIGNUP_BONUS_CREDITS = '300';
    process.env.SIGNUP_BONUS_EXPIRES_DAYS = '30';

    const first = await loginOtp('bonus-user@example.com', '60.1.0.1');
    expect(first.body.signupBonus.granted).toBe(true);
    expect(first.body.signupBonus.credits).toBe(300);
    expect(first.body.signupBonus.expiresAt).toBeTruthy();

    const meRes = await getCreditsMeRoute(
      new Request('http://localhost/api/credits/me', { headers: { cookie: first.sessionCookie } }),
    );
    expect(meRes.status).toBe(200);
    const meJson = await meRes.json();
    expect(meJson.balance.availableCredits).toBe(300);
    expect(meJson.balance.bonusBalance).toBe(300);
    expect(meJson.balance.paidBalance).toBe(0);
    expect(meJson.balance.nextExpiryAt).toBeTruthy();

    const second = await loginOtp('bonus-user@example.com', '60.1.0.2');
    expect(second.body.signupBonus.granted).toBe(false);
    expect(second.body.signupBonus.credits).toBe(0);

    const oldUserId = first.body.user.id as string;
    const delRes = await postAccountDeleteRoute(
      new Request('http://localhost/api/account/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: second.sessionCookie },
        body: JSON.stringify({ confirm: 'DELETE' }),
      }),
    );
    expect(delRes.status).toBe(200);

    // Verify original user's lots & balance were zeroed and audit entry written
    const oldBal = await getCreditBalanceSummary(oldUserId);
    expect(oldBal.bonusBalance).toBe(0);
    expect(oldBal.recentLedger.some((e) => e.entryType === 'account_deleted')).toBe(true);

    const reregister = await loginOtp('bonus-user@example.com', '60.1.0.3');
    expect(reregister.body.signupBonus.granted).toBe(false);
    expect((await getCreditBalanceSummary(reregister.body.user.id)).availableCredits).toBe(0);
  });

  it('Top-up pack via Paddle Inline Price prefers PADDLE_CREDITS_PRODUCT_ID over legacy price IDs & is idempotent across distinct event IDs', async () => {
    process.env.PAYMENT_PROVIDER = 'paddle';
    process.env.PADDLE_API_KEY = 'pdl_sdbx_credits_key';
    process.env.PADDLE_WEBHOOK_SECRET = 'pdl_ntfset_credits_test';
    process.env.PADDLE_CREDITS_PRODUCT_ID = 'pro_credits_001';
    process.env.PADDLE_PRICE_ID_NATAL_BLUEPRINT = 'pri_legacy_1999';
    process.env.SIGNUP_BONUS_CREDITS = '0';

    const login = await loginOtp('topup-paddle@example.com', '60.2.0.1');

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { id: 'txn_pack_2000', checkout: null } }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const topupRes = await postTopupRoute(
      new Request('http://localhost/api/credits/topup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: login.sessionCookie },
        body: JSON.stringify({ packCode: 'pack_2000' }),
      }),
    );
    expect(topupRes.status).toBe(200);
    const topupJson = await topupRes.json();
    expect(topupJson.amountCents).toBe(2000);
    expect(topupJson.baseCredits).toBe(2000);
    expect(topupJson.bonusCredits).toBe(300);

    const sentBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(sentBody.items[0].price.product_id).toBe('pro_credits_001');
    expect(sentBody.items[0].price.unit_price.amount).toBe('2000');

    // Full-price direct_shortfall checkout MUST also prefer PADDLE_CREDITS_PRODUCT_ID inline pricing over legacy PADDLE_PRICE_ID_NATAL_BLUEPRINT
    const { chartId: directChartId, visitorCookie: directVisCookie } = await createChart(login.sessionCookie, '60.2.0.9');
    const directFetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { id: 'txn_direct_inline_1900', checkout: null } }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const directRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: mergeCookies(login.sessionCookie, directVisCookie) },
        body: JSON.stringify({ chartId: directChartId, productType: 'natal_blueprint' }),
      }),
    );
    expect(directRes.status).toBe(200);
    const directSent = JSON.parse(String(directFetchSpy.mock.calls[directFetchSpy.mock.calls.length - 1][1]?.body));
    expect(directSent.items[0].price_id).toBeUndefined();
    expect(directSent.items[0].price.product_id).toBe('pro_credits_001');
    expect(directSent.items[0].price.unit_price.amount).toBe('1900');

    const whBase = {
      event_type: 'transaction.completed',
      data: {
        id: 'txn_pack_2000',
        status: 'completed',
        currency_code: 'USD',
        custom_data: { topup_order_id: topupJson.topupOrderId },
        details: { totals: { subtotal: '2000', tax: '400', total: '2400', currency_code: 'USD' } },
      },
    };
    const wh1 = await postProviderWebhookRoute(
      signedPaddleWebhookRequest({ event_id: 'evt_paddle_pack_1', ...whBase }),
      { params: Promise.resolve({ provider: 'paddle' }) },
    );
    const wh2 = await postProviderWebhookRoute(
      signedPaddleWebhookRequest({ event_id: 'evt_paddle_pack_1', ...whBase }),
      { params: Promise.resolve({ provider: 'paddle' }) },
    );
    // Distinct event_id exercises creditStatus === 'credited' & grantCredits idempotency!
    const wh3 = await postProviderWebhookRoute(
      signedPaddleWebhookRequest({ event_id: 'evt_paddle_pack_2', ...whBase }),
      { params: Promise.resolve({ provider: 'paddle' }) },
    );
    expect((await wh1.json()).outcome).toBe('processed');
    expect((await wh2.json()).outcome).toBe('duplicate');
    expect((await wh3.json()).outcome).toBe('processed');

    const statusRes = await getTopupStatusRoute(
      new Request(`http://localhost/api/topups/${topupJson.topupOrderId}/status`, {
        headers: { cookie: login.sessionCookie },
      }),
      { params: Promise.resolve({ topupOrderId: topupJson.topupOrderId }) },
    );
    const statusJson = await statusRes.json();
    expect(statusJson.creditStatus).toBe('credited');
    expect(statusJson.balance.paidBalance).toBe(2000);
    expect(statusJson.balance.bonusBalance).toBe(300);
    expect(statusJson.balance.availableCredits).toBe(2300);
  });

  it('FEFO order (expiring bonus -> permanent bonus -> paid), expiringSoonCredits, and idempotent sweeper', async () => {
    const userId = '00000000-0000-0000-0000-000000000001';
    const now = new Date();
    const soon = new Date(now.getTime() + 5 * 86_400_000);
    const later = new Date(now.getTime() + 30 * 86_400_000);
    const alreadyExpired = new Date(now.getTime() - 1000);

    await grantCredits({ userId, bucket: 'paid', amount: 1000, sourceType: 'topup_paid', sourceId: 't_paid', idempotencyKey: 'g_paid', entryType: 'topup_paid' });
    await grantCredits({ userId, bucket: 'bonus', amount: 200, sourceType: 'redemption_code', sourceId: 'r_perm', idempotencyKey: 'g_perm', entryType: 'redemption_code', expiresAt: null });
    await grantCredits({ userId, bucket: 'bonus', amount: 150, sourceType: 'signup_bonus', sourceId: 's_later', idempotencyKey: 'g_later', entryType: 'signup_bonus', expiresAt: later });
    await grantCredits({ userId, bucket: 'bonus', amount: 100, sourceType: 'redemption_code', sourceId: 'r_soon', idempotencyKey: 'g_soon', entryType: 'redemption_code', expiresAt: soon });
    await grantCredits({ userId, bucket: 'bonus', amount: 500, sourceType: 'redemption_code', sourceId: 'r_exp', idempotencyKey: 'g_exp', entryType: 'redemption_code', expiresAt: alreadyExpired });

    const beforeBal = await getCreditBalanceSummary(userId, now);
    expect(beforeBal.availableCredits).toBe(1450);
    expect(beforeBal.expiringSoonCredits).toBe(100);
    expect(beforeBal.nextExpiryAt).toBe(soon.toISOString());

    const spend1 = await spendCreditsFEFO({ userId, amount: 300, idempotencyKey: 'sp_fefo_1', refType: 'order', refId: 'o1', now });
    expect(spend1.ok).toBe(true);
    if (spend1.ok) {
      expect(spend1.bonusUsed).toBe(300);
      expect(spend1.paidUsed).toBe(0);
      expect(spend1.lotAllocations.map((a) => a.amount)).toEqual([100, 150, 50]);
    }

    // Second spend spills over from remaining 150 permanent bonus into paid
    const spend2 = await spendCreditsFEFO({ userId, amount: 200, idempotencyKey: 'sp_fefo_2', refType: 'order', refId: 'o2', now });
    expect(spend2.ok).toBe(true);
    if (spend2.ok) {
      expect(spend2.bonusUsed).toBe(150);
      expect(spend2.paidUsed).toBe(50);
    }

    const sweep1 = await (await getCronSweeperRoute(new Request('http://localhost/api/cron/sweeper'))).json();
    expect(sweep1.expiredBonusLots).toBe(1);
    expect(sweep1.expiredBonusCredits).toBe(500);
    const sweep2 = await (await getCronSweeperRoute(new Request('http://localhost/api/cron/sweeper'))).json();
    expect(sweep2.expiredBonusLots).toBe(0);
  });

  it('Plan B direct purchase: partial shortfall, legitimate fiat refund unwinds cleanly (NO negative debt!), tiny shortfall, full-credits instant unlock', async () => {
    process.env.SIGNUP_BONUS_CREDITS = '300';
    process.env.PAYMENT_PROVIDER = 'creem';
    process.env.CREEM_API_KEY = 'creem_test_credits';
    process.env.CREEM_WEBHOOK_SECRET = 'whsec_creem_credits_test';
    process.env.CREEM_CREDITS_PRODUCT_ID = 'prod_creem_credits';
    process.env.OPS_ADMIN_SECRET = 'ops_planb_secret';

    const login = await loginOtp('planb-user@example.com', '60.3.0.1');
    const { chartId, visitorCookie } = await createChart(login.sessionCookie, '60.3.0.2');
    const cookies = mergeCookies(login.sessionCookie, visitorCookie);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'ch_short_1', checkout_url: 'https://checkout.creem.io/ch_short_1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const chk1 = await (
      await postCheckoutRoute(
        new Request('http://localhost/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: cookies },
          body: JSON.stringify({ chartId, productType: 'natal_blueprint' }),
        }),
      )
    ).json();
    expect(chk1.shortfallCredits).toBe(1600);
    expect(chk1.payCents).toBe(1600);

    await postProviderWebhookRoute(
      signedCreemWebhookRequest({
        id: 'evt_creem_short_1',
        eventType: 'checkout.completed',
        object: {
          id: 'ch_short_1',
          status: 'completed',
          order: { id: 'o1', transaction: 'tx_short_1', amount: 1600, currency: 'usd' },
          metadata: { order_id: chk1.orderId, topup_order_id: chk1.topupOrderId },
        },
      }),
      { params: Promise.resolve({ provider: 'creem' }) },
    );
    const paidOrder1 = await getOrderById(chk1.orderId);
    expect(paidOrder1?.bonusCreditsUsed).toBe(300);
    expect(paidOrder1?.paidCreditsUsed).toBe(1600);
    expect((await getReportJobByOrderId(chk1.orderId))?.status).toBe('ready');

    // P0-1 regression: legitimate FULL fiat refund of direct_shortfall order restores 300 bonus & leaves paidBalance === 0 (NOT -1600 debt!)
    await postProviderWebhookRoute(
      signedCreemWebhookRequest({
        id: 'evt_creem_short_refund_1',
        eventType: 'refund.created',
        object: {
          id: 'ref_short_1',
          refund_amount: 1600,
          transaction: { id: 'tx_short_1' },
          metadata: { order_id: chk1.orderId, topup_order_id: chk1.topupOrderId },
        },
      }),
      { params: Promise.resolve({ provider: 'creem' }) },
    );
    const afterFiatRef = await getCreditBalanceSummary(login.body.user.id);
    expect(afterFiatRef.paidBalance).toBe(0);
    expect(afterFiatRef.bonusBalance).toBe(300);
    expect(afterFiatRef.inDebt).toBe(false);
    expect((await getOrderById(chk1.orderId))?.entitlementStatus).toBe('revoked_refund');

    // Tiny shortfall (<100): add 850 paid (total 1150 with 300 bonus) -> buy 1200 -> shortfall 50 -> payCents 100 -> leaves 50 remainder
    await grantCredits({ userId: login.body.user.id, bucket: 'paid', amount: 850, sourceType: 'topup_paid', sourceId: 't_seed_850', idempotencyKey: 'g_seed_850', entryType: 'topup_paid' });
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'ch_tiny_1', checkout_url: 'https://checkout.creem.io/ch_tiny_1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const chk2 = await (
      await postCheckoutRoute(
        new Request('http://localhost/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: cookies },
          body: JSON.stringify({ chartId, productType: 'timing_almanac' }),
        }),
      )
    ).json();
    expect(chk2.shortfallCredits).toBe(50);
    expect(chk2.payCents).toBe(100);
    await postProviderWebhookRoute(
      signedCreemWebhookRequest({
        id: 'evt_creem_tiny_1',
        eventType: 'checkout.completed',
        object: {
          id: 'ch_tiny_1',
          status: 'completed',
          order: { id: 'o2', transaction: 'tx_tiny_1', amount: 100, currency: 'usd' },
          metadata: { order_id: chk2.orderId, topup_order_id: chk2.topupOrderId },
        },
      }),
      { params: Promise.resolve({ provider: 'creem' }) },
    );
    expect((await getCreditBalanceSummary(login.body.user.id)).paidBalance).toBe(50);

    // Full-credits instant settlement (0 external fetch calls!)
    await grantCredits({ userId: login.body.user.id, bucket: 'paid', amount: 2000, sourceType: 'topup_paid', sourceId: 't_seed_2000', idempotencyKey: 'g_seed_2000', entryType: 'topup_paid' });
    const callsBefore = fetchSpy.mock.calls.length;
    const chk3 = await (
      await postCheckoutRoute(
        new Request('http://localhost/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: cookies },
          body: JSON.stringify({ chartId, productType: 'natal_blueprint' }),
        }),
      )
    ).json();
    expect(chk3.settledWithCredits).toBe(true);
    expect(chk3.mode).toBe('credits');
    expect(fetchSpy.mock.calls.length).toBe(callsBefore);
    expect((await getCreditBalanceSummary(login.body.user.id)).paidBalance).toBe(150);
  });

  it('Security boundary: guest checkout with victim email NEVER touches victim paid OR bonus credits (reverse-verified restrictToSourceId)', async () => {
    process.env.SIGNUP_BONUS_CREDITS = '0';
    const victim = await loginOtp('victim@example.com', '60.4.0.1');
    await grantCredits({ userId: victim.body.user.id, bucket: 'paid', amount: 5000, sourceType: 'topup_paid', sourceId: 'victim_paid', idempotencyKey: 'vp', entryType: 'topup_paid' });
    await grantCredits({
      userId: victim.body.user.id,
      bucket: 'bonus',
      amount: 500,
      sourceType: 'redemption_code',
      sourceId: 'victim_bonus',
      idempotencyKey: 'vb',
      entryType: 'redemption_code',
      expiresAt: new Date(Date.now() + 7 * 86_400_000),
    });

    const guestChart = await createChart('', '60.4.0.2');
    const chkJson = await (
      await postCheckoutRoute(
        new Request('http://localhost/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: guestChart.visitorCookie },
          body: JSON.stringify({ chartId: guestChart.chartId, email: 'victim@example.com', productType: 'natal_blueprint' }),
        }),
      )
    ).json();
    expect(chkJson.payCents).toBe(1900);

    await postProviderWebhookRoute(
      new Request('http://localhost/api/webhooks/demo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: 'evt_guest_safe_1',
          eventType: 'checkout.session.completed',
          topupOrderIdHint: chkJson.topupOrderId,
          orderIdHint: chkJson.orderId,
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
      { params: Promise.resolve({ provider: 'demo' }) },
    );

    // If restrictToSourceId were reverted, victim's 500 expiring bonus would have been burned FIRST!
    const victimBal = await getCreditBalanceSummary(victim.body.user.id);
    expect(victimBal.bonusBalance).toBe(500);
    expect(victimBal.paidBalance).toBe(5000);
    const victimPaidLot = __getCreditsMemorySnapshotForTests().lots.find((l) => l.sourceId === 'victim_paid');
    expect(victimPaidLot?.remainingCredits).toBe(5000);
    const guestOrder = await getOrderById(chkJson.orderId);
    expect(guestOrder?.bonusCreditsUsed).toBe(0);
    expect(guestOrder?.paidCreditsUsed).toBe(1900);
    expect(guestOrder?.userId).toBeNull();
  });

  it('Pack bonus farming prevention, dispute hold/release/lost (no double clawback!), out-of-order partial refund, and ops topup refund guard', async () => {
    process.env.SIGNUP_BONUS_CREDITS = '0';
    process.env.PAYMENT_PROVIDER = 'paddle';
    process.env.PADDLE_API_KEY = 'pdl_sdbx_pack_guard';
    process.env.PADDLE_WEBHOOK_SECRET = 'pdl_ntfset_credits_test';
    process.env.PADDLE_CREDITS_PRODUCT_ID = 'pro_credits_001';
    process.env.OPS_ADMIN_SECRET = 'ops_pack_secret';

    const user = await loginOtp('farmer@example.com', '60.8.0.1');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { id: 'txn_pack_5000', checkout: null } }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const topup = await (
      await postTopupRoute(
        new Request('http://localhost/api/credits/topup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: user.sessionCookie },
          body: JSON.stringify({ packCode: 'pack_5000' }),
        }),
      )
    ).json();
    await postProviderWebhookRoute(
      signedPaddleWebhookRequest({
        event_id: 'evt_p5000_paid',
        event_type: 'transaction.completed',
        data: {
          id: 'txn_pack_5000',
          status: 'completed',
          currency_code: 'USD',
          custom_data: { topup_order_id: topup.topupOrderId },
          details: { totals: { subtotal: '5000', total: '5000', currency_code: 'USD' } },
        },
      }),
      { params: Promise.resolve({ provider: 'paddle' }) },
    );
    // Farmer spends 1200 from bonus (leaving 5000 paid + 50 bonus)
    await spendCreditsFEFO({ userId: user.body.user.id, amount: 1200, idempotencyKey: 'farm_spend', refType: 'order', refId: 'farm_ord' });

    // Ops refund WITHOUT force MUST return 409 TOPUP_LOTS_CONSUMED
    const blockedRefund = await postOpsTopupRefundRoute(
      new Request(`http://localhost/api/ops/topups/${topup.topupOrderId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_pack_secret' },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ topupOrderId: topup.topupOrderId }) },
    );
    expect(blockedRefund.status).toBe(409);
    expect((await blockedRefund.json()).code).toBe('TOPUP_LOTS_CONSUMED');

    // Dispute #1 opened -> IMMEDIATELY holds 5000 paid + 50 bonus + 1200 consumed bonus = -1200 debt!
    await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: 'evt_p5000_disp_open_1',
      eventType: 'adjustment.created',
      kind: 'dispute_opened',
      topupOrderIdHint: topup.topupOrderId,
      providerPaymentId: 'txn_pack_5000',
    });
    expect((await getTopupOrderById(topup.topupOrderId))?.creditStatus).toBe('dispute_held');
    expect((await getCreditBalanceSummary(user.body.user.id)).paidBalance).toBe(-1200);
    expect((await getCreditBalanceSummary(user.body.user.id)).inDebt).toBe(true);

    // Dispute #1 WON -> restores EXACTLY 5000 paid lot + 50 bonus lot (no stranded ghost balance!)
    await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: 'evt_p5000_disp_won_1',
      eventType: 'adjustment.updated',
      kind: 'dispute_closed',
      topupOrderIdHint: topup.topupOrderId,
      providerPaymentId: 'txn_pack_5000',
      disputeStatus: 'won',
    });
    expect((await getTopupOrderById(topup.topupOrderId))?.creditStatus).toBe('credited');
    expect((await getCreditBalanceSummary(user.body.user.id)).paidBalance).toBe(5000);
    const snapAfterWin1 = __getCreditsMemorySnapshotForTests();
    const sumPaidLotsAfterWin1 = snapAfterWin1.lots
      .filter((l) => l.userId === user.body.user.id && l.bucket === 'paid')
      .reduce((acc, l) => acc + l.remainingCredits, 0);
    expect(sumPaidLotsAfterWin1).toBe(5000);
    const bonusLotAfterWin1 = snapAfterWin1.lots.find(
      (l) => l.userId === user.body.user.id && l.sourceType === 'topup_bonus',
    );
    expect(bonusLotAfterWin1?.remainingCredits).toBe(50);

    // Second dispute cycle: Dispute #2 opened -> refund arrives WHILE dispute_held (MUST NOT double-claw!) -> Dispute #2 LOST -> follow-up refund
    await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: 'evt_p5000_disp_open_2',
      eventType: 'adjustment.created',
      kind: 'dispute_opened',
      topupOrderIdHint: topup.topupOrderId,
      providerPaymentId: 'txn_pack_5000',
    });
    expect((await getTopupOrderById(topup.topupOrderId))?.creditStatus).toBe('dispute_held');
    expect((await getCreditBalanceSummary(user.body.user.id)).paidBalance).toBe(-1200);

    // Refund arriving while dispute_held MUST NOT double-claw (-2x)
    await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: 'evt_p5000_ref_during_hold',
      eventType: 'adjustment.updated',
      kind: 'refund_updated',
      topupOrderIdHint: topup.topupOrderId,
      providerPaymentId: 'txn_pack_5000',
      providerRefundId: 'adj_during_hold',
      refundDeltaCents: 2000,
    });
    expect((await getCreditBalanceSummary(user.body.user.id)).paidBalance).toBe(-1200);

    // Direct dispute_held -> dispute_closed(lost)
    await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: 'evt_p5000_disp_lost_2',
      eventType: 'adjustment.updated',
      kind: 'dispute_closed',
      topupOrderIdHint: topup.topupOrderId,
      providerPaymentId: 'txn_pack_5000',
      disputeStatus: 'lost',
    });
    expect((await getTopupOrderById(topup.topupOrderId))?.creditStatus).toBe('clawed_back');
    const balAfterLost = await getCreditBalanceSummary(user.body.user.id);
    expect(balAfterLost.paidBalance).toBe(-1200);

    await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: 'evt_p5000_after_lost_ref',
      eventType: 'adjustment.updated',
      kind: 'refund_updated',
      topupOrderIdHint: topup.topupOrderId,
      providerPaymentId: 'txn_pack_5000',
      providerRefundId: 'adj_after_lost',
      refundDeltaCents: 5000,
    });
    expect((await getCreditBalanceSummary(user.body.user.id)).paidBalance).toBe(-1200);

    // Verify all 5000 restored paid credits were actually spendable in a fresh pack_2000 win scenario (shortPaidInLots=1900, paidBalance +400!)
    const u2k = await loginOtp('p2000-win@example.com', '60.8.0.5');
    const tp2k = await createTopupOrder({
      userId: u2k.body.user.id,
      email: 'p2000-win@example.com',
      kind: 'pack',
      packCode: 'pack_2000',
      paymentProvider: 'paddle',
      amountCents: 2000,
      baseCredits: 2000,
      bonusCredits: 300,
    });
    await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: 'evt_p2k_paid',
      eventType: 'transaction.completed',
      kind: 'checkout_completed',
      topupOrderIdHint: tp2k.id,
      providerPaymentId: 'txn_p2k',
      paid: true,
      amountTotalCents: 2000,
      currency: 'usd',
    });
    await spendCreditsFEFO({ userId: u2k.body.user.id, amount: 1900, idempotencyKey: 'p2k_sp', refType: 'order', refId: 'p2k_ord' });
    await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: 'evt_p2k_open',
      eventType: 'adjustment.created',
      kind: 'dispute_opened',
      topupOrderIdHint: tp2k.id,
      providerPaymentId: 'txn_p2k',
    });
    expect((await getCreditBalanceSummary(u2k.body.user.id)).paidBalance).toBe(-1900);
    await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: 'evt_p2k_won',
      eventType: 'adjustment.updated',
      kind: 'dispute_closed',
      topupOrderIdHint: tp2k.id,
      providerPaymentId: 'txn_p2k',
      disputeStatus: 'won',
    });
    const p2kBalAfterWin = await getCreditBalanceSummary(u2k.body.user.id);
    expect(p2kBalAfterWin.paidBalance).toBe(400);
    const p2kPaidLotsSum = __getCreditsMemorySnapshotForTests().lots
      .filter((l) => l.userId === u2k.body.user.id && l.bucket === 'paid')
      .reduce((acc, l) => acc + l.remainingCredits, 0);
    expect(p2kPaidLotsSum).toBe(400);
    const p2kSpendAfterWin = await spendCreditsFEFO({ userId: u2k.body.user.id, amount: 400, idempotencyKey: 'p2k_post_win', refType: 'order', refId: 'p2k_ord2' });
    expect(p2kSpendAfterWin.ok).toBe(true);

    // Out-of-order partial refund BEFORE checkout_completed MUST net out on arrival!
    const oooUser = await loginOtp('ooo-pack@example.com', '60.8.0.2');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { id: 'txn_ooo_pack', checkout: null } }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const oooTopup = await (
      await postTopupRoute(
        new Request('http://localhost/api/credits/topup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: oooUser.sessionCookie },
          body: JSON.stringify({ packCode: 'pack_2000' }),
        }),
      )
    ).json();
    await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: 'evt_ooo_part_ref',
      eventType: 'adjustment.updated',
      kind: 'refund_updated',
      topupOrderIdHint: oooTopup.topupOrderId,
      providerPaymentId: 'txn_ooo_pack',
      providerRefundId: 'adj_ooo_part',
      refundDeltaCents: 800,
    });
    await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: 'evt_ooo_paid',
      eventType: 'transaction.completed',
      kind: 'checkout_completed',
      topupOrderIdHint: oooTopup.topupOrderId,
      providerPaymentId: 'txn_ooo_pack',
      paid: true,
      amountTotalCents: 2000,
      currency: 'usd',
    });
    const oooBal = await getCreditBalanceSummary(oooUser.body.user.id);
    expect(oooBal.paidBalance).toBe(1200);
    expect(oooBal.bonusBalance).toBe(300);

    // Dispute opened on partial_clawed_back pack MUST hold remaining 1200 paid + 300 bonus!
    await applyPaymentLifecycleEvent({
      provider: 'paddle',
      eventId: 'evt_ooo_disp_open',
      eventType: 'adjustment.created',
      kind: 'dispute_opened',
      topupOrderIdHint: oooTopup.topupOrderId,
      providerPaymentId: 'txn_ooo_pack',
    });
    expect((await getTopupOrderById(oooTopup.topupOrderId))?.creditStatus).toBe('dispute_held');
    expect((await getCreditBalanceSummary(oooUser.body.user.id)).paidBalance).toBe(0);
    expect((await getCreditBalanceSummary(oooUser.body.user.id)).bonusBalance).toBe(0);
  });

  it('Debt freeze blocks bonus spending, debt repayment absorbs new paid lots, and account deletion is blocked while in debt', async () => {
    process.env.SIGNUP_BONUS_CREDITS = '0';
    const user = await loginOtp('debtor@example.com', '60.9.0.1');
    const uid = user.body.user.id as string;

    await grantCredits({ userId: uid, bucket: 'paid', amount: 1000, sourceType: 'topup_paid', sourceId: 'd_t1', idempotencyKey: 'd_g1', entryType: 'topup_paid' });
    await spendCreditsFEFO({ userId: uid, amount: 1000, idempotencyKey: 'd_s1', refType: 'order', refId: 'd_o1' });
    await grantCredits({ userId: uid, bucket: 'bonus', amount: 2000, sourceType: 'redemption_code', sourceId: 'd_b1', idempotencyKey: 'd_gb1', entryType: 'redemption_code' });

    await clawbackTopupCredits({
      userId: uid,
      topupOrderId: 'd_t1',
      paidClawbackCredits: 1000,
      clawbackBonus: false,
      idempotencyKey: 'd_cb1',
      entryType: 'chargeback_clawback',
    });

    // Even with 2000 bonus credits, inDebt forces availableCredits = 0 and blocks spend & checkout & delete!
    const balDebt = await getCreditBalanceSummary(uid);
    expect(balDebt.inDebt).toBe(true);
    expect(balDebt.paidBalance).toBe(-1000);
    expect(balDebt.bonusBalance).toBe(2000);
    expect(balDebt.availableCredits).toBe(0);

    const delBlocked = await postAccountDeleteRoute(
      new Request('http://localhost/api/account/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: user.sessionCookie },
        body: JSON.stringify({ confirm: 'DELETE' }),
      }),
    );
    expect(delBlocked.status).toBe(409);
    expect((await delBlocked.json()).code).toBe('ACCOUNT_IN_DEBT');

    const { chartId, visitorCookie } = await createChart(user.sessionCookie, '60.9.0.2');
    const chkBlocked = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: mergeCookies(user.sessionCookie, visitorCookie) },
        body: JSON.stringify({ chartId, productType: 'natal_blueprint' }),
      }),
    );
    expect(chkBlocked.status).toBe(409);
    expect((await chkBlocked.json()).code).toBe('ACCOUNT_IN_DEBT');

    // P0-2 regression: topping up 1000 absorbs the -1000 debt (exact lot & metadata assertions)
    await grantCredits({ userId: uid, bucket: 'paid', amount: 1000, sourceType: 'topup_paid', sourceId: 'd_repay_1', idempotencyKey: 'd_rep1', entryType: 'topup_paid' });
    const afterRepay = await getCreditBalanceSummary(uid);
    expect(afterRepay.paidBalance).toBe(0);
    expect(afterRepay.inDebt).toBe(false);
    const snapRepay1 = __getCreditsMemorySnapshotForTests();
    expect(snapRepay1.lots.filter((l) => l.sourceId === 'd_repay_1')).toHaveLength(0);
    expect(snapRepay1.ledger.find((e) => e.idempotencyKey === 'd_rep1')?.metadata.debtOffset).toBe(1000);

    // Partial repayment: -1000 debt + 1500 topup -> lot remainingCredits === 500, metadata.debtOffset === 1000
    await clawbackTopupCredits({
      userId: uid,
      topupOrderId: 'd_t1',
      paidClawbackCredits: 1000,
      clawbackBonus: false,
      idempotencyKey: 'd_cb2',
      entryType: 'chargeback_clawback',
    });
    await grantCredits({ userId: uid, bucket: 'paid', amount: 1500, sourceType: 'topup_paid', sourceId: 'd_repay_2', idempotencyKey: 'd_rep2', entryType: 'topup_paid' });
    const snapRepay2 = __getCreditsMemorySnapshotForTests();
    expect(snapRepay2.ledger.find((e) => e.idempotencyKey === 'd_rep2')?.metadata.debtOffset).toBe(1000);
    expect(snapRepay2.lots.find((l) => l.sourceId === 'd_repay_2')?.remainingCredits).toBe(500);
    expect((await getCreditBalanceSummary(uid)).paidBalance).toBe(500);
  });

  it('Redemption codes: single-use race, same-batch maxClaimsPerUser, window/paused/invalid error codes, ops auth', async () => {
    process.env.OPS_ADMIN_SECRET = 'ops_credits_secret';
    process.env.SIGNUP_BONUS_CREDITS = '0';

    expect(
      (
        await postOpsBatchesRoute(
          new Request('http://localhost/api/ops/redemption-batches', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'test', codeMode: 'single_use', creditsAmount: 500 }),
          }),
        )
      ).status,
    ).toBe(403);

    const { codes: singleCodes } = await createRedemptionBatch({
      name: 'Single Pair',
      codeMode: 'single_use',
      creditsAmount: 500,
      count: 2,
      maxClaimsPerUser: 1,
    });
    const [u1, u2] = await Promise.all([
      loginOtp('r1@example.com', '60.6.0.1'),
      loginOtp('r2@example.com', '60.6.0.2'),
    ]);

    // Same user concurrently trying 2 distinct single-use codes from same batch (maxClaimsPerUser=1) -> strictly 1 succeeds
    const batchRace = await Promise.all(
      singleCodes.map((rawCode) => redeemCodeForUser({ userId: u1.body.user.id, rawCode })),
    );
    expect(batchRace.filter((r) => r.ok)).toHaveLength(1);
    const failedOne = batchRace.find((r) => !r.ok);
    if (failedOne && !failedOne.ok) expect(failedOne.reason).toBe('batch_limit_reached');

    // Invalid code -> 404 invalid_code
    const invalidRes = await postRedeemRoute(
      new Request('http://localhost/api/credits/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: u2.sessionCookie },
        body: JSON.stringify({ code: 'NO_SUCH_CODE' }),
      }),
    );
    expect(invalidRes.status).toBe(404);
    expect((await invalidRes.json()).code).toBe('invalid_code');

    // Future validFrom window -> outside_window
    const { codes: [futureCode] } = await createRedemptionBatch({
      name: 'Future Promo',
      codeMode: 'multi_use',
      customCode: 'FUTURE99',
      creditsAmount: 100,
      validFrom: new Date(Date.now() + 86_400_000),
    });
    const futRes = await redeemCodeForUser({ userId: u2.body.user.id, rawCode: futureCode });
    expect(futRes.ok).toBe(false);
    if (!futRes.ok) expect(futRes.reason).toBe('outside_window');

    // Paused batch -> batch_inactive
    const { batch: pauseBatch, codes: [pauseCode] } = await createRedemptionBatch({
      name: 'Pause Promo',
      codeMode: 'multi_use',
      customCode: 'PAUSE99',
      creditsAmount: 100,
    });
    await patchOpsBatchesRoute(
      new Request('http://localhost/api/ops/redemption-batches', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_credits_secret' },
        body: JSON.stringify({ batchId: pauseBatch.id, status: 'paused' }),
      }),
    );
    const pauseRes = await redeemCodeForUser({ userId: u2.body.user.id, rawCode: pauseCode });
    expect(pauseRes.ok).toBe(false);
    if (!pauseRes.ok) expect(pauseRes.reason).toBe('batch_inactive');

    expect(
      (
        await getOpsBatchesRoute(
          new Request('http://localhost/api/ops/redemption-batches', {
            headers: { 'x-ops-secret': 'ops_credits_secret' },
          }),
        )
      ).status,
    ).toBe(200);
  });

  it('refundOrderCredits 7-day grace window, negative opsAdjust active-only & user scoping, 401/403 API auth boundaries', async () => {
    process.env.OPS_ADMIN_SECRET = 'ops_credits_secret';
    process.env.SIGNUP_BONUS_CREDITS = '0';

    // Auth boundaries (401 without session)
    expect((await getCreditsMeRoute(new Request('http://localhost/api/credits/me'))).status).toBe(401);
    expect((await postTopupRoute(new Request('http://localhost/api/credits/topup', { method: 'POST', body: JSON.stringify({ packCode: 'pack_500' }) }))).status).toBe(401);
    expect((await postRedeemRoute(new Request('http://localhost/api/credits/redeem', { method: 'POST', body: JSON.stringify({ code: 'ABCDE' }) }))).status).toBe(401);

    // Ops adjust 404 on unknown user
    expect(
      (
        await postOpsAdjustRoute(
          new Request('http://localhost/api/ops/credits/adjust', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_credits_secret' },
            body: JSON.stringify({
              userId: '11111111-1111-4111-8111-111111111111',
              bucket: 'paid',
              delta: 100,
              reason: 'typo',
              idempotencyKey: 'typo_key',
            }),
          }),
        )
      ).status,
    ).toBe(404);

    const userA = await loginOtp('grace-a@example.com', '60.7.0.1');
    const userB = await loginOtp('grace-b@example.com', '60.7.0.2');

    // User-scoped ops idempotency: same ticket key works independently for userA and userB
    const aAdj = await opsAdjustCredits({ userId: userA.body.user.id, bucket: 'paid', delta: 500, reason: 'ticket', idempotencyKey: 'shared_ticket' });
    const bAdj = await opsAdjustCredits({ userId: userB.body.user.id, bucket: 'paid', delta: 500, reason: 'ticket', idempotencyKey: 'shared_ticket' });
    expect(aAdj.idempotent).toBe(false);
    expect(bAdj.idempotent).toBe(false);

    // Negative bonus ops adjust skips expired unswept lot and records exact clamped delta
    const past = new Date(Date.now() - 86_400_000);
    await grantCredits({ userId: userB.body.user.id, bucket: 'bonus', amount: 200, sourceType: 'redemption_code', sourceId: 'old_exp', idempotencyKey: 'old_exp_k', entryType: 'redemption_code', expiresAt: past });
    await grantCredits({ userId: userB.body.user.id, bucket: 'bonus', amount: 100, sourceType: 'redemption_code', sourceId: 'live_b', idempotencyKey: 'live_b_k', entryType: 'redemption_code' });
    const negRes = await opsAdjustCredits({ userId: userB.body.user.id, bucket: 'bonus', delta: -300, reason: 'clawback', idempotencyKey: 'neg_b' });
    expect(negRes.entry.deltaBonus).toBe(-100);
    expect((await getCreditBalanceSummary(userB.body.user.id)).bonusBalance).toBe(0);

    // 7-day grace period when refunding an order whose bonus lot expired after spend
    const t0 = new Date('2026-01-01T00:00:00Z');
    const expAt = new Date('2026-01-05T00:00:00Z');
    const refundAt = new Date('2026-01-10T00:00:00Z');
    await grantCredits({ userId: userA.body.user.id, bucket: 'bonus', amount: 400, sourceType: 'signup_bonus', sourceId: 'gr_b', idempotencyKey: 'gr_bk', entryType: 'signup_bonus', expiresAt: expAt });
    await spendCreditsFEFO({ userId: userA.body.user.id, amount: 400, idempotencyKey: 'gr_sp', refType: 'order', refId: 'gr_ord', now: t0 });
    const refGrace = await refundOrderCredits({ userId: userA.body.user.id, orderId: 'gr_ord', idempotencyKey: 'gr_ref', now: refundAt });
    expect(refGrace.ok).toBe(true);
    const balGrace = await getCreditBalanceSummary(userA.body.user.id, refundAt);
    expect(balGrace.bonusBalance).toBe(400);
    expect(balGrace.nextExpiryAt).toBe(new Date(refundAt.getTime() + 7 * 86_400_000).toISOString());
    // Still spendable!
    const reSpend = await spendCreditsFEFO({ userId: userA.body.user.id, amount: 400, idempotencyKey: 'gr_resp', refType: 'order', refId: 'gr_ord2', now: refundAt });
    expect(reSpend.ok).toBe(true);

    // Cross-user 403 on topup status & report access
    const tp = await createTopupOrder({
      userId: userA.body.user.id,
      email: 'grace-a@example.com',
      kind: 'pack',
      packCode: 'pack_500',
      paymentProvider: 'demo',
      amountCents: 500,
      baseCredits: 500,
      bonusCredits: 0,
    });
    expect(
      (
        await getTopupStatusRoute(
          new Request(`http://localhost/api/topups/${tp.id}/status`, {
            headers: { cookie: userB.sessionCookie },
          }),
          { params: Promise.resolve({ topupOrderId: tp.id }) },
        )
      ).status,
    ).toBe(403);
  });

  it('Concurrent credits vs fiat refund on a failed_terminal direct_shortfall order never double-refunds', async () => {
    process.env.SIGNUP_BONUS_CREDITS = '0';
    process.env.OPS_ADMIN_SECRET = 'ops_credits_secret';

    const user = await loginOtp('double-ref@example.com', '60.10.0.1');
    const { chartId, visitorCookie } = await createChart(user.sessionCookie, '60.10.0.2');
    const cookies = mergeCookies(user.sessionCookie, visitorCookie);

    const chk = await (
      await postCheckoutRoute(
        new Request('http://localhost/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: cookies },
          body: JSON.stringify({ chartId, productType: 'natal_blueprint' }),
        }),
      )
    ).json();
    await postProviderWebhookRoute(
      new Request('http://localhost/api/webhooks/demo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: 'evt_dr_paid',
          eventType: 'checkout.session.completed',
          topupOrderIdHint: chk.topupOrderId,
          orderIdHint: chk.orderId,
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
      { params: Promise.resolve({ provider: 'demo' }) },
    );

    const statusBefore = await (
      await getOrderStatusRoute(
        new Request(`http://localhost/api/orders/${chk.orderId}/status`, { headers: { cookie: cookies } }),
        { params: Promise.resolve({ orderId: chk.orderId }) },
      )
    ).json();
    expect(statusBefore.selfRefundMode).toBe('credits');

    // Concurrent credits refund + fiat refund (ops) -> strictly 1 succeeds, the other returns 409!
    const [rCredits, rFiat] = await Promise.all([
      postRefundRoute(
        new Request(`http://localhost/api/orders/${chk.orderId}/refund`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_credits_secret' },
          body: JSON.stringify({ action: 'refund', refundMode: 'credits' }),
        }),
        { params: Promise.resolve({ orderId: chk.orderId }) },
      ),
      postRefundRoute(
        new Request(`http://localhost/api/orders/${chk.orderId}/refund`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_credits_secret' },
          body: JSON.stringify({ action: 'refund', refundMode: 'fiat' }),
        }),
        { params: Promise.resolve({ orderId: chk.orderId }) },
      ),
    ]);
    const statuses = [rCredits.status, rFiat.status].sort();
    expect(statuses).toEqual([200, 409]);

    const reportRes = await getReportRoute(
      new Request(`http://localhost/api/reports/${chk.orderId}`, { headers: { cookie: cookies } }),
      { params: Promise.resolve({ orderId: chk.orderId }) },
    );
    expect(reportRes.status).toBe(403);
    const statusJson = await (
      await getOrderStatusRoute(
        new Request(`http://localhost/api/orders/${chk.orderId}/status`, { headers: { cookie: cookies } }),
        { params: Promise.resolve({ orderId: chk.orderId }) },
      )
    ).json();
    expect(statusJson.entitlementStatus).toBe('revoked_refund');
  });

  it('Round 2 regressions: direct_shortfall partial->full refund/lost (0 minted), late checkout after dispute, debt-repaid dispute win, guest debt block, Creem pack request_id webhook, expired bonus clawback, ops topup refund endpoints', async () => {
    process.env.SIGNUP_BONUS_CREDITS = '0';
    process.env.OPS_ADMIN_SECRET = 'ops_r2_secret';

    // 1. P0-2: direct_shortfall partial ($5) -> full ($14) refund AND partial -> dispute_closed(lost) mint 0 free credits!
    const uDs1 = await loginOtp('ds-part-full@example.com', '60.11.0.1');
    const cDs1 = await createChart(uDs1.sessionCookie, '60.11.0.2');
    const chkDs1 = await (
      await postCheckoutRoute(
        new Request('http://localhost/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: mergeCookies(uDs1.sessionCookie, cDs1.visitorCookie) },
          body: JSON.stringify({ chartId: cDs1.chartId, productType: 'natal_blueprint' }),
        }),
      )
    ).json();
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_ds1_paid', eventType: 'checkout.session.completed', kind: 'checkout_completed',
      topupOrderIdHint: chkDs1.topupOrderId, orderIdHint: chkDs1.orderId, providerPaymentId: 'pi_ds1', paid: true, amountTotalCents: 1900, currency: 'usd',
    });
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_ds1_p5', eventType: 'charge.refunded', kind: 'refund_updated',
      topupOrderIdHint: chkDs1.topupOrderId, providerRefundId: 're_ds1_5', refundDeltaCents: 500,
    });
    expect((await getTopupOrderById(chkDs1.topupOrderId))?.creditStatus).toBe('credited');
    expect((await getOrderById(chkDs1.orderId))?.entitlementStatus).toBe('active');
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_ds1_p14', eventType: 'charge.refunded', kind: 'refund_updated',
      topupOrderIdHint: chkDs1.topupOrderId, providerRefundId: 're_ds1_14', refundDeltaCents: 1400,
    });
    expect((await getCreditBalanceSummary(uDs1.body.user.id)).paidBalance).toBe(0);
    expect(__getCreditsMemorySnapshotForTests().lots.filter((l) => l.userId === uDs1.body.user.id && l.bucket === 'paid').reduce((s, l) => s + l.remainingCredits, 0)).toBe(0);

    // Same for partial ($5) -> dispute_closed(lost)
    const uDs2 = await loginOtp('ds-part-lost@example.com', '60.11.0.3');
    const cDs2 = await createChart(uDs2.sessionCookie, '60.11.0.4');
    const chkDs2 = await (
      await postCheckoutRoute(
        new Request('http://localhost/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: mergeCookies(uDs2.sessionCookie, cDs2.visitorCookie) },
          body: JSON.stringify({ chartId: cDs2.chartId, productType: 'natal_blueprint' }),
        }),
      )
    ).json();
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_ds2_paid', eventType: 'checkout.session.completed', kind: 'checkout_completed',
      topupOrderIdHint: chkDs2.topupOrderId, orderIdHint: chkDs2.orderId, providerPaymentId: 'pi_ds2', paid: true, amountTotalCents: 1900, currency: 'usd',
    });
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_ds2_p5', eventType: 'charge.refunded', kind: 'refund_updated',
      topupOrderIdHint: chkDs2.topupOrderId, providerRefundId: 're_ds2_5', refundDeltaCents: 500,
    });
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_ds2_lost', eventType: 'charge.dispute.closed', kind: 'dispute_closed',
      topupOrderIdHint: chkDs2.topupOrderId, disputeStatus: 'lost',
    });
    expect((await getCreditBalanceSummary(uDs2.body.user.id)).paidBalance).toBe(0);

    // 2. P0-3: late checkout_completed after dispute_opened immediately holds credits
    const uLate = await loginOtp('late-chk@example.com', '60.11.0.5');
    const tpLate = await createTopupOrder({
      userId: uLate.body.user.id, email: 'late-chk@example.com', kind: 'pack', packCode: 'pack_1200',
      paymentProvider: 'paddle', amountCents: 1200, baseCredits: 1200, bonusCredits: 100,
    });
    await applyPaymentLifecycleEvent({ provider: 'paddle', eventId: 'evt_late_dopen', eventType: 'adjustment.created', kind: 'dispute_opened', topupOrderIdHint: tpLate.id, providerPaymentId: 'txn_late' });
    await applyPaymentLifecycleEvent({ provider: 'paddle', eventId: 'evt_late_paid', eventType: 'transaction.completed', kind: 'checkout_completed', topupOrderIdHint: tpLate.id, providerPaymentId: 'txn_late', paid: true, amountTotalCents: 1200, currency: 'usd' });
    expect((await getTopupOrderById(tpLate.id))?.creditStatus).toBe('dispute_held');
    expect((await getCreditBalanceSummary(uLate.body.user.id)).availableCredits).toBe(0);

    // 3. P0-1: debt repaid BEFORE winning dispute + expired bonus restored with 7-day grace
    const uDebtWin = await loginOtp('debt-win@example.com', '60.11.0.6');
    const tpDw = await createTopupOrder({
      userId: uDebtWin.body.user.id, email: 'debt-win@example.com', kind: 'pack', packCode: 'pack_5000',
      paymentProvider: 'paddle', amountCents: 5000, baseCredits: 5000, bonusCredits: 1000,
    });
    await applyPaymentLifecycleEvent({ provider: 'paddle', eventId: 'evt_dw_paid', eventType: 'transaction.completed', kind: 'checkout_completed', topupOrderIdHint: tpDw.id, providerPaymentId: 'txn_dw', paid: true, amountTotalCents: 5000, currency: 'usd' });
    await spendCreditsFEFO({ userId: uDebtWin.body.user.id, amount: 1000, idempotencyKey: 'dw_sp', refType: 'order', refId: 'dw_o' });
    await applyPaymentLifecycleEvent({ provider: 'paddle', eventId: 'evt_dw_open', eventType: 'adjustment.created', kind: 'dispute_opened', topupOrderIdHint: tpDw.id, providerPaymentId: 'txn_dw' });
    // User repays -1000 debt before winning dispute -> paidBalance = 0, then wins -> paidBalance = 6000, SUM(paid lots) = 6000!
    await grantCredits({ userId: uDebtWin.body.user.id, bucket: 'paid', amount: 1000, sourceType: 'topup_paid', sourceId: 'dw_repay', idempotencyKey: 'dw_rep_k', entryType: 'topup_paid' });
    await applyPaymentLifecycleEvent({ provider: 'paddle', eventId: 'evt_dw_won', eventType: 'adjustment.updated', kind: 'dispute_closed', topupOrderIdHint: tpDw.id, providerPaymentId: 'txn_dw', disputeStatus: 'won' });
    expect((await getCreditBalanceSummary(uDebtWin.body.user.id)).paidBalance).toBe(6000);
    const dwLotsSum = __getCreditsMemorySnapshotForTests().lots.filter((l) => l.userId === uDebtWin.body.user.id && l.bucket === 'paid').reduce((s, l) => s + l.remainingCredits, 0);
    expect(dwLotsSum).toBe(6000);

    // Expired bonus lot held & restored gets a 7-day grace window
    const uExpHold = await loginOtp('exp-hold@example.com', '60.11.0.7');
    await grantCredits({ userId: uExpHold.body.user.id, bucket: 'paid', amount: 500, sourceType: 'topup_paid', sourceId: 'tp_exph', idempotencyKey: 'exph_p', entryType: 'topup_paid' });
    await grantCredits({ userId: uExpHold.body.user.id, bucket: 'bonus', amount: 200, sourceType: 'topup_bonus', sourceId: 'tp_exph', idempotencyKey: 'exph_b', entryType: 'topup_bonus', expiresAt: new Date('2026-01-05T00:00:00Z') });
    await clawbackTopupCredits({ userId: uExpHold.body.user.id, topupOrderId: 'tp_exph', paidClawbackCredits: 500, clawbackBonus: true, idempotencyKey: 'dispute_hold:demo:tp_exph:1', entryType: 'chargeback_clawback', now: new Date('2026-01-02T00:00:00Z') });
    const winTime = new Date('2026-01-10T00:00:00Z');
    await restoreDisputeHeldTopupCredits({ userId: uExpHold.body.user.id, topupOrderId: 'tp_exph', now: winTime });
    const expHoldBal = await getCreditBalanceSummary(uExpHold.body.user.id, winTime);
    expect(expHoldBal.bonusBalance).toBe(200);
    expect(expHoldBal.nextExpiryAt).toBe(new Date(winTime.getTime() + 7 * 86_400_000).toISOString());

    // 4. P1-1: deterministic credits-first then fiat refund skips provider.issueRefund; partially_refunded topup blocks credits refund
    const uRefSeq = await loginOtp('ref-seq@example.com', '60.11.0.8');
    const cRefSeq = await createChart(uRefSeq.sessionCookie, '60.11.0.9');
    const chkSeq = await (
      await postCheckoutRoute(
        new Request('http://localhost/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: mergeCookies(uRefSeq.sessionCookie, cRefSeq.visitorCookie) },
          body: JSON.stringify({ chartId: cRefSeq.chartId, productType: 'natal_blueprint' }),
        }),
      )
    ).json();
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_seq_paid', eventType: 'checkout.session.completed', kind: 'checkout_completed',
      topupOrderIdHint: chkSeq.topupOrderId, orderIdHint: chkSeq.orderId, providerPaymentId: 'pi_seq', paid: true, amountTotalCents: 1900, currency: 'usd',
    });
    const issueRefundSpy = vi.spyOn(getPaymentProvider('demo'), 'issueRefund');
    const firstCreditsRef = await postRefundRoute(
      new Request(`http://localhost/api/orders/${chkSeq.orderId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_r2_secret' },
        body: JSON.stringify({ action: 'refund', refundMode: 'credits' }),
      }),
      { params: Promise.resolve({ orderId: chkSeq.orderId }) },
    );
    expect(firstCreditsRef.status).toBe(200);
    const secondFiatRef = await postRefundRoute(
      new Request(`http://localhost/api/orders/${chkSeq.orderId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_r2_secret' },
        body: JSON.stringify({ action: 'refund', refundMode: 'fiat' }),
      }),
      { params: Promise.resolve({ orderId: chkSeq.orderId }) },
    );
    expect(secondFiatRef.status).toBe(200);
    expect((await secondFiatRef.json()).idempotent).toBe(true);
    expect(issueRefundSpy).not.toHaveBeenCalled();

    // Direct call bypassing route pre-check (simulating concurrent race) MUST return 409 without calling provider.issueRefund!
    const linkedTopupSeq = (await getTopupOrderById(chkSeq.topupOrderId))!;
    const atomicRaceBlocked = await executeTopupRefund(linkedTopupSeq, {
      requireOrderRefundable: true,
      orderId: chkSeq.orderId,
    });
    expect(atomicRaceBlocked.ok).toBe(false);
    if (!atomicRaceBlocked.ok) expect(atomicRaceBlocked.status).toBe(409);
    expect(issueRefundSpy).not.toHaveBeenCalled();

    // P2-3: direct_shortfall refunded to credits and re-spent blocks ops topup refund without force
    await spendCreditsFEFO({ userId: uRefSeq.body.user.id, amount: 1900, idempotencyKey: 'respent_after_cr_ref', refType: 'order', refId: 'other_o' });
    const opsBlockedDs = await postOpsTopupRefundRoute(
      new Request(`http://localhost/api/ops/topups/${chkSeq.topupOrderId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_r2_secret' },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ topupOrderId: chkSeq.topupOrderId }) },
    );
    expect(opsBlockedDs.status).toBe(409);
    expect((await opsBlockedDs.json()).code).toBe('TOPUP_LOTS_CONSUMED');

    // Partially refunded direct_shortfall topup rejects credits refund
    const uPartBlk = await loginOtp('part-blk@example.com', '60.11.0.10');
    const cPartBlk = await createChart(uPartBlk.sessionCookie, '60.11.0.11');
    const chkPartBlk = await (
      await postCheckoutRoute(
        new Request('http://localhost/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: mergeCookies(uPartBlk.sessionCookie, cPartBlk.visitorCookie) },
          body: JSON.stringify({ chartId: cPartBlk.chartId, productType: 'natal_blueprint' }),
        }),
      )
    ).json();
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_pb_paid', eventType: 'checkout.session.completed', kind: 'checkout_completed',
      topupOrderIdHint: chkPartBlk.topupOrderId, orderIdHint: chkPartBlk.orderId, providerPaymentId: 'pi_pb', paid: true, amountTotalCents: 1900, currency: 'usd',
    });
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_pb_part', eventType: 'charge.refunded', kind: 'refund_updated',
      topupOrderIdHint: chkPartBlk.topupOrderId, providerRefundId: 're_pb_5', refundDeltaCents: 500,
    });
    const blockedCreditsAfterPartial = await postRefundRoute(
      new Request(`http://localhost/api/orders/${chkPartBlk.orderId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_r2_secret' },
        body: JSON.stringify({ action: 'refund', refundMode: 'credits' }),
      }),
      { params: Promise.resolve({ orderId: chkPartBlk.orderId }) },
    );
    expect(blockedCreditsAfterPartial.status).toBe(409);

    // 5. P1-2 & P2-4: guest checkout with inDebt email blocked + guest selfRefundMode === 'fiat'
    const cGuest = await createChart('', '60.11.0.12');
    const gRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: cGuest.visitorCookie },
        body: JSON.stringify({ chartId: cGuest.chartId, productType: 'natal_blueprint', email: 'clean-guest@example.com' }),
      }),
    );
    const gBody = await gRes.json();
    const gOsCookie = extractCookiePair(gRes, 'iching_order_sess');
    const gStatus = await (
      await getOrderStatusRoute(
        new Request(`http://localhost/api/orders/${gBody.orderId}/status`, { headers: { cookie: gOsCookie } }),
        { params: Promise.resolve({ orderId: gBody.orderId }) },
      )
    ).json();
    expect(gStatus.selfRefundMode).toBe('fiat');

    const debtGuest = await findOrCreateUserByEmail('debt-guest@example.com', 'en');
    await clawbackTopupCredits({ userId: debtGuest.id, topupOrderId: 'dg_t', paidClawbackCredits: 500, clawbackBonus: false, idempotencyKey: 'dg_cb', entryType: 'chargeback_clawback' });
    const cDebtGuest = await createChart('', '60.11.0.13');
    const dgRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: cDebtGuest.visitorCookie },
        body: JSON.stringify({ chartId: cDebtGuest.chartId, productType: 'natal_blueprint', email: 'debt-guest@example.com' }),
      }),
    );
    expect(dgRes.status).toBe(409);
    expect((await dgRes.json()).code).toBe('ACCOUNT_IN_DEBT');

    // 6. P1-3: direct_shortfall self-refunded to credits -> dispute_opened freezes wallet credits
    const uDsDisp = await loginOtp('ds-disp@example.com', '60.11.0.14');
    const cDsDisp = await createChart(uDsDisp.sessionCookie, '60.11.0.15');
    const chkDsDisp = await (
      await postCheckoutRoute(
        new Request('http://localhost/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: mergeCookies(uDsDisp.sessionCookie, cDsDisp.visitorCookie) },
          body: JSON.stringify({ chartId: cDsDisp.chartId, productType: 'natal_blueprint' }),
        }),
      )
    ).json();
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_dd_paid', eventType: 'checkout.session.completed', kind: 'checkout_completed',
      topupOrderIdHint: chkDsDisp.topupOrderId, orderIdHint: chkDsDisp.orderId, providerPaymentId: 'pi_dd', paid: true, amountTotalCents: 1900, currency: 'usd',
    });
    await postRefundRoute(
      new Request(`http://localhost/api/orders/${chkDsDisp.orderId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_r2_secret' },
        body: JSON.stringify({ action: 'refund', refundMode: 'credits' }),
      }),
      { params: Promise.resolve({ orderId: chkDsDisp.orderId }) },
    );
    expect((await getCreditBalanceSummary(uDsDisp.body.user.id)).availableCredits).toBe(1900);
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_dd_open', eventType: 'charge.dispute.created', kind: 'dispute_opened',
      topupOrderIdHint: chkDsDisp.topupOrderId, providerPaymentId: 'pi_dd',
    });
    expect((await getTopupOrderById(chkDsDisp.topupOrderId))?.creditStatus).toBe('dispute_held');
    expect((await getCreditBalanceSummary(uDsDisp.body.user.id)).availableCredits).toBe(0);

    // 7. P1-4: Creem pack refund webhook carrying ONLY request_id = topupOrderId resolves cleanly
    process.env.CREEM_WEBHOOK_SECRET = 'whsec_creem_r2';
    const uCreem = await loginOtp('creem-pack-r2@example.com', '60.11.0.16');
    const tpCreem = await createTopupOrder({
      userId: uCreem.body.user.id, email: 'creem-pack-r2@example.com', kind: 'pack', packCode: 'pack_1200',
      paymentProvider: 'creem', amountCents: 1200, baseCredits: 1200, bonusCredits: 100,
    });
    await applyPaymentLifecycleEvent({
      provider: 'creem', eventId: 'evt_cr_paid', eventType: 'checkout.completed', kind: 'checkout_completed',
      orderIdHint: tpCreem.id, providerPaymentId: 'ch_cr_r2', paid: true, amountTotalCents: 1200, currency: 'usd',
    });
    const creemRefBody = JSON.stringify({
      id: 'evt_cr_ref_reqid',
      eventType: 'refund.created',
      object: { id: 're_cr_r2', request_id: tpCreem.id, refund_amount: 1200 },
    });
    const creemRefRes = await postProviderWebhookRoute(
      new Request('http://localhost/api/webhooks/creem', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'creem-signature': computeCreemWebhookSignature(creemRefBody, 'whsec_creem_r2'),
        },
        body: creemRefBody,
      }),
      { params: Promise.resolve({ provider: 'creem' }) },
    );
    expect((await creemRefRes.json()).outcome).toBe('processed');
    expect((await getCreditBalanceSummary(uCreem.body.user.id)).paidBalance).toBe(0);

    // 8. P2-1: Expired unused pack bonus is NOT charged as consumed bonus on full refund
    const uExpRef = await loginOtp('exp-ref@example.com', '60.11.0.17');
    await grantCredits({ userId: uExpRef.body.user.id, bucket: 'paid', amount: 1200, sourceType: 'topup_paid', sourceId: 'tp_expref', idempotencyKey: 'expref_p', entryType: 'topup_paid' });
    await grantCredits({ userId: uExpRef.body.user.id, bucket: 'bonus', amount: 300, sourceType: 'topup_bonus', sourceId: 'tp_expref', idempotencyKey: 'expref_b', entryType: 'topup_bonus', expiresAt: new Date('2026-01-02T00:00:00Z') });
    await expireDueBonusLots(new Date('2026-01-03T00:00:00Z'));
    const cbExp = await clawbackTopupCredits({
      userId: uExpRef.body.user.id, topupOrderId: 'tp_expref', paidClawbackCredits: 1200, clawbackBonus: true, includeConsumedBonus: true,
      idempotencyKey: 'expref_cb', entryType: 'topup_refund_clawback', now: new Date('2026-01-04T00:00:00Z'),
    });
    expect(cbExp.consumedBonusCharged).toBe(0);
    expect(cbExp.paidBalanceAfter).toBe(0);

    // 9. P2-2 & P2-6: Ops topup refund 403 / 404 / unspent pack happy path / force: true
    expect((await postOpsTopupRefundRoute(new Request('http://localhost/api/ops/topups/x/refund', { method: 'POST' }), { params: Promise.resolve({ topupOrderId: tpCreem.id }) })).status).toBe(403);
    expect((await postOpsTopupRefundRoute(new Request('http://localhost/api/ops/topups/x/refund', { method: 'POST', headers: { 'x-ops-secret': 'ops_r2_secret' } }), { params: Promise.resolve({ topupOrderId: '22222222-2222-4222-8222-222222222222' }) })).status).toBe(404);
    const tpPackOk = await createTopupOrder({
      userId: uCreem.body.user.id, email: 'creem-pack-r2@example.com', kind: 'pack', packCode: 'pack_500',
      paymentProvider: 'demo', amountCents: 500, baseCredits: 500, bonusCredits: 0,
    });
    await applyPaymentLifecycleEvent({ provider: 'demo', eventId: 'evt_pkok_paid', eventType: 'checkout.session.completed', kind: 'checkout_completed', topupOrderIdHint: tpPackOk.id, providerPaymentId: 'pi_pkok', paid: true, amountTotalCents: 500, currency: 'usd' });
    const pkOkRes = await postOpsTopupRefundRoute(
      new Request(`http://localhost/api/ops/topups/${tpPackOk.id}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_r2_secret' },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ topupOrderId: tpPackOk.id }) },
    );
    expect(pkOkRes.status).toBe(200);
    expect((await pkOkRes.json()).paymentStatus).toBe('fully_refunded');

    // force: true bypasses TOPUP_LOTS_CONSUMED
    const forceRes = await postOpsTopupRefundRoute(
      new Request(`http://localhost/api/ops/topups/${chkSeq.topupOrderId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_r2_secret' },
        body: JSON.stringify({ force: true }),
      }),
      { params: Promise.resolve({ topupOrderId: chkSeq.topupOrderId }) },
    );
    expect(forceRes.status).toBe(200);
    expect((await forceRes.json()).paymentStatus).toBe('fully_refunded');

    // 10. P2-6: hasActiveDebtOrOpenDispute blocks when paidBalance >= 0 and topup is disputed_open
    const uOpenOnly = await loginOtp('open-only@example.com', '60.11.0.18');
    await createTopupOrder({
      userId: uOpenOnly.body.user.id, email: 'open-only@example.com', kind: 'pack', packCode: 'pack_500',
      paymentProvider: 'demo', amountCents: 500, baseCredits: 500, bonusCredits: 0,
    }).then((t) => applyPaymentLifecycleEvent({ provider: 'demo', eventId: 'evt_oo_open', eventType: 'charge.dispute.created', kind: 'dispute_opened', topupOrderIdHint: t.id }));
    expect(await hasActiveDebtOrOpenDispute(uOpenOnly.body.user.id)).toBe(true);
    const delOpenBlocked = await postAccountDeleteRoute(
      new Request('http://localhost/api/account/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: uOpenOnly.sessionCookie },
        body: JSON.stringify({ confirm: 'DELETE' }),
      }),
    );
    expect(delOpenBlocked.status).toBe(409);

    // 11. P2-6: deleted user late pack & direct_shortfall webhooks -> needs_review (0 credits granted)
    const uDel = await loginOtp('late-del@example.com', '60.11.0.19');
    const tpDelPack = await createTopupOrder({ userId: uDel.body.user.id, email: 'late-del@example.com', kind: 'pack', packCode: 'pack_500', paymentProvider: 'demo', amountCents: 500, baseCredits: 500, bonusCredits: 0 });
    const tpDelDs = await createTopupOrder({ userId: uDel.body.user.id, email: 'late-del@example.com', kind: 'direct_shortfall', paymentProvider: 'demo', amountCents: 1900, baseCredits: 1900, bonusCredits: 0 });
    await postAccountDeleteRoute(
      new Request('http://localhost/api/account/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: uDel.sessionCookie },
        body: JSON.stringify({ confirm: 'DELETE' }),
      }),
    );
    expect((await applyPaymentLifecycleEvent({ provider: 'demo', eventId: 'evt_ld_pk', eventType: 'checkout.session.completed', kind: 'checkout_completed', topupOrderIdHint: tpDelPack.id, paid: true, amountTotalCents: 500, currency: 'usd' })).outcome).toBe('needs_review');
    expect((await applyPaymentLifecycleEvent({ provider: 'demo', eventId: 'evt_ld_ds', eventType: 'checkout.session.completed', kind: 'checkout_completed', topupOrderIdHint: tpDelDs.id, paid: true, amountTotalCents: 1900, currency: 'usd' })).outcome).toBe('needs_review');
    expect((await getCreditBalanceSummary(uDel.body.user.id)).availableCredits).toBe(0);

    // 12. P3-4: 2-user concurrent race on 1 single-use code + revoked batch -> batch_inactive
    const { codes: [oneCode] } = await createRedemptionBatch({ name: 'OneShot', codeMode: 'single_use', creditsAmount: 200, count: 1 });
    const twoUsers = await Promise.all([loginOtp('race-a@example.com', '60.11.0.20'), loginOtp('race-b@example.com', '60.11.0.21')]);
    const twoRace = await Promise.all(twoUsers.map((u) => redeemCodeForUser({ userId: u.body.user.id, rawCode: oneCode })));
    expect(twoRace.filter((r) => r.ok)).toHaveLength(1);

    const { batch: revBatch, codes: [revCode] } = await createRedemptionBatch({ name: 'RevokeMe', codeMode: 'multi_use', customCode: 'REVOKED99', creditsAmount: 100 });
    await patchOpsBatchesRoute(
      new Request('http://localhost/api/ops/redemption-batches', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_r2_secret' },
        body: JSON.stringify({ batchId: revBatch.id, status: 'revoked' }),
      }),
    );
    const revAttempt = await redeemCodeForUser({ userId: twoUsers[0].body.user.id, rawCode: revCode });
    expect(revAttempt.ok).toBe(false);
    if (!revAttempt.ok) expect(revAttempt.reason).toBe('code_revoked');
  });

  it('Round 3 regressions: unfulfilled direct_shortfall dispute_won, unswept expired bonus clawback/no-resurrection, partial refund during open dispute (won & lost), non-fiat webhook ignore, in-tx delete block, partial-refunded auth self-refund default', async () => {
    process.env.SIGNUP_BONUS_CREDITS = '0';
    process.env.OPS_ADMIN_SECRET = 'ops_r3_secret';

    // 1. P0-1: dispute_closed(won) on unfulfilled direct_shortfall restores credits and MUST NOT activate targetOrder for free!
    const uUnf = await loginOtp('unfulfilled-won@example.com', '60.12.0.1');
    await grantCredits({ userId: uUnf.body.user.id, bucket: 'paid', amount: 1000, sourceType: 'topup_paid', sourceId: 'unf_pre', idempotencyKey: 'unf_pre_k', entryType: 'topup_paid' });
    const cUnf = await createChart(uUnf.sessionCookie, '60.12.0.2');
    const chkUnf = await (
      await postCheckoutRoute(
        new Request('http://localhost/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: mergeCookies(uUnf.sessionCookie, cUnf.visitorCookie) },
          body: JSON.stringify({ chartId: cUnf.chartId, productType: 'natal_blueprint' }),
        }),
      )
    ).json();
    // User spends the 1000 balance BEFORE the $9 shortfall webhook arrives
    await spendCreditsFEFO({ userId: uUnf.body.user.id, amount: 1000, idempotencyKey: 'unf_drain', refType: 'order', refId: 'unf_o_drain' });
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_unf_paid', eventType: 'checkout.session.completed', kind: 'checkout_completed',
      topupOrderIdHint: chkUnf.topupOrderId, orderIdHint: chkUnf.orderId, providerPaymentId: 'pi_unf', paid: true, amountTotalCents: 900, currency: 'usd',
    });
    expect((await getTopupOrderById(chkUnf.topupOrderId))?.fulfilledOrderId).toBeNull();
    expect((await getOrderById(chkUnf.orderId))?.entitlementStatus).toBe('inactive');

    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_unf_dopen', eventType: 'charge.dispute.created', kind: 'dispute_opened',
      topupOrderIdHint: chkUnf.topupOrderId, providerPaymentId: 'pi_unf',
    });
    expect((await getTopupOrderById(chkUnf.topupOrderId))?.creditStatus).toBe('dispute_held');
    expect((await getCreditBalanceSummary(uUnf.body.user.id)).availableCredits).toBe(0);

    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_unf_dwon', eventType: 'charge.dispute.closed', kind: 'dispute_closed',
      topupOrderIdHint: chkUnf.topupOrderId, providerPaymentId: 'pi_unf', disputeStatus: 'won',
    });
    expect((await getCreditBalanceSummary(uUnf.body.user.id)).paidBalance).toBe(900);
    expect((await getOrderById(chkUnf.orderId))?.entitlementStatus).toBe('inactive');
    expect((await getOrderById(chkUnf.orderId))?.paymentStatus).toBe('unpaid');
    expect(await getReportJobByOrderId(chkUnf.orderId)).toBeNull();

    // 2. P1-1: unswept expired topup_bonus: exact consumedBonusCharged (100, NOT 0!), writes bonus_expired (200), no resurrection on dispute win & no double-claw on subsequent refund!
    const uUnsw = await loginOtp('unswept-bonus@example.com', '60.12.0.3');
    const expDate = new Date('2026-01-05T00:00:00Z');
    const afterExp = new Date('2026-01-10T00:00:00Z');
    await grantCredits({ userId: uUnsw.body.user.id, bucket: 'paid', amount: 1200, sourceType: 'topup_paid', sourceId: 'tp_unsw', idempotencyKey: 'unsw_p', entryType: 'topup_paid' });
    await grantCredits({ userId: uUnsw.body.user.id, bucket: 'bonus', amount: 300, sourceType: 'topup_bonus', sourceId: 'tp_unsw', idempotencyKey: 'unsw_b', entryType: 'topup_bonus', expiresAt: expDate });
    await spendCreditsFEFO({ userId: uUnsw.body.user.id, amount: 100, idempotencyKey: 'unsw_sp', refType: 'order', refId: 'unsw_o', now: new Date('2026-01-02T00:00:00Z') });
    // Dispute hold BEFORE expireDueBonusLots runs: 200 remaining is expired-unswept, 100 was consumed
    const holdUnsw = await clawbackTopupCredits({
      userId: uUnsw.body.user.id, topupOrderId: 'tp_unsw', paidClawbackCredits: 1200, clawbackBonus: true, includeConsumedBonus: true,
      idempotencyKey: 'dispute_hold:paddle:tp_unsw:1', entryType: 'chargeback_clawback', now: afterExp,
    });
    expect(holdUnsw.consumedBonusCharged).toBe(100);
    expect(holdUnsw.clawedBonus).toBe(0);
    expect(holdUnsw.paidBalanceAfter).toBe(-100);
    const expEntries = __getCreditsMemorySnapshotForTests().ledger.filter((e) => e.userId === uUnsw.body.user.id && e.entryType === 'bonus_expired');
    expect(expEntries).toHaveLength(1);
    expect(expEntries[0].deltaBonus).toBe(-200);

    // Winning dispute MUST NOT resurrect the 200 expired bonus credits
    await restoreDisputeHeldTopupCredits({ userId: uUnsw.body.user.id, topupOrderId: 'tp_unsw', now: afterExp });
    const balAfterUnswWin = await getCreditBalanceSummary(uUnsw.body.user.id, afterExp);
    expect(balAfterUnswWin.bonusBalance).toBe(0);
    expect(balAfterUnswWin.paidBalance).toBe(1200);

    // Subsequent full refund charges only 100 consumed bonus (NOT 300!)
    const refAfterUnswWin = await clawbackTopupCredits({
      userId: uUnsw.body.user.id, topupOrderId: 'tp_unsw', paidClawbackCredits: 1200, clawbackBonus: true, includeConsumedBonus: true,
      idempotencyKey: 'tp_unsw_final_ref', entryType: 'topup_refund_clawback', now: afterExp,
    });
    expect(refAfterUnswWin.consumedBonusCharged).toBe(100);
    expect(refAfterUnswWin.paidBalanceAfter).toBe(-100);

    // 3. P1-3 & P1-5: partial refund during dispute_held keeps disputed_open status AND dispute_closed(won) nets deltaDuringHold!
    const uDhold = await loginOtp('dhold-won@example.com', '60.12.0.4');
    const tpDh = await createTopupOrder({
      userId: uDhold.body.user.id, email: 'dhold-won@example.com', kind: 'pack', packCode: 'pack_2000',
      paymentProvider: 'paddle', amountCents: 2000, baseCredits: 2000, bonusCredits: 300,
    });
    await applyPaymentLifecycleEvent({
      provider: 'paddle', eventId: 'evt_dh_paid', eventType: 'transaction.completed', kind: 'checkout_completed',
      topupOrderIdHint: tpDh.id, providerPaymentId: 'txn_dh', paid: true, amountTotalCents: 2000, currency: 'usd',
    });
    await applyPaymentLifecycleEvent({
      provider: 'paddle', eventId: 'evt_dh_open', eventType: 'adjustment.created', kind: 'dispute_opened',
      topupOrderIdHint: tpDh.id, providerPaymentId: 'txn_dh',
    });
    await applyPaymentLifecycleEvent({
      provider: 'paddle', eventId: 'evt_dh_part800', eventType: 'adjustment.updated', kind: 'refund_updated',
      topupOrderIdHint: tpDh.id, providerPaymentId: 'txn_dh', providerRefundId: 'adj_dh_800', refundDeltaCents: 800,
    });
    expect((await getTopupOrderById(tpDh.id))?.paymentStatus).toBe('disputed_open');
    expect(await hasActiveDebtOrOpenDispute(uDhold.body.user.id)).toBe(true);
    // P2-5: direct deleteUserAccountCompletely(..., { blockIfDebtOrDispute: true }) blocks disputed_open (paidBalance === 0) without mutating rows!
    const directDelOpen = await deleteUserAccountCompletely(uDhold.body.user.id, { blockIfDebtOrDispute: true });
    expect(directDelOpen).toEqual({ ok: false, reason: 'account_in_debt' });

    await applyPaymentLifecycleEvent({
      provider: 'paddle', eventId: 'evt_dh_won', eventType: 'adjustment.updated', kind: 'dispute_closed',
      topupOrderIdHint: tpDh.id, providerPaymentId: 'txn_dh', disputeStatus: 'won',
    });
    const dhAfterWin = await getTopupOrderById(tpDh.id);
    expect(dhAfterWin?.creditStatus).toBe('partial_clawed_back');
    const dhBal = await getCreditBalanceSummary(uDhold.body.user.id);
    expect(dhBal.paidBalance).toBe(1200);
    expect(dhBal.bonusBalance).toBe(300);
    const dhPaidLotsSum = __getCreditsMemorySnapshotForTests().lots
      .filter((l) => l.userId === uDhold.body.user.id && l.bucket === 'paid')
      .reduce((s, l) => s + l.remainingCredits, 0);
    expect(dhPaidLotsSum).toBe(1200);

    // 4. P2-2: partial fiat refund ($5) on credits-refunded direct_shortfall claws back 500 -> full ($14) leaves paidBalance 0
    const uCrPart = await loginOtp('cr-part@example.com', '60.12.0.5');
    const cCrPart = await createChart(uCrPart.sessionCookie, '60.12.0.6');
    const chkCrPart = await (
      await postCheckoutRoute(
        new Request('http://localhost/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: mergeCookies(uCrPart.sessionCookie, cCrPart.visitorCookie) },
          body: JSON.stringify({ chartId: cCrPart.chartId, productType: 'natal_blueprint' }),
        }),
      )
    ).json();
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_cp_paid', eventType: 'checkout.session.completed', kind: 'checkout_completed',
      topupOrderIdHint: chkCrPart.topupOrderId, orderIdHint: chkCrPart.orderId, providerPaymentId: 'pi_cp', paid: true, amountTotalCents: 1900, currency: 'usd',
    });
    await postRefundRoute(
      new Request(`http://localhost/api/orders/${chkCrPart.orderId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_r3_secret' },
        body: JSON.stringify({ action: 'refund', refundMode: 'credits' }),
      }),
      { params: Promise.resolve({ orderId: chkCrPart.orderId }) },
    );
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_cp_p5', eventType: 'charge.refunded', kind: 'refund_updated',
      topupOrderIdHint: chkCrPart.topupOrderId, providerRefundId: 're_cp_5', refundDeltaCents: 500,
    });
    expect((await getTopupOrderById(chkCrPart.topupOrderId))?.creditStatus).toBe('partial_clawed_back');
    expect((await getCreditBalanceSummary(uCrPart.body.user.id)).paidBalance).toBe(1400);
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_cp_p14', eventType: 'charge.refunded', kind: 'refund_updated',
      topupOrderIdHint: chkCrPart.topupOrderId, providerRefundId: 're_cp_14', refundDeltaCents: 1400,
    });
    expect((await getCreditBalanceSummary(uCrPart.body.user.id)).paidBalance).toBe(0);

    // 5. P2-3: webhook targeting a pure wallet-credits order (paymentProvider === null) is ignored without mutation
    const uPure = await loginOtp('pure-ign@example.com', '60.12.0.7');
    await grantCredits({ userId: uPure.body.user.id, bucket: 'paid', amount: 1900, sourceType: 'topup_paid', sourceId: 'pure_s', idempotencyKey: 'pure_k', entryType: 'topup_paid' });
    const cPure = await createChart(uPure.sessionCookie, '60.12.0.8');
    const chkPure = await (
      await postCheckoutRoute(
        new Request('http://localhost/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: mergeCookies(uPure.sessionCookie, cPure.visitorCookie) },
          body: JSON.stringify({ chartId: cPure.chartId, productType: 'natal_blueprint' }),
        }),
      )
    ).json();
    const ignRes = await applyPaymentLifecycleEvent({
      provider: 'paddle', eventId: 'evt_pure_ign', eventType: 'adjustment.updated', kind: 'refund_updated',
      orderIdHint: chkPure.orderId, providerPaymentId: 'txn_should_not_bind', refundDeltaCents: 1900,
    });
    expect(ignRes.outcome).toBe('ignored');
    expect((await getOrderById(chkPure.orderId))?.entitlementStatus).toBe('active');
    expect((await getOrderById(chkPure.orderId))?.providerPaymentId).toBeNull();

    // 6. P2-5: direct deleteUserAccountCompletely(..., { blockIfDebtOrDispute: true }) blocks negative balance without mutating rows!
    const directDelDebt = await deleteUserAccountCompletely(uUnsw.body.user.id, { blockIfDebtOrDispute: true });
    expect(directDelDebt).toEqual({ ok: false, reason: 'account_in_debt' });

    // 7. P3-1: partially fiat-refunded authenticated direct_shortfall order defaults selfRefundMode to 'fiat' with remainingFiatRefundCents === 1400 and refunds cleanly
    const uAuthPart = await loginOtp('auth-part-ref@example.com', '60.12.0.9');
    const cAuthPart = await createChart(uAuthPart.sessionCookie, '60.12.0.10');
    const chkAuthPart = await (
      await postCheckoutRoute(
        new Request('http://localhost/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: mergeCookies(uAuthPart.sessionCookie, cAuthPart.visitorCookie) },
          body: JSON.stringify({ chartId: cAuthPart.chartId, productType: 'natal_blueprint' }),
        }),
      )
    ).json();
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_ap_paid', eventType: 'checkout.session.completed', kind: 'checkout_completed',
      topupOrderIdHint: chkAuthPart.topupOrderId, orderIdHint: chkAuthPart.orderId, providerPaymentId: 'pi_ap', paid: true, amountTotalCents: 1900, currency: 'usd',
    });
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_ap_p5', eventType: 'charge.refunded', kind: 'refund_updated',
      topupOrderIdHint: chkAuthPart.topupOrderId, providerRefundId: 're_ap_5', refundDeltaCents: 500,
    });
    const apJob = (await getReportJobByOrderId(chkAuthPart.orderId))!;
    const apClaim = await claimReportJobLease(apJob.id, 'test_r4_worker');
    expect(apClaim.claimed).toBe(true);
    if (apClaim.claimed) {
      expect(await failReportJobAttempt(apJob.id, apClaim.job.leaseEpoch, 'synthetic_terminal', 1)).toBe('terminal');
    }

    const apStatus = await (
      await getOrderStatusRoute(
        new Request(`http://localhost/api/orders/${chkAuthPart.orderId}/status`, { headers: { cookie: uAuthPart.sessionCookie } }),
        { params: Promise.resolve({ orderId: chkAuthPart.orderId }) },
      )
    ).json();
    expect(apStatus.selfRefundMode).toBe('fiat');
    expect(apStatus.remainingFiatRefundCents).toBe(1400);
    expect(apStatus.canSelfRefund).toBe(true);

    // Call as authenticated buyer (NO x-ops-secret!) so `hasPartialFiatRefund` in refund/route.ts is genuinely exercised
    const apRefundRes = await postRefundRoute(
      new Request(`http://localhost/api/orders/${chkAuthPart.orderId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: uAuthPart.sessionCookie },
        body: JSON.stringify({ action: 'refund' }),
      }),
      { params: Promise.resolve({ orderId: chkAuthPart.orderId }) },
    );
    expect(apRefundRes.status).toBe(200);
    expect((await apRefundRes.json()).paymentStatus).toBe('fully_refunded');
  });

  it('Round 4 regressions: pre-refunded unfulfilled direct_shortfall, disputed_lost monotonicity, aggregate dispute_release bonus clawback, dispute_opened keeps cancelled_entitlement', async () => {
    process.env.SIGNUP_BONUS_CREDITS = '0';
    process.env.OPS_ADMIN_SECRET = 'ops_r4_secret';

    // 1. P1-1a: refund_updated(500) BEFORE checkout_completed on unfulfilled direct_shortfall (1900) -> claws 500 immediately, remaining 1400 leaves 0!
    const uPre1 = await loginOtp('pre-unf-1@example.com', '60.13.0.1');
    await grantCredits({ userId: uPre1.body.user.id, bucket: 'paid', amount: 1000, sourceType: 'topup_paid', sourceId: 'pu1_pre', idempotencyKey: 'pu1_pre_k', entryType: 'topup_paid' });
    const cPre1 = await createChart(uPre1.sessionCookie, '60.13.0.2');
    const chkPre1 = await (
      await postCheckoutRoute(
        new Request('http://localhost/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: mergeCookies(uPre1.sessionCookie, cPre1.visitorCookie) },
          body: JSON.stringify({ chartId: cPre1.chartId, productType: 'natal_blueprint' }),
        }),
      )
    ).json();
    // Drain existing 1000 so shortfall (900) fails to auto-fulfill target order (1900)
    await spendCreditsFEFO({ userId: uPre1.body.user.id, amount: 1000, idempotencyKey: 'pu1_drain', refType: 'order', refId: 'pu1_o_drain' });
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_pu1_ref500', eventType: 'charge.refunded', kind: 'refund_updated',
      topupOrderIdHint: chkPre1.topupOrderId, providerRefundId: 're_pu1_500', refundDeltaCents: 500,
    });
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_pu1_paid', eventType: 'checkout.session.completed', kind: 'checkout_completed',
      topupOrderIdHint: chkPre1.topupOrderId, orderIdHint: chkPre1.orderId, providerPaymentId: 'pi_pu1', paid: true, amountTotalCents: 900, currency: 'usd',
    });
    expect((await getTopupOrderById(chkPre1.topupOrderId))?.fulfilledOrderId).toBeNull();
    expect((await getTopupOrderById(chkPre1.topupOrderId))?.creditStatus).toBe('partial_clawed_back');
    expect((await getCreditBalanceSummary(uPre1.body.user.id)).paidBalance).toBe(400);

    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_pu1_ref400', eventType: 'charge.refunded', kind: 'refund_updated',
      topupOrderIdHint: chkPre1.topupOrderId, providerRefundId: 're_pu1_400', refundDeltaCents: 400,
    });
    expect((await getCreditBalanceSummary(uPre1.body.user.id)).paidBalance).toBe(0);

    // 2. P1-1b: refund_updated(500) -> dispute_opened -> checkout_completed -> dispute_closed(won) on direct_shortfall (1900) leaves 1400 (NOT 1900!)
    const uPre2 = await loginOtp('pre-unf-2@example.com', '60.13.0.3');
    const cPre2 = await createChart(uPre2.sessionCookie, '60.13.0.4');
    const chkPre2 = await (
      await postCheckoutRoute(
        new Request('http://localhost/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: mergeCookies(uPre2.sessionCookie, cPre2.visitorCookie) },
          body: JSON.stringify({ chartId: cPre2.chartId, productType: 'natal_blueprint' }),
        }),
      )
    ).json();
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_pu2_ref500', eventType: 'charge.refunded', kind: 'refund_updated',
      topupOrderIdHint: chkPre2.topupOrderId, providerRefundId: 're_pu2_500', refundDeltaCents: 500,
    });
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_pu2_dopen', eventType: 'charge.dispute.created', kind: 'dispute_opened',
      topupOrderIdHint: chkPre2.topupOrderId,
    });
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_pu2_paid', eventType: 'checkout.session.completed', kind: 'checkout_completed',
      topupOrderIdHint: chkPre2.topupOrderId, orderIdHint: chkPre2.orderId, providerPaymentId: 'pi_pu2', paid: true, amountTotalCents: 1900, currency: 'usd',
    });
    expect((await getCreditBalanceSummary(uPre2.body.user.id)).paidBalance).toBe(0);
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_pu2_dwon', eventType: 'charge.dispute.closed', kind: 'dispute_closed',
      topupOrderIdHint: chkPre2.topupOrderId, disputeStatus: 'won',
    });
    expect((await getCreditBalanceSummary(uPre2.body.user.id)).paidBalance).toBe(1400);
    expect((await getTopupOrderById(chkPre2.topupOrderId))?.creditStatus).toBe('partial_clawed_back');

    // 3. P1-2: terminal disputed_lost MUST NOT regress on late dispute_opened or dispute_closed(won)
    const uLost = await loginOtp('lost-mono@example.com', '60.13.0.5');
    const tpLost = await createTopupOrder({
      userId: uLost.body.user.id, email: 'lost-mono@example.com', kind: 'pack', packCode: 'pack_500',
      paymentProvider: 'demo', amountCents: 500, baseCredits: 500, bonusCredits: 0,
    });
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_lm_paid', eventType: 'checkout.session.completed', kind: 'checkout_completed',
      topupOrderIdHint: tpLost.id, providerPaymentId: 'pi_lm', paid: true, amountTotalCents: 500, currency: 'usd',
    });
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_lm_lost', eventType: 'charge.dispute.closed', kind: 'dispute_closed',
      topupOrderIdHint: tpLost.id, disputeStatus: 'lost',
    });
    expect((await getTopupOrderById(tpLost.id))?.paymentStatus).toBe('disputed_lost');

    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_lm_late_open', eventType: 'charge.dispute.created', kind: 'dispute_opened',
      topupOrderIdHint: tpLost.id,
    });
    expect((await getTopupOrderById(tpLost.id))?.paymentStatus).toBe('disputed_lost');
    expect(await hasActiveDebtOrOpenDispute(uLost.body.user.id)).toBe(false);

    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_lm_late_won', eventType: 'charge.dispute.closed', kind: 'dispute_closed',
      topupOrderIdHint: tpLost.id, disputeStatus: 'won',
    });
    expect((await getTopupOrderById(tpLost.id))?.paymentStatus).toBe('disputed_lost');

    const opsLostRef = await postOpsTopupRefundRoute(
      new Request(`http://localhost/api/ops/topups/${tpLost.id}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'ops_r4_secret' },
        body: JSON.stringify({ force: true }),
      }),
      { params: Promise.resolve({ topupOrderId: tpLost.id }) },
    );
    expect(opsLostRef.status).toBe(409);

    // 4. P2-1: aggregate bonus accounting with expired topup_bonus B1 + replacement dispute_release B2 (0 net double-clawback!)
    const uAgg = await loginOtp('agg-bonus@example.com', '60.13.0.6');
    const t0 = new Date('2026-01-01T00:00:00Z');
    const expAt = new Date('2026-02-01T00:00:00Z');
    const afterExp = new Date('2026-02-05T00:00:00Z');
    await grantCredits({ userId: uAgg.body.user.id, bucket: 'paid', amount: 5000, sourceType: 'topup_paid', sourceId: 'tp_agg', idempotencyKey: 'agg_p', entryType: 'topup_paid' });
    await grantCredits({ userId: uAgg.body.user.id, bucket: 'bonus', amount: 1250, sourceType: 'topup_bonus', sourceId: 'tp_agg', idempotencyKey: 'agg_b', entryType: 'topup_bonus', expiresAt: expAt });
    // Spend 900 from B1 (leaves 350 remaining)
    await spendCreditsFEFO({ userId: uAgg.body.user.id, amount: 900, idempotencyKey: 'agg_sp', refType: 'order', refId: 'agg_ord', now: t0 });
    // Dispute #1 holds 350 from B1 and charges 900 consumed bonus
    await clawbackTopupCredits({
      userId: uAgg.body.user.id, topupOrderId: 'tp_agg', paidClawbackCredits: 5000, clawbackBonus: true, includeConsumedBonus: true,
      idempotencyKey: 'dispute_hold:paddle:tp_agg:1', entryType: 'chargeback_clawback', now: t0,
    });
    // Order fails & refunds 900 back to B1 before expiry; then B1 expires and is swept (bonus_expired: 900)
    await refundOrderCredits({ userId: uAgg.body.user.id, orderId: 'agg_ord', idempotencyKey: 'agg_ord_ref', now: new Date('2026-01-15T00:00:00Z') });
    await expireDueBonusLots(afterExp);
    // Dispute #1 won: B1.expiredAt != null, so creates replacement B2 (sourceType: 'dispute_release', remaining: 350)
    await restoreDisputeHeldTopupCredits({ userId: uAgg.body.user.id, topupOrderId: 'tp_agg', now: afterExp });
    // Full pack refund claws B2 (350) with consumedBonusCharged === 0 (paidBalance === 0, NOT -350!)
    const aggFinalRef = await clawbackTopupCredits({
      userId: uAgg.body.user.id, topupOrderId: 'tp_agg', paidClawbackCredits: 5000, clawbackBonus: true, includeConsumedBonus: true,
      idempotencyKey: 'agg_final_ref', entryType: 'topup_refund_clawback', now: afterExp,
    });
    expect(aggFinalRef.consumedBonusCharged).toBe(0);
    expect(aggFinalRef.clawedBonus).toBe(350);
    expect(aggFinalRef.paidBalanceAfter).toBe(0);

    // 5. P3-1: dispute_opened on an already revoked_refund order keeps job.status === 'cancelled_entitlement'
    const uCan = await loginOtp('cancelled-disp@example.com', '60.13.0.7');
    const cCan = await createChart(uCan.sessionCookie, '60.13.0.8');
    const chkCan = await (
      await postCheckoutRoute(
        new Request('http://localhost/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: mergeCookies(uCan.sessionCookie, cCan.visitorCookie) },
          body: JSON.stringify({ chartId: cCan.chartId, productType: 'natal_blueprint' }),
        }),
      )
    ).json();
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_can_paid', eventType: 'checkout.session.completed', kind: 'checkout_completed',
      topupOrderIdHint: chkCan.topupOrderId, orderIdHint: chkCan.orderId, providerPaymentId: 'pi_can', paid: true, amountTotalCents: 1900, currency: 'usd',
    });
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_can_fullref', eventType: 'charge.refunded', kind: 'refund_updated',
      topupOrderIdHint: chkCan.topupOrderId, providerRefundId: 're_can_1900', refundDeltaCents: 1900,
    });
    expect((await getReportJobByOrderId(chkCan.orderId))?.status).toBe('cancelled_entitlement');
    await applyPaymentLifecycleEvent({
      provider: 'demo', eventId: 'evt_can_late_disp', eventType: 'charge.dispute.created', kind: 'dispute_opened',
      topupOrderIdHint: chkCan.topupOrderId,
    });
    expect((await getReportJobByOrderId(chkCan.orderId))?.status).toBe('cancelled_entitlement');
  });
});
