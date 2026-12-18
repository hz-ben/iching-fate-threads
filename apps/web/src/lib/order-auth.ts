import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { sha256Hex } from './store';

export const ORDER_SESS_COOKIE = 'iching_order_sess';
export const REPORT_TOKEN_COOKIE = 'iching_rtok';

export function extractCookieFromRequest(req: Request, name: string): string | null {
  const header = req.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) {
      const v = rest.join('=').trim();
      if (v) return v;
    }
  }
  return null;
}

export function createOrderSessionToken(): string {
  return randomBytes(24).toString('hex');
}

export function orderSessionCookieHeader(token: string): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${ORDER_SESS_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200${secure}`;
}

export function reportAccessCookieHeader(orderId: string, rawToken: string): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${REPORT_TOKEN_COOKIE}=${orderId}:${rawToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 365}${secure}`;
}

export function verifyOrderSessionCookie(req: Request, expectedHash: string): boolean {
  const raw = extractCookieFromRequest(req, ORDER_SESS_COOKIE);
  if (!raw) return false;
  return sha256Hex(raw) === expectedHash;
}

export async function getReportTokenFromNextCookies(orderId: string): Promise<string | null> {
  const jar = await cookies();
  const val = jar.get(REPORT_TOKEN_COOKIE)?.value;
  if (!val) return null;
  const idx = val.indexOf(':');
  if (idx === -1) return null;
  const oid = val.slice(0, idx);
  const tok = val.slice(idx + 1);
  return oid === orderId && tok ? tok : null;
}
