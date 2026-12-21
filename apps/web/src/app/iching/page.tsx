'use client';

import type { IChingCastResult } from '@iching/core';
import { RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useLocale } from '@/components/LocaleProvider';
import type { IChingInterpretation } from '@/lib/iching-store';

interface ClientSession {
  id: string;
  status: string;
  revealedCount: number;
  revealedLines: number[];
  questionText: string | null;
  castSnapshot: IChingCastResult | null;
  interpretation: IChingInterpretation | null;
}

const LINE_LABEL_EN: Record<number, { name: string; bar: string; changing: boolean }> = {
  6: { name: 'Old Yin (6 · Changing — × —)', bar: '—  —  ×', changing: true },
  7: { name: 'Young Yang (7 · Solid ———)', bar: '——————', changing: false },
  8: { name: 'Young Yin (8 · Broken — —)', bar: '——  ——', changing: false },
  9: { name: 'Old Yang (9 · Changing — ○ —)', bar: '——— ○ ———', changing: true },
};

const LINE_LABEL_ZH: Record<number, { name: string; bar: string; changing: boolean }> = {
  6: { name: '老阴 (6 · 动爻 — × —)', bar: '—  —  ×', changing: true },
  7: { name: '少阳 (7 · 静爻 ———)', bar: '——————', changing: false },
  8: { name: '少阴 (8 · 静爻 — —)', bar: '——  ——', changing: false },
  9: { name: '老阳 (9 · 动爻 — ○ —)', bar: '——— ○ ———', changing: true },
};

function IChingReadingInner() {
  const router = useRouter();
  const sp = useSearchParams();
  const sessionId = sp.get('session') ?? '';
  const { locale, dict } = useLocale();

  const [question, setQuestion] = useState('');
  const [session, setSession] = useState<ClientSession | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lineLabels = locale === 'zh' ? LINE_LABEL_ZH : LINE_LABEL_EN;

  useEffect(() => {
    if (!sessionId) {
      setSession(null);
      return;
    }
    (async () => {
      const res = await fetch(`/api/iching/sessions/${encodeURIComponent(sessionId)}`, { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as { session: ClientSession };
        setSession(data.session);
      }
    })();
  }, [sessionId]);

  async function startSession(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const idemp = `ic_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const res = await fetch('/api/iching/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionText: question, idempotencyKey: idemp }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? dict.iching.errCreateFailed);
        return;
      }
      setSession(data.session);
      router.replace(`/iching?session=${encodeURIComponent(data.session.id)}`);
    } finally {
      setLoading(false);
    }
  }

  async function tossNextCoin() {
    if (!session || session.revealedCount >= 6) return;
    setError(null);
    setLoading(true);
    try {
      const nextLine = session.revealedCount + 1;
      const res = await fetch(`/api/iching/sessions/${encodeURIComponent(session.id)}/reveal`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lineNumber: nextLine }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? dict.iching.errRevealFailed);
        return;
      }
      setSession(data.session);
      if (data.session.revealedCount === 6 && !data.session.interpretation) {
        await runInterpretation(data.session.id);
      }
    } finally {
      setLoading(false);
    }
  }

  async function runInterpretation(sid: string) {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(`/api/iching/sessions/${encodeURIComponent(sid)}/interpret`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locale }),
      });
      const data = await res.json();
      if (data.session) setSession(data.session);
      if (!res.ok) setError(data.error ?? dict.iching.errInterpretFailed);
    } finally {
      setLoading(false);
    }
  }

  async function deleteSession() {
    if (!session) return;
    await fetch(`/api/iching/sessions/${encodeURIComponent(session.id)}`, { method: 'DELETE' });
    setSession(null);
    setQuestion('');
    router.replace('/iching');
  }

  return (
    <div className="max-w-3xl mx-auto px-5 py-10 space-y-8">
      <div className="space-y-2">
        <div className="text-xs uppercase tracking-[0.16em] font-semibold text-[#a43d27]">
          {dict.iching.badge}
        </div>
        <h1 className="text-3xl font-bold text-[#103d36]">{dict.iching.title}</h1>
        <p className="text-sm text-[#4e665f]">{dict.iching.subtitle}</p>
      </div>

      {!session && (
        <form onSubmit={startSession} className="bg-[#fffefa] border border-[#d6ded7] rounded-xl p-6 space-y-4 shadow-sm">
          <label className="block text-sm font-semibold text-[#174c41]">{dict.iching.questionLabel}</label>
          <textarea
            rows={3}
            minLength={10}
            maxLength={500}
            required
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={dict.iching.questionPlaceholder}
            className="w-full rounded-lg border border-[#b9c9be] bg-white px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#156357]"
          />
          <p className="text-xs text-[#536962]">{dict.iching.privacyTip}</p>
          {error && <p className="text-xs text-[#8e2f1b]">{error}</p>}
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg bg-[#103d36] text-[#fffaf0] px-5 py-2.5 text-sm font-semibold hover:bg-[#17554b] cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-[#e7cb9c]" />
            {loading ? dict.iching.startLoading : dict.iching.startIdle}
          </button>
        </form>
      )}

      {session && (
        <div className="space-y-6">
          <div className="bg-[#fffefa] border border-[#d6ded7] rounded-xl p-6 space-y-4">
            <div className="flex justify-between items-start gap-4">
              <div>
                <div className="text-xs uppercase tracking-wider font-semibold text-[#156357]">
                  {locale === 'zh' ? '您的问题（仅个人可见）' : 'Your Question (Private)'}
                </div>
                <p className="text-sm font-medium text-[#103d36] mt-1">{session.questionText}</p>
              </div>
              <button
                type="button"
                onClick={deleteSession}
                className="inline-flex items-center gap-1 text-xs text-[#8e2f1b] hover:underline shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> {locale === 'zh' ? '清除记录' : 'Delete Session'}
              </button>
            </div>

            {/* Bottom-up hexagram stack (Line 6 at top, Line 1 at bottom) */}
            <div className="bg-[#f4f0e5] rounded-lg p-4 space-y-2">
              {[6, 5, 4, 3, 2, 1].map((lineNum) => {
                const val = session.revealedLines[lineNum - 1];
                const meta = val ? lineLabels[val] : null;
                return (
                  <div
                    key={lineNum}
                    className={`flex items-center justify-between px-3 py-1.5 rounded text-xs font-mono ${
                      meta
                        ? meta.changing
                          ? 'bg-[#f5dfd6] text-[#8e2f1b] font-bold'
                          : 'bg-white text-[#103d36]'
                        : 'bg-white/40 text-[#869992]'
                    }`}
                  >
                    <span>
                      {dict.iching.linePrefix} {lineNum} {locale === 'zh' ? '爻' : ''}
                    </span>
                    <span>{meta ? meta.bar : locale === 'zh' ? '· · · 待投币 · · ·' : '· · · waiting · · ·'}</span>
                    <span>{meta ? meta.name : ''}</span>
                  </div>
                );
              })}
            </div>

            {session.revealedCount < 6 && (
              <button
                type="button"
                disabled={loading}
                onClick={tossNextCoin}
                className="w-full rounded-lg bg-[#103d36] text-[#fffaf0] px-5 py-3 text-sm font-semibold hover:bg-[#17554b] cursor-pointer"
              >
                {loading
                  ? dict.iching.tossBtnLoading
                  : `${dict.iching.tossBtnIdle} · ${dict.iching.progressPrefix} ${session.revealedCount + 1} ${dict.iching.progressSuffix}`}
              </button>
            )}
          </div>

          {error && (
            <div className="rounded-lg bg-[#fbeae6] border border-[#c96a56] p-4 flex items-center justify-between gap-3">
              <span className="text-xs text-[#8e2f1b]">{error}</span>
              {session.revealedCount === 6 && (
                <button
                  type="button"
                  onClick={() => runInterpretation(session.id)}
                  className="inline-flex items-center gap-1 rounded bg-[#a43d27] text-white px-3 py-1.5 text-xs font-semibold shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> {locale === 'zh' ? '保留原卦并重试解读' : 'Retry Same Cast'}
                </button>
              )}
            </div>
          )}

          {session.castSnapshot && (
            <div className="bg-[#fffefa] border border-[#d6ded7] rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap gap-4 items-center justify-between border-b border-[#e4ebe4] pb-4">
                <div>
                  <div className="text-xs uppercase tracking-wider text-[#156357] font-semibold">
                    {dict.iching.primaryHexLabel}
                  </div>
                  <div className="text-2xl font-bold text-[#103d36]">
                    {session.castSnapshot.primaryHexagram.pinyin} · {session.castSnapshot.primaryHexagram.name} (
                    {session.castSnapshot.primaryHexagram.keyword})
                  </div>
                </div>
                {session.castSnapshot.relatingHexagram ? (
                  <div>
                    <div className="text-xs uppercase tracking-wider text-[#a43d27] font-semibold">
                      {dict.iching.relatingHexLabel}
                    </div>
                    <div className="text-lg font-bold text-[#103d36]">
                      {session.castSnapshot.relatingHexagram.pinyin} · {session.castSnapshot.relatingHexagram.name}
                    </div>
                  </div>
                ) : (
                  <span className="rounded bg-[#e4ede5] px-2.5 py-1 text-xs font-semibold text-[#156357]">
                    {dict.iching.noChangeBadge}
                  </span>
                )}
              </div>

              {session.interpretation && (
                <div className="space-y-4 text-sm text-[#213933]">
                  <p className="font-semibold text-[#103d36]">{session.interpretation.summary}</p>
                  <p className="leading-relaxed">{session.interpretation.primaryMeaning}</p>
                  {session.interpretation.changingGuidance && (
                    <div className="rounded-lg bg-[#f5e9d8] border-l-4 border-[#b86035] p-3.5 text-xs text-[#4e3422]">
                      {session.interpretation.changingGuidance}
                    </div>
                  )}
                  <div className="pt-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#156357] mb-1.5">
                      {dict.iching.actionableStepsLabel}
                    </div>
                    <ul className="list-disc pl-5 space-y-1 text-xs text-[#2d4a42]">
                      {session.interpretation.realityChecks.map((rc) => (
                        <li key={rc}>{rc}</li>
                      ))}
                    </ul>
                  </div>
                  <p className="text-[11px] text-[#536962] italic">{session.interpretation.disclaimer}</p>
                </div>
              )}

              <div className="pt-2 border-t border-[#e4ebe4]">
                <button
                  type="button"
                  onClick={deleteSession}
                  className="text-xs text-[#156357] underline underline-offset-4 hover:text-[#103d36] cursor-pointer"
                >
                  {dict.iching.askAgainBtn}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function IChingPage() {
  return (
    <Suspense fallback={<div className="max-w-3xl mx-auto px-5 py-12 text-sm text-[#536962]">Loading...</div>}>
      <IChingReadingInner />
    </Suspense>
  );
}
