import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gt, isNotNull, isNull, lte, or } from 'drizzle-orm';
import { getDb } from '@/db/client';
import {
  creditAccounts,
  creditLedgerEntries,
  creditLots,
  signupBonusClaims,
  topupOrders,
} from '@/db/schema';
import { normalizeEmail } from '@/lib/auth/session';
import { sha256Hex } from '@/lib/store';
import { getSignupBonusConfig } from './packs';

export type CreditBucket = 'paid' | 'bonus';
export type CreditLotSourceType =
  | 'topup_paid'
  | 'topup_bonus'
  | 'signup_bonus'
  | 'redemption_code'
  | 'order_refund'
  | 'dispute_release'
  | 'ops_adjustment';

export type CreditLedgerEntryType =
  | 'topup_paid'
  | 'topup_bonus'
  | 'signup_bonus'
  | 'redemption_code'
  | 'purchase_spend'
  | 'order_failure_refund'
  | 'topup_refund_clawback'
  | 'chargeback_clawback'
  | 'dispute_release'
  | 'bonus_expired'
  | 'ops_adjustment'
  | 'account_deleted';

export interface CreditLotAllocation {
  lotId: string;
  bucket: CreditBucket;
  amount: number;
  originalExpiresAt: string | null;
}

export interface StoredCreditAccount {
  userId: string;
  paidBalance: number;
  bonusBalance: number;
  lifetimePurchased: number;
  lifetimeBonus: number;
  lifetimeSpent: number;
  updatedAt: Date;
}

export interface StoredCreditLot {
  id: string;
  userId: string;
  bucket: CreditBucket;
  sourceType: CreditLotSourceType;
  sourceId: string;
  initialCredits: number;
  remainingCredits: number;
  expiresAt: Date | null;
  expiredAt: Date | null;
  createdAt: Date;
}

export interface StoredCreditLedgerEntry {
  id: string;
  userId: string;
  idempotencyKey: string;
  entryType: CreditLedgerEntryType;
  deltaPaid: number;
  deltaBonus: number;
  paidBalanceAfter: number;
  bonusBalanceAfter: number;
  refType: string;
  refId: string;
  lotAllocations: CreditLotAllocation[] | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

export interface CreditBalanceSummary {
  paidBalance: number;
  bonusBalance: number;
  availableCredits: number;
  inDebt: boolean;
  expiringSoonCredits: number;
  nextExpiryAt: string | null;
  recentLedger: Array<{
    id: string;
    entryType: CreditLedgerEntryType;
    deltaPaid: number;
    deltaBonus: number;
    deltaTotal: number;
    refType: string;
    refId: string;
    metadata: Record<string, unknown>;
    createdAt: string;
  }>;
}

export interface RedemptionBatchMem {
  id: string;
  name: string;
  codeMode: 'single_use' | 'multi_use';
  creditsAmount: number;
  expiresInDays: number | null;
  maxClaimsPerUser: number;
  validFrom: Date | null;
  validUntil: Date | null;
  status: 'active' | 'paused' | 'revoked';
  createdBy: string | null;
  createdAt: Date;
}

export interface RedemptionCodeMem {
  id: string;
  batchId: string;
  codeNormalized: string;
  maxRedemptions: number;
  redeemedCount: number;
  status: 'active' | 'exhausted' | 'revoked';
  createdAt: Date;
}

export interface RedemptionClaimMem {
  id: string;
  codeId: string;
  batchId: string;
  userId: string;
  creditsGranted: number;
  createdAt: Date;
}

export interface TopupOrderMem {
  id: string;
  userId: string;
  email: string;
  kind: 'pack' | 'direct_shortfall';
  packCode: string | null;
  paymentProvider: 'paddle' | 'creem' | 'stripe' | 'demo';
  providerCheckoutId: string | null;
  providerPaymentId: string | null;
  amountCents: number;
  refundedCents: number;
  currency: string;
  baseCredits: number;
  bonusCredits: number;
  bonusExpiresInDays: number | null;
  paymentStatus:
    | 'unpaid'
    | 'paid'
    | 'refund_requested'
    | 'partially_refunded'
    | 'fully_refunded'
    | 'disputed_open'
    | 'disputed_won'
    | 'disputed_lost';
  creditStatus: 'pending' | 'credited' | 'dispute_held' | 'partial_clawed_back' | 'clawed_back';
  targetOrderId: string | null;
  fulfilledOrderId: string | null;
  allowExistingBalance: boolean;
  autoPurchaseError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreditsMemDb {
  accounts: Map<string, StoredCreditAccount>;
  lots: Map<string, StoredCreditLot>;
  ledger: Map<string, StoredCreditLedgerEntry>; // keyed by idempotencyKey
  signupClaims: Map<string, { emailHash: string; userId: string | null; creditsGranted: number; createdAt: Date }>;
  batches: Map<string, RedemptionBatchMem>;
  codes: Map<string, RedemptionCodeMem>; // keyed by codeNormalized
  claims: RedemptionClaimMem[];
  topups: Map<string, TopupOrderMem>;
  userLocks: Map<string, Promise<void>>;
  codeLocks: Map<string, Promise<void>>;
}

const g = globalThis as unknown as { __ichingCreditsMemDb?: CreditsMemDb };

export function creditsMem(): CreditsMemDb {
  if (!g.__ichingCreditsMemDb) {
    g.__ichingCreditsMemDb = {
      accounts: new Map(),
      lots: new Map(),
      ledger: new Map(),
      signupClaims: new Map(),
      batches: new Map(),
      codes: new Map(),
      claims: [],
      topups: new Map(),
      userLocks: new Map(),
      codeLocks: new Map(),
    };
  }
  return g.__ichingCreditsMemDb;
}

export function __resetCreditsMemoryForTests(): void {
  g.__ichingCreditsMemDb = {
    accounts: new Map(),
    lots: new Map(),
    ledger: new Map(),
    signupClaims: new Map(),
    batches: new Map(),
    codes: new Map(),
    claims: [],
    topups: new Map(),
    userLocks: new Map(),
    codeLocks: new Map(),
  };
}

export function __getCreditsMemorySnapshotForTests() {
  const m = creditsMem();
  return {
    accounts: [...m.accounts.values()],
    lots: [...m.lots.values()],
    ledger: [...m.ledger.values()],
    signupClaims: [...m.signupClaims.values()],
    batches: [...m.batches.values()],
    codes: [...m.codes.values()],
    claims: [...m.claims],
    topups: [...m.topups.values()],
  };
}

export async function withUserCreditLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const locks = creditsMem().userLocks;
  const prev = locks.get(userId) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => next);
  locks.set(userId, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(userId) === chained) locks.delete(userId);
  }
}

export function hashEmailForSignupBonus(rawEmail: string): string {
  const configured = process.env.AUTH_OTP_PEPPER?.trim();
  if (!configured && process.env.NODE_ENV === 'production') {
    throw new Error('AUTH_OTP_PEPPER is required in production.');
  }
  const pepper = configured || 'iching-dev-otp-pepper';
  return sha256Hex(`signup_bonus:${pepper}:${normalizeEmail(rawEmail)}`);
}

function getOrInitMemAccount(userId: string): StoredCreditAccount {
  const m = creditsMem();
  let acc = m.accounts.get(userId);
  if (!acc) {
    acc = {
      userId,
      paidBalance: 0,
      bonusBalance: 0,
      lifetimePurchased: 0,
      lifetimeBonus: 0,
      lifetimeSpent: 0,
      updatedAt: new Date(),
    };
    m.accounts.set(userId, acc);
  }
  return acc;
}

function mapLedgerRow(row: typeof creditLedgerEntries.$inferSelect): StoredCreditLedgerEntry {
  return {
    id: row.id,
    userId: row.userId,
    idempotencyKey: row.idempotencyKey,
    entryType: row.entryType as CreditLedgerEntryType,
    deltaPaid: row.deltaPaid,
    deltaBonus: row.deltaBonus,
    paidBalanceAfter: row.paidBalanceAfter,
    bonusBalanceAfter: row.bonusBalanceAfter,
    refType: row.refType,
    refId: row.refId,
    lotAllocations: (row.lotAllocations ?? null) as CreditLotAllocation[] | null,
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
    createdAt: row.createdAt,
  };
}

function mapLotRow(row: typeof creditLots.$inferSelect): StoredCreditLot {
  return {
    id: row.id,
    userId: row.userId,
    bucket: row.bucket as CreditBucket,
    sourceType: row.sourceType as CreditLotSourceType,
    sourceId: row.sourceId,
    initialCredits: row.initialCredits,
    remainingCredits: row.remainingCredits,
    expiresAt: row.expiresAt,
    expiredAt: row.expiredAt,
    createdAt: row.createdAt,
  };
}

export type DbLike = ReturnType<typeof getDb>;

export async function ensurePgAccountLocked(tx: NonNullable<DbLike>, userId: string) {
  await tx.insert(creditAccounts).values({ userId }).onConflictDoNothing();
  const rows = await tx
    .select()
    .from(creditAccounts)
    .where(eq(creditAccounts.userId, userId))
    .for('update');
  return rows[0]!;
}

/**
 * Checks whether a user has negative chargeback debt or an open payment dispute.
 */
export async function hasActiveDebtOrOpenDispute(
  userId: string,
  tx?: DbLike,
): Promise<boolean> {
  const db = tx ?? getDb();
  if (db) {
    const [accRows, disputeRows] = await Promise.all([
      db.select({ paidBalance: creditAccounts.paidBalance }).from(creditAccounts).where(eq(creditAccounts.userId, userId)).limit(1),
      db
        .select({ id: topupOrders.id })
        .from(topupOrders)
        .where(and(eq(topupOrders.userId, userId), eq(topupOrders.paymentStatus, 'disputed_open')))
        .limit(1),
    ]);
    return (accRows[0]?.paidBalance ?? 0) < 0 || disputeRows.length > 0;
  }
  const m = creditsMem();
  if ((m.accounts.get(userId)?.paidBalance ?? 0) < 0) return true;
  for (const t of m.topups.values()) {
    if (t.userId === userId && t.paymentStatus === 'disputed_open') return true;
  }
  return false;
}

/**
 * Computes live balance strictly excluding expired bonus lots even before Sweeper runs.
 */
export async function getCreditBalanceSummary(
  userId: string,
  now = new Date(),
  ledgerLimit = 20,
): Promise<CreditBalanceSummary> {
  const soonThreshold = new Date(now.getTime() + 14 * 86_400_000);
  const db = getDb();

  let paidBalance = 0;
  let bonusBalance = 0;
  let expiringSoonCredits = 0;
  let nextExpiry: Date | null = null;
  let recentLedgerRows: StoredCreditLedgerEntry[] = [];

  if (db) {
    const [accRows, activeBonusLots, ledgerRows] = await Promise.all([
      db.select().from(creditAccounts).where(eq(creditAccounts.userId, userId)).limit(1),
      db
        .select()
        .from(creditLots)
        .where(
          and(
            eq(creditLots.userId, userId),
            eq(creditLots.bucket, 'bonus'),
            gt(creditLots.remainingCredits, 0),
            or(isNull(creditLots.expiresAt), gt(creditLots.expiresAt, now)),
          ),
        ),
      db
        .select()
        .from(creditLedgerEntries)
        .where(eq(creditLedgerEntries.userId, userId))
        .orderBy(desc(creditLedgerEntries.createdAt))
        .limit(ledgerLimit),
    ]);

    paidBalance = accRows[0]?.paidBalance ?? 0;
    for (const lot of activeBonusLots) {
      bonusBalance += lot.remainingCredits;
      if (lot.expiresAt) {
        if (!nextExpiry || lot.expiresAt < nextExpiry) nextExpiry = lot.expiresAt;
        if (lot.expiresAt <= soonThreshold) expiringSoonCredits += lot.remainingCredits;
      }
    }
    recentLedgerRows = ledgerRows.map(mapLedgerRow);
  } else {
    const m = creditsMem();
    paidBalance = m.accounts.get(userId)?.paidBalance ?? 0;
    for (const lot of m.lots.values()) {
      if (lot.userId !== userId || lot.bucket !== 'bonus' || lot.remainingCredits <= 0) continue;
      if (lot.expiresAt && lot.expiresAt <= now) continue;
      bonusBalance += lot.remainingCredits;
      if (lot.expiresAt) {
        if (!nextExpiry || lot.expiresAt < nextExpiry) nextExpiry = lot.expiresAt;
        if (lot.expiresAt <= soonThreshold) expiringSoonCredits += lot.remainingCredits;
      }
    }
    recentLedgerRows = [...m.ledger.values()]
      .filter((e) => e.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, ledgerLimit);
  }

  const inDebt = paidBalance < 0;
  const availableCredits = inDebt ? 0 : Math.max(0, paidBalance + bonusBalance);

  return {
    paidBalance,
    bonusBalance,
    availableCredits,
    inDebt,
    expiringSoonCredits,
    nextExpiryAt: nextExpiry ? nextExpiry.toISOString() : null,
    recentLedger: recentLedgerRows.map((e) => ({
      id: e.id,
      entryType: e.entryType,
      deltaPaid: e.deltaPaid,
      deltaBonus: e.deltaBonus,
      deltaTotal: e.deltaPaid + e.deltaBonus,
      refType: e.refType,
      refId: e.refId,
      metadata: e.metadata,
      createdAt: e.createdAt.toISOString(),
    })),
  };
}

interface GrantCreditsParams {
  userId: string;
  bucket: CreditBucket;
  amount: number;
  sourceType: CreditLotSourceType;
  sourceId: string;
  idempotencyKey: string;
  entryType: CreditLedgerEntryType;
  expiresAt?: Date | null;
  refType?: string;
  refId?: string;
  metadata?: Record<string, unknown>;
  tx?: DbLike;
}

/**
 * Memory-only unlocked grant helper for callers that already hold `withUserCreditLock(userId)`.
 */
export function grantCreditsMemUnlocked(
  params: GrantCreditsParams,
): { idempotent: boolean; entry: StoredCreditLedgerEntry; lot?: StoredCreditLot } {
  const amount = Math.floor(params.amount);
  const expiresAt = params.bucket === 'paid' ? null : (params.expiresAt ?? null);
  const now = new Date();
  const refType = params.refType ?? params.sourceType;
  const refId = params.refId ?? params.sourceId;

  const m = creditsMem();
  const existing = m.ledger.get(params.idempotencyKey);
  if (existing) return { idempotent: true, entry: existing };

  const acc = getOrInitMemAccount(params.userId);
  // Maintain invariant: SUM(paid lots.remainingCredits) === max(0, acc.paidBalance)
  const debtOffset =
    params.bucket === 'paid' && acc.paidBalance < 0 ? Math.min(amount, -acc.paidBalance) : 0;
  const lotRemaining = amount - debtOffset;

  let lot: StoredCreditLot | undefined;
  if (lotRemaining > 0) {
    lot = {
      id: randomUUID(),
      userId: params.userId,
      bucket: params.bucket,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      initialCredits: amount,
      remainingCredits: lotRemaining,
      expiresAt,
      expiredAt: null,
      createdAt: now,
    };
    m.lots.set(lot.id, lot);
  }

  const deltaPaid = params.bucket === 'paid' ? amount : 0;
  const deltaBonus = params.bucket === 'bonus' ? amount : 0;
  acc.paidBalance += deltaPaid;
  acc.bonusBalance += deltaBonus;
  if (params.sourceType === 'topup_paid') acc.lifetimePurchased += amount;
  if (params.bucket === 'bonus' && params.sourceType !== 'order_refund' && params.entryType !== 'dispute_release') {
    acc.lifetimeBonus += amount;
  }
  acc.updatedAt = now;

  const entry: StoredCreditLedgerEntry = {
    id: randomUUID(),
    userId: params.userId,
    idempotencyKey: params.idempotencyKey,
    entryType: params.entryType,
    deltaPaid,
    deltaBonus,
    paidBalanceAfter: acc.paidBalance,
    bonusBalanceAfter: acc.bonusBalance,
    refType,
    refId,
    lotAllocations: lot
      ? [
          {
            lotId: lot.id,
            bucket: params.bucket,
            amount: lotRemaining,
            originalExpiresAt: expiresAt ? expiresAt.toISOString() : null,
          },
        ]
      : [],
    metadata: {
      ...(params.metadata ?? {}),
      ...(debtOffset > 0 ? { debtOffset } : {}),
    },
    createdAt: now,
  };
  m.ledger.set(entry.idempotencyKey, entry);
  return { idempotent: false, entry, lot };
}

export async function grantCredits(
  params: GrantCreditsParams,
): Promise<{ idempotent: boolean; entry: StoredCreditLedgerEntry; lot?: StoredCreditLot }> {
  const amount = Math.floor(params.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('grantCredits amount must be a positive integer.');
  }
  const expiresAt = params.bucket === 'paid' ? null : (params.expiresAt ?? null);
  const now = new Date();
  const db = params.tx ?? getDb();
  const refType = params.refType ?? params.sourceType;
  const refId = params.refId ?? params.sourceId;

  if (db) {
    const run = async (tx: NonNullable<DbLike>) => {
      // Lock account FIRST to eliminate TOCTOU race on idempotency_key under READ COMMITTED
      const acc = await ensurePgAccountLocked(tx, params.userId);
      const existing = await tx
        .select()
        .from(creditLedgerEntries)
        .where(eq(creditLedgerEntries.idempotencyKey, params.idempotencyKey))
        .limit(1);
      if (existing[0]) {
        return { idempotent: true, entry: mapLedgerRow(existing[0]) };
      }

      // Maintain invariant: SUM(paid lots.remainingCredits) === max(0, acc.paidBalance)
      const debtOffset =
        params.bucket === 'paid' && acc.paidBalance < 0 ? Math.min(amount, -acc.paidBalance) : 0;
      const lotRemaining = amount - debtOffset;

      let lotRow: typeof creditLots.$inferSelect | undefined;
      if (lotRemaining > 0) {
        const [insertedLot] = await tx
          .insert(creditLots)
          .values({
            userId: params.userId,
            bucket: params.bucket,
            sourceType: params.sourceType,
            sourceId: params.sourceId,
            initialCredits: amount,
            remainingCredits: lotRemaining,
            expiresAt,
          })
          .returning();
        lotRow = insertedLot;
      }

      const deltaPaid = params.bucket === 'paid' ? amount : 0;
      const deltaBonus = params.bucket === 'bonus' ? amount : 0;
      const nextPaid = acc.paidBalance + deltaPaid;
      const nextBonus = acc.bonusBalance + deltaBonus;

      await tx
        .update(creditAccounts)
        .set({
          paidBalance: nextPaid,
          bonusBalance: nextBonus,
          lifetimePurchased:
            acc.lifetimePurchased + (params.sourceType === 'topup_paid' ? amount : 0),
          lifetimeBonus:
            acc.lifetimeBonus +
            (params.bucket === 'bonus' && params.sourceType !== 'order_refund' && params.entryType !== 'dispute_release'
              ? amount
              : 0),
          updatedAt: now,
        })
        .where(eq(creditAccounts.userId, params.userId));

      const [entryRow] = await tx
        .insert(creditLedgerEntries)
        .values({
          userId: params.userId,
          idempotencyKey: params.idempotencyKey,
          entryType: params.entryType,
          deltaPaid,
          deltaBonus,
          paidBalanceAfter: nextPaid,
          bonusBalanceAfter: nextBonus,
          refType,
          refId,
          lotAllocations: lotRow
            ? [
                {
                  lotId: lotRow.id,
                  bucket: params.bucket,
                  amount: lotRemaining,
                  originalExpiresAt: expiresAt ? expiresAt.toISOString() : null,
                },
              ]
            : [],
          metadata: {
            ...(params.metadata ?? {}),
            ...(debtOffset > 0 ? { debtOffset } : {}),
          },
        })
        .returning();

      return { idempotent: false, entry: mapLedgerRow(entryRow), lot: lotRow ? mapLotRow(lotRow) : undefined };
    };

    if (params.tx) return run(params.tx);
    return db.transaction(async (tx) => run(tx as unknown as NonNullable<DbLike>));
  }

  return withUserCreditLock(params.userId, async () => grantCreditsMemUnlocked(params));
}

function sortLotsFEFO(lots: StoredCreditLot[]): StoredCreditLot[] {
  return [...lots].sort((a, b) => {
    const rank = (lot: StoredCreditLot) => {
      if (lot.bucket === 'bonus' && lot.expiresAt) return 0;
      if (lot.bucket === 'bonus') return 1;
      return 2;
    };
    const rDiff = rank(a) - rank(b);
    if (rDiff !== 0) return rDiff;
    if (a.expiresAt && b.expiresAt) {
      const eDiff = a.expiresAt.getTime() - b.expiresAt.getTime();
      if (eDiff !== 0) return eDiff;
    }
    return a.createdAt.getTime() - b.createdAt.getTime();
  });
}

function computeSpendPlan(
  eligibleLots: StoredCreditLot[],
  amount: number,
  maxPaidSpend: number,
): { ok: true; allocations: Array<{ lot: StoredCreditLot; take: number }>; paidUsed: number; bonusUsed: number } | { ok: false; availableCredits: number } {
  const cappedPaidMax = Math.max(0, maxPaidSpend);
  let remainingPaidBudget = cappedPaidMax;
  let bonusSum = 0;
  let paidSum = 0;

  for (const lot of eligibleLots) {
    if (lot.bucket === 'bonus') {
      bonusSum += lot.remainingCredits;
    } else {
      const usable = Math.min(lot.remainingCredits, remainingPaidBudget);
      paidSum += usable;
      remainingPaidBudget -= usable;
    }
  }
  const availableCredits = bonusSum + paidSum;
  if (availableCredits < amount) {
    return { ok: false, availableCredits };
  }

  let remainingToSpend = amount;
  let remainingPaidCap = cappedPaidMax;
  let paidUsed = 0;
  let bonusUsed = 0;
  const allocations: Array<{ lot: StoredCreditLot; take: number }> = [];

  for (const lot of eligibleLots) {
    if (remainingToSpend <= 0) break;
    const cap = lot.bucket === 'paid' ? remainingPaidCap : lot.remainingCredits;
    const take = Math.min(lot.remainingCredits, cap, remainingToSpend);
    if (take <= 0) continue;
    allocations.push({ lot, take });
    remainingToSpend -= take;
    if (lot.bucket === 'paid') {
      paidUsed += take;
      remainingPaidCap -= take;
    } else {
      bonusUsed += take;
    }
  }

  if (remainingToSpend > 0) {
    return { ok: false, availableCredits };
  }
  return { ok: true, allocations, paidUsed, bonusUsed };
}

export async function spendCreditsFEFO(params: {
  userId: string;
  amount: number;
  idempotencyKey: string;
  refType: string;
  refId: string;
  restrictToSourceId?: string;
  metadata?: Record<string, unknown>;
  now?: Date;
  tx?: DbLike;
}): Promise<
  | {
      ok: true;
      idempotent: boolean;
      paidUsed: number;
      bonusUsed: number;
      lotAllocations: CreditLotAllocation[];
      entry: StoredCreditLedgerEntry;
    }
  | {
      ok: false;
      reason: 'insufficient_balance' | 'account_in_debt';
      availableCredits: number;
    }
> {
  const amount = Math.floor(params.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('spendCreditsFEFO amount must be a positive integer.');
  }
  const now = params.now ?? new Date();
  const db = params.tx ?? getDb();

  if (db) {
    const run = async (tx: NonNullable<DbLike>) => {
      // Lock account FIRST to eliminate TOCTOU race on idempotency_key
      const acc = await ensurePgAccountLocked(tx, params.userId);
      const existing = await tx
        .select()
        .from(creditLedgerEntries)
        .where(eq(creditLedgerEntries.idempotencyKey, params.idempotencyKey))
        .limit(1);
      if (existing[0]) {
        const mapped = mapLedgerRow(existing[0]);
        return {
          ok: true as const,
          idempotent: true,
          paidUsed: -mapped.deltaPaid,
          bonusUsed: -mapped.deltaBonus,
          lotAllocations: mapped.lotAllocations ?? [],
          entry: mapped,
        };
      }

      if (acc.paidBalance < 0) {
        return { ok: false as const, reason: 'account_in_debt' as const, availableCredits: 0 };
      }

      const lotConds = [
        eq(creditLots.userId, params.userId),
        gt(creditLots.remainingCredits, 0),
        or(isNull(creditLots.expiresAt), gt(creditLots.expiresAt, now)),
      ];
      if (params.restrictToSourceId) {
        lotConds.push(eq(creditLots.sourceId, params.restrictToSourceId));
      }
      const rawLots = await tx
        .select()
        .from(creditLots)
        .where(and(...lotConds))
        .for('update');
      const eligibleLots = sortLotsFEFO(rawLots.map(mapLotRow));
      // Defense-in-depth: cap paid spend strictly at acc.paidBalance
      const plan = computeSpendPlan(eligibleLots, amount, acc.paidBalance);
      if (!plan.ok) {
        return {
          ok: false as const,
          reason: 'insufficient_balance' as const,
          availableCredits: plan.availableCredits,
        };
      }

      const allocations: CreditLotAllocation[] = [];
      for (const { lot, take } of plan.allocations) {
        await tx
          .update(creditLots)
          .set({ remainingCredits: lot.remainingCredits - take })
          .where(eq(creditLots.id, lot.id));
        allocations.push({
          lotId: lot.id,
          bucket: lot.bucket,
          amount: take,
          originalExpiresAt: lot.expiresAt ? lot.expiresAt.toISOString() : null,
        });
      }

      const nextPaid = acc.paidBalance - plan.paidUsed;
      const nextBonus = Math.max(0, acc.bonusBalance - plan.bonusUsed);

      await tx
        .update(creditAccounts)
        .set({
          paidBalance: nextPaid,
          bonusBalance: nextBonus,
          lifetimeSpent: acc.lifetimeSpent + amount,
          updatedAt: now,
        })
        .where(eq(creditAccounts.userId, params.userId));

      const [entryRow] = await tx
        .insert(creditLedgerEntries)
        .values({
          userId: params.userId,
          idempotencyKey: params.idempotencyKey,
          entryType: 'purchase_spend',
          deltaPaid: -plan.paidUsed,
          deltaBonus: -plan.bonusUsed,
          paidBalanceAfter: nextPaid,
          bonusBalanceAfter: nextBonus,
          refType: params.refType,
          refId: params.refId,
          lotAllocations: allocations,
          metadata: params.metadata ?? {},
        })
        .returning();

      return {
        ok: true as const,
        idempotent: false,
        paidUsed: plan.paidUsed,
        bonusUsed: plan.bonusUsed,
        lotAllocations: allocations,
        entry: mapLedgerRow(entryRow),
      };
    };

    if (params.tx) return run(params.tx);
    return db.transaction(async (tx) => run(tx as unknown as NonNullable<DbLike>));
  }

  return withUserCreditLock(params.userId, async () => {
    const m = creditsMem();
    const existing = m.ledger.get(params.idempotencyKey);
    if (existing) {
      return {
        ok: true as const,
        idempotent: true,
        paidUsed: -existing.deltaPaid,
        bonusUsed: -existing.deltaBonus,
        lotAllocations: existing.lotAllocations ?? [],
        entry: existing,
      };
    }

    const acc = getOrInitMemAccount(params.userId);
    if (acc.paidBalance < 0) {
      return { ok: false as const, reason: 'account_in_debt' as const, availableCredits: 0 };
    }

    const eligibleLots = sortLotsFEFO(
      [...m.lots.values()].filter((l) => {
        if (l.userId !== params.userId || l.remainingCredits <= 0) return false;
        if (l.expiresAt && l.expiresAt <= now) return false;
        if (params.restrictToSourceId && l.sourceId !== params.restrictToSourceId) return false;
        return true;
      }),
    );

    const plan = computeSpendPlan(eligibleLots, amount, acc.paidBalance);
    if (!plan.ok) {
      return {
        ok: false as const,
        reason: 'insufficient_balance' as const,
        availableCredits: plan.availableCredits,
      };
    }

    const allocations: CreditLotAllocation[] = [];
    for (const { lot, take } of plan.allocations) {
      lot.remainingCredits -= take;
      allocations.push({
        lotId: lot.id,
        bucket: lot.bucket,
        amount: take,
        originalExpiresAt: lot.expiresAt ? lot.expiresAt.toISOString() : null,
      });
    }

    acc.paidBalance -= plan.paidUsed;
    acc.bonusBalance = Math.max(0, acc.bonusBalance - plan.bonusUsed);
    acc.lifetimeSpent += amount;
    acc.updatedAt = now;

    const entry: StoredCreditLedgerEntry = {
      id: randomUUID(),
      userId: params.userId,
      idempotencyKey: params.idempotencyKey,
      entryType: 'purchase_spend',
      deltaPaid: -plan.paidUsed,
      deltaBonus: -plan.bonusUsed,
      paidBalanceAfter: acc.paidBalance,
      bonusBalanceAfter: acc.bonusBalance,
      refType: params.refType,
      refId: params.refId,
      lotAllocations: allocations,
      metadata: params.metadata ?? {},
      createdAt: now,
    };
    m.ledger.set(entry.idempotencyKey, entry);

    return {
      ok: true as const,
      idempotent: false,
      paidUsed: plan.paidUsed,
      bonusUsed: plan.bonusUsed,
      lotAllocations: allocations,
      entry,
    };
  });
}

/**
 * Refunds a credits-settled order back to the original lots (granting a 7-day grace period for expired bonus lots).
 */
export async function refundOrderCredits(params: {
  userId: string;
  orderId: string;
  idempotencyKey: string;
  refType?: string;
  now?: Date;
  tx?: DbLike;
}): Promise<{ ok: true; idempotent: boolean; refundedPaid: number; refundedBonus: number; refundedTotal: number } | { ok: false; error: string }> {
  const now = params.now ?? new Date();
  const refType = params.refType ?? 'order';
  const graceExpiry = new Date(now.getTime() + 7 * 86_400_000);
  const db = params.tx ?? getDb();

  if (db) {
    const run = async (tx: NonNullable<DbLike>) => {
      // Lock account FIRST to eliminate TOCTOU race on idempotency_key
      const acc = await ensurePgAccountLocked(tx, params.userId);
      const existing = await tx
        .select()
        .from(creditLedgerEntries)
        .where(eq(creditLedgerEntries.idempotencyKey, params.idempotencyKey))
        .limit(1);
      if (existing[0]) {
        const m = mapLedgerRow(existing[0]);
        return {
          ok: true as const,
          idempotent: true,
          refundedPaid: m.deltaPaid,
          refundedBonus: m.deltaBonus,
          refundedTotal: m.deltaPaid + m.deltaBonus,
        };
      }

      const spendRows = await tx
        .select()
        .from(creditLedgerEntries)
        .where(
          and(
            eq(creditLedgerEntries.userId, params.userId),
            eq(creditLedgerEntries.entryType, 'purchase_spend'),
            eq(creditLedgerEntries.refType, refType),
            eq(creditLedgerEntries.refId, params.orderId),
          ),
        )
        .limit(1);
      if (!spendRows[0]) {
        return { ok: false as const, error: 'Original credit spend ledger entry not found for order.' };
      }

      const allocations = (spendRows[0].lotAllocations ?? []) as CreditLotAllocation[];
      let refundedPaid = 0;
      let refundedBonus = 0;
      let remainingDebtToOffset = acc.paidBalance < 0 ? -acc.paidBalance : 0;
      const restoredAllocs: CreditLotAllocation[] = [];

      for (const alloc of allocations) {
        if (alloc.amount <= 0) continue;
        if (alloc.bucket === 'paid') {
          const offsetHere = Math.min(alloc.amount, remainingDebtToOffset);
          remainingDebtToOffset -= offsetHere;
          const restoreToLot = alloc.amount - offsetHere;
          if (restoreToLot > 0) {
            const lotRows = await tx
              .select()
              .from(creditLots)
              .where(eq(creditLots.id, alloc.lotId))
              .limit(1);
            if (lotRows[0]) {
              await tx
                .update(creditLots)
                .set({ remainingCredits: lotRows[0].remainingCredits + restoreToLot })
                .where(eq(creditLots.id, alloc.lotId));
              restoredAllocs.push({ ...alloc, amount: restoreToLot });
            } else {
              const [newLot] = await tx
                .insert(creditLots)
                .values({
                  userId: params.userId,
                  bucket: 'paid',
                  sourceType: 'order_refund',
                  sourceId: params.orderId,
                  initialCredits: alloc.amount,
                  remainingCredits: restoreToLot,
                  expiresAt: null,
                })
                .returning();
              restoredAllocs.push({ lotId: newLot.id, bucket: 'paid', amount: restoreToLot, originalExpiresAt: null });
            }
          }
          refundedPaid += alloc.amount;
        } else {
          const origExp = alloc.originalExpiresAt ? new Date(alloc.originalExpiresAt) : null;
          const isExpired = Boolean(origExp && origExp <= now);
          const lotRows = !isExpired
            ? await tx.select().from(creditLots).where(eq(creditLots.id, alloc.lotId)).limit(1)
            : [];
          if (!isExpired && lotRows[0] && !lotRows[0].expiredAt) {
            await tx
              .update(creditLots)
              .set({ remainingCredits: lotRows[0].remainingCredits + alloc.amount })
              .where(eq(creditLots.id, alloc.lotId));
            restoredAllocs.push(alloc);
          } else {
            const nextExp = isExpired ? graceExpiry : origExp;
            const [newLot] = await tx
              .insert(creditLots)
              .values({
                userId: params.userId,
                bucket: 'bonus',
                sourceType: 'order_refund',
                sourceId: params.orderId,
                initialCredits: alloc.amount,
                remainingCredits: alloc.amount,
                expiresAt: nextExp,
              })
              .returning();
            restoredAllocs.push({
              lotId: newLot.id,
              bucket: 'bonus',
              amount: alloc.amount,
              originalExpiresAt: nextExp ? nextExp.toISOString() : null,
            });
          }
          refundedBonus += alloc.amount;
        }
      }

      const nextPaid = acc.paidBalance + refundedPaid;
      const nextBonus = acc.bonusBalance + refundedBonus;
      await tx
        .update(creditAccounts)
        .set({ paidBalance: nextPaid, bonusBalance: nextBonus, updatedAt: now })
        .where(eq(creditAccounts.userId, params.userId));

      await tx.insert(creditLedgerEntries).values({
        userId: params.userId,
        idempotencyKey: params.idempotencyKey,
        entryType: 'order_failure_refund',
        deltaPaid: refundedPaid,
        deltaBonus: refundedBonus,
        paidBalanceAfter: nextPaid,
        bonusBalanceAfter: nextBonus,
        refType,
        refId: params.orderId,
        lotAllocations: restoredAllocs,
        metadata: {
          graceApplied: allocations.some(
            (a) => a.bucket === 'bonus' && a.originalExpiresAt && new Date(a.originalExpiresAt) <= now,
          ),
        },
      });

      return {
        ok: true as const,
        idempotent: false,
        refundedPaid,
        refundedBonus,
        refundedTotal: refundedPaid + refundedBonus,
      };
    };

    if (params.tx) return run(params.tx);
    return db.transaction(async (txRaw) => run(txRaw as unknown as NonNullable<DbLike>));
  }

  return withUserCreditLock(params.userId, async () => {
    const m = creditsMem();
    const existing = m.ledger.get(params.idempotencyKey);
    if (existing) {
      return {
        ok: true as const,
        idempotent: true,
        refundedPaid: existing.deltaPaid,
        refundedBonus: existing.deltaBonus,
        refundedTotal: existing.deltaPaid + existing.deltaBonus,
      };
    }

    let spendEntry: StoredCreditLedgerEntry | undefined;
    for (const e of m.ledger.values()) {
      if (
        e.userId === params.userId &&
        e.entryType === 'purchase_spend' &&
        e.refType === refType &&
        e.refId === params.orderId
      ) {
        spendEntry = e;
        break;
      }
    }
    if (!spendEntry) {
      return { ok: false as const, error: 'Original credit spend ledger entry not found for order.' };
    }

    const acc = getOrInitMemAccount(params.userId);
    const allocations = spendEntry.lotAllocations ?? [];
    let refundedPaid = 0;
    let refundedBonus = 0;
    let remainingDebtToOffset = acc.paidBalance < 0 ? -acc.paidBalance : 0;
    const restoredAllocs: CreditLotAllocation[] = [];

    for (const alloc of allocations) {
      if (alloc.amount <= 0) continue;
      if (alloc.bucket === 'paid') {
        const offsetHere = Math.min(alloc.amount, remainingDebtToOffset);
        remainingDebtToOffset -= offsetHere;
        const restoreToLot = alloc.amount - offsetHere;
        if (restoreToLot > 0) {
          const lot = m.lots.get(alloc.lotId);
          if (lot) {
            lot.remainingCredits += restoreToLot;
            restoredAllocs.push({ ...alloc, amount: restoreToLot });
          } else {
            const newLot: StoredCreditLot = {
              id: randomUUID(),
              userId: params.userId,
              bucket: 'paid',
              sourceType: 'order_refund',
              sourceId: params.orderId,
              initialCredits: alloc.amount,
              remainingCredits: restoreToLot,
              expiresAt: null,
              expiredAt: null,
              createdAt: now,
            };
            m.lots.set(newLot.id, newLot);
            restoredAllocs.push({ lotId: newLot.id, bucket: 'paid', amount: restoreToLot, originalExpiresAt: null });
          }
        }
        refundedPaid += alloc.amount;
      } else {
        const origExp = alloc.originalExpiresAt ? new Date(alloc.originalExpiresAt) : null;
        const isExpired = Boolean(origExp && origExp <= now);
        const lot = !isExpired ? m.lots.get(alloc.lotId) : undefined;
        if (!isExpired && lot && !lot.expiredAt) {
          lot.remainingCredits += alloc.amount;
          restoredAllocs.push(alloc);
        } else {
          const nextExp = isExpired ? graceExpiry : origExp;
          const newLot: StoredCreditLot = {
            id: randomUUID(),
            userId: params.userId,
            bucket: 'bonus',
            sourceType: 'order_refund',
            sourceId: params.orderId,
            initialCredits: alloc.amount,
            remainingCredits: alloc.amount,
            expiresAt: nextExp,
            expiredAt: null,
            createdAt: now,
          };
          m.lots.set(newLot.id, newLot);
          restoredAllocs.push({
            lotId: newLot.id,
            bucket: 'bonus',
            amount: alloc.amount,
            originalExpiresAt: nextExp ? nextExp.toISOString() : null,
          });
        }
        refundedBonus += alloc.amount;
      }
    }

    acc.paidBalance += refundedPaid;
    acc.bonusBalance += refundedBonus;
    acc.updatedAt = now;

    const entry: StoredCreditLedgerEntry = {
      id: randomUUID(),
      userId: params.userId,
      idempotencyKey: params.idempotencyKey,
      entryType: 'order_failure_refund',
      deltaPaid: refundedPaid,
      deltaBonus: refundedBonus,
      paidBalanceAfter: acc.paidBalance,
      bonusBalanceAfter: acc.bonusBalance,
      refType,
      refId: params.orderId,
      lotAllocations: restoredAllocs,
      metadata: {
        graceApplied: allocations.some(
          (a) => a.bucket === 'bonus' && a.originalExpiresAt && new Date(a.originalExpiresAt) <= now,
        ),
      },
      createdAt: now,
    };
    m.ledger.set(entry.idempotencyKey, entry);

    return {
      ok: true as const,
      idempotent: false,
      refundedPaid,
      refundedBonus,
      refundedTotal: refundedPaid + refundedBonus,
    };
  });
}

/**
 * Claws back credits associated with a refunded or disputed top-up order.
 * Drains target lots first, then FIFO across remaining paid lots, and only allows negative paidBalance once lots hit 0.
 * When `clawbackBonus && includeConsumedBonus`, already-spent promo bonus from this top-up is added to paid clawback (closing bonus farming).
 */
export async function clawbackTopupCredits(params: {
  userId: string;
  topupOrderId: string;
  paidClawbackCredits: number;
  clawbackBonus: boolean;
  includeConsumedBonus?: boolean;
  idempotencyKey: string;
  entryType: 'topup_refund_clawback' | 'chargeback_clawback';
  metadata?: Record<string, unknown>;
  now?: Date;
  tx?: DbLike;
}): Promise<{ idempotent: boolean; clawedPaid: number; clawedBonus: number; consumedBonusCharged: number; paidBalanceAfter: number }> {
  const paidClawback = Math.max(0, Math.floor(params.paidClawbackCredits));
  const now = params.now ?? new Date();
  const db = params.tx ?? getDb();

  if (db) {
    const run = async (tx: NonNullable<DbLike>) => {
      // Lock account FIRST to eliminate TOCTOU race on idempotency_key
      const acc = await ensurePgAccountLocked(tx, params.userId);
      const existing = await tx
        .select()
        .from(creditLedgerEntries)
        .where(eq(creditLedgerEntries.idempotencyKey, params.idempotencyKey))
        .limit(1);
      if (existing[0]) {
        const m = mapLedgerRow(existing[0]);
        return {
          idempotent: true,
          clawedPaid: -m.deltaPaid,
          clawedBonus: -m.deltaBonus,
          consumedBonusCharged: Number(m.metadata?.consumedBonusCharged ?? 0),
          paidBalanceAfter: m.paidBalanceAfter,
        };
      }

      const targetLots = await tx
        .select()
        .from(creditLots)
        .where(
          and(
            eq(creditLots.userId, params.userId),
            eq(creditLots.sourceId, params.topupOrderId),
            or(
              eq(creditLots.sourceType, 'topup_paid'),
              eq(creditLots.sourceType, 'topup_bonus'),
              eq(creditLots.sourceType, 'dispute_release'),
            ),
          ),
        )
        .for('update');

      let clawedBonus = 0;
      let consumedBonusCharged = 0;
      let unsweptExpiredTotal = 0;
      const unsweptExpiredAllocs: CreditLotAllocation[] = [];
      const allocations: CreditLotAllocation[] = [];

      if (params.clawbackBonus) {
        const targetBonusLots = targetLots.filter((lot) => lot.bucket === 'bonus');
        const expiredByLot = new Map<string, number>();
        if (
          params.includeConsumedBonus &&
          targetBonusLots.some((lot) => lot.expiredAt !== null)
        ) {
          const expiredRows = await tx
            .select({ lotAllocations: creditLedgerEntries.lotAllocations })
            .from(creditLedgerEntries)
            .where(
              and(
                eq(creditLedgerEntries.userId, params.userId),
                eq(creditLedgerEntries.entryType, 'bonus_expired'),
              ),
            );
          for (const row of expiredRows) {
            for (const alloc of (row.lotAllocations ?? []) as CreditLotAllocation[]) {
              expiredByLot.set(alloc.lotId, (expiredByLot.get(alloc.lotId) ?? 0) + alloc.amount);
            }
          }
        }

        if (params.includeConsumedBonus) {
          let totalInitialTopupBonus = 0;
          let totalRemainingBonus = 0;
          let totalAlreadyExpiredBonus = 0;
          for (const lot of targetBonusLots) {
            if (lot.sourceType === 'topup_bonus') {
              totalInitialTopupBonus += lot.initialCredits;
            }
            totalRemainingBonus += lot.remainingCredits;
            totalAlreadyExpiredBonus += expiredByLot.get(lot.id) ?? 0;
          }
          consumedBonusCharged = Math.max(
            0,
            totalInitialTopupBonus - totalRemainingBonus - totalAlreadyExpiredBonus,
          );
        }

        for (const lot of targetBonusLots) {
          const isUnsweptExpired = Boolean(!lot.expiredAt && lot.expiresAt && lot.expiresAt <= now);
          if (lot.remainingCredits <= 0) continue;
          const take = lot.remainingCredits;
          if (isUnsweptExpired) {
            await tx
              .update(creditLots)
              .set({ remainingCredits: 0, expiredAt: now })
              .where(eq(creditLots.id, lot.id));
            unsweptExpiredTotal += take;
            unsweptExpiredAllocs.push({
              lotId: lot.id,
              bucket: 'bonus',
              amount: take,
              originalExpiresAt: lot.expiresAt ? lot.expiresAt.toISOString() : null,
            });
            continue;
          }
          await tx
            .update(creditLots)
            .set({ remainingCredits: 0 })
            .where(eq(creditLots.id, lot.id));
          clawedBonus += take;
          allocations.push({
            lotId: lot.id,
            bucket: 'bonus',
            amount: take,
            originalExpiresAt: lot.expiresAt ? lot.expiresAt.toISOString() : null,
          });
        }
      }

      const effectivePaidClawback = paidClawback + consumedBonusCharged;
      let remainingPaidToDrain = effectivePaidClawback;

      for (const lot of targetLots) {
        if (lot.bucket !== 'paid' || lot.remainingCredits <= 0 || remainingPaidToDrain <= 0) continue;
        const take = Math.min(lot.remainingCredits, remainingPaidToDrain);
        await tx
          .update(creditLots)
          .set({ remainingCredits: lot.remainingCredits - take })
          .where(eq(creditLots.id, lot.id));
        remainingPaidToDrain -= take;
        allocations.push({ lotId: lot.id, bucket: 'paid', amount: take, originalExpiresAt: null });
      }

      // Maintain invariant: drain user's OTHER paid lots FIFO before letting paidBalance go negative
      if (remainingPaidToDrain > 0) {
        const otherPaidLots = await tx
          .select()
          .from(creditLots)
          .where(
            and(
              eq(creditLots.userId, params.userId),
              eq(creditLots.bucket, 'paid'),
              gt(creditLots.remainingCredits, 0),
            ),
          )
          .orderBy(asc(creditLots.createdAt))
          .for('update');
        for (const lot of otherPaidLots) {
          if (remainingPaidToDrain <= 0) break;
          if (
            lot.sourceId === params.topupOrderId &&
            (lot.sourceType === 'topup_paid' || lot.sourceType === 'dispute_release')
          ) {
            continue;
          }
          const take = Math.min(lot.remainingCredits, remainingPaidToDrain);
          await tx
            .update(creditLots)
            .set({ remainingCredits: lot.remainingCredits - take })
            .where(eq(creditLots.id, lot.id));
          remainingPaidToDrain -= take;
          allocations.push({ lotId: lot.id, bucket: 'paid', amount: take, originalExpiresAt: null });
        }
      }

      const nextPaid = acc.paidBalance - effectivePaidClawback;
      const bonusAfterSweep = Math.max(0, acc.bonusBalance - unsweptExpiredTotal);
      const nextBonus = Math.max(0, bonusAfterSweep - clawedBonus);

      if (unsweptExpiredTotal > 0) {
        const expDigest = sha256Hex(
          unsweptExpiredAllocs.map((a) => a.lotId).sort().join(','),
        ).slice(0, 32);
        await tx
          .insert(creditLedgerEntries)
          .values({
            userId: params.userId,
            idempotencyKey: `bonus_expired:${params.userId}:${expDigest}`,
            entryType: 'bonus_expired',
            deltaPaid: 0,
            deltaBonus: -unsweptExpiredTotal,
            paidBalanceAfter: acc.paidBalance,
            bonusBalanceAfter: bonusAfterSweep,
            refType: 'expiry_sweep',
            refId: now.toISOString(),
            lotAllocations: unsweptExpiredAllocs,
            metadata: { lotCount: unsweptExpiredAllocs.length },
          })
          .onConflictDoNothing();
      }

      await tx
        .update(creditAccounts)
        .set({ paidBalance: nextPaid, bonusBalance: nextBonus, updatedAt: now })
        .where(eq(creditAccounts.userId, params.userId));

      await tx.insert(creditLedgerEntries).values({
        userId: params.userId,
        idempotencyKey: params.idempotencyKey,
        entryType: params.entryType,
        deltaPaid: -effectivePaidClawback,
        deltaBonus: -clawedBonus,
        paidBalanceAfter: nextPaid,
        bonusBalanceAfter: nextBonus,
        refType: 'topup_order',
        refId: params.topupOrderId,
        lotAllocations: allocations,
        metadata: {
          ...(params.metadata ?? {}),
          shortPaidInLots: remainingPaidToDrain,
          consumedBonusCharged,
        },
      });

      return {
        idempotent: false,
        clawedPaid: effectivePaidClawback,
        clawedBonus,
        consumedBonusCharged,
        paidBalanceAfter: nextPaid,
      };
    };

    if (params.tx) return run(params.tx);
    return db.transaction(async (txRaw) => run(txRaw as unknown as NonNullable<DbLike>));
  }

  return withUserCreditLock(params.userId, async () => {
    const m = creditsMem();
    const existing = m.ledger.get(params.idempotencyKey);
    if (existing) {
      return {
        idempotent: true,
        clawedPaid: -existing.deltaPaid,
        clawedBonus: -existing.deltaBonus,
        consumedBonusCharged: Number(existing.metadata?.consumedBonusCharged ?? 0),
        paidBalanceAfter: existing.paidBalanceAfter,
      };
    }

    const acc = getOrInitMemAccount(params.userId);
    let clawedBonus = 0;
    let consumedBonusCharged = 0;
    let unsweptExpiredTotal = 0;
    const unsweptExpiredAllocs: CreditLotAllocation[] = [];
    const allocations: CreditLotAllocation[] = [];

    if (params.clawbackBonus) {
      const targetBonusLots = [...m.lots.values()].filter(
        (lot) =>
          lot.userId === params.userId &&
          lot.sourceId === params.topupOrderId &&
          lot.bucket === 'bonus' &&
          (lot.sourceType === 'topup_bonus' || lot.sourceType === 'dispute_release'),
      );
      const expiredByLot = new Map<string, number>();
      if (
        params.includeConsumedBonus &&
        targetBonusLots.some((lot) => lot.expiredAt !== null)
      ) {
        for (const entry of m.ledger.values()) {
          if (entry.userId !== params.userId || entry.entryType !== 'bonus_expired') continue;
          for (const alloc of entry.lotAllocations ?? []) {
            expiredByLot.set(alloc.lotId, (expiredByLot.get(alloc.lotId) ?? 0) + alloc.amount);
          }
        }
      }

      if (params.includeConsumedBonus) {
        let totalInitialTopupBonus = 0;
        let totalRemainingBonus = 0;
        let totalAlreadyExpiredBonus = 0;
        for (const lot of targetBonusLots) {
          if (lot.sourceType === 'topup_bonus') {
            totalInitialTopupBonus += lot.initialCredits;
          }
          totalRemainingBonus += lot.remainingCredits;
          totalAlreadyExpiredBonus += expiredByLot.get(lot.id) ?? 0;
        }
        consumedBonusCharged = Math.max(
          0,
          totalInitialTopupBonus - totalRemainingBonus - totalAlreadyExpiredBonus,
        );
      }

      for (const lot of targetBonusLots) {
        const isUnsweptExpired = Boolean(!lot.expiredAt && lot.expiresAt && lot.expiresAt <= now);
        if (lot.remainingCredits > 0) {
          const take = lot.remainingCredits;
          lot.remainingCredits = 0;
          if (isUnsweptExpired) {
            lot.expiredAt = now;
            unsweptExpiredTotal += take;
            unsweptExpiredAllocs.push({
              lotId: lot.id,
              bucket: 'bonus',
              amount: take,
              originalExpiresAt: lot.expiresAt ? lot.expiresAt.toISOString() : null,
            });
            continue;
          }
          clawedBonus += take;
          allocations.push({
            lotId: lot.id,
            bucket: 'bonus',
            amount: take,
            originalExpiresAt: lot.expiresAt ? lot.expiresAt.toISOString() : null,
          });
        }
      }
    }

    const effectivePaidClawback = paidClawback + consumedBonusCharged;
    let remainingPaidToDrain = effectivePaidClawback;

    for (const lot of m.lots.values()) {
      if (
        lot.userId === params.userId &&
        lot.sourceId === params.topupOrderId &&
        lot.bucket === 'paid' &&
        (lot.sourceType === 'topup_paid' || lot.sourceType === 'dispute_release') &&
        lot.remainingCredits > 0 &&
        remainingPaidToDrain > 0
      ) {
        const take = Math.min(lot.remainingCredits, remainingPaidToDrain);
        lot.remainingCredits -= take;
        remainingPaidToDrain -= take;
        allocations.push({ lotId: lot.id, bucket: 'paid', amount: take, originalExpiresAt: null });
      }
    }

    if (remainingPaidToDrain > 0) {
      const otherPaidLots = [...m.lots.values()]
        .filter((l) => l.userId === params.userId && l.bucket === 'paid' && l.remainingCredits > 0)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      for (const lot of otherPaidLots) {
        if (remainingPaidToDrain <= 0) break;
        const take = Math.min(lot.remainingCredits, remainingPaidToDrain);
        lot.remainingCredits -= take;
        remainingPaidToDrain -= take;
        allocations.push({ lotId: lot.id, bucket: 'paid', amount: take, originalExpiresAt: null });
      }
    }

    const bonusAfterSweep = Math.max(0, acc.bonusBalance - unsweptExpiredTotal);
    if (unsweptExpiredTotal > 0) {
      const expDigest = sha256Hex(
        unsweptExpiredAllocs.map((a) => a.lotId).sort().join(','),
      ).slice(0, 32);
      const expKey = `bonus_expired:${params.userId}:${expDigest}`;
      if (!m.ledger.has(expKey)) {
        m.ledger.set(expKey, {
          id: randomUUID(),
          userId: params.userId,
          idempotencyKey: expKey,
          entryType: 'bonus_expired',
          deltaPaid: 0,
          deltaBonus: -unsweptExpiredTotal,
          paidBalanceAfter: acc.paidBalance,
          bonusBalanceAfter: bonusAfterSweep,
          refType: 'expiry_sweep',
          refId: now.toISOString(),
          lotAllocations: unsweptExpiredAllocs,
          metadata: { lotCount: unsweptExpiredAllocs.length },
          createdAt: now,
        });
      }
    }

    acc.paidBalance -= effectivePaidClawback;
    acc.bonusBalance = Math.max(0, bonusAfterSweep - clawedBonus);
    acc.updatedAt = now;

    const entry: StoredCreditLedgerEntry = {
      id: randomUUID(),
      userId: params.userId,
      idempotencyKey: params.idempotencyKey,
      entryType: params.entryType,
      deltaPaid: -effectivePaidClawback,
      deltaBonus: -clawedBonus,
      paidBalanceAfter: acc.paidBalance,
      bonusBalanceAfter: acc.bonusBalance,
      refType: 'topup_order',
      refId: params.topupOrderId,
      lotAllocations: allocations,
      metadata: {
        ...(params.metadata ?? {}),
        shortPaidInLots: remainingPaidToDrain,
        consumedBonusCharged,
      },
      createdAt: now,
    };
    m.ledger.set(entry.idempotencyKey, entry);

    return {
      idempotent: false,
      clawedPaid: effectivePaidClawback,
      clawedBonus,
      consumedBonusCharged,
      paidBalanceAfter: acc.paidBalance,
    };
  });
}

/**
 * Restores credits previously held by `dispute_opened` when a dispute is won/reversed.
 * Preserves SUM(paid lots) === max(0, paid_balance) even when shortPaidInLots > 0 or user repaid debt before winning.
 * Also applies a 7-day grace period for expired/swept bonus lots instead of mutating swept lots.
 */
export async function restoreDisputeHeldTopupCredits(params: {
  userId: string;
  topupOrderId: string;
  holdIdempotencyKey?: string;
  releaseIdempotencyKey?: string;
  now?: Date;
  tx?: DbLike;
}): Promise<{ restored: boolean; holdEntryMetadata?: Record<string, unknown> }> {
  const now = params.now ?? new Date();
  const graceExpiry = new Date(now.getTime() + 7 * 86_400_000);
  const db = params.tx ?? getDb();

  if (db) {
    const run = async (tx: NonNullable<DbLike>) => {
      const acc = await ensurePgAccountLocked(tx, params.userId);
      let holdEntry: StoredCreditLedgerEntry | null = null;

      if (params.holdIdempotencyKey) {
        const holdRows = await tx
          .select()
          .from(creditLedgerEntries)
          .where(eq(creditLedgerEntries.idempotencyKey, params.holdIdempotencyKey))
          .limit(1);
        holdEntry = holdRows[0] ? mapLedgerRow(holdRows[0]) : null;
      } else {
        const entries = await tx
          .select()
          .from(creditLedgerEntries)
          .where(
            and(
              eq(creditLedgerEntries.userId, params.userId),
              eq(creditLedgerEntries.refType, 'topup_order'),
              eq(creditLedgerEntries.refId, params.topupOrderId),
            ),
          )
          .orderBy(asc(creditLedgerEntries.createdAt));
        const releasedKeys = new Set<string>();
        for (const r of entries) {
          if (r.entryType === 'dispute_release') {
            const meta = (r.metadata ?? {}) as Record<string, unknown>;
            if (typeof meta.holdIdempotencyKey === 'string') {
              releasedKeys.add(meta.holdIdempotencyKey);
            }
          }
        }
        for (const r of entries) {
          if (
            r.entryType === 'chargeback_clawback' &&
            r.idempotencyKey.startsWith('dispute_hold:') &&
            !releasedKeys.has(r.idempotencyKey)
          ) {
            holdEntry = mapLedgerRow(r);
          }
        }
      }

      if (!holdEntry) return { restored: false };

      const releaseKey = params.releaseIdempotencyKey
        ? `${params.releaseIdempotencyKey}:release`
        : `dispute_release:${holdEntry.idempotencyKey}`;
      const already = await tx
        .select({ id: creditLedgerEntries.id })
        .from(creditLedgerEntries)
        .where(eq(creditLedgerEntries.idempotencyKey, releaseKey))
        .limit(1);
      if (already[0]) return { restored: false, holdEntryMetadata: holdEntry.metadata };

      const restorePaid = Math.max(0, -holdEntry.deltaPaid);
      const restoreBonus = Math.max(0, -holdEntry.deltaBonus);
      const nextPaid = acc.paidBalance + restorePaid;
      const nextBonus = acc.bonusBalance + restoreBonus;
      const restoredAllocs: CreditLotAllocation[] = [];
      let paidToMaterialize = Math.max(0, nextPaid) - Math.max(0, acc.paidBalance);

      for (const alloc of holdEntry.lotAllocations ?? []) {
        if (alloc.amount <= 0) continue;
        if (alloc.bucket === 'paid') {
          if (paidToMaterialize <= 0) continue;
          const addHere = Math.min(alloc.amount, paidToMaterialize);
          const lotRows = await tx
            .select()
            .from(creditLots)
            .where(eq(creditLots.id, alloc.lotId))
            .for('update');
          if (lotRows[0]) {
            await tx
              .update(creditLots)
              .set({ remainingCredits: lotRows[0].remainingCredits + addHere })
              .where(eq(creditLots.id, alloc.lotId));
            paidToMaterialize -= addHere;
            restoredAllocs.push({ ...alloc, amount: addHere });
          }
        } else {
          const lotRows = await tx
            .select()
            .from(creditLots)
            .where(eq(creditLots.id, alloc.lotId))
            .for('update');
          const lot = lotRows[0];
          if (lot && !lot.expiredAt) {
            const nextExpiresAt =
              lot.expiresAt && lot.expiresAt <= now ? graceExpiry : lot.expiresAt;
            await tx
              .update(creditLots)
              .set({ remainingCredits: lot.remainingCredits + alloc.amount, expiresAt: nextExpiresAt })
              .where(eq(creditLots.id, alloc.lotId));
            restoredAllocs.push({
              ...alloc,
              originalExpiresAt: nextExpiresAt ? nextExpiresAt.toISOString() : null,
            });
          } else {
            const [newBonusLot] = await tx
              .insert(creditLots)
              .values({
                userId: params.userId,
                bucket: 'bonus',
                sourceType: 'dispute_release',
                sourceId: params.topupOrderId,
                initialCredits: alloc.amount,
                remainingCredits: alloc.amount,
                expiresAt: graceExpiry,
                expiredAt: null,
              })
              .returning();
            restoredAllocs.push({
              lotId: newBonusLot.id,
              bucket: 'bonus',
              amount: alloc.amount,
              originalExpiresAt: graceExpiry.toISOString(),
            });
          }
        }
      }

      if (paidToMaterialize > 0) {
        const [newPaidLot] = await tx
          .insert(creditLots)
          .values({
            userId: params.userId,
            bucket: 'paid',
            sourceType: 'dispute_release',
            sourceId: params.topupOrderId,
            initialCredits: paidToMaterialize,
            remainingCredits: paidToMaterialize,
            expiresAt: null,
            expiredAt: null,
          })
          .returning();
        restoredAllocs.push({
          lotId: newPaidLot.id,
          bucket: 'paid',
          amount: paidToMaterialize,
          originalExpiresAt: null,
        });
      }

      await tx
        .update(creditAccounts)
        .set({ paidBalance: nextPaid, bonusBalance: nextBonus, updatedAt: now })
        .where(eq(creditAccounts.userId, params.userId));

      await tx.insert(creditLedgerEntries).values({
        userId: params.userId,
        idempotencyKey: releaseKey,
        entryType: 'dispute_release',
        deltaPaid: restorePaid,
        deltaBonus: restoreBonus,
        paidBalanceAfter: nextPaid,
        bonusBalanceAfter: nextBonus,
        refType: 'topup_order',
        refId: params.topupOrderId,
        lotAllocations: restoredAllocs,
        metadata: { holdIdempotencyKey: holdEntry.idempotencyKey },
      });

      return { restored: true, holdEntryMetadata: holdEntry.metadata };
    };

    if (params.tx) return run(params.tx);
    return db.transaction(async (txRaw) => run(txRaw as unknown as NonNullable<DbLike>));
  }

  return withUserCreditLock(params.userId, async () => {
    const m = creditsMem();
    let holdEntry: StoredCreditLedgerEntry | null = null;

    if (params.holdIdempotencyKey) {
      holdEntry = m.ledger.get(params.holdIdempotencyKey) ?? null;
    } else {
      const releasedKeys = new Set<string>();
      for (const e of m.ledger.values()) {
        if (
          e.userId === params.userId &&
          e.refType === 'topup_order' &&
          e.refId === params.topupOrderId &&
          e.entryType === 'dispute_release' &&
          typeof e.metadata?.holdIdempotencyKey === 'string'
        ) {
          releasedKeys.add(e.metadata.holdIdempotencyKey);
        }
      }
      for (const e of m.ledger.values()) {
        if (
          e.userId === params.userId &&
          e.refType === 'topup_order' &&
          e.refId === params.topupOrderId &&
          e.entryType === 'chargeback_clawback' &&
          e.idempotencyKey.startsWith('dispute_hold:') &&
          !releasedKeys.has(e.idempotencyKey)
        ) {
          holdEntry = e;
        }
      }
    }

    if (!holdEntry) return { restored: false };

    const releaseKey = params.releaseIdempotencyKey
      ? `${params.releaseIdempotencyKey}:release`
      : `dispute_release:${holdEntry.idempotencyKey}`;
    if (m.ledger.has(releaseKey)) {
      return { restored: false, holdEntryMetadata: holdEntry.metadata };
    }

    const acc = getOrInitMemAccount(params.userId);
    const restorePaid = Math.max(0, -holdEntry.deltaPaid);
    const restoreBonus = Math.max(0, -holdEntry.deltaBonus);
    const nextPaid = acc.paidBalance + restorePaid;
    const restoredAllocs: CreditLotAllocation[] = [];
    let paidToMaterialize = Math.max(0, nextPaid) - Math.max(0, acc.paidBalance);

    for (const alloc of holdEntry.lotAllocations ?? []) {
      if (alloc.amount <= 0) continue;
      if (alloc.bucket === 'paid') {
        if (paidToMaterialize <= 0) continue;
        const addHere = Math.min(alloc.amount, paidToMaterialize);
        const lot = m.lots.get(alloc.lotId);
        if (lot) {
          lot.remainingCredits += addHere;
          paidToMaterialize -= addHere;
          restoredAllocs.push({ ...alloc, amount: addHere });
        }
      } else {
        const lot = m.lots.get(alloc.lotId);
        if (lot && !lot.expiredAt) {
          const nextExpiresAt =
            lot.expiresAt && lot.expiresAt <= now ? graceExpiry : lot.expiresAt;
          lot.remainingCredits += alloc.amount;
          lot.expiresAt = nextExpiresAt;
          restoredAllocs.push({
            ...alloc,
            originalExpiresAt: nextExpiresAt ? nextExpiresAt.toISOString() : null,
          });
        } else {
          const newBonusLot: StoredCreditLot = {
            id: randomUUID(),
            userId: params.userId,
            bucket: 'bonus',
            sourceType: 'dispute_release',
            sourceId: params.topupOrderId,
            initialCredits: alloc.amount,
            remainingCredits: alloc.amount,
            expiresAt: graceExpiry,
            expiredAt: null,
            createdAt: now,
          };
          m.lots.set(newBonusLot.id, newBonusLot);
          restoredAllocs.push({
            lotId: newBonusLot.id,
            bucket: 'bonus',
            amount: alloc.amount,
            originalExpiresAt: graceExpiry.toISOString(),
          });
        }
      }
    }

    if (paidToMaterialize > 0) {
      const newPaidLot: StoredCreditLot = {
        id: randomUUID(),
        userId: params.userId,
        bucket: 'paid',
        sourceType: 'dispute_release',
        sourceId: params.topupOrderId,
        initialCredits: paidToMaterialize,
        remainingCredits: paidToMaterialize,
        expiresAt: null,
        expiredAt: null,
        createdAt: now,
      };
      m.lots.set(newPaidLot.id, newPaidLot);
      restoredAllocs.push({
        lotId: newPaidLot.id,
        bucket: 'paid',
        amount: paidToMaterialize,
        originalExpiresAt: null,
      });
    }

    acc.paidBalance = nextPaid;
    acc.bonusBalance += restoreBonus;
    acc.updatedAt = now;

    m.ledger.set(releaseKey, {
      id: randomUUID(),
      userId: params.userId,
      idempotencyKey: releaseKey,
      entryType: 'dispute_release',
      deltaPaid: restorePaid,
      deltaBonus: restoreBonus,
      paidBalanceAfter: acc.paidBalance,
      bonusBalanceAfter: acc.bonusBalance,
      refType: 'topup_order',
      refId: params.topupOrderId,
      lotAllocations: restoredAllocs,
      metadata: { holdIdempotencyKey: holdEntry.idempotencyKey },
      createdAt: now,
    });

    return { restored: true, holdEntryMetadata: holdEntry.metadata };
  });
}

/**
 * Sweeps expired bonus lots and writes bonus_expired ledger entries (hashed key avoids B-tree overflow).
 */
export async function expireDueBonusLots(now = new Date()): Promise<{ expiredLots: number; expiredCredits: number }> {
  const db = getDb();
  let expiredLots = 0;
  let expiredCredits = 0;

  if (db) {
    const dueRows = await db
      .select({ userId: creditLots.userId })
      .from(creditLots)
      .where(
        and(
          eq(creditLots.bucket, 'bonus'),
          gt(creditLots.remainingCredits, 0),
          isNotNull(creditLots.expiresAt),
          lte(creditLots.expiresAt, now),
        ),
      );
    const userIds = [...new Set(dueRows.map((r) => r.userId))];

    for (const userId of userIds) {
      try {
        await db.transaction(async (txRaw) => {
          const tx = txRaw as unknown as NonNullable<DbLike>;
          const acc = await ensurePgAccountLocked(tx, userId);
          const lots = await tx
            .select()
            .from(creditLots)
            .where(
              and(
                eq(creditLots.userId, userId),
                eq(creditLots.bucket, 'bonus'),
                gt(creditLots.remainingCredits, 0),
                isNotNull(creditLots.expiresAt),
                lte(creditLots.expiresAt, now),
              ),
            )
            .for('update');
          if (lots.length === 0) return;

          let total = 0;
          const allocs: CreditLotAllocation[] = [];
          for (const lot of lots) {
            total += lot.remainingCredits;
            allocs.push({
              lotId: lot.id,
              bucket: 'bonus',
              amount: lot.remainingCredits,
              originalExpiresAt: lot.expiresAt ? lot.expiresAt.toISOString() : null,
            });
            await tx
              .update(creditLots)
              .set({ remainingCredits: 0, expiredAt: now })
              .where(eq(creditLots.id, lot.id));
          }

          const nextBonus = Math.max(0, acc.bonusBalance - total);
          await tx
            .update(creditAccounts)
            .set({ bonusBalance: nextBonus, updatedAt: now })
            .where(eq(creditAccounts.userId, userId));

          const digest = sha256Hex(lots.map((l) => l.id).sort().join(',')).slice(0, 32);
          await tx.insert(creditLedgerEntries).values({
            userId,
            idempotencyKey: `bonus_expired:${userId}:${digest}`,
            entryType: 'bonus_expired',
            deltaPaid: 0,
            deltaBonus: -total,
            paidBalanceAfter: acc.paidBalance,
            bonusBalanceAfter: nextBonus,
            refType: 'expiry_sweep',
            refId: now.toISOString(),
            lotAllocations: allocs,
            metadata: { lotCount: lots.length },
          });

          expiredLots += lots.length;
          expiredCredits += total;
        });
      } catch (err) {
        console.error(`[credits] expireDueBonusLots failed for user ${userId}:`, err);
      }
    }
    return { expiredLots, expiredCredits };
  }

  const m = creditsMem();
  const userIds = new Set<string>();
  for (const lot of m.lots.values()) {
    if (lot.bucket === 'bonus' && lot.remainingCredits > 0 && lot.expiresAt && lot.expiresAt <= now) {
      userIds.add(lot.userId);
    }
  }
  for (const userId of userIds) {
    await withUserCreditLock(userId, async () => {
      const acc = getOrInitMemAccount(userId);
      const due = [...m.lots.values()].filter(
        (l) =>
          l.userId === userId &&
          l.bucket === 'bonus' &&
          l.remainingCredits > 0 &&
          l.expiresAt &&
          l.expiresAt <= now,
      );
      if (due.length === 0) return;

      let total = 0;
      const allocs: CreditLotAllocation[] = [];
      for (const lot of due) {
        total += lot.remainingCredits;
        allocs.push({
          lotId: lot.id,
          bucket: 'bonus',
          amount: lot.remainingCredits,
          originalExpiresAt: lot.expiresAt ? lot.expiresAt.toISOString() : null,
        });
        lot.remainingCredits = 0;
        lot.expiredAt = now;
      }
      acc.bonusBalance = Math.max(0, acc.bonusBalance - total);
      acc.updatedAt = now;

      const digest = sha256Hex(due.map((l) => l.id).sort().join(',')).slice(0, 32);
      const key = `bonus_expired:${userId}:${digest}`;
      m.ledger.set(key, {
        id: randomUUID(),
        userId,
        idempotencyKey: key,
        entryType: 'bonus_expired',
        deltaPaid: 0,
        deltaBonus: -total,
        paidBalanceAfter: acc.paidBalance,
        bonusBalanceAfter: acc.bonusBalance,
        refType: 'expiry_sweep',
        refId: now.toISOString(),
        lotAllocations: allocs,
        metadata: { lotCount: due.length },
        createdAt: now,
      });

      expiredLots += due.length;
      expiredCredits += total;
    });
  }
  return { expiredLots, expiredCredits };
}

/**
 * Grants one-time signup bonus strictly keyed by irreversible email_hash (survives account deletion).
 */
export async function claimSignupBonusIfEligible(params: {
  userId: string;
  email: string;
}): Promise<{ granted: boolean; credits: number; expiresAt: string | null }> {
  const config = getSignupBonusConfig();
  if (config.credits <= 0) {
    return { granted: false, credits: 0, expiresAt: null };
  }
  const emailHash = hashEmailForSignupBonus(params.email);
  const now = new Date();
  const expiresAt = config.expiresInDays
    ? new Date(now.getTime() + config.expiresInDays * 86_400_000)
    : null;
  const db = getDb();

  if (db) {
    const claimed = await db.transaction(async (txRaw) => {
      const tx = txRaw as unknown as NonNullable<DbLike>;
      const inserted = await tx
        .insert(signupBonusClaims)
        .values({
          emailHash,
          userId: params.userId,
          creditsGranted: config.credits,
        })
        .onConflictDoNothing()
        .returning();
      if (!inserted[0]) return false;

      await grantCredits({
        userId: params.userId,
        bucket: 'bonus',
        amount: config.credits,
        sourceType: 'signup_bonus',
        sourceId: emailHash,
        idempotencyKey: `signup_bonus:${emailHash}`,
        entryType: 'signup_bonus',
        expiresAt,
        refType: 'user',
        refId: params.userId,
        metadata: { expiresInDays: config.expiresInDays },
        tx,
      });
      return true;
    });

    return {
      granted: claimed,
      credits: claimed ? config.credits : 0,
      expiresAt: claimed && expiresAt ? expiresAt.toISOString() : null,
    };
  }

  const m = creditsMem();
  if (m.signupClaims.has(emailHash)) {
    return { granted: false, credits: 0, expiresAt: null };
  }
  m.signupClaims.set(emailHash, {
    emailHash,
    userId: params.userId,
    creditsGranted: config.credits,
    createdAt: now,
  });
  await grantCredits({
    userId: params.userId,
    bucket: 'bonus',
    amount: config.credits,
    sourceType: 'signup_bonus',
    sourceId: emailHash,
    idempotencyKey: `signup_bonus:${emailHash}`,
    entryType: 'signup_bonus',
    expiresAt,
    refType: 'user',
    refId: params.userId,
    metadata: { expiresInDays: config.expiresInDays },
  });
  return {
    granted: true,
    credits: config.credits,
    expiresAt: expiresAt ? expiresAt.toISOString() : null,
  };
}

/**
 * Manual ops credit grant or deduction with user-scoped idempotency & audit metadata.
 */
export async function opsAdjustCredits(params: {
  userId: string;
  bucket: CreditBucket;
  delta: number;
  reason: string;
  idempotencyKey: string;
  expiresAt?: Date | null;
  now?: Date;
}): Promise<{ idempotent: boolean; entry: StoredCreditLedgerEntry }> {
  const delta = Math.trunc(params.delta);
  if (!Number.isFinite(delta) || delta === 0) {
    throw new Error('delta must be a non-zero integer.');
  }
  const scopedKey = `ops:${params.userId}:${params.idempotencyKey}`;
  if (delta > 0) {
    const res = await grantCredits({
      userId: params.userId,
      bucket: params.bucket,
      amount: delta,
      sourceType: 'ops_adjustment',
      sourceId: scopedKey,
      idempotencyKey: scopedKey,
      entryType: 'ops_adjustment',
      expiresAt: params.expiresAt ?? null,
      refType: 'ops',
      refId: params.idempotencyKey,
      metadata: { reason: params.reason },
    });
    return { idempotent: res.idempotent, entry: res.entry };
  }

  const absDelta = -delta;
  const now = params.now ?? new Date();
  const db = getDb();
  if (db) {
    return db.transaction(async (txRaw) => {
      const tx = txRaw as unknown as NonNullable<DbLike>;
      // Lock account FIRST to eliminate TOCTOU race on idempotency_key
      const acc = await ensurePgAccountLocked(tx, params.userId);
      const existing = await tx
        .select()
        .from(creditLedgerEntries)
        .where(eq(creditLedgerEntries.idempotencyKey, scopedKey))
        .limit(1);
      if (existing[0]) return { idempotent: true, entry: mapLedgerRow(existing[0]) };

      const lotConds = [
        eq(creditLots.userId, params.userId),
        eq(creditLots.bucket, params.bucket),
        gt(creditLots.remainingCredits, 0),
      ];
      if (params.bucket === 'bonus') {
        lotConds.push(or(isNull(creditLots.expiresAt), gt(creditLots.expiresAt, now))!);
      }
      const lots = await tx
        .select()
        .from(creditLots)
        .where(and(...lotConds))
        .orderBy(asc(creditLots.createdAt))
        .for('update');

      let rem = absDelta;
      let drained = 0;
      const allocs: CreditLotAllocation[] = [];
      for (const lot of lots) {
        if (rem <= 0) break;
        const take = Math.min(lot.remainingCredits, rem);
        await tx
          .update(creditLots)
          .set({ remainingCredits: lot.remainingCredits - take })
          .where(eq(creditLots.id, lot.id));
        rem -= take;
        drained += take;
        allocs.push({
          lotId: lot.id,
          bucket: params.bucket,
          amount: take,
          originalExpiresAt: lot.expiresAt ? lot.expiresAt.toISOString() : null,
        });
      }

      const nextPaid = params.bucket === 'paid' ? acc.paidBalance - absDelta : acc.paidBalance;
      const nextBonus =
        params.bucket === 'bonus' ? Math.max(0, acc.bonusBalance - drained) : acc.bonusBalance;
      const actualDeltaPaid = nextPaid - acc.paidBalance;
      const actualDeltaBonus = nextBonus - acc.bonusBalance;

      await tx
        .update(creditAccounts)
        .set({ paidBalance: nextPaid, bonusBalance: nextBonus, updatedAt: now })
        .where(eq(creditAccounts.userId, params.userId));

      const [entryRow] = await tx
        .insert(creditLedgerEntries)
        .values({
          userId: params.userId,
          idempotencyKey: scopedKey,
          entryType: 'ops_adjustment',
          deltaPaid: actualDeltaPaid,
          deltaBonus: actualDeltaBonus,
          paidBalanceAfter: nextPaid,
          bonusBalanceAfter: nextBonus,
          refType: 'ops',
          refId: params.idempotencyKey,
          lotAllocations: allocs,
          metadata: { reason: params.reason, requestedDelta: delta },
        })
        .returning();
      return { idempotent: false, entry: mapLedgerRow(entryRow) };
    });
  }

  return withUserCreditLock(params.userId, async () => {
    const m = creditsMem();
    const existing = m.ledger.get(scopedKey);
    if (existing) return { idempotent: true, entry: existing };

    const acc = getOrInitMemAccount(params.userId);
    const lots = [...m.lots.values()]
      .filter((l) => {
        if (l.userId !== params.userId || l.bucket !== params.bucket || l.remainingCredits <= 0) return false;
        if (params.bucket === 'bonus' && l.expiresAt && l.expiresAt <= now) return false;
        return true;
      })
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

    let rem = absDelta;
    let drained = 0;
    const allocs: CreditLotAllocation[] = [];
    for (const lot of lots) {
      if (rem <= 0) break;
      const take = Math.min(lot.remainingCredits, rem);
      lot.remainingCredits -= take;
      rem -= take;
      drained += take;
      allocs.push({
        lotId: lot.id,
        bucket: params.bucket,
        amount: take,
        originalExpiresAt: lot.expiresAt ? lot.expiresAt.toISOString() : null,
      });
    }

    const prevPaid = acc.paidBalance;
    const prevBonus = acc.bonusBalance;
    if (params.bucket === 'paid') acc.paidBalance -= absDelta;
    else acc.bonusBalance = Math.max(0, acc.bonusBalance - drained);
    acc.updatedAt = now;

    const entry: StoredCreditLedgerEntry = {
      id: randomUUID(),
      userId: params.userId,
      idempotencyKey: scopedKey,
      entryType: 'ops_adjustment',
      deltaPaid: acc.paidBalance - prevPaid,
      deltaBonus: acc.bonusBalance - prevBonus,
      paidBalanceAfter: acc.paidBalance,
      bonusBalanceAfter: acc.bonusBalance,
      refType: 'ops',
      refId: params.idempotencyKey,
      lotAllocations: allocs,
      metadata: { reason: params.reason, requestedDelta: delta },
      createdAt: now,
    };
    m.ledger.set(entry.idempotencyKey, entry);
    return { idempotent: false, entry };
  });
}

/**
 * Purges user credits on full account deletion while RETAINING signup_bonus_claims.email_hash.
 * Always writes an audit entry if non-zero balance (positive OR negative) is cleared.
 */
export async function purgeCreditsForDeletedUser(
  userId: string,
  redactedEmail: string | null,
  opts?: { blockIfDebtOrDispute?: boolean },
): Promise<{ purged: true } | { purged: false; blockedByDebtOrDispute: true }> {
  const now = new Date();
  const db = getDb();

  if (db) {
    return db.transaction(async (txRaw) => {
      const tx = txRaw as unknown as NonNullable<DbLike>;
      // Canonical lock order: lock user's topup_orders FIRST (deterministic id ASC), then credit_accounts!
      const lockedTopups = await tx
        .select({ id: topupOrders.id, paymentStatus: topupOrders.paymentStatus })
        .from(topupOrders)
        .where(eq(topupOrders.userId, userId))
        .orderBy(asc(topupOrders.id))
        .for('update');

      const accRows = await tx
        .select()
        .from(creditAccounts)
        .where(eq(creditAccounts.userId, userId))
        .for('update');

      if (opts?.blockIfDebtOrDispute) {
        if (
          (accRows[0]?.paidBalance ?? 0) < 0 ||
          lockedTopups.some((t) => t.paymentStatus === 'disputed_open')
        ) {
          return { purged: false as const, blockedByDebtOrDispute: true as const };
        }
      }

      await tx
        .update(signupBonusClaims)
        .set({ userId: null })
        .where(eq(signupBonusClaims.userId, userId));

      if (redactedEmail) {
        await tx
          .update(topupOrders)
          .set({ email: redactedEmail, updatedAt: now })
          .where(eq(topupOrders.userId, userId));
      }

      if (accRows[0]) {
        const acc = accRows[0];
        await tx
          .update(creditLots)
          .set({ remainingCredits: 0, expiredAt: now })
          .where(and(eq(creditLots.userId, userId), gt(creditLots.remainingCredits, 0)));
        await tx
          .update(creditAccounts)
          .set({ paidBalance: 0, bonusBalance: 0, updatedAt: now })
          .where(eq(creditAccounts.userId, userId));
        if (acc.paidBalance !== 0 || acc.bonusBalance !== 0) {
          await tx
            .insert(creditLedgerEntries)
            .values({
              userId,
              idempotencyKey: `account_deleted:${userId}:${now.getTime()}`,
              entryType: 'account_deleted',
              deltaPaid: -acc.paidBalance,
              deltaBonus: -acc.bonusBalance,
              paidBalanceAfter: 0,
              bonusBalanceAfter: 0,
              refType: 'user',
              refId: userId,
              lotAllocations: [],
              metadata: { clearedDebt: acc.paidBalance < 0 },
            })
            .onConflictDoNothing();
        }
      }
      return { purged: true as const };
    });
  }

  return withUserCreditLock(userId, async () => {
    const m = creditsMem();
    if (opts?.blockIfDebtOrDispute) {
      if ((m.accounts.get(userId)?.paidBalance ?? 0) < 0) {
        return { purged: false as const, blockedByDebtOrDispute: true as const };
      }
      for (const t of m.topups.values()) {
        if (t.userId === userId && t.paymentStatus === 'disputed_open') {
          return { purged: false as const, blockedByDebtOrDispute: true as const };
        }
      }
    }

    for (const c of m.signupClaims.values()) {
      if (c.userId === userId) c.userId = null;
    }
    if (redactedEmail) {
      for (const t of m.topups.values()) {
        if (t.userId === userId) {
          t.email = redactedEmail;
          t.updatedAt = now;
        }
      }
    }
    const acc = m.accounts.get(userId);
    if (acc) {
      const prevPaid = acc.paidBalance;
      const prevBonus = acc.bonusBalance;
      for (const lot of m.lots.values()) {
        if (lot.userId === userId && lot.remainingCredits > 0) {
          lot.remainingCredits = 0;
          lot.expiredAt = now;
        }
      }
      acc.paidBalance = 0;
      acc.bonusBalance = 0;
      acc.updatedAt = now;
      if (prevPaid !== 0 || prevBonus !== 0) {
        const key = `account_deleted:${userId}:${now.getTime()}`;
        m.ledger.set(key, {
          id: randomUUID(),
          userId,
          idempotencyKey: key,
          entryType: 'account_deleted',
          deltaPaid: -prevPaid,
          deltaBonus: -prevBonus,
          paidBalanceAfter: 0,
          bonusBalanceAfter: 0,
          refType: 'user',
          refId: userId,
          lotAllocations: [],
          metadata: { clearedDebt: prevPaid < 0 },
          createdAt: now,
        });
      }
    }
    return { purged: true as const };
  });
}

/**
 * Checks whether a top-up's paid & bonus lots are completely unspent (for ops refund guard).
 */
export async function areTopupLotsUnspent(topupOrderId: string): Promise<boolean> {
  const db = getDb();
  if (db) {
    const rows = await db
      .select({
        initialCredits: creditLots.initialCredits,
        remainingCredits: creditLots.remainingCredits,
      })
      .from(creditLots)
      .where(
        and(
          eq(creditLots.sourceId, topupOrderId),
          or(eq(creditLots.sourceType, 'topup_paid'), eq(creditLots.sourceType, 'topup_bonus')),
        ),
      );
    if (rows.length === 0) return false;
    return rows.every((r) => r.remainingCredits === r.initialCredits);
  }
  const matched = [...creditsMem().lots.values()].filter(
    (l) =>
      l.sourceId === topupOrderId &&
      (l.sourceType === 'topup_paid' || l.sourceType === 'topup_bonus'),
  );
  if (matched.length === 0) return false;
  return matched.every((l) => l.remainingCredits === l.initialCredits);
}
