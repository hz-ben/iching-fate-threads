import { NextResponse } from 'next/server';
import { resolveActorFromRequest } from '@/lib/access/actor';
import { getCreditBalanceSummary } from '@/lib/credits/ledger';
import { listTopupPacks } from '@/lib/credits/packs';
import { listTopupOrdersByUser } from '@/lib/credits/topups';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const actor = await resolveActorFromRequest(req);
  if (!actor.userId) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const [balance, recentTopups] = await Promise.all([
    getCreditBalanceSummary(actor.userId),
    listTopupOrdersByUser(actor.userId, 20),
  ]);

  return NextResponse.json({
    balance,
    packs: listTopupPacks(),
    recentLedger: balance.recentLedger,
    recentTopups: recentTopups.map((t) => ({
      id: t.id,
      kind: t.kind,
      packCode: t.packCode,
      paymentProvider: t.paymentProvider,
      amountCents: t.amountCents,
      refundedCents: t.refundedCents,
      currency: t.currency,
      baseCredits: t.baseCredits,
      bonusCredits: t.bonusCredits,
      paymentStatus: t.paymentStatus,
      creditStatus: t.creditStatus,
      targetOrderId: t.targetOrderId,
      fulfilledOrderId: t.fulfilledOrderId,
      autoPurchaseError: t.autoPurchaseError,
      createdAt: t.createdAt.toISOString(),
    })),
  });
}
