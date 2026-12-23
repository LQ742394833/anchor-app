import { SyncError, type ShardKey, type SyncConfig, type SyncOutcome } from '@/app-types';
import type { DocEntry } from '@/domain/docs';
import { createEmptyWorkspace, mergeWorkspaces } from '@/domain/merge';
import { todayStr } from '@/domain/date';
import type { Meta, Note, Project, Task, WorkspaceData } from '@/domain/types';
import { GiteeClient, parseRepoPath, type RemoteTreeEntry } from './gitee';
import type { HttpTransport } from './transport';
import {
  getDocsTree,
  getLocalWorkspace,
  getSyncState,
  saveDocsTree,
  saveLocalWorkspace,
  saveSyncState,
  type SyncState,
} from '@/storage/db';

/**
 * Gitee 双向同步引擎（PRD 5.2：Pull → Merge → Push）。
 *
 * 设计要点：
 * 1. 只读写 `meta.json` / `tasks.json` / `projects.json` / `notes.json` 四个分片，绝不触碰
 *    `stickies.json`、`members.json`、`assignments.json`、`daily/*`、`.gitignore` 等 PC 专属文件；
 * 2. 合并完全复用 PC 端 `mergeWorkspaces`（按 id + updatedAt 的 LWW + 3 天墓碑清理），保证语义一致；
 * 3. 按远端文件 SHA 与本地上次同步记录做增量判断，减少无效请求与无意义提交；
 * 4. 推送遇到 409/422（同步间隙 PC 端刚提交）自动整轮重试，最多重试 2 次；
 * 5. JSON 落盘统一 `JSON.stringify(data, null, 2) + '\n'`（UTF-8 / LF），与 PC 端保持一致。
 */

/** 参与同步的四个分片与仓库文件名映射 */
const SHARD_FILES: ReadonlyArray<{ shard: ShardKey; file: string }> = [
  { shard: 'meta', file: 'meta.json' },
  { shard: 'tasks', file: 'tasks.json' },
  { shard: 'projects', file: 'projects.json' },
  { shard: 'notes', file: 'notes.json' },
];

/** 单个分片允许的最大推送重试次数（首次 + 2 次冲突重试） */
const MAX_PUSH_ATTEMPTS = 3;

/** 引擎依赖的本地存储适配器（测试时可注入内存实现） */
export interface SyncStorageAdapter {
  loadWorkspace(): Promise<WorkspaceData | null>;
  saveWorkspace(data: WorkspaceData): Promise<void>;
  loadSyncState(): Promise<SyncState>;
  saveSyncState(state: SyncState): Promise<void>;
  loadDocsTree(): Promise<DocEntry[]>;
  saveDocsTree(tree: DocEntry[]): Promise<void>;
}

/** 使用 IndexedDB 的默认存储适配器 */
export function createIndexedDbStorage(): SyncStorageAdapter {
  return {
    loadWorkspace: getLocalWorkspace,
    saveWorkspace: saveLocalWorkspace,
    loadSyncState: getSyncState,
    saveSyncState,
    loadDocsTree: getDocsTree,
    saveDocsTree,
  };
}

/** 同步完成后的完整结果（合并后的工作区需要回写 Store） */
export interface SyncRunResult extends SyncOutcome {
  workspace: WorkspaceData;
  syncState: SyncState;
}

/** 对对象键排序后的稳定序列化，用于判断「合并结果是否真的与远端不同」 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(',')}}`;
}

/** 统一落盘格式：2 空格缩进 + 末尾换行（PRD 4.2） */
export function serializeShard(shard: ShardKey, value: unknown): string {
  void shard;
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** 解析远端分片 JSON，失败即抛错（不静默兜底） */
function parseRemoteJson(file: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new SyncError(
      'server',
      0,
      `远端 ${file} 不是合法 JSON，已中止同步：${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/** 远端分片内容是否为数组结构校验 */
function assertArray(file: string, value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    throw new SyncError('server', 0, `远端 ${file} 应为数组，实际类型为 ${typeof value}`);
  }
  return value;
}

/** 读取分片对应的字段值 */
function shardValue(workspace: WorkspaceData, shard: ShardKey): unknown {
  switch (shard) {
    case 'meta':
      return workspace.meta;
    case 'tasks':
      return workspace.tasks;
    case 'projects':
      return workspace.projects;
    case 'notes':
      return workspace.notes;
  }
}

/**
 * 远端缺失该文件时，是否应该新建。
 * 注意：dirtyShards 统一使用仓库文件名（如 `meta.json`），与 Store 写入口径保持一致。
 * meta 仅在本地显式改过才建，其余分片有数据才建。
 */
function shouldCreateMissing(shard: ShardKey, value: unknown, dirtyShards: string[]): boolean {
  if (shard === 'meta') {
    return dirtyShards.includes('meta.json');
  }
  return Array.isArray(value) && value.length > 0;
}

/** 生成统一提交信息前缀（PRD 5.1） */
export function formatCommitMessage(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `sync(anchor-mobile): ${y}-${m}-${d} ${hh}:${mm}`;
}

/** 判断 docs 下相对路径是否属于知识库受管文档（Phase 1 仅 Markdown 与 PDF） */
function isManageableDocPath(relPath: string): boolean {
  if (!relPath || relPath === 'meta.json') return false;
  return /\.(md|pdf)$/i.test(relPath);
}

/** 由远端文件树生成知识库目录索引（docs/** 下的 blob 与合成目录节点） */
export function buildDocsIndexFromTree(entries: RemoteTreeEntry[]): DocEntry[] {
  const docs: DocEntry[] = [];
  const dirSeen = new Set<string>();

  for (const entry of entries) {
    if (entry.type !== 'blob') continue;
    if (!entry.path.startsWith('docs/')) continue;
    const relPath = entry.path.slice('docs/'.length);
    if (!isManageableDocPath(relPath)) continue;

    // 补齐父级目录节点，保证 buildDocTree 能挂对树
    const segments = relPath.split('/');
    for (let i = 1; i < segments.length; i += 1) {
      const dirPath = segments.slice(0, i).join('/');
      if (!dirSeen.has(dirPath)) {
        dirSeen.add(dirPath);
        docs.push({
          relPath: dirPath,
          name: segments[i - 1],
          isDir: true,
          updatedAt: 0,
          size: 0,
        });
      }
    }

    docs.push({
      relPath,
      name: segments[segments.length - 1],
      isDir: false,
      updatedAt: 0,
      size: entry.size,
    });
  }

  return docs.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

/** 单轮同步实现（Pull → Merge → Push），由 runSync 包一层冲突重试 */
async function attemptSync(
  config: SyncConfig,
  storage: SyncStorageAdapter,
  transport: HttpTransport,
): Promise<SyncRunResult> {
  const startedAt = Date.now();
  const { owner, repo } = parseRepoPath(config.repo);
  const client = new GiteeClient(transport, { owner, repo, token: config.token.trim() });

  // 1. 拉取分支 HEAD 与全仓文件树（仅 1 次请求）
  const branch = await client.getBranch(config.branch || 'main');
  const treeEntries = await client.getTree(branch.sha);
  const remoteMap = new Map(treeEntries.map((e) => [e.path, e]));

  const prevState = await storage.loadSyncState();
  const prevWorkspace = await storage.loadWorkspace();
  const localWorkspace = prevWorkspace ?? createEmptyWorkspace(todayStr());

  // 2. Pull：仅拉取 SHA 发生变化的四个核心分片
  const pulled: string[] = [];
  const fetched: Partial<Record<ShardKey, { text: string; sha: string }>> = {};
  for (const { shard, file } of SHARD_FILES) {
    const entry = remoteMap.get(file);
    if (!entry) continue;
    if (prevState.lastSyncedShas[file] === entry.sha) continue;
    const text = await client.getBlobText(entry.sha);
    fetched[shard] = { text, sha: entry.sha };
    pulled.push(file);
  }

  // 3. Merge：构造远端工作区（缺失的分片沿用本地，等价于空合并），再执行 PC 同款 LWW 合并
  const remoteTasks = fetched.tasks
    ? (assertArray('tasks.json', parseRemoteJson('tasks.json', fetched.tasks.text)) as Task[])
    : localWorkspace.tasks;
  const remoteProjects = fetched.projects
    ? (assertArray('projects.json', parseRemoteJson('projects.json', fetched.projects.text)) as Project[])
    : localWorkspace.projects;
  const remoteNotes = fetched.notes
    ? (assertArray('notes.json', parseRemoteJson('notes.json', fetched.notes.text)) as Note[])
    : localWorkspace.notes;
  const remoteMeta = fetched.meta
    ? (parseRemoteJson('meta.json', fetched.meta.text) as Meta)
    : localWorkspace.meta;

  const remoteWorkspace: WorkspaceData = {
    meta: remoteMeta,
    tasks: remoteTasks,
    projects: remoteProjects,
    notes: remoteNotes,
    stickies: localWorkspace.stickies ?? [],
  };

  const merged = mergeWorkspaces(localWorkspace, remoteWorkspace, Date.now());
  // 移动端不维护桌面便签，合并后保持本地为空数组，且永不写回 stickies.json
  merged.stickies = localWorkspace.stickies ?? [];

  // 4. Push：仅推送合并结果确实与远端不同的分片
  const nextSyncedShas: Record<string, string> = { ...prevState.lastSyncedShas };
  const pushed: string[] = [];
  const message = formatCommitMessage(new Date());
  const dirtyShards = prevState.dirtyShards ?? [];

  for (const { shard, file } of SHARD_FILES) {
    const entry = remoteMap.get(file);
    const mergedValue = shardValue(merged, shard);
    const fetchedShard = fetched[shard];

    let needPush = false;
    if (!entry) {
      needPush = shouldCreateMissing(shard, mergedValue, dirtyShards);
    } else if (fetchedShard) {
      const remoteValue = parseRemoteJson(file, fetchedShard.text);
      needPush = stableStringify(mergedValue) !== stableStringify(remoteValue);
    } else if (dirtyShards.includes(file)) {
      needPush = true;
    }

    if (!needPush) {
      if (entry) nextSyncedShas[file] = entry.sha;
      continue;
    }

    const text = serializeShard(shard, mergedValue);
    const writeResult = await client.putFile(file, text, {
      branch: config.branch || 'main',
      message,
      sha: entry?.sha ?? null,
    });
    pushed.push(file);
    if (writeResult.sha) {
      nextSyncedShas[file] = writeResult.sha;
    } else {
      // 响应未带新 SHA 时删除旧记录，下次同步会重新对比远端内容
      delete nextSyncedShas[file];
    }
  }

  // 5. 刷新知识库目录索引与文档基线 SHA（Phase 1 只拉目录不下载正文）
  const docsIndex = buildDocsIndexFromTree(treeEntries);
  await storage.saveDocsTree(docsIndex);
  const docsBaseShas: Record<string, string> = {};
  for (const entry of treeEntries) {
    if (entry.type !== 'blob' || !entry.path.startsWith('docs/')) continue;
    const relPath = entry.path.slice('docs/'.length);
    // 与目录索引同口径过滤：仅记录受管文档基线，避免图片等资源污染 docsBaseShas
    if (!isManageableDocPath(relPath)) continue;
    docsBaseShas[relPath] = entry.sha;
  }

  // 6. 落盘本地工作区与同步状态
  const nextState: SyncState = {
    lastSyncAt: Date.now(),
    lastSyncedShas: nextSyncedShas,
    docsBaseShas,
    dirty: false,
    dirtyShards: [],
    lastHeadSha: branch.sha,
  };
  await storage.saveWorkspace(merged);
  await storage.saveSyncState(nextState);

  return {
    pulled,
    pushed,
    conflicts: [],
    durationMs: Date.now() - startedAt,
    headSha: branch.sha,
    workspace: merged,
    syncState: nextState,
  };
}

/** 判断错误是否属于可重试的远端冲突（同步间隙 PC 端刚推了新提交） */
function isRetryableConflict(err: unknown): boolean {
  return (
    err instanceof SyncError &&
    (err.status === 409 || err.status === 422 || err.code === 'conflict')
  );
}

/**
 * 执行一次完整双向同步。
 * 遇到 409/422 冲突会重新 Pull → Merge → Push，最多重试 2 次（共 3 轮）。
 */
export async function runSync(
  config: SyncConfig,
  storage: SyncStorageAdapter,
  transport: HttpTransport,
): Promise<SyncRunResult> {
  if (!config.repo.trim() || !config.token.trim()) {
    throw new SyncError('config', 0, '请先填写 Gitee 仓库路径与私人令牌');
  }

  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= MAX_PUSH_ATTEMPTS; attempt += 1) {
    try {
      return await attemptSync(config, storage, transport);
    } catch (err) {
      lastErr = err;
      if (!isRetryableConflict(err) || attempt === MAX_PUSH_ATTEMPTS) {
        throw err;
      }
    }
  }
  throw lastErr;
}

/** 测试连接：验证仓库路径、分支与令牌是否可用 */
export async function testConnection(
  config: Pick<SyncConfig, 'repo' | 'branch' | 'token'>,
  transport: HttpTransport,
): Promise<{ ok: true; branch: string; sha: string }> {
  if (!config.repo.trim() || !config.token.trim()) {
    throw new SyncError('config', 0, '请先填写 Gitee 仓库路径与私人令牌');
  }
  const { owner, repo } = parseRepoPath(config.repo);
  const client = new GiteeClient(transport, { owner, repo, token: config.token.trim() });
  const branch = await client.getBranch(config.branch || 'main');
  return { ok: true, branch: branch.name, sha: branch.sha };
}
