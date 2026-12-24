import { PaddleCheckoutClient } from '@/components/PaddleCheckoutClient';
import { resolvePaddleEnvironment } from '@/lib/payments/providers/paddle';

export const dynamic = 'force-dynamic';

export default async function CheckoutPage({
  searchParams,
}: {
  searchParams: Promise<{ order_id?: string; topup_order_id?: string; _ptxn?: string; ptxn?: string }>;
}) {
  const sp = await searchParams;
  const orderId = sp.order_id?.trim() ?? '';
  const topupOrderId = sp.topup_order_id?.trim() ?? '';
  const ptxn = sp._ptxn?.trim() || sp.ptxn?.trim() || '';
  const clientToken =
    process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN?.trim() ||
    process.env.PADDLE_CLIENT_TOKEN?.trim() ||
    '';
  const paddleEnv = resolvePaddleEnvironment();

  return (
    <PaddleCheckoutClient
      orderId={orderId}
      topupOrderId={topupOrderId}
      ptxn={ptxn}
      clientToken={clientToken}
      paddleEnv={paddleEnv}
    />
  );
}
