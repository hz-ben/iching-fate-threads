import Link from 'next/link';
import { getServerLocale } from '@/lib/i18n';

export default async function PrivacyPolicyPage() {
  const locale = await getServerLocale();
  const isZh = locale === 'zh';

  return (
    <div className="max-w-3xl mx-auto px-5 py-10 sm:py-14">
      <article className="bg-white/85 backdrop-blur-[2px] border border-[#1a1d21]/12 p-6 sm:p-10 space-y-6 shadow-[0_8px_28px_rgba(22,26,32,0.04)] text-sm text-[#3c424a] leading-relaxed">
        <header className="space-y-2 border-b border-[#1a1d21]/10 pb-5">
          <div className="text-xs uppercase tracking-[0.16em] font-semibold text-[#a43d27]">
            {isZh ? '隐私与数据保护' : 'Privacy & Data Protection'}
          </div>
          <h1 className="font-serif-editorial text-2xl sm:text-3xl font-normal text-[#1a1d21]">
            {isZh ? '隐私政策（Privacy Policy）' : 'Privacy Policy'}
          </h1>
          <p className="text-xs text-[#555d66]">
            {isZh
              ? '生效日期：2026 年 12 月 21 日 · 数据控制方：IChingNames / Eastern Wisdom Studio'
              : 'Effective Date: December 21, 2026 · Data Controller: IChingNames / Eastern Wisdom Studio'}
          </p>
        </header>

        {isZh ? (
          <div className="space-y-5">
            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">1. 我们收集哪些信息</h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>排盘输入资料</strong>：您主动填写的出生日期、时间精度、出生城市（用于计算经度与历史时区）及可选性别背景。
                </li>
                <li>
                  <strong>邮箱与账户凭据</strong>：您在购买报告、登录 OTP 验证码或使用报告找回功能时提供的电子邮箱地址。
                </li>
                <li>
                  <strong>易经自省问题文本</strong>：您在易经页面主动输入的反思问题（仅用于为您生成当次会话内容，不进入统计埋点）。
                </li>
                <li>
                  <strong>订单与支付流水号</strong>：由授权注册商户（Paddle.com）返回的脱敏交易号、订单状态与币种金额。
                  <strong>本平台不收集、不存储您的银行卡号或完整支付密码。</strong>
                </li>
                <li>
                  <strong>必要 Cookie</strong>：仅使用必要的功能性 Cookie（如语言偏好、访客隔离标识、安全登录与报告访问令牌）。
                </li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">2. 信息用途与第三方处理方</h2>
              <p>我们仅将上述信息用于：执行天文历法计算、生成与交付您请求的报告、发送一次性登录码与报告找回邮件、处理退款及防欺诈校验。我们绝不出售您的个人资料或出生信息。涉及的基础设施服务商包括：</p>
              <ul className="list-disc pl-5 space-y-1">
                <li><strong>Paddle.com</strong>：负责安全结账、税务合规与退款结算。</li>
                <li><strong>Resend</strong>：负责发送报告交付链接、登录验证码与删除确认邮件。</li>
                <li><strong>AI 模型推理接口</strong>：仅传输生成报告所需的必要结构化文本，不用于对外公开展示。</li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">3. 数据保留期限</h2>
              <ul className="list-disc pl-5 space-y-1">
                <li>未购买付费报告的排盘记录在 <strong>30 天</strong>后自动清理。</li>
                <li>易经自省提问文本在 <strong>90 天</strong>后自动过期清除，仅保留不含个人隐私的结构化匿名统计。</li>
                <li>已购买订单的访问凭证及脱敏财务流水按合规要求保留，直至您主动发起永久删除。</li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">4. 自助删除与您的权利</h2>
              <p>
                您随时拥有查询、导出及永久删除个人数据的权利。您可以直接访问我们的自助删除页面{' '}
                <Link href="/privacy/delete" className="underline font-semibold text-[#156357]">
                  /privacy/delete（永久删除我的资料）
                </Link>{' '}
                提交邮箱验证，系统将立即撤销所有报告访问令牌并永久抹除出生资料、报告正文与提问记录；或发送邮件至{' '}
                <a href="mailto:support@ichingnames.com" className="underline font-semibold text-[#103d36]">
                  support@ichingnames.com
                </a>{' '}
                获取人工协助。
              </p>
            </section>
          </div>
        ) : (
          <div className="space-y-5">
            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">1. Information We Collect</h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>Chart Calculation Inputs</strong>: Birth date, time precision, birth city (for longitude and
                  historical timezone resolution), and optional gender context that you submit.
                </li>
                <li>
                  <strong>Email Address</strong>: Used for report delivery Magic Links, passwordless OTP authentication,
                  order recovery, and deletion confirmations.
                </li>
                <li>
                  <strong>I Ching Reflection Text</strong>: Questions entered into the I Ching tool are stored privately for
                  your session only and are excluded from analytics telemetry.
                </li>
                <li>
                  <strong>Order & Payment Metadata</strong>: Order IDs, payment status, and transaction IDs returned by our
                  Merchant of Record (Paddle.com). <strong>We never collect or store credit card numbers.</strong>
                </li>
                <li>
                  <strong>Essential Cookies</strong>: Strictly necessary cookies for language preference, visitor isolation,
                  authenticated sessions, and report access verification.
                </li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">2. How We Use Data & Subprocessors</h2>
              <p>
                We use your data solely to compute astronomical charts, generate and deliver your requested reports, send
                transactional emails, process refunds, and prevent fraud. We never sell or rent your personal data. Our
                core infrastructure processors include:
              </p>
              <ul className="list-disc pl-5 space-y-1">
                <li><strong>Paddle.com</strong>: Payment processing, invoicing, sales tax/VAT, and refund execution.</li>
                <li><strong>Resend</strong>: Transactional email delivery (Magic Links, OTP codes, deletion confirmations).</li>
                <li><strong>LLM Inference Providers</strong>: Text generation scoped strictly to fulfilling your report.</li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">3. Data Retention Windows</h2>
              <ul className="list-disc pl-5 space-y-1">
                <li>Unpurchased birth charts automatically expire after <strong>30 days</strong>.</li>
                <li>I Ching question text automatically expires after <strong>90 days</strong> while anonymized telemetry remains PII-free.</li>
                <li>Purchased order access records remain active until you request deletion, while anonymized financial ledger IDs are retained for tax/audit compliance.</li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[#103d36]">4. Your Rights & Self-Service Deletion</h2>
              <p>
                You may permanently erase your stored birth details, generated report prose, I Ching questions, and active
                access tokens anytime via our automated{' '}
                <Link href="/privacy/delete" className="underline font-semibold text-[#156357]">
                  Data Deletion Portal (/privacy/delete)
                </Link>
                , or by emailing{' '}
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
