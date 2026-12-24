import { afterEach, describe, expect, it, vi } from 'vitest';
import { getShareUrl, isIOSDevice, shareAppLink } from '@/lib/share';

/** 构造并注入 navigator / window 的最小替身 */
function stubEnv(opts: {
  ua: string;
  maxTouchPoints?: number;
  search?: string;
  storedCode?: string;
  share?: (data: { title?: string; text?: string; url?: string }) => Promise<void>;
}) {
  const store = new Map<string, string>();
  if (opts.storedCode) store.set('anchor_sharecode_v1', opts.storedCode);
  vi.stubGlobal('navigator', {
    userAgent: opts.ua,
    maxTouchPoints: opts.maxTouchPoints ?? 0,
    share: opts.share,
    clipboard: { writeText: async () => {} },
  });
  vi.stubGlobal('window', {
    isSecureContext: true,
    location: { origin: 'https://anchor-mobile.example.com', search: opts.search ?? '' },
    localStorage: { getItem: (k: string) => store.get(k) ?? null },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('isIOSDevice', () => {
  it('识别 iPhone / iPad，非 iOS 返回 false', () => {
    stubEnv({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' });
    expect(isIOSDevice()).toBe(true);
    stubEnv({ ua: 'Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X)' });
    expect(isIOSDevice()).toBe(true);
    stubEnv({ ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 8)' });
    expect(isIOSDevice()).toBe(false);
  });

  it('iPadOS 桌面模式（Macintosh UA + 多点触控）识别为 iOS', () => {
    stubEnv({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 });
    expect(isIOSDevice()).toBe(true);
    stubEnv({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 });
    expect(isIOSDevice()).toBe(false);
  });
});

describe('getShareUrl', () => {
  it('优先取地址栏 sharecode，缺失时回退本地缓存', () => {
    stubEnv({ ua: 'iPhone', search: '?sharecode=ABC123' });
    expect(getShareUrl()).toBe('https://anchor-mobile.example.com/?sharecode=ABC123');
    stubEnv({ ua: 'iPhone', search: '', storedCode: 'CACHED99' });
    expect(getShareUrl()).toBe('https://anchor-mobile.example.com/?sharecode=CACHED99');
    stubEnv({ ua: 'iPhone', search: '' });
    expect(getShareUrl()).toBe('https://anchor-mobile.example.com/');
  });
});

describe('shareAppLink', () => {
  it('支持 Web Share API 时走系统分享面板', async () => {
    const share = vi.fn(async () => {});
    stubEnv({ ua: 'iPhone', search: '?sharecode=ABC', share });
    const res = await shareAppLink();
    expect(res).toEqual({ ok: true, mode: 'share' });
    expect(share).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://anchor-mobile.example.com/?sharecode=ABC' }),
    );
  });

  it('用户取消分享面板返回失败且不走复制回退', async () => {
    const share = vi.fn(async () => {
      throw new DOMException('cancelled', 'AbortError');
    });
    stubEnv({ ua: 'iPhone', search: '?sharecode=ABC', share });
    const res = await shareAppLink();
    expect(res).toEqual({ ok: false, mode: 'share' });
  });

  it('不支持分享时回退为复制链接', async () => {
    stubEnv({ ua: 'iPhone', search: '?sharecode=ABC' });
    const res = await shareAppLink();
    expect(res).toEqual({ ok: true, mode: 'copy' });
  });
});
