import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildInterpretationEvidence,
  buildTimingInterpretationEvidence,
  calculateBaziChart,
} from '@iching/core';

const { mockGenerateText } = vi.hoisted(() => ({
  mockGenerateText: vi.fn(),
}));

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>();
  return {
    ...actual,
    generateText: mockGenerateText,
  };
});

import { POST as postProfileRoute } from '../src/app/api/bazi/profile/route';
import { POST as postCheckoutRoute } from '../src/app/api/checkout/route';
import { POST as postStripeWebhookRoute } from '../src/app/api/webhooks/stripe/route';
import { __resetCreditsMemoryForTests } from '../src/lib/credits/ledger';
import { __resetEmailLogsForTests } from '../src/lib/email';
import { buildDeterministicFreeProfile } from '../src/lib/free-profile-gen';
import { __resetRateLimiterForTests } from '../src/lib/guardrails';
import {
  buildDeterministicPaidChapter,
  runReportJobWorker,
  validatePaidChapterOutput,
} from '../src/lib/paid-report-gen';
import {
  findGroundingViolations,
  findMonthlyGuidanceViolations,
} from '../src/lib/report-guardrails';
import { __resetMemoryStoreForTests } from '../src/lib/store';
import {
  __resetCommercialMemoryForTests,
  getReportJobByOrderId,
} from '../src/lib/store-commercial';
import {
  buildDeterministicTimingChapter,
  validateTimingChapterOutput,
} from '../src/lib/timing-report-gen';

function extractCookieValue(res: Response, name: string): string {
  const sc = res.headers.get('set-cookie') ?? '';
  for (const part of sc.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${name}=`)) return trimmed;
  }
  return '';
}

describe('Content Quality Optimization: Groundedness, Self-Correction, Cross-Chapter Memory & Uniqueness', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    __resetMemoryStoreForTests();
    __resetCommercialMemoryForTests();
    __resetEmailLogsForTests();
    __resetRateLimiterForTests();
    __resetCreditsMemoryForTests();
    mockGenerateText.mockReset();
    delete process.env.PAYMENT_PROVIDER;
    delete process.env.PADDLE_API_KEY;
    delete process.env.CREEM_API_KEY;
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.AI_GATEWAY_API_KEY;
    delete process.env.AI_GATEWAY_BASE_URL;
    delete process.env.RESEND_API_KEY;
  });

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  it('findGroundingViolations & findMonthlyGuidanceViolations reject ungrounded or hallucinated outputs', () => {
    // 1. Generic Barnum text with no Day Master token -> fails grounding
    const genericViolations = findGroundingViolations({
      text: 'You are thoughtful and value authenticity in work and relationships.',
      evidenceAnchors: ['General Temperament', 'Work Balance'],
      dayMasterTokens: ['庚', 'Geng', '庚金'],
      chapterFactTokens: ['乙巳', '正财'],
    });
    expect(genericViolations.length).toBe(3);

    // 2. Properly grounded text -> passes
    const groundedViolations = findGroundingViolations({
      text: 'As a Geng Metal Day Master paired with Month Pillar 乙巳 (正财), you thrive on crisp deliverables.',
      evidenceAnchors: ['Day Master: Geng Metal', 'Month Pillar: 乙巳'],
      dayMasterTokens: ['庚', 'Geng', '庚金'],
      chapterFactTokens: ['乙巳', '正财'],
    });
    expect(groundedViolations).toEqual([]);

    // 3. Monthly guidance coverage: missing index 6 & hallucinated index 9
    const monthlyViolations = findMonthlyGuidanceViolations(
      [
        { index: 1, focus: 'f1', precaution: 'p1' },
        { index: 2, focus: 'f2', precaution: 'p2' },
        { index: 3, focus: 'f3', precaution: 'p3' },
        { index: 4, focus: 'f4', precaution: 'p4' },
        { index: 5, focus: 'f5', precaution: 'p5' },
        { index: 9, focus: 'f9', precaution: 'p9' },
      ],
      [1, 2, 3, 4, 5, 6],
    );
    expect(monthlyViolations.some((v) => v.includes('Hallucinated'))).toBe(true);
    expect(monthlyViolations.some((v) => v.includes('Missing'))).toBe(true);

    // Exact 6 indices -> passes
    expect(
      findMonthlyGuidanceViolations(
        [1, 2, 3, 4, 5, 6].map((index) => ({ index, focus: `focus ${index}`, precaution: `prec ${index}` })),
        [1, 2, 3, 4, 5, 6],
      ),
    ).toEqual([]);
  });

  it('Feeds validation violations back on retry (self-correction) and passes priorChapters to subsequent chapters', async () => {
    const profRes = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '60.0.0.1' },
        body: JSON.stringify({
          birthInput: {
            date: { year: 1992, month: 5, day: 14 },
            time: { kind: 'exact', hour: 9, minute: 30 },
            location: {
              displayName: 'New York, US',
              countryCode: 'US',
              ianaTimeZone: 'America/New_York',
              longitude: -74.006,
              precision: 'city_center',
            },
          },
        }),
      }),
    );
    const visitorCookie = extractCookieValue(profRes, 'iching_vid');
    const prof = await profRes.json();

    const chkRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: visitorCookie },
        body: JSON.stringify({ chartId: prof.chartId, email: 'self-correct@example.com' }),
      }),
    );
    const { orderId } = await chkRes.json();

    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'x-skip-worker-dispatch': '1' },
        body: JSON.stringify({
          eventId: `evt_sc_${orderId}`,
          eventType: 'checkout.session.completed',
          orderIdHint: orderId,
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );
    const job = (await getReportJobByOrderId(orderId))!;

    process.env.AI_GATEWAY_BASE_URL = 'http://127.0.0.1:4000/v1';
    process.env.PAID_REPORT_MODEL = 'test-model';

    const capturedPayloads: Array<Record<string, unknown>> = [];
    let ch1Attempt = 0;

    mockGenerateText.mockImplementation(async (args: { prompt: string }) => {
      const payload = JSON.parse(args.prompt) as Record<string, unknown>;
      capturedPayloads.push(payload);
      const chNum = (payload.chapter as { chapter: number; title: string }).chapter;

      if (chNum === 1 && ch1Attempt === 0) {
        ch1Attempt++;
        // Ungrounded generic output (omits Geng / 庚 completely!) -> must fail grounding & retry with correctionRequired
        return {
          output: {
            title: 'Chapter 1: Core Personality',
            coreTakeaway: 'You value harmony and steady personal progress in daily life.',
            evidenceAnchors: ['General Balance'],
            body: 'A long enough generic paragraph that mentions no real Day Master or pillar characters at all.',
            subsections: [{ heading: 'Overview', content: 'Generic overview without concrete chart grounding.' }],
            actionableAdvice: ['Take a walk every afternoon to clear your mind.'],
            reflectionQuestions: ['What brings you calm?'],
          },
          usage: { inputTokens: 100, outputTokens: 80 },
        };
      }

      return {
        output: {
          title: `Chapter ${chNum}: Grounded Analysis`,
          coreTakeaway: `Geng Metal insight for chapter ${chNum} anchored to verified pillars.`,
          evidenceAnchors: ['Day Master: Geng (Yang Metal)', 'Verified 4-Pillar Snapshot'],
          body: `Grounded narrative for Geng Metal in chapter ${chNum}, avoiding any repetition of earlier chapters.`,
          subsections: [
            { heading: `Dynamic ${chNum}.1`, content: 'Specific Geng Metal structural mechanism in everyday work.' },
            { heading: `Hypothetical Scenario ${chNum}.2`, content: 'Hypothetical scenario tailored to Geng Metal pacing.' },
          ],
          actionableAdvice: [`Unique Geng Metal experiment for chapter ${chNum}.`],
          reflectionQuestions:
            chNum === 7
              ? ['Q1 for Geng?', 'Q2 for Geng?', 'Q3 for Geng?']
              : [`Focused question for chapter ${chNum}?`],
        },
        usage: { inputTokens: 120, outputTokens: 160 },
      };
    });

    const res = await runReportJobWorker(job.id, { skipEmailDelivery: true });
    expect(res.status).toBe('completed');

    // Attempt 2 of Ch1 must contain correctionRequired referencing Day Master grounding
    const ch1RetryPayload = capturedPayloads[1];
    expect(ch1RetryPayload.correctionRequired).toBeDefined();
    const violations = (ch1RetryPayload.correctionRequired as { violations: string[] }).violations;
    expect(violations.some((v) => v.includes('Missing Day Master grounding'))).toBe(true);

    // Ch2 payload must contain priorChapters with Ch1's summary
    const ch2Payload = capturedPayloads[2];
    const prior = ch2Payload.priorChapters as Array<{ chapter: number; coreTakeaway: string }>;
    expect(prior).toHaveLength(1);
    expect(prior[0].chapter).toBe(1);
    expect(prior[0].coreTakeaway).toContain('Geng Metal');
  });

  it('Produces genuinely differentiated deterministic content across distinct Day Masters (Geng vs Gui) in both ZH and EN', () => {
    const chartGeng = calculateBaziChart({
      date: { year: 1992, month: 5, day: 14 },
      time: { kind: 'exact', hour: 9, minute: 30 },
      location: {
        displayName: 'New York, US',
        countryCode: 'US',
        ianaTimeZone: 'America/New_York',
        longitude: -74.006,
        precision: 'city_center',
      },
    });
    const chartGui = calculateBaziChart({
      date: { year: 1995, month: 8, day: 20 },
      time: { kind: 'exact', hour: 14, minute: 20 },
      location: {
        displayName: 'Shanghai, CN',
        countryCode: 'CN',
        ianaTimeZone: 'Asia/Shanghai',
        longitude: 121.4737,
        precision: 'city_center',
      },
    });

    const evGeng = buildInterpretationEvidence(chartGeng);
    const evGui = buildInterpretationEvidence(chartGui);

    for (const locale of ['zh', 'en'] as const) {
      const freeGeng = buildDeterministicFreeProfile(chartGeng, evGeng, locale);
      const freeGui = buildDeterministicFreeProfile(chartGui, evGui, locale);

      expect(freeGeng.headline).not.toBe(freeGui.headline);
      expect(freeGeng.dayMasterSummary).not.toBe(freeGui.dayMasterSummary);
      expect(freeGeng.everydayTension).not.toBe(freeGui.everydayTension);

      const lockedGeng = {
        id: 'fp_geng',
        chartId: 'c_geng',
        chartFingerprint: chartGeng.chartFingerprint,
        promptVersion: `free-v1.0.0:${locale}`,
        profileContent: freeGeng,
        sampleChapter: {
          title: freeGeng.sampleChapterTitle,
          body: freeGeng.sampleChapterBody,
          hypotheticalScenarioNote: freeGeng.hypotheticalScenarioNote,
        },
        model: 'deterministic-template',
        createdAt: new Date(),
      };
      const lockedGui = {
        ...lockedGeng,
        id: 'fp_gui',
        chartId: 'c_gui',
        chartFingerprint: chartGui.chartFingerprint,
        profileContent: freeGui,
        sampleChapter: {
          title: freeGui.sampleChapterTitle,
          body: freeGui.sampleChapterBody,
          hypotheticalScenarioNote: freeGui.hypotheticalScenarioNote,
        },
      };

      // Every single Natal Blueprint chapter passes strict validation & differs meaningfully
      for (let i = 0; i < 7; i++) {
        const chGeng = buildDeterministicPaidChapter(evGeng.chapters[i], evGeng, lockedGeng, locale);
        const chGui = buildDeterministicPaidChapter(evGui.chapters[i], evGui, lockedGui, locale);
        expect(validatePaidChapterOutput(chGeng, evGeng, { checkGrounding: true })).toEqual({ valid: true });
        expect(validatePaidChapterOutput(chGui, evGui, { checkGrounding: true })).toEqual({ valid: true });
        expect(chGeng.coreTakeaway).not.toBe(chGui.coreTakeaway);
        const subTextGeng = (chGeng.subsections ?? []).map((s) => s.content).join('\n');
        const subTextGui = (chGui.subsections ?? []).map((s) => s.content).join('\n');
        expect(subTextGeng).not.toBe(subTextGui);
      }

      // Every single Timing Almanac chapter passes strict validation & differs meaningfully
      const tEvGeng = buildTimingInterpretationEvidence(chartGeng, '2026-06-15T12:00:00Z');
      const tEvGui = buildTimingInterpretationEvidence(chartGui, '2026-06-15T12:00:00Z');
      for (let i = 0; i < 5; i++) {
        const tGeng = buildDeterministicTimingChapter(tEvGeng.chapters[i], tEvGeng, lockedGeng, locale);
        const tGui = buildDeterministicTimingChapter(tEvGui.chapters[i], tEvGui, lockedGui, locale);
        expect(validateTimingChapterOutput(tGeng, tEvGeng, { chEv: tEvGeng.chapters[i] })).toEqual({ valid: true });
        expect(validateTimingChapterOutput(tGui, tEvGui, { chEv: tEvGui.chapters[i] })).toEqual({ valid: true });
        expect(tGeng.coreTakeaway).not.toBe(tGui.coreTakeaway);
      }
    }
  });
});
