import type { Metadata } from 'next';
import Link from 'next/link';
import { LanguageToggle } from '@/components/LanguageToggle';
import { LocaleProvider } from '@/components/LocaleProvider';
import { resolveActorFromNextCookies } from '@/lib/access/actor';
import { getDictionary } from '@/lib/dict';
import { getServerLocale } from '@/lib/i18n';
import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getServerLocale();
  const dict = getDictionary(locale);
  return {
    title: dict.metaTitle,
    description: dict.metaDescription,
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [locale, actor] = await Promise.all([getServerLocale(), resolveActorFromNextCookies()]);
  const dict = getDictionary(locale);
  const isLoggedIn = Boolean(actor.userId);

  return (
    <html lang={locale === 'zh' ? 'zh-CN' : 'en'}>
      <body className="min-h-screen flex flex-col bg-[#f6f4ee] text-[#213933] antialiased">
        <LocaleProvider initialLocale={locale}>
          <header className="bg-[#103d36] text-[#fffaf0] border-b border-[#1c5249] print:hidden">
            <div className="max-w-5xl mx-auto px-5 py-4 flex items-center justify-between gap-4 flex-wrap">
              <Link href="/" className="flex items-center gap-3 hover:opacity-90">
                <span className="text-2xl text-[#dcc18e]" aria-hidden="true">䷊</span>
                <div>
                  <div className="text-xs uppercase tracking-[0.18em] text-[#e7cb9c] font-semibold">
                    {dict.nav.brand}
                  </div>
                  <div className="font-serif-editorial text-lg font-semibold leading-tight">
                    {locale === 'zh' ? '真太阳时五行历法 & 易经智慧' : 'True-Solar Five Elements & I Ching'}
                  </div>
                </div>
              </Link>
              <nav className="flex items-center gap-4 sm:gap-5 text-xs sm:text-sm text-[#e0ede6]">
                <Link href="/" className="hover:text-[#e7cb9c]">{dict.nav.bazi}</Link>
                <Link href="/iching" className="hover:text-[#e7cb9c]">{dict.nav.iching}</Link>
                {!isLoggedIn && (
                  <Link href="/recover" className="hover:text-[#e7cb9c]">{dict.nav.recover}</Link>
                )}
                <Link href="/setting" className="hover:text-[#e7cb9c]">{dict.nav.account}</Link>
                <Link href="/privacy" className="hidden sm:inline hover:text-[#e7cb9c]">{dict.nav.privacy}</Link>
                <LanguageToggle />
              </nav>
            </div>
          </header>

          <main className="flex-1">{children}</main>

          <footer className="border-t border-[#d6ddd6] bg-[#efece3] text-[#536962] text-xs mt-16 print:hidden">
            <div className="max-w-5xl mx-auto px-5 py-6 space-y-3">
              <div className="flex flex-col sm:flex-row justify-between gap-3 items-start sm:items-center">
                <p>{dict.footer.tagline}</p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 shrink-0">
                  <Link href="/terms" className="hover:text-[#103d36] underline underline-offset-2">
                    {dict.footer.termsLink}
                  </Link>
                  <Link href="/privacy" className="hover:text-[#103d36] underline underline-offset-2">
                    {dict.footer.privacyPolicyLink}
                  </Link>
                  <Link href="/refund" className="hover:text-[#103d36] underline underline-offset-2">
                    {dict.footer.refundLink}
                  </Link>
                  <Link href="/privacy/delete" className="hover:text-[#103d36] underline underline-offset-2">
                    {dict.footer.privacyLink}
                  </Link>
                  <Link href="/recover" className="hover:text-[#103d36] underline underline-offset-2">
                    {dict.footer.recoverLink}
                  </Link>
                  {process.env.NODE_ENV !== 'production' && (
                    <Link href="/dev/sandbox" className="hover:text-[#103d36] underline underline-offset-2 font-medium text-[#156357]">
                      {locale === 'zh' ? '本地模拟台' : 'Dev Sandbox'}
                    </Link>
                  )}
                </div>
              </div>
              <div className="flex flex-col sm:flex-row justify-between gap-2 text-[11px] text-[#667c75] border-t border-[#dde2dc] pt-3">
                <p>{dict.footer.disclaimer}</p>
                <a href="mailto:support@ichingnames.com" className="shrink-0 hover:text-[#103d36] underline underline-offset-2">
                  support@ichingnames.com
                </a>
              </div>
            </div>
          </footer>
        </LocaleProvider>
      </body>
    </html>
  );
}
