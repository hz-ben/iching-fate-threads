import { NextResponse } from 'next/server';
import { z } from 'zod';
import { deliverClaimedReportEmail } from '@/lib/email';
import { checkIpRateLimit, getClientIp } from '@/lib/guardrails';
import { getLocaleFromRequest } from '@/lib/i18n';
import { findActiveOrdersByEmail, queueEmailDelivery } from '@/lib/store-commercial';

export const runtime = 'nodejs';

const RecoverSchema = z.object({
  email: z.string().email().max(200),
  locale: z.enum(['en', 'zh']).optional(),
});

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const rl = checkIpRateLimit(`recover:${ip}`, { perHour: 8, perDay: 20 });
  if (!rl.allowed) {
    return NextResponse.json({ error: rl.reason }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } });
  }

  let body: z.infer<typeof RecoverSchema>;
  try {
    body = RecoverSchema.parse(await req.json());
  } catch {
    const reqLocale = getLocaleFromRequest(req);
    return NextResponse.json(
      { error: reqLocale === 'zh' ? '请提供有效的邮箱地址。' : 'Please provide a valid email address.' },
      { status: 400 },
    );
  }

  const locale = getLocaleFromRequest(req, body.locale);

  // Only recover orders that are active and NOT deleted; always return uniform generic message to prevent enumeration
  const activeOrders = await findActiveOrdersByEmail(body.email);
  for (const order of activeOrders) {
    const delivery = await queueEmailDelivery({
      orderId: order.id,
      kind: 'magic_recovery',
      toEmail: order.email,
    });
    await deliverClaimedReportEmail(delivery.id);
  }

  return NextResponse.json({
    ok: true,
    message:
      locale === 'zh'
        ? '如果该邮箱存在有效已付款报告，我们已向您发送最新的阅读找回链接。'
        : 'If an active paid report exists for that email address, a fresh access link has been sent.',
  });
}
