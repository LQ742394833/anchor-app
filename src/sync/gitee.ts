import { SyncError } from '@/app-types';
import type { HttpTransport } from './transport';

/**
 * Gitee OpenAPI v5 轻量客户端。
 * 只封装同步引擎需要的 5 个接口：分支 HEAD、递归文件树、Blob 读取、新增文件、更新文件。
 * 所有请求由注入的 `HttpTransport` 发出（浏览器走同源边缘代理，Capacitor 走原生直连）。
 */

/** 仓库中远端文件树的单条记录 */
export interface RemoteTreeEntry {
  path: string;
  /** git blob sha */
  sha: string;
  /** 文件字节数，目录为 0 */
  size: number;
  /** blob / tree */
  type: string;
}

/** 远端分支信息 */
export interface RemoteBranch {
  name: string;
  /** 分支 HEAD 指向的 commit sha */
  sha: string;
}

/** 内容接口返回（POST/PUT contents） */
export interface ContentWriteResult {
  /** 新建/更新后的文件 blob sha（部分响应可能缺失） */
  sha: string | null;
}

/** UTF-8 文本编码为 Base64（分片拼接，避免大文件触发 String.fromCharCode 参数上限） */
export function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return bytesToBase64(bytes);
}

/** 字节数组编码为 Base64 */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** Base64 解码为 UTF-8 文本（Gitee Blob 接口返回 content 为 base64） */
export function base64ToUtf8(base64: string): string {
  return new TextDecoder('utf-8').decode(base64ToBytes(base64));
}

/** Base64 解码为字节数组 */
export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** 把 HTTP 错误响应归类为 SyncError（供 UI 给出可读提示） */
function toSyncError(status: number, data: unknown, fallback: string): SyncError {
  let detail = '';
  if (data && typeof data === 'object') {
    const rec = data as Record<string, unknown>;
    if (typeof rec.message === 'string') detail = rec.message;
    else if (typeof rec.error === 'string') detail = rec.error;
  }
  const msg = detail || fallback;
  if (status === 401 || status === 403) {
    return new SyncError('auth', status, `认证失败：${msg}`);
  }
  if (status === 404) {
    return new SyncError('not_found', status, `资源不存在：${msg}`);
  }
  if (status === 409 || status === 422) {
    return new SyncError('conflict', status, `远端内容已变化：${msg}`);
  }
  if (status >= 500) {
    return new SyncError('server', status, `Gitee 服务异常：${msg}`);
  }
  return new SyncError('unknown', status, `Gitee 请求失败：${msg}`);
}

/**
 * 归一化仓库路径：
 * - 兼容用户直接粘贴完整仓库地址（`https://gitee.com/owner/repo`、`git@gitee.com:owner/repo.git`）；
 * - 去掉查询串 / hash、`.git` 后缀与首尾斜杠；
 * - 非 Gitee 域名不做剥离，交由 parseRepoPath 报格式错误。
 */
export function normalizeRepoPath(input: string): string {
  let s = input.trim();
  if (!s) return '';
  s = s.replace(/[?#].*$/, '');
  s = s.replace(/^(?:https?:\/\/)?(?:www\.)?gitee\.com\//i, '');
  s = s.replace(/^git@gitee\.com:/i, '');
  s = s.replace(/\.git$/i, '');
  s = s.replace(/^\/+|\/+$/g, '');
  return s;
}

/** 解析 `owner/repo` 形式的仓库路径（自动兼容完整 Gitee 地址），非法时抛 SyncError(config) */
export function parseRepoPath(repo: string): { owner: string; repo: string } {
  const normalized = normalizeRepoPath(repo);
  const parts = normalized.split('/');
  if (
    parts.length !== 2 ||
    !parts[0] ||
    !parts[1] ||
    /\s/.test(normalized) ||
    parts.some((p) => !/^[A-Za-z0-9._-]+$/.test(p))
  ) {
    throw new SyncError(
      'config',
      0,
      '仓库路径格式应为 owner/repo（例如 xiaoaijun/my-daily-report），可直接粘贴 Gitee 仓库地址，但不要填源码仓库',
    );
  }
  return { owner: parts[0], repo: parts[1] };
}

export class GiteeClient {
  constructor(
    private readonly transport: HttpTransport,
    private readonly opts: { owner: string; repo: string; token: string },
  ) {}

  /** 发起请求并做状态码校验；access_token 仅作为查询参数随请求发出 */
  private async call<T>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    query?: Record<string, string | undefined>,
    body?: unknown,
  ): Promise<T> {
    const resp = await this.transport.request({
      method,
      path,
      query: { ...query, access_token: this.opts.token },
      body,
    });
    if (!resp.ok) {
      throw toSyncError(resp.status, resp.data, `HTTP ${resp.status}`);
    }
    return resp.data as T;
  }

  /** 获取目标分支 HEAD 提交 sha（同时用于「测试连接」） */
  async getBranch(branch: string): Promise<RemoteBranch> {
    const data = await this.call<{
      name?: string;
      commit?: { sha?: string };
    }>('GET', `repos/${this.opts.owner}/${this.opts.repo}/branches/${encodeURIComponent(branch)}`);
    const sha = data?.commit?.sha;
    if (!sha) {
      throw new SyncError('not_found', 404, `分支 ${branch} 不存在或无法读取 HEAD 提交`);
    }
    return { name: data?.name || branch, sha };
  }

  /** 一次性拉取全仓递归文件树 */
  async getTree(sha: string): Promise<RemoteTreeEntry[]> {
    const data = await this.call<{
      tree?: Array<{ path?: string; sha?: string; size?: number; type?: string }>;
      truncated?: boolean;
    }>('GET', `repos/${this.opts.owner}/${this.opts.repo}/git/trees/${sha}`, { recursive: '1' });
    const raw = Array.isArray(data?.tree) ? data.tree : [];
    return raw
      .filter((e) => typeof e.path === 'string' && typeof e.sha === 'string')
      .map((e) => ({
        path: e.path as string,
        sha: e.sha as string,
        size: typeof e.size === 'number' ? e.size : 0,
        type: e.type || 'blob',
      }));
  }

  /** 读取单个文件 Blob 并解码为 UTF-8 文本 */
  async getBlobText(sha: string): Promise<string> {
    const data = await this.call<{ content?: string; encoding?: string }>(
      'GET',
      `repos/${this.opts.owner}/${this.opts.repo}/git/blobs/${sha}`,
    );
    if (typeof data?.content !== 'string') {
      throw new SyncError('server', 422, `Blob ${sha} 缺少 content 字段`);
    }
    return base64ToUtf8(data.content);
  }

  /** 读取单个文件 Blob 的原始字节（图片附件按需缓存使用） */
  async getBlobBytes(sha: string): Promise<Uint8Array> {
    const data = await this.call<{ content?: string }>(
      'GET',
      `repos/${this.opts.owner}/${this.opts.repo}/git/blobs/${sha}`,
    );
    if (typeof data?.content !== 'string') {
      throw new SyncError('server', 422, `Blob ${sha} 缺少 content 字段`);
    }
    return base64ToBytes(data.content);
  }

  /** 通过内容接口读取指定路径的文件（返回文本与当前 blob sha，便于重新拉取最新基线） */
  async getFileContent(path: string, branch: string): Promise<{ text: string; sha: string | null }> {
    const encodedPath = path
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    const data = await this.call<{ content?: string; encoding?: string; sha?: string }>(
      'GET',
      `repos/${this.opts.owner}/${this.opts.repo}/contents/${encodedPath}`,
      { ref: branch },
    );
    if (typeof data?.content !== 'string') {
      throw new SyncError('server', 422, `文件 ${path} 缺少 content 字段`);
    }
    const raw = data.encoding === 'base64' || !data.encoding ? base64ToUtf8(data.content) : data.content;
    return { text: raw, sha: typeof data.sha === 'string' ? data.sha : null };
  }

  /**
   * 写入二进制文件（图片附件等）：Gitee contents 接口接受 base64 字符串。
   * - 远端不存在（无 sha）→ POST 新建；
   * - 远端已存在（有 sha）→ PUT 携带旧 sha 乐观锁更新。
   */
  async putBytes(
    path: string,
    bytes: Uint8Array,
    opts: { branch: string; message: string; sha?: string | null },
  ): Promise<ContentWriteResult> {
    const encodedPath = path
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    const body = {
      content: bytesToBase64(bytes),
      message: opts.message,
      branch: opts.branch,
    };
    const data = opts.sha
      ? await this.call<{ content?: { sha?: string } }>(
          'PUT',
          `repos/${this.opts.owner}/${this.opts.repo}/contents/${encodedPath}`,
          undefined,
          { ...body, sha: opts.sha },
        )
      : await this.call<{ content?: { sha?: string } }>(
          'POST',
          `repos/${this.opts.owner}/${this.opts.repo}/contents/${encodedPath}`,
          undefined,
          body,
        );
    return { sha: data?.content?.sha ?? null };
  }

  /**
   * 写入文件：
   * - 远端不存在（无 sha）→ POST contents 新建；
   * - 远端已存在（有 sha）→ PUT contents 携带旧 sha 做乐观锁更新。
   */
  async putFile(
    path: string,
    contentText: string,
    opts: { branch: string; message: string; sha?: string | null },
  ): Promise<ContentWriteResult> {
    const encodedPath = path
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    const body = {
      content: utf8ToBase64(contentText),
      message: opts.message,
      branch: opts.branch,
    };
    const data = opts.sha
      ? await this.call<{ content?: { sha?: string } }>(
          'PUT',
          `repos/${this.opts.owner}/${this.opts.repo}/contents/${encodedPath}`,
          undefined,
          { ...body, sha: opts.sha },
        )
      : await this.call<{ content?: { sha?: string } }>(
          'POST',
          `repos/${this.opts.owner}/${this.opts.repo}/contents/${encodedPath}`,
          undefined,
          body,
        );
    return { sha: data?.content?.sha ?? null };
  }

  /**
   * 删除远端文件（移动/重命名后清理旧路径）：
   * DELETE contents 接口要求携带目标文件当前 blob sha 作为乐观锁，参数走查询串（Gitee v5 约定）。
   */
  async deleteFile(
    path: string,
    opts: { branch: string; message: string; sha: string },
  ): Promise<void> {
    const encodedPath = path
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    await this.call<unknown>(
      'DELETE',
      `repos/${this.opts.owner}/${this.opts.repo}/contents/${encodedPath}`,
      { sha: opts.sha, message: opts.message, branch: opts.branch },
    );
  }
}
