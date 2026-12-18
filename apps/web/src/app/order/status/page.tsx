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
      const res = await fetch('/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: `evt_demo_${orderId}`,
          eventType: 'checkout.session.completed',
          orderIdHint: orderId,
          paymentStatus: 'paid',
          amountTotalCents: status?.amountCents ?? 1999,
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
    const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/refund`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'refund' }),
    });
    if (res.ok) {
      setRefundMsg(dict.orderStatus.refundSuccess);
      await fetchStatus();
    } else {
      setRefundMsg(dict.orderStatus.refundError);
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
  const priceDisplay = status?.amountCents
    ? `$${(status.amountCents / 100).toFixed(2)}`
    : productMeta.priceLabel;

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
                ? '本地演示结账模式（未配置 STRIPE_SECRET_KEY）'
                : 'Local Demo Checkout Mode (STRIPE_SECRET_KEY unset)'}
            </div>
            <p className="text-xs text-[#4e3422]">
              {locale === 'zh'
                ? `点击下方按钮模拟 Stripe checkout.session.completed 付款成功回调（订单 ${orderId}）。`
                : `Click below to simulate a verified Stripe checkout.session.completed webhook for order ${orderId}.`}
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
                  onClick={handleSelfRefund}
                  className="rounded-lg bg-[#a43d27] text-white px-4 py-2 text-xs font-semibold hover:bg-[#8c321f] cursor-pointer"
                >
                  {dict.orderStatus.requestRefundBtn} ({priceDisplay})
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
