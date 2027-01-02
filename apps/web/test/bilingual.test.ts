import { buildInterpretationEvidence, calculateBaziChart } from '@iching/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { GET as getChartRoute } from '../src/app/api/bazi/charts/[id]/route';
import { POST as postProfileRoute } from '../src/app/api/bazi/profile/route';
import { POST as postCheckoutRoute } from '../src/app/api/checkout/route';
import { POST as postInterpretRoute } from '../src/app/api/iching/sessions/[id]/interpret/route';
import { PATCH as patchRevealRoute } from '../src/app/api/iching/sessions/[id]/reveal/route';
import { GET as getShareCardRoute } from '../src/app/api/share-card/[chartId]/route';
import { POST as postStripeWebhookRoute } from '../src/app/api/webhooks/stripe/route';
import { __resetCreditsMemoryForTests } from '../src/lib/credits/ledger';
import { __getEmailLogsForTests, __resetEmailLogsForTests } from '../src/lib/email';
import {
  buildDeterministicFreeProfile,
  validateFreeProfileOutput,
} from '../src/lib/free-profile-gen';
import {
  buildDeterministicPaidChapter,
  validatePaidChapterOutput,
} from '../src/lib/paid-report-gen';
import { __resetRateLimiterForTests } from '../src/lib/guardrails';
import { getFreePromptVersion, getLocaleFromRequest, localeFromPromptVersion } from '../src/lib/i18n';
import { __resetIChingMemoryForTests, createOrReuseIChingSession } from '../src/lib/iching-store';
import { __resetMemoryStoreForTests, getBaziChartById, getCachedFreeProfile } from '../src/lib/store';
import { __resetCommercialMemoryForTests, getReportJobByOrderId } from '../src/lib/store-commercial';
import { hashVisitorToken } from '../src/lib/visitor';

function extractCookie(res: Response): string {
  const sc = res.headers.get('set-cookie');
  if (!sc) return '';
  return sc.split(';')[0];
}

describe('Bilingual (EN / ZH) Support & Cache Isolation', () => {
  beforeEach(() => {
    __resetMemoryStoreForTests();
    __resetCommercialMemoryForTests();
    __resetCreditsMemoryForTests();
    __resetIChingMemoryForTests();
    __resetRateLimiterForTests();
    __resetEmailLogsForTests();
    delete process.env.AI_GATEWAY_API_KEY;
    delete process.env.AI_GATEWAY_BASE_URL;
    delete process.env.RESEND_API_KEY;
  });

  it('Resolves locale in priority order (body -> ?lang= -> cookie -> default en)', () => {
    expect(getLocaleFromRequest(new Request('http://localhost/api/test'))).toBe('en');
    expect(
      getLocaleFromRequest(
        new Request('http://localhost/api/test', { headers: { cookie: 'iching_locale=zh' } }),
      ),
    ).toBe('zh');
    expect(
      getLocaleFromRequest(
        new Request('http://localhost/api/test?lang=zh', { headers: { cookie: 'iching_locale=en' } }),
      ),
    ).toBe('zh');
    expect(
      getLocaleFromRequest(
        new Request('http://localhost/api/test?lang=en', { headers: { cookie: 'iching_locale=zh' } }),
        'zh',
      ),
    ).toBe('zh');
    expect(localeFromPromptVersion(getFreePromptVersion('zh'))).toBe('zh');
    expect(localeFromPromptVersion(getFreePromptVersion('en'))).toBe('en');
  });

  it('Maintains isolated EN and ZH free_profiles caches and generates Chinese on-the-fly on chart GET', async () => {
    const birthInput = {
      date: { year: 1992, month: 5, day: 14 },
      time: { kind: 'exact' as const, hour: 9, minute: 30 },
      location: {
        displayName: 'New York, US',
        countryCode: 'US',
        ianaTimeZone: 'America/New_York',
        latitude: 40.7128,
        longitude: -74.006,
        precision: 'city_center' as const,
      },
    };

    const resEn = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '40.0.0.1' },
        body: JSON.stringify({ birthInput, locale: 'en' }),
      }),
    );
    expect(resEn.status).toBe(200);
    const visitorCookie = extractCookie(resEn);
    const dataEn = await resEn.json();
    expect(dataEn.freeProfile.promptVersion).toBe('free-v1.0.0:en');
    expect(dataEn.freeProfile.profileContent.headline).toContain('Month');

    // Second request with identical chartFingerprint in zh generates & stores independent zh cache
    const resZh = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '40.0.0.2',
          cookie: visitorCookie,
        },
        body: JSON.stringify({ birthInput, locale: 'zh' }),
      }),
    );
    expect(resZh.status).toBe(200);
    const dataZh = await resZh.json();
    expect(dataZh.cacheHit).toBe(false);
    expect(dataZh.freeProfile.promptVersion).toBe('free-v1.0.0:zh');
    expect(dataZh.freeProfile.profileContent.headline).toContain('日主');

    // Verify GET /api/bazi/charts/:id?lang=zh returns Chinese freeProfile even if created in EN
    const getChartZh = await getChartRoute(
      new Request(`http://localhost/api/bazi/charts/${dataEn.chartId}?lang=zh`, {
        headers: { cookie: visitorCookie },
      }),
      { params: Promise.resolve({ id: dataEn.chartId }) },
    );
    expect(getChartZh.status).toBe(200);
    const chartZhPayload = await getChartZh.json();
    expect(chartZhPayload.locale).toBe('zh');
    expect(chartZhPayload.freeProfile.promptVersion).toBe('free-v1.0.0:zh');

    // Both cached entries coexist without overwriting
    const cachedEn = await getCachedFreeProfile(dataEn.chart.chartFingerprint, 'free-v1.0.0:en');
    const cachedZh = await getCachedFreeProfile(dataEn.chart.chartFingerprint, 'free-v1.0.0:zh');
    expect(cachedEn?.profileContent.headline).not.toBe(cachedZh?.profileContent.headline);
  });

  it('Chinese validator catches 身旺/喜用神, 3-pillar 时柱/晚年 inferences, and missing 假设 label', () => {
    const london = calculateBaziChart({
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
    const ev3 = buildInterpretationEvidence(london);
    const validZh = buildDeterministicFreeProfile(london, ev3, 'zh');
    expect(validateFreeProfileOutput(validZh, ev3, 'zh')).toEqual({ valid: true });

    expect(
      validateFreeProfileOutput({ ...validZh, coreStrength: '你的命盘身旺且喜用神为火。' }, ev3, 'zh').valid,
    ).toBe(false);

    expect(
      validateFreeProfileOutput({ ...validZh, everydayTension: '结合时柱特征，你的晚年运势变化较大。' }, ev3, 'zh').valid,
    ).toBe(false);

    expect(
      validateFreeProfileOutput(
        {
          ...validZh,
          sampleChapterBody: '这一段不包含任何前提说明标签，只谈日常工作风格和习惯，字数足够长以达到检验下限要求即可完成验证。',
          hypotheticalScenarioNote: '常规职场文化反思参考。',
        },
        ev3,
        'zh',
      ).valid,
    ).toBe(false);

    // Must also inspect hypotheticalScenarioNote for forbidden patterns & 3-pillar restrictions
    expect(
      validateFreeProfileOutput(
        {
          ...validZh,
          hypotheticalScenarioNote: '假设情境说明：结合晚年归宿推断供参考。',
        },
        ev3,
        'zh',
      ).valid,
    ).toBe(false);
    expect(
      validateFreeProfileOutput(
        {
          ...buildDeterministicFreeProfile(london, ev3, 'en'),
          hypotheticalScenarioNote: "Hypothetical scenario: children's palace note for reflection.",
        },
        ev3,
        'en',
      ).valid,
    ).toBe(false);
  });

  it('Renders PII-free Chinese share card SVG, locks Chinese paid report, and sends Chinese email', async () => {
    const birthInput = {
      date: { year: 1995, month: 8, day: 20 },
      time: { kind: 'exact' as const, hour: 14, minute: 20 },
      location: {
        displayName: 'Shanghai, CN',
        countryCode: 'CN',
        ianaTimeZone: 'Asia/Shanghai',
        latitude: 31.2304,
        longitude: 121.4737,
        precision: 'city_center' as const,
      },
    };
    const res = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '40.0.0.3' },
        body: JSON.stringify({ birthInput, locale: 'zh' }),
      }),
    );
    const cookie = extractCookie(res);
    const { chartId } = await res.json();

    // PII-free Chinese Share Card SVG
    const svgRes = await getShareCardRoute(
      new Request(`http://localhost/api/share-card/${chartId}?lang=zh`, { headers: { cookie } }),
      { params: Promise.resolve({ chartId }) },
    );
    expect(svgRes.status).toBe(200);
    const svgText = await svgRes.text();
    expect(svgText).toContain('木');
    expect(svgText).toContain('生肖猪');
    expect(svgText).not.toContain('Pig');
    expect(svgText).toContain('隐私保护分享卡');
    expect(svgText).not.toContain('1995');
    expect(svgText).not.toContain('Shanghai');

    // Checkout in zh -> locks free-v1.0.0:zh -> Paid report + Email are in Chinese
    const checkoutRes = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({ chartId, email: 'zh-buyer@example.com', locale: 'zh' }),
      }),
    );
    expect(checkoutRes.status).toBe(200);
    const { orderId } = await checkoutRes.json();

    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        body: JSON.stringify({
          eventId: `evt_zh_${orderId}`,
          eventType: 'checkout.session.completed',
          orderIdHint: orderId,
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );

    const job = await getReportJobByOrderId(orderId);
    expect(job?.status).toBe('ready');
    expect(job?.reportContent?.templateVersion).toBe('paid-v2.1.0');
    expect(job?.reportContent?.chapters.map((c) => c.chapter)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const stored4 = (await getBaziChartById(chartId))!;
    const cachedZh4 = (await getCachedFreeProfile(stored4.chartFingerprint, getFreePromptVersion('zh')))!;
    for (const ch of job!.reportContent!.chapters) {
      expect(validatePaidChapterOutput(ch, stored4.evidenceSnapshot)).toEqual({ valid: true });
      expect(ch.coreTakeaway).toBeTruthy();
      expect(ch.evidenceAnchors?.length).toBeGreaterThanOrEqual(2);
      expect(ch.subsections?.length).toBeGreaterThanOrEqual(2);
      expect(ch.actionableAdvice?.length).toBeGreaterThanOrEqual(2);
      expect(ch.reflectionQuestions?.length).toBeGreaterThanOrEqual(ch.chapter === 7 ? 3 : 1);
    }
    expect(job?.reportContent?.chapters[0].title).toContain('性格底色：');
    expect(job?.reportContent?.chapters[2].title).toContain('事业与职场：');
    expect(job?.reportContent?.chapters[2].body).toContain(cachedZh4.sampleChapter.body);

    // Full API E2E for Chinese 3-pillar chart (London afternoon range -> checkout with ack -> webhook -> worker)
    const prof3Res = await postProfileRoute(
      new Request('http://localhost/api/bazi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '40.0.0.33' },
        body: JSON.stringify({
          birthInput: {
            date: { year: 1988, month: 11, day: 15 },
            time: { kind: 'range', preset: 'afternoon', startHour: 12, endHour: 18 },
            location: {
              displayName: 'London, GB',
              countryCode: 'GB',
              ianaTimeZone: 'Europe/London',
              longitude: -0.1276,
              precision: 'city_center',
            },
          },
          locale: 'zh',
        }),
      }),
    );
    const cookie3 = extractCookie(prof3Res);
    const prof3Data = await prof3Res.json();
    expect(prof3Data.sellability).toBe('THREE_PILLAR_REPORT_ELIGIBLE');
    const chk3Res = await postCheckoutRoute(
      new Request('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: cookie3 },
        body: JSON.stringify({
          chartId: prof3Data.chartId,
          email: 'zh-three@example.com',
          locale: 'zh',
          threePillarAcknowledged: true,
        }),
      }),
    );
    expect(chk3Res.status).toBe(200);
    const { orderId: orderId3 } = await chk3Res.json();
    await postStripeWebhookRoute(
      new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        body: JSON.stringify({
          eventId: `evt_zh3_${orderId3}`,
          eventType: 'checkout.session.completed',
          orderIdHint: orderId3,
          paymentStatus: 'paid',
          amountTotalCents: 1900,
          currency: 'usd',
        }),
      }),
    );
    const job3Zh = await getReportJobByOrderId(orderId3);
    expect(job3Zh?.status).toBe('ready');
    expect(job3Zh?.reportContent?.hourPillarOmitted).toBe(true);
    expect(job3Zh?.reportContent?.chapters.map((c) => c.chapter)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const ev3 = buildInterpretationEvidence(prof3Data.chart);
    for (const chZh of job3Zh!.reportContent!.chapters) {
      expect(validatePaidChapterOutput(chZh, ev3)).toEqual({ valid: true });
      expect(chZh.body).toContain('【三柱稳定核验版');
      expect(chZh.coreTakeaway).toBeTruthy();
      expect(chZh.evidenceAnchors?.length).toBeGreaterThanOrEqual(2);
      expect(chZh.subsections?.length).toBeGreaterThanOrEqual(2);
      expect(chZh.actionableAdvice?.length).toBeGreaterThanOrEqual(2);
      expect(chZh.reflectionQuestions?.length).toBeGreaterThanOrEqual(chZh.chapter === 7 ? 3 : 1);
    }

    // Also verify EN vs ZH paid chapter structural parity on identical chart
    const validEn3 = buildDeterministicFreeProfile(prof3Data.chart, ev3, 'en');
    const mockLockedEn3 = {
      id: 'fp_en3',
      chartFingerprint: prof3Data.chart.chartFingerprint,
      promptVersion: 'free-v1.0.0:en',
      profileContent: validEn3,
      sampleChapter: {
        title: validEn3.sampleChapterTitle,
        body: validEn3.sampleChapterBody,
        hypotheticalScenarioNote: validEn3.hypotheticalScenarioNote,
      },
      createdAt: new Date(),
    };
    for (let idx = 0; idx < ev3.chapters.length; idx++) {
      const chEn = buildDeterministicPaidChapter(ev3.chapters[idx], ev3, mockLockedEn3, 'en');
      const chZh = job3Zh!.reportContent!.chapters[idx];
      expect(chZh.chapter).toBe(chEn.chapter);
      expect(chZh.subsections?.length).toBe(chEn.subsections?.length);
      expect(chZh.actionableAdvice?.length).toBe(chEn.actionableAdvice?.length);
      expect(chZh.reflectionQuestions?.length).toBe(chEn.reflectionQuestions?.length);
      expect(chEn.body).not.toContain('三柱');
      expect(chZh.body).not.toContain('Verified 3-Pillar');
    }
    expect(
      validatePaidChapterOutput(
        {
          chapter: 1,
          title: '第一章',
          body: '合法的主体综述内容，不含违禁词，长度足够通过结构校验。',
          coreTakeaway: '你的命盘身旺且喜用神为火。',
        },
        ev3,
      ).valid,
    ).toBe(false);
    expect(
      validatePaidChapterOutput(
        {
          chapter: 6,
          title: '第六章',
          body: '合法的主体综述内容，不含违禁词，长度足够通过结构校验。',
          subsections: [{ heading: '节律', content: '结合时柱特征看你的晚年整体走向。' }],
        },
        ev3,
      ).valid,
    ).toBe(false);

    const emails = __getEmailLogsForTests();
    const readyMail = emails.find((e) => e.to === 'zh-buyer@example.com' && e.kind === 'report_ready');
    expect(readyMail?.subject).toContain('八字五行深度报告');
    expect(readyMail?.html).toContain('点击阅读完整报告');
  });

  it('Generates Simplified Chinese I Ching interpretation deterministically for both 0-moving and moving casts', async () => {
    const rawVisitor = 'zh_iching_det_visitor';
    const cookie = `iching_vid=${rawVisitor}`;

    // Case 1: Deterministic 0-moving-line cast ([7,7,7,7,7,7]) -> changingGuidance MUST be null
    const { session: staticSess } = await createOrReuseIChingSession({
      visitorTokenHash: hashVisitorToken(rawVisitor),
      questionText: '本季度是否应该从现有全职团队转做独立产品顾问？',
      fixedLinesForTest: [7, 7, 7, 7, 7, 7],
    });
    for (let lineNumber = 1; lineNumber <= 6; lineNumber++) {
      await patchRevealRoute(
        new Request(`http://localhost/api/iching/sessions/${staticSess.id}/reveal`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', cookie },
          body: JSON.stringify({ lineNumber }),
        }),
        { params: Promise.resolve({ id: staticSess.id }) },
      );
    }
    const staticInterpRes = await postInterpretRoute(
      new Request(`http://localhost/api/iching/sessions/${staticSess.id}/interpret`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({ locale: 'zh' }),
      }),
      { params: Promise.resolve({ id: staticSess.id }) },
    );
    expect(staticInterpRes.status).toBe(200);
    const staticData = await staticInterpRes.json();
    expect(staticData.session.castSnapshot.movingCount).toBe(0);
    expect(staticData.session.interpretation.primaryMeaning).toContain('本卦');
    expect(staticData.session.interpretation.disclaimer).toContain('朱熹');
    expect(staticData.session.interpretation.changingGuidance).toBeNull();

    // Case 2: Deterministic moving-line cast ([9,7,7,7,7,7]) -> changingGuidance mentions 之卦
    const { session: movingSess } = await createOrReuseIChingSession({
      visitorTokenHash: hashVisitorToken(rawVisitor),
      questionText: '新合作项目启动阶段应当注意什么节奏？',
      fixedLinesForTest: [9, 7, 7, 7, 7, 7],
    });
    for (let lineNumber = 1; lineNumber <= 6; lineNumber++) {
      await patchRevealRoute(
        new Request(`http://localhost/api/iching/sessions/${movingSess.id}/reveal`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', cookie },
          body: JSON.stringify({ lineNumber }),
        }),
        { params: Promise.resolve({ id: movingSess.id }) },
      );
    }
    const movingInterpRes = await postInterpretRoute(
      new Request(`http://localhost/api/iching/sessions/${movingSess.id}/interpret`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({ locale: 'zh' }),
      }),
      { params: Promise.resolve({ id: movingSess.id }) },
    );
    expect(movingInterpRes.status).toBe(200);
    const movingData = await movingInterpRes.json();
    expect(movingData.session.castSnapshot.movingCount).toBe(1);
    expect(movingData.session.interpretation.changingGuidance).toContain('之卦');
  });
});
