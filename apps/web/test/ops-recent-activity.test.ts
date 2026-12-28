import { buildInterpretationEvidence, calculateBaziChart, type BirthInput } from '@iching/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GET } from '@/app/api/ops/recent-activity/route';
import { __resetAuthMemoryForTests, findOrCreateUserByEmail } from '@/lib/auth/session';
import { __resetCreditsMemoryForTests, grantCredits } from '@/lib/credits/ledger';
import {
  __resetIChingMemoryForTests,
  createOrReuseIChingSession,
  revealIChingLine,
} from '@/lib/iching-store';
import { __resetMemoryStoreForTests, insertBaziChart, recordLlmCall } from '@/lib/store';
import { __resetCommercialMemoryForTests } from '@/lib/store-commercial';

describe('GET /api/ops/recent-activity', () => {
  const prevSecret = process.env.OPS_ADMIN_SECRET;
  const prevDbUrl = process.env.DATABASE_URL;

  beforeEach(() => {
    delete process.env.DATABASE_URL;
    process.env.OPS_ADMIN_SECRET = 'test-ops-secret-12345';
    __resetAuthMemoryForTests();
    __resetCreditsMemoryForTests();
    __resetMemoryStoreForTests();
    __resetIChingMemoryForTests();
    __resetCommercialMemoryForTests();
  });

  afterEach(() => {
    if (prevSecret === undefined) delete process.env.OPS_ADMIN_SECRET;
    else process.env.OPS_ADMIN_SECRET = prevSecret;
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
  });

  it('rejects requests with missing, wrong, or unconfigured OPS_ADMIN_SECRET', async () => {
    const resMissing = await GET(new Request('http://localhost/api/ops/recent-activity'));
    expect(resMissing.status).toBe(403);
    expect(resMissing.headers.get('cache-control')).toBe('no-store');

    const resWrong = await GET(
      new Request('http://localhost/api/ops/recent-activity', {
        headers: { 'x-ops-secret': 'wrong-secret' },
      }),
    );
    expect(resWrong.status).toBe(403);

    const resSameLenWrong = await GET(
      new Request('http://localhost/api/ops/recent-activity', {
        headers: { 'x-ops-secret': 'test-ops-secret-99999' },
      }),
    );
    expect(resSameLenWrong.status).toBe(403);

    delete process.env.OPS_ADMIN_SECRET;
    const resUnconfigured = await GET(
      new Request('http://localhost/api/ops/recent-activity', {
        headers: { 'x-ops-secret': 'test-ops-secret-12345' },
      }),
    );
    expect(resUnconfigured.status).toBe(403);
  });

  it('validates limit and days query parameters', async () => {
    for (const qs of ['limit=0', 'limit=101', 'limit=abc', 'days=0', 'days=91']) {
      const res = await GET(
        new Request(`http://localhost/api/ops/recent-activity?${qs}`, {
          headers: { 'x-ops-secret': 'test-ops-secret-12345' },
        }),
      );
      expect(res.status).toBe(400);
    }
  });

  it('returns recent users, charts, iching readings, orders, and llm calls with safe projections', async () => {
    const alice = await findOrCreateUserByEmail('alice@example.com', 'en');
    const bob = await findOrCreateUserByEmail('bob@example.com', 'zh');
    await grantCredits({
      userId: alice.id,
      bucket: 'bonus',
      sourceType: 'signup_bonus',
      sourceId: `signup:${alice.id}`,
      entryType: 'signup_bonus',
      amount: 200,
      idempotencyKey: `signup:${alice.id}`,
    });

    const input: BirthInput = {
      date: { year: 1992, month: 8, day: 15 },
      time: { kind: 'exact', hour: 14, minute: 30 },
      location: {
        displayName: 'New York, US',
        countryCode: 'US',
        longitude: -74.006,
        latitude: 40.7128,
        ianaTimeZone: 'America/New_York',
        precision: 'city_center',
      },
    };
    const chartResult = calculateBaziChart(input);
    const evidence = buildInterpretationEvidence(chartResult);
    const savedChart = await insertBaziChart({
      userId: alice.id,
      visitorTokenHash: 'vis_hash_alice',
      inputSnapshot: input,
      chart: chartResult,
      evidence,
    });

    const { session } = await createOrReuseIChingSession({
      userId: alice.id,
      visitorTokenHash: 'vis_hash_alice',
      questionText: 'Should I launch the new planner feature?',
      fixedLinesForTest: [7, 8, 7, 8, 7, 8],
    });
    const aliceActor = {
      kind: 'user' as const,
      userId: alice.id,
      email: alice.email,
      visitorTokenHash: 'vis_hash_alice',
      role: 'user' as const,
    };
    for (let i = 1; i <= 6; i++) {
      await revealIChingLine(session.id, aliceActor, i);
    }

    await recordLlmCall({
      refType: 'iching',
      refId: session.id,
      section: 'interpret',
      model: 'gpt-4o-mini',
      promptTokens: 300,
      completionTokens: 200,
      costMicros: 450,
      status: 'ok',
    });

    const res = await GET(
      new Request('http://localhost/api/ops/recent-activity?limit=10', {
        headers: { 'x-ops-secret': 'test-ops-secret-12345' },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');

    const body = await res.json();
    expect(body.driverMode).toBe('memory');
    expect(body.counts).toEqual({
      users: 2,
      baziCharts: 1,
      ichingReadings: 1,
      orders: 0,
      llmCalls: 1,
    });

    expect(body.recentUsers).toHaveLength(2);
    const aliceRow = body.recentUsers.find((u: { email: string }) => u.email === 'alice@example.com');
    expect(aliceRow).toBeTruthy();
    expect(aliceRow.creditBalance).toEqual({
      paidBalance: 0,
      bonusBalance: 200,
      lifetimeSpent: 0,
    });

    expect(body.recentCharts).toHaveLength(1);
    expect(body.recentCharts[0].id).toBe(savedChart.id);
    expect(body.recentCharts[0].inputMode).toBe('exact');
    expect(body.recentCharts[0].dayMasterStemEn).toBeTruthy();
    expect(body.recentCharts[0].visitorTokenHash).toBeUndefined();

    expect(body.recentIchingReadings).toHaveLength(1);
    expect(body.recentIchingReadings[0].questionText).toBe('Should I launch the new planner feature?');
    expect(body.recentIchingReadings[0].revealedCount).toBe(6);
    expect(body.recentIchingReadings[0].primaryHexagram).toMatch(/^#\d+ /);

    expect(body.recentLlmCalls).toHaveLength(1);
    expect(body.recentLlmCalls[0].refType).toBe('iching');

    // Filter by email (case-insensitive substring)
    const filteredRes = await GET(
      new Request('http://localhost/api/ops/recent-activity?email=ALICE&limit=5', {
        headers: { 'x-ops-secret': 'test-ops-secret-12345' },
      }),
    );
    expect(filteredRes.status).toBe(200);
    const filteredBody = await filteredRes.json();
    expect(filteredBody.recentUsers).toHaveLength(1);
    expect(filteredBody.recentUsers[0].email).toBe('alice@example.com');
    expect(filteredBody.recentCharts).toHaveLength(1);
    expect(filteredBody.recentIchingReadings).toHaveLength(1);

    // Filter for user with no charts/readings
    const bobRes = await GET(
      new Request(`http://localhost/api/ops/recent-activity?email=${encodeURIComponent(bob.email!)}`, {
        headers: { 'x-ops-secret': 'test-ops-secret-12345' },
      }),
    );
    expect(bobRes.status).toBe(200);
    const bobBody = await bobRes.json();
    expect(bobBody.recentUsers).toHaveLength(1);
    expect(bobBody.recentUsers[0].email).toBe('bob@example.com');
    expect(bobBody.recentCharts).toHaveLength(0);
    expect(bobBody.recentIchingReadings).toHaveLength(0);
  });
});
