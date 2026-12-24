'use client';

import React from 'react';
import { useLocale } from './LocaleProvider';

export function LanguageToggle() {
  const { locale, setLocale } = useLocale();

  return (
    <div
      className="inline-flex items-center border border-black/20 bg-white text-[11px] font-mono uppercase tracking-[0.1em]"
      role="group"
      aria-label="Language toggle"
    >
      <button
        type="button"
        onClick={() => setLocale('en')}
        aria-pressed={locale === 'en'}
        className={`px-2.5 py-1 transition-colors cursor-pointer ${
          locale === 'en'
            ? 'bg-black text-white'
            : 'text-black/65 hover:text-black'
        }`}
      >
        EN
      </button>
      <button
        type="button"
        onClick={() => setLocale('zh')}
        aria-pressed={locale === 'zh'}
        className={`px-2.5 py-1 transition-colors cursor-pointer ${
          locale === 'zh'
            ? 'bg-black text-white'
            : 'text-black/65 hover:text-black'
        }`}
      >
        中文
      </button>
    </div>
  );
}
