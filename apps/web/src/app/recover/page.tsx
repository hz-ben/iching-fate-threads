'use client';

import { useState } from 'react';
import { useLocale } from '@/components/LocaleProvider';

export default function RecoverPage() {
  const { locale, dict } = useLocale();
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setMsg(null);
    try {
      const res = await fetch('/api/recover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, locale }),
      });
      const data = await res.json();
      setMsg(data.message ?? data.error ?? dict.recover.sentTitle);
    } catch {
      setMsg(dict.recover.errFailed);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-[70vh] flex items-center justify-center px-6 py-16">
      <form
        onSubmit={onSubmit}
        className="w-full max-w-lg bg-white/85 backdrop-blur-[2px] border border-[#1a1d21]/12 p-8 sm:p-10 space-y-6 shadow-[0_8px_28px_rgba(22,26,32,0.04)]"
      >
        <div className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#555d66]">
          {dict.recover.badge}
        </div>
        <h1 className="font-serif-editorial text-3xl font-normal text-[#1a1d21]">{dict.recover.title}</h1>
        <p className="text-sm text-[#4f565f] leading-relaxed">{dict.recover.subtitle}</p>
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={dict.recover.emailPlaceholder}
          className="w-full bg-transparent border-b border-black/30 focus:border-black py-2.5 text-base focus:outline-none"
        />
        <button
          type="submit"
          disabled={loading}
          className="w-full surface-ink-button text-white px-6 py-3.5 text-xs font-mono uppercase tracking-[0.16em] font-semibold disabled:opacity-60 cursor-pointer"
        >
          {loading ? dict.recover.submitLoading : dict.recover.submitIdle}
        </button>
        {msg && (
          <div className="border-l-2 border-black bg-[#f7f7f5] px-4 py-3 text-xs text-black/80">
            {msg}
          </div>
        )}
      </form>
    </div>
  );
}
