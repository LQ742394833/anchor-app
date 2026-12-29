import {
  SYNC_PROVIDER_LABEL,
  SyncError,
  type ShardKey,
  type SyncConfig,
  type SyncOutcome,
} from '@/app-types';
import { normalizeDocRelPath, type DocEntry } from '@/domain/docs';
import { extractRelativeMdLinkTargets } from '@/domain/docMove';
import { buildConflictCopyRelPath, isManageableDocPath, isMarkdownDocPath, remoteDocContent } from '@/domain/docSync';
import { createEmptyWorkspace, mergeWorkspaces } from '@/domain/merge';
import { todayStr } from '@/domain/date';
import type { Meta, Note, Project, Task, WorkspaceData } from '@/domain/types';
import { createRemoteClient, type RemoteClient, type RemoteTreeEntry } from './remote';
import type { HttpTransport } from './transport';
import {
  deleteCachedDoc,
  getAllCachedDocs,
  getDocsTree,
  getLocalWorkspace,
  getSyncState,
  saveDocsTree,
  saveLocalWorkspace,
  saveSyncState,
  setCachedDoc,
  type CachedDoc,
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
  /** 读取全部已缓存文档（含未推送的脏编辑），用于文档同步与基线校验 */
  loadCachedDocs(): Promise<CachedDoc[]>;
  /** 写入/覆盖单篇文档缓存 */
  saveCachedDoc(doc: CachedDoc): Promise<void>;
  /** 删除单篇文档缓存 */
  deleteCachedDoc(relPath: string): Promise<void>;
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
    loadCachedDocs: getAllCachedDocs,
    saveCachedDoc: setCachedDoc,
    deleteCachedDoc,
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

/**
 * 从 (fromSha, toSha] 的提交历史还原「仓库路径 → 最后修改时间（毫秒）」。
 * PC 端用本地文件 mtime 统计复盘文档，移动端无法读 mtime，只能用每次变更的 commit 时间还原；
 * 提交按时间升序返回，后提交的覆盖先提交的。
 */
async function loadCommitFileTimes(
  client: RemoteClient,
  fromSha: string | null,
  toSha: string,
): Promise<Map<string, number>> {
  const times = new Map<string, number>();
  if (!fromSha || fromSha === toSha) return times;
  const commits = await client.getCommits(fromSha, toSha);
  for (const c of commits) {
    if (c.timestamp <= 0) continue;
    for (const p of c.files) times.set(p, c.timestamp);
  }
  return times;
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

/**
 * 由远端文件树生成知识库目录索引（docs/** 下的 blob 与合成目录节点）。
 * 非受管文件（如空目录占位文件 `.keep`、docs 内图片资源）不作为文档节点展示，
 * 但仍会补齐其父级目录节点，保证移动端可展示/管理空目录与资源目录。
 */
export function buildDocsIndexFromTree(entries: RemoteTreeEntry[]): DocEntry[] {
  const docs: DocEntry[] = [];
  const dirSeen = new Set<string>();

  for (const entry of entries) {
    if (entry.type !== 'blob') continue;
    if (!entry.path.startsWith('docs/')) continue;
    const relPath = entry.path.slice('docs/'.length);

    // 补齐父级目录节点，保证 buildDocTree 能挂对树（含仅含占位文件的空目录）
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

    // 受管文档（Markdown / PDF / HTML）才作为文件节点进入目录索引
    if (!isManageableDocPath(relPath)) continue;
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
  const client = createRemoteClient(config, transport);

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

  // 5. 刷新知识库目录索引与文档基线 SHA（目录全量从树重建）
  const docsIndex = buildDocsIndexFromTree(treeEntries);
  const docsBaseShas: Record<string, string> = {};
  const assetShas: Record<string, string> = {};
  // 文档变更时间：优先用 Git 提交历史还原每篇文档的「最后真实修改时间」（对齐 PC 端本地文件 mtime，
  // 让复盘「知识库文档记录」按真实修改时间倒序）；提交历史未覆盖到的文档退回统一 now
  const commitFileTimes = await loadCommitFileTimes(client, prevState.lastHeadSha ?? null, branch.sha);
  const now = Date.now();
  const docUpdatedAt: Record<string, number> = {};
  const prevDocUpdatedAt = prevState.docUpdatedAt ?? {};
  for (const entry of treeEntries) {
    if (entry.type !== 'blob') continue;
    if (entry.path.startsWith('docs/')) {
      const relPath = entry.path.slice('docs/'.length);
      // 与目录索引同口径过滤：仅记录受管文档基线，避免图片等资源污染 docsBaseShas
      if (isManageableDocPath(relPath)) {
        docsBaseShas[relPath] = entry.sha;
        const prevSha = prevState.docsBaseShas?.[relPath];
        const commitTs = commitFileTimes.get(`docs/${relPath}`);
        if (commitTs !== undefined) {
          // 提交历史精确给出本轮增量内最后一次修改该文档的时间，权威于历史缓存与 now
          docUpdatedAt[relPath] = commitTs;
        } else if (prevSha && prevSha === entry.sha && prevDocUpdatedAt[relPath]) {
          // 内容未变：沿用历史记录的时间
          docUpdatedAt[relPath] = prevDocUpdatedAt[relPath];
        } else if (prevSha && prevSha !== entry.sha) {
          // 已同步过且 sha 变化但提交历史未覆盖：记为本次发现变化的时间
          docUpdatedAt[relPath] = now;
        } else if (!prevSha && Object.keys(prevState.docsBaseShas ?? {}).length > 0) {
          // 已同步过基线但仓库新增了这篇文档
          docUpdatedAt[relPath] = now;
        } else if (!prevSha && prevDocUpdatedAt[relPath]) {
          docUpdatedAt[relPath] = prevDocUpdatedAt[relPath];
        }
      } else if (relPath !== 'meta.json') {
        // docs/ 内的图片等非文档资源同样按需缓存（与 attachments/ 同口径）
        assetShas[relPath] = entry.sha;
      }
    } else if (entry.path.startsWith('attachments/')) {
      assetShas[entry.path] = entry.sha;
    }
  }

  // 6. 文档正文同步（按需缓存 + 本地脏编辑推送 + 两端同改冲突副本）
  const docResult = await syncDirtyDocs({
    client,
    branch: config.branch || 'main',
    message,
    docsBaseShas,
    docsTree: docsIndex,
    dirtyDocs: prevState.dirtyDocs ?? [],
    storage,
    pushed,
  });
  // 目录索引最终版（含本次新增的冲突副本），只在同步末尾落盘一次，保证新引用触发界面重渲染
  await storage.saveDocsTree(docResult.nextTree);

  // 6.2 刷新本地相对链接索引：仅保留仍存在于远端树中的文档，并用已缓存正文重算链接目标
  const linkIndex: Record<string, string[]> = {};
  for (const cached of await storage.loadCachedDocs()) {
    const rel = normalizeDocRelPath(cached.relPath);
    if (!isMarkdownDocPath(rel) || !docsBaseShas[rel]) continue;
    linkIndex[rel] = extractRelativeMdLinkTargets(rel, cached.content);
  }
  // 清理指向已不存在文档的待补校验记录
  const pendingLinkCheck = (prevState.pendingLinkCheck ?? []).filter((p) => !!docsBaseShas[p.relPath] && isMarkdownDocPath(p.relPath));

  // 6.5 清理移动/重命名后遗留的旧远端路径（失败过的旧路径在这里按当前远端树 sha 自动补删）
  const pendingDeletes = [...(prevState.pendingDeletes ?? [])];
  const stillPendingDeletes: string[] = [];
  if (pendingDeletes.length > 0) {
    const remoteTreeByPath = new Map(treeEntries.map((e) => [e.path, e]));
    for (const oldRepoPath of pendingDeletes) {
      // 目标新路径上已有文件时旧路径可能已被清理，直接跳过
      const remoteEntry = remoteTreeByPath.get(oldRepoPath);
      if (!remoteEntry) continue;
      // 仅清理 docs/ 下受管文档与资源文件，避免越权删除其它路径
      if (!oldRepoPath.startsWith('docs/') || oldRepoPath === 'docs/meta.json') continue;
      try {
        await client.deleteFile(oldRepoPath, {
          branch: config.branch || 'main',
          message,
          sha: remoteEntry.sha,
        });
        pushed.push(oldRepoPath);
      } catch {
        stillPendingDeletes.push(oldRepoPath);
      }
    }
  }

  // 7. 落盘本地工作区与同步状态（仍有未成功的脏文档时保留 dirtyDocs，等待下次重试）
  const remainingDirtyDocs = docResult.remainingDirty;
  const nextState: SyncState = {
    lastSyncAt: Date.now(),
    lastSyncedShas: nextSyncedShas,
    docsBaseShas,
    assetShas,
    docUpdatedAt,
    dirty: remainingDirtyDocs.length > 0 || stillPendingDeletes.length > 0,
    dirtyShards: [],
    dirtyDocs: remainingDirtyDocs,
    pendingDeletes: stillPendingDeletes,
    linkIndex,
    pendingLinkCheck,
    lastHeadSha: branch.sha,
  };
  await storage.saveWorkspace(merged);
  await storage.saveSyncState(nextState);

  return {
    pulled,
    pushed,
    conflicts: docResult.conflicts,
    durationMs: Date.now() - startedAt,
    headSha: branch.sha,
    workspace: merged,
    syncState: nextState,
  };
}

/** 文档同步上下文 */
interface DocSyncContext {
  client: RemoteClient;
  branch: string;
  message: string;
  docsBaseShas: Record<string, string>;
  docsTree: DocEntry[];
  dirtyDocs: string[];
  storage: SyncStorageAdapter;
  pushed: string[];
}

/** 文档同步结果：冲突副本列表、失败待重试的脏文档、含冲突副本的最新目录索引 */
interface DocSyncResult {
  conflicts: string[];
  remainingDirty: string[];
  nextTree: DocEntry[];
}

/**
 * 知识库文档同步（PRD 5.2 冲突规则）：
 * - 仅本地改、远端未变（remoteSha === baseSha）→ PUT 推送本地版本（带旧 sha）；
 * - 仅远端改、本地未改 → 刷新本地缓存基线（若缓存存在则覆盖）；
 * - 两端同改（remoteSha !== baseSha 且本地有脏改）→ 保留远端主文件，本地版本另存为
 *   `<stem>.conflict-YYYYMMDD-HHMMSS.md` 并 POST 到同目录，记录到冲突列表提示用户。
 * 远端新增但本地无缓存的文档不做主动下载（按需阅读时再拉取）。
 * 单篇文档推送失败不中止整轮同步，保留在 remainingDirty 中等待下次重试。
 */
async function syncDirtyDocs(ctx: DocSyncContext): Promise<DocSyncResult> {
  const { client, branch, message, docsBaseShas, docsTree, storage, pushed } = ctx;
  const conflicts: string[] = [];
  const remainingDirty: string[] = [];
  const dirtyList = Array.from(new Set(ctx.dirtyDocs.map((p) => normalizeDocRelPath(p))));
  if (dirtyList.length === 0) {
    return { conflicts, remainingDirty, nextTree: docsTree };
  }

  const cachedDocs = await storage.loadCachedDocs();
  const cacheByPath = new Map<string, CachedDoc>();
  for (const doc of cachedDocs) cacheByPath.set(normalizeDocRelPath(doc.relPath), doc);

  // 远端同名文件集合（用于冲突副本重名顺延）
  const existingRelPaths = Object.keys(docsBaseShas);
  // 目录索引副本：新增冲突副本时改写为新数组，避免原地 push 后引用不变导致界面不刷新
  let nextTree: DocEntry[] = docsTree;

  /** 把冲突副本补进本次目录索引，便于同步完成后立即在知识库看到 */
  const addDocToTree = (relPath: string, size: number) => {
    const segments = relPath.split('/');
    const dirSeen = new Set(nextTree.filter((d) => d.isDir).map((d) => d.relPath));
    const appended: DocEntry[] = [];
    for (let i = 1; i < segments.length; i += 1) {
      const dirPath = segments.slice(0, i).join('/');
      if (!dirSeen.has(dirPath)) {
        dirSeen.add(dirPath);
        appended.push({
          relPath: dirPath,
          name: segments[i - 1],
          isDir: true,
          updatedAt: 0,
          size: 0,
        });
      }
    }
    if (!nextTree.some((d) => !d.isDir && d.relPath === relPath)) {
      appended.push({
        relPath,
        name: segments[segments.length - 1],
        isDir: false,
        updatedAt: 0,
        size,
      });
    }
    if (appended.length > 0) {
      nextTree = [...nextTree, ...appended].sort((a, b) => a.relPath.localeCompare(b.relPath));
    }
  };

  for (const relPath of dirtyList) {
    const local = cacheByPath.get(relPath);
    // 本地无缓存正文可推：清除脏标记即可（防御性）
    if (!local) continue;

    try {
      const remotePath = `docs/${relPath}`;
      const remoteSha = docsBaseShas[relPath] ?? null;
      const baseSha = local.baseSha ?? local.sha ?? null;

      if (!remoteSha) {
        // 远端不存在该文档：本地编辑成果用 POST 重新创建
        const write = await client.putFile(remotePath, remoteDocContent(local.content), {
          branch,
          message,
          sha: null,
        });
        if (write.sha) docsBaseShas[relPath] = write.sha;
        await storage.saveCachedDoc({
          ...local,
          sha: write.sha ?? undefined,
          baseSha: write.sha ?? undefined,
          dirty: false,
          updatedAt: Date.now(),
        });
        pushed.push(remotePath);
        continue;
      }

      const remoteChanged = baseSha !== remoteSha;
      if (!remoteChanged) {
        // 远端未变：推送本地版本（带旧 sha 乐观锁）
        const write = await client.putFile(remotePath, remoteDocContent(local.content), {
          branch,
          message,
          sha: remoteSha,
        });
        const nextSha = write.sha ?? remoteSha;
        docsBaseShas[relPath] = nextSha;
        await storage.saveCachedDoc({
          ...local,
          sha: nextSha,
          baseSha: nextSha,
          dirty: false,
          updatedAt: Date.now(),
        });
        pushed.push(remotePath);
        continue;
      }

      // 两端同改：保留远端主文件，本地版本另存为冲突副本推送
      const conflictRelPath = buildConflictCopyRelPath(relPath, new Date(), existingRelPaths);
      existingRelPaths.push(conflictRelPath);
      const conflictRepoPath = `docs/${conflictRelPath}`;
      const write = await client.putFile(conflictRepoPath, remoteDocContent(local.content), {
        branch,
        message,
        sha: null,
      });
      conflicts.push(conflictRelPath);
      pushed.push(conflictRepoPath);
      if (write.sha) docsBaseShas[conflictRelPath] = write.sha;
      addDocToTree(conflictRelPath, local.content.length);
      await storage.saveCachedDoc({
        relPath: conflictRelPath,
        content: local.content,
        updatedAt: Date.now(),
        sha: write.sha ?? undefined,
        baseSha: write.sha ?? undefined,
        dirty: false,
      });
      // 主文档缓存恢复为远端基线，丢弃本地脏改标记（本地版本已保存在冲突副本）
      try {
        const remoteText = await client.getBlobText(remoteSha);
        await storage.saveCachedDoc({
          relPath,
          content: remoteText,
          updatedAt: Date.now(),
          sha: remoteSha,
          baseSha: remoteSha,
          dirty: false,
        });
      } catch {
        // 远端正文拉取失败时仅更新基线 sha，缓存内容保持本地版本但不再标脏
        await storage.saveCachedDoc({
          ...local,
          sha: remoteSha,
          baseSha: remoteSha,
          dirty: false,
          updatedAt: Date.now(),
        });
      }
    } catch (err) {
      // 单篇文档同步失败：保留脏标记等待下次同步重试，并继续处理其它文档
      void err;
      remainingDirty.push(relPath);
    }
  }

  return { conflicts, remainingDirty, nextTree };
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
    throw new SyncError('config', 0, `请先填写 ${SYNC_PROVIDER_LABEL[config.provider] ?? SYNC_PROVIDER_LABEL.gitee} 仓库路径与私人令牌`);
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
  config: Pick<SyncConfig, 'repo' | 'branch' | 'token'> & {
    provider?: SyncConfig['provider'];
  },
  transport: HttpTransport,
): Promise<{ ok: true; branch: string; sha: string }> {
  // 未指定数据源时沿用旧行为（按 gitee 处理）；数据源只影响提示文案与客户端构造，不参与连接校验
  const provider = config.provider ?? 'gitee';
  if (!config.repo.trim() || !config.token.trim()) {
    throw new SyncError('config', 0, `请先填写 ${SYNC_PROVIDER_LABEL[provider]} 仓库路径与私人令牌`);
  }
  const client = createRemoteClient(
    {
      provider,
      repo: config.repo,
      branch: config.branch,
      token: config.token,
      autoPull: false,
      autoPush: false,
    },
    transport,
  );
  const branch = await client.getBranch(config.branch || 'main');
  return { ok: true, branch: branch.name, sha: branch.sha };
}
