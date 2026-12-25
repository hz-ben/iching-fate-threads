'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { LanguageToggle } from '@/components/LanguageToggle';
import { useLocale } from '@/components/LocaleProvider';
import { TaijiEmblem } from '@/components/TaijiEmblem';

export const AUTH_CHANGED_EVENT = 'iching:auth-changed';

export function emitAuthChanged(authenticated: boolean) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AUTH_CHANGED_EVENT, { detail: { authenticated } }));
  }
}

export function HeaderNav({ initialIsLoggedIn }: { initialIsLoggedIn: boolean }) {
  const { dict, locale } = useLocale();
  const pathname = usePathname();
  const [isLoggedIn, setIsLoggedIn] = useState(initialIsLoggedIn);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setIsLoggedIn(initialIsLoggedIn);
  }, [initialIsLoggedIn]);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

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

  useEffect(() => {
    if (!menuOpen) return;

    function handlePointerDown(event: PointerEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const isAccountSectionActive =
    pathname === '/account' || pathname === '/profiles' || pathname === '/setting';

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

      <div
        className="relative"
        ref={menuRef}
        onBlur={(event) => {
          if (menuOpen && !menuRef.current?.contains(event.relatedTarget as Node | null)) {
            setMenuOpen(false);
          }
        }}
      >
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setMenuOpen((prev) => !prev)}
          aria-expanded={menuOpen}
          aria-controls="account-taiji-submenu"
          className={`inline-flex items-center gap-1 hover:text-black transition-colors cursor-pointer ${
            menuOpen || isAccountSectionActive ? 'text-black underline underline-offset-4' : ''
          }`}
        >
          <span>{dict.nav.account}</span>
          <span
            aria-hidden="true"
            className={`text-[9px] transition-transform duration-200 ${menuOpen ? 'rotate-180' : ''}`}
          >
            ▾
          </span>
        </button>

        {menuOpen && (
          <div
            id="account-taiji-submenu"
            aria-label={locale === 'zh' ? '账号与档案子菜单' : 'Account and Profiles Submenu'}
            className="absolute right-0 sm:right-auto sm:left-1/2 sm:-translate-x-1/2 top-[calc(100%+12px)] z-50"
          >
            <div className="animate-taiji-drop relative w-[224px] h-[224px] rounded-full bg-white border border-black/15 shadow-[0_18px_48px_rgba(0,0,0,0.18)] p-1.5 flex items-center justify-center">
              <div className="pointer-events-none">
                <TaijiEmblem mode="breathing" spinCore={false} size={212} surface="light" />
              </div>

              {/* Interactive left (Yin / Account) & right (Yang / Profiles) Taiji halves */}
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div className="w-[116px] h-[116px] rounded-full overflow-hidden flex pointer-events-auto">
                  <Link
                    href="/account"
                    aria-current={pathname === '/account' ? 'page' : undefined}
                    onClick={() => setMenuOpen(false)}
                    className={`w-1/2 h-full flex items-center justify-center pb-5 pr-1 text-[10px] font-sans font-semibold normal-case tracking-[0.01em] whitespace-nowrap text-white transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white ${
                      pathname === '/account' ? 'underline underline-offset-4' : ''
                    }`}
                  >
                    {dict.nav.accountLink}
                  </Link>
                  <Link
                    href="/profiles"
                    aria-current={pathname === '/profiles' ? 'page' : undefined}
                    onClick={() => setMenuOpen(false)}
                    className={`w-1/2 h-full flex items-center justify-center pt-5 pl-1 text-[10px] font-sans font-semibold normal-case tracking-[0.01em] whitespace-nowrap text-[#111111] transition-colors hover:bg-black/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-black ${
                      pathname === '/profiles' ? 'underline underline-offset-4' : ''
                    }`}
                  >
                    {dict.nav.profilesLink}
                  </Link>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      <LanguageToggle />
    </nav>
  );
}
