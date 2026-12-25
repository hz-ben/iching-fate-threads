import Link from 'next/link';
import { BirthChartForm } from '@/components/BirthChartForm';
import { HomeDossierPreview } from '@/components/HomeDossierPreview';
import { HomeTaijiHero } from '@/components/HomeTaijiHero';
import { InkWashBackdrop } from '@/components/InkWashBackdrop';
import { getServerLocale } from '@/lib/i18n';

export default async function HomePage() {
  const locale = await getServerLocale();
  const zh = locale === 'zh';

  return (
    <div className="flex flex-col">
      {/* 1. Spacious WHITE Hero + Clickable Taiji & 60s Philosophy Primer */}
      <HomeTaijiHero />

      {/* 2. Warm Gradient Pine-Soot Ink Manifesto Band ("WHAT IS THIS") */}
      <section className="surface-ink-dark relative overflow-hidden text-[#f7f4ef] pt-36 sm:pt-40 pb-20 sm:pb-24 px-6 sm:px-10">
        <InkWashBackdrop variant="dark" />
        <div className="relative z-10 max-w-5xl mx-auto space-y-12">
          <div className="text-center text-[11px] font-mono uppercase tracking-[0.24em] text-[#e8e1d7]/55">
            {zh ? 'WHAT IS THIS · 我们的方式' : 'WHAT IS THIS'}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-10 sm:gap-12 text-center md:text-left">
            <div className="space-y-3 border-t border-[#f7f4ef]/15 pt-6">
              <div className="text-2xl text-[#f7f4ef]/90" aria-hidden="true">☉</div>
              <h2 className="font-serif-editorial text-xl font-normal">
                {zh ? '确定性真太阳时算法' : 'Deterministic Solar Math'}
              </h2>
              <p className="text-sm text-[#e8e1d7]/70 leading-[1.8]">
                {zh
                  ? '拒绝模糊估算。先以出生地经度校正真太阳时与节气时刻，确保四柱与流年证据完全可追溯。'
                  : 'Every chart starts with exact longitude-calibrated solar time and seasonal boundaries—never generic guesses.'}
              </p>
            </div>

            <div className="space-y-3 border-t border-[#f7f4ef]/15 pt-6">
              <div className="text-2xl text-[#f7f4ef]/90" aria-hidden="true">☯</div>
              <h2 className="font-serif-editorial text-xl font-normal">
                {zh ? '阴阳平衡与现代心理学' : 'Yin-Yang as Psychology'}
              </h2>
              <p className="text-sm text-[#e8e1d7]/70 leading-[1.8]">
                {zh
                  ? '我们把五行生克看作性格与精力的动态平衡，而非“好坏”的标签。看见偏颇，便有了调节的自由。'
                  : 'We view the Five Elements not as fixed labels, but as dynamic rhythms in how you spend energy, relate, and decide.'}
              </p>
            </div>

            <div className="space-y-3 border-t border-[#f7f4ef]/15 pt-6">
              <div className="text-2xl text-[#f7f4ef]/90" aria-hidden="true">䷀</div>
              <h2 className="font-serif-editorial text-xl font-normal">
                {zh ? '一事一问，回到当下' : 'Ritual for the Present'}
              </h2>
              <p className="text-sm text-[#e8e1d7]/70 leading-[1.8]">
                {zh
                  ? '重大选择前，用三枚铜钱慢下来。卦象不替你承担选择，而是帮你听见自己内心真正的倾向。'
                  : 'Six coin tosses slow down a noisy mind. A hexagram does not decide for you; it sharpens your own reflection.'}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Warm Xuan Paper Editorial Teaching & Dialogue Sections */}
      <div className="surface-paper-ink bg-editorial-grid-soft text-[#1f1c19] relative overflow-hidden">
        <InkWashBackdrop variant="light" />
        <div className="relative z-10">
        {/* 01 · Teaching BaZi */}
        <section className="max-w-5xl mx-auto px-6 sm:px-10 py-24 sm:py-32 grid grid-cols-1 md:grid-cols-12 gap-12 md:gap-16 items-center">
          <div className="md:col-span-6 relative">
            <div className="border border-[#23201d]/12 bg-[#fffefd]/80 backdrop-blur-[2px] p-8 space-y-6 shadow-[0_8px_28px_rgba(35,30,24,0.04)]">
              <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.16em] text-[#575049]/75">
                <span>FOUR PILLARS · {zh ? '真太阳时排盘' : 'TRUE SOLAR TIME'}</span>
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
                      col.highlight
                        ? 'border-[#27231f] surface-ink-button text-[#faf8f5]'
                        : 'border-[#23201d]/12 bg-[#fffefd]/90'
                    }`}
                  >
                    <div className={`text-[10px] font-mono mb-2 ${col.highlight ? 'text-[#e8e1d7]/75' : 'text-[#575049]/70'}`}>
                      {col.p}
                    </div>
                    <div className="font-serif-editorial text-2xl leading-snug">{col.stem}</div>
                    <div className="font-serif-editorial text-2xl leading-snug">{col.branch}</div>
                    <div className={`text-[10px] mt-2 ${col.highlight ? 'text-[#e8e1d7]/75' : 'text-[#575049]/75'}`}>
                      {col.el}
                    </div>
                  </div>
                ))}
              </div>
              <div className="border border-[#23201d]/25 bg-[#fffefd]/95 p-4 -mb-12 sm:ml-10 shadow-[0_8px_24px_rgba(35,30,24,0.06)]">
                <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#575049]/80 mb-1">
                  {zh ? '日主原型 · 己土' : 'DAY MASTER · YIN EARTH'}
                </div>
                <p className="font-serif-editorial text-sm leading-relaxed text-[#26231f]/90">
                  {zh
                    ? '“你习惯在沉默中承托秩序，而不是靠喧哗证明自己。真正的内耗，往往来自把不属于你的责任也揽入怀中。”'
                    : '“You hold structure quietly rather than commanding attention. Your fatigue rarely comes from weakness—it comes from carrying what was never yours.”'}
                </p>
              </div>
            </div>
          </div>

          <div className="md:col-span-6 space-y-6 pt-6 md:pt-0">
            <div className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#575049]/80">
              {zh ? '01 · 什么是八字五行' : '01 · UNDERSTAND YOUR BIRTH CHART'}
            </div>
            <h2 className="font-serif-editorial text-3xl sm:text-4xl font-normal leading-tight text-[#1f1c19]">
              {zh ? '不是宿命判决，而是你的出厂能量说明书' : 'Not a fixed script. A map of your elemental temperament.'}
            </h2>
            <p className="text-sm sm:text-base text-[#524c45] leading-[1.85]">
              {zh
                ? '八字（四柱）记录了你出生那一刻，太阳运行、节气更替与天地五行的瞬时切片。我们先用确定性天文历法算出可追溯的真太阳时命盘，再把晦涩的“日主、十神、五行”翻译成现代自我反思语言，帮你看清自己的天赋惯性与盲区。'
                : 'BaZi captures the exact solar season and Five-Element balance of the moment you were born. We compute your chart deterministically using True Solar Time, then translate classical terms into grounded psychological language you can actually reflect on.'}
            </p>
            <a
              href="#birth-chart-band"
              className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-[0.16em] text-[#26231f] border-b border-[#26231f]/70 pb-1 hover:opacity-60 transition-opacity"
            >
              {zh ? '前往下方免费排盘' : 'CAST YOUR FREE CHART'} →
            </a>
          </div>
        </section>

        {/* 02 · Warm Xuan Paper Dialogue & I Ching Teaching */}
        <section className="border-t border-[#23201d]/10">
          <div className="max-w-5xl mx-auto px-6 sm:px-10 py-24 sm:py-32 grid grid-cols-1 md:grid-cols-12 gap-12 md:gap-16 items-center">
            <div className="md:col-span-5 space-y-6 order-2 md:order-1">
              <div className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#575049]/80">
                {zh ? '02 · 易经六爻与心理对话' : '02 · I CHING & REFLECTIVE DIALOGUE'}
              </div>
              <h2 className="font-serif-editorial text-3xl sm:text-4xl font-normal leading-tight text-[#1f1c19]">
                {zh ? '遇到拿不准的事，和三千年前的象征系统对一次话' : 'When caught between choices, sit with a hexagram.'}
              </h2>
              <p className="text-sm sm:text-base text-[#524c45] leading-[1.85]">
                {zh
                  ? '《易经》不是用来替你拍板的。当你陷入决策内耗，三枚铜钱六次投掷出的“本卦”与“变卦”，像一面投射镜，把你潜意识里忽略的变量摆上台面，转化为温和、可执行的当下提问。'
                  : 'The I Ching was never meant to strip away your agency. When you feel stuck, casting six lines surfaces the tension between where you stand (primary hexagram) and where energy is shifting (changing lines)—turning ancient imagery into calm, structured reflection.'}
              </p>
              <Link
                href="/iching"
                className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-[0.16em] text-[#26231f] border-b border-[#26231f]/70 pb-1 hover:opacity-60 transition-opacity"
              >
                {zh ? '进入易经六爻自省' : 'OPEN I CHING REFLECTION'} →
              </Link>
            </div>

            <div className="md:col-span-7 order-1 md:order-2">
              <div className="border border-[#23201d]/12 bg-[#fffefd]/80 backdrop-blur-[2px] p-6 sm:p-8 space-y-5 shadow-[0_8px_28px_rgba(35,30,24,0.04)]">
                <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.16em] text-[#575049]/75 border-b border-[#23201d]/10 pb-3">
                  <span>{zh ? '对话示例 · 水风井 → 水天需' : 'REFLECTION SAMPLE · HEXAGRAM 48 → 5'}</span>
                  <span>䷯ → ䷄</span>
                </div>

                <div className="flex justify-end">
                  <div className="max-w-[85%] bg-[#f3efe8]/90 border border-[#23201d]/10 px-4 py-3 text-sm text-[#26231f]/90">
                    {zh
                      ? '“目前这份工作已经做了三年，很稳定但感觉停滞了，现在应该主动跳槽吗？”'
                      : '“I have been in the same role for three years. It is stable, yet I feel stagnant. Should I leave now?”'}
                  </div>
                </div>

                <div className="space-y-3 border-l-2 border-[#2e2924]/75 pl-4 py-1">
                  <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#575049]/80">
                    {zh ? '动爻提示 · 九五「井冽，寒泉食」' : 'CHANGING LINE 5 · CLEAR COLD SPRING'}
                  </div>
                  <p className="font-serif-editorial text-sm sm:text-base leading-relaxed text-[#26231f]/90">
                    {zh
                      ? '井卦象征你已经挖出了一口清冽的深井——你的专业积累已经成熟，并非没有价值；变卦为“需”，提醒你此刻不需要仓促逃离，而是带着清醒的条件去等待真正匹配的汲水之人。'
                      : 'The Well suggests your craft is already clear and nourishing—your stagnation is not a lack of readiness. Shifting into Waiting invites you not to flee in haste, but to refine your terms and let the right timing meet you.'}
                  </p>
                  <p className="text-xs text-[#575049]/85">
                    {zh
                      ? '反思提问：如果把“离开”换成“重新谈判你的边界与角色”，会发生什么？'
                      : 'Reflection prompt: What changes if you renegotiate your scope before walking away?'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 03 · Dossiers Preview + Transparent Pricing */}
        <HomeDossierPreview />
        </div>
      </div>

      {/* 4. Full-bleed Warm Gradient Ink Primary Action Band: Real BirthChartForm + I Ching Link */}
      <section
        id="birth-chart-band"
        className="surface-ink-dark relative overflow-hidden text-[#f7f4ef] py-20 sm:py-28 px-6 sm:px-10"
      >
        <InkWashBackdrop variant="dark" />
        <div className="relative z-10 max-w-4xl mx-auto space-y-10">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 border-b border-[#f7f4ef]/15 pb-6">
            <div className="space-y-2">
              <div className="text-[11px] font-mono uppercase tracking-[0.2em] text-[#e8e1d7]/55">
                {zh ? '核心入口 · 真太阳时八字排盘' : 'BEGIN · TRUE-SOLAR BIRTH CHART'}
              </div>
              <h2 className="font-serif-editorial text-2xl sm:text-4xl font-normal tracking-tight">
                {zh ? '输入你的出生坐标，生成免费五行画像' : 'Enter your birth coordinates for your free Five-Elements chart.'}
              </h2>
            </div>

            <Link
              href="/iching"
              className="inline-flex items-center gap-2 border border-[#f7f4ef]/25 px-4 py-2.5 text-[11px] font-mono uppercase tracking-[0.14em] text-[#f7f4ef]/85 hover:bg-[#faf8f5] hover:text-[#1f1c19] transition-colors shrink-0"
            >
              {zh ? '或者：去易经一事一问' : 'OR: TRY I CHING'} →
            </Link>
          </div>

          <BirthChartForm variant="dark" />
        </div>
      </section>
    </div>
  );
}
