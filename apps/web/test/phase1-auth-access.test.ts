import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { POST as postAuthClaimRoute } from '../src/app/api/auth/claim/route';
import { POST as postAuthLogoutRoute } from '../src/app/api/auth/logout/route';
import { POST as postOtpRequestRoute } from '../src/app/api/auth/otp/request/route';
import { POST as postOtpVerifyRoute } from '../src/app/api/auth/otp/verify/route';
import { GET as getChartRoute } from '../src/app/api/bazi/charts/[id]/route';
import { POST as postProfileRoute } from '../src/app/api/bazi/profile/route';
import { POST as postCheckoutRoute } from '../src/app/api/checkout/route';
import { POST as postIChingInterpretRoute } from '../src/app/api/iching/sessions/[id]/interpret/route';
import { PATCH as patchIChingRevealRoute } from '../src/app/api/iching/sessions/[id]/reveal/route';
import {
  DELETE as deleteIChingSessionRoute,
  GET as getIChingSessionRoute,
} from '../src/app/api/iching/sessions/[id]/route';
import { POST as postIChingSessionsRoute } from '../src/app/api/iching/sessions/route';
import { POST as postRefundRoute } from '../src/app/api/orders/[orderId]/refund/route';
import { GET as getOrderStatusRoute } from '../src/app/api/orders/[orderId]/status/route';
import { GET as getReportRoute } from '../src/app/api/reports/[orderId]/route';
import { POST as postStripeWebhookRoute } from '../src/app/api/webhooks/stripe/route';
import { __resetAuthMemoryForTests } from '../src/lib/auth/session';
import { __resetCreditsMemoryForTests } from '../src/lib/credits/ledger';
import { __getEmailLogsForTests, __resetEmailLogsForTests } from '../src/lib/email';
import { __resetRateLimiterForTests } from '../src/lib/guardrails';
import { __resetIChingMemoryForTests } from '../src/lib/iching-store';
import { runReportJobWorker } from '../src/lib/paid-report-gen';
import { __resetMemoryStoreForTests } from '../src/lib/store';
import {
  __resetCommercialMemoryForTests,
  claimUnownedOrdersByEmail,
  createPrivacyDeleteToken,
  findActiveOrdersByEmail,
  getReportJobByOrderId,
  issueReportAccessToken,
} from '../src/lib/store-commercial';

function extractCookiePair(res: Response, name: string): string {
  const list =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (res.headers.get('set-cookie') ?? '').split(/,(?=\s*[a-zA-Z0-9_]+=)/);
  for (const header of list) {
    const firstPart = header.split(';')[0].trim();
    if (firstPart.startsWith(`${name}=`)) {
      return firstPart;
    }
  }
  return '';
}

function mergeCookies(...pairs: string[]): string {
  const map = new Map<string, string>();
  for (const pair of pairs) {
    if (!pair) continue;
    for (const part of pair.split(';')) {
      const trimmed = part.trim();
      const idx = trimmed.indexOf('=');
      if (idx > 0) {
        const k = trimmed.slice(0, idx);
        const v = trimmed.slice(idx + 1);
        if (v === '') {
          map.delete(k);
        } else {
          map.set(k, v);
        }
      }
    }
  }
  return [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function extractOtpFromLastEmail(email: string): string {
  const logs = __getEmailLogsForTests();
  const hit = [...logs].reverse().find((m) => m.to === email && m.kind === 'auth_otp');
  if (!hit) throw new Error(`No OTP email found for ${email}`);
  const match = hit.html.match(/<strong>(\d{6})<\/strong>/);
  if (!match) throw new Error(`No 6-digit OTP code found in email HTML: ${hit.html}`);
  return match[1];
}

async function loginViaEmailOtp(
  email: string,
  ip = '30.0.0.1',
  existingCookie = '',
): Promise<{
  sessionCookie: string;
  body: {
    user: { id: string; email: string };
    claimedOrders: number;
    pendingAnonymous: {
      chartCount: number;
      readingCount: number;
      charts: Array<{ id: string }>;
      readings: Array<{ id: string }>;
    };
  };
}> {
  const reqRes = await postOtpRequestRoute(
    new Request('http://localhost/api/auth/otp/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify({ email }),
    }),
  );
  expect(reqRes.status).toBe(200);

  const code = extractOtpFromLastEmail(email.trim().toLowerCase());
  const verifyRes = await postOtpVerifyRoute(
    new Request('http://localhost/api/auth/otp/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(existingCookie ? { cookie: existingCookie } : {}),
      },
      body: JSON.stringify({ email, code }),
    }),
  );
  expect(verifyRes.status).toBe(200);
  const sessionCookie = extractCookiePair(verifyRes, 'iching_sess');
  expect(sessionCookie).toContain('iching_sess=');
  const body = await verifyRes.json();
  return { sessionCookie, body };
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

describe('Phase 1: Auth, Unified Access & Security Isolation', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    __resetMemoryStoreForTests();
    __resetCommercialMemoryForTests();
    __resetIChingMemoryForTests();
    __resetEmailLogsForTests();
    __resetRateLimiterForTests();
    __resetAuthMemoryForTests();
    __resetCreditsMemoryForTests();
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;
    process.env.SIGNUP_BONUS_CREDITS = '0';
  });

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  it('AC-12: Anonymous user without tokens cannot read another anonymous order (no null === null leak)', async () => {
    const profRes = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '31.0.0.1' },
        body: JSON.stringify({ birthInput: SAMPLE_BIRTH_INPUT }),
      }),
    );
    const visitorCookie = extractCookiePair(profRes, 'iching_vid');
    const prof = await profRes.json();

    const chkRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: visitorCookie },
        body: JSON.stringify({ chartId: prof.chartId, email: 'anon-buyer@example.com' }),
      }),
    );
    const { orderId } = await chkRes.json();

    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: 'evt_ac12_1',
          eventType: 'checkout.session.completed',
          orderIdHint: orderId,
          stripePaymentIntentId: 'pi_ac12_1',
          paymentStatus: 'paid',
        }),
      }),
    );
    const job = await getReportJobByOrderId(orderId);
    await runReportJobWorker(job!.id);

    // Attacker has NO report token and NO session, only knows orderId of an anonymous order (userId === null)
    const leakAttempt = await getReportRoute(
      new Request(`http://localhost/api/reports/${orderId}`),
      { params: Promise.resolve({ orderId }) },
    );
    expect(leakAttempt.status).toBe(403);
  });

  it('AC-01 & AC-13: Logout clears all browser tokens, revokes browser report token (preserving email link), rotates iching_vid, and isolates User B', async () => {
    const loginA = await loginViaEmailOtp('alice@example.com', '32.0.0.1');
    let browserCookies = loginA.sessionCookie;

    // User A creates chart, I Ching reading, and paid order
    const profRes = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '32.0.0.2',
          cookie: browserCookies,
        },
        body: JSON.stringify({ birthInput: SAMPLE_BIRTH_INPUT }),
      }),
    );
    const vidA = extractCookiePair(profRes, 'iching_vid');
    browserCookies = mergeCookies(browserCookies, vidA);
    const { chartId } = await profRes.json();

    const readingRes = await postIChingSessionsRoute(
      new Request('http://localhost/api/iching/sessions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '32.0.0.2',
          cookie: browserCookies,
        },
        body: JSON.stringify({ questionText: 'Alice private question about career timing' }),
      }),
    );
    const { session: reading } = await readingRes.json();

    const chkRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: browserCookies },
        body: JSON.stringify({ chartId }),
      }),
    );
    expect(chkRes.status).toBe(200);
    const orderSessCookie = extractCookiePair(chkRes, 'iching_order_sess');
    browserCookies = mergeCookies(browserCookies, orderSessCookie);
    const { orderId } = await chkRes.json();

    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: 'evt_ac01_1',
          eventType: 'checkout.session.completed',
          orderIdHint: orderId,
          stripePaymentIntentId: 'pi_ac01_1',
          paymentStatus: 'paid',
        }),
      }),
    );
    const job = await getReportJobByOrderId(orderId);
    await runReportJobWorker(job!.id);

    // User A opens order status to get browser rtok cookie
    const statusRes = await getOrderStatusRoute(
      new Request(`http://localhost/api/orders/${orderId}/status`, {
        headers: { cookie: browserCookies },
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(statusRes.status).toBe(200);
    const rtokCookie = extractCookiePair(statusRes, 'iching_rtok');
    expect(rtokCookie).toContain('iching_rtok=');
    browserCookies = mergeCookies(browserCookies, rtokCookie);

    // Issue an email-channel token as well to verify logout does NOT revoke email links
    const emailTok = (await issueReportAccessToken(orderId, 'email'))!;

    // User A logs out
    const logoutRes = await postAuthLogoutRoute(
      new Request('http://localhost/api/auth/logout', {
        method: 'POST',
        headers: { cookie: browserCookies },
      }),
    );
    expect(logoutRes.status).toBe(200);
    const setCookies = logoutRes.headers.getSetCookie();
    expect(setCookies.some((c) => c.startsWith('iching_sess=;') && c.includes('Max-Age=0'))).toBe(true);
    expect(setCookies.some((c) => c.startsWith('iching_order_sess=;') && c.includes('Max-Age=0'))).toBe(true);
    expect(setCookies.some((c) => c.startsWith('iching_rtok=;') && c.includes('Max-Age=0'))).toBe(true);

    const rotatedVid = extractCookiePair(logoutRes, 'iching_vid');
    expect(rotatedVid).toContain('iching_vid=');
    expect(rotatedVid).not.toBe(vidA);

    // AC-13: Even if attacker replays the old browser rtok cookie or hits the report URL with post-logout cookies, access is denied
    const afterLogoutCookies = mergeCookies(browserCookies, ...setCookies);
    const reopenNoTok = await getReportRoute(
      new Request(`http://localhost/api/reports/${orderId}`, {
        headers: { cookie: afterLogoutCookies },
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(reopenNoTok.status).toBe(403);

    const replayBrowserTok = await getReportRoute(
      new Request(`http://localhost/api/reports/${orderId}`, {
        headers: { cookie: rtokCookie },
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(replayBrowserTok.status).toBe(403);

    // Email link still works
    const emailReportRes = await getReportRoute(
      new Request(`http://localhost/api/reports/${orderId}?token=${encodeURIComponent(emailTok.rawToken)}`),
      { params: Promise.resolve({ orderId }) },
    );
    expect(emailReportRes.status).toBe(200);

    // User B logs in on the same browser (with rotated iching_vid) and even tries claiming or accessing A's IDs
    const loginB = await loginViaEmailOtp('bob@example.com', '32.0.0.3', rotatedVid);
    expect(loginB.body.pendingAnonymous.chartCount).toBe(0);
    expect(loginB.body.pendingAnonymous.readingCount).toBe(0);

    const bCookies = mergeCookies(rotatedVid, loginB.sessionCookie);
    // Even if User B somehow possessed User A's old iching_vid, A's assets already have userId = A, so B cannot read or claim them
    const bChartRes = await getChartRoute(
      new Request(`http://localhost/api/bazi/charts/${chartId}`, {
        headers: { cookie: mergeCookies(bCookies, vidA) },
      }),
      { params: Promise.resolve({ id: chartId }) },
    );
    expect(bChartRes.status).toBe(404);

    const bReadingRes = await getIChingSessionRoute(
      new Request(`http://localhost/api/iching/sessions/${reading.id}`, {
        headers: { cookie: mergeCookies(bCookies, vidA) },
      }),
      { params: Promise.resolve({ id: reading.id }) },
    );
    expect(bReadingRes.status).toBe(404);
  });

  it('AC-02 & AC-17: Cross-device login grants access to own charts, paid reports, self-refund, and unfinished I Ching sessions', async () => {
    // Device 1: login and create chart, unfinished 2-line I Ching session, and paid order
    const dev1Login = await loginViaEmailOtp('traveler@example.com', '33.0.0.1');
    const dev1Cookie = dev1Login.sessionCookie;

    const profRes = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '33.0.0.1',
          cookie: dev1Cookie,
        },
        body: JSON.stringify({ birthInput: SAMPLE_BIRTH_INPUT }),
      }),
    );
    const { chartId } = await profRes.json();

    const icRes = await postIChingSessionsRoute(
      new Request('http://localhost/api/iching/sessions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '33.0.0.1',
          cookie: dev1Cookie,
        },
        body: JSON.stringify({
          questionText: 'Should I relocate for the new engineering lead role?',
          idempotencyKey: 'cross_dev_1',
        }),
      }),
    );
    const { session: icSess } = await icRes.json();
    for (const line of [1, 2]) {
      const rev = await patchIChingRevealRoute(
        new Request(`http://localhost/api/iching/sessions/${icSess.id}/reveal`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', cookie: dev1Cookie },
          body: JSON.stringify({ lineNumber: line }),
        }),
        { params: Promise.resolve({ id: icSess.id }) },
      );
      expect(rev.status).toBe(200);
    }

    const chkRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: dev1Cookie },
        body: JSON.stringify({ chartId }),
      }),
    );
    const { orderId } = await chkRes.json();
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: 'evt_ac02_1',
          eventType: 'checkout.session.completed',
          orderIdHint: orderId,
          stripePaymentIntentId: 'pi_ac02_1',
          paymentStatus: 'paid',
        }),
      }),
    );
    const job = await getReportJobByOrderId(orderId);
    await runReportJobWorker(job!.id);

    // Device 2: brand new browser (no iching_vid, no iching_order_sess, no iching_rtok), logs in via OTP
    const dev2Login = await loginViaEmailOtp('traveler@example.com', '33.0.0.99');
    const dev2Cookie = dev2Login.sessionCookie;

    // 1. Read chart on Device 2
    const chartRes2 = await getChartRoute(
      new Request(`http://localhost/api/bazi/charts/${chartId}`, {
        headers: { cookie: dev2Cookie },
      }),
      { params: Promise.resolve({ id: chartId }) },
    );
    expect(chartRes2.status).toBe(200);

    // 2. Read paid report on Device 2 (purely via session ownership, zero report token)
    const reportRes2 = await getReportRoute(
      new Request(`http://localhost/api/reports/${orderId}`, {
        headers: { cookie: dev2Cookie },
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(reportRes2.status).toBe(200);

    // 3. Continue unfinished I Ching reading (lines 3-6), interpret, and delete on Device 2 (AC-17)
    for (const line of [3, 4, 5, 6]) {
      const rev = await patchIChingRevealRoute(
        new Request(`http://localhost/api/iching/sessions/${icSess.id}/reveal`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', cookie: dev2Cookie },
          body: JSON.stringify({ lineNumber: line }),
        }),
        { params: Promise.resolve({ id: icSess.id }) },
      );
      expect(rev.status).toBe(200);
    }

    const interpRes = await postIChingInterpretRoute(
      new Request(`http://localhost/api/iching/sessions/${icSess.id}/interpret`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: dev2Cookie },
        body: JSON.stringify({ locale: 'en' }),
      }),
      { params: Promise.resolve({ id: icSess.id }) },
    );
    expect(interpRes.status).toBe(200);

    const delRes = await deleteIChingSessionRoute(
      new Request(`http://localhost/api/iching/sessions/${icSess.id}`, {
        method: 'DELETE',
        headers: { cookie: dev2Cookie },
      }),
      { params: Promise.resolve({ id: icSess.id }) },
    );
    expect(delRes.status).toBe(200);

    // 4. Cross-device self-refund when a second order fails terminally
    const chk2 = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: dev1Cookie },
        body: JSON.stringify({ chartId, productType: 'timing_almanac' }),
      }),
    );
    const { orderId: order2Id } = await chk2.json();
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-skip-worker-dispatch': '1' },
        body: JSON.stringify({
          eventId: 'evt_ac02_2',
          eventType: 'checkout.session.completed',
          orderIdHint: order2Id,
          stripePaymentIntentId: 'pi_ac02_2',
          paymentStatus: 'paid',
        }),
      }),
    );
    const job2 = await getReportJobByOrderId(order2Id);
    await runReportJobWorker(job2!.id, { forceFailChapter: 1, maxRetries: 1 });

    const refundOnDev2 = await postRefundRoute(
      new Request(`http://localhost/api/orders/${order2Id}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: dev2Cookie },
        body: JSON.stringify({ action: 'refund' }),
      }),
      { params: Promise.resolve({ orderId: order2Id }) },
    );
    expect(refundOnDev2.status).toBe(200);
  });

  it('AC-04: Report share token grants read access ONLY, cannot refund or claim assets', async () => {
    const profRes = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '34.0.0.1' },
        body: JSON.stringify({ birthInput: SAMPLE_BIRTH_INPUT }),
      }),
    );
    const visitorCookie = extractCookiePair(profRes, 'iching_vid');
    const { chartId } = await profRes.json();

    const chkRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: visitorCookie },
        body: JSON.stringify({ chartId, email: 'share-owner@example.com' }),
      }),
    );
    const { orderId } = await chkRes.json();
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: 'evt_ac04_1',
          eventType: 'checkout.session.completed',
          orderIdHint: orderId,
          stripePaymentIntentId: 'pi_ac04_1',
          paymentStatus: 'paid',
        }),
      }),
    );
    const job = await getReportJobByOrderId(orderId);
    await runReportJobWorker(job!.id);

    const shareTok = (await issueReportAccessToken(orderId, 'email'))!;
    const rtokCookie = `iching_rtok=${orderId}:${shareTok.rawToken}`;

    // Can read report
    const readRes = await getReportRoute(
      new Request(`http://localhost/api/reports/${orderId}?token=${encodeURIComponent(shareTok.rawToken)}`),
      { params: Promise.resolve({ orderId }) },
    );
    expect(readRes.status).toBe(200);

    // Order status shows canSelfRefund: false when only report token is held
    const statusRes = await getOrderStatusRoute(
      new Request(`http://localhost/api/orders/${orderId}/status`, {
        headers: { cookie: rtokCookie },
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(statusRes.status).toBe(200);
    const statusBody = await statusRes.json();
    expect(statusBody.canSelfRefund).toBe(false);

    // Cannot refund even if job fails terminally
    await runReportJobWorker(job!.id, { forceFailChapter: 1, maxRetries: 1 });
    const refundRes = await postRefundRoute(
      new Request(`http://localhost/api/orders/${orderId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: rtokCookie },
        body: JSON.stringify({ action: 'refund' }),
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(refundRes.status).toBe(403);

    // Cannot call /api/auth/claim
    const claimRes = await postAuthClaimRoute(
      new Request('http://localhost/api/auth/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: rtokCookie },
        body: JSON.stringify({ action: 'claim' }),
      }),
    );
    expect(claimRes.status).toBe(401);
  });

  it('AC-05: Concurrent OTP verification succeeds exactly once', async () => {
    const email = 'race@example.com';
    const reqRes = await postOtpRequestRoute(
      new Request('http://localhost/api/auth/otp/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '35.0.0.1' },
        body: JSON.stringify({ email }),
      }),
    );
    expect(reqRes.status).toBe(200);
    const code = extractOtpFromLastEmail(email);

    const [r1, r2] = await Promise.all([
      postOtpVerifyRoute(
        new Request('http://localhost/api/auth/otp/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, code }),
        }),
      ),
      postOtpVerifyRoute(
        new Request('http://localhost/api/auth/otp/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, code }),
        }),
      ),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 401]);
  });

  it('AC-15: Logged-in checkout rejects mismatched email and binds verified account email', async () => {
    const login = await loginViaEmailOtp('verified@example.com', '36.0.0.1');
    const profRes = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '36.0.0.1',
          cookie: login.sessionCookie,
        },
        body: JSON.stringify({ birthInput: SAMPLE_BIRTH_INPUT }),
      }),
    );
    const { chartId } = await profRes.json();

    // Mismatched email rejected
    const badRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: login.sessionCookie },
        body: JSON.stringify({ chartId, email: 'someone-else@example.com' }),
      }),
    );
    expect(badRes.status).toBe(400);
    const badBody = await badRes.json();
    expect(badBody.code).toBe('ACCOUNT_EMAIL_MISMATCH');

    // Omitted email succeeds and uses verified account email
    const okRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: login.sessionCookie },
        body: JSON.stringify({ chartId }),
      }),
    );
    expect(okRes.status).toBe(200);
  });

  it('Exact email matching (no SQL wildcard _ leak) & explicit anonymous claim/clear flow', async () => {
    // 1. Create an anonymous order for axb@example.com
    const prof1 = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '37.0.0.1' },
        body: JSON.stringify({ birthInput: SAMPLE_BIRTH_INPUT }),
      }),
    );
    const vid1 = extractCookiePair(prof1, 'iching_vid');
    const { chartId: chart1Id } = await prof1.json();

    const chk1 = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: vid1 },
        body: JSON.stringify({ chartId: chart1Id, email: 'axb@example.com' }),
      }),
    );
    const { orderId: axbOrderId } = await chk1.json();
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: 'evt_wildcard_1',
          eventType: 'checkout.session.completed',
          orderIdHint: axbOrderId,
          stripePaymentIntentId: 'pi_wildcard_1',
          paymentStatus: 'paid',
        }),
      }),
    );

    // Querying for a_b@example.com MUST NOT match axb@example.com
    const activeMatched = await findActiveOrdersByEmail('a_b@example.com');
    expect(activeMatched).toHaveLength(0);

    const delTok = await createPrivacyDeleteToken('a_b@example.com');
    expect(delTok.orderCount).toBe(0);

    const claimedCount = await claimUnownedOrdersByEmail('user-underscore', 'a_b@example.com');
    expect(claimedCount).toBe(0);

    // 2. Anonymous user has chart + reading, logs in -> NOT silently claimed, returns sanitized summary without questionText
    const icAnon = await postIChingSessionsRoute(
      new Request('http://localhost/api/iching/sessions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '37.0.0.2',
          cookie: vid1,
        },
        body: JSON.stringify({ questionText: 'Very secret anonymous question text' }),
      }),
    );
    const { session: anonSession } = await icAnon.json();

    const login = await loginViaEmailOtp('a_b@example.com', '37.0.0.3', vid1);
    expect(login.body.claimedOrders).toBe(0);
    expect(login.body.pendingAnonymous.chartCount).toBe(1);
    expect(login.body.pendingAnonymous.readingCount).toBe(1);
    expect(JSON.stringify(login.body.pendingAnonymous)).not.toContain('Very secret anonymous question text');

    // Explicit claim saves the chart and reading to the logged-in user
    const claimRes = await postAuthClaimRoute(
      new Request('http://localhost/api/auth/claim', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: mergeCookies(vid1, login.sessionCookie),
        },
        body: JSON.stringify({ action: 'claim', chartIds: [chart1Id], readingIds: [anonSession.id] }),
      }),
    );
    expect(claimRes.status).toBe(200);
    const claimBody = await claimRes.json();
    expect(claimBody.claimedCharts).toBe(1);
    expect(claimBody.claimedReadings).toBe(1);
  });
});
