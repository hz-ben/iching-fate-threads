import type { ReportProductType } from '@/lib/products';

export type OrderSource = 'purchase' | 'redeem';
export type PaymentProviderName = 'creem' | 'stripe' | 'demo';

export type NormalizedPaymentEvent = {
  provider: PaymentProviderName;
  eventId: string;
  eventType: string;
  kind: 'checkout_completed' | 'refund_updated' | 'dispute_opened' | 'dispute_closed';
  orderIdHint?: string;
  providerCheckoutId?: string;
  providerPaymentId?: string;
  paid?: boolean;
  amountTotalCents?: number;
  currency?: string;
  providerRefundId?: string;
  refundDeltaCents?: number;
  refundedCentsTotal?: number;
  disputeStatus?: 'won' | 'lost' | string;
};

export interface CreateCheckoutInput {
  orderId: string;
  chartId: string;
  email: string;
  amountCents: number;
  currency: string;
  productType: ReportProductType;
  userId?: string | null;
}

export interface IssueRefundInput {
  orderId: string;
  providerPaymentId: string | null;
  amountCents: number;
}

export interface PaymentProvider {
  readonly name: PaymentProviderName;
  readonly supportsAutomatedRefund: boolean;

  createCheckout(input: CreateCheckoutInput): Promise<{
    providerCheckoutId: string;
    checkoutUrl: string;
  }>;

  verifyAndParseWebhook(
    rawBody: string,
    headers: Headers,
  ): Promise<NormalizedPaymentEvent | null>;

  issueRefund?: (input: IssueRefundInput) => Promise<{
    providerRefundId: string;
  }>;
}
