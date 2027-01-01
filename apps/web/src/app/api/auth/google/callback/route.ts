import { NextResponse } from 'next/server';
import {
  exchangeGoogleCodeForTokens,
  getAppBaseUrl,
  getGoogleOAuthConfig,
  GOOGLE_OAUTH_COOKIE_NAME,
  GoogleIdTokenError,
  safeEqual,
  sanitizeReturnTo,
  verifyGoogleIdToken,
  verifyGoogleOAuthState,
} from '@/lib/auth/google';
import {
  clearCookieHeader,
  createAuthSession,
  extractSessionTokenFromRequest,
  findOrCreateUserByGoogle,
  getUserBySessionToken,
  revokeAuthSessionByToken,
  sessionCookieHeader,
} from '@/lib/auth/session';
import { claimSignupBonusIfEligible } from '@/lib/credits/ledger';
import { checkIpRateLimit, getClientIp } from '@/lib/guardrails';
import {
  extractCookieFromRequest,
  ORDER_SESS_COOKIE,
  REPORT_TOKEN_COOKIE,
} from '@/lib/order-auth';
import { claimChartsForUser } from '@/lib/store';
import {
  claimUnownedOrdersByEmail,
  revokeBrowserReportTokenByRawToken,
} from '@/lib/store-commercial';
import { extractVisitorTokenFromHeader, hashVisitorToken } from '@/lib/visitor';

export const runtime = 'nodejs';

function buildRedirect(
  returnTo: string,
  mutator: (url: URL) => void,
  extraCookies: string[] = [],
): NextResponse {
  const safePath = sanitizeReturnTo(returnTo, '/account');
  const target = new URL(safePath, getAppBaseUrl());
  target.searchParams.delete('auth_ok');
  target.searchParams.delete('welcome_credits');
  target.searchParams.delete('auth_error');
  mutator(target);

  const res = NextResponse.redirect(target.toString(), { status: 302 });
  res.headers.append('Set-Cookie', clearCookieHeader(GOOGLE_OAUTH_COOKIE_NAME));
  for (const cookie of extraCookies) {
    res.headers.append('Set-Cookie', cookie);
  }
  res.headers.set('Cache-Control', 'no-store');
  return res;
}

export async function GET(req: Request) {
  const ip = getClientIp(req);
  const ipRl = checkIpRateLimit(`google_oauth_cb_ip:${ip}`, { perHour: 40, perDay: 150 });
  if (!ipRl.allowed) {
    return buildRedirect('/account', (url) => {
      url.searchParams.set('auth_error', 'rate_limited');
    });
  }

  const config = getGoogleOAuthConfig();
  if (!config) {
    return buildRedirect('/account', (url) => {
      url.searchParams.set('auth_error', 'google_not_configured');
    });
  }

  const rawOAuthCookie = extractCookieFromRequest(req, GOOGLE_OAUTH_COOKIE_NAME);
  const oauthState = verifyGoogleOAuthState(rawOAuthCookie, config.clientSecret);
  if (!oauthState) {
    return buildRedirect('/account', (url) => {
      url.searchParams.set('auth_error', 'oauth_state_invalid');
    });
  }

  const sp = new URL(req.url).searchParams;
  const oauthError = sp.get('error');
  if (oauthError) {
    const code = oauthError === 'access_denied' ? 'google_cancelled' : 'google_oauth_failed';
    return buildRedirect(oauthState.returnTo, (url) => {
      url.searchParams.set('auth_error', code);
    });
  }

  const code = sp.get('code')?.trim() ?? '';
  const state = sp.get('state')?.trim() ?? '';
  if (!code || !state || !safeEqual(state, oauthState.state)) {
    return buildRedirect(oauthState.returnTo, (url) => {
      url.searchParams.set('auth_error', 'oauth_state_invalid');
    });
  }

  let idToken: string;
  try {
    const exchanged = await exchangeGoogleCodeForTokens({
      code,
      codeVerifier: oauthState.codeVerifier,
      config,
    });
    idToken = exchanged.idToken;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'unknown error';
    console.warn(`[google-auth] token exchange failed: ${msg}`);
    return buildRedirect(oauthState.returnTo, (url) => {
      url.searchParams.set('auth_error', 'google_token_exchange_failed');
    });
  }

  let identity;
  try {
    identity = await verifyGoogleIdToken({
      idToken,
      expectedClientId: config.clientId,
      expectedNonce: oauthState.nonce,
    });
  } catch (err) {
    const codeToReturn =
      err instanceof GoogleIdTokenError ? err.code : 'google_token_invalid';
    const msg = err instanceof Error ? err.message : 'unknown error';
    console.warn(`[google-auth] id_token verification failed (${codeToReturn}): ${msg}`);
    return buildRedirect(oauthState.returnTo, (url) => {
      url.searchParams.set('auth_error', codeToReturn);
    });
  }

  let user;
  let rawToken: string;
  try {
    user = await findOrCreateUserByGoogle({
      sub: identity.sub,
      email: identity.email,
      displayName: identity.displayName,
      avatarUrl: identity.avatarUrl,
      locale: oauthState.locale,
    });
    const created = await createAuthSession(user.id);
    rawToken = created.rawToken;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'unknown error';
    console.warn(`[google-auth] user/session creation failed: ${msg}`);
    return buildRedirect(oauthState.returnTo, (url) => {
      url.searchParams.set('auth_error', 'google_oauth_failed');
    });
  }

  const extraCookies: string[] = [sessionCookieHeader(rawToken)];

  // Revoke any previous session and clear stale cross-account cookies when switching accounts
  const prevSessionToken = extractSessionTokenFromRequest(req);
  if (prevSessionToken) {
    try {
      const prevUser = await getUserBySessionToken(prevSessionToken);
      await revokeAuthSessionByToken(prevSessionToken);
      if (prevUser && prevUser.id !== user.id) {
        const rtok = extractCookieFromRequest(req, REPORT_TOKEN_COOKIE);
        if (rtok) {
          const sep = rtok.indexOf(':');
          if (sep > 0) {
            const orderId = rtok.slice(0, sep);
            const rawReportToken = rtok.slice(sep + 1);
            if (orderId && rawReportToken) {
              await revokeBrowserReportTokenByRawToken(orderId, rawReportToken);
            }
          }
        }
        extraCookies.push(clearCookieHeader(ORDER_SESS_COOKIE));
        extraCookies.push(clearCookieHeader(REPORT_TOKEN_COOKIE));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'unknown error';
      console.warn(`[google-auth] previous session cleanup failed: ${msg}`);
    }
  }

  // Grant one-time signup bonus strictly on verified Google login (anti-abuse via user.email hash)
  let signupBonus: { granted: boolean; credits: number; expiresAt: string | null } = {
    granted: false,
    credits: 0,
    expiresAt: null,
  };
  if (user.email) {
    try {
      signupBonus = await claimSignupBonusIfEligible({
        userId: user.id,
        email: user.email,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'unknown error';
      console.warn(`[google-auth] signup bonus claim failed: ${msg}`);
    }
  }

  // Auto-claim only exact-email unowned orders when verified identity email matches user.email
  if (user.email && user.email === identity.email) {
    try {
      await claimUnownedOrdersByEmail(user.id, user.email);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'unknown error';
      console.warn(`[google-auth] order auto-claim failed: ${msg}`);
    }
  }

  // If initiated from a specific chart checkout modal, claim ONLY that chart (never touch I Ching readings)
  if (oauthState.claimChartId) {
    const rawVisitor = extractVisitorTokenFromHeader(req);
    const visitorTokenHash = rawVisitor ? hashVisitorToken(rawVisitor) : null;
    if (visitorTokenHash) {
      try {
        await claimChartsForUser(user.id, visitorTokenHash, [oauthState.claimChartId]);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'unknown error';
        console.warn(`[google-auth] chart claim failed: ${msg}`);
      }
    }
  }

  return buildRedirect(
    oauthState.returnTo,
    (url) => {
      url.searchParams.set('auth_ok', 'google');
      if (signupBonus.granted && signupBonus.credits > 0) {
        url.searchParams.set('welcome_credits', String(signupBonus.credits));
      }
    },
    extraCookies,
  );
}
