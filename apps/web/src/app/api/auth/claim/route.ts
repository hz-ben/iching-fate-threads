import { NextResponse } from 'next/server';
import { z, ZodError } from 'zod';
import { resolveActorFromRequest } from '@/lib/access/actor';
import {
  claimAnonymousAssetsForUser,
  clearAnonymousAssetsForVisitor,
} from '@/lib/auth/claim';

export const runtime = 'nodejs';

const ClaimSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('claim'),
    chartIds: z.array(z.string().uuid()).optional(),
    readingIds: z.array(z.string().uuid()).optional(),
  }),
  z.object({
    action: z.literal('clear'),
  }),
]);

export async function POST(req: Request) {
  const actor = await resolveActorFromRequest(req);

  let body: z.infer<typeof ClaimSchema>;
  try {
    body = ClaimSchema.parse(await req.json());
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json({ error: 'Invalid claim request.', issues: err.issues }, { status: 400 });
    }
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  if (body.action === 'clear') {
    if (!actor.visitorTokenHash) {
      return NextResponse.json({ ok: true, clearedCharts: 0, clearedReadings: 0 });
    }
    const cleared = await clearAnonymousAssetsForVisitor(actor.visitorTokenHash);
    return NextResponse.json({ ok: true, ...cleared });
  }

  if (!actor.userId) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const claimed = await claimAnonymousAssetsForUser(actor.userId, actor.visitorTokenHash, {
    chartIds: body.chartIds,
    readingIds: body.readingIds,
  });
  return NextResponse.json({ ok: true, ...claimed });
}
