import { describe, expect, it, vi } from 'vitest';
import { getDictionary } from '@/lib/dict';

const redirectMock = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});

vi.mock('next/navigation', () => ({
  redirect: (url: string) => redirectMock(url),
}));

import SettingRedirectPage from '@/app/setting/page';

describe('/setting compatibility redirect & nav dictionary', () => {
  it('redirects bare /setting to /account', async () => {
    redirectMock.mockClear();
    await expect(
      SettingRedirectPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toThrow('NEXT_REDIRECT:/account');
    expect(redirectMock).toHaveBeenCalledWith('/account');
  });

  it('preserves topup_order_id and demo_topup query params on redirect', async () => {
    redirectMock.mockClear();
    await expect(
      SettingRedirectPage({
        searchParams: Promise.resolve({
          topup_order_id: 'topup_123',
          demo_topup: '1',
        }),
      }),
    ).rejects.toThrow('NEXT_REDIRECT:/account?topup_order_id=topup_123&demo_topup=1');
    expect(redirectMock).toHaveBeenCalledWith('/account?topup_order_id=topup_123&demo_topup=1');
  });

  it('preserves repeated multi-value query params on redirect', async () => {
    redirectMock.mockClear();
    await expect(
      SettingRedirectPage({
        searchParams: Promise.resolve({
          tag: ['a', 'b'],
          ignored: undefined,
        }),
      }),
    ).rejects.toThrow('NEXT_REDIRECT:/account?tag=a&tag=b');
  });

  it('exposes Account and Profiles submenu labels in both zh and en dictionaries', () => {
    const en = getDictionary('en');
    const zh = getDictionary('zh');
    expect(en.nav.accountLink).toBe('Account');
    expect(en.nav.profilesLink).toBe('Profiles');
    expect(zh.nav.accountLink).toBe('账号');
    expect(zh.nav.profilesLink).toBe('档案');
  });
});
