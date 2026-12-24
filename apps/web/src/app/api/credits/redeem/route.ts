import { NextResponse } from 'next/server';
import { z } from 'zod';
import { resolveActorFromRequest } from '@/lib/access/actor';
import { getCreditBalanceSummary } from '@/lib/credits/ledger';
import { redeemCodeForUser } from '@/lib/credits/redemption';
import { checkIpRateLimit, getClientIp } from '@/lib/guardrails';
import { getLocaleFromRequest } from '@/lib/i18n';

export const runtime = 'nodejs';

const RedeemSchema = z.object({
  code: z.string().trim().min(3).max(64),
  locale: z.enum(['en', 'zh']).optional(),
});

const ERROR_MESSAGES: Record<string, { en: string; zh: string }> = {
  invalid_code: { en: 'Redemption code not found.', zh: '兑换码不存在。' },
  code_exhausted: { en: 'This redemption code has already been used.', zh: '该兑换码已被使用或已达上限。' },
  code_revoked: { en: 'This redemption code has been revoked.', zh: '该兑换码已作废。' },
  batch_inactive: { en: 'This promotion batch is no longer active.', zh: '该活动批次已暂停或结束。' },
  outside_window: { en: 'This redemption code is not valid at this time.', zh: '当前不在该兑换码有效期内。' },
  already_claimed_code: { en: 'You have already redeemed this code.', zh: '你已经兑换过该兑换码。' },
  batch_limit_reached: { en: 'You have reached the redemption limit for this campaign.', zh: '你已达到该活动的兑换次数上限。' },
};

export async function POST(req: Request) {
  const actor = await resolveActorFromRequest(req);
  if (!actor.userId) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const ip = getClientIp(req);
  const ipRl = checkIpRateLimit(`redeem_ip:${ip}`, { perHour: 20, perDay: 60 });
  if (!ipRl.allowed) {
    return NextResponse.json({ error: ipRl.reason }, { status: 429, headers: { 'Retry-After': String(ipRl.retryAfterSec) } });
  }
  const userRl = checkIpRateLimit(`redeem_user:${actor.userId}`, { perHour: 15, perDay: 40 });
  if (!userRl.allowed) {
    return NextResponse.json({ error: 'Too many redemption attempts.' }, { status: 429, headers: { 'Retry-After': String(userRl.retryAfterSec) } });
  }

  let body: z.infer<typeof RedeemSchema>;
  try {
    body = RedeemSchema.parse(await req.json());
  } catch {
    const reqLocale = getLocaleFromRequest(req);
    return NextResponse.json(
      { error: reqLocale === 'zh' ? '请输入有效的兑换码。' : 'Please enter a valid redemption code.' },
      { status: 400 },
    );
  }

  const locale = getLocaleFromRequest(req, body.locale);
  const result = await redeemCodeForUser({
    userId: actor.userId,
    rawCode: body.code,
  });

  if (!result.ok) {
    const msg = ERROR_MESSAGES[result.reason]?.[locale] ?? 'Unable to redeem code.';
    return NextResponse.json({ error: msg, code: result.reason }, { status: result.status });
  }

  const balance = await getCreditBalanceSummary(actor.userId);
  return NextResponse.json({
    ok: true,
    creditsGranted: result.creditsGranted,
    expiresAt: result.expiresAt,
    code: result.code,
    batchName: result.batchName,
    balance,
  });
}
