import { NextResponse } from 'next/server';
import { GOOGLE_OAUTH_COOKIE_NAME } from '@/lib/auth/google';
import {
  clearCookieHeader,
  extractSessionTokenFromRequest,
  revokeAuthSessionByToken,
  SESSION_COOKIE_NAME,
} from '@/lib/auth/session';
import {
  extractCookieFromRequest,
  ORDER_SESS_COOKIE,
  REPORT_TOKEN_COOKIE,
} from '@/lib/order-auth';
import { revokeBrowserReportTokenByRawToken } from '@/lib/store-commercial';
import { createVisitorToken, visitorCookieHeaderValue } from '@/lib/visitor';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  const rawSession = extractSessionTokenFromRequest(req);
  if (rawSession) {
    await revokeAuthSessionByToken(rawSession);
  }

  // Revoke only browser-channel report access token bound to cookie (preserve email-channel links)
  const rtok = extractCookieFromRequest(req, REPORT_TOKEN_COOKIE);
  if (rtok) {
    const sep = rtok.indexOf(':');
    if (sep > 0) {
      const orderId = rtok.slice(0, sep);
      const rawToken = rtok.slice(sep + 1);
      if (orderId && rawToken) {
        await revokeBrowserReportTokenByRawToken(orderId, rawToken);
      }
    }
  }

  const rotatedVisitorToken = createVisitorToken();
  const res = NextResponse.json({ ok: true });
  res.headers.append('Set-Cookie', clearCookieHeader(SESSION_COOKIE_NAME));
  res.headers.append('Set-Cookie', clearCookieHeader(GOOGLE_OAUTH_COOKIE_NAME));
  res.headers.append('Set-Cookie', clearCookieHeader(ORDER_SESS_COOKIE));
  res.headers.append('Set-Cookie', clearCookieHeader(REPORT_TOKEN_COOKIE));
  res.headers.append('Set-Cookie', visitorCookieHeaderValue(rotatedVisitorToken));
  return res;
}
