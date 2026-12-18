import { BirthChartForm } from '@/components/BirthChartForm';
import { getDictionary } from '@/lib/dict';
import { getServerLocale } from '@/lib/i18n';

export default async function HomePage() {
  const locale = await getServerLocale();
  const dict = getDictionary(locale);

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
    </div>
  );
}
