import { SyncError } from '@/app-types';
import type { HttpTransport } from './transport';
import {
  base64ToBytes,
  base64ToUtf8,
  bytesToBase64,
  encodeRepoFilePath,
  parseCommitTimestamp,
  selectCommitWindow,
  utf8ToBase64,
  MAX_COMMIT_DETAILS,
  type ContentWriteResult,
  type RemoteBranch,
  type RemoteClient,
  type RemoteClientOptions,
  type RemoteCommitInfo,
  type RemoteTreeEntry,
  type RemoteWriteOptions,
} from './remote';
import { normalizeRepoPath, parseRepoPath } from './repoPath';

/**
 * Gitee OpenAPI v5 客户端（RemoteClient 的一家实现）。
 * 只封装同步引擎需要的接口：分支 HEAD、递归文件树、Blob 读取、contents 读写删。
 * 所有请求由注入的 `HttpTransport` 发出（浏览器走同源边缘代理，Capacitor 走原生直连）。
 *
 * 兼容性：编码工具与共享类型统一定义在 `./remote`，这里原样再导出，旧 import 路径不受影响。
 */

export { base64ToBytes, base64ToUtf8, bytesToBase64, utf8ToBase64, normalizeRepoPath, parseRepoPath };
export type { ContentWriteResult, RemoteBranch, RemoteTreeEntry };

/** 把 HTTP 错误响应归类为 SyncError（供 UI 给出可读提示） */
function toSyncError(status: number, data: unknown, fallback: string): SyncError {
  let detail = '';
  if (data && typeof data === 'object') {
    const rec = data as Record<string, unknown>;
    if (typeof rec.message === 'string') detail = rec.message;
    else if (typeof rec.error === 'string') detail = rec.error;
    // Gitee 校验类错误返回 `{"messages":["content is empty"]}`，取首条非空说明
    if (!detail && Array.isArray(rec.messages)) {
      const first = rec.messages.find((m) => typeof m === 'string' && m.trim());
      if (typeof first === 'string') detail = first;
    }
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
 * 归一化仓库路径与解析逻辑已统一收口到 `./repoPath`（按数据源区分规则）；
 * 本文件保留原导出名，保证旧 import（`@/sync/gitee`）行为不变。
 */

export class GiteeClient implements RemoteClient {
  constructor(
    private readonly transport: HttpTransport,
    private readonly opts: RemoteClientOptions,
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
    const encodedPath = encodeRepoFilePath(path);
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
    opts: RemoteWriteOptions,
  ): Promise<ContentWriteResult> {
    const encodedPath = encodeRepoFilePath(path);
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
    opts: RemoteWriteOptions,
  ): Promise<ContentWriteResult> {
    const encodedPath = encodeRepoFilePath(path);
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
    const encodedPath = encodeRepoFilePath(path);
    await this.call<unknown>(
      'DELETE',
      `repos/${this.opts.owner}/${this.opts.repo}/contents/${encodedPath}`,
      { sha: opts.sha, message: opts.message, branch: opts.branch },
    );
  }

  /**
   * 增量拉取提交及变更文件：Gitee 列表接口不含 files，需逐个提交查详情。
   * 遇到 fromSha 即停，最多回溯 MAX_COMMIT_DETAILS 个提交，结果按时间升序排列。
   */
  async getCommits(fromSha: string | null, toSha: string): Promise<RemoteCommitInfo[]> {
    if (!toSha || fromSha === toSha) return [];
    const base = `repos/${this.opts.owner}/${this.opts.repo}`;
    const list = await this.call<
      Array<{
        sha?: string;
        commit?: { author?: { date?: string }; committer?: { date?: string } };
      }>
    >('GET', `${base}/commits`, { sha: toSha, per_page: String(MAX_COMMIT_DETAILS) });
    const window = selectCommitWindow(
      (Array.isArray(list) ? list : [])
        .filter((c) => typeof c.sha === 'string')
        .map((c) => ({
          sha: c.sha as string,
          timestamp: parseCommitTimestamp(c.commit?.author?.date ?? c.commit?.committer?.date),
        })),
      fromSha,
    );
    const out: RemoteCommitInfo[] = [];
    for (const c of window) {
      const detail = await this.call<{
        commit?: { author?: { date?: string }; committer?: { date?: string } };
        files?: Array<{ filename?: string }>;
      }>('GET', `${base}/commits/${c.sha}`);
      const ts =
        parseCommitTimestamp(detail?.commit?.author?.date ?? detail?.commit?.committer?.date) ||
        c.timestamp;
      out.push({
        sha: c.sha,
        timestamp: ts,
        files: (Array.isArray(detail?.files) ? detail.files : [])
          .map((f) => f.filename)
          .filter((p): p is string => typeof p === 'string' && p.length > 0),
      });
    }
    return out;
  }

  /** 单次请求下载指定分支的仓库 ZIP 归档包 */
  async downloadArchiveZip(ref: string): Promise<Uint8Array> {
    const resp = await this.transport.request({
      method: 'GET',
      path: `repos/${this.opts.owner}/${this.opts.repo}/zipball`,
      query: { ref, access_token: this.opts.token },
      headers: { Accept: 'application/zip, */*' },
      responseType: 'bytes',
    });
    if (!resp.ok) {
      throw toSyncError(resp.status, resp.data, `HTTP ${resp.status}`);
    }
    if (!(resp.data instanceof Uint8Array) || resp.data.byteLength === 0) {
      throw new SyncError('server', resp.status, 'Gitee 归档响应不是有效的 ZIP 二进制数据');
    }
    return resp.data;
  }
}
