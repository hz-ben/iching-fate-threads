'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ContentVideoPlayer } from '@/components/ContentVideoPlayer';
import { useLocale } from '@/components/LocaleProvider';
import { resolveLocalizedContent, type SiteContentRecord } from '@/lib/content-i18n';

export function HomePromoShowcase({ promos }: { promos: SiteContentRecord[] }) {
  const { locale } = useLocale();
  const zh = locale === 'zh';
  const [index, setIndex] = useState(0);

  if (promos.length === 0) {
    return null;
  }

  const safeIndex = index >= promos.length ? 0 : index;
  const current = promos[safeIndex]!;
  const item = resolveLocalizedContent(current, locale);
  const targetUrl = item.ctaUrl ?? (item.body ? `/guides/${item.slug}` : null);
  const isExternalCta = targetUrl ? /^https?:\/\//i.test(targetUrl) : false;

  return (
    <section
      aria-label={zh ? '专题推荐与宣传' : 'Featured Highlights'}
      className="border-t border-b border-[#1a1d21]/10 bg-[#f6f6f7] py-16 sm:py-20 px-6 sm:px-10"
    >
      <div className="max-w-5xl mx-auto space-y-8">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="text-[11px] font-mono uppercase tracking-[0.22em] text-[#1a1d21]/60">
              {zh ? 'FEATURED · 站内专题' : 'FEATURED HIGHLIGHTS'}
            </span>
            {item.isFallbackLocale && (
              <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 bg-amber-900/10 text-amber-800">
                {item.resolvedLocale === 'zh' ? '中文' : 'EN'}
              </span>
            )}
          </div>

          {promos.length > 1 && (
            <div className="flex items-center gap-2 text-xs font-mono">
              <button
                type="button"
                aria-label={zh ? '上一条' : 'Previous'}
                onClick={() => setIndex((prev) => (prev - 1 + promos.length) % promos.length)}
                className="w-8 h-8 border border-[#1a1d21]/20 bg-white hover:bg-[#1a1d21] hover:text-white transition-colors cursor-pointer"
              >
                ‹
              </button>
              <span className="text-[#1a1d21]/60 px-1">
                {safeIndex + 1} / {promos.length}
              </span>
              <button
                type="button"
                aria-label={zh ? '下一条' : 'Next'}
                onClick={() => setIndex((prev) => (prev + 1) % promos.length)}
                className="w-8 h-8 border border-[#1a1d21]/20 bg-white hover:bg-[#1a1d21] hover:text-white transition-colors cursor-pointer"
              >
                ›
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-8 md:gap-12 items-center bg-white border border-[#1a1d21]/12 p-6 sm:p-10 shadow-[0_8px_28px_rgba(35,30,24,0.04)]">
          {(item.videoUrl || item.coverImageUrl) && (
            <div className="md:col-span-6">
              {item.videoUrl ? (
                <ContentVideoPlayer
                  videoUrl={item.videoUrl}
                  posterUrl={item.coverImageUrl}
                  title={item.title}
                />
              ) : (
                item.coverImageUrl && (
                  <div className="aspect-[16/10] w-full overflow-hidden border border-[#1a1d21]/10 bg-[#1a1d21]/5">
                    <img
                      src={item.coverImageUrl}
                      alt={item.title}
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                  </div>
                )
              )}
            </div>
          )}

          <div
            className={`${
              item.videoUrl || item.coverImageUrl ? 'md:col-span-6' : 'md:col-span-12'
            } space-y-4`}
          >
            {item.category && (
              <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-[#a43d27]">
                {item.category}
              </div>
            )}
            <h2 className="font-serif-editorial text-2xl sm:text-3xl font-normal text-[#1a1d21] leading-snug">
              {targetUrl ? (
                isExternalCta ? (
                  <a
                    href={targetUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:underline underline-offset-4"
                  >
                    {item.title}
                  </a>
                ) : (
                  <Link href={targetUrl} className="hover:underline underline-offset-4">
                    {item.title}
                  </Link>
                )
              ) : (
                item.title
              )}
            </h2>
            {(item.summary || item.body) && (
              <p className="text-sm text-[#1a1d21]/75 leading-[1.8] line-clamp-4">
                {item.summary ?? item.body}
              </p>
            )}

            <div className="pt-2 flex flex-wrap items-center gap-4">
              {targetUrl &&
                (isExternalCta ? (
                  <a
                    href={targetUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="surface-ink-button text-white text-xs font-mono uppercase tracking-[0.14em] px-5 py-2.5"
                  >
                    {item.ctaLabel ?? (zh ? '阅读详情' : 'Read More')} →
                  </a>
                ) : (
                  <Link
                    href={targetUrl}
                    className="surface-ink-button text-white text-xs font-mono uppercase tracking-[0.14em] px-5 py-2.5"
                  >
                    {item.ctaLabel ?? (zh ? '阅读详情' : 'Read More')} →
                  </Link>
                ))}
              <Link
                href="/guides"
                className="text-xs font-mono uppercase tracking-[0.12em] text-[#1a1d21]/65 hover:text-[#1a1d21] underline underline-offset-4"
              >
                {zh ? '浏览知识讲堂' : 'Browse Guides'}
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
