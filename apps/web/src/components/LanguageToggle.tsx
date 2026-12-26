'use client';

import React from 'react';
import { useLocale } from './LocaleProvider';

export function LanguageToggle() {
  const { locale, setLocale } = useLocale();

  return (
    <div
      className="inline-flex items-center border border-[#1a1d21]/18 bg-white/85 text-[11px] font-mono uppercase tracking-[0.1em]"
      role="group"
      aria-label="Language toggle"
    >
      <button
        type="button"
        onClick={() => setLocale('en')}
        aria-pressed={locale === 'en'}
        className={`px-2.5 py-1 transition-colors cursor-pointer ${
          locale === 'en'
            ? 'bg-[#1e2126] text-white'
            : 'text-[#1a1d21]/65 hover:text-[#1a1d21]'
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
            ? 'bg-[#1e2126] text-white'
            : 'text-[#1a1d21]/65 hover:text-[#1a1d21]'
        }`}
      >
        中文
      </button>
    </div>
  );
}
