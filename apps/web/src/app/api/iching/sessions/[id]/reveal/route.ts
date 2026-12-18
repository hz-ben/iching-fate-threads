import { NextResponse } from 'next/server';
import { z } from 'zod';
import { resolveActorFromRequest } from '@/lib/access/actor';
import { revealIChingLine, serializeIChingSessionForClient } from '@/lib/iching-store';
import { recordAnalyticsEvent } from '@/lib/store';

export const runtime = 'nodejs';

const RevealSchema = z.object({
  lineNumber: z.number().int().min(1).max(6),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const actor = await resolveActorFromRequest(req);
  if (!actor.userId && !actor.visitorTokenHash) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  let body: z.infer<typeof RevealSchema>;
  try {
    body = RevealSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: 'lineNumber (1-6) required' }, { status: 400 });
  }

  const res = await revealIChingLine(id, actor, body.lineNumber);
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: res.status });
  }

  if (!res.idempotentReplay && res.session.revealedCount === 6) {
    const anonId = (actor.visitorTokenHash ?? actor.userId ?? 'anon').slice(0, 16);
    await recordAnalyticsEvent({
      eventName: 'iching_cast_completed',
      visitorAnonId: anonId,
      properties: {
        sessionId: res.session.id,
        movingCount: res.session.castSnapshot?.movingCount ?? 0,
      },
    });
  }

  return NextResponse.json({
    session: serializeIChingSessionForClient(res.session),
    idempotentReplay: res.idempotentReplay,
  });
}
