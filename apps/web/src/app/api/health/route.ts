import { NextResponse } from 'next/server';
import { getAiModelId, getAiProviderMode } from '@/lib/ai-provider';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const aiMode = getAiProviderMode();
  const hasIndependentFallback = Boolean(
    process.env.AI_FALLBACK_BASE_URL?.trim() && process.env.AI_FALLBACK_API_KEY?.trim(),
  );
  const fallbackModel =
    process.env.AI_FALLBACK_MODEL?.trim() ||
    (hasIndependentFallback && process.env.AI_FALLBACK_BASE_URL!.toLowerCase().includes('deepseek')
      ? 'deepseek-chat'
      : getAiModelId('free'));

  return NextResponse.json(
    {
      ok: true,
      timestamp: new Date().toISOString(),
      aiMode,
      aiFallbackMode: hasIndependentFallback ? 'cross_provider' : 'same_provider',
      aiModels: {
        free: getAiModelId('free'),
        paid: getAiModelId('paid'),
        paidCore: getAiModelId('paid_core'),
        paidAppendix: getAiModelId('paid_appendix'),
        fallback: fallbackModel,
      },
    },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    },
  );
}
