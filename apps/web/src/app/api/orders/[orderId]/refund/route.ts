import { NextResponse } from 'next/server';
import { resolveActorFromRequest } from '@/lib/access/actor';
import { canRefundOrder, isOwner } from '@/lib/access/ownership';
import { getTopupOrderById } from '@/lib/credits/topups';
import { isOpsAuthorized } from '@/lib/ops-activity';
import { verifyOrderSessionCookie } from '@/lib/order-auth';
import { runReportJobWorker } from '@/lib/paid-report-gen';
import { executeOrderRefund, executeTopupRefund } from '@/lib/payments/refund';
import {
  getOrderById,
  getReportJobByOrderId,
  manualRerunReportJob,
  refundCreditsOrderAtomic,
} from '@/lib/store-commercial';

export const runtime = 'nodejs';

export async function POST(
  req: Request,
  context: { params: Promise<{ orderId: string }> },
) {
  const { orderId } = await context.params;
  const actor = await resolveActorFromRequest(req);
  const order = await getOrderById(orderId);
  if (!order || order.deletedAt) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const isOps = isOpsAuthorized(req);
  const isSelfBuyer = verifyOrderSessionCookie(req, order.orderSessionHash);
  const isAccountOwner = isOwner(actor, order.userId);

  if (!isOps && !isSelfBuyer && !isAccountOwner) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    action?: 'refund' | 'rerun';
    refundMode?: 'credits' | 'fiat';
    forceRegenerate?: boolean;
  };
  const action = body.action ?? 'refund';

  if (action === 'rerun') {
    if (!isOps) return NextResponse.json({ error: 'Ops secret required for manual rerun' }, { status: 403 });
    const forceRegenerate = Boolean(body.forceRegenerate);
    const rerun = await manualRerunReportJob(order.id, { forceRegenerate });
    if (!rerun.ok) return NextResponse.json({ error: rerun.reason }, { status: 409 });

    let latestStatus = rerun.job.status;
    if (forceRegenerate && req.headers.get('x-skip-worker-dispatch') !== '1') {
      if (process.env.NODE_ENV === 'test' || req.headers.get('x-sync-worker') === '1') {
        await runReportJobWorker(rerun.job.id, { skipEmailDelivery: true }).catch(() => {});
        const latestJob = await getReportJobByOrderId(order.id);
        latestStatus = latestJob?.status ?? rerun.job.status;
      } else {
        void runReportJobWorker(rerun.job.id, { skipEmailDelivery: true }).catch((err) => {
          console.error('[ops-rerun] Background report worker failed:', err);
        });
      }
    }

    return NextResponse.json({
      ok: true,
      jobStatus: latestStatus,
      forceRegenerated: forceRegenerate,
    });
  }

  // Refund path: buyer may self-refund when terminal failure occurs; ops may refund anytime
  const job = await getReportJobByOrderId(order.id);
  if (!canRefundOrder(actor, order, job, isSelfBuyer, isOps)) {
    return NextResponse.json(
      { error: 'Self-service refund is enabled when generation permanently fails.' },
      { status: 409 },
    );
  }
  if (order.paymentStatus === 'fully_refunded' || order.entitlementStatus === 'revoked_refund') {
    return NextResponse.json({ ok: true, idempotent: true, entitlementStatus: order.entitlementStatus });
  }
  if (order.paymentStatus === 'refund_requested') {
    return NextResponse.json(
      {
        ok: true,
        idempotent: true,
        mode: 'manual_requested',
        paymentStatus: order.paymentStatus,
        entitlementStatus: order.entitlementStatus,
      },
      { status: 202 },
    );
  }
  if (
    order.orderSource !== 'redeem' &&
    (order.paymentStatus === 'unpaid' ||
      order.paymentStatus === 'disputed_open' ||
      order.paymentStatus === 'disputed_lost')
  ) {
    return NextResponse.json(
      { error: `Order cannot be refunded while in status ${order.paymentStatus}.` },
      { status: 409 },
    );
  }

  // Credits-settled orders:
  // - Guest direct_shortfall orders default to 'fiat' so unauthenticated buyers receive their card refund (never stranded in an unverified silent account).
  // - Authenticated credits orders default to instant 'credits' refund unless 'fiat' is requested (or ops refunds a fiat-backed topup).
  if (order.settlementMode === 'credits') {
    const linkedTopup = order.topupOrderId ? await getTopupOrderById(order.topupOrderId) : null;
    const isGuestOrder = order.userId === null;
    const hasPartialFiatRefund = Boolean(linkedTopup && linkedTopup.refundedCents > 0);
    const requestedMode =
      body.refundMode ??
      ((isOps || isGuestOrder || hasPartialFiatRefund) && linkedTopup ? 'fiat' : 'credits');

    if (requestedMode === 'fiat' && linkedTopup) {
      const topupRefund = await executeTopupRefund(linkedTopup, {
        requireOrderRefundable: true,
        orderId: order.id,
      });
      if (!topupRefund.ok) {
        return NextResponse.json({ error: topupRefund.error }, { status: topupRefund.status });
      }
      if (topupRefund.mode === 'manual_requested') {
        return NextResponse.json(
          {
            ok: true,
            mode: 'manual_requested',
            paymentStatus: topupRefund.paymentStatus,
            entitlementStatus: topupRefund.entitlementStatus,
          },
          { status: 202 },
        );
      }
      return NextResponse.json({
        ok: true,
        mode: 'automated',
        refundId: topupRefund.refundId,
        paymentStatus: topupRefund.paymentStatus,
        entitlementStatus: topupRefund.entitlementStatus,
      });
    }

    const creditUserId = order.userId ?? linkedTopup?.userId ?? null;
    if (!creditUserId) {
      return NextResponse.json({ error: 'Unable to locate credits account for order refund.' }, { status: 409 });
    }
    const refunded = await refundCreditsOrderAtomic({
      orderId: order.id,
      creditUserId,
    });
    if (!refunded.ok) {
      return NextResponse.json({ error: refunded.error }, { status: refunded.status });
    }
    return NextResponse.json({
      ok: true,
      mode: 'credits_refunded',
      refundedCredits: refunded.refundedTotal,
      refundedPaid: refunded.refundedPaid,
      refundedBonus: refunded.refundedBonus,
      paymentStatus: 'fully_refunded',
      entitlementStatus: 'revoked_refund',
    });
  }

  const refundResult = await executeOrderRefund(order);
  if (!refundResult.ok) {
    return NextResponse.json({ error: refundResult.error }, { status: refundResult.status });
  }

  if (refundResult.mode === 'manual_requested') {
    return NextResponse.json(
      {
        ok: true,
        mode: 'manual_requested',
        paymentStatus: refundResult.paymentStatus,
        entitlementStatus: refundResult.entitlementStatus,
      },
      { status: 202 },
    );
  }

  return NextResponse.json({
    ok: true,
    mode: 'automated',
    refundId: refundResult.refundId,
    paymentStatus: refundResult.paymentStatus,
    entitlementStatus: refundResult.entitlementStatus,
  });
}
