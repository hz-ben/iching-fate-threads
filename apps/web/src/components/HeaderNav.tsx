'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { LanguageToggle } from '@/components/LanguageToggle';
import { useLocale } from '@/components/LocaleProvider';

export const AUTH_CHANGED_EVENT = 'iching:auth-changed';

export function emitAuthChanged(authenticated: boolean) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AUTH_CHANGED_EVENT, { detail: { authenticated } }));
  }
}

export function HeaderNav({ initialIsLoggedIn }: { initialIsLoggedIn: boolean }) {
  const { dict } = useLocale();
  const [isLoggedIn, setIsLoggedIn] = useState(initialIsLoggedIn);

  useEffect(() => {
    setIsLoggedIn(initialIsLoggedIn);
  }, [initialIsLoggedIn]);

  useEffect(() => {
    function handleAuthChanged(event: Event) {
      const custom = event as CustomEvent<{ authenticated?: boolean }>;
      if (typeof custom.detail?.authenticated === 'boolean') {
        setIsLoggedIn(custom.detail.authenticated);
      }
    }
    window.addEventListener(AUTH_CHANGED_EVENT, handleAuthChanged);
    return () => window.removeEventListener(AUTH_CHANGED_EVENT, handleAuthChanged);
  }, []);

  return (
    <nav className="flex items-center gap-4 sm:gap-6 text-[11px] font-mono uppercase tracking-[0.14em] text-black/70">
      <Link href="/" className="hover:text-black transition-colors">
        {dict.nav.bazi}
      </Link>
      <Link href="/iching" className="hover:text-black transition-colors">
        {dict.nav.iching}
      </Link>
      {!isLoggedIn && (
        <Link href="/recover" className="hover:text-black transition-colors">
          {dict.nav.recover}
        </Link>
      )}
      <Link href="/setting" className="hover:text-black transition-colors">
        {dict.nav.account}
      </Link>
      <LanguageToggle />
    </nav>
  );
}
