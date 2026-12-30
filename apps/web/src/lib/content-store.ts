import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gt, isNull, lte, or } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { siteContents } from '@/db/schema';
import type { SiteContentRecord, SiteContentStatus, SiteContentType } from './content-i18n';

export interface CreateSiteContentInput {
  slug?: string | null;
  contentType: SiteContentType;
  status?: SiteContentStatus;
  category?: string | null;
  titleZh?: string | null;
  titleEn?: string | null;
  summaryZh?: string | null;
  summaryEn?: string | null;
  bodyZh?: string | null;
  bodyEn?: string | null;
  coverImageUrl?: string | null;
  videoUrl?: string | null;
  ctaLabelZh?: string | null;
  ctaLabelEn?: string | null;
  ctaUrl?: string | null;
  isPinned?: boolean;
  sortOrder?: number;
  publishAt?: Date | string | null;
  expireAt?: Date | string | null;
}

export type UpdateSiteContentInput = Partial<CreateSiteContentInput>;

interface SiteContentMemDb {
  items: Map<string, SiteContentRecord>;
}

const g = globalThis as unknown as { __ichingSiteContentMem?: SiteContentMemDb };

function cmem(): SiteContentMemDb {
  if (!g.__ichingSiteContentMem) {
    g.__ichingSiteContentMem = { items: new Map() };
  }
  return g.__ichingSiteContentMem;
}

export function __resetSiteContentMemoryForTests(): void {
  g.__ichingSiteContentMem = { items: new Map() };
}

function toIsoOrNull(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function toDateOrNull(val: Date | string | null | undefined): Date | null {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

function cleanOptionalText(val: string | null | undefined): string | null {
  if (val === undefined || val === null) return null;
  const t = val.trim();
  return t.length > 0 ? t : null;
}

export function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function generateSlug(input: CreateSiteContentInput): string {
  const base =
    cleanOptionalText(input.slug) ??
    cleanOptionalText(input.titleEn) ??
    cleanOptionalText(input.titleZh) ??
    input.contentType;
  const normalized = normalizeSlug(base);
  const suffix = randomUUID().slice(0, 6);
  return normalized ? `${normalized}-${suffix}` : `${input.contentType}-${suffix}`;
}

function mapRow(row: typeof siteContents.$inferSelect): SiteContentRecord {
  return {
    id: row.id,
    slug: row.slug,
    contentType: row.contentType as SiteContentType,
    status: row.status as SiteContentStatus,
    category: row.category ?? null,
    titleZh: row.titleZh ?? null,
    titleEn: row.titleEn ?? null,
    summaryZh: row.summaryZh ?? null,
    summaryEn: row.summaryEn ?? null,
    bodyZh: row.bodyZh ?? null,
    bodyEn: row.bodyEn ?? null,
    coverImageUrl: row.coverImageUrl ?? null,
    videoUrl: row.videoUrl ?? null,
    ctaLabelZh: row.ctaLabelZh ?? null,
    ctaLabelEn: row.ctaLabelEn ?? null,
    ctaUrl: row.ctaUrl ?? null,
    isPinned: row.isPinned,
    sortOrder: row.sortOrder,
    publishAt: row.publishAt ? row.publishAt.toISOString() : null,
    expireAt: row.expireAt ? row.expireAt.toISOString() : null,
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function sortRecords(items: SiteContentRecord[]): SiteContentRecord[] {
  return [...items].sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

function isWithinPublishWindow(item: SiteContentRecord, now: Date): boolean {
  if (item.deletedAt !== null) return false;
  if (item.status !== 'published') return false;
  if (item.publishAt && new Date(item.publishAt).getTime() > now.getTime()) return false;
  if (item.expireAt && new Date(item.expireAt).getTime() <= now.getTime()) return false;
  return true;
}

export async function listActiveSiteContents(params?: {
  contentType?: SiteContentType;
  category?: string;
  limit?: number;
  now?: Date;
}): Promise<SiteContentRecord[]> {
  const now = params?.now ?? new Date();
  const limit = Math.min(Math.max(params?.limit ?? 50, 1), 100);
  const db = getDb();

  if (!db) {
    const filtered = Array.from(cmem().items.values()).filter((item) => {
      if (!isWithinPublishWindow(item, now)) return false;
      if (params?.contentType && item.contentType !== params.contentType) return false;
      if (params?.category && item.category !== params.category) return false;
      return true;
    });
    return sortRecords(filtered).slice(0, limit);
  }

  const conditions = [
    isNull(siteContents.deletedAt),
    eq(siteContents.status, 'published'),
    or(isNull(siteContents.publishAt), lte(siteContents.publishAt, now)),
    or(isNull(siteContents.expireAt), gt(siteContents.expireAt, now)),
  ];
  if (params?.contentType) {
    conditions.push(eq(siteContents.contentType, params.contentType));
  }
  if (params?.category) {
    conditions.push(eq(siteContents.category, params.category));
  }

  const rows = await db
    .select()
    .from(siteContents)
    .where(and(...conditions))
    .orderBy(
      desc(siteContents.isPinned),
      asc(siteContents.sortOrder),
      desc(siteContents.updatedAt),
    )
    .limit(limit);

  return rows.map(mapRow);
}

export async function getActiveSiteContentBySlug(
  slug: string,
  now = new Date(),
): Promise<SiteContentRecord | null> {
  const trimmed = slug.trim();
  if (!trimmed) return null;
  const db = getDb();

  if (!db) {
    for (const item of cmem().items.values()) {
      if (item.slug === trimmed && isWithinPublishWindow(item, now)) {
        return item;
      }
    }
    return null;
  }

  const rows = await db
    .select()
    .from(siteContents)
    .where(
      and(
        eq(siteContents.slug, trimmed),
        isNull(siteContents.deletedAt),
        eq(siteContents.status, 'published'),
        or(isNull(siteContents.publishAt), lte(siteContents.publishAt, now)),
        or(isNull(siteContents.expireAt), gt(siteContents.expireAt, now)),
      ),
    )
    .limit(1);

  return rows[0] ? mapRow(rows[0]) : null;
}

export async function listOpsSiteContents(params?: {
  contentType?: SiteContentType;
  status?: SiteContentStatus;
  includeDeleted?: boolean;
}): Promise<SiteContentRecord[]> {
  const db = getDb();

  if (!db) {
    const filtered = Array.from(cmem().items.values()).filter((item) => {
      if (!params?.includeDeleted && item.deletedAt !== null) return false;
      if (params?.contentType && item.contentType !== params.contentType) return false;
      if (params?.status && item.status !== params.status) return false;
      return true;
    });
    return sortRecords(filtered);
  }

  const conditions = [];
  if (!params?.includeDeleted) {
    conditions.push(isNull(siteContents.deletedAt));
  }
  if (params?.contentType) {
    conditions.push(eq(siteContents.contentType, params.contentType));
  }
  if (params?.status) {
    conditions.push(eq(siteContents.status, params.status));
  }

  const query = db.select().from(siteContents);
  const rows = await (conditions.length > 0 ? query.where(and(...conditions)) : query).orderBy(
    desc(siteContents.isPinned),
    asc(siteContents.sortOrder),
    desc(siteContents.updatedAt),
  );

  return rows.map(mapRow);
}

export async function getOpsSiteContentById(id: string): Promise<SiteContentRecord | null> {
  const db = getDb();
  if (!db) {
    const item = cmem().items.get(id);
    return item && item.deletedAt === null ? item : null;
  }

  const rows = await db
    .select()
    .from(siteContents)
    .where(and(eq(siteContents.id, id), isNull(siteContents.deletedAt)))
    .limit(1);
  return rows[0] ? mapRow(rows[0]) : null;
}

export async function createSiteContent(
  input: CreateSiteContentInput,
): Promise<SiteContentRecord> {
  const titleZh = cleanOptionalText(input.titleZh);
  const titleEn = cleanOptionalText(input.titleEn);
  if (!titleZh && !titleEn) {
    throw new Error('At least one of titleZh or titleEn is required.');
  }

  const now = new Date();
  const slug = cleanOptionalText(input.slug)
    ? normalizeSlug(input.slug!)
    : generateSlug(input);
  if (!slug) {
    throw new Error('Invalid slug.');
  }

  const db = getDb();
  if (!db) {
    for (const existing of cmem().items.values()) {
      if (existing.slug === slug) {
        throw new Error(`Slug "${slug}" already exists.`);
      }
    }
    const record: SiteContentRecord = {
      id: randomUUID(),
      slug,
      contentType: input.contentType,
      status: input.status ?? 'draft',
      category: cleanOptionalText(input.category),
      titleZh,
      titleEn,
      summaryZh: cleanOptionalText(input.summaryZh),
      summaryEn: cleanOptionalText(input.summaryEn),
      bodyZh: cleanOptionalText(input.bodyZh),
      bodyEn: cleanOptionalText(input.bodyEn),
      coverImageUrl: cleanOptionalText(input.coverImageUrl),
      videoUrl: cleanOptionalText(input.videoUrl),
      ctaLabelZh: cleanOptionalText(input.ctaLabelZh),
      ctaLabelEn: cleanOptionalText(input.ctaLabelEn),
      ctaUrl: cleanOptionalText(input.ctaUrl),
      isPinned: Boolean(input.isPinned),
      sortOrder: Number.isFinite(input.sortOrder) ? Math.trunc(input.sortOrder!) : 0,
      publishAt: toIsoOrNull(input.publishAt),
      expireAt: toIsoOrNull(input.expireAt),
      deletedAt: null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    cmem().items.set(record.id, record);
    return record;
  }

  const rows = await db
    .insert(siteContents)
    .values({
      slug,
      contentType: input.contentType,
      status: input.status ?? 'draft',
      category: cleanOptionalText(input.category),
      titleZh,
      titleEn,
      summaryZh: cleanOptionalText(input.summaryZh),
      summaryEn: cleanOptionalText(input.summaryEn),
      bodyZh: cleanOptionalText(input.bodyZh),
      bodyEn: cleanOptionalText(input.bodyEn),
      coverImageUrl: cleanOptionalText(input.coverImageUrl),
      videoUrl: cleanOptionalText(input.videoUrl),
      ctaLabelZh: cleanOptionalText(input.ctaLabelZh),
      ctaLabelEn: cleanOptionalText(input.ctaLabelEn),
      ctaUrl: cleanOptionalText(input.ctaUrl),
      isPinned: Boolean(input.isPinned),
      sortOrder: Number.isFinite(input.sortOrder) ? Math.trunc(input.sortOrder!) : 0,
      publishAt: toDateOrNull(input.publishAt),
      expireAt: toDateOrNull(input.expireAt),
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  return mapRow(rows[0]!);
}

export async function updateSiteContent(
  id: string,
  patch: UpdateSiteContentInput,
): Promise<SiteContentRecord | null> {
  const existing = await getOpsSiteContentById(id);
  if (!existing) return null;

  const nextTitleZh =
    patch.titleZh !== undefined ? cleanOptionalText(patch.titleZh) : existing.titleZh;
  const nextTitleEn =
    patch.titleEn !== undefined ? cleanOptionalText(patch.titleEn) : existing.titleEn;
  if (!nextTitleZh && !nextTitleEn) {
    throw new Error('At least one of titleZh or titleEn is required.');
  }

  const nextSlug =
    patch.slug !== undefined && cleanOptionalText(patch.slug)
      ? normalizeSlug(patch.slug!)
      : existing.slug;
  if (!nextSlug) {
    throw new Error('Invalid slug.');
  }

  const now = new Date();
  const db = getDb();

  if (!db) {
    if (nextSlug !== existing.slug) {
      for (const item of cmem().items.values()) {
        if (item.id !== id && item.slug === nextSlug) {
          throw new Error(`Slug "${nextSlug}" already exists.`);
        }
      }
    }
    const updated: SiteContentRecord = {
      ...existing,
      slug: nextSlug,
      contentType: patch.contentType ?? existing.contentType,
      status: patch.status ?? existing.status,
      category:
        patch.category !== undefined ? cleanOptionalText(patch.category) : existing.category,
      titleZh: nextTitleZh,
      titleEn: nextTitleEn,
      summaryZh:
        patch.summaryZh !== undefined ? cleanOptionalText(patch.summaryZh) : existing.summaryZh,
      summaryEn:
        patch.summaryEn !== undefined ? cleanOptionalText(patch.summaryEn) : existing.summaryEn,
      bodyZh: patch.bodyZh !== undefined ? cleanOptionalText(patch.bodyZh) : existing.bodyZh,
      bodyEn: patch.bodyEn !== undefined ? cleanOptionalText(patch.bodyEn) : existing.bodyEn,
      coverImageUrl:
        patch.coverImageUrl !== undefined
          ? cleanOptionalText(patch.coverImageUrl)
          : existing.coverImageUrl,
      videoUrl:
        patch.videoUrl !== undefined ? cleanOptionalText(patch.videoUrl) : existing.videoUrl,
      ctaLabelZh:
        patch.ctaLabelZh !== undefined
          ? cleanOptionalText(patch.ctaLabelZh)
          : existing.ctaLabelZh,
      ctaLabelEn:
        patch.ctaLabelEn !== undefined
          ? cleanOptionalText(patch.ctaLabelEn)
          : existing.ctaLabelEn,
      ctaUrl: patch.ctaUrl !== undefined ? cleanOptionalText(patch.ctaUrl) : existing.ctaUrl,
      isPinned: patch.isPinned !== undefined ? Boolean(patch.isPinned) : existing.isPinned,
      sortOrder:
        patch.sortOrder !== undefined && Number.isFinite(patch.sortOrder)
          ? Math.trunc(patch.sortOrder)
          : existing.sortOrder,
      publishAt:
        patch.publishAt !== undefined ? toIsoOrNull(patch.publishAt) : existing.publishAt,
      expireAt: patch.expireAt !== undefined ? toIsoOrNull(patch.expireAt) : existing.expireAt,
      updatedAt: now.toISOString(),
    };
    cmem().items.set(id, updated);
    return updated;
  }

  const rows = await db
    .update(siteContents)
    .set({
      slug: nextSlug,
      contentType: patch.contentType ?? existing.contentType,
      status: patch.status ?? existing.status,
      category:
        patch.category !== undefined ? cleanOptionalText(patch.category) : existing.category,
      titleZh: nextTitleZh,
      titleEn: nextTitleEn,
      summaryZh:
        patch.summaryZh !== undefined ? cleanOptionalText(patch.summaryZh) : existing.summaryZh,
      summaryEn:
        patch.summaryEn !== undefined ? cleanOptionalText(patch.summaryEn) : existing.summaryEn,
      bodyZh: patch.bodyZh !== undefined ? cleanOptionalText(patch.bodyZh) : existing.bodyZh,
      bodyEn: patch.bodyEn !== undefined ? cleanOptionalText(patch.bodyEn) : existing.bodyEn,
      coverImageUrl:
        patch.coverImageUrl !== undefined
          ? cleanOptionalText(patch.coverImageUrl)
          : existing.coverImageUrl,
      videoUrl:
        patch.videoUrl !== undefined ? cleanOptionalText(patch.videoUrl) : existing.videoUrl,
      ctaLabelZh:
        patch.ctaLabelZh !== undefined
          ? cleanOptionalText(patch.ctaLabelZh)
          : existing.ctaLabelZh,
      ctaLabelEn:
        patch.ctaLabelEn !== undefined
          ? cleanOptionalText(patch.ctaLabelEn)
          : existing.ctaLabelEn,
      ctaUrl: patch.ctaUrl !== undefined ? cleanOptionalText(patch.ctaUrl) : existing.ctaUrl,
      isPinned: patch.isPinned !== undefined ? Boolean(patch.isPinned) : existing.isPinned,
      sortOrder:
        patch.sortOrder !== undefined && Number.isFinite(patch.sortOrder)
          ? Math.trunc(patch.sortOrder)
          : existing.sortOrder,
      publishAt:
        patch.publishAt !== undefined
          ? toDateOrNull(patch.publishAt)
          : toDateOrNull(existing.publishAt),
      expireAt:
        patch.expireAt !== undefined
          ? toDateOrNull(patch.expireAt)
          : toDateOrNull(existing.expireAt),
      updatedAt: now,
    })
    .where(and(eq(siteContents.id, id), isNull(siteContents.deletedAt)))
    .returning();

  return rows[0] ? mapRow(rows[0]) : null;
}

export async function softDeleteSiteContent(id: string): Promise<boolean> {
  const now = new Date();
  const db = getDb();

  if (!db) {
    const existing = cmem().items.get(id);
    if (!existing || existing.deletedAt !== null) return false;
    cmem().items.set(id, {
      ...existing,
      deletedAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    return true;
  }

  const rows = await db
    .update(siteContents)
    .set({ deletedAt: now, updatedAt: now })
    .where(and(eq(siteContents.id, id), isNull(siteContents.deletedAt)))
    .returning({ id: siteContents.id });

  return rows.length > 0;
}
