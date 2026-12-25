'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useLocale } from '@/components/LocaleProvider';
import { REPORT_PRODUCTS } from '@/lib/products';

export function HomeDossierPreview() {
  const { locale, dict } = useLocale();
  const zh = locale === 'zh';
  const [active, setActive] = useState<'natal' | 'almanac'>('natal');

  const natal = REPORT_PRODUCTS.natal_blueprint;
  const almanac = REPORT_PRODUCTS.timing_almanac;
  const isNatal = active === 'natal';

  function scrollToChartBand() {
    const el = document.getElementById('birth-chart-band');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return (
    <section className="border-t border-[#23201d]/10">
      <div className="max-w-5xl mx-auto px-6 sm:px-10 py-24 sm:py-28 space-y-12">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6">
          <div className="space-y-3 max-w-xl">
            <div className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#575049]/80">
              {zh
                ? '03 · 自动化数字软件 · 可选深度典籍（一次性买断）'
                : '03 · AUTOMATED DIGITAL SOFTWARE · OPTIONAL DOSSIERS (ONE-TIME)'}
            </div>
            <h2 className="font-serif-editorial text-3xl sm:text-4xl font-normal text-[#1f1c19]">
              {zh
                ? '先免费排盘观象，再按需收藏属于自己的完整典籍'
                : 'Explore your free chart first. Unlock a dossier only if it resonates.'}
            </h2>
            <p className="text-sm text-[#524c45] leading-relaxed">
              {zh
                ? '无订阅陷阱，一次性买断。交付方式：在线阅读 + 可打印 A4 PDF + 邮箱找回链接。'
                : 'One-time purchase, no recurring subscriptions. Delivery: Instant web reader + A4 PDF print + email Magic Link.'}
            </p>
          </div>

          <div className="inline-flex border border-[#23201d]/18 bg-[#fffefd]/70 text-[11px] font-mono uppercase tracking-[0.14em] shrink-0">
            <button
              type="button"
              onClick={() => setActive('natal')}
              className={`px-4 py-2.5 transition-colors cursor-pointer ${
                isNatal ? 'surface-ink-button text-[#faf8f5]' : 'text-[#524c45] hover:text-[#1f1c19]'
              }`}
            >
              {zh ? `${natal.nameZh} · ${natal.priceLabel} USD` : `NATAL · ${natal.priceLabel} USD`}
            </button>
            <button
              type="button"
              onClick={() => setActive('almanac')}
              className={`px-4 py-2.5 transition-colors cursor-pointer ${
                !isNatal ? 'surface-ink-button text-[#faf8f5]' : 'text-[#524c45] hover:text-[#1f1c19]'
              }`}
            >
              {zh ? `${almanac.nameZh} · ${almanac.priceLabel} USD` : `ALMANAC · ${almanac.priceLabel} USD`}
            </button>
          </div>
        </div>

        {/* Interactive pine-soot ink cover / Xuan-paper page dossier preview */}
        <div className="grid grid-cols-1 md:grid-cols-12 border border-[#23201d]/12 bg-[#fffefd]/80 backdrop-blur-[2px] shadow-[0_8px_28px_rgba(35,30,24,0.04)]">
          <div className="md:col-span-5 surface-ink-dark text-[#f7f4ef] p-8 sm:p-10 flex flex-col justify-between min-h-[280px]">
            <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.2em] text-[#e8e1d7]/55">
              <span>{isNatal ? 'VOLUME I · 7 CHAPTERS' : 'VOLUME II · 12 SOLAR TERMS'}</span>
              <span>A4 PDF + WEB</span>
            </div>
            <div className="my-8 space-y-3">
              <div className="text-3xl" aria-hidden="true">
                {isNatal ? '䷀' : '䷊'}
              </div>
              <h3 className="font-serif-editorial text-2xl font-normal">
                {isNatal
                  ? zh ? natal.nameZh : natal.nameEn
                  : zh ? almanac.nameZh : almanac.nameEn}
              </h3>
              <p className="text-xs text-[#e8e1d7]/70 leading-relaxed">
                {isNatal ? dict.chart.paidCardDesc : dict.chart.almanacCardDesc}
              </p>
            </div>
            <div className="text-sm font-mono text-[#f7f4ef]">
              {isNatal ? `${natal.priceLabel} USD` : `${almanac.priceLabel} USD`}{' '}
              <span className="text-[#e8e1d7]/55 text-xs">
                · {zh ? '一次性买断' : 'One-Time Purchase'}
              </span>
            </div>
          </div>

          <div className="md:col-span-7 p-8 sm:p-10 flex flex-col justify-between space-y-6">
            <div className="space-y-4">
              <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-[#575049]/75">
                {zh ? '样章节选与包含内容' : 'EXCERPT PREVIEW & WHAT IS INCLUDED'}
              </div>
              <h4 className="font-serif-editorial text-xl text-[#1f1c19]">
                {isNatal
                  ? zh ? '第三章 · 关系边界与情绪耗散' : 'Chapter III · Relational Boundaries & Quiet Burnout'
                  : zh ? '冬至月令 · 敛锋蓄势之期' : 'Winter Solstice · A Month for Quiet Calibration'}
              </h4>
              <p className="text-sm sm:text-base text-[#46403a] leading-[1.85]">
                {isNatal
                  ? zh
                    ? '“原局土厚而水微，使你天生擅长承接混乱、安抚他人，却极少把自己的疲惫摆在台面上。学会在情绪满溢前说‘我现在需要留白’，是你十年周期中最重要的自我照料功课。”'
                    : '“With dense Earth and subtle Water, you naturally stabilize chaos for everyone around you while leaving your own exhaustion unspoken. Learning to pause before depletion is your core reflection this cycle.”'
                  : zh
                    ? '“本月水气当令，外界节奏放缓，反而是你整理旧项目、校准明年方向的黄金窗口。不必急于表态，待立春木气生发后再做大决定。”'
                    : '“As Water peaks and external momentum slows, use this month to close open loops rather than forcing a new launch. Clarity sharpens once Spring begins.”'}
              </p>

              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 pt-2 text-xs text-[#524c45] list-disc pl-4">
                {(isNatal ? dict.chart.dossierFeatures : dict.chart.almanacFeatures).map((feat) => (
                  <li key={feat}>{feat}</li>
                ))}
              </ul>
            </div>

            <div className="pt-4 border-t border-[#23201d]/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <span className="text-[#575049]/80">
                {zh
                  ? `两款可选：${natal.nameZh} ${natal.priceLabel} USD / ${almanac.nameZh} ${almanac.priceLabel} USD`
                  : `Both options: Natal Blueprint ${natal.priceLabel} USD · Timing Almanac ${almanac.priceLabel} USD`}
              </span>
              <button
                type="button"
                onClick={scrollToChartBand}
                className="font-mono uppercase tracking-[0.14em] text-[#26231f] underline underline-offset-4 hover:opacity-60 cursor-pointer shrink-0"
              >
                {zh ? '先免费排盘' : 'START FREE CHART'} →
              </button>
            </div>
          </div>
        </div>

        {/* Transparent software disclosure bar (preserved for payment compliance) */}
        <div className="border border-[#23201d]/10 bg-[#f3efe8]/75 px-5 py-3.5 text-xs text-[#524c45] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="leading-relaxed">
            {zh
              ? '说明：以上报告均由自动化历法计算与软件流程生成，不含人工咨询或未来结果预测，仅供个人自我反思、东方文化学习与娱乐参考。'
              : 'Disclosure: Reports are generated automatically by deterministic astronomical calculations and software templates—no human consultation or future predictions. For personal reflection, cultural education, and entertainment purposes only.'}
          </p>
          <div className="flex items-center gap-4 shrink-0 font-mono text-[11px] uppercase tracking-[0.1em] text-[#26231f]">
            <Link href="/refund" className="underline underline-offset-4 hover:opacity-60">
              {dict.footer.refundLink}
            </Link>
            <Link href="/terms" className="underline underline-offset-4 hover:opacity-60">
              {dict.footer.termsLink}
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
