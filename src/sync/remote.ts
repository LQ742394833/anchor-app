import { SYNC_PROVIDER_LABEL, SyncError, type SyncConfig, type SyncProvider } from '@/app-types';
import { GiteeClient } from './gitee';
import { parseRepoPath } from './repoPath';
import { GitHubClient } from './github';
import { GitLabClient } from './gitlab';
import type { HttpTransport } from './transport';

/**
 * 远程仓库客户端抽象层（多数据源统一门面）。
 *
 * 职责：
 * - 定义所有数据源（Gitee / GitHub / GitLab）必须实现的 `RemoteClient` 接口；
 * - 导出三家共用的类型（文件树条目、分支信息、写入结果）、编解码工具与错误映射 helper；
 * - 提供 `createRemoteClient(config, transport)` 工厂，业务层（engine / workbench）只依赖本文件，
 *   不再直接 `new GiteeClient(...)`。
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

/** 内容接口 / 写文件接口的返回结果 */
export interface ContentWriteResult {
  /** 新建/更新后的文件 blob sha（部分响应可能缺失） */
  sha: string | null;
}

/** 单个提交的信息（用于还原文档最后真实修改时间，对齐 PC 本地文件 mtime） */
export interface RemoteCommitInfo {
  sha: string;
  /** 提交时间（Unix 毫秒，解析失败为 0） */
  timestamp: number;
  /** 该提交变更的文件路径（仓库相对路径，如 docs/工作/日报.md） */
  files: string[];
}

/** 单次同步最多回溯的提交详情数（控制增量拉取的请求量） */
export const MAX_COMMIT_DETAILS = 100;

/** 解析 ISO-8601 提交时间为毫秒时间戳，非法值返回 0 */
export function parseCommitTimestamp(raw: unknown): number {
  if (typeof raw !== 'string' || !raw.trim()) return 0;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * 把按时间倒序的提交列表裁成「最近 MAX_COMMIT_DETAILS 个、时间升序」，
 * 遇到 fromSha 立即停止（只取 (fromSha, toSha] 区间内的提交）。
 */
export function selectCommitWindow(
  list: Array<{ sha: string; timestamp: number }>,
  fromSha: string | null,
): Array<{ sha: string; timestamp: number }> {
  const window: Array<{ sha: string; timestamp: number }> = [];
  for (const item of list) {
    if (fromSha && item.sha === fromSha) break;
    window.push(item);
    if (window.length >= MAX_COMMIT_DETAILS) break;
  }
  return window.reverse();
}

/** 创建任一数据源客户端所需的最小参数（由工厂从 SyncConfig 拆出） */
export interface RemoteClientOptions {
  /** 仓库拥有者 / 命名空间首段 */
  owner: string;
  /** 仓库名 */
  repo: string;
  /** 私人令牌（已 trim） */
  token: string;
}

/** 写文件 / 删文件时统一携带的提交参数 */
export interface RemoteWriteOptions {
  /** 目标分支 */
  branch: string;
  /** 提交说明 */
  message: string;
  /**
   * 远端旧文件的 blob sha（乐观锁）：
   * - 写文件：有值表示更新已存在文件，无值表示新建；
   * - 删文件：必填，与远端当前 sha 不一致时由平台拒绝。
   */
  sha?: string | null;
}

/**
 * 远程仓库客户端统一接口。
 * 三家数据源实现同一组方法，同步引擎与 Store 只依赖本接口。
 */
export interface RemoteClient {
  /** 获取目标分支 HEAD 提交 sha（同时用于「测试连接」） */
  getBranch(branch: string): Promise<RemoteBranch>;
  /** 一次性拉取全仓递归文件树 */
  getTree(sha: string): Promise<RemoteTreeEntry[]>;
  /** 读取单个文件 Blob 并解码为 UTF-8 文本 */
  getBlobText(sha: string): Promise<string>;
  /** 读取单个文件 Blob 的原始字节（图片附件按需缓存使用） */
  getBlobBytes(sha: string): Promise<Uint8Array>;
  /** 通过内容接口读取指定路径的文件（返回文本与当前 blob sha） */
  getFileContent(path: string, branch: string): Promise<{ text: string; sha: string | null }>;
  /** 写入二进制文件（图片附件等） */
  putBytes(path: string, bytes: Uint8Array, opts: RemoteWriteOptions): Promise<ContentWriteResult>;
  /** 写入文本文件（UTF-8） */
  putFile(path: string, contentText: string, opts: RemoteWriteOptions): Promise<ContentWriteResult>;
  /** 删除远端文件（移动/重命名后清理旧路径） */
  deleteFile(path: string, opts: { branch: string; message: string; sha: string }): Promise<void>;
  /** 增量拉取 (fromSha, toSha] 区间的提交及变更文件，按提交时间升序返回 */
  getCommits(fromSha: string | null, toSha: string): Promise<RemoteCommitInfo[]>;
  /** 可选：单次请求下载仓库分支 ZIP 归档包（用于知识星球批量拉取文档，避免逐篇限流） */
  downloadArchiveZip?(ref: string): Promise<Uint8Array>;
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

/** Base64 解码为 UTF-8 文本（Blob 接口返回 content 为 base64） */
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

/** 逐段 URL 编码仓库内路径（保留斜杠分隔） */
export function encodeRepoFilePath(path: string): string {
  return path
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

/** 从各家错误响应体里提取可读说明（统一处理 message 字符串/对象与 error 字段） */
export function extractRemoteMessage(data: unknown, fallback = ''): string {
  if (!data || typeof data !== 'object') return fallback;
  const rec = data as Record<string, unknown>;
  if (typeof rec.message === 'string' && rec.message.trim()) return rec.message;
  // GitLab 校验错误时 message 可能是对象（字段 → 错误数组）
  if (rec.message && typeof rec.message === 'object') {
    try {
      const s = JSON.stringify(rec.message);
      if (s && s !== '{}') return s.slice(0, 300);
    } catch {
      // 忽略序列化失败，回退 fallback
    }
  }
  if (typeof rec.error === 'string' && rec.error.trim()) return rec.error;
  if (typeof rec.error_description === 'string' && rec.error_description.trim()) {
    return rec.error_description;
  }
  // Gitee 校验类错误返回 `{"messages":["content is empty"]}`，取首条非空说明
  if (Array.isArray(rec.messages)) {
    const first = rec.messages.find((m) => typeof m === 'string' && m.trim());
    if (typeof first === 'string') return first;
  }
  return fallback;
}

/**
 * 把 HTTP 错误响应统一归类为 SyncError（供 UI 给出可读提示）。
 * - 401 / 403：认证失败；但 GitHub 403 且配额耗尽时属于限流，单独提示；
 * - 404：资源不存在；409 / 422：远端内容已变化（引擎会重试）；
 * - 429：限流；>=500：服务端异常。
 */
export function mapRemoteHttpError(
  provider: SyncProvider,
  status: number,
  data: unknown,
  fallback = '',
  headers?: Record<string, string>,
): SyncError {
  const label = SYNC_PROVIDER_LABEL[provider];
  const msg = extractRemoteMessage(data, fallback || `HTTP ${status}`);

  // GitHub 未认证配额 60 次/小时：403 且剩余配额为 0 属于限流，不是令牌失效
  const rateRemaining = headers?.['x-ratelimit-remaining'];
  if (status === 403 && rateRemaining === '0') {
    const reset = headers?.['x-ratelimit-reset'];
    return new SyncError('server', 403, `${label} 接口限流：配额已用尽，请稍后重试${reset ? `（重置时间戳 ${reset}）` : ''}`);
  }
  if (status === 429) {
    return new SyncError('server', status, `${label} 接口限流：${msg}`);
  }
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
    return new SyncError('server', status, `${label} 服务异常：${msg}`);
  }
  return new SyncError('unknown', status, `${label} 请求失败：${msg}`);
}

/**
 * 按配置创建对应的远程客户端。
 * 业务层统一通过此函数获取客户端，不再直接构造各家实现。
 */
export function createRemoteClient(config: SyncConfig, transport: HttpTransport): RemoteClient {
  // 路径解析按数据源校验：GitLab 允许多级 group/sub/repo，Gitee/GitHub 固定两段
  const { owner, repo } = parseRepoPath(config.repo, config.provider);
  const opts: RemoteClientOptions = { owner, repo, token: config.token.trim() };
  switch (config.provider) {
    case 'gitee':
      return new GiteeClient(transport, opts);
    case 'github':
      return new GitHubClient(transport, opts);
    case 'gitlab':
      return new GitLabClient(transport, opts);
  }
}
