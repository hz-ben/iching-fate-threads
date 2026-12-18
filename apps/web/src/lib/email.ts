import { Resend } from 'resend';
import { localeFromPromptVersion } from './i18n';
import { getOrderProductType } from './products';
import { getFreeProfileById } from './store';
import { getAppBaseUrl } from './payments';
import {
  claimPendingEmailDelivery,
  finalizeEmailDelivery,
  getOrderById,
  issueReportAccessToken,
} from './store-commercial';

export interface SentEmailLog {
  deliveryId?: string;
  to: string;
  subject: string;
  html: string;
  kind: string;
  providerMessageId: string;
  sentAt: Date;
}

const g = globalThis as unknown as { __ichingSentEmails?: SentEmailLog[] };
function sentLogs(): SentEmailLog[] {
  if (!g.__ichingSentEmails) g.__ichingSentEmails = [];
  return g.__ichingSentEmails;
}

export function __resetEmailLogsForTests(): void {
  g.__ichingSentEmails = [];
}

export function __getEmailLogsForTests(): SentEmailLog[] {
  return [...sentLogs()];
}

export function getLocalMailboxEmails(): SentEmailLog[] {
  return [...sentLogs()].reverse();
}

export function clearLocalMailboxEmails(): void {
  g.__ichingSentEmails = [];
}

export async function sendTransactionalEmail(params: {
  deliveryId?: string;
  to: string;
  subject: string;
  html: string;
  kind: string;
}): Promise<{ ok: true; messageId: string } | { ok: false; error: string }> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM_EMAIL?.trim() || 'Five Elements <reports@example.com>';

  if (!apiKey) {
    if (process.env.NODE_ENV === 'production') {
      return { ok: false, error: 'RESEND_API_KEY is required in production.' };
    }
    const messageId = `demo_msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    sentLogs().push({ ...params, providerMessageId: messageId, sentAt: new Date() });
    return { ok: true, messageId };
  }

  try {
    const resend = new Resend(apiKey);
    const { data, error } = await resend.emails.send({
      from,
      to: params.to,
      subject: params.subject,
      html: params.html,
    });
    if (error || !data?.id) {
      return { ok: false, error: error?.message ?? 'Resend send failed' };
    }
    return { ok: true, messageId: data.id };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Email send error' };
  }
}

export async function deliverClaimedReportEmail(deliveryId: string): Promise<boolean> {
  const claimed = await claimPendingEmailDelivery(deliveryId);
  if (!claimed) return false;

  const order = await getOrderById(claimed.orderId);
  if (!order || order.deletedAt || order.entitlementStatus !== 'active') {
    await finalizeEmailDelivery(deliveryId, 'failed');
    return false;
  }

  const issued = await issueReportAccessToken(order.id, 'email');
  if (!issued) {
    await finalizeEmailDelivery(deliveryId, 'failed');
    return false;
  }

  const lockedSample = await getFreeProfileById(order.freeProfileId);
  const locale = localeFromPromptVersion(lockedSample?.promptVersion);
  const productType = getOrderProductType(order);
  const isAlmanac = productType === 'timing_almanac';

  const baseUrl = getAppBaseUrl();
  const magicLink = `${baseUrl}/report/${encodeURIComponent(order.id)}?token=${encodeURIComponent(issued.rawToken)}`;
  const recoverLink = `${baseUrl}/recover`;

  const subject =
    locale === 'zh'
      ? claimed.kind === 'magic_recovery'
        ? isAlmanac
          ? '你的《岁时历》流年与十二月节律指南找回链接'
          : '你的《本命典》八字五行深度报告找回链接'
        : isAlmanac
          ? '你的《岁时历》流年与滚动十二月节律指南已生成就绪'
          : '你的《本命典》七章八字五行深度报告已生成就绪'
      : claimed.kind === 'magic_recovery'
        ? isAlmanac
          ? 'Your Timing Almanac Recovery Link'
          : 'Your Natal Blueprint Report Recovery Link'
        : isAlmanac
          ? 'Your Timing Almanac (Annual & 12-Month Guide) Is Ready'
          : 'Your Full 7-Chapter Natal Blueprint Report Is Ready';

  const html =
    locale === 'zh'
      ? `<p>你的个人${isAlmanac ? '《岁时历》流年与滚动十二月节律指南' : '《本命典》七章八字五行深度报告'}已准备好在线阅读。</p>
<p><a href="${magicLink}">点击阅读完整报告</a></p>
<p>如果日后丢失访问凭证，可随时通过 <a href="${recoverLink}">${recoverLink}</a> 重新获取找回链接。</p>`
      : `<p>Your personal ${isAlmanac ? 'Timing Almanac (Annual &amp; Rolling 12-Month Solar-Term Guide)' : 'Natal Blueprint (7-Chapter Five Elements &amp; BaZi Report)'} is ready to read online.</p>
<p><a href="${magicLink}">Open Your Full Report</a></p>
<p>Lost access later? Request a fresh link anytime at <a href="${recoverLink}">${recoverLink}</a>.</p>`;

  const res = await sendTransactionalEmail({
    deliveryId,
    to: claimed.toEmail,
    kind: claimed.kind,
    subject,
    html,
  });

  if (res.ok) {
    await finalizeEmailDelivery(deliveryId, 'sent', res.messageId);
    return true;
  }
  await finalizeEmailDelivery(deliveryId, 'failed');
  return false;
}
