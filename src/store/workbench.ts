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
import { todayStr } from '@/domain/date';
import type { DocEntry } from '@/domain/docs';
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
import { SyncError } from '@/app-types';
import {
  DEFAULT_PREFS,
  EMPTY_SYNC_CONFIG,
  EMPTY_SYNC_STATE,
  clearAllLocalData,
  deleteCachedDoc,
  getAllCachedDocs,
  getCachedAsset,
  getCachedDoc,
  getDocsTree,
  getLocalWorkspace,
  getPrefs,
  getSyncConfig,
  getSyncState,
  saveDocsTree,
  saveLocalWorkspace,
  savePrefs,
  saveSyncConfig,
  saveSyncState,
  setCachedAsset,
  setCachedDoc,
  type SyncState,
} from '@/storage/db';
import { createTransport } from '@/sync/transport';
import { GiteeClient, normalizeRepoPath, parseRepoPath } from '@/sync/gitee';
import { runSync, testConnection } from '@/sync/engine';
import { buildAttachmentFileName, isMarkdownDocPath } from '@/domain/docSync';
import { compressImageBeforeUpload } from '@/domain/imageCompress';
import { normalizeDocRelPath } from '@/domain/docs';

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

interface WorkbenchState {
  /** 是否已完成 IndexedDB 首屏加载 */
  hydrated: boolean;
  /** 工作区数据（永不为 null，未加载前为空工作区） */
  workspace: WorkspaceData;
  /** 知识库目录索引（Phase 1 仅用于复盘「知识库更新」统计） */
  docsTree: DocEntry[];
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

  /* ---------- 项目 ---------- */
  createProject: (name: string, color?: ProjectColor) => Project | null;
  updateProject: (id: string, patch: { name?: string; color?: ProjectColor }) => void;
  softDeleteProject: (id: string, mode: 'keep' | 'deleteAll') => void;

  /* ---------- 随手记 ---------- */
  createNote: (draft: NoteDraft) => Note | null;
  updateNote: (id: string, draft: NoteDraft) => void;
  softDeleteNote: (id: string) => void;

  /* ---------- 知识库文档（Phase 2：按需拉取 / 编辑 / 冲突） ---------- */
  readDocContent: (relPath: string) => Promise<{ content: string; fromCache: boolean } | { error: string }>;
  saveDocContent: (relPath: string, content: string) => Promise<boolean>;
  /** 按需读取附件 Blob（返回 object URL；失败返回 null） */
  loadAssetObjectUrl: (relPath: string) => Promise<string | null>;
  /** 上传图片附件（压缩 → 写 Gitee attachments/ → 写缓存），返回入库的 Attachment */
  uploadImageAttachment: (file: File) => Promise<Attachment | null>;
  /** 替换随手记附件列表（编辑器保存） */
  setNoteAttachments: (id: string, attachments: Attachment[]) => void;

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

  /* ---------- Toast ---------- */
  showToast: (text: string, tone?: 'ok' | 'err') => void;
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
    scheduleAutoPush(get);
  }

  return {
    hydrated: false,
    workspace: createEmptyWorkspace(todayStr()),
    docsTree: [],
    prefs: DEFAULT_PREFS,
    syncConfig: EMPTY_SYNC_CONFIG,
    syncState: EMPTY_SYNC_STATE,
    syncing: false,
    lastOutcome: null,
    syncError: null,
    toast: null,
    loadError: null,

    async hydrate() {
      try {
        const [prefs, syncConfig, syncState, stored, docsTree] = await Promise.all([
          getPrefs(),
          getSyncConfig(),
          getSyncState(),
          getLocalWorkspace(),
          getDocsTree(),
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
      const [stored, docsTree] = await Promise.all([getLocalWorkspace(), getDocsTree()]);
      if (stored) {
        set({ workspace: normalizeWorkspace(stored), docsTree });
      } else {
        set({ docsTree });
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
        return { content: cached.content, fromCache: true };
      }
      if (!configured) {
        return { error: '尚未配置 Gitee 同步，无法拉取文档正文' };
      }
      try {
        const transport = createTransport();
        const { owner, repo } = parseRepoPath(config.repo);
        const client = new GiteeClient(transport, { owner, repo, token: config.token.trim() });
        const res = await client.getFileContent(`docs/${clean}`, config.branch || 'main');
        const now = Date.now();
        const baseSha = res.sha ?? remoteSha ?? undefined;
        await setCachedDoc({
          relPath: clean,
          content: res.text,
          updatedAt: now,
          sha: res.sha ?? undefined,
          baseSha,
          dirty: false,
        });
        return { content: res.text, fromCache: false };
      } catch (err) {
        // 拉取失败时若存在过期缓存仍可离线阅读
        if (cached) return { content: cached.content, fromCache: true };
        return { error: err instanceof Error ? err.message : String(err) };
      }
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
        const transport = createTransport();
        const { owner, repo } = parseRepoPath(config.repo);
        const client = new GiteeClient(transport, { owner, repo, token: config.token.trim() });
        const bytes = await client.getBlobBytes(remoteSha);
        const blob = new Blob([
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
        ]);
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
        get().showToast('请先配置 Gitee 同步后再上传图片', 'err');
        return null;
      }
      const mime = (file.type || '').toLowerCase();
      const name = (file.name || '').toLowerCase();
      if (mime === 'image/svg+xml' || /\.svg$/.test(name)) {
        get().showToast('不支持上传 SVG 图片，请更换为 JPG/PNG/WebP', 'err');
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
      const rawExt = (finalFile.name.split('.').pop() || 'png').toLowerCase();
      const ext = rawExt === 'jpeg' ? 'jpg' : rawExt;
      const { id, relPath } = buildAttachmentFileName(ext, Date.now());
      try {
        const bytes = new Uint8Array(await finalFile.arrayBuffer());
        const transport = createTransport();
        const { owner, repo } = parseRepoPath(config.repo);
        const client = new GiteeClient(transport, { owner, repo, token: config.token.trim() });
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
            { type: finalFile.type || 'image/png' },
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
          mimeType: finalFile.type || 'image/png',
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
        // 兼容用户粘贴完整 Gitee 地址，统一落成 owner/repo 形式
        repo: normalizeRepoPath(config.repo),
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
        const transport = createTransport();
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
        set({ syncError: '请先配置 Gitee 仓库与私人令牌' });
        return false;
      }
      set({ syncing: true, syncError: null });
      try {
        const transport = createTransport();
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
        // 偏好同样被清除：内存态回落到默认，UI 层订阅 prefs 会自动重挂主题
        prefs: { ...DEFAULT_PREFS },
        syncConfig: EMPTY_SYNC_CONFIG,
        syncState: EMPTY_SYNC_STATE,
        lastOutcome: null,
        syncError: null,
      });
    },

    /* ================= Toast ================= */

    showToast(text, tone = 'ok') {
      set({ toast: { text, tone } });
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        set({ toast: null });
        toastTimer = null;
      }, 2200);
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
}

/**
 * 派生顶栏同步状态：
 * - 同步中 → 天蓝状态点 + 脉冲；
 * - 未配置仓库 → 灰色 + 「未配置同步」；
 * - 同步出错 → 红色 + 错误提示；
 * - 有本地脏改 → 橙色 + 「待推送」；
 * - 超过 48 小时未同步 → 橙色提醒（PRD 5.3）；
 * - 正常 → 绿色 + 「已同步」。
 */
export function useSyncIndicator(): SyncIndicator {
  const syncing = useWorkbench((s) => s.syncing);
  const syncConfig = useWorkbench((s) => s.syncConfig);
  const syncState = useWorkbench((s) => s.syncState);
  const syncError = useWorkbench((s) => s.syncError);

  return useMemo(() => {
    const pendingCount =
      (syncState.dirtyShards?.length ?? 0) + (syncState.dirtyDocs?.length ?? 0);
    const stale =
      syncState.lastSyncAt !== null && Date.now() - syncState.lastSyncAt > 48 * 3600 * 1000;
    if (syncing) {
      return { dotColor: 'var(--status-sky)', label: '同步中…', spinning: true, pendingCount, stale };
    }
    if (!isSyncConfigured(syncConfig)) {
      return { dotColor: 'var(--status-gray)', label: '未配置同步', spinning: false, pendingCount, stale };
    }
    if (syncError) {
      return { dotColor: 'var(--status-red)', label: syncError, spinning: false, pendingCount, stale };
    }
    if (syncState.dirty && pendingCount > 0) {
      return {
        dotColor: 'var(--status-orange)',
        label: `待推送 ${pendingCount} 个分片`,
        spinning: false,
        pendingCount,
        stale,
      };
    }
    if (syncState.lastSyncAt === null) {
      return { dotColor: 'var(--status-gray)', label: '尚未同步', spinning: false, pendingCount, stale };
    }
    return {
      dotColor: stale ? 'var(--status-orange)' : 'var(--status-green)',
      label: stale ? '超过 48 小时未同步' : '已同步',
      spinning: false,
      pendingCount,
      stale,
    };
  }, [syncing, syncConfig, syncState, syncError]);
}

/** 优先级常量（值 / 标签 / 颜色 token）供 UI 使用 */
export const PRIORITIES: ReadonlyArray<{ value: Priority; label: string; color: string }> = [
  { value: 1, label: 'P1', color: 'var(--status-red)' },
  { value: 2, label: 'P2', color: 'var(--status-orange)' },
  { value: 3, label: 'P3', color: 'var(--accent)' },
  { value: 4, label: 'P4', color: 'var(--status-gray)' },
];

/** 列表筛选键中文标签（供筛选药丸渲染） */
export const TASK_LIST_FILTERS: ReadonlyArray<{ key: TaskListFilter; label: string }> = [
  { key: 'today', label: '今日' },
  { key: 'overdue', label: '逾期' },
  { key: 'open', label: '未完成' },
  { key: 'all', label: '全部' },
];

/** 待办子视图标签 */
export const TASK_SUBVIEWS: ReadonlyArray<{ key: TaskSubView; label: string }> = [
  { key: 'list', label: '列表' },
  { key: 'board', label: '状态看板' },
  { key: 'projects', label: '项目' },
];

/** 任务草稿转展示标题（首行纯文本摘要，与 PC getTaskDisplayTitle 同口径） */
export function draftDisplayTitle(draft: TaskDraft): string {
  const fields = buildTaskFieldsFromContent(draft.content);
  return getTaskDisplayTitle({ title: fields.title, note: fields.note, attachments: [] }, 'zh');
}
