'use client';

import { Mail, Play, RefreshCw, ShieldAlert, Trash2, Zap } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useLocale } from '@/components/LocaleProvider';

interface SandboxEmail {
  deliveryId?: string;
  to: string;
  subject: string;
  html: string;
  kind: string;
  providerMessageId: string;
  sentAt: string;
}

interface SandboxOrder {
  id: string;
  emailMasked: string;
  paymentStatus: string;
  entitlementStatus: string;
  amountCents: number;
  refundedCents: number;
  jobStatus: string | null;
  completedSections: number;
  deleted: boolean;
  createdAt: string;
}

interface SandboxData {
  env: {
    dbMode: 'postgres_tcp' | 'neon_http' | 'memory';
    aiMode: 'local_gateway' | 'vercel_gateway' | 'deterministic_fallback';
    freeModel: string;
    paidModel: string;
    stripeMode: string;
    emailMode: string;
  };
  emails: SandboxEmail[];
  recentOrders: SandboxOrder[];
}

function extractLinksFromHtml(html: string): string[] {
  const matches = html.match(/href="([^"]+)"/g) ?? [];
  return matches.map((m) => m.slice(6, -1));
}

export default function DevSandboxPage() {
  const { locale } = useLocale();
  const zh = locale === 'zh';

  const [data, setData] = useState<SandboxData | null>(null);
  const [notAvailable, setNotAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const loadSandbox = useCallback(async () => {
    const res = await fetch('/api/dev/sandbox', { cache: 'no-store' });
    if (res.status === 404) {
      setNotAvailable(true);
      return;
    }
    if (res.ok) {
      setData((await res.json()) as SandboxData);
    }
  }, []);

  useEffect(() => {
    loadSandbox();
  }, [loadSandbox]);

  async function runAction(payload: Record<string, unknown>, label: string) {
    setBusy(true);
    setActionMsg(null);
    try {
      const res = await fetch('/api/dev/sandbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const out = await res.json();
      setActionMsg(`${label}: ${JSON.stringify(out)}`);
      await loadSandbox();
    } finally {
      setBusy(false);
    }
  }

  if (notAvailable) {
    return (
      <div className="max-w-xl mx-auto px-5 py-16 text-center space-y-3">
        <ShieldAlert className="w-8 h-8 text-[#a43d27] mx-auto" />
        <h1 className="text-xl font-bold text-[#103d36]">404 — Sandbox Disabled</h1>
        <p className="text-sm text-[#4e665f]">
          {zh ? '生产环境中已禁用本地模拟控制台。' : 'Local Dev Sandbox is disabled in production mode.'}
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-5 py-10 space-y-8">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <div className="text-xs uppercase tracking-[0.16em] font-semibold text-[#a43d27]">
            {zh ? '仅限本地开发模式 · 零云端依赖全真模拟' : 'Local Dev Only · Full-Stack Simulation Console'}
          </div>
          <h1 className="text-3xl font-bold text-[#103d36]">
            {zh ? '本地环境状态 & 支付邮件模拟台' : 'Local Environment & Sandbox Console'}
          </h1>
        </div>
        <button
          type="button"
          onClick={loadSandbox}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#156357] px-3.5 py-2 text-xs font-semibold text-[#156357] hover:bg-[#e4ede5] cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          {zh ? '刷新数据' : 'Refresh'}
        </button>
      </div>

      {data && (
        <>
          {/* Service Connection Badges */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#fffefa] border border-[#d6ded7] rounded-xl p-4 space-y-1">
              <div className="text-xs text-[#536962] font-semibold">{zh ? '数据库驱动' : 'Database Driver'}</div>
              <div className="text-base font-bold text-[#103d36]">
                {data.env.dbMode === 'postgres_tcp'
                  ? 'PostgreSQL 17 (Local TCP)'
                  : data.env.dbMode === 'neon_http'
                    ? 'Neon Serverless HTTP'
                    : 'In-Memory Fallback'}
              </div>
            </div>
            <div className="bg-[#fffefa] border border-[#d6ded7] rounded-xl p-4 space-y-1">
              <div className="text-xs text-[#536962] font-semibold">{zh ? 'AI 网关模式' : 'AI Gateway Mode'}</div>
              <div className="text-base font-bold text-[#103d36]">
                {data.env.aiMode === 'local_gateway'
                  ? zh ? '本地 AI 网关 (OpenAI 兼容)' : 'Local OpenAI-Compatible'
                  : data.env.aiMode === 'vercel_gateway'
                    ? 'Vercel AI Gateway'
                    : zh ? '确定性双语模板兜底' : 'Deterministic Fallback'}
              </div>
              <div className="text-[11px] text-[#536962]">
                free: <code>{data.env.freeModel}</code>
              </div>
            </div>
            <div className="bg-[#fffefa] border border-[#d6ded7] rounded-xl p-4 space-y-1">
              <div className="text-xs text-[#536962] font-semibold">{zh ? '支付通道' : 'Payments'}</div>
              <div className="text-base font-bold text-[#103d36]">{data.env.stripeMode}</div>
            </div>
            <div className="bg-[#fffefa] border border-[#d6ded7] rounded-xl p-4 space-y-1">
              <div className="text-xs text-[#536962] font-semibold">{zh ? '事务邮件' : 'Transactional Email'}</div>
              <div className="text-base font-bold text-[#103d36]">{data.env.emailMode}</div>
            </div>
          </div>

          {/* Cron Sweeper Trigger */}
          <div className="bg-[#fffefa] border border-[#d6ded7] rounded-xl p-5 flex items-center justify-between flex-wrap gap-4">
            <div>
              <h2 className="text-base font-bold text-[#103d36] flex items-center gap-2">
                <Zap className="w-4 h-4 text-[#a43d27]" />
                {zh ? '手动触发 Cron 兜底扫描器' : 'Trigger 2-Minute Cron Sweeper'}
              </h2>
              <p className="text-xs text-[#4e665f] mt-0.5">
                {zh
                  ? '模拟线上每 2 分钟执行一次的断点续传、超时租约回收与待发邮件补发。'
                  : 'Simulates the production sweeper for pending/expired report jobs and queued emails.'}
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => runAction({ action: 'run_sweeper', forceImmediate: true, background: true }, 'Sweeper')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#103d36] text-[#fffaf0] px-4 py-2 text-xs font-semibold hover:bg-[#17554b] cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              {zh ? '立即执行 Sweeper' : 'Run Sweeper Now'}
            </button>
          </div>

          {actionMsg && (
            <div className="rounded-lg bg-[#e4ede5] border border-[#156357] px-4 py-3 text-xs font-mono text-[#103d36] break-all">
              {actionMsg}
            </div>
          )}

          {/* Local Mailbox */}
          <div className="bg-[#fffefa] border border-[#d6ded7] rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h2 className="text-lg font-bold text-[#103d36] flex items-center gap-2">
                <Mail className="w-5 h-5 text-[#156357]" />
                {zh ? `本地拦截发件箱（共 ${data.emails.length} 封）` : `Local Dev Mailbox (${data.emails.length} emails)`}
              </h2>
              {data.emails.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => runAction({ action: 'clear_mailbox' }, 'Mailbox Cleared')}
                  className="inline-flex items-center gap-1 text-xs text-[#8e2f1b] hover:underline cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {zh ? '清空发件箱' : 'Clear Mailbox'}
                </button>
              )}
            </div>

            {data.emails.length === 0 ? (
              <p className="text-xs text-[#536962]">
                {zh
                  ? '暂无捕获邮件。完成一次演示支付、邮箱找回或申请删除数据后，邮件（含可点击找回链接）会显示在此处。'
                  : 'No emails captured yet. Complete a demo checkout, request recovery, or request privacy deletion to inspect emails & clickable links here.'}
              </p>
            ) : (
              <div className="space-y-3">
                {data.emails.map((em) => {
                  const links = extractLinksFromHtml(em.html);
                  return (
                    <div key={em.providerMessageId} className="rounded-lg border border-[#d6ded7] bg-[#f9f8f3] p-4 space-y-2">
                      <div className="flex justify-between items-start gap-2 flex-wrap text-xs">
                        <div>
                          <span className="inline-block rounded bg-[#e4ede5] px-2 py-0.5 font-semibold text-[#156357] mr-2">
                            {em.kind}
                          </span>
                          <span className="font-bold text-[#103d36]">{em.subject}</span>
                        </div>
                        <span className="text-[#536962]">To: {em.to}</span>
                      </div>
                      {links.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {links.map((href) => (
                            <a
                              key={href}
                              href={href}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-block rounded bg-[#103d36] text-[#fffaf0] px-3 py-1 text-xs font-semibold hover:bg-[#17554b]"
                            >
                              {zh ? '直接打开邮件内链接 →' : 'Open Action Link →'}
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Orders + Stripe Lifecycle Simulator */}
          <div className="bg-[#fffefa] border border-[#d6ded7] rounded-xl p-6 space-y-4">
            <h2 className="text-lg font-bold text-[#103d36]">
              {zh ? '最近订单 & Stripe 生命周期事件模拟' : 'Recent Orders & Stripe Lifecycle Simulator'}
            </h2>
            {data.recentOrders.length === 0 ? (
              <p className="text-xs text-[#536962]">
                {zh ? '暂无订单记录。请先排盘并点击购买完整报告。' : 'No orders yet. Calculate a chart and start checkout first.'}
              </p>
            ) : (
              <div className="space-y-3">
                {data.recentOrders.map((o) => (
                  <div key={o.id} className="rounded-lg border border-[#d6ded7] p-4 space-y-3 text-xs">
                    <div className="flex flex-wrap justify-between gap-2">
                      <div>
                        <code className="font-bold text-[#103d36]">{o.id}</code> · {o.emailMasked}
                      </div>
                      <div className="flex gap-2 flex-wrap">
                        <span className="rounded bg-[#f4f0e5] px-2 py-0.5">pay: <b>{o.paymentStatus}</b></span>
                        <span className="rounded bg-[#f4f0e5] px-2 py-0.5">access: <b>{o.entitlementStatus}</b></span>
                        <span className="rounded bg-[#e4ede5] px-2 py-0.5">
                          job: <b>{o.jobStatus ?? 'none'}</b> ({o.completedSections}/7)
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            {
                              action: 'simulate_stripe',
                              orderId: o.id,
                              eventType: 'checkout.session.completed',
                              background: true,
                            },
                            'Paid',
                          )
                        }
                        className="rounded bg-[#156357] text-white px-2.5 py-1 hover:bg-[#104d43] cursor-pointer"
                      >
                        {zh ? '模拟付款成功' : 'Simulate Paid'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            {
                              action: 'simulate_stripe',
                              orderId: o.id,
                              eventType: 'charge.refunded',
                              amountCents: 500,
                            },
                            'Partial Refund $5',
                          )
                        }
                        className="rounded border border-[#b86035] text-[#7d3616] px-2.5 py-1 hover:bg-[#f5e9d8] cursor-pointer"
                      >
                        {zh ? '部分退款 $5' : 'Partial Refund $5'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            {
                              action: 'simulate_stripe',
                              orderId: o.id,
                              eventType: 'charge.refunded',
                              amountCents: o.amountCents,
                            },
                            'Full Refund',
                          )
                        }
                        className="rounded bg-[#a43d27] text-white px-2.5 py-1 hover:bg-[#8c321f] cursor-pointer"
                      >
                        {zh ? '全额退款' : 'Full Refund'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            { action: 'simulate_stripe', orderId: o.id, eventType: 'charge.dispute.created' },
                            'Dispute Created',
                          )
                        }
                        className="rounded border border-[#8e2f1b] text-[#8e2f1b] px-2.5 py-1 hover:bg-[#fbeae6] cursor-pointer"
                      >
                        {zh ? '发起拒付争议' : 'Open Dispute'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            {
                              action: 'simulate_stripe',
                              orderId: o.id,
                              eventType: 'charge.dispute.closed',
                              disputeOutcome: 'won',
                            },
                            'Dispute Won',
                          )
                        }
                        className="rounded border border-[#156357] text-[#156357] px-2.5 py-1 hover:bg-[#e4ede5] cursor-pointer"
                      >
                        {zh ? '拒付胜诉恢复' : 'Dispute Won'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            {
                              action: 'simulate_stripe',
                              orderId: o.id,
                              eventType: 'charge.dispute.closed',
                              disputeOutcome: 'lost',
                            },
                            'Dispute Lost',
                          )
                        }
                        className="rounded border border-[#692314] text-[#692314] px-2.5 py-1 hover:bg-[#fbeae6] cursor-pointer"
                      >
                        {zh ? '拒付败诉撤销' : 'Dispute Lost'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
