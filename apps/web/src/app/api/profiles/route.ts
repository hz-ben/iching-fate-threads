import { NextResponse } from 'next/server';
import { z, ZodError } from 'zod';
import { resolveActorFromRequest } from '@/lib/access/actor';
import { createProfile, listProfilesByUser } from '@/lib/profiles-store';

export const runtime = 'nodejs';

const CreateProfileSchema = z.object({
  label: z.string().trim().min(1).max(60),
  relationType: z.enum(['self', 'partner', 'family', 'friend']).optional(),
  gender: z.enum(['male', 'female', 'unspecified']).nullable().optional(),
  isPrimary: z.boolean().optional(),
  latestChartId: z.string().uuid().nullable().optional(),
});

export async function GET(req: Request) {
  const actor = await resolveActorFromRequest(req);
  if (!actor.userId) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }
  const profiles = await listProfilesByUser(actor.userId);
  return NextResponse.json({ profiles });
}

export async function POST(req: Request) {
  const actor = await resolveActorFromRequest(req);
  if (!actor.userId) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  let body: z.infer<typeof CreateProfileSchema>;
  try {
    body = CreateProfileSchema.parse(await req.json());
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json({ error: 'Invalid profile payload.', issues: err.issues }, { status: 400 });
    }
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const res = await createProfile(actor, body);
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: res.status });
  }
  return NextResponse.json({ profile: res.profile }, { status: 201 });
}
