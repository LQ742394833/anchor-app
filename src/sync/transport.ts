import { SyncError } from '@/app-types';

/**
 * HttpTransport 抽象层：把「同步协议逻辑」与「网络通道」解耦（PRD 3.2）。
 *
 * - 浏览器 / PWA 环境：`fetch` 同源 `/api/gitee/*`，由边缘函数无状态转发至 Gitee API v5（绕过 CORS）；
 * - Capacitor 原生环境：通过 `CapacitorHttp` 直连 `https://gitee.com/api/v5/*`，无需任何云端代理。
 *
 * 协作对象：`sync/gitee.ts` 的 GiteeClient 只依赖本文件的 `TransportRequest / TransportResponse`。
 */

/** 当前生效的网络通道类型 */
export type TransportKind = 'proxy' | 'capacitor';

/** 单次请求描述（path 为相对 API v5 根路径的片段） */
export interface TransportRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** 例如 `repos/owner/repo/branches/main` */
  path: string;
  /** 查询参数（undefined 值会被忽略） */
  query?: Record<string, string | undefined>;
  /** JSON 请求体 */
  body?: unknown;
}

/** 单次响应描述 */
export interface TransportResponse {
  status: number;
  ok: boolean;
  /** 已解析的 JSON 响应体（解析失败为 null） */
  data: unknown;
}

/** 网络传输接口 */
export interface HttpTransport {
  readonly kind: TransportKind;
  request(req: TransportRequest): Promise<TransportResponse>;
}

/** 检测是否运行在 Capacitor 原生容器中 */
function isCapacitorNative(): boolean {
  const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return !!cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform();
}

/** 拼装查询字符串 */
function buildQuery(query?: Record<string, string | undefined>): string {
  if (!query) return '';
  const usp = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') usp.set(key, value);
  }
  const s = usp.toString();
  return s ? `?${s}` : '';
}

/** 解析响应体：优先 JSON，失败回退纯文本包装，避免 204 等空响应抛错 */
async function readBody(resp: Response): Promise<unknown> {
  const text = await resp.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { message: text.slice(0, 300) };
  }
}

/**
 * 读取分享访问码（sharecode）：
 * 托管平台的分享链接依靠首次打开下发的 cookie 鉴权，但 iOS 主屏幕独立运行的 PWA
 * 可能与 Safari 隔离存储、且启动地址固定为 `/`（不带 query），导致接口被网关 403。
 * 这里把首次带 sharecode 打开时记下的值附加到同源代理请求上，作为兜底鉴权。
 */
function readSharecode(): string {
  if (typeof window === 'undefined') return '';
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('sharecode');
    if (fromUrl) {
      window.localStorage.setItem('anchor_sharecode_v1', fromUrl);
      return fromUrl;
    }
    return window.localStorage.getItem('anchor_sharecode_v1') || '';
  } catch {
    return '';
  }
}

/** 基于 fetch 的同源代理通道（PWA / 本地开发） */
export class ProxyTransport implements HttpTransport {
  readonly kind: TransportKind = 'proxy';

  async request(req: TransportRequest): Promise<TransportResponse> {
    // 仅在存在分享访问码时附加（本地开发无此参数，行为不变）
    const sharecode = readSharecode();
    const url = `/api/gitee/${req.path}${buildQuery({
      ...req.query,
      ...(sharecode ? { sharecode } : {}),
    })}`;
    let resp: Response;
    try {
      resp = await fetch(url, {
        method: req.method,
        headers: {
          Accept: 'application/json',
          ...(req.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
      });
    } catch (err) {
      throw new SyncError(
        'network',
        0,
        `网络请求失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const data = await readBody(resp);
    return { status: resp.status, ok: resp.ok, data };
  }
}

/** CapacitorHttp 插件的请求/响应形态（仅用到 request） */
interface CapacitorHttpLike {
  request: (opts: {
    url: string;
    method: string;
    headers?: Record<string, string>;
    data?: unknown;
  }) => Promise<{ status: number; data: unknown }>;
}

/**
 * 取得原生 CapacitorHttp 插件实例：
 * - Capacitor 7 中插件注册在 `globalThis.Capacitor.Plugins.CapacitorHttp`；
 * - 兼容旧版 / 注入形态直接暴露 `globalThis.CapacitorHttp` 的情况。
 */
function getCapacitorHttp(): CapacitorHttpLike | null {
  const g = globalThis as {
    CapacitorHttp?: CapacitorHttpLike;
    Capacitor?: { Plugins?: { CapacitorHttp?: CapacitorHttpLike } };
  };
  return g.Capacitor?.Plugins?.CapacitorHttp ?? g.CapacitorHttp ?? null;
}

/** 基于 CapacitorHttp 的原生直连通道（Android APK，无 CORS 限制） */
export class CapacitorTransport implements HttpTransport {
  readonly kind: TransportKind = 'capacitor';

  async request(req: TransportRequest): Promise<TransportResponse> {
    const url = `https://gitee.com/api/v5/${req.path}${buildQuery(req.query)}`;
    const capHttp = getCapacitorHttp();
    if (!capHttp) {
      throw new SyncError('network', 0, 'CapacitorHttp 插件不可用，无法直连 Gitee');
    }
    try {
      const resp = await capHttp.request({
        url,
        method: req.method,
        headers: {
          Accept: 'application/json',
          ...(req.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        data: req.body,
      });
      const data = typeof resp.data === 'string' ? safeParse(resp.data) : resp.data;
      return { status: resp.status, ok: resp.status >= 200 && resp.status < 300, data };
    } catch (err) {
      throw new SyncError(
        'network',
        0,
        `原生请求失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

function safeParse(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { message: text.slice(0, 300) };
  }
}

/**
 * 创建当前环境应使用的传输通道：
 * Capacitor 原生环境走直连；其余（浏览器 / PWA / 本地开发）走同源代理。
 */
export function createTransport(): HttpTransport {
  if (isCapacitorNative()) {
    return new CapacitorTransport();
  }
  return new ProxyTransport();
}
