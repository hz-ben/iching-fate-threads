import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { topupOrders } from '@/db/schema';
import type { NormalizedPaymentEvent, PaymentProviderName } from '@/lib/payments/types';
import { creditsMem, type TopupOrderMem } from './ledger';

export type StoredTopupOrder = TopupOrderMem;

const gTopup = globalThis as unknown as { __ichingTopupLocks?: Map<string, Promise<void>> };
export async function withTopupLock<T>(topupOrderId: string, fn: () => Promise<T>): Promise<T> {
  if (!gTopup.__ichingTopupLocks) gTopup.__ichingTopupLocks = new Map();
  const locks = gTopup.__ichingTopupLocks;
  const prev = locks.get(topupOrderId) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => next);
  locks.set(topupOrderId, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(topupOrderId) === chained) locks.delete(topupOrderId);
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isUuid(val: string | undefined | null): val is string {
  return Boolean(val && UUID_RE.test(val));
}

function mapTopupRow(row: typeof topupOrders.$inferSelect): StoredTopupOrder {
  return {
    id: row.id,
    userId: row.userId,
    email: row.email,
    kind: row.kind as 'pack' | 'direct_shortfall',
    packCode: row.packCode ?? null,
    paymentProvider: row.paymentProvider as PaymentProviderName,
    providerCheckoutId: row.providerCheckoutId ?? null,
    providerPaymentId: row.providerPaymentId ?? null,
    amountCents: row.amountCents,
    refundedCents: row.refundedCents,
    currency: row.currency,
    baseCredits: row.baseCredits,
    bonusCredits: row.bonusCredits,
    bonusExpiresInDays: row.bonusExpiresInDays ?? null,
    paymentStatus: row.paymentStatus as StoredTopupOrder['paymentStatus'],
    creditStatus: row.creditStatus as StoredTopupOrder['creditStatus'],
    targetOrderId: row.targetOrderId ?? null,
    fulfilledOrderId: row.fulfilledOrderId ?? null,
    allowExistingBalance: row.allowExistingBalance,
    autoPurchaseError: row.autoPurchaseError ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function createTopupOrder(params: {
  userId: string;
  email: string;
  kind: 'pack' | 'direct_shortfall';
  packCode?: string | null;
  paymentProvider: PaymentProviderName;
  amountCents: number;
  currency?: string;
  baseCredits: number;
  bonusCredits?: number;
  bonusExpiresInDays?: number | null;
  targetOrderId?: string | null;
  allowExistingBalance?: boolean;
}): Promise<StoredTopupOrder> {
  const now = new Date();
  const currency = (params.currency ?? 'usd').toLowerCase();
  const bonusCredits = params.kind === 'direct_shortfall' ? 0 : Math.max(0, params.bonusCredits ?? 0);
  const db = getDb();

  if (db) {
    const [row] = await db
      .insert(topupOrders)
      .values({
        userId: params.userId,
        email: params.email.trim().toLowerCase(),
        kind: params.kind,
        packCode: params.packCode ?? null,
        paymentProvider: params.paymentProvider,
        amountCents: params.amountCents,
        currency,
        baseCredits: params.baseCredits,
        bonusCredits,
        bonusExpiresInDays: params.bonusExpiresInDays ?? null,
        targetOrderId: params.targetOrderId ?? null,
        allowExistingBalance: Boolean(params.allowExistingBalance),
      })
      .returning();
    return mapTopupRow(row);
  }

  const row: StoredTopupOrder = {
    id: randomUUID(),
    userId: params.userId,
    email: params.email.trim().toLowerCase(),
    kind: params.kind,
    packCode: params.packCode ?? null,
    paymentProvider: params.paymentProvider,
    providerCheckoutId: null,
    providerPaymentId: null,
    amountCents: params.amountCents,
    refundedCents: 0,
    currency,
    baseCredits: params.baseCredits,
    bonusCredits,
    bonusExpiresInDays: params.bonusExpiresInDays ?? null,
    paymentStatus: 'unpaid',
    creditStatus: 'pending',
    targetOrderId: params.targetOrderId ?? null,
    fulfilledOrderId: null,
    allowExistingBalance: Boolean(params.allowExistingBalance),
    autoPurchaseError: null,
    createdAt: now,
    updatedAt: now,
  };
  creditsMem().topups.set(row.id, row);
  return row;
}

export async function attachTopupProviderCheckout(
  topupOrderId: string,
  providerCheckoutId: string,
): Promise<void> {
  const now = new Date();
  const db = getDb();
  if (db) {
    await db
      .update(topupOrders)
      .set({ providerCheckoutId, updatedAt: now })
      .where(eq(topupOrders.id, topupOrderId));
    return;
  }
  const t = creditsMem().topups.get(topupOrderId);
  if (t) {
    t.providerCheckoutId = providerCheckoutId;
    t.updatedAt = now;
  }
}

export async function getTopupOrderById(
  topupOrderId: string,
  tx?: ReturnType<typeof getDb>,
): Promise<StoredTopupOrder | null> {
  if (!isUuid(topupOrderId)) return null;
  const db = tx ?? getDb();
  if (db) {
    const rows = await db
      .select()
      .from(topupOrders)
      .where(eq(topupOrders.id, topupOrderId))
      .limit(1);
    return rows[0] ? mapTopupRow(rows[0]) : null;
  }
  return creditsMem().topups.get(topupOrderId) ?? null;
}

export async function getTopupOrderByTargetOrderId(
  targetOrderId: string,
): Promise<StoredTopupOrder | null> {
  if (!isUuid(targetOrderId)) return null;
  const db = getDb();
  if (db) {
    const rows = await db
      .select()
      .from(topupOrders)
      .where(eq(topupOrders.targetOrderId, targetOrderId))
      .limit(1);
    return rows[0] ? mapTopupRow(rows[0]) : null;
  }
  for (const t of creditsMem().topups.values()) {
    if (t.targetOrderId === targetOrderId) return t;
  }
  return null;
}

export async function listTopupOrdersByUser(userId: string, limit = 20): Promise<StoredTopupOrder[]> {
  const db = getDb();
  if (db) {
    const rows = await db
      .select()
      .from(topupOrders)
      .where(
        and(
          eq(topupOrders.userId, userId),
          // Hide unverified guest unpaid direct_shortfall topups so spam cannot pollute victim feeds
          or(
            eq(topupOrders.kind, 'pack'),
            eq(topupOrders.allowExistingBalance, true),
            sql`${topupOrders.paymentStatus} <> 'unpaid'`,
          ),
        ),
      )
      .orderBy(desc(topupOrders.createdAt))
      .limit(limit);
    return rows.map(mapTopupRow);
  }
  return [...creditsMem().topups.values()]
    .filter((t) => {
      if (t.userId !== userId) return false;
      if (t.kind === 'direct_shortfall' && !t.allowExistingBalance && t.paymentStatus === 'unpaid') {
        return false;
      }
      return true;
    })
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, limit);
}

export async function saveTopupOrderRow(
  t: StoredTopupOrder,
  tx?: ReturnType<typeof getDb>,
): Promise<void> {
  t.updatedAt = new Date();
  const db = tx ?? getDb();
  if (db) {
    await db
      .update(topupOrders)
      .set({
        providerCheckoutId: t.providerCheckoutId,
        providerPaymentId: t.providerPaymentId,
        refundedCents: t.refundedCents,
        paymentStatus: t.paymentStatus,
        creditStatus: t.creditStatus,
        fulfilledOrderId: t.fulfilledOrderId,
        autoPurchaseError: t.autoPurchaseError,
        updatedAt: t.updatedAt,
      })
      .where(eq(topupOrders.id, t.id));
    return;
  }
  creditsMem().topups.set(t.id, t);
}

export async function resolveTopupOrderForPaymentEvent(
  ev: NormalizedPaymentEvent,
): Promise<StoredTopupOrder | null> {
  if (isUuid(ev.topupOrderIdHint)) {
    const hit = await getTopupOrderById(ev.topupOrderIdHint);
    if (hit) return hit;
  }
  if (isUuid(ev.orderIdHint)) {
    const byId = await getTopupOrderById(ev.orderIdHint);
    if (byId) return byId;
    const byTarget = await getTopupOrderByTargetOrderId(ev.orderIdHint);
    if (byTarget) return byTarget;
    // Explicit orderIdHint belongs to a different (non-topup) order: do NOT silently hijack by providerPaymentId/providerCheckoutId!
    return null;
  }
  const db = getDb();
  const isStripeCompatible = ev.provider === 'stripe' || ev.provider === 'demo';
  if (db) {
    if (ev.providerPaymentId) {
      const cond = isStripeCompatible
        ? and(inArray(topupOrders.paymentProvider, ['stripe', 'demo']), eq(topupOrders.providerPaymentId, ev.providerPaymentId))
        : and(eq(topupOrders.paymentProvider, ev.provider), eq(topupOrders.providerPaymentId, ev.providerPaymentId));
      const rows = await db.select().from(topupOrders).where(cond).limit(1);
      if (rows[0]) return mapTopupRow(rows[0]);
    }
    if (ev.providerCheckoutId) {
      const cond = isStripeCompatible
        ? and(inArray(topupOrders.paymentProvider, ['stripe', 'demo']), eq(topupOrders.providerCheckoutId, ev.providerCheckoutId))
        : and(eq(topupOrders.paymentProvider, ev.provider), eq(topupOrders.providerCheckoutId, ev.providerCheckoutId));
      const rows = await db.select().from(topupOrders).where(cond).limit(1);
      if (rows[0]) return mapTopupRow(rows[0]);
    }
    return null;
  }

  for (const t of creditsMem().topups.values()) {
    const providerCompatible =
      t.paymentProvider === ev.provider ||
      (isStripeCompatible && (t.paymentProvider === 'stripe' || t.paymentProvider === 'demo'));
    if (!providerCompatible) continue;
    if (ev.providerPaymentId && t.providerPaymentId === ev.providerPaymentId) return t;
    if (ev.providerCheckoutId && t.providerCheckoutId === ev.providerCheckoutId) return t;
  }
  return null;
}

export async function markTopupRefundRequested(topupOrderId: string): Promise<StoredTopupOrder | null> {
  const now = new Date();
  const db = getDb();
  if (db) {
    const rows = await db
      .update(topupOrders)
      .set({ paymentStatus: 'refund_requested', updatedAt: now })
      .where(
        and(
          eq(topupOrders.id, topupOrderId),
          inArray(topupOrders.paymentStatus, ['paid', 'partially_refunded', 'disputed_won']),
        ),
      )
      .returning();
    if (rows[0]) return mapTopupRow(rows[0]);
    return getTopupOrderById(topupOrderId);
  }
  return withTopupLock(topupOrderId, async () => {
    const t = creditsMem().topups.get(topupOrderId);
    if (!t) return null;
    if (
      t.paymentStatus === 'paid' ||
      t.paymentStatus === 'partially_refunded' ||
      t.paymentStatus === 'disputed_won'
    ) {
      t.paymentStatus = 'refund_requested';
      t.updatedAt = now;
    }
    return t;
  });
}

export async function tryAcquireTopupRefundAttempt(
  topupOrderId: string,
): Promise<
  | { acquired: true; prevPaymentStatus: 'paid' | 'partially_refunded' | 'disputed_won'; topup: StoredTopupOrder }
  | { acquired: false; topup: StoredTopupOrder | null }
> {
  const now = new Date();
  const db = getDb();
  if (db) {
    return db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM topup_orders WHERE id = ${topupOrderId} FOR UPDATE`);
      const current = await getTopupOrderById(topupOrderId, tx as unknown as ReturnType<typeof getDb>);
      if (
        !current ||
        (current.paymentStatus !== 'paid' &&
          current.paymentStatus !== 'partially_refunded' &&
          current.paymentStatus !== 'disputed_won')
      ) {
        return { acquired: false as const, topup: current };
      }
      const prevPaymentStatus = current.paymentStatus;
      const [updated] = await tx
        .update(topupOrders)
        .set({ paymentStatus: 'refund_requested', updatedAt: now })
        .where(eq(topupOrders.id, topupOrderId))
        .returning();
      return { acquired: true as const, prevPaymentStatus, topup: mapTopupRow(updated) };
    });
  }

  return withTopupLock(topupOrderId, async () => {
    const current = creditsMem().topups.get(topupOrderId) ?? null;
    if (
      !current ||
      (current.paymentStatus !== 'paid' &&
        current.paymentStatus !== 'partially_refunded' &&
        current.paymentStatus !== 'disputed_won')
    ) {
      return { acquired: false, topup: current };
    }
    const prevPaymentStatus = current.paymentStatus;
    current.paymentStatus = 'refund_requested';
    current.updatedAt = now;
    return { acquired: true, prevPaymentStatus, topup: { ...current } };
  });
}

export async function revertTopupRefundAttempt(
  topupOrderId: string,
  prevPaymentStatus: 'paid' | 'partially_refunded' | 'disputed_won',
): Promise<void> {
  const now = new Date();
  const db = getDb();
  if (db) {
    await db
      .update(topupOrders)
      .set({ paymentStatus: prevPaymentStatus, updatedAt: now })
      .where(and(eq(topupOrders.id, topupOrderId), eq(topupOrders.paymentStatus, 'refund_requested')));
    return;
  }
  await withTopupLock(topupOrderId, async () => {
    const t = creditsMem().topups.get(topupOrderId);
    if (t && t.paymentStatus === 'refund_requested') {
      t.paymentStatus = prevPaymentStatus;
      t.updatedAt = now;
    }
  });
}

export async function checkTopupCheckoutIdConflict(
  provider: PaymentProviderName,
  providerCheckoutId: string,
  excludeTopupId: string | null,
  tx?: ReturnType<typeof getDb>,
): Promise<string | null> {
  const db = tx ?? getDb();
  if (db) {
    const rows = await db
      .select({ id: topupOrders.id })
      .from(topupOrders)
      .where(and(eq(topupOrders.paymentProvider, provider), eq(topupOrders.providerCheckoutId, providerCheckoutId)))
      .limit(1);
    return rows[0] && rows[0].id !== excludeTopupId ? rows[0].id : null;
  }
  for (const other of creditsMem().topups.values()) {
    if (other.id !== excludeTopupId && other.paymentProvider === provider && other.providerCheckoutId === providerCheckoutId) {
      return other.id;
    }
  }
  return null;
}

export async function checkTopupPaymentIdConflict(
  provider: PaymentProviderName,
  providerPaymentId: string,
  excludeTopupId: string | null,
  tx?: ReturnType<typeof getDb>,
): Promise<string | null> {
  const db = tx ?? getDb();
  if (db) {
    const rows = await db
      .select({ id: topupOrders.id })
      .from(topupOrders)
      .where(and(eq(topupOrders.paymentProvider, provider), eq(topupOrders.providerPaymentId, providerPaymentId)))
      .limit(1);
    return rows[0] && rows[0].id !== excludeTopupId ? rows[0].id : null;
  }
  for (const other of creditsMem().topups.values()) {
    if (other.id !== excludeTopupId && other.paymentProvider === provider && other.providerPaymentId === providerPaymentId) {
      return other.id;
    }
  }
  return null;
}

export async function getTopupOrderByPaymentOrCheckout(
  provider: PaymentProviderName,
  id: string,
): Promise<StoredTopupOrder | null> {
  const db = getDb();
  if (db) {
    const rows = await db
      .select()
      .from(topupOrders)
      .where(
        and(
          eq(topupOrders.paymentProvider, provider),
          or(eq(topupOrders.providerPaymentId, id), eq(topupOrders.providerCheckoutId, id)),
        ),
      )
      .limit(1);
    return rows[0] ? mapTopupRow(rows[0]) : null;
  }
  for (const t of creditsMem().topups.values()) {
    if (t.paymentProvider === provider && (t.providerPaymentId === id || t.providerCheckoutId === id)) {
      return t;
    }
  }
  return null;
}
