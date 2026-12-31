import { SyncError } from '@/app-types';
import type { HttpTransport } from './transport';
import {
  base64ToBytes,
  base64ToUtf8,
  bytesToBase64,
  encodeRepoFilePath,
  mapRemoteHttpError,
  parseCommitTimestamp,
  selectCommitWindow,
  MAX_COMMIT_DETAILS,
  type ContentWriteResult,
  type RemoteBranch,
  type RemoteClient,
  type RemoteClientOptions,
  type RemoteCommitInfo,
  type RemoteTreeEntry,
  type RemoteWriteOptions,
} from './remote';

/**
 * GitHub REST API v3 客户端（RemoteClient 的 GitHub 实现）。
 *
 * 关键约束：
 * - 认证走 `Authorization: Bearer <token>` 请求头（不能像 Gitee 那样放查询串）；
 * - Contents 接口单文件上限 1MB：小文件读写走 contents；超过 1MB 的写入改走 Git Data API
 *   （blob → tree → commit → 更新 ref），并在 ref 更新冲突（422，分支被并发推进）时
 *   重新拉取 HEAD 重试，最多 3 次；
 * - 读取超过 1MB 的文件时 contents 接口会返回空 content（encoding 为 none），此时回退到
 *   git/blobs 接口按文件 sha 读取；
 * - 文件树接口 `truncated: true` 表示结果被截断，直接报错而不是拿残缺树继续同步；
 * - 403 且 `x-ratelimit-remaining: 0` 属于限流，由 `mapRemoteHttpError` 单独归类。
 */

/** Contents 接口单文件大小上限（1MB），超过改走 Git Data API */
const MAX_CONTENTS_BYTES = 1024 * 1024;

/** Git Data API 更新 ref 冲突时的最大尝试次数（首次 + 2 次重试） */
const MAX_REF_ATTEMPTS = 3;

/** GitHub 写文件操作通用入参（文本/字节两种入口共用） */
interface GitHubWriteOptions extends RemoteWriteOptions {
  branch: string;
  message: string;
}

export class GitHubClient implements RemoteClient {
  constructor(
    private readonly transport: HttpTransport,
    private readonly opts: RemoteClientOptions,
  ) {}

  /** 组装 GitHub 认证与版本请求头 */
  private authHeaders(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.opts.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
  }

  /** 仓库基础路径 `repos/{owner}/{repo}` */
  private get repoPath(): string {
    return `repos/${this.opts.owner}/${this.opts.repo}`;
  }

  /** 发起请求并做状态码校验；错误统一交由 mapRemoteHttpError 归类 */
  private async call<T>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH',
    path: string,
    query?: Record<string, string | undefined>,
    body?: unknown,
  ): Promise<T> {
    const resp = await this.transport.request({
      method,
      path,
      query,
      body,
      headers: this.authHeaders(),
    });
    if (!resp.ok) {
      throw mapRemoteHttpError('github', resp.status, resp.data, `HTTP ${resp.status}`, resp.headers);
    }
    return resp.data as T;
  }

  /** 获取目标分支 HEAD 提交 sha（同时用于「测试连接」） */
  async getBranch(branch: string): Promise<RemoteBranch> {
    const data = await this.call<{ name?: string; commit?: { sha?: string } }>(
      'GET',
      `${this.repoPath}/branches/${encodeURIComponent(branch)}`,
    );
    const sha = data?.commit?.sha;
    if (!sha) {
      throw new SyncError('not_found', 404, `分支 ${branch} 不存在或无法读取 HEAD 提交`);
    }
    return { name: data?.name || branch, sha };
  }

  /** 一次性拉取全仓递归文件树（truncated 为真直接报错） */
  async getTree(sha: string): Promise<RemoteTreeEntry[]> {
    const data = await this.call<{
      tree?: Array<{ path?: string; sha?: string; size?: number; type?: string }>;
      truncated?: boolean;
    }>('GET', `${this.repoPath}/git/trees/${sha}`, { recursive: '1' });
    if (data?.truncated === true) {
      throw new SyncError(
        'server',
        0,
        'GitHub 返回的文件树被截断（truncated），仓库文件过多，请精简仓库后再试',
      );
    }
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
    const data = await this.call<{ content?: string }>(
      'GET',
      `${this.repoPath}/git/blobs/${sha}`,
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
      `${this.repoPath}/git/blobs/${sha}`,
    );
    if (typeof data?.content !== 'string') {
      throw new SyncError('server', 422, `Blob ${sha} 缺少 content 字段`);
    }
    return base64ToBytes(data.content);
  }

  /**
   * 通过 contents 接口读取指定路径的文件：
   * - 1MB 以内：content 为 base64 编码文本，直接解码；
   * - 超过 1MB：GitHub 返回空 content（encoding 为 none），回退到 git/blobs 按 sha 读取。
   */
  async getFileContent(path: string, branch: string): Promise<{ text: string; sha: string | null }> {
    const encodedPath = encodeRepoFilePath(path);
    const data = await this.call<{ content?: string; encoding?: string; sha?: string }>(
      'GET',
      `${this.repoPath}/contents/${encodedPath}`,
      { ref: branch },
    );
    const sha = typeof data?.sha === 'string' ? data.sha : null;
    if (typeof data?.content === 'string' && data.content !== '') {
      const raw =
        data.encoding === 'base64' || !data.encoding ? base64ToUtf8(data.content) : data.content;
      return { text: raw, sha };
    }
    // 大文件回退：按 blob sha 读取再解码
    if (sha) {
      const text = await this.getBlobText(sha);
      return { text, sha };
    }
    throw new SyncError('server', 422, `文件 ${path} 缺少 content 字段`);
  }

  /**
   * 写入二进制文件（图片附件等）：
   * - 1MB 以内走 contents 接口（PUT，带旧 sha 表示更新，不带表示新建）；
   * - 超过 1MB 走 Git Data API。
   */
  async putBytes(
    path: string,
    bytes: Uint8Array,
    opts: RemoteWriteOptions,
  ): Promise<ContentWriteResult> {
    return this.write(path, bytes, opts as GitHubWriteOptions);
  }

  /** 写入 UTF-8 文本文件，策略同 putBytes */
  async putFile(
    path: string,
    contentText: string,
    opts: RemoteWriteOptions,
  ): Promise<ContentWriteResult> {
    const bytes = new TextEncoder().encode(contentText);
    return this.write(path, bytes, opts as GitHubWriteOptions);
  }

  /** 写入分派：按文件字节数决定走 contents 还是 Git Data API */
  private async write(
    path: string,
    bytes: Uint8Array,
    opts: GitHubWriteOptions,
  ): Promise<ContentWriteResult> {
    if (bytes.byteLength > MAX_CONTENTS_BYTES) {
      return this.writeViaGitData(path, bytes, opts);
    }
    return this.writeViaContents(path, bytes, opts);
  }

  /** 走 contents 接口写入（单文件 ≤ 1MB） */
  private async writeViaContents(
    path: string,
    bytes: Uint8Array,
    opts: GitHubWriteOptions,
  ): Promise<ContentWriteResult> {
    const encodedPath = encodeRepoFilePath(path);
    const body: Record<string, unknown> = {
      message: opts.message,
      content: bytesToBase64(bytes),
      branch: opts.branch,
    };
    // GitHub contents 接口：带旧 sha 表示更新，不带表示新建
    if (opts.sha) body.sha = opts.sha;
    const data = await this.call<{ content?: { sha?: string } }>(
      'PUT',
      `${this.repoPath}/contents/${encodedPath}`,
      undefined,
      body,
    );
    return { sha: data?.content?.sha ?? null };
  }

  /**
   * 走 Git Data API 写入大文件（> 1MB）：
   * 1. 读取分支当前 ref 与 HEAD commit → 取 base tree；
   * 2. 新建 blob → 基于 base tree 建新 tree → 建新 commit → PATCH ref（force=false）；
   * 3. 若 ref 更新失败（分支被并发推进，返回 422/409），重新拉 HEAD 重试，最多 3 次。
   * 返回值为新文件对应的 blob sha（与文件树中的 sha 口径一致）。
   */
  private async writeViaGitData(
    path: string,
    bytes: Uint8Array,
    opts: GitHubWriteOptions,
  ): Promise<ContentWriteResult> {
    const refPath = encodeRepoFilePath(`heads/${opts.branch}`);
    let lastErr: unknown = null;

    for (let attempt = 1; attempt <= MAX_REF_ATTEMPTS; attempt += 1) {
      // 重新读取分支 HEAD，保证 base commit 最新
      const ref = await this.call<{ object?: { sha?: string } }>(
        'GET',
        `${this.repoPath}/git/ref/${refPath}`,
      );
      const parentSha = ref?.object?.sha;
      if (!parentSha) {
        throw new SyncError('not_found', 404, `分支 ${opts.branch} 不存在或无法读取 HEAD 提交`);
      }
      const parentCommit = await this.call<{ tree?: { sha?: string } }>(
        'GET',
        `${this.repoPath}/git/commits/${parentSha}`,
      );
      const baseTreeSha = parentCommit?.tree?.sha;
      if (!baseTreeSha) {
        throw new SyncError('server', 422, `提交 ${parentSha} 缺少 tree 字段`);
      }
      // 1. 创建 blob
      const blob = await this.call<{ sha?: string }>('POST', `${this.repoPath}/git/blobs`, undefined, {
        content: bytesToBase64(bytes),
        encoding: 'base64',
      });
      const blobSha = blob?.sha;
      if (!blobSha) {
        throw new SyncError('server', 422, `新建 Blob 失败：响应缺少 sha`);
      }
      // 2. 基于 base tree 创建新 tree，只替换目标路径
      const tree = await this.call<{ sha?: string }>('POST', `${this.repoPath}/git/trees`, undefined, {
        base_tree: baseTreeSha,
        tree: [{ path, mode: '100644', type: 'blob', sha: blobSha }],
      });
      const newTreeSha = tree?.sha;
      if (!newTreeSha) {
        throw new SyncError('server', 422, `新建 Tree 失败：响应缺少 sha`);
      }
      // 3. 创建新 commit，父提交为分支当前 HEAD
      const commit = await this.call<{ sha?: string }>(
        'POST',
        `${this.repoPath}/git/commits`,
        undefined,
        { message: opts.message, tree: newTreeSha, parents: [parentSha] },
      );
      const commitSha = commit?.sha;
      if (!commitSha) {
        throw new SyncError('server', 422, `新建 Commit 失败：响应缺少 sha`);
      }
      // 4. 更新分支 ref（force=false，非快进会被拒绝）
      try {
        await this.call('PATCH', `${this.repoPath}/git/refs/${refPath}`, undefined, {
          sha: commitSha,
          force: false,
        });
        return { sha: blobSha };
      } catch (err) {
        lastErr = err;
        const retryable =
          err instanceof SyncError && (err.status === 422 || err.status === 409 || err.code === 'conflict');
        if (!retryable || attempt === MAX_REF_ATTEMPTS) {
          throw err;
        }
      }
    }
    throw lastErr ?? new SyncError('conflict', 422, '更新分支引用失败');
  }

  /** 删除远端文件：DELETE contents，message / sha / branch 走请求体 */
  async deleteFile(
    path: string,
    opts: { branch: string; message: string; sha: string },
  ): Promise<void> {
    const encodedPath = encodeRepoFilePath(path);
    await this.call<unknown>('DELETE', `${this.repoPath}/contents/${encodedPath}`, undefined, {
      message: opts.message,
      sha: opts.sha,
      branch: opts.branch,
    });
  }

  /** 增量拉取提交及变更文件：列表接口不含 files，逐个提交查详情，按时间升序返回 */
  async getCommits(fromSha: string | null, toSha: string): Promise<RemoteCommitInfo[]> {
    if (!toSha || fromSha === toSha) return [];
    const list = await this.call<
      Array<{
        sha?: string;
        commit?: { author?: { date?: string }; committer?: { date?: string } };
      }>
    >('GET', `${this.repoPath}/commits`, { sha: toSha, per_page: String(MAX_COMMIT_DETAILS) });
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
      }>('GET', `${this.repoPath}/commits/${c.sha}`);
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

  /** 单次请求下载指定分支/引用的仓库 ZIP 归档包 */
  async downloadArchiveZip(ref: string): Promise<Uint8Array> {
    const resp = await this.transport.request({
      method: 'GET',
      path: `${this.repoPath}/zipball/${encodeURIComponent(ref)}`,
      headers: {
        ...this.authHeaders(),
        Accept: 'application/vnd.github+json, application/zip, */*',
      },
      responseType: 'bytes',
    });
    if (!resp.ok) {
      throw mapRemoteHttpError('github', resp.status, resp.data, `HTTP ${resp.status}`, resp.headers);
    }
    if (!(resp.data instanceof Uint8Array) || resp.data.byteLength === 0) {
      throw new SyncError('server', resp.status, 'GitHub 归档响应不是有效的 ZIP 二进制数据');
    }
    return resp.data;
  }
}
