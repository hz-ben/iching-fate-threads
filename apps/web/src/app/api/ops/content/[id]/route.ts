import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { sanitizeContentUrl, sanitizeExternalHttpUrl } from '@/lib/content-i18n';
import {
  getOpsSiteContentById,
  softDeleteSiteContent,
  updateSiteContent,
} from '@/lib/content-store';
import { isOpsAdminRequest } from '@/lib/ops-content-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().nullable();

const UpdateContentSchema = z
  .object({
    slug: optionalText(120),
    contentType: z.enum(['notice', 'guide', 'promo']).optional(),
    status: z.enum(['draft', 'published', 'archived']).optional(),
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
    isPinned: z.boolean().optional(),
    sortOrder: z.coerce.number().int().min(-9999).max(9999).optional(),
    publishAt: z.string().datetime({ offset: true }).optional().nullable().or(z.literal('')),
    expireAt: z.string().datetime({ offset: true }).optional().nullable().or(z.literal('')),
  })
  .superRefine((val, ctx) => {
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

function safeRevalidate(path: string) {
  try {
    revalidatePath(path);
  } catch {
    // No-op outside Next.js request runtime (e.g., unit tests)
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!(await isOpsAdminRequest(req))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  const { id } = await context.params;
  let body: z.infer<typeof UpdateContentSchema>;
  try {
    body = UpdateContentSchema.parse(await req.json());
  } catch (err) {
    return NextResponse.json(
      { error: 'Invalid update payload.', issues: err instanceof z.ZodError ? err.issues : undefined },
      { status: 400 },
    );
  }

  try {
    const patch = {
      ...body,
      publishAt: body.publishAt === '' ? null : body.publishAt,
      expireAt: body.expireAt === '' ? null : body.expireAt,
    };
    const updated = await updateSiteContent(id, patch);
    if (!updated) {
      return NextResponse.json({ error: 'Content not found.' }, { status: 404 });
    }
    safeRevalidate('/');
    safeRevalidate('/guides');
    safeRevalidate(`/guides/${updated.slug}`);
    return NextResponse.json({ item: updated }, { status: 200 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to update content.';
    const status = msg.includes('already exists') ? 409 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!(await isOpsAdminRequest(req))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  const { id } = await context.params;
  const existing = await getOpsSiteContentById(id);
  const deleted = await softDeleteSiteContent(id);
  if (!deleted) {
    return NextResponse.json({ error: 'Content not found.' }, { status: 404 });
  }

  safeRevalidate('/');
  safeRevalidate('/guides');
  if (existing) {
    safeRevalidate(`/guides/${existing.slug}`);
  }
  return NextResponse.json({ ok: true }, { status: 200 });
}
