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
  const [hoveredHalf, setHoveredHalf] = useState<'yin' | 'yang' | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setIsLoggedIn(initialIsLoggedIn);
  }, [initialIsLoggedIn]);

  useEffect(() => {
    setMenuOpen(false);
    setHoveredHalf(null);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) {
      setHoveredHalf(null);
    }
  }, [menuOpen]);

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
      <Link
        href="/guides"
        className={`hover:text-black transition-colors ${
          pathname.startsWith('/guides') ? 'text-black underline underline-offset-4' : ''
        }`}
      >
        {dict.nav.guides}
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
                <TaijiEmblem
                  mode="breathing"
                  spinCore={false}
                  hoveredHalf={hoveredHalf}
                  size={212}
                  surface="light"
                />
              </div>

              {/* Interactive left (Yin / Account) & right (Yang / Profiles) Taiji halves */}
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div
                  className="w-[116px] h-[116px] rounded-full overflow-hidden flex pointer-events-auto"
                  onMouseLeave={() => setHoveredHalf(null)}
                >
                  <Link
                    href="/account"
                    aria-current={pathname === '/account' ? 'page' : undefined}
                    onMouseEnter={() => setHoveredHalf('yin')}
                    onFocus={() => setHoveredHalf('yin')}
                    onBlur={() => setHoveredHalf(null)}
                    onClick={() => setMenuOpen(false)}
                    className={`group w-1/2 h-full flex items-center justify-center pb-5 pr-1 text-[10px] font-sans font-semibold normal-case tracking-[0.01em] whitespace-nowrap text-white focus-visible:outline-none ${
                      pathname === '/account' ? 'underline underline-offset-4' : ''
                    }`}
                  >
                    <span className="transition-transform duration-150 group-hover:scale-105 group-focus-visible:underline group-focus-visible:underline-offset-4">
                      {dict.nav.accountLink}
                    </span>
                  </Link>
                  <Link
                    href="/profiles"
                    aria-current={pathname === '/profiles' ? 'page' : undefined}
                    onMouseEnter={() => setHoveredHalf('yang')}
                    onFocus={() => setHoveredHalf('yang')}
                    onBlur={() => setHoveredHalf(null)}
                    onClick={() => setMenuOpen(false)}
                    className={`group w-1/2 h-full flex items-center justify-center pt-5 pl-1 text-[10px] font-sans font-semibold normal-case tracking-[0.01em] whitespace-nowrap text-[#111111] focus-visible:outline-none ${
                      pathname === '/profiles' ? 'underline underline-offset-4' : ''
                    }`}
                  >
                    <span className="transition-transform duration-150 group-hover:scale-105 group-focus-visible:underline group-focus-visible:underline-offset-4">
                      {dict.nav.profilesLink}
                    </span>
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
