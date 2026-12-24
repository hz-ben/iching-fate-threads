'use client';

import { AlertTriangle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { useLocale } from '@/components/LocaleProvider';
import { REPORT_PRODUCTS, type ReportProductType } from '@/lib/products';

interface OrderStatusRes {
  orderId: string;
  productType?: ReportProductType;
  settlementMode?: string;
  selfRefundMode?: 'credits' | 'fiat';
  remainingFiatRefundCents?: number;
  priceCredits?: number | null;
  paidCreditsUsed?: number;
  bonusCreditsUsed?: number;
  topupOrderId?: string | null;
  topupAmountCents?: number | null;
  autoPurchaseError?: string | null;
  amountCents?: number;
  paymentStatus: string;
  entitlementStatus: string;
  jobStatus: string | null;
  completedSections: number;
  totalSections: number;
  lastError: string | null;
  canReadReport: boolean;
  canSelfRefund: boolean;
}

function OrderStatusInner() {
  const { locale, dict } = useLocale();
  const sp = useSearchParams();
  const orderId = sp.get('order_id') ?? '';
  const isDemo = sp.get('demo_checkout') === '1';
  const [status, setStatus] = useState<OrderStatusRes | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [refundMsg, setRefundMsg] = useState<string | null>(null);
  const [refundLoading, setRefundLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [resuming, setResuming] = useState(false);

  const fetchStatus = useCallback(async () => {
    if (!orderId) return;
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/status`, { cache: 'no-store' });
      if (!res.ok) {
        setErr(
          locale === 'zh'
            ? '无法从当前浏览器会话验证此订单。如果更换过设备或浏览器，请使用邮箱找回。'
            : 'Unable to verify this order from this browser session. Use Email Recovery if you switched devices.',
        );
        return;
      }
      setErr(null);
      const data = (await res.json()) as OrderStatusRes;
      setStatus(data);
    } catch {
      setErr(
        locale === 'zh' ? '查询订单状态时网络异常，请点击刷新重试。' : 'Network error checking order status.',
      );
    }
  }, [orderId, locale]);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  const stopPolling = Boolean(
    status &&
      (status.canReadReport ||
        Boolean(status.autoPurchaseError) ||
        status.entitlementStatus === 'revoked_refund' ||
        status.entitlementStatus === 'revoked_deleted' ||
        status.jobStatus === 'failed_terminal'),
  );

  useEffect(() => {
    if (stopPolling) return;
    const timer = setInterval(() => {
      fetchStatus();
    }, 2500);
    return () => clearInterval(timer);
  }, [fetchStatus, stopPolling]);

  async function triggerDemoPayment() {
    setErr(null);
    setDemoLoading(true);
    try {
      const res = await fetch('/api/webhooks/demo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: `evt_demo_${status?.topupOrderId ?? orderId}`,
          eventType: 'checkout.session.completed',
          orderIdHint: orderId,
          ...(status?.topupOrderId ? { topupOrderIdHint: status.topupOrderId } : {}),
          paymentStatus: 'paid',
          amountTotalCents: status?.topupAmountCents ?? status?.amountCents ?? 1900,
          currency: 'usd',
        }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        setErr(errBody.error ?? (locale === 'zh' ? '模拟支付触发失败。' : 'Demo webhook call failed.'));
        return;
      }
      await fetchStatus();
    } catch {
      setErr(locale === 'zh' ? '网络异常，无法连接模拟支付接口。' : 'Network error calling demo webhook.');
    } finally {
      setDemoLoading(false);
    }
  }

  async function resumeFromCheckpoint() {
    setResuming(true);
    setErr(null);
    try {
      const res = await fetch('/api/dev/sandbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run_sweeper', forceImmediate: true, background: true }),
      });
      if (res.status === 404) {
        await fetchStatus();
        return;
      }
      if (!res.ok) {
        setErr(locale === 'zh' ? '恢复断点任务失败。' : 'Could not resume checkpoint job.');
        return;
      }
      await fetchStatus();
    } finally {
      setResuming(false);
    }
  }

  async function handleSelfRefund() {
    if (refundLoading) return;
    setRefundLoading(true);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'refund' }),
      });
      const json = (await res.json().catch(() => ({}))) as { mode?: string; refundedCredits?: number };
      if (res.status === 202 || json.mode === 'manual_requested') {
        setRefundMsg(dict.orderStatus.refundRequestedNotice);
        await fetchStatus();
      } else if (res.ok && json.mode === 'credits_refunded') {
        setRefundMsg(
          locale === 'zh'
            ? `已退回 ${(json.refundedCredits ?? 0).toLocaleString()} Credits 至你的钱包，可前往个人中心（/setting）查看余额或重新购买。`
            : `${(json.refundedCredits ?? 0).toLocaleString()} Credits have been returned to your wallet in Account & Settings (/setting).`,
        );
        await fetchStatus();
      } else if (res.ok) {
        setRefundMsg(dict.orderStatus.refundSuccess);
        await fetchStatus();
      } else {
        setRefundMsg(dict.orderStatus.refundError);
      }
    } finally {
      setRefundLoading(false);
    }
  }

  if (!orderId) {
    return (
      <div className="max-w-xl mx-auto px-5 py-12 text-center space-y-4">
        <p className="text-sm text-[#4e665f]">{dict.orderStatus.missingOrder}</p>
        <Link href="/recover" className="text-sm text-[#156357] underline">
          {dict.orderStatus.recoverLink} →
        </Link>
      </div>
    );
  }

  const productMeta = REPORT_PRODUCTS[status?.productType ?? 'natal_blueprint'];
  const effectiveCents = status?.topupAmountCents ?? status?.amountCents ?? productMeta.amountCents;
  const priceDisplay = `$${(effectiveCents / 100).toFixed(2)}`;
  const refundDisplay =
    status?.selfRefundMode === 'credits'
      ? `${(status.priceCredits ?? productMeta.priceCredits).toLocaleString()} Credits`
      : `$${((status?.remainingFiatRefundCents ?? effectiveCents) / 100).toFixed(2)}`;

  return (
    <div className="max-w-2xl mx-auto px-5 py-12 space-y-6">
      <div className="bg-[#fffefa] border border-[#d6ded7] rounded-xl p-6 sm:p-8 space-y-5 shadow-sm">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs uppercase tracking-wider font-semibold text-[#156357]">
            {dict.orderStatus.title}
          </span>
          <span className="rounded bg-[#e4ede5] px-2.5 py-0.5 text-[11px] font-semibold text-[#103d36]">
            {locale === 'zh' ? productMeta.nameZh : productMeta.nameEn}
          </span>
        </div>
        <h1 className="text-2xl font-bold text-[#103d36]">
          {dict.orderStatus.subtitlePrefix} <code className="text-base">{orderId}</code>
        </h1>

        {err && <div className="rounded-lg bg-[#fbeae6] border border-[#c96a56] p-4 text-sm text-[#8e2f1b]">{err}</div>}

        {isDemo && status?.paymentStatus === 'unpaid' && (
          <div className="rounded-lg bg-[#f5e9d8] border-l-4 border-[#b86035] p-4 space-y-3">
            <div className="text-sm font-semibold text-[#7d3616]">
              {locale === 'zh'
                ? '本地演示结账模式（PAYMENT_PROVIDER=demo）'
                : 'Local Demo Checkout Mode (PAYMENT_PROVIDER=demo)'}
            </div>
            <p className="text-xs text-[#4e3422]">
              {locale === 'zh'
                ? `点击下方按钮模拟付款成功回调（订单 ${orderId}）。`
                : `Click below to simulate a verified checkout completion webhook for order ${orderId}.`}
            </p>
            <button
              type="button"
              disabled={demoLoading}
              onClick={triggerDemoPayment}
              className="rounded-lg bg-[#103d36] text-[#fffaf0] px-4 py-2 text-xs font-semibold hover:bg-[#17554b] cursor-pointer"
            >
              {demoLoading
                ? locale === 'zh'
                  ? '正在模拟付款...'
                  : 'Simulating Payment...'
                : locale === 'zh'
                  ? `模拟支付成功回调 (${priceDisplay})`
                  : `Simulate Paid Webhook (${priceDisplay})`}
            </button>
          </div>
        )}

        {status && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg bg-[#f4f0e5] p-3">
                <div className="text-[#536962]">{dict.orderStatus.paymentLabel}</div>
                <div className="font-bold text-[#103d36] text-sm mt-0.5">{status.paymentStatus}</div>
              </div>
              <div className="rounded-lg bg-[#f4f0e5] p-3">
                <div className="text-[#536962]">{dict.orderStatus.progressLabel}</div>
                <div className="font-bold text-[#103d36] text-sm mt-0.5">
                  {status.completedSections} / {status.totalSections} {dict.orderStatus.chaptersUnit}
                </div>
              </div>
            </div>

            {status.autoPurchaseError && (
              <div className="rounded-lg bg-[#f5e9d8] border-l-4 border-[#b86035] p-4 text-xs text-[#7d3616] space-y-2">
                {status.autoPurchaseError === 'ACCOUNT_IN_DEBT' ? (
                  <>
                    <div className="font-semibold">
                      {locale === 'zh'
                        ? '该账户存在未结清的争议/拒付回扣，自动解锁已暂停。'
                        : 'Automatic purchase is paused due to an unresolved chargeback balance on this account.'}
                    </div>
                    <p>
                      {locale === 'zh'
                        ? '款项已记入账本抵扣欠额，请前往个人中心（/setting）查看或联系 support@ichingnames.com 处理。'
                        : 'Please sign in to Account & Settings (/setting) to review your wallet balance, or contact support@ichingnames.com.'}
                    </p>
                  </>
                ) : (
                  <>
                    <div className="font-semibold">
                      {locale === 'zh'
                        ? '款项已安全充入你的 Credits 钱包，但自动扣款未完成。'
                        : 'Your payment has been credited to your wallet, but automatic purchase did not complete.'}
                    </div>
                    <p>
                      {locale === 'zh'
                        ? '请前往个人中心查看 Credits 余额，或回到命盘页重新使用 Credits 一键解锁。'
                        : 'Your credits are safe in your wallet. Visit Account & Settings to check your balance or retry unlocking from your chart.'}
                    </p>
                  </>
                )}
                <Link href="/setting" className="inline-block underline font-semibold text-[#103d36]">
                  {locale === 'zh' ? '前往 Credits 钱包 →' : 'Go to Credits Wallet →'}
                </Link>
              </div>
            )}

            {status.settlementMode === 'credits' &&
              (status.paidCreditsUsed ?? 0) + (status.bonusCreditsUsed ?? 0) > 0 && (
                <div className="rounded-lg bg-[#f4f0e5] px-3.5 py-2 text-[11px] text-[#49675d]">
                  {locale === 'zh'
                    ? `Credits 结算明细：共 ${(status.paidCreditsUsed ?? 0) + (status.bonusCreditsUsed ?? 0)} credits（实充本金 ${status.paidCreditsUsed ?? 0} + 赠金 ${status.bonusCreditsUsed ?? 0}）`
                    : `Credits breakdown: ${(status.paidCreditsUsed ?? 0) + (status.bonusCreditsUsed ?? 0)} credits (${status.paidCreditsUsed ?? 0} paid + ${status.bonusCreditsUsed ?? 0} bonus)`}
                </div>
              )}

            {status.canReadReport && (
              <div className="rounded-lg bg-[#e4ede5] border border-[#156357] p-4 flex items-center justify-between gap-4 flex-wrap">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#103d36]">
                  <CheckCircle2 className="w-5 h-5 text-[#156357]" />
                  {dict.orderStatus.readyNotice}
                </div>
                <Link
                  href={`/report/${encodeURIComponent(status.orderId)}`}
                  className="rounded-lg bg-[#103d36] text-[#fffaf0] px-4 py-2 text-sm font-semibold hover:bg-[#17554b]"
                >
                  {dict.orderStatus.openReportBtn} →
                </Link>
              </div>
            )}

            {!isDemo &&
              !status.autoPurchaseError &&
              status.paymentStatus === 'unpaid' &&
              status.entitlementStatus === 'inactive' && (
              <div className="flex items-center gap-2 rounded-lg bg-[#f4f0e5] p-3.5 text-sm text-[#49675d]">
                <Loader2 className="w-4 h-4 animate-spin text-[#156357] shrink-0" />
                <span>
                  {locale === 'zh'
                    ? '正在确认支付结果（通常数秒内自动完成），确认后将立即开始生成报告...'
                    : 'Confirming payment with our payment partner (usually takes a few seconds)...'}
                </span>
              </div>
            )}

            {!status.canReadReport && status.entitlementStatus === 'active' && status.jobStatus !== 'failed_terminal' && (
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-sm text-[#49675d]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#156357]" />
                  {status.jobStatus === 'failed_retryable'
                    ? locale === 'zh'
                      ? `第 ${status.completedSections + 1} 章生成遇到模型格式波动，等待断点续跑...`
                      : `Chapter ${status.completedSections + 1} encountered a transient parse retry; waiting for resume...`
                    : `${dict.orderStatus.generatingNotice} (${status.jobStatus ?? 'pending'})`}
                </div>
                {status.jobStatus === 'failed_retryable' && (
                  <button
                    type="button"
                    disabled={resuming}
                    onClick={resumeFromCheckpoint}
                    className="rounded-lg border border-[#156357] bg-[#e4ede5] px-3.5 py-1.5 text-xs font-semibold text-[#103d36] hover:bg-[#d3e4d7] cursor-pointer"
                  >
                    {resuming
                      ? locale === 'zh'
                        ? '正在唤醒续跑...'
                        : 'Resuming...'
                      : locale === 'zh'
                        ? '立即从断点继续生成'
                        : 'Resume From Checkpoint Now'}
                  </button>
                )}
              </div>
            )}

            {status.entitlementStatus === 'suspended_dispute' && (
              <div className="rounded-lg bg-[#f5e9d8] p-4 text-xs text-[#7d3616]">{dict.orderStatus.disputeNotice}</div>
            )}

            {status.entitlementStatus === 'revoked_refund' && (
              <div className="rounded-lg bg-[#f5e9d8] p-4 text-xs text-[#7d3616]">{dict.orderStatus.refundedNotice}</div>
            )}

            {status.paymentStatus === 'refund_requested' && status.entitlementStatus !== 'revoked_refund' && (
              <div className="rounded-lg bg-[#f5e9d8] p-4 text-xs text-[#7d3616]">
                {dict.orderStatus.refundRequestedNotice}
              </div>
            )}

            {status.canSelfRefund && (
              <div className="rounded-lg bg-[#fbeae6] border border-[#c96a56] p-4 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#8e2f1b]">
                  <AlertTriangle className="w-4 h-4" />
                  {dict.orderStatus.terminalFailedTitle}
                </div>
                <p className="text-xs text-[#692314]">
                  {status.lastError ?? dict.orderStatus.terminalFailedDesc}
                </p>
                <button
                  type="button"
                  disabled={refundLoading}
                  onClick={handleSelfRefund}
                  className="rounded-lg bg-[#a43d27] text-white px-4 py-2 text-xs font-semibold hover:bg-[#8c321f] disabled:opacity-50 cursor-pointer"
                >
                  {refundLoading
                    ? locale === 'zh'
                      ? '正在提交退款...'
                      : 'Submitting Refund...'
                    : `${dict.orderStatus.requestRefundBtn} (${refundDisplay})`}
                </button>
              </div>
            )}

            {refundMsg && <div className="text-xs text-[#156357] font-semibold">{refundMsg}</div>}
          </div>
        )}

        <div className="pt-2 border-t border-[#e7ece7] flex justify-between text-xs text-[#536962]">
          <button type="button" onClick={fetchStatus} className="inline-flex items-center gap-1 hover:text-[#103d36] cursor-pointer">
            <RefreshCw className="w-3.5 h-3.5" /> {dict.orderStatus.refreshBtn}
          </button>
          <Link href="/recover" className="underline">
            {dict.orderStatus.recoverLink}
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function OrderStatusPage() {
  return (
    <Suspense fallback={<div className="max-w-2xl mx-auto px-5 py-12 text-sm text-[#536962]">Loading...</div>}>
      <OrderStatusInner />
    </Suspense>
  );
}
