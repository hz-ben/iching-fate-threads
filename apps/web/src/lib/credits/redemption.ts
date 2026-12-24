import { randomBytes, randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { redemptionBatches, redemptionClaims, redemptionCodes } from '@/db/schema';
import {
  creditsMem,
  ensurePgAccountLocked,
  grantCredits,
  grantCreditsMemUnlocked,
  withUserCreditLock,
  type DbLike,
  type RedemptionBatchMem,
  type RedemptionCodeMem,
} from './ledger';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function normalizeRedemptionCode(raw: string): string {
  return raw.trim().replace(/\s+/g, '').toUpperCase();
}

function generateSingleUseCode(): string {
  const bytes = randomBytes(8);
  let chars = '';
  for (let i = 0; i < 8; i += 1) {
    chars += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `IC-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

async function withCodeLock<T>(codeNorm: string, fn: () => Promise<T>): Promise<T> {
  const locks = creditsMem().codeLocks;
  const prev = locks.get(codeNorm) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => next);
  locks.set(codeNorm, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(codeNorm) === chained) locks.delete(codeNorm);
  }
}

export async function createRedemptionBatch(params: {
  name: string;
  codeMode: 'single_use' | 'multi_use';
  creditsAmount: number;
  count?: number;
  customCode?: string;
  expiresInDays?: number | null;
  maxClaimsPerUser?: number;
  maxRedemptionsPerCode?: number;
  validFrom?: Date | null;
  validUntil?: Date | null;
  createdBy?: string | null;
}): Promise<{ batch: RedemptionBatchMem; codes: string[] }> {
  const creditsAmount = Math.floor(params.creditsAmount);
  if (creditsAmount <= 0) {
    throw new Error('creditsAmount must be positive.');
  }
  const now = new Date();
  const maxClaimsPerUser = Math.max(1, Math.floor(params.maxClaimsPerUser ?? 1));
  const codeCount =
    params.codeMode === 'multi_use' ? 1 : Math.min(500, Math.max(1, Math.floor(params.count ?? 1)));
  const maxRedemptions =
    params.codeMode === 'single_use'
      ? 1
      : Math.max(1, Math.floor(params.maxRedemptionsPerCode ?? 100));

  const rawCodes: string[] = [];
  const usedSet = new Set<string>();
  if (params.codeMode === 'multi_use') {
    if (!params.customCode?.trim()) {
      throw new Error('customCode is required for multi_use batches.');
    }
    const norm = normalizeRedemptionCode(params.customCode);
    if (norm.length < 4 || norm.length > 48) {
      throw new Error('customCode must be between 4 and 48 characters.');
    }
    rawCodes.push(norm);
  } else {
    while (rawCodes.length < codeCount) {
      const candidate = generateSingleUseCode();
      if (!usedSet.has(candidate)) {
        usedSet.add(candidate);
        rawCodes.push(candidate);
      }
    }
  }

  const db = getDb();
  if (db) {
    return db.transaction(async (tx) => {
      const [batchRow] = await tx
        .insert(redemptionBatches)
        .values({
          name: params.name.trim(),
          codeMode: params.codeMode,
          creditsAmount,
          expiresInDays: params.expiresInDays ?? null,
          maxClaimsPerUser,
          validFrom: params.validFrom ?? null,
          validUntil: params.validUntil ?? null,
          status: 'active',
          createdBy: params.createdBy ?? null,
        })
        .returning();

      const insertedCodes: string[] = [];
      for (const codeNorm of rawCodes) {
        await tx.insert(redemptionCodes).values({
          batchId: batchRow.id,
          codeNormalized: codeNorm,
          maxRedemptions,
          redeemedCount: 0,
          status: 'active',
        });
        insertedCodes.push(codeNorm);
      }

      return {
        batch: {
          id: batchRow.id,
          name: batchRow.name,
          codeMode: batchRow.codeMode as 'single_use' | 'multi_use',
          creditsAmount: batchRow.creditsAmount,
          expiresInDays: batchRow.expiresInDays,
          maxClaimsPerUser: batchRow.maxClaimsPerUser,
          validFrom: batchRow.validFrom,
          validUntil: batchRow.validUntil,
          status: batchRow.status as 'active' | 'paused' | 'revoked',
          createdBy: batchRow.createdBy,
          createdAt: batchRow.createdAt,
        },
        codes: insertedCodes,
      };
    });
  }

  const m = creditsMem();
  for (const codeNorm of rawCodes) {
    if (m.codes.has(codeNorm)) {
      throw new Error(`Redemption code ${codeNorm} already exists.`);
    }
  }
  const batch: RedemptionBatchMem = {
    id: randomUUID(),
    name: params.name.trim(),
    codeMode: params.codeMode,
    creditsAmount,
    expiresInDays: params.expiresInDays ?? null,
    maxClaimsPerUser,
    validFrom: params.validFrom ?? null,
    validUntil: params.validUntil ?? null,
    status: 'active',
    createdBy: params.createdBy ?? null,
    createdAt: now,
  };
  m.batches.set(batch.id, batch);

  for (const codeNorm of rawCodes) {
    const codeRow: RedemptionCodeMem = {
      id: randomUUID(),
      batchId: batch.id,
      codeNormalized: codeNorm,
      maxRedemptions,
      redeemedCount: 0,
      status: 'active',
      createdAt: now,
    };
    m.codes.set(codeNorm, codeRow);
  }
  return { batch, codes: rawCodes };
}

export async function listRedemptionBatches() {
  const db = getDb();
  if (db) {
    const rows = await db
      .select()
      .from(redemptionBatches)
      .orderBy(desc(redemptionBatches.createdAt))
      .limit(100);
    const out = [];
    for (const b of rows) {
      const codeStats = await db
        .select({
          totalCodes: sql<number>`count(*)`,
          totalRedeemed: sql<number>`coalesce(sum(${redemptionCodes.redeemedCount}), 0)`,
        })
        .from(redemptionCodes)
        .where(eq(redemptionCodes.batchId, b.id));
      out.push({
        ...b,
        totalCodes: Number(codeStats[0]?.totalCodes ?? 0),
        totalRedeemed: Number(codeStats[0]?.totalRedeemed ?? 0),
      });
    }
    return out;
  }

  const m = creditsMem();
  return [...m.batches.values()]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((b) => {
      const bCodes = [...m.codes.values()].filter((c) => c.batchId === b.id);
      return {
        ...b,
        totalCodes: bCodes.length,
        totalRedeemed: bCodes.reduce((sum, c) => sum + c.redeemedCount, 0),
      };
    });
}

export async function updateRedemptionBatchStatus(
  batchId: string,
  status: 'active' | 'paused' | 'revoked',
): Promise<boolean> {
  const db = getDb();
  if (db) {
    const rows = await db
      .update(redemptionBatches)
      .set({ status })
      .where(eq(redemptionBatches.id, batchId))
      .returning({ id: redemptionBatches.id });
    if (!rows[0]) return false;
    if (status === 'revoked') {
      await db
        .update(redemptionCodes)
        .set({ status: 'revoked' })
        .where(and(eq(redemptionCodes.batchId, batchId), eq(redemptionCodes.status, 'active')));
    }
    return true;
  }

  const m = creditsMem();
  const batch = m.batches.get(batchId);
  if (!batch) return false;
  batch.status = status;
  if (status === 'revoked') {
    for (const c of m.codes.values()) {
      if (c.batchId === batchId && c.status === 'active') c.status = 'revoked';
    }
  }
  return true;
}

export type RedeemCodeResult =
  | { ok: true; creditsGranted: number; expiresAt: string | null; code: string; batchName: string }
  | {
      ok: false;
      reason:
        | 'invalid_code'
        | 'code_exhausted'
        | 'code_revoked'
        | 'batch_inactive'
        | 'outside_window'
        | 'already_claimed_code'
        | 'batch_limit_reached';
      status: number;
    };

export async function redeemCodeForUser(params: {
  userId: string;
  rawCode: string;
  now?: Date;
}): Promise<RedeemCodeResult> {
  const codeNorm = normalizeRedemptionCode(params.rawCode);
  if (!codeNorm || codeNorm.length < 3) {
    return { ok: false, reason: 'invalid_code', status: 404 };
  }
  const now = params.now ?? new Date();
  const db = getDb();

  if (db) {
    return db.transaction(async (txRaw) => {
      const tx = txRaw as unknown as typeof db;
      // Lock user account FIRST so concurrent redemptions of distinct codes in the same batch serialize on maxClaimsPerUser
      await ensurePgAccountLocked(tx as unknown as NonNullable<DbLike>, params.userId);
      const codeRows = await tx
        .select()
        .from(redemptionCodes)
        .where(eq(redemptionCodes.codeNormalized, codeNorm))
        .for('update');
      const codeRow = codeRows[0];
      if (!codeRow) return { ok: false as const, reason: 'invalid_code' as const, status: 404 };
      if (codeRow.status === 'revoked') return { ok: false as const, reason: 'code_revoked' as const, status: 409 };
      if (codeRow.status === 'exhausted' || codeRow.redeemedCount >= codeRow.maxRedemptions) {
        return { ok: false as const, reason: 'code_exhausted' as const, status: 409 };
      }

      const batchRows = await tx
        .select()
        .from(redemptionBatches)
        .where(eq(redemptionBatches.id, codeRow.batchId))
        .limit(1);
      const batch = batchRows[0];
      if (!batch || batch.status !== 'active') {
        return { ok: false as const, reason: 'batch_inactive' as const, status: 409 };
      }
      if ((batch.validFrom && now < batch.validFrom) || (batch.validUntil && now > batch.validUntil)) {
        return { ok: false as const, reason: 'outside_window' as const, status: 409 };
      }

      const existingCodeClaim = await tx
        .select({ id: redemptionClaims.id })
        .from(redemptionClaims)
        .where(and(eq(redemptionClaims.codeId, codeRow.id), eq(redemptionClaims.userId, params.userId)))
        .limit(1);
      if (existingCodeClaim[0]) {
        return { ok: false as const, reason: 'already_claimed_code' as const, status: 409 };
      }

      const batchClaimsCount = await tx
        .select({ count: sql<number>`count(*)` })
        .from(redemptionClaims)
        .where(and(eq(redemptionClaims.batchId, batch.id), eq(redemptionClaims.userId, params.userId)));
      if (Number(batchClaimsCount[0]?.count ?? 0) >= batch.maxClaimsPerUser) {
        return { ok: false as const, reason: 'batch_limit_reached' as const, status: 409 };
      }

      const nextCount = codeRow.redeemedCount + 1;
      await tx
        .update(redemptionCodes)
        .set({
          redeemedCount: nextCount,
          status: nextCount >= codeRow.maxRedemptions ? 'exhausted' : 'active',
        })
        .where(eq(redemptionCodes.id, codeRow.id));

      const [claimRow] = await tx
        .insert(redemptionClaims)
        .values({
          codeId: codeRow.id,
          batchId: batch.id,
          userId: params.userId,
          creditsGranted: batch.creditsAmount,
        })
        .returning();

      const expiresAt = batch.expiresInDays
        ? new Date(now.getTime() + batch.expiresInDays * 86_400_000)
        : null;

      await grantCredits({
        userId: params.userId,
        bucket: 'bonus',
        amount: batch.creditsAmount,
        sourceType: 'redemption_code',
        sourceId: claimRow.id,
        idempotencyKey: `redeem:${claimRow.id}`,
        entryType: 'redemption_code',
        expiresAt,
        refType: 'redemption_claim',
        refId: claimRow.id,
        metadata: { code: codeNorm, batchId: batch.id, batchName: batch.name },
        tx: tx as unknown as ReturnType<typeof getDb>,
      });

      return {
        ok: true as const,
        creditsGranted: batch.creditsAmount,
        expiresAt: expiresAt ? expiresAt.toISOString() : null,
        code: codeNorm,
        batchName: batch.name,
      };
    });
  }

  return withUserCreditLock(params.userId, async () =>
    withCodeLock(codeNorm, async () => {
      const m = creditsMem();
      const codeRow = m.codes.get(codeNorm);
      if (!codeRow) return { ok: false as const, reason: 'invalid_code' as const, status: 404 };
      if (codeRow.status === 'revoked') return { ok: false as const, reason: 'code_revoked' as const, status: 409 };
      if (codeRow.status === 'exhausted' || codeRow.redeemedCount >= codeRow.maxRedemptions) {
        return { ok: false as const, reason: 'code_exhausted' as const, status: 409 };
      }

      const batch = m.batches.get(codeRow.batchId);
      if (!batch || batch.status !== 'active') {
        return { ok: false as const, reason: 'batch_inactive' as const, status: 409 };
      }
      if ((batch.validFrom && now < batch.validFrom) || (batch.validUntil && now > batch.validUntil)) {
        return { ok: false as const, reason: 'outside_window' as const, status: 409 };
      }

      if (m.claims.some((c) => c.codeId === codeRow.id && c.userId === params.userId)) {
        return { ok: false as const, reason: 'already_claimed_code' as const, status: 409 };
      }

      const batchCount = m.claims.filter((c) => c.batchId === batch.id && c.userId === params.userId).length;
      if (batchCount >= batch.maxClaimsPerUser) {
        return { ok: false as const, reason: 'batch_limit_reached' as const, status: 409 };
      }

      codeRow.redeemedCount += 1;
      if (codeRow.redeemedCount >= codeRow.maxRedemptions) {
        codeRow.status = 'exhausted';
      }

      const claim: typeof m.claims[number] = {
        id: randomUUID(),
        codeId: codeRow.id,
        batchId: batch.id,
        userId: params.userId,
        creditsGranted: batch.creditsAmount,
        createdAt: now,
      };
      m.claims.push(claim);

      const expiresAt = batch.expiresInDays
        ? new Date(now.getTime() + batch.expiresInDays * 86_400_000)
        : null;

      grantCreditsMemUnlocked({
        userId: params.userId,
        bucket: 'bonus',
        amount: batch.creditsAmount,
        sourceType: 'redemption_code',
        sourceId: claim.id,
        idempotencyKey: `redeem:${claim.id}`,
        entryType: 'redemption_code',
        expiresAt,
        refType: 'redemption_claim',
        refId: claim.id,
        metadata: { code: codeNorm, batchId: batch.id, batchName: batch.name },
      });

      return {
        ok: true as const,
        creditsGranted: batch.creditsAmount,
        expiresAt: expiresAt ? expiresAt.toISOString() : null,
        code: codeNorm,
        batchName: batch.name,
      };
    }),
  );
}
