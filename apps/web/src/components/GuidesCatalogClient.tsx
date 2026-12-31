'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useLocale } from '@/components/LocaleProvider';
import {
  resolveLocalizedContent,
  type SiteContentRecord,
  type SiteContentType,
} from '@/lib/content-i18n';

function typeLabel(type: SiteContentType, zh: boolean): string {
  if (type === 'notice') return zh ? '站内公告' : 'Notice';
  if (type === 'promo') return zh ? '宣传内容' : 'Featured';
  return zh ? '知识讲解' : 'Guide';
}

export function GuidesCatalogClient({ guides }: { guides: SiteContentRecord[] }) {
  const { locale } = useLocale();
  const zh = locale === 'zh';
  const [selectedType, setSelectedType] = useState<'all' | SiteContentType>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [query, setQuery] = useState('');

  const localizedItems = useMemo(
    () => guides.map((g) => resolveLocalizedContent(g, locale)),
    [guides, locale],
  );

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const item of localizedItems) {
      if (selectedType !== 'all' && item.contentType !== selectedType) continue;
      if (item.category) set.add(item.category);
    }
    return Array.from(set);
  }, [localizedItems, selectedType]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return localizedItems.filter((g) => {
      if (selectedType !== 'all' && g.contentType !== selectedType) return false;
      if (selectedCategory !== 'all' && g.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        g.title.toLowerCase().includes(q) ||
        (g.summary?.toLowerCase().includes(q) ?? false) ||
        (g.category?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [localizedItems, selectedType, selectedCategory, query]);

  return (
    <div className="max-w-5xl mx-auto px-6 sm:px-10 py-14 sm:py-20 space-y-8">
      <div className="space-y-3 border-b border-[#1a1d21]/12 pb-8">
        <p className="text-[11px] font-mono uppercase tracking-[0.2em] text-[#1a1d21]/55">
          {zh ? 'DISCOVER · 资讯广场' : 'DISCOVER · NOTICES, FEATURES & GUIDES'}
        </p>
        <h1 className="font-serif-editorial text-3xl sm:text-4xl text-[#1a1d21] font-normal">
          {zh ? '站内资讯、专题与知识讲解' : 'Updates, Features & Eastern Wisdom Guides'}
        </h1>
        <p className="text-sm text-[#1a1d21]/70 max-w-2xl leading-relaxed">
          {zh
            ? '汇集站内最新公告、专题推荐，以及真太阳时排盘、五行阴阳、铜钱起卦等知识讲解。'
            : 'Browse site announcements, featured highlights, and practical guides on True Solar Time, Five Elements, and I Ching.'}
        </p>
      </div>

      {/* Type Tabs (matching Ops CMS) + Search */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-1 border border-[#1a1d21]/15 bg-white p-1 text-xs">
            {(['all', 'notice', 'guide', 'promo'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setSelectedType(t);
                  setSelectedCategory('all');
                }}
                className={`px-3 py-1.5 cursor-pointer transition-colors ${
                  selectedType === t
                    ? 'bg-[#1a1d21] text-white'
                    : 'text-[#1a1d21]/70 hover:text-[#1a1d21]'
                }`}
              >
                {t === 'all' ? (zh ? '全部类型' : 'All Types') : typeLabel(t, zh)}
              </button>
            ))}
          </div>

          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={zh ? '搜索标题或关键词...' : 'Search...'}
            className="w-full sm:w-64 border border-[#1a1d21]/20 bg-white px-3 py-2 text-xs focus:outline-none focus:border-[#1a1d21]"
          />
        </div>

        {/* Optional Category Filter Pills */}
        {categories.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              className={`px-2.5 py-1 border cursor-pointer transition-colors ${
                selectedCategory === 'all'
                  ? 'border-[#1a1d21] bg-[#1a1d21]/8 text-[#1a1d21]'
                  : 'border-[#1a1d21]/15 bg-white text-[#1a1d21]/65 hover:border-[#1a1d21]/40'
              }`}
            >
              {zh ? '全部分类' : 'All Categories'}
            </button>
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-2.5 py-1 border cursor-pointer transition-colors ${
                  selectedCategory === cat
                    ? 'border-[#1a1d21] bg-[#1a1d21]/8 text-[#1a1d21]'
                    : 'border-[#1a1d21]/15 bg-white text-[#1a1d21]/65 hover:border-[#1a1d21]/40'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="border border-[#1a1d21]/12 bg-white p-12 text-center space-y-2">
          <p className="text-sm text-[#1a1d21]/65">
            {guides.length === 0
              ? zh
                ? '站内资讯正在整理上线中，敬请期待。'
                : 'Content is being prepared and will be published soon.'
              : zh
                ? '没有找到匹配的内容。'
                : 'No matching items found.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {filtered.map((item) => {
            const targetHref =
              item.body || !item.ctaUrl ? `/guides/${item.slug}` : item.ctaUrl;
            const isExternal = /^https?:\/\//i.test(targetHref);
            const cardInner = (
              <>
                {item.coverImageUrl && (
                  <div className="aspect-[16/9] w-full overflow-hidden bg-[#1a1d21]/5 border-b border-[#1a1d21]/10">
                    <img
                      src={item.coverImageUrl}
                      alt={item.title}
                      loading="lazy"
                      className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                    />
                  </div>
                )}

                <div className="p-6 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono uppercase tracking-[0.14em] text-[#1a1d21]/55">
                      <span className="px-1.5 py-0.5 bg-[#1a1d21]/8 text-[#1a1d21]">
                        {typeLabel(item.contentType, zh)}
                      </span>
                      {item.category && <span>{item.category}</span>}
                      {item.videoUrl && (
                        <span className="px-1.5 py-0.5 bg-[#1a1d21]/8 text-[#1a1d21]">
                          {zh ? '含视频' : 'VIDEO'}
                        </span>
                      )}
                      {item.isFallbackLocale && (
                        <span className="px-1.5 py-0.5 bg-amber-900/10 text-amber-800">
                          {item.resolvedLocale === 'zh' ? '中文' : 'EN'}
                        </span>
                      )}
                    </div>

                    <h2 className="font-serif-editorial text-xl text-[#1a1d21] group-hover:underline underline-offset-4">
                      {item.title}
                    </h2>

                    {item.summary && (
                      <p className="text-xs sm:text-sm text-[#1a1d21]/70 leading-relaxed line-clamp-3">
                        {item.summary}
                      </p>
                    )}
                  </div>

                  <div className="text-[11px] font-mono uppercase tracking-[0.12em] text-[#a43d27]">
                    {zh ? '查看详情 →' : 'Read More →'}
                  </div>
                </div>
              </>
            );

            return isExternal ? (
              <a
                key={item.id}
                href={targetHref}
                target="_blank"
                rel="noopener noreferrer"
                className="group border border-[#1a1d21]/12 bg-white hover:border-[#1a1d21]/40 transition-colors flex flex-col overflow-hidden"
              >
                {cardInner}
              </a>
            ) : (
              <Link
                key={item.id}
                href={targetHref}
                className="group border border-[#1a1d21]/12 bg-white hover:border-[#1a1d21]/40 transition-colors flex flex-col overflow-hidden"
              >
                {cardInner}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
