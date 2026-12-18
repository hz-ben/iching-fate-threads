import { beforeEach, describe, expect, it } from 'vitest';
import { POST as postInterpretRoute } from '../src/app/api/iching/sessions/[id]/interpret/route';
import { PATCH as patchRevealRoute } from '../src/app/api/iching/sessions/[id]/reveal/route';
import {
  DELETE as deleteSessionRoute,
  GET as getSessionRoute,
} from '../src/app/api/iching/sessions/[id]/route';
import { POST as postCreateSessionRoute } from '../src/app/api/iching/sessions/route';
import { __resetRateLimiterForTests } from '../src/lib/guardrails';
import { __resetIChingMemoryForTests, createOrReuseIChingSession } from '../src/lib/iching-store';
import { __getMemoryAnalyticsForTests, __resetMemoryStoreForTests } from '../src/lib/store';
import { hashVisitorToken } from '../src/lib/visitor';

function extractCookie(res: Response): string {
  const sc = res.headers.get('set-cookie') ?? '';
  return sc.split(';')[0];
}

describe('M4 I Ching Session Persistence, Idempotent Reveal & Retry (AC-06, AC-19, AC-25)', () => {
  beforeEach(() => {
    __resetMemoryStoreForTests();
    __resetIChingMemoryForTests();
    __resetRateLimiterForTests();
    delete process.env.AI_GATEWAY_API_KEY;
  });

  it('AC-19 & AC-25: Persists 6 lines on creation, recovers at 3rd toss refresh, and handles lost-response retries idempotently', async () => {
    const createReq = new Request('http://localhost/api/iching/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '30.0.0.1' },
      body: JSON.stringify({
        questionText: 'Should I take the cross-team engineering lead role this quarter?',
        idempotencyKey: 'key_ac19_1',
      }),
    });
    const r1 = await postCreateSessionRoute(createReq);
    expect(r1.status).toBe(200);
    const cookie = extractCookie(r1);
    const d1 = await r1.json();
    expect(d1.session.revealedCount).toBe(0);
    expect(d1.session.revealedLines).toEqual([]);

    // Re-submitting same idempotencyKey returns the exact same session
    const rDup = await postCreateSessionRoute(
      new Request('http://localhost/api/iching/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '30.0.0.1', cookie },
        body: JSON.stringify({
          questionText: 'Should I take the cross-team engineering lead role this quarter?',
          idempotencyKey: 'key_ac19_1',
        }),
      }),
    );
    const dDup = await rDup.json();
    expect(dDup.reused).toBe(true);
    expect(dDup.session.id).toBe(d1.session.id);

    // Reveal lines 1, 2, 3
    for (const lineNumber of [1, 2, 3]) {
      const rr = await patchRevealRoute(
        new Request(`http://localhost/api/iching/sessions/${d1.session.id}/reveal`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', cookie },
          body: JSON.stringify({ lineNumber }),
        }),
        { params: Promise.resolve({ id: d1.session.id }) },
      );
      expect(rr.status).toBe(200);
    }

    // AC-19: Browser refreshes after 3rd toss -> GET returns exact 3 lines & revealedCount=3
    const refreshRes = await getSessionRoute(
      new Request(`http://localhost/api/iching/sessions/${d1.session.id}`, { headers: { cookie } }),
      { params: Promise.resolve({ id: d1.session.id }) },
    );
    const refreshed = await refreshRes.json();
    expect(refreshed.session.revealedCount).toBe(3);
    expect(refreshed.session.revealedLines).toHaveLength(3);

    // AC-25: Client submits line 4 twice (simulating lost network response) -> still advances ONLY to line 4
    const r4a = await patchRevealRoute(
      new Request(`http://localhost/api/iching/sessions/${d1.session.id}/reveal`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({ lineNumber: 4 }),
      }),
      { params: Promise.resolve({ id: d1.session.id }) },
    );
    const r4b = await patchRevealRoute(
      new Request(`http://localhost/api/iching/sessions/${d1.session.id}/reveal`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({ lineNumber: 4 }),
      }),
      { params: Promise.resolve({ id: d1.session.id }) },
    );
    expect((await r4a.json()).session.revealedCount).toBe(4);
    const d4b = await r4b.json();
    expect(d4b.idempotentReplay).toBe(true);
    expect(d4b.session.revealedCount).toBe(4);
    expect(d4b.session.revealedLines.slice(0, 3)).toEqual(refreshed.session.revealedLines);

    // Analytics never leak raw questionText
    const events = __getMemoryAnalyticsForTests();
    expect(JSON.stringify(events)).not.toContain('cross-team engineering lead');
  });

  it('AC-06 Web E2E: Unmoving hexagram hides relating hexagram; failed LLM retries on same cast; delete purges question', async () => {
    const rawVisitor = 'visitor_ac06_fixed';
    const cookie = `iching_vid=${rawVisitor}`;
    const { session } = await createOrReuseIChingSession({
      visitorTokenHash: hashVisitorToken(rawVisitor),
      questionText: 'Private personal dilemma about relocation',
      fixedLinesForTest: [7, 7, 7, 7, 7, 7], // Qian with 0 moving lines
    });

    for (const lineNumber of [1, 2, 3, 4, 5, 6]) {
      await patchRevealRoute(
        new Request(`http://localhost/api/iching/sessions/${session.id}/reveal`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', cookie },
          body: JSON.stringify({ lineNumber }),
        }),
        { params: Promise.resolve({ id: session.id }) },
      );
    }

    // First interpretation fails -> status='failed', rawLines preserved
    const failRes = await postInterpretRoute(
      new Request(`http://localhost/api/iching/sessions/${session.id}/interpret`, {
        method: 'POST',
        headers: { cookie, 'x-force-interpret-fail': '1' },
      }),
      { params: Promise.resolve({ id: session.id }) },
    );
    expect(failRes.status).toBe(503);

    // Retry succeeds with same cast (0 moving -> relatingHexagram === null, changingGuidance === null)
    const okRes = await postInterpretRoute(
      new Request(`http://localhost/api/iching/sessions/${session.id}/interpret`, {
        method: 'POST',
        headers: { cookie },
      }),
      { params: Promise.resolve({ id: session.id }) },
    );
    expect(okRes.status).toBe(200);
    const okData = await okRes.json();
    expect(okData.session.castSnapshot.primaryHexagram.name).toBe('乾为天');
    expect(okData.session.castSnapshot.relatingHexagram).toBeNull();
    expect(okData.session.interpretation.changingGuidance).toBeNull();

    // Immediate delete removes session from GET
    const delRes = await deleteSessionRoute(
      new Request(`http://localhost/api/iching/sessions/${session.id}`, { method: 'DELETE', headers: { cookie } }),
      { params: Promise.resolve({ id: session.id }) },
    );
    expect(delRes.status).toBe(200);

    const afterDel = await getSessionRoute(
      new Request(`http://localhost/api/iching/sessions/${session.id}`, { headers: { cookie } }),
      { params: Promise.resolve({ id: session.id }) },
    );
    expect(afterDel.status).toBe(404);
  });
});
