'use client';

import { MessageSquareText, Send, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { Locale } from '@/lib/i18n';
import type { ReportProductType } from '@/lib/products';
import type { ReportFollowupAnswer } from '@/lib/report-followup-store';

interface ClientFollowupItem {
  id: string;
  questionText: string;
  answer: ReportFollowupAnswer | null;
  locale: Locale;
  creditsCharged: number;
  billingMode: 'free_included' | 'credits';
  createdAt: string;
}

interface QuotaState {
  freeLimit: number;
  freeUsed: number;
  freeRemaining: number;
  priceCredits: number;
  maxPerOrder: number;
  totalUsed: number;
  canAskPaid: boolean;
  availableCredits: number | null;
  inDebt: boolean;
}

const STARTER_PROMPTS: Record<ReportProductType, { zh: string[]; en: string[] }> = {
  natal_blueprint: {
    zh: [
      '结合我的月柱与日主结构，今年考虑换工作或转岗时最该核实哪两点？',
      '在高压期容易触发我报告里提到的盲区，日常该怎么设“刹车信号”？',
      '从日支底色出发，我和亲近的人出现分歧时怎样沟通更有效？',
    ],
    en: [
      'Given my Month Pillar and Day Master, what two things should I verify before switching roles?',
      'How can I catch my main stress blind spot early during busy weeks?',
      'Based on my Day Branch tone, how can I handle friction more cleanly in close ties?',
    ],
  },
  timing_almanac: {
    zh: [
      '结合我接下来的变动留心月，重要签约或跳槽谈薪该怎么安排节奏？',
      '在最近的协和顺行窗口里，我最适合集中推进哪一类目标？',
      '面对今年流年主调，我在日常精力分配上最该先砍掉什么消耗？',
    ],
    en: [
      'How should I pace major negotiations around my upcoming active-shift solar-term months?',
      'Which type of milestone fits my next harmony-support window best?',
      'Given this solar year’s Ten-God theme, what low-value habit should I prune first?',
    ],
  },
};

export function ReportFollowupPanel({
  orderId,
  productType,
  locale,
  accessToken,
}: {
  orderId: string;
  productType: ReportProductType;
  locale: Locale;
  accessToken?: string;
}) {
  const [followups, setFollowups] = useState<ClientFollowupItem[]>([]);
  const [quota, setQuota] = useState<QuotaState | null>(null);
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const apiBase = `/api/reports/${encodeURIComponent(orderId)}/followups${
    accessToken ? `?token=${encodeURIComponent(accessToken)}` : ''
  }`;

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetch(apiBase, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setFollowups(data.followups ?? []);
        setQuota(data.quota ?? null);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [apiBase]);

  async function submitQuestion(textToSend?: string) {
    const q = (textToSend ?? question).trim();
    if (q.length < 4) {
      setError(
        locale === 'zh'
          ? '请输入至少 4 个字的具体问题。'
          : 'Please enter a specific question (at least 4 characters).',
      );
      return;
    }
    setError(null);
    setErrorCode(null);
    setSubmitting(true);
    try {
      const res = await fetch(apiBase, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionText: q, locale }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          data.error ??
            (locale === 'zh' ? '追问提交失败，请稍后重试。' : 'Could not submit follow-up.'),
        );
        setErrorCode(data.code ?? null);
        return;
      }
      if (data.followup) {
        setFollowups((prev) => [...prev, data.followup]);
      }
      if (data.quota) {
        setQuota(data.quota);
      }
      setQuestion('');
    } catch {
      setError(locale === 'zh' ? '网络异常，请稍后重试。' : 'Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  const starters = STARTER_PROMPTS[productType][locale];
  const isFreeNext = (quota?.freeRemaining ?? 1) > 0;
  const atMaxLimit = quota ? quota.totalUsed >= quota.maxPerOrder : false;
  const needsSignInForPaid = Boolean(quota && !isFreeNext && !quota.canAskPaid);
  const blockedByDebt = Boolean(quota && !isFreeNext && quota.inDebt);

  return (
    <section className="rounded-xl border border-[#c6d1c8] bg-[#fffefa] p-5 sm:p-6 shadow-sm space-y-5 print:hidden">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#e5ebe6] pb-3.5">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#a43d27]">
            <Sparkles className="w-3.5 h-3.5" />
            {locale === 'zh' ? '基于本份报告快照 · 受控深度追问' : 'Ask Your Dossier · Grounded Follow-Up'}
          </div>
          <h2 className="text-lg font-bold text-[#103d36]">
            {locale === 'zh' ? '针对本份报告继续细问' : 'Ask a Follow-Up About Your Report'}
          </h2>
        </div>

        {quota && (
          <div className="inline-flex items-center gap-2 rounded-full border border-[#cde0d4] bg-[#eef5f0] px-3 py-1 text-xs font-semibold text-[#103d36] self-start sm:self-center">
            {isFreeNext
              ? locale === 'zh'
                ? `随报告赠送 ${quota.freeRemaining} 次免费体验追问`
                : `${quota.freeRemaining} complimentary follow-up included`
              : locale === 'zh'
                ? `后续每次 ${quota.priceCredits} Credits${quota.availableCredits !== null ? ` · 余额 ${quota.availableCredits.toLocaleString()}` : ''}`
                : `${quota.priceCredits} Credits / follow-up${quota.availableCredits !== null ? ` · Balance: ${quota.availableCredits.toLocaleString()}` : ''}`}
          </div>
        )}
      </div>

      {/* Existing Q&A Thread */}
      {!loading && followups.length > 0 && (
        <div className="space-y-4">
          {followups.map((item) => (
            <div
              key={item.id}
              className="rounded-xl border border-[#dce4dd] bg-[#f8faf8] p-4 space-y-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2 text-sm font-semibold text-[#103d36]">
                  <MessageSquareText className="w-4 h-4 mt-0.5 shrink-0 text-[#a43d27]" />
                  <span>{item.questionText}</span>
                </div>
                <span className="shrink-0 rounded-full bg-[#e4ede5] px-2 py-0.5 text-[10px] font-semibold text-[#156357]">
                  {item.billingMode === 'free_included'
                    ? locale === 'zh'
                      ? '免费赠送'
                      : 'Included'
                    : `${item.creditsCharged} Credits`}
                </span>
              </div>

              {item.answer && (
                <div className="space-y-3 pl-6 text-sm text-[#213933] leading-relaxed">
                  <p>{item.answer.directAnswer}</p>

                  {item.answer.evidenceBasis.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {item.answer.evidenceBasis.map((b, idx) => (
                        <span
                          key={idx}
                          className="rounded-md border border-[#d2ddd4] bg-white px-2 py-0.5 text-[11px] text-[#294941]"
                        >
                          {b}
                        </span>
                      ))}
                    </div>
                  )}

                  {item.answer.practicalNextSteps.length > 0 && (
                    <div className="rounded-lg bg-white border border-[#e3eae4] p-3 space-y-1.5">
                      <div className="text-xs font-semibold text-[#103d36]">
                        {locale === 'zh' ? '建议落地步骤' : 'Practical Next Steps'}
                      </div>
                      <ul className="list-disc pl-4 space-y-1 text-xs text-[#2d4941]">
                        {item.answer.practicalNextSteps.map((step, idx) => (
                          <li key={idx}>{step}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="text-xs italic text-[#4d665e]">
                    {locale === 'zh' ? '自省提示：' : 'Reflection: '}
                    {item.answer.reflectionPrompt}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Starter Prompt Chips */}
      {!atMaxLimit && (
        <div className="space-y-2">
          <div className="text-xs font-medium text-[#536962]">
            {locale === 'zh' ? '不知道怎么问？点选下方高频追问：' : 'Quick starter questions:'}
          </div>
          <div className="flex flex-wrap gap-2">
            {starters.map((s) => (
              <button
                key={s}
                type="button"
                disabled={submitting}
                onClick={() => setQuestion(s)}
                className="rounded-full border border-[#d2ddd4] bg-[#f4f7f5] px-3 py-1 text-xs text-[#1d483f] hover:border-[#103d36] hover:bg-[#e9f1ec] transition cursor-pointer text-left"
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Input Form */}
      {!atMaxLimit ? (
        needsSignInForPaid ? (
          <div className="rounded-lg border border-[#d6ded7] bg-[#f4f7f5] px-4 py-3.5 text-xs text-[#294941] flex flex-wrap items-center justify-between gap-3">
            <span>
              {locale === 'zh'
                ? `免费体验追问已用完。请使用购买邮箱登录后继续使用 Credits（${quota?.priceCredits ?? 100} Credits / 次）追问。`
                : `Your complimentary follow-up has been used. Sign in with your order email to continue (${quota?.priceCredits ?? 100} Credits / follow-up).`}
            </span>
            <Link
              href="/setting"
              className="rounded-lg bg-[#103d36] px-3.5 py-2 text-xs font-semibold text-[#fffaf0] hover:bg-[#17554b] transition"
            >
              {locale === 'zh' ? '去邮箱登录 →' : 'Sign In →'}
            </Link>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitQuestion();
            }}
            className="space-y-2.5"
          >
            {blockedByDebt && (
              <div className="rounded-lg border border-[#e0b4a9] bg-[#fdf1ee] px-3.5 py-2.5 text-xs text-[#8e2f1b]">
                {locale === 'zh'
                  ? '当前账户存在未结清争议欠额，暂时无法使用 Credits 提交新追问。'
                  : 'Credits spending is paused due to an unresolved chargeback balance.'}
              </div>
            )}
            <textarea
              rows={2}
              maxLength={300}
              disabled={blockedByDebt}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={
                locale === 'zh'
                  ? '输入你想结合本报告进一步探讨的具体问题（4–300 字，严格基于你已核验的命盘快照回答）'
                  : 'Ask a concrete follow-up grounded strictly in your verified report snapshot (4–300 chars)'
              }
              className="w-full rounded-lg border border-[#c6d1c8] bg-white px-3.5 py-2.5 text-sm text-[#103d36] focus:outline-none focus:ring-2 focus:ring-[#156357] disabled:bg-[#f4f7f5]"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-[#5c726b]">
                {locale === 'zh'
                  ? `${question.trim().length}/300 字 · 严格锚定已购报告快照，不含宿命预言`
                  : `${question.trim().length}/300 chars · Grounded strictly in your dossier snapshot`}
              </span>
              <button
                type="submit"
                disabled={submitting || blockedByDebt || question.trim().length < 4}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#103d36] px-4 py-2 text-xs font-semibold text-[#fffaf0] hover:bg-[#17554b] disabled:opacity-50 transition cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                {submitting
                  ? locale === 'zh'
                    ? '正在结合命盘生成解答…'
                    : 'Generating grounded answer…'
                  : isFreeNext
                    ? locale === 'zh'
                      ? '免费提交体验追问'
                      : 'Ask Free Follow-Up'
                    : locale === 'zh'
                      ? `提交追问（${quota?.priceCredits ?? 100} Credits）`
                      : `Ask Follow-Up (${quota?.priceCredits ?? 100} Credits)`}
              </button>
            </div>
          </form>
        )
      ) : (
        <div className="rounded-lg border border-[#d6ded7] bg-[#f4f7f5] px-4 py-3 text-xs text-[#294941]">
          {locale === 'zh'
            ? `本份报告已达到 ${quota?.maxPerOrder} 次追问上限。`
            : `This report has reached the maximum of ${quota?.maxPerOrder} follow-ups.`}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-[#e0b4a9] bg-[#fdf1ee] px-3.5 py-2.5 text-xs text-[#8e2f1b] flex flex-wrap items-center justify-between gap-2">
          <span>{error}</span>
          {errorCode === 'SIGN_IN_REQUIRED_FOR_PAID_FOLLOWUP' && (
            <Link
              href="/setting"
              className="font-semibold underline underline-offset-2 text-[#103d36]"
            >
              {locale === 'zh' ? '去邮箱登录 →' : 'Sign in →'}
            </Link>
          )}
          {errorCode === 'INSUFFICIENT_CREDITS' && (
            <Link
              href="/account"
              className="font-semibold underline underline-offset-2 text-[#103d36]"
            >
              {locale === 'zh' ? '去充值 Credits →' : 'Top up Credits →'}
            </Link>
          )}
        </div>
      )}
    </section>
  );
}
