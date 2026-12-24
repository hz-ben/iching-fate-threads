import type { ReportProductType } from '@/lib/products';

export type OrderSource = 'purchase' | 'redeem';
export type PaymentProviderName = 'paddle' | 'creem' | 'stripe' | 'demo';

export type NormalizedPaymentEvent = {
  provider: PaymentProviderName;
  eventId: string;
  eventType: string;
  kind: 'checkout_completed' | 'refund_updated' | 'refund_rejected' | 'dispute_opened' | 'dispute_closed';
  orderIdHint?: string;
  topupOrderIdHint?: string;
  providerCheckoutId?: string;
  providerPaymentId?: string;
  paid?: boolean;
  amountTotalCents?: number;
  /** Optional set of valid minor-unit totals (e.g. subtotal vs tax-inclusive total for MoR checkout). */
  acceptedAmountCents?: number[];
  currency?: string;
  providerRefundId?: string;
  refundDeltaCents?: number;
  /** Optional gross total for full MoR refunds when tax is included in unit price. */
  refundAltDeltaCents?: number;
  refundedCentsTotal?: number;
  disputeStatus?: 'won' | 'lost' | string;
};

export interface CreateCheckoutInput {
  orderId?: string;
  topupOrderId?: string;
  checkoutKind?: 'legacy_report' | 'pack' | 'direct_shortfall';
  packCode?: string;
  description?: string;
  chartId?: string;
  email: string;
  amountCents: number;
  currency: string;
  productType?: ReportProductType;
  userId?: string | null;
}

export interface IssueRefundInput {
  orderId: string;
  providerPaymentId: string | null;
  amountCents: number;
  isFullRefund?: boolean;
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
    status?: 'approved' | 'pending_approval';
  }>;
}
