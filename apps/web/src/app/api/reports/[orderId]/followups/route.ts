import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z, ZodError } from 'zod';
import { resolveActorFromRequest } from '@/lib/access/actor';
import { canReadDeliveredReport } from '@/lib/access/entitlements';
import { isOwner } from '@/lib/access/ownership';
import {
  getCreditBalanceSummary,
  refundOrderCredits,
  spendCreditsFEFO,
} from '@/lib/credits/ledger';
import { checkIpRateLimit, getClientIp } from '@/lib/guardrails';
import { getLocaleFromRequest } from '@/lib/i18n';
import { extractCookieFromRequest, REPORT_TOKEN_COOKIE } from '@/lib/order-auth';
import { getOrderProductType } from '@/lib/products';
import { generateReportFollowup } from '@/lib/report-followup-gen';
import {
  FOLLOWUP_PRICE_CREDITS,
  FREE_FOLLOWUPS_PER_ORDER,
  MAX_FOLLOWUPS_PER_ORDER,
  finalizeReportFollowupReady,
  listReportFollowupsByOrderId,
  markReportFollowupFailed,
  reserveReportFollowupSlot,
  type StoredReportFollowup,
} from '@/lib/report-followup-store';
import { getBaziChartById, recordAnalyticsEvent } from '@/lib/store';
import {
  getOrderById,
  getReportJobByOrderId,
  verifyReportAccessToken,
} from '@/lib/store-commercial';

export const runtime = 'nodejs';

const AskFollowupSchema = z.object({
  questionText: z.string().trim().min(4).max(300),
  locale: z.enum(['en', 'zh']).optional(),
});

function extractReportToken(req: Request, orderId: string): string | null {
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

async function buildQuotaSnapshot(params: {
  followups: StoredReportFollowup[];
  actorUserId: string | null;
  isOrderOwner: boolean;
}) {
  const readyOrPending = params.followups.filter((f) => f.status === 'ready' || f.status === 'pending');
  const readyCount = params.followups.filter((f) => f.status === 'ready').length;
  const freeUsed = Math.min(
    FREE_FOLLOWUPS_PER_ORDER,
    readyOrPending.filter((f) => f.billingMode === 'free_included').length,
  );
  const freeRemaining = Math.max(0, FREE_FOLLOWUPS_PER_ORDER - freeUsed);
  let availableCredits: number | null = null;
  let inDebt = false;
  if (params.actorUserId && params.isOrderOwner) {
    const summary = await getCreditBalanceSummary(params.actorUserId);
    availableCredits = summary.availableCredits;
    inDebt = summary.inDebt;
  }
  return {
    freeLimit: FREE_FOLLOWUPS_PER_ORDER,
    freeUsed,
    freeRemaining,
    priceCredits: FOLLOWUP_PRICE_CREDITS,
    maxPerOrder: MAX_FOLLOWUPS_PER_ORDER,
    totalUsed: readyCount,
    canAskPaid: Boolean(params.actorUserId && params.isOrderOwner),
    availableCredits,
    inDebt,
  };
}

function serializeFollowup(f: StoredReportFollowup) {
  return {
    id: f.id,
    orderId: f.orderId,
    questionText: f.questionText,
    answer: f.answer,
    locale: f.locale,
    creditsCharged: f.creditsCharged,
    billingMode: f.billingMode,
    status: f.status,
    createdAt: f.createdAt.toISOString(),
  };
}

export async function GET(
  req: Request,
  context: { params: Promise<{ orderId: string }> },
) {
  const { orderId } = await context.params;
  const actor = await resolveActorFromRequest(req);
  const order = await getOrderById(orderId);
  const rawToken = extractReportToken(req, orderId);
  const verified = rawToken
    ? await verifyReportAccessToken(orderId, rawToken)
    : { valid: false as const };

  const job = verified.valid ? verified.job : order ? await getReportJobByOrderId(order.id) : null;
  if (!order || !job || !canReadDeliveredReport(actor, order, job, verified.valid)) {
    return NextResponse.json({ error: 'Report unavailable or access revoked' }, { status: 403 });
  }

  const followups = await listReportFollowupsByOrderId(order.id);
  const owner = isOwner(actor, order.userId);
  const quota = await buildQuotaSnapshot({
    followups,
    actorUserId: actor.userId,
    isOrderOwner: owner,
  });

  return NextResponse.json({
    orderId: order.id,
    followups: followups.filter((f) => f.status === 'ready').map(serializeFollowup),
    quota,
  });
}

export async function POST(
  req: Request,
  context: { params: Promise<{ orderId: string }> },
) {
  const ip = getClientIp(req);
  const ipRl = checkIpRateLimit(`report_followup_ip:${ip}`, { perHour: 20, perDay: 60 });
  if (!ipRl.allowed) {
    return NextResponse.json(
      { error: ipRl.reason },
      { status: 429, headers: { 'Retry-After': String(ipRl.retryAfterSec) } },
    );
  }

  const { orderId } = await context.params;
  const actor = await resolveActorFromRequest(req);
  const order = await getOrderById(orderId);
  const rawToken = extractReportToken(req, orderId);
  const verified = rawToken
    ? await verifyReportAccessToken(orderId, rawToken)
    : { valid: false as const };

  const job = verified.valid ? verified.job : order ? await getReportJobByOrderId(order.id) : null;
  if (!order || !job || !job.reportContent || !canReadDeliveredReport(actor, order, job, verified.valid)) {
    return NextResponse.json({ error: 'Report unavailable or access revoked' }, { status: 403 });
  }

  let body: z.infer<typeof AskFollowupSchema>;
  try {
    body = AskFollowupSchema.parse(await req.json());
  } catch (err) {
    const reqLocale = getLocaleFromRequest(req);
    if (err instanceof ZodError) {
      return NextResponse.json(
        {
          error:
            reqLocale === 'zh'
              ? '请输入 4 到 300 字之间的具体追问内容。'
              : 'Please enter a follow-up question between 4 and 300 characters.',
          issues: err.issues,
        },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: reqLocale === 'zh' ? '请求体 JSON 格式错误。' : 'Malformed JSON body.' },
      { status: 400 },
    );
  }

  const locale = getLocaleFromRequest(req, body.locale);
  const storedChart = await getBaziChartById(order.chartId);
  if (!storedChart || storedChart.deletedAt) {
    return NextResponse.json(
      { error: locale === 'zh' ? '未找到对应命盘快照。' : 'Chart snapshot not found.' },
      { status: 404 },
    );
  }

  const owner = isOwner(actor, order.userId);
  const canAskPaid = Boolean(actor.userId && owner);
  const followupId = randomUUID();
  const isOrderDeleted = async () => {
    const latest = await getOrderById(order.id);
    return !latest || Boolean(latest.deletedAt);
  };

  // Atomically reserve a 'pending' slot BEFORE spending Credits or invoking LLM
  // so concurrent POSTs cannot race for multiple free slots or exceed MAX_FOLLOWUPS_PER_ORDER.
  const reservation = await reserveReportFollowupSlot({
    id: followupId,
    orderId: order.id,
    userId: owner ? actor.userId : null,
    questionText: body.questionText,
    locale,
    canAskPaid,
    isOrderDeleted,
  });

  if (!reservation.ok) {
    if (reservation.reason === 'order_deleted') {
      return NextResponse.json({ error: 'Report unavailable or access revoked' }, { status: 403 });
    }
    if (reservation.reason === 'limit_reached') {
      return NextResponse.json(
        {
          error:
            locale === 'zh'
              ? `本份报告已达到 ${MAX_FOLLOWUPS_PER_ORDER} 次追问上限。`
              : `This report has reached the maximum of ${MAX_FOLLOWUPS_PER_ORDER} follow-up questions.`,
          code: 'FOLLOWUP_LIMIT_REACHED',
        },
        { status: 429 },
      );
    }
    return NextResponse.json(
      {
        error:
          locale === 'zh'
            ? '免费体验追问已用完，请使用购买邮箱登录后继续使用 Credits（100 Credits / 次）追问。'
            : 'Your complimentary follow-up has been used. Sign in with your order email to continue using Credits (100 Credits / question).',
        code: 'SIGN_IN_REQUIRED_FOR_PAID_FOLLOWUP',
        priceCredits: FOLLOWUP_PRICE_CREDITS,
      },
      { status: 401 },
    );
  }

  const { billingMode, creditsCharged } = reservation.followup;
  const productType = getOrderProductType(order);

  if (billingMode === 'credits') {
    if (!actor.userId || !owner) {
      await markReportFollowupFailed({ id: followupId, orderId: order.id, removeRow: true });
      return NextResponse.json(
        {
          error:
            locale === 'zh'
              ? '免费体验追问已用完，请使用购买邮箱登录后继续使用 Credits（100 Credits / 次）追问。'
              : 'Your complimentary follow-up has been used. Sign in with your order email to continue using Credits (100 Credits / question).',
          code: 'SIGN_IN_REQUIRED_FOR_PAID_FOLLOWUP',
          priceCredits: FOLLOWUP_PRICE_CREDITS,
        },
        { status: 401 },
      );
    }

    const spend = await spendCreditsFEFO({
      userId: actor.userId,
      amount: FOLLOWUP_PRICE_CREDITS,
      idempotencyKey: `followup_spend_${followupId}`,
      refType: 'report_followup',
      refId: followupId,
      metadata: { orderId: order.id, productType },
    });

    if (!spend.ok) {
      await markReportFollowupFailed({ id: followupId, orderId: order.id, removeRow: true });
      if (spend.reason === 'account_in_debt') {
        return NextResponse.json(
          {
            error:
              locale === 'zh'
                ? '当前账户存在未结清争议欠额，暂时无法使用 Credits 追问。'
                : 'Spending is paused due to an unresolved chargeback balance.',
            code: 'ACCOUNT_IN_DEBT',
          },
          { status: 409 },
        );
      }
      return NextResponse.json(
        {
          error:
            locale === 'zh'
              ? `Credits 余额不足（需要 ${FOLLOWUP_PRICE_CREDITS} Credits，当前可用 ${spend.availableCredits} Credits）。`
              : `Insufficient Credits (requires ${FOLLOWUP_PRICE_CREDITS} Credits; available: ${spend.availableCredits}).`,
          code: 'INSUFFICIENT_CREDITS',
          requiredCredits: FOLLOWUP_PRICE_CREDITS,
          availableCredits: spend.availableCredits,
        },
        { status: 402 },
      );
    }
  }

  // Strictly scope refund-triggering try/catch to LLM generation + finalization.
  // Post-commit analytics and quota refresh run outside so a transient failure there never refunds a delivered answer.
  let saved: StoredReportFollowup;
  try {
    const forceFailForTest =
      process.env.NODE_ENV === 'test' && req.headers.get('x-force-followup-fail') === '1';
    const generated = await generateReportFollowup({
      orderId: order.id,
      followupId,
      questionText: body.questionText,
      chartSnapshot: storedChart.chartSnapshot,
      evidenceSnapshot: storedChart.evidenceSnapshot,
      report: job.reportContent,
      productType,
      priorFollowups: reservation.priorReadyFollowups,
      locale,
      forceFailForTest,
    });

    const finalized = await finalizeReportFollowupReady({
      id: followupId,
      orderId: order.id,
      answer: generated.answer,
      model: generated.model,
      isOrderDeleted,
    });

    if (!finalized.ok) {
      if (creditsCharged > 0 && actor.userId) {
        await refundOrderCredits({
          userId: actor.userId,
          orderId: followupId,
          refType: 'report_followup',
          idempotencyKey: `followup_refund_${followupId}`,
        }).catch(() => {});
      }
      return NextResponse.json({ error: 'Report unavailable or access revoked' }, { status: 403 });
    }
    saved = finalized.followup;
  } catch (err) {
    await markReportFollowupFailed({ id: followupId, orderId: order.id }).catch((markErr) => {
      console.error('[report-followup] Failed to mark pending follow-up as failed:', markErr);
    });
    if (creditsCharged > 0 && actor.userId) {
      await refundOrderCredits({
        userId: actor.userId,
        orderId: followupId,
        refType: 'report_followup',
        idempotencyKey: `followup_refund_${followupId}`,
      }).catch((refundErr) => {
        console.error('[report-followup] Automatic credit refund failed:', refundErr);
      });
    }
    return NextResponse.json(
      {
        error:
          locale === 'zh'
            ? '追问生成暂时不可用（若已扣减 Credits 已自动退回），请稍后重试。'
            : 'Follow-up generation is temporarily unavailable (any deducted Credits have been refunded). Please try again.',
        detail: err instanceof Error ? err.message : undefined,
      },
      { status: 503 },
    );
  }

  // Post-commit best-effort analytics & quota snapshot (never refunds a committed 'ready' follow-up)
  await recordAnalyticsEvent({
    eventName: 'report_followup_asked',
    visitorAnonId: (actor.visitorTokenHash ?? actor.userId ?? order.orderSessionHash).slice(0, 16),
    chartId: order.chartId,
    properties: {
      orderId: order.id,
      productType,
      billingMode,
      creditsCharged,
      locale,
    },
  }).catch((analyticsErr) => {
    console.error('[report-followup] Analytics recording failed:', analyticsErr);
  });

  const latestFollowups = await listReportFollowupsByOrderId(order.id).catch(() => [
    ...reservation.priorReadyFollowups,
    saved,
  ]);
  const quota = await buildQuotaSnapshot({
    followups: latestFollowups,
    actorUserId: actor.userId,
    isOrderOwner: owner,
  });

  return NextResponse.json({
    followup: serializeFollowup(saved),
    quota,
  });
}
