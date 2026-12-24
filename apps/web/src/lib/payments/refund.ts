import type { StoredTopupOrder } from '@/lib/credits/topups';
import { sendTransactionalEmail } from '@/lib/email';
import {
  applyPaymentLifecycleEvent,
  markOrderRefundRequested,
  revertRefundAttempt,
  revertTopupRefundAttemptAtomic,
  tryAcquireRefundAttempt,
  tryAcquireTopupRefundAttemptAtomic,
  type StoredOrder,
} from '@/lib/store-commercial';
import { getPaymentProvider } from './index';

export type OrderRefundResult =
  | {
      ok: true;
      mode: 'automated';
      refundId: string;
      paymentStatus: 'fully_refunded' | 'partially_refunded';
      entitlementStatus: StoredOrder['entitlementStatus'];
    }
  | {
      ok: true;
      mode: 'manual_requested';
      paymentStatus: 'refund_requested';
      entitlementStatus: StoredOrder['entitlementStatus'];
    }
  | {
      ok: false;
      status: number;
      error: string;
    };

export async function executeOrderRefund(order: StoredOrder): Promise<OrderRefundResult> {
  if (order.orderSource === 'redeem' || !order.paymentProvider) {
    return {
      ok: false,
      status: 400,
      error: 'Redeemed orders cannot be refunded through a payment provider.',
    };
  }

  if (order.paymentProvider === 'demo' && process.env.NODE_ENV === 'production') {
    return {
      ok: false,
      status: 503,
      error: 'Demo payment provider refunds are disabled in production.',
    };
  }

  const provider = getPaymentProvider(order.paymentProvider);

  // Providers without verified automated refund API enter manual refund review without revoking prematurely
  if (!provider.supportsAutomatedRefund || !provider.issueRefund) {
    const updated = await markOrderRefundRequested(order.id);
    if (!updated || updated.paymentStatus !== 'refund_requested') {
      return {
        ok: false,
        status: 409,
        error: `Order ${order.id} is not in a refundable state (${updated?.paymentStatus ?? 'deleted'}).`,
      };
    }
    const opsEmail =
      process.env.OPS_NOTIFY_EMAIL?.trim() ||
      process.env.RESEND_FROM_EMAIL?.trim() ||
      'support@ichingnames.com';
    await sendTransactionalEmail({
      to: opsEmail,
      kind: 'ops_refund_requested',
      subject: `[Action Required] Manual Refund Requested for Order ${order.id}`,
      html: `<p>Order <code>${order.id}</code> (${provider.name}, ${(order.amountCents / 100).toFixed(2)} ${order.currency.toUpperCase()}) requested a refund and requires manual processing in the ${provider.name} dashboard.</p>`,
    }).catch(() => {});
    return {
      ok: true,
      mode: 'manual_requested',
      paymentStatus: 'refund_requested',
      entitlementStatus: updated.entitlementStatus,
    };
  }

  // Atomically claim the refund slot before calling the external provider to prevent concurrent duplicate adjustments
  const claim = await tryAcquireRefundAttempt(order.id);
  if (!claim.acquired) {
    if (claim.order?.paymentStatus === 'refund_requested') {
      return {
        ok: true,
        mode: 'manual_requested',
        paymentStatus: 'refund_requested',
        entitlementStatus: claim.order.entitlementStatus,
      };
    }
    return {
      ok: false,
      status: 409,
      error: `Order ${order.id} is not in a refundable state (${claim.order?.paymentStatus ?? 'deleted'}).`,
    };
  }

  const claimedOrder = claim.order;
  const refundableCents = Math.max(0, claimedOrder.amountCents - claimedOrder.refundedCents);
  let providerRefundId: string;
  let refundStatus: 'approved' | 'pending_approval' = 'approved';
  try {
    const res = await provider.issueRefund({
      orderId: claimedOrder.id,
      providerPaymentId: claimedOrder.providerPaymentId ?? claimedOrder.stripePaymentIntentId,
      amountCents: refundableCents,
      isFullRefund: claimedOrder.refundedCents === 0,
    });
    providerRefundId = res.providerRefundId;
    refundStatus = res.status ?? 'approved';
  } catch (err) {
    await revertRefundAttempt(claimedOrder.id, claim.prevPaymentStatus);
    return {
      ok: false,
      status: 503,
      error: err instanceof Error ? err.message : 'Payment provider refund failed.',
    };
  }

  if (refundStatus === 'pending_approval') {
    const opsEmail =
      process.env.OPS_NOTIFY_EMAIL?.trim() ||
      process.env.RESEND_FROM_EMAIL?.trim() ||
      'support@ichingnames.com';
    await sendTransactionalEmail({
      to: opsEmail,
      kind: 'ops_refund_requested',
      subject: `[Info] Refund Pending Provider Approval for Order ${claimedOrder.id}`,
      html: `<p>Order <code>${claimedOrder.id}</code> (${provider.name}, adjustment <code>${providerRefundId}</code>, ${(refundableCents / 100).toFixed(2)} ${claimedOrder.currency.toUpperCase()}) has been submitted to ${provider.name} and is awaiting approval.</p>`,
    }).catch(() => {});
    return {
      ok: true,
      mode: 'manual_requested',
      paymentStatus: 'refund_requested',
      entitlementStatus: claimedOrder.entitlementStatus,
    };
  }

  const applied = await applyPaymentLifecycleEvent({
    provider: provider.name,
    eventId: `self_refund_${claimedOrder.id}_${providerRefundId}`,
    eventType: 'refund.automated',
    kind: 'refund_updated',
    orderIdHint: claimedOrder.id,
    providerPaymentId: (claimedOrder.providerPaymentId ?? claimedOrder.stripePaymentIntentId) ?? undefined,
    providerRefundId,
    refundDeltaCents: refundableCents,
    refundedCentsTotal: claimedOrder.refundedCents + refundableCents,
  });

  return {
    ok: true,
    mode: 'automated',
    refundId: providerRefundId,
    paymentStatus:
      applied.order?.paymentStatus === 'partially_refunded' ? 'partially_refunded' : 'fully_refunded',
    entitlementStatus: applied.order?.entitlementStatus ?? 'revoked_refund',
  };
}

export async function executeTopupRefund(
  topup: StoredTopupOrder,
  opts?: { requireOrderRefundable?: boolean; orderId?: string },
): Promise<OrderRefundResult> {
  if (topup.paymentProvider === 'demo' && process.env.NODE_ENV === 'production') {
    return {
      ok: false,
      status: 503,
      error: 'Demo payment provider refunds are disabled in production.',
    };
  }

  const provider = getPaymentProvider(topup.paymentProvider);

  if (!provider.supportsAutomatedRefund || !provider.issueRefund) {
    const claimManual = await tryAcquireTopupRefundAttemptAtomic(topup.id, opts);
    if (!claimManual.acquired) {
      if (claimManual.orderBlocked) {
        return {
          ok: false,
          status: 409,
          error: `Linked order cannot be refunded in status ${claimManual.orderStatus ?? 'missing'}.`,
        };
      }
      if (claimManual.topup?.paymentStatus === 'refund_requested') {
        return {
          ok: true,
          mode: 'manual_requested',
          paymentStatus: 'refund_requested',
          entitlementStatus: 'active',
        };
      }
      return {
        ok: false,
        status: 409,
        error: `Top-up order ${topup.id} is not in a refundable state (${claimManual.topup?.paymentStatus ?? 'missing'}).`,
      };
    }
    const opsEmail =
      process.env.OPS_NOTIFY_EMAIL?.trim() ||
      process.env.RESEND_FROM_EMAIL?.trim() ||
      'support@ichingnames.com';
    await sendTransactionalEmail({
      to: opsEmail,
      kind: 'ops_refund_requested',
      subject: `[Action Required] Manual Refund Requested for Top-up ${topup.id}`,
      html: `<p>Top-up order <code>${topup.id}</code> (${provider.name}, ${(topup.amountCents / 100).toFixed(2)} ${topup.currency.toUpperCase()}) requested a refund and requires manual processing.</p>`,
    }).catch(() => {});
    return {
      ok: true,
      mode: 'manual_requested',
      paymentStatus: 'refund_requested',
      entitlementStatus: 'active',
    };
  }

  const claim = await tryAcquireTopupRefundAttemptAtomic(topup.id, opts);
  if (!claim.acquired) {
    if (claim.orderBlocked) {
      return {
        ok: false,
        status: 409,
        error: `Linked order cannot be refunded in status ${claim.orderStatus ?? 'missing'}.`,
      };
    }
    if (claim.topup?.paymentStatus === 'refund_requested') {
      return {
        ok: true,
        mode: 'manual_requested',
        paymentStatus: 'refund_requested',
        entitlementStatus: 'active',
      };
    }
    return {
      ok: false,
      status: 409,
      error: `Top-up order ${topup.id} is not in a refundable state (${claim.topup?.paymentStatus ?? 'missing'}).`,
    };
  }

  const claimedTopup = claim.topup;
  const linkedOrderId = claim.linkedOrderId;
  const refundableCents = Math.max(0, claimedTopup.amountCents - claimedTopup.refundedCents);
  let providerRefundId: string;
  let refundStatus: 'approved' | 'pending_approval' = 'approved';
  try {
    const res = await provider.issueRefund({
      orderId: claimedTopup.fulfilledOrderId ?? claimedTopup.targetOrderId ?? claimedTopup.id,
      providerPaymentId: claimedTopup.providerPaymentId,
      amountCents: refundableCents,
      isFullRefund: claimedTopup.refundedCents === 0,
    });
    providerRefundId = res.providerRefundId;
    refundStatus = res.status ?? 'approved';
  } catch (err) {
    await revertTopupRefundAttemptAtomic(
      claimedTopup.id,
      claim.prevPaymentStatus,
      linkedOrderId,
      claim.prevOrderPaymentStatus,
    );
    return {
      ok: false,
      status: 503,
      error: err instanceof Error ? err.message : 'Payment provider refund failed.',
    };
  }

  if (refundStatus === 'pending_approval') {
    const opsEmail =
      process.env.OPS_NOTIFY_EMAIL?.trim() ||
      process.env.RESEND_FROM_EMAIL?.trim() ||
      'support@ichingnames.com';
    await sendTransactionalEmail({
      to: opsEmail,
      kind: 'ops_refund_requested',
      subject: `[Info] Refund Pending Provider Approval for Top-up ${claimedTopup.id}`,
      html: `<p>Top-up order <code>${claimedTopup.id}</code> (${provider.name}, adjustment <code>${providerRefundId}</code>, ${(refundableCents / 100).toFixed(2)} ${claimedTopup.currency.toUpperCase()}) is awaiting provider approval.</p>`,
    }).catch(() => {});
    return {
      ok: true,
      mode: 'manual_requested',
      paymentStatus: 'refund_requested',
      entitlementStatus: 'active',
    };
  }

  const applied = await applyPaymentLifecycleEvent({
    provider: provider.name,
    eventId: `self_topup_refund_${claimedTopup.id}_${providerRefundId}`,
    eventType: 'refund.automated',
    kind: 'refund_updated',
    topupOrderIdHint: claimedTopup.id,
    orderIdHint: claimedTopup.targetOrderId ?? undefined,
    providerPaymentId: claimedTopup.providerPaymentId ?? undefined,
    providerRefundId,
    refundDeltaCents: refundableCents,
    refundedCentsTotal: claimedTopup.refundedCents + refundableCents,
  });

  if (
    applied.outcome === 'needs_review' ||
    applied.outcome === 'ignored' ||
    applied.outcome === 'unmatched_retry'
  ) {
    return {
      ok: false,
      status: 500,
      error: `Refund lifecycle did not complete (${applied.outcome}).`,
    };
  }

  const finalStatus = applied.topup?.paymentStatus ?? applied.order?.paymentStatus;
  return {
    ok: true,
    mode: 'automated',
    refundId: providerRefundId,
    paymentStatus: finalStatus === 'partially_refunded' ? 'partially_refunded' : 'fully_refunded',
    entitlementStatus: applied.order?.entitlementStatus ?? 'revoked_refund',
  };
}
