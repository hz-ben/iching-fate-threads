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
import { GET as getOrderStatusRoute } from '../src/app/api/orders/[orderId]/status/route';
import { GET as getReportRoute } from '../src/app/api/reports/[orderId]/route';
import { POST as postStripeWebhookRoute } from '../src/app/api/webhooks/stripe/route';
import ReportReadPage from '../src/app/report/[orderId]/page';
import { __resetCreditsMemoryForTests } from '../src/lib/credits/ledger';
import { __getEmailLogsForTests, __resetEmailLogsForTests } from '../src/lib/email';
import { __resetRateLimiterForTests } from '../src/lib/guardrails';
import {
  PaidChapterOutputSchema,
  runReportJobWorker,
  validateV2PaidChapterStructure,
} from '../src/lib/paid-report-gen';
import {
  TimingChapterOutputSchema,
  validateTimingChapterOutput,
} from '../src/lib/timing-report-gen';
import { buildTimingInterpretationEvidence, calculateBaziChart } from '@iching/core';
import {
  __getMemoryLlmLogsForTests,
  __resetMemoryStoreForTests,
} from '../src/lib/store';
import {
  __resetCommercialMemoryForTests,
  completeReportJob,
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

  it('PaidChapterOutputSchema satisfies strict: true JSON Schema (all properties required, no null unions)', () => {
    const jsonSchema = z.toJSONSchema(PaidChapterOutputSchema) as {
      properties?: Record<string, unknown>;
      required?: string[];
    };
    const propKeys = Object.keys(jsonSchema.properties ?? {});
    expect(propKeys).toEqual([
      'title',
      'coreTakeaway',
      'evidenceAnchors',
      'body',
      'subsections',
      'actionableAdvice',
      'reflectionQuestions',
    ]);
    expect(new Set(jsonSchema.required ?? [])).toEqual(new Set(propKeys));

    const serialized = JSON.stringify(jsonSchema);
    expect(serialized).not.toContain('"type":"null"');

    const subItems = (jsonSchema.properties?.subsections as { items?: { required?: string[] } })?.items;
    expect(new Set(subItems?.required ?? [])).toEqual(new Set(['heading', 'content']));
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
    mockGenerateText.mockImplementation(async (args: { prompt: string }) => {
      const payload = JSON.parse(args.prompt) as { chapter: { chapter: number; title: string } };
      const chNum = payload.chapter.chapter;

      if (chNum === 1 && ch1Calls === 0) {
        ch1Calls++;
        // Attempt 1 violates forbidden phrase in coreTakeaway -> must record val_failed and retry!
        return {
          output: {
            title: 'Ch1 Core Nature',
            coreTakeaway: 'Your favorable element is Fire for balance.',
            evidenceAnchors: ['Day Master: Geng'],
            body: 'A sufficiently long overview body discussing Geng Metal clarity and rhythm.',
            subsections: [{ heading: 'Surface vs Hidden', content: 'Detailed analysis of surface vs hidden stems.' }],
            actionableAdvice: ['Observe your pacing carefully this week.'],
            reflectionQuestions: ['What drains your focus?'],
          },
          usage: { inputTokens: 100, outputTokens: 80 },
        };
      }

      if (chNum === 2 && mockGenerateText.mock.calls.length === 3) {
        // Attempt 1 on ch2 returns whitespace-only coreTakeaway -> validateV2PaidChapterStructure rejects!
        return {
          output: {
            title: 'Ch2 Strengths',
            coreTakeaway: '          ',
            evidenceAnchors: ['Day Master: Geng'],
            body: 'A sufficiently long overview body discussing Geng Metal strengths and blind spots.',
            subsections: [{ heading: 'Strengths', content: 'Detailed analysis of everyday strengths.' }],
            actionableAdvice: ['Define an 80% milestone before shipping.'],
            reflectionQuestions: ['Where did caution stall progress?'],
          },
          usage: { inputTokens: 100, outputTokens: 80 },
        };
      }

      return {
        output: {
          title: `Chapter ${chNum}: ${payload.chapter.title}`,
          coreTakeaway: `Grounded takeaway for chapter ${chNum} anchored to verified chart facts.`,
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
          actionableAdvice: [
            `Practical experiment A for chapter ${chNum}.`,
            `Practical experiment B for chapter ${chNum}.`,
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

    const readyJob = (await getReportJobByOrderId(orderId))!;
    expect(readyJob.status).toBe('ready');
    expect(readyJob.reportContent?.templateVersion).toBe('paid-v2.0.0');
    expect(readyJob.reportContent?.chapters).toHaveLength(7);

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
    expect(v2Html).toContain('打印 / 导出 A4 PDF');
    expect(v2Html).toContain('本章核心洞察');
    expect(v2Html).toContain('aria-label="确定性依据锚点"');
    expect(v2Html).toContain('日主：癸水');
    expect(v2Html).toContain('可落地微调建议');
    expect(v2Html).toContain('深度自省问题');
    expect(v2Html).toContain('确定性计算口径与方法论透明度附录');
    // Must strip duplicated "第一章" prefix in TOC labels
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
});
