import type { Locale } from './i18n';

export type SiteContentType = 'notice' | 'guide' | 'promo';
export type SiteContentStatus = 'draft' | 'published' | 'archived';

export interface SiteContentRecord {
  id: string;
  slug: string;
  contentType: SiteContentType;
  status: SiteContentStatus;
  category: string | null;
  titleZh: string | null;
  titleEn: string | null;
  summaryZh: string | null;
  summaryEn: string | null;
  bodyZh: string | null;
  bodyEn: string | null;
  coverImageUrl: string | null;
  videoUrl: string | null;
  ctaLabelZh: string | null;
  ctaLabelEn: string | null;
  ctaUrl: string | null;
  isPinned: boolean;
  sortOrder: number;
  publishAt: string | null;
  expireAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LocalizedSiteContent {
  id: string;
  slug: string;
  contentType: SiteContentType;
  category: string | null;
  title: string;
  summary: string | null;
  body: string | null;
  ctaLabel: string | null;
  ctaUrl: string | null;
  coverImageUrl: string | null;
  videoUrl: string | null;
  isPinned: boolean;
  /** True when the requested locale had no title and we fell back to the other language. */
  isFallbackLocale: boolean;
  resolvedLocale: Locale;
  updatedAt: string;
}

function cleanText(val: string | null | undefined): string | null {
  const trimmed = val?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Resolve localized fields for the requested locale.
 * If the requested locale is missing a title, falls back to the other available language.
 */
export function resolveLocalizedContent(
  item: SiteContentRecord,
  locale: Locale,
): LocalizedSiteContent {
  const zhTitle = cleanText(item.titleZh);
  const enTitle = cleanText(item.titleEn);

  const primaryIsZh = locale === 'zh';
  const hasPrimaryTitle = primaryIsZh ? Boolean(zhTitle) : Boolean(enTitle);
  const resolvedLocale: Locale = hasPrimaryTitle
    ? locale
    : primaryIsZh
      ? enTitle
        ? 'en'
        : 'zh'
      : zhTitle
        ? 'zh'
        : 'en';

  const isFallbackLocale = resolvedLocale !== locale;

  const title =
    (resolvedLocale === 'zh' ? zhTitle ?? enTitle : enTitle ?? zhTitle) ?? item.slug;

  const summary =
    resolvedLocale === 'zh'
      ? cleanText(item.summaryZh) ?? cleanText(item.summaryEn)
      : cleanText(item.summaryEn) ?? cleanText(item.summaryZh);

  const body =
    resolvedLocale === 'zh'
      ? cleanText(item.bodyZh) ?? cleanText(item.bodyEn)
      : cleanText(item.bodyEn) ?? cleanText(item.bodyZh);

  const ctaLabel =
    resolvedLocale === 'zh'
      ? cleanText(item.ctaLabelZh) ?? cleanText(item.ctaLabelEn)
      : cleanText(item.ctaLabelEn) ?? cleanText(item.ctaLabelZh);

  return {
    id: item.id,
    slug: item.slug,
    contentType: item.contentType,
    category: cleanText(item.category),
    title,
    summary,
    body,
    ctaLabel,
    ctaUrl: sanitizeContentUrl(item.ctaUrl),
    coverImageUrl: sanitizeExternalHttpUrl(item.coverImageUrl),
    videoUrl: sanitizeExternalHttpUrl(item.videoUrl),
    isPinned: item.isPinned,
    isFallbackLocale,
    resolvedLocale,
    updatedAt: item.updatedAt,
  };
}

/**
 * Allow internal paths (e.g. `/guides/intro`, not `//evil.com`) or http(s) URLs.
 */
export function sanitizeContentUrl(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  return sanitizeExternalHttpUrl(trimmed);
}

/**
 * Allow only http:// or https:// URLs for external media (images, videos).
 */
export function sanitizeExternalHttpUrl(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export type VideoEmbedResult =
  | { kind: 'iframe'; src: string; provider: 'youtube' | 'bilibili' }
  | { kind: 'video'; src: string };

/**
 * Parse an external video URL into either an embeddable iframe (YouTube / Bilibili)
 * or a direct `<video>` source. Returns null for invalid/unsafe URLs.
 */
export function parseVideoEmbed(rawUrl: string | null | undefined): VideoEmbedResult | null {
  const safe = sanitizeExternalHttpUrl(rawUrl);
  if (!safe) return null;

  try {
    const u = new URL(safe);
    const host = u.hostname.toLowerCase();

    // YouTube
    if (host === 'youtu.be') {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      if (id) {
        return {
          kind: 'iframe',
          provider: 'youtube',
          src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}`,
        };
      }
    }
    if (host === 'youtube.com' || host === 'www.youtube.com' || host === 'm.youtube.com') {
      const v = u.searchParams.get('v');
      if (v) {
        return {
          kind: 'iframe',
          provider: 'youtube',
          src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v)}`,
        };
      }
      const embedMatch = u.pathname.match(/^\/embed\/([^/?]+)/);
      if (embedMatch?.[1]) {
        return {
          kind: 'iframe',
          provider: 'youtube',
          src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(embedMatch[1])}`,
        };
      }
    }

    // Bilibili
    if (host === 'bilibili.com' || host === 'www.bilibili.com' || host === 'm.bilibili.com') {
      const bvMatch = u.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/);
      if (bvMatch?.[1]) {
        return {
          kind: 'iframe',
          provider: 'bilibili',
          src: `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(bvMatch[1])}&high_quality=1&autoplay=0`,
        };
      }
    }

    return { kind: 'video', src: safe };
  } catch {
    return null;
  }
}
