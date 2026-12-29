import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { authIdentities, authSessions, emailOtpChallenges, users } from '@/db/schema';
import { purgeCreditsForDeletedUser } from '@/lib/credits/ledger';
import { purgeReadingsByUser } from '@/lib/iching-store';
import { purgeProfilesByUser } from '@/lib/profiles-store';
import { deleteReportFollowupsByUserId } from '@/lib/report-followup-store';
import { purgeChartsByUser } from '@/lib/store';
import {
  confirmUserDataDeletion,
  findAllNonDeletedOrderIdsByUserOrEmail,
} from '@/lib/store-commercial';
import { authMem, getUserById } from './session';

export interface AccountDeletionSummary {
  ok: true;
  deletedOrders: number;
  deletedProfiles: number;
  deletedCharts: number;
  deletedReadings: number;
}

/**
 * Full account deletion supporting zero-order users as well as paid users (AC-11).
 * Revokes all sessions, removes identities & OTP challenges, redacts user PII with non-reversible random email,
 * soft-deletes profiles, purges charts/readings PII, and revokes/cancels orders.
 */
export async function deleteUserAccountCompletely(
  userId: string,
  opts?: { blockIfDebtOrDispute?: boolean },
): Promise<AccountDeletionSummary | { ok: false; reason: 'account_in_debt' } | null> {
  const user = await getUserById(userId);
  if (!user) return null;

  const now = new Date();
  const originalEmail = user.email?.trim().toLowerCase() ?? null;
  const redactedEmail = originalEmail
    ? `deleted-${randomUUID().replace(/-/g, '').slice(0, 16)}@redacted.local`
    : null;

  // When called from self-service deletion, atomically re-check debt/dispute inside credits lock FIRST
  // so no rows are mutated if a concurrent chargeback lands right after the pre-check.
  if (opts?.blockIfDebtOrDispute) {
    const creditPurge = await purgeCreditsForDeletedUser(userId, redactedEmail, {
      blockIfDebtOrDispute: true,
    });
    if (!creditPurge.purged) {
      return { ok: false, reason: 'account_in_debt' };
    }
  }

  // 1. Find and purge all non-deleted orders owned by user or exact normalized email
  const orderIds = await findAllNonDeletedOrderIdsByUserOrEmail(userId, originalEmail);
  for (const oid of orderIds) {
    await confirmUserDataDeletion(oid);
  }

  // 2. Purge profiles, charts, I Ching readings, report follow-ups, and credits (preserving signup_bonus_claims.email_hash!)
  const [deletedProfiles, deletedCharts, deletedReadings] = await Promise.all([
    purgeProfilesByUser(userId),
    purgeChartsByUser(userId),
    purgeReadingsByUser(userId),
    deleteReportFollowupsByUserId(userId),
    opts?.blockIfDebtOrDispute
      ? Promise.resolve({ purged: true as const })
      : purgeCreditsForDeletedUser(userId, redactedEmail),
  ]);

  // 3. Revoke sessions, delete auth identities & OTP challenges, redact & soft-delete user row
  const db = getDb();
  if (db) {
    await db.transaction(async (tx) => {
      await tx
        .update(authSessions)
        .set({ revokedAt: now })
        .where(and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt)));
      await tx.delete(authIdentities).where(eq(authIdentities.userId, userId));
      if (originalEmail) {
        await tx.delete(emailOtpChallenges).where(eq(emailOtpChallenges.email, originalEmail));
      }
      await tx
        .update(users)
        .set({
          email: redactedEmail,
          displayName: null,
          avatarUrl: null,
          deletedAt: now,
          updatedAt: now,
        })
        .where(eq(users.id, userId));
    });
  } else {
    const m = authMem();
    for (const s of m.sessions.values()) {
      if (s.userId === userId && !s.revokedAt) s.revokedAt = now;
    }
    for (const [k, ident] of m.identities.entries()) {
      if (ident.userId === userId) m.identities.delete(k);
    }
    if (originalEmail) {
      m.otpChallenges = m.otpChallenges.filter((c) => c.email !== originalEmail);
    }
    const u = m.users.get(userId);
    if (u) {
      u.email = redactedEmail;
      u.displayName = null;
      u.avatarUrl = null;
      u.deletedAt = now;
      u.updatedAt = now;
    }
  }

  return {
    ok: true,
    deletedOrders: orderIds.length,
    deletedProfiles,
    deletedCharts,
    deletedReadings,
  };
}
