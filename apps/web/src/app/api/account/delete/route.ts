import { NextResponse } from 'next/server';
import { z } from 'zod';
import { resolveActorFromRequest } from '@/lib/access/actor';
import { deleteUserAccountCompletely } from '@/lib/auth/account-delete';
import { GOOGLE_OAUTH_COOKIE_NAME } from '@/lib/auth/google';
import { clearCookieHeader, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { hasActiveDebtOrOpenDispute } from '@/lib/credits/ledger';
import {
  extractCookieFromRequest,
  ORDER_SESS_COOKIE,
  REPORT_TOKEN_COOKIE,
} from '@/lib/order-auth';
import { revokeBrowserReportTokenByRawToken } from '@/lib/store-commercial';
import { createVisitorToken, visitorCookieHeaderValue } from '@/lib/visitor';

export const runtime = 'nodejs';

const DeleteAccountSchema = z.object({
  confirm: z.literal('DELETE'),
});

export async function POST(req: Request) {
  const actor = await resolveActorFromRequest(req);
  if (!actor.userId) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  try {
    DeleteAccountSchema.parse(await req.json());
  } catch {
    return NextResponse.json(
      { error: 'Please confirm account deletion by sending { confirm: "DELETE" }.' },
      { status: 400 },
    );
  }

  // Prevent erasing chargeback debt or open payment disputes via self-service deletion
  if (await hasActiveDebtOrOpenDispute(actor.userId)) {
    return NextResponse.json(
      {
        error:
          'Account cannot be deleted while there is an unresolved chargeback balance or open dispute. Please contact support@ichingnames.com.',
        code: 'ACCOUNT_IN_DEBT',
      },
      { status: 409 },
    );
  }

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

  const summary = await deleteUserAccountCompletely(actor.userId, {
    blockIfDebtOrDispute: true,
  });
  if (!summary) {
    return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
  }
  if (!summary.ok) {
    return NextResponse.json(
      {
        error:
          'Account cannot be deleted while there is an unresolved chargeback balance or open dispute. Please contact support@ichingnames.com.',
        code: 'ACCOUNT_IN_DEBT',
      },
      { status: 409 },
    );
  }

  const rotatedVisitorToken = createVisitorToken();
  const res = NextResponse.json(summary);
  res.headers.append('Set-Cookie', clearCookieHeader(SESSION_COOKIE_NAME));
  res.headers.append('Set-Cookie', clearCookieHeader(GOOGLE_OAUTH_COOKIE_NAME));
  res.headers.append('Set-Cookie', clearCookieHeader(ORDER_SESS_COOKIE));
  res.headers.append('Set-Cookie', clearCookieHeader(REPORT_TOKEN_COOKIE));
  res.headers.append('Set-Cookie', visitorCookieHeaderValue(rotatedVisitorToken));
  return res;
}
