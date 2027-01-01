'use client';

import type { BaziChartResult } from '@iching/core';
import { AlertTriangle, Check, ChevronDown, Download, Lock } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { StoredFreeProfile } from '@/lib/store';
import { formatZodiac, STEM_ELEMENT_ZH } from '@/lib/i18n';
import { MIN_DIRECT_PAYMENT_CENTS } from '@/lib/credits/packs';
import { FOCUS_TOPICS, type FocusTopicId } from '@/lib/focus-context';
import { REPORT_PRODUCTS, type ReportProductType } from '@/lib/products';
import { BaziPillarGrid, FiveElementsBars } from './BaziChartMatrix';
import { GoogleSignInButton } from './GoogleSignInButton';
import { emitAuthChanged } from './HeaderNav';
import { useLocale } from './LocaleProvider';
import { getGoogleAuthErrorMessage } from '@/lib/auth/google-messages';

export function ChartResultView({
  chartId,
  chart,
  freeProfile,
  accountEmail = null,
  initialAvailableCredits = null,
  initialCreditsInDebt = false,
  googleAuthEnabled = false,
}: {
  chartId: string;
  chart: BaziChartResult;
  freeProfile: StoredFreeProfile | null;
  accountEmail?: string | null;
  initialAvailableCredits?: number | null;
  initialCreditsInDebt?: boolean;
  googleAuthEnabled?: boolean;
}) {
  const router = useRouter();
  const { locale, dict } = useLocale();
  const [showAppendix, setShowAppendix] = useState(false);
  const [retryingWindow, setRetryingWindow] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<ReportProductType>('natal_blueprint');
  const [signedInEmail, setSignedInEmail] = useState<string | null>(accountEmail);
  const [availableCredits, setAvailableCredits] = useState<number | null>(initialAvailableCredits);
  const [creditsInDebt, setCreditsInDebt] = useState<boolean>(initialCreditsInDebt);
  const [checkoutEmail, setCheckoutEmail] = useState('');
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [threePillarConfirmed, setThreePillarConfirmed] = useState(chart.pillarCount === 4);
  const [selectedFocusTopics, setSelectedFocusTopics] = useState<FocusTopicId[]>([]);
  const [focusNote, setFocusNote] = useState('');
  const [showFocusPanel, setShowFocusPanel] = useState(false);
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [modalStep, setModalStep] = useState<'choose' | 'otp'>('choose');
  const [otpCode, setOtpCode] = useState('');
  const [modalBusy, setModalBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalNotice, setModalNotice] = useState<string | null>(null);
  const [googleAuthNotice, setGoogleAuthNotice] = useState<string | null>(null);

  useEffect(() => {
    setSignedInEmail(accountEmail ?? null);
  }, [accountEmail]);

  useEffect(() => {
    setAvailableCredits(initialAvailableCredits);
    setCreditsInDebt(initialCreditsInDebt);
  }, [initialAvailableCredits, initialCreditsInDebt]);

  useEffect(() => {
    if (!signedInEmail) return;
    const refreshBalance = () => {
      fetch('/api/credits/me', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          if (json?.balance) {
            setAvailableCredits(json.balance.availableCredits);
            setCreditsInDebt(Boolean(json.balance.inDebt));
          }
        })
        .catch(() => {});
    };
    window.addEventListener('focus', refreshBalance);
    return () => window.removeEventListener('focus', refreshBalance);
  }, [signedInEmail]);

  function toggleFocusTopic(id: FocusTopicId) {
    setSelectedFocusTopics((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id);
      if (prev.length >= 2) return [prev[1], id];
      return [...prev, id];
    });
  }

  async function startCheckout(emailToUse?: string) {
    setCheckoutError(null);
    setCheckoutLoading(true);
    try {
      const trimmedNote = focusNote.trim().slice(0, 120);
      const focusContext =
        selectedFocusTopics.length > 0 || trimmedNote.length > 0
          ? {
              topics: selectedFocusTopics,
              ...(trimmedNote ? { note: trimmedNote } : {}),
            }
          : undefined;
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chartId,
          ...(emailToUse ? { email: emailToUse } : {}),
          locale,
          productType: selectedProduct,
          threePillarAcknowledged: threePillarConfirmed,
          ...(focusContext ? { focusContext } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCheckoutError(data.error ?? dict.chart.checkoutErrFailed);
        return;
      }
      window.location.href = data.checkoutUrl;
    } catch {
      setCheckoutError(dict.chart.checkoutErrNetwork);
    } finally {
      setCheckoutLoading(false);
    }
  }

  async function requestCheckoutOtp() {
    const email = checkoutEmail.trim();
    setModalError(null);
    setModalNotice(null);
    setModalBusy(true);
    try {
      const res = await fetch('/api/auth/otp/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, locale }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setModalError(data.error ?? (locale === 'zh' ? '验证码发送失败，请稍后重试。' : 'Failed to send verification code.'));
        return;
      }
      setModalStep('otp');
      setModalNotice(
        locale === 'zh'
          ? `验证码已发送至 ${email}，请查收邮箱。`
          : `Verification code sent to ${email}.`,
      );
    } catch {
      setModalError(dict.chart.checkoutErrNetwork);
    } finally {
      setModalBusy(false);
    }
  }

  async function verifyCheckoutOtpAndContinue() {
    const email = checkoutEmail.trim();
    const code = otpCode.trim();
    if (!code) {
      setModalError(locale === 'zh' ? '请输入邮箱验证码。' : 'Please enter the verification code.');
      return;
    }
    setModalError(null);
    setModalBusy(true);
    try {
      const res = await fetch('/api/auth/otp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code, locale }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setModalError(data.error ?? (locale === 'zh' ? '验证码无效或已过期。' : 'Invalid or expired verification code.'));
        return;
      }
      await fetch('/api/auth/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'claim', chartIds: [chartId], readingIds: [] }),
      }).catch(() => {});

      const verifiedEmail = data.user?.email ?? email;
      emitAuthChanged(true);
      setSignedInEmail(verifiedEmail);
      setShowCheckoutModal(false);
      router.refresh();
      await startCheckout();
    } catch {
      setModalError(dict.chart.checkoutErrNetwork);
    } finally {
      setModalBusy(false);
    }
  }

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('product') === 'timing_almanac') {
        setSelectedProduct('timing_almanac');
      }
    }
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const authOk = sp.get('auth_ok');
      const authError = sp.get('auth_error');
      const welcomeCreditsRaw = sp.get('welcome_credits');
      if (authOk || authError || welcomeCreditsRaw) {
        if (authOk === 'google' && accountEmail) {
          emitAuthChanged(true);
          const welcomeCredits = Number(welcomeCreditsRaw ?? 0);
          setGoogleAuthNotice(
            Number.isFinite(welcomeCredits) && welcomeCredits > 0
              ? locale === 'zh'
                ? `已通过 Google 登录并关联此命盘，已赠送 ${welcomeCredits.toLocaleString()} 新用户 Credits。`
                : `Signed in with Google and saved this chart. You received ${welcomeCredits.toLocaleString()} welcome Credits.`
              : locale === 'zh'
                ? '已通过 Google 登录并关联此命盘。'
                : 'Signed in with Google and saved this chart.',
          );
          setCheckoutError(null);
        } else if (authError) {
          setCheckoutError(getGoogleAuthErrorMessage(authError, locale === 'zh'));
          setGoogleAuthNotice(null);
        }
        sp.delete('auth_ok');
        sp.delete('auth_error');
        sp.delete('welcome_credits');
        const nextSearch = sp.toString();
        const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
        window.history.replaceState(null, '', nextUrl);
      }
    }
  }, [accountEmail, locale]);

  useEffect(() => {
    if (chart.sellability !== 'PREVIEW_ONLY_BLOCKED') {
      fetch('/api/analytics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventName: 'bazi_sample_viewed',
          chartId,
          properties: { sellability: chart.sellability, locale },
        }),
      }).catch(() => {});
    }
  }, [chartId, chart.sellability, locale]);

  async function retryWithWindow(preset: 'daytime' | 'morning' | 'afternoon', startHour: number, endHour: number) {
    if (!chart.basis.ianaTimeZone) return;
    setRetryingWindow(true);
    try {
      const d = new Date(chart.basis.windowUtc?.[0] ?? Date.now());
      const next = new Date(d.getTime() + 12 * 3_600_000);
      const y = next.getUTCFullYear();
      const m = next.getUTCMonth() + 1;
      const day = next.getUTCDate();
      const res = await fetch('/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          birthInput: {
            date: { year: y, month: m, day },
            time: { kind: 'range', preset, startHour, endHour },
            location: {
              displayName: chart.basis.ianaTimeZone,
              countryCode: 'US',
              ianaTimeZone: chart.basis.ianaTimeZone,
              ...(chart.basis.longitude !== undefined ? { longitude: chart.basis.longitude } : {}),
              precision: chart.basis.longitude !== undefined ? 'city_center' : 'region_or_tz_only',
            },
          },
          locale,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        router.push(`/chart/${data.chartId}`);
      }
    } finally {
      setRetryingWindow(false);
    }
  }

  // === Blocked state UI ===
  if (chart.sellability === 'PREVIEW_ONLY_BLOCKED') {
    const cs = chart.candidateSummary;
    return (
      <div className="max-w-3xl mx-auto px-5 py-10 space-y-6">
        <div className="bg-[#f7f7f5] border-l-4 border-[#111111] rounded-none p-6 space-y-3">
          <div className="flex items-center gap-2 text-[#8e2f1b] font-semibold">
            <AlertTriangle className="w-5 h-5" />
            {dict.chart.sellableBlocked}
          </div>
          <p className="text-sm text-[#333333]">
            {cs?.blockedReason ?? dict.chart.blockedPurchaseDesc}
          </p>
          {cs && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 text-xs">
              <div className="bg-white/80 rounded-lg p-3 border border-[#dededc]">
                <div className="text-[#555555] font-semibold">{dict.chart.yearStemBranch}</div>
                <div className="text-base font-bold text-[#0e0f12] mt-1">{cs.candidateYears.join(' / ')}</div>
              </div>
              <div className="bg-white/80 rounded-lg p-3 border border-[#dededc]">
                <div className="text-[#555555] font-semibold">{dict.chart.monthStemBranch}</div>
                <div className="text-base font-bold text-[#0e0f12] mt-1">{cs.candidateMonths.join(' / ')}</div>
              </div>
              <div className="bg-white/80 rounded-lg p-3 border border-[#dededc]">
                <div className="text-[#555555] font-semibold">{dict.chart.candidateDayMasters}</div>
                <div className="text-base font-bold text-[#a43d27] mt-1">{cs.candidateDays.join(' / ')}</div>
              </div>
            </div>
          )}
        </div>

        <div className="bg-[#ffffff] border border-[#e5e5e3] rounded-none p-6 space-y-4">
          <h2 className="text-xl font-bold text-[#0e0f12]">
            {locale === 'zh' ? '能否缩小大致出生时段？' : 'Can You Narrow Down the Birth Time?'}
          </h2>
          <p className="text-sm text-[#525252]">
            {locale === 'zh'
              ? '无需盲目猜正午 12:00。只要大致知道白天、上午或下午，即可点击下方快速重算：'
              : 'Rather than guessing noon, pick a rough daytime window if known—or return to refine your exact birth place and clock time:'}
          </p>
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              disabled={retryingWindow}
              onClick={() => retryWithWindow('daytime', 6, 21)}
              className="rounded-lg surface-ink-button text-[#ffffff] px-4 py-2 text-sm font-semibold cursor-pointer"
            >
              {locale === 'zh' ? '尝试白天 (06:00–21:00)' : 'Try Daytime (06:00–21:00)'}
            </button>
            <button
              type="button"
              disabled={retryingWindow}
              onClick={() => retryWithWindow('morning', 6, 12)}
              className="rounded-lg border border-[#111111] text-[#111111] px-4 py-2 text-sm font-semibold hover:bg-[#f2f2ef] cursor-pointer"
            >
              {dict.form.rangeOptions.morning}
            </button>
            <button
              type="button"
              disabled={retryingWindow}
              onClick={() => retryWithWindow('afternoon', 12, 18)}
              className="rounded-lg border border-[#111111] text-[#111111] px-4 py-2 text-sm font-semibold hover:bg-[#f2f2ef] cursor-pointer"
            >
              {dict.form.rangeOptions.afternoon}
            </button>
            <Link
              href="/"
              className="rounded-lg border border-[#d4d4d2] text-[#525252] px-4 py-2 text-sm font-medium hover:bg-[#f2f2ef]"
            >
              {dict.chart.backHome}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const isThreePillar = chart.sellability === 'THREE_PILLAR_REPORT_ELIGIBLE';

  return (
    <div className="max-w-4xl mx-auto px-5 py-10 space-y-8">
      {/* Header & Zodiac clarification */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs uppercase tracking-[0.16em] font-semibold text-[#111111]">
            {isThreePillar ? dict.chart.sellableThreePillar : dict.chart.sellableReady}
          </span>
          <Link href="/" className="text-xs text-[#525252] underline underline-offset-4 hover:text-[#0e0f12]">
            {dict.chart.backHome}
          </Link>
        </div>
        <h1 className="text-3xl font-bold text-[#0e0f12]">{freeProfile?.profileContent.headline}</h1>
        <p className="text-sm text-[#555555]">
          {locale === 'zh' ? '春节农历生肖' : 'Lunar New Year Zodiac'}:{' '}
          <b>{formatZodiac(chart.zodiac.lunarNewYearZodiac, locale)}</b> ·{' '}
          {locale === 'zh' ? '立春太阳年支' : 'Solar LiChun Year Branch'}:{' '}
          <b>{formatZodiac(chart.zodiac.liChunYearBranchAnimal, locale)}</b>
          {!chart.zodiac.matches && (
            <span className="ml-2 inline-block rounded bg-[#f7f7f5] px-2 py-0.5 text-xs text-[#8e2f1b]">
              {dict.chart.zodiacDiff}
            </span>
          )}
        </p>
      </div>

      {/* Three-Pillar Notice */}
      {isThreePillar && (
        <div className="bg-[#f7f7f5] border-l-4 border-[#111111] rounded-none p-4 text-sm text-[#333333]">
          <b>
            {dict.chart.threePillarNoticeTitle} ({chart.visibleCharacters}{' '}
            {locale === 'zh' ? '个明面字' : 'visible chars'}):
          </b>{' '}
          {chart.basis.nearBoundaryWarning ?? dict.chart.threePillarNoticeDesc}
        </div>
      )}

      {/* Pillar Cards */}
      <BaziPillarGrid chart={chart} locale={locale} dict={dict} showExtendedDetails />

      {/* True Solar vs Civil Clock Shift Notice */}
      {chart.pillarCount === 4 && chart.basis.civilClockComparison && (
        <div className="bg-[#f7f7f5] border-l-4 border-[#111111] rounded-none p-4 text-xs sm:text-sm text-[#262626] space-y-1">
          <div className="font-semibold text-[#0e0f12]">
            {locale === 'zh'
              ? '真太阳时跨边界提示（为何与未校对经度的传统排盘不同）'
              : 'True Solar Time Shift Notice (vs. Unadjusted Clock-Time Calculators)'}
          </div>
          {locale === 'zh' ? (
            <p>
              当地钟表时间为 <code>{chart.basis.civilDateTime}</code>（若直接按钟表时间排盘：
              {chart.basis.civilClockComparison.dayPillarDiffers
                ? `日柱 ${chart.basis.civilClockComparison.civilDayPillar}、`
                : ''}
              时柱 <b>{chart.basis.civilClockComparison.civilHourPillar}</b>）。按出生地经度（
              {chart.basis.longitude?.toFixed(2)}°）与均时差合计修正{' '}
              <b>
                {chart.basis.civilClockComparison.totalOffsetMinutes > 0 ? '+' : ''}
                {chart.basis.civilClockComparison.totalOffsetMinutes} 分钟
              </b>
              后，实际真太阳时为 <code>{chart.basis.trueSolarDateTime}</code>，因此准确
              {chart.basis.civilClockComparison.dayPillarDiffers
                ? `日柱为 ${chart.basis.civilClockComparison.trueSolarDayPillar}、`
                : ''}
              时柱为 <b>{chart.basis.civilClockComparison.trueSolarHourPillar}</b>。
            </p>
          ) : (
            <p>
              Your local civil clock time is <code>{chart.basis.civilDateTime}</code> (unadjusted clock-time tools
              show{' '}
              {chart.basis.civilClockComparison.dayPillarDiffers
                ? `Day ${chart.basis.civilClockComparison.civilDayPillar}, `
                : ''}
              Hour <b>{chart.basis.civilClockComparison.civilHourPillar}</b>). Applying birthplace longitude (
              {chart.basis.longitude?.toFixed(2)}°) and the Equation of Time shifts solar time by{' '}
              <b>
                {chart.basis.civilClockComparison.totalOffsetMinutes > 0 ? '+' : ''}
                {chart.basis.civilClockComparison.totalOffsetMinutes} min
              </b>{' '}
              to <code>{chart.basis.trueSolarDateTime}</code>, placing your verified chart at{' '}
              {chart.basis.civilClockComparison.dayPillarDiffers
                ? `Day ${chart.basis.civilClockComparison.trueSolarDayPillar}, `
                : ''}
              Hour <b>{chart.basis.civilClockComparison.trueSolarHourPillar}</b>.
            </p>
          )}
        </div>
      )}

      {/* Visible Five Elements Bar */}
      {chart.visibleElementCounts && (
        <FiveElementsBars
          counts={chart.visibleElementCounts}
          visibleCharacters={chart.visibleCharacters}
          locale={locale}
          dict={dict}
        />
      )}

      {/* Free Profile & Share Card */}
      {freeProfile && (
        <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
          <div className="md:col-span-7 bg-[#ffffff] border border-[#e5e5e3] rounded-none p-6 space-y-4">
            <div className="text-xs uppercase tracking-wider font-semibold text-[#111111]">
              {dict.chart.freeProfileTitle}
            </div>
            <p className="text-sm leading-relaxed text-[#222222]">{freeProfile.profileContent.dayMasterSummary}</p>
            <div className="border-t border-[#eaeae8] pt-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-[#111111] mb-1">
                {locale === 'zh' ? '核心优势' : 'Core Strength'}
              </div>
              <p className="text-sm text-[#2c2c2c]">{freeProfile.profileContent.coreStrength}</p>
            </div>
            <div className="border-t border-[#eaeae8] pt-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-[#a43d27] mb-1">
                {locale === 'zh' ? '日常内在拉扯' : 'Everyday Tension'}
              </div>
              <p className="text-sm text-[#2c2c2c]">{freeProfile.profileContent.everydayTension}</p>
            </div>
          </div>

          <div className="md:col-span-5 flex flex-col justify-between surface-ink-dark text-[#ffffff] rounded-none p-6 space-y-4">
            <div className="space-y-3">
              <div className="text-[11px] uppercase tracking-[0.16em] text-[#ffffff] font-semibold">
                {dict.chart.shareCardPreviewTitle}
              </div>
              <div className="text-lg font-serif-editorial font-bold">
                {locale === 'zh'
                  ? `${chart.dayMaster?.stemZh}${STEM_ELEMENT_ZH[chart.dayMaster?.stemZh ?? ''] ?? ''}日主 · 生肖${formatZodiac(chart.zodiac.lunarNewYearZodiac, 'zh')}`
                  : `${chart.dayMaster?.stemEn} · ${chart.zodiac.lunarNewYearZodiac}`}
              </div>
              <p className="text-sm text-[#e5e5e5] italic">
                “{freeProfile.profileContent.shareCardQuote}”
              </p>
            </div>
            <div className="space-y-2 pt-2 border-t border-[#2a2c33]">
              <p className="text-[11px] text-[#a3a3a3]">
                {locale === 'zh' ? '绝不包含出生日期、时刻与出生地点。' : 'Zero birth date, time, or city included.'}
              </p>
              <a
                href={`/api/share-card/${chartId}?lang=${locale}`}
                download={`five-elements-card-${chartId.slice(0, 8)}-${locale}.svg`}
                onClick={() => {
                  fetch('/api/analytics', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ eventName: 'share_card_downloaded', chartId, properties: { locale } }),
                  }).catch(() => {});
                }}
                className="inline-flex items-center gap-2 rounded-lg bg-[#ffffff] text-[#0e0f12] px-4 py-2 text-xs font-bold hover:bg-[#e5e5e5]"
              >
                <Download className="w-3.5 h-3.5" />
                {dict.chart.downloadSvg}
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Personal Sample Excerpt + Paid Upgrade */}
      {freeProfile && (
        <div className="bg-[#ffffff] border border-[#111111]/30 rounded-none p-6 sm:p-7 space-y-5 shadow-sm">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <span className="text-xs uppercase tracking-wider font-semibold text-[#a43d27]">
              {locale === 'zh' ? '个性化试读样章' : 'Personalized Sample Excerpt'}
            </span>
            <span className="text-xs text-[#5c5c5c] rounded bg-[#f2f2ef] px-2.5 py-0.5">
              {dict.chart.snapshotBadge}
            </span>
          </div>

          <h3 className="text-xl font-bold text-[#0e0f12]">{freeProfile.sampleChapter.title}</h3>
          <p className="text-sm leading-relaxed text-[#222222] whitespace-pre-line">{freeProfile.sampleChapter.body}</p>
          <p className="text-xs text-[#5c5c5c] italic">{freeProfile.sampleChapter.hypotheticalScenarioNote}</p>

          {/* Dual-Product Switcher: 本命典 (1,900 Credits / $19.00) vs 岁时历 (1,200 Credits / $12.00) */}
          <div className="border-t border-[#e5e5e3] pt-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" role="tablist" aria-label={locale === 'zh' ? '选择报告版本' : 'Choose report edition'}>
              <button
                type="button"
                role="tab"
                aria-selected={selectedProduct === 'natal_blueprint'}
                onClick={() => setSelectedProduct('natal_blueprint')}
                className={`text-left rounded-none border p-4 transition cursor-pointer ${
                  selectedProduct === 'natal_blueprint'
                    ? 'border-[#0e0f12] bg-[#f2f2ef] ring-1 ring-[#0e0f12]'
                    : 'border-[#e5e5e3] bg-[#fafaf8] hover:border-[#999999]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#111111]">
                    {locale === 'zh' ? '本命典 · 静态全盘' : 'The Natal Blueprint'}
                  </span>
                  <span className="text-sm font-bold text-[#0e0f12]">{dict.chart.paidCardPrice}</span>
                </div>
                <div className="text-xs text-[#3a3a3a] mt-1">
                  {locale === 'zh'
                    ? '7 章深度档案：性格底色、天赋盲区、事业、财务与关系'
                    : '7-chapter lifelong dossier: core nature, strengths, career, money & relationships'}
                </div>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={selectedProduct === 'timing_almanac'}
                onClick={() => setSelectedProduct('timing_almanac')}
                className={`text-left rounded-none border p-4 transition cursor-pointer ${
                  selectedProduct === 'timing_almanac'
                    ? 'border-[#a43d27] bg-[#f7f7f5] ring-1 ring-[#a43d27]'
                    : 'border-[#e5e5e3] bg-[#fafaf8] hover:border-[#a3a3a3]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#a43d27]">
                    {locale === 'zh' ? '岁时历 · 流年与 12 月' : 'The Timing Almanac'}
                    <span className="rounded bg-[#a43d27] px-1.5 py-0.5 text-[10px] text-white">
                      {locale === 'zh' ? '新上线' : 'NEW'}
                    </span>
                  </span>
                  <span className="text-sm font-bold text-[#0e0f12]">{dict.chart.almanacCardPrice}</span>
                </div>
                <div className="text-xs text-[#333333] mt-1">
                  {locale === 'zh'
                    ? '本命精华 + 本年流年总纲 + 滚动 12 个节气流月重点与避坑注意事项'
                    : 'Distilled natal essence + annual cycle + 12 rolling solar-term month cards & precautions'}
                </div>
              </button>
            </div>

            {(() => {
              const isAlmanac = selectedProduct === 'timing_almanac';
              const activeTitle = isAlmanac ? dict.chart.almanacCardTitle : dict.chart.paidCardTitle;
              const activePrice = isAlmanac ? dict.chart.almanacCardPrice : dict.chart.paidCardPrice;
              const activeDesc = isAlmanac ? dict.chart.almanacCardDesc : dict.chart.paidCardDesc;
              const activeFeatures = isAlmanac ? dict.chart.almanacFeatures : dict.chart.dossierFeatures;
              const activeChapters = isAlmanac ? dict.chart.almanacChapterTitles : dict.chart.chapterTitles;
              const activeChapterDescs = isAlmanac
                ? dict.chart.almanacChapterDescriptions
                : dict.chart.chapterDescriptions;
              const activeBtnLabel = isAlmanac ? dict.chart.almanacCheckoutBtn : dict.chart.checkoutBtn;

              return (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
                  <div className="md:col-span-7 space-y-3.5">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-base font-bold text-[#0e0f12]">
                          {activeTitle} ({activePrice})
                        </span>
                        <span className="rounded bg-[#f2f2ef] px-2 py-0.5 text-[11px] font-semibold text-[#111111]">
                          {locale === 'zh' ? '支持导出 A4 PDF' : 'A4 PDF Printable'}
                        </span>
                      </div>
                      <p className="text-xs text-[#525252]">{activeDesc}</p>
                    </div>

                    <div className="rounded-lg bg-[#f7f7f5] border border-[#e8e8e6] p-3 space-y-1.5">
                      {activeFeatures.map((feat) => (
                        <div key={feat} className="flex items-start gap-2 text-xs text-[#222222]">
                          <Check className="w-3.5 h-3.5 text-[#111111] shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </div>
                      ))}
                    </div>

                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[#5c5c5c]">
                        {isAlmanac
                          ? locale === 'zh'
                            ? '五大章节与 12 月节气卡片：'
                            : 'Inside All 5 Chapters + 12 Month Cards:'
                          : dict.chart.paidCardChaptersTitle}
                      </div>
                      <ul className="space-y-2 text-xs">
                        {activeChapters.map((t, i) => (
                          <li
                            key={t}
                            className="rounded-lg border border-[#eaeae8] bg-[#fafaf8] px-3 py-2 space-y-0.5"
                          >
                            <div className="font-semibold text-[#0e0f12]">{t}</div>
                            {activeChapterDescs[i] && (
                              <div className="text-[11px] text-[#5c5c5c]">
                                {activeChapterDescs[i]}
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>

                    {isThreePillar && (
                      <label className="flex items-start gap-2 text-xs text-[#7d3616] pt-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={threePillarConfirmed}
                          onChange={(e) => setThreePillarConfirmed(e.target.checked)}
                          className="mt-0.5"
                        />
                        <span>{dict.chart.threePillarAckLabel}</span>
                      </label>
                    )}
                  </div>

                  <div className="md:col-span-5 md:sticky md:top-6 flex flex-col gap-2.5 rounded-none border border-[#e5e5e3] bg-[#fafaf8] p-4">
                    <div className="text-xs font-semibold text-[#0e0f12]">
                      {isAlmanac
                        ? locale === 'zh'
                          ? '当前选择：《岁时历》（1,200 Credits / $12.00）'
                          : 'Selected: The Timing Almanac (1,200 Credits / $12.00)'
                        : locale === 'zh'
                          ? '当前选择：《本命典》（1,900 Credits / $19.00）'
                          : 'Selected: The Natal Blueprint (1,900 Credits / $19.00)'}
                    </div>
                    {signedInEmail && availableCredits !== null && (() => {
                      const productPrice = REPORT_PRODUCTS[selectedProduct].priceCredits;
                      if (creditsInDebt) {
                        return (
                          <div className="rounded-lg border border-[#c96a56] bg-[#fbeae6] px-3 py-2 text-[11px] text-[#8e2f1b]">
                            {locale === 'zh'
                              ? '当前账户存在争议/拒付欠额，暂时无法下单，请联系 support@ichingnames.com。'
                              : 'Spending is paused due to an unresolved chargeback balance. Please contact support@ichingnames.com.'}
                          </div>
                        );
                      }
                      const usable = Math.max(0, availableCredits);
                      const shortfall = Math.max(0, productPrice - usable);
                      const payCents = shortfall > 0 ? Math.max(MIN_DIRECT_PAYMENT_CENTS, shortfall) : 0;
                      return (
                        <div className="rounded-lg border border-[#d6ded7] bg-[#f4f7f5] px-3 py-2 text-[11px] text-[#294941] space-y-0.5">
                          <div>
                            {locale === 'zh'
                              ? `当前可用余额：${usable.toLocaleString()} Credits`
                              : `Available balance: ${usable.toLocaleString()} Credits`}
                          </div>
                          <div className="font-semibold text-[#103d36]">
                            {shortfall === 0
                              ? locale === 'zh'
                                ? `将直接扣除 ${productPrice.toLocaleString()} Credits（免跳转立即解锁）`
                                : `Instant unlock using ${productPrice.toLocaleString()} Credits`
                              : usable > 0
                                ? locale === 'zh'
                                  ? `自动抵扣 ${usable.toLocaleString()} Credits，仅需补差 $${(payCents / 100).toFixed(2)}`
                                  : `Applies ${usable.toLocaleString()} Credits; pay $${(payCents / 100).toFixed(2)} balance`
                                : locale === 'zh'
                                  ? `本次支付 $${(payCents / 100).toFixed(2)}（自动入账并完成购买）`
                                  : `Pay $${(payCents / 100).toFixed(2)} (credited & applied automatically)`}
                          </div>
                        </div>
                      );
                    })()}
                    {/* P1-2: Optional 1-minute focus context selector */}
                    <div className="rounded-lg border border-[#dfe4df] bg-white px-3 py-2.5 space-y-2">
                      <button
                        type="button"
                        onClick={() => setShowFocusPanel((v) => !v)}
                        className="w-full flex items-center justify-between text-left text-[11px] font-semibold text-[#103d36] cursor-pointer"
                      >
                        <span>
                          {(() => {
                            const hasNote = focusNote.trim().length > 0;
                            const suffixZh =
                              selectedFocusTopics.length > 0
                                ? `（已选 ${selectedFocusTopics.length}${hasNote ? ' + 补充说明' : ''}）`
                                : hasNote
                                  ? '（已填补充说明）'
                                  : '';
                            const suffixEn =
                              selectedFocusTopics.length > 0
                                ? ` (${selectedFocusTopics.length} selected${hasNote ? ' + note' : ''})`
                                : hasNote
                                  ? ' (note added)'
                                  : '';
                            return locale === 'zh'
                              ? `可选：定制当下关注的 1–2 个议题${suffixZh}`
                              : `Optional: Tailor to 1–2 current priorities${suffixEn}`;
                          })()}
                        </span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 text-[#536962] transition ${showFocusPanel ? 'rotate-180' : ''}`}
                        />
                      </button>
                      {showFocusPanel && (
                        <div className="space-y-2 pt-1 border-t border-[#eef1ee]">
                          <div className="flex flex-wrap gap-1.5">
                            {FOCUS_TOPICS.map((topic) => {
                              const active = selectedFocusTopics.includes(topic.id);
                              return (
                                <button
                                  key={topic.id}
                                  type="button"
                                  onClick={() => toggleFocusTopic(topic.id)}
                                  className={`rounded-full px-2.5 py-1 text-[11px] border transition cursor-pointer ${
                                    active
                                      ? 'border-[#103d36] bg-[#103d36] text-white font-semibold'
                                      : 'border-[#d2dad4] bg-[#f7f9f7] text-[#294941] hover:border-[#103d36]'
                                  }`}
                                >
                                  {locale === 'zh' ? topic.labelZh : topic.labelEn}
                                </button>
                              );
                            })}
                          </div>
                          <input
                            type="text"
                            maxLength={120}
                            value={focusNote}
                            onChange={(e) => setFocusNote(e.target.value)}
                            placeholder={
                              locale === 'zh'
                                ? '可选一句话背景（最多 120 字，如“正在考虑是否转管理岗”）'
                                : 'Optional one-line context (max 120 chars, e.g. weighing a move to a lead role)'
                            }
                            className="w-full rounded-md border border-[#d4d8d4] bg-[#fafaf8] px-2.5 py-1.5 text-[11px] text-[#0e0f12] focus:outline-none focus:ring-1 focus:ring-[#103d36]"
                          />
                        </div>
                      )}
                    </div>

                    {signedInEmail ? (
                      <div className="rounded-lg border border-[#d4d4d2] bg-[#f5f5f3] px-3.5 py-2.5 text-xs space-y-1">
                        <div className="text-[#525252]">
                          {locale === 'zh' ? '已登录账号邮箱（自动关联报告）' : 'Signed-in account email'}
                        </div>
                        <div className="font-mono font-semibold text-[#0e0f12] break-all">{signedInEmail}</div>
                      </div>
                    ) : (
                      <input
                        type="email"
                        value={checkoutEmail}
                        onChange={(e) => setCheckoutEmail(e.target.value)}
                        placeholder={dict.chart.emailPlaceholder}
                        className="w-full rounded-lg border border-[#cccccc] bg-white px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#111111]"
                      />
                    )}
                    <button
                      type="button"
                      disabled={!threePillarConfirmed || checkoutLoading || Boolean(signedInEmail && creditsInDebt)}
                      onClick={async () => {
                        setCheckoutError(null);
                        if (signedInEmail) {
                          await startCheckout();
                          return;
                        }
                        if (!checkoutEmail.includes('@')) {
                          setCheckoutError(dict.chart.checkoutErrEmail);
                          return;
                        }
                        setModalStep('choose');
                        setOtpCode('');
                        setModalError(null);
                        setModalNotice(null);
                        setShowCheckoutModal(true);
                      }}
                      className="w-full flex items-center justify-center gap-2 rounded-lg bg-[#a43d27] text-white px-5 py-3 text-sm font-semibold hover:bg-[#8c321f] disabled:opacity-50 transition cursor-pointer"
                    >
                      <Lock className="w-4 h-4" />
                      {checkoutLoading
                        ? dict.chart.checkoutLoading
                        : (() => {
                            if (signedInEmail && availableCredits !== null && !creditsInDebt) {
                              const productPrice = REPORT_PRODUCTS[selectedProduct].priceCredits;
                              const usable = Math.max(0, availableCredits);
                              const shortfall = Math.max(0, productPrice - usable);
                              if (shortfall === 0) {
                                return locale === 'zh'
                                  ? `立即解锁 — ${productPrice.toLocaleString()} Credits`
                                  : `Unlock Now — ${productPrice.toLocaleString()} Credits`;
                              }
                              if (usable > 0) {
                                const payCents = Math.max(MIN_DIRECT_PAYMENT_CENTS, shortfall);
                                return locale === 'zh'
                                  ? `抵扣 ${usable.toLocaleString()} Credits 并支付 $${(payCents / 100).toFixed(2)}`
                                  : `Apply ${usable.toLocaleString()} Credits + Pay $${(payCents / 100).toFixed(2)}`;
                              }
                            }
                            return activeBtnLabel;
                          })()}
                    </button>
                    {googleAuthNotice && (
                      <p className="text-xs text-[#103d36] bg-[#f2f7f4] border border-[#cde0d4] rounded-md px-3 py-2 text-center">
                        {googleAuthNotice}
                      </p>
                    )}
                    {checkoutError && <p className="text-xs text-[#8e2f1b] text-center">{checkoutError}</p>}
                    <span className="text-[11px] text-center text-[#5c5c5c]">
                      {locale === 'zh'
                        ? '单次买断 · 解锁后立即在线阅读，支持邮箱找回'
                        : 'One-time purchase · Instant web access & email recovery'}
                    </span>
                    <div className="text-[10px] text-center text-[#6b6b6b] leading-relaxed border-t border-[#eaeae8] pt-2">
                      {locale === 'zh'
                        ? '自动化数字自省软件（非算命预测）· 含 14 天退款保障 · '
                        : 'Automated self-reflection software (not fortune-telling) · 14-day refund policy · '}
                      <Link href="/terms" className="underline hover:text-[#0e0f12]">
                        {dict.footer.termsLink}
                      </Link>
                      {' · '}
                      <Link href="/refund" className="underline hover:text-[#0e0f12]">
                        {dict.footer.refundLink}
                      </Link>
                      {' · '}
                      <Link href="/privacy" className="underline hover:text-[#0e0f12]">
                        {dict.footer.privacyPolicyLink}
                      </Link>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Calculation Transparency Drawer */}
      <div className="bg-[#f2f2ef] border border-[#e5e5e3] rounded-none overflow-hidden">
        <button
          type="button"
          onClick={() => setShowAppendix(!showAppendix)}
          className="w-full px-5 py-3.5 flex items-center justify-between text-left text-sm font-semibold text-[#0e0f12] cursor-pointer"
        >
          <span>{dict.chart.calcMetaTitle}</span>
          <ChevronDown className={`w-4 h-4 transition ${showAppendix ? 'rotate-180' : ''}`} />
        </button>
        {showAppendix && (
          <div className="px-5 pb-4 text-xs text-[#3a3a3a] space-y-1.5 border-t border-[#e5e5e3] pt-3">
            <div>
              Ruleset: <code>{chart.rulesetVersion}</code> · tyme4ts {chart.libVersions.tyme4ts}, astronomy-engine{' '}
              {chart.libVersions.astronomyEngine}
            </div>
            <div>
              Time Standard: <b>{chart.basis.timeStandard}</b> · IANA TZ: <code>{chart.basis.ianaTimeZone}</code>
            </div>
            {chart.basis.civilDateTime && (
              <div>
                {dict.chart.civilTimeLabel}: <code>{chart.basis.civilDateTime}</code> (UTC Offset:{' '}
                {chart.basis.utcOffsetMinutes}m)
              </div>
            )}
            {chart.basis.trueSolarDateTime && (
              <div>
                {dict.chart.solarTimeLabel}: <code>{chart.basis.trueSolarDateTime}</code> (Lon: {chart.basis.longitude}°,
                EoT: {chart.basis.eotMinutes}m)
              </div>
            )}
            <div>
              Day Boundary Rule: <code>{chart.basis.dayBoundaryRule}</code> (True Solar Day Pillar:{' '}
              {String(chart.basis.trueSolarAppliesToDayPillar)})
            </div>
            {chart.basis.nearBoundaryWarning && (
              <div className="text-[#8e2f1b]">{dict.chart.boundaryWarnTitle}: {chart.basis.nearBoundaryWarning}</div>
            )}
            {chart.basis.precisionLimitation && (
              <div className="text-[#8e2f1b]">Precision Note: {chart.basis.precisionLimitation}</div>
            )}
          </div>
        )}
      </div>
      {showCheckoutModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#e5e5e3] bg-[#ffffff] p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-[#111111]">
                  {locale === 'zh' ? '下单前确认' : 'Before Checkout'}
                </div>
                <h3 className="font-serif-editorial text-xl font-bold text-[#0e0f12] mt-0.5">
                  {modalStep === 'choose'
                    ? locale === 'zh'
                      ? '登录关联账户，或继续匿名购买？'
                      : 'Sign in to save to your account, or continue as guest?'
                    : locale === 'zh'
                      ? '输入邮箱验证码'
                      : 'Enter verification code'}
                </h3>
              </div>
              <button
                type="button"
                disabled={modalBusy}
                onClick={() => setShowCheckoutModal(false)}
                className="text-xs text-[#6b6b6b] hover:text-[#0e0f12] px-2 py-1 cursor-pointer"
              >
                {locale === 'zh' ? '关闭' : 'Close'}
              </button>
            </div>

            <div className="rounded-lg bg-[#f7f7f5] px-3.5 py-2 text-xs text-[#525252]">
              {locale === 'zh' ? '当前邮箱：' : 'Email: '}
              <span className="font-mono font-semibold text-[#0e0f12]">{checkoutEmail.trim()}</span>
            </div>

            {modalStep === 'choose' ? (
              <>
                <p className="text-sm text-[#555555] leading-relaxed">
                  {locale === 'zh'
                    ? '先用此邮箱验证码登录，购买后的报告将自动保存在您的账户中，随时可在「账号与档案」管理与阅读；您也可以不登录，仅凭邮件链接与找回页面访问。'
                    : 'Signing in with a one-time email code saves this report directly under your account for easy access anytime. Or you can continue as a guest and access it via email link.'}
                </p>

                {modalError && <p className="text-xs text-[#8e2f1b]">{modalError}</p>}

                <div className="space-y-2.5 pt-1">
                  {googleAuthEnabled && (
                    <GoogleSignInButton
                      returnTo={
                        selectedProduct === 'timing_almanac'
                          ? `/chart/${chartId}?product=timing_almanac`
                          : `/chart/${chartId}`
                      }
                      claimChartId={chartId}
                      locale={locale}
                      label={
                        locale === 'zh'
                          ? '使用 Google 登录并关联此命盘'
                          : 'Continue with Google & Save Chart'
                      }
                    />
                  )}
                  <button
                    type="button"
                    disabled={modalBusy}
                    onClick={requestCheckoutOtp}
                    className="w-full rounded-lg surface-ink-button text-[#ffffff] px-4 py-2.5 text-sm font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    {modalBusy
                      ? locale === 'zh'
                        ? '正在发送验证码...'
                        : 'Sending code...'
                      : locale === 'zh'
                        ? '先登录并关联到账户（推荐）'
                        : 'Sign in & Save to Account (Recommended)'}
                  </button>
                  <button
                    type="button"
                    disabled={modalBusy}
                    onClick={() => {
                      setShowCheckoutModal(false);
                      void startCheckout(checkoutEmail.trim());
                    }}
                    className="w-full rounded-lg border border-[#d4d4d2] bg-white text-[#222222] px-4 py-2.5 text-sm font-medium hover:bg-[#f7f7f5] disabled:opacity-50 cursor-pointer"
                  >
                    {locale === 'zh' ? '不登录，继续匿名生成报告' : 'Continue as Guest Without Signing In'}
                  </button>
                </div>
              </>
            ) : (
              <div className="space-y-3">
                {modalNotice && <p className="text-xs text-[#111111]">{modalNotice}</p>}
                <input
                  type="text"
                  inputMode="numeric"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  placeholder={locale === 'zh' ? '请输入 6 位邮箱验证码' : 'Enter 6-digit email code'}
                  className="w-full rounded-lg border border-[#cccccc] bg-white px-3.5 py-2.5 text-sm font-mono tracking-widest focus:outline-none focus:ring-2 focus:ring-[#111111]"
                />
                {modalError && <p className="text-xs text-[#8e2f1b]">{modalError}</p>}
                <button
                  type="button"
                  disabled={modalBusy}
                  onClick={verifyCheckoutOtpAndContinue}
                  className="w-full rounded-lg bg-[#a43d27] text-white px-4 py-2.5 text-sm font-semibold hover:bg-[#8c321f] disabled:opacity-50 cursor-pointer"
                >
                  {modalBusy
                    ? locale === 'zh'
                      ? '正在验证并跳转支付...'
                      : 'Verifying & continuing...'
                    : locale === 'zh'
                      ? '验证登录并继续付款'
                      : 'Verify & Continue to Checkout'}
                </button>
                <div className="flex items-center justify-between text-xs text-[#5c5c5c]">
                  <button
                    type="button"
                    disabled={modalBusy}
                    onClick={() => {
                      setModalStep('choose');
                      setModalError(null);
                    }}
                    className="underline hover:text-[#0e0f12] cursor-pointer"
                  >
                    {locale === 'zh' ? '返回上一步' : 'Back'}
                  </button>
                  <button
                    type="button"
                    disabled={modalBusy}
                    onClick={requestCheckoutOtp}
                    className="underline hover:text-[#0e0f12] cursor-pointer"
                  >
                    {locale === 'zh' ? '重新发送验证码' : 'Resend code'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
