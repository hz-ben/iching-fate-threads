import { NextResponse } from 'next/server';
import { resolveActorFromRequest } from '@/lib/access/actor';
import { canReadDeliveredReport, isOrderEntitled } from '@/lib/access/entitlements';
import { canReadOrder, canRefundOrder } from '@/lib/access/ownership';
import {
  extractCookieFromRequest,
  REPORT_TOKEN_COOKIE,
  reportAccessCookieHeader,
  verifyOrderSessionCookie,
} from '@/lib/order-auth';
import { getTopupOrderById } from '@/lib/credits/topups';
import { runReportJobWorker } from '@/lib/paid-report-gen';
import { getOrderProductType, REPORT_PRODUCTS } from '@/lib/products';
import {
  getOrderById,
  getReportJobByOrderId,
  issueReportAccessToken,
  verifyReportAccessToken,
} from '@/lib/store-commercial';

export const runtime = 'nodejs';

export async function GET(
  req: Request,
  context: { params: Promise<{ orderId: string }> },
) {
  const { orderId } = await context.params;
  const order = await getOrderById(orderId);
  if (!order || order.deletedAt) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const actor = await resolveActorFromRequest(req);

  // Prove ownership via authenticated owner, temporary checkout cookie, or formal report token
  const hasOrderSession = verifyOrderSessionCookie(req, order.orderSessionHash);
  let hasFormalToken = false;
  const existingCookieTok = extractCookieFromRequest(req, REPORT_TOKEN_COOKIE);
  if (existingCookieTok?.startsWith(`${order.id}:`)) {
    const rawTok = existingCookieTok.slice(order.id.length + 1);
    const v = await verifyReportAccessToken(order.id, rawTok);
    hasFormalToken = v.valid;
  }

  if (!canReadOrder(actor, order, hasOrderSession, hasFormalToken)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  const job = await getReportJobByOrderId(order.id);
  const completedSections = job ? Object.keys(job.sectionCheckpoints).length : 0;

  // Opportunistically resume due failed_retryable / queued / stale-lease jobs on Railway
  // without requiring an external cron scheduler. Lease lock inside runReportJobWorker guarantees single execution.
  if (process.env.NODE_ENV !== 'test' && job && isOrderEntitled(order)) {
    const now = new Date();
    const isDueRetry =
      job.status === 'failed_retryable' && (!job.nextRetryAt || job.nextRetryAt <= now);
    const isUnclaimedPending =
      job.status === 'pending' && (!job.leaseExpiresAt || job.leaseExpiresAt <= now);
    const isStaleGenerating =
      (job.status === 'generating' || job.status === 'validating') &&
      Boolean(job.leaseExpiresAt && job.leaseExpiresAt <= now);
    if (isDueRetry || isUnclaimedPending || isStaleGenerating) {
      void runReportJobWorker(job.id).catch((err) => {
        console.error('[order-status] Background report job auto-resume failed:', err);
      });
    }
  }

  // Issue formal browser access token only when order entitlement is active & not deleted
  const headers: Record<string, string> = {};
  if (isOrderEntitled(order) && !hasFormalToken) {
    const issued = await issueReportAccessToken(order.id, 'browser');
    if (issued) {
      headers['Set-Cookie'] = reportAccessCookieHeader(order.id, issued.rawToken);
    }
  }

  const productType = getOrderProductType(order);
  const productMeta = REPORT_PRODUCTS[productType];
  const linkedTopup = order.topupOrderId ? await getTopupOrderById(order.topupOrderId) : null;
  const hasPartialFiatRefund = Boolean(linkedTopup && linkedTopup.refundedCents > 0);
  const selfRefundMode: 'credits' | 'fiat' =
    order.settlementMode === 'credits' && !(linkedTopup && (order.userId === null || hasPartialFiatRefund))
      ? 'credits'
      : 'fiat';
  const remainingFiatRefundCents = linkedTopup
    ? Math.max(0, linkedTopup.amountCents - linkedTopup.refundedCents)
    : Math.max(0, order.amountCents - order.refundedCents);

  return NextResponse.json(
    {
      orderId: order.id,
      productType,
      settlementMode: order.settlementMode,
      selfRefundMode,
      remainingFiatRefundCents,
      priceCredits: order.priceCredits ?? productMeta.priceCredits,
      paidCreditsUsed: order.paidCreditsUsed,
      bonusCreditsUsed: order.bonusCreditsUsed,
      topupOrderId: order.topupOrderId,
      topupAmountCents: linkedTopup?.amountCents ?? null,
      autoPurchaseError: linkedTopup?.autoPurchaseError ?? null,
      amountCents: order.amountCents,
      paymentStatus: order.paymentStatus,
      entitlementStatus: order.entitlementStatus,
      jobStatus: job?.status ?? null,
      completedSections,
      totalSections: productMeta.totalChapters,
      lastError: job?.status === 'failed_terminal' ? 'Report generation encountered repeated errors.' : null,
      canReadReport: canReadDeliveredReport(actor, order, job, hasFormalToken || Boolean(headers['Set-Cookie'])),
      canSelfRefund:
        isOrderEntitled(order) &&
        order.paymentStatus !== 'refund_requested' &&
        canRefundOrder(actor, order, job, hasOrderSession, false),
    },
    { status: 200, headers },
  );
}
