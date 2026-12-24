import { createHmac, timingSafeEqual } from 'node:crypto';
import { getCreemCreditsProductId, getCreemProductId, REPORT_PRODUCTS } from '@/lib/products';
import type {
  CreateCheckoutInput,
  NormalizedPaymentEvent,
  PaymentProvider,
} from '../types';

function getAppBaseUrl(): string {
  return (process.env.APP_BASE_URL?.trim() || 'http://localhost:3000').replace(/\/$/, '');
}

function getCreemApiBaseUrl(apiKey: string): string {
  const env = process.env.CREEM_ENV?.trim().toLowerCase();
  if (env === 'test' || apiKey.startsWith('creem_test_')) {
    return 'https://test-api.creem.io';
  }
  return 'https://api.creem.io';
}

export function computeCreemWebhookSignature(rawBody: string, secret: string): string {
  return createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

function verifyCreemSignature(rawBody: string, signature: string, secret: string): boolean {
  const expectedHex = computeCreemWebhookSignature(rawBody, secret);
  const actualBuf = Buffer.from(signature.trim().toLowerCase(), 'utf8');
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), 'utf8');
  if (actualBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

interface CreemWebhookRaw {
  id?: string;
  eventType?: string;
  object?: Record<string, unknown>;
}

function pickString(val: unknown): string | undefined {
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
}

function pickNumber(val: unknown): number | undefined {
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
}

export const creemPaymentProvider: PaymentProvider = {
  name: 'creem',
  supportsAutomatedRefund: false,

  async createCheckout(input: CreateCheckoutInput) {
    const apiKey = process.env.CREEM_API_KEY?.trim();
    if (!apiKey) {
      throw new Error('CREEM_API_KEY is not configured.');
    }
    const creditsProductId = getCreemCreditsProductId();
    const productCatalogId = input.productType ? getCreemProductId(input.productType) : null;
    const isDynamicAmount =
      input.checkoutKind === 'pack' ||
      !input.productType ||
      input.amountCents !== REPORT_PRODUCTS[input.productType].amountCents;

    const productId = isDynamicAmount
      ? (creditsProductId ?? productCatalogId)
      : (productCatalogId ?? creditsProductId);

    if (!productId) {
      throw new Error(
        `Missing Creem product ID env var (CREEM_CREDITS_PRODUCT_ID${input.productType ? ` or ${REPORT_PRODUCTS[input.productType].creemProductIdEnv}` : ''}).`,
      );
    }

    const baseUrl = getAppBaseUrl();
    const apiBase = getCreemApiBaseUrl(apiKey);
    const useCustomPrice = isDynamicAmount || (creditsProductId !== null && productId === creditsProductId);
    const successUrl = input.orderId
      ? `${baseUrl}/order/status?order_id=${encodeURIComponent(input.orderId)}`
      : `${baseUrl}/setting?topup_order_id=${encodeURIComponent(input.topupOrderId ?? '')}`;

    const metadata: Record<string, string> = {};
    if (input.orderId) metadata.order_id = input.orderId;
    if (input.topupOrderId) metadata.topup_order_id = input.topupOrderId;
    if (input.chartId) metadata.chart_id = input.chartId;
    if (input.productType) metadata.product_type = input.productType;
    if (input.packCode) metadata.pack_code = input.packCode;

    const payload: Record<string, unknown> = {
      product_id: productId,
      request_id: input.topupOrderId || input.orderId,
      success_url: successUrl,
      customer: {
        email: input.email,
      },
      metadata,
    };
    if (useCustomPrice) {
      payload.custom_price = input.amountCents;
      payload.units = 1;
    }

    const res = await fetch(`${apiBase}/v1/checkouts`, {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Creem checkout creation failed (${res.status}): ${errText}`);
    }

    const data = (await res.json()) as { id?: string; checkout_url?: string; url?: string };
    const checkoutUrl = data.checkout_url ?? data.url;
    if (!data.id || !checkoutUrl) {
      throw new Error('Creem returned a checkout response without id or checkout_url.');
    }
    return {
      providerCheckoutId: data.id,
      checkoutUrl,
    };
  },

  async verifyAndParseWebhook(rawBody: string, headers: Headers): Promise<NormalizedPaymentEvent | null> {
    const secret = process.env.CREEM_WEBHOOK_SECRET?.trim();
    const sig = headers.get('creem-signature');

    if (secret || process.env.NODE_ENV === 'production') {
      if (!secret) {
        throw new Error('CREEM_WEBHOOK_SECRET is not configured.');
      }
      if (!sig || !verifyCreemSignature(rawBody, sig, secret)) {
        throw new Error('Invalid creem-signature header.');
      }
    }

    const parsed = JSON.parse(rawBody) as CreemWebhookRaw;
    const eventId = pickString(parsed.id);
    const eventType = pickString(parsed.eventType);
    const obj = (parsed.object ?? {}) as Record<string, unknown>;
    if (!eventId || !eventType) {
      throw new Error('Malformed Creem webhook payload: missing id or eventType.');
    }

    const metadata = (obj.metadata ?? {}) as Record<string, unknown>;
    const orderObj = (obj.order ?? {}) as Record<string, unknown>;
    const txObj = (obj.transaction ?? {}) as Record<string, unknown>;

    const orderIdHint =
      pickString(metadata.order_id) ??
      pickString((orderObj.metadata as Record<string, unknown> | undefined)?.order_id) ??
      pickString(obj.request_id);
    const topupOrderIdHint =
      pickString(metadata.topup_order_id) ??
      pickString((orderObj.metadata as Record<string, unknown> | undefined)?.topup_order_id);

    const providerPaymentId =
      pickString(orderObj.transaction) ??
      pickString(txObj.id) ??
      pickString(obj.transaction_id);

    if (eventType === 'checkout.completed') {
      const status = pickString(obj.status) ?? pickString(orderObj.status);
      const paid = status === 'completed' || status === 'paid';
      return {
        provider: 'creem',
        eventId,
        eventType,
        kind: 'checkout_completed',
        orderIdHint,
        topupOrderIdHint,
        providerCheckoutId: pickString(obj.id),
        providerPaymentId,
        paid,
        amountTotalCents: pickNumber(orderObj.amount) ?? pickNumber(obj.amount),
        currency: pickString(orderObj.currency) ?? pickString(obj.currency),
      };
    }

    if (eventType === 'refund.created') {
      return {
        provider: 'creem',
        eventId,
        eventType,
        kind: 'refund_updated',
        orderIdHint,
        topupOrderIdHint,
        providerPaymentId,
        providerRefundId: pickString(obj.id),
        refundDeltaCents: pickNumber(obj.refund_amount) ?? pickNumber(obj.amount),
      };
    }

    if (eventType === 'dispute.created') {
      return {
        provider: 'creem',
        eventId,
        eventType,
        kind: 'dispute_opened',
        orderIdHint,
        topupOrderIdHint,
        providerPaymentId,
        disputeStatus: 'open',
      };
    }

    if (
      eventType === 'dispute.closed' ||
      eventType === 'dispute.resolved' ||
      eventType === 'dispute.won' ||
      eventType === 'dispute.lost'
    ) {
      const rawStatus = pickString(obj.status)?.toLowerCase();
      const mappedStatus =
        rawStatus ??
        (eventType === 'dispute.won'
          ? 'won'
          : eventType === 'dispute.lost'
            ? 'lost'
            : undefined);
      return {
        provider: 'creem',
        eventId,
        eventType,
        kind: 'dispute_closed',
        orderIdHint,
        topupOrderIdHint,
        providerPaymentId,
        disputeStatus: mappedStatus,
      };
    }

    return null;
  },
};
