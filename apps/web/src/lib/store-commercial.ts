import { randomBytes, randomUUID } from 'node:crypto';
import type { TimingAlmanacSnapshot } from '@iching/core';
import { and, asc, desc, eq, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import {
  baziCharts,
  emailDeliveries,
  orders,
  paymentRefunds,
  paymentWebhookEvents,
  reportAccessTokens,
  reportJobs,
  stripeEvents,
} from '@/db/schema';
import type { NormalizedPaymentEvent, OrderSource, PaymentProviderName } from './payments/types';
import { getOrderProductType, normalizeProductType, type ReportProductType } from './products';
import {
  REDACTED_CHART_SNAPSHOT,
  REDACTED_EVIDENCE_SNAPSHOT,
  recordAnalyticsEvent,
  sha256Hex,
} from './store';

export type PaymentStatus =
  | 'unpaid'
  | 'paid'
  | 'refund_requested'
  | 'partially_refunded'
  | 'fully_refunded'
  | 'disputed_open'
  | 'disputed_won'
  | 'disputed_lost';

export type EntitlementStatus =
  | 'inactive'
  | 'active'
  | 'suspended_dispute'
  | 'revoked_refund'
  | 'revoked_deleted';

export type ReportJobStatus =
  | 'pending'
  | 'generating'
  | 'validating'
  | 'ready'
  | 'failed_retryable'
  | 'failed_terminal'
  | 'paused_dispute'
  | 'cancelled_entitlement'
  | 'cancelled_deleted';

export interface PaidChapterSubsection {
  heading: string;
  content: string;
}

export interface TimingMonthlyCard {
  index: number; // 1..12
  ganZhi: string;
  jieName: string;
  dateRange: string;
  tenGodLabel: string;
  rhythmTag: 'active_shift' | 'harmony_support' | 'steady_pace';
  focus: string;
  precaution: string;
}

export interface PaidReportChapter {
  chapter: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  title: string;
  coreTakeaway?: string;
  evidenceAnchors?: string[];
  body: string;
  subsections?: PaidChapterSubsection[];
  monthlyCards?: TimingMonthlyCard[];
  actionableAdvice?: string[];
  reflectionQuestions?: string[];
}

export interface PaidReportContent {
  headline: string;
  lockedFreeProfileId: string;
  rulesetVersion: string;
  hourPillarOmitted: boolean;
  productType?: ReportProductType;
  templateVersion?: string;
  almanacSnapshot?: TimingAlmanacSnapshot;
  chapters: PaidReportChapter[];
}

export interface StoredOrder {
  id: string;
  userId: string | null;
  chartId: string;
  freeProfileId: string;
  email: string;
  orderSessionHash: string;
  orderSource: OrderSource;
  productType: ReportProductType;
  paymentProvider: PaymentProviderName | null;
  providerCheckoutId: string | null;
  providerPaymentId: string | null;
  stripeSessionId: string | null;
  stripePaymentIntentId: string | null;
  amountCents: number;
  refundedCents: number;
  currency: string;
  paymentStatus: PaymentStatus;
  entitlementStatus: EntitlementStatus;
  deletedAt: Date | null;
  attribution: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface StoredReportJob {
  id: string;
  orderId: string;
  status: ReportJobStatus;
  leaseOwner: string | null;
  leaseEpoch: number;
  leaseExpiresAt: Date | null;
  nextRetryAt: Date | null;
  attemptCount: number;
  sectionCheckpoints: Record<string, PaidReportChapter>;
  reportContent: PaidReportContent | null;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface StoredReportAccessToken {
  id: string;
  orderId: string;
  tokenHash: string;
  channel: 'browser' | 'email';
  expiresAt: Date;
  revokedAt: Date | null;
  lastAccessedAt: Date | null;
  createdAt: Date;
}

export interface StoredEmailDelivery {
  id: string;
  orderId: string;
  kind: 'report_ready' | 'magic_recovery' | 'privacy_delete_confirm';
  toEmail: string;
  status: 'pending' | 'sending' | 'sent' | 'bounced' | 'failed' | 'cancelled';
  claimExpiresAt: Date | null;
  providerMessageId: string | null;
  attemptCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface StripeNormalizedEvent {
  eventId: string;
  eventType:
    | 'checkout.session.completed'
    | 'charge.refunded'
    | 'charge.dispute.created'
    | 'charge.dispute.closed';
  orderIdHint?: string;
  stripeSessionId?: string;
  stripePaymentIntentId?: string;
  paymentStatus?: string; // e.g. 'paid'
  amountTotalCents?: number;
  currency?: string;
  refundedCentsTotal?: number;
  disputeStatus?: 'won' | 'lost' | string;
}

export type WebhookEventStatus = 'processed' | 'unmatched_retry' | 'ignored' | 'needs_review' | 'dead_letter';

export interface StoredWebhookEvent {
  provider: PaymentProviderName;
  eventId: string;
  eventType: string;
  providerPaymentId: string | null;
  orderIdHint: string | null;
  status: WebhookEventStatus;
  event: NormalizedPaymentEvent;
  receivedAt: Date;
}

export interface StoredPaymentRefund {
  id: string;
  orderId: string;
  provider: PaymentProviderName;
  providerRefundId: string;
  amountCents: number;
  createdAt: Date;
}

// --- In-memory fallback store shared via globalThis ---
interface CommercialMemDb {
  orders: Map<string, StoredOrder>;
  jobs: Map<string, StoredReportJob>; // keyed by orderId
  tokens: Map<string, StoredReportAccessToken>; // keyed by tokenHash
  emails: StoredEmailDelivery[];
  stripeEvents: Map<string, { eventId: string; status: string; event: StripeNormalizedEvent }>;
  webhookEvents: Map<string, StoredWebhookEvent>; // `${provider}:${eventId}`
  refunds: Map<string, StoredPaymentRefund>; // `${provider}:${providerRefundId}`
  orderLocks: Map<string, Promise<void>>;
  deleteConfirmTokens: Map<string, { email: string; orderIds: string[]; expiresAt: Date; usedAt: Date | null }>;
}

const g = globalThis as unknown as { __ichingCommMemDb?: CommercialMemDb };
function cmem(): CommercialMemDb {
  if (!g.__ichingCommMemDb) {
    g.__ichingCommMemDb = {
      orders: new Map(),
      jobs: new Map(),
      tokens: new Map(),
      emails: [],
      stripeEvents: new Map(),
      webhookEvents: new Map(),
      refunds: new Map(),
      orderLocks: new Map(),
      deleteConfirmTokens: new Map(),
    };
  }
  return g.__ichingCommMemDb;
}

export function __resetCommercialMemoryForTests(): void {
  g.__ichingCommMemDb = {
    orders: new Map(),
    jobs: new Map(),
    tokens: new Map(),
    emails: [],
    stripeEvents: new Map(),
    webhookEvents: new Map(),
    refunds: new Map(),
    orderLocks: new Map(),
    deleteConfirmTokens: new Map(),
  };
}

export function __getCommercialMemorySnapshotForTests() {
  const m = cmem();
  return {
    orders: [...m.orders.values()],
    jobs: [...m.jobs.values()],
    tokens: [...m.tokens.values()],
    emails: [...m.emails],
    stripeEvents: [...m.stripeEvents.values()],
    webhookEvents: [...m.webhookEvents.values()],
    refunds: [...m.refunds.values()],
  };
}

function mapOrderRow(row: typeof orders.$inferSelect): StoredOrder {
  const orderSource: OrderSource = (row.orderSource as OrderSource) ?? 'purchase';
  const productType = normalizeProductType(row.productType ?? row.attribution?.productType);
  let paymentProvider = (row.paymentProvider as PaymentProviderName | null) ?? null;
  if (orderSource === 'purchase' && !paymentProvider) {
    paymentProvider = row.stripeSessionId?.startsWith('cs_demo_') ? 'demo' : 'stripe';
  }
  return {
    id: row.id,
    userId: row.userId ?? null,
    chartId: row.chartId,
    freeProfileId: row.freeProfileId,
    email: row.email,
    orderSessionHash: row.orderSessionHash,
    orderSource,
    productType,
    paymentProvider,
    providerCheckoutId: row.providerCheckoutId ?? row.stripeSessionId ?? null,
    providerPaymentId: row.providerPaymentId ?? row.stripePaymentIntentId ?? null,
    stripeSessionId: row.stripeSessionId,
    stripePaymentIntentId: row.stripePaymentIntentId,
    amountCents: row.amountCents,
    refundedCents: row.refundedCents,
    currency: row.currency,
    paymentStatus: row.paymentStatus as PaymentStatus,
    entitlementStatus: row.entitlementStatus as EntitlementStatus,
    deletedAt: row.deletedAt,
    attribution: row.attribution,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapJobRow(row: typeof reportJobs.$inferSelect): StoredReportJob {
  return {
    id: row.id,
    orderId: row.orderId,
    status: row.status as ReportJobStatus,
    leaseOwner: row.leaseOwner,
    leaseEpoch: Number(row.leaseEpoch),
    leaseExpiresAt: row.leaseExpiresAt,
    nextRetryAt: row.nextRetryAt,
    attemptCount: row.attemptCount,
    sectionCheckpoints: (row.sectionCheckpoints ?? {}) as Record<string, PaidReportChapter>,
    reportContent: (row.reportContent ?? null) as PaidReportContent | null,
    lastError: row.lastError,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function createOrder(params: {
  userId?: string | null;
  chartId: string;
  freeProfileId: string;
  email: string;
  orderSessionToken: string;
  orderSource?: OrderSource;
  productType?: ReportProductType;
  paymentProvider?: PaymentProviderName | null;
  amountCents?: number;
  currency?: string;
  attribution?: Record<string, unknown>;
}): Promise<StoredOrder> {
  const amountCents = params.amountCents ?? 1999;
  const currency = params.currency ?? 'usd';
  const orderSessionHash = sha256Hex(params.orderSessionToken);
  const orderSource: OrderSource = params.orderSource ?? 'purchase';
  const productType: ReportProductType =
    params.productType ?? normalizeProductType(params.attribution?.productType);
  const paymentProvider: PaymentProviderName | null =
    orderSource === 'redeem' ? null : (params.paymentProvider ?? 'demo');
  const now = new Date();
  const db = getDb();

  if (db) {
    const [row] = await db
      .insert(orders)
      .values({
        userId: params.userId ?? null,
        chartId: params.chartId,
        freeProfileId: params.freeProfileId,
        email: params.email.trim().toLowerCase(),
        orderSessionHash,
        orderSource,
        productType,
        paymentProvider,
        amountCents,
        currency,
        attribution: params.attribution ?? {},
      })
      .returning();
    return mapOrderRow(row);
  }

  const order: StoredOrder = {
    id: randomUUID(),
    userId: params.userId ?? null,
    chartId: params.chartId,
    freeProfileId: params.freeProfileId,
    email: params.email.trim().toLowerCase(),
    orderSessionHash,
    orderSource,
    productType,
    paymentProvider,
    providerCheckoutId: null,
    providerPaymentId: null,
    stripeSessionId: null,
    stripePaymentIntentId: null,
    amountCents,
    refundedCents: 0,
    currency,
    paymentStatus: 'unpaid',
    entitlementStatus: 'inactive',
    deletedAt: null,
    attribution: params.attribution ?? {},
    createdAt: now,
    updatedAt: now,
  };
  cmem().orders.set(order.id, order);
  return order;
}

export async function attachProviderCheckout(orderId: string, providerCheckoutId: string): Promise<void> {
  const db = getDb();
  const now = new Date();
  if (db) {
    const current = await getOrderById(orderId);
    const syncStripeLegacy =
      current?.paymentProvider === 'stripe' || current?.paymentProvider === 'demo';
    await db
      .update(orders)
      .set({
        providerCheckoutId,
        ...(syncStripeLegacy ? { stripeSessionId: providerCheckoutId } : {}),
        updatedAt: now,
      })
      .where(eq(orders.id, orderId));
    return;
  }
  const o = cmem().orders.get(orderId);
  if (o) {
    o.providerCheckoutId = providerCheckoutId;
    if (o.paymentProvider === 'stripe' || o.paymentProvider === 'demo') {
      o.stripeSessionId = providerCheckoutId;
    }
    o.updatedAt = now;
  }
}

export async function attachStripeSession(orderId: string, stripeSessionId: string): Promise<void> {
  await attachProviderCheckout(orderId, stripeSessionId);
}

export async function getOrderById(
  orderId: string,
  tx?: ReturnType<typeof getDb>,
): Promise<StoredOrder | null> {
  const db = tx ?? getDb();
  if (db) {
    const rows = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    return rows[0] ? mapOrderRow(rows[0]) : null;
  }
  return cmem().orders.get(orderId) ?? null;
}

export async function getReportJobByOrderId(
  orderId: string,
  tx?: ReturnType<typeof getDb>,
): Promise<StoredReportJob | null> {
  const db = tx ?? getDb();
  if (db) {
    const rows = await db.select().from(reportJobs).where(eq(reportJobs.orderId, orderId)).limit(1);
    return rows[0] ? mapJobRow(rows[0]) : null;
  }
  return cmem().jobs.get(orderId) ?? null;
}

export async function getReportJobById(jobId: string): Promise<StoredReportJob | null> {
  const db = getDb();
  if (db) {
    const rows = await db.select().from(reportJobs).where(eq(reportJobs.id, jobId)).limit(1);
    return rows[0] ? mapJobRow(rows[0]) : null;
  }
  for (const job of cmem().jobs.values()) {
    if (job.id === jobId) return job;
  }
  return null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(val: string | undefined): val is string {
  return Boolean(val && UUID_RE.test(val));
}

async function withOrderLock<T>(orderId: string, fn: () => Promise<T>): Promise<T> {
  const locks = cmem().orderLocks;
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

async function resolveOrderForPaymentEvent(ev: NormalizedPaymentEvent): Promise<StoredOrder | null> {
  if (isUuid(ev.orderIdHint)) {
    const o = await getOrderById(ev.orderIdHint);
    if (o) return o;
  }
  const db = getDb();
  const isStripeCompatible = ev.provider === 'stripe' || ev.provider === 'demo';
  if (db) {
    if (ev.providerPaymentId) {
      const pidCond = isStripeCompatible
        ? or(
            and(eq(orders.paymentProvider, ev.provider), eq(orders.providerPaymentId, ev.providerPaymentId)),
            and(inArray(orders.paymentProvider, ['stripe', 'demo']), eq(orders.stripePaymentIntentId, ev.providerPaymentId)),
          )
        : and(eq(orders.paymentProvider, ev.provider), eq(orders.providerPaymentId, ev.providerPaymentId));
      const rows = await db.select().from(orders).where(pidCond).limit(1);
      if (rows[0]) return mapOrderRow(rows[0]);
    }
    if (ev.providerCheckoutId) {
      const cidCond = isStripeCompatible
        ? or(
            and(eq(orders.paymentProvider, ev.provider), eq(orders.providerCheckoutId, ev.providerCheckoutId)),
            and(inArray(orders.paymentProvider, ['stripe', 'demo']), eq(orders.stripeSessionId, ev.providerCheckoutId)),
          )
        : and(eq(orders.paymentProvider, ev.provider), eq(orders.providerCheckoutId, ev.providerCheckoutId));
      const rows = await db.select().from(orders).where(cidCond).limit(1);
      if (rows[0]) return mapOrderRow(rows[0]);
    }
    return null;
  }
  for (const o of cmem().orders.values()) {
    const providerCompatible =
      o.paymentProvider === ev.provider ||
      (isStripeCompatible && (o.paymentProvider === 'stripe' || o.paymentProvider === 'demo'));
    if (!providerCompatible) continue;
    if (
      ev.providerPaymentId &&
      (o.providerPaymentId === ev.providerPaymentId ||
        (isStripeCompatible && o.stripePaymentIntentId === ev.providerPaymentId))
    ) {
      return o;
    }
    if (
      ev.providerCheckoutId &&
      (o.providerCheckoutId === ev.providerCheckoutId ||
        (isStripeCompatible && o.stripeSessionId === ev.providerCheckoutId))
    ) {
      return o;
    }
  }
  return null;
}

async function saveOrderRow(o: StoredOrder, tx?: ReturnType<typeof getDb>): Promise<void> {
  o.updatedAt = new Date();
  const db = tx ?? getDb();
  if (db) {
    await db
      .update(orders)
      .set({
        providerCheckoutId: o.providerCheckoutId,
        providerPaymentId: o.providerPaymentId,
        stripeSessionId: o.stripeSessionId,
        stripePaymentIntentId: o.stripePaymentIntentId,
        refundedCents: o.refundedCents,
        paymentStatus: o.paymentStatus,
        entitlementStatus: o.entitlementStatus,
        deletedAt: o.deletedAt,
        email: o.email,
        productType: o.productType,
        updatedAt: o.updatedAt,
      })
      .where(eq(orders.id, o.id));
    return;
  }
  cmem().orders.set(o.id, o);
}

export async function markOrderRefundRequested(orderId: string): Promise<StoredOrder | null> {
  const now = new Date();
  const db = getDb();
  if (db) {
    // Atomic conditional transition: never overwrites refunded_cents / entitlement_status / deleted_at (P1-2)
    const rows = await db
      .update(orders)
      .set({ paymentStatus: 'refund_requested', updatedAt: now })
      .where(
        and(
          eq(orders.id, orderId),
          inArray(orders.paymentStatus, ['paid', 'partially_refunded', 'disputed_won']),
          eq(orders.entitlementStatus, 'active'),
          isNull(orders.deletedAt),
        ),
      )
      .returning();
    if (rows[0]) return mapOrderRow(rows[0]);
    const existing = await getOrderById(orderId);
    return existing && !existing.deletedAt ? existing : null;
  }

  return withOrderLock(orderId, async () => {
    const order = await getOrderById(orderId);
    if (!order || order.deletedAt) return null;
    if (
      (order.paymentStatus === 'paid' ||
        order.paymentStatus === 'partially_refunded' ||
        order.paymentStatus === 'disputed_won') &&
      order.entitlementStatus === 'active'
    ) {
      order.paymentStatus = 'refund_requested';
      order.updatedAt = now;
    }
    return order;
  });
}

export async function tryAcquireRefundAttempt(
  orderId: string,
): Promise<
  | { acquired: true; prevPaymentStatus: 'paid' | 'partially_refunded' | 'disputed_won'; order: StoredOrder }
  | { acquired: false; order: StoredOrder | null }
> {
  const now = new Date();
  const db = getDb();
  if (db) {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`);
      const current = await getOrderById(orderId, tx as unknown as ReturnType<typeof getDb>);
      if (
        !current ||
        current.deletedAt ||
        current.entitlementStatus !== 'active' ||
        (current.paymentStatus !== 'paid' &&
          current.paymentStatus !== 'partially_refunded' &&
          current.paymentStatus !== 'disputed_won')
      ) {
        return { acquired: false, order: current && !current.deletedAt ? current : null };
      }
      const prevPaymentStatus = current.paymentStatus;
      const [updated] = await tx
        .update(orders)
        .set({ paymentStatus: 'refund_requested', updatedAt: now })
        .where(eq(orders.id, orderId))
        .returning();
      return { acquired: true, prevPaymentStatus, order: mapOrderRow(updated) };
    });
  }

  return withOrderLock(orderId, async () => {
    const current = await getOrderById(orderId);
    if (
      !current ||
      current.deletedAt ||
      current.entitlementStatus !== 'active' ||
      (current.paymentStatus !== 'paid' &&
        current.paymentStatus !== 'partially_refunded' &&
        current.paymentStatus !== 'disputed_won')
    ) {
      return { acquired: false, order: current && !current.deletedAt ? current : null };
    }
    const prevPaymentStatus = current.paymentStatus;
    current.paymentStatus = 'refund_requested';
    current.updatedAt = now;
    return { acquired: true, prevPaymentStatus, order: { ...current } };
  });
}

export async function revertRefundAttempt(
  orderId: string,
  prevPaymentStatus: 'paid' | 'partially_refunded' | 'disputed_won',
): Promise<void> {
  const now = new Date();
  const db = getDb();
  if (db) {
    await db
      .update(orders)
      .set({ paymentStatus: prevPaymentStatus, updatedAt: now })
      .where(and(eq(orders.id, orderId), eq(orders.paymentStatus, 'refund_requested'), isNull(orders.deletedAt)));
    return;
  }
  await withOrderLock(orderId, async () => {
    const order = await getOrderById(orderId);
    if (order && !order.deletedAt && order.paymentStatus === 'refund_requested') {
      order.paymentStatus = prevPaymentStatus;
      order.updatedAt = now;
    }
  });
}

async function recordAndSumConfirmedRefunds(
  orderId: string,
  provider: PaymentProviderName,
  providerRefundId?: string,
  refundDeltaCents?: number,
  tx?: ReturnType<typeof getDb>,
): Promise<number> {
  const db = tx ?? getDb();
  if (db) {
    if (providerRefundId && refundDeltaCents !== undefined && refundDeltaCents >= 0) {
      await db
        .insert(paymentRefunds)
        .values({
          orderId,
          provider,
          providerRefundId,
          amountCents: refundDeltaCents,
        })
        .onConflictDoNothing();
    }
    const rows = await db
      .select({ total: sql<number>`coalesce(sum(${paymentRefunds.amountCents}), 0)` })
      .from(paymentRefunds)
      .where(eq(paymentRefunds.orderId, orderId));
    return Number(rows[0]?.total ?? 0);
  }

  if (providerRefundId && refundDeltaCents !== undefined && refundDeltaCents >= 0) {
    const key = `${provider}:${providerRefundId}`;
    if (!cmem().refunds.has(key)) {
      cmem().refunds.set(key, {
        id: randomUUID(),
        orderId,
        provider,
        providerRefundId,
        amountCents: refundDeltaCents,
        createdAt: new Date(),
      });
    }
  }
  let sum = 0;
  for (const r of cmem().refunds.values()) {
    if (r.orderId === orderId) sum += r.amountCents;
  }
  return sum;
}

async function ensureOrResumeReportJob(
  orderId: string,
  tx?: ReturnType<typeof getDb>,
): Promise<StoredReportJob> {
  const existing = await getReportJobByOrderId(orderId, tx);
  const now = new Date();
  const db = tx ?? getDb();

  if (!existing) {
    if (db) {
      const [row] = await db
        .insert(reportJobs)
        .values({ orderId, status: 'pending' })
        .onConflictDoNothing()
        .returning();
      if (row) return mapJobRow(row);
      const refetch = await getReportJobByOrderId(orderId, tx);
      if (refetch) return refetch;
    }
    const created: StoredReportJob = {
      id: randomUUID(),
      orderId,
      status: 'pending',
      leaseOwner: null,
      leaseEpoch: 0,
      leaseExpiresAt: null,
      nextRetryAt: null,
      attemptCount: 0,
      sectionCheckpoints: {},
      reportContent: null,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    };
    cmem().jobs.set(orderId, created);
    return created;
  }

  if (existing.status === 'paused_dispute') {
    if (db) {
      await db
        .update(reportJobs)
        .set({ status: 'pending', nextRetryAt: null, updatedAt: now })
        .where(eq(reportJobs.id, existing.id));
    }
    existing.status = 'pending';
    existing.nextRetryAt = null;
    existing.updatedAt = now;
  }
  return existing;
}

export async function revokeOrderTokens(
  orderId: string,
  tx?: ReturnType<typeof getDb>,
): Promise<void> {
  const now = new Date();
  const db = tx ?? getDb();
  if (db) {
    await db
      .update(reportAccessTokens)
      .set({ revokedAt: now })
      .where(and(eq(reportAccessTokens.orderId, orderId), isNull(reportAccessTokens.revokedAt)));
    return;
  }
  for (const tok of cmem().tokens.values()) {
    if (tok.orderId === orderId && !tok.revokedAt) tok.revokedAt = now;
  }
}

export async function cancelOrderJobAndEmails(
  orderId: string,
  jobStatus: 'paused_dispute' | 'cancelled_entitlement' | 'cancelled_deleted',
  tx?: ReturnType<typeof getDb>,
): Promise<void> {
  const now = new Date();
  const db = tx ?? getDb();
  if (db) {
    await db
      .update(reportJobs)
      .set({ status: jobStatus, leaseOwner: null, leaseExpiresAt: null, updatedAt: now })
      .where(eq(reportJobs.orderId, orderId));
    if (jobStatus !== 'paused_dispute') {
      await db
        .update(emailDeliveries)
        .set({ status: 'cancelled', updatedAt: now })
        .where(and(eq(emailDeliveries.orderId, orderId), eq(emailDeliveries.status, 'pending')));
    }
    return;
  }
  const job = cmem().jobs.get(orderId);
  if (job) {
    job.status = jobStatus;
    job.leaseOwner = null;
    job.leaseExpiresAt = null;
    job.updatedAt = now;
  }
  if (jobStatus !== 'paused_dispute') {
    for (const em of cmem().emails) {
      if (em.orderId === orderId && em.status === 'pending') {
        em.status = 'cancelled';
        em.updatedAt = now;
      }
    }
  }
}

async function upsertWebhookEventStatus(
  ev: NormalizedPaymentEvent,
  status: WebhookEventStatus,
  tx?: ReturnType<typeof getDb>,
): Promise<void> {
  const db = tx ?? getDb();
  const orderIdHint = isUuid(ev.orderIdHint) ? ev.orderIdHint : null;
  if (db) {
    await db
      .insert(paymentWebhookEvents)
      .values({
        provider: ev.provider,
        eventId: ev.eventId,
        eventType: ev.eventType,
        providerPaymentId: ev.providerPaymentId ?? null,
        orderIdHint,
        status,
        payload: ev as unknown as Record<string, unknown>,
      })
      .onConflictDoUpdate({
        target: [paymentWebhookEvents.provider, paymentWebhookEvents.eventId],
        set: {
          status,
          providerPaymentId: ev.providerPaymentId ?? null,
          orderIdHint,
        },
      });
    // Keep legacy stripeEvents updated for test snapshot compatibility
    if (ev.provider === 'stripe' || ev.provider === 'demo') {
      await db
        .insert(stripeEvents)
        .values({
          eventId: ev.eventId,
          eventType: ev.eventType,
          status,
          payload: ev as unknown as Record<string, unknown>,
        })
        .onConflictDoUpdate({ target: stripeEvents.eventId, set: { status } });
    }
    return;
  }

  const key = `${ev.provider}:${ev.eventId}`;
  const existing = cmem().webhookEvents.get(key);
  cmem().webhookEvents.set(key, {
    provider: ev.provider,
    eventId: ev.eventId,
    eventType: ev.eventType,
    providerPaymentId: ev.providerPaymentId ?? null,
    orderIdHint,
    status,
    event: ev,
    receivedAt: existing?.receivedAt ?? new Date(),
  });
  if (ev.provider === 'stripe' || ev.provider === 'demo') {
    cmem().stripeEvents.set(ev.eventId, {
      eventId: ev.eventId,
      status,
      event: ev as unknown as StripeNormalizedEvent,
    });
  }
}

async function getWebhookEventStatus(
  provider: PaymentProviderName,
  eventId: string,
  tx?: ReturnType<typeof getDb>,
): Promise<WebhookEventStatus | null> {
  const db = tx ?? getDb();
  if (db) {
    const rows = await db
      .select({ status: paymentWebhookEvents.status })
      .from(paymentWebhookEvents)
      .where(and(eq(paymentWebhookEvents.provider, provider), eq(paymentWebhookEvents.eventId, eventId)))
      .limit(1);
    return (rows[0]?.status as WebhookEventStatus) ?? null;
  }
  return cmem().webhookEvents.get(`${provider}:${eventId}`)?.status ?? null;
}

async function findUnmatchedEventsForOrder(order: StoredOrder): Promise<NormalizedPaymentEvent[]> {
  const db = getDb();
  if (db) {
    const matchConds = [eq(paymentWebhookEvents.orderIdHint, order.id)];
    if (order.providerPaymentId) {
      matchConds.push(eq(paymentWebhookEvents.providerPaymentId, order.providerPaymentId));
    }
    if (order.stripePaymentIntentId && order.stripePaymentIntentId !== order.providerPaymentId) {
      matchConds.push(eq(paymentWebhookEvents.providerPaymentId, order.stripePaymentIntentId));
    }
    const rows = await db
      .select()
      .from(paymentWebhookEvents)
      .where(
        and(
          eq(paymentWebhookEvents.status, 'unmatched_retry'),
          eq(paymentWebhookEvents.provider, order.paymentProvider ?? 'stripe'),
          or(...matchConds),
        ),
      )
      .orderBy(asc(paymentWebhookEvents.receivedAt));
    return rows.map((r) => r.payload as unknown as NormalizedPaymentEvent);
  }

  const out: StoredWebhookEvent[] = [];
  for (const w of cmem().webhookEvents.values()) {
    if (w.status !== 'unmatched_retry') continue;
    if (order.paymentProvider && w.provider !== order.paymentProvider) continue;
    const matchesOrderId = w.orderIdHint === order.id;
    const matchesPid =
      Boolean(w.providerPaymentId) &&
      (w.providerPaymentId === order.providerPaymentId ||
        w.providerPaymentId === order.stripePaymentIntentId);
    if (matchesOrderId || matchesPid) {
      out.push(w);
    }
  }
  out.sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
  return out.map((w) => w.event);
}

type PendingAnalytics = Parameters<typeof recordAnalyticsEvent>[0];

/**
 * Out-of-order resilient multi-provider payment lifecycle state machine (v2.1 Phase 2).
 */
export async function applyPaymentLifecycleEvent(
  ev: NormalizedPaymentEvent,
): Promise<{
  outcome: 'processed' | 'duplicate' | 'unmatched_retry' | 'ignored' | 'needs_review';
  order?: StoredOrder;
  job?: StoredReportJob;
}> {
  const prevStatus = await getWebhookEventStatus(ev.provider, ev.eventId);
  if (prevStatus === 'processed' || prevStatus === 'needs_review') {
    return { outcome: 'duplicate' };
  }

  const initialOrder = await resolveOrderForPaymentEvent(ev);
  if (!initialOrder) {
    await upsertWebhookEventStatus(ev, 'unmatched_retry');
    return { outcome: 'unmatched_retry' };
  }

  const result = await withOrderLock(initialOrder.id, async () => {
    const db = getDb();

    const runInLock = async (txDb?: ReturnType<typeof getDb>): Promise<{
      outcome: 'processed' | 'duplicate' | 'ignored' | 'needs_review';
      order: StoredOrder;
      job?: StoredReportJob;
      shouldReplayUnmatched: boolean;
      pendingAnalytics: PendingAnalytics[];
      needsReviewReason?: string;
    }> => {
      // Re-check deduplication & reload latest order inside lock / transaction
      const dedupStatus = await getWebhookEventStatus(ev.provider, ev.eventId, txDb);
      const freshOrder = (await getOrderById(initialOrder.id, txDb)) ?? initialOrder;
      if (dedupStatus === 'processed' || dedupStatus === 'needs_review') {
        return { outcome: 'duplicate', order: freshOrder, shouldReplayUnmatched: false, pendingAnalytics: [] };
      }

      // Strict provider isolation (P2-1): reject cross-provider events except legacy M3 test demo->stripe adapter
      const allowLegacyM3Demo =
        process.env.NODE_ENV === 'test' &&
        freshOrder.paymentProvider === 'demo' &&
        ev.provider === 'stripe';
      if (
        freshOrder.paymentProvider &&
        freshOrder.paymentProvider !== ev.provider &&
        !allowLegacyM3Demo
      ) {
        await upsertWebhookEventStatus(ev, 'ignored', txDb);
        return { outcome: 'ignored', order: freshOrder, shouldReplayUnmatched: false, pendingAnalytics: [] };
      }

      if (ev.providerCheckoutId && !freshOrder.providerCheckoutId) {
        if (db) {
          const conflict = await db
            .select({ id: orders.id })
            .from(orders)
            .where(
              and(
                eq(orders.paymentProvider, ev.provider),
                eq(orders.providerCheckoutId, ev.providerCheckoutId),
              ),
            )
            .limit(1);
          if (conflict[0] && conflict[0].id !== freshOrder.id) {
            await upsertWebhookEventStatus(ev, 'needs_review', txDb);
            return {
              outcome: 'needs_review',
              order: freshOrder,
              shouldReplayUnmatched: false,
              pendingAnalytics: [],
              needsReviewReason: `Conflicting providerCheckoutId ${ev.providerCheckoutId} already bound to order ${conflict[0].id}`,
            };
          }
        } else {
          for (const other of cmem().orders.values()) {
            if (
              other.id !== freshOrder.id &&
              other.paymentProvider === ev.provider &&
              other.providerCheckoutId === ev.providerCheckoutId
            ) {
              await upsertWebhookEventStatus(ev, 'needs_review', txDb);
              return {
                outcome: 'needs_review',
                order: freshOrder,
                shouldReplayUnmatched: false,
                pendingAnalytics: [],
                needsReviewReason: `Conflicting providerCheckoutId ${ev.providerCheckoutId} already bound to order ${other.id}`,
              };
            }
          }
        }
        freshOrder.providerCheckoutId = ev.providerCheckoutId;
      }
      if (ev.providerPaymentId && !freshOrder.providerPaymentId) {
        if (db) {
          const conflict = await db
            .select({ id: orders.id })
            .from(orders)
            .where(
              and(
                eq(orders.paymentProvider, ev.provider),
                eq(orders.providerPaymentId, ev.providerPaymentId),
              ),
            )
            .limit(1);
          if (conflict[0] && conflict[0].id !== freshOrder.id) {
            await upsertWebhookEventStatus(ev, 'needs_review', txDb);
            return {
              outcome: 'needs_review',
              order: freshOrder,
              shouldReplayUnmatched: false,
              pendingAnalytics: [],
              needsReviewReason: `Conflicting providerPaymentId ${ev.providerPaymentId} already bound to order ${conflict[0].id}`,
            };
          }
        } else {
          for (const other of cmem().orders.values()) {
            if (
              other.id !== freshOrder.id &&
              other.paymentProvider === ev.provider &&
              other.providerPaymentId === ev.providerPaymentId
            ) {
              await upsertWebhookEventStatus(ev, 'needs_review', txDb);
              return {
                outcome: 'needs_review',
                order: freshOrder,
                shouldReplayUnmatched: false,
                pendingAnalytics: [],
                needsReviewReason: `Conflicting providerPaymentId ${ev.providerPaymentId} already bound to order ${other.id}`,
              };
            }
          }
        }
        freshOrder.providerPaymentId = ev.providerPaymentId;
      }
      if (ev.provider === 'stripe' || ev.provider === 'demo') {
        if (ev.providerCheckoutId && !freshOrder.stripeSessionId) {
          freshOrder.stripeSessionId = ev.providerCheckoutId;
        }
        if (ev.providerPaymentId && !freshOrder.stripePaymentIntentId) {
          freshOrder.stripePaymentIntentId = ev.providerPaymentId;
        }
      }

      let job: StoredReportJob | undefined;
      let shouldReplayUnmatched = false;
      const pendingAnalytics: PendingAnalytics[] = [];

      if (ev.kind === 'checkout_completed') {
        if (ev.paid === false) {
          await upsertWebhookEventStatus(ev, 'ignored', txDb);
          return { outcome: 'ignored', order: freshOrder, shouldReplayUnmatched: false, pendingAnalytics };
        }

        const amountMismatch =
          ev.acceptedAmountCents && ev.acceptedAmountCents.length > 0
            ? !ev.acceptedAmountCents.includes(freshOrder.amountCents)
            : ev.amountTotalCents !== undefined && ev.amountTotalCents !== freshOrder.amountCents;
        const currencyMismatch =
          ev.currency !== undefined && ev.currency.toLowerCase() !== freshOrder.currency.toLowerCase();

        // P1-5: Never silently drop a paid event on amount/currency mismatch; flag needs_review & alert ops
        if (amountMismatch || currencyMismatch) {
          await saveOrderRow(freshOrder, txDb);
          await upsertWebhookEventStatus(ev, 'needs_review', txDb);
          const reason = `Amount/currency mismatch on paid event ${ev.eventId}: expected ${freshOrder.amountCents} ${freshOrder.currency}, got ${ev.amountTotalCents ?? 'n/a'} ${ev.currency ?? 'n/a'}`;
          return {
            outcome: 'needs_review',
            order: freshOrder,
            shouldReplayUnmatched: false,
            pendingAnalytics,
            needsReviewReason: reason,
          };
        }

        shouldReplayUnmatched = true;

        // Terminal revocation/deletion/dispute states NEVER reactivate
        if (freshOrder.deletedAt || freshOrder.entitlementStatus === 'revoked_deleted') {
          freshOrder.paymentStatus =
            freshOrder.refundedCents >= freshOrder.amountCents ? 'fully_refunded' : 'paid';
          await saveOrderRow(freshOrder, txDb);
        } else if (
          freshOrder.refundedCents >= freshOrder.amountCents ||
          freshOrder.entitlementStatus === 'revoked_refund' ||
          freshOrder.paymentStatus === 'fully_refunded' ||
          freshOrder.paymentStatus === 'disputed_lost'
        ) {
          await saveOrderRow(freshOrder, txDb);
        } else if (
          freshOrder.entitlementStatus === 'suspended_dispute' ||
          freshOrder.paymentStatus === 'disputed_open'
        ) {
          await saveOrderRow(freshOrder, txDb);
        } else {
          freshOrder.paymentStatus = freshOrder.refundedCents > 0 ? 'partially_refunded' : 'paid';
          freshOrder.entitlementStatus = 'active';
          await saveOrderRow(freshOrder, txDb);
          job = await ensureOrResumeReportJob(freshOrder.id, txDb);
          pendingAnalytics.push({
            eventName: 'order_paid',
            visitorAnonId: freshOrder.orderSessionHash.slice(0, 16),
            chartId: freshOrder.chartId,
            properties: {
              orderId: freshOrder.id,
              amountCents: freshOrder.amountCents,
              provider: ev.provider,
            },
          });
        }
      } else if (ev.kind === 'refund_updated') {
        if (
          (ev.refundedCentsTotal === undefined && ev.refundDeltaCents === undefined) ||
          (ev.refundDeltaCents !== undefined && ev.refundDeltaCents < 0) ||
          (ev.refundedCentsTotal !== undefined && ev.refundedCentsTotal < 0)
        ) {
          await saveOrderRow(freshOrder, txDb);
          await upsertWebhookEventStatus(ev, 'needs_review', txDb);
          return {
            outcome: 'needs_review',
            order: freshOrder,
            shouldReplayUnmatched: false,
            pendingAnalytics,
            needsReviewReason: `Refund webhook ${ev.eventId} had invalid or missing refund amounts`,
          };
        }
        // Normalize full MoR tax-inclusive refunds where subtotal < order.amountCents <= gross total
        let effectiveDeltaCents = ev.refundDeltaCents;
        if (
          effectiveDeltaCents !== undefined &&
          ev.refundAltDeltaCents !== undefined &&
          effectiveDeltaCents < freshOrder.amountCents &&
          ev.refundAltDeltaCents >= freshOrder.amountCents
        ) {
          effectiveDeltaCents = freshOrder.amountCents;
        }
        const confirmedRefundSum = await recordAndSumConfirmedRefunds(
          freshOrder.id,
          ev.provider,
          ev.providerRefundId,
          effectiveDeltaCents,
          txDb,
        );
        // Monotonic cumulative refund calculation (AC-08 & AC-14): never roll back
        const nextRefundedCents = Math.max(
          freshOrder.refundedCents,
          confirmedRefundSum,
          ev.refundedCentsTotal ?? 0,
        );
        freshOrder.refundedCents = nextRefundedCents;

        if (freshOrder.refundedCents >= freshOrder.amountCents) {
          freshOrder.paymentStatus = 'fully_refunded';
          if (freshOrder.entitlementStatus !== 'revoked_deleted') {
            freshOrder.entitlementStatus = 'revoked_refund';
          }
          await saveOrderRow(freshOrder, txDb);
          await revokeOrderTokens(freshOrder.id, txDb);
          await cancelOrderJobAndEmails(
            freshOrder.id,
            freshOrder.deletedAt ? 'cancelled_deleted' : 'cancelled_entitlement',
            txDb,
          );
          pendingAnalytics.push({
            eventName: 'order_refunded',
            visitorAnonId: freshOrder.orderSessionHash.slice(0, 16),
            chartId: freshOrder.chartId,
            properties: { orderId: freshOrder.id, refundedCents: freshOrder.refundedCents, full: true },
          });
        } else {
          if (
            freshOrder.paymentStatus !== 'fully_refunded' &&
            freshOrder.entitlementStatus !== 'revoked_refund' &&
            freshOrder.entitlementStatus !== 'revoked_deleted'
          ) {
            freshOrder.paymentStatus = 'partially_refunded';
          }
          await saveOrderRow(freshOrder, txDb);
        }
      } else if (ev.kind === 'refund_rejected') {
        if (freshOrder.paymentStatus === 'refund_requested') {
          freshOrder.paymentStatus = freshOrder.refundedCents > 0 ? 'partially_refunded' : 'paid';
        }
        await saveOrderRow(freshOrder, txDb);
      } else if (ev.kind === 'dispute_opened') {
        if (
          freshOrder.paymentStatus !== 'fully_refunded' &&
          freshOrder.entitlementStatus !== 'revoked_refund' &&
          freshOrder.entitlementStatus !== 'revoked_deleted'
        ) {
          freshOrder.paymentStatus = 'disputed_open';
          freshOrder.entitlementStatus = 'suspended_dispute';
        }
        await saveOrderRow(freshOrder, txDb);
        await revokeOrderTokens(freshOrder.id, txDb);
        await cancelOrderJobAndEmails(freshOrder.id, 'paused_dispute', txDb);
      } else if (ev.kind === 'dispute_closed') {
        const normalizedDisputeStatus = ev.disputeStatus?.trim().toLowerCase();
        if (normalizedDisputeStatus === 'won' || normalizedDisputeStatus === 'warning_closed') {
          if (
            !freshOrder.deletedAt &&
            freshOrder.refundedCents < freshOrder.amountCents &&
            freshOrder.paymentStatus !== 'fully_refunded' &&
            freshOrder.entitlementStatus !== 'revoked_refund' &&
            freshOrder.entitlementStatus !== 'revoked_deleted'
          ) {
            freshOrder.paymentStatus = 'disputed_won';
            freshOrder.entitlementStatus = 'active';
            await saveOrderRow(freshOrder, txDb);
            job = await ensureOrResumeReportJob(freshOrder.id, txDb);
          } else {
            await saveOrderRow(freshOrder, txDb);
          }
        } else if (normalizedDisputeStatus === 'lost') {
          freshOrder.paymentStatus = 'disputed_lost';
          if (freshOrder.entitlementStatus !== 'revoked_deleted') {
            freshOrder.entitlementStatus = 'revoked_refund';
          }
          await saveOrderRow(freshOrder, txDb);
          await revokeOrderTokens(freshOrder.id, txDb);
          await cancelOrderJobAndEmails(
            freshOrder.id,
            freshOrder.deletedAt ? 'cancelled_deleted' : 'cancelled_entitlement',
            txDb,
          );
        } else {
          await saveOrderRow(freshOrder, txDb);
          await upsertWebhookEventStatus(ev, 'needs_review', txDb);
          return {
            outcome: 'needs_review',
            order: freshOrder,
            shouldReplayUnmatched: false,
            pendingAnalytics,
            needsReviewReason: `Unknown dispute_closed status '${ev.disputeStatus ?? 'missing'}' on event ${ev.eventId}`,
          };
        }
      }

      await upsertWebhookEventStatus(ev, 'processed', txDb);
      return { outcome: 'processed', order: freshOrder, job, shouldReplayUnmatched, pendingAnalytics };
    };

    if (db) {
      return await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT id FROM orders WHERE id = ${initialOrder.id} FOR UPDATE`);
        return await runInLock(tx as unknown as ReturnType<typeof getDb>);
      });
    }
    return await runInLock();
  });

  // Emit analytics & ops alerts OUTSIDE the FOR UPDATE transaction to avoid pool exhaustion (P2-2)
  for (const evt of result.pendingAnalytics) {
    await recordAnalyticsEvent(evt);
  }

  if (result.outcome === 'needs_review') {
    console.error('[payments] needs_review:', result.needsReviewReason);
    const opsEmail = process.env.OPS_NOTIFY_EMAIL?.trim() || process.env.RESEND_FROM_EMAIL?.trim() || 'support@ichingnames.com';
    const { sendTransactionalEmail } = await import('./email');
    await sendTransactionalEmail({
      to: opsEmail,
      kind: 'ops_payment_review',
      subject: `[URGENT] Payment Needs Review for Order ${result.order.id}`,
      html: `<p>${result.needsReviewReason}</p><p>Provider: ${ev.provider}, Event: ${ev.eventId}</p>`,
    }).catch(() => {});
    return { outcome: 'needs_review', order: result.order };
  }

  if (result.outcome !== 'processed') {
    return { outcome: result.outcome, order: result.order };
  }

  let latestOrder = result.order;
  let latestJob = result.job;

  // Replay any out-of-order unmatched events now that order & provider IDs are linked (AC-06)
  if (result.shouldReplayUnmatched) {
    const unmatched = await findUnmatchedEventsForOrder(latestOrder);
    for (const queuedEv of unmatched) {
      const replayed = await applyPaymentLifecycleEvent(queuedEv);
      if (replayed.order) latestOrder = replayed.order;
      if (replayed.job) latestJob = replayed.job;
    }
    if (latestOrder.entitlementStatus !== 'active') {
      latestJob = undefined;
    }
  }

  return { outcome: 'processed', order: latestOrder, job: latestJob };
}

export async function replayUnmatchedPaymentEvents(
  batchLimit = 50,
): Promise<{ scanned: number; replayed: number; deadLettered: number }> {
  const db = getDb();
  const deadCutoff = new Date(Date.now() - 7 * 24 * 3_600_000);
  let deadLettered = 0;
  let queued: NormalizedPaymentEvent[] = [];

  if (db) {
    const expired = await db
      .update(paymentWebhookEvents)
      .set({ status: 'dead_letter' })
      .where(
        and(
          eq(paymentWebhookEvents.status, 'unmatched_retry'),
          lt(paymentWebhookEvents.receivedAt, deadCutoff),
        ),
      )
      .returning({ eventId: paymentWebhookEvents.eventId });
    deadLettered = expired.length;

    const rows = await db
      .select()
      .from(paymentWebhookEvents)
      .where(eq(paymentWebhookEvents.status, 'unmatched_retry'))
      .orderBy(asc(paymentWebhookEvents.receivedAt))
      .limit(batchLimit);
    queued = rows.map((r) => r.payload as unknown as NormalizedPaymentEvent);
  } else {
    for (const w of cmem().webhookEvents.values()) {
      if (w.status === 'unmatched_retry' && w.receivedAt < deadCutoff) {
        w.status = 'dead_letter';
        deadLettered += 1;
      }
    }
    queued = [...cmem().webhookEvents.values()]
      .filter((w) => w.status === 'unmatched_retry')
      .sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime())
      .slice(0, batchLimit)
      .map((w) => w.event);
  }

  let replayed = 0;
  for (const ev of queued) {
    const res = await applyPaymentLifecycleEvent(ev);
    if (res.outcome === 'processed') replayed += 1;
  }
  return { scanned: queued.length, replayed, deadLettered };
}

/**
 * Legacy Stripe adapter wrapper preserved for existing callers & M3/P1 tests.
 */
export async function applyStripeLifecycleEvent(
  ev: StripeNormalizedEvent,
): Promise<{
  outcome: 'processed' | 'duplicate' | 'unmatched_retry' | 'ignored' | 'needs_review';
  order?: StoredOrder;
  job?: StoredReportJob;
}> {
  const kind: NormalizedPaymentEvent['kind'] =
    ev.eventType === 'checkout.session.completed'
      ? 'checkout_completed'
      : ev.eventType === 'charge.refunded'
        ? 'refund_updated'
        : ev.eventType === 'charge.dispute.created'
          ? 'dispute_opened'
          : 'dispute_closed';

  return applyPaymentLifecycleEvent({
    provider: 'stripe',
    eventId: ev.eventId,
    eventType: ev.eventType,
    kind,
    orderIdHint: ev.orderIdHint,
    providerCheckoutId: ev.stripeSessionId,
    providerPaymentId: ev.stripePaymentIntentId,
    paid: ev.eventType === 'checkout.session.completed' ? ev.paymentStatus === 'paid' : undefined,
    amountTotalCents: ev.amountTotalCents,
    currency: ev.currency,
    refundedCentsTotal: ev.refundedCentsTotal,
    disputeStatus: ev.disputeStatus,
  });
}

// --- Fencing Token Lease & Checkpoints ---
export async function claimReportJobLease(
  jobId: string,
  owner: string,
  ttlMs = 120_000,
): Promise<{ claimed: true; job: StoredReportJob; order: StoredOrder } | { claimed: false; reason: string }> {
  const job = await getReportJobById(jobId);
  if (!job) return { claimed: false, reason: 'Job not found' };
  const order = await getOrderById(job.orderId);
  if (!order || order.deletedAt || order.entitlementStatus !== 'active') {
    return { claimed: false, reason: 'Order entitlement inactive or deleted' };
  }
  const now = new Date();
  const canClaimStatus =
    job.status === 'pending' ||
    job.status === 'failed_retryable' ||
    ((job.status === 'generating' || job.status === 'validating') &&
      (!job.leaseExpiresAt || job.leaseExpiresAt <= now));
  if (!canClaimStatus) {
    return { claimed: false, reason: `Job status ${job.status} is not claimable` };
  }

  const nextEpoch = job.leaseEpoch + 1;
  const leaseExpiresAt = new Date(now.getTime() + ttlMs);
  const db = getDb();

  if (db) {
    const updated = await db
      .update(reportJobs)
      .set({
        status: 'generating',
        leaseOwner: owner,
        leaseEpoch: nextEpoch,
        leaseExpiresAt,
        updatedAt: now,
      })
      .where(and(eq(reportJobs.id, jobId), eq(reportJobs.leaseEpoch, job.leaseEpoch)))
      .returning();
    if (!updated[0]) return { claimed: false, reason: 'Lost lease race' };
    return { claimed: true, job: mapJobRow(updated[0]), order };
  }

  job.status = 'generating';
  job.leaseOwner = owner;
  job.leaseEpoch = nextEpoch;
  job.leaseExpiresAt = leaseExpiresAt;
  job.updatedAt = now;
  return { claimed: true, job, order };
}

export async function renewReportJobLease(jobId: string, expectedEpoch: number, ttlMs = 120_000): Promise<boolean> {
  const leaseExpiresAt = new Date(Date.now() + ttlMs);
  const db = getDb();
  if (db) {
    const rows = await db
      .update(reportJobs)
      .set({ leaseExpiresAt, updatedAt: new Date() })
      .where(and(eq(reportJobs.id, jobId), eq(reportJobs.leaseEpoch, expectedEpoch)))
      .returning();
    return rows.length > 0;
  }
  const job = await getReportJobById(jobId);
  if (!job || job.leaseEpoch !== expectedEpoch) return false;
  job.leaseExpiresAt = leaseExpiresAt;
  job.updatedAt = new Date();
  return true;
}

/** Conditional chapter checkpoint write enforced by Fencing Token (`leaseEpoch`) + active non-deleted order. */
export async function saveReportChapterCheckpoint(
  jobId: string,
  expectedEpoch: number,
  chapterKey: string,
  chapterData: PaidReportChapter,
): Promise<boolean> {
  const job = await getReportJobById(jobId);
  if (!job || job.leaseEpoch !== expectedEpoch) return false;
  const order = await getOrderById(job.orderId);
  if (!order || order.deletedAt || order.entitlementStatus !== 'active') return false;
  if (job.sectionCheckpoints[chapterKey]) return false; // Never overwrite completed section

  const nextCheckpoints = { ...job.sectionCheckpoints, [chapterKey]: chapterData };
  const now = new Date();
  const db = getDb();

  if (db) {
    const rows = await db
      .update(reportJobs)
      .set({ sectionCheckpoints: nextCheckpoints as unknown as Record<string, unknown>, updatedAt: now })
      .where(and(eq(reportJobs.id, jobId), eq(reportJobs.leaseEpoch, expectedEpoch)))
      .returning();
    return rows.length > 0;
  }

  job.sectionCheckpoints = nextCheckpoints;
  job.updatedAt = now;
  return true;
}

export async function completeReportJob(
  jobId: string,
  expectedEpoch: number,
  content: PaidReportContent,
): Promise<boolean> {
  const job = await getReportJobById(jobId);
  if (!job || job.leaseEpoch !== expectedEpoch) return false;
  const order = await getOrderById(job.orderId);
  if (!order || order.deletedAt || order.entitlementStatus !== 'active') return false;

  const now = new Date();
  const db = getDb();
  if (db) {
    const rows = await db
      .update(reportJobs)
      .set({
        status: 'ready',
        reportContent: content as unknown as Record<string, unknown>,
        leaseOwner: null,
        leaseExpiresAt: null,
        lastError: null,
        updatedAt: now,
      })
      .where(and(eq(reportJobs.id, jobId), eq(reportJobs.leaseEpoch, expectedEpoch)))
      .returning();
    if (rows.length === 0) return false;
    await db.insert(emailDeliveries).values({
      orderId: order.id,
      kind: 'report_ready',
      toEmail: order.email,
      status: 'pending',
    });
  } else {
    job.status = 'ready';
    job.reportContent = content;
    job.leaseOwner = null;
    job.leaseExpiresAt = null;
    job.lastError = null;
    job.updatedAt = now;
    cmem().emails.push({
      id: randomUUID(),
      orderId: order.id,
      kind: 'report_ready',
      toEmail: order.email,
      status: 'pending',
      claimExpiresAt: null,
      providerMessageId: null,
      attemptCount: 0,
      createdAt: now,
      updatedAt: now,
    });
  }

  await recordAnalyticsEvent({
    eventName: 'report_ready',
    visitorAnonId: order.orderSessionHash.slice(0, 16),
    chartId: order.chartId,
    properties: { orderId: order.id },
  });
  return true;
}

export async function failReportJobAttempt(
  jobId: string,
  expectedEpoch: number,
  errorMessage: string,
  maxRetries = 3,
): Promise<'retryable' | 'terminal' | 'ignored'> {
  const job = await getReportJobById(jobId);
  if (!job || job.leaseEpoch !== expectedEpoch) return 'ignored';
  const nextAttempt = job.attemptCount + 1;
  const isTerminal = nextAttempt >= maxRetries;
  const backoffSec = [30, 120, 300][Math.min(nextAttempt - 1, 2)];
  const nextRetryAt = isTerminal ? null : new Date(Date.now() + backoffSec * 1000);
  const nextStatus: ReportJobStatus = isTerminal ? 'failed_terminal' : 'failed_retryable';
  const now = new Date();
  const db = getDb();

  if (db) {
    const rows = await db
      .update(reportJobs)
      .set({
        status: nextStatus,
        attemptCount: nextAttempt,
        nextRetryAt,
        lastError: errorMessage,
        leaseOwner: null,
        leaseExpiresAt: null,
        updatedAt: now,
      })
      .where(and(eq(reportJobs.id, jobId), eq(reportJobs.leaseEpoch, expectedEpoch)))
      .returning();
    if (rows.length === 0) return 'ignored';
  } else {
    job.status = nextStatus;
    job.attemptCount = nextAttempt;
    job.nextRetryAt = nextRetryAt;
    job.lastError = errorMessage;
    job.leaseOwner = null;
    job.leaseExpiresAt = null;
    job.updatedAt = now;
  }
  return isTerminal ? 'terminal' : 'retryable';
}

export async function manualRerunReportJob(orderId: string): Promise<{ ok: true; job: StoredReportJob } | { ok: false; reason: string }> {
  const order = await getOrderById(orderId);
  if (!order) return { ok: false, reason: 'Order not found' };
  if (order.deletedAt || order.entitlementStatus !== 'active') {
    return { ok: false, reason: 'Cannot rerun: order is refunded, disputed, or deleted.' };
  }
  const job = await getReportJobByOrderId(orderId);
  if (!job) return { ok: false, reason: 'Job not found' };

  const now = new Date();
  const db = getDb();
  if (db) {
    const [row] = await db
      .update(reportJobs)
      .set({ status: 'pending', attemptCount: 0, nextRetryAt: null, lastError: null, updatedAt: now })
      .where(eq(reportJobs.id, job.id))
      .returning();
    return { ok: true, job: mapJobRow(row) };
  }
  job.status = 'pending';
  job.attemptCount = 0;
  job.nextRetryAt = null;
  job.lastError = null;
  job.updatedAt = now;
  return { ok: true, job };
}

// --- Access Tokens ---
export async function issueReportAccessToken(
  orderId: string,
  channel: 'browser' | 'email',
  ttlDays = 365,
): Promise<{ rawToken: string; record: StoredReportAccessToken } | null> {
  const order = await getOrderById(orderId);
  if (!order || order.deletedAt || order.entitlementStatus !== 'active') return null;

  const rawToken = randomBytes(32).toString('hex');
  const tokenHash = sha256Hex(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlDays * 24 * 3_600_000);
  const db = getDb();

  if (db) {
    const [row] = await db
      .insert(reportAccessTokens)
      .values({ orderId, tokenHash, channel, expiresAt })
      .returning();
    return {
      rawToken,
      record: {
        id: row.id,
        orderId: row.orderId,
        tokenHash: row.tokenHash,
        channel: row.channel as 'browser' | 'email',
        expiresAt: row.expiresAt,
        revokedAt: row.revokedAt,
        lastAccessedAt: row.lastAccessedAt,
        createdAt: row.createdAt,
      },
    };
  }

  const record: StoredReportAccessToken = {
    id: randomUUID(),
    orderId,
    tokenHash,
    channel,
    expiresAt,
    revokedAt: null,
    lastAccessedAt: null,
    createdAt: now,
  };
  cmem().tokens.set(tokenHash, record);
  return { rawToken, record };
}

export async function verifyReportAccessToken(
  orderId: string,
  rawToken: string,
): Promise<{ valid: true; order: StoredOrder; job: StoredReportJob | null } | { valid: false }> {
  const order = await getOrderById(orderId);
  if (!order || order.deletedAt || order.entitlementStatus !== 'active') return { valid: false };

  const tokenHash = sha256Hex(rawToken);
  const now = new Date();
  const db = getDb();

  if (db) {
    const rows = await db
      .select()
      .from(reportAccessTokens)
      .where(and(eq(reportAccessTokens.orderId, orderId), eq(reportAccessTokens.tokenHash, tokenHash)))
      .limit(1);
    const tok = rows[0];
    if (!tok || tok.revokedAt || tok.expiresAt <= now) return { valid: false };
    await db.update(reportAccessTokens).set({ lastAccessedAt: now }).where(eq(reportAccessTokens.id, tok.id));
  } else {
    const tok = cmem().tokens.get(tokenHash);
    if (!tok || tok.orderId !== orderId || tok.revokedAt || tok.expiresAt <= now) return { valid: false };
    tok.lastAccessedAt = now;
  }

  const job = await getReportJobByOrderId(orderId);
  return { valid: true, order, job };
}

export async function revokeBrowserReportTokenByRawToken(orderId: string, rawToken: string): Promise<void> {
  const tokenHash = sha256Hex(rawToken);
  const now = new Date();
  const db = getDb();
  if (db) {
    await db
      .update(reportAccessTokens)
      .set({ revokedAt: now })
      .where(
        and(
          eq(reportAccessTokens.orderId, orderId),
          eq(reportAccessTokens.tokenHash, tokenHash),
          eq(reportAccessTokens.channel, 'browser'),
          isNull(reportAccessTokens.revokedAt),
        ),
      );
    return;
  }
  const tok = cmem().tokens.get(tokenHash);
  if (tok && tok.orderId === orderId && tok.channel === 'browser' && !tok.revokedAt) {
    tok.revokedAt = now;
  }
}

export async function findActiveOrdersByEmail(email: string): Promise<StoredOrder[]> {
  const norm = email.trim().toLowerCase();
  const db = getDb();
  if (db) {
    const rows = await db
      .select()
      .from(orders)
      .where(and(eq(sql`lower(${orders.email})`, norm), eq(orders.entitlementStatus, 'active'), isNull(orders.deletedAt)));
    return rows.map(mapOrderRow);
  }
  const out: StoredOrder[] = [];
  for (const o of cmem().orders.values()) {
    if (o.email.trim().toLowerCase() === norm && o.entitlementStatus === 'active' && !o.deletedAt) out.push(o);
  }
  return out;
}

export async function claimUnownedOrdersByEmail(userId: string, normalizedEmail: string): Promise<number> {
  const norm = normalizedEmail.trim().toLowerCase();
  const now = new Date();
  const db = getDb();
  if (db) {
    const updated = await db
      .update(orders)
      .set({ userId, updatedAt: now })
      .where(and(eq(sql`lower(${orders.email})`, norm), isNull(orders.userId), isNull(orders.deletedAt)))
      .returning({ id: orders.id });
    return updated.length;
  }
  let count = 0;
  for (const o of cmem().orders.values()) {
    if (o.email.trim().toLowerCase() === norm && o.userId === null && !o.deletedAt) {
      o.userId = userId;
      o.updatedAt = now;
      count += 1;
    }
  }
  return count;
}

export async function findActiveOrderForChartProduct(
  userId: string,
  chartId: string,
  productType: ReportProductType,
): Promise<StoredOrder | null> {
  const db = getDb();
  if (db) {
    const rows = await db
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.userId, userId),
          eq(orders.chartId, chartId),
          eq(orders.productType, productType),
          eq(orders.entitlementStatus, 'active'),
          isNull(orders.deletedAt),
        ),
      )
      .limit(1);
    return rows[0] ? mapOrderRow(rows[0]) : null;
  }
  for (const o of cmem().orders.values()) {
    if (
      o.userId === userId &&
      o.chartId === chartId &&
      getOrderProductType(o) === productType &&
      o.entitlementStatus === 'active' &&
      !o.deletedAt
    ) {
      return o;
    }
  }
  return null;
}

export async function listOrdersByUser(userId: string): Promise<StoredOrder[]> {
  const db = getDb();
  if (db) {
    const rows = await db
      .select()
      .from(orders)
      .where(and(eq(orders.userId, userId), isNull(orders.deletedAt)))
      .orderBy(desc(orders.createdAt));
    return rows.map(mapOrderRow);
  }
  const out: StoredOrder[] = [];
  for (const o of cmem().orders.values()) {
    if (o.userId === userId && !o.deletedAt) out.push(o);
  }
  out.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return out;
}

export async function findAllNonDeletedOrderIdsByUserOrEmail(
  userId: string,
  email: string | null,
): Promise<string[]> {
  const norm = email ? email.trim().toLowerCase() : null;
  const db = getDb();
  if (db) {
    const cond = norm
      ? or(eq(orders.userId, userId), eq(sql`lower(${orders.email})`, norm))
      : eq(orders.userId, userId);
    const rows = await db
      .select({ id: orders.id })
      .from(orders)
      .where(and(cond, isNull(orders.deletedAt)));
    return rows.map((r) => r.id);
  }
  const ids: string[] = [];
  for (const o of cmem().orders.values()) {
    if (o.deletedAt) continue;
    if (o.userId === userId || (norm && o.email.trim().toLowerCase() === norm)) {
      ids.push(o.id);
    }
  }
  return ids;
}

// --- Email Claim Lock & Sweeper ---
export async function queueEmailDelivery(params: {
  orderId: string;
  kind: StoredEmailDelivery['kind'];
  toEmail: string;
}): Promise<StoredEmailDelivery> {
  const now = new Date();
  const db = getDb();
  if (db) {
    const [row] = await db
      .insert(emailDeliveries)
      .values({ orderId: params.orderId, kind: params.kind, toEmail: params.toEmail, status: 'pending' })
      .returning();
    return {
      id: row.id,
      orderId: row.orderId,
      kind: row.kind as StoredEmailDelivery['kind'],
      toEmail: row.toEmail,
      status: row.status as StoredEmailDelivery['status'],
      claimExpiresAt: row.claimExpiresAt,
      providerMessageId: row.providerMessageId,
      attemptCount: row.attemptCount,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
  const rec: StoredEmailDelivery = {
    id: randomUUID(),
    orderId: params.orderId,
    kind: params.kind,
    toEmail: params.toEmail,
    status: 'pending',
    claimExpiresAt: null,
    providerMessageId: null,
    attemptCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  cmem().emails.push(rec);
  return rec;
}

export async function claimPendingEmailDelivery(deliveryId: string): Promise<StoredEmailDelivery | null> {
  const now = new Date();
  const claimExpiresAt = new Date(now.getTime() + 60_000);
  const db = getDb();
  if (db) {
    const rows = await db
      .update(emailDeliveries)
      .set({ status: 'sending', claimExpiresAt, updatedAt: now })
      .where(
        and(
          eq(emailDeliveries.id, deliveryId),
          or(
            eq(emailDeliveries.status, 'pending'),
            and(eq(emailDeliveries.status, 'sending'), lte(emailDeliveries.claimExpiresAt, now)),
          ),
        ),
      )
      .returning();
    const row = rows[0];
    if (!row) return null;
    const order = await getOrderById(row.orderId);
    if (!order || order.deletedAt || (row.kind !== 'privacy_delete_confirm' && order.entitlementStatus !== 'active')) {
      await db.update(emailDeliveries).set({ status: 'cancelled', updatedAt: new Date() }).where(eq(emailDeliveries.id, row.id));
      return null;
    }
    return {
      id: row.id,
      orderId: row.orderId,
      kind: row.kind as StoredEmailDelivery['kind'],
      toEmail: row.toEmail,
      status: 'sending',
      claimExpiresAt,
      providerMessageId: row.providerMessageId,
      attemptCount: row.attemptCount,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  const rec = cmem().emails.find((e) => e.id === deliveryId);
  if (!rec) return null;
  if (!(rec.status === 'pending' || (rec.status === 'sending' && rec.claimExpiresAt && rec.claimExpiresAt <= now))) {
    return null;
  }
  const order = await getOrderById(rec.orderId);
  if (!order || order.deletedAt || (rec.kind !== 'privacy_delete_confirm' && order.entitlementStatus !== 'active')) {
    rec.status = 'cancelled';
    rec.updatedAt = now;
    return null;
  }
  rec.status = 'sending';
  rec.claimExpiresAt = claimExpiresAt;
  rec.updatedAt = now;
  return rec;
}

export async function finalizeEmailDelivery(
  deliveryId: string,
  status: 'sent' | 'failed',
  providerMessageId?: string,
): Promise<void> {
  const now = new Date();
  const db = getDb();
  if (db) {
    await db
      .update(emailDeliveries)
      .set({
        status,
        providerMessageId: providerMessageId ?? null,
        attemptCount: sql`${emailDeliveries.attemptCount} + 1`,
        updatedAt: now,
      })
      .where(eq(emailDeliveries.id, deliveryId));
    return;
  }
  const rec = cmem().emails.find((e) => e.id === deliveryId);
  if (rec) {
    rec.status = status;
    rec.providerMessageId = providerMessageId ?? null;
    rec.attemptCount++;
    rec.updatedAt = now;
  }
}

export async function findSweepableJobsAndEmails(now = new Date()): Promise<{
  jobIds: string[];
  emailIds: string[];
}> {
  const orphanCutoff = new Date(now.getTime() - 60_000);
  const db = getDb();
  if (db) {
    const jobRows = await db
      .select({ id: reportJobs.id, orderId: reportJobs.orderId, status: reportJobs.status, leaseExpiresAt: reportJobs.leaseExpiresAt, nextRetryAt: reportJobs.nextRetryAt, createdAt: reportJobs.createdAt })
      .from(reportJobs);
    const jobIds: string[] = [];
    for (const r of jobRows) {
      const o = await getOrderById(r.orderId);
      if (!o || o.deletedAt || o.entitlementStatus !== 'active') continue;
      const isOrphan = r.status === 'pending' && r.createdAt <= orphanCutoff;
      const isZombie = (r.status === 'generating' || r.status === 'validating') && r.leaseExpiresAt && r.leaseExpiresAt <= now;
      const isRetry = r.status === 'failed_retryable' && r.nextRetryAt && r.nextRetryAt <= now;
      if (isOrphan || isZombie || isRetry) jobIds.push(r.id);
    }
    const emailRows = await db
      .select()
      .from(emailDeliveries)
      .where(
        or(
          eq(emailDeliveries.status, 'pending'),
          and(eq(emailDeliveries.status, 'sending'), lte(emailDeliveries.claimExpiresAt, now)),
        ),
      );
    return { jobIds, emailIds: emailRows.map((e) => e.id) };
  }

  const jobIds: string[] = [];
  for (const r of cmem().jobs.values()) {
    const o = cmem().orders.get(r.orderId);
    if (!o || o.deletedAt || o.entitlementStatus !== 'active') continue;
    const isOrphan = r.status === 'pending' && r.createdAt <= orphanCutoff;
    const isZombie = (r.status === 'generating' || r.status === 'validating') && r.leaseExpiresAt && r.leaseExpiresAt <= now;
    const isRetry = r.status === 'failed_retryable' && r.nextRetryAt && r.nextRetryAt <= now;
    if (isOrphan || isZombie || isRetry) jobIds.push(r.id);
  }
  const emailIds = cmem()
    .emails.filter((e) => e.status === 'pending' || (e.status === 'sending' && e.claimExpiresAt && e.claimExpiresAt <= now))
    .map((e) => e.id);
  return { jobIds, emailIds };
}

// --- Privacy Data Deletion (P1-3) ---
export async function createPrivacyDeleteToken(email: string): Promise<{ token: string; orderCount: number }> {
  const norm = email.trim().toLowerCase();
  const matched = await findActiveOrdersByEmail(norm);
  // Also include refunded/unpaid non-deleted orders for that email
  const allOrderIds: string[] = [];
  const db = getDb();
  if (db) {
    const rows = await db
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(sql`lower(${orders.email})`, norm), isNull(orders.deletedAt)));
    for (const r of rows) allOrderIds.push(r.id);
  } else {
    for (const o of cmem().orders.values()) {
      if (o.email.trim().toLowerCase() === norm && !o.deletedAt) allOrderIds.push(o.id);
    }
  }
  const token = randomBytes(24).toString('hex');
  cmem().deleteConfirmTokens.set(sha256Hex(token), {
    email: norm,
    orderIds: allOrderIds.length > 0 ? allOrderIds : matched.map((m) => m.id),
    expiresAt: new Date(Date.now() + 24 * 3_600_000),
    usedAt: null,
  });
  return { token, orderCount: allOrderIds.length };
}

export async function confirmUserDataDeletionByToken(rawToken: string): Promise<{ ok: true; deletedOrders: number } | { ok: false }> {
  const entry = cmem().deleteConfirmTokens.get(sha256Hex(rawToken));
  if (!entry || entry.usedAt || entry.expiresAt <= new Date()) return { ok: false };
  entry.usedAt = new Date();
  for (const oid of entry.orderIds) {
    await confirmUserDataDeletion(oid);
  }
  return { ok: true, deletedOrders: entry.orderIds.length };
}

export async function confirmUserDataDeletion(orderId: string): Promise<boolean> {
  const order = await getOrderById(orderId);
  if (!order) return false;
  const now = new Date();
  const redactedEmail = `deleted-${randomUUID().replace(/-/g, '').slice(0, 16)}@redacted.local`;
  const db = getDb();

  await revokeOrderTokens(orderId);
  await cancelOrderJobAndEmails(orderId, 'cancelled_deleted');

  if (db) {
    await db
      .update(orders)
      .set({
        deletedAt: now,
        entitlementStatus: 'revoked_deleted',
        email: redactedEmail,
        updatedAt: now,
      })
      .where(eq(orders.id, orderId));
    await db
      .update(emailDeliveries)
      .set({ toEmail: redactedEmail, updatedAt: now })
      .where(eq(emailDeliveries.orderId, orderId));
    await db
      .update(reportJobs)
      .set({
        status: 'cancelled_deleted',
        sectionCheckpoints: {},
        reportContent: null,
        leaseOwner: null,
        leaseExpiresAt: null,
        updatedAt: now,
      })
      .where(eq(reportJobs.orderId, orderId));
    await db
      .update(baziCharts)
      .set({
        deletedAt: now,
        inputSnapshot: null,
        basisSnapshot: null,
        chartSnapshot: REDACTED_CHART_SNAPSHOT as unknown as Record<string, unknown>,
        evidenceSnapshot: REDACTED_EVIDENCE_SNAPSHOT as unknown as Record<string, unknown>,
      })
      .where(eq(baziCharts.id, order.chartId));
    return true;
  }

  order.deletedAt = now;
  order.entitlementStatus = 'revoked_deleted';
  order.email = redactedEmail;
  order.updatedAt = now;
  for (const em of cmem().emails) {
    if (em.orderId === orderId) {
      em.toEmail = redactedEmail;
      em.updatedAt = now;
    }
  }
  const job = cmem().jobs.get(orderId);
  if (job) {
    job.status = 'cancelled_deleted';
    job.sectionCheckpoints = {};
    job.reportContent = null;
    job.leaseOwner = null;
    job.leaseExpiresAt = null;
    job.updatedAt = now;
  }
  // Also purge PII on bazi_charts while keeping shared free_profiles cache intact
  const memDb = (
    globalThis as unknown as {
      __ichingMemDb?: {
        charts: Map<
          string,
          {
            deletedAt: Date | null;
            inputSnapshot: unknown;
            basisSnapshot: unknown;
            chartSnapshot: unknown;
            evidenceSnapshot: unknown;
          }
        >;
      };
    }
  ).__ichingMemDb;
  const chart = memDb?.charts.get(order.chartId);
  if (chart) {
    chart.deletedAt = now;
    chart.inputSnapshot = null;
    chart.basisSnapshot = null;
    chart.chartSnapshot = REDACTED_CHART_SNAPSHOT;
    chart.evidenceSnapshot = REDACTED_EVIDENCE_SNAPSHOT;
  }
  return true;
}
