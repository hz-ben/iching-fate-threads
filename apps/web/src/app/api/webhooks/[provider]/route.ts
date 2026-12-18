import { NextResponse } from 'next/server';
import { isPaymentProviderName } from '@/lib/payments';
import { handleProviderWebhook } from '@/lib/payments/webhook';

export const runtime = 'nodejs';

export async function POST(
  req: Request,
  context: { params: Promise<{ provider: string }> },
) {
  const { provider } = await context.params;
  const normalized = provider.trim().toLowerCase();
  if (!isPaymentProviderName(normalized)) {
    return NextResponse.json({ error: 'Unknown payment provider' }, { status: 404 });
  }
  return handleProviderWebhook(normalized, req);
}
