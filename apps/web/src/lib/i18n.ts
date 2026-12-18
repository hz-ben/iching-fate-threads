export type Locale = 'en' | 'zh';

export const DEFAULT_LOCALE: Locale = 'en';
export const LOCALE_COOKIE_NAME = 'iching_locale';
export const FREE_PROMPT_BASE_VERSION = 'free-v1.0.0';

export function normalizeLocale(input: unknown): Locale | null {
  if (typeof input !== 'string') return null;
  const v = input.trim().toLowerCase();
  if (v === 'zh' || v.startsWith('zh-') || v.startsWith('zh_')) return 'zh';
  if (v === 'en' || v.startsWith('en-') || v.startsWith('en_')) return 'en';
  return null;
}

function parseCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

/**
 * Resolve locale purely from an HTTP Request (body -> ?lang= -> iching_locale cookie -> 'en').
 * Does not call next/headers cookies(), making it safe inside both Next routes and Vitest unit tests.
 */
export function getLocaleFromRequest(req: Request, bodyLocale?: unknown): Locale {
  const fromBody = normalizeLocale(bodyLocale);
  if (fromBody) return fromBody;

  try {
    const url = new URL(req.url);
    const fromQuery = normalizeLocale(url.searchParams.get('lang'));
    if (fromQuery) return fromQuery;
  } catch {
    // Ignore malformed relative URLs
  }

  const cookieVal = parseCookieValue(req.headers.get('cookie'), LOCALE_COOKIE_NAME);
  const fromCookie = normalizeLocale(cookieVal);
  if (fromCookie) return fromCookie;

  return DEFAULT_LOCALE;
}

/**
 * Server Component / Route helper using Next.js cookies().
 */
export async function getServerLocale(): Promise<Locale> {
  try {
    const { cookies } = await import('next/headers');
    const store = await cookies();
    const val = store.get(LOCALE_COOKIE_NAME)?.value;
    return normalizeLocale(val) ?? DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

export function getFreePromptVersion(locale: Locale): string {
  return `${FREE_PROMPT_BASE_VERSION}:${locale}`;
}

export function localeFromPromptVersion(promptVersion?: string | null): Locale {
  if (typeof promptVersion === 'string' && promptVersion.endsWith(':zh')) {
    return 'zh';
  }
  return 'en';
}

export const ELEMENT_ZH: Record<'Wood' | 'Fire' | 'Earth' | 'Metal' | 'Water', string> = {
  Wood: '木',
  Fire: '火',
  Earth: '土',
  Metal: '金',
  Water: '水',
};

export const STEM_ELEMENT_ZH: Record<string, string> = {
  甲: '木',
  乙: '木',
  丙: '火',
  丁: '火',
  戊: '土',
  己: '土',
  庚: '金',
  辛: '金',
  壬: '水',
  癸: '水',
};

export const ZODIAC_EN_TO_ZH: Record<string, string> = {
  Rat: '鼠',
  Ox: '牛',
  Tiger: '虎',
  Rabbit: '兔',
  Dragon: '龙',
  Snake: '蛇',
  Horse: '马',
  Goat: '羊',
  Monkey: '猴',
  Rooster: '鸡',
  Dog: '狗',
  Pig: '猪',
};

export function formatZodiac(enName: string, locale: Locale): string {
  if (locale === 'zh') {
    return ZODIAC_EN_TO_ZH[enName] ?? enName;
  }
  return enName;
}
