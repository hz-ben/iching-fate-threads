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
    <div className="max-w-lg mx-auto px-5 py-12">
      <form onSubmit={onSubmit} className="bg-[#fffefa] border border-[#d6ded7] rounded-xl p-6 sm:p-8 space-y-5 shadow-sm">
        <div className="text-xs uppercase tracking-wider font-semibold text-[#156357]">{dict.recover.badge}</div>
        <h1 className="text-2xl font-bold text-[#103d36]">{dict.recover.title}</h1>
        <p className="text-sm text-[#4e665f]">{dict.recover.subtitle}</p>
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={dict.recover.emailPlaceholder}
          className="w-full rounded-lg border border-[#b9c9be] bg-white px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#156357]"
        />
        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-lg bg-[#103d36] text-[#fffaf0] px-5 py-2.5 text-sm font-semibold hover:bg-[#17554b] cursor-pointer"
        >
          {loading ? dict.recover.submitLoading : dict.recover.submitIdle}
        </button>
        {msg && <div className="rounded-lg bg-[#e4ede5] p-3 text-xs text-[#103d36]">{msg}</div>}
      </form>
    </div>
  );
}
