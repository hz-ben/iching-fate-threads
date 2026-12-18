import { NextResponse } from 'next/server';
import { z, ZodError } from 'zod';
import { resolveActorFromRequest } from '@/lib/access/actor';
import { canReadChart } from '@/lib/access/ownership';
import { normalizeEmail } from '@/lib/auth/session';
import { generateOrFallbackFreeProfile } from '@/lib/free-profile-gen';
import { getFreePromptVersion, getLocaleFromRequest } from '@/lib/i18n';
import { createOrderSessionToken, orderSessionCookieHeader } from '@/lib/order-auth';
import { getDefaultPaymentProvider } from '@/lib/payments';
import { REPORT_PRODUCTS } from '@/lib/products';
import { getBaziChartById, getCachedFreeProfile, recordAnalyticsEvent, upsertFreeProfile } from '@/lib/store';
import { attachProviderCheckout, createOrder } from '@/lib/store-commercial';

export const runtime = 'nodejs';

const CheckoutReqSchema = z.object({
  chartId: z.string().uuid(),
  email: z.string().email().max(200).optional(),
  locale: z.enum(['en', 'zh']).optional(),
  productType: z.enum(['natal_blueprint', 'timing_almanac']).optional(),
  threePillarAcknowledged: z.boolean().optional(),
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
  let body: z.infer<typeof CheckoutReqSchema>;
  try {
    body = CheckoutReqSchema.parse(await req.json());
  } catch (err) {
    const reqLocale = getLocaleFromRequest(req);
    if (err instanceof ZodError) {
      return NextResponse.json(
        {
          error: reqLocale === 'zh' ? '请提供有效的邮箱和命盘 ID。' : 'Valid email and chartId are required.',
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
  const provider = getDefaultPaymentProvider();

  const orderSessToken = createOrderSessionToken();
  const order = await createOrder({
    userId: actor.userId,
    chartId: chart.id,
    freeProfileId: freeProfile.id,
    email: orderEmail,
    orderSessionToken: orderSessToken,
    orderSource: 'purchase',
    productType,
    paymentProvider: provider.name,
    amountCents: productMeta.amountCents,
    currency: productMeta.currency,
    attribution: { ...(body.attribution ?? {}), productType },
  });

  const session = await provider.createCheckout({
    orderId: order.id,
    chartId: chart.id,
    email: order.email,
    amountCents: order.amountCents,
    currency: order.currency,
    productType,
    userId: actor.userId,
  });
  await attachProviderCheckout(order.id, session.providerCheckoutId);

  const anonId = (actor.visitorTokenHash ?? actor.userId ?? 'anon').slice(0, 16);
  await recordAnalyticsEvent({
    eventName: 'checkout_started',
    visitorAnonId: anonId,
    chartId: chart.id,
    properties: { orderId: order.id, mode: provider.name, sellability: chart.sellability, productType },
  });

  return NextResponse.json(
    { orderId: order.id, checkoutUrl: session.checkoutUrl, mode: provider.name, productType },
    {
      status: 200,
      headers: {
        // Set temporary HttpOnly cookie on USER'S browser before payment redirect (P1-2)
        'Set-Cookie': orderSessionCookieHeader(orderSessToken),
      },
    },
  );
}
