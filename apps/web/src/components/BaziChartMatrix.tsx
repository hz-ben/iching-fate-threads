import type { BaziChartResult, ElementEn } from '@iching/core';
import type { UiDictionary } from '@/lib/dict';
import { ELEMENT_ZH, type Locale } from '@/lib/i18n';

const ELEMENT_ORDER: ElementEn[] = ['Wood', 'Fire', 'Earth', 'Metal', 'Water'];

const ELEMENT_BAR_STYLE: Record<ElementEn, { bar: string; badge: string; text: string }> = {
  Wood: { bar: '#2d5a4c', badge: '#eef3f1', text: '#1c3b31' },
  Fire: { bar: '#a43d27', badge: '#f9eeeb', text: '#7d2a18' },
  Earth: { bar: '#8f6b32', badge: '#f6f1e6', text: '#694d1f' },
  Metal: { bar: '#4a5560', badge: '#eff1f3', text: '#2e363e' },
  Water: { bar: '#1f445c', badge: '#ebf1f5', text: '#142f42' },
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
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
      {pillars.map((p, idx) => {
        if (!p) {
          return (
            <div
              key={pillarLabels[idx]}
              className="report-avoid-break border border-dashed border-black/25 bg-[#f7f7f5] p-5 text-center flex flex-col justify-center"
            >
              <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-black/50">
                {pillarLabels[idx]}
              </div>
              <div className="font-serif-editorial text-2xl text-black/40 my-2">? ?</div>
              <div className="text-xs text-black/50">{dict.pillars.omitted}</div>
            </div>
          );
        }

        const isDay = p.position === 'day';
        return (
          <div
            key={p.position}
            className={`report-avoid-break report-print-color border p-5 text-center flex flex-col justify-between ${
              isDay
                ? 'border-[#1e2126] surface-ink-dark text-white'
                : 'border-[#1a1d21]/12 bg-white/85 backdrop-blur-[2px] text-[#1a1d21]'
            }`}
          >
            <div>
              <div
                className={`text-[10px] font-mono uppercase tracking-[0.14em] ${
                  isDay ? 'text-white/60' : 'text-black/50'
                }`}
              >
                {pillarLabels[idx]}
              </div>
              <div
                className={`text-3xl font-normal my-2 font-serif-editorial ${
                  isDay ? 'text-white' : 'text-black'
                }`}
              >
                {p.ganZhi}
              </div>
              <div className={`text-xs font-medium ${isDay ? 'text-white/90' : 'text-black/85'}`}>
                {locale === 'zh' ? `${p.stemZh}（${ELEMENT_ZH[p.stemElement]}）` : p.stemEn}
              </div>
              <div className={`text-xs mt-0.5 ${isDay ? 'text-white/65' : 'text-black/55'}`}>
                {locale === 'zh' ? `${p.branchZh}（${ELEMENT_ZH[p.branchElement]}）` : p.branchEn}
              </div>
              <div
                className={`mt-2.5 inline-block px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider border ${
                  isDay
                    ? 'border-white/25 bg-white/10 text-white'
                    : 'border-black/15 bg-[#f7f7f5] text-black/75'
                }`}
              >
                {locale === 'zh' ? p.tenGodZh : p.tenGodEn}
              </div>
            </div>

            {showExtendedDetails && (
              <div
                className={`mt-4 pt-3 border-t text-left space-y-1 text-[11px] ${
                  isDay
                    ? 'border-white/15 text-white/70'
                    : 'border-black/10 text-black/60'
                }`}
              >
                <div>
                  <span className={`font-semibold ${isDay ? 'text-white' : 'text-black'}`}>
                    {dict.chart.hiddenStemsLabel}:{' '}
                  </span>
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
                    <span className={`font-semibold ${isDay ? 'text-white' : 'text-black'}`}>
                      {dict.chart.naYinLabel}:{' '}
                    </span>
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
    <div className="report-avoid-break bg-white/85 backdrop-blur-[2px] border border-[#1a1d21]/12 p-6 space-y-5">
      <div className="flex justify-between items-baseline flex-wrap gap-2">
        <h2 className="font-serif-editorial text-xl font-normal text-black">
          {title ??
            (locale === 'zh'
              ? `明面五行数量分布（共 ${visibleCharacters} 字）`
              : `Visible Five Elements Distribution (${visibleCharacters} Characters)`)}
        </h2>
        <span className="text-xs text-black/50">{dict.chart.fiveElementsNote}</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
        {ELEMENT_ORDER.map((el) => {
          const count = counts[el] ?? 0;
          const pct = Math.round((count / denom) * 100);
          const palette = ELEMENT_BAR_STYLE[el];
          return (
            <div
              key={el}
              className="report-print-color border border-black/10 bg-[#fafaf8] p-3.5 space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <span
                  className="inline-block px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider font-semibold"
                  style={{ backgroundColor: palette.badge, color: palette.text }}
                >
                  {dict.elements[el]}
                </span>
                <span className="text-xs font-mono text-black/50">{pct}%</span>
              </div>
              <div className="flex items-baseline justify-between">
                <span className="font-serif-editorial text-2xl text-black">{count}</span>
                <span className="text-[11px] font-mono text-black/45">/ {visibleCharacters}</span>
              </div>
              <div className="h-1.5 w-full bg-black/10 overflow-hidden">
                <div
                  className="report-print-color h-full transition-all"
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
