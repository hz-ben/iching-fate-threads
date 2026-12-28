import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getOpsRecentActivity, isOpsAuthorized } from '@/lib/ops-activity';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const QuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  days: z.coerce.number().int().min(1).max(90).optional(),
  email: z.string().trim().min(1).max(200).optional(),
});

export async function GET(req: Request) {
  if (!isOpsAuthorized(req)) {
    return NextResponse.json(
      { error: 'Unauthorized' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const url = new URL(req.url);
  const rawParams: Record<string, string> = {};
  for (const key of ['limit', 'days', 'email'] as const) {
    const val = url.searchParams.get(key);
    if (val !== null && val !== '') {
      rawParams[key] = val;
    }
  }

  let query: z.infer<typeof QuerySchema>;
  try {
    query = QuerySchema.parse(rawParams);
  } catch (err) {
    return NextResponse.json(
      {
        error: 'Invalid query parameters.',
        issues: err instanceof z.ZodError ? err.issues : undefined,
      },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const data = await getOpsRecentActivity({
    limit: query.limit,
    days: query.days ?? null,
    email: query.email ?? null,
  });

  return NextResponse.json(data, {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}
