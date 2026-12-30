'use client';

import { useCallback, useEffect, useState } from 'react';
import type {
  SiteContentRecord,
  SiteContentStatus,
  SiteContentType,
} from '@/lib/content-i18n';

interface FormState {
  id: string | null;
  slug: string;
  contentType: SiteContentType;
  status: SiteContentStatus;
  category: string;
  titleZh: string;
  titleEn: string;
  summaryZh: string;
  summaryEn: string;
  bodyZh: string;
  bodyEn: string;
  coverImageUrl: string;
  videoUrl: string;
  ctaLabelZh: string;
  ctaLabelEn: string;
  ctaUrl: string;
  isPinned: boolean;
  sortOrder: number;
  publishAt: string;
  expireAt: string;
}

const EMPTY_FORM: FormState = {
  id: null,
  slug: '',
  contentType: 'notice',
  status: 'published',
  category: '',
  titleZh: '',
  titleEn: '',
  summaryZh: '',
  summaryEn: '',
  bodyZh: '',
  bodyEn: '',
  coverImageUrl: '',
  videoUrl: '',
  ctaLabelZh: '',
  ctaLabelEn: '',
  ctaUrl: '',
  isPinned: false,
  sortOrder: 0,
  publishAt: '',
  expireAt: '',
};

function toLocalDatetimeInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toIsoFromLocalInput(val: string): string | null {
  if (!val.trim()) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function itemToForm(item: SiteContentRecord): FormState {
  return {
    id: item.id,
    slug: item.slug,
    contentType: item.contentType,
    status: item.status,
    category: item.category ?? '',
    titleZh: item.titleZh ?? '',
    titleEn: item.titleEn ?? '',
    summaryZh: item.summaryZh ?? '',
    summaryEn: item.summaryEn ?? '',
    bodyZh: item.bodyZh ?? '',
    bodyEn: item.bodyEn ?? '',
    coverImageUrl: item.coverImageUrl ?? '',
    videoUrl: item.videoUrl ?? '',
    ctaLabelZh: item.ctaLabelZh ?? '',
    ctaLabelEn: item.ctaLabelEn ?? '',
    ctaUrl: item.ctaUrl ?? '',
    isPinned: item.isPinned,
    sortOrder: item.sortOrder,
    publishAt: toLocalDatetimeInput(item.publishAt),
    expireAt: toLocalDatetimeInput(item.expireAt),
  };
}

export function OpsContentManager({ initialAuthorized }: { initialAuthorized: boolean }) {
  const [authorized, setAuthorized] = useState(initialAuthorized);
  const [secretInput, setSecretInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [items, setItems] = useState<SiteContentRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filterType, setFilterType] = useState<'all' | SiteContentType>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | SiteContentStatus>('all');

  const [editorOpen, setEditorOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (filterType !== 'all') qs.set('type', filterType);
      if (filterStatus !== 'all') qs.set('status', filterStatus);
      const res = await fetch(`/api/ops/content?${qs.toString()}`, { cache: 'no-store' });
      if (res.status === 403) {
        setAuthorized(false);
        return;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as { items: SiteContentRecord[] };
      setItems(data.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load contents.');
    } finally {
      setLoading(false);
    }
  }, [filterType, filterStatus]);

  useEffect(() => {
    if (authorized) {
      void loadItems();
    }
  }, [authorized, loadItems]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError(null);
    try {
      const res = await fetch('/api/ops/content/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret: secretInput }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setAuthError(data.error ?? '密钥验证失败');
        return;
      }
      setSecretInput('');
      setAuthorized(true);
    } catch {
      setAuthError('网络错误，请重试');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleLogout() {
    await fetch('/api/ops/content/auth', { method: 'DELETE' });
    setAuthorized(false);
    setItems([]);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFormError(null);

    const payload = {
      slug: form.slug.trim() || null,
      contentType: form.contentType,
      status: form.status,
      category: form.category.trim() || null,
      titleZh: form.titleZh.trim() || null,
      titleEn: form.titleEn.trim() || null,
      summaryZh: form.summaryZh.trim() || null,
      summaryEn: form.summaryEn.trim() || null,
      bodyZh: form.bodyZh.trim() || null,
      bodyEn: form.bodyEn.trim() || null,
      coverImageUrl: form.coverImageUrl.trim() || null,
      videoUrl: form.videoUrl.trim() || null,
      ctaLabelZh: form.ctaLabelZh.trim() || null,
      ctaLabelEn: form.ctaLabelEn.trim() || null,
      ctaUrl: form.ctaUrl.trim() || null,
      isPinned: form.isPinned,
      sortOrder: Number(form.sortOrder) || 0,
      publishAt: toIsoFromLocalInput(form.publishAt),
      expireAt: toIsoFromLocalInput(form.expireAt),
    };

    try {
      const url = form.id ? `/api/ops/content/${form.id}` : '/api/ops/content';
      const method = form.id ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.status === 403) {
        setAuthorized(false);
        return;
      }
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          issues?: Array<{ message: string; path?: string[] }>;
        };
        const detail = data.issues?.[0]?.message;
        setFormError(detail ?? data.error ?? `保存失败 (${res.status})`);
        return;
      }
      setEditorOpen(false);
      await loadItems();
    } catch {
      setFormError('保存失败，请检查网络连接');
    } finally {
      setSaving(false);
    }
  }

  async function handleQuickStatus(item: SiteContentRecord, nextStatus: SiteContentStatus) {
    const res = await fetch(`/api/ops/content/${item.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: nextStatus }),
    });
    if (res.ok) {
      await loadItems();
    }
  }

  async function handleDelete(item: SiteContentRecord) {
    if (!window.confirm(`确认删除「${item.titleZh || item.titleEn || item.slug}」？`)) {
      return;
    }
    const res = await fetch(`/api/ops/content/${item.id}`, { method: 'DELETE' });
    if (res.ok) {
      await loadItems();
    }
  }

  if (!authorized) {
    return (
      <div className="max-w-md mx-auto py-20 px-6">
        <div className="border border-[#1a1d21]/15 bg-white p-8 space-y-5 shadow-xs">
          <div className="space-y-1">
            <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#1a1d21]/55">
              OPS · CONTENT MANAGEMENT
            </p>
            <h1 className="font-serif-editorial text-2xl text-[#1a1d21]">站内内容管理后台</h1>
            <p className="text-xs text-[#1a1d21]/65">
              请输入运维密钥（OPS_ADMIN_SECRET）以管理公告、知识讲解与宣传内容。
            </p>
          </div>
          <form onSubmit={handleLogin} className="space-y-4">
            <input
              type="password"
              required
              value={secretInput}
              onChange={(e) => setSecretInput(e.target.value)}
              placeholder="输入 OPS_ADMIN_SECRET"
              className="w-full border border-[#1a1d21]/20 px-3 py-2 text-sm focus:outline-none focus:border-[#1a1d21]"
            />
            {authError && <p className="text-xs text-[#a43d27]">{authError}</p>}
            <button
              type="submit"
              disabled={authLoading}
              className="w-full surface-ink-button text-white text-xs font-mono uppercase tracking-[0.14em] py-2.5 cursor-pointer disabled:opacity-50"
            >
              {authLoading ? '验证中...' : '进入管理台'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-6 sm:px-10 py-10 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#1a1d21]/12 pb-5">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#1a1d21]/55">
            OPS · CONTENT CMS
          </p>
          <h1 className="font-serif-editorial text-2xl sm:text-3xl text-[#1a1d21]">
            站内信息与知识管理
          </h1>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              setForm(EMPTY_FORM);
              setFormError(null);
              setEditorOpen(true);
            }}
            className="surface-ink-button text-white text-xs font-mono uppercase tracking-[0.12em] px-4 py-2 cursor-pointer"
          >
            + 新建内容
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="border border-[#1a1d21]/20 text-xs font-mono uppercase tracking-[0.12em] px-3 py-2 hover:bg-[#1a1d21]/5 cursor-pointer"
          >
            退出
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <div className="flex items-center gap-1 border border-[#1a1d21]/15 bg-white p-1">
          {(['all', 'notice', 'guide', 'promo'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setFilterType(t)}
              className={`px-3 py-1 cursor-pointer transition-colors ${
                filterType === t
                  ? 'bg-[#1a1d21] text-white'
                  : 'text-[#1a1d21]/70 hover:text-[#1a1d21]'
              }`}
            >
              {t === 'all' ? '全部类型' : t === 'notice' ? '站内公告' : t === 'guide' ? '知识讲解' : '宣传内容'}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 border border-[#1a1d21]/15 bg-white p-1">
          {(['all', 'published', 'draft', 'archived'] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setFilterStatus(s)}
              className={`px-3 py-1 cursor-pointer transition-colors ${
                filterStatus === s
                  ? 'bg-[#1a1d21] text-white'
                  : 'text-[#1a1d21]/70 hover:text-[#1a1d21]'
              }`}
            >
              {s === 'all' ? '全部状态' : s === 'published' ? '已发布' : s === 'draft' ? '草稿' : '已下线'}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="border border-[#a43d27]/30 bg-[#a43d27]/5 text-[#a43d27] px-4 py-3 text-xs">
          {error}
        </div>
      )}

      {/* List */}
      <div className="border border-[#1a1d21]/12 bg-white divide-y divide-[#1a1d21]/10">
        {loading ? (
          <div className="p-8 text-center text-xs text-[#1a1d21]/55">加载中...</div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#1a1d21]/55">
            暂无内容，点击右上角「+ 新建内容」创建第一条公告、知识讲解或宣传内容。
          </div>
        ) : (
          items.map((item) => (
            <div
              key={item.id}
              className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[#1a1d21]/[0.015]"
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono uppercase tracking-[0.12em]">
                  <span className="px-2 py-0.5 bg-[#1a1d21]/8 text-[#1a1d21]">
                    {item.contentType}
                  </span>
                  <span
                    className={`px-2 py-0.5 ${
                      item.status === 'published'
                        ? 'bg-emerald-900/10 text-emerald-800'
                        : item.status === 'draft'
                          ? 'bg-amber-900/10 text-amber-800'
                          : 'bg-zinc-200 text-zinc-600'
                    }`}
                  >
                    {item.status}
                  </span>
                  {item.isPinned && (
                    <span className="px-2 py-0.5 bg-[#a43d27]/10 text-[#a43d27]">置顶</span>
                  )}
                  <span className="text-[#1a1d21]/45">排序: {item.sortOrder}</span>
                  {item.category && (
                    <span className="text-[#1a1d21]/55">分类: {item.category}</span>
                  )}
                  {!item.titleZh && (
                    <span className="text-amber-700">缺中文</span>
                  )}
                  {!item.titleEn && (
                    <span className="text-amber-700">缺英文</span>
                  )}
                </div>

                <div className="font-medium text-sm text-[#1a1d21] truncate">
                  {item.titleZh || item.titleEn}
                  {item.titleZh && item.titleEn && (
                    <span className="text-[#1a1d21]/45 font-normal ml-2">/ {item.titleEn}</span>
                  )}
                </div>

                <div className="text-[11px] font-mono text-[#1a1d21]/45 flex flex-wrap gap-x-4 gap-y-1">
                  <span>slug: {item.slug}</span>
                  {item.videoUrl && <span>含视频外链</span>}
                  {item.coverImageUrl && <span>含封面图</span>}
                  {item.publishAt && <span>定时发布: {new Date(item.publishAt).toLocaleString()}</span>}
                  {item.expireAt && <span>定时过期: {new Date(item.expireAt).toLocaleString()}</span>}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 text-xs">
                {item.status !== 'published' ? (
                  <button
                    type="button"
                    onClick={() => handleQuickStatus(item, 'published')}
                    className="border border-emerald-800/30 text-emerald-800 px-2.5 py-1 hover:bg-emerald-900/5 cursor-pointer"
                  >
                    发布
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleQuickStatus(item, 'archived')}
                    className="border border-[#1a1d21]/20 text-[#1a1d21]/70 px-2.5 py-1 hover:bg-[#1a1d21]/5 cursor-pointer"
                  >
                    下线
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setForm(itemToForm(item));
                    setFormError(null);
                    setEditorOpen(true);
                  }}
                  className="border border-[#1a1d21]/20 px-2.5 py-1 hover:bg-[#1a1d21]/5 cursor-pointer"
                >
                  编辑
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(item)}
                  className="border border-[#a43d27]/30 text-[#a43d27] px-2.5 py-1 hover:bg-[#a43d27]/5 cursor-pointer"
                >
                  删除
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Modal Editor */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-[#1a1d21]/20 w-full max-w-3xl max-h-[90vh] overflow-y-auto p-6 sm:p-8 space-y-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-[#1a1d21]/10 pb-3">
              <h2 className="font-serif-editorial text-xl">
                {form.id ? '编辑内容' : '新建内容'}
              </h2>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="text-xs font-mono uppercase tracking-[0.12em] text-[#1a1d21]/60 hover:text-[#1a1d21] cursor-pointer"
              >
                关闭 ✕
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="space-y-1 block">
                  <span className="font-mono uppercase text-[10px] text-[#1a1d21]/65">内容类型</span>
                  <select
                    value={form.contentType}
                    onChange={(e) =>
                      setForm({ ...form, contentType: e.target.value as SiteContentType })
                    }
                    className="w-full border border-[#1a1d21]/20 px-2.5 py-2 bg-white"
                  >
                    <option value="notice">notice（顶部公告）</option>
                    <option value="guide">guide（知识讲解）</option>
                    <option value="promo">promo（首页宣传）</option>
                  </select>
                </label>

                <label className="space-y-1 block">
                  <span className="font-mono uppercase text-[10px] text-[#1a1d21]/65">发布状态</span>
                  <select
                    value={form.status}
                    onChange={(e) =>
                      setForm({ ...form, status: e.target.value as SiteContentStatus })
                    }
                    className="w-full border border-[#1a1d21]/20 px-2.5 py-2 bg-white"
                  >
                    <option value="published">published（已发布）</option>
                    <option value="draft">draft（草稿）</option>
                    <option value="archived">archived（已下线）</option>
                  </select>
                </label>

                <label className="space-y-1 block">
                  <span className="font-mono uppercase text-[10px] text-[#1a1d21]/65">分类标签（可选）</span>
                  <input
                    type="text"
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    placeholder="如 bazi / iching / update"
                    className="w-full border border-[#1a1d21]/20 px-2.5 py-2"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <label className="space-y-1 block">
                  <span className="font-mono uppercase text-[10px] text-[#1a1d21]/65">Slug（留空自动生成）</span>
                  <input
                    type="text"
                    value={form.slug}
                    onChange={(e) => setForm({ ...form, slug: e.target.value })}
                    placeholder="true-solar-time-intro"
                    className="w-full border border-[#1a1d21]/20 px-2.5 py-2"
                  />
                </label>

                <label className="space-y-1 block">
                  <span className="font-mono uppercase text-[10px] text-[#1a1d21]/65">排序权重（越小越靠前）</span>
                  <input
                    type="number"
                    value={form.sortOrder}
                    onChange={(e) => setForm({ ...form, sortOrder: Number(e.target.value) })}
                    className="w-full border border-[#1a1d21]/20 px-2.5 py-2"
                  />
                </label>

                <label className="flex items-center gap-2 py-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.isPinned}
                    onChange={(e) => setForm({ ...form, isPinned: e.target.checked })}
                  />
                  <span>置顶展示</span>
                </label>
              </div>

              {/* Bilingual titles */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#1a1d21]/10">
                <label className="space-y-1 block">
                  <span className="font-mono uppercase text-[10px] text-[#1a1d21]/65">中文标题</span>
                  <input
                    type="text"
                    value={form.titleZh}
                    onChange={(e) => setForm({ ...form, titleZh: e.target.value })}
                    placeholder="中英文至少填写一项"
                    className="w-full border border-[#1a1d21]/20 px-2.5 py-2"
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="font-mono uppercase text-[10px] text-[#1a1d21]/65">英文标题</span>
                  <input
                    type="text"
                    value={form.titleEn}
                    onChange={(e) => setForm({ ...form, titleEn: e.target.value })}
                    placeholder="English title (optional fallback)"
                    className="w-full border border-[#1a1d21]/20 px-2.5 py-2"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 block">
                  <span className="font-mono uppercase text-[10px] text-[#1a1d21]/65">中文摘要</span>
                  <textarea
                    rows={2}
                    value={form.summaryZh}
                    onChange={(e) => setForm({ ...form, summaryZh: e.target.value })}
                    className="w-full border border-[#1a1d21]/20 px-2.5 py-2"
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="font-mono uppercase text-[10px] text-[#1a1d21]/65">英文摘要</span>
                  <textarea
                    rows={2}
                    value={form.summaryEn}
                    onChange={(e) => setForm({ ...form, summaryEn: e.target.value })}
                    className="w-full border border-[#1a1d21]/20 px-2.5 py-2"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 block">
                  <span className="font-mono uppercase text-[10px] text-[#1a1d21]/65">中文正文（支持 Markdown）</span>
                  <textarea
                    rows={6}
                    value={form.bodyZh}
                    onChange={(e) => setForm({ ...form, bodyZh: e.target.value })}
                    placeholder="支持 # 标题、**加粗**、列表、![图](url)、[链接](url)"
                    className="w-full border border-[#1a1d21]/20 px-2.5 py-2 font-mono"
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="font-mono uppercase text-[10px] text-[#1a1d21]/65">英文正文（Markdown）</span>
                  <textarea
                    rows={6}
                    value={form.bodyEn}
                    onChange={(e) => setForm({ ...form, bodyEn: e.target.value })}
                    placeholder="Markdown supported"
                    className="w-full border border-[#1a1d21]/20 px-2.5 py-2 font-mono"
                  />
                </label>
              </div>

              {/* Media & CTA */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#1a1d21]/10">
                <label className="space-y-1 block">
                  <span className="font-mono uppercase text-[10px] text-[#1a1d21]/65">封面图片外链（http/https）</span>
                  <input
                    type="url"
                    value={form.coverImageUrl}
                    onChange={(e) => setForm({ ...form, coverImageUrl: e.target.value })}
                    placeholder="https://..."
                    className="w-full border border-[#1a1d21]/20 px-2.5 py-2"
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="font-mono uppercase text-[10px] text-[#1a1d21]/65">
                    视频外链（MP4 / YouTube / Bilibili）
                  </span>
                  <input
                    type="url"
                    value={form.videoUrl}
                    onChange={(e) => setForm({ ...form, videoUrl: e.target.value })}
                    placeholder="https://..."
                    className="w-full border border-[#1a1d21]/20 px-2.5 py-2"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="space-y-1 block">
                  <span className="font-mono uppercase text-[10px] text-[#1a1d21]/65">行动按钮中文文案</span>
                  <input
                    type="text"
                    value={form.ctaLabelZh}
                    onChange={(e) => setForm({ ...form, ctaLabelZh: e.target.value })}
                    placeholder="如：立即排盘"
                    className="w-full border border-[#1a1d21]/20 px-2.5 py-2"
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="font-mono uppercase text-[10px] text-[#1a1d21]/65">行动按钮英文文案</span>
                  <input
                    type="text"
                    value={form.ctaLabelEn}
                    onChange={(e) => setForm({ ...form, ctaLabelEn: e.target.value })}
                    placeholder="e.g. Cast Now"
                    className="w-full border border-[#1a1d21]/20 px-2.5 py-2"
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="font-mono uppercase text-[10px] text-[#1a1d21]/65">跳转链接（站内 / 或 https）</span>
                  <input
                    type="text"
                    value={form.ctaUrl}
                    onChange={(e) => setForm({ ...form, ctaUrl: e.target.value })}
                    placeholder="/iching 或 https://..."
                    className="w-full border border-[#1a1d21]/20 px-2.5 py-2"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 block">
                  <span className="font-mono uppercase text-[10px] text-[#1a1d21]/65">定时上线时间（可选）</span>
                  <input
                    type="datetime-local"
                    value={form.publishAt}
                    onChange={(e) => setForm({ ...form, publishAt: e.target.value })}
                    className="w-full border border-[#1a1d21]/20 px-2.5 py-2"
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="font-mono uppercase text-[10px] text-[#1a1d21]/65">定时过期时间（可选）</span>
                  <input
                    type="datetime-local"
                    value={form.expireAt}
                    onChange={(e) => setForm({ ...form, expireAt: e.target.value })}
                    className="w-full border border-[#1a1d21]/20 px-2.5 py-2"
                  />
                </label>
              </div>

              {formError && <p className="text-xs text-[#a43d27]">{formError}</p>}

              <div className="flex justify-end gap-3 pt-3 border-t border-[#1a1d21]/10">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="border border-[#1a1d21]/20 px-4 py-2 cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="surface-ink-button text-white px-5 py-2 font-mono uppercase tracking-[0.12em] cursor-pointer disabled:opacity-50"
                >
                  {saving ? '保存中...' : '保存并发布'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
