import Link from 'next/link';
import { getServerLocale } from '@/lib/i18n';

export default async function RefundPolicyPage() {
  const locale = await getServerLocale();
  const isZh = locale === 'zh';

  return (
    <div className="max-w-3xl mx-auto px-5 py-10 sm:py-14">
      <article className="bg-white/85 backdrop-blur-[2px] border border-[#1a1d21]/12 p-6 sm:p-10 space-y-6 shadow-[0_8px_28px_rgba(22,26,32,0.04)] text-sm text-[#3c424a] leading-relaxed">
        <header className="space-y-2 border-b border-[#1a1d21]/10 pb-5">
          <div className="text-xs uppercase tracking-[0.16em] font-semibold text-[#a43d27]">
            {isZh ? '消费者保障与退款说明' : 'Buyer Protection & Billing'}
          </div>
          <h1 className="font-serif-editorial text-2xl sm:text-3xl font-normal text-[#1a1d21]">
            {isZh ? '退款政策（Refund Policy）' : 'Refund Policy'}
          </h1>
          <p className="text-xs text-[#555d66]">
            {isZh
              ? '生效日期：2026 年 12 月 21 日 · 客服邮箱：support@ichingnames.com'
              : 'Effective Date: December 21, 2026 · Support: support@ichingnames.com'}
          </p>
        </header>

        {isZh ? (
          <div className="space-y-5">
            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">1. 14 天无忧退款保障</h2>
              <p>
                所有通过授权注册商户 <strong>Paddle.com</strong> 购买的数字报告或 Report Credits（《本命典》1,900 Credits / $19.00 USD 与《岁时历》1,200 Credits / $12.00 USD）均享有{' '}
                <strong>自购买之日起 14 天内全额退款保障</strong>。如您对报告体验不满意、重复下单或出现交付预期偏差，均可在购买后 14 天内申请全额退款。
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">2. 报告生成故障即时退款</h2>
              <p>
                若因系统或上游 AI 服务异常导致您的付费报告未能完整生成（订单状态页显示生成中断），您可以直接在订单状态页点击
                <strong>「申请立即自动退款」</strong>按钮，或联系客服邮箱，我们将立即为您全额原路退回款项。
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">3. 如何申请退款</h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>订单状态页自助申请</strong>：如遇生成失败，直接在 <code className="text-xs bg-[#f4f0e5] px-1 py-0.5 rounded">/order/status</code> 页面点击退款按钮。
                </li>
                <li>
                  <strong>邮件申请</strong>：发送邮件至{' '}
                  <a href="mailto:support@ichingnames.com" className="underline font-semibold text-[#103d36]">
                    support@ichingnames.com
                  </a>
                  ，附上您的<strong>订单号（Order ID）</strong>或<strong>结账邮箱</strong>，我们通常在 1–2 个工作日内完成处理。
                </li>
                <li>
                  <strong>通过 Paddle 收据链接</strong>：您也可直接通过 Paddle 发送给您的电子收据中的支持入口提交退款请求。
                </li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">4. 退款到账时间与权限撤销</h2>
              <p>
                退款批准后将由 Paddle 原路退回您的原支付账户，实际到账时间取决于发卡银行或支付机构，通常为 <strong>5–10 个工作日</strong>。退款完成后，对应订单的在线阅读权限与 Magic Link 访问令牌将自动失效。如您仅是丢失阅读链接而非退款，请先前往{' '}
                <Link href="/recover" className="underline text-[#156357]">找回报告（/recover）</Link> 重新获取链接。
              </p>
            </section>
          </div>
        ) : (
          <div className="space-y-5">
            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">1. 14-Day Refund Guarantee</h2>
              <p>
                All digital report purchases processed through our Merchant of Record, <strong>Paddle.com</strong> (
                <em>The Natal Blueprint</em> at 1,900 Credits / $19.00 USD and <em>The Timing Almanac</em> at 1,200 Credits / $12.00 USD), are covered by
                a <strong>14-day refund window</strong> from the date of purchase. If you are dissatisfied with your report,
                purchased by mistake, or encountered a duplicate charge, you may request a full refund within 14 days.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">2. Instant Protection for Generation Failures</h2>
              <p>
                If automated report generation fails permanently due to a technical error, your{' '}
                <code className="text-xs bg-[#f4f0e5] px-1 py-0.5 rounded">/order/status</code> page automatically
                unlocks a one-click <strong>Request Instant Refund</strong> option so you can initiate a full refund right away.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">3. How to Request a Refund</h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>Self-Service on Order Status Page</strong>: If report generation permanently fails, click{' '}
                  <strong>Request Instant Refund</strong> directly on{' '}
                  <code className="text-xs bg-[#f4f0e5] px-1 py-0.5 rounded">/order/status</code>.
                </li>
                <li>
                  <strong>Email Support</strong>: Write to{' '}
                  <a href="mailto:support@ichingnames.com" className="underline font-semibold text-[#103d36]">
                    support@ichingnames.com
                  </a>{' '}
                  with your <strong>Order ID</strong> or <strong>checkout email address</strong>. We typically respond
                  and process eligible refunds within 1–2 business days.
                </li>
                <li>
                  <strong>Paddle Receipt Support</strong>: You may also use the support link included in your Paddle
                  payment receipt email.
                </li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">4. Processing Time & Access Revocation</h2>
              <p>
                Approved refunds are returned to your original payment method by Paddle and generally appear on your
                statement within <strong>5–10 business days</strong>, depending on your bank or card issuer. Once a
                refund is completed, access to the refunded report and its recovery tokens are automatically revoked. If
                you simply misplaced your report link, please use{' '}
                <Link href="/recover" className="underline text-[#156357]">Recover Report (/recover)</Link> anytime free of charge.
              </p>
            </section>
          </div>
        )}
      </article>
    </div>
  );
}
