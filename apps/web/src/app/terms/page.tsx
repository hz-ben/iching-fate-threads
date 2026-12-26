import Link from 'next/link';
import { getServerLocale } from '@/lib/i18n';

export default async function TermsOfServicePage() {
  const locale = await getServerLocale();
  const isZh = locale === 'zh';

  return (
    <div className="max-w-3xl mx-auto px-5 py-10 sm:py-14">
      <article className="bg-white/85 backdrop-blur-[2px] border border-[#1a1d21]/12 p-6 sm:p-10 space-y-6 shadow-[0_8px_28px_rgba(22,26,32,0.04)] text-sm text-[#3c424a] leading-relaxed">
        <header className="space-y-2 border-b border-[#1a1d21]/10 pb-5">
          <div className="text-xs uppercase tracking-[0.16em] font-semibold text-[#a43d27]">
            {isZh ? '法律与合规文件' : 'Legal & Compliance'}
          </div>
          <h1 className="font-serif-editorial text-2xl sm:text-3xl font-normal text-[#1a1d21]">
            {isZh ? '服务条款（Terms of Service）' : 'Terms of Service'}
          </h1>
          <p className="text-xs text-[#555d66]">
            {isZh
              ? '生效日期：2026 年 12 月 21 日 · 运营方：IChingNames / Eastern Wisdom Studio（app.ichingnames.com）'
              : 'Effective Date: December 21, 2026 · Operated by IChingNames / Eastern Wisdom Studio (app.ichingnames.com)'}
          </p>
        </header>

        {isZh ? (
          <div className="space-y-5">
            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">1. 服务性质与平台定位</h2>
              <p>
                IChingNames / Eastern Wisdom Studio（下称“本平台”，网址{' '}
                <code className="text-xs bg-[#f4f0e5] px-1.5 py-0.5 rounded">https://app.ichingnames.com</code>
                ）是一款基于天文历法（JPL DE405 真太阳时、历史夏令时与 UTC 节气算法）与东方文化哲学文献的
                <strong>自动化数字软件（SaaS）工具</strong>。所有分析均由软件程序自动计算并生成，不提供任何人工一对一咨询服务。
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">2. 非预测与免责声明（重要）</h2>
              <p>
                本平台输出的五行画像、深度档案（《本命典》）、节律指南（《岁时历》）及易经经典文化参考内容，
                <strong>仅供个人自我反思、东方传统文化学习与休闲娱乐之用</strong>。本服务不构成算命、未来结果预测或保证，亦不构成任何医疗、心理治疗、法律、投资或财务建议。您应独立做出所有现实生活与商业决策并自行承担相应责任。
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">3. 数字产品定价与交付方式</h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>免费功能</strong>：基础天文真太阳时排盘、明面五行分布、免费五行画像与易经哲学自省工具。
                </li>
                <li>
                  <strong>《本命典》七章深度档案（The Natal Blueprint）</strong>：<strong>1,900 Credits（$19.00 USD）</strong>（100 Credits = $1 USD，无自动续费订阅）。
                </li>
                <li>
                  <strong>《岁时历》流年与滚动 12 月节律指南（The Timing Almanac）</strong>：<strong>1,200 Credits（$12.00 USD）</strong>（无自动续费订阅）。
                </li>
                <li>
                  <strong>交付方式</strong>：付款确认后系统自动触发生成，您可在浏览器中即时在线阅读、打印或导出 A4 PDF，并通过结账邮箱接收永久找回 Magic Link（亦可随时访问{' '}
                  <Link href="/recover" className="underline text-[#156357]">/recover</Link> 找回）。
                </li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">4. 支付处理与注册商户（Merchant of Record）</h2>
              <p>
                本平台的在线订单结账、收款、发票开具及各地区适用消费税/增值税（VAT/Sales Tax）合规由授权注册商户{' '}
                <strong>Paddle.com</strong>（或页面实际启用的支付通道）负责处理。购买即表示您同时同意支付服务商的买家条款。
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">5. 退款政策与数据隐私</h2>
              <p>
                关于退款申请条件与 14 天退款保障，请查阅我们的{' '}
                <Link href="/refund" className="underline text-[#156357]">退款政策（Refund Policy）</Link>
                ；关于出生资料与个人信息的收集、保留期限与自助删除机制，请查阅{' '}
                <Link href="/privacy" className="underline text-[#156357]">隐私政策（Privacy Policy）</Link>。
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">6. 合理使用与知识产权</h2>
              <p>
                您确认已年满 18 周岁（或已获法定监护人同意）。未经书面许可，不得对本平台接口进行恶意高频抓取、逆向攻击或批量转售生成的报告内容。平台界面、计算引擎与模板结构归 IChingNames / Eastern Wisdom Studio 所有；您对个人付费获取的报告拥有个人非商业阅读与存档权。
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">7. 责任限制与联系方式</h2>
              <p>
                在适用法律允许的最大范围内，本平台按“现状”提供软件服务，对因网络波动、第三方模型服务商故障或用户自行解读引发的间接损失不承担赔偿责任；如发生付费报告无法正常生成，最高赔偿以该笔订单实付金额的退款为限。如有任何疑问或客服请求，请联系：{' '}
                <a href="mailto:support@ichingnames.com" className="underline font-semibold text-[#103d36]">
                  support@ichingnames.com
                </a>。
              </p>
            </section>
          </div>
        ) : (
          <div className="space-y-5">
            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">1. Overview & Software Nature</h2>
              <p>
                IChingNames / Eastern Wisdom Studio (accessible at{' '}
                <code className="text-xs bg-[#f4f0e5] px-1.5 py-0.5 rounded">https://app.ichingnames.com</code>) is an{' '}
                <strong>automated digital Software-as-a-Service (SaaS) application</strong> combining deterministic
                astronomical calculations (JPL DE405 True Solar Time, historical IANA timezones, and UTC solar terms) with
                structured cultural self-reflection frameworks. All outputs are software-generated; we do not provide live
                human coaching or personal consultation services.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">2. Non-Predictive & Educational Disclaimer</h2>
              <p>
                All profiles, digital dossiers (<em>The Natal Blueprint</em>), solar-term guides (<em>The Timing Almanac</em>),
                and classical I Ching philosophy tools are provided{' '}
                <strong>strictly for personal self-reflection, cultural education, and entertainment purposes</strong>.
                Nothing on this website constitutes fortune-telling, guaranteed future predictions, or medical,
                psychological, legal, tax, or financial advice. You remain solely responsible for your life and business decisions.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">3. Digital Products, Pricing & Delivery</h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>Free Tools</strong>: Deterministic True Solar Time chart calculation, visible Five Elements summary,
                  free profile snapshot, and classical I Ching philosophy reflection tool.
                </li>
                <li>
                  <strong>The Natal Blueprint — 7-Chapter BaZi Dossier</strong>: One-time purchase of{' '}
                  <strong>1,900 Credits ($19.00 USD)</strong> (100 Credits = $1 USD, no recurring subscription).
                </li>
                <li>
                  <strong>The Timing Almanac — Annual & 12-Month Solar-Term Guide</strong>: One-time purchase of{' '}
                  <strong>1,200 Credits ($12.00 USD)</strong> (no recurring subscription).
                </li>
                <li>
                  <strong>Delivery</strong>: Reports are generated automatically right after payment confirmation for instant
                  online reading and A4 PDF printing/saving, accompanied by a passwordless Magic Link sent to your checkout
                  email (recoverable anytime at{' '}
                  <Link href="/recover" className="underline text-[#156357]">/recover</Link>).
                </li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">4. Payment Processing & Merchant of Record</h2>
              <p>
                Our order process is conducted by our authorized Merchant of Record, <strong>Paddle.com</strong>, which
                handles checkout processing, invoicing, and applicable sales tax or VAT collection based on your billing
                location. Purchases are also subject to the Merchant of Record&apos;s Buyer Terms.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">5. Refunds & Privacy</h2>
              <p>
                Please review our{' '}
                <Link href="/refund" className="underline text-[#156357]">Refund Policy</Link>{' '}
                for our 14-day refund window and technical generation-failure protection, and our{' '}
                <Link href="/privacy" className="underline text-[#156357]">Privacy Policy</Link>{' '}
                for details on data retention and instant self-service deletion.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">6. Acceptable Use & Intellectual Property</h2>
              <p>
                You must be at least 18 years old (or have legal guardian consent) to purchase digital reports. You agree
                not to scrape, abuse, reverse-engineer, or commercially resell automated outputs. Platform code, layouts,
                and calculation frameworks remain the intellectual property of IChingNames / Eastern Wisdom Studio; paid
                reports are licensed to you for personal, non-commercial use.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">7. Limitation of Liability & Contact</h2>
              <p>
                To the maximum extent permitted by applicable law, the service is provided &ldquo;as is&rdquo; without
                warranties of specific life outcomes, and our aggregate liability for any paid order shall not exceed the
                amount actually paid for that order. Questions or support requests may be directed to{' '}
                <a href="mailto:support@ichingnames.com" className="underline font-semibold text-[#103d36]">
                  support@ichingnames.com
                </a>.
              </p>
            </section>
          </div>
        )}
      </article>
    </div>
  );
}
