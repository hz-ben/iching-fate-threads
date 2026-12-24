'use client';

import { ArrowRight, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import Script from 'next/script';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale } from '@/components/LocaleProvider';

declare global {
  interface Window {
    Paddle?: {
      Environment: {
        set: (env: 'sandbox' | 'production') => void;
      };
      Initialize: (options: {
        token: string;
        eventCallback?: (event: { name?: string }) => void;
        checkout?: {
          settings?: {
            displayMode?: 'overlay' | 'inline';
            theme?: 'light' | 'dark';
            locale?: string;
            successUrl?: string;
          };
        };
      }) => void;
      Checkout: {
        open: (options: {
          transactionId: string;
          settings?: {
            displayMode?: 'overlay' | 'inline';
            theme?: 'light' | 'dark';
            locale?: string;
            successUrl?: string;
          };
        }) => void;
      };
    };
  }
}

export function PaddleCheckoutClient({
  orderId,
  topupOrderId = '',
  ptxn,
  clientToken,
  paddleEnv,
}: {
  orderId: string;
  topupOrderId?: string;
  ptxn: string;
  clientToken: string;
  paddleEnv: 'sandbox' | 'production';
}) {
  const { locale } = useLocale();
  const isZh = locale === 'zh';
  const [scriptReady, setScriptReady] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const initializedRef = useRef(false);

  const openPaddleCheckout = useCallback(() => {
    if (!window.Paddle) return;
    if (!clientToken) {
      setErrorMsg(
        isZh
          ? '支付客户端令牌未配置，请联系 support@ichingnames.com。'
          : 'Paddle client token is not configured. Please contact support@ichingnames.com.',
      );
      return;
    }
    if (!ptxn) {
      setErrorMsg(
        isZh ? '缺少交易编号（_ptxn），请返回重新发起结账。' : 'Missing transaction parameter (_ptxn). Please restart checkout.',
      );
      return;
    }

    const origin = window.location.origin;
    const successUrl = orderId
      ? `${origin}/order/status?order_id=${encodeURIComponent(orderId)}`
      : topupOrderId
        ? `${origin}/setting?topup_order_id=${encodeURIComponent(topupOrderId)}`
        : `${origin}/recover`;

    if (!initializedRef.current) {
      if (paddleEnv === 'sandbox' || clientToken.startsWith('test_')) {
        window.Paddle.Environment.set('sandbox');
      }
      window.Paddle.Initialize({
        token: clientToken,
        eventCallback: (ev) => {
          if (ev?.name === 'checkout.completed') {
            window.location.href = successUrl;
          }
        },
        checkout: {
          settings: {
            displayMode: 'overlay',
            theme: 'light',
            locale: isZh ? 'zh-Hans' : 'en',
            successUrl,
          },
        },
      });
      initializedRef.current = true;
    }

    window.Paddle.Checkout.open({
      transactionId: ptxn,
      settings: {
        displayMode: 'overlay',
        theme: 'light',
        locale: isZh ? 'zh-Hans' : 'en',
        successUrl,
      },
    });
  }, [clientToken, isZh, orderId, topupOrderId, paddleEnv, ptxn]);

  useEffect(() => {
    if (window.Paddle) {
      setScriptReady(true);
    }
  }, []);

  useEffect(() => {
    if (scriptReady) {
      openPaddleCheckout();
    }
  }, [scriptReady, openPaddleCheckout]);

  return (
    <div className="max-w-lg mx-auto px-5 py-12">
      <Script
        src="https://cdn.paddle.com/paddle/v2/paddle.js"
        strategy="afterInteractive"
        onLoad={() => setScriptReady(true)}
        onError={() =>
          setErrorMsg(
            isZh
              ? '无法加载 Paddle 安全结账组件，请检查网络后重试。'
              : 'Unable to load Paddle Checkout script. Please check your network and retry.',
          )
        }
      />

      <div className="bg-[#fffefa] border border-[#d6ded7] rounded-xl p-6 sm:p-8 space-y-5 shadow-sm">
        <div className="inline-flex items-center gap-2 text-xs uppercase tracking-wider font-semibold text-[#156357]">
          <Lock className="w-3.5 h-3.5" />
          {isZh ? 'Paddle 安全结账通道' : 'Secure Checkout via Paddle'}
        </div>

        <h1 className="text-2xl font-bold text-[#103d36]">
          {isZh ? '正在打开安全支付窗口' : 'Completing Your Digital Report Order'}
        </h1>

        <p className="text-sm text-[#4e665f] leading-relaxed">
          {isZh
            ? '结账与税务合规由授权注册商户 Paddle.com 统一处理。付款完成后将自动跳转至报告生成与阅读页面，并同步发送邮箱找回链接。'
            : 'Checkout, invoicing, and applicable sales tax/VAT are processed securely by Paddle.com (our Merchant of Record). Once payment completes, you will be redirected to your report status page and receive an email recovery link.'}
        </p>

        {(orderId || topupOrderId) && (
          <div className="rounded-lg bg-[#f4f0e5] px-4 py-2.5 text-xs text-[#49675d]">
            {orderId ? (isZh ? '订单编号：' : 'Order ID: ') : isZh ? '充值单编号：' : 'Top-up ID: '}
            <code className="font-mono text-[#103d36]">{orderId || topupOrderId}</code>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-lg bg-[#fbeae6] border border-[#c96a56] p-3.5 text-xs text-[#8e2f1b]">
            {errorMsg}
          </div>
        )}

        <div className="flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            onClick={openPaddleCheckout}
            disabled={!scriptReady || !ptxn || !clientToken}
            className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-[#103d36] text-[#fffaf0] px-4 py-2.5 text-sm font-semibold hover:bg-[#17554b] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            {isZh ? '打开 / 重新打开支付窗口' : 'Open Payment Window'}
          </button>

          {orderId ? (
            <Link
              href={`/order/status?order_id=${encodeURIComponent(orderId)}`}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#c6d1c8] bg-white px-4 py-2.5 text-sm font-semibold text-[#103d36] hover:bg-[#f4f0e5]"
            >
              {isZh ? '查看订单进度' : 'Order Status'}
              <ArrowRight className="w-4 h-4" />
            </Link>
          ) : topupOrderId ? (
            <Link
              href={`/setting?topup_order_id=${encodeURIComponent(topupOrderId)}`}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#c6d1c8] bg-white px-4 py-2.5 text-sm font-semibold text-[#103d36] hover:bg-[#f4f0e5]"
            >
              {isZh ? '返回 Credits 钱包' : 'Back to Wallet'}
              <ArrowRight className="w-4 h-4" />
            </Link>
          ) : null}
        </div>

        <div className="border-t border-[#e7ece7] pt-4 space-y-2 text-[11px] text-[#536962]">
          <div className="flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-[#156357] shrink-0 mt-0.5" />
            <span>
              {isZh
                ? '14 天退款保障：若报告生成失败可立即退款，或于购买后 14 天内联系 support@ichingnames.com 申请退款。本软件提供自动化历法计算与文化自省参考，非占卜或未来预测服务。'
                : '14-day refund guarantee & automated generation-failure protection. This automated software provides cultural self-reflection tools only—not fortune-telling or predictive advice.'}
            </span>
          </div>
          <div className="flex flex-wrap gap-3 pt-1">
            <Link href="/terms" className="underline hover:text-[#103d36]">
              {isZh ? '服务条款' : 'Terms'}
            </Link>
            <Link href="/privacy" className="underline hover:text-[#103d36]">
              {isZh ? '隐私政策' : 'Privacy'}
            </Link>
            <Link href="/refund" className="underline hover:text-[#103d36]">
              {isZh ? '退款政策' : 'Refund Policy'}
            </Link>
            <a href="mailto:support@ichingnames.com" className="underline hover:text-[#103d36]">
              support@ichingnames.com
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
