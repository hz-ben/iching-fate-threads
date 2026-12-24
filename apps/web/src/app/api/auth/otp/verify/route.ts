import { NextResponse } from 'next/server';
import { z, ZodError } from 'zod';
import { getPendingAnonymousSummary } from '@/lib/auth/claim';
import { verifyAndConsumeEmailOtp } from '@/lib/auth/otp';
import {
  createAuthSession,
  findOrCreateUserByEmail,
  normalizeEmail,
  sessionCookieHeader,
} from '@/lib/auth/session';
import { claimSignupBonusIfEligible } from '@/lib/credits/ledger';
import { checkIpRateLimit, getClientIp } from '@/lib/guardrails';
import { getLocaleFromRequest } from '@/lib/i18n';
import { claimUnownedOrdersByEmail } from '@/lib/store-commercial';
import { extractVisitorTokenFromHeader, hashVisitorToken } from '@/lib/visitor';

export const runtime = 'nodejs';

const VerifyOtpSchema = z.object({
  email: z.string().email().max(200),
  code: z.string().trim().regex(/^\d{6}$/, 'Code must be 6 digits'),
  locale: z.enum(['en', 'zh']).optional(),
});

export async function POST(req: Request) {
  let body: z.infer<typeof VerifyOtpSchema>;
  try {
    body = VerifyOtpSchema.parse(await req.json());
  } catch (err) {
    const reqLocale = getLocaleFromRequest(req);
    if (err instanceof ZodError) {
      return NextResponse.json(
        {
          error: reqLocale === 'zh' ? '请输入有效的邮箱和 6 位验证码。' : 'Valid email and 6-digit code required.',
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
  const ip = getClientIp(req);
  const normEmail = normalizeEmail(body.email);

  const ipRl = checkIpRateLimit(`otp_verify_ip:${ip}`, { perHour: 30, perDay: 100 });
  if (!ipRl.allowed) {
    return NextResponse.json(
      { error: locale === 'zh' ? '尝试过于频繁，请稍后再试。' : ipRl.reason },
      { status: 429, headers: { 'Retry-After': String(ipRl.retryAfterSec) } },
    );
  }
  const emailRl = checkIpRateLimit(`otp_verify_email:${normEmail}`, { perHour: 15, perDay: 40 });
  if (!emailRl.allowed) {
    return NextResponse.json(
      { error: locale === 'zh' ? '该邮箱尝试次数过多，请稍后再试。' : 'Too many verification attempts.' },
      { status: 429, headers: { 'Retry-After': String(emailRl.retryAfterSec) } },
    );
  }

  const verified = await verifyAndConsumeEmailOtp({
    email: normEmail,
    code: body.code,
  });

  if (!verified.ok) {
    const status = verified.reason === 'too_many_attempts' ? 429 : 401;
    const message =
      verified.reason === 'too_many_attempts'
        ? locale === 'zh'
          ? '验证码尝试次数过多，请重新获取。'
          : 'Too many attempts. Please request a new code.'
        : locale === 'zh'
          ? '验证码无效或已过期。'
          : 'Invalid or expired verification code.';
    return NextResponse.json({ error: message, code: verified.reason }, { status });
  }

  const user = await findOrCreateUserByEmail(verified.email, locale);
  const { rawToken } = await createAuthSession(user.id);

  // Grant one-time signup bonus strictly on verified OTP login (anti-abuse via email_hash)
  const signupBonus = await claimSignupBonusIfEligible({
    userId: user.id,
    email: verified.email,
  });

  // Auto-claim only exact-email unowned orders (never silently claim anonymous charts/readings)
  const claimedOrders = await claimUnownedOrdersByEmail(user.id, verified.email);

  const rawVisitor = extractVisitorTokenFromHeader(req);
  const visitorTokenHash = rawVisitor ? hashVisitorToken(rawVisitor) : null;
  const pendingAnonymous = await getPendingAnonymousSummary(visitorTokenHash);

  const res = NextResponse.json({
    ok: true,
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      locale: user.locale,
    },
    signupBonus,
    claimedOrders,
    pendingAnonymous,
  });
  res.headers.append('Set-Cookie', sessionCookieHeader(rawToken));
  return res;
}
