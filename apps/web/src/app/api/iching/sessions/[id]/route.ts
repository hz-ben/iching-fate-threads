import { NextResponse } from 'next/server';
import { resolveActorFromRequest } from '@/lib/access/actor';
import { canReadReading } from '@/lib/access/ownership';
import {
  deleteIChingSessionImmediately,
  getIChingSessionById,
  serializeIChingSessionForClient,
} from '@/lib/iching-store';

export const runtime = 'nodejs';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const actor = await resolveActorFromRequest(req);
  const session = await getIChingSessionById(id);
  if (!session || !canReadReading(actor, session)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  return NextResponse.json({ session: serializeIChingSessionForClient(session) });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const actor = await resolveActorFromRequest(req);
  const ok = await deleteIChingSessionImmediately(id, actor);
  if (!ok) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  return NextResponse.json({ ok: true, deleted: true });
}
