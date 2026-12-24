import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { POST as postAccountDeleteRoute } from '../src/app/api/account/delete/route';
import { POST as postAuthClaimRoute } from '../src/app/api/auth/claim/route';
import { POST as postOtpRequestRoute } from '../src/app/api/auth/otp/request/route';
import { POST as postOtpVerifyRoute } from '../src/app/api/auth/otp/verify/route';
import { POST as postProfileRoute } from '../src/app/api/bazi/profile/route';
import { POST as postCheckoutRoute } from '../src/app/api/checkout/route';
import { POST as postIChingSessionsRoute } from '../src/app/api/iching/sessions/route';
import { GET as getMeOverviewRoute } from '../src/app/api/me/overview/route';
import {
  DELETE as deleteProfileRoute,
  PATCH as patchProfileRoute,
} from '../src/app/api/profiles/[id]/route';
import {
  GET as getProfilesRoute,
  POST as postProfilesRoute,
} from '../src/app/api/profiles/route';
import { GET as getReportRoute } from '../src/app/api/reports/[orderId]/route';
import { POST as postStripeWebhookRoute } from '../src/app/api/webhooks/stripe/route';
import { __resetAuthMemoryForTests } from '../src/lib/auth/session';
import { __resetCreditsMemoryForTests } from '../src/lib/credits/ledger';
import { __getEmailLogsForTests, __resetEmailLogsForTests } from '../src/lib/email';
import { __resetRateLimiterForTests } from '../src/lib/guardrails';
import { __resetIChingMemoryForTests } from '../src/lib/iching-store';
import { runReportJobWorker } from '../src/lib/paid-report-gen';
import { __resetProfilesMemoryForTests } from '../src/lib/profiles-store';
import { __resetMemoryStoreForTests } from '../src/lib/store';
import {
  __resetCommercialMemoryForTests,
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

async function loginOtp(email: string, ip: string): Promise<string> {
  await postOtpRequestRoute(
    new Request('http://localhost/api/auth/otp/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify({ email }),
    }),
  );
  const hit = [...__getEmailLogsForTests()]
    .reverse()
    .find((m) => m.to === email.trim().toLowerCase() && m.kind === 'auth_otp')!;
  const code = hit.html.match(/<strong>(\d{6})<\/strong>/)![1];
  const verifyRes = await postOtpVerifyRoute(
    new Request('http://localhost/api/auth/otp/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code }),
    }),
  );
  return extractCookiePair(verifyRes, 'iching_sess');
}

const SAMPLE_BIRTH_1 = {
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

const SAMPLE_BIRTH_2 = {
  ...SAMPLE_BIRTH_1,
  time: { kind: 'exact' as const, hour: 15, minute: 45 },
};

describe('Phase 3: Profiles, /setting Overview & Zero-Order Account Deletion', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    __resetMemoryStoreForTests();
    __resetCommercialMemoryForTests();
    __resetIChingMemoryForTests();
    __resetEmailLogsForTests();
    __resetRateLimiterForTests();
    __resetAuthMemoryForTests();
    __resetProfilesMemoryForTests();
    __resetCreditsMemoryForTests();
    process.env.SIGNUP_BONUS_CREDITS = '0';
  });

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  it('AC-03 & AC-19: Protects cross-user profile edits/deletes, blocks binding another user chartId, protects primary profile, and preserves historical order chartId', async () => {
    const sessA = await loginOtp('owner-a@example.com', '50.0.0.1');
    const sessB = await loginOtp('other-b@example.com', '50.0.0.2');

    // User A generates two charts (original & updated birth time)
    const c1Res = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '50.0.0.1', cookie: sessA },
        body: JSON.stringify({ birthInput: SAMPLE_BIRTH_1 }),
      }),
    );
    const { chartId: chartA1 } = await c1Res.json();

    const c2Res = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '50.0.0.1', cookie: sessA },
        body: JSON.stringify({ birthInput: SAMPLE_BIRTH_2 }),
      }),
    );
    const { chartId: chartA2 } = await c2Res.json();

    // User B generates own chart
    const cBRes = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '50.0.0.2', cookie: sessB },
        body: JSON.stringify({ birthInput: SAMPLE_BIRTH_1 }),
      }),
    );
    const { chartId: chartB } = await cBRes.json();

    // User A creates primary profile bound to chartA1
    const createPrimaryRes = await postProfilesRoute(
      new Request('http://localhost/api/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: sessA },
        body: JSON.stringify({
          label: 'Me',
          relationType: 'self',
          gender: 'female',
          isPrimary: true,
          latestChartId: chartA1,
        }),
      }),
    );
    expect(createPrimaryRes.status).toBe(201);
    const { profile: profileA } = await createPrimaryRes.json();

    // User A purchases report for chartA1
    const chkRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: sessA },
        body: JSON.stringify({ chartId: chartA1 }),
      }),
    );
    const { orderId } = await chkRes.json();
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: 'evt_p3_paid',
          eventType: 'checkout.session.completed',
          orderIdHint: orderId,
          stripePaymentIntentId: 'pi_p3_1',
          paymentStatus: 'paid',
        }),
      }),
    );
    const job = await getReportJobByOrderId(orderId);
    await runReportJobWorker(job!.id);

    // AC-03: User B cannot PATCH or DELETE User A's profile
    const bPatch = await patchProfileRoute(
      new Request(`http://localhost/api/profiles/${profileA.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', cookie: sessB },
        body: JSON.stringify({ label: 'Hacked' }),
      }),
      { params: Promise.resolve({ id: profileA.id }) },
    );
    expect(bPatch.status).toBe(404);

    const bDelete = await deleteProfileRoute(
      new Request(`http://localhost/api/profiles/${profileA.id}`, {
        method: 'DELETE',
        headers: { cookie: sessB },
      }),
      { params: Promise.resolve({ id: profileA.id }) },
    );
    expect(bDelete.status).toBe(404);

    // AC-19: User B cannot bind User A's chartA1 on POST or PATCH
    const bCreateSteal = await postProfilesRoute(
      new Request('http://localhost/api/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: sessB },
        body: JSON.stringify({ label: 'Steal', latestChartId: chartA1 }),
      }),
    );
    expect(bCreateSteal.status).toBe(403);

    const bProfOk = await postProfilesRoute(
      new Request('http://localhost/api/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: sessB },
        body: JSON.stringify({ label: 'B Own', latestChartId: chartB }),
      }),
    );
    const { profile: profileB } = await bProfOk.json();

    const bPatchSteal = await patchProfileRoute(
      new Request(`http://localhost/api/profiles/${profileB.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', cookie: sessB },
        body: JSON.stringify({ latestChartId: chartA1 }),
      }),
      { params: Promise.resolve({ id: profileB.id }) },
    );
    expect(bPatchSteal.status).toBe(403);

    // Primary profile cannot be deleted
    const delPrimary = await deleteProfileRoute(
      new Request(`http://localhost/api/profiles/${profileA.id}`, {
        method: 'DELETE',
        headers: { cookie: sessA },
      }),
      { params: Promise.resolve({ id: profileA.id }) },
    );
    expect(delPrimary.status).toBe(400);

    // Updating profileA.latestChartId to chartA2 preserves historical order's chartId = chartA1
    const updRes = await patchProfileRoute(
      new Request(`http://localhost/api/profiles/${profileA.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', cookie: sessA },
        body: JSON.stringify({ latestChartId: chartA2 }),
      }),
      { params: Promise.resolve({ id: profileA.id }) },
    );
    expect(updRes.status).toBe(200);
    const updatedOrder = await getOrderById(orderId);
    expect(updatedOrder?.chartId).toBe(chartA1);

    // Adding a secondary profile & switching primary demotes previous primary
    const partnerRes = await postProfilesRoute(
      new Request('http://localhost/api/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: sessA },
        body: JSON.stringify({ label: 'Partner', relationType: 'partner', isPrimary: true }),
      }),
    );
    expect(partnerRes.status).toBe(201);
    const listRes = await getProfilesRoute(
      new Request('http://localhost/api/profiles', { headers: { cookie: sessA } }),
    );
    const listBody = await listRes.json();
    expect(listBody.profiles.filter((p: { isPrimary: boolean }) => p.isPrimary)).toHaveLength(1);
    expect(listBody.profiles.find((p: { label: string }) => p.label === 'Partner')?.isPrimary).toBe(true);

    // Overview returns complete snapshot
    const ovRes = await getMeOverviewRoute(
      new Request('http://localhost/api/me/overview', { headers: { cookie: sessA } }),
    );
    expect(ovRes.status).toBe(200);
    const ov = await ovRes.json();
    expect(ov.authenticated).toBe(true);
    expect(ov.orders).toHaveLength(1);
    expect(ov.orders[0].canReadReport).toBe(true);

    const repRes = await getReportRoute(
      new Request(`http://localhost/api/reports/${orderId}`, { headers: { cookie: sessA } }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(repRes.status).toBe(200);
  });

  it('AC-11: Zero-order user deletes account completely while leaving similar axb@example.com untouched', async () => {
    const sessUnderscore = await loginOtp('a_b@example.com', '51.0.0.1');
    const sessSimilar = await loginOtp('axb@example.com', '51.0.0.2');

    // Similar user axb creates a chart + paid order (must stay intact!)
    const cAxbRes = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '51.0.0.2', cookie: sessSimilar },
        body: JSON.stringify({ birthInput: SAMPLE_BIRTH_1 }),
      }),
    );
    const { chartId: axbChartId } = await cAxbRes.json();
    const chkAxb = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: sessSimilar },
        body: JSON.stringify({ chartId: axbChartId }),
      }),
    );
    const { orderId: axbOrderId } = await chkAxb.json();

    // Zero-order user a_b creates profile, chart, and I Ching reading (0 orders!)
    const cAbRes = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '51.0.0.1', cookie: sessUnderscore },
        body: JSON.stringify({ birthInput: SAMPLE_BIRTH_2 }),
      }),
    );
    const { chartId: abChartId } = await cAbRes.json();

    await postProfilesRoute(
      new Request('http://localhost/api/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: sessUnderscore },
        body: JSON.stringify({ label: 'Self', isPrimary: true, latestChartId: abChartId }),
      }),
    );

    await postIChingSessionsRoute(
      new Request('http://localhost/api/iching/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '51.0.0.1', cookie: sessUnderscore },
        body: JSON.stringify({ questionText: 'Zero order user private question' }),
      }),
    );

    // Must require confirmation 'DELETE'
    const badConfirm = await postAccountDeleteRoute(
      new Request('http://localhost/api/account/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: sessUnderscore },
        body: JSON.stringify({ confirm: 'nope' }),
      }),
    );
    expect(badConfirm.status).toBe(400);

    // Execute zero-order deletion
    const delRes = await postAccountDeleteRoute(
      new Request('http://localhost/api/account/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: sessUnderscore },
        body: JSON.stringify({ confirm: 'DELETE' }),
      }),
    );
    expect(delRes.status).toBe(200);
    const delBody = await delRes.json();
    expect(delBody).toMatchObject({
      ok: true,
      deletedOrders: 0,
      deletedProfiles: 1,
      deletedCharts: 1,
      deletedReadings: 1,
    });

    const setCookies = delRes.headers.getSetCookie();
    expect(setCookies.some((c) => c.startsWith('iching_sess=;') && c.includes('Max-Age=0'))).toBe(true);
    expect(setCookies.some((c) => c.startsWith('iching_vid='))).toBe(true);

    // Verify ALL chart PII (including chartSnapshot.basis civilDateTime / trueSolarDateTime / longitude) is scrubbed (P1-3)
    const memCharts = (
      globalThis as unknown as {
        __ichingMemDb?: { charts: Map<string, Record<string, unknown>> };
      }
    ).__ichingMemDb?.charts;
    const purgedChart = memCharts?.get(abChartId);
    expect(purgedChart).toBeTruthy();
    expect(purgedChart?.inputSnapshot).toBeNull();
    expect(purgedChart?.basisSnapshot).toBeNull();
    const chartJson = JSON.stringify(purgedChart?.chartSnapshot ?? {});
    expect(chartJson).not.toContain('civilDateTime');
    expect(chartJson).not.toContain('trueSolarDateTime');
    expect(chartJson).not.toContain('America/New_York');
    expect(JSON.stringify(purgedChart?.evidenceSnapshot ?? {})).not.toContain('1992-05-14');

    // Session is revoked -> overview sees unauthenticated
    const ovAfter = await getMeOverviewRoute(
      new Request('http://localhost/api/me/overview', { headers: { cookie: sessUnderscore } }),
    );
    expect((await ovAfter.json()).authenticated).toBe(false);

    // Similar user axb@example.com is completely untouched!
    const axbOrder = await getOrderById(axbOrderId);
    expect(axbOrder?.deletedAt).toBeNull();
    const axbOv = await getMeOverviewRoute(
      new Request('http://localhost/api/me/overview', { headers: { cookie: sessSimilar } }),
    );
    const axbOvBody = await axbOv.json();
    expect(axbOvBody.authenticated).toBe(true);
    expect(axbOvBody.orders).toHaveLength(1);
  });

  it('P2-6 & P3: Anonymous clear removes device charts/readings without login, selective claim only claims chosen chartIds, and overview omits ownerUserId/deletedAt', async () => {
    // 1. Anonymous user generates 2 charts and 1 reading
    const c1Res = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '52.0.0.1' },
        body: JSON.stringify({ birthInput: SAMPLE_BIRTH_1 }),
      }),
    );
    const anonCookie = extractCookiePair(c1Res, 'iching_vid');
    const { chartId: anonChart1 } = await c1Res.json();

    const c2Res = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '52.0.0.1', cookie: anonCookie },
        body: JSON.stringify({ birthInput: SAMPLE_BIRTH_2 }),
      }),
    );
    const { chartId: anonChart2 } = await c2Res.json();

    await postIChingSessionsRoute(
      new Request('http://localhost/api/iching/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '52.0.0.1', cookie: anonCookie },
        body: JSON.stringify({ questionText: 'Anon question', idempotencyKey: 'anon_k1' }),
      }),
    );

    // 2. Anonymous user calls POST /api/auth/claim { action: 'clear' } without signing in
    const clearRes = await postAuthClaimRoute(
      new Request('http://localhost/api/auth/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: anonCookie },
        body: JSON.stringify({ action: 'clear' }),
      }),
    );
    expect(clearRes.status).toBe(200);
    const clearBody = await clearRes.json();
    expect(clearBody).toMatchObject({ ok: true, clearedCharts: 2, clearedReadings: 1 });

    // 3. Re-seed anonymous chart + reading, log in on same browser, selectively claim only c3 (not c4)
    const c3Res = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '52.0.0.2', cookie: anonCookie },
        body: JSON.stringify({ birthInput: SAMPLE_BIRTH_1 }),
      }),
    );
    const { chartId: c3 } = await c3Res.json();
    const c4Res = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '52.0.0.2', cookie: anonCookie },
        body: JSON.stringify({ birthInput: SAMPLE_BIRTH_2 }),
      }),
    );
    const { chartId: c4 } = await c4Res.json();
    expect(c3).not.toBe(anonChart1);
    expect(c4).not.toBe(anonChart2);

    const sess = await loginOtp('selective@example.com', '52.0.0.2');
    const claimRes = await postAuthClaimRoute(
      new Request('http://localhost/api/auth/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: `${sess}; ${anonCookie}` },
        body: JSON.stringify({ action: 'claim', chartIds: [c3], readingIds: [] }),
      }),
    );
    expect(claimRes.status).toBe(200);
    expect(await claimRes.json()).toMatchObject({ ok: true, claimedCharts: 1, claimedReadings: 0 });

    // Create a profile and inspect /api/me/overview projection
    await postProfilesRoute(
      new Request('http://localhost/api/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: sess },
        body: JSON.stringify({ label: 'Primary', isPrimary: true, latestChartId: c3 }),
      }),
    );
    const ovRes = await getMeOverviewRoute(
      new Request('http://localhost/api/me/overview', { headers: { cookie: `${sess}; ${anonCookie}` } }),
    );
    const ovBody = await ovRes.json();
    expect(ovBody.charts.map((c: { id: string }) => c.id)).toEqual([c3]);
    expect(ovBody.pendingAnonymous.charts.map((c: { id: string }) => c.id)).toEqual([c4]);
    expect(ovBody.profiles).toHaveLength(1);
    expect(ovBody.profiles[0]).not.toHaveProperty('ownerUserId');
    expect(ovBody.profiles[0]).not.toHaveProperty('deletedAt');
  });
});
