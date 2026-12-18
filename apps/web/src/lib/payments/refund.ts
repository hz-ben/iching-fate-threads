import { sendTransactionalEmail } from '@/lib/email';
import {
  applyPaymentLifecycleEvent,
  markOrderRefundRequested,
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
    const opsEmail =
      process.env.OPS_NOTIFY_EMAIL?.trim() ||
      process.env.RESEND_FROM_EMAIL?.trim() ||
      'ops@example.com';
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
      entitlementStatus: updated?.entitlementStatus ?? order.entitlementStatus,
    };
  }

  const refundableCents = Math.max(0, order.amountCents - order.refundedCents);
  let providerRefundId: string;
  try {
    const res = await provider.issueRefund({
      orderId: order.id,
      providerPaymentId: order.providerPaymentId ?? order.stripePaymentIntentId,
      amountCents: refundableCents,
    });
    providerRefundId = res.providerRefundId;
  } catch (err) {
    return {
      ok: false,
      status: 503,
      error: err instanceof Error ? err.message : 'Payment provider refund failed.',
    };
  }

  const applied = await applyPaymentLifecycleEvent({
    provider: provider.name,
    eventId: `self_refund_${order.id}_${providerRefundId}`,
    eventType: 'refund.automated',
    kind: 'refund_updated',
    orderIdHint: order.id,
    providerPaymentId: (order.providerPaymentId ?? order.stripePaymentIntentId) ?? undefined,
    providerRefundId,
    refundDeltaCents: refundableCents,
    refundedCentsTotal: order.refundedCents + refundableCents,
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
