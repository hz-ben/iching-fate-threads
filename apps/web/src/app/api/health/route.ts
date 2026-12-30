import { NextResponse } from 'next/server';
import { getAiModelId, getAiProviderMode } from '@/lib/ai-provider';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const aiMode = getAiProviderMode();
  return NextResponse.json(
    {
      ok: true,
      timestamp: new Date().toISOString(),
      aiMode,
      aiModels: {
        free: getAiModelId('free'),
        paid: getAiModelId('paid'),
        paidCore: getAiModelId('paid_core'),
        paidAppendix: getAiModelId('paid_appendix'),
        fallback: process.env.AI_FALLBACK_MODEL?.trim() || getAiModelId('free'),
      },
    },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    },
  );
}
