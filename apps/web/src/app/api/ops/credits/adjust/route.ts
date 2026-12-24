import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getUserById } from '@/lib/auth/session';
import { getCreditBalanceSummary, opsAdjustCredits } from '@/lib/credits/ledger';

export const runtime = 'nodejs';

function isOpsAuthorized(req: Request): boolean {
  const opsSecret = process.env.OPS_ADMIN_SECRET?.trim();
  return Boolean(opsSecret && req.headers.get('x-ops-secret') === opsSecret);
}

const AdjustSchema = z.object({
  userId: z.string().uuid(),
  bucket: z.enum(['paid', 'bonus']),
  delta: z.number().int().refine((v) => v !== 0 && Math.abs(v) <= 1_000_000, {
    message: 'delta must be non-zero integer within [-1000000, 1000000]',
  }),
  reason: z.string().trim().min(2).max(200),
  idempotencyKey: z.string().trim().min(4).max(160),
  expiresInDays: z.number().int().positive().max(3650).nullable().optional(),
});

export async function POST(req: Request) {
  if (!isOpsAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  let body: z.infer<typeof AdjustSchema>;
  try {
    body = AdjustSchema.parse(await req.json());
  } catch (err) {
    return NextResponse.json(
      { error: 'Invalid adjustment payload.', issues: err instanceof z.ZodError ? err.issues : undefined },
      { status: 400 },
    );
  }

  const user = await getUserById(body.userId);
  if (!user) {
    return NextResponse.json({ error: 'User not found.' }, { status: 404 });
  }

  const expiresAt =
    body.bucket === 'bonus' && body.expiresInDays
      ? new Date(Date.now() + body.expiresInDays * 86_400_000)
      : null;

  const res = await opsAdjustCredits({
    userId: body.userId,
    bucket: body.bucket,
    delta: body.delta,
    reason: body.reason,
    idempotencyKey: body.idempotencyKey,
    expiresAt,
  });
  const balance = await getCreditBalanceSummary(body.userId);

  return NextResponse.json({
    ok: true,
    idempotent: res.idempotent,
    entryId: res.entry.id,
    balance,
  });
}
