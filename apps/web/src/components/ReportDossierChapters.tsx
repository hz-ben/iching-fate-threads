'use client';

import { useMemo, useState } from 'react';
import type { getDictionary } from '@/lib/dict';
import type { Locale } from '@/lib/i18n';
import {
  buildExecutiveSummary,
  parseReadableBlocks,
  splitAdviceLead,
  splitChapterTitle,
} from '@/lib/report-format';
import type { PaidReportChapter } from '@/lib/store-commercial';

type Dict = ReturnType<typeof getDictionary>;

function ReadableProse({
  text,
  reportLocale,
  dict,
  className,
}: {
  text: string;
  reportLocale: Locale;
  dict: Dict;
  className: string;
}) {
  const blocks = parseReadableBlocks(text);

  return (
    <div className="space-y-3">
      {blocks.map((block, idx) =>
        block.kind === 'scenario' ? (
          <div
            key={idx}
            className="report-avoid-break report-print-color rounded-lg border-l-4 border-[#b86035] bg-[#faf4ea] px-4 py-3 text-xs sm:text-sm leading-relaxed text-[#4e3422]"
          >
            <span className="font-semibold text-[#8e2f1b]">
              {reportLocale === 'zh'
                ? `${dict.report.scenarioSituationLabel} · `
                : `${dict.report.scenarioSituationLabel}: `}
            </span>
            <span>
              {block.text.replace(/^(?:假设情境[：:]|Hypothetical scenario[：:])\s*/i, '')}
            </span>
          </div>
        ) : (
          <p key={idx} className={className}>
            {block.text}
          </p>
        ),
      )}
    </div>
  );
}

export function ReportDossierChapters({
  chapters,
  isAlmanac,
  reportLocale,
  dict,
}: {
  chapters: PaidReportChapter[];
  isAlmanac: boolean;
  reportLocale: Locale;
  dict: Dict;
}) {
  const [readingMode, setReadingMode] = useState<'full' | 'skim'>('full');
  const showSummary = !isAlmanac && chapters.length >= 3;
  const summary = useMemo(
    () => (showSummary ? buildExecutiveSummary(chapters, reportLocale) : null),
    [chapters, reportLocale, showSummary],
  );
  const hasSkimContent = chapters.some((c) =>
    Boolean(
      c.coreTakeaway ||
        c.highlightPair ||
        (c.actionableAdvice && c.actionableAdvice.length > 0) ||
        (c.monthlyCards && c.monthlyCards.length > 0),
    ),
  );
  const skimHideClass = hasSkimContent && readingMode === 'skim' ? 'hidden print:block' : 'block';

  return (
    <div className="space-y-6">
      {/* 1-Minute Executive Summary Card (zero extra LLM cost) */}
      {summary && (
        <section
          id="summary"
          className="report-avoid-break report-print-color bg-[#fffefa] border border-[#156357]/30 rounded-xl p-5 sm:p-6 space-y-5 shadow-xs print:shadow-none"
        >
          <div className="space-y-1">
            <div className="text-[11px] uppercase tracking-[0.16em] font-semibold text-[#a43d27]">
              {dict.report.summaryNavLabel}
            </div>
            <h2 className="text-xl sm:text-2xl font-bold text-[#103d36]">
              {dict.report.summaryTitle}
            </h2>
            <p className="text-xs sm:text-sm text-[#49675d]">
              {dict.report.summarySubtitle}
            </p>
          </div>

          {summary.keywords.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#536962]">
                {dict.report.summaryKeywordsLabel}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {summary.keywords.map((kw) => (
                  <span
                    key={kw}
                    className="report-print-color rounded-full bg-[#e4ede5] border border-[#bfd7c7] px-3 py-1 text-xs font-semibold text-[#104d40]"
                  >
                    {kw}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-[#e8ede8]">
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#156357]">
                {dict.report.summaryOutlineLabel}
              </div>
              <ul className="space-y-1.5 text-xs sm:text-sm">
                {summary.chapterOutlines.map((item) => (
                  <li key={`sum-ch-${item.chapter}`}>
                    <a
                      href={`#chapter-${item.chapter}`}
                      className="flex items-baseline gap-2 rounded-md px-2 py-1 hover:bg-[#f2f6f2] transition"
                    >
                      <span className="font-mono text-[11px] font-semibold text-[#a43d27] shrink-0">
                        0{item.chapter}
                      </span>
                      <span className="text-[#213933] leading-snug">
                        <strong className="font-semibold text-[#103d36]">{item.theme}</strong>
                        {item.conclusion ? (
                          <span className="text-[#3b574f]">
                            {reportLocale === 'zh' ? `：${item.conclusion}` : `: ${item.conclusion}`}
                          </span>
                        ) : null}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>

            {summary.topActions.length > 0 && (
              <div className="rounded-lg bg-[#f6f3ea] border border-[#e4dcc8] p-4 space-y-2.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8e461f]">
                  {dict.report.summaryTopActionsLabel}
                </div>
                <ol className="space-y-2 text-xs sm:text-sm text-[#2d4a42]">
                  {summary.topActions.map((act, idx) => (
                    <li key={`sum-act-${act.chapter}-${idx}`} className="flex items-start gap-2">
                      <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#103d36] text-[10px] font-bold text-[#fffaf0] mt-0.5">
                        {idx + 1}
                      </span>
                      <span className="leading-relaxed">
                        {act.lead ? (
                          <>
                            <strong className="font-semibold text-[#103d36]">{act.lead}</strong>
                            <span>{reportLocale === 'zh' ? `：${act.rest}` : `: ${act.rest}`}</span>
                          </>
                        ) : (
                          act.rest
                        )}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Reading Mode Toggle (hidden in print and on legacy minimal reports) */}
      {hasSkimContent && (
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-[#d6ded7] bg-[#f7f9f7] px-4 py-3 print:hidden">
        <div
          role="group"
          aria-label={reportLocale === 'zh' ? '阅读模式切换' : 'Reading mode toggle'}
          className="inline-flex rounded-lg border border-[#ccd6ce] bg-white p-0.5 self-start"
        >
          <button
            type="button"
            onClick={() => setReadingMode('full')}
            aria-pressed={readingMode === 'full'}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
              readingMode === 'full'
                ? 'bg-[#103d36] text-[#fffaf0]'
                : 'text-[#3b574f] hover:text-[#103d36]'
            }`}
          >
            {dict.report.modeFullLabel}
          </button>
          <button
            type="button"
            onClick={() => setReadingMode('skim')}
            aria-pressed={readingMode === 'skim'}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
              readingMode === 'skim'
                ? 'bg-[#103d36] text-[#fffaf0]'
                : 'text-[#3b574f] hover:text-[#103d36]'
            }`}
          >
            {dict.report.modeSkimLabel}
          </button>
        </div>
        {readingMode === 'skim' && (
          <p className="text-[11px] text-[#49675d]">{dict.report.modeSkimHint}</p>
        )}
      </div>
      )}

      {/* Chapters */}
      <div className="space-y-6">
        {chapters.map((ch) => {
          const parsedTitle = splitChapterTitle(ch.title);
          const eyebrowLabel = parsedTitle.theme
            ? `0${ch.chapter} · ${parsedTitle.theme}`
            : reportLocale === 'zh'
              ? `${dict.report.chapterPrefix} ${ch.chapter} 章`
              : `${dict.report.chapterPrefix} 0${ch.chapter}`;

          return (
            <article
              key={ch.chapter}
              id={`chapter-${ch.chapter}`}
              className="bg-[#fffefa] border border-[#d6ded7] rounded-xl p-6 sm:p-7 space-y-5 shadow-xs print:shadow-none print:border-[#cbd5cc]"
            >
              {/* Standardized Chapter Header */}
              <div className="report-avoid-break space-y-2 border-b border-[#e8ede8] pb-4">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="inline-flex items-center rounded bg-[#fbeae6] px-2.5 py-0.5 text-xs font-semibold tracking-wide text-[#a43d27]">
                    {eyebrowLabel}
                  </span>
                  {ch.keywords && ch.keywords.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {ch.keywords.map((kw, idx) => (
                        <span
                          key={`${ch.chapter}-kw-${idx}`}
                          className="report-print-color rounded-full bg-[#edf3ee] px-2.5 py-0.5 text-[11px] font-medium text-[#214b41]"
                        >
                          {kw}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <h2 className="text-xl sm:text-2xl font-bold text-[#103d36] leading-snug">
                  {parsedTitle.subtitle || ch.title}
                </h2>
              </div>

              {/* Core Takeaway Callout (always visible in Full & Skim) */}
              {ch.coreTakeaway && (
                <div className="report-avoid-break report-print-color bg-[#e4ede5]/75 border-l-4 border-[#156357] rounded-r-lg px-4 py-3.5 space-y-1">
                  <div className="text-[11px] uppercase tracking-wider font-semibold text-[#156357]">
                    {dict.report.coreTakeawayLabel}
                  </div>
                  <p className="text-[15px] sm:text-base font-semibold text-[#103d36] leading-relaxed">
                    {ch.coreTakeaway}
                  </p>
                </div>
              )}

              {/* Strength vs. Risk 2-Column Comparison Card (always visible in Full & Skim) */}
              {ch.highlightPair && (
                <div className="report-avoid-break grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="report-print-color rounded-lg border border-[#c7dccd] bg-[#f3f8f4] p-3.5 space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#156357]">
                      {dict.report.strengthLabel}
                    </div>
                    <p className="text-xs sm:text-sm leading-relaxed text-[#1d3b32]">
                      {ch.highlightPair.strength}
                    </p>
                  </div>
                  <div className="report-print-color rounded-lg border border-[#e7cfc6] bg-[#fcf4f1] p-3.5 space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#a43d27]">
                      {dict.report.riskLabel}
                    </div>
                    <p className="text-xs sm:text-sm leading-relaxed text-[#57281d]">
                      {ch.highlightPair.risk}
                    </p>
                  </div>
                </div>
              )}

              {/* Deep-Read Main Narrative Body (auto-paragraphed for legacy & new reports) */}
              <div className={skimHideClass}>
                <ReadableProse
                  text={ch.body}
                  reportLocale={reportLocale}
                  dict={dict}
                  className="text-sm sm:text-[15px] leading-[1.85] text-[#213933]"
                />
              </div>

              {/* Structured Subsections */}
              {ch.subsections && ch.subsections.length > 0 && (
                <div className={`${skimHideClass} space-y-4 pt-1`}>
                  {ch.subsections.map((sub, idx) => (
                    <div
                      key={`${ch.chapter}-sub-${idx}`}
                      className="report-avoid-break rounded-lg border border-[#e5ebe4] bg-[#faf9f4] p-4 sm:p-5 space-y-2.5"
                    >
                      <h3 className="text-sm sm:text-base font-bold text-[#103d36] flex items-baseline gap-2">
                        <span className="text-xs font-mono text-[#a43d27]">0{idx + 1}</span>
                        <span>{sub.heading}</span>
                      </h3>
                      <ReadableProse
                        text={sub.content}
                        reportLocale={reportLocale}
                        dict={dict}
                        className="text-sm leading-[1.8] text-[#2d4a42]"
                      />
                    </div>
                  ))}
                </div>
              )}

              {/* 3-Step Structured Scenario Card */}
              {ch.scenarioCard && (
                <div
                  className={`${skimHideClass} report-avoid-break report-print-color rounded-xl border border-[#e5dcc8] bg-[#fcfaf4] p-4 sm:p-5 space-y-3`}
                >
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8e461f]">
                    {dict.report.scenarioTitle}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs sm:text-sm">
                    <div className="rounded-lg bg-white border border-[#e8e1d2] p-3 space-y-1">
                      <div className="text-[11px] font-semibold text-[#5a4220]">
                        01 · {dict.report.scenarioSituationLabel}
                      </div>
                      <p className="text-[#2d3e38] leading-relaxed">
                        {ch.scenarioCard.situation.replace(
                          /^(?:假设情境[：:]|Hypothetical scenario[：:])\s*/i,
                          '',
                        )}
                      </p>
                    </div>
                    <div className="rounded-lg bg-[#fcf4f1] border border-[#edd5cc] p-3 space-y-1">
                      <div className="text-[11px] font-semibold text-[#a43d27]">
                        02 · {dict.report.scenarioInstinctLabel}
                      </div>
                      <p className="text-[#57281d] leading-relaxed">
                        {ch.scenarioCard.instinct}
                      </p>
                    </div>
                    <div className="rounded-lg bg-[#f2f7f4] border border-[#cde0d4] p-3 space-y-1">
                      <div className="text-[11px] font-semibold text-[#156357]">
                        03 · {dict.report.scenarioBetterMoveLabel}
                      </div>
                      <p className="text-[#193b31] leading-relaxed">
                        {ch.scenarioCard.betterMove}
                      </p>
                    </div>
                  </div>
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
                              {dict.report.monthlyFocusLabel}
                              {reportLocale === 'zh' ? '：' : ': '}
                            </span>
                            {mc.focus}
                          </div>
                          <div className="rounded-md bg-[#faf4ea] border border-[#ebd9be] px-2.5 py-1.5 text-[#5c3918]">
                            <span className="font-semibold text-[#8e2f1b]">
                              {dict.report.monthlyPrecautionLabel}
                              {reportLocale === 'zh' ? '：' : ': '}
                            </span>
                            {mc.precaution}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Practical Actionable Advice (always visible, bold action leads) */}
              {ch.actionableAdvice && ch.actionableAdvice.length > 0 && (
                <div className="report-avoid-break report-print-color rounded-lg bg-[#f6f3ea] border border-[#e4dcc8] p-4 space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-[#8e461f]">
                    {dict.report.actionableAdviceLabel}
                  </div>
                  <ul className="space-y-2 text-sm text-[#2d4a42]">
                    {ch.actionableAdvice.map((step, idx) => {
                      const { lead, rest } = splitAdviceLead(step);
                      return (
                        <li key={`${ch.chapter}-adv-${idx}`} className="flex items-start gap-2">
                          <span className="text-[#156357] font-bold mt-0.5" aria-hidden="true">
                            ✓
                          </span>
                          <span className="leading-relaxed">
                            {lead ? (
                              <>
                                <strong className="font-semibold text-[#103d36]">{lead}</strong>
                                <span>{reportLocale === 'zh' ? `：${rest}` : `: ${rest}`}</span>
                              </>
                            ) : (
                              rest
                            )}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {/* Reflection Prompts */}
              {ch.reflectionQuestions && ch.reflectionQuestions.length > 0 && (
                <div
                  className={`${skimHideClass} report-avoid-break pt-3 border-t border-[#e8ede8] space-y-2`}
                >
                  <div className="text-xs font-semibold uppercase tracking-wider text-[#156357]">
                    {dict.report.reflectionQuestionsLabel}
                  </div>
                  <ul className="list-disc pl-5 text-sm text-[#2d4a42] space-y-1.5">
                    {ch.reflectionQuestions.map((q, idx) => (
                      <li key={`${ch.chapter}-q-${idx}`} className="leading-relaxed">
                        {q}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Compact, Low-Noise Evidence Anchors */}
              {ch.evidenceAnchors && ch.evidenceAnchors.length > 0 && (
                <div className="report-avoid-break flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#eef2ee]">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-[#6a7d76] mr-1">
                    {dict.report.evidenceAnchorsLabel}
                  </span>
                  <div className="flex flex-wrap gap-1.5" aria-label={dict.report.evidenceAnchorsLabel}>
                    {ch.evidenceAnchors.map((anchor, idx) => (
                      <span
                        key={`${ch.chapter}-anc-${idx}`}
                        className="report-print-color inline-block rounded bg-[#f4f2ec] border border-[#e5e0d5] px-2 py-0.5 text-[10px] font-medium text-[#5c5140]"
                      >
                        {anchor}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
