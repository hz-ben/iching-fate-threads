import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { sha256Hex } from './store';

export const VISITOR_COOKIE_NAME = 'iching_vid';
const COOKIE_MAX_AGE = 60 * 60 * 24 * 90; // 90 days

export function createVisitorToken(): string {
  return randomBytes(24).toString('hex');
}

export function extractVisitorTokenFromHeader(req: Request): string | null {
  const cookieHeader = req.headers.get('cookie');
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === VISITOR_COOKIE_NAME) {
      const val = rest.join('=').trim();
      if (val) return val;
    }
  }
  return null;
}

export async function getVisitorTokenFromNextCookies(): Promise<string | null> {
  const jar = await cookies();
  return jar.get(VISITOR_COOKIE_NAME)?.value ?? null;
}

export function visitorCookieHeaderValue(token: string): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${VISITOR_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE}${secure}`;
}

export function hashVisitorToken(token: string): string {
  return sha256Hex(token);
}
