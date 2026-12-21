import { NextResponse } from 'next/server';
import { resolveActorFromRequest } from '@/lib/access/actor';
import { canReadDeliveredReport, isOrderEntitled } from '@/lib/access/entitlements';
import { canReadOrder, canRefundOrder } from '@/lib/access/ownership';
import {
  extractCookieFromRequest,
  REPORT_TOKEN_COOKIE,
  reportAccessCookieHeader,
  verifyOrderSessionCookie,
} from '@/lib/order-auth';
import { getOrderProductType, REPORT_PRODUCTS } from '@/lib/products';
import {
  getOrderById,
  getReportJobByOrderId,
  issueReportAccessToken,
  verifyReportAccessToken,
} from '@/lib/store-commercial';

export const runtime = 'nodejs';

export async function GET(
  req: Request,
  context: { params: Promise<{ orderId: string }> },
) {
  const { orderId } = await context.params;
  const order = await getOrderById(orderId);
  if (!order || order.deletedAt) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const actor = await resolveActorFromRequest(req);

  // Prove ownership via authenticated owner, temporary checkout cookie, or formal report token
  const hasOrderSession = verifyOrderSessionCookie(req, order.orderSessionHash);
  let hasFormalToken = false;
  const existingCookieTok = extractCookieFromRequest(req, REPORT_TOKEN_COOKIE);
  if (existingCookieTok?.startsWith(`${order.id}:`)) {
    const rawTok = existingCookieTok.slice(order.id.length + 1);
    const v = await verifyReportAccessToken(order.id, rawTok);
    hasFormalToken = v.valid;
  }

  if (!canReadOrder(actor, order, hasOrderSession, hasFormalToken)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  const job = await getReportJobByOrderId(order.id);
  const completedSections = job ? Object.keys(job.sectionCheckpoints).length : 0;

  // Issue formal browser access token only when order entitlement is active & not deleted
  const headers: Record<string, string> = {};
  if (isOrderEntitled(order) && !hasFormalToken) {
    const issued = await issueReportAccessToken(order.id, 'browser');
    if (issued) {
      headers['Set-Cookie'] = reportAccessCookieHeader(order.id, issued.rawToken);
    }
  }

  const productType = getOrderProductType(order);
  const productMeta = REPORT_PRODUCTS[productType];

  return NextResponse.json(
    {
      orderId: order.id,
      productType,
      amountCents: order.amountCents,
      paymentStatus: order.paymentStatus,
      entitlementStatus: order.entitlementStatus,
      jobStatus: job?.status ?? null,
      completedSections,
      totalSections: productMeta.totalChapters,
      lastError: job?.status === 'failed_terminal' ? 'Report generation encountered repeated errors.' : null,
      canReadReport: canReadDeliveredReport(actor, order, job, hasFormalToken || Boolean(headers['Set-Cookie'])),
      canSelfRefund:
        isOrderEntitled(order) &&
        order.paymentStatus !== 'refund_requested' &&
        canRefundOrder(actor, order, job, hasOrderSession, false),
    },
    { status: 200, headers },
  );
}
