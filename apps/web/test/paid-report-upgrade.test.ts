import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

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

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    React.createElement('a', { href, ...rest }, children),
}));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => undefined,
  }),
}));

import { POST as postProfileRoute } from '../src/app/api/bazi/profile/route';
import { POST as postCheckoutRoute } from '../src/app/api/checkout/route';
import { POST as postRefundRoute } from '../src/app/api/orders/[orderId]/refund/route';
import { GET as getOrderStatusRoute } from '../src/app/api/orders/[orderId]/status/route';
import { GET as getReportRoute } from '../src/app/api/reports/[orderId]/route';
import { POST as postStripeWebhookRoute } from '../src/app/api/webhooks/stripe/route';
import ReportReadPage from '../src/app/report/[orderId]/page';
import { __resetCreditsMemoryForTests } from '../src/lib/credits/ledger';
import { __getEmailLogsForTests, __resetEmailLogsForTests } from '../src/lib/email';
import { __resetRateLimiterForTests } from '../src/lib/guardrails';
import {
  buildDeterministicPaidChapter,
  normalizePaidChapterTitle,
  PaidChapterOutputSchema,
  runReportJobWorker,
  sanitizeFactsForLocale,
  validatePaidChapterOutput,
  validateV21PaidChapterStructure,
  validateV2PaidChapterStructure,
} from '../src/lib/paid-report-gen';
import {
  buildExecutiveSummary,
  extractInlineScenario,
  parseReadableBlocks,
  splitAdviceLead,
  splitChapterTitle,
  splitReadableParagraphs,
} from '../src/lib/report-format';
import {
  TimingChapterOutputSchema,
  validateTimingChapterOutput,
} from '../src/lib/timing-report-gen';
import { buildInterpretationEvidence, buildTimingInterpretationEvidence, calculateBaziChart } from '@iching/core';
import { deliverClaimedReportEmail } from '../src/lib/email';
import {
  __getMemoryLlmLogsForTests,
  __resetMemoryStoreForTests,
  getFreeProfileById,
} from '../src/lib/store';
import {
  __resetCommercialMemoryForTests,
  claimReportJobLease,
  completeReportJob,
  confirmUserDataDeletion,
  findSweepableJobsAndEmails,
  getOrderById,
  getReportJobByOrderId,
  issueReportAccessToken,
} from '../src/lib/store-commercial';

function extractCookieValue(res: Response, name: string): string {
  const sc = res.headers.get('set-cookie') ?? '';
  for (const part of sc.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${name}=`)) return trimmed;
  }
  return '';
}

describe('Paid Report v2 Upgrade: Strict JSON Schema, LLM Retry & SSR Rendering', () => {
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

  it('PaidChapterOutputSchema satisfies strict: true JSON Schema (all 10 properties required, no null unions)', () => {
    const jsonSchema = z.toJSONSchema(PaidChapterOutputSchema) as {
      properties?: Record<string, unknown>;
      required?: string[];
    };
    const propKeys = Object.keys(jsonSchema.properties ?? {});
    expect(propKeys).toEqual([
      'title',
      'keywords',
      'coreTakeaway',
      'highlightPair',
      'evidenceAnchors',
      'body',
      'subsections',
      'scenarioCard',
      'actionableAdvice',
      'reflectionQuestions',
    ]);
    expect(new Set(jsonSchema.required ?? [])).toEqual(new Set(propKeys));

    const serialized = JSON.stringify(jsonSchema);
    expect(serialized).not.toContain('"type":"null"');

    const subItems = (jsonSchema.properties?.subsections as { items?: { required?: string[] } })?.items;
    expect(new Set(subItems?.required ?? [])).toEqual(new Set(['heading', 'content']));

    const highlightProps = jsonSchema.properties?.highlightPair as { required?: string[] };
    expect(new Set(highlightProps?.required ?? [])).toEqual(new Set(['strength', 'risk']));

    const scenarioProps = jsonSchema.properties?.scenarioCard as { required?: string[] };
    expect(new Set(scenarioProps?.required ?? [])).toEqual(
      new Set(['situation', 'instinct', 'betterMove']),
    );
  });

  it('Retries LLM val_failed (forbidden word / blank v2 field) and persists valid v2 output', async () => {
    // 1. Create chart & checkout in deterministic fallback mode first
    const profRes = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '50.0.0.1' },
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
        body: JSON.stringify({ chartId: prof.chartId, email: 'llm-retry@example.com' }),
      }),
    );
    const { orderId } = await chkRes.json();

    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'x-skip-worker-dispatch': '1' },
        body: JSON.stringify({
          eventId: `evt_llm_${orderId}`,
          eventType: 'checkout.session.completed',
          orderIdHint: orderId,
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );
    const job = (await getReportJobByOrderId(orderId))!;

    // Enable local gateway mode for paid worker
    process.env.AI_GATEWAY_BASE_URL = 'http://127.0.0.1:4000/v1';
    process.env.PAID_REPORT_MODEL = 'deepseek-flash';

    let ch1Calls = 0;
    let ch2Calls = 0;
    let ch3Calls = 0;
    mockGenerateText.mockImplementation(async (args: { prompt: string }) => {
      const payload = JSON.parse(args.prompt) as {
        chapter: { chapter: number; title: string };
        correctionRequired?: { violations: string[] };
      };
      const chNum = payload.chapter.chapter;

      if (chNum === 1 && ch1Calls === 0) {
        ch1Calls++;
        // Attempt 1 violates forbidden phrase in coreTakeaway -> must record val_failed and retry!
        return {
          output: {
            title: 'Ch1 Core Nature',
            keywords: ['Geng Metal', 'Balance'],
            coreTakeaway: 'Your favorable element is Fire for balance.',
            highlightPair: {
              strength: 'Steady clarity in structured environments.',
              risk: 'Tightening too hard under deadlines.',
            },
            evidenceAnchors: ['Day Master: Geng'],
            body: 'A sufficiently long overview body discussing Geng Metal clarity and rhythm.',
            subsections: [{ heading: 'Surface vs Hidden', content: 'Detailed analysis of surface vs hidden stems.' }],
            scenarioCard: {
              situation: 'Hypothetical scenario: Conflicting requests arrive before noon.',
              instinct: 'Fix everything immediately.',
              betterMove: 'Clarify priority order first.',
            },
            actionableAdvice: ['Observe pacing: Track focus shifts carefully this week.'],
            reflectionQuestions: ['What drains your focus?'],
          },
          usage: { inputTokens: 100, outputTokens: 80 },
        };
      }

      if (chNum === 2 && ch2Calls === 0) {
        ch2Calls++;
        // Attempt 1 on ch2 returns whitespace-only coreTakeaway -> validateV2PaidChapterStructure rejects!
        return {
          output: {
            title: 'Ch2 Strengths',
            keywords: ['Geng Metal', 'Standards'],
            coreTakeaway: '          ',
            highlightPair: {
              strength: 'Strong quality instincts on complex projects.',
              risk: 'Over-polishing non-core tasks.',
            },
            evidenceAnchors: ['Day Master: Geng'],
            body: 'A sufficiently long overview body discussing Geng Metal strengths and blind spots.',
            subsections: [{ heading: 'Strengths', content: 'Detailed analysis of everyday strengths.' }],
            scenarioCard: {
              situation: 'Hypothetical scenario: Deadline gets pulled forward by two days.',
              instinct: 'Work late quietly to keep every detail perfect.',
              betterMove: 'Trim scope to the single must-have deliverable.',
            },
            actionableAdvice: ['Define milestones: Set an 80% checkpoint before shipping.'],
            reflectionQuestions: ['Where did caution stall progress?'],
          },
          usage: { inputTokens: 100, outputTokens: 80 },
        };
      }

      if (chNum === 3 && ch3Calls === 0) {
        ch3Calls++;
        // Attempt 1 on ch3 returns whitespace-only highlightPair -> validateV21PaidChapterStructure rejects!
        return {
          output: {
            title: 'Career & Work Rhythm: Clear ownership helps',
            keywords: ['Geng Metal', 'Ownership'],
            coreTakeaway: 'Geng Metal works best with clear accountability.',
            highlightPair: {
              strength: '     ',
              risk: '     ',
            },
            evidenceAnchors: ['Day Master: Geng'],
            body: 'A sufficiently long overview body discussing Geng Metal work rhythm and ownership.',
            subsections: [{ heading: 'Work Rhythm', content: 'Detailed analysis of role boundaries.' }],
            scenarioCard: {
              situation: 'Hypothetical scenario: Ambiguous mandate lands on your desk.',
              instinct: 'Fill every gap silently.',
              betterMove: 'Write a 3-line scope note first.',
            },
            actionableAdvice: ['Clarify scope: Confirm the single outcome upfront.'],
            reflectionQuestions: ['Which handoff feels fuzzy?'],
          },
          usage: { inputTokens: 100, outputTokens: 80 },
        };
      }

      if (chNum === 3 && ch3Calls === 1) {
        expect(payload.correctionRequired?.violations.join('; ')).toContain('highlightPair');
      }

      return {
        output: {
          title: `Chapter ${chNum}: ${payload.chapter.title}`,
          keywords: ['Geng Metal', `Insight ${chNum}`],
          coreTakeaway: `Grounded takeaway for chapter ${chNum} anchored to verified chart facts.`,
          highlightPair: {
            strength: `Clear Geng Metal strength highlighted in chapter ${chNum}.`,
            risk: `Stress-driven Geng Metal tension highlighted in chapter ${chNum}.`,
          },
          evidenceAnchors: ['Day Master: Geng (Yang Metal)', '4 Verified Pillars'],
          body: `Cohesive narrative overview for chapter ${chNum} staying strictly within allowedFacts.`,
          subsections: [
            {
              heading: `Primary Dynamic ${chNum}.1`,
              content: 'Detailed grounded reflection anchored strictly to observable chart themes.',
            },
            {
              heading: `Hypothetical Scenario ${chNum}.2`,
              content: 'Hypothetical scenario illustrating how daily routines respond under mild pressure.',
            },
          ],
          scenarioCard: {
            situation: `Hypothetical scenario for chapter ${chNum} under mild urgency.`,
            instinct: 'Try to absorb every detail immediately.',
            betterMove: 'Align on one priority before taking action.',
          },
          actionableAdvice: [
            `Experiment A: Practical step for chapter ${chNum}.`,
            `Experiment B: Secondary check for chapter ${chNum}.`,
          ],
          reflectionQuestions:
            chNum === 7
              ? ['Question one for reflection?', 'Question two for reflection?', 'Question three for reflection?']
              : [`Focused reflection question for chapter ${chNum}?`],
        },
        usage: { inputTokens: 120, outputTokens: 180 },
      };
    });

    const workerRes = await runReportJobWorker(job.id, { skipEmailDelivery: true });
    expect(workerRes.status).toBe('completed');

    const logs = __getMemoryLlmLogsForTests().filter((l) => l.refId === orderId);
    const ch1Logs = logs.filter((l) => l.section === 'ch1');
    expect(ch1Logs.map((l) => l.status)).toEqual(['val_failed', 'ok']);
    const ch2Logs = logs.filter((l) => l.section === 'ch2');
    expect(ch2Logs.map((l) => l.status)).toEqual(['val_failed', 'ok']);
    const ch3Logs = logs.filter((l) => l.section === 'ch3');
    expect(ch3Logs.map((l) => l.status)).toEqual(['val_failed', 'ok']);

    const readyJob = (await getReportJobByOrderId(orderId))!;
    expect(readyJob.status).toBe('ready');
    expect(readyJob.reportContent?.templateVersion).toBe('paid-v2.1.0');
    expect(readyJob.reportContent?.chapters).toHaveLength(7);
    expect(readyJob.reportContent?.chapters[0].title).toMatch(/^Core Nature: /);
    expect(readyJob.reportContent?.chapters[6].title).toMatch(/^Action Playbook: /);

    expect(
      validateV2PaidChapterStructure({
        chapter: 1,
        title: 'Legacy',
        body: 'Legacy body only',
      }),
    ).toEqual({
      valid: false,
      missing: ['coreTakeaway', 'evidenceAnchors', 'subsections', 'actionableAdvice', 'reflectionQuestions'],
    });
    expect(
      validateV21PaidChapterStructure({
        chapter: 1,
        title: 'V2 Only',
        body: 'V2 body only',
      }),
    ).toEqual({
      valid: false,
      missing: ['keywords', 'highlightPair', 'scenarioCard'],
    });
  });

  it('ReportReadPage SSR & API handle both upgraded v2 ZH reports and legacy v1 minimal reports safely', async () => {
    // 1. Upgraded Chinese v2 report end-to-end
    const profZh = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '50.0.0.2' },
        body: JSON.stringify({
          birthInput: {
            date: { year: 1995, month: 8, day: 20 },
            time: { kind: 'exact', hour: 14, minute: 20 },
            location: {
              displayName: 'Shanghai, CN',
              countryCode: 'CN',
              ianaTimeZone: 'Asia/Shanghai',
              longitude: 121.4737,
              precision: 'city_center',
            },
          },
          locale: 'zh',
        }),
      }),
    );
    const cookieZh = extractCookieValue(profZh, 'iching_vid');
    const pZh = await profZh.json();
    const chkZh = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: cookieZh },
        body: JSON.stringify({ chartId: pZh.chartId, email: 'ssr-zh@example.com', locale: 'zh' }),
      }),
    );
    const { orderId: zhOrderId } = await chkZh.json();
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        body: JSON.stringify({
          eventId: `evt_ssr_zh_${zhOrderId}`,
          eventType: 'checkout.session.completed',
          orderIdHint: zhOrderId,
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );

    const issuedZh = (await issueReportAccessToken(zhOrderId, 'email'))!;
    const v2Element = await ReportReadPage({
      params: Promise.resolve({ orderId: zhOrderId }),
      searchParams: Promise.resolve({ token: issuedZh.rawToken }),
    });
    const v2Html = renderToStaticMarkup(v2Element);
    expect(v2Html).toContain('全篇目录导航');
    expect(v2Html).toContain('1 分钟读懂你的《本命典》');
    expect(v2Html).toContain('完整深读模式');
    expect(v2Html).toContain('3 分钟速览模式');
    expect(v2Html).toContain('顺境红利');
    expect(v2Html).toContain('高压坑点');
    expect(v2Html).toContain('现实场景拆解');
    expect(v2Html).toContain('打印 / 导出 A4 PDF');
    expect(v2Html).toContain('本章核心洞察');
    expect(v2Html).toContain('aria-label="确定性依据锚点"');
    expect(v2Html).toContain('日主：癸水');
    expect(v2Html).toContain('可落地微调建议');
    expect(v2Html).toContain('深度自省问题');
    expect(v2Html).toContain('确定性计算口径与方法论透明度附录');
    expect(v2Html).toContain('<strong class="font-semibold text-[#103d36]">记录耗能与回血清单</strong>');
    expect(v2Html).not.toContain('01</span>第一章');

    // 2. Legacy v1 minimal report (no templateVersion, no v2 chapter subfields) renders cleanly & returns 200 on API
    const profLegacy = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '50.0.0.3' },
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
    const cookieLeg = extractCookieValue(profLegacy, 'iching_vid');
    const pLeg = await profLegacy.json();
    const chkLeg = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: cookieLeg },
        body: JSON.stringify({ chartId: pLeg.chartId, email: 'legacy-ssr@example.com' }),
      }),
    );
    const { orderId: legOrderId } = await chkLeg.json();
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'x-skip-worker-dispatch': '1' },
        body: JSON.stringify({
          eventId: `evt_leg_${legOrderId}`,
          eventType: 'checkout.session.completed',
          orderIdHint: legOrderId,
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );
    const legJob = (await getReportJobByOrderId(legOrderId))!;
    await completeReportJob(legJob.id, legJob.leaseEpoch, {
      headline: 'Legacy V1 Headline',
      lockedFreeProfileId: pLeg.freeProfile.id,
      rulesetVersion: 'bazi-v1.0.0-tst-zi23',
      hourPillarOmitted: false,
      chapters: [
        { chapter: 1, title: 'Legacy Chapter 1', body: 'Legacy chapter 1 plain text body without v2 subfields.' },
        { chapter: 2, title: 'Legacy Chapter 2', body: 'Legacy chapter 2 plain text body without v2 subfields.' },
      ],
    });
    const issuedLeg = (await issueReportAccessToken(legOrderId, 'email'))!;
    const legApiRes = await getReportRoute(
      new Request(`http://localhost/api/reports/${legOrderId}?token=${encodeURIComponent(issuedLeg.rawToken)}`),
      { params: Promise.resolve({ orderId: legOrderId }) },
    );
    expect(legApiRes.status).toBe(200);
    const legApiBody = await legApiRes.json();
    expect(legApiBody.report.chapters).toHaveLength(2);

    const legElement = await ReportReadPage({
      params: Promise.resolve({ orderId: legOrderId }),
      searchParams: Promise.resolve({ token: issuedLeg.rawToken }),
    });
    const legHtml = renderToStaticMarkup(legElement);
    expect(legHtml).toContain('Legacy V1 Headline');
    expect(legHtml).toContain('Legacy chapter 1 plain text body without v2 subfields.');
    expect(legHtml).not.toContain('Core Takeaway');
  });

  it('P1 Timing Almanac ($12.99): strict JSON Schema, 5-chapter E2E + 12 monthly cards, 3-pillar guardrails & SSR', async () => {
    // 1. Strict JSON Schema compliance for TimingChapterOutputSchema
    const timingJsonSchema = z.toJSONSchema(TimingChapterOutputSchema) as {
      properties?: Record<string, unknown>;
      required?: string[];
    };
    const tKeys = Object.keys(timingJsonSchema.properties ?? {});
    expect(new Set(timingJsonSchema.required ?? [])).toEqual(new Set(tKeys));
    expect(JSON.stringify(timingJsonSchema)).not.toContain('"type":"null"');

    // 2. End-to-end Chinese 4-pillar Timing Almanac ($12.99)
    const profRes = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '50.0.0.10' },
        body: JSON.stringify({
          birthInput: {
            date: { year: 1995, month: 8, day: 20 },
            time: { kind: 'exact', hour: 14, minute: 20 },
            location: {
              displayName: 'Shanghai, CN',
              countryCode: 'CN',
              ianaTimeZone: 'Asia/Shanghai',
              longitude: 121.4737,
              precision: 'city_center',
            },
          },
          locale: 'zh',
        }),
      }),
    );
    const visitorCookie = extractCookieValue(profRes, 'iching_vid');
    const prof = await profRes.json();

    const chkRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: visitorCookie },
        body: JSON.stringify({
          chartId: prof.chartId,
          email: 'almanac-zh@example.com',
          locale: 'zh',
          productType: 'timing_almanac',
        }),
      }),
    );
    expect(chkRes.status).toBe(200);
    const orderSessCookie = extractCookieValue(chkRes, 'iching_order_sess');
    const chk = await chkRes.json();
    expect(chk.productType).toBe('timing_almanac');

    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        body: JSON.stringify({
          eventId: `evt_almanac_${chk.orderId}`,
          eventType: 'checkout.session.completed',
          orderIdHint: chk.orderId,
          paymentStatus: 'paid',
          amountTotalCents: 1200,
          currency: 'usd',
        }),
      }),
    );

    const statusRes = await getOrderStatusRoute(
      new Request(`http://localhost/api/orders/${chk.orderId}/status`, {
        headers: { cookie: orderSessCookie },
      }),
      { params: Promise.resolve({ orderId: chk.orderId }) },
    );
    expect(statusRes.status).toBe(200);
    const statusJson = await statusRes.json();
    expect(statusJson.productType).toBe('timing_almanac');
    expect(statusJson.amountCents).toBe(1200);
    expect(statusJson.totalSections).toBe(5);
    expect(statusJson.completedSections).toBe(5);
    expect(statusJson.canReadReport).toBe(true);

    const job = (await getReportJobByOrderId(chk.orderId))!;
    expect(job.status).toBe('ready');
    expect(job.reportContent?.productType).toBe('timing_almanac');
    expect(job.reportContent?.almanacSnapshot?.rollingMonths).toHaveLength(12);
    expect(job.reportContent?.chapters.map((c) => c.chapter)).toEqual([1, 2, 3, 4, 5]);
    expect(job.reportContent?.chapters[2].monthlyCards).toHaveLength(6);
    expect(job.reportContent?.chapters[3].monthlyCards).toHaveLength(6);

    const mail = __getEmailLogsForTests().find((m) => m.to === 'almanac-zh@example.com');
    expect(mail?.subject).toContain('岁时历');

    // SSR rendering of Timing Almanac
    const issued = (await issueReportAccessToken(chk.orderId, 'email'))!;
    const el = await ReportReadPage({
      params: Promise.resolve({ orderId: chk.orderId }),
      searchParams: Promise.resolve({ token: issued.rawToken }),
    });
    const html = renderToStaticMarkup(el);
    expect(html).toContain('岁时历');
    expect(html).toContain('M01');
    expect(html).toContain('M12');
    expect(html).toContain('发力重点');
    expect(html).toContain('注意事项');
    expect(html).toContain('查看《本命典》');

    // 3. Guardrail check: rejects forbidden terms inside monthlyCards in 3-pillar mode
    const london3 = calculateBaziChart({
      date: { year: 1988, month: 11, day: 15 },
      time: { kind: 'range', preset: 'afternoon', startHour: 12, endHour: 18 },
      location: {
        displayName: 'London, GB',
        countryCode: 'GB',
        ianaTimeZone: 'Europe/London',
        longitude: -0.1276,
        precision: 'city_center',
      },
    });
    const timingEv3 = buildTimingInterpretationEvidence(london3, '2026-12-18T04:00:00Z');
    expect(
      validateTimingChapterOutput(
        {
          chapter: 3,
          title: '第三章',
          body: '合法主体内容，不含任何违禁词汇。',
          monthlyCards: [
            {
              index: 1,
              ganZhi: '庚子',
              jieName: '大雪',
              dateRange: '2026-12-07 ~ 2027-01-05',
              tenGodLabel: '七杀',
              rhythmTag: 'steady_pace',
              focus: '本月适合稳健推进。',
              precaution: '结合时柱特征注意晚年安排。',
            },
          ],
        },
        timingEv3,
      ).valid,
    ).toBe(false);
    expect(
      validateTimingChapterOutput(
        {
          chapter: 2,
          title: '第二章',
          body: '合法主体内容，今年流年节奏平稳，适合按季度复盘。',
        },
        timingEv3,
      ),
    ).toEqual({ valid: true });
  });

  it('Standardizes 7-chapter titles, strips English imagery in ZH mode, rejects leaked English phrases in ZH anchors, and validates all deterministic chapters against PaidChapterOutputSchema', async () => {
    expect(normalizePaidChapterTitle('第一章 深秋沃土的琢玉之道：在厚重中提炼质感', 1, 'zh')).toBe(
      '性格底色：在厚重中提炼质感',
    );
    expect(normalizePaidChapterTitle('第一章：性格底色：稳重外表下的精细判断力', 1, 'zh')).toBe(
      '性格底色：稳重外表下的精细判断力',
    );
    expect(normalizePaidChapterTitle('性格底色：', 1, 'zh')).toBe(
      '性格底色：稳重外表下的精细判断力',
    );
    expect(normalizePaidChapterTitle('性格底色：性格底色：踏实可靠', 1, 'zh')).toBe(
      '性格底色：踏实可靠',
    );
    expect(normalizePaidChapterTitle('Chapter 6: Autumn Rhythm: Pace your energy', 6, 'en')).toBe(
      'Pacing & Recovery: Pace your energy',
    );
    expect(
      normalizePaidChapterTitle('Relationships & Communication: Clearer closeness', 5, 'en'),
    ).toBe('Relationships & Boundaries: Clearer closeness');

    const chart = calculateBaziChart({
      date: { year: 1978, month: 10, day: 14 },
      time: { kind: 'exact', hour: 21, minute: 0 },
      location: {
        displayName: 'Xian, CN',
        countryCode: 'CN',
        ianaTimeZone: 'Asia/Shanghai',
        longitude: 109.84,
        precision: 'city_center',
      },
    });
    const ev = buildInterpretationEvidence(chart);
    // Precondition: raw chapter 7 contains English imagery before sanitization
    expect(JSON.stringify(ev.chapters[6])).toContain('Rich garden soil');
    const sanitizedZh = sanitizeFactsForLocale(ev.chapters[6], 'zh');
    expect(JSON.stringify(sanitizedZh)).not.toContain('Rich garden soil');
    // EN mode preserves imagery
    const preservedEn = sanitizeFactsForLocale(ev.chapters[6], 'en');
    expect(JSON.stringify(preservedEn)).toContain('Rich garden soil');
    // Ch1 strips structuralSignaturesEn & guardrailHintEn
    const sanitizedCh1 = sanitizeFactsForLocale(ev.chapters[0], 'zh');
    expect(JSON.stringify(sanitizedCh1)).not.toContain('structuralSignaturesEn');
    expect(JSON.stringify(sanitizedCh1)).not.toContain('guardrailHintEn');

    // Leaked English rejected in ZH, allowed in EN, and ruleset IDs allowed in ZH
    const leakedZh = validatePaidChapterOutput(
      {
        chapter: 7,
        title: '行动指南：30 天观察实验',
        body: '己土排盘口径说明。',
        evidenceAnchors: ['日主：己酉（Rich garden soil nurturing growth quietly beneath the surface）'],
      },
      ev,
      { locale: 'zh' },
    );
    expect(leakedZh.valid).toBe(false);
    if (!leakedZh.valid) {
      expect(leakedZh.violations.some((v) => v.includes('leaked English phrase'))).toBe(true);
    }
    expect(
      validatePaidChapterOutput(
        {
          chapter: 7,
          title: '行动指南：30 天观察实验',
          body: '己土排盘口径说明。',
          evidenceAnchors: ['规则：bazi-v1.0.0-tst-zi23', '日主：己土'],
        },
        ev,
        { locale: 'zh' },
      ),
    ).toEqual({ valid: true });
    expect(
      validatePaidChapterOutput(
        {
          chapter: 7,
          title: 'Action Playbook: 30-day experiment',
          body: 'Ji Earth methodology notes.',
          evidenceAnchors: ['Rich garden soil nurturing growth quietly beneath the surface'],
        },
        ev,
        { locale: 'en' },
      ),
    ).toEqual({ valid: true });

    // Every deterministic ZH & EN chapter must satisfy PaidChapterOutputSchema!
    const profRes = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '50.0.0.15' },
        body: JSON.stringify({
          birthInput: {
            date: { year: 1978, month: 10, day: 14 },
            time: { kind: 'exact', hour: 21, minute: 0 },
            location: {
              displayName: 'Xian, CN',
              countryCode: 'CN',
              ianaTimeZone: 'Asia/Shanghai',
              longitude: 109.84,
              precision: 'city_center',
            },
          },
          locale: 'en',
        }),
      }),
    );
    const profJson = await profRes.json();
    const locked = (await getFreeProfileById(profJson.freeProfile.id))!;
    for (const locale of ['zh', 'en'] as const) {
      for (const chEv of ev.chapters) {
        const ch = buildDeterministicPaidChapter(chEv, ev, locked, locale);
        const parsed = PaidChapterOutputSchema.safeParse({
          title: ch.title,
          keywords: ch.keywords,
          coreTakeaway: ch.coreTakeaway,
          highlightPair: ch.highlightPair,
          evidenceAnchors: ch.evidenceAnchors,
          body: ch.body,
          subsections: ch.subsections,
          scenarioCard: ch.scenarioCard,
          actionableAdvice: ch.actionableAdvice,
          reflectionQuestions: ch.reflectionQuestions,
        });
        expect(parsed.success, `${locale} ch${chEv.chapter}: ${JSON.stringify(parsed)}`).toBe(true);
      }
    }
  });

  it('report-format helpers handle CJK/EN paragraphing, abbreviations, quotes, time colons, inline/leading scenarios, and Executive Summary', () => {
    const wall =
      '第一句陈述你的核心底色非常清晰，在复杂多变的协作环境里往往能够最先稳住阵脚并梳理出清晰脉络。' +
      '第二句补充说明你在日常工作中会主动把控细节品质，同时习惯留意各方反馈以确保交付结果经得起反复推敲。' +
      '第三句指出当你感到时间紧迫或者外部标准模糊时，容易悄悄扛下多余的兜底责任，久而久之积累出隐性的疲惫感。' +
      '第四句提醒你在项目启动阶段就提前对齐核心验收标准和决策边界，把宝贵精力集中花在真正产生长期价值的关键环节上。';
    const paras = splitReadableParagraphs(wall);
    expect(paras.length).toBeGreaterThanOrEqual(2);
    expect(paras.join('')).toBe(wall);

    // EN paragraphing preserves spaces after ? and ! and avoids splitting abbreviations
    const enWall =
      'What drains your focus fastest? Dr. Lee noticed that rushing unclear mandates creates quiet burnout! ' +
      'When teams align on one priority before starting, steady execution becomes effortless. ' +
      'Use U.S. standard checklists only where they actually clarify ownership rather than adding friction. ' +
      'Protect twenty calm minutes every afternoon so your best judgment stays sharp under deadlines.';
    const enParas = splitReadableParagraphs(enWall);
    expect(enParas.join(' ')).not.toContain('?Dr.');
    expect(enParas.join(' ')).not.toContain('!When');
    expect(enParas.some((p) => p.trim() === 'Dr.')).toBe(false);
    expect(enParas.some((p) => p.trim() === 'U.S.')).toBe(false);

    // CJK closing quote stays attached to its sentence
    const quoteWall =
      '古人常说“慢就是快。”这句话特别适合用来描述你在复杂任务里的真实优势与发力节奏。' +
      '当你先花一点时间理顺结构再出手，后续的推进效率反而会成倍提升且几乎不用返工。' +
      '相反，如果因为别人催促而匆忙赶工，哪怕表面交了差，你心里也会一直惦记着还没收口的隐患。';
    const qParas = splitReadableParagraphs(quoteWall);
    expect(qParas.every((p) => !p.startsWith('”'))).toBe(true);

    expect(splitAdviceLead('建立“交付边界”：开工前确认好质量底线。')).toEqual({
      lead: '建立“交付边界”',
      rest: '开工前确认好质量底线。',
    });
    expect(splitAdviceLead('每天 23：00 前断网休息')).toEqual({
      lead: null,
      rest: '每天 23：00 前断网休息',
    });
    expect(splitAdviceLead('Daily reset at 09:30 before meetings')).toEqual({
      lead: null,
      rest: 'Daily reset at 09:30 before meetings',
    });
    expect(splitAdviceLead('Automate baseline savings: Set recurring transfers once.')).toEqual({
      lead: 'Automate baseline savings',
      rest: 'Set recurring transfers once.',
    });

    const inline = extractInlineScenario(
      '日常节奏偏好清晰规则。假设情境：当工期紧张时先确认核心目标。',
    );
    expect(inline.main).toBe('日常节奏偏好清晰规则。');
    expect(inline.scenario).toBe('假设情境：当工期紧张时先确认核心目标。');

    // parseReadableBlocks styles leading index===0 scenario AND keeps trailing paragraph as prose
    const blocks = parseReadableBlocks(
      '假设情境：临时插单时先停 30 秒。\n\n对齐优先级后再行动。',
    );
    expect(blocks).toEqual([
      { kind: 'scenario', text: '假设情境：临时插单时先停 30 秒。' },
      { kind: 'prose', text: '对齐优先级后再行动。' },
    ]);

    expect(splitChapterTitle('第一章：事业与职场：适合你的分工与沟通方式')).toEqual({
      theme: '事业与职场',
      subtitle: '适合你的分工与沟通方式',
    });

    const summary = buildExecutiveSummary(
      [
        {
          chapter: 1,
          title: '性格底色：稳重外表下的精细判断力',
          keywords: ['务实深耕', '表里层次'],
          body: 'b1',
          actionableAdvice: ['记录回血清单：写下最提神的两件事。'],
        },
        {
          chapter: 2,
          title: '优势与盲区：长板在高压下怎么反噬',
          keywords: ['务实深耕', '边界觉察'],
          body: 'b2',
          actionableAdvice: ['停顿三十秒：先问最核心标准是什么。'],
        },
        {
          chapter: 7,
          title: '行动指南：30 天观察实验',
          keywords: ['口径透明'],
          body: 'b7',
          actionableAdvice: ['单点实验：本月只观察一条提示。'],
        },
      ],
      'zh',
    );
    expect(summary.keywords).toEqual(['务实深耕', '表里层次', '边界觉察', '口径透明']);
    expect(summary.chapterOutlines).toHaveLength(3);
    expect(summary.topActions.map((a) => a.lead)).toEqual([
      '记录回血清单',
      '停顿三十秒',
      '单点实验',
    ]);
  });

  it('Legacy 7-chapter v2.0 report SSR renders Executive Summary, splits long single-paragraph prose, and styles inline scenario without crashing', async () => {
    const profRes = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '50.0.0.19' },
        body: JSON.stringify({
          birthInput: {
            date: { year: 1990, month: 3, day: 12 },
            time: { kind: 'exact', hour: 10, minute: 0 },
            location: {
              displayName: 'Beijing, CN',
              countryCode: 'CN',
              ianaTimeZone: 'Asia/Shanghai',
              longitude: 116.4,
              precision: 'city_center',
            },
          },
          locale: 'zh',
        }),
      }),
    );
    const cookie = extractCookieValue(profRes, 'iching_vid');
    const p = await profRes.json();
    const chk = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({ chartId: p.chartId, email: 'legacy-v20@example.com', locale: 'zh' }),
      }),
    );
    const { orderId } = await chk.json();
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'x-skip-worker-dispatch': '1' },
        body: JSON.stringify({
          eventId: `evt_v20_${orderId}`,
          eventType: 'checkout.session.completed',
          orderIdHint: orderId,
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );
    const job = (await getReportJobByOrderId(orderId))!;
    const longSingleBlock =
      '第一句陈述你的核心底色非常清晰，在复杂多变的协作环境里往往能够最先稳住阵脚并梳理出清晰脉络。' +
      '第二句补充说明你在日常工作中会主动把控细节品质，同时习惯留意各方反馈以确保交付结果经得起反复推敲。' +
      '第三句指出当你感到时间紧迫或者外部标准模糊时，容易悄悄扛下多余的兜底责任，久而久之积累出隐性的疲惫感。' +
      '第四句提醒你在项目启动阶段就提前对齐核心验收标准和决策边界，把宝贵精力集中花在真正产生长期价值的关键环节上。' +
      '假设情境：当临近上线且多方需求冲突时，先列出唯一必保的核心交付。';
    await completeReportJob(job.id, job.leaseEpoch, {
      headline: 'Legacy V2.0 Headline',
      lockedFreeProfileId: p.freeProfile.id,
      rulesetVersion: 'bazi-v1.0.0-tst-zi23',
      hourPillarOmitted: false,
      templateVersion: 'paid-v2.0.0',
      chapters: ([1, 2, 3, 4, 5, 6, 7] as const).map((n) => ({
        chapter: n,
        title: `第${['一', '二', '三', '四', '五', '六', '七'][n - 1]}章 旧版主题：旧版结论 ${n}`,
        coreTakeaway: `旧版洞察 ${n}`,
        body: n === 1 ? longSingleBlock : `旧版正文 ${n}`,
        actionableAdvice: [`旧版建议 ${n}：先迈出第一步。`],
      })),
    });
    const issued = (await issueReportAccessToken(orderId, 'email'))!;
    const html = renderToStaticMarkup(
      await ReportReadPage({
        params: Promise.resolve({ orderId }),
        searchParams: Promise.resolve({ token: issued.rawToken }),
      }),
    );
    expect(html).toContain('1 分钟读懂你的《本命典》');
    expect(html).toContain('旧版主题');
    expect(html).toContain('当临近上线且多方需求冲突时，先列出唯一必保的核心交付。');
    expect(html).not.toContain('顺境红利'); // gracefully omitted for v2.0
    // Legacy wall-of-text split into multiple <p> tags
    expect(html.match(/第二句补充说明/g)?.length).toBe(1);
    expect(html).toContain('</p><p class="text-sm sm:text-[15px]');
  });

  it('Ops forceRegenerate clears stale checkpoints, regenerates fresh v2.1 report without duplicate queued email (even after Sweeper), preserves live reads, and enforces full state matrix', async () => {
    process.env.OPS_ADMIN_SECRET = 'test-ops-secret-123';

    const profRes = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '50.0.0.9' },
        body: JSON.stringify({
          birthInput: {
            date: { year: 1995, month: 8, day: 20 },
            time: { kind: 'exact', hour: 14, minute: 20 },
            location: {
              displayName: 'Shanghai, CN',
              countryCode: 'CN',
              ianaTimeZone: 'Asia/Shanghai',
              longitude: 121.4737,
              precision: 'city_center',
            },
          },
          locale: 'zh',
        }),
      }),
    );
    const visitorCookie = extractCookieValue(profRes, 'iching_vid');
    const prof = await profRes.json();
    const chkRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: visitorCookie },
        body: JSON.stringify({ chartId: prof.chartId, email: 'ops-regen@example.com', locale: 'zh' }),
      }),
    );
    const { orderId } = await chkRes.json();
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        body: JSON.stringify({
          eventId: `evt_regen_${orderId}`,
          eventType: 'checkout.session.completed',
          orderIdHint: orderId,
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );

    const beforeEmails = __getEmailLogsForTests().filter((m) => m.to === 'ops-regen@example.com').length;
    const beforeJob = (await getReportJobByOrderId(orderId))!;
    expect(beforeJob.status).toBe('ready');
    const beforeEpoch = beforeJob.leaseEpoch;

    // Seed stale sentinel checkpoints & legacy templateVersion to prove real regeneration (non-tautological!)
    for (const chNum of [1, 2, 3, 4, 5, 6, 7] as const) {
      beforeJob.sectionCheckpoints[`ch${chNum}`] = {
        chapter: chNum,
        title: `STALE_V20_CH${chNum}`,
        body: 'STALE_BODY',
      };
    }
    beforeJob.reportContent = {
      ...beforeJob.reportContent!,
      templateVersion: 'paid-v2.0.0',
    };
    const llmLogsBefore = __getMemoryLlmLogsForTests().filter((l) => l.refId === orderId).length;

    // 1. Non-ops rejected with 403
    const deniedRes = await postRefundRoute(
      new Request(`http://localhost/api/orders/${orderId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'wrong-secret' },
        body: JSON.stringify({ action: 'rerun', forceRegenerate: true }),
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(deniedRes.status).toBe(403);

    // 2. Non-force rerun on ready job is rejected with 409
    const nonForceReadyRes = await postRefundRoute(
      new Request(`http://localhost/api/orders/${orderId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'test-ops-secret-123' },
        body: JSON.stringify({ action: 'rerun', forceRegenerate: false }),
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(nonForceReadyRes.status).toBe(409);

    // 3. Ops forceRegenerate clears stale checkpoints and produces fresh v2.1 report without extra queued email
    const regenRes = await postRefundRoute(
      new Request(`http://localhost/api/orders/${orderId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'test-ops-secret-123' },
        body: JSON.stringify({ action: 'rerun', forceRegenerate: true }),
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(regenRes.status).toBe(200);
    const regenJson = (await regenRes.json()) as {
      ok: boolean;
      jobStatus: string;
      forceRegenerated: boolean;
    };
    expect(regenJson.ok).toBe(true);
    expect(regenJson.forceRegenerated).toBe(true);
    expect(regenJson.jobStatus).toBe('ready');

    const afterJob = (await getReportJobByOrderId(orderId))!;
    expect(afterJob.status).toBe('ready');
    expect(afterJob.leaseEpoch).toBeGreaterThan(beforeEpoch);
    expect(afterJob.reportContent?.templateVersion).toBe('paid-v2.1.0');
    expect(JSON.stringify(afterJob.sectionCheckpoints)).not.toContain('STALE_V20_');
    expect(JSON.stringify(afterJob.reportContent)).not.toContain('STALE_V20_');
    expect(afterJob.reportContent?.chapters[0].keywords?.length).toBeGreaterThanOrEqual(2);
    expect(afterJob.reportContent?.chapters[0].highlightPair?.strength).toBeTruthy();
    expect(afterJob.reportContent?.chapters[0].scenarioCard?.betterMove).toBeTruthy();
    const llmLogsAfter = __getMemoryLlmLogsForTests().filter((l) => l.refId === orderId).length;
    expect(llmLogsAfter - llmLogsBefore).toBe(7);

    // Sweeper check: ZERO duplicate report_ready emails queued or sent!
    const swept = await findSweepableJobsAndEmails(new Date(Date.now() + 120_000));
    for (const eid of swept.emailIds) {
      await deliverClaimedReportEmail(eid);
    }
    const afterEmails = __getEmailLogsForTests().filter((m) => m.to === 'ops-regen@example.com').length;
    expect(afterEmails).toBe(beforeEmails);

    // 4. Live reader still sees existing reportContent (no 404) while regenerating
    const issued = (await issueReportAccessToken(orderId, 'email'))!;
    afterJob.status = 'generating';
    afterJob.leaseExpiresAt = new Date(Date.now() + 60_000);
    const liveHtml = renderToStaticMarkup(
      await ReportReadPage({
        params: Promise.resolve({ orderId }),
        searchParams: Promise.resolve({ token: issued.rawToken }),
      }),
    );
    expect(liveHtml).toContain('1 分钟读懂你的《本命典》');

    // 5. Active non-expired lease blocks forceRegenerate with 409
    const busyRes = await postRefundRoute(
      new Request(`http://localhost/api/orders/${orderId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'test-ops-secret-123' },
        body: JSON.stringify({ action: 'rerun', forceRegenerate: true }),
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(busyRes.status).toBe(409);

    // 6. Expired lease recovers cleanly on forceRegenerate (200)
    afterJob.leaseExpiresAt = new Date(Date.now() - 5_000);
    const zombieRes = await postRefundRoute(
      new Request(`http://localhost/api/orders/${orderId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'test-ops-secret-123' },
        body: JSON.stringify({ action: 'rerun', forceRegenerate: true }),
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(zombieRes.status).toBe(200);

    // 7. Refunded order rejects forceRegenerate (409)
    const orderObj = (await getOrderById(orderId))!;
    orderObj.entitlementStatus = 'revoked_refund';
    const refundBlocked = await postRefundRoute(
      new Request(`http://localhost/api/orders/${orderId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'test-ops-secret-123' },
        body: JSON.stringify({ action: 'rerun', forceRegenerate: true }),
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(refundBlocked.status).toBe(409);

    // 8. Soft-deleted order returns 404
    orderObj.entitlementStatus = 'active';
    await confirmUserDataDeletion(orderId);
    const deletedRes = await postRefundRoute(
      new Request(`http://localhost/api/orders/${orderId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ops-secret': 'test-ops-secret-123' },
        body: JSON.stringify({ action: 'rerun', forceRegenerate: true }),
      }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(deletedRes.status).toBe(404);
  });
});
