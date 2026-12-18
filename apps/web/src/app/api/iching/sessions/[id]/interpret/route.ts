import { NextResponse } from 'next/server';
import { resolveActorFromRequest } from '@/lib/access/actor';
import { canManageReading } from '@/lib/access/ownership';
import { getLocaleFromRequest } from '@/lib/i18n';
import { generateIChingInterpretation } from '@/lib/iching-interpret';
import {
  getIChingSessionById,
  serializeIChingSessionForClient,
  updateIChingInterpretationState,
} from '@/lib/iching-store';
import { recordAnalyticsEvent } from '@/lib/store';

export const runtime = 'nodejs';

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const actor = await resolveActorFromRequest(req);
  if (!actor.userId && !actor.visitorTokenHash) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  let bodyLocale: unknown;
  try {
    const body = await req.json();
    bodyLocale = body?.locale;
  } catch {
    // Request body is optional
  }
  const locale = getLocaleFromRequest(req, bodyLocale);

  const session = await getIChingSessionById(id);
  if (!session || !canManageReading(actor, session)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const anonId = (actor.visitorTokenHash ?? actor.userId ?? 'anon').slice(0, 16);
  if (session.revealedCount < 6 || !session.castSnapshot) {
    return NextResponse.json(
      {
        error:
          locale === 'zh'
            ? '请先完成全部 6 次投币起卦，再获取解读。'
            : 'Complete all 6 coin tosses before interpreting.',
      },
      { status: 409 },
    );
  }
  if (session.status === 'ready' && session.interpretation) {
    return NextResponse.json({ session: serializeIChingSessionForClient(session) });
  }

  const isRetry = session.status === 'failed';
  await updateIChingInterpretationState(session.id, 'interpreting', null);

  try {
    const forceFailForTest = req.headers.get('x-force-interpret-fail') === '1';
    const interp = await generateIChingInterpretation({
      sessionId: session.id,
      cast: session.castSnapshot,
      questionText: session.questionText ?? '',
      locale,
      forceFailForTest,
    });
    const updated = await updateIChingInterpretationState(session.id, 'ready', interp);
    await recordAnalyticsEvent({
      eventName: 'iching_reading_viewed',
      visitorAnonId: anonId,
      properties: { sessionId: session.id, retried: isRetry, locale },
    });
    return NextResponse.json({ session: serializeIChingSessionForClient(updated!) });
  } catch (err) {
    const failed = await updateIChingInterpretationState(session.id, 'failed', null);
    await recordAnalyticsEvent({
      eventName: 'iching_reading_failed_retry',
      visitorAnonId: anonId,
      properties: { sessionId: session.id, locale },
    });
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : locale === 'zh'
              ? '易经解读服务暂时不可用，请重试。'
              : 'Interpretation temporarily unavailable.',
        session: serializeIChingSessionForClient(failed!),
      },
      { status: 503 },
    );
  }
}
