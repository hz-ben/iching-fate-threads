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
  users,
} from '@/db/schema';
import { authMem } from './auth/session';
import type { NormalizedPaymentEvent, OrderSource, PaymentProviderName } from './payments/types';
import {
  clawbackTopupCredits,
  grantCredits,
  refundOrderCredits,
  restoreDisputeHeldTopupCredits,
  spendCreditsFEFO,
} from './credits/ledger';
import {
  checkTopupCheckoutIdConflict,
  checkTopupPaymentIdConflict,
  getTopupOrderById,
  resolveTopupOrderForPaymentEvent,
  saveTopupOrderRow,
  withTopupLock,
  type StoredTopupOrder,
} from './credits/topups';
import { topupOrders } from '@/db/schema';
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

export interface PaidChapterHighlightPair {
  strength: string;
  risk: string;
}

export interface PaidChapterScenarioCard {
  situation: string;
  instinct: string;
  betterMove: string;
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
  keywords?: string[];
  coreTakeaway?: string;
  highlightPair?: PaidChapterHighlightPair;
  scenarioCard?: PaidChapterScenarioCard;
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

export type SettlementMode = 'legacy_fiat' | 'credits';

export interface StoredOrder {
  id: string;
  userId: string | null;
  chartId: string;
  freeProfileId: string;
  email: string;
  orderSessionHash: string;
  orderSource: OrderSource;
  settlementMode: SettlementMode;
  productType: ReportProductType;
  paymentProvider: PaymentProviderName | null;
  providerCheckoutId: string | null;
  providerPaymentId: string | null;
  stripeSessionId: string | null;
  stripePaymentIntentId: string | null;
  amountCents: number;
  priceCredits: number | null;
  paidCreditsUsed: number;
  bonusCreditsUsed: number;
  topupOrderId: string | null;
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
  orderId: string | null;
  topupOrderId: string | null;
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
  const settlementMode: SettlementMode =
    row.settlementMode === 'credits' ? 'credits' : 'legacy_fiat';
  const productType = normalizeProductType(row.productType ?? row.attribution?.productType);
  let paymentProvider = (row.paymentProvider as PaymentProviderName | null) ?? null;
  if (orderSource === 'purchase' && settlementMode !== 'credits' && !paymentProvider) {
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
    settlementMode,
    productType,
    paymentProvider,
    providerCheckoutId: row.providerCheckoutId ?? row.stripeSessionId ?? null,
    providerPaymentId: row.providerPaymentId ?? row.stripePaymentIntentId ?? null,
    stripeSessionId: row.stripeSessionId,
    stripePaymentIntentId: row.stripePaymentIntentId,
    amountCents: row.amountCents,
    priceCredits: row.priceCredits ?? null,
    paidCreditsUsed: row.paidCreditsUsed ?? 0,
    bonusCreditsUsed: row.bonusCreditsUsed ?? 0,
    topupOrderId: row.topupOrderId ?? null,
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
  settlementMode?: SettlementMode;
  productType?: ReportProductType;
  paymentProvider?: PaymentProviderName | null;
  amountCents?: number;
  priceCredits?: number | null;
  paidCreditsUsed?: number;
  bonusCreditsUsed?: number;
  topupOrderId?: string | null;
  currency?: string;
  attribution?: Record<string, unknown>;
}): Promise<StoredOrder> {
  const amountCents = params.amountCents ?? 1900;
  const currency = params.currency ?? 'usd';
  const orderSessionHash = sha256Hex(params.orderSessionToken);
  const orderSource: OrderSource = params.orderSource ?? 'purchase';
  const settlementMode: SettlementMode = params.settlementMode ?? 'legacy_fiat';
  const productType: ReportProductType =
    params.productType ?? normalizeProductType(params.attribution?.productType);
  const paymentProvider: PaymentProviderName | null =
    orderSource === 'redeem'
      ? null
      : settlementMode === 'credits' && params.paymentProvider === null
        ? null
        : (params.paymentProvider ?? 'demo');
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
        settlementMode,
        productType,
        paymentProvider,
        amountCents,
        priceCredits: params.priceCredits ?? null,
        paidCreditsUsed: params.paidCreditsUsed ?? 0,
        bonusCreditsUsed: params.bonusCreditsUsed ?? 0,
        topupOrderId: params.topupOrderId ?? null,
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
    settlementMode,
    productType,
    paymentProvider,
    providerCheckoutId: null,
    providerPaymentId: null,
    stripeSessionId: null,
    stripePaymentIntentId: null,
    amountCents,
    priceCredits: params.priceCredits ?? null,
    paidCreditsUsed: params.paidCreditsUsed ?? 0,
    bonusCreditsUsed: params.bonusCreditsUsed ?? 0,
    topupOrderId: params.topupOrderId ?? null,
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

export async function linkOrderTopupId(orderId: string, topupOrderId: string): Promise<void> {
  const now = new Date();
  const db = getDb();
  if (db) {
    await db
      .update(orders)
      .set({ topupOrderId, updatedAt: now })
      .where(eq(orders.id, orderId));
    return;
  }
  const o = cmem().orders.get(orderId);
  if (o) {
    o.topupOrderId = topupOrderId;
    o.updatedAt = now;
  }
}

export async function finalizeCreditsSettledOrder(params: {
  orderId: string;
  paidCreditsUsed: number;
  bonusCreditsUsed: number;
}): Promise<{ order: StoredOrder; job: StoredReportJob } | null> {
  const now = new Date();
  const db = getDb();
  if (db) {
    const out = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM orders WHERE id = ${params.orderId} FOR UPDATE`);
      const fresh = await getOrderById(params.orderId, tx as unknown as ReturnType<typeof getDb>);
      if (!fresh || fresh.deletedAt) return null;
      fresh.paymentStatus = 'paid';
      fresh.entitlementStatus = 'active';
      fresh.paidCreditsUsed = params.paidCreditsUsed;
      fresh.bonusCreditsUsed = params.bonusCreditsUsed;
      fresh.updatedAt = now;
      await saveOrderRow(fresh, tx as unknown as ReturnType<typeof getDb>);
      const job = await ensureOrResumeReportJob(fresh.id, tx as unknown as ReturnType<typeof getDb>);
      return { order: fresh, job };
    });
    if (out) {
      await recordAnalyticsEvent({
        eventName: 'order_paid',
        visitorAnonId: out.order.orderSessionHash.slice(0, 16),
        chartId: out.order.chartId,
        properties: {
          orderId: out.order.id,
          amountCents: out.order.amountCents,
          provider: 'credits',
          paidCreditsUsed: params.paidCreditsUsed,
          bonusCreditsUsed: params.bonusCreditsUsed,
        },
      });
    }
    return out;
  }

  return withOrderLock(params.orderId, async () => {
    const fresh = await getOrderById(params.orderId);
    if (!fresh || fresh.deletedAt) return null;
    fresh.paymentStatus = 'paid';
    fresh.entitlementStatus = 'active';
    fresh.paidCreditsUsed = params.paidCreditsUsed;
    fresh.bonusCreditsUsed = params.bonusCreditsUsed;
    fresh.updatedAt = now;
    await saveOrderRow(fresh);
    const job = await ensureOrResumeReportJob(fresh.id);
    await recordAnalyticsEvent({
      eventName: 'order_paid',
      visitorAnonId: fresh.orderSessionHash.slice(0, 16),
      chartId: fresh.chartId,
      properties: {
        orderId: fresh.id,
        amountCents: fresh.amountCents,
        provider: 'credits',
        paidCreditsUsed: params.paidCreditsUsed,
        bonusCreditsUsed: params.bonusCreditsUsed,
      },
    });
    return { order: fresh, job };
  });
}

export async function syncLinkedOrderPaymentStatus(
  orderId: string,
  nextStatus: PaymentStatus,
  expectedCurrent?: PaymentStatus,
): Promise<void> {
  const now = new Date();
  const db = getDb();
  if (db) {
    const conds = [eq(orders.id, orderId), isNull(orders.deletedAt)];
    if (expectedCurrent) {
      conds.push(eq(orders.paymentStatus, expectedCurrent));
    } else if (nextStatus === 'refund_requested') {
      conds.push(inArray(orders.paymentStatus, ['paid', 'partially_refunded', 'disputed_won']));
    }
    await db.update(orders).set({ paymentStatus: nextStatus, updatedAt: now }).where(and(...conds));
    return;
  }
  await withOrderLock(orderId, async () => {
    const o = await getOrderById(orderId);
    if (!o || o.deletedAt) return;
    if (expectedCurrent && o.paymentStatus !== expectedCurrent) return;
    if (
      !expectedCurrent &&
      nextStatus === 'refund_requested' &&
      o.paymentStatus !== 'paid' &&
      o.paymentStatus !== 'partially_refunded' &&
      o.paymentStatus !== 'disputed_won'
    ) {
      return;
    }
    o.paymentStatus = nextStatus;
    o.updatedAt = now;
  });
}

/**
 * Atomically spends credits and inserts a paid/active order + pending report job in one transaction (zero orphan orders).
 */
export async function createAndFinalizeCreditsOrderTx(params: {
  userId: string;
  chartId: string;
  freeProfileId: string;
  email: string;
  orderSessionToken: string;
  productType: ReportProductType;
  priceCredits: number;
  currency: string;
  attribution?: Record<string, unknown>;
}): Promise<
  | { ok: true; order: StoredOrder; job: StoredReportJob; paidCreditsUsed: number; bonusCreditsUsed: number }
  | { ok: false; reason: 'insufficient_balance' | 'account_in_debt'; availableCredits: number }
> {
  const orderId = randomUUID();
  const orderSessionHash = sha256Hex(params.orderSessionToken);
  const now = new Date();
  const db = getDb();

  if (db) {
    const res = await db.transaction(async (txRaw) => {
      const tx = txRaw as unknown as ReturnType<typeof getDb>;
      const spend = await spendCreditsFEFO({
        userId: params.userId,
        amount: params.priceCredits,
        idempotencyKey: `order_spend:${orderId}`,
        refType: 'order',
        refId: orderId,
        metadata: { productType: params.productType, chartId: params.chartId },
        tx,
      });
      if (!spend.ok) return spend;

      const [row] = await txRaw
        .insert(orders)
        .values({
          id: orderId,
          userId: params.userId,
          chartId: params.chartId,
          freeProfileId: params.freeProfileId,
          email: params.email.trim().toLowerCase(),
          orderSessionHash,
          orderSource: 'purchase',
          settlementMode: 'credits',
          productType: params.productType,
          paymentProvider: null,
          amountCents: params.priceCredits,
          priceCredits: params.priceCredits,
          paidCreditsUsed: spend.paidUsed,
          bonusCreditsUsed: spend.bonusUsed,
          currency: params.currency,
          paymentStatus: 'paid',
          entitlementStatus: 'active',
          attribution: params.attribution ?? {},
        })
        .returning();
      const job = await ensureOrResumeReportJob(orderId, tx);
      return {
        ok: true as const,
        order: mapOrderRow(row),
        job,
        paidCreditsUsed: spend.paidUsed,
        bonusCreditsUsed: spend.bonusUsed,
      };
    });
    if (res.ok) {
      await recordAnalyticsEvent({
        eventName: 'order_paid',
        visitorAnonId: res.order.orderSessionHash.slice(0, 16),
        chartId: res.order.chartId,
        properties: {
          orderId: res.order.id,
          amountCents: res.order.amountCents,
          provider: 'credits',
          paidCreditsUsed: res.paidCreditsUsed,
          bonusCreditsUsed: res.bonusCreditsUsed,
        },
      });
    }
    return res;
  }

  return withOrderLock(orderId, async () => {
    const spend = await spendCreditsFEFO({
      userId: params.userId,
      amount: params.priceCredits,
      idempotencyKey: `order_spend:${orderId}`,
      refType: 'order',
      refId: orderId,
      metadata: { productType: params.productType, chartId: params.chartId },
    });
    if (!spend.ok) return spend;

    const order: StoredOrder = {
      id: orderId,
      userId: params.userId,
      chartId: params.chartId,
      freeProfileId: params.freeProfileId,
      email: params.email.trim().toLowerCase(),
      orderSessionHash,
      orderSource: 'purchase',
      settlementMode: 'credits',
      productType: params.productType,
      paymentProvider: null,
      providerCheckoutId: null,
      providerPaymentId: null,
      stripeSessionId: null,
      stripePaymentIntentId: null,
      amountCents: params.priceCredits,
      priceCredits: params.priceCredits,
      paidCreditsUsed: spend.paidUsed,
      bonusCreditsUsed: spend.bonusUsed,
      topupOrderId: null,
      refundedCents: 0,
      currency: params.currency,
      paymentStatus: 'paid',
      entitlementStatus: 'active',
      deletedAt: null,
      attribution: params.attribution ?? {},
      createdAt: now,
      updatedAt: now,
    };
    cmem().orders.set(order.id, order);
    const job = await ensureOrResumeReportJob(order.id);
    await recordAnalyticsEvent({
      eventName: 'order_paid',
      visitorAnonId: order.orderSessionHash.slice(0, 16),
      chartId: order.chartId,
      properties: {
        orderId: order.id,
        amountCents: order.amountCents,
        provider: 'credits',
        paidCreditsUsed: spend.paidUsed,
        bonusCreditsUsed: spend.bonusUsed,
      },
    });
    return {
      ok: true as const,
      order,
      job,
      paidCreditsUsed: spend.paidUsed,
      bonusCreditsUsed: spend.bonusUsed,
    };
  });
}

/**
 * Atomically checks order & linked topup refund eligibility, refunds credits, and revokes order/tokens/job in one transaction.
 * Strictly follows canonical lock order: topup_orders -> orders -> credit_accounts -> credit_lots.
 */
export async function refundCreditsOrderAtomic(params: {
  orderId: string;
  creditUserId: string;
}): Promise<
  | { ok: true; refundedPaid: number; refundedBonus: number; refundedTotal: number }
  | { ok: false; status: number; error: string }
> {
  const now = new Date();
  const initialOrder = await getOrderById(params.orderId);
  if (!initialOrder || initialOrder.deletedAt) {
    return { ok: false, status: 404, error: 'Not found' };
  }
  const topupOrderId = initialOrder.topupOrderId;
  const db = getDb();

  const isTopupBlocked = (topup: StoredTopupOrder | null): boolean =>
    Boolean(
      topup &&
        (topup.paymentStatus === 'refund_requested' ||
          topup.paymentStatus === 'fully_refunded' ||
          topup.paymentStatus === 'partially_refunded' ||
          topup.paymentStatus === 'disputed_open' ||
          topup.paymentStatus === 'disputed_lost' ||
          topup.refundedCents > 0),
    );

  if (db) {
    type RefundResult =
      | { ok: true; refundedPaid: number; refundedBonus: number; refundedTotal: number }
      | { ok: false; status: number; error: string };
    const runAttempt = async (
      knownTopupId: string | null,
    ): Promise<RefundResult | { retryWithTopupId: string }> =>
      db.transaction(async (txRaw) => {
        const tx = txRaw as unknown as ReturnType<typeof getDb>;
        let topup: StoredTopupOrder | null = null;
        if (knownTopupId) {
          await txRaw.execute(sql`SELECT id FROM topup_orders WHERE id = ${knownTopupId} FOR UPDATE`);
          topup = await getTopupOrderById(knownTopupId, tx);
        }
        await txRaw.execute(sql`SELECT id FROM orders WHERE id = ${params.orderId} FOR UPDATE`);
        const fresh = await getOrderById(params.orderId, tx);
        if (!fresh || fresh.deletedAt) {
          return { ok: false as const, status: 404, error: 'Not found' };
        }
        // Never invert lock order (orders -> topup_orders); exit and retry locking topup_orders first.
        if (!knownTopupId && fresh.topupOrderId) {
          return { retryWithTopupId: fresh.topupOrderId };
        }
        if (fresh.paymentStatus === 'fully_refunded' || fresh.entitlementStatus === 'revoked_refund') {
          return { ok: false as const, status: 409, error: 'Order is already refunded.' };
        }
        if (
          fresh.paymentStatus === 'partially_refunded' ||
          fresh.paymentStatus === 'refund_requested' ||
          fresh.paymentStatus === 'disputed_open' ||
          fresh.paymentStatus === 'disputed_lost' ||
          fresh.refundedCents > 0
        ) {
          return { ok: false as const, status: 409, error: `Order cannot be refunded in status ${fresh.paymentStatus}.` };
        }
        if (isTopupBlocked(topup)) {
          return {
            ok: false as const,
            status: 409,
            error: `Linked top-up is in status ${topup!.paymentStatus} (refunded ${topup!.refundedCents} cents).`,
          };
        }
        const refunded = await refundOrderCredits({
          userId: params.creditUserId,
          orderId: fresh.id,
          idempotencyKey: `order_failure_refund:${fresh.id}`,
          tx,
        });
        if (!refunded.ok) {
          return { ok: false as const, status: 409, error: refunded.error };
        }
        fresh.paymentStatus = 'fully_refunded';
        fresh.entitlementStatus = 'revoked_refund';
        fresh.refundedCents = fresh.amountCents;
        fresh.updatedAt = now;
        await saveOrderRow(fresh, tx);
        await revokeOrderTokens(fresh.id, tx);
        await cancelOrderJobAndEmails(fresh.id, 'cancelled_entitlement', tx);
        return {
          ok: true as const,
          refundedPaid: refunded.refundedPaid,
          refundedBonus: refunded.refundedBonus,
          refundedTotal: refunded.refundedTotal,
        };
      });

    const first = await runAttempt(topupOrderId);
    if ('retryWithTopupId' in first) {
      const second = await runAttempt(first.retryWithTopupId);
      if ('retryWithTopupId' in second) {
        return { ok: false, status: 409, error: 'Order top-up link changed concurrently. Please retry.' };
      }
      return second;
    }
    return first;
  }

  type MemRefundResult =
    | { ok: true; refundedPaid: number; refundedBonus: number; refundedTotal: number }
    | { ok: false; status: number; error: string };
  const runMemAttempt = async (
    knownTopupId: string | null,
  ): Promise<MemRefundResult | { retryWithTopupId: string }> => {
    const inner = () =>
      withOrderLock(params.orderId, async () => {
        const fresh = await getOrderById(params.orderId);
        if (!fresh || fresh.deletedAt) {
          return { ok: false as const, status: 404, error: 'Not found' };
        }
        if (!knownTopupId && fresh.topupOrderId) {
          return { retryWithTopupId: fresh.topupOrderId };
        }
        if (fresh.paymentStatus === 'fully_refunded' || fresh.entitlementStatus === 'revoked_refund') {
          return { ok: false as const, status: 409, error: 'Order is already refunded.' };
        }
        if (
          fresh.paymentStatus === 'partially_refunded' ||
          fresh.paymentStatus === 'refund_requested' ||
          fresh.paymentStatus === 'disputed_open' ||
          fresh.paymentStatus === 'disputed_lost' ||
          fresh.refundedCents > 0
        ) {
          return { ok: false as const, status: 409, error: `Order cannot be refunded in status ${fresh.paymentStatus}.` };
        }
        const topup = knownTopupId ? await getTopupOrderById(knownTopupId) : null;
        if (isTopupBlocked(topup)) {
          return {
            ok: false as const,
            status: 409,
            error: `Linked top-up is in status ${topup!.paymentStatus} (refunded ${topup!.refundedCents} cents).`,
          };
        }
        const refunded = await refundOrderCredits({
          userId: params.creditUserId,
          orderId: fresh.id,
          idempotencyKey: `order_failure_refund:${fresh.id}`,
        });
        if (!refunded.ok) {
          return { ok: false as const, status: 409, error: refunded.error };
        }
        fresh.paymentStatus = 'fully_refunded';
        fresh.entitlementStatus = 'revoked_refund';
        fresh.refundedCents = fresh.amountCents;
        fresh.updatedAt = now;
        await saveOrderRow(fresh);
        await revokeOrderTokens(fresh.id);
        await cancelOrderJobAndEmails(fresh.id, 'cancelled_entitlement');
        return {
          ok: true as const,
          refundedPaid: refunded.refundedPaid,
          refundedBonus: refunded.refundedBonus,
          refundedTotal: refunded.refundedTotal,
        };
      });

    if (knownTopupId) {
      return withTopupLock(knownTopupId, inner);
    }
    return inner();
  };

  const firstMem = await runMemAttempt(topupOrderId);
  if ('retryWithTopupId' in firstMem) {
    const secondMem = await runMemAttempt(firstMem.retryWithTopupId);
    if ('retryWithTopupId' in secondMem) {
      return { ok: false, status: 409, error: 'Order top-up link changed concurrently. Please retry.' };
    }
    return secondMem;
  }
  return firstMem;
}

export async function tryAcquireTopupRefundAttemptAtomic(
  topupOrderId: string,
  opts?: { requireOrderRefundable?: boolean; orderId?: string },
): Promise<
  | {
      acquired: true;
      prevPaymentStatus: 'paid' | 'partially_refunded' | 'disputed_won';
      prevOrderPaymentStatus: PaymentStatus | null;
      linkedOrderId: string | null;
      topup: StoredTopupOrder;
    }
  | { acquired: false; topup: StoredTopupOrder | null; orderBlocked?: boolean; orderStatus?: string }
> {
  const now = new Date();
  const db = getDb();

  const isTopupRefundable = (status: StoredTopupOrder['paymentStatus']) =>
    status === 'paid' || status === 'partially_refunded' || status === 'disputed_won';

  const isOrderBlocked = (order: StoredOrder | null) =>
    !order ||
    Boolean(order.deletedAt) ||
    order.paymentStatus === 'fully_refunded' ||
    order.entitlementStatus === 'revoked_refund' ||
    order.paymentStatus === 'refund_requested' ||
    order.paymentStatus === 'disputed_open' ||
    order.paymentStatus === 'disputed_lost';

  if (db) {
    return db.transaction(async (txRaw) => {
      const tx = txRaw as unknown as ReturnType<typeof getDb>;
      await txRaw.execute(sql`SELECT id FROM topup_orders WHERE id = ${topupOrderId} FOR UPDATE`);
      const current = await getTopupOrderById(topupOrderId, tx);
      if (!current || !isTopupRefundable(current.paymentStatus)) {
        return { acquired: false as const, topup: current };
      }

      const linkedOrderId = opts?.orderId ?? current.fulfilledOrderId ?? current.targetOrderId;
      let linkedOrder: StoredOrder | null = null;
      if (linkedOrderId) {
        await txRaw.execute(sql`SELECT id FROM orders WHERE id = ${linkedOrderId} FOR UPDATE`);
        linkedOrder = await getOrderById(linkedOrderId, tx);
        if (opts?.requireOrderRefundable && isOrderBlocked(linkedOrder)) {
          return {
            acquired: false as const,
            topup: current,
            orderBlocked: true,
            orderStatus: linkedOrder?.paymentStatus ?? 'missing',
          };
        }
      }

      const prevPaymentStatus = current.paymentStatus as 'paid' | 'partially_refunded' | 'disputed_won';
      const prevOrderPaymentStatus = linkedOrder ? linkedOrder.paymentStatus : null;

      const [updatedTopup] = await txRaw
        .update(topupOrders)
        .set({ paymentStatus: 'refund_requested', updatedAt: now })
        .where(eq(topupOrders.id, topupOrderId))
        .returning();

      if (linkedOrder && !linkedOrder.deletedAt && linkedOrder.entitlementStatus === 'active') {
        await txRaw
          .update(orders)
          .set({ paymentStatus: 'refund_requested', updatedAt: now })
          .where(eq(orders.id, linkedOrder.id));
      }

      return {
        acquired: true as const,
        prevPaymentStatus,
        prevOrderPaymentStatus,
        linkedOrderId: linkedOrder?.id ?? null,
        topup: {
          ...current,
          paymentStatus: updatedTopup.paymentStatus as StoredTopupOrder['paymentStatus'],
          updatedAt: updatedTopup.updatedAt,
        },
      };
    });
  }

  return withTopupLock(topupOrderId, async () => {
    const current = await getTopupOrderById(topupOrderId);
    if (!current || !isTopupRefundable(current.paymentStatus)) {
      return { acquired: false as const, topup: current };
    }
    const linkedOrderId = opts?.orderId ?? current.fulfilledOrderId ?? current.targetOrderId;
    const runOrder = async () => {
      const linkedOrder = linkedOrderId ? await getOrderById(linkedOrderId) : null;
      if (linkedOrderId && opts?.requireOrderRefundable && isOrderBlocked(linkedOrder)) {
        return {
          acquired: false as const,
          topup: current,
          orderBlocked: true,
          orderStatus: linkedOrder?.paymentStatus ?? 'missing',
        };
      }
      const prevPaymentStatus = current.paymentStatus as 'paid' | 'partially_refunded' | 'disputed_won';
      const prevOrderPaymentStatus = linkedOrder ? linkedOrder.paymentStatus : null;
      current.paymentStatus = 'refund_requested';
      current.updatedAt = now;
      if (linkedOrder && !linkedOrder.deletedAt && linkedOrder.entitlementStatus === 'active') {
        linkedOrder.paymentStatus = 'refund_requested';
        linkedOrder.updatedAt = now;
      }
      return {
        acquired: true as const,
        prevPaymentStatus,
        prevOrderPaymentStatus,
        linkedOrderId: linkedOrder?.id ?? null,
        topup: { ...current },
      };
    };

    if (linkedOrderId) {
      return withOrderLock(linkedOrderId, runOrder);
    }
    return runOrder();
  });
}

export async function revertTopupRefundAttemptAtomic(
  topupOrderId: string,
  prevTopupStatus: 'paid' | 'partially_refunded' | 'disputed_won',
  linkedOrderId: string | null,
  prevOrderStatus: PaymentStatus | null,
): Promise<void> {
  const now = new Date();
  const db = getDb();
  if (db) {
    await db.transaction(async (txRaw) => {
      await txRaw.execute(sql`SELECT id FROM topup_orders WHERE id = ${topupOrderId} FOR UPDATE`);
      await txRaw
        .update(topupOrders)
        .set({ paymentStatus: prevTopupStatus, updatedAt: now })
        .where(and(eq(topupOrders.id, topupOrderId), eq(topupOrders.paymentStatus, 'refund_requested')));
      if (linkedOrderId && prevOrderStatus) {
        await txRaw.execute(sql`SELECT id FROM orders WHERE id = ${linkedOrderId} FOR UPDATE`);
        await txRaw
          .update(orders)
          .set({ paymentStatus: prevOrderStatus, updatedAt: now })
          .where(
            and(
              eq(orders.id, linkedOrderId),
              eq(orders.paymentStatus, 'refund_requested'),
              isNull(orders.deletedAt),
            ),
          );
      }
    });
    return;
  }

  await withTopupLock(topupOrderId, async () => {
    const t = await getTopupOrderById(topupOrderId);
    if (t && t.paymentStatus === 'refund_requested') {
      t.paymentStatus = prevTopupStatus;
      t.updatedAt = now;
    }
    if (linkedOrderId && prevOrderStatus) {
      await withOrderLock(linkedOrderId, async () => {
        const o = await getOrderById(linkedOrderId);
        if (o && !o.deletedAt && o.paymentStatus === 'refund_requested') {
          o.paymentStatus = prevOrderStatus;
          o.updatedAt = now;
        }
      });
    }
  });
}

export async function markCreditsOrderRefunded(orderId: string): Promise<StoredOrder | null> {
  const now = new Date();
  const db = getDb();
  if (db) {
    return db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`);
      const fresh = await getOrderById(orderId, tx as unknown as ReturnType<typeof getDb>);
      if (!fresh || fresh.deletedAt) return null;
      fresh.paymentStatus = 'fully_refunded';
      fresh.entitlementStatus = 'revoked_refund';
      fresh.refundedCents = fresh.amountCents;
      fresh.updatedAt = now;
      await saveOrderRow(fresh, tx as unknown as ReturnType<typeof getDb>);
      await revokeOrderTokens(fresh.id, tx as unknown as ReturnType<typeof getDb>);
      await cancelOrderJobAndEmails(fresh.id, 'cancelled_entitlement', tx as unknown as ReturnType<typeof getDb>);
      return fresh;
    });
  }
  return withOrderLock(orderId, async () => {
    const fresh = await getOrderById(orderId);
    if (!fresh || fresh.deletedAt) return null;
    fresh.paymentStatus = 'fully_refunded';
    fresh.entitlementStatus = 'revoked_refund';
    fresh.refundedCents = fresh.amountCents;
    fresh.updatedAt = now;
    await saveOrderRow(fresh);
    await revokeOrderTokens(fresh.id);
    await cancelOrderJobAndEmails(fresh.id, 'cancelled_entitlement');
    return fresh;
  });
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
        paidCreditsUsed: o.paidCreditsUsed,
        bonusCreditsUsed: o.bonusCreditsUsed,
        topupOrderId: o.topupOrderId,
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
        topupOrderId: null,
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
  const topupOrderIdHint = isUuid(ev.topupOrderIdHint) ? ev.topupOrderIdHint : null;
  if (db) {
    await db
      .insert(paymentWebhookEvents)
      .values({
        provider: ev.provider,
        eventId: ev.eventId,
        eventType: ev.eventType,
        providerPaymentId: ev.providerPaymentId ?? null,
        orderIdHint,
        topupOrderIdHint,
        status,
        payload: ev as unknown as Record<string, unknown>,
      })
      .onConflictDoUpdate({
        target: [paymentWebhookEvents.provider, paymentWebhookEvents.eventId],
        set: {
          status,
          providerPaymentId: ev.providerPaymentId ?? null,
          orderIdHint,
          topupOrderIdHint,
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

async function recordAndSumConfirmedTopupRefunds(
  topupOrderId: string,
  orderId: string | null,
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
          topupOrderId,
          provider,
          providerRefundId,
          amountCents: refundDeltaCents,
        })
        .onConflictDoNothing();
    }
    const rows = await db
      .select({ total: sql<number>`coalesce(sum(${paymentRefunds.amountCents}), 0)` })
      .from(paymentRefunds)
      .where(eq(paymentRefunds.topupOrderId, topupOrderId));
    return Number(rows[0]?.total ?? 0);
  }

  const memKey = `${provider}:${providerRefundId}`;
  if (providerRefundId && refundDeltaCents !== undefined && refundDeltaCents >= 0) {
    if (!cmem().refunds.has(memKey)) {
      cmem().refunds.set(memKey, {
        id: randomUUID(),
        orderId,
        topupOrderId,
        provider,
        providerRefundId,
        amountCents: refundDeltaCents,
        createdAt: new Date(),
      });
    }
  }
  let sum = 0;
  for (const r of cmem().refunds.values()) {
    if (r.topupOrderId === topupOrderId) sum += r.amountCents;
  }
  return sum;
}

async function findUnmatchedEventsForTopup(topup: StoredTopupOrder): Promise<NormalizedPaymentEvent[]> {
  const db = getDb();
  if (db) {
    const matchConds = [
      eq(paymentWebhookEvents.topupOrderIdHint, topup.id),
      eq(paymentWebhookEvents.orderIdHint, topup.id),
    ];
    if (topup.targetOrderId) {
      matchConds.push(eq(paymentWebhookEvents.orderIdHint, topup.targetOrderId));
    }
    if (topup.providerPaymentId) {
      matchConds.push(eq(paymentWebhookEvents.providerPaymentId, topup.providerPaymentId));
    }
    const rows = await db
      .select()
      .from(paymentWebhookEvents)
      .where(
        and(
          eq(paymentWebhookEvents.status, 'unmatched_retry'),
          eq(paymentWebhookEvents.provider, topup.paymentProvider),
          or(...matchConds),
        ),
      )
      .orderBy(asc(paymentWebhookEvents.receivedAt));
    return rows.map((r) => r.payload as unknown as NormalizedPaymentEvent);
  }

  const out: StoredWebhookEvent[] = [];
  for (const w of cmem().webhookEvents.values()) {
    if (w.status !== 'unmatched_retry') continue;
    if (w.provider !== topup.paymentProvider) continue;
    const matchesTopupId = w.event.topupOrderIdHint === topup.id || w.orderIdHint === topup.id;
    const matchesTarget = Boolean(topup.targetOrderId && w.orderIdHint === topup.targetOrderId);
    const matchesPid = Boolean(w.providerPaymentId && w.providerPaymentId === topup.providerPaymentId);
    if (matchesTopupId || matchesTarget || matchesPid) out.push(w);
  }
  out.sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
  return out.map((w) => w.event);
}

async function isUserExplicitlyDeleted(userId: string, txDb?: ReturnType<typeof getDb>): Promise<boolean> {
  const db = txDb ?? getDb();
  if (db) {
    const rows = await db
      .select({ deletedAt: users.deletedAt })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return Boolean(rows[0]?.deletedAt);
  }
  return Boolean(authMem().users.get(userId)?.deletedAt);
}

async function applyTopupPaymentLifecycleEvent(
  initialTopup: StoredTopupOrder,
  ev: NormalizedPaymentEvent,
): Promise<{
  outcome: 'processed' | 'duplicate' | 'ignored' | 'needs_review';
  order?: StoredOrder;
  topup?: StoredTopupOrder;
  job?: StoredReportJob;
}> {
  const result = await withTopupLock(initialTopup.id, async () => {
    const db = getDb();

    const runInLock = async (txDb?: ReturnType<typeof getDb>): Promise<{
      outcome: 'processed' | 'duplicate' | 'ignored' | 'needs_review';
      topup: StoredTopupOrder;
      order?: StoredOrder;
      job?: StoredReportJob;
      shouldReplayUnmatched: boolean;
      pendingAnalytics: PendingAnalytics[];
      needsReviewReason?: string;
    }> => {
      const dedupStatus = await getWebhookEventStatus(ev.provider, ev.eventId, txDb);
      const freshTopup = (await getTopupOrderById(initialTopup.id, txDb)) ?? initialTopup;
      if (dedupStatus === 'processed' || dedupStatus === 'needs_review') {
        return { outcome: 'duplicate', topup: freshTopup, shouldReplayUnmatched: false, pendingAnalytics: [] };
      }

      const allowLegacyM3Demo =
        process.env.NODE_ENV === 'test' &&
        freshTopup.paymentProvider === 'demo' &&
        ev.provider === 'stripe';
      if (freshTopup.paymentProvider !== ev.provider && !allowLegacyM3Demo) {
        await upsertWebhookEventStatus(ev, 'ignored', txDb);
        return { outcome: 'ignored', topup: freshTopup, shouldReplayUnmatched: false, pendingAnalytics: [] };
      }

      if (ev.providerCheckoutId && !freshTopup.providerCheckoutId) {
        const conflictId = await checkTopupCheckoutIdConflict(ev.provider, ev.providerCheckoutId, freshTopup.id, txDb);
        if (conflictId) {
          await upsertWebhookEventStatus(ev, 'needs_review', txDb);
          return {
            outcome: 'needs_review',
            topup: freshTopup,
            shouldReplayUnmatched: false,
            pendingAnalytics: [],
            needsReviewReason: `Conflicting providerCheckoutId ${ev.providerCheckoutId} already bound to topup ${conflictId}`,
          };
        }
        // Reverse cross-table conflict check against legacy/other orders
        let orderConflictId: string | null = null;
        if (txDb) {
          const ordRows = await txDb
            .select({ id: orders.id })
            .from(orders)
            .where(and(eq(orders.paymentProvider, ev.provider), eq(orders.providerCheckoutId, ev.providerCheckoutId)))
            .limit(1);
          const hitId = ordRows[0]?.id ?? null;
          if (hitId && hitId !== freshTopup.targetOrderId && hitId !== freshTopup.fulfilledOrderId) {
            orderConflictId = hitId;
          }
        } else {
          for (const other of cmem().orders.values()) {
            if (
              other.id !== freshTopup.targetOrderId &&
              other.id !== freshTopup.fulfilledOrderId &&
              other.paymentProvider === ev.provider &&
              other.providerCheckoutId === ev.providerCheckoutId
            ) {
              orderConflictId = other.id;
              break;
            }
          }
        }
        if (orderConflictId) {
          await upsertWebhookEventStatus(ev, 'needs_review', txDb);
          return {
            outcome: 'needs_review',
            topup: freshTopup,
            shouldReplayUnmatched: false,
            pendingAnalytics: [],
            needsReviewReason: `Conflicting providerCheckoutId ${ev.providerCheckoutId} already bound to order ${orderConflictId}`,
          };
        }
        freshTopup.providerCheckoutId = ev.providerCheckoutId;
      }
      if (ev.providerPaymentId && !freshTopup.providerPaymentId) {
        const conflictId = await checkTopupPaymentIdConflict(ev.provider, ev.providerPaymentId, freshTopup.id, txDb);
        if (conflictId) {
          await upsertWebhookEventStatus(ev, 'needs_review', txDb);
          return {
            outcome: 'needs_review',
            topup: freshTopup,
            shouldReplayUnmatched: false,
            pendingAnalytics: [],
            needsReviewReason: `Conflicting providerPaymentId ${ev.providerPaymentId} already bound to topup ${conflictId}`,
          };
        }
        // Reverse cross-table conflict check against legacy/other orders
        let orderConflictId: string | null = null;
        if (txDb) {
          const ordRows = await txDb
            .select({ id: orders.id })
            .from(orders)
            .where(and(eq(orders.paymentProvider, ev.provider), eq(orders.providerPaymentId, ev.providerPaymentId)))
            .limit(1);
          const hitId = ordRows[0]?.id ?? null;
          if (hitId && hitId !== freshTopup.targetOrderId && hitId !== freshTopup.fulfilledOrderId) {
            orderConflictId = hitId;
          }
        } else {
          for (const other of cmem().orders.values()) {
            if (
              other.id !== freshTopup.targetOrderId &&
              other.id !== freshTopup.fulfilledOrderId &&
              other.paymentProvider === ev.provider &&
              other.providerPaymentId === ev.providerPaymentId
            ) {
              orderConflictId = other.id;
              break;
            }
          }
        }
        if (orderConflictId) {
          await upsertWebhookEventStatus(ev, 'needs_review', txDb);
          return {
            outcome: 'needs_review',
            topup: freshTopup,
            shouldReplayUnmatched: false,
            pendingAnalytics: [],
            needsReviewReason: `Conflicting providerPaymentId ${ev.providerPaymentId} already bound to order ${orderConflictId}`,
          };
        }
        freshTopup.providerPaymentId = ev.providerPaymentId;
      }

      let linkedOrder: StoredOrder | undefined;
      let job: StoredReportJob | undefined;
      let shouldReplayUnmatched = false;
      const pendingAnalytics: PendingAnalytics[] = [];

      // Canonical lock order: topup_orders -> orders -> credit_accounts -> credit_lots
      const loadTargetOrderLocked = async (): Promise<StoredOrder | null> => {
        const oid = freshTopup.fulfilledOrderId ?? freshTopup.targetOrderId;
        if (!oid) return null;
        if (txDb) {
          await txDb.execute(sql`SELECT id FROM orders WHERE id = ${oid} FOR UPDATE`);
        }
        return getOrderById(oid, txDb);
      };

      const runTargetSection = async <T>(fn: (target: StoredOrder | null) => Promise<T>): Promise<T> => {
        const oid = freshTopup.fulfilledOrderId ?? freshTopup.targetOrderId;
        if (!oid || txDb) {
          const target = await loadTargetOrderLocked();
          return fn(target);
        }
        return withOrderLock(oid, async () => {
          const target = await getOrderById(oid);
          return fn(target);
        });
      };

      if (ev.kind === 'checkout_completed') {
        if (ev.paid === false) {
          await upsertWebhookEventStatus(ev, 'ignored', txDb);
          return { outcome: 'ignored', topup: freshTopup, shouldReplayUnmatched: false, pendingAnalytics };
        }

        const amountMismatch =
          ev.acceptedAmountCents && ev.acceptedAmountCents.length > 0
            ? !ev.acceptedAmountCents.includes(freshTopup.amountCents)
            : ev.amountTotalCents !== undefined && ev.amountTotalCents !== freshTopup.amountCents;
        const currencyMismatch =
          ev.currency !== undefined && ev.currency.toLowerCase() !== freshTopup.currency.toLowerCase();

        if (amountMismatch || currencyMismatch) {
          await saveTopupOrderRow(freshTopup, txDb);
          await upsertWebhookEventStatus(ev, 'needs_review', txDb);
          return {
            outcome: 'needs_review',
            topup: freshTopup,
            shouldReplayUnmatched: false,
            pendingAnalytics,
            needsReviewReason: `Amount/currency mismatch on topup event ${ev.eventId}: expected ${freshTopup.amountCents} ${freshTopup.currency}, got ${ev.amountTotalCents ?? 'n/a'} ${ev.currency ?? 'n/a'}`,
          };
        }

        // Do not silently credit a deleted user's late payment (pack or direct_shortfall); flag for ops manual refund
        if (await isUserExplicitlyDeleted(freshTopup.userId, txDb)) {
          freshTopup.paymentStatus = 'paid';
          await saveTopupOrderRow(freshTopup, txDb);
          await upsertWebhookEventStatus(ev, 'needs_review', txDb);
          return {
            outcome: 'needs_review',
            topup: freshTopup,
            shouldReplayUnmatched: false,
            pendingAnalytics,
            needsReviewReason: `Paid ${freshTopup.kind} topup ${freshTopup.id} arrived after user account deletion; manual refund required.`,
          };
        }

        shouldReplayUnmatched = true;

        if (
          freshTopup.refundedCents >= freshTopup.amountCents ||
          freshTopup.paymentStatus === 'fully_refunded' ||
          freshTopup.paymentStatus === 'disputed_lost'
        ) {
          await saveTopupOrderRow(freshTopup, txDb);
        } else {
          if (freshTopup.paymentStatus !== 'disputed_open') {
            freshTopup.paymentStatus = freshTopup.refundedCents > 0 ? 'partially_refunded' : 'paid';
          }
          // Strictly acquire orders lock BEFORE credit_accounts (grantCredits/clawback/spend) to preserve global lock order!
          await runTargetSection(async (target) => {
            if (freshTopup.creditStatus === 'pending') {
              await grantCredits({
                userId: freshTopup.userId,
                bucket: 'paid',
                amount: freshTopup.baseCredits,
                sourceType: 'topup_paid',
                sourceId: freshTopup.id,
                idempotencyKey: `topup_paid:${freshTopup.id}`,
                entryType: 'topup_paid',
                refType: 'topup_order',
                refId: freshTopup.id,
                metadata: { kind: freshTopup.kind, packCode: freshTopup.packCode, provider: ev.provider },
                tx: txDb,
              });
              if (freshTopup.kind === 'pack' && freshTopup.bonusCredits > 0) {
                const expiresAt = freshTopup.bonusExpiresInDays
                  ? new Date(Date.now() + freshTopup.bonusExpiresInDays * 86_400_000)
                  : null;
                await grantCredits({
                  userId: freshTopup.userId,
                  bucket: 'bonus',
                  amount: freshTopup.bonusCredits,
                  sourceType: 'topup_bonus',
                  sourceId: freshTopup.id,
                  idempotencyKey: `topup_bonus:${freshTopup.id}`,
                  entryType: 'topup_bonus',
                  expiresAt,
                  refType: 'topup_order',
                  refId: freshTopup.id,
                  metadata: { packCode: freshTopup.packCode, provider: ev.provider },
                  tx: txDb,
                });
              }
              // Out-of-order partial refund arrived BEFORE checkout_completed: immediately claw back refunded portion
              // on pack top-ups or disputed direct_shortfall top-ups (fulfilled direct_shortfall keeps report active on partial refund).
              if (
                freshTopup.refundedCents > 0 &&
                (freshTopup.kind === 'pack' || freshTopup.paymentStatus === 'disputed_open')
              ) {
                const cappedPreRefund = Math.min(freshTopup.baseCredits, freshTopup.refundedCents);
                await clawbackTopupCredits({
                  userId: freshTopup.userId,
                  topupOrderId: freshTopup.id,
                  paidClawbackCredits: cappedPreRefund,
                  clawbackBonus: false,
                  idempotencyKey: `topup_pre_refund_clawback:${freshTopup.id}`,
                  entryType: 'topup_refund_clawback',
                  tx: txDb,
                });
                freshTopup.creditStatus = 'partial_clawed_back';
              } else {
                freshTopup.creditStatus = 'credited';
              }
            }

            // If dispute_opened arrived BEFORE checkout_completed, hold credits immediately upon grant!
            if (freshTopup.paymentStatus === 'disputed_open' && freshTopup.creditStatus !== 'dispute_held') {
              const holdAmount =
                freshTopup.kind === 'pack' || freshTopup.creditStatus === 'partial_clawed_back'
                  ? Math.max(0, freshTopup.baseCredits - Math.min(freshTopup.baseCredits, freshTopup.refundedCents))
                  : freshTopup.baseCredits;
              await clawbackTopupCredits({
                userId: freshTopup.userId,
                topupOrderId: freshTopup.id,
                paidClawbackCredits: holdAmount,
                clawbackBonus: freshTopup.kind === 'pack',
                includeConsumedBonus: freshTopup.kind === 'pack',
                idempotencyKey: `dispute_hold:${ev.provider}:${freshTopup.id}:${ev.eventId}`,
                entryType: 'chargeback_clawback',
                metadata: { refundedCentsAtHold: freshTopup.refundedCents },
                tx: txDb,
              });
              freshTopup.creditStatus = 'dispute_held';
            }

            if (
              freshTopup.kind === 'direct_shortfall' &&
              freshTopup.targetOrderId &&
              !freshTopup.fulfilledOrderId &&
              freshTopup.paymentStatus !== 'disputed_open'
            ) {
              if (
                target &&
                !target.deletedAt &&
                target.entitlementStatus === 'inactive' &&
                (target.paymentStatus === 'unpaid' || target.paymentStatus === 'partially_refunded')
              ) {
                const priceCredits = target.priceCredits ?? target.amountCents;
                const spend = await spendCreditsFEFO({
                  userId: freshTopup.userId,
                  amount: priceCredits,
                  idempotencyKey: `order_spend:${target.id}`,
                  refType: 'order',
                  refId: target.id,
                  restrictToSourceId: freshTopup.allowExistingBalance ? undefined : freshTopup.id,
                  metadata: { topupOrderId: freshTopup.id, productType: target.productType },
                  tx: txDb,
                });
                if (spend.ok) {
                  target.paymentStatus =
                    freshTopup.refundedCents > 0 ? 'partially_refunded' : 'paid';
                  target.entitlementStatus = 'active';
                  target.paidCreditsUsed = spend.paidUsed;
                  target.bonusCreditsUsed = spend.bonusUsed;
                  target.topupOrderId = freshTopup.id;
                  if (freshTopup.providerCheckoutId && !target.providerCheckoutId) {
                    target.providerCheckoutId = freshTopup.providerCheckoutId;
                  }
                  if (freshTopup.providerPaymentId && !target.providerPaymentId) {
                    target.providerPaymentId = freshTopup.providerPaymentId;
                  }
                  if (ev.provider === 'stripe' || ev.provider === 'demo') {
                    if (freshTopup.providerCheckoutId && !target.stripeSessionId) {
                      target.stripeSessionId = freshTopup.providerCheckoutId;
                    }
                    if (freshTopup.providerPaymentId && !target.stripePaymentIntentId) {
                      target.stripePaymentIntentId = freshTopup.providerPaymentId;
                    }
                  }
                  await saveOrderRow(target, txDb);
                  job = await ensureOrResumeReportJob(target.id, txDb);
                  freshTopup.fulfilledOrderId = target.id;
                  freshTopup.autoPurchaseError = null;
                  linkedOrder = target;
                  pendingAnalytics.push({
                    eventName: 'order_paid',
                    visitorAnonId: target.orderSessionHash.slice(0, 16),
                    chartId: target.chartId,
                    properties: {
                      orderId: target.id,
                      topupOrderId: freshTopup.id,
                      amountCents: freshTopup.amountCents,
                      priceCredits,
                      paidCreditsUsed: spend.paidUsed,
                      bonusCreditsUsed: spend.bonusUsed,
                      provider: ev.provider,
                    },
                  });
                } else {
                  freshTopup.autoPurchaseError =
                    spend.reason === 'account_in_debt'
                      ? 'ACCOUNT_IN_DEBT'
                      : 'INSUFFICIENT_BALANCE_AFTER_TOPUP';
                  linkedOrder = target;
                }
              }
            }

            // If a direct_shortfall top-up could NOT fulfill its target order and an out-of-order partial refund
            // already arrived before checkout_completed, claw back the refunded portion now so it acts as a wallet top-up.
            if (
              freshTopup.kind === 'direct_shortfall' &&
              !freshTopup.fulfilledOrderId &&
              freshTopup.refundedCents > 0 &&
              freshTopup.creditStatus === 'credited'
            ) {
              const cappedPreRefund = Math.min(freshTopup.baseCredits, freshTopup.refundedCents);
              await clawbackTopupCredits({
                userId: freshTopup.userId,
                topupOrderId: freshTopup.id,
                paidClawbackCredits: cappedPreRefund,
                clawbackBonus: false,
                idempotencyKey: `topup_pre_refund_clawback:${freshTopup.id}`,
                entryType: 'topup_refund_clawback',
                tx: txDb,
              });
              freshTopup.creditStatus = 'partial_clawed_back';
            }
          });
          await saveTopupOrderRow(freshTopup, txDb);
        }
      } else if (ev.kind === 'refund_updated') {
        if (
          (ev.refundedCentsTotal === undefined && ev.refundDeltaCents === undefined) ||
          (ev.refundDeltaCents !== undefined && ev.refundDeltaCents < 0) ||
          (ev.refundedCentsTotal !== undefined && ev.refundedCentsTotal < 0)
        ) {
          await saveTopupOrderRow(freshTopup, txDb);
          await upsertWebhookEventStatus(ev, 'needs_review', txDb);
          return {
            outcome: 'needs_review',
            topup: freshTopup,
            shouldReplayUnmatched: false,
            pendingAnalytics,
            needsReviewReason: `Refund webhook ${ev.eventId} had invalid or missing refund amounts`,
          };
        }

        let effectiveDeltaCents = ev.refundDeltaCents;
        if (
          effectiveDeltaCents !== undefined &&
          ev.refundAltDeltaCents !== undefined &&
          effectiveDeltaCents < freshTopup.amountCents &&
          ev.refundAltDeltaCents >= freshTopup.amountCents
        ) {
          effectiveDeltaCents = freshTopup.amountCents;
        }

        await runTargetSection(async (targetOrder) => {
          const confirmedSum = await recordAndSumConfirmedTopupRefunds(
            freshTopup.id,
            targetOrder?.id ?? null,
            ev.provider,
            ev.providerRefundId,
            effectiveDeltaCents,
            txDb,
          );
          const prevRefunded = freshTopup.refundedCents;
          const nextRefunded = Math.max(prevRefunded, confirmedSum, ev.refundedCentsTotal ?? 0);
          const prevCappedRefunded = Math.min(freshTopup.baseCredits, prevRefunded);
          const nextCappedRefunded = Math.min(freshTopup.baseCredits, nextRefunded);
          const packIncrementalClawback = Math.max(0, nextCappedRefunded - prevCappedRefunded);
          freshTopup.refundedCents = nextRefunded;
          const isFull = nextRefunded >= freshTopup.amountCents;

          // Unwind direct_shortfall order's spent credits BEFORE clawing back top-up so legitimate fiat refund leaves net 0 balance (not -1900 debt!)
          if (
            isFull &&
            freshTopup.kind === 'direct_shortfall' &&
            targetOrder &&
            freshTopup.fulfilledOrderId === targetOrder.id &&
            freshTopup.creditStatus !== 'pending' &&
            freshTopup.creditStatus !== 'clawed_back' &&
            freshTopup.creditStatus !== 'dispute_held'
          ) {
            await refundOrderCredits({
              userId: freshTopup.userId,
              orderId: targetOrder.id,
              idempotencyKey: `order_failure_refund:${targetOrder.id}`,
              tx: txDb,
            });
          }

          const actsAsWalletTopup =
            freshTopup.kind === 'pack' ||
            !freshTopup.fulfilledOrderId ||
            !targetOrder ||
            targetOrder.entitlementStatus === 'revoked_refund';

          const clawbackPaidAmount =
            actsAsWalletTopup || freshTopup.creditStatus === 'partial_clawed_back'
              ? packIncrementalClawback
              : freshTopup.baseCredits;
          const shouldClawback =
            freshTopup.creditStatus !== 'pending' &&
            freshTopup.creditStatus !== 'clawed_back' &&
            freshTopup.creditStatus !== 'dispute_held' &&
            freshTopup.paymentStatus !== 'disputed_lost' &&
            // Unfulfilled or credits-refunded direct_shortfall top-ups behave like wallet top-ups on partial refunds
            (actsAsWalletTopup || isFull) &&
            (clawbackPaidAmount > 0 || (isFull && freshTopup.kind === 'pack' && freshTopup.bonusCredits > 0));

          if (shouldClawback) {
            await clawbackTopupCredits({
              userId: freshTopup.userId,
              topupOrderId: freshTopup.id,
              paidClawbackCredits: clawbackPaidAmount,
              clawbackBonus: isFull && freshTopup.kind === 'pack',
              includeConsumedBonus: isFull && freshTopup.kind === 'pack',
              idempotencyKey: `topup_refund_clawback:${ev.provider}:${ev.providerRefundId ?? ev.eventId}`,
              entryType: 'topup_refund_clawback',
              tx: txDb,
            });
          }

          if (isFull) {
            freshTopup.paymentStatus = 'fully_refunded';
            freshTopup.creditStatus = 'clawed_back';
            await saveTopupOrderRow(freshTopup, txDb);
            if (targetOrder) {
              targetOrder.refundedCents = Math.max(targetOrder.refundedCents, freshTopup.amountCents);
              targetOrder.paymentStatus = 'fully_refunded';
              if (targetOrder.entitlementStatus !== 'revoked_deleted') {
                targetOrder.entitlementStatus = 'revoked_refund';
              }
              await saveOrderRow(targetOrder, txDb);
              await revokeOrderTokens(targetOrder.id, txDb);
              await cancelOrderJobAndEmails(
                targetOrder.id,
                targetOrder.deletedAt ? 'cancelled_deleted' : 'cancelled_entitlement',
                txDb,
              );
              linkedOrder = targetOrder;
              pendingAnalytics.push({
                eventName: 'order_refunded',
                visitorAnonId: targetOrder.orderSessionHash.slice(0, 16),
                chartId: targetOrder.chartId,
                properties: { orderId: targetOrder.id, topupOrderId: freshTopup.id, refundedCents: nextRefunded, full: true },
              });
            }
          } else {
            if (
              freshTopup.paymentStatus !== 'fully_refunded' &&
              freshTopup.paymentStatus !== 'disputed_open' &&
              freshTopup.paymentStatus !== 'disputed_lost'
            ) {
              freshTopup.paymentStatus = 'partially_refunded';
            }
            if (actsAsWalletTopup && freshTopup.creditStatus === 'credited') {
              freshTopup.creditStatus = 'partial_clawed_back';
            }
            await saveTopupOrderRow(freshTopup, txDb);
            if (targetOrder) {
              targetOrder.refundedCents = Math.max(targetOrder.refundedCents, nextRefunded);
              if (
                targetOrder.paymentStatus !== 'fully_refunded' &&
                targetOrder.paymentStatus !== 'disputed_open' &&
                targetOrder.paymentStatus !== 'disputed_lost' &&
                targetOrder.entitlementStatus !== 'suspended_dispute' &&
                targetOrder.entitlementStatus !== 'revoked_refund' &&
                targetOrder.entitlementStatus !== 'revoked_deleted'
              ) {
                targetOrder.paymentStatus = 'partially_refunded';
              }
              await saveOrderRow(targetOrder, txDb);
              linkedOrder = targetOrder;
            }
          }
        });
      } else if (ev.kind === 'refund_rejected') {
        if (freshTopup.paymentStatus === 'refund_requested') {
          freshTopup.paymentStatus = freshTopup.refundedCents > 0 ? 'partially_refunded' : 'paid';
        }
        await saveTopupOrderRow(freshTopup, txDb);
        await runTargetSection(async (targetOrder) => {
          if (targetOrder && targetOrder.paymentStatus === 'refund_requested') {
            targetOrder.paymentStatus = freshTopup.paymentStatus;
            await saveOrderRow(targetOrder, txDb);
            linkedOrder = targetOrder;
          }
        });
      } else if (ev.kind === 'dispute_opened') {
        if (freshTopup.paymentStatus !== 'fully_refunded' && freshTopup.paymentStatus !== 'disputed_lost') {
          freshTopup.paymentStatus = 'disputed_open';
        }
        await runTargetSection(async (targetOrder) => {
          const actsAsWalletTopup =
            freshTopup.kind === 'pack' ||
            !freshTopup.fulfilledOrderId ||
            !targetOrder ||
            targetOrder.entitlementStatus === 'revoked_refund';

          if (
            actsAsWalletTopup &&
            (freshTopup.creditStatus === 'credited' || freshTopup.creditStatus === 'partial_clawed_back')
          ) {
            const holdAmount =
              freshTopup.kind === 'pack' || freshTopup.creditStatus === 'partial_clawed_back'
                ? Math.max(0, freshTopup.baseCredits - Math.min(freshTopup.baseCredits, freshTopup.refundedCents))
                : freshTopup.baseCredits;
            await clawbackTopupCredits({
              userId: freshTopup.userId,
              topupOrderId: freshTopup.id,
              paidClawbackCredits: holdAmount,
              clawbackBonus: freshTopup.kind === 'pack',
              includeConsumedBonus: freshTopup.kind === 'pack',
              idempotencyKey: `dispute_hold:${ev.provider}:${freshTopup.id}:${ev.eventId}`,
              entryType: 'chargeback_clawback',
              metadata: { refundedCentsAtHold: freshTopup.refundedCents },
              tx: txDb,
            });
            freshTopup.creditStatus = 'dispute_held';
          }
          await saveTopupOrderRow(freshTopup, txDb);
          if (targetOrder && freshTopup.fulfilledOrderId === targetOrder.id) {
            if (
              targetOrder.paymentStatus !== 'fully_refunded' &&
              targetOrder.entitlementStatus !== 'revoked_refund' &&
              targetOrder.entitlementStatus !== 'revoked_deleted'
            ) {
              targetOrder.paymentStatus = 'disputed_open';
              targetOrder.entitlementStatus = 'suspended_dispute';
              await saveOrderRow(targetOrder, txDb);
              await revokeOrderTokens(targetOrder.id, txDb);
              await cancelOrderJobAndEmails(targetOrder.id, 'paused_dispute', txDb);
            } else {
              await saveOrderRow(targetOrder, txDb);
            }
            linkedOrder = targetOrder;
          }
        });
      } else if (ev.kind === 'dispute_closed') {
        const normalizedDisputeStatus = ev.disputeStatus?.trim().toLowerCase();
        if (normalizedDisputeStatus === 'won' || normalizedDisputeStatus === 'warning_closed') {
          if (
            freshTopup.refundedCents < freshTopup.amountCents &&
            freshTopup.paymentStatus !== 'fully_refunded' &&
            freshTopup.paymentStatus !== 'disputed_lost'
          ) {
            freshTopup.paymentStatus = 'disputed_won';
          }
          await runTargetSection(async (targetOrder) => {
            const actsAsWalletTopup =
              freshTopup.kind === 'pack' ||
              !freshTopup.fulfilledOrderId ||
              !targetOrder ||
              targetOrder.entitlementStatus === 'revoked_refund';

            if (freshTopup.creditStatus === 'dispute_held') {
              const released = await restoreDisputeHeldTopupCredits({
                userId: freshTopup.userId,
                topupOrderId: freshTopup.id,
                tx: txDb,
              });
              if (actsAsWalletTopup) {
                const refundedAtHold = Number(released.holdEntryMetadata?.refundedCentsAtHold ?? 0);
                const deltaDuringHold = Math.max(
                  0,
                  Math.min(freshTopup.baseCredits, freshTopup.refundedCents) -
                    Math.min(freshTopup.baseCredits, refundedAtHold),
                );
                if (deltaDuringHold > 0) {
                  await clawbackTopupCredits({
                    userId: freshTopup.userId,
                    topupOrderId: freshTopup.id,
                    paidClawbackCredits: deltaDuringHold,
                    clawbackBonus: false,
                    idempotencyKey: `topup_post_dispute_refund_clawback:${ev.provider}:${freshTopup.id}:${ev.eventId}`,
                    entryType: 'topup_refund_clawback',
                    tx: txDb,
                  });
                }
              }
              freshTopup.creditStatus =
                actsAsWalletTopup && freshTopup.refundedCents > 0
                  ? 'partial_clawed_back'
                  : 'credited';
            }
            await saveTopupOrderRow(freshTopup, txDb);
            // ONLY reactivate targetOrder when it was actually fulfilled via spendCreditsFEFO!
            if (targetOrder && freshTopup.fulfilledOrderId === targetOrder.id) {
              if (
                !targetOrder.deletedAt &&
                targetOrder.paymentStatus !== 'fully_refunded' &&
                targetOrder.entitlementStatus !== 'revoked_refund' &&
                targetOrder.entitlementStatus !== 'revoked_deleted'
              ) {
                targetOrder.paymentStatus = 'disputed_won';
                targetOrder.entitlementStatus = 'active';
                await saveOrderRow(targetOrder, txDb);
                job = await ensureOrResumeReportJob(targetOrder.id, txDb);
              }
              linkedOrder = targetOrder;
            }
          });
        } else if (normalizedDisputeStatus === 'lost') {
          freshTopup.paymentStatus = 'disputed_lost';
          await runTargetSection(async (targetOrder) => {
            if (freshTopup.creditStatus === 'dispute_held') {
              // Already clawed back when dispute opened; finalize status without double clawback!
              freshTopup.creditStatus = 'clawed_back';
            } else if (freshTopup.creditStatus !== 'pending' && freshTopup.creditStatus !== 'clawed_back') {
              if (
                freshTopup.kind === 'direct_shortfall' &&
                targetOrder &&
                freshTopup.fulfilledOrderId === targetOrder.id
              ) {
                await refundOrderCredits({
                  userId: freshTopup.userId,
                  orderId: targetOrder.id,
                  idempotencyKey: `order_failure_refund:${targetOrder.id}`,
                  tx: txDb,
                });
              }
              const remainingClawback =
                freshTopup.kind === 'direct_shortfall' && freshTopup.creditStatus !== 'partial_clawed_back'
                  ? freshTopup.baseCredits
                  : Math.max(0, freshTopup.baseCredits - Math.min(freshTopup.baseCredits, freshTopup.refundedCents));
              await clawbackTopupCredits({
                userId: freshTopup.userId,
                topupOrderId: freshTopup.id,
                paidClawbackCredits: remainingClawback,
                clawbackBonus: freshTopup.kind === 'pack',
                includeConsumedBonus: freshTopup.kind === 'pack',
                idempotencyKey: `chargeback_clawback:${ev.provider}:${freshTopup.id}:${ev.eventId}`,
                entryType: 'chargeback_clawback',
                tx: txDb,
              });
              freshTopup.creditStatus = 'clawed_back';
            }
            await saveTopupOrderRow(freshTopup, txDb);
            if (targetOrder) {
              targetOrder.paymentStatus = 'disputed_lost';
              if (targetOrder.entitlementStatus !== 'revoked_deleted') {
                targetOrder.entitlementStatus = 'revoked_refund';
              }
              await saveOrderRow(targetOrder, txDb);
              await revokeOrderTokens(targetOrder.id, txDb);
              await cancelOrderJobAndEmails(
                targetOrder.id,
                targetOrder.deletedAt ? 'cancelled_deleted' : 'cancelled_entitlement',
                txDb,
              );
              linkedOrder = targetOrder;
            }
          });
        } else {
          await saveTopupOrderRow(freshTopup, txDb);
          await upsertWebhookEventStatus(ev, 'needs_review', txDb);
          return {
            outcome: 'needs_review',
            topup: freshTopup,
            shouldReplayUnmatched: false,
            pendingAnalytics,
            needsReviewReason: `Unknown dispute_closed status '${ev.disputeStatus ?? 'missing'}' on event ${ev.eventId}`,
          };
        }
      }

      await upsertWebhookEventStatus(ev, 'processed', txDb);
      return {
        outcome: 'processed',
        topup: freshTopup,
        order: linkedOrder,
        job,
        shouldReplayUnmatched,
        pendingAnalytics,
      };
    };

    if (db) {
      return await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT id FROM topup_orders WHERE id = ${initialTopup.id} FOR UPDATE`);
        return await runInLock(tx as unknown as ReturnType<typeof getDb>);
      });
    }
    return await runInLock();
  });

  for (const evt of result.pendingAnalytics) {
    await recordAnalyticsEvent(evt);
  }

  if (result.outcome === 'needs_review') {
    console.error('[payments] needs_review:', result.needsReviewReason);
    const opsEmail =
      process.env.OPS_NOTIFY_EMAIL?.trim() ||
      process.env.RESEND_FROM_EMAIL?.trim() ||
      'support@ichingnames.com';
    const { sendTransactionalEmail } = await import('./email');
    await sendTransactionalEmail({
      to: opsEmail,
      kind: 'ops_payment_review',
      subject: `[URGENT] Top-up Payment Needs Review (${result.topup.id})`,
      html: `<p>${result.needsReviewReason}</p><p>Provider: ${ev.provider}, Event: ${ev.eventId}</p>`,
    }).catch(() => {});
    return { outcome: 'needs_review', topup: result.topup, order: result.order };
  }

  if (result.outcome !== 'processed') {
    return { outcome: result.outcome, topup: result.topup, order: result.order };
  }

  let latestTopup = result.topup;
  let latestOrder = result.order;
  let latestJob = result.job;

  if (result.shouldReplayUnmatched) {
    const unmatched = await findUnmatchedEventsForTopup(latestTopup);
    for (const queuedEv of unmatched) {
      const replayed = await applyPaymentLifecycleEvent(queuedEv);
      if (replayed.topup) latestTopup = replayed.topup;
      if (replayed.order) latestOrder = replayed.order;
      if (replayed.job) latestJob = replayed.job;
    }
    if (latestOrder && latestOrder.entitlementStatus !== 'active') {
      latestJob = undefined;
    }
  }

  return { outcome: 'processed', topup: latestTopup, order: latestOrder, job: latestJob };
}

/**
 * Out-of-order resilient multi-provider payment lifecycle state machine (v2.1 Phase 2 + Credits top-ups).
 */
export async function applyPaymentLifecycleEvent(
  ev: NormalizedPaymentEvent,
): Promise<{
  outcome: 'processed' | 'duplicate' | 'unmatched_retry' | 'ignored' | 'needs_review';
  order?: StoredOrder;
  topup?: StoredTopupOrder;
  job?: StoredReportJob;
}> {
  const prevStatus = await getWebhookEventStatus(ev.provider, ev.eventId);
  if (prevStatus === 'processed' || prevStatus === 'needs_review') {
    return { outcome: 'duplicate' };
  }

  // First try resolving a Credits topup_order (pack or direct_shortfall)
  const initialTopup = await resolveTopupOrderForPaymentEvent(ev);
  if (initialTopup) {
    return applyTopupPaymentLifecycleEvent(initialTopup, ev);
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

      // Reject webhooks targeting pure wallet-credits or redeem orders (no external fiat provider)
      if (
        freshOrder.orderSource === 'redeem' ||
        freshOrder.settlementMode === 'credits' ||
        !freshOrder.paymentProvider
      ) {
        await upsertWebhookEventStatus(ev, 'ignored', txDb);
        return { outcome: 'ignored', order: freshOrder, shouldReplayUnmatched: false, pendingAnalytics: [] };
      }

      // Strict provider isolation (P2-1): reject cross-provider events except legacy M3 test demo->stripe adapter
      const allowLegacyM3Demo =
        process.env.NODE_ENV === 'test' &&
        freshOrder.paymentProvider === 'demo' &&
        ev.provider === 'stripe';
      if (freshOrder.paymentProvider !== ev.provider && !allowLegacyM3Demo) {
        await upsertWebhookEventStatus(ev, 'ignored', txDb);
        return { outcome: 'ignored', order: freshOrder, shouldReplayUnmatched: false, pendingAnalytics: [] };
      }

      if (ev.providerCheckoutId && !freshOrder.providerCheckoutId) {
        const topupConflictId = await checkTopupCheckoutIdConflict(
          ev.provider,
          ev.providerCheckoutId,
          freshOrder.topupOrderId,
          txDb,
        );
        if (topupConflictId) {
          await upsertWebhookEventStatus(ev, 'needs_review', txDb);
          return {
            outcome: 'needs_review',
            order: freshOrder,
            shouldReplayUnmatched: false,
            pendingAnalytics: [],
            needsReviewReason: `Conflicting providerCheckoutId ${ev.providerCheckoutId} already bound to topup ${topupConflictId}`,
          };
        }
        if (txDb) {
          const conflict = await txDb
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
        const topupConflictId = await checkTopupPaymentIdConflict(
          ev.provider,
          ev.providerPaymentId,
          freshOrder.topupOrderId,
          txDb,
        );
        if (topupConflictId) {
          await upsertWebhookEventStatus(ev, 'needs_review', txDb);
          return {
            outcome: 'needs_review',
            order: freshOrder,
            shouldReplayUnmatched: false,
            pendingAnalytics: [],
            needsReviewReason: `Conflicting providerPaymentId ${ev.providerPaymentId} already bound to topup ${topupConflictId}`,
          };
        }
        if (txDb) {
          const conflict = await txDb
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
            freshOrder.paymentStatus !== 'disputed_open' &&
            freshOrder.paymentStatus !== 'disputed_lost' &&
            freshOrder.entitlementStatus !== 'suspended_dispute' &&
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
          await saveOrderRow(freshOrder, txDb);
          await revokeOrderTokens(freshOrder.id, txDb);
          await cancelOrderJobAndEmails(freshOrder.id, 'paused_dispute', txDb);
        } else {
          await saveOrderRow(freshOrder, txDb);
        }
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
  const preJob = await getReportJobById(jobId);
  if (!preJob || preJob.leaseEpoch !== expectedEpoch) return false;

  const now = new Date();
  const db = getDb();
  let completedOrder: StoredOrder | null = null;

  if (db) {
    completedOrder = await db.transaction(async (tx) => {
      const orderRows = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, preJob.orderId))
        .for('update')
        .limit(1);
      const orderRow = orderRows[0];
      if (!orderRow || orderRow.deletedAt || orderRow.entitlementStatus !== 'active') {
        return null;
      }

      const rows = await tx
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
      if (rows.length === 0) return null;

      // Idempotent report_ready enqueue: never queue duplicate emails when regenerating an already-delivered order
      const existingEmails = await tx
        .select({ id: emailDeliveries.id })
        .from(emailDeliveries)
        .where(
          and(
            eq(emailDeliveries.orderId, orderRow.id),
            eq(emailDeliveries.kind, 'report_ready'),
            inArray(emailDeliveries.status, ['pending', 'sending', 'sent']),
          ),
        )
        .limit(1);
      if (existingEmails.length === 0) {
        await tx.insert(emailDeliveries).values({
          orderId: orderRow.id,
          kind: 'report_ready',
          toEmail: orderRow.email,
          status: 'pending',
        });
      }
      return mapOrderRow(orderRow);
    });
    if (!completedOrder) return false;
  } else {
    completedOrder = await withOrderLock(preJob.orderId, async () => {
      const job = cmem().jobs.get(preJob.orderId);
      if (!job || job.id !== jobId || job.leaseEpoch !== expectedEpoch) return null;
      const order = cmem().orders.get(job.orderId);
      if (!order || order.deletedAt || order.entitlementStatus !== 'active') return null;

      job.status = 'ready';
      job.reportContent = content;
      job.leaseOwner = null;
      job.leaseExpiresAt = null;
      job.lastError = null;
      job.updatedAt = now;

      const hasActiveReportReady = cmem().emails.some(
        (e) =>
          e.orderId === order.id &&
          e.kind === 'report_ready' &&
          (e.status === 'pending' || e.status === 'sending' || e.status === 'sent'),
      );
      if (!hasActiveReportReady) {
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
      return order;
    });
    if (!completedOrder) return false;
  }

  await recordAnalyticsEvent({
    eventName: 'report_ready',
    visitorAnonId: completedOrder.orderSessionHash.slice(0, 16),
    chartId: completedOrder.chartId,
    properties: { orderId: completedOrder.id },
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

export async function manualRerunReportJob(
  orderId: string,
  opts?: { forceRegenerate?: boolean },
): Promise<{ ok: true; job: StoredReportJob } | { ok: false; reason: string }> {
  const now = new Date();
  const forceRegenerate = Boolean(opts?.forceRegenerate);
  const blockedJobStatuses = new Set<ReportJobStatus>([
    'paused_dispute',
    'cancelled_entitlement',
    'cancelled_deleted',
  ]);
  const db = getDb();

  if (db) {
    return await db.transaction(async (tx) => {
      // Canonical lock order: orders -> report_jobs
      const orderRows = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, orderId))
        .for('update')
        .limit(1);
      const orderRow = orderRows[0];
      if (!orderRow) return { ok: false as const, reason: 'Order not found' };
      if (orderRow.deletedAt || orderRow.entitlementStatus !== 'active') {
        return {
          ok: false as const,
          reason: 'Cannot rerun: order is refunded, disputed, or deleted.',
        };
      }

      const jobRows = await tx
        .select()
        .from(reportJobs)
        .where(eq(reportJobs.orderId, orderId))
        .for('update')
        .limit(1);
      const jobRow = jobRows[0];
      if (!jobRow) return { ok: false as const, reason: 'Job not found' };

      if (blockedJobStatuses.has(jobRow.status as ReportJobStatus)) {
        return {
          ok: false as const,
          reason: 'Cannot rerun: order is refunded, disputed, or deleted.',
        };
      }

      const isActivelyRunning =
        (jobRow.status === 'generating' || jobRow.status === 'validating') &&
        Boolean(jobRow.leaseExpiresAt && jobRow.leaseExpiresAt > now);
      if (isActivelyRunning) {
        return {
          ok: false as const,
          reason: 'Cannot rerun while report generation is actively running.',
        };
      }

      if (!forceRegenerate && jobRow.status === 'ready') {
        return {
          ok: false as const,
          reason: 'Report is already ready; pass forceRegenerate: true to regenerate.',
        };
      }

      const [updated] = await tx
        .update(reportJobs)
        .set({
          status: 'pending',
          attemptCount: 0,
          nextRetryAt: null,
          lastError: null,
          leaseOwner: null,
          leaseExpiresAt: null,
          leaseEpoch: sql`${reportJobs.leaseEpoch} + 1`,
          ...(forceRegenerate ? { sectionCheckpoints: {} } : {}),
          updatedAt: now,
        })
        .where(eq(reportJobs.id, jobRow.id))
        .returning();
      return { ok: true as const, job: mapJobRow(updated) };
    });
  }

  return await withOrderLock(orderId, async () => {
    const order = cmem().orders.get(orderId);
    if (!order) return { ok: false as const, reason: 'Order not found' };
    if (order.deletedAt || order.entitlementStatus !== 'active') {
      return {
        ok: false as const,
        reason: 'Cannot rerun: order is refunded, disputed, or deleted.',
      };
    }
    const job = [...cmem().jobs.values()].find((j) => j.orderId === orderId);
    if (!job) return { ok: false as const, reason: 'Job not found' };

    if (blockedJobStatuses.has(job.status)) {
      return {
        ok: false as const,
        reason: 'Cannot rerun: order is refunded, disputed, or deleted.',
      };
    }

    const isActivelyRunning =
      (job.status === 'generating' || job.status === 'validating') &&
      Boolean(job.leaseExpiresAt && job.leaseExpiresAt > now);
    if (isActivelyRunning) {
      return {
        ok: false as const,
        reason: 'Cannot rerun while report generation is actively running.',
      };
    }

    if (!forceRegenerate && job.status === 'ready') {
      return {
        ok: false as const,
        reason: 'Report is already ready; pass forceRegenerate: true to regenerate.',
      };
    }

    job.status = 'pending';
    job.attemptCount = 0;
    job.nextRetryAt = null;
    job.lastError = null;
    job.leaseOwner = null;
    job.leaseExpiresAt = null;
    job.leaseEpoch += 1;
    if (forceRegenerate) {
      job.sectionCheckpoints = {};
    }
    job.updatedAt = now;
    return { ok: true as const, job };
  });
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
  const { deleteReportFollowupsByOrderId } = await import('./report-followup-store');

  if (db) {
    await db
      .update(orders)
      .set({
        deletedAt: now,
        entitlementStatus: 'revoked_deleted',
        email: redactedEmail,
        attribution: sql`coalesce(${orders.attribution}, '{}'::jsonb) - 'focusContext'`,
        updatedAt: now,
      })
      .where(eq(orders.id, orderId));
    await deleteReportFollowupsByOrderId(orderId);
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
  if (order.attribution && 'focusContext' in order.attribution) {
    const cleanedAttr = { ...order.attribution };
    delete cleanedAttr.focusContext;
    order.attribution = cleanedAttr;
  }
  order.updatedAt = now;
  await deleteReportFollowupsByOrderId(orderId);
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
