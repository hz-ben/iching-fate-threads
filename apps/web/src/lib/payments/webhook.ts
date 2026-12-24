import { NextResponse } from 'next/server';
import { runReportJobWorker } from '@/lib/paid-report-gen';
import { applyPaymentLifecycleEvent } from '@/lib/store-commercial';
import { getPaymentProvider } from './index';
import type { PaymentProviderName } from './types';

export async function handleProviderWebhook(providerName: PaymentProviderName, req: Request) {
  const provider = getPaymentProvider(providerName);
  const rawBody = await req.text();

  let normalized;
  try {
    normalized = await provider.verifyAndParseWebhook(rawBody, req.headers);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Invalid webhook signature' },
      { status: 400 },
    );
  }

  if (!normalized) {
    return NextResponse.json({ received: true, outcome: 'ignored_event_type' });
  }

  const res = await applyPaymentLifecycleEvent(normalized);

  // Trigger worker: run synchronously in Vitest (or when x-sync-worker=1) for deterministic assertions,
  // and dispatch asynchronously in live dev/prod so webhook HTTP responses return immediately.
  if (res.job && req.headers.get('x-skip-worker-dispatch') !== '1') {
    if (process.env.NODE_ENV === 'test' || req.headers.get('x-sync-worker') === '1') {
      await runReportJobWorker(res.job.id).catch(() => {});
    } else {
      void runReportJobWorker(res.job.id).catch((err) => {
        console.error(`[${providerName}-webhook] Background report worker failed:`, err);
      });
    }
  }

  return NextResponse.json({
    received: true,
    outcome: res.outcome,
    orderId: res.order?.id ?? null,
    topupOrderId: res.topup?.id ?? null,
    jobStatus: res.job?.status ?? null,
  });
}
