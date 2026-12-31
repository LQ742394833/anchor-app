import { SYNC_PROVIDER_LABEL, SyncError, type SyncProvider } from '@/app-types';

/**
 * HttpTransport 抽象层：把「同步协议逻辑」与「网络通道」解耦（PRD 3.2）。
 *
 * 三家数据源通道策略：
 * - Gitee：浏览器 / PWA 走同源 `/api/gitee/*`（边缘函数无状态转发，绕过 CORS）；
 *   Capacitor 原生环境走 `CapacitorHttp` 直连 `https://gitee.com/api/v5/*`。
 * - GitHub / GitLab：官方 API 支持 CORS，浏览器与原生环境统一走直连 `DirectTransport`，
 *   基地址分别为 `https://api.github.com/` 与 `https://gitlab.com/api/v4/`。
 *
 * 协作对象：`sync/remote.ts` 工厂与各家客户端只依赖本文件的 `TransportRequest / TransportResponse`。
 */

/** 当前生效的网络通道类型：proxy 同源代理 / capacitor 原生直连 / direct 跨域直连 */
export type TransportKind = 'proxy' | 'capacitor' | 'direct';

/** 单次请求描述（path 为相对各数据源 API 根路径的片段） */
export interface TransportRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  /** 例如 `repos/owner/repo/branches/main`，相对所选数据源的 API base */
  path: string;
  /** 查询参数（undefined 与空串会被忽略） */
  query?: Record<string, string | undefined>;
  /**
   * 附加请求头（认证头由各家客户端自行拼装，例如 GitHub 的 `Authorization: Bearer`、
   * GitLab 的 `PRIVATE-TOKEN`）；与默认的 Accept / Content-Type 合并，同名时以本字段为准。
   */
  headers?: Record<string, string>;
  /** JSON 请求体 */
  body?: unknown;
  /** 响应解码模式：默认 json，下载 ZIP 归档等二进制内容时传 bytes 返回 Uint8Array */
  responseType?: 'json' | 'bytes';
}

/** 单次响应描述 */
export interface TransportResponse {
  status: number;
  ok: boolean;
  /** 已解析的 JSON 响应体（解析失败为 null） */
  data: unknown;
  /** 响应头（键统一小写；用于识别 GitHub 限流等场景，取不到时为空对象或省略） */
  headers?: Record<string, string>;
}

/** 网络传输接口 */
export interface HttpTransport {
  readonly kind: TransportKind;
  request(req: TransportRequest): Promise<TransportResponse>;
}

/** 各数据源 API 基地址（末尾带斜杠，与请求 path 直接拼接） */
const API_BASE: Record<SyncProvider, string> = {
  gitee: 'https://gitee.com/api/v5/',
  github: 'https://api.github.com/',
  gitlab: 'https://gitlab.com/api/v4/',
};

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

/** 根据 responseType 解析 fetch 响应：成功且为 bytes 返回 Uint8Array，错误态仍按 JSON/文本解析报错信息 */
async function readFetchResponseData(
  resp: Response,
  responseType?: 'json' | 'bytes',
): Promise<unknown> {
  if (responseType === 'bytes' && resp.ok) {
    return new Uint8Array(await resp.arrayBuffer());
  }
  return readBody(resp);
}

/** 将 Base64 字符串解码为 Uint8Array（CapacitorHttp 二进制响应转换用） */
function decodeBase64ToBytes(raw: string): Uint8Array {
  const binary = atob(raw.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** 解析 CapacitorHttp 响应体（bytes 模式下兼容 Uint8Array / ArrayBuffer / base64 字符串） */
function parseCapacitorData(
  raw: unknown,
  ok: boolean,
  responseType?: 'json' | 'bytes',
): unknown {
  if (responseType === 'bytes' && ok) {
    if (raw instanceof Uint8Array) return raw;
    if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
    if (typeof raw === 'string') return decodeBase64ToBytes(raw);
    return new Uint8Array(0);
  }
  return typeof raw === 'string' ? safeParse(raw) : raw;
}

function safeParse(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { message: text.slice(0, 300) };
  }
}

/** 把各类响应头对象归一化为小写键的普通对象 */
function normalizeResponseHeaders(input: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input || typeof input !== 'object') return out;
  const rec = input as Record<string, unknown>;
  for (const [key, value] of Object.entries(rec)) {
    if (typeof value === 'string') out[key.toLowerCase()] = value;
  }
  return out;
}

/** 合并默认请求头与调用方附加请求头，同名时附加头覆盖默认头 */
function mergeRequestHeaders(
  custom: Record<string, string> | undefined,
  hasBody: boolean,
): Record<string, string> {
  return {
    Accept: 'application/json',
    ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    ...(custom ?? {}),
  };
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

/** 基于 fetch 的同源代理通道（PWA / 本地开发，仅 Gitee 使用） */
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
        headers: mergeRequestHeaders(req.headers, req.body !== undefined),
        body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
      });
    } catch (err) {
      throw new SyncError(
        'network',
        0,
        `网络请求失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const data = await readFetchResponseData(resp, req.responseType);
    const headers: Record<string, string> = {};
    resp.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    return { status: resp.status, ok: resp.ok, data, headers };
  }
}

/** CapacitorHttp 插件的请求/响应形态（仅用到 request） */
interface CapacitorHttpLike {
  request: (opts: {
    url: string;
    method: string;
    headers?: Record<string, string>;
    data?: unknown;
    responseType?: 'arraybuffer' | 'blob' | 'json' | 'text' | 'document';
  }) => Promise<{ status: number; data: unknown; headers?: Record<string, string> }>;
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

/**
 * 直连通道：按注入的 base 直接访问各家官方 API。
 * - 浏览器 / PWA：走 `fetch`（GitHub 与 gitlab.com 的 API 均已放开 CORS）；
 * - Capacitor 原生环境：走 `CapacitorHttp`，无 CORS 限制。
 * 认证等附加请求头通过 `TransportRequest.headers` 传入。
 */
export class DirectTransport implements HttpTransport {
  readonly kind: TransportKind;
  protected readonly baseUrl: string;
  protected readonly providerLabel: string;

  constructor(
    baseUrl: string,
    providerLabel: string,
    kind: TransportKind = 'direct',
  ) {
    this.baseUrl = baseUrl;
    this.providerLabel = providerLabel;
    this.kind = kind;
  }

  async request(req: TransportRequest): Promise<TransportResponse> {
    const url = `${this.baseUrl}${req.path}${buildQuery(req.query)}`;
    const headers = mergeRequestHeaders(req.headers, req.body !== undefined);
    if (isCapacitorNative()) {
      const capHttp = getCapacitorHttp();
      if (!capHttp) {
        throw new SyncError('network', 0, `CapacitorHttp 插件不可用，无法直连 ${this.providerLabel}`);
      }
      try {
        const resp = await capHttp.request({
          url,
          method: req.method,
          headers,
          data: req.body,
          ...(req.responseType === 'bytes' ? { responseType: 'arraybuffer' as const } : {}),
        });
        const ok = resp.status >= 200 && resp.status < 300;
        const data = parseCapacitorData(resp.data, ok, req.responseType);
        return {
          status: resp.status,
          ok,
          data,
          headers: normalizeResponseHeaders(resp.headers),
        };
      } catch (err) {
        throw new SyncError(
          'network',
          0,
          `原生请求失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    let resp: Response;
    try {
      resp = await fetch(url, {
        method: req.method,
        headers,
        body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
      });
    } catch (err) {
      throw new SyncError(
        'network',
        0,
        `网络请求失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const data = await readFetchResponseData(resp, req.responseType);
    const responseHeaders: Record<string, string> = {};
    resp.headers.forEach((value, key) => {
      responseHeaders[key.toLowerCase()] = value;
    });
    return { status: resp.status, ok: resp.ok, data, headers: responseHeaders };
  }
}

/**
 * 基于 CapacitorHttp 的原生直连通道（Android APK，无 CORS 限制）。
 * 保留原有形态：只走 CapacitorHttp，默认指向 Gitee API v5，行为与改造前一致。
 */
export class CapacitorTransport implements HttpTransport {
  readonly kind: TransportKind = 'capacitor';

  async request(req: TransportRequest): Promise<TransportResponse> {
    const url = `${API_BASE.gitee}${req.path}${buildQuery(req.query)}`;
    const capHttp = getCapacitorHttp();
    if (!capHttp) {
      throw new SyncError('network', 0, 'CapacitorHttp 插件不可用，无法直连 Gitee');
    }
    try {
      const resp = await capHttp.request({
        url,
        method: req.method,
        headers: mergeRequestHeaders(req.headers, req.body !== undefined),
        data: req.body,
        ...(req.responseType === 'bytes' ? { responseType: 'arraybuffer' as const } : {}),
      });
      const ok = resp.status >= 200 && resp.status < 300;
      const data = parseCapacitorData(resp.data, ok, req.responseType);
      return {
        status: resp.status,
        ok,
        data,
        headers: normalizeResponseHeaders(resp.headers),
      };
    } catch (err) {
      throw new SyncError(
        'network',
        0,
        `原生请求失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

/**
 * 创建当前环境与数据源应使用的传输通道：
 * - Gitee：Capacitor 原生环境走直连，其余走同源代理（与改造前完全一致）；
 * - GitHub / GitLab：统一走 DirectTransport 直连对应官方 API。
 * `provider` 缺省为 gitee，仅用于迁移期兼容旧的无参调用；终态由工厂显式传入。
 */
export function createTransport(provider: SyncProvider = 'gitee'): HttpTransport {
  if (provider === 'gitee') {
    return isCapacitorNative() ? new CapacitorTransport() : new ProxyTransport();
  }
  return new DirectTransport(API_BASE[provider], SYNC_PROVIDER_LABEL[provider]);
}
