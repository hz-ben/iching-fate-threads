import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { cookies } from 'next/headers';
import { getDb } from '@/db/client';
import { authIdentities, authSessions, users } from '@/db/schema';
import { extractCookieFromRequest } from '@/lib/order-auth';
import { sha256Hex } from '@/lib/store';

export const SESSION_COOKIE_NAME = 'iching_sess';
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

export interface StoredUser {
  id: string;
  email: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  role: 'user' | 'admin';
  locale: 'en' | 'zh';
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface StoredAuthIdentity {
  id: string;
  userId: string;
  provider: 'email_otp' | 'google' | 'apple';
  providerSubject: string;
  createdAt: Date;
}

export interface StoredAuthSession {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  lastSeenAt: Date | null;
  createdAt: Date;
}

export interface StoredOtpChallenge {
  id: string;
  email: string;
  codeHash: string;
  attempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

export interface AuthMemDb {
  users: Map<string, StoredUser>;
  identities: Map<string, StoredAuthIdentity>; // `${provider}:${providerSubject}` -> identity
  sessions: Map<string, StoredAuthSession>; // tokenHash -> session
  otpChallenges: StoredOtpChallenge[];
}

const g = globalThis as unknown as { __ichingAuthMemDb?: AuthMemDb };

export function authMem(): AuthMemDb {
  if (!g.__ichingAuthMemDb) {
    g.__ichingAuthMemDb = {
      users: new Map(),
      identities: new Map(),
      sessions: new Map(),
      otpChallenges: [],
    };
  }
  return g.__ichingAuthMemDb;
}

export function __resetAuthMemoryForTests(): void {
  g.__ichingAuthMemDb = {
    users: new Map(),
    identities: new Map(),
    sessions: new Map(),
    otpChallenges: [],
  };
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function mapUserRow(row: typeof users.$inferSelect): StoredUser {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    avatarUrl: row.avatarUrl,
    role: row.role === 'admin' ? 'admin' : 'user',
    locale: row.locale === 'zh' ? 'zh' : 'en',
    deletedAt: row.deletedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function findOrCreateUserByEmail(
  rawEmail: string,
  locale: 'en' | 'zh' = 'en',
): Promise<StoredUser> {
  const email = normalizeEmail(rawEmail);
  const now = new Date();
  const db = getDb();

  if (db) {
    return await db.transaction(async (tx) => {
      const existingIdentities = await tx
        .select()
        .from(authIdentities)
        .where(
          and(
            eq(authIdentities.provider, 'email_otp'),
            eq(authIdentities.providerSubject, email),
          ),
        )
        .limit(1);

      if (existingIdentities[0]) {
        const userRows = await tx
          .select()
          .from(users)
          .where(and(eq(users.id, existingIdentities[0].userId), isNull(users.deletedAt)))
          .limit(1);
        if (userRows[0]) {
          return mapUserRow(userRows[0]);
        }
      }

      const existingUsers = await tx
        .select()
        .from(users)
        .where(and(eq(users.email, email), isNull(users.deletedAt)))
        .limit(1);

      let userRow = existingUsers[0];
      if (!userRow) {
        const [inserted] = await tx
          .insert(users)
          .values({
            email,
            locale,
            role: 'user',
          })
          .onConflictDoNothing()
          .returning();
        if (inserted) {
          userRow = inserted;
        } else {
          const refetched = await tx
            .select()
            .from(users)
            .where(and(eq(users.email, email), isNull(users.deletedAt)))
            .limit(1);
          if (!refetched[0]) {
            throw new Error(`Unable to resolve user row for email ${email}`);
          }
          userRow = refetched[0];
        }
      }

      await tx
        .insert(authIdentities)
        .values({
          userId: userRow.id,
          provider: 'email_otp',
          providerSubject: email,
        })
        .onConflictDoNothing();

      return mapUserRow(userRow);
    });
  }

  const m = authMem();
  const idKey = `email_otp:${email}`;
  const existingIdentity = m.identities.get(idKey);
  if (existingIdentity) {
    const existingUser = m.users.get(existingIdentity.userId);
    if (existingUser && !existingUser.deletedAt) return existingUser;
  }

  let user: StoredUser | undefined;
  for (const u of m.users.values()) {
    if (u.email === email && !u.deletedAt) {
      user = u;
      break;
    }
  }
  if (!user) {
    user = {
      id: randomUUID(),
      email,
      displayName: null,
      avatarUrl: null,
      role: 'user',
      locale,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    m.users.set(user.id, user);
  }
  if (!m.identities.has(idKey)) {
    m.identities.set(idKey, {
      id: randomUUID(),
      userId: user.id,
      provider: 'email_otp',
      providerSubject: email,
      createdAt: now,
    });
  }
  return user;
}

export async function findOrCreateUserByGoogle(params: {
  sub: string;
  email: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  locale?: 'en' | 'zh';
}): Promise<StoredUser> {
  const sub = params.sub.trim();
  const email = normalizeEmail(params.email);
  if (!sub || !email) {
    throw new Error('Google identity requires non-empty sub and email.');
  }
  const displayName = params.displayName?.trim() || null;
  const avatarUrl = params.avatarUrl?.trim() || null;
  const locale: 'en' | 'zh' = params.locale === 'zh' ? 'zh' : 'en';
  const now = new Date();
  const db = getDb();

  if (db) {
    return await db.transaction(async (tx) => {
      const backfillIfActive = async (
        target: typeof users.$inferSelect,
      ): Promise<typeof users.$inferSelect | null> => {
        const needsDisplayName = !target.displayName && displayName;
        const needsAvatarUrl = !target.avatarUrl && avatarUrl;
        if (!needsDisplayName && !needsAvatarUrl) {
          return target;
        }
        const [updated] = await tx
          .update(users)
          .set({
            ...(needsDisplayName ? { displayName } : {}),
            ...(needsAvatarUrl ? { avatarUrl } : {}),
            updatedAt: now,
          })
          .where(and(eq(users.id, target.id), isNull(users.deletedAt)))
          .returning();
        return updated ?? null;
      };

      const existingIdentities = await tx
        .select()
        .from(authIdentities)
        .where(
          and(
            eq(authIdentities.provider, 'google'),
            eq(authIdentities.providerSubject, sub),
          ),
        )
        .limit(1);

      if (existingIdentities[0]) {
        const userRows = await tx
          .select()
          .from(users)
          .where(and(eq(users.id, existingIdentities[0].userId), isNull(users.deletedAt)))
          .for('update')
          .limit(1);
        if (userRows[0]) {
          const updated = await backfillIfActive(userRows[0]);
          if (updated) {
            return mapUserRow(updated);
          }
        }
        // User was soft-deleted: remove stale identity so re-login creates a clean row
        await tx.delete(authIdentities).where(eq(authIdentities.id, existingIdentities[0].id));
      }

      const existingUsers = await tx
        .select()
        .from(users)
        .where(and(eq(users.email, email), isNull(users.deletedAt)))
        .for('update')
        .limit(1);

      let userRow = existingUsers[0] ? await backfillIfActive(existingUsers[0]) : null;
      let insertedInThisTx = false;

      if (!userRow) {
        const [inserted] = await tx
          .insert(users)
          .values({
            email,
            displayName,
            avatarUrl,
            locale,
            role: 'user',
          })
          .onConflictDoNothing()
          .returning();
        if (inserted) {
          userRow = inserted;
          insertedInThisTx = true;
        } else {
          const refetched = await tx
            .select()
            .from(users)
            .where(and(eq(users.email, email), isNull(users.deletedAt)))
            .for('update')
            .limit(1);
          if (!refetched[0]) {
            throw new Error(`Unable to resolve user row for email ${email}`);
          }
          const updated = await backfillIfActive(refetched[0]);
          if (!updated) {
            throw new Error(`Unable to resolve active user row for email ${email}`);
          }
          userRow = updated;
        }
      }

      const [insertedIdentity] = await tx
        .insert(authIdentities)
        .values({
          userId: userRow.id,
          provider: 'google',
          providerSubject: sub,
        })
        .onConflictDoNothing()
        .returning({ id: authIdentities.id });

      if (!insertedIdentity) {
        const winnerRows = await tx
          .select()
          .from(authIdentities)
          .where(
            and(
              eq(authIdentities.provider, 'google'),
              eq(authIdentities.providerSubject, sub),
            ),
          )
          .limit(1);
        const winner = winnerRows[0];
        if (winner && winner.userId !== userRow.id) {
          const winningUsers = await tx
            .select()
            .from(users)
            .where(and(eq(users.id, winner.userId), isNull(users.deletedAt)))
            .for('update')
            .limit(1);
          if (!winningUsers[0]) {
            throw new Error(`Unable to resolve winning active user for Google identity ${sub}`);
          }
          if (insertedInThisTx) {
            await tx.delete(users).where(eq(users.id, userRow.id));
          }
          const updatedWinner = await backfillIfActive(winningUsers[0]);
          return mapUserRow(updatedWinner ?? winningUsers[0]);
        }
      }

      return mapUserRow(userRow);
    });
  }

  const m = authMem();
  const idKey = `google:${sub}`;
  const existingIdentity = m.identities.get(idKey);
  if (existingIdentity) {
    const existingUser = m.users.get(existingIdentity.userId);
    if (existingUser && !existingUser.deletedAt) {
      let mutated = false;
      if (!existingUser.displayName && displayName) {
        existingUser.displayName = displayName;
        mutated = true;
      }
      if (!existingUser.avatarUrl && avatarUrl) {
        existingUser.avatarUrl = avatarUrl;
        mutated = true;
      }
      if (mutated) existingUser.updatedAt = now;
      return existingUser;
    }
    m.identities.delete(idKey);
  }

  let user: StoredUser | undefined;
  for (const u of m.users.values()) {
    if (u.email === email && !u.deletedAt) {
      user = u;
      break;
    }
  }
  if (user) {
    let mutated = false;
    if (!user.displayName && displayName) {
      user.displayName = displayName;
      mutated = true;
    }
    if (!user.avatarUrl && avatarUrl) {
      user.avatarUrl = avatarUrl;
      mutated = true;
    }
    if (mutated) user.updatedAt = now;
  } else {
    user = {
      id: randomUUID(),
      email,
      displayName,
      avatarUrl,
      role: 'user',
      locale,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    m.users.set(user.id, user);
  }

  if (!m.identities.has(idKey)) {
    m.identities.set(idKey, {
      id: randomUUID(),
      userId: user.id,
      provider: 'google',
      providerSubject: sub,
      createdAt: now,
    });
  }
  return user;
}

export async function getUserById(userId: string): Promise<StoredUser | null> {
  const db = getDb();
  if (db) {
    const rows = await db
      .select()
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)))
      .limit(1);
    return rows[0] ? mapUserRow(rows[0]) : null;
  }
  const u = authMem().users.get(userId);
  return u && !u.deletedAt ? u : null;
}

export async function createAuthSession(
  userId: string,
): Promise<{ session: StoredAuthSession; rawToken: string }> {
  const rawToken = randomBytes(32).toString('hex');
  const tokenHash = sha256Hex(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_MAX_AGE_SECONDS * 1000);
  const db = getDb();

  if (db) {
    const [row] = await db
      .insert(authSessions)
      .values({
        userId,
        tokenHash,
        expiresAt,
        lastSeenAt: now,
      })
      .returning();
    return {
      rawToken,
      session: {
        id: row.id,
        userId: row.userId,
        tokenHash: row.tokenHash,
        expiresAt: row.expiresAt,
        revokedAt: row.revokedAt,
        lastSeenAt: row.lastSeenAt,
        createdAt: row.createdAt,
      },
    };
  }

  const session: StoredAuthSession = {
    id: randomUUID(),
    userId,
    tokenHash,
    expiresAt,
    revokedAt: null,
    lastSeenAt: now,
    createdAt: now,
  };
  authMem().sessions.set(tokenHash, session);
  return { rawToken, session };
}

export async function getUserBySessionToken(rawToken: string): Promise<StoredUser | null> {
  if (!rawToken) return null;
  const tokenHash = sha256Hex(rawToken);
  const now = new Date();
  const db = getDb();

  if (db) {
    const rows = await db
      .select()
      .from(authSessions)
      .where(
        and(
          eq(authSessions.tokenHash, tokenHash),
          isNull(authSessions.revokedAt),
          gt(authSessions.expiresAt, now),
        ),
      )
      .limit(1);
    const sess = rows[0];
    if (!sess) return null;
    const user = await getUserById(sess.userId);
    if (!user) return null;
    await db
      .update(authSessions)
      .set({ lastSeenAt: now })
      .where(eq(authSessions.id, sess.id));
    return user;
  }

  const sess = authMem().sessions.get(tokenHash);
  if (!sess || sess.revokedAt || sess.expiresAt <= now) return null;
  const user = await getUserById(sess.userId);
  if (!user) return null;
  sess.lastSeenAt = now;
  return user;
}

export async function revokeAuthSessionByToken(rawToken: string): Promise<void> {
  if (!rawToken) return;
  const tokenHash = sha256Hex(rawToken);
  const now = new Date();
  const db = getDb();

  if (db) {
    await db
      .update(authSessions)
      .set({ revokedAt: now })
      .where(and(eq(authSessions.tokenHash, tokenHash), isNull(authSessions.revokedAt)));
    return;
  }

  const sess = authMem().sessions.get(tokenHash);
  if (sess && !sess.revokedAt) {
    sess.revokedAt = now;
  }
}

export function extractSessionTokenFromRequest(req: Request): string | null {
  return extractCookieFromRequest(req, SESSION_COOKIE_NAME);
}

export async function getSessionTokenFromNextCookies(): Promise<string | null> {
  const jar = await cookies();
  return jar.get(SESSION_COOKIE_NAME)?.value ?? null;
}

export function sessionCookieHeader(rawToken: string): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${SESSION_COOKIE_NAME}=${rawToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SECONDS}${secure}`;
}

export function clearCookieHeader(cookieName: string): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${cookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}
