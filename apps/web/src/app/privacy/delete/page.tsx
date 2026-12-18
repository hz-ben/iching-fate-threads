'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useLocale } from '@/components/LocaleProvider';

function PrivacyDeleteInner() {
  const { locale, dict } = useLocale();
  const sp = useSearchParams();
  const confirmToken = sp.get('confirm_token');
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!confirmToken) return;
    (async () => {
      setLoading(true);
      try {
        const res = await fetch('/api/privacy/delete/confirm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: confirmToken }),
        });
        const data = await res.json();
        if (res.ok) {
          setMsg(
            locale === 'zh'
              ? `删除已完成：已永久清除 ${data.deletedOrders} 条关联记录并撤销全部报告访问凭证。`
              : `Deletion complete. ${data.deletedOrders} record(s) permanently purged and all report tokens revoked.`,
          );
        } else {
          setMsg(data.error ?? dict.privacy.errFailed);
        }
      } finally {
        setLoading(false);
      }
    })();
  }, [confirmToken, locale, dict.privacy.errFailed]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setMsg(null);
    try {
      const res = await fetch('/api/privacy/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, locale }),
      });
      const data = await res.json();
      setMsg(data.message ?? data.error ?? dict.privacy.successTitle);
    } catch {
      setMsg(dict.privacy.errFailed);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-lg mx-auto px-5 py-12">
      <div className="bg-[#fffefa] border border-[#d6ded7] rounded-xl p-6 sm:p-8 space-y-5 shadow-sm">
        <div className="text-xs uppercase tracking-wider font-semibold text-[#a43d27]">{dict.privacy.badge}</div>
        <h1 className="text-2xl font-bold text-[#103d36]">{dict.privacy.title}</h1>
        <p className="text-sm text-[#4e665f]">{dict.privacy.subtitle}</p>

        <div className="rounded-lg bg-[#f4f0e5] p-4 space-y-2">
          <div className="text-xs font-semibold text-[#103d36]">{dict.privacy.lifecycleTitle}</div>
          <ul className="list-disc pl-4 space-y-1 text-xs text-[#49675d]">
            {dict.privacy.lifecycleItems.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>

        {!confirmToken && (
          <form onSubmit={onSubmit} className="space-y-4">
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={dict.privacy.emailPlaceholder}
              className="w-full rounded-lg border border-[#b9c9be] bg-white px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#156357]"
            />
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-[#a43d27] text-white px-5 py-2.5 text-sm font-semibold hover:bg-[#8c321f] cursor-pointer"
            >
              {loading ? dict.privacy.submitLoading : dict.privacy.submitIdle}
            </button>
          </form>
        )}

        {msg && <div className="rounded-lg bg-[#f5e9d8] p-4 text-xs text-[#4e3422]">{msg}</div>}
      </div>
    </div>
  );
}

export default function PrivacyDeletePage() {
  return (
    <Suspense fallback={<div className="max-w-lg mx-auto px-5 py-12 text-sm text-[#536962]">Loading...</div>}>
      <PrivacyDeleteInner />
    </Suspense>
  );
}
