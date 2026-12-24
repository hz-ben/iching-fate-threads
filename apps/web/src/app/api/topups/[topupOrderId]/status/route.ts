import { NextResponse } from 'next/server';
import { resolveActorFromRequest } from '@/lib/access/actor';
import { getCreditBalanceSummary } from '@/lib/credits/ledger';
import { getTopupOrderById } from '@/lib/credits/topups';

export const runtime = 'nodejs';

export async function GET(
  req: Request,
  context: { params: Promise<{ topupOrderId: string }> },
) {
  const actor = await resolveActorFromRequest(req);
  if (!actor.userId) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const { topupOrderId } = await context.params;
  const topup = await getTopupOrderById(topupOrderId);
  if (!topup) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  if (topup.userId !== actor.userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  const balance = await getCreditBalanceSummary(actor.userId);

  return NextResponse.json({
    topupOrderId: topup.id,
    kind: topup.kind,
    packCode: topup.packCode,
    paymentProvider: topup.paymentProvider,
    amountCents: topup.amountCents,
    refundedCents: topup.refundedCents,
    currency: topup.currency,
    baseCredits: topup.baseCredits,
    bonusCredits: topup.bonusCredits,
    paymentStatus: topup.paymentStatus,
    creditStatus: topup.creditStatus,
    targetOrderId: topup.targetOrderId,
    fulfilledOrderId: topup.fulfilledOrderId,
    autoPurchaseError: topup.autoPurchaseError,
    balance,
  });
}
