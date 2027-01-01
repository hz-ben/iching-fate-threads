'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { GoogleSignInButton } from '@/components/GoogleSignInButton';
import { emitAuthChanged } from '@/components/HeaderNav';
import { LanguageToggle } from '@/components/LanguageToggle';
import { useLocale } from '@/components/LocaleProvider';
import { getGoogleAuthErrorMessage } from '@/lib/auth/google-messages';
import type { MeOverviewPayload } from '@/lib/me-overview';
import { formatCredits, formatCreditsUsd } from '@/lib/credits/packs';
import { REPORT_PRODUCTS } from '@/lib/products';

const LEDGER_LABELS: Record<string, { en: string; zh: string }> = {
  topup_paid: { en: 'Top-up (Paid Credits)', zh: '充值本金到账' },
  topup_bonus: { en: 'Top-up Bonus', zh: '充值赠金' },
  signup_bonus: { en: 'Welcome Bonus', zh: '新用户注册赠金' },
  redemption_code: { en: 'Code Redemption', zh: '兑换码到账' },
  purchase_spend: { en: 'Report Unlock', zh: '解锁报告扣减' },
  order_failure_refund: { en: 'Order Refund', zh: '订单失败退回' },
  topup_refund_clawback: { en: 'Refund Adjustment', zh: '充值退款回扣' },
  chargeback_clawback: { en: 'Dispute Adjustment', zh: '争议拒付回扣' },
  dispute_release: { en: 'Dispute Resolved (Restored)', zh: '争议胜诉返还' },
  bonus_expired: { en: 'Bonus Expired', zh: '赠金到期清零' },
  ops_adjustment: { en: 'Account Adjustment', zh: '人工调账' },
  account_deleted: { en: 'Account Deleted', zh: '注销清零' },
};

export function SettingClient({
  initialOverview,
  view = 'account',
}: {
  initialOverview: MeOverviewPayload;
  view?: 'account' | 'profiles';
}) {
  const router = useRouter();
  const { locale } = useLocale();
  const isZh = locale === 'zh';
  const isAccountView = view === 'account';
  const isProfilesView = view === 'profiles';

  const [data, setData] = useState<MeOverviewPayload>(initialOverview);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // OTP Auth state
  const [email, setEmail] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Create profile form
  const [label, setLabel] = useState('');
  const [relationType, setRelationType] = useState<'self' | 'partner' | 'family' | 'friend'>('self');
  const [gender, setGender] = useState<'unspecified' | 'female' | 'male'>('unspecified');
  const [isPrimary, setIsPrimary] = useState(false);
  const [selectedChartId, setSelectedChartId] = useState('');
  const [profileBusy, setProfileBusy] = useState(false);

  // Pending anonymous selection (P2-6)
  const [selectedPendingChartIds, setSelectedPendingChartIds] = useState<string[]>(() =>
    initialOverview.pendingAnonymous.charts.map((c) => c.id),
  );
  const [selectedPendingReadingIds, setSelectedPendingReadingIds] = useState<string[]>(() =>
    initialOverview.pendingAnonymous.readings.map((r) => r.id),
  );
  const [claimBusy, setClaimBusy] = useState(false);

  // Account delete confirmation
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [refundBusyOrderId, setRefundBusyOrderId] = useState<string | null>(null);

  // Credits wallet state
  const [topupBusyPack, setTopupBusyPack] = useState<string | null>(null);
  const [redeemCodeInput, setRedeemCodeInput] = useState('');
  const [redeemBusy, setRedeemBusy] = useState(false);
  const [activeTopupId, setActiveTopupId] = useState<string | null>(null);
  const [isDemoTopup, setIsDemoTopup] = useState(false);
  const [activeTopupStatus, setActiveTopupStatus] = useState<{
    topupOrderId: string;
    amountCents: number;
    baseCredits: number;
    bonusCredits: number;
    paymentStatus: string;
    creditStatus: string;
  } | null>(null);
  const [topupPollStopped, setTopupPollStopped] = useState(false);
  const [demoTopupBusy, setDemoTopupBusy] = useState(false);

  const refreshOverview = useCallback(async () => {
    const res = await fetch('/api/me/overview', { cache: 'no-store' });
    if (res.ok) {
      const next = (await res.json()) as MeOverviewPayload;
      setData(next);
    }
  }, []);

  useEffect(() => {
    if (!selectedChartId && data.charts.length > 0) {
      setSelectedChartId(data.charts[0].id);
    }
  }, [data.charts, selectedChartId]);

  useEffect(() => {
    setSelectedPendingChartIds(data.pendingAnonymous.charts.map((c) => c.id));
    setSelectedPendingReadingIds(data.pendingAnonymous.readings.map((r) => r.id));
  }, [data.pendingAnonymous]);

  useEffect(() => {
    if (!isAccountView || typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const tid = sp.get('topup_order_id')?.trim() || null;
    if (tid) {
      setActiveTopupId(tid);
      setIsDemoTopup(sp.get('demo_topup') === '1');
    }
  }, [isAccountView]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const authOk = sp.get('auth_ok');
    const authError = sp.get('auth_error');
    const welcomeCreditsRaw = sp.get('welcome_credits');
    if (!authOk && !authError && !welcomeCreditsRaw) return;

    if (authOk === 'google' && data.authenticated) {
      emitAuthChanged(true);
      const welcomeCredits = Number(welcomeCreditsRaw ?? 0);
      setNotice(
        Number.isFinite(welcomeCredits) && welcomeCredits > 0
          ? isZh
            ? `已通过 Google 登录！已赠送 ${formatCredits(welcomeCredits)} 新用户 Credits。`
            : `Signed in with Google! You received ${formatCredits(welcomeCredits)} welcome Credits.`
          : isZh
            ? '已通过 Google 登录。'
            : 'Signed in with Google.',
      );
      setError(null);
    } else if (authError) {
      setError(getGoogleAuthErrorMessage(authError, isZh));
      setNotice(null);
    }

    sp.delete('auth_ok');
    sp.delete('auth_error');
    sp.delete('welcome_credits');
    const nextSearch = sp.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
    window.history.replaceState(null, '', nextUrl);
  }, [data.authenticated, isZh]);

  const pollActiveTopup = useCallback(async () => {
    if (!activeTopupId || !data.authenticated) return;
    try {
      const res = await fetch(`/api/topups/${encodeURIComponent(activeTopupId)}/status`, {
        cache: 'no-store',
      });
      if (res.status === 403 || res.status === 404) {
        setTopupPollStopped(true);
        return;
      }
      if (!res.ok) return;
      const json = (await res.json()) as {
        topupOrderId: string;
        amountCents: number;
        baseCredits: number;
        bonusCredits: number;
        paymentStatus: string;
        creditStatus: string;
      };
      setActiveTopupStatus(json);
      const isTerminal =
        json.creditStatus === 'credited' ||
        json.creditStatus === 'partial_clawed_back' ||
        json.creditStatus === 'dispute_held' ||
        json.creditStatus === 'clawed_back' ||
        json.paymentStatus === 'fully_refunded' ||
        json.paymentStatus === 'disputed_open' ||
        json.paymentStatus === 'disputed_lost';
      if (isTerminal) {
        setTopupPollStopped(true);
        await refreshOverview();
      }
    } catch {
      // ignore transient network error
    }
  }, [activeTopupId, data.authenticated, refreshOverview]);

  useEffect(() => {
    if (!isAccountView || !activeTopupId || !data.authenticated || topupPollStopped) return;
    if (
      activeTopupStatus?.creditStatus === 'credited' ||
      activeTopupStatus?.creditStatus === 'partial_clawed_back' ||
      activeTopupStatus?.creditStatus === 'dispute_held' ||
      activeTopupStatus?.creditStatus === 'clawed_back' ||
      activeTopupStatus?.paymentStatus === 'fully_refunded' ||
      activeTopupStatus?.paymentStatus === 'disputed_open' ||
      activeTopupStatus?.paymentStatus === 'disputed_lost'
    ) {
      return;
    }
    pollActiveTopup();
    const timer = setInterval(pollActiveTopup, 2500);
    return () => clearInterval(timer);
  }, [
    isAccountView,
    activeTopupId,
    activeTopupStatus?.creditStatus,
    activeTopupStatus?.paymentStatus,
    data.authenticated,
    pollActiveTopup,
    topupPollStopped,
  ]);

  async function handleStartTopup(packCode: string) {
    setError(null);
    setNotice(null);
    setTopupBusyPack(packCode);
    try {
      const res = await fetch('/api/credits/topup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packCode, locale }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error ?? (isZh ? '创建充值订单失败。' : 'Failed to start top-up checkout.'));
        return;
      }
      window.location.href = json.checkoutUrl;
    } catch {
      setError(isZh ? '网络异常，请稍后重试。' : 'Network error starting top-up.');
    } finally {
      setTopupBusyPack(null);
    }
  }

  async function handleSimulateDemoTopup() {
    if (!activeTopupId || !activeTopupStatus) return;
    setError(null);
    setDemoTopupBusy(true);
    try {
      const res = await fetch('/api/webhooks/demo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: `evt_demo_topup_${activeTopupId}`,
          eventType: 'checkout.session.completed',
          topupOrderIdHint: activeTopupId,
          paymentStatus: 'paid',
          amountTotalCents: activeTopupStatus.amountCents,
          currency: 'usd',
        }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setError(json.error ?? (isZh ? '模拟充值回调失败。' : 'Demo top-up webhook failed.'));
        return;
      }
      await pollActiveTopup();
      await refreshOverview();
      setNotice(isZh ? '模拟充值已到账！' : 'Demo top-up credited successfully.');
    } finally {
      setDemoTopupBusy(false);
    }
  }

  async function handleRedeemCode(e: React.FormEvent) {
    e.preventDefault();
    const code = redeemCodeInput.trim();
    if (!code) return;
    setError(null);
    setNotice(null);
    setRedeemBusy(true);
    try {
      const res = await fetch('/api/credits/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, locale }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error ?? (isZh ? '兑换失败。' : 'Redemption failed.'));
        return;
      }
      setRedeemCodeInput('');
      await refreshOverview();
      setNotice(
        isZh
          ? `兑换成功！已到账 ${formatCredits(json.creditsGranted)} Credits。`
          : `Redeemed ${formatCredits(json.creditsGranted)} Credits!`,
      );
    } catch {
      setError(isZh ? '网络异常，请稍后重试。' : 'Network error redeeming code.');
    } finally {
      setRedeemBusy(false);
    }
  }

  function togglePendingChart(chartId: string) {
    setSelectedPendingChartIds((prev) =>
      prev.includes(chartId) ? prev.filter((id) => id !== chartId) : [...prev, chartId],
    );
  }

  function togglePendingReading(readingId: string) {
    setSelectedPendingReadingIds((prev) =>
      prev.includes(readingId) ? prev.filter((id) => id !== readingId) : [...prev, readingId],
    );
  }

  async function handleRequestOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setAuthBusy(true);
    try {
      const res = await fetch('/api/auth/otp/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, locale }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? (isZh ? '发送验证码失败。' : 'Failed to send code.'));
        return;
      }
      setOtpSent(true);
      setNotice(
        isZh
          ? '6 位验证码已发送至你的邮箱（本地开发可在 Dev Sandbox 拦截箱查看）。'
          : 'A 6-digit verification code has been sent to your email.',
      );
    } catch {
      setError(isZh ? '网络异常，请稍后重试。' : 'Network error. Please try again.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setAuthBusy(true);
    try {
      const res = await fetch('/api/auth/otp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code: otpCode, locale }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? (isZh ? '验证码无效或已过期。' : 'Invalid or expired code.'));
        return;
      }
      setOtpSent(false);
      setOtpCode('');
      emitAuthChanged(true);
      await refreshOverview();
      router.refresh();
      const welcomeCredits = json.signupBonus?.granted ? Number(json.signupBonus.credits ?? 0) : 0;
      setNotice(
        welcomeCredits > 0
          ? isZh
            ? `登录成功！已赠送 ${formatCredits(welcomeCredits)} 新用户 Credits。`
            : `Signed in! You received ${formatCredits(welcomeCredits)} welcome Credits.`
          : isZh
            ? '登录成功。'
            : 'Signed in successfully.',
      );
    } catch {
      setError(isZh ? '网络异常，请稍后重试。' : 'Network error. Please try again.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogout() {
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/auth/logout', { method: 'POST' });
      if (!res.ok) {
        setError(isZh ? '退出登录失败，请稍后重试。' : 'Sign out failed. Please try again.');
        return;
      }
      setActiveTopupId(null);
      setActiveTopupStatus(null);
      setTopupPollStopped(true);
      emitAuthChanged(false);
      await refreshOverview();
      router.refresh();
      setNotice(isZh ? '已退出登录并清理本设备访问凭证。' : 'Signed out and cleared browser tokens.');
    } catch {
      setError(isZh ? '网络异常，退出登录失败。' : 'Network error while signing out.');
    }
  }

  async function handleClaimAction(action: 'claim' | 'clear') {
    setError(null);
    setNotice(null);
    setClaimBusy(true);
    try {
      const payload =
        action === 'claim'
          ? {
              action,
              chartIds: selectedPendingChartIds,
              readingIds: selectedPendingReadingIds,
            }
          : { action };
      const res = await fetch('/api/auth/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error ?? (isZh ? '操作失败，请稍后重试。' : 'Action failed. Please try again.'));
        return;
      }
      await refreshOverview();
      setNotice(
        action === 'claim'
          ? isZh
            ? '已将所选匿名记录保存至你的账号。'
            : 'Saved selected device records to your account.'
          : isZh
            ? '已清除当前设备上的未保存匿名记录。'
            : 'Cleared unsaved anonymous records from this device.',
      );
    } catch {
      setError(isZh ? '网络异常，操作未完成。' : 'Network error while updating device records.');
    } finally {
      setClaimBusy(false);
    }
  }

  async function handleCreateProfile(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setProfileBusy(true);
    try {
      const res = await fetch('/api/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label,
          relationType,
          gender,
          isPrimary,
          latestChartId: selectedChartId || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? (isZh ? '创建档案失败。' : 'Failed to create profile.'));
        return;
      }
      setLabel('');
      setIsPrimary(false);
      await refreshOverview();
      setNotice(isZh ? '档案已保存。' : 'Profile saved.');
    } catch {
      setError(isZh ? '网络异常，保存档案失败。' : 'Network error while saving profile.');
    } finally {
      setProfileBusy(false);
    }
  }

  async function handleSetPrimary(profileId: string) {
    setError(null);
    try {
      const res = await fetch(`/api/profiles/${encodeURIComponent(profileId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isPrimary: true }),
      });
      if (res.ok) {
        await refreshOverview();
      } else {
        const json = await res.json().catch(() => ({}));
        setError(json.error ?? (isZh ? '设置主档案失败。' : 'Failed to update primary profile.'));
      }
    } catch {
      setError(isZh ? '网络异常，设置主档案失败。' : 'Network error while updating primary profile.');
    }
  }

  async function handleDeleteProfile(profileId: string) {
    setError(null);
    try {
      const res = await fetch(`/api/profiles/${encodeURIComponent(profileId)}`, {
        method: 'DELETE',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error ?? (isZh ? '删除档案失败。' : 'Failed to delete profile.'));
        return;
      }
      await refreshOverview();
    } catch {
      setError(isZh ? '网络异常，删除档案失败。' : 'Network error while deleting profile.');
    }
  }

  async function handleSelfRefund(orderId: string) {
    if (refundBusyOrderId) return;
    setError(null);
    setNotice(null);
    setRefundBusyOrderId(orderId);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'refund' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error ?? (isZh ? '退款处理失败。' : 'Refund request failed.'));
        return;
      }
      await refreshOverview();
      setNotice(
        json.mode === 'manual_requested'
          ? isZh
            ? '已提交退款申请，等待支付渠道处理确认。'
            : 'Refund request submitted for processing.'
          : isZh
            ? '退款已发起处理。'
            : 'Refund processed.',
      );
    } catch {
      setError(isZh ? '网络异常，退款请求失败。' : 'Network error while requesting refund.');
    } finally {
      setRefundBusyOrderId(null);
    }
  }

  async function handleDeleteAccount(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setDeleteBusy(true);
    try {
      const res = await fetch('/api/account/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: deleteConfirmText.trim() }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? (isZh ? '注销账号失败。' : 'Account deletion failed.'));
        return;
      }
      setDeleteConfirmText('');
      setActiveTopupId(null);
      setActiveTopupStatus(null);
      setTopupPollStopped(true);
      emitAuthChanged(false);
      await refreshOverview();
      router.refresh();
      setNotice(
        isZh
          ? '账号及全部个人资料已永久注销清除。'
          : 'Your account and personal records have been permanently deleted.',
      );
    } catch {
      setError(isZh ? '网络异常，注销操作失败。' : 'Network error during account deletion.');
    } finally {
      setDeleteBusy(false);
    }
  }

  const pendingTotal =
    data.pendingAnonymous.chartCount + data.pendingAnonymous.readingCount;

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-2">
          <div className="text-xs font-semibold uppercase tracking-[0.18em] text-[#111111]">
            {isAccountView
              ? isZh
                ? '账号与权益中心'
                : 'Account & Billing'
              : isZh
                ? '个人与亲友档案'
                : 'Profiles & Library'}
          </div>
          <h1 className="font-serif-editorial text-3xl font-bold text-[#0e0f12]">
            {isAccountView
              ? isZh
                ? '账号、钱包与订单管理'
                : 'Account, Credits & Orders'
              : isZh
                ? '命盘档案与历史记录'
                : 'Saved Profiles & History'}
          </h1>
          <p className="text-sm text-[#5c5c5c]">
            {isAccountView
              ? isZh
                ? '无需登录也可先免费排盘与起卦；邮箱登录后可管理 Credits 钱包、已购报告与账号安全。'
                : 'Explore charts and I Ching anonymously anytime; sign in with email to manage your Credits wallet, orders, and account settings.'
              : isZh
                ? '集中管理本人与亲友命盘档案，随时回看历次八字排盘与易经自省记录。'
                : 'Manage personal and family profiles, and revisit your saved BaZi charts and I Ching reflection sessions.'}
          </p>
        </div>
        <Link
          href={isAccountView ? '/profiles' : '/account'}
          className="shrink-0 inline-flex items-center gap-1.5 border border-[#1a1d21]/20 bg-white/75 px-3.5 py-2 text-xs font-mono uppercase tracking-[0.1em] text-[#1a1d21] hover:bg-[#1e2126] hover:text-white transition-colors"
        >
          {isAccountView
            ? isZh
              ? '前往档案 →'
              : 'Go to Profiles →'
            : isZh
              ? '前往账号 →'
              : 'Go to Account →'}
        </Link>
      </div>

      {error && (
        <div className="rounded-lg border border-[#111111]/40 bg-[#f5f5f3] px-4 py-3 text-sm text-[#8e2f1b]">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-[#111111]/30 bg-[#f2f2ef] px-4 py-3 text-sm text-[#0e0f12]">
          {notice}
        </div>
      )}

      {/* 01 Account & Sign-In */}
      {isAccountView && (
      <section className="rounded-none border border-[#1a1d21]/12 bg-white/85 backdrop-blur-[2px] p-6 space-y-4 shadow-[0_8px_28px_rgba(22,26,32,0.03)]">
        <div className="text-xs font-semibold uppercase tracking-wider text-[#aa572f]">
          01 · {isZh ? '账户与登录' : 'Account & Sign-In'}
        </div>

        {!data.authenticated || !data.user ? (
          <div className="space-y-4">
            <p className="text-sm text-[#4a4a4a]">
              {data.googleAuthEnabled
                ? isZh
                  ? '支持 Google 一键登录或邮箱验证码免密登录。若你此前用同一邮箱购买过报告，登录后将自动同步历史订单。'
                  : 'Sign in with Google or passwordlessly with an email code. Previous orders matching your verified email will sync automatically.'
                : isZh
                  ? '使用邮箱验证码免密登录。若你此前用同一邮箱购买过报告，登录后将自动同步历史订单。'
                  : 'Sign in passwordlessly with an email code. Previous orders matching your verified email will sync automatically.'}
            </p>
            {data.googleAuthEnabled && (
              <div className="space-y-4">
                <GoogleSignInButton returnTo="/account" locale={locale} />
                <div className="flex items-center gap-3 text-xs text-[#6b6b6b]">
                  <span className="h-px flex-1 bg-[#e5e5e3]" />
                  <span>{isZh ? '或使用邮箱验证码登录' : 'or continue with email code'}</span>
                  <span className="h-px flex-1 bg-[#e5e5e3]" />
                </div>
              </div>
            )}
            {!otpSent ? (
              <form onSubmit={handleRequestOtp} className="flex flex-col sm:flex-row gap-3">
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={isZh ? '输入你的邮箱地址' : 'you@example.com'}
                  className="flex-1 rounded-lg border border-[#d4d4d2] bg-white px-3.5 py-2 text-sm focus:outline-none focus:border-[#111111]"
                />
                <button
                  type="submit"
                  disabled={authBusy}
                  className="rounded-lg surface-ink-button text-[#ffffff] px-5 py-2 text-sm font-semibold disabled:opacity-50"
                >
                  {authBusy
                    ? isZh
                      ? '发送中...'
                      : 'Sending...'
                    : isZh
                      ? '发送验证码'
                      : 'Send Sign-In Code'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp} className="flex flex-col sm:flex-row gap-3">
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  placeholder={isZh ? '输入 6 位验证码' : 'Enter 6-digit code'}
                  className="flex-1 rounded-lg border border-[#d4d4d2] bg-white px-3.5 py-2 text-sm tracking-widest focus:outline-none focus:border-[#111111]"
                />
                <button
                  type="submit"
                  disabled={authBusy}
                  className="rounded-lg surface-ink-button text-[#ffffff] px-5 py-2 text-sm font-semibold disabled:opacity-50"
                >
                  {authBusy
                    ? isZh
                      ? '验证中...'
                      : 'Verifying...'
                    : isZh
                      ? '验证并登录'
                      : 'Verify & Sign In'}
                </button>
                <button
                  type="button"
                  onClick={() => setOtpSent(false)}
                  className="rounded-lg border border-[#d4d4d2] px-4 py-2 text-sm text-[#4a4a4a] hover:bg-[#f7f7f5]"
                >
                  {isZh ? '换个邮箱' : 'Change Email'}
                </button>
              </form>
            )}

            {pendingTotal > 0 && (
              <div className="rounded-lg border border-[#e5e5e3] bg-[#fafaf8] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-[#4a4a4a] space-y-1">
                  <div className="font-semibold text-[#0e0f12]">
                    {isZh
                      ? `本设备暂存 ${data.pendingAnonymous.chartCount} 份匿名排盘、${data.pendingAnonymous.readingCount} 条自省记录`
                      : `This device has ${data.pendingAnonymous.chartCount} anonymous chart(s) and ${data.pendingAnonymous.readingCount} session(s)`}
                  </div>
                  <div>
                    {isZh
                      ? '登录前你也可以随时清除当前设备上的未保存匿名记录。'
                      : 'You can clear unsaved anonymous records on this device at any time.'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={claimBusy}
                  onClick={() => handleClaimAction('clear')}
                  className="self-start sm:self-auto rounded-lg border border-[#d4d4d2] bg-white px-3 py-1.5 text-xs font-semibold text-[#5c5c5c] hover:bg-[#f7f7f5] disabled:opacity-50"
                >
                  {isZh ? '清除本设备匿名记录' : 'Clear Device Records'}
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                {data.user.displayName && data.user.displayName !== data.user.email && (
                  <div className="text-sm font-semibold text-[#0e0f12]">{data.user.displayName}</div>
                )}
                <div
                  className={
                    data.user.displayName && data.user.displayName !== data.user.email
                      ? 'text-xs font-mono text-[#4a4a4a]'
                      : 'text-sm font-semibold text-[#0e0f12]'
                  }
                >
                  {data.user.email}
                </div>
                <div className="text-xs text-[#5c5c5c]">
                  {isZh ? '已登录 · 支持跨设备访问名下排盘、起卦与报告' : 'Signed in · Cross-device access active'}
                </div>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="self-start rounded-lg border border-[#d4d4d2] px-4 py-1.5 text-xs font-semibold text-[#222222] hover:bg-[#f7f7f5]"
              >
                {isZh ? '退出登录' : 'Sign Out'}
              </button>
            </div>

            {pendingTotal > 0 && (
              <div className="rounded-lg border border-[#111111] bg-[#f7f7f5] p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-xs text-[#444444] space-y-1">
                    <div className="font-semibold">
                      {isZh
                        ? `检测到本设备有 ${data.pendingAnonymous.chartCount} 份未保存排盘、${data.pendingAnonymous.readingCount} 条自省记录`
                        : `Found ${data.pendingAnonymous.chartCount} unsaved chart(s) and ${data.pendingAnonymous.readingCount} session(s) on this device`}
                    </div>
                    <div>
                      {isZh
                        ? '请勾选需要保存至当前账号的条目（仅展示脱敏标识与时间），或直接从本设备清除。'
                        : 'Select which records to save to your account (masked metadata only), or clear them from this device.'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={
                        claimBusy ||
                        selectedPendingChartIds.length + selectedPendingReadingIds.length === 0
                      }
                      onClick={() => handleClaimAction('claim')}
                      className="rounded-lg surface-ink-button text-[#ffffff] px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                    >
                      {isZh ? '保存所选至账号' : 'Save Selected'}
                    </button>
                    <button
                      type="button"
                      disabled={claimBusy}
                      onClick={() => handleClaimAction('clear')}
                      className="rounded-lg border border-[#d4d4d2] bg-white px-3 py-1.5 text-xs font-semibold text-[#5c5c5c] hover:bg-[#f7f7f5] disabled:opacity-50"
                    >
                      {isZh ? '清除设备记录' : 'Clear Device'}
                    </button>
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  {data.pendingAnonymous.charts.map((c) => (
                    <label
                      key={c.id}
                      className="flex items-center gap-2 rounded border border-[#dededc] bg-white/80 px-2.5 py-1.5 text-xs text-[#333333] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selectedPendingChartIds.includes(c.id)}
                        onChange={() => togglePendingChart(c.id)}
                        className="rounded border-[#d4d4d2]"
                      />
                      <span className="font-mono text-[11px]">
                        {isZh ? '排盘' : 'Chart'} #{c.id.slice(0, 8)}
                      </span>
                      <span className="text-[11px] text-[#555555]">
                        · {c.sellability} · {new Date(c.createdAt).toLocaleDateString()}
                      </span>
                    </label>
                  ))}
                  {data.pendingAnonymous.readings.map((r) => (
                    <label
                      key={r.id}
                      className="flex items-center gap-2 rounded border border-[#dededc] bg-white/80 px-2.5 py-1.5 text-xs text-[#333333] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selectedPendingReadingIds.includes(r.id)}
                        onChange={() => togglePendingReading(r.id)}
                        className="rounded border-[#d4d4d2]"
                      />
                      <span className="font-mono text-[11px]">
                        {isZh ? '易经' : 'Session'} #{r.id.slice(0, 8)}
                      </span>
                      <span className="text-[11px] text-[#555555]">
                        · {r.status} · {new Date(r.createdAt).toLocaleDateString()}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
      )}

      {/* Credits Wallet */}
      {isAccountView && data.authenticated && data.credits && (
        <section className="rounded-none border border-[#1a1d21]/12 bg-white/85 backdrop-blur-[2px] p-6 space-y-6 shadow-[0_8px_28px_rgba(22,26,32,0.03)]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-[#aa572f]">
                {isZh ? 'Credits 钱包与充值' : 'Credits Wallet & Top-Up'}
              </div>
              <p className="text-xs text-[#5c5c5c] mt-0.5">
                {isZh
                  ? '100 Credits = $1.00 USD。购买报告优先扣除赠金，再扣除实充本金。'
                  : '100 Credits = $1.00 USD. Bonus credits apply first before paid credits.'}
              </p>
            </div>
            <div className="text-right">
              <div className="text-2xl font-bold text-[#0e0f12] font-mono">
                {formatCredits(data.credits.availableCredits)}
              </div>
              <div className="text-[11px] text-[#5c5c5c]">
                {isZh ? '可用 Credits' : 'Available Credits'} ({formatCreditsUsd(data.credits.availableCredits)})
              </div>
            </div>
          </div>

          {data.credits.inDebt && (
            <div className="rounded-lg border border-[#c96a56] bg-[#fbeae6] px-4 py-3 text-xs text-[#8e2f1b]">
              {isZh
                ? '当前账户存在争议/拒付回扣欠额，消费已暂时冻结，请联系 support@ichingnames.com 处理。'
                : 'Your wallet has a pending chargeback balance adjustment. Spending is paused—please contact support@ichingnames.com.'}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="rounded-lg bg-[#f4f0e5] p-3.5">
              <div className="text-[#536962]">{isZh ? '实充本金（永不过期）' : 'Paid Credits (Never Expire)'}</div>
              <div className="text-lg font-bold font-mono text-[#103d36] mt-0.5">
                {formatCredits(data.credits.paidBalance)}
              </div>
            </div>
            <div className="rounded-lg bg-[#f4f0e5] p-3.5">
              <div className="text-[#536962]">{isZh ? '活动赠金' : 'Bonus Credits'}</div>
              <div className="text-lg font-bold font-mono text-[#a43d27] mt-0.5">
                {formatCredits(data.credits.bonusBalance)}
              </div>
            </div>
            <div className="rounded-lg bg-[#f4f0e5] p-3.5">
              <div className="text-[#536962]">{isZh ? '14 天内将过期赠金' : 'Expiring Within 14 Days'}</div>
              <div className="text-lg font-bold font-mono text-[#4e665f] mt-0.5">
                {formatCredits(data.credits.expiringSoonCredits)}
              </div>
            </div>
          </div>

          {activeTopupId && activeTopupStatus && (
            <div className="rounded-lg border border-[#156357] bg-[#e4ede5] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="space-y-0.5 text-[#103d36]">
                <div className="font-semibold">
                  {activeTopupStatus.creditStatus === 'credited'
                    ? isZh
                      ? `充值已到账：+${formatCredits(activeTopupStatus.baseCredits + activeTopupStatus.bonusCredits)} Credits`
                      : `Top-up credited: +${formatCredits(activeTopupStatus.baseCredits + activeTopupStatus.bonusCredits)} Credits`
                    : activeTopupStatus.creditStatus === 'partial_clawed_back'
                      ? isZh
                        ? `充值已部分退款，剩余额度已保留（${activeTopupStatus.paymentStatus}）`
                        : `Top-up partially refunded (${activeTopupStatus.paymentStatus})`
                      : activeTopupStatus.creditStatus === 'dispute_held' ||
                          activeTopupStatus.paymentStatus === 'disputed_open'
                        ? isZh
                          ? '该笔充值正在争议处理中，对应 Credits 已暂时冻结'
                          : 'This top-up is under dispute; associated Credits are temporarily held'
                        : activeTopupStatus.paymentStatus === 'fully_refunded' ||
                            activeTopupStatus.paymentStatus === 'disputed_lost' ||
                            activeTopupStatus.creditStatus === 'clawed_back'
                          ? isZh
                            ? `该笔充值已退款或已回扣（${activeTopupStatus.paymentStatus}）`
                            : `Top-up refunded or reversed (${activeTopupStatus.paymentStatus})`
                          : isZh
                            ? `充值确认中（${activeTopupStatus.paymentStatus}）`
                            : `Confirming top-up (${activeTopupStatus.paymentStatus})`}
                </div>
                <div className="font-mono text-[11px] text-[#294941]">{activeTopupId}</div>
              </div>
              {isDemoTopup && activeTopupStatus.paymentStatus === 'unpaid' && (
                <button
                  type="button"
                  disabled={demoTopupBusy}
                  onClick={handleSimulateDemoTopup}
                  className="rounded-lg bg-[#103d36] text-[#fffaf0] px-3.5 py-2 font-semibold hover:bg-[#17554b] disabled:opacity-50 cursor-pointer"
                >
                  {demoTopupBusy
                    ? isZh
                      ? '正在模拟...'
                      : 'Simulating...'
                    : isZh
                      ? `模拟充值成功 ($${(activeTopupStatus.amountCents / 100).toFixed(2)})`
                      : `Simulate Paid ($${(activeTopupStatus.amountCents / 100).toFixed(2)})`}
                </button>
              )}
            </div>
          )}

          {/* Top-up Packs */}
          <div className="space-y-3">
            <div className="text-xs font-semibold text-[#0e0f12]">
              {isZh ? '选择充值档位（固定档位享额外赠金）' : 'Top-Up Packs (Bonus Included)'}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {data.topupPacks.map((pack) => (
                <div
                  key={pack.code}
                  className={`rounded-lg border p-4 flex flex-col justify-between gap-3 ${
                    pack.recommended
                      ? 'border-[#a43d27] bg-[#fbf7f4]'
                      : 'border-[#e5e5e3] bg-[#fafaf8]'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold text-[#0e0f12]">
                        {isZh ? pack.labelZh : pack.labelEn}
                      </span>
                      {(isZh ? pack.bonusLabelZh : pack.bonusLabelEn) && (
                        <span className="rounded bg-[#a43d27] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                          {isZh ? pack.bonusLabelZh : pack.bonusLabelEn}
                        </span>
                      )}
                    </div>
                    <div className="text-xl font-bold font-mono text-[#103d36]">
                      {formatCredits(pack.totalCredits)}
                      <span className="text-[11px] font-normal text-[#5c5c5c] ml-1">cr</span>
                    </div>
                    <div className="text-[11px] text-[#5c5c5c]">
                      {pack.bonusCredits > 0
                        ? isZh
                          ? `本金 ${formatCredits(pack.baseCredits)} + 赠金 ${formatCredits(pack.bonusCredits)}`
                          : `${formatCredits(pack.baseCredits)} paid + ${formatCredits(pack.bonusCredits)} bonus`
                        : isZh
                          ? `本金 ${formatCredits(pack.baseCredits)}`
                          : `${formatCredits(pack.baseCredits)} paid credits`}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={topupBusyPack !== null}
                    onClick={() => handleStartTopup(pack.code)}
                    className="w-full rounded-lg surface-ink-button text-white px-3 py-2 text-xs font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    {topupBusyPack === pack.code
                      ? isZh
                        ? '跳转中...'
                        : 'Opening...'
                      : isZh
                        ? `充值 ${pack.priceLabel}`
                        : `Top Up ${pack.priceLabel}`}
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Redeem Code */}
          <div className="border-t border-[#e5e5e3] pt-4 space-y-2.5">
            <div className="text-xs font-semibold text-[#0e0f12]">
              {isZh ? '兑换码' : 'Redeem a Code'}
            </div>
            <form onSubmit={handleRedeemCode} className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={redeemCodeInput}
                onChange={(e) => setRedeemCodeInput(e.target.value)}
                placeholder={isZh ? '输入兑换码（例如 IC-XXXX-XXXX）' : 'Enter code (e.g. IC-XXXX-XXXX)'}
                className="flex-1 rounded-lg border border-[#d4d4d2] bg-white px-3.5 py-2 text-sm font-mono uppercase focus:outline-none focus:border-[#111111]"
              />
              <button
                type="submit"
                disabled={redeemBusy || !redeemCodeInput.trim()}
                className="rounded-lg border border-[#103d36] bg-[#103d36] text-white px-5 py-2 text-xs font-semibold hover:bg-[#17554b] disabled:opacity-50 cursor-pointer"
              >
                {redeemBusy ? (isZh ? '兑换中...' : 'Redeeming...') : isZh ? '立即兑换' : 'Redeem'}
              </button>
            </form>
          </div>

          {/* Recent Ledger */}
          {data.credits.recentLedger.length > 0 && (
            <div className="border-t border-[#e5e5e3] pt-4 space-y-2">
              <div className="text-xs font-semibold text-[#0e0f12]">
                {isZh ? '最近 Credits 流水' : 'Recent Credits Activity'}
              </div>
              <div className="divide-y divide-[#efefef] text-xs">
                {data.credits.recentLedger.slice(0, 8).map((entry) => (
                  <div key={entry.id} className="py-2 flex items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="font-medium text-[#0e0f12]">
                        {entry.refType === 'report_followup' && entry.entryType === 'purchase_spend'
                          ? isZh
                            ? '报告深度追问扣减'
                            : 'Report Follow-Up'
                          : entry.refType === 'report_followup' && entry.entryType === 'order_failure_refund'
                            ? isZh
                              ? '追问失败自动退回'
                              : 'Follow-Up Refund'
                            : (LEDGER_LABELS[entry.entryType]?.[isZh ? 'zh' : 'en'] ?? entry.entryType)}
                      </div>
                      <div className="text-[11px] text-[#777777]">
                        {new Date(entry.createdAt).toLocaleString()}
                      </div>
                    </div>
                    <div
                      className={`font-mono font-bold ${
                        entry.deltaTotal >= 0 ? 'text-[#156357]' : 'text-[#8e2f1b]'
                      }`}
                    >
                      {entry.deltaTotal >= 0 ? '+' : ''}
                      {formatCredits(entry.deltaTotal)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Profiles & Library (for /profiles view) */}
      {isProfilesView && !data.authenticated && (
        <section className="rounded-none border border-[#1a1d21]/12 bg-white/85 backdrop-blur-[2px] p-6 space-y-4 shadow-[0_8px_28px_rgba(22,26,32,0.03)]">
          <div className="text-xs font-semibold uppercase tracking-wider text-[#aa572f]">
            {isZh ? '需要登录' : 'Sign In Required'}
          </div>
          <p className="text-sm text-[#4a4a4a]">
            {data.googleAuthEnabled
              ? isZh
                ? '请先通过 Google 账号或邮箱验证码登录，即可跨设备创建与管理个人及亲友档案，并同步历次八字排盘与易经自省记录。'
                : 'Sign in with Google or an email code to create and manage personal or family profiles and sync your BaZi and I Ching history across devices.'
              : isZh
                ? '请先通过邮箱验证码登录账号，即可跨设备创建与管理个人及亲友档案，并同步历次八字排盘与易经自省记录。'
                : 'Sign in with your email code to create and manage personal or family profiles and sync your BaZi and I Ching history across devices.'}
          </p>
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            {data.googleAuthEnabled && (
              <GoogleSignInButton
                returnTo="/profiles"
                locale={locale}
                className="sm:w-auto"
              />
            )}
            <Link
              href="/account"
              className="inline-flex items-center justify-center rounded-lg surface-ink-button text-[#ffffff] px-4 py-2.5 text-xs font-semibold"
            >
              {isZh ? '前往账号页登录' : 'Sign In on Account Page'}
            </Link>
          </div>
        </section>
      )}

      {isProfilesView && data.authenticated && (
        <section className="rounded-none border border-[#1a1d21]/12 bg-white/85 backdrop-blur-[2px] p-6 space-y-6 shadow-[0_8px_28px_rgba(22,26,32,0.03)]">
          <div className="text-xs font-semibold uppercase tracking-wider text-[#aa572f]">
            {isZh ? '我的档案与历史记录' : 'My Profiles & Library'}
          </div>

          <div className="space-y-3">
            <h2 className="text-base font-bold text-[#0e0f12]">
              {isZh ? '个人与亲友档案' : 'Saved Profiles'}
            </h2>
            {data.profiles.length === 0 ? (
              <p className="text-sm text-[#5c5c5c]">
                {isZh
                  ? '还没有创建档案。你可以先排盘，或在下方新增本人/亲友档案。'
                  : 'No profiles yet. Create one below or start from a BaZi chart.'}
              </p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {data.profiles.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-lg border border-[#e5e5e3] bg-[#fafaf8] p-4 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-[#0e0f12]">{p.label}</span>
                        {p.isPrimary && (
                          <span className="rounded bg-[#ededeb] px-2 py-0.5 text-[11px] font-semibold text-[#111111]">
                            {isZh ? '本人主档案' : 'Primary'}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[#5c5c5c]">
                        {p.relationType}
                        {p.chartSummary
                          ? ` · ${isZh ? p.chartSummary.dayMasterStemZh : p.chartSummary.dayMasterStemEn} · ${p.chartSummary.pillarCount}${isZh ? '柱' : 'P'}`
                          : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 text-xs">
                      {p.latestChartId && (
                        <Link
                          href={`/chart/${encodeURIComponent(p.latestChartId)}`}
                          className="font-semibold text-[#111111] hover:underline"
                        >
                          {isZh ? '查看命盘 →' : 'View Chart →'}
                        </Link>
                      )}
                      {!p.isPrimary && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleSetPrimary(p.id)}
                            className="text-[#4a4a4a] hover:text-[#0e0f12] underline"
                          >
                            {isZh ? '设为主档案' : 'Set Primary'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteProfile(p.id)}
                            className="text-[#a43d27] hover:underline ml-auto"
                          >
                            {isZh ? '删除' : 'Delete'}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <form
              onSubmit={handleCreateProfile}
              className="rounded-lg border border-dashed border-[#d4d4d2] p-4 grid gap-3 sm:grid-cols-2"
            >
              <input
                type="text"
                required
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={isZh ? '档案昵称（如：本人 / 伴侣）' : 'Profile label (e.g. Me / Partner)'}
                className="rounded-lg border border-[#d4d4d2] bg-white px-3 py-2 text-sm"
              />
              <div className="flex gap-2">
                <select
                  value={relationType}
                  onChange={(e) => setRelationType(e.target.value as typeof relationType)}
                  className="flex-1 rounded-lg border border-[#d4d4d2] bg-white px-3 py-2 text-sm"
                >
                  <option value="self">{isZh ? '本人' : 'Self'}</option>
                  <option value="partner">{isZh ? '伴侣' : 'Partner'}</option>
                  <option value="family">{isZh ? '家人' : 'Family'}</option>
                  <option value="friend">{isZh ? '朋友' : 'Friend'}</option>
                </select>
                <select
                  value={gender}
                  onChange={(e) => setGender(e.target.value as typeof gender)}
                  className="flex-1 rounded-lg border border-[#d4d4d2] bg-white px-3 py-2 text-sm"
                >
                  <option value="unspecified">{isZh ? '性别不限' : 'Unspecified'}</option>
                  <option value="female">{isZh ? '女（阴）' : 'Female'}</option>
                  <option value="male">{isZh ? '男（阳）' : 'Male'}</option>
                </select>
              </div>
              {data.charts.length > 0 && (
                <select
                  value={selectedChartId}
                  onChange={(e) => setSelectedChartId(e.target.value)}
                  className="sm:col-span-2 rounded-lg border border-[#d4d4d2] bg-white px-3 py-2 text-xs"
                >
                  <option value="">{isZh ? '暂不绑定命盘' : 'Do not link a chart yet'}</option>
                  {data.charts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {`${isZh ? c.dayMasterStemZh : c.dayMasterStemEn} (${c.pillarCount}P) · ${c.id.slice(0, 8)}`}
                    </option>
                  ))}
                </select>
              )}
              <div className="sm:col-span-2 flex items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-xs text-[#4a4a4a]">
                  <input
                    type="checkbox"
                    checked={isPrimary}
                    onChange={(e) => setIsPrimary(e.target.checked)}
                  />
                  {isZh ? '设为本人主档案（主档案不可删除）' : 'Set as primary profile (protected from deletion)'}
                </label>
                <button
                  type="submit"
                  disabled={profileBusy}
                  className="rounded-lg surface-ink-button text-[#ffffff] px-4 py-1.5 text-xs font-semibold"
                >
                  {isZh ? '新增档案' : 'Add Profile'}
                </button>
              </div>
            </form>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 border-t border-[#eaeae8] pt-4">
            <div className="space-y-2">
              <h3 className="text-sm font-bold text-[#0e0f12]">
                {isZh ? '名下排盘记录' : 'My BaZi Charts'} ({data.charts.length})
              </h3>
              <ul className="space-y-1.5 text-xs">
                {data.charts.slice(0, 5).map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-2">
                    <span className="text-[#4a4a4a]">
                      {isZh ? `${c.dayMasterStemZh}日主 · ${c.pillarCount}柱` : `${c.dayMasterStemEn} · ${c.pillarCount}P`}
                    </span>
                    <Link href={`/chart/${encodeURIComponent(c.id)}`} className="text-[#111111] font-semibold hover:underline">
                      {isZh ? '打开 →' : 'Open →'}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
            <div className="space-y-2">
              <h3 className="text-sm font-bold text-[#0e0f12]">
                {isZh ? '易经自省记录' : 'I Ching Sessions'} ({data.readings.length})
              </h3>
              <ul className="space-y-1.5 text-xs">
                {data.readings.slice(0, 5).map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-2">
                    <span className="text-[#4a4a4a] truncate max-w-[220px]">
                      {r.questionText ?? r.id.slice(0, 8)}
                    </span>
                    <span className="text-[#6e6e6e]">{r.status}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      )}

      {/* 02 Orders & Refunds */}
      {isAccountView && data.authenticated && (
        <section className="rounded-none border border-[#1a1d21]/12 bg-white/85 backdrop-blur-[2px] p-6 space-y-4 shadow-[0_8px_28px_rgba(22,26,32,0.03)]">
          <div className="text-xs font-semibold uppercase tracking-wider text-[#aa572f]">
            02 · {isZh ? '订单与报告' : 'Orders & Reports'}
          </div>
          {data.orders.length === 0 ? (
            <p className="text-sm text-[#5c5c5c]">
              {isZh ? '暂无订单记录。' : 'No orders yet.'}
            </p>
          ) : (
            <div className="space-y-3">
              {data.orders.map((o) => {
                const productMeta = REPORT_PRODUCTS[o.productType];
                return (
                  <div
                    key={o.id}
                    className="rounded-lg border border-[#e5e5e3] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="font-bold text-sm text-[#0e0f12]">
                        {isZh ? productMeta.shortNameZh : productMeta.shortNameEn} ·{' '}
                        {o.settlementMode === 'credits' && (o.priceCredits ?? 0) > 0
                          ? `${formatCredits(o.priceCredits!)} Credits`
                          : `US$${(o.amountCents / 100).toFixed(2)}`}
                      </div>
                      <div className="text-[#5c5c5c]">
                        {o.settlementMode === 'credits'
                          ? `credits (${o.paidCreditsUsed ?? 0} paid + ${o.bonusCreditsUsed ?? 0} bonus)`
                          : (o.paymentProvider ?? o.orderSource)}{' '}
                        · {o.paymentStatus} · {o.entitlementStatus}
                        {o.jobStatus ? ` · job: ${o.jobStatus}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {o.canReadReport && (
                        <Link
                          href={`/report/${encodeURIComponent(o.id)}`}
                          className="rounded-lg surface-ink-button text-[#ffffff] px-3 py-1.5 font-semibold"
                        >
                          {isZh ? '阅读报告' : 'Read Report'}
                        </Link>
                      )}
                      {o.canSelfRefund && (
                        <button
                          type="button"
                          disabled={refundBusyOrderId === o.id}
                          onClick={() => handleSelfRefund(o.id)}
                          className="rounded-lg border border-[#111111] px-3 py-1.5 font-semibold text-[#8e2f1b] hover:bg-[#f5f5f3] disabled:opacity-50"
                        >
                          {refundBusyOrderId === o.id
                            ? isZh
                              ? '提交中...'
                              : 'Submitting...'
                            : isZh
                              ? '申请退款'
                              : 'Request Refund'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <p className="text-xs text-[#6b6b6b] pt-2 border-t border-[#eaeae8]">
            {isZh ? '找不到未登录时购买的报告？' : 'Missing a report purchased before signing in?'}{' '}
            <Link href="/recover" className="text-[#111111] underline underline-offset-2 hover:text-[#0e0f12]">
              {isZh ? '通过购买邮箱找回' : 'Recover via purchase email'}
            </Link>
          </p>
        </section>
      )}

      {/* 03 Preferences & Danger Zone */}
      {isAccountView && (
      <section className="rounded-none border border-[#1a1d21]/12 bg-white/85 backdrop-blur-[2px] p-6 space-y-5 shadow-[0_8px_28px_rgba(22,26,32,0.03)]">
        <div className="text-xs font-semibold uppercase tracking-wider text-[#aa572f]">
          03 · {isZh ? '偏好与账号注销' : 'Preferences & Danger Zone'}
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="text-sm text-[#222222]">
            {isZh ? '界面语言偏好' : 'Interface Language'}
          </div>
          <LanguageToggle />
        </div>

        {data.authenticated ? (
          <details className="rounded-lg border border-[#111111]/30 bg-[#f9f9f7] p-4">
            <summary className="cursor-pointer text-sm font-semibold text-[#8e2f1b]">
              {isZh ? '注销账号与永久删除个人资料' : 'Delete Account & Purge Personal Data'}
            </summary>
            <form onSubmit={handleDeleteAccount} className="mt-4 space-y-3">
              <p className="text-xs text-[#6e3424]">
                {isZh
                  ? '此操作不可逆：将立即注销全部登录会话、删除个人与亲友档案、清除出生输入与易经提问内容，并吊销已购报告访问权限（保留脱敏支付审计记录）。无订单账号也可正常注销。请输入 DELETE 确认：'
                  : 'Irreversible: revokes all sessions, removes profiles, purges birth inputs and I Ching questions, and revokes report links (anonymized billing audit records retained). Zero-order accounts are supported. Type DELETE to confirm:'}
              </p>
              <div className="flex flex-col sm:flex-row gap-3">
                <input
                  type="text"
                  required
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder="DELETE"
                  className="flex-1 rounded-lg border border-[#d8b1a3] bg-white px-3 py-1.5 text-sm"
                />
                <button
                  type="submit"
                  disabled={deleteBusy || deleteConfirmText.trim() !== 'DELETE'}
                  className="rounded-lg bg-[#8e2f1b] text-white px-4 py-1.5 text-xs font-semibold hover:bg-[#702313] disabled:opacity-50"
                >
                  {deleteBusy
                    ? isZh
                      ? '注销中...'
                      : 'Deleting...'
                    : isZh
                      ? '确认永久注销'
                      : 'Confirm Delete Account'}
                </button>
              </div>
            </form>
          </details>
        ) : (
          <div className="text-xs text-[#5c5c5c]">
            {isZh ? '未登录用户可通过 ' : 'Anonymous checkout users can purge order data via '}
            <Link href="/privacy/delete" className="underline text-[#111111]">
              {isZh ? '隐私数据删除页' : 'Privacy Data Deletion'}
            </Link>
            {isZh ? ' 提交邮箱删除请求。' : '.'}
          </div>
        )}
      </section>
      )}
    </div>
  );
}
