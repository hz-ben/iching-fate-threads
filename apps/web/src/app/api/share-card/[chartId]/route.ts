import { resolveActorFromRequest } from '@/lib/access/actor';
import { canReadChart } from '@/lib/access/ownership';
import { buildDeterministicFreeProfile } from '@/lib/free-profile-gen';
import { formatZodiac, getFreePromptVersion, getLocaleFromRequest, STEM_ELEMENT_ZH, type Locale } from '@/lib/i18n';
import { getBaziChartById, getCachedFreeProfile } from '@/lib/store';

export const runtime = 'nodejs';

function escapeXml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function wrapText(text: string, maxChars: number, locale: Locale): string[] {
  if (locale === 'zh') {
    const lines: string[] = [];
    for (let i = 0; i < text.length; i += maxChars) {
      lines.push(text.slice(i, i + maxChars));
    }
    return lines.slice(0, 3);
  }
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length <= maxChars) {
      cur = (cur + ' ' + w).trim();
    } else {
      if (cur) lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3);
}

export async function GET(
  req: Request,
  context: { params: Promise<{ chartId: string }> },
) {
  const { chartId } = await context.params;
  const actor = await resolveActorFromRequest(req);
  const stored = await getBaziChartById(chartId);
  if (!stored || !canReadChart(actor, stored)) {
    return new Response('Not found', { status: 404 });
  }

  const chart = stored.chartSnapshot;
  if (!chart.dayMaster || !chart.visibleElementCounts) {
    return new Response('Share card unavailable for blocked chart', { status: 400 });
  }
  const locale = getLocaleFromRequest(req);
  const freeProfile = await getCachedFreeProfile(
    stored.chartFingerprint,
    getFreePromptVersion(locale),
  );
  const fallbackProfile =
    freeProfile?.profileContent ??
    buildDeterministicFreeProfile(chart, stored.evidenceSnapshot, locale);

  // Strictly PII-free: NO birth date, NO birth time, NO city name!
  const title =
    locale === 'zh'
      ? escapeXml(`${chart.dayMaster.stemZh}${STEM_ELEMENT_ZH[chart.dayMaster.stemZh] ?? ''}日主 · 生肖${formatZodiac(chart.zodiac.lunarNewYearZodiac, 'zh')}`)
      : escapeXml(`${chart.dayMaster.stemEn} · Year of the ${chart.zodiac.lunarNewYearZodiac}`);

  const quoteLines = wrapText(
    fallbackProfile.shareCardQuote,
    locale === 'zh' ? 24 : 48,
    locale,
  );
  const counts = chart.visibleElementCounts;
  const elementsLine =
    locale === 'zh'
      ? escapeXml(
          `明面五行（共 ${chart.visibleCharacters} 字）：木 ${counts.Wood} · 火 ${counts.Fire} · 土 ${counts.Earth} · 金 ${counts.Metal} · 水 ${counts.Water}`,
        )
      : escapeXml(
          `Visible (${chart.visibleCharacters} chars): Wood ${counts.Wood} · Fire ${counts.Fire} · Earth ${counts.Earth} · Metal ${counts.Metal} · Water ${counts.Water}`,
        );

  const kicker =
    locale === 'zh'
      ? '五行结构画像 · 东方文化自我反思'
      : 'FIVE ELEMENTS PROFILE · CULTURAL SELF-REFLECTION';
  const footerNote =
    locale === 'zh'
      ? '隐私保护分享卡 · 不包含出生日期、时刻与城市地点'
      : 'Privacy-safe card · No birth date, time, or location included';

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="900" height="470" viewBox="0 0 900 470">
  <rect width="900" height="470" rx="20" fill="#103d36"/>
  <rect x="24" y="24" width="852" height="422" rx="14" fill="none" stroke="#dcc18e" stroke-opacity="0.45" stroke-width="1.5"/>
  <text x="56" y="76" fill="#e7cb9c" font-family="system-ui, -apple-system, sans-serif" font-size="14" font-weight="600" letter-spacing="3">${escapeXml(kicker)}</text>
  <text x="56" y="136" fill="#fffaf0" font-family="Georgia, serif" font-size="34" font-weight="700">${title}</text>
  ${quoteLines
    .map(
      (line, idx) =>
        `<text x="56" y="${200 + idx * 36}" fill="#e0ede6" font-family="system-ui, -apple-system, sans-serif" font-size="22">${idx === 0 ? '“' : ''}${escapeXml(line)}${idx === quoteLines.length - 1 ? '”' : ''}</text>`,
    )
    .join('\n  ')}
  <rect x="56" y="328" width="788" height="58" rx="8" fill="#164d44"/>
  <text x="76" y="363" fill="#fffaf0" font-family="system-ui, -apple-system, sans-serif" font-size="17">${elementsLine}</text>
  <text x="56" y="420" fill="#a8c3b8" font-family="system-ui, -apple-system, sans-serif" font-size="13">${escapeXml(footerNote)}</text>
</svg>`;

  return new Response(svg, {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'private, max-age=3600',
    },
  });
}
