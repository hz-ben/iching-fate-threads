import { NextResponse } from 'next/server';
import { z, ZodError } from 'zod';
import { resolveActorFromRequest } from '@/lib/access/actor';
import { checkIpRateLimit, getClientIp } from '@/lib/guardrails';
import { createOrReuseIChingSession, serializeIChingSessionForClient } from '@/lib/iching-store';
import { recordAnalyticsEvent } from '@/lib/store';
import {
  createVisitorToken,
  extractVisitorTokenFromHeader,
  hashVisitorToken,
  visitorCookieHeaderValue,
} from '@/lib/visitor';

export const runtime = 'nodejs';

const CreateSessionSchema = z.object({
  questionText: z.string().trim().min(10).max(500),
  idempotencyKey: z.string().min(4).max(120).optional(),
});

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const rl = checkIpRateLimit(`iching:${ip}`, { perHour: 15, perDay: 40 });
  if (!rl.allowed) {
    return NextResponse.json({ error: rl.reason }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } });
  }

  let body: z.infer<typeof CreateSessionSchema>;
  try {
    body = CreateSessionSchema.parse(await req.json());
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json({ error: 'Please enter a specific question (10–500 characters).', issues: err.issues }, { status: 400 });
    }
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const actor = await resolveActorFromRequest(req);
  const existing = extractVisitorTokenFromHeader(req);
  const visitorToken = existing ?? createVisitorToken();
  const visitorTokenHash = hashVisitorToken(visitorToken);

  const { session, reused } = await createOrReuseIChingSession({
    userId: actor.userId,
    visitorTokenHash,
    questionText: body.questionText,
    idempotencyKey: body.idempotencyKey,
  });

  if (!reused) {
    // Strictly never pass questionText to analytics_events!
    await recordAnalyticsEvent({
      eventName: 'iching_cast_started',
      visitorAnonId: visitorTokenHash.slice(0, 16),
      properties: { sessionId: session.id },
    });
  }

  const headers: Record<string, string> = {};
  if (!existing) headers['Set-Cookie'] = visitorCookieHeaderValue(visitorToken);

  return NextResponse.json(
    { session: serializeIChingSessionForClient(session), reused },
    { status: 200, headers },
  );
}
