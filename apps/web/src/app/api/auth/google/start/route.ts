import { NextResponse } from 'next/server';
import {
  createGoogleAuthorizationRequest,
  getAppBaseUrl,
  getGoogleOAuthConfig,
  googleOAuthCookieHeader,
  sanitizeClaimChartId,
  sanitizeReturnTo,
} from '@/lib/auth/google';
import { checkIpRateLimit, getClientIp } from '@/lib/guardrails';
import { getLocaleFromRequest } from '@/lib/i18n';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const sp = url.searchParams;
  const returnTo = sanitizeReturnTo(sp.get('returnTo'), '/account');

  const ip = getClientIp(req);
  const ipRl = checkIpRateLimit(`google_oauth_start_ip:${ip}`, { perHour: 40, perDay: 150 });
  if (!ipRl.allowed) {
    const target = new URL(returnTo, getAppBaseUrl());
    target.searchParams.delete('auth_ok');
    target.searchParams.delete('welcome_credits');
    target.searchParams.set('auth_error', 'rate_limited');
    const res = NextResponse.redirect(target.toString(), { status: 302 });
    res.headers.set('Retry-After', String(ipRl.retryAfterSec));
    res.headers.set('Cache-Control', 'no-store');
    return res;
  }

  const config = getGoogleOAuthConfig();
  if (!config) {
    return NextResponse.json(
      { error: 'Google sign-in is not configured.' },
      { status: 503 },
    );
  }

  const claimChartId = sanitizeClaimChartId(sp.get('claimChartId'));
  const locale = getLocaleFromRequest(req, sp.get('lang') ?? undefined);

  const { authorizeUrl, cookieValue } = createGoogleAuthorizationRequest({
    config,
    returnTo,
    locale,
    claimChartId,
  });

  const res = NextResponse.redirect(authorizeUrl, { status: 302 });
  res.headers.append('Set-Cookie', googleOAuthCookieHeader(cookieValue));
  res.headers.set('Cache-Control', 'no-store');
  return res;
}
