'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useLocale } from '@/components/LocaleProvider';
import { resolveLocalizedContent, type SiteContentRecord } from '@/lib/content-i18n';

export function GuidesCatalogClient({ guides }: { guides: SiteContentRecord[] }) {
  const { locale } = useLocale();
  const zh = locale === 'zh';
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [query, setQuery] = useState('');

  const localizedGuides = useMemo(
    () => guides.map((g) => resolveLocalizedContent(g, locale)),
    [guides, locale],
  );

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const g of localizedGuides) {
      if (g.category) set.add(g.category);
    }
    return Array.from(set);
  }, [localizedGuides]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return localizedGuides.filter((g) => {
      if (selectedCategory !== 'all' && g.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        g.title.toLowerCase().includes(q) ||
        (g.summary?.toLowerCase().includes(q) ?? false) ||
        (g.category?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [localizedGuides, selectedCategory, query]);

  return (
    <div className="max-w-5xl mx-auto px-6 sm:px-10 py-14 sm:py-20 space-y-10">
      <div className="space-y-3 border-b border-[#1a1d21]/12 pb-8">
        <p className="text-[11px] font-mono uppercase tracking-[0.2em] text-[#1a1d21]/55">
          {zh ? 'KNOWLEDGE & GUIDES · 知识讲堂' : 'KNOWLEDGE & GUIDES'}
        </p>
        <h1 className="font-serif-editorial text-3xl sm:text-4xl text-[#1a1d21] font-normal">
          {zh ? '东方智慧与易理讲解' : 'Eastern Wisdom & Practice Guides'}
        </h1>
        <p className="text-sm text-[#1a1d21]/70 max-w-2xl leading-relaxed">
          {zh
            ? '收录真太阳时排盘原理、五行阴阳平衡、铜钱起卦仪轨与站内功能讲解，支持图文与视频导览。'
            : 'Explore True Solar Time astronomy, Five Elements dynamics, I Ching casting rituals, and product walkthroughs.'}
        </p>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={`px-3 py-1.5 border cursor-pointer transition-colors ${
              selectedCategory === 'all'
                ? 'border-[#1a1d21] bg-[#1a1d21] text-white'
                : 'border-[#1a1d21]/15 bg-white text-[#1a1d21]/75 hover:border-[#1a1d21]/40'
            }`}
          >
            {zh ? '全部' : 'All'}
          </button>
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`px-3 py-1.5 border cursor-pointer transition-colors ${
                selectedCategory === cat
                  ? 'border-[#1a1d21] bg-[#1a1d21] text-white'
                  : 'border-[#1a1d21]/15 bg-white text-[#1a1d21]/75 hover:border-[#1a1d21]/40'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={zh ? '搜索标题或关键词...' : 'Search guides...'}
          className="w-full sm:w-64 border border-[#1a1d21]/20 bg-white px-3 py-1.5 text-xs focus:outline-none focus:border-[#1a1d21]"
        />
      </div>

      {filtered.length === 0 ? (
        <div className="border border-[#1a1d21]/12 bg-white p-12 text-center space-y-2">
          <p className="text-sm text-[#1a1d21]/65">
            {guides.length === 0
              ? zh
                ? '知识讲堂内容正在整理上线中，敬请期待。'
                : 'Knowledge guides are being prepared and will be published soon.'
              : zh
                ? '没有找到匹配的讲解内容。'
                : 'No matching guides found.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {filtered.map((item) => (
            <Link
              key={item.id}
              href={`/guides/${item.slug}`}
              className="group border border-[#1a1d21]/12 bg-white hover:border-[#1a1d21]/40 transition-colors flex flex-col overflow-hidden"
            >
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
                  {zh ? '阅读讲解 →' : 'Read Guide →'}
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
