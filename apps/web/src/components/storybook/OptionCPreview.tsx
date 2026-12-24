'use client';

import React, { useState } from 'react';
import { ArrowRight, RotateCw, Sparkles } from 'lucide-react';
import { TaijiEmblem, type TaijiMode } from '@/components/TaijiEmblem';

type StoryId = 'full' | 'taiji' | 'input' | 'iching' | 'editorial';
type ViewportMode = 'desktop' | 'mobile';
type Lang = 'zh' | 'en';

const STORIES: { id: StoryId; zh: string; en: string }[] = [
  { id: 'full', zh: '01 · 完整首页（Co-Star 节奏）', en: '01 · Full Landing' },
  { id: 'taiji', zh: '02 · 太极图腾', en: '02 · Taiji Emblem' },
  { id: 'input', zh: '03 · 黑色排盘输入带', en: '03 · Black Input Band' },
  { id: 'iching', zh: '04 · 黑色易经起卦台', en: '04 · Black I Ching Band' },
  { id: 'editorial', zh: '05 · 白色讲解与对话区', en: '05 · Editorial & Chat' },
];

const SAMPLE_LINES = [
  { pos: 6, yang: false, changing: false, labelZh: '上六 · 阴', labelEn: 'LINE 6 · YIN' },
  { pos: 5, yang: true, changing: true, labelZh: '九五 · 阳动', labelEn: 'LINE 5 · CHANGING' },
  { pos: 4, yang: true, changing: false, labelZh: '九四 · 阳', labelEn: 'LINE 4 · YANG' },
  { pos: 3, yang: false, changing: false, labelZh: '六三 · 阴', labelEn: 'LINE 3 · YIN' },
  { pos: 2, yang: true, changing: false, labelZh: '九二 · 阳', labelEn: 'LINE 2 · YANG' },
  { pos: 1, yang: true, changing: false, labelZh: '初九 · 阳', labelEn: 'LINE 1 · YANG' },
];

export function OptionCPreview() {
  const [story, setStory] = useState<StoryId>('full');
  const [viewport, setViewport] = useState<ViewportMode>('desktop');
  const [lang, setLang] = useState<Lang>('zh');

  // Interactive states
  const [activeActionTab, setActiveActionTab] = useState<'bazi' | 'iching'>('bazi');
  const [taijiMode, setTaijiMode] = useState<TaijiMode>('breathing');
  const [philosophyOpen, setPhilosophyOpen] = useState(false);
  const [city, setCity] = useState('Shanghai');
  const [birthDate, setBirthDate] = useState('1994-06-15');
  const [birthTime, setBirthTime] = useState('14:30');
  const [timeMode, setTimeMode] = useState<'exact' | 'range' | 'unknown'>('exact');
  const [question, setQuestion] = useState('');
  const [revealedCount, setRevealedCount] = useState(4);
  const [activeDossier, setActiveDossier] = useState<'natal' | 'almanac'>('natal');

  const zh = lang === 'zh';

  // Co-Star style ultra-faint architectural grid on white canvas
  const lightGridStyle: React.CSSProperties = {
    backgroundImage:
      'linear-gradient(to right, rgba(17,17,17,0.045) 1px, transparent 1px), linear-gradient(to bottom, rgba(17,17,17,0.045) 1px, transparent 1px)',
    backgroundSize: '64px 64px',
  };

  function scrollToActionBand(tab: 'bazi' | 'iching') {
    setActiveActionTab(tab);
    const el = document.getElementById('storybook-black-action-band');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function renderHeader() {
    return (
      <header className="bg-white/95 backdrop-blur-xs border-b border-black/10 sticky top-0 z-20">
        <div className="max-w-5xl mx-auto px-6 sm:px-10 h-16 flex items-center justify-between gap-4">
          <a href="#top" className="font-serif-editorial text-xl tracking-tight text-black font-normal">
            {zh ? '太极 · 易象' : 'Tao — I Ching'}
          </a>
          <nav className="flex items-center gap-6 text-[11px] font-mono uppercase tracking-[0.14em] text-black/75">
            <button
              type="button"
              onClick={() => scrollToActionBand('bazi')}
              className="hover:text-black transition-colors cursor-pointer"
            >
              {zh ? '排盘' : 'NATAL CHART'}
            </button>
            <button
              type="button"
              onClick={() => scrollToActionBand('iching')}
              className="hover:text-black transition-colors cursor-pointer"
            >
              {zh ? '占卦' : 'I CHING'}
            </button>
            <span className="hidden sm:inline hover:text-black cursor-pointer">
              {zh ? '典籍' : 'DOSSIERS'}
            </span>
            <span className="hidden sm:inline hover:text-black cursor-pointer">
              {zh ? '找回' : 'RECOVER'}
            </span>
            <button
              type="button"
              onClick={() => setLang(zh ? 'en' : 'zh')}
              className="border border-black/25 px-2.5 py-0.5 text-[10px] hover:bg-black hover:text-white transition-colors cursor-pointer"
            >
              {zh ? 'EN' : '中文'}
            </button>
          </nav>
        </div>
      </header>
    );
  }

  /**
   * Full-bleed BLACK band: Primary interactive input (BaZi Mad-Libs + I Ching Casting).
   * Echoes Co-Star's stark black form band for maximum focus and ritual gravity.
   */
  function renderBlackActionBand(forceTab?: 'bazi' | 'iching') {
    const tab = forceTab ?? activeActionTab;
    return (
      <section
        id="storybook-black-action-band"
        className="bg-[#0e0f12] text-white py-20 sm:py-28 px-6 sm:px-10"
      >
        <div className="max-w-4xl mx-auto space-y-12">
          {/* Header & mode switch */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 border-b border-white/15 pb-6">
            <div className="space-y-2">
              <div className="text-[11px] font-mono uppercase tracking-[0.2em] text-white/50">
                {tab === 'bazi'
                  ? zh ? '核心入口 · 真太阳时八字排盘' : 'BEGIN · TRUE-SOLAR BIRTH CHART'
                  : zh ? '核心入口 · 易经六爻占卜' : 'BEGIN · SIX-LINE I CHING CAST'}
              </div>
              <h2 className="font-serif-editorial text-2xl sm:text-4xl font-normal tracking-tight">
                {tab === 'bazi'
                  ? zh ? '输入你的出生坐标，生成五行命盘' : 'Enter your coordinates to cast your natal chart.'
                  : zh ? '静心写下一件事，掷出此刻的卦象' : 'Hold one question in mind and cast the lines.'}
              </h2>
            </div>

            {!forceTab && (
              <div className="inline-flex border border-white/25 text-[11px] font-mono uppercase tracking-[0.14em] shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveActionTab('bazi')}
                  className={`px-4 py-2 transition-colors cursor-pointer ${
                    tab === 'bazi' ? 'bg-white text-black font-semibold' : 'text-white/65 hover:text-white'
                  }`}
                >
                  {zh ? '八字排盘' : 'NATAL CHART'}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveActionTab('iching')}
                  className={`px-4 py-2 transition-colors cursor-pointer ${
                    tab === 'iching' ? 'bg-white text-black font-semibold' : 'text-white/65 hover:text-white'
                  }`}
                >
                  {zh ? '易经占卦' : 'I CHING'}
                </button>
              </div>
            )}
          </div>

          {/* Tab 1: Co-Star style Mad-Libs BaZi Form */}
          {tab === 'bazi' ? (
            <div className="space-y-10">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono uppercase tracking-[0.12em]">
                <span className="text-white/45 mr-2">{zh ? '出生时间精度：' : 'TIME PRECISION:'}</span>
                {(['exact', 'range', 'unknown'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setTimeMode(m)}
                    className={`px-3 py-1 border transition-colors cursor-pointer ${
                      timeMode === m
                        ? 'border-white text-white bg-white/10'
                        : 'border-white/20 text-white/45 hover:text-white/80'
                    }`}
                  >
                    {m === 'exact'
                      ? zh ? '精确时间' : 'EXACT'
                      : m === 'range'
                        ? zh ? '大致时段' : 'TIME RANGE'
                        : zh ? '不清楚时辰' : 'UNKNOWN'}
                  </button>
                ))}
              </div>

              <div className="font-serif-editorial text-2xl sm:text-4xl leading-[1.9] text-white/90">
                {zh ? (
                  <>
                    我出生于{' '}
                    <input
                      type="text"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      aria-label="Birth city"
                      className="inline-block w-40 sm:w-52 bg-transparent border-b border-white/50 focus:border-white outline-none text-center text-white px-2 pb-1 font-sans text-xl sm:text-2xl"
                    />{' '}
                    ，在{' '}
                    <input
                      type="date"
                      value={birthDate}
                      onChange={(e) => setBirthDate(e.target.value)}
                      aria-label="Birth date"
                      className="inline-block bg-transparent border-b border-white/50 focus:border-white outline-none text-center text-white px-2 pb-1 font-sans text-lg sm:text-xl"
                    />
                    {timeMode !== 'unknown' && (
                      <>
                        {' '}
                        的{' '}
                        {timeMode === 'exact' ? (
                          <input
                            type="time"
                            value={birthTime}
                            onChange={(e) => setBirthTime(e.target.value)}
                            aria-label="Birth time"
                            className="inline-block bg-transparent border-b border-white/50 focus:border-white outline-none text-center text-white px-2 pb-1 font-sans text-lg sm:text-xl"
                          />
                        ) : (
                          <select className="inline-block bg-[#0e0f12] border-b border-white/50 text-white px-2 py-1 font-sans text-lg outline-none">
                            <option>午时前后 (11:00–13:00)</option>
                            <option>清晨 (05:00–07:00)</option>
                            <option>傍晚 (17:00–19:00)</option>
                          </select>
                        )}
                      </>
                    )}
                    。
                  </>
                ) : (
                  <>
                    I was born in{' '}
                    <input
                      type="text"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      aria-label="Birth city"
                      className="inline-block w-40 sm:w-52 bg-transparent border-b border-white/50 focus:border-white outline-none text-center text-white px-2 pb-1 font-sans text-xl sm:text-2xl"
                    />{' '}
                    on{' '}
                    <input
                      type="date"
                      value={birthDate}
                      onChange={(e) => setBirthDate(e.target.value)}
                      aria-label="Birth date"
                      className="inline-block bg-transparent border-b border-white/50 focus:border-white outline-none text-center text-white px-2 pb-1 font-sans text-lg sm:text-xl"
                    />
                    {timeMode !== 'unknown' && (
                      <>
                        {' '}
                        at{' '}
                        {timeMode === 'exact' ? (
                          <input
                            type="time"
                            value={birthTime}
                            onChange={(e) => setBirthTime(e.target.value)}
                            aria-label="Birth time"
                            className="inline-block bg-transparent border-b border-white/50 focus:border-white outline-none text-center text-white px-2 pb-1 font-sans text-lg sm:text-xl"
                          />
                        ) : (
                          <select className="inline-block bg-[#0e0f12] border-b border-white/50 text-white px-2 py-1 font-sans text-lg outline-none">
                            <option>Midday (11:00–13:00)</option>
                            <option>Dawn (05:00–07:00)</option>
                            <option>Dusk (17:00–19:00)</option>
                          </select>
                        )}
                      </>
                    )}
                    .
                  </>
                )}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6 pt-4">
                <p className="text-xs text-white/50 leading-relaxed max-w-md">
                  {zh
                    ? '免注册、免登录。系统会根据出生地经度自动校正真太阳时，精确界定节气与时柱。'
                    : 'No account required. We calibrate your birth longitude to True Solar Time for exact pillar boundaries.'}
                </p>
                <button
                  type="button"
                  className="inline-flex items-center justify-center gap-3 px-8 py-4 bg-white text-black text-xs font-mono uppercase tracking-[0.16em] font-semibold hover:bg-white/85 transition-colors cursor-pointer shrink-0"
                >
                  {zh ? '立即排盘' : 'GET YOUR CHART'}
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : (
            /* Tab 2: Stark Black I Ching Casting Ritual */
            <div className="grid grid-cols-1 md:grid-cols-12 gap-10 items-center">
              <div className="md:col-span-7 space-y-6">
                <div className="space-y-2">
                  <label className="block text-[11px] font-mono uppercase tracking-[0.16em] text-white/50">
                    {zh ? '写下你此刻真正困惑的一个问题' : 'YOUR QUESTION'}
                  </label>
                  <input
                    type="text"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder={
                      zh
                        ? '例如：接下来三个月，我应该专注深耕还是主动求变？'
                        : 'e.g. Should I stay the course or pivot this season?'
                    }
                    className="w-full bg-transparent border-b border-white/40 focus:border-white py-3 text-lg text-white placeholder:text-white/25 outline-none font-serif-editorial"
                  />
                </div>

                <div className="flex items-center gap-5 pt-2">
                  <div className="flex items-center gap-3">
                    {[1, 2, 3].map((c) => (
                      <div
                        key={c}
                        className="w-11 h-11 rounded-full border border-white/50 flex items-center justify-center"
                      >
                        <div className="w-3 h-3 border border-white/70 rotate-45" />
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setRevealedCount((n) => (n >= 6 ? 1 : n + 1))}
                    className="ml-auto inline-flex items-center gap-2.5 px-6 py-3.5 bg-white text-black text-xs font-mono uppercase tracking-[0.15em] font-semibold hover:bg-white/85 transition-colors cursor-pointer"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    {revealedCount >= 6
                      ? zh ? '重新起卦' : 'CAST AGAIN'
                      : zh ? `掷第 ${revealedCount + 1} 爻` : `TOSS LINE ${revealedCount + 1}`}
                  </button>
                </div>

                <p className="text-xs text-white/45 leading-relaxed">
                  {zh
                    ? '采用古法三枚铜钱六次投掷，自下而上成卦，自动标注动爻与变卦，并依朱熹取辞法生成反思解读。'
                    : 'Three-coin casting repeated six times from bottom to top, highlighting changing lines and the resulting hexagram.'}
                </p>
              </div>

              <div className="md:col-span-5 border border-white/15 p-6 space-y-3.5 bg-black/40">
                <div className="flex justify-between text-[10px] font-mono uppercase tracking-[0.16em] text-white/45 pb-2 border-b border-white/10">
                  <span>{zh ? '当前卦象' : 'HEXAGRAM'}</span>
                  <span>{revealedCount} / 6</span>
                </div>
                {SAMPLE_LINES.map((line) => {
                  const visible = line.pos <= revealedCount;
                  return (
                    <div
                      key={line.pos}
                      className={`flex items-center gap-3 transition-opacity duration-300 ${
                        visible ? 'opacity-100' : 'opacity-15'
                      }`}
                    >
                      <span className="w-3 text-[10px] font-mono text-white/40">{line.pos}</span>
                      <div className="flex-1 flex items-center gap-2.5 h-2.5">
                        {line.yang ? (
                          <div
                            className={`w-full h-2 ${line.changing ? 'bg-[#d9534f]' : 'bg-white'}`}
                          />
                        ) : (
                          <>
                            <div className="w-1/2 h-2 bg-white" />
                            <div className="w-1/2 h-2 bg-white" />
                          </>
                        )}
                      </div>
                      <span className="w-24 text-right text-[10px] font-mono text-white/55">
                        {visible ? (zh ? line.labelZh : line.labelEn) : '—'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </section>
    );
  }

  /**
   * White-canvas alternating editorial / teaching / chat-preview sections (Co-Star rhythm).
   */
  function renderWhiteEditorialSections() {
    return (
      <div className="bg-white text-[#111111]" style={lightGridStyle}>
        {/* Section 1: Teaching BaZi (Left visual, Right explanation) */}
        <section className="max-w-5xl mx-auto px-6 sm:px-10 py-24 sm:py-32 grid grid-cols-1 md:grid-cols-12 gap-12 md:gap-16 items-center">
          {/* Left: Minimalist monochrome Four-Pillar schematic + floating card */}
          <div className="md:col-span-6 relative">
            <div className="border border-black/15 bg-white p-8 space-y-6">
              <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.16em] text-black/45">
                <span>FOUR PILLARS · 真太阳时排盘</span>
                <span>UTC+8 · 121.47°E</span>
              </div>
              <div className="grid grid-cols-4 gap-3 text-center">
                {[
                  { p: zh ? '年柱' : 'YEAR', stem: '甲', branch: '戌', el: zh ? '木 / 土' : 'Wood/Earth' },
                  { p: zh ? '月柱' : 'MONTH', stem: '庚', branch: '午', el: zh ? '金 / 火' : 'Metal/Fire' },
                  { p: zh ? '日主' : 'DAY ★', stem: '己', branch: '酉', el: zh ? '阴土 · 本我' : 'Yin Earth', highlight: true },
                  { p: zh ? '时柱' : 'HOUR', stem: '辛', branch: '未', el: zh ? '金 / 土' : 'Metal/Earth' },
                ].map((col) => (
                  <div
                    key={col.p}
                    className={`py-4 px-2 border ${
                      col.highlight ? 'border-black bg-black text-white' : 'border-black/15 bg-white'
                    }`}
                  >
                    <div className={`text-[10px] font-mono mb-2 ${col.highlight ? 'text-white/65' : 'text-black/45'}`}>
                      {col.p}
                    </div>
                    <div className="font-serif-editorial text-2xl leading-snug">{col.stem}</div>
                    <div className="font-serif-editorial text-2xl leading-snug">{col.branch}</div>
                    <div className={`text-[10px] mt-2 ${col.highlight ? 'text-white/70' : 'text-black/50'}`}>
                      {col.el}
                    </div>
                  </div>
                ))}
              </div>
              {/* Floating Co-Star-like single insight card */}
              <div className="border border-black bg-white p-4 -mb-12 sm:ml-10 shadow-sm">
                <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-black/50 mb-1">
                  {zh ? '日主原型 · 己土' : 'DAY MASTER · YIN EARTH'}
                </div>
                <p className="font-serif-editorial text-sm leading-relaxed text-black/85">
                  {zh
                    ? '“你习惯在沉默中承托秩序，而不是靠喧哗证明自己。真正的内耗，往往来自把不属于你的责任也揽入怀中。”'
                    : '“You hold structure quietly rather than commanding attention. Your fatigue rarely comes from weakness—it comes from carrying what was never yours.”'}
                </p>
              </div>
            </div>
          </div>

          {/* Right: Calm teaching / explanatory prose */}
          <div className="md:col-span-6 space-y-6 pt-6 md:pt-0">
            <div className="text-[11px] font-mono uppercase tracking-[0.18em] text-black/45">
              {zh ? '01 · 什么是八字五行' : '01 · UNDERSTAND YOUR BIRTH CHART'}
            </div>
            <h2 className="font-serif-editorial text-3xl sm:text-4xl font-normal leading-tight text-black">
              {zh ? '不是宿命判决，而是你的出厂能量说明书' : 'Not a fixed fate. A map of your elemental temperament.'}
            </h2>
            <p className="text-sm sm:text-base text-black/65 leading-[1.85]">
              {zh
                ? '八字（四柱）记录了你出生那一刻，太阳运行、节气更替与天地五行的瞬时切片。我们用确定性天文历法先算出不可篡改的真太阳时命盘，再把晦涩的“日主、十神、喜用”翻译成现代心理学语言，帮你看清自己的天赋惯性与盲区。'
                : 'BaZi captures the exact solar season and Five-Element balance of the moment you were born. We compute your chart deterministically using True Solar Time, then translate classical terms into grounded psychological language you can actually reflect on.'}
            </p>
            <button
              type="button"
              onClick={() => scrollToActionBand('bazi')}
              className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-[0.16em] text-black border-b border-black pb-1 hover:opacity-60 transition-opacity cursor-pointer"
            >
              {zh ? '免费排盘，查看我的日主' : 'CAST YOUR FREE CHART'} →
            </button>
          </div>
        </section>

        {/* Section 2: White Chat / Reflection & I Ching Teaching (Left prose, Right chat/dialogue UI) */}
        <section className="border-t border-black/10">
          <div className="max-w-5xl mx-auto px-6 sm:px-10 py-24 sm:py-32 grid grid-cols-1 md:grid-cols-12 gap-12 md:gap-16 items-center">
            {/* Left: Teaching prose */}
            <div className="md:col-span-5 space-y-6 order-2 md:order-1">
              <div className="text-[11px] font-mono uppercase tracking-[0.18em] text-black/45">
                {zh ? '02 · 易经六爻与心理对话' : '02 · I CHING & REFLECTIVE DIALOGUE'}
              </div>
              <h2 className="font-serif-editorial text-3xl sm:text-4xl font-normal leading-tight text-black">
                {zh ? '遇到拿不准的事，和三千年前的象征系统对一次话' : 'When you are caught between choices, sit with a hexagram.'}
              </h2>
              <p className="text-sm sm:text-base text-black/65 leading-[1.85]">
                {zh
                  ? '《易经》不是用来预测彩票号码的。当你陷入决策内耗，三枚铜钱六次投掷出的“本卦”与“变卦”，像一面投射镜，把你潜意识里忽略的变量摆上台面。白色对话区专注于把卦辞、爻辞转化为温和、可执行的当下提问。'
                  : 'The I Ching was never meant to strip away your agency. When you feel stuck, casting six lines surfaces the tension between where you stand (primary hexagram) and where energy is shifting (changing lines)—turning ancient imagery into a calm, structured dialogue.'}
              </p>
              <button
                type="button"
                onClick={() => scrollToActionBand('iching')}
                className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-[0.16em] text-black border-b border-black pb-1 hover:opacity-60 transition-opacity cursor-pointer"
              >
                {zh ? '去下方黑色起卦台问一卦' : 'ASK THE I CHING'} →
              </button>
            </div>

            {/* Right: Clean white-surface dialogue / reflection card */}
            <div className="md:col-span-7 order-1 md:order-2">
              <div className="border border-black/15 bg-white p-6 sm:p-8 space-y-5">
                <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.16em] text-black/45 border-b border-black/10 pb-3">
                  <span>{zh ? '对话示例 · 水风井 → 水天需' : 'DIALOGUE SAMPLE · HEXAGRAM 48 → 5'}</span>
                  <span>䷯ → ䷄</span>
                </div>

                {/* User bubble */}
                <div className="flex justify-end">
                  <div className="max-w-[85%] bg-[#f5f5f3] border border-black/10 px-4 py-3 text-sm text-black/85">
                    {zh
                      ? '“目前这份工作已经做了三年，很稳定但感觉停滞了，现在应该主动跳槽吗？”'
                      : '“I have been in the same role for three years. It is stable, yet I feel stagnant. Should I leave now?”'}
                  </div>
                </div>

                {/* Oracle reflection bubble */}
                <div className="space-y-3 border-l-2 border-black pl-4 py-1">
                  <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-black/50">
                    {zh ? '动爻提示 · 九五「井冽，寒泉食」' : 'CHANGING LINE 5 · CLEAR COLD SPRING'}
                  </div>
                  <p className="font-serif-editorial text-sm sm:text-base leading-relaxed text-black/85">
                    {zh
                      ? '井卦象征你已经挖出了一口清冽的深井——你的专业积累已经成熟，并非没有价值；变卦为“需”，提醒你此刻不需要仓促逃离，而是带着清醒的条件去等待真正匹配的汲水之人。'
                      : 'The Well tells you that your craft is already clear and drinkable—your stagnation is not a lack of readiness. Shifting into Waiting suggests you do not need to flee in haste; refine your terms and let the right timing meet you.'}
                  </p>
                  <p className="text-xs text-black/55">
                    {zh
                      ? '反思提问：如果把“离开”换成“重新谈判你的边界与角色”，会发生什么？'
                      : 'Reflection prompt: What changes if you renegotiate your scope before walking away?'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section 3: Dossiers editorial explainer on white canvas */}
        <section className="border-t border-black/10">
          <div className="max-w-5xl mx-auto px-6 sm:px-10 py-24 sm:py-28 space-y-12">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6">
              <div className="space-y-3 max-w-xl">
                <div className="text-[11px] font-mono uppercase tracking-[0.18em] text-black/45">
                  {zh ? '03 · 深度数字典籍（可选）' : '03 · OPTIONAL DIGITAL DOSSIERS'}
                </div>
                <h2 className="font-serif-editorial text-3xl sm:text-4xl font-normal text-black">
                  {zh ? '如果你喜欢免费命盘，再收藏一本属于自己的书' : 'Keep a printed-grade dossier only if the free reading resonates.'}
                </h2>
                <p className="text-sm text-black/60 leading-relaxed">
                  {zh
                    ? '无订阅陷阱，无人工推销。排盘后可按需一次性解锁，支持在线阅读与 A4 排版打印。'
                    : 'One-time purchase, zero recurring subscriptions. Instant web reader + print-ready A4 PDF.'}
                </p>
              </div>

              <div className="inline-flex border border-black/20 text-[11px] font-mono uppercase tracking-[0.14em] shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveDossier('natal')}
                  className={`px-4 py-2 transition-colors cursor-pointer ${
                    activeDossier === 'natal' ? 'bg-black text-white' : 'text-black/60 hover:text-black'
                  }`}
                >
                  {zh ? '本命典 · $19.00' : 'NATAL · $19.00'}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveDossier('almanac')}
                  className={`px-4 py-2 transition-colors cursor-pointer ${
                    activeDossier === 'almanac' ? 'bg-black text-white' : 'text-black/60 hover:text-black'
                  }`}
                >
                  {zh ? '岁时历 · $12.00' : 'ALMANAC · $12.00'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 border border-black/15 bg-white">
              <div className="md:col-span-5 bg-[#0e0f12] text-white p-8 sm:p-10 flex flex-col justify-between min-h-[260px]">
                <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-white/50">
                  {activeDossier === 'natal' ? 'VOLUME I · 7 CHAPTERS' : 'VOLUME II · 12 SOLAR TERMS'}
                </div>
                <div className="my-8 space-y-3">
                  <div className="text-3xl" aria-hidden="true">
                    {activeDossier === 'natal' ? '䷀' : '䷊'}
                  </div>
                  <h3 className="font-serif-editorial text-2xl font-normal">
                    {activeDossier === 'natal'
                      ? zh ? '《本命典》个人命盘全书' : 'The Natal Blueprint'
                      : zh ? '《岁时历》流年与十二节气月历' : 'The Timing Almanac'}
                  </h3>
                </div>
                <div className="text-xs font-mono text-white/55">
                  {activeDossier === 'natal' ? '1,900 CREDITS · $19.00 USD' : '1,200 CREDITS · $12.00 USD'}
                </div>
              </div>

              <div className="md:col-span-7 p-8 sm:p-10 flex flex-col justify-between space-y-6">
                <div className="space-y-3">
                  <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-black/45">
                    {zh ? '样章节选' : 'EXCERPT PREVIEW'}
                  </div>
                  <h4 className="font-serif-editorial text-xl text-black">
                    {activeDossier === 'natal'
                      ? zh ? '第三章 · 关系边界与情绪耗散' : 'Chapter III · Relational Boundaries & Quiet Burnout'
                      : zh ? '冬至月令 · 敛锋蓄势之期' : 'Winter Solstice · A Month for Quiet Calibration'}
                  </h4>
                  <p className="text-sm sm:text-base text-black/70 leading-[1.85]">
                    {activeDossier === 'natal'
                      ? zh
                        ? '“原局土厚而水微，使你天生擅长承接混乱、安抚他人，却极少把自己的疲惫摆在台面上。学会在情绪满溢前说‘我现在需要留白’，是你十年大运中最重要的功课。”'
                        : '“With dense Earth and subtle Water, you naturally stabilize chaos for everyone around you while leaving your own exhaustion unspoken. Learning to pause before depletion is your core lesson this decade.”'
                      : zh
                        ? '“本月水气当令，外界节奏放缓，反而是你整理旧项目、校准明年方向的黄金窗口。不必急于表态，待立春木气生发后再做大决定。”'
                        : '“As Water peaks and external momentum slows, use this month to close open loops rather than forcing a new launch. Clarity sharpens once Spring begins.”'}
                  </p>
                </div>
                <div className="pt-4 border-t border-black/10 flex items-center justify-between text-xs">
                  <span className="text-black/50">
                    {zh ? '支持 A4 PDF 导出与邮箱永久找回' : 'Includes A4 PDF print & email recovery link'}
                  </span>
                  <button
                    type="button"
                    onClick={() => scrollToActionBand('bazi')}
                    className="font-mono uppercase tracking-[0.14em] underline underline-offset-4 hover:opacity-60 cursor-pointer"
                  >
                    {zh ? '先免费排盘' : 'START FREE'} →
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#f3f3f1] text-[#111111] overflow-hidden">
      {/* Storybook Control Bar */}
      <div className="shrink-0 border-b border-black/15 bg-[#111111] text-white px-4 py-2 flex items-center justify-between gap-3 flex-wrap text-xs">
        <div className="flex items-center gap-2.5 flex-wrap">
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-white text-black font-mono text-[10px] font-semibold uppercase tracking-wider">
            <Sparkles className="w-3 h-3" />
            STORYBOOK · 方案 C v2（Co-Star 白黑节奏）
          </span>
          <div className="flex items-center gap-1 flex-wrap">
            {STORIES.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setStory(s.id)}
                className={`px-2.5 py-1 text-[11px] transition-colors cursor-pointer ${
                  story === s.id
                    ? 'bg-white text-black font-medium'
                    : 'text-white/65 hover:text-white hover:bg-white/10'
                }`}
              >
                {zh ? s.zh : s.en}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setViewport(viewport === 'desktop' ? 'mobile' : 'desktop')}
            className="px-2.5 py-1 border border-white/25 text-[11px] text-white/85 hover:border-white cursor-pointer"
          >
            {viewport === 'desktop' ? 'Desktop' : 'Mobile 390px'}
          </button>
          <button
            type="button"
            onClick={() => setLang(zh ? 'en' : 'zh')}
            className="px-2.5 py-1 border border-white/25 text-[11px] text-white cursor-pointer"
          >
            {zh ? '中文' : 'EN'}
          </button>
        </div>
      </div>

      {/* Storybook Canvas */}
      <div className="flex-1 overflow-y-auto bg-[#e5e5e2] flex justify-center">
        <div
          id="top"
          className={`w-full transition-all duration-300 bg-white text-[#111111] ${
            viewport === 'mobile'
              ? 'max-w-[390px] border-x border-black/15 shadow-2xl my-4 h-fit'
              : 'max-w-none'
          }`}
        >
          {story === 'full' && (
            <div className="flex flex-col">
              {renderHeader()}

              {/* 1. Spacious WHITE Hero with Taiji overlapping into the black manifesto band */}
              <section
                className="bg-white text-black pt-16 sm:pt-24 pb-0 px-6 sm:px-10 text-center relative"
                style={lightGridStyle}
              >
                <div className="max-w-3xl mx-auto space-y-6">
                  <div className="text-[11px] font-mono uppercase tracking-[0.22em] text-black/45">
                    {zh ? '真太阳时八字 · 易经六爻 · 自我反思' : 'TRUE-SOLAR BAZI · CLASSICAL I CHING · SELF-INQUIRY'}
                  </div>
                  <h1 className="font-serif-editorial text-4xl sm:text-6xl font-normal tracking-tight leading-[1.12] text-black">
                    {zh ? '于喧嚣之外，观己心象' : 'A quiet mirror for the patterns beneath your life.'}
                  </h1>
                  <p className="text-sm sm:text-base text-black/60 max-w-xl mx-auto leading-[1.85]">
                    {zh
                      ? '结合精确天文历法与三千年易学象征，不制造焦虑，也不替你做决定——只提供一套清晰、冷静的自我观察语言。'
                      : 'Deterministic astronomical charts and classical hexagrams—stripped of fatalism, written to help you think clearly about who you are and what season you are in.'}
                  </p>

                  <div className="flex items-center justify-center gap-6 pt-3 text-xs font-mono uppercase tracking-[0.16em]">
                    <button
                      type="button"
                      onClick={() => scrollToActionBand('bazi')}
                      className="px-7 py-3.5 bg-black text-white hover:bg-black/80 transition-colors cursor-pointer"
                    >
                      {zh ? '开始免费排盘' : 'GET YOUR CHART'}
                    </button>
                    <button
                      type="button"
                      onClick={() => scrollToActionBand('iching')}
                      className="border-b border-black pb-1 hover:opacity-60 transition-opacity cursor-pointer"
                    >
                      {zh ? '易经问一卦' : 'ASK THE I CHING'} →
                    </button>
                  </div>
                </div>

                {/* Taiji centerpiece straddling the white-to-black boundary (Co-Star overlap) — clickable for 60s Philosophy Primer */}
                <div className="mt-14 sm:mt-16 -mb-24 sm:-mb-28 relative z-10 flex flex-col items-center">
                  <button
                    type="button"
                    onClick={() => setPhilosophyOpen((open) => !open)}
                    aria-expanded={philosophyOpen}
                    aria-controls="taiji-philosophy-primer"
                    className="group relative flex flex-col items-center focus:outline-none cursor-pointer"
                    title={
                      philosophyOpen
                        ? zh ? '点击收起哲学科普' : 'Click to close philosophy primer'
                        : zh ? '点击太极，一分钟了解底层哲学' : 'Click the Taiji for a 60-second philosophy primer'
                    }
                  >
                    <div className="rounded-full bg-white p-3 shadow-xs transition-transform duration-300 group-hover:scale-[1.03] group-focus-visible:ring-2 group-focus-visible:ring-black">
                      <TaijiEmblem
                        mode={philosophyOpen ? 'casting' : taijiMode}
                        size={viewport === 'mobile' ? 196 : 244}
                        surface="light"
                      />
                    </div>
                    <span className="mt-3 inline-block px-3.5 py-1 bg-white/95 border border-black/20 text-[10px] font-mono uppercase tracking-[0.16em] text-black/80 group-hover:bg-black group-hover:text-white transition-colors shadow-xs">
                      {philosophyOpen
                        ? zh ? '再次点击太极 · 收起科普' : 'TAP TAIJI AGAIN · CLOSE'
                        : zh ? '轻触太极 · 60 秒底层哲学科普' : 'TAP TAIJI · 60-SEC PHILOSOPHY PRIMER'}
                    </span>
                  </button>

                  {/* Expandable Beginner-Friendly Philosophy Primer */}
                  {philosophyOpen && (
                    <div
                      id="taiji-philosophy-primer"
                      className="mt-6 w-full max-w-4xl bg-white text-[#111111] border border-black text-left shadow-2xl"
                    >
                      <div className="px-6 sm:px-8 py-5 border-b border-black/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="space-y-1">
                          <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-black/50">
                            {zh ? '入门导读 · 写给初次接触东方哲学的你' : 'FIELD GUIDE · EASTERN PHILOSOPHY IN 60 SECONDS'}
                          </div>
                          <h2 className="font-serif-editorial text-xl sm:text-2xl font-normal text-black">
                            {zh
                              ? '不是神秘宿命，而是一套观察“变化”的自然语言'
                              : 'Not fortune-telling. A natural language for observing change.'}
                          </h2>
                        </div>
                        <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-black/45 shrink-0">
                          {zh ? '点击上方太极可收起' : 'CLICK TAIJI ABOVE TO HIDE'}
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
                                : 'Using your birth year, month, day, and true-solar hour, BaZi maps the seasonal balance present at your arrival. It does not dictate your fate—it shows your natural defaults and where you tend to overcompensate.'}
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
                            : 'In short: BaZi helps you read your enduring pattern; the I Ching helps you navigate a single moment.'}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setPhilosophyOpen(false);
                            scrollToActionBand('bazi');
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

              {/* 2. Stark BLACK Manifesto Band ("WHAT IS THIS" — Co-Star inspired 3-column teaching strip) */}
              <section className="bg-[#0e0f12] text-white pt-36 sm:pt-40 pb-20 sm:pb-24 px-6 sm:px-10">
                <div className="max-w-5xl mx-auto space-y-12">
                  <div className="text-center text-[11px] font-mono uppercase tracking-[0.24em] text-white/45">
                    {zh ? 'WHAT IS THIS · 我们的方式' : 'WHAT IS THIS'}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-10 sm:gap-12 text-center md:text-left">
                    <div className="space-y-3 border-t border-white/15 pt-6">
                      <div className="text-2xl text-white/90" aria-hidden="true">☉</div>
                      <h3 className="font-serif-editorial text-xl font-normal">
                        {zh ? '确定性真太阳时算法' : 'Deterministic Solar Math'}
                      </h3>
                      <p className="text-sm text-white/60 leading-[1.8]">
                        {zh
                          ? '拒绝模糊估算。先以出生地经度校正真太阳时与节气时刻，确保四柱与流年证据完全可追溯。'
                          : 'Every chart starts with exact longitude-calibrated solar time and seasonal boundaries—never generic sun-sign guesses.'}
                      </p>
                    </div>

                    <div className="space-y-3 border-t border-white/15 pt-6">
                      <div className="text-2xl text-white/90" aria-hidden="true">☯</div>
                      <h3 className="font-serif-editorial text-xl font-normal">
                        {zh ? '阴阳平衡与现代心理学' : 'Yin-Yang as Psychology'}
                      </h3>
                      <p className="text-sm text-white/60 leading-[1.8]">
                        {zh
                          ? '我们把五行生克看作性格与精力的动态平衡，而非“好命/坏命”的标签。看见偏颇，便有了调节的自由。'
                          : 'We read Five Elements not as good or bad luck, but as dynamic tensions in how you spend energy, relate, and decide.'}
                      </p>
                    </div>

                    <div className="space-y-3 border-t border-white/15 pt-6">
                      <div className="text-2xl text-white/90" aria-hidden="true">䷀</div>
                      <h3 className="font-serif-editorial text-xl font-normal">
                        {zh ? '一问一卦，回到当下' : 'Ritual for the Present'}
                      </h3>
                      <p className="text-sm text-white/60 leading-[1.8]">
                        {zh
                          ? '重大选择前，用三枚铜钱慢下来。卦象不替你承担选择，而是帮你听见自己内心真正的倾向。'
                          : 'Six coin tosses slow down an anxious mind. A hexagram does not dictate your future; it sharpens your own reflection.'}
                      </p>
                    </div>
                  </div>
                </div>
              </section>

              {/* 3. White Editorial / Teaching / Chat Preview Sections */}
              {renderWhiteEditorialSections()}

              {/* 4. Full-bleed BLACK Primary Interactive Band (BaZi Mad-Libs & I Ching Cast) */}
              {renderBlackActionBand()}

              {/* 5. Minimal BLACK Footer */}
              <footer className="bg-[#0e0f12] border-t border-white/15 text-white/45 px-6 sm:px-10 py-10 text-[11px]">
                <div className="max-w-5xl mx-auto flex flex-col sm:flex-row justify-between gap-4">
                  <p className="max-w-xl leading-relaxed">
                    {zh
                      ? '声明：本站所有命盘与卦象均由自动化天文历法与软件模板生成，仅供个人自我反思、东方文化学习与娱乐参考，不构成任何医疗、法律或财务建议。'
                      : 'Disclosure: All charts and readings are generated automatically by astronomical software for personal reflection, cultural education, and entertainment only.'}
                  </p>
                  <div className="flex flex-wrap gap-5 font-mono uppercase tracking-[0.12em] shrink-0">
                    <span>Terms</span>
                    <span>Privacy</span>
                    <span>Refund</span>
                    <span>Recover</span>
                  </div>
                </div>
              </footer>
            </div>
          )}

          {story === 'taiji' && (
            <div className="max-w-3xl mx-auto px-6 py-16 space-y-8 text-center bg-white" style={lightGridStyle}>
              <div className="text-[11px] font-mono uppercase tracking-[0.2em] text-black/50">
                COMPONENT · MONOCHROME TAIJI & BAGUA
              </div>
              <div className="flex justify-center gap-2">
                {(['still', 'breathing', 'casting'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setTaijiMode(m)}
                    className={`px-4 py-1.5 text-xs font-mono uppercase border cursor-pointer ${
                      taijiMode === m ? 'bg-black text-white border-black' : 'border-black/20 text-black/65'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-4">
                <div className="border border-black/15 p-8 flex flex-col items-center gap-3 bg-white">
                  <TaijiEmblem mode={taijiMode} size={220} surface="light" />
                  <span className="text-[10px] font-mono uppercase text-black/50">WHITE CANVAS</span>
                </div>
                <div className="border border-black p-8 flex flex-col items-center gap-3 bg-[#0e0f12]">
                  <TaijiEmblem mode={taijiMode} size={220} surface="dark" />
                  <span className="text-[10px] font-mono uppercase text-white/50">BLACK BAND</span>
                </div>
              </div>
            </div>
          )}

          {story === 'input' && renderBlackActionBand('bazi')}

          {story === 'iching' && renderBlackActionBand('iching')}

          {story === 'editorial' && renderWhiteEditorialSections()}
        </div>
      </div>
    </div>
  );
}
