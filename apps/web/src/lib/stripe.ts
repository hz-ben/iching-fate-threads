import Stripe from 'stripe';
import { REPORT_PRODUCTS, type ReportProductType } from './products';
import type { StripeNormalizedEvent } from './store-commercial';

let cachedStripe: Stripe | null = null;

function getStripeClient(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) return null;
  if (!cachedStripe) {
    cachedStripe = new Stripe(key);
  }
  return cachedStripe;
}

export function getAppBaseUrl(): string {
  return (process.env.APP_BASE_URL?.trim() || 'http://localhost:3000').replace(/\/$/, '');
}

export async function createCheckoutSessionForOrder(params: {
  orderId: string;
  chartId: string;
  email: string;
  amountCents: number;
  currency: string;
  productType?: ReportProductType;
}): Promise<{ sessionId: string; url: string; mode: 'stripe' | 'demo' }> {
  const baseUrl = getAppBaseUrl();
  const stripe = getStripeClient();
  const productMeta = REPORT_PRODUCTS[params.productType ?? 'natal_blueprint'];

  if (!stripe) {
    const demoSessionId = `cs_demo_${params.orderId.replace(/-/g, '').slice(0, 16)}`;
    return {
      sessionId: demoSessionId,
      url: `${baseUrl}/order/status?order_id=${encodeURIComponent(params.orderId)}&demo_checkout=1`,
      mode: 'demo',
    };
  }

  const session = await stripe.checkout.sessions.create(
    {
      mode: 'payment',
      customer_email: params.email,
      client_reference_id: params.orderId,
      payment_intent_data: {
        metadata: { order_id: params.orderId, product_type: productMeta.productType },
      },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: params.currency,
            unit_amount: params.amountCents,
            product_data: {
              name: productMeta.stripeNameEn,
              description: productMeta.stripeDescEn,
            },
          },
        },
      ],
      success_url: `${baseUrl}/order/status?order_id=${encodeURIComponent(params.orderId)}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/chart/${encodeURIComponent(params.chartId)}`,
    },
    { idempotencyKey: `checkout_${params.orderId}` },
  );

  if (!session.url) {
    throw new Error('Stripe returned a Checkout Session without a redirect URL.');
  }
  return { sessionId: session.id, url: session.url, mode: 'stripe' };
}

export async function verifyAndParseStripeWebhook(
  rawBody: string,
  signature: string | null,
): Promise<StripeNormalizedEvent | null> {
  const stripe = getStripeClient();
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();

  if (stripe && secret) {
    if (!signature) throw new Error('Missing stripe-signature header.');
    const event = stripe.webhooks.constructEvent(rawBody, signature, secret);
    return normalizeStripeSdkEvent(event);
  }

  // Test/Demo fallback JSON payload
  const parsed = JSON.parse(rawBody) as StripeNormalizedEvent | Stripe.Event;
  if ('eventId' in parsed && 'eventType' in parsed) {
    return parsed as StripeNormalizedEvent;
  }
  return normalizeStripeSdkEvent(parsed as Stripe.Event);
}

function normalizeStripeSdkEvent(event: Stripe.Event): StripeNormalizedEvent | null {
  if (event.type === 'checkout.session.completed') {
    const s = event.data.object as Stripe.Checkout.Session;
    return {
      eventId: event.id,
      eventType: 'checkout.session.completed',
      orderIdHint: s.client_reference_id ?? s.metadata?.order_id ?? undefined,
      stripeSessionId: s.id,
      stripePaymentIntentId: typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id,
      paymentStatus: s.payment_status,
      amountTotalCents: s.amount_total ?? undefined,
      currency: s.currency ?? undefined,
    };
  }
  if (event.type === 'charge.refunded') {
    const ch = event.data.object as Stripe.Charge;
    return {
      eventId: event.id,
      eventType: 'charge.refunded',
      orderIdHint: ch.metadata?.order_id ?? undefined,
      stripePaymentIntentId: typeof ch.payment_intent === 'string' ? ch.payment_intent : ch.payment_intent?.id,
      refundedCentsTotal: ch.amount_refunded,
    };
  }
  if (event.type === 'charge.dispute.created' || event.type === 'charge.dispute.closed') {
    const d = event.data.object as Stripe.Dispute;
    return {
      eventId: event.id,
      eventType: event.type,
      orderIdHint: d.metadata?.order_id ?? undefined,
      stripePaymentIntentId: typeof d.payment_intent === 'string' ? d.payment_intent : d.payment_intent?.id,
      disputeStatus: d.status,
    };
  }
  return null;
}

export async function issueStripeRefund(params: {
  orderId: string;
  stripePaymentIntentId: string | null;
  amountCents: number;
}): Promise<{ refundId: string; mode: 'stripe' | 'demo' }> {
  const stripe = getStripeClient();
  if (!stripe || !params.stripePaymentIntentId) {
    return { refundId: `re_demo_${params.orderId.slice(0, 12)}`, mode: 'demo' };
  }
  const refund = await stripe.refunds.create(
    {
      payment_intent: params.stripePaymentIntentId,
      amount: params.amountCents,
      metadata: { order_id: params.orderId },
    },
    { idempotencyKey: `refund:${params.orderId}` },
  );
  return { refundId: refund.id, mode: 'stripe' };
}
