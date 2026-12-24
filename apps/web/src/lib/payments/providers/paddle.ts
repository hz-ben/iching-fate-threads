import { createHmac, timingSafeEqual } from 'node:crypto';
import { getPaddleCreditsProductId, getPaddlePriceId, REPORT_PRODUCTS } from '@/lib/products';
import type {
  CreateCheckoutInput,
  IssueRefundInput,
  NormalizedPaymentEvent,
  PaymentProvider,
} from '../types';

const PADDLE_SIGNATURE_TOLERANCE_SECONDS = 300;

function getAppBaseUrl(): string {
  return (process.env.APP_BASE_URL?.trim() || 'http://localhost:3000').replace(/\/$/, '');
}

export function resolvePaddleEnvironment(apiKey?: string): 'sandbox' | 'production' {
  const configured = process.env.PADDLE_ENV?.trim().toLowerCase();
  if (configured === 'sandbox' || configured === 'test') return 'sandbox';
  if (configured === 'production' || configured === 'live') return 'production';
  const key = apiKey ?? process.env.PADDLE_API_KEY?.trim() ?? '';
  if (key.startsWith('pdl_sdbx_')) return 'sandbox';
  const clientTok =
    process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN?.trim() ||
    process.env.PADDLE_CLIENT_TOKEN?.trim() ||
    '';
  if (clientTok.startsWith('test_')) return 'sandbox';
  return 'production';
}

function getPaddleApiBaseUrl(apiKey: string): string {
  return resolvePaddleEnvironment(apiKey) === 'sandbox'
    ? 'https://sandbox-api.paddle.com'
    : 'https://api.paddle.com';
}

export function computePaddleWebhookSignature(
  rawBody: string,
  secret: string,
  timestampSeconds = Math.floor(Date.now() / 1000),
): string {
  const ts = String(timestampSeconds);
  const h1 = createHmac('sha256', secret).update(`${ts}:${rawBody}`, 'utf8').digest('hex');
  return `ts=${ts};h1=${h1}`;
}

function verifyPaddleSignature(rawBody: string, headerValue: string, secret: string): boolean {
  const parts = headerValue.split(';').map((part) => part.trim());
  let tsStr = '';
  const signatures: string[] = [];

  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key === 'ts') tsStr = val;
    if (key === 'h1' && val) signatures.push(val.toLowerCase());
  }

  const tsNum = Number(tsStr);
  if (!Number.isInteger(tsNum) || tsNum <= 0 || signatures.length === 0) {
    console.warn('[paddle-webhook] Malformed Paddle-Signature header', {
      hasHeader: Boolean(headerValue),
      tsStr,
      sigCount: signatures.length,
    });
    return false;
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  const tsDiff = Math.abs(nowSeconds - tsNum);
  if (tsDiff > PADDLE_SIGNATURE_TOLERANCE_SECONDS) {
    console.warn('[paddle-webhook] Signature timestamp outside tolerance', {
      tsNum,
      nowSeconds,
      tsDiff,
    });
    return false;
  }

  const expectedHex = createHmac('sha256', secret)
    .update(`${tsStr}:${rawBody}`, 'utf8')
    .digest('hex')
    .toLowerCase();
  const expectedBuf = Buffer.from(expectedHex, 'utf8');

  const matched = signatures.some((sig) => {
    const actualBuf = Buffer.from(sig, 'utf8');
    if (actualBuf.length !== expectedBuf.length) return false;
    return timingSafeEqual(actualBuf, expectedBuf);
  });
  if (!matched) {
    console.warn('[paddle-webhook] Signature digest mismatch', {
      tsNum,
      nowSeconds,
      rawBodyLen: rawBody.length,
      secretLen: secret.length,
      secretTail4: secret.slice(-4),
      expectedPrefix: expectedHex.slice(0, 8),
      receivedPrefix: signatures[0]?.slice(0, 8) ?? '',
    });
  }
  return matched;
}

function pickString(val: unknown): string | undefined {
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
}

function parseNonNegativeMinorUnits(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isInteger(val) && Number.isFinite(val) && val >= 0) {
    return val;
  }
  if (typeof val === 'string' && /^\d+$/.test(val.trim())) {
    const parsed = Number.parseInt(val.trim(), 10);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
  }
  return undefined;
}

interface PaddleWebhookRaw {
  event_id?: string;
  event_type?: string;
  data?: Record<string, unknown>;
}

export const paddlePaymentProvider: PaymentProvider = {
  name: 'paddle',
  supportsAutomatedRefund: true,

  async createCheckout(input: CreateCheckoutInput) {
    const apiKey = process.env.PADDLE_API_KEY?.trim();
    if (!apiKey) {
      throw new Error('PADDLE_API_KEY is not configured.');
    }

    const creditsProductId = getPaddleCreditsProductId();
    // Prefer PADDLE_CREDITS_PRODUCT_ID inline price for all credits/pack/direct_shortfall checkouts
    // so legacy $19.99/$12.99 catalog Price IDs never override the 1900/1200 credits pricing.
    const catalogPriceId =
      !creditsProductId &&
      input.checkoutKind !== 'pack' &&
      input.productType &&
      input.amountCents === REPORT_PRODUCTS[input.productType].amountCents
        ? getPaddlePriceId(input.productType)
        : null;

    const description =
      input.description?.trim() ||
      (input.checkoutKind === 'pack'
        ? `IChingNames Report Credits (${input.amountCents} credits)`
        : input.productType
          ? `${REPORT_PRODUCTS[input.productType].shortNameEn} — Report Credits`
          : 'IChingNames Report Generation Credits');

    const item = catalogPriceId
      ? { price_id: catalogPriceId, quantity: 1 }
      : creditsProductId
        ? {
            quantity: 1,
            price: {
              description,
              product_id: creditsProductId,
              unit_price: {
                amount: String(input.amountCents),
                currency_code: input.currency.toUpperCase(),
              },
            },
          }
        : {
            quantity: 1,
            price: {
              description,
              unit_price: {
                amount: String(input.amountCents),
                currency_code: input.currency.toUpperCase(),
              },
              product: {
                name: 'IChingNames Report Credits',
                tax_category: 'standard',
              },
            },
          };

    const baseUrl = getAppBaseUrl();
    const apiBase = getPaddleApiBaseUrl(apiKey);
    const checkoutLandingUrl = input.orderId
      ? `${baseUrl}/checkout?order_id=${encodeURIComponent(input.orderId)}`
      : `${baseUrl}/checkout?topup_order_id=${encodeURIComponent(input.topupOrderId ?? '')}`;

    const customData: Record<string, string> = {};
    if (input.orderId) customData.order_id = input.orderId;
    if (input.topupOrderId) customData.topup_order_id = input.topupOrderId;
    if (input.chartId) customData.chart_id = input.chartId;
    if (input.productType) customData.product_type = input.productType;
    if (input.packCode) customData.pack_code = input.packCode;

    const res = await fetch(`${apiBase}/transactions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        items: [item],
        collection_mode: 'automatic',
        custom_data: customData,
        checkout: {
          url: checkoutLandingUrl,
        },
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Paddle transaction creation failed (${res.status}): ${errText}`);
    }

    const json = (await res.json()) as {
      data?: { id?: string; checkout?: { url?: string | null } | null };
    };
    const txnId = json.data?.id;
    if (!txnId) {
      throw new Error('Paddle returned a transaction response without data.id.');
    }

    const checkoutUrl =
      json.data?.checkout?.url?.trim() ||
      `${checkoutLandingUrl}&_ptxn=${encodeURIComponent(txnId)}`;

    return {
      providerCheckoutId: txnId,
      checkoutUrl,
    };
  },

  async verifyAndParseWebhook(rawBody: string, headers: Headers): Promise<NormalizedPaymentEvent | null> {
    const secret = process.env.PADDLE_WEBHOOK_SECRET?.trim();
    const sig = headers.get('paddle-signature');

    if (secret || process.env.NODE_ENV === 'production') {
      if (!secret) {
        throw new Error('PADDLE_WEBHOOK_SECRET is not configured.');
      }
      if (!sig || !verifyPaddleSignature(rawBody, sig, secret)) {
        throw new Error('Invalid paddle-signature header.');
      }
    }

    const parsed = JSON.parse(rawBody) as PaddleWebhookRaw;
    const eventId = pickString(parsed.event_id);
    const eventType = pickString(parsed.event_type);
    const data = (parsed.data ?? {}) as Record<string, unknown>;

    if (!eventId || !eventType) {
      throw new Error('Malformed Paddle webhook payload: missing event_id or event_type.');
    }

    const customData = (data.custom_data ?? {}) as Record<string, unknown>;
    const orderIdHint = pickString(customData.order_id);
    const topupOrderIdHint = pickString(customData.topup_order_id);

    if (eventType === 'transaction.completed') {
      const txnId = pickString(data.id);
      const status = pickString(data.status)?.toLowerCase();
      const paid = status === 'completed';
      const details = (data.details ?? {}) as Record<string, unknown>;
      const totals = (details.totals ?? {}) as Record<string, unknown>;

      const subtotalCents = parseNonNegativeMinorUnits(totals.subtotal);
      const totalCents = parseNonNegativeMinorUnits(totals.total);
      const acceptedSet = new Set<number>();
      if (subtotalCents !== undefined) acceptedSet.add(subtotalCents);
      if (totalCents !== undefined) acceptedSet.add(totalCents);

      return {
        provider: 'paddle',
        eventId,
        eventType,
        kind: 'checkout_completed',
        orderIdHint,
        topupOrderIdHint,
        providerCheckoutId: txnId,
        providerPaymentId: txnId,
        paid,
        amountTotalCents: subtotalCents ?? totalCents,
        acceptedAmountCents: acceptedSet.size > 0 ? [...acceptedSet] : undefined,
        currency: pickString(totals.currency_code) ?? pickString(data.currency_code),
      };
    }

    if (eventType === 'adjustment.created' || eventType === 'adjustment.updated') {
      const action = pickString(data.action)?.toLowerCase();
      const status = pickString(data.status)?.toLowerCase();
      const transactionId = pickString(data.transaction_id);
      const adjustmentId = pickString(data.id);
      const adjType = pickString(data.type)?.toLowerCase();
      const totals = (data.totals ?? {}) as Record<string, unknown>;

      if (action === 'refund') {
        if (status === 'rejected') {
          return {
            provider: 'paddle',
            eventId,
            eventType,
            kind: 'refund_rejected',
            orderIdHint,
            topupOrderIdHint,
            providerPaymentId: transactionId,
            providerRefundId: adjustmentId,
          };
        }
        if (status !== 'approved') {
          return null;
        }
        const subtotalCents = parseNonNegativeMinorUnits(totals.subtotal);
        const totalCents = parseNonNegativeMinorUnits(totals.total);

        return {
          provider: 'paddle',
          eventId,
          eventType,
          kind: 'refund_updated',
          orderIdHint,
          topupOrderIdHint,
          providerPaymentId: transactionId,
          providerRefundId: adjustmentId,
          refundDeltaCents: subtotalCents ?? totalCents,
          refundAltDeltaCents: adjType === 'full' ? totalCents : undefined,
        };
      }

      if (action === 'chargeback' || action === 'chargeback_warning') {
        if (status === 'rejected') {
          return null;
        }
        if (status === 'reversed') {
          return {
            provider: 'paddle',
            eventId,
            eventType,
            kind: 'dispute_closed',
            orderIdHint,
            topupOrderIdHint,
            providerPaymentId: transactionId,
            disputeStatus: 'won',
          };
        }
        return {
          provider: 'paddle',
          eventId,
          eventType,
          kind: 'dispute_opened',
          orderIdHint,
          topupOrderIdHint,
          providerPaymentId: transactionId,
          disputeStatus: 'open',
        };
      }

      if (action === 'chargeback_reverse' || action === 'chargeback_warning_reverse') {
        if (status === 'approved' || status === 'reversed') {
          return {
            provider: 'paddle',
            eventId,
            eventType,
            kind: 'dispute_closed',
            orderIdHint,
            topupOrderIdHint,
            providerPaymentId: transactionId,
            disputeStatus: 'won',
          };
        }
        return null;
      }

      return null;
    }

    return null;
  },

  async issueRefund(input: IssueRefundInput) {
    const apiKey = process.env.PADDLE_API_KEY?.trim();
    if (!apiKey) {
      throw new Error('PADDLE_API_KEY is not configured; cannot issue Paddle refund.');
    }
    if (!input.providerPaymentId) {
      throw new Error(`Order ${input.orderId} is missing Paddle transaction ID; cannot issue refund.`);
    }

    const apiBase = getPaddleApiBaseUrl(apiKey);
    const bodyPayload: Record<string, unknown> = {
      action: 'refund',
      transaction_id: input.providerPaymentId,
      reason: 'requested_by_customer',
    };

    if (input.isFullRefund !== false) {
      bodyPayload.type = 'full';
    } else {
      const txnRes = await fetch(`${apiBase}/transactions/${encodeURIComponent(input.providerPaymentId)}`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!txnRes.ok) {
        const errText = await txnRes.text().catch(() => '');
        throw new Error(`Paddle transaction lookup failed (${txnRes.status}): ${errText}`);
      }
      const txnJson = (await txnRes.json()) as {
        data?: {
          items?: Array<{ price?: { tax_mode?: string } }>;
          details?: { line_items?: Array<{ id?: string }> };
        };
      };
      const itemId = txnJson.data?.details?.line_items?.[0]?.id;
      if (!itemId) {
        throw new Error(`Paddle transaction ${input.providerPaymentId} has no refundable line items.`);
      }
      const priceTaxMode = txnJson.data?.items?.[0]?.price?.tax_mode;
      bodyPayload.type = 'partial';
      bodyPayload.items = [
        {
          item_id: itemId,
          type: 'partial',
          amount: String(input.amountCents),
          tax_mode: priceTaxMode === 'internal' ? 'internal' : 'external',
        },
      ];
    }

    const res = await fetch(`${apiBase}/adjustments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(bodyPayload),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Paddle refund adjustment failed (${res.status}): ${errText}`);
    }

    const json = (await res.json()) as {
      data?: { id?: string; status?: string };
    };
    const adjId = json.data?.id;
    if (!adjId) {
      throw new Error('Paddle returned an adjustment response without data.id.');
    }

    return {
      providerRefundId: adjId,
      status: json.data?.status === 'approved' ? 'approved' : 'pending_approval',
    };
  },
};
