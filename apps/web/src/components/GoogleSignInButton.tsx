'use client';

export function GoogleSignInButton({
  returnTo = '/account',
  locale = 'en',
  claimChartId,
  label,
  className = '',
}: {
  returnTo?: string;
  locale?: 'en' | 'zh';
  claimChartId?: string;
  label?: string;
  className?: string;
}) {
  const params = new URLSearchParams();
  params.set('returnTo', returnTo);
  params.set('lang', locale);
  if (claimChartId) {
    params.set('claimChartId', claimChartId);
  }
  const href = `/api/auth/google/start?${params.toString()}`;
  const text =
    label ?? (locale === 'zh' ? '使用 Google 账号登录' : 'Continue with Google');

  return (
    <a
      href={href}
      className={`inline-flex w-full items-center justify-center gap-2.5 rounded-lg border border-[#1a1d21]/20 bg-white px-4 py-2.5 text-sm font-semibold text-[#0e0f12] transition-colors hover:bg-[#f7f7f5] ${className}`}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        aria-hidden="true"
        className="shrink-0"
      >
        <path
          fill="#4285F4"
          d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3h3.86c2.26-2.08 3.56-5.15 3.56-8.87Z"
        />
        <path
          fill="#34A853"
          d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.86-3c-1.07.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09A12 12 0 0 0 12 24Z"
        />
        <path
          fill="#FBBC05"
          d="M5.27 14.29a7.2 7.2 0 0 1 0-4.58V6.62H1.29a12 12 0 0 0 0 10.76l3.98-3.09Z"
        />
        <path
          fill="#EA4335"
          d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.62l3.98 3.09C6.22 6.86 8.87 4.75 12 4.75Z"
        />
      </svg>
      <span>{text}</span>
    </a>
  );
}
