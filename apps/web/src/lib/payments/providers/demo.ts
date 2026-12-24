import type {
  CreateCheckoutInput,
  IssueRefundInput,
  NormalizedPaymentEvent,
  PaymentProvider,
} from '../types';

function getAppBaseUrl(): string {
  return (process.env.APP_BASE_URL?.trim() || 'http://localhost:3000').replace(/\/$/, '');
}

function assertNonProdDemo(): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Demo payment provider is disabled in production.');
  }
}

export const demoPaymentProvider: PaymentProvider = {
  name: 'demo',
  supportsAutomatedRefund: true,

  async createCheckout(input: CreateCheckoutInput) {
    assertNonProdDemo();
    const baseUrl = getAppBaseUrl();
    const refId = (input.topupOrderId || input.orderId || 'demo').replace(/-/g, '').slice(0, 16);
    const sessionId = `cs_demo_${refId}`;
    const checkoutUrl = input.orderId
      ? `${baseUrl}/order/status?order_id=${encodeURIComponent(input.orderId)}&demo_checkout=1`
      : `${baseUrl}/setting?topup_order_id=${encodeURIComponent(input.topupOrderId ?? '')}&demo_topup=1`;
    return {
      providerCheckoutId: sessionId,
      checkoutUrl,
    };
  },

  async verifyAndParseWebhook(rawBody: string): Promise<NormalizedPaymentEvent | null> {
    assertNonProdDemo();
    const parsed = JSON.parse(rawBody) as {
      eventId?: string;
      eventType?: string;
      orderIdHint?: string;
      topupOrderIdHint?: string;
      providerCheckoutId?: string;
      providerPaymentId?: string;
      paymentStatus?: string;
      amountTotalCents?: number;
      currency?: string;
      refundedCentsTotal?: number;
      disputeStatus?: string;
    };
    if (!parsed.eventId || !parsed.eventType) return null;
    if (parsed.eventType === 'checkout.session.completed' || parsed.eventType === 'checkout.completed') {
      return {
        provider: 'demo',
        eventId: parsed.eventId,
        eventType: parsed.eventType,
        kind: 'checkout_completed',
        orderIdHint: parsed.orderIdHint,
        topupOrderIdHint: parsed.topupOrderIdHint,
        providerCheckoutId: parsed.providerCheckoutId,
        providerPaymentId: parsed.providerPaymentId,
        paid: parsed.paymentStatus ? parsed.paymentStatus === 'paid' : true,
        amountTotalCents: parsed.amountTotalCents,
        currency: parsed.currency,
      };
    }
    if (parsed.eventType === 'charge.refunded' || parsed.eventType === 'refund.created') {
      return {
        provider: 'demo',
        eventId: parsed.eventId,
        eventType: parsed.eventType,
        kind: 'refund_updated',
        orderIdHint: parsed.orderIdHint,
        topupOrderIdHint: parsed.topupOrderIdHint,
        providerPaymentId: parsed.providerPaymentId,
        refundedCentsTotal: parsed.refundedCentsTotal,
      };
    }
    if (parsed.eventType === 'charge.dispute.created' || parsed.eventType === 'dispute.created') {
      return {
        provider: 'demo',
        eventId: parsed.eventId,
        eventType: parsed.eventType,
        kind: 'dispute_opened',
        orderIdHint: parsed.orderIdHint,
        topupOrderIdHint: parsed.topupOrderIdHint,
        providerPaymentId: parsed.providerPaymentId,
        disputeStatus: 'open',
      };
    }
    if (parsed.eventType === 'charge.dispute.closed') {
      return {
        provider: 'demo',
        eventId: parsed.eventId,
        eventType: parsed.eventType,
        kind: 'dispute_closed',
        orderIdHint: parsed.orderIdHint,
        topupOrderIdHint: parsed.topupOrderIdHint,
        providerPaymentId: parsed.providerPaymentId,
        disputeStatus: parsed.disputeStatus,
      };
    }
    return null;
  },

  async issueRefund(input: IssueRefundInput) {
    assertNonProdDemo();
    return { providerRefundId: `re_demo_${input.orderId.slice(0, 12)}` };
  },
};
