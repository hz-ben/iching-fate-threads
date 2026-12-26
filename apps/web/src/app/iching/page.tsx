'use client';

import type { IChingCastResult } from '@iching/core';
import { ArrowRight, RefreshCw, RotateCw, Trash2 } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useLocale } from '@/components/LocaleProvider';
import { TaijiEmblem } from '@/components/TaijiEmblem';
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

const LINE_LABEL_EN: Record<number, { name: string; yang: boolean; changing: boolean }> = {
  6: { name: 'OLD YIN · 6 (CHANGING)', yang: false, changing: true },
  7: { name: 'YOUNG YANG · 7', yang: true, changing: false },
  8: { name: 'YOUNG YIN · 8', yang: false, changing: false },
  9: { name: 'OLD YANG · 9 (CHANGING)', yang: true, changing: true },
};

const LINE_LABEL_ZH: Record<number, { name: string; yang: boolean; changing: boolean }> = {
  6: { name: '老阴 (6 · 动爻)', yang: false, changing: true },
  7: { name: '少阳 (7 · 静爻)', yang: true, changing: false },
  8: { name: '少阴 (8 · 静爻)', yang: false, changing: false },
  9: { name: '老阳 (9 · 动爻)', yang: true, changing: true },
};

function IChingReadingInner() {
  const router = useRouter();
  const sp = useSearchParams();
  const sessionId = sp.get('session') ?? '';
  const { locale, dict } = useLocale();
  const zh = locale === 'zh';

  const [question, setQuestion] = useState('');
  const [session, setSession] = useState<ClientSession | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lineLabels = zh ? LINE_LABEL_ZH : LINE_LABEL_EN;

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
    <div className="flex flex-col">
      {/* Light editorial header band (transparent so global ink-wash flows through) */}
      <section className="border-b border-[#1a1d21]/10 py-14 sm:py-20 px-6 sm:px-10">
        <div className="max-w-4xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-8">
          <div className="space-y-3 max-w-2xl">
            <div className="text-[11px] font-mono uppercase tracking-[0.2em] text-[#555d66]">
              {dict.iching.badge}
            </div>
            <h1 className="font-serif-editorial text-3xl sm:text-5xl font-normal tracking-tight text-[#1a1d21]">
              {dict.iching.title}
            </h1>
            <p className="text-sm sm:text-base text-[#4f565f] leading-[1.8]">{dict.iching.subtitle}</p>
          </div>
          <div className="shrink-0 hidden sm:block">
            <TaijiEmblem
              mode={loading ? 'casting' : 'breathing'}
              size={112}
              surface="light"
              showTrigrams={false}
            />
          </div>
        </div>
      </section>

      {/* Soft-charcoal primary ritual & casting band */}
      <section className="surface-ink-dark text-[#f5f7f9] py-16 sm:py-20 px-6 sm:px-10">
        <div className="max-w-4xl mx-auto space-y-8">
          {!session ? (
            <form onSubmit={startSession} className="space-y-6">
              <div className="space-y-2">
                <label className="block text-[11px] font-mono uppercase tracking-[0.18em] text-white/55">
                  01 · {dict.iching.questionLabel}
                </label>
                <textarea
                  rows={3}
                  minLength={10}
                  maxLength={500}
                  required
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder={dict.iching.questionPlaceholder}
                  className="w-full bg-transparent border border-white/25 focus:border-white px-4 py-3.5 text-base font-serif-editorial text-white placeholder:text-white/30 focus:outline-none"
                />
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <p className="text-xs text-white/50 max-w-md leading-relaxed">{dict.iching.privacyTip}</p>
                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex items-center justify-center gap-3 bg-white text-black px-8 py-4 text-xs font-mono uppercase tracking-[0.16em] font-semibold hover:bg-white/85 disabled:opacity-60 transition-colors cursor-pointer shrink-0"
                >
                  {loading ? dict.iching.startLoading : dict.iching.startIdle}
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
              {error && (
                <p className="text-xs border border-[#e06c58] bg-[#e06c58]/15 text-[#ffd5ce] px-4 py-2.5">
                  {error}
                </p>
              )}
            </form>
          ) : (
            <div className="space-y-8">
              <div className="flex justify-between items-start gap-4 border-b border-white/15 pb-5">
                <div className="space-y-1.5">
                  <div className="text-[10px] font-mono uppercase tracking-[0.18em] text-white/50">
                    {zh ? '你的问题（仅个人可见）' : 'YOUR QUESTION (PRIVATE)'}
                  </div>
                  <p className="font-serif-editorial text-xl text-white">{session.questionText}</p>
                </div>
                <button
                  type="button"
                  onClick={deleteSession}
                  className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-white/55 hover:text-white shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> {zh ? '清除记录' : 'DELETE'}
                </button>
              </div>

              {/* Six-line hexagram stack (Line 6 at top, Line 1 at bottom) */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-8 items-center">
                <div className="md:col-span-7 border border-white/15 bg-black/40 p-6 space-y-3.5">
                  <div className="flex justify-between text-[10px] font-mono uppercase tracking-[0.16em] text-white/45 pb-2 border-b border-white/10">
                    <span>{zh ? '自下而上成卦' : 'HEXAGRAM LINES (BOTTOM TO TOP)'}</span>
                    <span>{session.revealedCount} / 6</span>
                  </div>
                  {[6, 5, 4, 3, 2, 1].map((lineNum) => {
                    const val = session.revealedLines[lineNum - 1];
                    const meta = val ? lineLabels[val] : null;
                    return (
                      <div
                        key={lineNum}
                        className={`flex items-center gap-4 transition-opacity ${
                          meta ? 'opacity-100' : 'opacity-25'
                        }`}
                      >
                        <span className="w-10 text-[11px] font-mono text-white/50">
                          {dict.iching.linePrefix} {lineNum}
                        </span>
                        <div className="flex-1 flex items-center gap-2.5 h-2.5">
                          {meta ? (
                            meta.yang ? (
                              <div
                                className={`w-full h-2 ${meta.changing ? 'bg-[#d9534f]' : 'bg-white'}`}
                              />
                            ) : (
                              <>
                                <div
                                  className={`w-1/2 h-2 ${meta.changing ? 'bg-[#d9534f]' : 'bg-white'}`}
                                />
                                <div
                                  className={`w-1/2 h-2 ${meta.changing ? 'bg-[#d9534f]' : 'bg-white'}`}
                                />
                              </>
                            )
                          ) : (
                            <div className="w-full h-px bg-white/30" />
                          )}
                        </div>
                        <span
                          className={`w-36 text-right text-[10px] font-mono ${
                            meta?.changing ? 'text-[#f28b82]' : 'text-white/60'
                          }`}
                        >
                          {meta ? meta.name : zh ? '待投币' : 'WAITING'}
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div className="md:col-span-5 space-y-5">
                  <div className="flex items-center gap-3">
                    {[1, 2, 3].map((c) => (
                      <div
                        key={c}
                        className="w-12 h-12 rounded-full border border-white/45 flex items-center justify-center"
                      >
                        <div className="w-3.5 h-3.5 border border-white/70 rotate-45" />
                      </div>
                    ))}
                  </div>

                  {session.revealedCount < 6 ? (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={tossNextCoin}
                      className="w-full inline-flex items-center justify-center gap-2.5 bg-white text-black px-6 py-4 text-xs font-mono uppercase tracking-[0.16em] font-semibold hover:bg-white/85 disabled:opacity-60 transition-colors cursor-pointer"
                    >
                      <RotateCw className="w-4 h-4" />
                      {loading
                        ? dict.iching.tossBtnLoading
                        : `${dict.iching.tossBtnIdle} · ${dict.iching.progressPrefix} ${session.revealedCount + 1} ${dict.iching.progressSuffix}`}
                    </button>
                  ) : (
                    <p className="text-xs font-mono uppercase tracking-[0.14em] text-white/60">
                      {zh ? '六爻已成 · 请在下方阅读反思解读' : 'ALL SIX LINES CAST · READ YOUR REFLECTION BELOW'}
                    </p>
                  )}
                </div>
              </div>

              {error && (
                <div className="border border-[#e06c58] bg-[#e06c58]/15 p-4 flex items-center justify-between gap-3">
                  <span className="text-xs text-[#ffd5ce]">{error}</span>
                  {session.revealedCount === 6 && (
                    <button
                      type="button"
                      onClick={() => runInterpretation(session.id)}
                      className="inline-flex items-center gap-1.5 bg-white text-black px-3.5 py-2 text-[11px] font-mono uppercase font-semibold shrink-0 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> {zh ? '保留原卦并重试解读' : 'RETRY SAME CAST'}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Light editorial reflection & interpretation band */}
      {session?.castSnapshot && (
        <section className="py-16 sm:py-20 px-6 sm:px-10">
          <div className="max-w-4xl mx-auto border border-[#1a1d21]/12 bg-white/85 backdrop-blur-[2px] p-8 sm:p-10 space-y-8 shadow-[0_8px_28px_rgba(22,26,32,0.04)]">
            <div className="flex flex-wrap gap-6 items-end justify-between border-b border-black/10 pb-6">
              <div className="space-y-1">
                <div className="text-[10px] font-mono uppercase tracking-[0.18em] text-black/45">
                  {dict.iching.primaryHexLabel}
                </div>
                <div className="font-serif-editorial text-2xl sm:text-3xl text-black">
                  {session.castSnapshot.primaryHexagram.pinyin} · {session.castSnapshot.primaryHexagram.name} (
                  {session.castSnapshot.primaryHexagram.keyword})
                </div>
              </div>
              {session.castSnapshot.relatingHexagram ? (
                <div className="space-y-1">
                  <div className="text-[10px] font-mono uppercase tracking-[0.18em] text-[#a43d27]">
                    {dict.iching.relatingHexLabel}
                  </div>
                  <div className="font-serif-editorial text-xl text-black">
                    {session.castSnapshot.relatingHexagram.pinyin} · {session.castSnapshot.relatingHexagram.name}
                  </div>
                </div>
              ) : (
                <span className="border border-black/20 bg-[#f7f7f5] px-3 py-1 text-[11px] font-mono uppercase tracking-wider text-black/75">
                  {dict.iching.noChangeBadge}
                </span>
              )}
            </div>

            {session.interpretation && (
              <div className="space-y-6 text-sm sm:text-base text-black/80">
                <p className="font-serif-editorial text-lg text-black leading-relaxed">
                  {session.interpretation.summary}
                </p>
                <p className="leading-[1.85]">{session.interpretation.primaryMeaning}</p>
                {session.interpretation.changingGuidance && (
                  <div className="border-l-2 border-black bg-[#f7f7f5] px-5 py-4 text-sm text-black/80 leading-relaxed">
                    {session.interpretation.changingGuidance}
                  </div>
                )}
                <div className="pt-2 space-y-2.5">
                  <div className="text-[11px] font-mono uppercase tracking-[0.16em] text-black/50">
                    {dict.iching.actionableStepsLabel}
                  </div>
                  <ul className="list-disc pl-5 space-y-1.5 text-sm text-black/75">
                    {session.interpretation.realityChecks.map((rc) => (
                      <li key={rc}>{rc}</li>
                    ))}
                  </ul>
                </div>
                <p className="text-xs text-black/45 italic">{session.interpretation.disclaimer}</p>
              </div>
            )}

            <div className="pt-4 border-t border-black/10">
              <button
                type="button"
                onClick={deleteSession}
                className="text-xs font-mono uppercase tracking-[0.14em] text-black underline underline-offset-4 hover:opacity-60 cursor-pointer"
              >
                {dict.iching.askAgainBtn} →
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

export default function IChingPage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-4xl mx-auto px-6 py-16 text-xs font-mono uppercase tracking-wider text-black/45">
          Loading...
        </div>
      }
    >
      <IChingReadingInner />
    </Suspense>
  );
}
