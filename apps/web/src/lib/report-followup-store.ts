import { randomUUID } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { orders, reportFollowups } from '@/db/schema';
import type { Locale } from './i18n';

export const FREE_FOLLOWUPS_PER_ORDER = 1;
export const FOLLOWUP_PRICE_CREDITS = 100;
export const MAX_FOLLOWUPS_PER_ORDER = 20;

export interface ReportFollowupKeyPoint {
  label: string;
  detail: string;
}

export interface ReportFollowupAnswer {
  headlineConclusion?: string;
  directAnswer: string;
  keyPoints?: ReportFollowupKeyPoint[];
  watchouts?: string[];
  evidenceBasis: string[];
  practicalNextSteps: string[];
  reflectionPrompt: string;
  disclaimer: string;
}

export interface StoredReportFollowup {
  id: string;
  orderId: string;
  userId: string | null;
  questionText: string;
  answer: ReportFollowupAnswer | null;
  locale: Locale;
  creditsCharged: number;
  billingMode: 'free_included' | 'credits';
  status: 'pending' | 'ready' | 'failed';
  model: string;
  createdAt: Date;
}

export type ReserveFollowupResult =
  | {
      ok: true;
      followup: StoredReportFollowup;
      priorReadyFollowups: StoredReportFollowup[];
    }
  | {
      ok: false;
      reason: 'order_deleted' | 'limit_reached' | 'sign_in_required';
    };

const g = globalThis as unknown as {
  __ichingReportFollowupsMem?: Map<string, StoredReportFollowup[]>;
  __ichingReportFollowupLocks?: Map<string, Promise<void>>;
};

function mem(): Map<string, StoredReportFollowup[]> {
  if (!g.__ichingReportFollowupsMem) {
    g.__ichingReportFollowupsMem = new Map();
  }
  return g.__ichingReportFollowupsMem;
}

function orderLocks(): Map<string, Promise<void>> {
  if (!g.__ichingReportFollowupLocks) {
    g.__ichingReportFollowupLocks = new Map();
  }
  return g.__ichingReportFollowupLocks;
}

async function withOrderFollowupLock<T>(orderId: string, fn: () => Promise<T>): Promise<T> {
  const locks = orderLocks();
  const prev = locks.get(orderId) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => next);
  locks.set(orderId, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(orderId) === chained) {
      locks.delete(orderId);
    }
  }
}

export function __resetReportFollowupsMemoryForTests(): void {
  mem().clear();
  orderLocks().clear();
}

function mapPgRow(row: typeof reportFollowups.$inferSelect): StoredReportFollowup {
  const status =
    row.status === 'pending' ? 'pending' : row.status === 'failed' ? 'failed' : 'ready';
  return {
    id: row.id,
    orderId: row.orderId,
    userId: row.userId,
    questionText: row.questionText,
    answer: (row.answerJson as ReportFollowupAnswer | null) ?? null,
    locale: row.locale === 'zh' ? 'zh' : 'en',
    creditsCharged: row.creditsCharged,
    billingMode: row.billingMode === 'credits' ? 'credits' : 'free_included',
    status,
    model: row.model,
    createdAt: row.createdAt,
  };
}

export async function listReportFollowupsByOrderId(orderId: string): Promise<StoredReportFollowup[]> {
  const db = getDb();
  if (db) {
    const rows = await db
      .select()
      .from(reportFollowups)
      .where(eq(reportFollowups.orderId, orderId))
      .orderBy(asc(reportFollowups.createdAt));
    return rows.map(mapPgRow);
  }
  return [...(mem().get(orderId) ?? [])];
}

/**
 * Atomically reserves a follow-up slot ('pending') before spending Credits or invoking LLM.
 * Prevents concurrent POST races from granting multiple free follow-ups or exceeding MAX_FOLLOWUPS_PER_ORDER.
 */
export async function reserveReportFollowupSlot(params: {
  id?: string;
  orderId: string;
  userId: string | null;
  questionText: string;
  locale: Locale;
  canAskPaid: boolean;
  isOrderDeleted?: () => Promise<boolean>;
}): Promise<ReserveFollowupResult> {
  const id = params.id ?? randomUUID();
  const now = new Date();
  const db = getDb();

  if (db) {
    return db.transaction(async (tx) => {
      const [orderRow] = await tx
        .select({ id: orders.id, deletedAt: orders.deletedAt })
        .from(orders)
        .where(eq(orders.id, params.orderId))
        .for('update');
      if (!orderRow || orderRow.deletedAt) {
        return { ok: false as const, reason: 'order_deleted' as const };
      }

      const existingRows = await tx
        .select()
        .from(reportFollowups)
        .where(eq(reportFollowups.orderId, params.orderId))
        .orderBy(asc(reportFollowups.createdAt));
      const existing = existingRows.map(mapPgRow);
      const active = existing.filter((f) => f.status === 'ready' || f.status === 'pending');

      if (active.length >= MAX_FOLLOWUPS_PER_ORDER) {
        return { ok: false as const, reason: 'limit_reached' as const };
      }

      const freeActiveCount = active.filter((f) => f.billingMode === 'free_included').length;
      const isFreeIncluded = freeActiveCount < FREE_FOLLOWUPS_PER_ORDER;
      if (!isFreeIncluded && !params.canAskPaid) {
        return { ok: false as const, reason: 'sign_in_required' as const };
      }

      const billingMode: 'free_included' | 'credits' = isFreeIncluded ? 'free_included' : 'credits';
      const creditsCharged = isFreeIncluded ? 0 : FOLLOWUP_PRICE_CREDITS;

      const [inserted] = await tx
        .insert(reportFollowups)
        .values({
          id,
          orderId: params.orderId,
          userId: params.userId,
          questionText: params.questionText,
          answerJson: null,
          locale: params.locale,
          creditsCharged,
          billingMode,
          status: 'pending',
          model: 'pending',
          createdAt: now,
        })
        .returning();

      return {
        ok: true as const,
        followup: mapPgRow(inserted),
        priorReadyFollowups: existing.filter((f) => f.status === 'ready'),
      };
    });
  }

  return withOrderFollowupLock(params.orderId, async () => {
    if (params.isOrderDeleted && (await params.isOrderDeleted())) {
      return { ok: false as const, reason: 'order_deleted' as const };
    }

    const existing = mem().get(params.orderId) ?? [];
    const active = existing.filter((f) => f.status === 'ready' || f.status === 'pending');
    if (active.length >= MAX_FOLLOWUPS_PER_ORDER) {
      return { ok: false as const, reason: 'limit_reached' as const };
    }

    const freeActiveCount = active.filter((f) => f.billingMode === 'free_included').length;
    const isFreeIncluded = freeActiveCount < FREE_FOLLOWUPS_PER_ORDER;
    if (!isFreeIncluded && !params.canAskPaid) {
      return { ok: false as const, reason: 'sign_in_required' as const };
    }

    const billingMode: 'free_included' | 'credits' = isFreeIncluded ? 'free_included' : 'credits';
    const creditsCharged = isFreeIncluded ? 0 : FOLLOWUP_PRICE_CREDITS;

    const stored: StoredReportFollowup = {
      id,
      orderId: params.orderId,
      userId: params.userId,
      questionText: params.questionText,
      answer: null,
      locale: params.locale,
      creditsCharged,
      billingMode,
      status: 'pending',
      model: 'pending',
      createdAt: now,
    };
    const priorReadyFollowups = existing.filter((f) => f.status === 'ready');
    existing.push(stored);
    mem().set(params.orderId, existing);
    return {
      ok: true as const,
      followup: stored,
      priorReadyFollowups,
    };
  });
}

/**
 * Transitions a reserved 'pending' follow-up to 'ready' after re-verifying the order was not deleted mid-flight.
 */
export async function finalizeReportFollowupReady(params: {
  id: string;
  orderId: string;
  answer: ReportFollowupAnswer;
  model: string;
  isOrderDeleted?: () => Promise<boolean>;
}): Promise<{ ok: true; followup: StoredReportFollowup } | { ok: false; reason: 'order_deleted' | 'not_found' }> {
  const db = getDb();
  if (db) {
    return db.transaction(async (tx) => {
      const [orderRow] = await tx
        .select({ id: orders.id, deletedAt: orders.deletedAt })
        .from(orders)
        .where(eq(orders.id, params.orderId))
        .for('update');
      if (!orderRow || orderRow.deletedAt) {
        await tx.delete(reportFollowups).where(eq(reportFollowups.id, params.id));
        return { ok: false as const, reason: 'order_deleted' as const };
      }

      const [updated] = await tx
        .update(reportFollowups)
        .set({
          answerJson: params.answer as unknown as Record<string, unknown>,
          model: params.model,
          status: 'ready',
        })
        .where(and(eq(reportFollowups.id, params.id), eq(reportFollowups.orderId, params.orderId)))
        .returning();
      if (!updated) {
        return { ok: false as const, reason: 'not_found' as const };
      }
      return { ok: true as const, followup: mapPgRow(updated) };
    });
  }

  return withOrderFollowupLock(params.orderId, async () => {
    if (params.isOrderDeleted && (await params.isOrderDeleted())) {
      const list = mem().get(params.orderId);
      if (list) {
        mem().set(
          params.orderId,
          list.filter((f) => f.id !== params.id),
        );
      }
      return { ok: false as const, reason: 'order_deleted' as const };
    }
    const list = mem().get(params.orderId) ?? [];
    const target = list.find((f) => f.id === params.id);
    if (!target) {
      return { ok: false as const, reason: 'not_found' as const };
    }
    target.answer = params.answer;
    target.model = params.model;
    target.status = 'ready';
    return { ok: true as const, followup: target };
  });
}

/**
 * Releases a 'pending' reservation when spend or LLM generation fails so the slot is not stuck.
 */
export async function markReportFollowupFailed(params: {
  id: string;
  orderId: string;
  removeRow?: boolean;
}): Promise<void> {
  const db = getDb();
  if (db) {
    if (params.removeRow) {
      await db
        .delete(reportFollowups)
        .where(and(eq(reportFollowups.id, params.id), eq(reportFollowups.orderId, params.orderId)));
    } else {
      await db
        .update(reportFollowups)
        .set({ status: 'failed' })
        .where(and(eq(reportFollowups.id, params.id), eq(reportFollowups.orderId, params.orderId)));
    }
    return;
  }

  await withOrderFollowupLock(params.orderId, async () => {
    const list = mem().get(params.orderId);
    if (!list) return;
    if (params.removeRow) {
      mem().set(
        params.orderId,
        list.filter((f) => f.id !== params.id),
      );
    } else {
      const target = list.find((f) => f.id === params.id);
      if (target) target.status = 'failed';
    }
  });
}

export async function insertReportFollowup(params: {
  id?: string;
  orderId: string;
  userId: string | null;
  questionText: string;
  answer: ReportFollowupAnswer | null;
  locale: Locale;
  creditsCharged: number;
  billingMode: 'free_included' | 'credits';
  status: 'pending' | 'ready' | 'failed';
  model: string;
}): Promise<StoredReportFollowup> {
  const id = params.id ?? randomUUID();
  const now = new Date();
  const db = getDb();
  if (db) {
    const [row] = await db
      .insert(reportFollowups)
      .values({
        id,
        orderId: params.orderId,
        userId: params.userId,
        questionText: params.questionText,
        answerJson: params.answer as unknown as Record<string, unknown> | null,
        locale: params.locale,
        creditsCharged: params.creditsCharged,
        billingMode: params.billingMode,
        status: params.status,
        model: params.model,
        createdAt: now,
      })
      .returning();
    return mapPgRow(row);
  }

  const stored: StoredReportFollowup = {
    id,
    orderId: params.orderId,
    userId: params.userId,
    questionText: params.questionText,
    answer: params.answer,
    locale: params.locale,
    creditsCharged: params.creditsCharged,
    billingMode: params.billingMode,
    status: params.status,
    model: params.model,
    createdAt: now,
  };
  const list = mem().get(params.orderId) ?? [];
  list.push(stored);
  mem().set(params.orderId, list);
  return stored;
}

export async function deleteReportFollowupsByOrderId(orderId: string): Promise<void> {
  const db = getDb();
  if (db) {
    await db.delete(reportFollowups).where(eq(reportFollowups.orderId, orderId));
    return;
  }
  await withOrderFollowupLock(orderId, async () => {
    mem().delete(orderId);
  });
}

export async function deleteReportFollowupsByUserId(userId: string): Promise<void> {
  const db = getDb();
  if (db) {
    await db.delete(reportFollowups).where(eq(reportFollowups.userId, userId));
    return;
  }
  for (const [orderId, list] of mem().entries()) {
    const remaining = list.filter((f) => f.userId !== userId);
    if (remaining.length === 0) {
      mem().delete(orderId);
    } else if (remaining.length !== list.length) {
      mem().set(orderId, remaining);
    }
  }
}
