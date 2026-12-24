import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  createRedemptionBatch,
  listRedemptionBatches,
  updateRedemptionBatchStatus,
} from '@/lib/credits/redemption';

export const runtime = 'nodejs';

function isOpsAuthorized(req: Request): boolean {
  const opsSecret = process.env.OPS_ADMIN_SECRET?.trim();
  return Boolean(opsSecret && req.headers.get('x-ops-secret') === opsSecret);
}

const CreateBatchSchema = z.object({
  name: z.string().trim().min(1).max(120),
  codeMode: z.enum(['single_use', 'multi_use']),
  creditsAmount: z.number().int().positive().max(1_000_000),
  count: z.number().int().positive().max(500).optional(),
  customCode: z.string().trim().min(4).max(48).optional(),
  expiresInDays: z.number().int().positive().max(3650).nullable().optional(),
  maxClaimsPerUser: z.number().int().positive().max(100).optional(),
  maxRedemptionsPerCode: z.number().int().positive().max(1_000_000).optional(),
  validFrom: z.string().datetime().nullable().optional(),
  validUntil: z.string().datetime().nullable().optional(),
  createdBy: z.string().max(120).optional(),
});

const PatchBatchSchema = z.object({
  batchId: z.string().uuid(),
  status: z.enum(['active', 'paused', 'revoked']),
});

export async function GET(req: Request) {
  if (!isOpsAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }
  const batches = await listRedemptionBatches();
  return NextResponse.json({ batches });
}

export async function POST(req: Request) {
  if (!isOpsAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  let body: z.infer<typeof CreateBatchSchema>;
  try {
    body = CreateBatchSchema.parse(await req.json());
  } catch (err) {
    return NextResponse.json(
      { error: 'Invalid redemption batch payload.', issues: err instanceof z.ZodError ? err.issues : undefined },
      { status: 400 },
    );
  }

  try {
    const created = await createRedemptionBatch({
      name: body.name,
      codeMode: body.codeMode,
      creditsAmount: body.creditsAmount,
      count: body.count,
      customCode: body.customCode,
      expiresInDays: body.expiresInDays ?? null,
      maxClaimsPerUser: body.maxClaimsPerUser,
      maxRedemptionsPerCode: body.maxRedemptionsPerCode,
      validFrom: body.validFrom ? new Date(body.validFrom) : null,
      validUntil: body.validUntil ? new Date(body.validUntil) : null,
      createdBy: body.createdBy ?? 'ops',
    });
    return NextResponse.json({ ok: true, batch: created.batch, codes: created.codes }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to create batch.' },
      { status: 409 },
    );
  }
}

export async function PATCH(req: Request) {
  if (!isOpsAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  let body: z.infer<typeof PatchBatchSchema>;
  try {
    body = PatchBatchSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: 'Invalid batch update payload.' }, { status: 400 });
  }

  const updated = await updateRedemptionBatchStatus(body.batchId, body.status);
  if (!updated) {
    return NextResponse.json({ error: 'Batch not found.' }, { status: 404 });
  }
  return NextResponse.json({ ok: true, batchId: body.batchId, status: body.status });
}
