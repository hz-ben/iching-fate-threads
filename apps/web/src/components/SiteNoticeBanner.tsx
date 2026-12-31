'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useLocale } from '@/components/LocaleProvider';
import { resolveLocalizedContent, type SiteContentRecord } from '@/lib/content-i18n';

const STORAGE_KEY = 'iching:dismissed-notices:v1';

function readDismissedKeys(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((x) => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function writeDismissedKeys(keys: Set<string>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(keys).slice(-50)));
  } catch {
    // Ignore storage quota errors
  }
}

function noticeDismissKey(item: SiteContentRecord): string {
  return `${item.id}:${item.updatedAt}`;
}

export function SiteNoticeBanner({ notices }: { notices: SiteContentRecord[] }) {
  const { locale } = useLocale();
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const [hydrated, setHydrated] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    setDismissed(readDismissedKeys());
    setHydrated(true);
  }, []);

  const visibleNotices = useMemo(() => {
    if (!hydrated) return notices;
    return notices.filter((n) => !dismissed.has(noticeDismissKey(n)));
  }, [notices, dismissed, hydrated]);

  useEffect(() => {
    if (activeIndex >= visibleNotices.length && visibleNotices.length > 0) {
      setActiveIndex(0);
    }
  }, [activeIndex, visibleNotices.length]);

  useEffect(() => {
    if (visibleNotices.length <= 1) return;
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % visibleNotices.length);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [visibleNotices.length]);

  if (visibleNotices.length === 0) {
    return null;
  }

  const current = visibleNotices[activeIndex] ?? visibleNotices[0]!;
  const localized = resolveLocalizedContent(current, locale);

  function handleDismiss() {
    const next = new Set(dismissed);
    next.add(noticeDismissKey(current));
    setDismissed(next);
    writeDismissedKeys(next);
  }

  const targetUrl = localized.ctaUrl ?? (localized.body ? `/guides/${localized.slug}` : null);
  const isExternalCta = targetUrl ? /^https?:\/\//i.test(targetUrl) : false;

  const textContent = (
    <p className="truncate text-[#f5f7f9]/90">
      <span className="font-medium">{localized.title}</span>
      {localized.summary && (
        <span className="hidden sm:inline text-white/65 ml-2">— {localized.summary}</span>
      )}
    </p>
  );

  return (
    <div
      role="region"
      aria-label={locale === 'zh' ? '站内公告' : 'Site Notice'}
      className="surface-ink-dark text-[#f5f7f9] border-b border-white/10 text-xs print:hidden"
    >
      <div className="max-w-5xl mx-auto px-6 sm:px-10 py-2 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <span className="shrink-0 text-[10px] font-mono uppercase tracking-[0.16em] px-1.5 py-0.5 border border-white/25 text-white/85">
            {locale === 'zh' ? '公告' : 'NOTICE'}
          </span>

          {localized.isFallbackLocale && (
            <span className="shrink-0 text-[10px] font-mono uppercase px-1.5 py-0.5 bg-white/10 text-white/75">
              {localized.resolvedLocale === 'zh' ? '中文' : 'EN'}
            </span>
          )}

          {targetUrl ? (
            isExternalCta ? (
              <a
                href={targetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-w-0 flex-1 hover:underline underline-offset-4"
              >
                {textContent}
              </a>
            ) : (
              <Link href={targetUrl} className="min-w-0 flex-1 hover:underline underline-offset-4">
                {textContent}
              </Link>
            )
          ) : (
            <div className="min-w-0 flex-1">{textContent}</div>
          )}

          {targetUrl &&
            (isExternalCta ? (
              <a
                href={targetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 underline underline-offset-4 text-white hover:text-white/80 font-mono text-[11px]"
              >
                {localized.ctaLabel ?? (locale === 'zh' ? '查看详情' : 'Learn more')} →
              </a>
            ) : (
              <Link
                href={targetUrl}
                className="shrink-0 underline underline-offset-4 text-white hover:text-white/80 font-mono text-[11px]"
              >
                {localized.ctaLabel ?? (locale === 'zh' ? '查看详情' : 'Learn more')} →
              </Link>
            ))}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {visibleNotices.length > 1 && (
            <div className="flex items-center gap-1 text-[11px] font-mono text-white/60">
              <button
                type="button"
                aria-label={locale === 'zh' ? '上一条公告' : 'Previous notice'}
                onClick={() =>
                  setActiveIndex((prev) => (prev - 1 + visibleNotices.length) % visibleNotices.length)
                }
                className="px-1 hover:text-white cursor-pointer"
              >
                ‹
              </button>
              <span>
                {activeIndex + 1}/{visibleNotices.length}
              </span>
              <button
                type="button"
                aria-label={locale === 'zh' ? '下一条公告' : 'Next notice'}
                onClick={() => setActiveIndex((prev) => (prev + 1) % visibleNotices.length)}
                className="px-1 hover:text-white cursor-pointer"
              >
                ›
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleDismiss}
            aria-label={locale === 'zh' ? '关闭公告' : 'Dismiss notice'}
            className="text-white/55 hover:text-white px-1 cursor-pointer"
          >
            ✕
          </button>
        </div>
      </div>
    </div>
  );
}
