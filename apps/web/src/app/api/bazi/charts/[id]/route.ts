import { NextResponse } from 'next/server';
import { resolveActorFromRequest } from '@/lib/access/actor';
import { canReadChart } from '@/lib/access/ownership';
import { generateOrFallbackFreeProfile } from '@/lib/free-profile-gen';
import { getFreePromptVersion, getLocaleFromRequest } from '@/lib/i18n';
import { getBaziChartById, getCachedFreeProfile, upsertFreeProfile } from '@/lib/store';

export const runtime = 'nodejs';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const actor = await resolveActorFromRequest(req);
  const stored = await getBaziChartById(id);
  if (!stored || !canReadChart(actor, stored)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const locale = getLocaleFromRequest(req);
  const promptVersion = getFreePromptVersion(locale);

  let freeProfile =
    stored.sellability === 'PREVIEW_ONLY_BLOCKED'
      ? null
      : await getCachedFreeProfile(stored.chartFingerprint, promptVersion);

  if (stored.sellability !== 'PREVIEW_ONLY_BLOCKED' && !freeProfile) {
    const gen = await generateOrFallbackFreeProfile({
      chartId: stored.id,
      chart: stored.chartSnapshot,
      evidence: stored.evidenceSnapshot,
      locale,
    });
    freeProfile = await upsertFreeProfile({
      chartFingerprint: stored.chartFingerprint,
      promptVersion,
      content: gen.content,
    });
  }

  return NextResponse.json({
    chartId: stored.id,
    locale,
    sellability: stored.sellability,
    chart: stored.chartSnapshot,
    freeProfile,
  });
}
