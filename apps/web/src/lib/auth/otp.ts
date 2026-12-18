import { randomInt, randomUUID } from 'node:crypto';
import { and, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { emailOtpChallenges } from '@/db/schema';
import { sendTransactionalEmail } from '@/lib/email';
import { checkIpRateLimit } from '@/lib/guardrails';
import { sha256Hex } from '@/lib/store';
import { authMem, normalizeEmail } from './session';

const OTP_TTL_MS = 10 * 60_000;
const MAX_OTP_ATTEMPTS = 5;

function hashOtpCode(code: string): string {
  const configured = process.env.AUTH_OTP_PEPPER?.trim();
  if (!configured && process.env.NODE_ENV === 'production') {
    throw new Error('AUTH_OTP_PEPPER is required in production.');
  }
  const pepper = configured || 'iching-dev-otp-pepper';
  return sha256Hex(`${pepper}:${code.trim()}`);
}

export async function requestEmailOtp(params: {
  email: string;
  ip: string;
  locale?: 'en' | 'zh';
}): Promise<
  | { ok: true; expiresAt: Date }
  | { ok: false; status: number; error: string; retryAfterSec?: number }
> {
  const email = normalizeEmail(params.email);
  const locale = params.locale === 'zh' ? 'zh' : 'en';

  const ipRl = checkIpRateLimit(`otp_ip:${params.ip}`, { perHour: 15, perDay: 50 });
  if (!ipRl.allowed) {
    return {
      ok: false,
      status: 429,
      error: locale === 'zh' ? '请求过于频繁，请稍后再试。' : ipRl.reason,
      retryAfterSec: ipRl.retryAfterSec,
    };
  }

  const emailRl = checkIpRateLimit(`otp_email:${email}`, { perHour: 6, perDay: 15 });
  if (!emailRl.allowed) {
    return {
      ok: false,
      status: 429,
      error: locale === 'zh' ? '该邮箱验证码发送过于频繁，请稍后再试。' : 'Too many OTP requests for this email.',
      retryAfterSec: emailRl.retryAfterSec,
    };
  }

  const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
  const codeHash = hashOtpCode(code);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS);

  const db = getDb();
  if (db) {
    await db.insert(emailOtpChallenges).values({
      email,
      codeHash,
      attempts: 0,
      expiresAt,
    });
  } else {
    authMem().otpChallenges.push({
      id: randomUUID(),
      email,
      codeHash,
      attempts: 0,
      expiresAt,
      consumedAt: null,
      createdAt: now,
    });
  }

  const subject =
    locale === 'zh'
      ? `你的登录验证码：${code}`
      : `Your sign-in verification code: ${code}`;
  const html =
    locale === 'zh'
      ? `<p>你的验证码是：<strong>${code}</strong></p><p>验证码 10 分钟内有效，请勿转发给他人。</p>`
      : `<p>Your verification code is: <strong>${code}</strong></p><p>This code expires in 10 minutes. Do not share it with anyone.</p>`;

  const sent = await sendTransactionalEmail({
    to: email,
    kind: 'auth_otp',
    subject,
    html,
  });

  if (!sent.ok) {
    return {
      ok: false,
      status: 503,
      error: locale === 'zh' ? '验证码邮件发送失败，请稍后重试。' : 'Failed to send verification email.',
    };
  }

  return { ok: true, expiresAt };
}

export async function verifyAndConsumeEmailOtp(params: {
  email: string;
  code: string;
}): Promise<{ ok: true; email: string } | { ok: false; reason: 'invalid_or_expired' | 'too_many_attempts' }> {
  const email = normalizeEmail(params.email);
  const codeHash = hashOtpCode(params.code);
  const now = new Date();
  const db = getDb();

  if (db) {
    const latest = await db
      .select()
      .from(emailOtpChallenges)
      .where(
        and(
          eq(emailOtpChallenges.email, email),
          isNull(emailOtpChallenges.consumedAt),
          gt(emailOtpChallenges.expiresAt, now),
        ),
      )
      .orderBy(desc(emailOtpChallenges.createdAt))
      .limit(1);

    const challenge = latest[0];
    if (!challenge) return { ok: false, reason: 'invalid_or_expired' };
    if (challenge.attempts >= MAX_OTP_ATTEMPTS) {
      return { ok: false, reason: 'too_many_attempts' };
    }

    // Single-statement atomic attempt deduction + conditional consumption (P1-1 & AC-05)
    const updated = await db
      .update(emailOtpChallenges)
      .set({
        attempts: sql`${emailOtpChallenges.attempts} + 1`,
        consumedAt: sql`CASE WHEN ${emailOtpChallenges.codeHash} = ${codeHash} THEN now() ELSE NULL END`,
      })
      .where(
        and(
          eq(emailOtpChallenges.id, challenge.id),
          isNull(emailOtpChallenges.consumedAt),
          gt(emailOtpChallenges.expiresAt, now),
          lt(emailOtpChallenges.attempts, MAX_OTP_ATTEMPTS),
        ),
      )
      .returning({
        id: emailOtpChallenges.id,
        attempts: emailOtpChallenges.attempts,
        consumedAt: emailOtpChallenges.consumedAt,
      });

    const row = updated[0];
    if (!row) {
      const recheck = await db
        .select({ attempts: emailOtpChallenges.attempts })
        .from(emailOtpChallenges)
        .where(eq(emailOtpChallenges.id, challenge.id))
        .limit(1);
      if (recheck[0] && recheck[0].attempts >= MAX_OTP_ATTEMPTS) {
        return { ok: false, reason: 'too_many_attempts' };
      }
      return { ok: false, reason: 'invalid_or_expired' };
    }
    if (row.consumedAt !== null) {
      return { ok: true, email };
    }
    return {
      ok: false,
      reason: row.attempts >= MAX_OTP_ATTEMPTS ? 'too_many_attempts' : 'invalid_or_expired',
    };
  }

  // In-memory atomic check + attempt deduction synchronously before any yield
  const list = authMem().otpChallenges;
  let latestChallenge = null as (typeof list)[number] | null;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const item = list[i];
    if (item.email === email && item.consumedAt === null && item.expiresAt > now) {
      latestChallenge = item;
      break;
    }
  }
  if (!latestChallenge) return { ok: false, reason: 'invalid_or_expired' };
  if (latestChallenge.attempts >= MAX_OTP_ATTEMPTS) {
    return { ok: false, reason: 'too_many_attempts' };
  }
  latestChallenge.attempts += 1;
  if (latestChallenge.codeHash === codeHash) {
    latestChallenge.consumedAt = now;
    return { ok: true, email };
  }
  return {
    ok: false,
    reason: latestChallenge.attempts >= MAX_OTP_ATTEMPTS ? 'too_many_attempts' : 'invalid_or_expired',
  };
}
