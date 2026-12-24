import Stripe from 'stripe';
import { REPORT_PRODUCTS } from '@/lib/products';
import type {
  CreateCheckoutInput,
  IssueRefundInput,
  NormalizedPaymentEvent,
  PaymentProvider,
} from '../types';

let cachedStripe: Stripe | null = null;
let cachedStripeKey = '';

function getStripeClient(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY?.trim() ?? '';
  if (!key) {
    cachedStripe = null;
    cachedStripeKey = '';
    return null;
  }
  if (!cachedStripe || cachedStripeKey !== key) {
    cachedStripe = new Stripe(key, {
      httpClient: Stripe.createFetchHttpClient(),
    });
    cachedStripeKey = key;
  }
  return cachedStripe;
}

function getAppBaseUrl(): string {
  return (process.env.APP_BASE_URL?.trim() || 'http://localhost:3000').replace(/\/$/, '');
}

function normalizeStripeSdkEvent(event: Stripe.Event): NormalizedPaymentEvent | null {
  if (event.type === 'checkout.session.completed') {
    const s = event.data.object as Stripe.Checkout.Session;
    return {
      provider: 'stripe',
      eventId: event.id,
      eventType: 'checkout.session.completed',
      kind: 'checkout_completed',
      orderIdHint: s.metadata?.order_id ?? s.client_reference_id ?? undefined,
      topupOrderIdHint: s.metadata?.topup_order_id ?? undefined,
      providerCheckoutId: s.id,
      providerPaymentId: typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id,
      paid: s.payment_status === 'paid',
      amountTotalCents: s.amount_total ?? undefined,
      currency: s.currency ?? undefined,
    };
  }
  if (event.type === 'charge.refunded') {
    const ch = event.data.object as Stripe.Charge;
    const latestRefundId = ch.refunds?.data?.[0]?.id;
    return {
      provider: 'stripe',
      eventId: event.id,
      eventType: 'charge.refunded',
      kind: 'refund_updated',
      orderIdHint: ch.metadata?.order_id ?? undefined,
      topupOrderIdHint: ch.metadata?.topup_order_id ?? undefined,
      providerPaymentId: typeof ch.payment_intent === 'string' ? ch.payment_intent : ch.payment_intent?.id,
      ...(latestRefundId ? { providerRefundId: latestRefundId } : {}),
      refundedCentsTotal: ch.amount_refunded,
    };
  }
  if (event.type === 'charge.dispute.created' || event.type === 'charge.dispute.closed') {
    const d = event.data.object as Stripe.Dispute;
    return {
      provider: 'stripe',
      eventId: event.id,
      eventType: event.type,
      kind: event.type === 'charge.dispute.created' ? 'dispute_opened' : 'dispute_closed',
      orderIdHint: d.metadata?.order_id ?? undefined,
      topupOrderIdHint: d.metadata?.topup_order_id ?? undefined,
      providerPaymentId: typeof d.payment_intent === 'string' ? d.payment_intent : d.payment_intent?.id,
      disputeStatus: d.status,
    };
  }
  return null;
}

interface LegacyTestWebhookJson {
  eventId?: string;
  eventType?: string;
  orderIdHint?: string;
  topupOrderIdHint?: string;
  stripeSessionId?: string;
  stripePaymentIntentId?: string;
  paymentStatus?: string;
  amountTotalCents?: number;
  currency?: string;
  refundedCentsTotal?: number;
  disputeStatus?: string;
}

function normalizeLegacyTestJson(parsed: LegacyTestWebhookJson): NormalizedPaymentEvent | null {
  if (!parsed.eventId || !parsed.eventType) return null;
  if (parsed.eventType === 'checkout.session.completed') {
    return {
      provider: 'stripe',
      eventId: parsed.eventId,
      eventType: parsed.eventType,
      kind: 'checkout_completed',
      orderIdHint: parsed.orderIdHint,
      topupOrderIdHint: parsed.topupOrderIdHint,
      providerCheckoutId: parsed.stripeSessionId,
      providerPaymentId: parsed.stripePaymentIntentId,
      paid: parsed.paymentStatus === 'paid',
      amountTotalCents: parsed.amountTotalCents,
      currency: parsed.currency,
    };
  }
  if (parsed.eventType === 'charge.refunded') {
    return {
      provider: 'stripe',
      eventId: parsed.eventId,
      eventType: parsed.eventType,
      kind: 'refund_updated',
      orderIdHint: parsed.orderIdHint,
      topupOrderIdHint: parsed.topupOrderIdHint,
      providerPaymentId: parsed.stripePaymentIntentId,
      refundedCentsTotal: parsed.refundedCentsTotal,
    };
  }
  if (parsed.eventType === 'charge.dispute.created' || parsed.eventType === 'charge.dispute.closed') {
    return {
      provider: 'stripe',
      eventId: parsed.eventId,
      eventType: parsed.eventType,
      kind: parsed.eventType === 'charge.dispute.created' ? 'dispute_opened' : 'dispute_closed',
      orderIdHint: parsed.orderIdHint,
      topupOrderIdHint: parsed.topupOrderIdHint,
      providerPaymentId: parsed.stripePaymentIntentId,
      disputeStatus: parsed.disputeStatus,
    };
  }
  return null;
}

export const stripePaymentProvider: PaymentProvider = {
  name: 'stripe',
  supportsAutomatedRefund: true,

  async createCheckout(input: CreateCheckoutInput) {
    const stripe = getStripeClient();
    if (!stripe) {
      throw new Error('STRIPE_SECRET_KEY is not configured.');
    }
    const baseUrl = getAppBaseUrl();
    const productMeta = input.productType ? REPORT_PRODUCTS[input.productType] : null;
    const itemName =
      input.description?.trim() ||
      (input.checkoutKind === 'pack'
        ? `IChingNames Report Credits (${input.amountCents} credits)`
        : productMeta?.stripeNameEn ?? 'IChingNames Report Credits');
    const itemDesc =
      productMeta?.stripeDescEn ??
      'Prepaid credits for automated BaZi & Five Elements cultural self-reflection reports.';

    const metadata: Record<string, string> = {};
    if (input.orderId) metadata.order_id = input.orderId;
    if (input.topupOrderId) metadata.topup_order_id = input.topupOrderId;
    if (input.productType) metadata.product_type = input.productType;
    if (input.packCode) metadata.pack_code = input.packCode;

    const successUrl = input.orderId
      ? `${baseUrl}/order/status?order_id=${encodeURIComponent(input.orderId)}&session_id={CHECKOUT_SESSION_ID}`
      : `${baseUrl}/setting?topup_order_id=${encodeURIComponent(input.topupOrderId ?? '')}&session_id={CHECKOUT_SESSION_ID}`;
    const cancelUrl = input.chartId
      ? `${baseUrl}/chart/${encodeURIComponent(input.chartId)}`
      : `${baseUrl}/setting`;

    const refKey = input.topupOrderId || input.orderId || `${input.email}_${Date.now()}`;
    const session = await stripe.checkout.sessions.create(
      {
        mode: 'payment',
        customer_email: input.email,
        client_reference_id: input.topupOrderId || input.orderId,
        metadata,
        payment_intent_data: {
          metadata,
        },
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: input.currency,
              unit_amount: input.amountCents,
              product_data: {
                name: itemName,
                description: itemDesc,
              },
            },
          },
        ],
        success_url: successUrl,
        cancel_url: cancelUrl,
      },
      { idempotencyKey: `checkout_${refKey}` },
    );

    if (!session.url) {
      throw new Error('Stripe returned a Checkout Session without a redirect URL.');
    }
    return { providerCheckoutId: session.id, checkoutUrl: session.url };
  },

  async verifyAndParseWebhook(rawBody: string, headers: Headers): Promise<NormalizedPaymentEvent | null> {
    const stripe = getStripeClient();
    const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
    const signature = headers.get('stripe-signature');

    if (process.env.NODE_ENV === 'production' || (stripe && secret)) {
      if (!stripe || !secret) {
        throw new Error('Stripe webhook verification credentials are not configured.');
      }
      if (!signature) {
        throw new Error('Missing stripe-signature header.');
      }
      const event = stripe.webhooks.constructEvent(rawBody, signature, secret);
      return normalizeStripeSdkEvent(event);
    }

    // Non-production test fallback JSON payload
    const parsed = JSON.parse(rawBody) as LegacyTestWebhookJson | Stripe.Event;
    if ('eventId' in parsed && 'eventType' in parsed) {
      return normalizeLegacyTestJson(parsed);
    }
    return normalizeStripeSdkEvent(parsed as Stripe.Event);
  },

  async issueRefund(input: IssueRefundInput) {
    const stripe = getStripeClient();
    if (!stripe) {
      throw new Error('STRIPE_SECRET_KEY is not configured; cannot issue Stripe refund.');
    }
    if (!input.providerPaymentId) {
      throw new Error(`Order ${input.orderId} is missing stripe payment_intent ID; cannot issue Stripe refund.`);
    }

    const refund = await stripe.refunds.create(
      {
        payment_intent: input.providerPaymentId,
        amount: input.amountCents,
        metadata: { order_id: input.orderId },
      },
      { idempotencyKey: `refund:${input.orderId}:${input.amountCents}` },
    );
    return { providerRefundId: refund.id };
  },
};
