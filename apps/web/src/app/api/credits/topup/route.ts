import { NextResponse } from 'next/server';
import { z, ZodError } from 'zod';
import { resolveActorFromRequest } from '@/lib/access/actor';
import { computePackBonusCredits, getTopupPack } from '@/lib/credits/packs';
import { attachTopupProviderCheckout, createTopupOrder } from '@/lib/credits/topups';
import { checkIpRateLimit, getClientIp } from '@/lib/guardrails';
import { getLocaleFromRequest } from '@/lib/i18n';
import { getDefaultPaymentProvider } from '@/lib/payments';

export const runtime = 'nodejs';

const TopupSchema = z.object({
  packCode: z.enum(['pack_500', 'pack_1200', 'pack_2000', 'pack_5000']),
  locale: z.enum(['en', 'zh']).optional(),
});

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const ipRl = checkIpRateLimit(`topup_ip:${ip}`, { perHour: 20, perDay: 80 });
  if (!ipRl.allowed) {
    return NextResponse.json(
      { error: ipRl.reason },
      { status: 429, headers: { 'Retry-After': String(ipRl.retryAfterSec) } },
    );
  }

  const actor = await resolveActorFromRequest(req);
  if (!actor.userId || !actor.email) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  let body: z.infer<typeof TopupSchema>;
  try {
    body = TopupSchema.parse(await req.json());
  } catch (err) {
    const reqLocale = getLocaleFromRequest(req);
    if (err instanceof ZodError) {
      return NextResponse.json(
        {
          error: reqLocale === 'zh' ? '请选择有效的充值档位。' : 'Please select a valid top-up pack.',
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

  const pack = getTopupPack(body.packCode);
  if (!pack) {
    return NextResponse.json({ error: 'Unknown packCode.' }, { status: 404 });
  }

  const bonusCredits = computePackBonusCredits(pack);
  const provider = getDefaultPaymentProvider();

  const topup = await createTopupOrder({
    userId: actor.userId,
    email: actor.email,
    kind: 'pack',
    packCode: pack.code,
    paymentProvider: provider.name,
    amountCents: pack.amountCents,
    currency: pack.currency,
    baseCredits: pack.baseCredits,
    bonusCredits,
    bonusExpiresInDays: pack.bonusExpiresInDays,
  });

  const checkout = await provider.createCheckout({
    topupOrderId: topup.id,
    checkoutKind: 'pack',
    packCode: pack.code,
    description: `IChingNames ${pack.labelEn} (${pack.baseCredits}${bonusCredits > 0 ? ` + ${bonusCredits} bonus` : ''} credits)`,
    email: actor.email,
    amountCents: pack.amountCents,
    currency: pack.currency,
    userId: actor.userId,
  });
  await attachTopupProviderCheckout(topup.id, checkout.providerCheckoutId);

  return NextResponse.json({
    topupOrderId: topup.id,
    checkoutUrl: checkout.checkoutUrl,
    mode: provider.name,
    packCode: pack.code,
    amountCents: pack.amountCents,
    baseCredits: pack.baseCredits,
    bonusCredits,
  });
}
