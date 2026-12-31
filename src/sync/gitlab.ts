import { SyncError } from '@/app-types';
import type { HttpTransport } from './transport';
import {
  base64ToBytes,
  base64ToUtf8,
  bytesToBase64,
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
 * GitLab API v4 客户端（RemoteClient 的 GitLab 实现，仅支持 gitlab.com）。
 *
 * 关键差异与约束：
 * 1. 项目标识：全路径（`group/sub/repo`）整体 URL 编码后作为 `:id`，例如 `group%2Fsub%2Frepo`；
 *    本实现用 `owner + '/' + repo` 拼出全路径，支持多级命名空间（由工厂传入）。
 * 2. 文件路径：GitLab 要求整条路径编码为单个片段（斜杠也要编码），与 Gitee/GitHub 逐段编码不同。
 * 3. 认证：`Authorization: Bearer <token>` 请求头。
 * 4. 文件树：仓库树接口不返回文件大小（size 统一填 0），且必须分页（每页 100 条，循环到不满页）。
 * 5. 写文件：新建走 POST、更新走 PUT；乐观锁用 `last_commit_id`（最近一次修改该文件的提交 id），
 *    而非 blob sha。因此写入/删除前先查询文件元信息，校验当前 blob_id 是否等于调用方持有的 sha，
 *    不一致即抛 conflict（由引擎整轮重试）；写入响应不带新 sha，写完回查 `blob_id` 作为返回值。
 * 6. 删除：DELETE 请求参数走请求体，同样先校验 blob_id 再提交 last_commit_id。
 */

/** 文件树分页每页条数（GitLab 上限 100） */
const TREE_PAGE_SIZE = 100;

/** GitLab 文件元信息（GET repository/files/:path 响应中同步需要的字段） */
interface GitLabFileMeta {
  blobId: string;
  lastCommitId: string | null;
}

/** 判断 GitLab 400 错误是否属于并发/已存在类冲突（需要引擎重试） */
function isConflict400(message: string): boolean {
  const m = message.toLowerCase();
  return (
    m.includes('already exists') ||
    m.includes('changed') ||
    m.includes('outdated') ||
    m.includes('last_commit_id') ||
    m.includes('has been modified') ||
    m.includes('does not match')
  );
}

export class GitLabClient implements RemoteClient {
  constructor(
    private readonly transport: HttpTransport,
    private readonly opts: RemoteClientOptions,
  ) {}

  /** 项目全路径（支持多级 group） */
  private get projectPath(): string {
    return `${this.opts.owner}/${this.opts.repo}`;
  }

  /** URL 编码后的项目 id（整条路径编码为单个片段） */
  private get projectId(): string {
    return encodeURIComponent(this.projectPath);
  }

  /** URL 编码后的文件路径（GitLab 要求整条路径编码，斜杠也编码） */
  private encodeFilePath(path: string): string {
    return encodeURIComponent(path);
  }

  /** 组装 GitLab 认证请求头 */
  private authHeaders(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.opts.token}`,
      Accept: 'application/json',
    };
  }

  /**
   * 发起请求并做状态码校验：
   * - 400 且错误信息属于「已存在 / 内容已变化 / 乐观锁不匹配」时映射为 conflict；
   * - 其余状态由 mapRemoteHttpError 统一归类。
   */
  private async call<T>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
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
      if (resp.status === 400) {
        const raw = resp.data as { message?: unknown } | null;
        const text =
          typeof raw?.message === 'string'
            ? raw.message
            : raw?.message
              ? JSON.stringify(raw.message)
              : '';
        if (isConflict400(text)) {
          throw new SyncError('conflict', 400, `远端内容已变化：${text || '文件已被修改'}`);
        }
      }
      throw mapRemoteHttpError('gitlab', resp.status, resp.data, `HTTP ${resp.status}`, resp.headers);
    }
    return resp.data as T;
  }

  /** 查询指定分支下文件元信息（blob_id 与 last_commit_id） */
  private async getFileMeta(path: string, branch: string): Promise<GitLabFileMeta> {
    const data = await this.call<{ blob_id?: string; last_commit_id?: string }>(
      'GET',
      `projects/${this.projectId}/repository/files/${this.encodeFilePath(path)}`,
      { ref: branch },
    );
    const blobId = data?.blob_id;
    if (!blobId) {
      throw new SyncError('server', 422, `文件 ${path} 缺少 blob_id 字段`);
    }
    return { blobId, lastCommitId: typeof data.last_commit_id === 'string' ? data.last_commit_id : null };
  }

  /** 获取目标分支 HEAD 提交 sha（同时用于「测试连接」） */
  async getBranch(branch: string): Promise<RemoteBranch> {
    const data = await this.call<{ name?: string; commit?: { id?: string } }>(
      'GET',
      `projects/${this.projectId}/repository/branches/${encodeURIComponent(branch)}`,
    );
    const sha = data?.commit?.id;
    if (!sha) {
      throw new SyncError('not_found', 404, `分支 ${branch} 不存在或无法读取 HEAD 提交`);
    }
    return { name: data?.name || branch, sha };
  }

  /** 分页拉取全仓递归文件树（每页 100 条，直到不满一页） */
  async getTree(sha: string): Promise<RemoteTreeEntry[]> {
    const out: RemoteTreeEntry[] = [];
    for (let page = 1; page <= 1000; page += 1) {
      const batch = await this.call<
        Array<{ path?: string; id?: string; size?: number; type?: string }>
      >('GET', `projects/${this.projectId}/repository/tree`, {
        ref: sha,
        recursive: 'true',
        per_page: String(TREE_PAGE_SIZE),
        page: String(page),
      });
      const list = Array.isArray(batch) ? batch : [];
      for (const e of list) {
        if (typeof e.path !== 'string' || typeof e.id !== 'string') continue;
        out.push({
          path: e.path,
          sha: e.id,
          // GitLab 树接口不返回文件大小，统一填 0（与 Gitee 目录条目口径一致：不参与内容判断）
          size: typeof e.size === 'number' ? e.size : 0,
          type: e.type || 'blob',
        });
      }
      if (list.length < TREE_PAGE_SIZE) return out;
    }
    throw new SyncError('server', 0, 'GitLab 文件树分页超过 1000 页，仓库文件过多');
  }

  /** 读取单个文件 Blob 并解码为 UTF-8 文本 */
  async getBlobText(sha: string): Promise<string> {
    const data = await this.call<{ content?: string }>(
      'GET',
      `projects/${this.projectId}/repository/blobs/${sha}`,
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
      `projects/${this.projectId}/repository/blobs/${sha}`,
    );
    if (typeof data?.content !== 'string') {
      throw new SyncError('server', 422, `Blob ${sha} 缺少 content 字段`);
    }
    return base64ToBytes(data.content);
  }

  /** 读取指定路径文件的文本内容与 blob sha（大文件 content 为空时回退 blobs 接口） */
  async getFileContent(path: string, branch: string): Promise<{ text: string; sha: string | null }> {
    const data = await this.call<{ content?: string; encoding?: string; blob_id?: string }>(
      'GET',
      `projects/${this.projectId}/repository/files/${this.encodeFilePath(path)}`,
      { ref: branch },
    );
    const sha = typeof data?.blob_id === 'string' ? data.blob_id : null;
    if (typeof data?.content === 'string' && data.content !== '') {
      const raw =
        data.encoding === 'base64' || !data.encoding ? base64ToUtf8(data.content) : data.content;
      return { text: raw, sha };
    }
    if (sha) {
      const text = await this.getBlobText(sha);
      return { text, sha };
    }
    throw new SyncError('server', 422, `文件 ${path} 缺少 content 字段`);
  }

  /** 写入二进制文件（图片附件等） */
  async putBytes(
    path: string,
    bytes: Uint8Array,
    opts: RemoteWriteOptions,
  ): Promise<ContentWriteResult> {
    return this.writeFile(path, bytesToBase64(bytes), opts);
  }

  /** 写入 UTF-8 文本文件 */
  async putFile(
    path: string,
    contentText: string,
    opts: RemoteWriteOptions,
  ): Promise<ContentWriteResult> {
    const bytes = new TextEncoder().encode(contentText);
    return this.writeFile(path, bytesToBase64(bytes), opts);
  }

  /**
   * 写入文件的公共实现：
   * - 无 sha：POST 新建（若远端已存在，GitLab 返回 400 且信息含 already exists，映射为 conflict）；
   * - 有 sha：先查元信息校验当前 blob_id 与持有 sha 是否一致，不一致即 conflict；
   *   一致则 PUT 携带 last_commit_id 做乐观锁更新；
   * - 写入响应不带 sha，写完回查 blob_id 作为返回值。
   */
  private async writeFile(
    path: string,
    base64Content: string,
    opts: RemoteWriteOptions,
  ): Promise<ContentWriteResult> {
    const branch = opts.branch;
    const encoded = this.encodeFilePath(path);
    if (opts.sha) {
      // 更新前校验基线：远端 blob 已变化则说明期间有并发写入，交由引擎整轮重试
      const meta = await this.getFileMeta(path, branch);
      if (meta.blobId !== opts.sha) {
        throw new SyncError('conflict', 409, `远端内容已变化：文件 ${path} 的基线已过期`);
      }
      await this.call<unknown>('PUT', `projects/${this.projectId}/repository/files/${encoded}`, undefined, {
        branch,
        content: base64Content,
        commit_message: opts.message,
        encoding: 'base64',
        ...(meta.lastCommitId ? { last_commit_id: meta.lastCommitId } : {}),
      });
    } else {
      await this.call<unknown>('POST', `projects/${this.projectId}/repository/files/${encoded}`, undefined, {
        branch,
        content: base64Content,
        commit_message: opts.message,
        encoding: 'base64',
      });
    }
    // GitLab 写文件响应不带新 sha，回查当前 blob_id
    const meta = await this.getFileMeta(path, branch);
    return { sha: meta.blobId };
  }

  /**
   * 删除远端文件：
   * 先查元信息校验 blob_id 与调用方持有的 sha 一致（避免误删别人刚写入的新版本），
   * 再以 last_commit_id 做乐观锁 DELETE，参数走请求体。
   */
  async deleteFile(
    path: string,
    opts: { branch: string; message: string; sha: string },
  ): Promise<void> {
    const meta = await this.getFileMeta(path, opts.branch);
    if (meta.blobId !== opts.sha) {
      throw new SyncError('conflict', 409, `远端内容已变化：文件 ${path} 的基线已过期`);
    }
    await this.call<unknown>(
      'DELETE',
      `projects/${this.projectId}/repository/files/${this.encodeFilePath(path)}`,
      undefined,
      {
        branch: opts.branch,
        commit_message: opts.message,
        ...(meta.lastCommitId ? { last_commit_id: meta.lastCommitId } : {}),
      },
    );
  }

  /**
   * 增量拉取提交及变更文件：列表接口不含 diffs，逐个提交查 /diff（分页）；
   * 删除的文件取 old_path，其余取 new_path，结果按时间升序返回。
   */
  async getCommits(fromSha: string | null, toSha: string): Promise<RemoteCommitInfo[]> {
    if (!toSha || fromSha === toSha) return [];
    const list = await this.call<
      Array<{ id?: string; created_at?: string; committed_at?: string }>
    >('GET', `projects/${this.projectId}/repository/commits`, {
      ref_name: toSha,
      per_page: String(MAX_COMMIT_DETAILS),
    });
    const window = selectCommitWindow(
      (Array.isArray(list) ? list : [])
        .filter((c) => typeof c.id === 'string')
        .map((c) => ({
          sha: c.id as string,
          timestamp: parseCommitTimestamp(c.created_at ?? c.committed_at),
        })),
      fromSha,
    );
    const out: RemoteCommitInfo[] = [];
    for (const c of window) {
      const files: string[] = [];
      for (let page = 1; page <= 10; page += 1) {
        const diffs = await this.call<Array<{ old_path?: string; new_path?: string }>>(
          'GET',
          `projects/${this.projectId}/repository/commits/${c.sha}/diff`,
          { per_page: '100', page: String(page) },
        );
        const batch = Array.isArray(diffs) ? diffs : [];
        for (const d of batch) {
          const p = d.new_path ?? d.old_path;
          if (typeof p === 'string' && p.length > 0) files.push(p);
        }
        if (batch.length < 100) break;
      }
      out.push({ sha: c.sha, timestamp: c.timestamp, files });
    }
    return out;
  }

  /** 单次请求下载指定分支/引用的仓库 ZIP 归档包 */
  async downloadArchiveZip(ref: string): Promise<Uint8Array> {
    const resp = await this.transport.request({
      method: 'GET',
      path: `projects/${this.projectId}/repository/archive.zip`,
      query: { sha: ref },
      headers: {
        ...this.authHeaders(),
        Accept: 'application/zip, */*',
      },
      responseType: 'bytes',
    });
    if (!resp.ok) {
      throw mapRemoteHttpError('gitlab', resp.status, resp.data, `HTTP ${resp.status}`, resp.headers);
    }
    if (!(resp.data instanceof Uint8Array) || resp.data.byteLength === 0) {
      throw new SyncError('server', resp.status, 'GitLab 归档响应不是有效的 ZIP 二进制数据');
    }
    return resp.data;
  }
}
