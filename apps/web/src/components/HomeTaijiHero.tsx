'use client';

import Link from 'next/link';
import { useState } from 'react';
import { InkWashBackdrop } from '@/components/InkWashBackdrop';
import { useLocale } from '@/components/LocaleProvider';
import { TaijiEmblem } from '@/components/TaijiEmblem';

export function HomeTaijiHero() {
  const { locale } = useLocale();
  const zh = locale === 'zh';
  const [philosophyOpen, setPhilosophyOpen] = useState(false);

  function scrollToChartBand() {
    const el = document.getElementById('birth-chart-band');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return (
    <section className="surface-paper-ink bg-editorial-grid-soft text-[#1f1c19] pt-16 sm:pt-24 pb-0 px-6 sm:px-10 text-center relative overflow-x-clip">
      <InkWashBackdrop variant="light" />
      <div className="relative z-10 max-w-3xl mx-auto space-y-6">
        <div className="text-[11px] font-mono uppercase tracking-[0.22em] text-[#575049]/80">
          {zh
            ? '真太阳时五行历法 · 古典易经 · 文化与自我反思'
            : 'TRUE-SOLAR FIVE ELEMENTS · CLASSICAL I CHING · SELF-REFLECTION'}
        </div>

        <h1 className="font-serif-editorial text-4xl sm:text-6xl font-normal tracking-tight leading-[1.12] text-[#1f1c19]">
          {zh
            ? '于喧嚣之外，观己心象'
            : 'A quiet mirror for the patterns beneath your life.'}
        </h1>

        <p className="text-sm sm:text-base text-[#524c45] max-w-xl mx-auto leading-[1.85]">
          {zh
            ? '结合精确天文历法与三千年东方象征体系，不谈宿命吉凶，也不替你做决定——只提供一套清晰、冷静的自我观察语言。'
            : 'Deterministic astronomical charts and classical hexagrams—stripped of superstition, built to help you reflect calmly on your temperament and timing.'}
        </p>

        <div className="flex flex-wrap items-center justify-center gap-6 pt-3 text-xs font-mono uppercase tracking-[0.16em]">
          <button
            type="button"
            onClick={scrollToChartBand}
            className="surface-ink-button px-7 py-3.5 text-[#faf8f5] cursor-pointer shadow-xs"
          >
            {zh ? '开始免费排盘' : 'GET YOUR FREE CHART'}
          </button>
          <Link
            href="/iching"
            className="text-[#26231f] border-b border-[#26231f]/70 pb-1 hover:opacity-60 transition-opacity"
          >
            {zh ? '易经一事一问' : 'I CHING REFLECTION'} →
          </Link>
        </div>
      </div>

      {/* Centered Taiji emblem straddling the Xuan-paper-to-ink boundary; click toggles 60s Philosophy Primer */}
      <div className="mt-14 sm:mt-16 -mb-24 sm:-mb-28 relative z-10 flex flex-col items-center">
        <button
          type="button"
          onClick={() => setPhilosophyOpen((open) => !open)}
          aria-expanded={philosophyOpen}
          aria-controls="taiji-philosophy-primer"
          className="group relative flex flex-col items-center focus:outline-none cursor-pointer"
          title={
            philosophyOpen
              ? zh ? '再次点击太极收起哲学科普' : 'Click the Taiji again to close'
              : zh ? '点击太极，60 秒了解底层东方哲学' : 'Click the Taiji for a 60-second philosophy primer'
          }
        >
          <div className="rounded-full bg-[#faf8f5]/95 p-3 shadow-[0_14px_38px_rgba(35,30,24,0.12)] ring-1 ring-[#23201d]/10 transition-transform duration-300 group-hover:scale-[1.03] group-focus-visible:ring-2 group-focus-visible:ring-[#23201d]">
            <TaijiEmblem
              mode={philosophyOpen ? 'casting' : 'breathing'}
              size={224}
              surface="light"
            />
          </div>
          <span className="mt-3 inline-block px-3.5 py-1 bg-[#faf8f5]/95 border border-[#23201d]/18 text-[10px] font-mono uppercase tracking-[0.16em] text-[#2b2723] group-hover:bg-[#27231f] group-hover:text-[#faf8f5] transition-colors shadow-xs">
            {philosophyOpen
              ? zh ? '再次点击太极 · 收起科普' : 'TAP TAIJI AGAIN · CLOSE'
              : zh ? '轻触太极 · 60 秒底层哲学科普' : 'TAP TAIJI · 60-SEC PHILOSOPHY PRIMER'}
          </span>
        </button>

        {philosophyOpen && (
          <div
            id="taiji-philosophy-primer"
            className="mt-6 w-full max-w-4xl bg-[#fffefd]/95 backdrop-blur-xs text-[#1f1c19] border border-[#23201d]/20 text-left shadow-[0_24px_60px_rgba(35,30,24,0.14)]"
          >
            <div className="px-6 sm:px-8 py-5 border-b border-black/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-1">
                <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-black/50">
                  {zh
                    ? '入门导读 · 写给初次接触东方哲学的你'
                    : 'FIELD GUIDE · EASTERN PHILOSOPHY IN 60 SECONDS'}
                </div>
                <h2 className="font-serif-editorial text-xl sm:text-2xl font-normal text-black">
                  {zh
                    ? '不是神秘宿命，而是一套观察“变化”的自然语言'
                    : 'Not fixed predictions. A natural language for observing change.'}
                </h2>
              </div>
              <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-black/45 shrink-0">
                {zh ? '再次点击上方太极可收起' : 'CLICK TAIJI ABOVE TO HIDE'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-black/10">
              <div className="divide-y divide-black/10">
                <div className="p-6 sm:p-7 space-y-2">
                  <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-black/50">
                    {zh ? '01 · 阴阳（YIN & YANG）' : '01 · YIN & YANG — RHYTHM, NOT GOOD VS. EVIL'}
                  </div>
                  <h3 className="font-serif-editorial text-lg text-black">
                    {zh ? '对立不是冲突，而是呼吸的节律' : 'Opposites that complete each other'}
                  </h3>
                  <p className="text-xs sm:text-sm text-black/65 leading-[1.8]">
                    {zh
                      ? '阴与阳并非“好与坏”，而是如同吸气与呼气、静思与行动。太极图中的两个小圆点提醒我们：极静中藏着动念，极忙中也需要留白。'
                      : 'Yin and Yang are not moral opposites—they are complementary rhythms, like inhaling and exhaling, rest and motion. The two dots inside the Taiji mean every peak already holds the seed of its turn.'}
                  </p>
                </div>

                <div className="p-6 sm:p-7 space-y-2">
                  <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-black/50">
                    {zh ? '02 · 五行（FIVE ELEMENTS）' : '02 · FIVE ELEMENTS — FIVE MODES OF ENERGY'}
                  </div>
                  <h3 className="font-serif-editorial text-lg text-black">
                    {zh ? '木火土金水，是五种流动的状态' : 'Wood, Fire, Earth, Metal, Water as motion'}
                  </h3>
                  <p className="text-xs sm:text-sm text-black/65 leading-[1.8]">
                    {zh
                      ? '五行不是静态物质，而是能量的五种阶段：木是生长、火是表达、土是承托、金是边界与决断、水是沉淀与洞察。它们像四季一样彼此滋养与制衡。'
                      : 'Rather than literal materials, the Five Elements describe how energy moves: Wood grows, Fire expresses, Earth stabilizes, Metal refines boundaries, and Water reflects. They cycle and balance each other like seasons.'}
                  </p>
                </div>
              </div>

              <div className="divide-y divide-black/10">
                <div className="p-6 sm:p-7 space-y-2">
                  <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-black/50">
                    {zh ? '03 · 八字（BAZI / FOUR PILLARS）' : '03 · BAZI — YOUR SEASONAL SNAPSHOT'}
                  </div>
                  <h3 className="font-serif-editorial text-lg text-black">
                    {zh ? '记录你出生那一刻的太阳季节' : 'The elemental weather of the hour you arrived'}
                  </h3>
                  <p className="text-xs sm:text-sm text-black/65 leading-[1.8]">
                    {zh
                      ? '八字通过你出生的年、月、日、时（依真太阳时校准），描绘出你自带的五行底色。它不决定你的上限，但能帮你看见自己最顺手的方式与容易耗竭的盲区。'
                      : 'Using your birth year, month, day, and true-solar hour, BaZi maps the seasonal balance present at your arrival. It does not dictate your outcome—it shows your natural defaults and where you tend to overcompensate.'}
                  </p>
                </div>

                <div className="p-6 sm:p-7 space-y-2">
                  <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-black/50">
                    {zh ? '04 · 易经（THE I CHING）' : '04 · I CHING — 64 ARCHETYPES OF CHANGE'}
                  </div>
                  <h3 className="font-serif-editorial text-lg text-black">
                    {zh ? '三千年前的“变化”心理图谱' : 'A 3,000-year-old mirror for transitions'}
                  </h3>
                  <p className="text-xs sm:text-sm text-black/65 leading-[1.8]">
                    {zh
                      ? '由阴爻与阳爻叠出的六十四卦，描绘了人生与自然中 64 种典型处境。问卦不是交出主动权，而是在犹豫时借一面古典之镜，看清正在悄然变化的变量。'
                      : 'Built from six broken (Yin) or solid (Yang) lines, the 64 hexagrams map archetypal life transitions. Consulting the I Ching is a way to pause, name the moment you are in, and notice what is already shifting.'}
                  </p>
                </div>
              </div>
            </div>

            <div className="px-6 sm:px-8 py-4 bg-[#f7f7f5] border-t border-black/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <span className="text-black/65">
                {zh
                  ? '一句话总结：八字帮你看懂“自己是谁”，易经帮你看清“此刻怎么走”。'
                  : 'In short: BaZi helps you explore your enduring pattern; the I Ching helps you reflect on a single moment.'}
              </span>
              <button
                type="button"
                onClick={() => {
                  setPhilosophyOpen(false);
                  scrollToChartBand();
                }}
                className="font-mono uppercase tracking-[0.14em] text-black underline underline-offset-4 hover:opacity-60 cursor-pointer shrink-0"
              >
                {zh ? '收起并开始体验' : 'CLOSE & TRY IT'} →
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
