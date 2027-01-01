import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as deleteAccountRoute } from '../src/app/api/account/delete/route';
import { GET as googleCallbackRoute } from '../src/app/api/auth/google/callback/route';
import { GET as googleStartRoute } from '../src/app/api/auth/google/start/route';
import { POST as logoutRoute } from '../src/app/api/auth/logout/route';
import { POST as postOtpRequestRoute } from '../src/app/api/auth/otp/request/route';
import { POST as postOtpVerifyRoute } from '../src/app/api/auth/otp/verify/route';
import { POST as postProfileRoute } from '../src/app/api/bazi/profile/route';
import { POST as postIChingSessionsRoute } from '../src/app/api/iching/sessions/route';
import { GET as getMeOverviewRoute } from '../src/app/api/me/overview/route';
import { deleteUserAccountCompletely } from '../src/lib/auth/account-delete';
import {
  __resetGoogleJwksCacheForTests,
  GOOGLE_OAUTH_COOKIE_MAX_AGE_SECONDS,
  GOOGLE_OAUTH_COOKIE_NAME,
  GoogleIdTokenError,
  isGoogleOAuthEnabled,
  sanitizeClaimChartId,
  sanitizeReturnTo,
  signGoogleOAuthState,
  verifyGoogleIdToken,
  verifyGoogleOAuthState,
} from '../src/lib/auth/google';
import {
  __resetAuthMemoryForTests,
  authMem,
  createAuthSession,
  findOrCreateUserByEmail,
  findOrCreateUserByGoogle,
  getUserBySessionToken,
  SESSION_COOKIE_NAME,
  sessionCookieHeader,
} from '../src/lib/auth/session';
import { __resetCreditsMemoryForTests, getCreditBalanceSummary } from '../src/lib/credits/ledger';
import { __getEmailLogsForTests, __resetEmailLogsForTests } from '../src/lib/email';
import { __resetRateLimiterForTests } from '../src/lib/guardrails';
import { __resetIChingMemoryForTests, getIChingSessionById } from '../src/lib/iching-store';
import { ORDER_SESS_COOKIE, REPORT_TOKEN_COOKIE } from '../src/lib/order-auth';
import { __resetMemoryStoreForTests, getBaziChartById } from '../src/lib/store';
import {
  __resetCommercialMemoryForTests,
  createOrder,
  getOrderById,
} from '../src/lib/store-commercial';

const TEST_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
const TEST_CLIENT_SECRET = 'test-client-secret-value';
const TEST_APP_BASE_URL = 'https://app.example.test';

function generateRsaKeyPair() {
  return generateKeyPairSync('rsa', { modulusLength: 2048 });
}

function toPublicJwk(publicKey: KeyObject, kid: string): Record<string, unknown> {
  const jwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
  return {
    ...jwk,
    kid,
    use: 'sig',
    alg: 'RS256',
  };
}

function signJwt(
  privateKey: KeyObject,
  kid: string | undefined,
  claims: Record<string, unknown>,
  headerOverride?: Record<string, unknown>,
): string {
  const header: Record<string, unknown> = { alg: 'RS256', typ: 'JWT', ...(kid ? { kid } : {}), ...headerOverride };
  const headerB64 = Buffer.from(JSON.stringify(header), 'utf8').toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const signature = sign(
    'RSA-SHA256',
    Buffer.from(`${headerB64}.${payloadB64}`, 'utf8'),
    privateKey,
  ).toString('base64url');
  return `${headerB64}.${payloadB64}.${signature}`;
}

function extractCookiePair(res: Response, name: string): string {
  const list =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (res.headers.get('set-cookie') ?? '').split(/,(?=\s*[a-zA-Z0-9_]+=)/);
  for (const header of list) {
    const first = header.split(';')[0].trim();
    if (first.startsWith(`${name}=`)) return first;
  }
  return '';
}

function getSetCookieHeader(res: Response, name: string): string | undefined {
  const list =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (res.headers.get('set-cookie') ?? '').split(/,(?=\s*[a-zA-Z0-9_]+=)/);
  return list.find((h) => h.trim().startsWith(`${name}=`));
}

function cookieValue(pair: string): string {
  const idx = pair.indexOf('=');
  return idx >= 0 ? pair.slice(idx + 1) : '';
}

function buildValidClaims(nonce: string, overrides?: Record<string, unknown>): Record<string, unknown> {
  const nowSec = Math.floor(Date.now() / 1000);
  return {
    iss: 'https://accounts.google.com',
    aud: TEST_CLIENT_ID,
    azp: TEST_CLIENT_ID,
    sub: 'google-sub-10001',
    email: 'alice@example.com',
    email_verified: true,
    name: 'Alice Tao',
    picture: 'https://lh3.googleusercontent.com/a/alice-avatar',
    nonce,
    iat: nowSec - 10,
    exp: nowSec + 3600,
    ...overrides,
  };
}

function installGoogleFetchMock(params: {
  jwksKeys: Record<string, unknown>[];
  idToken?: string;
  tokenStatus?: number;
  tokenBody?: unknown;
  tokenRejectError?: Error;
  onTokenRequest?: (body: URLSearchParams) => void;
  onJwksFetch?: () => Record<string, unknown>[];
}) {
  let jwksCallCount = 0;
  let tokenCallCount = 0;

  const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === 'https://oauth2.googleapis.com/token') {
      tokenCallCount += 1;
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      params.onTokenRequest?.(new URLSearchParams(bodyStr));
      if (params.tokenRejectError) {
        throw params.tokenRejectError;
      }
      const status = params.tokenStatus ?? 200;
      if (status !== 200) {
        return new Response(JSON.stringify(params.tokenBody ?? { error: 'invalid_grant' }), {
          status,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify(params.tokenBody !== undefined ? params.tokenBody : { id_token: params.idToken }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      );
    }
    if (url === 'https://www.googleapis.com/oauth2/v3/certs') {
      jwksCallCount += 1;
      const keys = params.onJwksFetch ? params.onJwksFetch() : params.jwksKeys;
      return new Response(JSON.stringify({ keys }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=3600',
        },
      });
    }
    throw new Error(`Unexpected fetch URL in google-auth test: ${url}`);
  });

  vi.stubGlobal('fetch', mockFetch);
  return {
    mockFetch,
    getJwksCallCount: () => jwksCallCount,
    getTokenCallCount: () => tokenCallCount,
  };
}

async function createAnonymousChart(ip = '40.0.0.1', existingCookie = '') {
  const res = await postProfileRoute(
    new Request('http://localhost/api/bazi/profile', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': ip,
        ...(existingCookie ? { cookie: existingCookie } : {}),
      },
      body: JSON.stringify({
        birthInput: {
          date: { year: 1995, month: 6, day: 15 },
          time: { kind: 'exact', hour: 10, minute: 30 },
          location: {
            displayName: 'New York, NY, US',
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
  expect(res.status).toBe(200);
  const body = (await res.json()) as { chartId: string; freeProfileId: string };
  const visitorCookie = extractCookiePair(res, 'iching_vid') || existingCookie;
  return { chartId: body.chartId, freeProfileId: body.freeProfileId, visitorCookie };
}

async function createAnonymousIChingSession(visitorCookie: string, ip = '40.0.0.1') {
  const res = await postIChingSessionsRoute(
    new Request('http://localhost/api/iching/sessions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': ip,
        cookie: visitorCookie,
      },
      body: JSON.stringify({
        questionText: 'Private question that must never be silently claimed',
        locale: 'en',
        idempotencyKey: `idem-${Math.random().toString(36).slice(2)}`,
      }),
    }),
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { session: { id: string } };
  expect(body.session.id).toBeTruthy();
  return body.session.id;
}

describe('Google OAuth 2.0 + PKCE authentication', () => {
  const originalEnv = { ...process.env };
  const primaryKeys = generateRsaKeyPair();
  const wrongKeys = generateRsaKeyPair();
  const rotatedKeys = generateRsaKeyPair();

  beforeEach(() => {
    __resetAuthMemoryForTests();
    __resetCreditsMemoryForTests();
    __resetMemoryStoreForTests();
    __resetCommercialMemoryForTests();
    __resetIChingMemoryForTests();
    __resetEmailLogsForTests();
    __resetRateLimiterForTests();
    __resetGoogleJwksCacheForTests();

    process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
    process.env.GOOGLE_CLIENT_SECRET = TEST_CLIENT_SECRET;
    process.env.APP_BASE_URL = TEST_APP_BASE_URL;
    process.env.SIGNUP_BONUS_CREDITS = '200';
    delete process.env.SIGNUP_BONUS_EXPIRES_DAYS;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    process.env = { ...originalEnv };
    __resetGoogleJwksCacheForTests();
  });

  it('disables Google sign-in cleanly when env vars are missing', async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;

    expect(isGoogleOAuthEnabled()).toBe(false);

    const startRes = await googleStartRoute(
      new Request(`${TEST_APP_BASE_URL}/api/auth/google/start`, {
        headers: { 'x-forwarded-for': '40.0.1.1' },
      }),
    );
    expect(startRes.status).toBe(503);

    const cbRes = await googleCallbackRoute(
      new Request(`${TEST_APP_BASE_URL}/api/auth/google/callback?code=x&state=y`, {
        headers: { 'x-forwarded-for': '40.0.1.1' },
      }),
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get('location')).toBe(
      `${TEST_APP_BASE_URL}/account?auth_error=google_not_configured`,
    );

    const meRes = await getMeOverviewRoute(
      new Request(`${TEST_APP_BASE_URL}/api/me/overview`),
    );
    expect(meRes.status).toBe(200);
    const meJson = (await meRes.json()) as { googleAuthEnabled: boolean };
    expect(meJson.googleAuthEnabled).toBe(false);
  });

  it('starts OAuth flow with PKCE S256, state, nonce, HttpOnly SameSite=Lax cookie, and sanitizes open/long/traversal redirects and claimChartId', async () => {
    expect(isGoogleOAuthEnabled()).toBe(true);

    const meRes = await getMeOverviewRoute(
      new Request(`${TEST_APP_BASE_URL}/api/me/overview`),
    );
    const meJson = (await meRes.json()) as { googleAuthEnabled: boolean };
    expect(meJson.googleAuthEnabled).toBe(true);

    const maliciousReturnTos = [
      'https://evil.com/phish',
      '//evil.com/phish',
      '/\\evil.com/phish',
      '/api/auth/logout',
      '/foo/../api/auth/logout',
      `/${'a'.repeat(520)}`,
    ];

    for (const badReturnTo of maliciousReturnTos) {
      expect(sanitizeReturnTo(badReturnTo, '/account')).toBe('/account');

      const res = await googleStartRoute(
        new Request(
          `${TEST_APP_BASE_URL}/api/auth/google/start?returnTo=${encodeURIComponent(badReturnTo)}&claimChartId=not-a-uuid`,
          { headers: { 'x-forwarded-for': '40.0.1.2' } },
        ),
      );
      expect(res.status).toBe(302);
      const location = new URL(res.headers.get('location') ?? '');
      expect(location.origin).toBe('https://accounts.google.com');
      expect(location.pathname).toBe('/o/oauth2/v2/auth');
      expect(location.searchParams.get('client_id')).toBe(TEST_CLIENT_ID);
      expect(location.searchParams.get('redirect_uri')).toBe(
        `${TEST_APP_BASE_URL}/api/auth/google/callback`,
      );
      expect(location.searchParams.get('code_challenge_method')).toBe('S256');
      expect(location.searchParams.get('scope')).toBe('openid email profile');

      const setCookie = getSetCookieHeader(res, GOOGLE_OAUTH_COOKIE_NAME);
      expect(setCookie).toBeTruthy();
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('SameSite=Lax');

      const pair = extractCookiePair(res, GOOGLE_OAUTH_COOKIE_NAME);
      const statePayload = verifyGoogleOAuthState(cookieValue(pair), TEST_CLIENT_SECRET);
      expect(statePayload).not.toBeNull();
      expect(statePayload?.returnTo).toBe('/account');
      expect(statePayload?.claimChartId).toBeUndefined();
      expect(statePayload?.state).toBe(location.searchParams.get('state'));
      expect(statePayload?.nonce).toBe(location.searchParams.get('nonce'));
      const expectedChallenge = createHash('sha256')
        .update(statePayload!.codeVerifier)
        .digest('base64url');
      expect(location.searchParams.get('code_challenge')).toBe(expectedChallenge);
    }

    expect(sanitizeClaimChartId('not-a-uuid')).toBeUndefined();
  });

  it('completes happy-path callback: creates Google user/identity (with lang=zh), grants signup bonus, preserves query params, strips spoofed auth params, auto-claims exact-email orders, and does NOT silently claim anonymous charts or readings', async () => {
    const anonChart = await createAnonymousChart('40.0.2.1');
    const readingId = await createAnonymousIChingSession(anonChart.visitorCookie, '40.0.2.1');
    const unownedOrder = await createOrder({
      userId: null,
      chartId: anonChart.chartId,
      freeProfileId: anonChart.freeProfileId,
      email: 'alice@example.com',
      orderSessionToken: 'order-sess-tok-1',
    });

    const startRes = await googleStartRoute(
      new Request(
        `${TEST_APP_BASE_URL}/api/auth/google/start?returnTo=${encodeURIComponent(`/chart/${anonChart.chartId}?product=timing_almanac&auth_ok=spoofed`)}&lang=zh`,
        { headers: { 'x-forwarded-for': '40.0.2.2' } },
      ),
    );
    const oauthPair = extractCookiePair(startRes, GOOGLE_OAUTH_COOKIE_NAME);
    const oauthState = verifyGoogleOAuthState(cookieValue(oauthPair), TEST_CLIENT_SECRET)!;
    expect(oauthState.locale).toBe('zh');

    const idToken = signJwt(
      primaryKeys.privateKey,
      'kid-primary',
      buildValidClaims(oauthState.nonce),
    );
    let capturedTokenParams: URLSearchParams | null = null;
    installGoogleFetchMock({
      jwksKeys: [toPublicJwk(primaryKeys.publicKey, 'kid-primary')],
      idToken,
      onTokenRequest: (body) => {
        capturedTokenParams = body;
      },
    });

    const cbRes = await googleCallbackRoute(
      new Request(
        `${TEST_APP_BASE_URL}/api/auth/google/callback?code=auth-code-123&state=${encodeURIComponent(oauthState.state)}`,
        {
          headers: {
            'x-forwarded-for': '40.0.2.2',
            cookie: `${oauthPair}; ${anonChart.visitorCookie}`,
          },
        },
      ),
    );

    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get('location')).toBe(
      `${TEST_APP_BASE_URL}/chart/${anonChart.chartId}?product=timing_almanac&auth_ok=google&welcome_credits=200`,
    );

    expect(capturedTokenParams).not.toBeNull();
    expect(capturedTokenParams!.get('code')).toBe('auth-code-123');
    expect(capturedTokenParams!.get('code_verifier')).toBe(oauthState.codeVerifier);
    expect(capturedTokenParams!.get('client_secret')).toBe(TEST_CLIENT_SECRET);
    expect(capturedTokenParams!.get('redirect_uri')).toBe(
      `${TEST_APP_BASE_URL}/api/auth/google/callback`,
    );

    const clearedOAuthCookie = getSetCookieHeader(cbRes, GOOGLE_OAUTH_COOKIE_NAME);
    expect(clearedOAuthCookie).toContain('Max-Age=0');

    const sessPair = extractCookiePair(cbRes, SESSION_COOKIE_NAME);
    expect(sessPair).toMatch(/^iching_sess=.+/);
    const user = await getUserBySessionToken(cookieValue(sessPair));
    expect(user).not.toBeNull();
    expect(user?.email).toBe('alice@example.com');
    expect(user?.locale).toBe('zh');
    expect(user?.displayName).toBe('Alice Tao');
    expect(user?.avatarUrl).toBe('https://lh3.googleusercontent.com/a/alice-avatar');

    const identity = authMem().identities.get('google:google-sub-10001');
    expect(identity?.userId).toBe(user?.id);
    expect(identity?.provider).toBe('google');

    const credits = await getCreditBalanceSummary(user!.id);
    expect(credits.availableCredits).toBe(200);

    const reloadedOrder = await getOrderById(unownedOrder.id);
    expect(reloadedOrder?.userId).toBe(user?.id);

    // Must NOT silently claim anonymous charts or I Ching readings
    expect((await getBaziChartById(anonChart.chartId))?.userId).toBeNull();
    expect((await getIChingSessionById(readingId))?.userId).toBeNull();
  });

  it('links OTP -> Google, keeps same user on email change WITHOUT auto-claiming historical email orders, and supports Google -> OTP reverse linking', async () => {
    // 1. Existing OTP user without displayName or avatarUrl
    const existingOtpUser = await findOrCreateUserByEmail('bob@example.com', 'zh');
    expect(existingOtpUser.displayName).toBeNull();

    const start1 = await googleStartRoute(
      new Request(`${TEST_APP_BASE_URL}/api/auth/google/start`, {
        headers: { 'x-forwarded-for': '40.0.3.1' },
      }),
    );
    const pair1 = extractCookiePair(start1, GOOGLE_OAUTH_COOKIE_NAME);
    const state1 = verifyGoogleOAuthState(cookieValue(pair1), TEST_CLIENT_SECRET)!;

    installGoogleFetchMock({
      jwksKeys: [toPublicJwk(primaryKeys.publicKey, 'kid-primary')],
      idToken: signJwt(
        primaryKeys.privateKey,
        'kid-primary',
        buildValidClaims(state1.nonce, {
          sub: 'google-sub-bob',
          email: 'bob@example.com',
          name: 'Bob Zhang',
          picture: 'https://lh3.googleusercontent.com/a/bob',
        }),
      ),
    });

    const cb1 = await googleCallbackRoute(
      new Request(
        `${TEST_APP_BASE_URL}/api/auth/google/callback?code=c1&state=${encodeURIComponent(state1.state)}`,
        { headers: { 'x-forwarded-for': '40.0.3.1', cookie: pair1 } },
      ),
    );
    expect(cb1.status).toBe(302);
    const user1 = await getUserBySessionToken(cookieValue(extractCookiePair(cb1, SESSION_COOKIE_NAME)));
    expect(user1?.id).toBe(existingOtpUser.id);
    expect(user1?.displayName).toBe('Bob Zhang');
    expect(user1?.avatarUrl).toBe('https://lh3.googleusercontent.com/a/bob');
    expect((await getCreditBalanceSummary(user1!.id)).availableCredits).toBe(200);

    // 2. Guest order placed for historical email 'bob@example.com' AFTER Bob's Google email changed to 'bob-new@example.com'
    const bobChart = await createAnonymousChart('40.0.3.2');
    const laterOrderForOldEmail = await createOrder({
      userId: null,
      chartId: bobChart.chartId,
      freeProfileId: bobChart.freeProfileId,
      email: 'bob@example.com',
      orderSessionToken: 'order-sess-tok-old-email',
    });

    const start2 = await googleStartRoute(
      new Request(`${TEST_APP_BASE_URL}/api/auth/google/start`, {
        headers: { 'x-forwarded-for': '40.0.3.2' },
      }),
    );
    const pair2 = extractCookiePair(start2, GOOGLE_OAUTH_COOKIE_NAME);
    const state2 = verifyGoogleOAuthState(cookieValue(pair2), TEST_CLIENT_SECRET)!;

    installGoogleFetchMock({
      jwksKeys: [toPublicJwk(primaryKeys.publicKey, 'kid-primary')],
      idToken: signJwt(
        primaryKeys.privateKey,
        'kid-primary',
        buildValidClaims(state2.nonce, {
          sub: 'google-sub-bob',
          email: 'bob-new@example.com',
          name: 'Bob New Name',
        }),
      ),
    });

    const cb2 = await googleCallbackRoute(
      new Request(
        `${TEST_APP_BASE_URL}/api/auth/google/callback?code=c2&state=${encodeURIComponent(state2.state)}`,
        { headers: { 'x-forwarded-for': '40.0.3.2', cookie: pair2 } },
      ),
    );
    expect(cb2.headers.get('location')).toBe(`${TEST_APP_BASE_URL}/account?auth_ok=google`);
    const user2 = await getUserBySessionToken(cookieValue(extractCookiePair(cb2, SESSION_COOKIE_NAME)));
    expect(user2?.id).toBe(existingOtpUser.id);
    expect(user2?.displayName).toBe('Bob Zhang');
    expect((await getCreditBalanceSummary(user2!.id)).availableCredits).toBe(200);
    // Must NOT auto-claim unowned order because identity.email ('bob-new@example.com') !== user.email ('bob@example.com')
    expect((await getOrderById(laterOrderForOldEmail.id))?.userId).toBeNull();

    // 3. Delete account -> re-login with Google creates fresh user and preserves signup bonus anti-abuse
    const delResult = await deleteUserAccountCompletely(existingOtpUser.id, {
      blockIfDebtOrDispute: true,
    });
    expect(delResult?.ok).toBe(true);

    const start3 = await googleStartRoute(
      new Request(`${TEST_APP_BASE_URL}/api/auth/google/start`, {
        headers: { 'x-forwarded-for': '40.0.3.3' },
      }),
    );
    const pair3 = extractCookiePair(start3, GOOGLE_OAUTH_COOKIE_NAME);
    const state3 = verifyGoogleOAuthState(cookieValue(pair3), TEST_CLIENT_SECRET)!;

    installGoogleFetchMock({
      jwksKeys: [toPublicJwk(primaryKeys.publicKey, 'kid-primary')],
      idToken: signJwt(
        primaryKeys.privateKey,
        'kid-primary',
        buildValidClaims(state3.nonce, {
          sub: 'google-sub-bob',
          email: 'bob@example.com',
          name: 'Bob Reborn',
        }),
      ),
    });

    const cb3 = await googleCallbackRoute(
      new Request(
        `${TEST_APP_BASE_URL}/api/auth/google/callback?code=c3&state=${encodeURIComponent(state3.state)}`,
        { headers: { 'x-forwarded-for': '40.0.3.3', cookie: pair3 } },
      ),
    );
    expect(cb3.headers.get('location')).toBe(`${TEST_APP_BASE_URL}/account?auth_ok=google`);
    const user3 = await getUserBySessionToken(cookieValue(extractCookiePair(cb3, SESSION_COOKIE_NAME)));
    expect(user3).not.toBeNull();
    expect(user3?.id).not.toBe(existingOtpUser.id);
    expect((await getCreditBalanceSummary(user3!.id)).availableCredits).toBe(0);

    // 4. Reverse linking: Google-first user signs in via Email OTP -> same user.id, preserved metadata, both identities, no double bonus
    const gStart = await googleStartRoute(
      new Request(`${TEST_APP_BASE_URL}/api/auth/google/start`, {
        headers: { 'x-forwarded-for': '40.0.3.4' },
      }),
    );
    const gPair = extractCookiePair(gStart, GOOGLE_OAUTH_COOKIE_NAME);
    const gState = verifyGoogleOAuthState(cookieValue(gPair), TEST_CLIENT_SECRET)!;
    installGoogleFetchMock({
      jwksKeys: [toPublicJwk(primaryKeys.publicKey, 'kid-primary')],
      idToken: signJwt(
        primaryKeys.privateKey,
        'kid-primary',
        buildValidClaims(gState.nonce, {
          sub: 'google-sub-carol',
          email: 'carol@example.com',
          name: 'Carol Wu',
          picture: 'https://lh3.googleusercontent.com/a/carol',
        }),
      ),
    });
    const gCb = await googleCallbackRoute(
      new Request(
        `${TEST_APP_BASE_URL}/api/auth/google/callback?code=c-carol&state=${encodeURIComponent(gState.state)}`,
        { headers: { 'x-forwarded-for': '40.0.3.4', cookie: gPair } },
      ),
    );
    const carolGoogle = await getUserBySessionToken(cookieValue(extractCookiePair(gCb, SESSION_COOKIE_NAME)));
    expect(carolGoogle?.displayName).toBe('Carol Wu');

    const otpReqRes = await postOtpRequestRoute(
      new Request('http://localhost/api/auth/otp/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '40.0.3.5' },
        body: JSON.stringify({ email: 'carol@example.com', locale: 'en' }),
      }),
    );
    expect(otpReqRes.status).toBe(200);
    const lastEmail = [...__getEmailLogsForTests()].reverse().find((m) => m.to === 'carol@example.com');
    const code = lastEmail!.html.match(/<strong>(\d{6})<\/strong>/)![1];
    const otpVerRes = await postOtpVerifyRoute(
      new Request('http://localhost/api/auth/otp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '40.0.3.5' },
        body: JSON.stringify({ email: 'carol@example.com', code, locale: 'en' }),
      }),
    );
    expect(otpVerRes.status).toBe(200);
    const otpVerJson = (await otpVerRes.json()) as {
      user: { id: string };
      signupBonus: { granted: boolean };
    };
    expect(otpVerJson.user.id).toBe(carolGoogle!.id);
    expect(otpVerJson.signupBonus.granted).toBe(false);
    expect(authMem().identities.get('google:google-sub-carol')?.userId).toBe(carolGoogle!.id);
    expect(authMem().identities.get('email_otp:carol@example.com')?.userId).toBe(carolGoogle!.id);
    expect(authMem().users.get(carolGoogle!.id)?.displayName).toBe('Carol Wu');
    expect(authMem().users.get(carolGoogle!.id)?.avatarUrl).toBe('https://lh3.googleusercontent.com/a/carol');
    expect((await getCreditBalanceSummary(carolGoogle!.id)).availableCredits).toBe(200);
  });

  it('cleans up stale identity pointing to a soft-deleted user and rebinds to a new active user', async () => {
    const staleUserId = '00000000-0000-4000-8000-000000000999';
    const now = new Date();
    authMem().users.set(staleUserId, {
      id: staleUserId,
      email: 'deleted-stale@redacted.local',
      displayName: null,
      avatarUrl: null,
      role: 'user',
      locale: 'en',
      deletedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    authMem().identities.set('google:google-sub-stale', {
      id: '00000000-0000-4000-8000-000000000888',
      userId: staleUserId,
      provider: 'google',
      providerSubject: 'google-sub-stale',
      createdAt: now,
    });

    const freshUser = await findOrCreateUserByGoogle({
      sub: 'google-sub-stale',
      email: 'stale@example.com',
      displayName: 'Fresh User',
      avatarUrl: 'https://lh3.googleusercontent.com/a/fresh',
      locale: 'zh',
    });

    expect(freshUser.id).not.toBe(staleUserId);
    expect(freshUser.email).toBe('stale@example.com');
    expect(authMem().identities.get('google:google-sub-stale')?.userId).toBe(freshUser.id);
  });

  it('claims ONLY the specified claimChartId (never anonymous I Ching readings or other charts) and refuses to steal another visitor chart', async () => {
    const chartA = await createAnonymousChart('40.0.4.1');
    const chartB = await createAnonymousChart('40.0.4.1', chartA.visitorCookie);
    const readingId = await createAnonymousIChingSession(chartA.visitorCookie, '40.0.4.1');
    const otherVisitorChart = await createAnonymousChart('40.0.4.2');

    const startRes = await googleStartRoute(
      new Request(
        `${TEST_APP_BASE_URL}/api/auth/google/start?returnTo=${encodeURIComponent(`/chart/${chartA.chartId}`)}&claimChartId=${chartA.chartId}`,
        { headers: { 'x-forwarded-for': '40.0.4.3' } },
      ),
    );
    const oauthPair = extractCookiePair(startRes, GOOGLE_OAUTH_COOKIE_NAME);
    const oauthState = verifyGoogleOAuthState(cookieValue(oauthPair), TEST_CLIENT_SECRET)!;

    installGoogleFetchMock({
      jwksKeys: [toPublicJwk(primaryKeys.publicKey, 'kid-primary')],
      idToken: signJwt(
        primaryKeys.privateKey,
        'kid-primary',
        buildValidClaims(oauthState.nonce, { sub: 'google-sub-claim', email: 'claim@example.com' }),
      ),
    });

    const cbRes = await googleCallbackRoute(
      new Request(
        `${TEST_APP_BASE_URL}/api/auth/google/callback?code=claim-ok&state=${encodeURIComponent(oauthState.state)}`,
        {
          headers: {
            'x-forwarded-for': '40.0.4.3',
            cookie: `${oauthPair}; ${chartA.visitorCookie}`,
          },
        },
      ),
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get('location')).toBe(
      `${TEST_APP_BASE_URL}/chart/${chartA.chartId}?auth_ok=google&welcome_credits=200`,
    );
    const user = await getUserBySessionToken(cookieValue(extractCookiePair(cbRes, SESSION_COOKIE_NAME)));
    expect((await getBaziChartById(chartA.chartId))?.userId).toBe(user?.id);
    expect((await getBaziChartById(chartB.chartId))?.userId).toBeNull();
    // P1 regression: anonymous I Ching reading on the same visitor cookie must NEVER be silently claimed
    expect((await getIChingSessionById(readingId))?.userId).toBeNull();

    // Attempt to steal another visitor's chart
    const stealStart = await googleStartRoute(
      new Request(
        `${TEST_APP_BASE_URL}/api/auth/google/start?returnTo=/account&claimChartId=${otherVisitorChart.chartId}`,
        { headers: { 'x-forwarded-for': '40.0.4.4' } },
      ),
    );
    const stealPair = extractCookiePair(stealStart, GOOGLE_OAUTH_COOKIE_NAME);
    const stealState = verifyGoogleOAuthState(cookieValue(stealPair), TEST_CLIENT_SECRET)!;
    expect(stealState.claimChartId).toBe(otherVisitorChart.chartId);

    installGoogleFetchMock({
      jwksKeys: [toPublicJwk(primaryKeys.publicKey, 'kid-primary')],
      idToken: signJwt(
        primaryKeys.privateKey,
        'kid-primary',
        buildValidClaims(stealState.nonce, { sub: 'google-sub-claim', email: 'claim@example.com' }),
      ),
    });

    const stealCbRes = await googleCallbackRoute(
      new Request(
        `${TEST_APP_BASE_URL}/api/auth/google/callback?code=steal-try&state=${encodeURIComponent(stealState.state)}`,
        {
          headers: {
            'x-forwarded-for': '40.0.4.4',
            cookie: `${stealPair}; ${chartA.visitorCookie}`,
          },
        },
      ),
    );
    expect(stealCbRes.status).toBe(302);
    expect(stealCbRes.headers.get('location')).toBe(`${TEST_APP_BASE_URL}/account?auth_ok=google`);
    expect((await getBaziChartById(otherVisitorChart.chartId))?.userId).toBeNull();
  });

  it('revokes previous session and clears cross-account cookies on account switch, logout, and delete', async () => {
    const oldUser = await findOrCreateUserByEmail('old@example.com', 'en');
    const { rawToken: oldToken } = await createAuthSession(oldUser.id);
    const oldSessPair = `${SESSION_COOKIE_NAME}=${oldToken}`;

    const startRes = await googleStartRoute(
      new Request(`${TEST_APP_BASE_URL}/api/auth/google/start`, {
        headers: { 'x-forwarded-for': '40.0.4.9' },
      }),
    );
    const oauthPair = extractCookiePair(startRes, GOOGLE_OAUTH_COOKIE_NAME);
    const oauthState = verifyGoogleOAuthState(cookieValue(oauthPair), TEST_CLIENT_SECRET)!;

    installGoogleFetchMock({
      jwksKeys: [toPublicJwk(primaryKeys.publicKey, 'kid-primary')],
      idToken: signJwt(
        primaryKeys.privateKey,
        'kid-primary',
        buildValidClaims(oauthState.nonce, { sub: 'google-sub-new', email: 'new@example.com' }),
      ),
    });

    const cbRes = await googleCallbackRoute(
      new Request(
        `${TEST_APP_BASE_URL}/api/auth/google/callback?code=switch-code&state=${encodeURIComponent(oauthState.state)}`,
        {
          headers: {
            'x-forwarded-for': '40.0.4.9',
            cookie: `${oauthPair}; ${oldSessPair}; ${ORDER_SESS_COOKIE}=old-order-sess; ${REPORT_TOKEN_COOKIE}=oid:rtok`,
          },
        },
      ),
    );
    expect(cbRes.status).toBe(302);
    expect(await getUserBySessionToken(oldToken)).toBeNull();
    expect(getSetCookieHeader(cbRes, ORDER_SESS_COOKIE)).toContain('Max-Age=0');
    expect(getSetCookieHeader(cbRes, REPORT_TOKEN_COOKIE)).toContain('Max-Age=0');

    // logout clears iching_google_oauth
    const logoutRes = await logoutRoute(
      new Request(`${TEST_APP_BASE_URL}/api/auth/logout`, {
        method: 'POST',
        headers: { cookie: oauthPair },
      }),
    );
    expect(getSetCookieHeader(logoutRes, GOOGLE_OAUTH_COOKIE_NAME)).toContain('Max-Age=0');

    // account delete clears iching_google_oauth
    const tempUser = await findOrCreateUserByEmail('del@example.com', 'en');
    const { rawToken: tempTok } = await createAuthSession(tempUser.id);
    const delRes = await deleteAccountRoute(
      new Request(`${TEST_APP_BASE_URL}/api/account/delete`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: `${sessionCookieHeader(tempTok).split(';')[0]}; ${oauthPair}`,
        },
        body: JSON.stringify({ confirm: 'DELETE' }),
      }),
    );
    expect(delRes.status).toBe(200);
    expect(getSetCookieHeader(delRes, GOOGLE_OAUTH_COOKIE_NAME)).toContain('Max-Age=0');
  });

  it('handles cancel, server_error, missing code, missing/tampered/expired cookie, and state mismatch securely', async () => {
    const startRes = await googleStartRoute(
      new Request(`${TEST_APP_BASE_URL}/api/auth/google/start?returnTo=/profiles`, {
        headers: { 'x-forwarded-for': '40.0.5.1' },
      }),
    );
    const oauthPair = extractCookiePair(startRes, GOOGLE_OAUTH_COOKIE_NAME);
    const oauthState = verifyGoogleOAuthState(cookieValue(oauthPair), TEST_CLIENT_SECRET)!;

    // 1. User cancelled
    const cancelRes = await googleCallbackRoute(
      new Request(`${TEST_APP_BASE_URL}/api/auth/google/callback?error=access_denied`, {
        headers: { 'x-forwarded-for': '40.0.5.1', cookie: oauthPair },
      }),
    );
    expect(cancelRes.status).toBe(302);
    expect(cancelRes.headers.get('location')).toBe(
      `${TEST_APP_BASE_URL}/profiles?auth_error=google_cancelled`,
    );
    expect(extractCookiePair(cancelRes, SESSION_COOKIE_NAME)).toBe('');
    expect(getSetCookieHeader(cancelRes, GOOGLE_OAUTH_COOKIE_NAME)).toContain('Max-Age=0');

    // 2. Provider error other than access_denied
    const serverErrRes = await googleCallbackRoute(
      new Request(`${TEST_APP_BASE_URL}/api/auth/google/callback?error=server_error`, {
        headers: { 'x-forwarded-for': '40.0.5.5', cookie: oauthPair },
      }),
    );
    expect(serverErrRes.headers.get('location')).toBe(
      `${TEST_APP_BASE_URL}/profiles?auth_error=google_oauth_failed`,
    );

    // 3. Missing code
    const missingCodeRes = await googleCallbackRoute(
      new Request(
        `${TEST_APP_BASE_URL}/api/auth/google/callback?state=${encodeURIComponent(oauthState.state)}`,
        { headers: { 'x-forwarded-for': '40.0.5.6', cookie: oauthPair } },
      ),
    );
    expect(missingCodeRes.headers.get('location')).toBe(
      `${TEST_APP_BASE_URL}/profiles?auth_error=oauth_state_invalid`,
    );

    // 4. Missing cookie
    const missingCookieRes = await googleCallbackRoute(
      new Request(
        `${TEST_APP_BASE_URL}/api/auth/google/callback?code=abc&state=${encodeURIComponent(oauthState.state)}`,
        { headers: { 'x-forwarded-for': '40.0.5.2' } },
      ),
    );
    expect(missingCookieRes.headers.get('location')).toBe(
      `${TEST_APP_BASE_URL}/account?auth_error=oauth_state_invalid`,
    );
    expect(extractCookiePair(missingCookieRes, SESSION_COOKIE_NAME)).toBe('');

    // 5. Tampered cookie
    const tamperedCookieRes = await googleCallbackRoute(
      new Request(
        `${TEST_APP_BASE_URL}/api/auth/google/callback?code=abc&state=${encodeURIComponent(oauthState.state)}`,
        {
          headers: {
            'x-forwarded-for': '40.0.5.3',
            cookie: `${oauthPair.slice(0, -1)}${oauthPair.endsWith('a') ? 'b' : 'a'}`,
          },
        },
      ),
    );
    expect(tamperedCookieRes.headers.get('location')).toBe(
      `${TEST_APP_BASE_URL}/account?auth_error=oauth_state_invalid`,
    );
    expect(extractCookiePair(tamperedCookieRes, SESSION_COOKIE_NAME)).toBe('');

    // 6. State mismatch
    const mismatchRes = await googleCallbackRoute(
      new Request(
        `${TEST_APP_BASE_URL}/api/auth/google/callback?code=abc&state=wrong-state-value`,
        { headers: { 'x-forwarded-for': '40.0.5.4', cookie: oauthPair } },
      ),
    );
    expect(mismatchRes.headers.get('location')).toBe(
      `${TEST_APP_BASE_URL}/profiles?auth_error=oauth_state_invalid`,
    );
    expect(extractCookiePair(mismatchRes, SESSION_COOKIE_NAME)).toBe('');

    // 7. Exact TTL boundary + callback redirect on expired cookie
    const baseMs = 1_800_000_000_000;
    const signedBoundary = signGoogleOAuthState(
      { ...oauthState, issuedAt: baseMs },
      TEST_CLIENT_SECRET,
    );
    expect(
      verifyGoogleOAuthState(
        signedBoundary,
        TEST_CLIENT_SECRET,
        baseMs + GOOGLE_OAUTH_COOKIE_MAX_AGE_SECONDS * 1000,
      ),
    ).not.toBeNull();
    expect(
      verifyGoogleOAuthState(
        signedBoundary,
        TEST_CLIENT_SECRET,
        baseMs + GOOGLE_OAUTH_COOKIE_MAX_AGE_SECONDS * 1000 + 1,
      ),
    ).toBeNull();
    expect(
      verifyGoogleOAuthState(signedBoundary, TEST_CLIENT_SECRET, baseMs - 60_001),
    ).toBeNull();

    const expiredCookie = signGoogleOAuthState(
      { ...oauthState, issuedAt: Date.now() - GOOGLE_OAUTH_COOKIE_MAX_AGE_SECONDS * 1000 - 5_000 },
      TEST_CLIENT_SECRET,
    );
    const expiredCbRes = await googleCallbackRoute(
      new Request(
        `${TEST_APP_BASE_URL}/api/auth/google/callback?code=abc&state=${encodeURIComponent(oauthState.state)}`,
        {
          headers: {
            'x-forwarded-for': '40.0.5.7',
            cookie: `${GOOGLE_OAUTH_COOKIE_NAME}=${expiredCookie}`,
          },
        },
      ),
    );
    expect(expiredCbRes.headers.get('location')).toBe(
      `${TEST_APP_BASE_URL}/account?auth_error=oauth_state_invalid`,
    );
  });

  it('handles token exchange failures and IP rate limits on start and callback cleanly', async () => {
    const tokenFailureModes = [
      { label: 'HTTP 400', opts: { tokenStatus: 400 } },
      { label: 'missing id_token', opts: { tokenStatus: 200, tokenBody: {} } },
      { label: 'network rejection', opts: { tokenRejectError: new Error('network down') } },
    ];

    let idx = 1;
    for (const mode of tokenFailureModes) {
      const ip = `40.0.7.${idx++}`;
      const startRes = await googleStartRoute(
        new Request(`${TEST_APP_BASE_URL}/api/auth/google/start`, {
          headers: { 'x-forwarded-for': ip },
        }),
      );
      const oauthPair = extractCookiePair(startRes, GOOGLE_OAUTH_COOKIE_NAME);
      const oauthState = verifyGoogleOAuthState(cookieValue(oauthPair), TEST_CLIENT_SECRET)!;

      installGoogleFetchMock({
        jwksKeys: [toPublicJwk(primaryKeys.publicKey, 'kid-primary')],
        ...mode.opts,
      });

      const cbRes = await googleCallbackRoute(
        new Request(
          `${TEST_APP_BASE_URL}/api/auth/google/callback?code=bad-${idx}&state=${encodeURIComponent(oauthState.state)}`,
          { headers: { 'x-forwarded-for': ip, cookie: oauthPair } },
        ),
      );
      expect(cbRes.status, mode.label).toBe(302);
      expect(cbRes.headers.get('location'), mode.label).toBe(
        `${TEST_APP_BASE_URL}/account?auth_error=google_token_exchange_failed`,
      );
      expect(getSetCookieHeader(cbRes, GOOGLE_OAUTH_COOKIE_NAME), mode.label).toContain('Max-Age=0');
    }

    // Rate limit on /start (41st request -> 302 redirect with rate_limited + Retry-After)
    const startRlIp = '40.0.7.50';
    for (let i = 0; i < 40; i += 1) {
      const r = await googleStartRoute(
        new Request(`${TEST_APP_BASE_URL}/api/auth/google/start?returnTo=/profiles`, {
          headers: { 'x-forwarded-for': startRlIp },
        }),
      );
      expect(r.status).toBe(302);
      expect(new URL(r.headers.get('location') ?? '').origin).toBe('https://accounts.google.com');
    }
    const startBlocked = await googleStartRoute(
      new Request(`${TEST_APP_BASE_URL}/api/auth/google/start?returnTo=/profiles`, {
        headers: { 'x-forwarded-for': startRlIp },
      }),
    );
    expect(startBlocked.status).toBe(302);
    expect(startBlocked.headers.get('location')).toBe(
      `${TEST_APP_BASE_URL}/profiles?auth_error=rate_limited`,
    );
    expect(startBlocked.headers.get('retry-after')).toBeTruthy();

    // Rate limit on /callback (41st request -> 302 redirect with rate_limited)
    const cbRlIp = '40.0.7.51';
    for (let i = 0; i < 40; i += 1) {
      await googleCallbackRoute(
        new Request(`${TEST_APP_BASE_URL}/api/auth/google/callback`, {
          headers: { 'x-forwarded-for': cbRlIp },
        }),
      );
    }
    const cbBlocked = await googleCallbackRoute(
      new Request(`${TEST_APP_BASE_URL}/api/auth/google/callback`, {
        headers: { 'x-forwarded-for': cbRlIp },
      }),
    );
    expect(cbBlocked.status).toBe(302);
    expect(cbBlocked.headers.get('location')).toBe(
      `${TEST_APP_BASE_URL}/account?auth_error=rate_limited`,
    );
  });

  it('rejects unverified email, nonce mismatch, wrong RSA signature, expired/future token, wrong aud/azp/iss, alg=none/HS256, and missing kid', async () => {
    const cases: Array<{
      label: string;
      key: KeyObject;
      kid?: string;
      headerOverride?: Record<string, unknown>;
      claimsOverride: Record<string, unknown>;
      expectedError: string;
    }> = [
      {
        label: 'email_verified=false',
        key: primaryKeys.privateKey,
        kid: 'kid-primary',
        claimsOverride: { email_verified: false, email: 'unverified@example.com' },
        expectedError: 'google_email_unverified',
      },
      {
        label: 'email_verified string true',
        key: primaryKeys.privateKey,
        kid: 'kid-primary',
        claimsOverride: { email_verified: 'true', email: 'unverified-str@example.com' },
        expectedError: 'google_email_unverified',
      },
      {
        label: 'nonce mismatch',
        key: primaryKeys.privateKey,
        kid: 'kid-primary',
        claimsOverride: { nonce: 'wrong-nonce' },
        expectedError: 'google_token_invalid',
      },
      {
        label: 'wrong RSA signature',
        key: wrongKeys.privateKey,
        kid: 'kid-primary',
        claimsOverride: {},
        expectedError: 'google_token_invalid',
      },
      {
        label: 'expired exp',
        key: primaryKeys.privateKey,
        kid: 'kid-primary',
        claimsOverride: { exp: Math.floor(Date.now() / 1000) - 120 },
        expectedError: 'google_token_invalid',
      },
      {
        label: 'future iat',
        key: primaryKeys.privateKey,
        kid: 'kid-primary',
        claimsOverride: { iat: Math.floor(Date.now() / 1000) + 600 },
        expectedError: 'google_token_invalid',
      },
      {
        label: 'wrong aud',
        key: primaryKeys.privateKey,
        kid: 'kid-primary',
        claimsOverride: { aud: 'other-client.apps.googleusercontent.com' },
        expectedError: 'google_token_invalid',
      },
      {
        label: 'wrong azp with valid aud',
        key: primaryKeys.privateKey,
        kid: 'kid-primary',
        claimsOverride: { azp: 'other-client.apps.googleusercontent.com' },
        expectedError: 'google_token_invalid',
      },
      {
        label: 'wrong iss',
        key: primaryKeys.privateKey,
        kid: 'kid-primary',
        claimsOverride: { iss: 'https://evil.example.com' },
        expectedError: 'google_token_invalid',
      },
      {
        label: 'alg=none',
        key: primaryKeys.privateKey,
        kid: 'kid-primary',
        headerOverride: { alg: 'none' },
        claimsOverride: {},
        expectedError: 'google_token_invalid',
      },
      {
        label: 'alg=HS256',
        key: primaryKeys.privateKey,
        kid: 'kid-primary',
        headerOverride: { alg: 'HS256' },
        claimsOverride: {},
        expectedError: 'google_token_invalid',
      },
      {
        label: 'missing kid',
        key: primaryKeys.privateKey,
        kid: undefined,
        claimsOverride: {},
        expectedError: 'google_token_invalid',
      },
    ];

    let ipSuffix = 1;
    for (const tc of cases) {
      const ip = `40.0.6.${ipSuffix++}`;
      const startRes = await googleStartRoute(
        new Request(`${TEST_APP_BASE_URL}/api/auth/google/start`, {
          headers: { 'x-forwarded-for': ip },
        }),
      );
      const oauthPair = extractCookiePair(startRes, GOOGLE_OAUTH_COOKIE_NAME);
      const oauthState = verifyGoogleOAuthState(cookieValue(oauthPair), TEST_CLIENT_SECRET)!;

      installGoogleFetchMock({
        jwksKeys: [toPublicJwk(primaryKeys.publicKey, 'kid-primary')],
        idToken: signJwt(
          tc.key,
          tc.kid,
          buildValidClaims(oauthState.nonce, tc.claimsOverride),
          tc.headerOverride,
        ),
      });

      const cbRes = await googleCallbackRoute(
        new Request(
          `${TEST_APP_BASE_URL}/api/auth/google/callback?code=code-${ipSuffix}&state=${encodeURIComponent(oauthState.state)}`,
          { headers: { 'x-forwarded-for': ip, cookie: oauthPair } },
        ),
      );
      expect(cbRes.status, tc.label).toBe(302);
      expect(cbRes.headers.get('location'), tc.label).toBe(
        `${TEST_APP_BASE_URL}/account?auth_error=${tc.expectedError}`,
      );
      expect(extractCookiePair(cbRes, SESSION_COOKIE_NAME), tc.label).toBe('');
      expect(authMem().users.size, tc.label).toBe(0);
      expect(authMem().identities.size, tc.label).toBe(0);
    }
  });

  it('sanitizes profile metadata, supports accounts.google.com issuer, enforces JWKS cooldown, and avoids empty JWKS cache poisoning', async () => {
    const startTime = Date.UTC(2027, 0, 1, 12, 0, 0);
    const nowSec = Math.floor(startTime / 1000);
    let phase: 1 | 2 | 3 = 1;

    const { getJwksCallCount } = installGoogleFetchMock({
      jwksKeys: [],
      onJwksFetch: () => {
        if (phase === 1) return [toPublicJwk(primaryKeys.publicKey, 'kid-old')];
        if (phase === 2) return []; // empty JWKS must not poison cached kid-old
        return [
          toPublicJwk(primaryKeys.publicKey, 'kid-old'),
          toPublicJwk(rotatedKeys.publicKey, 'kid-rotated'),
        ];
      },
    });

    const tokenOld = signJwt(primaryKeys.privateKey, 'kid-old', {
      iss: 'accounts.google.com',
      aud: TEST_CLIENT_ID,
      sub: 'sub-old',
      email: 'rotate@example.com',
      email_verified: true,
      name: 'X'.repeat(160),
      picture: 'javascript:alert(1)',
      nonce: 'n1',
      iat: nowSec - 5,
      exp: nowSec + 3600,
    });
    const verified1 = await verifyGoogleIdToken({
      idToken: tokenOld,
      expectedClientId: TEST_CLIENT_ID,
      expectedNonce: 'n1',
      nowMs: startTime,
    });
    expect(verified1.sub).toBe('sub-old');
    expect(verified1.displayName).toHaveLength(120);
    expect(verified1.avatarUrl).toBeNull();
    expect(getJwksCallCount()).toBe(1);

    // Repeat with same kid hits cache
    await verifyGoogleIdToken({
      idToken: tokenOld,
      expectedClientId: TEST_CLIENT_ID,
      expectedNonce: 'n1',
      nowMs: startTime + 5_000,
    });
    expect(getJwksCallCount()).toBe(1);

    // Unknown kid INSIDE 30s cooldown MUST reject without re-fetching JWKS
    const tokenRotated = signJwt(rotatedKeys.privateKey, 'kid-rotated', {
      iss: 'https://accounts.google.com',
      aud: TEST_CLIENT_ID,
      azp: TEST_CLIENT_ID,
      sub: 'sub-rotated',
      email: 'rotate@example.com',
      email_verified: true,
      picture: 'http://insecure.example.com/pic.png',
      nonce: 'n2',
      iat: nowSec + 10,
      exp: nowSec + 3600,
    });
    await expect(
      verifyGoogleIdToken({
        idToken: tokenRotated,
        expectedClientId: TEST_CLIENT_ID,
        expectedNonce: 'n2',
        nowMs: startTime + 10_000,
      }),
    ).rejects.toMatchObject({ code: 'google_token_invalid' });
    expect(getJwksCallCount()).toBe(1);

    // Empty JWKS response after cooldown throws and does NOT poison cached kid-old
    phase = 2;
    await expect(
      verifyGoogleIdToken({
        idToken: tokenRotated,
        expectedClientId: TEST_CLIENT_ID,
        expectedNonce: 'n2',
        nowMs: startTime + 35_000,
      }),
    ).rejects.toBeInstanceOf(GoogleIdTokenError);
    expect(getJwksCallCount()).toBe(2);

    // Cached kid-old still works!
    const stillValidOld = await verifyGoogleIdToken({
      idToken: tokenOld,
      expectedClientId: TEST_CLIENT_ID,
      expectedNonce: 'n1',
      nowMs: startTime + 36_000,
    });
    expect(stillValidOld.sub).toBe('sub-old');
    expect(getJwksCallCount()).toBe(2);

    // Valid rotated JWKS refreshes once after cooldown and succeeds
    phase = 3;
    const verified2 = await verifyGoogleIdToken({
      idToken: tokenRotated,
      expectedClientId: TEST_CLIENT_ID,
      expectedNonce: 'n2',
      nowMs: startTime + 40_000,
    });
    expect(verified2.sub).toBe('sub-rotated');
    expect(verified2.avatarUrl).toBeNull();
    expect(getJwksCallCount()).toBe(3);
  });
});
