import { NextResponse } from 'next/server';
import { areTopupLotsUnspent } from '@/lib/credits/ledger';
import { getTopupOrderById } from '@/lib/credits/topups';
import { executeTopupRefund } from '@/lib/payments/refund';
import { getOrderById } from '@/lib/store-commercial';

export const runtime = 'nodejs';

function isOpsAuthorized(req: Request): boolean {
  const opsSecret = process.env.OPS_ADMIN_SECRET?.trim();
  return Boolean(opsSecret && req.headers.get('x-ops-secret') === opsSecret);
}

export async function POST(
  req: Request,
  context: { params: Promise<{ topupOrderId: string }> },
) {
  if (!isOpsAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  const { topupOrderId } = await context.params;
  const topup = await getTopupOrderById(topupOrderId);
  if (!topup) {
    return NextResponse.json({ error: 'Top-up order not found.' }, { status: 404 });
  }

  if (topup.paymentStatus === 'fully_refunded') {
    return NextResponse.json({ ok: true, idempotent: true, paymentStatus: topup.paymentStatus });
  }
  if (topup.paymentStatus === 'refund_requested') {
    return NextResponse.json(
      { ok: true, idempotent: true, mode: 'manual_requested', paymentStatus: topup.paymentStatus },
      { status: 202 },
    );
  }
  if (
    topup.paymentStatus === 'unpaid' ||
    topup.paymentStatus === 'disputed_open' ||
    topup.paymentStatus === 'disputed_lost'
  ) {
    return NextResponse.json(
      { error: `Top-up cannot be refunded while in status ${topup.paymentStatus}.` },
      { status: 409 },
    );
  }

  const body = (await req.json().catch(() => ({}))) as { force?: boolean };
  const linkedOrderId = topup.fulfilledOrderId ?? topup.targetOrderId;
  const linkedOrder = linkedOrderId ? await getOrderById(linkedOrderId) : null;
  const mustVerifyUnspentLots =
    topup.kind === 'pack' ||
    !topup.fulfilledOrderId ||
    linkedOrder?.entitlementStatus === 'revoked_refund';
  if (mustVerifyUnspentLots && !body.force) {
    const unspent = await areTopupLotsUnspent(topup.id);
    if (!unspent) {
      return NextResponse.json(
        {
          error:
            'Top-up has partially or fully consumed credits. Pass { "force": true } to claw back consumed value.',
          code: 'TOPUP_LOTS_CONSUMED',
        },
        { status: 409 },
      );
    }
  }

  const refundResult = await executeTopupRefund(topup);
  if (!refundResult.ok) {
    return NextResponse.json({ error: refundResult.error }, { status: refundResult.status });
  }
  if (refundResult.mode === 'manual_requested') {
    return NextResponse.json(
      {
        ok: true,
        mode: 'manual_requested',
        paymentStatus: refundResult.paymentStatus,
      },
      { status: 202 },
    );
  }
  return NextResponse.json({
    ok: true,
    mode: 'automated',
    refundId: refundResult.refundId,
    paymentStatus: refundResult.paymentStatus,
  });
}
