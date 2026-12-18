import { NextResponse } from 'next/server';
import { resolveActorFromRequest } from '@/lib/access/actor';
import { buildMeOverview } from '@/lib/me-overview';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const actor = await resolveActorFromRequest(req);
  const payload = await buildMeOverview(actor);
  return NextResponse.json(payload);
}
