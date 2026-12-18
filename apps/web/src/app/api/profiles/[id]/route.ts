import { NextResponse } from 'next/server';
import { z, ZodError } from 'zod';
import { resolveActorFromRequest } from '@/lib/access/actor';
import { deleteProfile, updateProfile } from '@/lib/profiles-store';

export const runtime = 'nodejs';

const UpdateProfileSchema = z.object({
  label: z.string().trim().min(1).max(60).optional(),
  relationType: z.enum(['self', 'partner', 'family', 'friend']).optional(),
  gender: z.enum(['male', 'female', 'unspecified']).nullable().optional(),
  isPrimary: z.boolean().optional(),
  latestChartId: z.string().uuid().nullable().optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const actor = await resolveActorFromRequest(req);
  if (!actor.userId) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  let body: z.infer<typeof UpdateProfileSchema>;
  try {
    body = UpdateProfileSchema.parse(await req.json());
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json({ error: 'Invalid profile update payload.', issues: err.issues }, { status: 400 });
    }
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const { id } = await context.params;
  const res = await updateProfile(actor, id, body);
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: res.status });
  }
  return NextResponse.json({ profile: res.profile });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const actor = await resolveActorFromRequest(req);
  if (!actor.userId) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const { id } = await context.params;
  const res = await deleteProfile(actor, id);
  if (!res.ok) {
    return NextResponse.json({ error: res.error, code: res.code }, { status: res.status });
  }
  return NextResponse.json({ ok: true, deleted: true });
}
