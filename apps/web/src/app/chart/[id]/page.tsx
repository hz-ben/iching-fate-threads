import { calculateBaziChart } from '@iching/core';
import { notFound } from 'next/navigation';
import { ChartResultView } from '@/components/ChartResultView';
import { resolveActorFromNextCookies } from '@/lib/access/actor';
import { canReadChart } from '@/lib/access/ownership';
import { isGoogleOAuthEnabled } from '@/lib/auth/google';
import { getCreditBalanceSummary } from '@/lib/credits/ledger';
import { generateOrFallbackFreeProfile } from '@/lib/free-profile-gen';
import { getFreePromptVersion, getServerLocale } from '@/lib/i18n';
import { getBaziChartById, getCachedFreeProfile, upsertFreeProfile } from '@/lib/store';

export const runtime = 'nodejs';

export default async function ChartPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const actor = await resolveActorFromNextCookies();
  const stored = await getBaziChartById(id);
  if (!stored || !canReadChart(actor, stored)) {
    notFound();
  }

  const locale = await getServerLocale();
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

  let chartForView = stored.chartSnapshot;
  if (
    !chartForView.basis.civilClockComparison &&
    stored.inputSnapshot &&
    chartForView.basis.inputMode === 'exact' &&
    chartForView.basis.timeStandard === 'true-solar'
  ) {
    try {
      const recomputed = calculateBaziChart(stored.inputSnapshot);
      if (recomputed.basis.civilClockComparison) {
        chartForView = {
          ...chartForView,
          basis: {
            ...chartForView.basis,
            civilClockComparison: recomputed.basis.civilClockComparison,
          },
        };
      }
    } catch {
      // Keep original snapshot if legacy input cannot be recomputed
    }
  }

  const creditBalance = actor.userId ? await getCreditBalanceSummary(actor.userId) : null;
  const availableCredits = creditBalance ? creditBalance.availableCredits : null;
  const creditsInDebt = creditBalance ? creditBalance.inDebt : false;

  return (
    <ChartResultView
      chartId={stored.id}
      chart={chartForView}
      freeProfile={freeProfile}
      accountEmail={actor.userId ? actor.email : null}
      initialAvailableCredits={availableCredits}
      initialCreditsInDebt={creditsInDebt}
      googleAuthEnabled={isGoogleOAuthEnabled()}
    />
  );
}
