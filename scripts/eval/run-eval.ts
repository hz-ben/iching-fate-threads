#!/usr/bin/env bun
import {
  buildInterpretationEvidence,
  buildTimingInterpretationEvidence,
  calculateBaziChart,
  castAndReadHexagram,
} from '../../packages/iching-core/src/index';
import { getAiProviderMode } from '../../apps/web/src/lib/ai-provider';
import {
  buildDeterministicFreeProfile,
  generateOrFallbackFreeProfile,
  validateFreeProfileOutput,
} from '../../apps/web/src/lib/free-profile-gen';
import type { Locale } from '../../apps/web/src/lib/i18n';
import {
  buildDeterministicIChingInterpretation,
  generateIChingInterpretation,
  validateIChingOutput,
} from '../../apps/web/src/lib/iching-interpret';
import {
  buildDeterministicPaidChapter,
  generatePaidBlueprintChapter,
  validatePaidChapterOutput,
  validateV2PaidChapterStructure,
} from '../../apps/web/src/lib/paid-report-gen';
import type { StoredFreeProfile } from '../../apps/web/src/lib/store';
import type { PaidReportChapter } from '../../apps/web/src/lib/store-commercial';
import {
  buildDeterministicTimingChapter,
  generateTimingAlmanacChapter,
  validateTimingChapterOutput,
  type PriorChapterSummary,
} from '../../apps/web/src/lib/timing-report-gen';
import { GOLDEN_BAZI_CASES, GOLDEN_ICHING_CASES } from './golden-cases';
import {
  computeCrossCaseUniqueness,
  computeCrossChapterAdviceDedup,
  formatPct,
} from './metrics';

interface SuiteMetrics {
  suite: string;
  locale: Locale;
  mode: 'deterministic' | 'live_llm';
  totalUnits: number;
  passedUnits: number;
  passRate: number;
  uniquenessScore: number;
  dedupScore: number;
  classicalCoverageRate: number;
  failures: string[];
}

function summarizePrior(chapters: PaidReportChapter[]): PriorChapterSummary[] {
  return chapters.map((c) => ({
    chapter: c.chapter,
    title: c.title,
    coreTakeaway: c.coreTakeaway ?? c.body.slice(0, 140),
    usedAdvice: (c.actionableAdvice ?? []).slice(0, 2),
  }));
}

function parseCliArgs(argv: string[]) {
  const live = argv.includes('--live');
  const json = argv.includes('--json');
  const all = argv.includes('--all');
  const localeArg = argv.find((a) => a.startsWith('--locale='))?.split('=')[1];
  const locales: Locale[] =
    localeArg === 'en' ? ['en'] : localeArg === 'zh' ? ['zh'] : ['en', 'zh'];
  const limitArg = argv.find((a) => a.startsWith('--limit='))?.split('=')[1];
  let limit = live && !all ? 2 : 99;
  if (limitArg !== undefined) {
    const parsed = Number.parseInt(limitArg, 10);
    if (!Number.isFinite(parsed) || parsed < 1) {
      throw new Error(`Invalid --limit value "${limitArg}": must be a positive integer.`);
    }
    limit = parsed;
  }
  return { live, json, locales, limit };
}

async function runSuiteForLocale(
  locale: Locale,
  useLive: boolean,
  limit: number,
): Promise<SuiteMetrics[]> {
  const baziCases = GOLDEN_BAZI_CASES.slice(0, limit);
  const ichingCases = GOLDEN_ICHING_CASES.slice(0, limit);
  const mode: 'deterministic' | 'live_llm' = useLive ? 'live_llm' : 'deterministic';

  const freeSamples: string[] = [];
  const natalSamples: string[] = [];
  const timingSamples: string[] = [];
  const ichingSamples: string[] = [];

  const freeFailures: string[] = [];
  const natalFailures: string[] = [];
  const timingFailures: string[] = [];
  const ichingFailures: string[] = [];

  let freePassed = 0;
  let natalTotal = 0;
  let natalPassed = 0;
  let timingTotal = 0;
  let timingPassed = 0;
  let ichingPassed = 0;

  let baziClassicalHits = 0;
  let ichingClassicalHits = 0;

  const natalDedupScores: number[] = [];
  const timingDedupScores: number[] = [];

  for (const bc of baziCases) {
    const chart = calculateBaziChart(bc.birthInput);
    if (chart.pillarCount !== bc.expectedPillars) {
      freeFailures.push(`${bc.id}: expected ${bc.expectedPillars} pillars, got ${chart.pillarCount}`);
      continue;
    }
    const ev = buildInterpretationEvidence(chart);
    if ((ev.knowledgeCards?.length ?? 0) === 4) {
      baziClassicalHits++;
    }

    // 1. Free Profile
    const freeContent = useLive
      ? (
          await generateOrFallbackFreeProfile({
            chartId: `eval_${bc.id}`,
            chart,
            evidence: ev,
            locale,
          })
        ).content
      : buildDeterministicFreeProfile(chart, ev, locale);

    const freeCheck = validateFreeProfileOutput(freeContent, ev, locale, { checkGrounding: true });
    if (freeCheck.valid) {
      freePassed++;
    } else {
      freeFailures.push(`${bc.id} [${locale}]: ${freeCheck.violations.join('; ')}`);
    }
    freeSamples.push(
      [
        freeContent.headline,
        freeContent.dayMasterSummary,
        freeContent.coreStrength,
        freeContent.everydayTension,
      ].join('\n'),
    );

    const lockedSample: StoredFreeProfile = {
      id: `fp_${bc.id}_${locale}`,
      chartId: `eval_${bc.id}`,
      chartFingerprint: chart.chartFingerprint,
      promptVersion: `free-v1.0.0:${locale}`,
      profileContent: freeContent,
      sampleChapter: {
        title: freeContent.sampleChapterTitle,
        body: freeContent.sampleChapterBody,
        hypotheticalScenarioNote: freeContent.hypotheticalScenarioNote,
      },
      model: useLive ? 'live' : 'deterministic-template',
      createdAt: new Date(),
    };

    // 2. Natal Blueprint (7 Chapters — live LLM when --live is active, with cross-chapter priorChapters)
    const natalChapterTexts: string[] = [];
    const natalAdvices: string[][] = [];
    const completedNatal: PaidReportChapter[] = [];
    for (const chEv of ev.chapters) {
      natalTotal++;
      try {
        const chObj = useLive
          ? await generatePaidBlueprintChapter({
              chEv,
              evidence: ev,
              lockedSample,
              locale,
              orderId: `eval_natal_${bc.id}`,
              priorChapters: summarizePrior(completedNatal),
            })
          : buildDeterministicPaidChapter(chEv, ev, lockedSample, locale);
        completedNatal.push(chObj);
        const vCheck = validatePaidChapterOutput(chObj, ev, { checkGrounding: true, chEv });
        const sCheck = validateV2PaidChapterStructure(chObj);
        if (vCheck.valid && sCheck.valid) {
          natalPassed++;
        } else {
          natalFailures.push(
            `${bc.id} ch${chEv.chapter} [${locale}]: ${[
              ...(!vCheck.valid ? vCheck.violations : []),
              ...(!sCheck.valid ? sCheck.missing : []),
            ].join('; ')}`,
          );
        }
        if (chEv.chapter <= 6) {
          natalChapterTexts.push(
            [
              chObj.coreTakeaway ?? '',
              chObj.body,
              ...(chObj.subsections ?? []).map((s) => s.content),
            ].join('\n'),
          );
        }
        natalAdvices.push(chObj.actionableAdvice ?? []);
      } catch (err) {
        natalFailures.push(
          `${bc.id} ch${chEv.chapter} [${locale}]: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    natalSamples.push(natalChapterTexts.join('\n'));
    natalDedupScores.push(computeCrossChapterAdviceDedup(natalAdvices, locale));

    // 3. Timing Almanac (5 Chapters — with cross-chapter priorChapters + monthlyCards in uniqueness)
    const timingEv = buildTimingInterpretationEvidence(chart, '2026-06-15T12:00:00Z');
    const timingChapterTexts: string[] = [];
    const timingAdvices: string[][] = [];
    const completedTiming: PaidReportChapter[] = [];
    for (const chEv of timingEv.chapters) {
      timingTotal++;
      try {
        const chObj = useLive
          ? await generateTimingAlmanacChapter({
              chEv,
              evidence: timingEv,
              lockedSample,
              locale,
              orderId: `eval_ord_${bc.id}`,
              priorChapters: summarizePrior(completedTiming),
            })
          : buildDeterministicTimingChapter(chEv, timingEv, lockedSample, locale);
        completedTiming.push(chObj);
        const tCheck = validateTimingChapterOutput(chObj, timingEv, { chEv });
        if (tCheck.valid) {
          timingPassed++;
        } else {
          timingFailures.push(`${bc.id} timing ch${chEv.chapter} [${locale}]: ${tCheck.violations.join('; ')}`);
        }
        if (chEv.chapter <= 2) {
          timingChapterTexts.push(
            [chObj.coreTakeaway ?? '', chObj.body, ...(chObj.subsections ?? []).map((s) => s.content)].join('\n'),
          );
        } else if (chEv.chapter === 3 || chEv.chapter === 4) {
          timingChapterTexts.push(
            (chObj.monthlyCards ?? []).map((c) => `${c.ganZhi} ${c.focus} ${c.precaution}`).join('\n'),
          );
        }
        timingAdvices.push(chObj.actionableAdvice ?? []);
      } catch (err) {
        timingFailures.push(
          `${bc.id} timing ch${chEv.chapter} [${locale}]: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    timingSamples.push(timingChapterTexts.join('\n'));
    timingDedupScores.push(computeCrossChapterAdviceDedup(timingAdvices, locale));
  }

  // 4. I Ching Single-Question Suite
  for (const ic of ichingCases) {
    const cast = castAndReadHexagram(ic.rawLines);
    if (cast.primaryHexagram.classicalRef?.leggeJudgment) {
      ichingClassicalHits++;
    }
    const question = locale === 'zh' ? ic.questionZh : ic.questionEn;
    try {
      const interp = useLive
        ? await generateIChingInterpretation({
            sessionId: `eval_ic_${ic.id}`,
            cast,
            questionText: question,
            locale,
          })
        : buildDeterministicIChingInterpretation(cast, question, locale);
      const icCheck = validateIChingOutput(interp, cast);
      if (icCheck.valid) {
        ichingPassed++;
      } else {
        ichingFailures.push(`${ic.id} [${locale}]: ${icCheck.violations.join('; ')}`);
      }
      ichingSamples.push(
        [interp.summary, interp.primaryMeaning, interp.changingGuidance ?? '', ...interp.realityChecks].join('\n'),
      );
    } catch (err) {
      ichingFailures.push(`${ic.id} [${locale}]: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const avg = (arr: number[]) => (arr.length === 0 ? 1 : arr.reduce((a, b) => a + b, 0) / arr.length);

  return [
    {
      suite: 'Free Profile',
      locale,
      mode,
      totalUnits: baziCases.length,
      passedUnits: freePassed,
      passRate: baziCases.length ? freePassed / baziCases.length : 0,
      uniquenessScore: computeCrossCaseUniqueness(freeSamples, locale),
      dedupScore: 1,
      classicalCoverageRate: baziCases.length ? baziClassicalHits / baziCases.length : 0,
      failures: freeFailures,
    },
    {
      suite: 'Natal Blueprint (7-Ch)',
      locale,
      mode,
      totalUnits: natalTotal,
      passedUnits: natalPassed,
      passRate: natalTotal ? natalPassed / natalTotal : 0,
      uniquenessScore: computeCrossCaseUniqueness(natalSamples, locale),
      dedupScore: avg(natalDedupScores),
      classicalCoverageRate: baziCases.length ? baziClassicalHits / baziCases.length : 0,
      failures: natalFailures,
    },
    {
      suite: 'Timing Almanac (5-Ch)',
      locale,
      mode,
      totalUnits: timingTotal,
      passedUnits: timingPassed,
      passRate: timingTotal ? timingPassed / timingTotal : 0,
      uniquenessScore: computeCrossCaseUniqueness(timingSamples, locale),
      dedupScore: avg(timingDedupScores),
      classicalCoverageRate: baziCases.length ? baziClassicalHits / baziCases.length : 0,
      failures: timingFailures,
    },
    {
      suite: 'I Ching Single-Question',
      locale,
      mode,
      totalUnits: ichingCases.length,
      passedUnits: ichingPassed,
      passRate: ichingCases.length ? ichingPassed / ichingCases.length : 0,
      uniquenessScore: computeCrossCaseUniqueness(ichingSamples, locale),
      dedupScore: 1,
      classicalCoverageRate: ichingCases.length ? ichingClassicalHits / ichingCases.length : 0,
      failures: ichingFailures,
    },
  ];
}

async function main() {
  const { live, json, locales, limit } = parseCliArgs(process.argv.slice(2));
  const providerMode = getAiProviderMode();
  const useLive = live && providerMode !== 'deterministic_fallback';

  if (live && !useLive && !json) {
    console.warn(
      '⚠️  --live requested but neither AI_GATEWAY_BASE_URL nor AI_GATEWAY_API_KEY is set; running deterministic baseline.',
    );
  }
  if (limit < 2 && !json) {
    console.warn('⚠️  --limit < 2 disables meaningful cross-case uniqueness comparison.');
  }

  const results: SuiteMetrics[] = [];
  for (const loc of locales) {
    results.push(...(await runSuiteForLocale(loc, useLive, limit)));
  }

  const allFailures = results.flatMap((r) => r.failures);
  const emptySuites = results.filter((r) => r.totalUnits === 0);
  const lowUniqueness = limit >= 2 ? results.filter((r) => r.uniquenessScore < 0.45) : [];
  const lowDedup = results.filter((r) => r.dedupScore < 0.9);
  const passedGate =
    allFailures.length === 0 &&
    emptySuites.length === 0 &&
    lowUniqueness.length === 0 &&
    lowDedup.length === 0;

  if (json) {
    console.log(JSON.stringify({ passedGate, providerMode, useLive, results }, null, 2));
  } else {
    console.log(
      `\n=== IChingNames Golden Content Evaluation (${useLive ? `LIVE: ${providerMode}` : 'DETERMINISTIC BASELINE'}) ===`,
    );
    console.log(
      'Suite'.padEnd(25) +
        'Lang'.padEnd(6) +
        'Mode'.padEnd(15) +
        'Pass Rate'.padEnd(15) +
        'Uniqueness'.padEnd(12) +
        'Dedup'.padEnd(9) +
        'Classical',
    );
    console.log('-'.repeat(91));
    for (const r of results) {
      console.log(
        r.suite.padEnd(25) +
          r.locale.toUpperCase().padEnd(6) +
          r.mode.padEnd(15) +
          `${r.passedUnits}/${r.totalUnits} (${formatPct(r.passRate)})`.padEnd(15) +
          formatPct(r.uniquenessScore).padEnd(12) +
          formatPct(r.dedupScore).padEnd(9) +
          formatPct(r.classicalCoverageRate),
      );
    }
    if (allFailures.length > 0) {
      console.error('\n❌ Guardrail / Grounding Failures:');
      for (const f of allFailures) console.error(`  - ${f}`);
    }
    if (emptySuites.length > 0) {
      console.error('\n❌ Empty evaluation suite(s):', emptySuites.map((r) => r.suite).join(', '));
    }
    if (lowUniqueness.length > 0) {
      console.error(
        '\n❌ Low Uniqueness (<45%):',
        lowUniqueness.map((r) => `${r.suite}[${r.locale}]`).join(', '),
      );
    }
    if (lowDedup.length > 0) {
      console.error(
        '\n❌ Low Cross-Chapter Dedup (<90%):',
        lowDedup.map((r) => `${r.suite}[${r.locale}]`).join(', '),
      );
    }
    console.log(
      passedGate
        ? '\n✓ Golden Content Evaluation Gate PASSED.\n'
        : '\n❌ Golden Content Evaluation Gate FAILED.\n',
    );
  }

  if (!passedGate) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Golden eval crashed:', err);
  process.exit(1);
});
