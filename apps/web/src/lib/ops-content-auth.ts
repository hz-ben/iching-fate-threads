import { timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { isOpsAuthorized } from './ops-activity';

export const OPS_COOKIE_NAME = 'iching_ops_secret';

function safeMatchSecret(provided: string | undefined | null): boolean {
  const opsSecret = process.env.OPS_ADMIN_SECRET?.trim();
  const candidate = provided?.trim();
  if (!opsSecret || !candidate) return false;
  const a = Buffer.from(opsSecret, 'utf8');
  const b = Buffer.from(candidate, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function isOpsSecretMatch(secret: string | undefined | null): boolean {
  return safeMatchSecret(secret);
}

export async function isOpsAdminRequest(req: Request): Promise<boolean> {
  if (isOpsAuthorized(req)) return true;
  try {
    const cookieStore = await cookies();
    const cookieVal = cookieStore.get(OPS_COOKIE_NAME)?.value;
    return safeMatchSecret(cookieVal);
  } catch {
    return false;
  }
}

export async function isOpsAdminFromCookies(): Promise<boolean> {
  try {
    const cookieStore = await cookies();
    const cookieVal = cookieStore.get(OPS_COOKIE_NAME)?.value;
    return safeMatchSecret(cookieVal);
  } catch {
    return false;
  }
}
