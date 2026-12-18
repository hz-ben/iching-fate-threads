import { NextResponse } from 'next/server';
import { z, ZodError } from 'zod';
import { requestEmailOtp } from '@/lib/auth/otp';
import { getClientIp } from '@/lib/guardrails';
import { getLocaleFromRequest } from '@/lib/i18n';

export const runtime = 'nodejs';

const RequestOtpSchema = z.object({
  email: z.string().email().max(200),
  locale: z.enum(['en', 'zh']).optional(),
});

export async function POST(req: Request) {
  let body: z.infer<typeof RequestOtpSchema>;
  try {
    body = RequestOtpSchema.parse(await req.json());
  } catch (err) {
    const reqLocale = getLocaleFromRequest(req);
    if (err instanceof ZodError) {
      return NextResponse.json(
        {
          error: reqLocale === 'zh' ? '请提供有效的邮箱地址。' : 'Valid email address required.',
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
  const res = await requestEmailOtp({
    email: body.email,
    ip: getClientIp(req),
    locale,
  });

  if (!res.ok) {
    const headers: Record<string, string> = {};
    if (res.retryAfterSec) headers['Retry-After'] = String(res.retryAfterSec);
    return NextResponse.json({ error: res.error }, { status: res.status, headers });
  }

  return NextResponse.json({ ok: true, expiresAt: res.expiresAt.toISOString() });
}
