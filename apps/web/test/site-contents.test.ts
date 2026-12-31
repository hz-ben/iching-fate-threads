import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DELETE as deleteContent, PATCH as patchContent } from '@/app/api/ops/content/[id]/route';
import { GET as listOpsContents, POST as createOpsContent } from '@/app/api/ops/content/route';
import { SimpleMarkdown } from '@/components/SimpleMarkdown';
import {
  parseVideoEmbed,
  resolveLocalizedContent,
  sanitizeContentUrl,
  sanitizeExternalHttpUrl,
} from '@/lib/content-i18n';
import {
  __resetSiteContentMemoryForTests,
  createSiteContent,
  getActiveSiteContentBySlug,
  listActiveSiteContents,
} from '@/lib/content-store';

describe('site contents store, i18n fallback, media parsing & ops API', () => {
  const prevSecret = process.env.OPS_ADMIN_SECRET;
  const prevDbUrl = process.env.DATABASE_URL;

  beforeEach(() => {
    delete process.env.DATABASE_URL;
    process.env.OPS_ADMIN_SECRET = 'test-ops-secret-12345';
    __resetSiteContentMemoryForTests();
  });

  afterEach(() => {
    if (prevSecret === undefined) delete process.env.OPS_ADMIN_SECRET;
    else process.env.OPS_ADMIN_SECRET = prevSecret;
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
  });

  it('resolves localized content and falls back to the available language when one is missing', async () => {
    const zhOnly = await createSiteContent({
      contentType: 'guide',
      status: 'published',
      titleZh: '真太阳时排盘原理',
      summaryZh: '为什么经度会影响出生时辰',
      bodyZh: '正文内容',
      ctaLabelZh: '立即排盘',
      ctaUrl: '/',
    });

    const enView = resolveLocalizedContent(zhOnly, 'en');
    expect(enView.title).toBe('真太阳时排盘原理');
    expect(enView.summary).toBe('为什么经度会影响出生时辰');
    expect(enView.isFallbackLocale).toBe(true);
    expect(enView.resolvedLocale).toBe('zh');

    const zhView = resolveLocalizedContent(zhOnly, 'zh');
    expect(zhView.isFallbackLocale).toBe(false);
    expect(zhView.resolvedLocale).toBe('zh');
  });

  it('parses YouTube, Bilibili, and direct video URLs safely while rejecting unsafe schemes', () => {
    expect(parseVideoEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual({
      kind: 'iframe',
      provider: 'youtube',
      src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    });
    expect(parseVideoEmbed('https://youtu.be/dQw4w9WgXcQ')).toEqual({
      kind: 'iframe',
      provider: 'youtube',
      src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    });
    expect(parseVideoEmbed('https://www.bilibili.com/video/BV1xx411c7mD')).toEqual({
      kind: 'iframe',
      provider: 'bilibili',
      src: 'https://player.bilibili.com/player.html?bvid=BV1xx411c7mD&high_quality=1&autoplay=0',
    });
    expect(parseVideoEmbed('https://cdn.example.com/intro.mp4')).toEqual({
      kind: 'video',
      src: 'https://cdn.example.com/intro.mp4',
    });

    expect(parseVideoEmbed('javascript:alert(1)')).toBeNull();
    expect(sanitizeExternalHttpUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeContentUrl('//evil.example.com')).toBeNull();
    expect(sanitizeContentUrl('/guides/intro')).toBe('/guides/intro');
  });

  it('filters active contents by status, publishAt, expireAt, and orders by pinned + sortOrder', async () => {
    const now = new Date('2026-12-30T12:00:00Z');
    await createSiteContent({
      contentType: 'notice',
      status: 'draft',
      titleZh: '草稿公告',
    });
    await createSiteContent({
      contentType: 'notice',
      status: 'published',
      titleZh: '未来定时公告',
      publishAt: '2026-12-31T00:00:00Z',
    });
    await createSiteContent({
      contentType: 'notice',
      status: 'published',
      titleZh: '已过期公告',
      expireAt: '2026-12-29T00:00:00Z',
    });
    const normal = await createSiteContent({
      contentType: 'notice',
      status: 'published',
      titleZh: '普通公告',
      sortOrder: 1,
    });
    const pinned = await createSiteContent({
      contentType: 'notice',
      status: 'published',
      titleZh: '置顶公告',
      isPinned: true,
      sortOrder: 10,
    });

    const active = await listActiveSiteContents({ contentType: 'notice', now });
    expect(active.map((x) => x.id)).toEqual([pinned.id, normal.id]);

    const bySlug = await getActiveSiteContentBySlug(pinned.slug, now);
    expect(bySlug?.id).toBe(pinned.id);
  });

  it('enforces ops auth and supports CRUD via /api/ops/content', async () => {
    const unauth = await listOpsContents(new Request('http://localhost/api/ops/content'));
    expect(unauth.status).toBe(403);

    const createRes = await createOpsContent(
      new Request('http://localhost/api/ops/content', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-ops-secret': 'test-ops-secret-12345',
        },
        body: JSON.stringify({
          contentType: 'promo',
          status: 'published',
          titleZh: '冬至专题',
          titleEn: 'Winter Solstice Special',
          ctaUrl: '/iching',
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const createdJson = (await createRes.json()) as { item: { id: string; status: string } };
    expect(createdJson.item.status).toBe('published');

    const patchRes = await patchContent(
      new Request(`http://localhost/api/ops/content/${createdJson.item.id}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          'x-ops-secret': 'test-ops-secret-12345',
        },
        body: JSON.stringify({ status: 'archived', isPinned: true }),
      }),
      { params: Promise.resolve({ id: createdJson.item.id }) },
    );
    expect(patchRes.status).toBe(200);
    const patchedJson = (await patchRes.json()) as { item: { status: string; isPinned: boolean } };
    expect(patchedJson.item.status).toBe('archived');
    expect(patchedJson.item.isPinned).toBe(true);

    const activePromos = await listActiveSiteContents({ contentType: 'promo' });
    expect(activePromos).toHaveLength(0);

    const delRes = await deleteContent(
      new Request(`http://localhost/api/ops/content/${createdJson.item.id}`, {
        method: 'DELETE',
        headers: { 'x-ops-secret': 'test-ops-secret-12345' },
      }),
      { params: Promise.resolve({ id: createdJson.item.id }) },
    );
    expect(delRes.status).toBe(200);

    const listRes = await listOpsContents(
      new Request('http://localhost/api/ops/content', {
        headers: { 'x-ops-secret': 'test-ops-secret-12345' },
      }),
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { items: unknown[] };
    expect(listJson.items).toHaveLength(0);
  });

  it('renders SimpleMarkdown with bare blockquote > and #no-space lines without hanging', () => {
    const md = [
      '# 甲木日主 2027 年丁未年运势',
      '> 标签：甲木、丁未年',
      '>',
      '> 本文为原文观点的提炼整理。',
      '#无空格井号',
      '普通段落 **加粗**',
    ].join('\n');

    const html = renderToStaticMarkup(SimpleMarkdown({ content: md }));
    expect(html).toContain('甲木日主 2027 年丁未年运势');
    expect(html).toContain('标签：甲木、丁未年');
    expect(html).toContain('本文为原文观点的提炼整理。');
    expect(html).toContain('#无空格井号');
  });

  it('renders Markdown tables and horizontal rules in SimpleMarkdown', () => {
    const md = [
      '| 月份 | 运势 | 建议 |',
      '| :--- | :---: | ---: |',
      '| 正月 | **平稳** | 蓄力 |',
      '| 二月 | 上升 | 推进 |',
      '---',
      '后续段落',
    ].join('\n');

    const html = renderToStaticMarkup(SimpleMarkdown({ content: md }));
    expect(html).toContain('<table');
    expect(html).toContain('<th');
    expect(html).toContain('月份');
    expect(html).toContain('<strong');
    expect(html).toContain('平稳');
    expect(html).toContain('<hr');
    expect(html).toContain('后续段落');
  });
});
