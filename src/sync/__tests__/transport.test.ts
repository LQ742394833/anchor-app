import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SyncError } from '@/app-types';
import {
  CapacitorTransport,
  DirectTransport,
  ProxyTransport,
  createTransport,
} from '../transport';

/** 测试用 fetch 桩：记录调用参数并返回可定制响应 */
interface FetchCall {
  url: string;
  init: RequestInit;
}

function stubFetch(status: number, body: unknown, headers: Record<string, string> = {}) {
  const calls: FetchCall[] = [];
  const fn = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return {
      status,
      ok: status >= 200 && status < 300,
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
      headers: {
        forEach: (cb: (value: string, key: string) => void) => {
          for (const [k, v] of Object.entries(headers)) cb(v, k);
        },
      },
    } as unknown as Response;
  });
  vi.stubGlobal('fetch', fn);
  return calls;
}

/** 注入 Capacitor 原生环境与 CapacitorHttp 桩 */
function stubCapacitor() {
  const calls: Array<{ url: string; method: string; headers?: Record<string, string>; data?: unknown }> = [];
  const capHttp = {
    request: vi.fn(async (opts: { url: string; method: string; headers?: Record<string, string>; data?: unknown }) => {
      calls.push(opts);
      return { status: 200, data: { ok: true }, headers: { 'X-RateLimit-Remaining': '42' } };
    }),
  };
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => true,
    Plugins: { CapacitorHttp: capHttp },
  });
  return calls;
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createTransport 按数据源分流', () => {
  it('未指定数据源（或 gitee）在浏览器环境走同源代理', () => {
    const t = createTransport();
    expect(t).toBeInstanceOf(ProxyTransport);
    expect(t.kind).toBe('proxy');
  });

  it('github 走直连通道，基地址为 api.github.com', async () => {
    const calls = stubFetch(200, { ok: true });
    const t = createTransport('github');
    expect(t).toBeInstanceOf(DirectTransport);
    expect(t.kind).toBe('direct');
    await t.request({ method: 'GET', path: 'repos/a/b' });
    expect(calls[0].url).toBe('https://api.github.com/repos/a/b');
  });

  it('gitlab 走直连通道，基地址为 gitlab.com/api/v4', async () => {
    const calls = stubFetch(200, { ok: true });
    await createTransport('gitlab').request({ method: 'GET', path: 'projects/1' });
    expect(calls[0].url).toBe('https://gitlab.com/api/v4/projects/1');
  });

  it('gitee 在 Capacitor 原生环境走原生直连', () => {
    stubCapacitor();
    const t = createTransport('gitee');
    expect(t).toBeInstanceOf(CapacitorTransport);
    expect(t.kind).toBe('capacitor');
  });
});

describe('DirectTransport', () => {
  it('合并自定义认证头并覆盖默认头', async () => {
    const calls = stubFetch(200, { ok: true });
    const t = new DirectTransport('https://api.github.com/', 'GitHub');
    await t.request({
      method: 'PUT',
      path: 'repos/a/b/contents/x.json',
      headers: { Authorization: 'Bearer secret', Accept: 'application/vnd.github+json' },
      body: { message: 'm' },
    });
    const init = calls[0].init;
    expect(init.method).toBe('PUT');
    expect(init.headers).toEqual({
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      Authorization: 'Bearer secret',
    });
    expect(init.body).toBe(JSON.stringify({ message: 'm' }));
  });

  it('拼装查询串并忽略空值', async () => {
    const calls = stubFetch(200, { ok: true });
    const t = new DirectTransport('https://gitlab.com/api/v4/', 'GitLab');
    await t.request({
      method: 'GET',
      path: 'projects/x/repository/tree',
      query: { page: '2', per_page: undefined, q: '' },
    });
    expect(calls[0].url).toBe('https://gitlab.com/api/v4/projects/x/repository/tree?page=2');
  });

  it('响应头统一转为小写键，供限流判断使用', async () => {
    stubFetch(403, { message: 'rate limit' }, { 'X-RateLimit-Remaining': '0' });
    const t = new DirectTransport('https://api.github.com/', 'GitHub');
    const resp = await t.request({ method: 'GET', path: 'user' });
    expect(resp.ok).toBe(false);
    expect(resp.headers?.['x-ratelimit-remaining']).toBe('0');
  });

  it('原生环境改走 CapacitorHttp，并透传请求头', async () => {
    const calls = stubCapacitor();
    const t = new DirectTransport('https://api.github.com/', 'GitHub');
    const resp = await t.request({
      method: 'GET',
      path: 'user',
      headers: { Authorization: 'Bearer secret' },
    });
    expect(calls[0].url).toBe('https://api.github.com/user');
    expect(calls[0].headers?.Authorization).toBe('Bearer secret');
    expect(resp.status).toBe(200);
    expect(resp.headers?.['x-ratelimit-remaining']).toBe('42');
  });

  it('原生插件缺失时抛 network 类型 SyncError', async () => {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true });
    const t = new DirectTransport('https://api.github.com/', 'GitHub');
    await expect(t.request({ method: 'GET', path: 'user' })).rejects.toMatchObject({
      code: 'network',
    });
  });

  it('fetch 抛错时转换为 network 类型 SyncError', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('boom'))));
    const t = new DirectTransport('https://api.github.com/', 'GitHub');
    const err = await t.request({ method: 'GET', path: 'user' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SyncError);
    expect((err as SyncError).code).toBe('network');
    expect((err as SyncError).message).toContain('boom');
  });
});

describe('ProxyTransport', () => {
  it('Gitee 路径仍走 /api/gitee 同源代理并附带 access_token', async () => {
    const calls = stubFetch(200, { ok: true });
    const t = new ProxyTransport();
    await t.request({
      method: 'GET',
      path: 'repos/a/b',
      query: { access_token: 'tok' },
    });
    expect(calls[0].url).toBe('/api/gitee/repos/a/b?access_token=tok');
  });
});
