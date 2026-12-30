import type { Metadata } from 'next';
import Link from 'next/link';
import { BrandLogo } from '@/components/BrandLogo';
import { HeaderNav } from '@/components/HeaderNav';
import { InkWashBackdrop } from '@/components/InkWashBackdrop';
import { LocaleProvider } from '@/components/LocaleProvider';
import { SiteNoticeBanner } from '@/components/SiteNoticeBanner';
import { resolveActorFromNextCookies } from '@/lib/access/actor';
import { listActiveSiteContents } from '@/lib/content-store';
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
  const [locale, actor, notices] = await Promise.all([
    getServerLocale(),
    resolveActorFromNextCookies(),
    listActiveSiteContents({ contentType: 'notice', limit: 10 }).catch(() => []),
  ]);
  const dict = getDictionary(locale);
  const isLoggedIn = Boolean(actor.userId);

  return (
    <html lang={locale === 'zh' ? 'zh-CN' : 'en'}>
      <body className="min-h-screen flex flex-col bg-[#fcfcfd] text-[#1a1d21] antialiased">
        <InkWashBackdrop fixed />
        <LocaleProvider initialLocale={locale}>
          <SiteNoticeBanner notices={notices} />
          <header className="sticky top-0 z-30 bg-[#fcfcfd]/90 backdrop-blur-xs text-[#1a1d21] border-b border-[#1a1d21]/10 print:hidden">
            <div className="max-w-5xl mx-auto px-6 sm:px-10 h-16 flex items-center justify-between gap-4">
              <Link href="/" className="flex items-center gap-2.5 hover:opacity-75 transition-opacity">
                <BrandLogo size={30} />
                <span className="font-serif-editorial text-lg sm:text-xl font-normal tracking-tight text-[#1a1d21]">
                  {dict.nav.brand}
                </span>
              </Link>
              <HeaderNav initialIsLoggedIn={isLoggedIn} />
            </div>
          </header>

          <main className="flex-1 relative z-10 bg-editorial-grid-soft">{children}</main>

          <footer className="relative z-20 border-t border-white/10 surface-ink-dark text-white/60 text-xs print:hidden">
            <div className="max-w-5xl mx-auto px-6 sm:px-10 py-10 space-y-4">
              <div className="flex flex-col sm:flex-row justify-between gap-4 items-start sm:items-center">
                <p className="text-white/70">{dict.footer.tagline}</p>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 shrink-0 text-[11px] font-mono uppercase tracking-[0.12em]">
                  <Link href="/terms" className="hover:text-white underline underline-offset-4">
                    {dict.footer.termsLink}
                  </Link>
                  <Link href="/privacy" className="hover:text-white underline underline-offset-4">
                    {dict.footer.privacyPolicyLink}
                  </Link>
                  <Link href="/refund" className="hover:text-white underline underline-offset-4">
                    {dict.footer.refundLink}
                  </Link>
                  <Link href="/privacy/delete" className="hover:text-white underline underline-offset-4">
                    {dict.footer.privacyLink}
                  </Link>
                  <Link href="/recover" className="hover:text-white underline underline-offset-4">
                    {dict.footer.recoverLink}
                  </Link>
                  {process.env.NODE_ENV !== 'production' && (
                    <>
                      <Link href="/dev/sandbox" className="hover:text-white underline underline-offset-4 text-white/80">
                        {locale === 'zh' ? '本地模拟台' : 'Dev Sandbox'}
                      </Link>
                      <Link href="/dev/storybook" className="hover:text-white underline underline-offset-4 text-white/80">
                        Storybook
                      </Link>
                    </>
                  )}
                </div>
              </div>
              <div className="flex flex-col sm:flex-row justify-between gap-3 text-[11px] text-white/45 border-t border-white/10 pt-4">
                <p className="leading-relaxed">{dict.footer.disclaimer}</p>
                <a href="mailto:support@ichingnames.com" className="shrink-0 hover:text-white underline underline-offset-4">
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
