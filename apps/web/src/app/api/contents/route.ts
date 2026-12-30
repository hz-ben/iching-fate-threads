import { NextResponse } from 'next/server';
import { z } from 'zod';
import { listActiveSiteContents } from '@/lib/content-store';
import { resolveLocalizedContent } from '@/lib/content-i18n';
import { getServerLocale } from '@/lib/i18n';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const QuerySchema = z.object({
  type: z.enum(['notice', 'guide', 'promo']).optional(),
  category: z.string().trim().min(1).max(60).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export async function GET(req: Request) {
  const url = new URL(req.url);
  const rawParams: Record<string, string> = {};
  for (const key of ['type', 'category', 'limit'] as const) {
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
      { error: 'Invalid query parameters.', issues: err instanceof z.ZodError ? err.issues : undefined },
      { status: 400 },
    );
  }

  const locale = await getServerLocale();
  const items = await listActiveSiteContents({
    contentType: query.type,
    category: query.category,
    limit: query.limit,
  });

  return NextResponse.json(
    {
      locale,
      items: items.map((item) => resolveLocalizedContent(item, locale)),
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } },
  );
}
