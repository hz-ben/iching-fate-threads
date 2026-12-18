'use client';

import React from 'react';
import { useLocale } from './LocaleProvider';

export function LanguageToggle() {
  const { locale, setLocale } = useLocale();

  return (
    <div
      className="inline-flex items-center rounded-full border border-[#213933]/20 bg-white/80 p-0.5 text-xs font-medium shadow-xs"
      role="group"
      aria-label="Language toggle"
    >
      <button
        type="button"
        onClick={() => setLocale('en')}
        aria-pressed={locale === 'en'}
        className={`rounded-full px-2.5 py-1 transition-colors ${
          locale === 'en'
            ? 'bg-[#213933] text-[#f6f4ee]'
            : 'text-[#213933]/75 hover:text-[#213933]'
        }`}
      >
        EN
      </button>
      <button
        type="button"
        onClick={() => setLocale('zh')}
        aria-pressed={locale === 'zh'}
        className={`rounded-full px-2.5 py-1 transition-colors ${
          locale === 'zh'
            ? 'bg-[#213933] text-[#f6f4ee]'
            : 'text-[#213933]/75 hover:text-[#213933]'
        }`}
      >
        中文
      </button>
    </div>
  );
}
