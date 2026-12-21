import Link from 'next/link';
import { BirthChartForm } from '@/components/BirthChartForm';
import { getDictionary } from '@/lib/dict';
import { getServerLocale } from '@/lib/i18n';
import { REPORT_PRODUCTS } from '@/lib/products';

export default async function HomePage() {
  const locale = await getServerLocale();
  const dict = getDictionary(locale);
  const isZh = locale === 'zh';
  const natal = REPORT_PRODUCTS.natal_blueprint;
  const almanac = REPORT_PRODUCTS.timing_almanac;

  return (
    <div className="max-w-5xl mx-auto px-5 py-10 sm:py-14 space-y-12">
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-5 space-y-5">
          <div className="inline-block text-xs uppercase tracking-[0.16em] text-[#a43d27] font-semibold">
            {dict.home.badge}
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold text-[#103d36] leading-tight">
            {dict.home.headline}
          </h1>
          <p className="text-[#35514a] leading-relaxed">
            {dict.home.subtitle}
          </p>

          <div className="bg-[#e4ede5] border-l-4 border-[#156357] p-4 rounded-r-lg space-y-3 text-sm">
            {dict.home.highlights.map((item) => (
              <div key={item.title}>
                <div className="font-semibold text-[#103d36]">{item.title}</div>
                <p className="text-xs text-[#294941] mt-0.5">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-7">
          <BirthChartForm />
        </div>
      </section>

      <section className="border-t border-[#d8dfd8] pt-10 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="space-y-1">
            <div className="text-xs uppercase tracking-[0.16em] text-[#156357] font-semibold">
              {isZh ? '自动化数字软件 · 透明一次性定价' : 'Automated Digital Software · Transparent Pricing'}
            </div>
            <h2 className="text-xl sm:text-2xl font-bold text-[#103d36]">
              {isZh ? '可选付费深度报告（一次性买断，无订阅）' : 'Optional Digital Dossiers (One-Time Purchase)'}
            </h2>
          </div>
          <div className="text-xs text-[#536962]">
            {isZh
              ? '交付方式：在线阅读 + 可打印 A4 PDF + 邮箱找回链接'
              : 'Delivery: Instant web reader + A4 PDF print + email Magic Link'}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="bg-[#fffefa] border border-[#d6ded7] rounded-xl p-6 space-y-3 shadow-xs">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="text-lg font-bold text-[#103d36]">
                {isZh ? natal.nameZh : natal.nameEn}
              </h3>
              <span className="text-lg font-bold text-[#a43d27] shrink-0">
                {natal.priceLabel} USD
              </span>
            </div>
            <p className="text-xs text-[#4e665f] leading-relaxed">
              {dict.chart.paidCardDesc}
            </p>
            <ul className="text-xs text-[#294941] space-y-1 list-disc pl-4">
              {dict.chart.dossierFeatures.map((feat) => (
                <li key={feat}>{feat}</li>
              ))}
            </ul>
          </div>

          <div className="bg-[#fffefa] border border-[#d6ded7] rounded-xl p-6 space-y-3 shadow-xs">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="text-lg font-bold text-[#103d36]">
                {isZh ? almanac.nameZh : almanac.nameEn}
              </h3>
              <span className="text-lg font-bold text-[#a43d27] shrink-0">
                {almanac.priceLabel} USD
              </span>
            </div>
            <p className="text-xs text-[#4e665f] leading-relaxed">
              {dict.chart.almanacCardDesc}
            </p>
            <ul className="text-xs text-[#294941] space-y-1 list-disc pl-4">
              {dict.chart.almanacFeatures.map((feat) => (
                <li key={feat}>{feat}</li>
              ))}
            </ul>
          </div>
        </div>

        <div className="rounded-xl bg-[#f4f0e5] border border-[#e0dacb] px-4 py-3 text-xs text-[#49675d] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <p>
            {isZh
              ? '说明：以上报告均由自动化历法计算与软件流程生成，不含人工咨询或未来结果预测，仅供个人自我反思、东方文化学习与娱乐参考。'
              : 'Disclosure: Reports are generated automatically by deterministic astronomical calculations and software templates—no human consultation or future predictions. For personal reflection, cultural education, and entertainment purposes only.'}
          </p>
          <div className="flex items-center gap-3 shrink-0 font-medium text-[#103d36]">
            <Link href="/refund" className="underline underline-offset-2">
              {dict.footer.refundLink}
            </Link>
            <Link href="/terms" className="underline underline-offset-2">
              {dict.footer.termsLink}
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
