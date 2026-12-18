import {
  extractSessionTokenFromRequest,
  getSessionTokenFromNextCookies,
  getUserBySessionToken,
} from '@/lib/auth/session';
import {
  extractVisitorTokenFromHeader,
  getVisitorTokenFromNextCookies,
  hashVisitorToken,
} from '@/lib/visitor';

export interface Actor {
  userId: string | null;
  email: string | null;
  visitorTokenHash: string | null;
  role: 'user' | 'admin';
}

export async function resolveActorFromRequest(req: Request): Promise<Actor> {
  const rawVisitor = extractVisitorTokenFromHeader(req);
  const visitorTokenHash = rawVisitor ? hashVisitorToken(rawVisitor) : null;

  const rawSession = extractSessionTokenFromRequest(req);
  const user = rawSession ? await getUserBySessionToken(rawSession) : null;

  return {
    userId: user?.id ?? null,
    email: user?.email ?? null,
    visitorTokenHash,
    role: user?.role ?? 'user',
  };
}

export async function resolveActorFromNextCookies(): Promise<Actor> {
  const rawVisitor = await getVisitorTokenFromNextCookies();
  const visitorTokenHash = rawVisitor ? hashVisitorToken(rawVisitor) : null;

  const rawSession = await getSessionTokenFromNextCookies();
  const user = rawSession ? await getUserBySessionToken(rawSession) : null;

  return {
    userId: user?.id ?? null,
    email: user?.email ?? null,
    visitorTokenHash,
    role: user?.role ?? 'user',
  };
}
