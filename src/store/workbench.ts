import { useMemo } from 'react';
import { create } from 'zustand';
import {
  createId,
  isActive,
  type AccentColor,
  type Attachment,
  type Note,
  type PoeticSkinId,
  type Priority,
  type Project,
  type ProjectColor,
  type Task,
  type TaskStatus,
  type ThemeMode,
  type WorkspaceData,
} from '@/domain/types';
import {
  createEmptyWorkspace,
  normalizeTask,
  normalizeWorkspace,
  removeProjectFromWorkspace,
} from '@/domain/merge';
import { pickNextProjectColor } from '@/domain/projectColor';
import { buildTaskFieldsFromContent, getTaskDisplayTitle } from '@/domain/taskContent';
import { shiftDate, todayStr } from '@/domain/date';
import type {
  NoteDraft,
  SyncConfig,
  SyncOutcome,
  TaskDraft,
  TaskListFilter,
  TaskSubView,
  ToastMsg,
  UiPrefs,
} from '@/app-types';
import { SYNC_PROVIDER_LABEL, SyncError } from '@/app-types';

/**
 * 当前配置对应的数据源展示名（Gitee / GitHub / GitLab）。
 * 用于未配置同步等提示文案，避免界面与错误信息里写死某一家。
 */
function providerLabelOf(config: SyncConfig): string {
  return SYNC_PROVIDER_LABEL[config.provider] ?? SYNC_PROVIDER_LABEL.gitee;
}
import {
  DEFAULT_PREFS,
  EMPTY_SYNC_CONFIG,
  EMPTY_SYNC_STATE,
  clearAllLocalData,
  deleteCachedAsset,
  deleteCachedDoc,
  deleteCachedDocBlob,
  ensurePersistentStorage,
  getAllCachedAssets,
  getAllCachedDocBlobs,
  getAllCachedDocs,
  getCachedAsset,
  getCachedDoc,
  getCachedDocBlob,
  getDocsTree,
  getLocalWorkspace,
  getPinnedDocs,
  getPrefs,
  getSyncConfig,
  getSyncState,
  saveDocsTree,
  saveLocalWorkspace,
  savePinnedDocs,
  savePrefs,
  saveSyncConfig,
  saveSyncState,
  setCachedAsset,
  setCachedDoc,
  setCachedDocBlob,
  type PendingLinkCheck,
  type SyncState,
} from '@/storage/db';
import { createTransport } from '@/sync/transport';
import { createRemoteClient, type RemoteClient } from '@/sync/remote';
import { normalizeRepoPath } from '@/sync/repoPath';
import { runSync, testConnection } from '@/sync/engine';
import {
  buildAttachmentFileName,
  DOC_DIR_PLACEHOLDER_CONTENT,
  DOC_DIR_PLACEHOLDER_NAME,
  isMarkdownDocPath,
  remoteDocContent,
} from '@/domain/docSync';
import { compressImageBeforeUpload, inferImageExt, inferImageMime } from '@/domain/imageCompress';
import { extractDocsMarkdownFromZip } from '@/lib/zipExtract';
import { copyTextToClipboard } from '@/lib/clipboard';
import { buildBackupPayload, type BackupPayload } from '@/lib/backup';
import {
  buildDocMarkdownLink,
  ensureMdFileName,
  ensureRenamedDocFileName,
  getBaseName,
  getParentRelPath,
  isHtmlDocPath,
  isManageableDocFile,
  isMarkdownDocFile,
  isPdfDocPath,
  joinDocRelPath,
  normalizeDocRelPath,
  pruneDocOrderOnDelete,
  prunePinnedDocsOnDelete,
  remapDocOrderOnRename,
  remapPinnedDocsOnRename,
  reorderDocSiblings,
  resolveDuplicateDocRelPath,
  sanitizeEntryName,
  stripMdExtension,
  type DocEntry,
  type DocOrderMap,
} from '@/domain/docs';
import { isSameDocRoot } from '@/domain/docRoots';
import {
  extractRelativeMdLinkTargets,
  isLinkTargetAffected,
  mapRenamedDocRel,
  rewriteAttachmentRelativeDepth,
  rewriteMdLinksInContent,
  shouldInspectDocForLinkRewrite,
} from '@/domain/docMove';

/**
 * 工作区全局状态（Zustand 5）。
 *
 * 职责：
 * - 持有工作区数据（任务/项目/随手记/元信息）、界面偏好、同步配置与同步状态；
 * - 提供本地 CRUD 动作：写操作立刻落 IndexedDB 并标记脏分片，供同步引擎增量推送；
 * - 提供同步动作：调用 `sync/engine.ts` 并把合并结果回写本地状态。
 *
 * 协作对象：UI 组件通过 selector 订阅；`sync/manager.ts` 负责回到前台时的自动拉取调度。
 */

/** 需要标记为脏的分片文件名（与仓库根目录文件名一致） */
const SHARD_FILE = {
  meta: 'meta.json',
  tasks: 'tasks.json',
  projects: 'projects.json',
  notes: 'notes.json',
} as const;

type ShardFileName = (typeof SHARD_FILE)[keyof typeof SHARD_FILE];

/** 是否处于「已配置同步」状态 */
export function isSyncConfigured(config: SyncConfig): boolean {
  return !!config.repo.trim() && !!config.token.trim();
}

/** 知识库文档/文件夹移动或重命名后的结果（供 UI 决定展开目标目录、更新当前阅读路径与提示） */
export interface DocMoveResult {
  /** 是否至少完成了主路径搬迁（远端写入与旧路径清理成功） */
  ok: boolean;
  /** 迁移后的新相对路径（失败时为空串） */
  newRelPath: string;
  /** 知识库内被自动改写链接的其它文档数 */
  rewrittenCount: number;
  /** 旧路径删除失败数量（>0 时提示用户下次同步或手动清理） */
  cleanupFailed: number;
  /** 失败原因（ok=false 时给出） */
  error?: string;
}

/** 知识库文档/文件夹删除结果 */
export interface DocDeleteResult {
  ok: boolean;
  /** 已删除的远端文件数 */
  deletedCount: number;
  /** 本次删除失败、留待下次同步补删的路径数 */
  cleanupFailed: number;
  /** 失败原因或提醒（ok=false 或 cleanupFailed>0 时给出） */
  error?: string;
}

/** 知识库新建文档/目录结果 */
export interface DocCreateResult {
  ok: boolean;
  /** 新建后的相对路径（失败时为空串） */
  relPath: string;
  /** 失败原因（ok=false 时给出） */
  error?: string;
}

/** 知识库重命名/创建副本结果 */
export interface DocRenameResult {
  ok: boolean;
  /** 重命名/副本后的新相对路径（失败时为空串） */
  newRelPath: string;
  /** 失败原因（ok=false 时给出） */
  error?: string;
}

/** 受限并发映射（知识库移动时的网络请求并发控制） */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

/**
 * 补齐指定受管路径的所有父级目录节点（路径分段生成，缺少则追加到列表尾部）。
 * 供新建/移动/复制时同步更新本地 `docsTree`，避免依赖下一次整轮同步才显示目录。
 */
function appendMissingDirNodes(list: DocEntry[], relPath: string): void {
  const seenDirs = new Set(list.filter((e) => e.isDir).map((e) => e.relPath));
  const segs = relPath.split('/');
  for (let i = 1; i < segs.length; i += 1) {
    const dirPath = segs.slice(0, i).join('/');
    if (!seenDirs.has(dirPath)) {
      seenDirs.add(dirPath);
      list.push({ relPath: dirPath, name: segs[i - 1], isDir: true, updatedAt: 0, size: 0 });
    }
  }
}

interface WorkbenchState {
  /** 是否已完成 IndexedDB 首屏加载 */
  hydrated: boolean;
  /** 工作区数据（永不为 null，未加载前为空工作区） */
  workspace: WorkspaceData;
  /** 知识库目录索引（同步引擎按远端 docs/ 文件树生成） */
  docsTree: DocEntry[];
  /** 收藏置顶的知识库文档 relPath 列表（本地偏好，不入 Git） */
  pinnedDocs: string[];
  /** 界面偏好 */
  prefs: UiPrefs;
  /** 同步配置 */
  syncConfig: SyncConfig;
  /** 同步状态（SHA 基线 / 上次同步时间 / 脏标记） */
  syncState: SyncState;
  /** 是否正在同步 */
  syncing: boolean;
  /** 最近一次同步结果 */
  lastOutcome: SyncOutcome | null;
  /** 最近一次同步错误消息 */
  syncError: string | null;
  /** 全局 Toast */
  toast: ToastMsg | null;
  /** 首次加载错误（IndexedDB 不可用时） */
  loadError: string | null;
  /** 当前是否离线（navigator.onLine 的镜像：由 App 监听 online/offline 事件写入，用于驱动状态点重渲染） */
  offline: boolean;
  /** 设置离线状态（仅供 App 的网络事件监听调用） */
  setOffline: (offline: boolean) => void;

  /* ---------- 初始化 ---------- */
  hydrate: () => Promise<void>;
  reloadFromStorage: () => Promise<void>;

  /* ---------- 任务 ---------- */
  createTask: (draft: TaskDraft) => Task | null;
  updateTask: (id: string, draft: TaskDraft) => void;
  toggleDone: (id: string) => boolean;
  setTaskStatus: (id: string, status: TaskStatus) => void;
  /** 把任务排入指定日期（清空跨天起始日，保持单日排期） */
  assignTaskDueDate: (id: string, ymd: string) => void;
  /** 替换任务附件列表（编辑器保存） */
  setTaskAttachments: (id: string, attachments: Attachment[]) => void;
  softDeleteTask: (id: string) => void;
  /** 恢复刚被软删除的任务（撤销删除）：清空 deletedAt 并刷新 updatedAt，保留原任务字段 */
  restoreTask: (id: string) => boolean;
  /** 恢复被软删除的随手记（回收站「恢复」）：仅对已删除的随手记生效，返回是否成功 */
  restoreNote: (id: string) => boolean;
  /** 彻底删除一条已软删除的待办（回收站「彻底删除」，不可恢复） */
  purgeDeletedTask: (id: string) => boolean;
  /** 彻底删除一条已软删除的随手记（回收站「彻底删除」，不可恢复） */
  purgeDeletedNote: (id: string) => boolean;
  /** 清空回收站：彻底移除全部已软删除的待办与随手记，返回移除条数 */
  purgeAllDeleted: () => number;
  /** 顺延全部逾期任务到明天（对齐 PC postponeAllOverdue） */
  postponeAllOverdue: () => number;

  /* ---------- 项目 ---------- */
  createProject: (name: string, color?: ProjectColor) => Project | null;
  updateProject: (id: string, patch: { name?: string; color?: ProjectColor }) => void;
  softDeleteProject: (id: string, mode: 'keep' | 'deleteAll') => void;

  /* ---------- 随手记 ---------- */
  createNote: (draft: NoteDraft) => Note | null;
  updateNote: (id: string, draft: NoteDraft) => void;
  softDeleteNote: (id: string) => void;

  /* ---------- 知识库文档（按需拉取 / 编辑 / 冲突 / 预览） ---------- */
  readDocContent: (relPath: string) => Promise<{ content: string; fromCache: boolean } | { error: string }>;
  /** 通过 1 次 ZIP 归档下载批量拉取缺失 Markdown 文档并写入本地缓存与链接索引 */
  batchFetchDocsFromArchive: (
    relPaths: string[],
  ) => Promise<{ fetched: Record<string, string>; fallbackReason?: string }>;
  /** 读取 HTML 文档正文（仅预览，不缓存为可编辑脏文档；复用缓存与远端拉取） */
  readHtmlDocContent: (relPath: string) => Promise<{ content: string; fromCache: boolean } | { error: string }>;
  /** 按需读取 PDF 等二进制文档并缓存（返回 Blob，失败抛错） */
  readDocBlob: (relPath: string) => Promise<{ blob: Blob; fromCache: boolean }>;
  saveDocContent: (relPath: string, content: string) => Promise<boolean>;
  /** 按需读取附件 Blob（返回 object URL；失败返回 null） */
  loadAssetObjectUrl: (relPath: string) => Promise<string | null>;
  /** 上传图片附件（压缩 → 写 Gitee attachments/ → 写缓存），返回入库的 Attachment */
  uploadImageAttachment: (file: File) => Promise<Attachment | null>;
  /** 替换随手记附件列表（编辑器保存） */
  setNoteAttachments: (id: string, attachments: Attachment[]) => void;
  /** 更新知识库目录自定义顺序（写入 meta.json 的 docOrder / docOrderUpdatedAt） */
  updateDocOrder: (docOrder: DocOrderMap) => void;
  /**
   * 移动或重命名知识库文件/目录（含跨目录移动）：新建工作流「新路径写入 → 旧路径删除」，
   * 同时重写全库受影响的相对链接与 `attachments/` 相对深度，并同步更新本地缓存与目录索引。
   */
  moveDocEntry: (
    srcRelPath: string,
    targetDirRelPath: string,
    insertHint?: { targetRelPath: string; position: 'before' | 'after' },
    /** 可选：重命名场景下传入新名称（同目录内改名时目标目录保持不变） */
    newName?: string,
  ) => Promise<DocMoveResult>;
  /**
   * 删除知识库文件或目录（递归删除目录下全部文件）：
   * 经 Gitee 内容接口逐个 DELETE 远端文件，同步清理本地目录索引、基线、链接索引、缓存与 docOrder；
   * 删除失败的旧路径记入 pendingDeletes，由下一轮同步按远端树自动补删。
   */
  deleteDocEntry: (relPath: string, isDir: boolean) => Promise<DocDeleteResult>;
  /**
   * 新建知识库文档（`kind='doc'`，写入 `# 标题\n\n` 的 Markdown）或目录（`kind='dir'`）：
   * 经 Gitee contents POST 写入（空目录用 `.keep` 占位文件，PC 端扫描会忽略点开头文件但保留目录），
   * 同时更新本地索引、基线与缓存。
   */
  createDocEntry: (
    parentDirRelPath: string,
    name: string,
    kind: 'doc' | 'dir',
    /** 可选：文档初始正文（不传时写入 `# 标题\n\n` 的空白骨架）。随手记转知识库文档时传正文 */
    initialContent?: string,
  ) => Promise<DocCreateResult>;
  /**
   * 重命名知识库文件或目录（同目录内改名，复用 `moveDocEntry` 的写入新路径 → 删旧路径 → 改写链接流程）。
   */
  renameDocEntry: (relPath: string, rawNewName: string) => Promise<DocRenameResult>;
  /**
   * 为 Markdown 文档创建副本（同目录 `<名> 副本.md`）：仅支持 Markdown；
   * 远端 POST 新文件，本地写入索引、基线与缓存。PDF/HTML 不支持副本。
   */
  duplicateDocEntry: (relPath: string) => Promise<DocRenameResult>;
  /** 切换文档或目录收藏置顶（文件与目录均支持；收藏结果存于本地 kv，不入 Git） */
  togglePinDoc: (relPath: string) => Promise<void>;
  /** 生成并复制文档的 Markdown 引用链接（相对 `baseDocRelPath`，未指定时相对 docs 根） */
  copyDocRefLink: (relPath: string, baseDocRelPath?: string | null) => Promise<{ ok: boolean; link: string }>;

  /* ---------- 偏好 ---------- */
  updatePrefs: (patch: Partial<UiPrefs>) => Promise<void>;
  setTheme: (theme: ThemeMode) => Promise<void>;
  setSkin: (skin: PoeticSkinId) => Promise<void>;
  setAccent: (accent: AccentColor) => Promise<void>;
  /** 设置字号档位（小 / 正常 / 大 / 超大） */
  setFontScale: (scale: UiPrefs['fontScale']) => Promise<void>;

  /* ---------- 同步 ---------- */
  saveSyncSettings: (config: SyncConfig) => Promise<void>;
  testSync: (config: SyncConfig) => Promise<{ ok: true; branch: string } | { ok: false; message: string }>;
  syncNow: () => Promise<boolean>;
  clearSyncError: () => void;

  /* ---------- 本地数据清理 ---------- */
  wipeAllLocalData: () => Promise<void>;

  /* ---------- 本地备份 ---------- */
  /** 导出当前本机数据为备份载荷（不含 Gitee 令牌）；调用方负责触发下载 */
  exportWorkspaceBackup: () => BackupPayload;
  /** 从备份载荷恢复本机数据；校验失败抛出带中文说明的错误，不做静默兜底 */
  importWorkspaceBackup: (payload: BackupPayload) => Promise<void>;

  /* ---------- Toast ---------- */
  showToast: (
    text: string,
    tone?: 'ok' | 'err',
    action?: { label: string; onClick: () => void },
  ) => void;
  dismissToast: () => void;
}

/** 解析随手记标签输入（空格/逗号/中文逗号分隔，去重，最多 6 个，与 PC normalizeWorkspace 限制一致） */
export function parseTagsInput(raw: string): string[] {
  const tags = raw
    .split(/[\s,，]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  return Array.from(new Set(tags)).slice(0, 6);
}

/** 是否已完成（done 与 status 双口径对齐 PC） */
export function isTaskDone(t: Pick<Task, 'done' | 'status'>): boolean {
  return !!(t.done || t.status === 'done');
}

/** 从单框正文构造持久化字段：标题取首行纯文本，note 保存完整 Markdown */
function buildTaskFields(draft: TaskDraft): { title: string; note: string; contentEmpty: boolean } {
  const fields = buildTaskFieldsFromContent(draft.content);
  return { title: fields.title, note: fields.note, contentEmpty: !fields.title && !fields.note.trim() };
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

/** 自动推送去抖时长：连续编辑合并为一次推送，避免每次击键都触发同步 */
const AUTO_PUSH_DEBOUNCE_MS = 2500;
let autoPushTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * 去抖调度自动推送（由 persist 在每次本地写操作后调用）。
 * 仅在「已开启 autoPush + 已配置仓库 + 有网」时生效；正在同步时顺延到下一轮。
 */
function scheduleAutoPush(get: () => WorkbenchState): void {
  const state = get();
  if (!state.syncConfig.autoPush) return;
  if (!isSyncConfigured(state.syncConfig)) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (autoPushTimer) clearTimeout(autoPushTimer);
  autoPushTimer = setTimeout(() => {
    autoPushTimer = null;
    const latest = get();
    if (!latest.syncConfig.autoPush || !isSyncConfigured(latest.syncConfig)) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (latest.syncing) {
      // 同步进行中又发生本地写：顺延一轮，确保同步完成后再推一次
      scheduleAutoPush(get);
      return;
    }
    void latest.syncNow();
  }, AUTO_PUSH_DEBOUNCE_MS);
}

export const useWorkbench = create<WorkbenchState>((set, get) => {
  /**
   * 持久化工作区并标记脏分片。
   * 写操作全部经此函数，保证「内存状态 / IndexedDB / 脏队列」三者一致。
   * 开启「本地修改后自动推送」且已配置仓库时，去抖触发一次同步；
   * 离线或未配置则只保留脏队列，等待手动同步。
   */
  async function persist(workspace: WorkspaceData, dirtyShards: ShardFileName[]): Promise<void> {
    const prev = get().syncState;
    const merged = Array.from(new Set([...(prev.dirtyShards ?? []), ...dirtyShards]));
    const nextSyncState: SyncState = { ...prev, dirty: true, dirtyShards: merged };
    set({ workspace, syncState: nextSyncState });
    await saveLocalWorkspace(workspace);
    await saveSyncState(nextSyncState);
    // 任务分片发生变更后重排本地提醒（原生壳内生效，非原生壳为空操作）
    if (dirtyShards.includes(SHARD_FILE.tasks)) {
      void import('@/services/reminders').then((m) =>
        m.rescheduleReminders(workspace.tasks, get().prefs.lang),
      );
    }
    scheduleAutoPush(get);
  }

  /**
   * 打开文档阅读时，若该文档在「待补校验链接」队列中（移动发生时没有索引又不是邻近目录文档），
   * 本地按移动映射重写其相对链接；命中改写则写回缓存、标记脏文档并更新链接索引，
   * 返回最新正文供阅读抽屉渲染。未命中则只移出队列并顺手更新索引。
   */
  async function resolvePendingLinkCheck(
    relPath: string,
    cached: { relPath: string; content: string; updatedAt: number; sha?: string; baseSha?: string; dirty?: boolean },
  ): Promise<string> {
    const prevState = get().syncState;
    const pendingList = prevState.pendingLinkCheck ?? [];
    const related = pendingList.filter((p) => p.relPath === relPath);
    let content = cached.content;
    if (related.length > 0) {
      for (const item of related) {
        const rewritten = rewriteMdLinksInContent(
          content,
          relPath,
          relPath,
          item.oldNorm,
          item.newNorm,
          item.isDir,
        );
        if (rewritten !== null) content = rewritten;
      }
      const rewrittenHit = content !== cached.content;
      const nextPending = pendingList.filter((p) => p.relPath !== relPath);
      const linkIndex = { ...(prevState.linkIndex ?? {}) };
      linkIndex[relPath] = extractRelativeMdLinkTargets(relPath, content);
      const dirtyDocs = rewrittenHit
        ? Array.from(new Set([...(prevState.dirtyDocs ?? []), relPath]))
        : prevState.dirtyDocs ?? [];
      const nextState: SyncState = {
        ...prevState,
        dirty: prevState.dirty || rewrittenHit,
        dirtyDocs,
        pendingLinkCheck: nextPending,
        linkIndex,
      };
      if (rewrittenHit) {
        await setCachedDoc({
          ...cached,
          relPath,
          content,
          updatedAt: Date.now(),
          dirty: true,
        });
      }
      set({ syncState: nextState });
      await saveSyncState(nextState);
      if (rewrittenHit) scheduleAutoPush(get);
      return content;
    }
    const linkIndex = { ...(prevState.linkIndex ?? {}) };
    linkIndex[relPath] = extractRelativeMdLinkTargets(relPath, content);
    const nextState: SyncState = { ...prevState, linkIndex };
    set({ syncState: nextState });
    await saveSyncState(nextState);
    return content;
  }

  return {
    hydrated: false,
    workspace: createEmptyWorkspace(todayStr()),
    docsTree: [],
    pinnedDocs: [],
    prefs: DEFAULT_PREFS,
    syncConfig: EMPTY_SYNC_CONFIG,
    syncState: EMPTY_SYNC_STATE,
    syncing: false,
    lastOutcome: null,
    syncError: null,
    toast: null,
    loadError: null,
    offline: typeof navigator !== 'undefined' && navigator.onLine === false,

    setOffline(offline) {
      if (get().offline === offline) return;
      set({ offline });
    },

    async hydrate() {
      try {
        // 启动即申请持久化存储，降低浏览器回收 IndexedDB 导致本地配置丢失的概率
        ensurePersistentStorage();
        const [prefs, syncConfig, syncState, stored, docsTree, pinnedDocs] = await Promise.all([
          getPrefs(),
          getSyncConfig(),
          getSyncState(),
          getLocalWorkspace(),
          getDocsTree(),
          getPinnedDocs(),
        ]);
        const workspace = stored ? normalizeWorkspace(stored) : createEmptyWorkspace(todayStr());
        // 首次启动（无本地快照）立即落一份空工作区，保证后续同步合并有稳定基线
        if (!stored) {
          await saveLocalWorkspace(workspace);
        }
        set({
          hydrated: true,
          prefs,
          syncConfig,
          syncState: { ...EMPTY_SYNC_STATE, ...syncState },
          workspace,
          docsTree,
          pinnedDocs,
          loadError: null,
        });
      } catch (err) {
        set({
          hydrated: true,
          loadError: `本地存储初始化失败：${err instanceof Error ? err.message : String(err)}`,
        });
      }
    },

    async reloadFromStorage() {
      const [stored, docsTree, pinnedDocs] = await Promise.all([
        getLocalWorkspace(),
        getDocsTree(),
        getPinnedDocs(),
      ]);
      if (stored) {
        set({ workspace: normalizeWorkspace(stored), docsTree, pinnedDocs });
      } else {
        set({ docsTree, pinnedDocs });
      }
    },

    /* ================= 任务 ================= */

    createTask(draft) {
      const { title, note, contentEmpty } = buildTaskFields(draft);
      if (contentEmpty) return null;
      const now = Date.now();
      const status: TaskStatus = draft.status;
      const done = status === 'done';
      const activeProjIds = new Set(get().workspace.projects.filter(isActive).map((p) => p.id));
      const task: Task = normalizeTask(
        {
          id: createId(),
          title,
          note,
          prio: draft.prio,
          status,
          due: draft.due.trim(),
          startDate: draft.startDate.trim() || undefined,
          startTime: draft.startTime.trim() || undefined,
          endTime: draft.endTime.trim() || undefined,
          done,
          doneAt: done ? now : null,
          projectId: draft.projectId,
          rolls: 0,
          carriedDate: null,
          attachments: draft.attachments ?? [],
          createdAt: now,
          updatedAt: now,
        },
        activeProjIds,
      );
      const workspace: WorkspaceData = { ...get().workspace, tasks: [...get().workspace.tasks, task] };
      void persist(workspace, [SHARD_FILE.tasks]);
      return task;
    },

    updateTask(id, draft) {
      const { title, note, contentEmpty } = buildTaskFields(draft);
      if (contentEmpty) return;
      const now = Date.now();
      const activeProjIds = new Set(get().workspace.projects.filter(isActive).map((p) => p.id));
      const tasks = get().workspace.tasks.map((t) => {
        if (t.id !== id) return t;
        const done = draft.status === 'done';
        const next: Task = {
          ...t,
          title,
          note,
          prio: draft.prio,
          status: draft.status,
          due: draft.due.trim(),
          startDate: draft.startDate.trim() || undefined,
          startTime: draft.startTime.trim() || undefined,
          endTime: draft.endTime.trim() || undefined,
          projectId: draft.projectId,
          done,
          doneAt: done ? (t.status === 'done' && t.doneAt ? t.doneAt : now) : null,
          ...(draft.attachments ? { attachments: draft.attachments } : {}),
          updatedAt: now,
        };
        return normalizeTask(next, activeProjIds);
      });
      void persist({ ...get().workspace, tasks }, [SHARD_FILE.tasks]);
    },

    toggleDone(id) {
      const now = Date.now();
      const target = get().workspace.tasks.find((t) => t.id === id);
      if (!target) return false;
      const nextDone = !isTaskDone(target);
      const tasks = get().workspace.tasks.map((t) => {
        if (t.id !== id) return t;
        return {
          ...t,
          done: nextDone,
          status: (nextDone ? 'done' : 'todo') as TaskStatus,
          doneAt: nextDone ? now : null,
          updatedAt: now,
        };
      });
      void persist({ ...get().workspace, tasks }, [SHARD_FILE.tasks]);
      return nextDone;
    },

    setTaskStatus(id, status) {
      const now = Date.now();
      const tasks = get().workspace.tasks.map((t) => {
        if (t.id !== id) return t;
        const done = status === 'done';
        return {
          ...t,
          status,
          done,
          doneAt: done ? (t.doneAt ?? now) : null,
          updatedAt: now,
        };
      });
      void persist({ ...get().workspace, tasks }, [SHARD_FILE.tasks]);
    },

    assignTaskDueDate(id, ymd) {
      const now = Date.now();
      const tasks = get().workspace.tasks.map((t) =>
        t.id === id ? { ...t, due: ymd, startDate: undefined, updatedAt: now } : t,
      );
      void persist({ ...get().workspace, tasks }, [SHARD_FILE.tasks]);
    },

    setTaskAttachments(id, attachments) {
      const now = Date.now();
      const tasks = get().workspace.tasks.map((t) =>
        t.id === id ? { ...t, attachments, updatedAt: now } : t,
      );
      void persist({ ...get().workspace, tasks }, [SHARD_FILE.tasks]);
    },

    softDeleteTask(id) {
      // 软删除：写 deletedAt + updatedAt，不物理移除数组元素（PRD 4.2）
      const now = Date.now();
      const tasks = get().workspace.tasks.map((t) =>
        t.id === id ? { ...t, deletedAt: now, updatedAt: now } : t,
      );
      void persist({ ...get().workspace, tasks }, [SHARD_FILE.tasks]);
    },

    restoreTask(id) {
      const target = get().workspace.tasks.find((t) => t.id === id);
      // 仅恢复处于软删除态的任务；不存在或未被删除返回 false，由调用方提示而不是静默成功
      if (!target || !target.deletedAt) return false;
      const now = Date.now();
      const tasks = get().workspace.tasks.map((t) =>
        t.id === id ? { ...t, deletedAt: undefined, updatedAt: now } : t,
      );
      void persist({ ...get().workspace, tasks }, [SHARD_FILE.tasks]);
      return true;
    },

    restoreNote(id) {
      const target = get().workspace.notes.find((n) => n.id === id);
      // 仅恢复处于软删除态的随手记，口径与 restoreTask 一致
      if (!target || !target.deletedAt) return false;
      const now = Date.now();
      const notes = get().workspace.notes.map((n) =>
        n.id === id ? { ...n, deletedAt: undefined, updatedAt: now } : n,
      );
      void persist({ ...get().workspace, notes }, [SHARD_FILE.notes]);
      return true;
    },

    purgeDeletedTask(id) {
      const target = get().workspace.tasks.find((t) => t.id === id);
      // 只允许彻底删除已软删除的任务，避免误把活跃任务直接物理移除
      if (!target || !target.deletedAt) return false;
      const tasks = get().workspace.tasks.filter((t) => t.id !== id);
      void persist({ ...get().workspace, tasks }, [SHARD_FILE.tasks]);
      return true;
    },

    purgeDeletedNote(id) {
      const target = get().workspace.notes.find((n) => n.id === id);
      if (!target || !target.deletedAt) return false;
      const notes = get().workspace.notes.filter((n) => n.id !== id);
      void persist({ ...get().workspace, notes }, [SHARD_FILE.notes]);
      return true;
    },

    purgeAllDeleted() {
      const { tasks, notes } = get().workspace;
      const nextTasks = tasks.filter((t) => !t.deletedAt);
      const nextNotes = notes.filter((n) => !n.deletedAt);
      const removed = tasks.length - nextTasks.length + (notes.length - nextNotes.length);
      if (removed === 0) return 0;
      const dirty: ShardFileName[] = [];
      if (nextTasks.length !== tasks.length) dirty.push(SHARD_FILE.tasks);
      if (nextNotes.length !== notes.length) dirty.push(SHARD_FILE.notes);
      void persist({ ...get().workspace, tasks: nextTasks, notes: nextNotes }, dirty);
      return removed;
    },

    postponeAllOverdue() {
      // 与 PC store.postponeAllOverdue 完全同口径：仅活跃、未完成且 due < today 的任务整体顺延到明天
      const now = Date.now();
      const t = todayStr();
      const tomorrow = shiftDate(t, 1);
      // 一次性扫描并修改，避免依赖 workspace 的多次 get 造成竞态
      const workspace = get().workspace;
      let count = 0;
      const tasks = workspace.tasks.map((k) => {
        if (!isActive(k) || k.done || k.status === 'done' || !k.due || k.due >= t) return k;
        count += 1;
        return {
          ...k,
          startDate: k.startDate && k.startDate > tomorrow ? '' : k.startDate,
          due: tomorrow,
          rolls: (k.rolls || 0) + 1,
          carriedDate: null,
          updatedAt: now,
        };
      });
      if (count === 0) return 0;
      void persist({ ...workspace, tasks }, [SHARD_FILE.tasks]);
      return count;
    },

    /* ================= 项目 ================= */

    createProject(name, color) {
      const clean = name.trim();
      if (!clean) return null;
      const now = Date.now();
      const activeCount = get().workspace.projects.filter(isActive).length;
      const project: Project = {
        id: createId(),
        name: clean,
        color: color ?? pickNextProjectColor(activeCount),
        createdAt: now,
        updatedAt: now,
      };
      const workspace: WorkspaceData = {
        ...get().workspace,
        projects: [...get().workspace.projects, project],
      };
      void persist(workspace, [SHARD_FILE.projects]);
      return project;
    },

    updateProject(id, patch) {
      const now = Date.now();
      const projects = get().workspace.projects.map((p) =>
        p.id === id
          ? {
              ...p,
              ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
              ...(patch.color !== undefined ? { color: patch.color } : {}),
              updatedAt: now,
            }
          : p,
      );
      void persist({ ...get().workspace, projects }, [SHARD_FILE.projects]);
    },

    softDeleteProject(id, mode) {
      // 复用 PC 同款级联策略：keep 解绑任务 / deleteAll 级联软删子任务
      const workspace = removeProjectFromWorkspace(get().workspace, id, mode, Date.now());
      void persist(workspace, [SHARD_FILE.projects, SHARD_FILE.tasks]);
    },

    /* ================= 随手记 ================= */

    createNote(draft) {
      const text = draft.text.trim();
      if (!text) return null;
      const now = Date.now();
      const note: Note = {
        id: createId(),
        text,
        tags: parseTagsInput(draft.tags),
        attachments: draft.attachments ?? [],
        createdAt: now,
        updatedAt: now,
      };
      const workspace: WorkspaceData = { ...get().workspace, notes: [...get().workspace.notes, note] };
      void persist(workspace, [SHARD_FILE.notes]);
      return note;
    },

    updateNote(id, draft) {
      const now = Date.now();
      const notes = get().workspace.notes.map((n) =>
        n.id === id
          ? {
              ...n,
              text: draft.text.trim(),
              tags: parseTagsInput(draft.tags),
              ...(draft.attachments ? { attachments: draft.attachments } : {}),
              updatedAt: now,
            }
          : n,
      );
      void persist({ ...get().workspace, notes }, [SHARD_FILE.notes]);
    },

    softDeleteNote(id) {
      const now = Date.now();
      const notes = get().workspace.notes.map((n) =>
        n.id === id ? { ...n, deletedAt: now, updatedAt: now } : n,
      );
      void persist({ ...get().workspace, notes }, [SHARD_FILE.notes]);
    },

    /* ================= 知识库文档 ================= */

    async readDocContent(relPath) {
      const clean = normalizeDocRelPath(relPath);
      if (!isMarkdownDocPath(clean)) return { error: '仅支持 Markdown 文档阅读' };
      const cached = await getCachedDoc(clean);
      const state = get().syncState;
      const remoteSha = state.docsBaseShas[clean] ?? null;
      const cachedSha = cached?.sha ?? null;
      // 缓存有效：本地脏改优先；或缓存 sha 与远端基线一致；或未配置同步时离线直接用缓存
      const config = get().syncConfig;
      const configured = isSyncConfigured(config);
      const cacheUsable = !!cached && (cached.dirty || !configured || !remoteSha || cachedSha === remoteSha);
      if (cacheUsable && cached) {
        const resolved = await resolvePendingLinkCheck(clean, cached);
        return { content: resolved, fromCache: true };
      }
      if (!configured) {
        return { error: `尚未配置 ${providerLabelOf(config)} 同步，无法拉取文档正文` };
      }
      try {
        const client = createRemoteClient(config, createTransport(config.provider));
        const res = await client.getFileContent(`docs/${clean}`, config.branch || 'main');
        const now = Date.now();
        const baseSha = res.sha ?? remoteSha ?? undefined;
        const entry = {
          relPath: clean,
          content: res.text,
          updatedAt: now,
          sha: res.sha ?? undefined,
          baseSha,
          dirty: false,
        } as const;
        const resolved = await resolvePendingLinkCheck(clean, entry);
        // 待补校验命中时 resolvePendingLinkCheck 已负责把改写结果写回缓存并标记脏文档
        if (resolved === res.text) {
          await setCachedDoc(entry);
        }
        return { content: resolved, fromCache: false };
      } catch (err) {
        // 拉取失败时若存在过期缓存仍可离线阅读
        if (cached) {
          const resolved = await resolvePendingLinkCheck(clean, cached);
          return { content: resolved, fromCache: true };
        }
        return { error: err instanceof Error ? err.message : String(err) };
      }
    },

    async batchFetchDocsFromArchive(relPaths) {
      const cleanPaths = Array.from(
        new Set(relPaths.map(normalizeDocRelPath).filter((p) => isMarkdownDocPath(p))),
      );
      if (cleanPaths.length === 0) {
        return { fetched: {} };
      }
      const config = get().syncConfig;
      if (!isSyncConfigured(config)) {
        return { fetched: {}, fallbackReason: `尚未配置 ${providerLabelOf(config)} 同步` };
      }
      try {
        const client = createRemoteClient(config, createTransport(config.provider));
        if (typeof client.downloadArchiveZip !== 'function') {
          return { fetched: {}, fallbackReason: '当前数据源不支持归档批量下载' };
        }
        const zipBytes = await client.downloadArchiveZip(config.branch || 'main');
        const extracted = await extractDocsMarkdownFromZip(zipBytes, new Set(cleanPaths));
        const entries = Object.entries(extracted);
        if (entries.length === 0) {
          return { fetched: {}, fallbackReason: '归档中未提取到目标文档' };
        }

        const now = Date.now();
        const prevState = get().syncState;
        const pendingSet = new Set((prevState.pendingLinkCheck ?? []).map((p) => p.relPath));
        const nextLinkIndex: Record<string, string[]> = { ...(prevState.linkIndex ?? {}) };
        const fetched: Record<string, string> = {};
        let linkIndexDirty = false;

        for (const [relPath, rawText] of entries) {
          const existing = await getCachedDoc(relPath);
          // 保护本地尚未推送的脏编辑，不用远端归档覆盖
          if (existing?.dirty) {
            fetched[relPath] = existing.content;
            nextLinkIndex[relPath] = extractRelativeMdLinkTargets(relPath, existing.content);
            linkIndexDirty = true;
            continue;
          }
          const remoteSha = get().syncState.docsBaseShas[relPath] ?? undefined;
          const entry = {
            relPath,
            content: rawText,
            updatedAt: now,
            sha: remoteSha,
            baseSha: remoteSha,
            dirty: false,
          } as const;
          if (pendingSet.has(relPath)) {
            const resolved = await resolvePendingLinkCheck(relPath, entry);
            if (resolved === rawText) {
              await setCachedDoc(entry);
            }
            fetched[relPath] = resolved;
            nextLinkIndex[relPath] = extractRelativeMdLinkTargets(relPath, resolved);
            linkIndexDirty = true;
          } else {
            await setCachedDoc(entry);
            fetched[relPath] = rawText;
            nextLinkIndex[relPath] = extractRelativeMdLinkTargets(relPath, rawText);
            linkIndexDirty = true;
          }
        }

        if (linkIndexDirty) {
          const latestState = get().syncState;
          const mergedLinkIndex: Record<string, string[]> = {
            ...(latestState.linkIndex ?? {}),
            ...nextLinkIndex,
          };
          const nextState: SyncState = { ...latestState, linkIndex: mergedLinkIndex };
          set({ syncState: nextState });
          await saveSyncState(nextState);
        }

        return { fetched };
      } catch (err) {
        return {
          fetched: {},
          fallbackReason: err instanceof Error ? err.message : String(err),
        };
      }
    },

    async readHtmlDocContent(relPath) {
      const clean = normalizeDocRelPath(relPath);
      if (!isHtmlDocPath(clean)) return { error: '仅支持 HTML 文档预览' };
      const cached = await getCachedDoc(clean);
      const state = get().syncState;
      const remoteSha = state.docsBaseShas[clean] ?? null;
      const cachedSha = cached?.sha ?? null;
      const config = get().syncConfig;
      const configured = isSyncConfigured(config);
      // HTML 仅预览不编辑：缓存 sha 与远端基线一致或未配置同步时直接读缓存
      if (cached && (!configured || !remoteSha || cachedSha === remoteSha)) {
        return { content: cached.content, fromCache: true };
      }
      if (!configured) {
        return { error: `尚未配置 ${providerLabelOf(config)} 同步，无法拉取文档正文` };
      }
      try {
        const client = createRemoteClient(config, createTransport(config.provider));
        const res = await client.getFileContent(`docs/${clean}`, config.branch || 'main');
        const entry = {
          relPath: clean,
          content: res.text,
          updatedAt: Date.now(),
          sha: res.sha ?? remoteSha ?? undefined,
          baseSha: res.sha ?? remoteSha ?? undefined,
          dirty: false,
        };
        await setCachedDoc(entry);
        return { content: res.text, fromCache: false };
      } catch (err) {
        if (cached) return { content: cached.content, fromCache: true };
        return { error: err instanceof Error ? err.message : String(err) };
      }
    },

    async readDocBlob(relPath) {
      const clean = normalizeDocRelPath(relPath);
      if (!clean) throw new Error('路径无效');
      const state = get().syncState;
      const remoteSha = state.docsBaseShas[clean] ?? state.assetShas[clean] ?? null;
      const cached = await getCachedDocBlob(clean);
      const config = get().syncConfig;
      const configured = isSyncConfigured(config);
      if (cached && (!configured || !remoteSha || !cached.sha || cached.sha === remoteSha)) {
        return { blob: cached.blob, fromCache: true };
      }
      if (!configured) throw new Error(`尚未配置 ${providerLabelOf(config)} 同步，无法拉取文件`);
      if (!remoteSha) throw new Error('缺少远端基线文件，请先同步后再试');
      const client = createRemoteClient(config, createTransport(config.provider));
      const bytes = await client.getBlobBytes(remoteSha);
      const mime = isPdfDocPath(clean) ? 'application/pdf' : 'application/octet-stream';
      const blob = new Blob(
        [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer],
        { type: mime },
      );
      await setCachedDocBlob({ relPath: clean, blob, sha: remoteSha, updatedAt: Date.now() });
      return { blob, fromCache: false };
    },

    async saveDocContent(relPath, content) {
      const clean = normalizeDocRelPath(relPath);
      if (!isMarkdownDocPath(clean)) return false;
      const now = Date.now();
      const prevState = get().syncState;
      const existing = await getCachedDoc(clean);
      const remoteSha = prevState.docsBaseShas[clean] ?? null;
      const baseSha = existing?.baseSha ?? existing?.sha ?? remoteSha ?? undefined;
      await setCachedDoc({
        relPath: clean,
        content,
        updatedAt: now,
        sha: existing?.sha,
        baseSha,
        dirty: true,
      });
      const dirtyDocs = Array.from(new Set([...(prevState.dirtyDocs ?? []), clean]));
      const nextState: SyncState = { ...prevState, dirty: true, dirtyDocs };
      set({ syncState: nextState });
      await saveSyncState(nextState);
      scheduleAutoPush(get);
      return true;
    },

    async loadAssetObjectUrl(relPath) {
      const clean = normalizeDocRelPath(relPath).replace(/^(\.\.\/)+/, '');
      if (!clean) return null;
      try {
        const cached = await getCachedAsset(clean);
        const state = get().syncState;
        const remoteSha = state.assetShas?.[clean] ?? null;
        // 缓存命中：无远端记录或 sha 一致时直接复用
        if (cached && (!remoteSha || !cached.sha || cached.sha === remoteSha)) {
          return URL.createObjectURL(cached.blob);
        }
        const config = get().syncConfig;
        if (!isSyncConfigured(config) || !remoteSha) {
          return cached ? URL.createObjectURL(cached.blob) : null;
        }
        const client = createRemoteClient(config, createTransport(config.provider));
        const bytes = await client.getBlobBytes(remoteSha);
        const inferredMime = inferImageMime(clean);
        const blob = new Blob(
          [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer],
          inferredMime ? { type: inferredMime } : undefined,
        );
        await setCachedAsset({ relPath: clean, blob, sha: remoteSha, updatedAt: Date.now() });
        return URL.createObjectURL(blob);
      } catch {
        const cached = await getCachedAsset(clean);
        return cached ? URL.createObjectURL(cached.blob) : null;
      }
    },

    async uploadImageAttachment(file) {
      const config = get().syncConfig;
      if (!isSyncConfigured(config)) {
        get().showToast(`请先配置 ${providerLabelOf(config)} 同步后再上传图片`, 'err');
        return null;
      }
      const mime = (file.type || '').toLowerCase();
      const name = (file.name || '').toLowerCase();
      if (mime === 'image/svg+xml' || /\.svg$/.test(name)) {
        get().showToast('不支持上传 SVG 图片，请更换为 JPG/PNG/WebP/BMP/AVIF', 'err');
        return null;
      }
      let finalFile: File;
      try {
        finalFile = await compressImageBeforeUpload(file);
      } catch {
        finalFile = file;
      }
      if (finalFile.size > 15 * 1024 * 1024) {
        get().showToast('图片超过 15MB 上限，请压缩后再上传', 'err');
        return null;
      }
      const ext = inferImageExt(finalFile.name, finalFile.type);
      const resolvedMime = inferImageMime(finalFile.name, finalFile.type) || 'image/png';
      const { id, relPath } = buildAttachmentFileName(ext, Date.now());
      try {
        const bytes = new Uint8Array(await finalFile.arrayBuffer());
        const client = createRemoteClient(config, createTransport(config.provider));
        const res = await client.putBytes(relPath, bytes, {
          branch: config.branch || 'main',
          message: `sync(anchor-mobile): upload ${id}`,
          sha: null,
        });
        const now = Date.now();
        await setCachedAsset({
          relPath,
          blob: new Blob(
            [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer],
            { type: resolvedMime },
          ),
          sha: res.sha ?? undefined,
          updatedAt: now,
        });
        if (res.sha) {
          const prevState = get().syncState;
          const nextState: SyncState = {
            ...prevState,
            assetShas: { ...(prevState.assetShas ?? {}), [relPath]: res.sha },
          };
          set({ syncState: nextState });
          await saveSyncState(nextState);
        }
        const attachment: Attachment = {
          id,
          kind: 'image',
          name: finalFile.name || `${id}.${ext}`,
          relPath,
          mimeType: resolvedMime,
          size: bytes.byteLength,
          createdAt: now,
        };
        return attachment;
      } catch (err) {
        get().showToast(
          `图片上传失败：${err instanceof Error ? err.message : String(err)}`,
          'err',
        );
        return null;
      }
    },

    setNoteAttachments(id, attachments) {
      const now = Date.now();
      const notes = get().workspace.notes.map((n) =>
        n.id === id ? { ...n, attachments, updatedAt: now } : n,
      );
      void persist({ ...get().workspace, notes }, [SHARD_FILE.notes]);
    },

    updateDocOrder(docOrder) {
      const now = Date.now();
      const prev = get().workspace;
      const meta = { ...prev.meta, docOrder, docOrderUpdatedAt: now };
      void persist({ ...prev, meta }, [SHARD_FILE.meta]);
    },

    async moveDocEntry(srcRelPath, targetDirRelPath, insertHint, newName) {
      const srcNorm = normalizeDocRelPath(srcRelPath);
      const targetDirNorm = normalizeDocRelPath(targetDirRelPath);
      const fail = (error: string): DocMoveResult => ({
        ok: false,
        newRelPath: '',
        rewrittenCount: 0,
        cleanupFailed: 0,
        error,
      });
      if (!srcNorm) return fail('源路径无效');
      if (get().syncing) return fail('同步进行中，请稍后再移动');
      const entries = get().docsTree;
      const srcEntry = entries.find((e) => e.relPath === srcNorm);
      if (!srcEntry) return fail('源文件或目录不在当前知识库索引中');
      const isDir = srcEntry.isDir;
      if (isDir && (targetDirNorm === srcNorm || targetDirNorm.startsWith(`${srcNorm}/`))) {
        return fail('不能将文件夹移动到自身子目录内');
      }
      const srcName = srcEntry.name || getBaseName(srcNorm);
      const nextName = newName ? sanitizeEntryName(newName) : srcName;
      if (newName && !nextName) return fail('名称无效');
      const sameDir = getParentRelPath(srcNorm) === targetDirNorm;
      // 同目录且名称未变：无任何变更
      if (sameDir && nextName === srcName) {
        return fail(newName ? '名称未发生变化' : '源已在目标目录中');
      }
      const dstNorm = joinDocRelPath(targetDirNorm, nextName);

      // 大小写不敏感查重（兼容 PC 端 macOS/Windows 文件系统）
      const dstLower = dstNorm.toLowerCase();
      const srcLower = srcNorm.toLowerCase();
      const caseOnlyRename = dstLower === srcLower;
      const srcPrefixLower = `${srcLower}/`;
      if (!caseOnlyRename && entries.some((e) => e.relPath.toLowerCase() === dstLower)) {
        return fail(`目标已存在：${dstNorm}`);
      }
      if (isDir) {
        const dstPrefixLower = `${dstNorm}/`.toLowerCase();
        // 父路径冲突判定：目标前缀下存在「不属于源子树」的文件/目录才算冲突；
        // 目录改名时自身子树（`旧目录/x` → `新目录/x`）不算冲突
        const conflictsForeign = entries.some((e) => {
          const lower = e.relPath.toLowerCase();
          if (!lower.startsWith(dstPrefixLower)) return false;
          return lower !== srcLower && !lower.startsWith(srcPrefixLower);
        });
        if (conflictsForeign) {
          return fail(`目标已存在：${dstNorm}`);
        }
      }

      const config = get().syncConfig;
      if (!isSyncConfigured(config)) {
        return fail(`请先配置 ${providerLabelOf(config)} 同步后再移动知识库文件或目录`);
      }

      const prevState = get().syncState;
      const branch = config.branch || 'main';
      const message = `sync(anchor-mobile): move ${srcNorm} → ${dstNorm}`;
      const client = createRemoteClient(config, createTransport(config.provider));

      // 目录移动时收集整棵子树的文件（文档 + `docs/` 内资源文件；不覆盖 `docs/meta.json`）
      const prefix = `${srcNorm}/`;
      const affected = entries.filter(
        (e) => !e.isDir && (isDir ? e.relPath.startsWith(prefix) : e.relPath === srcNorm),
      );
      const mapRel = (rel: string): string =>
        isDir ? `${dstNorm}/${rel.slice(prefix.length)}` : dstNorm;
      // 空目录占位文件 `.keep`：不在目录索引中，但真实存在于远端树。
      // 目录移动/改名时一并迁移（新建目标路径 → 删除旧占位），否则旧目录会残留空壳、新目录在 PC 端消失。
      const placeholderSourceRepoPath = isDir ? `docs/${srcNorm}/${DOC_DIR_PLACEHOLDER_NAME}` : '';
      let hasPlaceholder = false;
      let placeholderOldSha = '';
      if (isDir) {
        try {
          const head0 = await client.getBranch(branch);
          const tree0 = await client.getTree(head0.sha);
          const hit = tree0.find((e) => e.type === 'blob' && e.path === placeholderSourceRepoPath);
          if (hit) {
            hasPlaceholder = true;
            placeholderOldSha = hit.sha;
          }
        } catch {
          // 预检失败不阻断主流程：后续步骤对远端的一致性强校验会给出明确错误
        }
      }

      type MoveFile = {
        entry: DocEntry;
        oldRelPath: string;
        newRelPath: string;
        oldRepoPath: string;
        newRepoPath: string;
        oldSha: string;
        newContent?: string;
        writtenSha?: string;
      };
      type LinkRewrite = {
        oldRelPath: string;
        newRelPath: string;
        newContent: string;
        oldSha: string;
        writtenSha?: string;
      };
      const files: MoveFile[] = [];
      const missingSha: string[] = [];
      for (const entry of affected) {
        const oldRelPath = entry.relPath;
        const newRelPath = mapRel(oldRelPath);
        const oldRepoPath = `docs/${oldRelPath}`;
        const newRepoPath = `docs/${newRelPath}`;
        const oldSha = prevState.docsBaseShas?.[oldRelPath] ?? prevState.assetShas?.[oldRelPath] ?? '';
        if (!oldSha) {
          missingSha.push(oldRelPath);
          continue;
        }
        files.push({ entry, oldRelPath, newRelPath, oldRepoPath, newRepoPath, oldSha });
      }
      if (missingSha.length > 0) {
        return fail(`缺少远端基线文件：${missingSha[0]}，请先同步后再试`);
      }
      if (files.length === 0 && !hasPlaceholder) return fail('未找到可移动的文件');

      // 0) 远端一致性预检：移动涉及「新建后删除旧路径」，必须先确认旧路径未被另一端（PC）更新，
      //    否则删除旧路径可能误删 PC 刚写入的新内容。拉取最新分支树逐项比对基线 sha。
      let precheckRemoteTree: Awaited<ReturnType<RemoteClient['getTree']>> = [];
      try {
        const head = await client.getBranch(branch);
        precheckRemoteTree = await client.getTree(head.sha);
        const remoteShaByPath = new Map(precheckRemoteTree.map((e) => [e.path, e.sha]));
        for (const f of files) {
          const remoteSha = remoteShaByPath.get(f.oldRepoPath);
          if (!remoteSha) {
            return fail(`远端已不存在「${f.oldRelPath}」，请先执行一次同步`);
          }
          if (remoteSha !== f.oldSha) {
            return fail(`「${f.oldRelPath}」在远端已有新改动，请先同步后再移动`);
          }
        }
        if (hasPlaceholder) {
          const hit = precheckRemoteTree.find((e) => e.type === 'blob' && e.path === placeholderSourceRepoPath);
          placeholderOldSha = hit?.sha ?? placeholderOldSha;
        }
      } catch (err) {
        if (err instanceof SyncError) {
          return fail(`移动前校验远端失败：${err.message}`);
        }
        return fail(`移动前校验远端失败：${err instanceof Error ? err.message : String(err)}`);
      }

      // 1) 拉取所有待移动 Markdown 的当前内容（优先使用本地未推送脏改，避免丢失本地编辑）
      const oldDepth = srcNorm.split('/').length - 1;
      const newDepth = dstNorm.split('/').length - 1;
      const depthChanged = oldDepth !== newDepth;
      let moveOk = false;
      const writtenLinks: LinkRewrite[] = [];
      try {
        // 1) 拉取所有待移动 Markdown 的当前内容（优先使用本地未推送脏改，避免丢失本地编辑）
        // 正文读取以网络 RTT 为主，并发提到 8 摊薄往返延迟；写操作仍保守用 3，避免触发仓库接口限流
        await mapWithConcurrency(files, 8, async (f) => {
          if (!isMarkdownDocPath(f.oldRelPath)) return;
          const cached = await getCachedDoc(f.oldRelPath);
          let content: string;
          if (cached) {
            content = cached.content;
          } else {
            content = await client.getBlobText(f.oldSha);
          }
          let next = content;
          if (depthChanged) {
            const rewritten = rewriteAttachmentRelativeDepth(next, f.newRelPath);
            if (rewritten !== null) next = rewritten;
          }
          f.newContent = next;
        });

        // 2) 改写指向被移动文档的相对 `.md`/`.pdf` 链接（对齐 PC rewrite_doc_relative_links_on_rename）。
        //    移动端无法零成本全库扫描：先用本地链接索引精确命中「引用了被移动路径」的文档，
        //    再叠加邻近目录候选（shouldInspectDocForLinkRewrite，数量极少）；既无索引又不在邻近目录的文档
        //    记入 pendingLinkCheck，等下次打开阅读时本地补校验，避免全库逐篇拉取正文。
        const moveOldToNew = new Map(files.map((f) => [f.oldRelPath, f.newRelPath]));
        await mapWithConcurrency(files, 4, async (f) => {
          if (!isMarkdownDocPath(f.newRelPath) || f.newContent === undefined) return;
          const rewritten = rewriteMdLinksInContent(
            f.newContent,
            f.oldRelPath,
            f.newRelPath,
            srcNorm,
            dstNorm,
            isDir,
          );
          if (rewritten !== null) f.newContent = rewritten;
        });
        const linkIndex = prevState.linkIndex ?? {};
        const otherDocs: DocEntry[] = [];
        const deferredChecks: PendingLinkCheck[] = [];
        for (const e of entries) {
          if (e.isDir || !isMarkdownDocPath(e.relPath)) continue;
          if (moveOldToNew.has(e.relPath)) continue;
          const indexed = linkIndex[e.relPath];
          if (indexed) {
            // 有索引：只有索引里确实指向被移动路径才需要拉取正文精确改写
            if (indexed.some((t) => isLinkTargetAffected(t, srcNorm, isDir))) otherDocs.push(e);
            continue;
          }
          if (shouldInspectDocForLinkRewrite(e.relPath, srcNorm, dstNorm, isDir)) {
            otherDocs.push(e);
          } else {
            deferredChecks.push({ relPath: e.relPath, oldNorm: srcNorm, newNorm: dstNorm, isDir });
          }
        }
        await mapWithConcurrency(otherDocs, 8, async (e) => {
          const oldSha = prevState.docsBaseShas?.[e.relPath] ?? '';
          if (!oldSha) return;
          let content: string;
          const cached = await getCachedDoc(e.relPath);
          if (cached) content = cached.content;
          else content = await client.getBlobText(oldSha);
          const rewritten = rewriteMdLinksInContent(
            content,
            e.relPath,
            e.relPath,
            srcNorm,
            dstNorm,
            isDir,
          );
          if (rewritten !== null) {
            writtenLinks.push({ oldRelPath: e.relPath, newRelPath: e.relPath, newContent: rewritten, oldSha });
          }
        });

        // 3) 新路径写入：Markdown 用 putFile（内容可能被重写）；其它资源文件用 getBlobBytes + putBytes
        await mapWithConcurrency(files, 3, async (f) => {
          if (isMarkdownDocPath(f.newRelPath) && f.newContent !== undefined) {
            // 空正文改写为换行占位，避免 Gitee 拒绝空 content
            const res = await client.putFile(f.newRepoPath, remoteDocContent(f.newContent), { branch, message, sha: null });
            f.writtenSha = res.sha ?? undefined;
          } else {
            const bytes = await client.getBlobBytes(f.oldSha);
            const res = await client.putBytes(f.newRepoPath, bytes, { branch, message, sha: null });
            f.writtenSha = res.sha ?? undefined;
          }
        });
        // 新路径全部写入成功后，再把迁移前计算出的链接改写结果写入远端对应文档（此时才动笔改他人文档，避免半途失败污染它们）；
        // 单篇推送失败不中止移动：该文档保留脏标记，交由后续同步写回
        await mapWithConcurrency(writtenLinks, 3, async (r) => {
          try {
            const res = await client.putFile(`docs/${r.newRelPath}`, r.newContent, {
              branch,
              message,
              sha: r.oldSha,
            });
            r.writtenSha = res.sha ?? undefined;
          } catch {
            // 保留 r.writtenSha 为空，后续标记为待推送
          }
        });
        moveOk = true;

        // 4) 旧路径删除（使用迁移前抓取的旧 sha 乐观锁）；失败则记入 pendingDeletes 由下次同步自动清理
        let cleanupFailed = 0;
        const failedDeletes: string[] = [];
        // 空目录占位文件 `.keep`：先在新目录写入占位，再删除旧目录的占位
        const placeholderTargetRepoPath = isDir ? `docs/${dstNorm}/${DOC_DIR_PLACEHOLDER_NAME}` : '';
        let placeholderMoved = false;
        if (hasPlaceholder) {
          try {
            await client.putFile(placeholderTargetRepoPath, DOC_DIR_PLACEHOLDER_CONTENT, { branch, message, sha: null });
            placeholderMoved = true;
          } catch (err) {
            if (!(err instanceof SyncError && err.code === 'not_found')) {
              cleanupFailed += 1;
              failedDeletes.push(placeholderTargetRepoPath);
            }
          }
        }
        await mapWithConcurrency(files, 3, async (f) => {
          try {
            await client.deleteFile(f.oldRepoPath, { branch, message, sha: f.oldSha });
          } catch (err) {
            // 旧路径已不存在（404）说明已被清理，无需再记入待删除
            if (err instanceof SyncError && err.code === 'not_found') return;
            cleanupFailed += 1;
            failedDeletes.push(f.oldRepoPath);
          }
        });
        if (hasPlaceholder && placeholderMoved && placeholderOldSha) {
          try {
            await client.deleteFile(placeholderSourceRepoPath, {
              branch,
              message,
              sha: placeholderOldSha,
            });
          } catch (err) {
            if (!(err instanceof SyncError && err.code === 'not_found')) {
              cleanupFailed += 1;
              failedDeletes.push(placeholderSourceRepoPath);
            }
          }
        }

        // 5) 本地状态迁移：目录索引 / 基线 SHA / 变更时间 / 脏文档 / 缓存 / docOrder
        const newDocsTree: DocEntry[] = [];
        const newDocsBaseShas: Record<string, string> = { ...(prevState.docsBaseShas ?? {}) };
        const newAssetShas: Record<string, string> = { ...(prevState.assetShas ?? {}) };
        const newDocUpdatedAt: Record<string, number> = { ...(prevState.docUpdatedAt ?? {}) };
        const oldPrefixLower = `${srcNorm.toLowerCase()}/`;
        const isAffectedRel = (rel: string): boolean => {
          const lower = rel.toLowerCase();
          if (!isDir) return lower === srcNorm.toLowerCase();
          return lower.startsWith(oldPrefixLower);
        };
        for (const key of Object.keys(newDocsBaseShas)) {
          if (isAffectedRel(key)) delete newDocsBaseShas[key];
        }
        for (const key of Object.keys(newAssetShas)) {
          if (isAffectedRel(key)) delete newAssetShas[key];
        }
        for (const key of Object.keys(newDocUpdatedAt)) {
          if (isAffectedRel(key)) delete newDocUpdatedAt[key];
        }
        for (const f of files) {
          const sha = f.writtenSha ?? f.oldSha;
          if (isManageableDocFile(f.newRelPath)) {
            newDocsBaseShas[f.newRelPath] = sha;
          } else {
            newAssetShas[f.newRelPath] = sha;
          }
          if (prevState.docUpdatedAt?.[f.oldRelPath]) {
            newDocUpdatedAt[f.newRelPath] = prevState.docUpdatedAt[f.oldRelPath];
          }
        }
        for (const r of writtenLinks) {
          // 已成功推送的取远端新 sha；推送失败的沿用旧基线并稍后标记为待推送
          const nextSha = r.writtenSha ?? r.oldSha;
          newDocsBaseShas[r.newRelPath] = nextSha;
          newDocUpdatedAt[r.newRelPath] = Date.now();
        }
        // 目录索引重建：先移除受影响节点，再补充新路径及父目录节点
        const removed = new Set(affected.map((e) => e.relPath));
        // 目录自身节点也要移除（`oldPrefixLower` 带尾部斜杠，只匹配子树）；
        // 否则目录改名/移动后旧目录节点会残留成孤立节点
        const srcLower = srcNorm.toLowerCase();
        const dirRemoved = isDir
          ? new Set(
              entries
                .filter(
                  (e) =>
                    e.isDir &&
                    (e.relPath.toLowerCase() === srcLower ||
                      e.relPath.toLowerCase().startsWith(oldPrefixLower)),
                )
                .map((e) => e.relPath),
            )
          : new Set<string>();
        for (const e of entries) {
          if (removed.has(e.relPath) || dirRemoved.has(e.relPath)) continue;
          newDocsTree.push(e);
        }
        const seenDirs = new Set(newDocsTree.filter((e) => e.isDir).map((e) => e.relPath));
        const seenFiles = new Set(newDocsTree.filter((e) => !e.isDir).map((e) => e.relPath));
        const appendDirNodes = (relPath: string) => {
          const segs = relPath.split('/');
          for (let i = 1; i < segs.length; i += 1) {
            const dirPath = segs.slice(0, i).join('/');
            if (!seenDirs.has(dirPath)) {
              seenDirs.add(dirPath);
              newDocsTree.push({ relPath: dirPath, name: segs[i - 1], isDir: true, updatedAt: 0, size: 0 });
            }
          }
        };
        if (targetDirNorm) appendDirNodes(targetDirNorm);
        // 目录移动/改名：目标目录节点本身（含仅剩 `.keep` 占位的空目录）也要补齐
        if (isDir) appendDirNodes(`${dstNorm}/x`);
        for (const f of files) {
          appendDirNodes(f.newRelPath);
          if (!seenFiles.has(f.newRelPath)) {
            seenFiles.add(f.newRelPath);
            newDocsTree.push({
              relPath: f.newRelPath,
              name: getBaseName(f.newRelPath),
              isDir: false,
              updatedAt: f.entry.updatedAt || Date.now(),
              size: f.entry.size,
              ...(f.entry.hasAssets !== undefined ? { hasAssets: f.entry.hasAssets } : {}),
            });
          }
        }
        newDocsTree.sort((a, b) => a.relPath.localeCompare(b.relPath));

        // 6) IndexedDB 缓存迁移：文档缓存改键并清理脏标记（内容已随新路径写入远端）；
        //    被改链文档若已有缓存，更新缓存内容为改写后的版本；
        //    `docs/` 内资源缓存键同步迁移（`attachments/**` 不受影响）
        const moveOldSet = new Set(files.map((f) => f.oldRelPath));
        const linkNewSet = new Set(writtenLinks.map((r) => r.newRelPath));
        const failedLinkPush: string[] = [];
        await mapWithConcurrency(files, 4, async (f) => {
          const oldCached = await getCachedDoc(f.oldRelPath);
          if (!oldCached) return;
          await deleteCachedDoc(f.oldRelPath);
          const nextSha = f.writtenSha ?? oldCached.sha;
          const nextBaseSha = f.writtenSha ?? oldCached.baseSha ?? oldCached.sha;
          await setCachedDoc({
            relPath: f.newRelPath,
            content: f.newContent ?? oldCached.content,
            updatedAt: Date.now(),
            ...(nextSha ? { sha: nextSha } : {}),
            ...(nextBaseSha ? { baseSha: nextBaseSha } : {}),
          });
        });
        await mapWithConcurrency(writtenLinks, 4, async (r) => {
          const cached = await getCachedDoc(r.newRelPath);
          const pushed = !!r.writtenSha;
          if (!cached) {
            // 未缓存过的文档：写入改写后的内容缓存，便于后续按需阅读与推送
            await setCachedDoc({
              relPath: r.newRelPath,
              content: r.newContent,
              updatedAt: Date.now(),
              sha: r.writtenSha ?? r.oldSha,
              baseSha: r.writtenSha ?? r.oldSha,
              ...(pushed ? {} : { dirty: true }),
            });
          } else {
            const nextSha = r.writtenSha ?? cached.sha ?? r.oldSha;
            const nextBaseSha = r.writtenSha ?? cached.baseSha ?? r.oldSha;
            await setCachedDoc({
              ...cached,
              content: r.newContent,
              updatedAt: Date.now(),
              sha: nextSha,
              baseSha: nextBaseSha,
              dirty: !pushed,
            });
          }
          if (!pushed) failedLinkPush.push(r.newRelPath);
        });
        const cachedAssets = await getAllCachedAssets();
        for (const asset of cachedAssets) {
          if (isAffectedRel(asset.relPath)) {
            const newRel = mapRel(asset.relPath);
            await deleteCachedAsset(asset.relPath);
            await setCachedAsset({ ...asset, relPath: newRel, updatedAt: Date.now() });
          }
        }
        // PDF 等二进制文档缓存随移动迁移键（未缓存的文档无需处理）
        const cachedDocBlobs = await getAllCachedDocBlobs();
        for (const item of cachedDocBlobs) {
          if (isAffectedRel(item.relPath)) {
            const newRel = mapRel(item.relPath);
            await deleteCachedDocBlob(item.relPath);
            await setCachedDocBlob({
              ...item,
              relPath: newRel,
              updatedAt: Date.now(),
              ...(files.find((f) => f.newRelPath === newRel)?.writtenSha
                ? { sha: files.find((f) => f.newRelPath === newRel)!.writtenSha }
                : {}),
            });
          }
        }
        // 脏文档队列：旧路径上的脏文档已随新路径写入远端并清理；被改链文档已推送则移除，推送失败的保留；其余脏文档原样保留
        const pendingDirty = Array.from(
          new Set([
            ...(prevState.dirtyDocs ?? [])
              .map((p) => normalizeDocRelPath(p))
              .filter((p) => !isAffectedRel(p) && !moveOldSet.has(p) && !linkNewSet.has(p)),
            ...failedLinkPush,
          ]),
        );
        // 待清理的旧路径（含历史遗留 + 本次删除失败的），由同步引擎在下一轮按远端树刷新 sha 后删除
        const pendingDeletes = Array.from(
          new Set([...(prevState.pendingDeletes ?? []), ...failedDeletes]),
        );
        // 本地链接索引迁移：被移动文档的键改为新路径并重算目标；
        // 被改链文档更新目标；其余未索引文档进入待补校验，留待打开时本地补校验
        const nextLinkIndex: Record<string, string[]> = {};
        for (const [k, targets] of Object.entries(prevState.linkIndex ?? {})) {
          const key = isAffectedRel(k) ? mapRel(k) : k;
          nextLinkIndex[key] = targets
            .map((t) => {
              const moved = mapRenamedDocRel(t, srcNorm, dstNorm, isDir);
              return moved ?? t;
            })
            .filter((t) => t !== k || !!t);
        }
        for (const f of files) {
          if (isMarkdownDocPath(f.newRelPath) && f.newContent !== undefined) {
            nextLinkIndex[f.newRelPath] = extractRelativeMdLinkTargets(f.newRelPath, f.newContent);
          }
        }
        for (const r of writtenLinks) {
          nextLinkIndex[r.newRelPath] = extractRelativeMdLinkTargets(r.newRelPath, r.newContent);
        }
        const nextPendingLinkCheck: PendingLinkCheck[] = Array.from(
          new Map(
            [
              ...(prevState.pendingLinkCheck ?? []).map((p) => {
                const rel = isAffectedRel(p.relPath) ? mapRel(p.relPath) : p.relPath;
                return { ...p, relPath: rel } as PendingLinkCheck;
              }),
              ...deferredChecks,
            ].map((p) => [p.relPath, p] as const),
          ).values(),
        ).filter((p) => !otherDocs.some((e) => e.relPath === p.relPath));

        // 7) 一次性写入 store 状态并落盘
        const nextSyncState: SyncState = {
          ...prevState,
          docsBaseShas: newDocsBaseShas,
          assetShas: newAssetShas,
          docUpdatedAt: newDocUpdatedAt,
          dirty: true,
          dirtyDocs: pendingDirty,
          pendingDeletes,
          linkIndex: nextLinkIndex,
          pendingLinkCheck: nextPendingLinkCheck,
        };
        set({
          docsTree: newDocsTree,
          syncState: nextSyncState,
          pinnedDocs: remapPinnedDocsOnRename(get().pinnedDocs, srcNorm, dstNorm, isDir),
          workspace: (() => {
            const prev = get().workspace;
            let nextOrder = remapDocOrderOnRename(
              prev.meta.docOrder ?? {},
              srcNorm,
              dstNorm,
              isDir,
              insertHint
                ? { targetName: getBaseName(insertHint.targetRelPath), position: insertHint.position }
                : undefined,
            );
            if (insertHint) {
              nextOrder = reorderDocSiblings(
                newDocsTree,
                nextOrder,
                targetDirNorm,
                dstNorm,
                insertHint.targetRelPath,
                insertHint.position,
              );
            }
            const hasOrder = Object.keys(prev.meta.docOrder ?? {}).length > 0 || !!insertHint;
            return {
              ...prev,
              meta: {
                ...prev.meta,
                ...(hasOrder ? { docOrder: nextOrder, docOrderUpdatedAt: Date.now() } : {}),
              },
            };
          })(),
        });
        await saveDocsTree(newDocsTree);
        await saveSyncState(nextSyncState);
        await saveLocalWorkspace(get().workspace);
        await savePinnedDocs(get().pinnedDocs);
        // 移动本身已经把远端写入/删除完成，不再触发整轮 autoPush（见上）。
        return {
          ok: true,
          newRelPath: dstNorm,
          rewrittenCount: writtenLinks.length,
          cleanupFailed,
        };
      } catch (err) {
        // 新路径写入中途失败：远端可能残留部分已写的新文件，下次同步会以远端树为准对齐索引
        return {
          ok: moveOk,
          newRelPath: moveOk ? dstNorm : '',
          rewrittenCount: writtenLinks.length,
          cleanupFailed: 0,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },

    async deleteDocEntry(relPath, isDir) {
      const norm = normalizeDocRelPath(relPath);
      const fail = (error: string): DocDeleteResult => ({
        ok: false,
        deletedCount: 0,
        cleanupFailed: 0,
        error,
      });
      if (!norm) return fail('路径无效');
      if (get().syncing) return fail('同步进行中，请稍后再删除');
      const entries = get().docsTree;
      const impact = entries.filter((e) => {
        if (isDir) return e.relPath === norm || e.relPath.startsWith(`${norm}/`);
        return e.relPath === norm;
      });
      if (impact.length === 0) return fail('目标已不存在于当前知识库索引中');

      const config = get().syncConfig;
      if (!isSyncConfigured(config)) {
        return fail(`请先配置 ${providerLabelOf(config)} 同步后再删除知识库文件或目录`);
      }

      const prevState = get().syncState;
      const branch = config.branch || 'main';
      const message = `delete(anchor-mobile): ${norm}`;
      const client = createRemoteClient(config, createTransport(config.provider));

      const fileEntries = impact.filter((e) => !e.isDir);
      const shas = new Map<string, string>();
      const missingSha: string[] = [];
      for (const e of fileEntries) {
        const sha =
          prevState.docsBaseShas?.[e.relPath] ??
          prevState.assetShas?.[e.relPath] ??
          '';
        if (!sha) missingSha.push(e.relPath);
        else shas.set(e.relPath, sha);
      }
      if (missingSha.length > 0) {
        return fail(`缺少远端基线文件：${missingSha[0]}，请先同步后再试`);
      }

      // 远端一致性预检：确认要删除的文档没有被另一端（PC）在本地基线之后更新过；
      // 同时保留远端树，供目录删除时定位不在索引里的 `.keep` 占位文件与 `docs/` 内资源文件。
      let remoteTree: Awaited<ReturnType<RemoteClient['getTree']>> = [];
      try {
        const head = await client.getBranch(branch);
        remoteTree = await client.getTree(head.sha);
        const remoteShaByPath = new Map(remoteTree.map((e) => [e.path, e.sha]));
        for (const e of fileEntries) {
          const remoteSha = remoteShaByPath.get(`docs/${e.relPath}`);
          if (!remoteSha) {
            return fail(`远端已不存在「${e.relPath}」，请先执行一次同步`);
          }
          if (remoteSha !== shas.get(e.relPath)) {
            return fail(`「${e.relPath}」在远端已有新改动，请先同步后再删除`);
          }
        }
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }

      // 目录删除时，收集远端树中位于被删目录下、但不在目录索引里的文件：
      // 包括空目录占位 `.keep` 与 `docs/` 内图片等资源文件（它们记录在 assetShas 中）。
      const extraDeleteItems: Array<{ repoPath: string; sha: string; relPath: string }> = [];
      if (isDir) {
        const prefixRepo = `docs/${norm}/`;
        const indexedSet = new Set(fileEntries.map((e) => e.relPath));
        for (const item of remoteTree) {
          if (item.type !== 'blob' || !item.path.startsWith(prefixRepo)) continue;
          const rel = item.path.slice('docs/'.length);
          if (indexedSet.has(rel)) continue;
          extraDeleteItems.push({ repoPath: item.path, sha: item.sha, relPath: rel });
        }
      }

      const failedDeletes: string[] = [];
      let deletedCount = 0;
      await mapWithConcurrency(fileEntries, 3, async (e) => {
        try {
          await client.deleteFile(`docs/${e.relPath}`, {
            branch,
            message,
            sha: shas.get(e.relPath)!,
          });
          deletedCount += 1;
        } catch (err) {
          if (err instanceof SyncError && err.code === 'not_found') return;
          failedDeletes.push(`docs/${e.relPath}`);
        }
      });
      // 清理目录内未入索引的占位文件与资源文件（失败同样记入 pendingDeletes 下次同步补删）
      await mapWithConcurrency(extraDeleteItems, 3, async (item) => {
        try {
          await client.deleteFile(item.repoPath, { branch, message, sha: item.sha });
        } catch (err) {
          if (err instanceof SyncError && err.code === 'not_found') return;
          failedDeletes.push(item.repoPath);
        }
      });

      // 本地状态清理：索引 / 基线 / 链接索引 / 脏队列 / 缓存 / docOrder
      const isAffectedRel = (rel: string): boolean => {
        const lower = rel.toLowerCase();
        if (!isDir) return lower === norm.toLowerCase();
        return lower === norm.toLowerCase() || lower.startsWith(`${norm.toLowerCase()}/`);
      };
      const newDocsTree = entries.filter((e) => {
        const lower = e.relPath.toLowerCase();
        const target = norm.toLowerCase();
        if (!isDir) return lower !== target;
        return lower !== target && !lower.startsWith(`${target}/`);
      });

      const newDocsBaseShas: Record<string, string> = {};
      for (const [k, v] of Object.entries(prevState.docsBaseShas ?? {})) {
        if (!isAffectedRel(k)) newDocsBaseShas[k] = v;
      }
      const newAssetShas: Record<string, string> = {};
      for (const [k, v] of Object.entries(prevState.assetShas ?? {})) {
        if (!isAffectedRel(k)) newAssetShas[k] = v;
      }
      const newDocUpdatedAt: Record<string, number> = {};
      for (const [k, v] of Object.entries(prevState.docUpdatedAt ?? {})) {
        if (!isAffectedRel(k)) newDocUpdatedAt[k] = v;
      }
      const newLinkIndex: Record<string, string[]> = {};
      for (const [k, v] of Object.entries(prevState.linkIndex ?? {})) {
        if (!isAffectedRel(k)) newLinkIndex[k] = v;
      }
      const pendingDirty = (prevState.dirtyDocs ?? [])
        .map((p) => normalizeDocRelPath(p))
        .filter((p) => !isAffectedRel(p));
      const pendingLinkCheck = (prevState.pendingLinkCheck ?? []).filter((p) => !isAffectedRel(p.relPath));
      const pendingDeletes = Array.from(
        new Set([...(prevState.pendingDeletes ?? []), ...failedDeletes]),
      );

      // 清理本地缓存：被删文档的正文缓存、PDF 二进制缓存与 `docs/` 内资源缓存
      await mapWithConcurrency(fileEntries, 4, async (e) => {
        await deleteCachedDoc(e.relPath);
        await deleteCachedDocBlob(e.relPath);
      });
      for (const item of extraDeleteItems) {
        await deleteCachedDoc(item.relPath);
        await deleteCachedDocBlob(item.relPath);
      }
      const cachedAssets = await getAllCachedAssets();
      for (const asset of cachedAssets) {
        if (isAffectedRel(asset.relPath)) await deleteCachedAsset(asset.relPath);
      }
      const cachedDocBlobs = await getAllCachedDocBlobs();
      for (const item of cachedDocBlobs) {
        if (isAffectedRel(item.relPath)) await deleteCachedDocBlob(item.relPath);
      }

      const nextSyncState: SyncState = {
        ...prevState,
        docsBaseShas: newDocsBaseShas,
        assetShas: newAssetShas,
        docUpdatedAt: newDocUpdatedAt,
        dirty: failedDeletes.length > 0 || (prevState.dirty ?? false),
        dirtyDocs: pendingDirty,
        pendingDeletes,
        linkIndex: newLinkIndex,
        pendingLinkCheck,
      };
      set({
        docsTree: newDocsTree,
        syncState: nextSyncState,
        pinnedDocs: prunePinnedDocsOnDelete(get().pinnedDocs, norm, isDir),
        workspace: (() => {
          const prev = get().workspace;
          if (Object.keys(prev.meta.docOrder ?? {}).length === 0) return prev;
          return {
            ...prev,
            meta: {
              ...prev.meta,
              docOrder: pruneDocOrderOnDelete(prev.meta.docOrder ?? {}, norm, isDir),
              docOrderUpdatedAt: Date.now(),
            },
          };
        })(),
      });
      await saveDocsTree(newDocsTree);
      await saveSyncState(nextSyncState);
      await saveLocalWorkspace(get().workspace);
      await savePinnedDocs(get().pinnedDocs);
      return {
        ok: true,
        deletedCount,
        cleanupFailed: failedDeletes.length,
        error: failedDeletes.length > 0 ? `有 ${failedDeletes.length} 个旧路径暂未清理，将在下次同步自动补删` : undefined,
      };
    },

    async createDocEntry(parentDirRelPath, name, kind, initialContent) {
      const fail = (error: string): DocCreateResult => ({ ok: false, relPath: '', error });
      const parentDirNorm = normalizeDocRelPath(parentDirRelPath);
      if (get().syncing) return fail('同步进行中，请稍后再新建');
      const entries = get().docsTree;
      if (parentDirNorm && !entries.some((e) => e.isDir && e.relPath === parentDirNorm)) {
        return fail('目标目录不存在，请刷新知识库后重试');
      }
      const config = get().syncConfig;
      if (!isSyncConfigured(config)) {
        return fail(`请先配置 ${providerLabelOf(config)} 同步后再新建知识库文档或目录`);
      }

      // 同名查重（大小写不敏感，兼容 PC 端 macOS/Windows 文件系统）
      const cleanName = kind === 'doc' ? ensureMdFileName(name) : sanitizeEntryName(name);
      if (!cleanName || (kind === 'dir' && cleanName === '.')) return fail('名称无效');
      const relPath = joinDocRelPath(parentDirNorm, cleanName);
      if (relPath.toLowerCase() === 'meta.json') return fail('该名称保留给知识库元数据，请换一个名称');
      const lower = relPath.toLowerCase();
      const conflict = entries.some(
        (e) =>
          e.relPath.toLowerCase() === lower ||
          (kind === 'dir' &&
            !e.isDir &&
            e.relPath.toLowerCase().startsWith(`${lower}/`)),
      );
      if (conflict) return fail(`同名${kind === 'doc' ? '文档' : '目录'}已存在：${cleanName}`);

      const prevState = get().syncState;
      const branch = config.branch || 'main';
      const client = createRemoteClient(config, createTransport(config.provider));
      const now = Date.now();

      // 空目录无法在 Git 仓库中直接创建，写入 `.keep` 占位文件（PC 端扫描会忽略点开头文件但保留目录）
      const repoPath = kind === 'doc' ? `docs/${relPath}` : `docs/${relPath}/${DOC_DIR_PLACEHOLDER_NAME}`;
      // 初始正文：显式传入（随手记转文档）则原样写入；否则写 `# 标题 + 空行` 的空白骨架
      const content =
        kind === 'doc'
          ? remoteDocContent(
              initialContent !== undefined ? initialContent : `# ${stripMdExtension(cleanName)}\n\n`,
            )
          : DOC_DIR_PLACEHOLDER_CONTENT;
      const message = `sync(anchor-mobile): create ${kind === 'doc' ? 'doc' : 'dir'} ${relPath}`;

      let writtenSha: string | undefined;
      try {
        const res = await client.putFile(repoPath, content, { branch, message, sha: null });
        writtenSha = res.sha ?? undefined;
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }

      // 更新本地目录索引：补齐父级目录节点 + 新增目标节点
      const newDocsTree: DocEntry[] = [...entries];
      if (parentDirNorm) appendMissingDirNodes(newDocsTree, parentDirNorm);
      appendMissingDirNodes(newDocsTree, relPath);
      if (!newDocsTree.some((e) => e.relPath === relPath)) {
        newDocsTree.push({
          relPath,
          name: cleanName,
          isDir: kind === 'dir',
          updatedAt: now,
          size: kind === 'doc' ? content.length : 0,
        });
      }
      newDocsTree.sort((a, b) => a.relPath.localeCompare(b.relPath));

      const newDocsBaseShas: Record<string, string> = { ...(prevState.docsBaseShas ?? {}) };
      const newDocUpdatedAt: Record<string, number> = { ...(prevState.docUpdatedAt ?? {}) };
      const newLinkIndex: Record<string, string[]> = { ...(prevState.linkIndex ?? {}) };
      if (kind === 'doc' && writtenSha) {
        newDocsBaseShas[relPath] = writtenSha;
        newDocUpdatedAt[relPath] = now;
        newLinkIndex[relPath] = extractRelativeMdLinkTargets(relPath, content);
      }
      const nextSyncState: SyncState = {
        ...prevState,
        docsBaseShas: newDocsBaseShas,
        docUpdatedAt: newDocUpdatedAt,
        linkIndex: newLinkIndex,
      };

      if (kind === 'doc' && writtenSha) {
        await setCachedDoc({
          relPath,
          content,
          updatedAt: now,
          sha: writtenSha,
          baseSha: writtenSha,
          dirty: false,
        });
      }
      set({ docsTree: newDocsTree, syncState: nextSyncState });
      await saveDocsTree(newDocsTree);
      await saveSyncState(nextSyncState);
      return { ok: true, relPath };
    },

    async renameDocEntry(relPath, rawNewName) {
      const fail = (error: string): DocRenameResult => ({ ok: false, newRelPath: '', error });
      const norm = normalizeDocRelPath(relPath);
      if (!norm) return fail('路径无效');
      const entry = get().docsTree.find((e) => e.relPath === norm);
      if (!entry) return fail('目标已不存在于当前知识库索引中');
      if (entry.isDir) {
        const newName = sanitizeEntryName(rawNewName);
        if (!newName || newName === '.') return fail('名称无效');
        if (newName === entry.name) return { ok: true, newRelPath: norm };
        const conflict = get().docsTree.some(
          (e) => e.relPath !== norm && e.relPath.toLowerCase() === joinDocRelPath(getParentRelPath(norm), newName).toLowerCase(),
        );
        if (conflict) return fail(`同名目录已存在：${newName}`);
        const res = await get().moveDocEntry(norm, getParentRelPath(norm), undefined, newName);
        if (!res.ok) return fail(res.error ?? '重命名失败');
        return { ok: true, newRelPath: res.newRelPath };
      }
      const newFileName = ensureRenamedDocFileName(rawNewName, entry.name || getBaseName(norm));
      if (!newFileName || newFileName === '.') return fail('名称无效');
      if (newFileName === (entry.name || getBaseName(norm))) return { ok: true, newRelPath: norm };
      const newRelPath = joinDocRelPath(getParentRelPath(norm), newFileName);
      if (newRelPath.toLowerCase() === 'meta.json') return fail('该名称保留给知识库元数据，请换一个名称');
      const conflict = get().docsTree.some(
        (e) => e.relPath !== norm && e.relPath.toLowerCase() === newRelPath.toLowerCase(),
      );
      if (conflict) return fail(`同名文件已存在：${newFileName}`);
      const res = await get().moveDocEntry(norm, getParentRelPath(norm), undefined, newFileName);
      if (!res.ok) return fail(res.error ?? '重命名失败');
      return { ok: true, newRelPath: res.newRelPath };
    },

    async duplicateDocEntry(relPath) {
      const fail = (error: string): DocRenameResult => ({ ok: false, newRelPath: '', error });
      const norm = normalizeDocRelPath(relPath);
      if (!norm) return fail('路径无效');
      const entry = get().docsTree.find((e) => e.relPath === norm);
      if (!entry || entry.isDir) return fail('仅支持为 Markdown 文档创建副本');
      if (!isMarkdownDocFile(norm)) return fail('仅支持为 Markdown 文档创建副本');
      if (get().syncing) return fail('同步进行中，请稍后再试');
      const config = get().syncConfig;
      if (!isSyncConfigured(config)) return fail(`请先配置 ${providerLabelOf(config)} 同步后再创建副本`);
      const entries = get().docsTree;
      const newRelPath = resolveDuplicateDocRelPath(
        entries.map((e) => e.relPath),
        norm,
        'zh',
      );
      const prevState = get().syncState;
      const branch = config.branch || 'main';
      const client = createRemoteClient(config, createTransport(config.provider));
      let content: string;
      try {
        const cached = await getCachedDoc(norm);
        if (cached) {
          content = cached.content;
        } else {
          const sha = prevState.docsBaseShas?.[norm];
          if (!sha) return fail('缺少远端基线文件，请先同步后再试');
          content = await client.getBlobText(sha);
        }
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
      const now = Date.now();
      let writtenSha: string | undefined;
      try {
        const res = await client.putFile(`docs/${newRelPath}`, remoteDocContent(content), {
          branch,
          message: `sync(anchor-mobile): duplicate ${norm} → ${newRelPath}`,
          sha: null,
        });
        writtenSha = res.sha ?? undefined;
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }

      const newDocsTree: DocEntry[] = [...entries];
      appendMissingDirNodes(newDocsTree, newRelPath);
      if (!newDocsTree.some((e) => e.relPath === newRelPath)) {
        newDocsTree.push({
          relPath: newRelPath,
          name: getBaseName(newRelPath),
          isDir: false,
          updatedAt: now,
          size: content.length,
        });
      }
      newDocsTree.sort((a, b) => a.relPath.localeCompare(b.relPath));
      const newDocsBaseShas: Record<string, string> = { ...(prevState.docsBaseShas ?? {}) };
      if (writtenSha) newDocsBaseShas[newRelPath] = writtenSha;
      const newDocUpdatedAt: Record<string, number> = { ...(prevState.docUpdatedAt ?? {}), [newRelPath]: now };
      const newLinkIndex: Record<string, string[]> = { ...(prevState.linkIndex ?? {}) };
      newLinkIndex[newRelPath] = extractRelativeMdLinkTargets(newRelPath, content);
      const nextSyncState: SyncState = {
        ...prevState,
        docsBaseShas: newDocsBaseShas,
        docUpdatedAt: newDocUpdatedAt,
        linkIndex: newLinkIndex,
      };
      await setCachedDoc({
        relPath: newRelPath,
        content,
        updatedAt: now,
        ...(writtenSha ? { sha: writtenSha, baseSha: writtenSha } : {}),
        dirty: false,
      });
      set({ docsTree: newDocsTree, syncState: nextSyncState });
      await saveDocsTree(newDocsTree);
      await saveSyncState(nextSyncState);
      return { ok: true, newRelPath };
    },

    async togglePinDoc(relPath) {
      const norm = normalizeDocRelPath(relPath);
      if (!norm) return;
      const entry = get().docsTree.find((e) => e.relPath === norm);
      // 文件与目录均支持收藏置顶；仅拦截目录索引中不存在的路径
      if (!entry) return;
      const prev = get().pinnedDocs;
      const next = prev.includes(norm) ? prev.filter((p) => p !== norm) : [...prev, norm];
      set({ pinnedDocs: next });
      await savePinnedDocs(next);
    },

    async copyDocRefLink(relPath, baseDocRelPath) {
      const norm = normalizeDocRelPath(relPath);
      const base = normalizeDocRelPath(baseDocRelPath ?? '');
      if (!norm) return { ok: false, link: '' };
      // 当前阅读的文档与目标文档跨根时无法生成相对链接（移动端仅支持工作区根）
      if (base && !isSameDocRoot(base, norm)) {
        return { ok: false, link: '' };
      }
      const link = buildDocMarkdownLink(base, norm);
      if (!link) return { ok: false, link: '' };
      const ok = await copyTextToClipboard(link);
      get().showToast(ok ? '已复制引用链接' : '复制失败，请手动复制', ok ? 'ok' : 'err');
      return { ok, link };
    },

    /* ================= 偏好 ================= */

    async updatePrefs(patch) {
      const next: UiPrefs = { ...get().prefs, ...patch };
      set({ prefs: next });
      await savePrefs(next);
    },

    async setTheme(theme) {
      await get().updatePrefs({ theme });
    },

    async setSkin(uiSkin) {
      await get().updatePrefs({ uiSkin });
    },

    async setAccent(uiAccent) {
      await get().updatePrefs({ uiAccent });
    },

    async setFontScale(fontScale) {
      await get().updatePrefs({ fontScale });
    },

    /* ================= 同步 ================= */

    async saveSyncSettings(config) {
      const next: SyncConfig = {
        ...config,
        // 兼容用户粘贴完整仓库地址，按当前数据源规则归一化（GitLab 保留多级 group/sub/repo）
        repo: normalizeRepoPath(config.repo, config.provider),
        branch: config.branch.trim() || 'main',
        token: config.token.trim(),
      };
      set({ syncConfig: next });
      await saveSyncConfig(next);
      // 关闭自动推送时撤销尚未触发的去抖任务，避免「关了还在推」
      if (!next.autoPush && autoPushTimer) {
        clearTimeout(autoPushTimer);
        autoPushTimer = null;
      }
      // 用户打开「自动推送」开关且存在待推送脏分片时，立即安排一次推送
      if (next.autoPush && (get().syncState.dirtyShards?.length ?? 0) > 0) {
        scheduleAutoPush(get);
      }
    },

    async testSync(config) {
      try {
        const transport = createTransport(config.provider);
        const res = await testConnection(config, transport);
        return { ok: true, branch: res.branch };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : String(err),
        };
      }
    },

    async syncNow() {
      const { syncConfig, syncing } = get();
      if (syncing) return false;
      if (!isSyncConfigured(syncConfig)) {
        set({ syncError: `请先配置 ${providerLabelOf(syncConfig)} 仓库与私人令牌` });
        return false;
      }
      set({ syncing: true, syncError: null });
      try {
        const transport = createTransport(syncConfig.provider);
        const result = await runSync(
          syncConfig,
          {
            loadWorkspace: async () => get().workspace,
            saveWorkspace: async (data) => {
              const normalized = normalizeWorkspace(data);
              set({ workspace: normalized });
              await saveLocalWorkspace(normalized);
            },
            loadSyncState: async () => get().syncState,
            saveSyncState: async (state) => {
              set({ syncState: state });
              await saveSyncState(state);
            },
            loadDocsTree: async () => get().docsTree,
            saveDocsTree: async (tree) => {
              set({ docsTree: tree });
              await saveDocsTree(tree);
            },
            loadCachedDocs: getAllCachedDocs,
            saveCachedDoc: setCachedDoc,
            deleteCachedDoc,
          },
          transport,
        );
        set({
          syncing: false,
          lastOutcome: {
            pulled: result.pulled,
            pushed: result.pushed,
            conflicts: result.conflicts,
            durationMs: result.durationMs,
            headSha: result.headSha,
          },
          syncState: result.syncState,
          workspace: normalizeWorkspace(result.workspace),
          syncError: null,
        });
        if (result.conflicts.length > 0) {
          get().showToast(
            `发现 ${result.conflicts.length} 篇文档两端同时修改，已生成冲突副本`,
            'ok',
          );
        }
        return true;
      } catch (err) {
        const message =
          err instanceof SyncError ? err.message : err instanceof Error ? err.message : String(err);
        set({ syncing: false, syncError: message });
        return false;
      }
    },

    clearSyncError() {
      set({ syncError: null });
    },

    /* ================= 本地数据清理 ================= */

    async wipeAllLocalData() {
      // 清除本地数据前先撤销挂起的自动推送，防止清完后又把旧数据推上去
      if (autoPushTimer) {
        clearTimeout(autoPushTimer);
        autoPushTimer = null;
      }
      await clearAllLocalData();
      set({
        workspace: createEmptyWorkspace(todayStr()),
        docsTree: [],
        pinnedDocs: [],
        // 偏好同样被清除：内存态回落到默认，UI 层订阅 prefs 会自动重挂主题
        prefs: { ...DEFAULT_PREFS },
        syncConfig: EMPTY_SYNC_CONFIG,
        syncState: EMPTY_SYNC_STATE,
        lastOutcome: null,
        syncError: null,
      });
    },

    /* ================= 本地备份 ================= */

    exportWorkspaceBackup() {
      const s = get();
      return buildBackupPayload({
        workspace: s.workspace,
        docsTree: s.docsTree,
        pinnedDocs: s.pinnedDocs,
        prefs: s.prefs,
      });
    },

    async importWorkspaceBackup(payload) {
      // 恢复前取消挂起的自动推送，避免把旧数据先推上去
      if (autoPushTimer) {
        clearTimeout(autoPushTimer);
        autoPushTimer = null;
      }
      const workspace = normalizeWorkspace(payload.workspace);
      const docsTree = Array.isArray(payload.docsTree) ? payload.docsTree : [];
      const pinnedDocs = Array.isArray(payload.pinnedDocs) ? payload.pinnedDocs : [];
      // 偏好合并到默认值之上，避免旧备份缺少新字段导致界面读到 undefined
      const prefs: UiPrefs = { ...DEFAULT_PREFS, ...payload.prefs };
      set({ workspace, docsTree, pinnedDocs, prefs });
      await saveLocalWorkspace(workspace);
      await saveDocsTree(docsTree);
      await savePinnedDocs(pinnedDocs);
      await savePrefs(prefs);
      // 恢复后工作区整体视为脏数据，等待下一次同步按 LWW 合并；不清空 syncState 以免丢失 SHA 基线造成整库冲突
      const prevState = get().syncState;
      const nextState: SyncState = {
        ...prevState,
        dirty: true,
        dirtyShards: ['meta.json', SHARD_FILE.tasks, SHARD_FILE.projects, SHARD_FILE.notes],
      };
      set({ syncState: nextState });
      await saveSyncState(nextState);
      scheduleAutoPush(get);
    },

    /* ================= Toast ================= */

    showToast(text, tone = 'ok', action) {
      set({ toast: { text, tone, ...(action ? { action } : {}) } });
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(
        () => {
          set({ toast: null });
          toastTimer = null;
        },
        // 带操作按钮的 Toast 延长展示时间，给用户留出点击「撤销」的窗口
        action ? 6000 : 2200,
      );
    },

    dismissToast() {
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = null;
      set({ toast: null });
    },
  };
});

/* ================= 派生选择器（供 UI 复用，避免每处重复计算） ================= */

/** 活跃任务（未软删除） */
export function useActiveTasks(): Task[] {
  const tasks = useWorkbench((s) => s.workspace.tasks);
  return useMemo(() => tasks.filter(isActive), [tasks]);
}

/** 活跃项目（未软删除） */
export function useActiveProjects(): Project[] {
  const projects = useWorkbench((s) => s.workspace.projects);
  return useMemo(() => projects.filter(isActive), [projects]);
}

/** 活跃随手记（未软删除），按创建时间倒序 */
export function useActiveNotes(): Note[] {
  const notes = useWorkbench((s) => s.workspace.notes);
  return useMemo(
    () => notes.filter(isActive).sort((a, b) => b.createdAt - a.createdAt),
    [notes],
  );
}

/** 顶栏同步状态派生：返回展示所需的最小字段 */
export interface SyncIndicator {
  /** 状态点颜色 token */
  dotColor: string;
  /** 状态文案 */
  label: string;
  /** 是否处于同步中（旋转/脉冲） */
  spinning: boolean;
  /** 待推送的分片数量 */
  pendingCount: number;
  /** 距上次同步超过 48 小时（PRD 5.3 提醒策略） */
  stale: boolean;
  /** 当前是否离线（供顶栏决定是否在状态点旁展示短状态词） */
  offline: boolean;
}

/**
 * 派生顶栏同步状态：
 * - 同步中 → 天蓝状态点 + 脉冲；
 * - 离线 → 橙色状态点 + 「离线 · 改动存本地」（离线时本地修改不会推送，必须让用户看见）；
 * - 未配置仓库 → 灰色 + 「未配置同步」；
 * - 同步出错 → 红色 + 错误提示；
 * - 有本地脏改 → 橙色 + 「待推送」；
 * - 超过 48 小时未同步 → 橙色提醒（PRD 5.3）；
 * - 正常 → 绿色 + 「已同步」。
 *
 * 离线判定优先于「未配置 / 出错 / 待推送」：这三种状态在离线时都无法自愈，
 * 先告诉用户「网络断了、改动只在本地」比展示陈旧错误更有用；同步中仍优先（可能挂着离线前的请求）。
 */
export function useSyncIndicator(): SyncIndicator {
  const syncing = useWorkbench((s) => s.syncing);
  const syncConfig = useWorkbench((s) => s.syncConfig);
  const syncState = useWorkbench((s) => s.syncState);
  const syncError = useWorkbench((s) => s.syncError);
  const offline = useWorkbench((s) => s.offline);

  return useMemo(() => {
    const pendingCount =
      (syncState.dirtyShards?.length ?? 0) + (syncState.dirtyDocs?.length ?? 0);
    const stale =
      syncState.lastSyncAt !== null && Date.now() - syncState.lastSyncAt > 48 * 3600 * 1000;
    if (syncing) {
      return { dotColor: 'var(--status-sky)', label: '同步中…', spinning: true, pendingCount, stale, offline };
    }
    if (offline) {
      return {
        dotColor: 'var(--status-orange)',
        label: pendingCount > 0 ? `离线 · ${pendingCount} 项改动存本地` : '离线 · 改动将暂存本地',
        spinning: false,
        pendingCount,
        stale,
        offline,
      };
    }
    if (!isSyncConfigured(syncConfig)) {
      return { dotColor: 'var(--status-gray)', label: '未配置同步', spinning: false, pendingCount, stale, offline };
    }
    if (syncError) {
      return { dotColor: 'var(--status-red)', label: syncError, spinning: false, pendingCount, stale, offline };
    }
    if (syncState.dirty && pendingCount > 0) {
      return {
        dotColor: 'var(--status-orange)',
        label: `待推送 ${pendingCount} 个分片`,
        spinning: false,
        pendingCount,
        stale,
        offline,
      };
    }
    if (syncState.lastSyncAt === null) {
      return { dotColor: 'var(--status-gray)', label: '尚未同步', spinning: false, pendingCount, stale, offline };
    }
    return {
      dotColor: stale ? 'var(--status-orange)' : 'var(--status-green)',
      label: stale ? '超过 48 小时未同步' : '已同步',
      spinning: false,
      pendingCount,
      stale,
      offline,
    };
  }, [syncing, syncConfig, syncState, syncError, offline]);
}

/** 优先级常量（值 / 标签 / 颜色 token）供 UI 使用 */
export const PRIORITIES: ReadonlyArray<{ value: Priority; label: string; color: string }> = [
  { value: 1, label: 'P1', color: 'var(--status-red)' },
  { value: 2, label: 'P2', color: 'var(--status-orange)' },
  { value: 3, label: 'P3', color: 'var(--accent)' },
  { value: 4, label: 'P4', color: 'var(--status-gray)' },
];

/** 列表筛选键中文标签（与 PC 桌面 6 分段一致：今日 / 逾期 / 本周 / 本月 / 全部 / 已完成） */
export const TASK_LIST_FILTERS: ReadonlyArray<{ key: TaskListFilter; label: string }> = [
  { key: 'today', label: '今日' },
  { key: 'overdue', label: '逾期' },
  { key: 'week', label: '本周' },
  { key: 'month', label: '本月' },
  { key: 'all', label: '全部' },
  { key: 'done', label: '已完成' },
];

/** 待办子视图标签 */
export const TASK_SUBVIEWS: ReadonlyArray<{ key: TaskSubView; label: string }> = [
  { key: 'list', label: '列表' },
  { key: 'board', label: '状态看板' },
  { key: 'projects', label: '项目看板' },
];

/** 任务草稿转展示标题（首行纯文本摘要，与 PC getTaskDisplayTitle 同口径） */
export function draftDisplayTitle(draft: TaskDraft): string {
  const fields = buildTaskFieldsFromContent(draft.content);
  return getTaskDisplayTitle({ title: fields.title, note: fields.note, attachments: [] }, 'zh');
}
