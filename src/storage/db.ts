import { openDB, type IDBPDatabase } from 'idb';
import type { DocEntry } from '@/domain/docs';
import type { WorkspaceData } from '@/domain/types';
import type { SyncConfig, UiPrefs } from '@/app-types';

/**
 * IndexedDB 本地存储层（离线优先的核心）。
 *
 * 数据库结构（anchor-mobile-db v1）：
 * - `kv`   : 单例键值存储，保存工作区快照、知识库目录树、同步配置、同步状态、界面偏好
 * - `docs` : 知识库 Markdown 正文缓存（按需拉取后写入，键为 relPath）
 *
 * 协作对象：
 * - `store/workbench.ts` 负责读写工作区与偏好
 * - `sync/engine.ts` 负责读写同步配置、同步状态（lastSyncedShas / docsBaseShas）
 */

const DB_NAME = 'anchor-mobile-db';
const DB_VERSION = 1;

/** 同步状态持久化结构 */
export interface SyncState {
  /** 上次成功同步的 Unix 毫秒时间戳，从未同步为 null */
  lastSyncAt: number | null;
  /** 远端各分片文件的 SHA（path -> sha），用于增量判断是否需要拉取 */
  lastSyncedShas: Record<string, string>;
  /** 知识库文档的基线 SHA（relPath -> sha），双方同改时用于识别冲突 */
  docsBaseShas: Record<string, string>;
  /** 本地是否存在尚未推送的改动 */
  dirty: boolean;
  /** 本地有改动但尚未确认与远端一致的分片文件名列表 */
  dirtyShards: string[];
  /** 上次同步对应的远端提交/分支 HEAD sha */
  lastHeadSha: string | null;
}

/** 默认同步状态 */
export const EMPTY_SYNC_STATE: SyncState = {
  lastSyncAt: null,
  lastSyncedShas: {},
  docsBaseShas: {},
  dirty: false,
  dirtyShards: [],
  lastHeadSha: null,
};

/** 默认同步配置（未配置时 repo / token 为空） */
export const EMPTY_SYNC_CONFIG: SyncConfig = {
  repo: '',
  branch: 'main',
  token: '',
  autoPull: true,
  autoPush: false,
};

/** 默认界面偏好：海月潮生 + 黄铜强调 + 跟随系统深浅 + 中文 + 正常字号 */
export const DEFAULT_PREFS: UiPrefs = {
  theme: 'system',
  uiSkin: 'nautical',
  uiAccent: 'brass',
  lang: 'zh',
  fontScale: 'md',
};

/** 校验字号档位是否合法（旧版本本地偏好缺该字段时回落到正常） */
function normalizeFontScale(value: unknown): UiPrefs['fontScale'] {
  return value === 'sm' || value === 'md' || value === 'lg' || value === 'xl' ? value : 'md';
}

/** 供首帧脚本读取的 localStorage 偏好键（与 index.html 首帧脚本保持一致） */
export const PREFS_STORAGE_KEY = 'anchor_mobile_prefs_v1';

let dbPromise: Promise<IDBPDatabase> | null = null;

/** 懒加载打开数据库；不可用时向上抛出，由调用方按业务场景提示用户 */
function getDb(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('kv')) {
          db.createObjectStore('kv');
        }
        if (!db.objectStoreNames.contains('docs')) {
          db.createObjectStore('docs');
        }
      },
    });
  }
  return dbPromise;
}

/** 读取单个 kv 值 */
async function kvGet<T>(key: string): Promise<T | undefined> {
  const db = await getDb();
  return (await db.get('kv', key)) as T | undefined;
}

/** 写入单个 kv 值 */
async function kvSet(key: string, value: unknown): Promise<void> {
  const db = await getDb();
  await db.put('kv', value, key);
}

/** 读取本地工作区快照；首次启动返回 null */
export async function getLocalWorkspace(): Promise<WorkspaceData | null> {
  const value = await kvGet<WorkspaceData>('workspace');
  return value ?? null;
}

/** 保存本地工作区快照（整包写入，数据量在个人工作台规模下足够轻量） */
export async function saveLocalWorkspace(data: WorkspaceData): Promise<void> {
  await kvSet('workspace', data);
}

/** 读取知识库目录树索引 */
export async function getDocsTree(): Promise<DocEntry[]> {
  return (await kvGet<DocEntry[]>('docsTree')) ?? [];
}

/** 保存知识库目录树索引 */
export async function saveDocsTree(tree: DocEntry[]): Promise<void> {
  await kvSet('docsTree', tree);
}

/** 读取单个文档的离线缓存 */
export async function getCachedDoc(
  relPath: string,
): Promise<{ relPath: string; content: string; updatedAt: number; sha?: string } | undefined> {
  const db = await getDb();
  return (await db.get('docs', relPath)) as
    | { relPath: string; content: string; updatedAt: number; sha?: string }
    | undefined;
}

/** 写入或覆盖单个文档的离线缓存 */
export async function setCachedDoc(entry: {
  relPath: string;
  content: string;
  updatedAt: number;
  sha?: string;
}): Promise<void> {
  const db = await getDb();
  await db.put('docs', entry, entry.relPath);
}

/** 删除单个文档的离线缓存 */
export async function deleteCachedDoc(relPath: string): Promise<void> {
  const db = await getDb();
  await db.delete('docs', relPath);
}

/** 读取同步配置 */
export async function getSyncConfig(): Promise<SyncConfig> {
  return { ...EMPTY_SYNC_CONFIG, ...((await kvGet<SyncConfig>('syncConfig')) ?? {}) };
}

/** 保存同步配置 */
export async function saveSyncConfig(config: SyncConfig): Promise<void> {
  await kvSet('syncConfig', config);
}

/** 读取同步状态 */
export async function getSyncState(): Promise<SyncState> {
  return { ...EMPTY_SYNC_STATE, ...((await kvGet<SyncState>('syncState')) ?? {}) };
}

/** 保存同步状态 */
export async function saveSyncState(state: SyncState): Promise<void> {
  await kvSet('syncState', state);
}

/** 读取界面偏好（对新增的字号档位做合法性归一化，避免旧数据写坏根节点属性） */
export async function getPrefs(): Promise<UiPrefs> {
  const merged: UiPrefs = { ...DEFAULT_PREFS, ...((await kvGet<UiPrefs>('prefs')) ?? {}) };
  return { ...merged, fontScale: normalizeFontScale(merged.fontScale) };
}

/**
 * 保存界面偏好：同时写 IndexedDB 与 localStorage（首帧脚本只读 localStorage，避免闪白）。
 */
export async function savePrefs(prefs: UiPrefs): Promise<void> {
  await kvSet('prefs', prefs);
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // 隐私模式或存储受限时忽略首帧缓存写入，IndexedDB 仍是权威来源
  }
}

/**
 * 一键清除全部本地数据（退出并清除本地令牌与缓存）。
 * 用于换设备或清理隐私，调用后需要刷新页面回到初始状态。
 */
export async function clearAllLocalData(): Promise<void> {
  const db = await getDb();
  await Promise.all([db.clear('kv'), db.clear('docs')]);
  try {
    localStorage.removeItem(PREFS_STORAGE_KEY);
  } catch {
    // 忽略 localStorage 清理失败
  }
}
