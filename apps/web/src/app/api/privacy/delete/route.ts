import { NextResponse } from 'next/server';
import { z } from 'zod';
import { sendTransactionalEmail } from '@/lib/email';
import { checkIpRateLimit, getClientIp } from '@/lib/guardrails';
import { getLocaleFromRequest } from '@/lib/i18n';
import { createPrivacyDeleteToken } from '@/lib/store-commercial';
import { getAppBaseUrl } from '@/lib/payments';

export const runtime = 'nodejs';

const DeleteReqSchema = z.object({
  email: z.string().email().max(200),
  locale: z.enum(['en', 'zh']).optional(),
});

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const rl = checkIpRateLimit(`privacy:${ip}`, { perHour: 5, perDay: 15 });
  if (!rl.allowed) {
    return NextResponse.json({ error: rl.reason }, { status: 429 });
  }

  let body: z.infer<typeof DeleteReqSchema>;
  try {
    body = DeleteReqSchema.parse(await req.json());
  } catch {
    const reqLocale = getLocaleFromRequest(req);
    return NextResponse.json(
      { error: reqLocale === 'zh' ? '请提供有效的邮箱地址。' : 'Valid email required.' },
      { status: 400 },
    );
  }

  const locale = getLocaleFromRequest(req, body.locale);
  const { token, orderCount } = await createPrivacyDeleteToken(body.email);
  if (orderCount > 0) {
    const confirmUrl = `${getAppBaseUrl()}/privacy/delete?confirm_token=${encodeURIComponent(token)}`;
    await sendTransactionalEmail({
      to: body.email.trim().toLowerCase(),
      kind: 'privacy_delete_confirm',
      subject:
        locale === 'zh'
          ? '确认永久删除您的出生资料与报告记录'
          : 'Confirm Deletion of Your Birth Data & Reports',
      html:
        locale === 'zh'
          ? `<p>点击下方链接以永久删除您的出生资料、已生成的报告正文，并撤销全部访问凭证：</p><p><a href="${confirmUrl}">确认永久删除</a></p>`
          : `<p>Click below to permanently delete your birth inputs, generated report text, and revoke all access links:</p><p><a href="${confirmUrl}">Confirm Permanent Deletion</a></p>`,
    });
  }

  return NextResponse.json({
    ok: true,
    message:
      locale === 'zh'
        ? '如果该邮箱下存在关联记录，我们已发送一次性确认删除链接。'
        : 'If records exist for that email, a one-time confirmation link has been sent.',
  });
}
