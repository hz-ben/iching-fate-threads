import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BaziPillarGrid, FiveElementsBars } from '@/components/BaziChartMatrix';
import { ReportFollowupPanel } from '@/components/ReportFollowupPanel';
import { ReportPrintButton } from '@/components/ReportPrintButton';
import { resolveActorFromNextCookies } from '@/lib/access/actor';
import { canReadReport } from '@/lib/access/entitlements';
import { getDictionary } from '@/lib/dict';
import { formatZodiac, getServerLocale, localeFromPromptVersion, STEM_ELEMENT_ZH, type Locale } from '@/lib/i18n';
import { getReportTokenFromNextCookies } from '@/lib/order-auth';
import { getBaziChartById, getFreeProfileById } from '@/lib/store';
import {
  getOrderById,
  getReportJobByOrderId,
  verifyReportAccessToken,
} from '@/lib/store-commercial';

export const runtime = 'nodejs';

function formatChapterTocTitle(title: string): string {
  return title.replace(/^第[一二三四五六七]章\s*/, '');
}

export default async function ReportReadPage({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<{ token?: string }>;
}) {
  const { orderId } = await params;
  const sp = await searchParams;
  const uiLocale = await getServerLocale();

  const actor = await resolveActorFromNextCookies();
  const order = await getOrderById(orderId);
  if (!order) notFound();

  const rawToken = sp.token?.trim() || (await getReportTokenFromNextCookies(orderId));
  const verified = rawToken
    ? await verifyReportAccessToken(orderId, rawToken)
    : { valid: false as const };

  if (!canReadReport(actor, order, verified.valid)) {
    notFound();
  }

  const job = verified.valid ? verified.job : await getReportJobByOrderId(order.id);
  if (!job || job.status !== 'ready' || !job.reportContent) {
    notFound();
  }

  const report = job.reportContent;
  const [storedChart, lockedSample] = await Promise.all([
    getBaziChartById(order.chartId),
    getFreeProfileById(order.freeProfileId),
  ]);

  const reportLocale: Locale = lockedSample
    ? localeFromPromptVersion(lockedSample.promptVersion)
    : /[\u4e00-\u9fff]/.test(report.chapters[0]?.title ?? '')
      ? 'zh'
      : uiLocale;
  const dict = getDictionary(reportLocale);
  const chart = storedChart?.chartSnapshot ?? null;
  const isAlmanac = report.productType === 'timing_almanac';
  const almanac = report.almanacSnapshot ?? null;

  const showOverview = Boolean(chart || lockedSample || report.hourPillarOmitted || almanac);

  const dayMasterDisplay = chart?.dayMaster
    ? reportLocale === 'zh'
      ? `${chart.dayMaster.stemZh}${STEM_ELEMENT_ZH[chart.dayMaster.stemZh] ?? ''}（${chart.dayMaster.ganZhi}日柱）`
      : `${chart.dayMaster.stemEn} (${chart.dayMaster.ganZhi})`
    : '—';

  const zodiacDisplay = chart?.zodiac
    ? reportLocale === 'zh'
      ? `${formatZodiac(chart.zodiac.lunarNewYearZodiac, 'zh')}${chart.zodiac.matches ? '（与立春一致）' : `（立春年支：${formatZodiac(chart.zodiac.liChunYearBranchAnimal, 'zh')}）`}`
      : `${chart.zodiac.lunarNewYearZodiac}${chart.zodiac.matches ? ' (Matches LiChun)' : ` (LiChun: ${chart.zodiac.liChunYearBranchAnimal})`}`
    : '—';

  const scopeDisplay = report.hourPillarOmitted
    ? dict.chart.sellableThreePillar
    : dict.chart.sellableReady;

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-8 print:max-w-none print:px-0 print:py-0 print:space-y-6">
      {/* Top Action Bar (hidden on print) */}
      <div className="flex items-center justify-between gap-3 flex-wrap text-xs print:hidden">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center rounded-full bg-[#e4ede5] px-3 py-1 font-semibold text-[#156357]">
            {dict.report.entitlementBadge}
          </span>
          <span className="text-[#536962]">
            {dict.report.orderPrefix}: <code>{orderId}</code>
          </span>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <ReportPrintButton label={dict.report.printPdfBtn} />
          <Link
            href="/iching"
            className="rounded-lg border border-[#c6d1c8] bg-[#fffefa] px-3 py-1.5 font-semibold text-[#156357] hover:bg-[#e4ede5] transition"
          >
            {dict.report.askIChingBtn}
          </Link>
          <Link
            href="/privacy/delete"
            className="text-[#536962] underline underline-offset-4 hover:text-[#103d36]"
          >
            {dict.report.privacyDeleteLink}
          </Link>
        </div>
      </div>

      {/* Editorial Dossier Masthead */}
      <header className="report-print-color report-avoid-break relative overflow-hidden rounded-2xl bg-[#103d36] text-[#fffaf0] p-6 sm:p-9 shadow-sm border border-[#1d544b] print:rounded-lg print:p-6">
        <svg
          viewBox="0 0 240 240"
          aria-hidden="true"
          className="pointer-events-none absolute -right-8 -top-8 w-56 h-56 text-[#dcc18e] opacity-15"
        >
          <g fill="none" stroke="currentColor" strokeWidth="1.2">
            <circle cx="120" cy="120" r="108" />
            <circle cx="120" cy="120" r="84" strokeDasharray="3 5" />
            <circle cx="120" cy="120" r="56" />
            <path d="M120 4V36M120 204V236M4 120H36M204 120H236" />
          </g>
        </svg>

        <div className="relative space-y-4">
          <div className="text-[11px] uppercase tracking-[0.18em] font-semibold text-[#e7cb9c]">
            {isAlmanac ? dict.report.almanacEditionBadge : dict.report.editionBadge}
          </div>
          <h1 className="text-2xl sm:text-4xl font-bold leading-tight text-[#fffaf0] max-w-3xl">
            {report.headline}
          </h1>
          <p className="text-xs sm:text-sm text-[#d4e7de] max-w-2xl">
            {isAlmanac ? dict.report.almanacTitle : dict.report.title}
            {lockedSample ? ` · ${dict.report.lockedSampleNote}` : ''}
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-[#245950] text-xs">
            <div className="bg-[#164b42] rounded-lg px-3 py-2.5">
              <div className="text-[10px] uppercase tracking-wider text-[#b7d1c6]">
                {dict.chart.dayMasterLabel}
              </div>
              <div className="font-semibold text-[#fffaf0] mt-0.5">{dayMasterDisplay}</div>
            </div>
            <div className="bg-[#164b42] rounded-lg px-3 py-2.5">
              <div className="text-[10px] uppercase tracking-wider text-[#b7d1c6]">
                {almanac
                  ? reportLocale === 'zh'
                    ? '覆盖流年'
                    : 'Solar Year(s)'
                  : dict.chart.zodiacBadge}
              </div>
              <div className="font-semibold text-[#fffaf0] mt-0.5">
                {almanac
                  ? almanac.nextYear
                    ? `${almanac.currentYear.solarYear} ${almanac.currentYear.ganZhi} → ${almanac.nextYear.solarYear} ${almanac.nextYear.ganZhi}`
                    : `${almanac.currentYear.solarYear} ${almanac.currentYear.ganZhi}`
                  : zodiacDisplay}
              </div>
            </div>
            <div className="bg-[#164b42] rounded-lg px-3 py-2.5">
              <div className="text-[10px] uppercase tracking-wider text-[#b7d1c6]">
                {reportLocale === 'zh' ? '核验口径' : 'Verified Scope'}
              </div>
              <div className="font-semibold text-[#fffaf0] mt-0.5">{scopeDisplay}</div>
            </div>
            <div className="bg-[#164b42] rounded-lg px-3 py-2.5">
              <div className="text-[10px] uppercase tracking-wider text-[#b7d1c6]">
                {almanac
                  ? reportLocale === 'zh'
                    ? '基准节气日'
                    : 'Almanac Anchor'
                  : reportLocale === 'zh'
                    ? '规则版本与档案号'
                    : 'Ruleset & Dossier'}
              </div>
              <div className="font-semibold text-[#fffaf0] mt-0.5 truncate">
                {almanac ? `${almanac.asOfDate} · 12M` : report.rulesetVersion}
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Main Dossier Layout: Sticky Sidebar TOC on Desktop + Continuous Printable Content */}
      <div className="lg:grid lg:grid-cols-[235px_1fr] lg:gap-8 items-start print:block">
        {/* Desktop Sticky Navigation Rail (hidden in print) */}
        <aside className="hidden lg:block sticky top-6 space-y-4 print:hidden">
          <nav
            aria-label={dict.report.tocTitle}
            className="bg-[#fffefa] border border-[#d6ded7] rounded-xl p-4 space-y-2.5"
          >
            <div className="text-[11px] uppercase tracking-[0.14em] font-semibold text-[#a43d27]">
              {dict.report.tocTitle}
            </div>
            <ul className="space-y-1 text-xs">
              {showOverview && (
                <li>
                  <a
                    href="#overview"
                    className="block rounded-md px-2 py-1.5 font-medium text-[#213933] hover:bg-[#e4ede5] hover:text-[#103d36] transition"
                  >
                    {dict.report.overviewNavLabel}
                  </a>
                </li>
              )}
              {report.chapters.map((ch) => (
                <li key={ch.chapter}>
                  <a
                    href={`#chapter-${ch.chapter}`}
                    className="block rounded-md px-2 py-1.5 text-[#3b574f] hover:bg-[#e4ede5] hover:text-[#103d36] transition leading-snug"
                  >
                    <span className="font-semibold text-[#a43d27] mr-1.5">
                      0{ch.chapter}
                    </span>
                    <span>{formatChapterTocTitle(ch.title)}</span>
                  </a>
                </li>
              ))}
              {chart && (
                <li>
                  <a
                    href="#appendix"
                    className="block rounded-md px-2 py-1.5 font-medium text-[#213933] hover:bg-[#e4ede5] hover:text-[#103d36] transition"
                  >
                    {dict.report.appendixNavLabel}
                  </a>
                </li>
              )}
            </ul>
            <div className="pt-2 border-t border-[#e7ece7]">
              <ReportPrintButton label={dict.report.printPdfBtn} />
            </div>
          </nav>
        </aside>

        {/* Report Body Column */}
        <div className="min-w-0 space-y-8 print:space-y-6">
          {/* In-Document Table of Contents (shown on mobile + included cleanly in Print/PDF) */}
          <section className="report-avoid-break bg-[#fffefa] border border-[#d6ded7] rounded-xl p-5 sm:p-6 space-y-3 lg:hidden print:block">
            <div className="text-xs uppercase tracking-[0.14em] font-semibold text-[#a43d27]">
              {dict.report.tocTitle}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-xs">
              {showOverview && (
                <a href="#overview" className="py-1 font-medium text-[#103d36] hover:underline">
                  {dict.report.overviewNavLabel}
                </a>
              )}
              {report.chapters.map((ch) => (
                <a
                  key={ch.chapter}
                  href={`#chapter-${ch.chapter}`}
                  className="py-1 text-[#213933] hover:underline"
                >
                  <span className="font-semibold text-[#a43d27] mr-1.5">0{ch.chapter}</span>
                  {formatChapterTocTitle(ch.title)}
                </a>
              ))}
              {chart && (
                <a href="#appendix" className="py-1 font-medium text-[#103d36] hover:underline">
                  {dict.report.appendixNavLabel}
                </a>
              )}
            </div>
          </section>

          {/* Section 00: Deterministic Chart Matrix + Locked Snapshot */}
          {showOverview && (
          <section id="overview" className="space-y-5">
            <div className="space-y-1">
              <div className="text-xs uppercase tracking-[0.14em] font-semibold text-[#a43d27]">
                {dict.report.overviewNavLabel}
              </div>
              <h2 className="text-2xl font-bold text-[#103d36]">{dict.report.chartMatrixTitle}</h2>
              <p className="text-xs sm:text-sm text-[#49675d]">{dict.report.chartMatrixSubtitle}</p>
            </div>

            {report.hourPillarOmitted && (
              <div className="report-avoid-break report-print-color bg-[#f5e9d8] border-l-4 border-[#b86035] rounded-r-xl p-4 text-xs sm:text-sm text-[#4e3422]">
                <b>{dict.chart.threePillarNoticeTitle}:</b> {dict.chart.threePillarNoticeDesc}
              </div>
            )}

            {chart && (
              <>
                <BaziPillarGrid chart={chart} locale={reportLocale} dict={dict} showExtendedDetails />

                {chart.pillarCount === 4 && chart.basis.civilClockComparison && (
                  <div className="report-avoid-break report-print-color bg-[#f4f0e5] border-l-4 border-[#156357] rounded-r-xl p-4 text-xs text-[#294941] space-y-1">
                    <div className="font-semibold text-[#103d36]">
                      {reportLocale === 'zh'
                        ? '真太阳时跨边界说明'
                        : 'True Solar Time Shift Note'}
                    </div>
                    <p>
                      {reportLocale === 'zh'
                        ? `经出生地经度（${chart.basis.longitude?.toFixed(2)}°）与均时差合计修正 ${chart.basis.civilClockComparison.totalOffsetMinutes > 0 ? '+' : ''}${chart.basis.civilClockComparison.totalOffsetMinutes} 分钟后，真太阳时为 ${chart.basis.trueSolarDateTime}，较未校对钟表排盘更精准。`
                        : `Adjusted by ${chart.basis.civilClockComparison.totalOffsetMinutes > 0 ? '+' : ''}${chart.basis.civilClockComparison.totalOffsetMinutes} min for birthplace longitude (${chart.basis.longitude?.toFixed(2)}°) and Equation of Time (${chart.basis.trueSolarDateTime}).`}
                    </p>
                  </div>
                )}

                {chart.visibleElementCounts && (
                  <FiveElementsBars
                    counts={chart.visibleElementCounts}
                    visibleCharacters={chart.visibleCharacters}
                    locale={reportLocale}
                    dict={dict}
                  />
                )}
              </>
            )}

            {almanac && (
              <div className="report-avoid-break bg-[#fffefa] border border-[#d6ded7] rounded-xl p-5 sm:p-6 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs uppercase tracking-[0.14em] font-semibold text-[#a43d27]">
                    {dict.report.annualOverviewTitle}
                  </span>
                  <span className="text-[11px] text-[#536962]">
                    {reportLocale === 'zh'
                      ? `基准日：${almanac.asOfDate} · 滚动 12 个节气流月`
                      : `As of ${almanac.asOfDate} · 12 Rolling Solar-Term Months`}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  {[almanac.currentYear, ...(almanac.nextYear ? [almanac.nextYear] : [])].map((yr, idx) => (
                    <div
                      key={`${yr.solarYear}-${yr.ganZhi}`}
                      className="rounded-lg border border-[#e3e8e2] bg-[#faf9f4] p-4 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-serif-editorial text-lg font-bold text-[#103d36]">
                          {yr.solarYear} · {yr.ganZhi}
                        </span>
                        <span className="rounded bg-[#e4ede5] px-2 py-0.5 text-[11px] font-semibold text-[#156357]">
                          {idx === 0
                            ? reportLocale === 'zh'
                              ? '当前流年'
                              : 'Current Solar Year'
                            : reportLocale === 'zh'
                              ? `立春跨年 (${yr.liChunDate})`
                              : `Next at LiChun (${yr.liChunDate})`}
                        </span>
                      </div>
                      <div className="text-[#2d4a42]">
                        {reportLocale === 'zh'
                          ? `天干十神：${yr.tenGodZh} · 地支主气：${yr.mainHiddenTenGodZh} · 纳音：${yr.naYin}`
                          : `Stem: ${yr.tenGodEn.split('(')[0].trim()} · Branch Main: ${yr.mainHiddenTenGodEn.split('(')[0].trim()}`}
                      </div>
                      {yr.natalInteractions.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {yr.natalInteractions.map((inter, iIdx) => (
                            <span
                              key={`${yr.solarYear}-int-${iIdx}`}
                              className={`report-print-color rounded px-2 py-0.5 text-[10px] font-medium ${
                                inter.kind === 'clash' || inter.kind === 'harm'
                                  ? 'bg-[#fbeae6] text-[#8e2f1b]'
                                  : 'bg-[#e4ede5] text-[#104d40]'
                              }`}
                            >
                              {reportLocale === 'zh' ? inter.labelZh : inter.labelEn}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {lockedSample && (
              <div className="report-avoid-break report-print-color bg-[#fffefa] border border-[#d6ded7] rounded-xl p-5 sm:p-6 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs uppercase tracking-[0.14em] font-semibold text-[#156357]">
                    {dict.report.lockedSampleTitle}
                  </span>
                  <span className="text-[11px] text-[#536962] rounded bg-[#e4ede5] px-2.5 py-0.5">
                    {dict.chart.snapshotBadge}
                  </span>
                </div>
                <p className="font-serif-editorial text-base sm:text-lg italic text-[#103d36]">
                  “{lockedSample.profileContent.shareCardQuote}”
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#e7ece7] text-xs sm:text-sm">
                  <div className="rounded-lg bg-[#f6f4ee] p-3 space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#156357]">
                      {reportLocale === 'zh' ? '购前锁定核心优势' : 'Locked Core Strength'}
                    </div>
                    <p className="text-[#213933] leading-relaxed">{lockedSample.profileContent.coreStrength}</p>
                  </div>
                  <div className="rounded-lg bg-[#f6f4ee] p-3 space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#a43d27]">
                      {reportLocale === 'zh' ? '购前锁定日常张力' : 'Locked Everyday Tension'}
                    </div>
                    <p className="text-[#213933] leading-relaxed">{lockedSample.profileContent.everydayTension}</p>
                  </div>
                </div>
              </div>
            )}
          </section>
          )}

          {/* Chapters 1-7 */}
          <div className="space-y-6">
            {report.chapters.map((ch) => (
              <article
                key={ch.chapter}
                id={`chapter-${ch.chapter}`}
                className="bg-[#fffefa] border border-[#d6ded7] rounded-xl p-6 sm:p-7 space-y-5 shadow-xs print:shadow-none print:border-[#cbd5cc]"
              >
                {/* Chapter Header */}
                <div className="report-avoid-break space-y-2 border-b border-[#e8ede8] pb-4">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-semibold uppercase tracking-[0.16em] text-[#a43d27]">
                      {reportLocale === 'zh'
                        ? `${dict.report.chapterPrefix} ${ch.chapter} 章`
                        : `${dict.report.chapterPrefix} 0${ch.chapter}`}
                    </span>
                    {ch.evidenceAnchors && ch.evidenceAnchors.length > 0 && (
                      <div className="flex flex-wrap gap-1.5" aria-label={dict.report.evidenceAnchorsLabel}>
                        {ch.evidenceAnchors.map((anchor, idx) => (
                          <span
                            key={`${ch.chapter}-anc-${idx}`}
                            className="report-print-color inline-block rounded bg-[#f4f0e5] px-2 py-0.5 text-[11px] font-medium text-[#5a4220]"
                          >
                            {anchor}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <h2 className="text-xl sm:text-2xl font-bold text-[#103d36]">{ch.title}</h2>
                </div>

                {/* Core Takeaway Callout */}
                {ch.coreTakeaway && (
                  <div className="report-avoid-break report-print-color bg-[#e4ede5]/75 border-l-4 border-[#156357] rounded-r-lg px-4 py-3 space-y-1">
                    <div className="text-[11px] uppercase tracking-wider font-semibold text-[#156357]">
                      {dict.report.coreTakeawayLabel}
                    </div>
                    <p className="text-sm font-medium text-[#103d36] leading-relaxed">
                      {ch.coreTakeaway}
                    </p>
                  </div>
                )}

                {/* Main Narrative Body */}
                <p className="text-sm sm:text-[15px] leading-[1.8] text-[#213933] whitespace-pre-line">
                  {ch.body}
                </p>

                {/* Structured Subsections */}
                {ch.subsections && ch.subsections.length > 0 && (
                  <div className="grid grid-cols-1 gap-4 pt-1">
                    {ch.subsections.map((sub, idx) => (
                      <div
                        key={`${ch.chapter}-sub-${idx}`}
                        className="report-avoid-break rounded-lg border border-[#e5ebe4] bg-[#faf9f4] p-4 space-y-1.5"
                      >
                        <h3 className="text-sm sm:text-base font-bold text-[#103d36] flex items-baseline gap-2">
                          <span className="text-xs font-mono text-[#a43d27]">0{idx + 1}</span>
                          <span>{sub.heading}</span>
                        </h3>
                        <p className="text-sm leading-[1.75] text-[#2d4a42] whitespace-pre-line">
                          {sub.content}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {/* Solar-Term Monthly Calendar Cards (Timing Almanac Ch3 & Ch4) */}
                {ch.monthlyCards && ch.monthlyCards.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-1">
                    {ch.monthlyCards.map((mc) => {
                      const tagStyle =
                        mc.rhythmTag === 'active_shift'
                          ? 'bg-[#fbeae6] text-[#8e2f1b] border-[#e7c4bc]'
                          : mc.rhythmTag === 'harmony_support'
                            ? 'bg-[#e4ede5] text-[#104d40] border-[#bfd7c7]'
                            : 'bg-[#f4f0e5] text-[#5a4220] border-[#dfd5be]';
                      return (
                        <div
                          key={`mcard-${mc.index}-${mc.ganZhi}`}
                          className="report-avoid-break rounded-xl border border-[#dce3db] bg-[#fffefa] p-4 space-y-2.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-1.5">
                                <span className="text-[11px] font-mono font-semibold text-[#a43d27]">
                                  M{String(mc.index).padStart(2, '0')}
                                </span>
                                <span className="font-serif-editorial text-base font-bold text-[#103d36]">
                                  {mc.ganZhi}
                                  {reportLocale === 'zh' ? '月' : ''} · {mc.jieName}
                                </span>
                              </div>
                              <div className="text-[11px] text-[#536962] mt-0.5">
                                {mc.dateRange} · {mc.tenGodLabel}
                              </div>
                            </div>
                            <span
                              className={`report-print-color shrink-0 rounded border px-2 py-0.5 text-[10px] font-semibold ${tagStyle}`}
                            >
                              {dict.report.rhythmTags[mc.rhythmTag]}
                            </span>
                          </div>

                          <div className="space-y-1.5 text-xs leading-relaxed">
                            <div className="text-[#213933]">
                              <span className="font-semibold text-[#156357]">
                                {dict.report.monthlyFocusLabel}：
                              </span>
                              {mc.focus}
                            </div>
                            <div className="rounded-md bg-[#faf4ea] border border-[#ebd9be] px-2.5 py-1.5 text-[#5c3918]">
                              <span className="font-semibold text-[#8e2f1b]">
                                {dict.report.monthlyPrecautionLabel}：
                              </span>
                              {mc.precaution}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Practical Actionable Advice */}
                {ch.actionableAdvice && ch.actionableAdvice.length > 0 && (
                  <div className="report-avoid-break report-print-color rounded-lg bg-[#f6f3ea] border border-[#e4dcc8] p-4 space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#8e461f]">
                      {dict.report.actionableAdviceLabel}
                    </div>
                    <ul className="space-y-1.5 text-sm text-[#2d4a42]">
                      {ch.actionableAdvice.map((step, idx) => (
                        <li key={`${ch.chapter}-adv-${idx}`} className="flex items-start gap-2">
                          <span className="text-[#156357] font-bold mt-0.5" aria-hidden="true">
                            ✓
                          </span>
                          <span>{step}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Reflection Prompts */}
                {ch.reflectionQuestions && ch.reflectionQuestions.length > 0 && (
                  <div className="report-avoid-break pt-3 border-t border-[#e8ede8] space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#156357]">
                      {dict.report.reflectionQuestionsLabel}
                    </div>
                    <ul className="list-disc pl-5 text-sm text-[#2d4a42] space-y-1.5">
                      {ch.reflectionQuestions.map((q, idx) => (
                        <li key={`${ch.chapter}-q-${idx}`}>{q}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </article>
            ))}
          </div>

          {/* Calculation Transparency & Method Appendix */}
          {chart && (
            <section
              id="appendix"
              className="report-avoid-break bg-[#efece3] border border-[#d4dcd4] rounded-xl p-6 space-y-4"
            >
              <div className="space-y-1">
                <div className="text-xs uppercase tracking-[0.14em] font-semibold text-[#156357]">
                  {dict.report.appendixNavLabel}
                </div>
                <h2 className="text-lg sm:text-xl font-bold text-[#103d36]">
                  {dict.report.appendixTitle}
                </h2>
                <p className="text-xs text-[#49675d]">{dict.report.appendixIntro}</p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-[#2d4a42]">
                <div className="rounded-lg bg-[#fffefa] border border-[#dce3db] p-3 space-y-1">
                  <div className="font-semibold text-[#103d36]">
                    {reportLocale === 'zh' ? '引擎与规则版本' : 'Engine & Ruleset'}
                  </div>
                  <div>
                    Ruleset: <code>{chart.rulesetVersion}</code>
                  </div>
                  <div>
                    tyme4ts <code>{chart.libVersions.tyme4ts}</code> · astronomy-engine{' '}
                    <code>{chart.libVersions.astronomyEngine}</code>
                  </div>
                  <div>
                    {reportLocale === 'zh' ? '核验字符数：' : 'Verified Surface Characters: '}
                    <b>{chart.visibleCharacters}</b> ({chart.pillarCount}{' '}
                    {reportLocale === 'zh' ? '柱' : 'pillars'})
                  </div>
                </div>

                <div className="rounded-lg bg-[#fffefa] border border-[#dce3db] p-3 space-y-1">
                  <div className="font-semibold text-[#103d36]">
                    {reportLocale === 'zh' ? '时间与换日口径' : 'Time & Day-Boundary Basis'}
                  </div>
                  <div>
                    {reportLocale === 'zh' ? '计时标准：' : 'Time Standard: '}
                    <b>{chart.basis.timeStandard}</b> · TZ: <code>{chart.basis.ianaTimeZone}</code>
                  </div>
                  {chart.basis.trueSolarDateTime && (
                    <div>
                      {dict.chart.solarTimeLabel}: <code>{chart.basis.trueSolarDateTime}</code>{' '}
                      {reportLocale === 'zh'
                        ? `（经度 ${chart.basis.longitude}°，均时差 ${chart.basis.eotMinutes} 分钟）`
                        : `(Lon ${chart.basis.longitude}°, EoT ${chart.basis.eotMinutes}m)`}
                    </div>
                  )}
                  <div>
                    {reportLocale === 'zh' ? '换日边界：' : 'Day Rollover: '}
                    <code>{chart.basis.dayBoundaryRule}</code> (
                    {reportLocale === 'zh' ? '真太阳时联动日柱' : 'True Solar Day Pillar'}:{' '}
                    {String(chart.basis.trueSolarAppliesToDayPillar)})
                  </div>
                </div>
              </div>

              <p className="text-[11px] text-[#536962] leading-relaxed">
                {reportLocale === 'zh'
                  ? '方法边界说明：本报告严格分离确定性历法计算与文化反思解读，所有分析均围绕已核验干支与五行结构展开，不包含宿命化运势预测，亦不构成医疗、法律或投资建议。'
                  : 'Methodological Scope: Deterministic chart calculation is strictly separated from cultural self-reflection prose. Every insight traces directly to your verified chart snapshot, with no fortune-telling forecasts or medical/financial advice.'}
              </p>
            </section>
          )}

          {/* P1-3: Ask Your Dossier — controlled follow-up Q&A (hidden on print) */}
          <ReportFollowupPanel
            orderId={order.id}
            productType={isAlmanac ? 'timing_almanac' : 'natal_blueprint'}
            locale={reportLocale}
            accessToken={sp.token?.trim() || undefined}
          />

          {/* Companion Product Cross-Sell (hidden on print) */}
          <section className="rounded-xl border border-[#156357]/30 bg-[#e9f2ec]/70 p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 print:hidden">
            <div className="space-y-1">
              <div className="text-xs font-semibold uppercase tracking-wider text-[#a43d27]">
                {isAlmanac
                  ? reportLocale === 'zh'
                    ? '搭配深读 · 本命全盘典藏'
                    : 'Companion Edition · Lifelong Blueprint'
                  : reportLocale === 'zh'
                    ? '延伸阅读 · 本年流年与滚动 12 月节律'
                    : 'Companion Edition · Annual & Rolling 12 Months'}
              </div>
              <div className="text-sm sm:text-base font-bold text-[#103d36]">
                {isAlmanac
                  ? reportLocale === 'zh'
                    ? '想完整拆解事业、财务、关系与终身性格结构？解锁《本命典》(1,900 Credits / $19.00)'
                    : 'Want the complete 7-chapter career, money & relationship blueprint? Unlock The Natal Blueprint (1,900 Credits / $19.00)'
                  : reportLocale === 'zh'
                    ? '想知道今年与接下来 12 个节气流月的发力重点与避坑注意事项？解锁《岁时历》(1,200 Credits / $12.00)'
                    : 'Want your current solar year & rolling 12 solar-term month cards with precautions? Unlock The Timing Almanac (1,200 Credits / $12.00)'}
              </div>
            </div>
            <Link
              href={`/chart/${encodeURIComponent(order.chartId)}?product=${isAlmanac ? 'natal_blueprint' : 'timing_almanac'}`}
              className="shrink-0 rounded-lg bg-[#103d36] text-[#fffaf0] px-4 py-2.5 text-xs font-semibold hover:bg-[#17554b] transition"
            >
              {isAlmanac
                ? reportLocale === 'zh'
                  ? '查看《本命典》→'
                  : 'Explore Natal Blueprint →'
                : reportLocale === 'zh'
                  ? '查看《岁时历》→'
                  : 'Explore Timing Almanac →'}
            </Link>
          </section>

          {/* Print-only footer colophon */}
          <footer className="hidden print:flex justify-between items-center pt-4 border-t border-[#d6ded7] text-[9pt] text-[#536962]">
            <span>{isAlmanac ? dict.report.almanacEditionBadge : dict.report.editionBadge}</span>
            <span>
              {dict.report.orderPrefix}: {orderId} · {report.rulesetVersion}
            </span>
          </footer>
        </div>
      </div>
    </div>
  );
}
