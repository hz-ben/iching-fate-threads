import type { BaziChartResult, ElementEn } from '@iching/core';
import type { UiDictionary } from '@/lib/dict';
import { ELEMENT_ZH, type Locale } from '@/lib/i18n';

const ELEMENT_ORDER: ElementEn[] = ['Wood', 'Fire', 'Earth', 'Metal', 'Water'];

const ELEMENT_BAR_STYLE: Record<ElementEn, { bar: string; badge: string; text: string }> = {
  Wood: { bar: '#156357', badge: '#e4ede5', text: '#104d40' },
  Fire: { bar: '#a43d27', badge: '#fbeae6', text: '#8e2f1b' },
  Earth: { bar: '#9a6b28', badge: '#f5e9d8', text: '#7a4d12' },
  Metal: { bar: '#4e636a', badge: '#e9eef0', text: '#35484e' },
  Water: { bar: '#1c4f6d', badge: '#e3edf4', text: '#163f58' },
};

export function BaziPillarGrid({
  chart,
  locale,
  dict,
  showExtendedDetails = true,
}: {
  chart: BaziChartResult;
  locale: Locale;
  dict: UiDictionary;
  showExtendedDetails?: boolean;
}) {
  const pillars = [chart.pillars.year, chart.pillars.month, chart.pillars.day, chart.pillars.hour];
  const pillarLabels =
    locale === 'zh'
      ? [dict.pillars.year, dict.pillars.month, `${dict.pillars.day}（${dict.chart.dayMasterLabel}）`, dict.pillars.hour]
      : ['Year Pillar', 'Month Pillar', 'Day Pillar (Self)', 'Hour Pillar'];

  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
      {pillars.map((p, idx) => {
        if (!p) {
          return (
            <div
              key={pillarLabels[idx]}
              className="report-avoid-break rounded-xl border border-dashed border-[#b9c5bc] bg-[#efece3] p-4 text-center flex flex-col justify-center"
            >
              <div className="text-[11px] uppercase tracking-wider text-[#627871] font-semibold">
                {pillarLabels[idx]}
              </div>
              <div className="text-2xl font-bold text-[#6c7b75] my-1.5">? ?</div>
              <div className="text-xs text-[#627871]">{dict.pillars.omitted}</div>
            </div>
          );
        }

        const isDay = p.position === 'day';
        return (
          <div
            key={p.position}
            className={`report-avoid-break report-print-color rounded-xl border p-4 text-center flex flex-col justify-between ${
              isDay ? 'border-[#156357] bg-[#e9f2ec]' : 'border-[#d6ded7] bg-[#fffefa]'
            }`}
          >
            <div>
              <div className="text-[11px] uppercase tracking-wider text-[#536962] font-semibold">
                {pillarLabels[idx]}
              </div>
              <div className="text-2xl font-bold text-[#103d36] my-1 font-serif-editorial">{p.ganZhi}</div>
              <div className="text-xs font-medium text-[#213933]">
                {locale === 'zh' ? `${p.stemZh}（${ELEMENT_ZH[p.stemElement]}）` : p.stemEn}
              </div>
              <div className="text-xs text-[#536962]">{locale === 'zh' ? `${p.branchZh}（${ELEMENT_ZH[p.branchElement]}）` : p.branchEn}</div>
              <div className="mt-2 inline-block rounded bg-[#f4f0e5] px-2 py-0.5 text-[11px] font-medium text-[#7a4d12]">
                {locale === 'zh' ? p.tenGodZh : p.tenGodEn}
              </div>
            </div>

            {showExtendedDetails && (
              <div className="mt-3 pt-2.5 border-t border-[#dde4dd] text-left space-y-1 text-[11px] text-[#49675d]">
                <div>
                  <span className="font-semibold text-[#213933]">{dict.chart.hiddenStemsLabel}: </span>
                  {p.hiddenStems
                    .map((h) =>
                      locale === 'zh'
                        ? `${h.stemZh}(${h.tenGodZh})`
                        : `${h.stemEn.split('(')[0].trim()}(${h.tenGodEn.split('(')[0].trim()})`,
                    )
                    .join(' · ')}
                </div>
                {p.naYin && (
                  <div>
                    <span className="font-semibold text-[#213933]">{dict.chart.naYinLabel}: </span>
                    <span>{p.naYin}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function FiveElementsBars({
  counts,
  visibleCharacters,
  locale,
  dict,
  title,
}: {
  counts: Record<ElementEn, number>;
  visibleCharacters: number;
  locale: Locale;
  dict: UiDictionary;
  title?: string;
}) {
  const denom = Math.max(visibleCharacters, 1);

  return (
    <div className="report-avoid-break bg-[#fffefa] border border-[#d6ded7] rounded-xl p-5 space-y-4">
      <div className="flex justify-between items-baseline flex-wrap gap-2">
        <h2 className="text-lg font-bold text-[#103d36]">
          {title ??
            (locale === 'zh'
              ? `明面五行数量分布（共 ${visibleCharacters} 字）`
              : `Visible Five Elements Distribution (${visibleCharacters} Characters)`)}
        </h2>
        <span className="text-xs text-[#536962]">{dict.chart.fiveElementsNote}</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
        {ELEMENT_ORDER.map((el) => {
          const count = counts[el] ?? 0;
          const pct = Math.round((count / denom) * 100);
          const palette = ELEMENT_BAR_STYLE[el];
          return (
            <div
              key={el}
              className="report-print-color rounded-lg border border-[#e3e8e2] bg-[#f8f6f0] p-3 space-y-2"
            >
              <div className="flex items-center justify-between">
                <span
                  className="inline-block rounded px-2 py-0.5 text-[11px] font-semibold"
                  style={{ backgroundColor: palette.badge, color: palette.text }}
                >
                  {dict.elements[el]}
                </span>
                <span className="text-xs text-[#536962]">{pct}%</span>
              </div>
              <div className="flex items-baseline justify-between">
                <span className="text-2xl font-bold text-[#103d36]">{count}</span>
                <span className="text-[11px] text-[#627871]">/ {visibleCharacters}</span>
              </div>
              <div className="h-2 w-full rounded-full bg-[#e4e7e2] overflow-hidden">
                <div
                  className="report-print-color h-full rounded-full transition-all"
                  style={{
                    width: `${Math.max(pct, count > 0 ? 8 : 0)}%`,
                    backgroundColor: palette.bar,
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
