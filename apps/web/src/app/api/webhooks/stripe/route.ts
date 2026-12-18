import { handleProviderWebhook } from '@/lib/payments/webhook';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  return handleProviderWebhook('stripe', req);
}
