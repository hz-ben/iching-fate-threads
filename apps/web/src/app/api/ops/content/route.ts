import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { sanitizeContentUrl, sanitizeExternalHttpUrl } from '@/lib/content-i18n';
import { createSiteContent, listOpsSiteContents } from '@/lib/content-store';
import { isOpsAdminRequest } from '@/lib/ops-content-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ListQuerySchema = z.object({
  type: z.enum(['notice', 'guide', 'promo']).optional(),
  status: z.enum(['draft', 'published', 'archived']).optional(),
});

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().nullable();

export const CreateContentSchema = z
  .object({
    slug: optionalText(120),
    contentType: z.enum(['notice', 'guide', 'promo']),
    status: z.enum(['draft', 'published', 'archived']).default('draft'),
    category: optionalText(60),
    titleZh: optionalText(200),
    titleEn: optionalText(200),
    summaryZh: optionalText(600),
    summaryEn: optionalText(600),
    bodyZh: optionalText(50_000),
    bodyEn: optionalText(50_000),
    coverImageUrl: optionalText(1000),
    videoUrl: optionalText(1000),
    ctaLabelZh: optionalText(80),
    ctaLabelEn: optionalText(80),
    ctaUrl: optionalText(1000),
    isPinned: z.boolean().default(false),
    sortOrder: z.coerce.number().int().min(-9999).max(9999).default(0),
    publishAt: z.string().datetime({ offset: true }).optional().nullable().or(z.literal('')),
    expireAt: z.string().datetime({ offset: true }).optional().nullable().or(z.literal('')),
  })
  .superRefine((val, ctx) => {
    if (!val.titleZh && !val.titleEn) {
      ctx.addIssue({
        code: 'custom',
        message: 'At least one of titleZh or titleEn is required.',
        path: ['titleZh'],
      });
    }
    if (val.coverImageUrl && !sanitizeExternalHttpUrl(val.coverImageUrl)) {
      ctx.addIssue({
        code: 'custom',
        message: 'coverImageUrl must be a valid http(s) URL.',
        path: ['coverImageUrl'],
      });
    }
    if (val.videoUrl && !sanitizeExternalHttpUrl(val.videoUrl)) {
      ctx.addIssue({
        code: 'custom',
        message: 'videoUrl must be a valid http(s) URL.',
        path: ['videoUrl'],
      });
    }
    if (val.ctaUrl && !sanitizeContentUrl(val.ctaUrl)) {
      ctx.addIssue({
        code: 'custom',
        message: 'ctaUrl must be a relative path (/...) or http(s) URL.',
        path: ['ctaUrl'],
      });
    }
  });

export async function GET(req: Request) {
  if (!(await isOpsAdminRequest(req))) {
    return NextResponse.json(
      { error: 'Unauthorized' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const url = new URL(req.url);
  const rawParams: Record<string, string> = {};
  for (const key of ['type', 'status'] as const) {
    const val = url.searchParams.get(key);
    if (val) rawParams[key] = val;
  }

  let query: z.infer<typeof ListQuerySchema>;
  try {
    query = ListQuerySchema.parse(rawParams);
  } catch (err) {
    return NextResponse.json(
      { error: 'Invalid query parameters.', issues: err instanceof z.ZodError ? err.issues : undefined },
      { status: 400 },
    );
  }

  const items = await listOpsSiteContents({
    contentType: query.type,
    status: query.status,
  });

  return NextResponse.json({ items }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
}

function safeRevalidate(path: string) {
  try {
    revalidatePath(path);
  } catch {
    // No-op outside Next.js request runtime (e.g., unit tests)
  }
}

export async function POST(req: Request) {
  if (!(await isOpsAdminRequest(req))) {
    return NextResponse.json(
      { error: 'Unauthorized' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let body: z.infer<typeof CreateContentSchema>;
  try {
    body = CreateContentSchema.parse(await req.json());
  } catch (err) {
    return NextResponse.json(
      { error: 'Invalid content payload.', issues: err instanceof z.ZodError ? err.issues : undefined },
      { status: 400 },
    );
  }

  try {
    const created = await createSiteContent({
      ...body,
      publishAt: body.publishAt || null,
      expireAt: body.expireAt || null,
    });
    safeRevalidate('/');
    safeRevalidate('/guides');
    safeRevalidate(`/guides/${created.slug}`);
    return NextResponse.json({ item: created }, { status: 201 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to create content.';
    const status = msg.includes('already exists') ? 409 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
