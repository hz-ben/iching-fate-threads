import { NextResponse } from 'next/server';
import { resolveActorFromRequest } from '@/lib/access/actor';
import { canReadReport } from '@/lib/access/entitlements';
import { extractCookieFromRequest, REPORT_TOKEN_COOKIE } from '@/lib/order-auth';
import { recordAnalyticsEvent } from '@/lib/store';
import {
  getOrderById,
  getReportJobByOrderId,
  verifyReportAccessToken,
} from '@/lib/store-commercial';

export const runtime = 'nodejs';

function extractBearerOrQueryOrCookieToken(req: Request, orderId: string): string | null {
  const auth = req.headers.get('authorization');
  if (auth?.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const url = new URL(req.url);
  const qTok = url.searchParams.get('token');
  if (qTok) return qTok.trim();

  const cookieVal = extractCookieFromRequest(req, REPORT_TOKEN_COOKIE);
  if (cookieVal?.startsWith(`${orderId}:`)) {
    return cookieVal.slice(orderId.length + 1);
  }
  return null;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ orderId: string }> },
) {
  const { orderId } = await context.params;
  const actor = await resolveActorFromRequest(req);
  const order = await getOrderById(orderId);
  const rawToken = extractBearerOrQueryOrCookieToken(req, orderId);
  const verified = rawToken
    ? await verifyReportAccessToken(orderId, rawToken)
    : { valid: false as const };

  if (!order || !canReadReport(actor, order, verified.valid)) {
    return NextResponse.json({ error: 'Report unavailable or access revoked' }, { status: 403 });
  }

  const job = verified.valid ? verified.job : await getReportJobByOrderId(order.id);
  const canShowExistingReport =
    job &&
    Boolean(job.reportContent) &&
    (job.status === 'ready' ||
      job.status === 'pending' ||
      job.status === 'generating' ||
      job.status === 'validating');
  if (!canShowExistingReport || !job.reportContent) {
    return NextResponse.json(
      { error: 'Report is still generating', jobStatus: job?.status ?? 'pending' },
      { status: 409 },
    );
  }

  await recordAnalyticsEvent({
    eventName: 'report_first_read',
    visitorAnonId: order.orderSessionHash.slice(0, 16),
    chartId: order.chartId,
    properties: { orderId: order.id },
  });

  return NextResponse.json({
    orderId: order.id,
    chartId: order.chartId,
    report: job.reportContent,
  });
}
