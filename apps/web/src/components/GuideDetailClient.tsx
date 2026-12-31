'use client';

import Link from 'next/link';
import { ContentVideoPlayer } from '@/components/ContentVideoPlayer';
import { useLocale } from '@/components/LocaleProvider';
import { SimpleMarkdown } from '@/components/SimpleMarkdown';
import { resolveLocalizedContent, type SiteContentRecord } from '@/lib/content-i18n';

export function GuideDetailClient({
  guide,
  relatedGuides,
}: {
  guide: SiteContentRecord;
  relatedGuides: SiteContentRecord[];
}) {
  const { locale } = useLocale();
  const zh = locale === 'zh';
  const item = resolveLocalizedContent(guide, locale);
  const related = relatedGuides
    .filter((g) => g.id !== guide.id)
    .slice(0, 3)
    .map((g) => resolveLocalizedContent(g, locale));

  const isExternalCta = item.ctaUrl ? /^https?:\/\//i.test(item.ctaUrl) : false;

  return (
    <article className="max-w-3xl mx-auto px-6 sm:px-10 py-12 sm:py-16 space-y-8">
      <div>
        <Link
          href="/guides"
          className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#1a1d21]/60 hover:text-[#1a1d21]"
        >
          ← {zh ? '返回资讯广场' : 'Back to Discover'}
        </Link>
      </div>

      <header className="space-y-4 border-b border-[#1a1d21]/12 pb-6">
        <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono uppercase tracking-[0.14em] text-[#1a1d21]/55">
          <span>
            {guide.contentType === 'notice'
              ? zh
                ? '站内公告'
                : 'NOTICE'
              : guide.contentType === 'promo'
                ? zh
                  ? '专题推荐'
                  : 'FEATURED'
                : zh
                  ? '知识讲解'
                  : 'GUIDE'}
          </span>
          {item.category && <span>· {item.category}</span>}
          {item.isFallbackLocale && (
            <span className="px-1.5 py-0.5 bg-amber-900/10 text-amber-800">
              {item.resolvedLocale === 'zh'
                ? '当前仅提供中文版本'
                : 'Currently available in English only'}
            </span>
          )}
        </div>

        <h1 className="font-serif-editorial text-3xl sm:text-4xl text-[#1a1d21] font-normal leading-tight">
          {item.title}
        </h1>

        {item.summary && (
          <p className="text-sm sm:text-base text-[#1a1d21]/70 leading-relaxed">{item.summary}</p>
        )}
      </header>

      {item.videoUrl ? (
        <ContentVideoPlayer
          videoUrl={item.videoUrl}
          posterUrl={item.coverImageUrl}
          title={item.title}
        />
      ) : (
        item.coverImageUrl && (
          <div className="border border-[#1a1d21]/12 overflow-hidden bg-[#1a1d21]/5">
            <img
              src={item.coverImageUrl}
              alt={item.title}
              className="w-full max-h-[420px] object-cover"
            />
          </div>
        )
      )}

      {item.body && (
        <div className="pt-2">
          <SimpleMarkdown content={item.body} />
        </div>
      )}

      {item.ctaUrl && (
        <div className="pt-4 border-t border-[#1a1d21]/12">
          {isExternalCta ? (
            <a
              href={item.ctaUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block surface-ink-button text-white text-xs font-mono uppercase tracking-[0.14em] px-6 py-3"
            >
              {item.ctaLabel ?? (zh ? '前往体验' : 'Explore Now')} →
            </a>
          ) : (
            <Link
              href={item.ctaUrl}
              className="inline-block surface-ink-button text-white text-xs font-mono uppercase tracking-[0.14em] px-6 py-3"
            >
              {item.ctaLabel ?? (zh ? '前往体验' : 'Explore Now')} →
            </Link>
          )}
        </div>
      )}

      {related.length > 0 && (
        <section className="pt-10 border-t border-[#1a1d21]/12 space-y-4">
          <h2 className="text-xs font-mono uppercase tracking-[0.16em] text-[#1a1d21]/60">
            {zh ? '更多推荐' : 'More Items'}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {related.map((r) => (
              <Link
                key={r.id}
                href={`/guides/${r.slug}`}
                className="border border-[#1a1d21]/12 bg-white p-4 hover:border-[#1a1d21]/40 transition-colors space-y-1.5"
              >
                <div className="font-serif-editorial text-base text-[#1a1d21] line-clamp-2">
                  {r.title}
                </div>
                {r.summary && (
                  <p className="text-xs text-[#1a1d21]/60 line-clamp-2">{r.summary}</p>
                )}
              </Link>
            ))}
          </div>
        </section>
      )}
    </article>
  );
}
