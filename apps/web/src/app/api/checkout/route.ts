import { NextResponse } from 'next/server';
import { z, ZodError } from 'zod';
import { resolveActorFromRequest } from '@/lib/access/actor';
import { canReadChart } from '@/lib/access/ownership';
import { findOrCreateUserByEmail, normalizeEmail } from '@/lib/auth/session';
import { getCreditBalanceSummary, hasActiveDebtOrOpenDispute } from '@/lib/credits/ledger';
import { MIN_DIRECT_PAYMENT_CENTS } from '@/lib/credits/packs';
import { attachTopupProviderCheckout, createTopupOrder } from '@/lib/credits/topups';
import { generateOrFallbackFreeProfile } from '@/lib/free-profile-gen';
import { FocusContextSchema, normalizeFocusContext } from '@/lib/focus-context';
import { checkIpRateLimit, getClientIp } from '@/lib/guardrails';
import { getFreePromptVersion, getLocaleFromRequest } from '@/lib/i18n';
import { createOrderSessionToken, orderSessionCookieHeader } from '@/lib/order-auth';
import { runReportJobWorker } from '@/lib/paid-report-gen';
import { getDefaultPaymentProvider } from '@/lib/payments';
import { REPORT_PRODUCTS } from '@/lib/products';
import { getBaziChartById, getCachedFreeProfile, recordAnalyticsEvent, upsertFreeProfile } from '@/lib/store';
import {
  attachProviderCheckout,
  createAndFinalizeCreditsOrderTx,
  createOrder,
  linkOrderTopupId,
} from '@/lib/store-commercial';

export const runtime = 'nodejs';

const CheckoutReqSchema = z.object({
  chartId: z.string().uuid(),
  email: z.string().email().max(200).optional(),
  locale: z.enum(['en', 'zh']).optional(),
  productType: z.enum(['natal_blueprint', 'timing_almanac']).optional(),
  threePillarAcknowledged: z.boolean().optional(),
  focusContext: FocusContextSchema.optional(),
  attribution: z
    .object({
      utmSource: z.string().max(120).optional(),
      utmMedium: z.string().max(120).optional(),
      utmCampaign: z.string().max(120).optional(),
      utmContent: z.string().max(120).optional(),
      utmTerm: z.string().max(120).optional(),
      referrer: z.string().max(500).optional(),
      landingPath: z.string().max(300).optional(),
    })
    .strict()
    .optional(),
});

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const ipRl = checkIpRateLimit(`checkout_ip:${ip}`, { perHour: 30, perDay: 120 });
  if (!ipRl.allowed) {
    return NextResponse.json(
      { error: ipRl.reason },
      { status: 429, headers: { 'Retry-After': String(ipRl.retryAfterSec) } },
    );
  }

  let body: z.infer<typeof CheckoutReqSchema>;
  try {
    body = CheckoutReqSchema.parse(await req.json());
  } catch (err) {
    const reqLocale = getLocaleFromRequest(req);
    if (err instanceof ZodError) {
      const onlyFocusIssue =
        err.issues.length > 0 && err.issues.every((i) => i.path[0] === 'focusContext');
      return NextResponse.json(
        {
          error: onlyFocusIssue
            ? reqLocale === 'zh'
              ? '定制关注议题最多选择 2 项，补充说明不超过 120 字。'
              : 'Focus context allows at most 2 topics and a 120-character note.'
            : reqLocale === 'zh'
              ? '请提供有效的邮箱和命盘 ID。'
              : 'Valid email and chartId are required.',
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
  const actor = await resolveActorFromRequest(req);
  const chart = await getBaziChartById(body.chartId);
  if (!chart || !canReadChart(actor, chart)) {
    return NextResponse.json(
      { error: locale === 'zh' ? '未找到对应命盘。' : 'Chart not found.' },
      { status: 404 },
    );
  }

  let orderEmail: string;
  if (actor.userId && actor.email) {
    if (body.email !== undefined && normalizeEmail(body.email) !== actor.email) {
      return NextResponse.json(
        {
          error:
            locale === 'zh'
              ? '已登录账号下单须使用当前验证邮箱。'
              : 'Logged-in checkout must use your verified account email.',
          code: 'ACCOUNT_EMAIL_MISMATCH',
        },
        { status: 400 },
      );
    }
    orderEmail = actor.email;
  } else {
    if (!body.email) {
      return NextResponse.json(
        {
          error: locale === 'zh' ? '请提供有效的邮箱和命盘 ID。' : 'Valid email and chartId are required.',
        },
        { status: 400 },
      );
    }
    orderEmail = normalizeEmail(body.email);
  }

  if (chart.sellability === 'PREVIEW_ONLY_BLOCKED') {
    return NextResponse.json(
      {
        error:
          locale === 'zh'
            ? '日主存在多个候选结果时无法购买完整报告。'
            : 'Full report cannot be purchased when Day Master is non-unique.',
        code: 'SELLABILITY_BLOCKED',
      },
      { status: 400 },
    );
  }
  if (chart.sellability === 'THREE_PILLAR_REPORT_ELIGIBLE' && !body.threePillarAcknowledged) {
    return NextResponse.json(
      {
        error:
          locale === 'zh'
            ? '购买三柱报告前请先确认范围说明。'
            : 'Please acknowledge the 3-pillar scope notice before purchasing.',
        code: 'THREE_PILLAR_ACK_REQUIRED',
      },
      { status: 400 },
    );
  }

  const promptVersion = getFreePromptVersion(locale);
  let freeProfile = await getCachedFreeProfile(chart.chartFingerprint, promptVersion);
  if (!freeProfile) {
    const gen = await generateOrFallbackFreeProfile({
      chartId: chart.id,
      chart: chart.chartSnapshot,
      evidence: chart.evidenceSnapshot,
      locale,
    });
    freeProfile = await upsertFreeProfile({
      chartFingerprint: chart.chartFingerprint,
      promptVersion,
      content: gen.content,
    });
  }

  const productType = body.productType ?? 'natal_blueprint';
  const productMeta = REPORT_PRODUCTS[productType];
  const priceCredits = productMeta.priceCredits;
  const orderSessToken = createOrderSessionToken();
  const anonId = (actor.visitorTokenHash ?? actor.userId ?? 'anon').slice(0, 16);
  const focusContext = normalizeFocusContext(body.focusContext);
  const orderAttribution: Record<string, unknown> = {
    ...(body.attribution ?? {}),
    productType,
    settlementMode: 'credits',
    ...(focusContext ? { focusContext } : {}),
  };

  // Path 1: Authenticated user with sufficient credits -> SINGLE atomic transaction (zero orphan orders)
  if (actor.userId) {
    const balance = await getCreditBalanceSummary(actor.userId);
    if (balance.inDebt) {
      return NextResponse.json(
        {
          error:
            locale === 'zh'
              ? '当前账户存在未结清的争议回扣欠额，暂时无法下单。请联系 support@ichingnames.com。'
              : 'Spending is paused due to an unresolved chargeback balance. Please contact support@ichingnames.com.',
          code: 'ACCOUNT_IN_DEBT',
        },
        { status: 409 },
      );
    }

    if (balance.availableCredits >= priceCredits) {
      const settled = await createAndFinalizeCreditsOrderTx({
        userId: actor.userId,
        chartId: chart.id,
        freeProfileId: freeProfile.id,
        email: orderEmail,
        orderSessionToken: orderSessToken,
        productType,
        priceCredits,
        currency: productMeta.currency,
        attribution: orderAttribution,
      });

      if (settled.ok) {
        if (req.headers.get('x-skip-worker-dispatch') !== '1') {
          if (process.env.NODE_ENV === 'test' || req.headers.get('x-sync-worker') === '1') {
            await runReportJobWorker(settled.job.id).catch(() => {});
          } else {
            void runReportJobWorker(settled.job.id).catch((err) => {
              console.error('[credits-checkout] Background report worker failed:', err);
            });
          }
        }
        await recordAnalyticsEvent({
          eventName: 'checkout_started',
          visitorAnonId: anonId,
          chartId: chart.id,
          properties: {
            orderId: settled.order.id,
            mode: 'credits',
            sellability: chart.sellability,
            productType,
            hasFocusContext: Boolean(focusContext),
            focusTopicCount: focusContext?.topics.length ?? 0,
          },
        });
        return NextResponse.json(
          {
            orderId: settled.order.id,
            checkoutUrl: `/order/status?order_id=${encodeURIComponent(settled.order.id)}`,
            mode: 'credits',
            productType,
            settledWithCredits: true,
            priceCredits,
            paidCreditsUsed: settled.paidCreditsUsed,
            bonusCreditsUsed: settled.bonusCreditsUsed,
          },
          {
            status: 200,
            headers: { 'Set-Cookie': orderSessionCookieHeader(orderSessToken) },
          },
        );
      }

      if (settled.reason === 'account_in_debt') {
        return NextResponse.json(
          {
            error:
              locale === 'zh'
                ? '当前账户存在未结清的争议回扣欠额，暂时无法下单。请联系 support@ichingnames.com。'
                : 'Spending is paused due to an unresolved chargeback balance. Please contact support@ichingnames.com.',
            code: 'ACCOUNT_IN_DEBT',
          },
          { status: 409 },
        );
      }
      // Concurrent drain caused insufficient_balance with zero orphan rows created; fall through to Path 2!
    }
  }

  // Path 2: Shortfall top-up (authenticated user with partial/zero balance OR unauthenticated guest)
  const provider = getDefaultPaymentProvider();
  let ledgerUserId: string;
  let allowExistingBalance = false;
  let shortfallCredits = priceCredits;

  if (actor.userId) {
    ledgerUserId = actor.userId;
    allowExistingBalance = true;
    const balance = await getCreditBalanceSummary(actor.userId);
    shortfallCredits = Math.max(0, priceCredits - (balance.inDebt ? 0 : balance.availableCredits));
    if (shortfallCredits === 0) {
      shortfallCredits = priceCredits;
    }
  } else {
    // Silent account creation/lookup for guest direct purchase (NO signup bonus granted, NEVER spends existing balance)
    const silentUser = await findOrCreateUserByEmail(orderEmail, locale);
    if (await hasActiveDebtOrOpenDispute(silentUser.id)) {
      return NextResponse.json(
        {
          error:
            locale === 'zh'
              ? '该邮箱关联账户存在未结清的争议回扣或处理中的拒付，请先登录（/setting）查看或联系 support@ichingnames.com。'
              : 'This email is associated with an unresolved chargeback balance or open dispute. Please sign in at /setting or contact support@ichingnames.com.',
          code: 'ACCOUNT_IN_DEBT',
        },
        { status: 409 },
      );
    }
    ledgerUserId = silentUser.id;
    allowExistingBalance = false;
    shortfallCredits = priceCredits;
  }

  const payCents = Math.max(MIN_DIRECT_PAYMENT_CENTS, shortfallCredits);

  // Keep orders.userId = null for unauthenticated guests to preserve AC-12 isolation & claimUnownedOrdersByEmail
  const order = await createOrder({
    userId: actor.userId,
    chartId: chart.id,
    freeProfileId: freeProfile.id,
    email: orderEmail,
    orderSessionToken: orderSessToken,
    orderSource: 'purchase',
    settlementMode: 'credits',
    productType,
    paymentProvider: provider.name,
    amountCents: payCents,
    priceCredits,
    currency: productMeta.currency,
    attribution: orderAttribution,
  });

  const topup = await createTopupOrder({
    userId: ledgerUserId,
    email: orderEmail,
    kind: 'direct_shortfall',
    paymentProvider: provider.name,
    amountCents: payCents,
    currency: productMeta.currency,
    baseCredits: payCents,
    bonusCredits: 0,
    targetOrderId: order.id,
    allowExistingBalance,
  });
  await linkOrderTopupId(order.id, topup.id);

  const session = await provider.createCheckout({
    orderId: order.id,
    topupOrderId: topup.id,
    checkoutKind: 'direct_shortfall',
    description: `${productMeta.shortNameEn} — Credits Top-up`,
    chartId: chart.id,
    email: order.email,
    amountCents: payCents,
    currency: order.currency,
    productType,
    userId: ledgerUserId,
  });
  await attachTopupProviderCheckout(topup.id, session.providerCheckoutId);
  await attachProviderCheckout(order.id, session.providerCheckoutId);

  await recordAnalyticsEvent({
    eventName: 'checkout_started',
    visitorAnonId: anonId,
    chartId: chart.id,
    properties: {
      orderId: order.id,
      topupOrderId: topup.id,
      mode: provider.name,
      sellability: chart.sellability,
      productType,
      shortfallCredits,
      payCents,
      hasFocusContext: Boolean(focusContext),
      focusTopicCount: focusContext?.topics.length ?? 0,
    },
  });

  return NextResponse.json(
    {
      orderId: order.id,
      topupOrderId: topup.id,
      checkoutUrl: session.checkoutUrl,
      mode: provider.name,
      productType,
      settledWithCredits: false,
      priceCredits,
      shortfallCredits,
      payCents,
    },
    {
      status: 200,
      headers: {
        'Set-Cookie': orderSessionCookieHeader(orderSessToken),
      },
    },
  );
}
