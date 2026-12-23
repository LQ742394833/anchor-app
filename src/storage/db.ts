import { openDB, type IDBPDatabase } from 'idb';
import type { DocEntry } from '@/domain/docs';
import type { WorkspaceData } from '@/domain/types';
import type { SyncConfig, UiPrefs } from '@/app-types';

/**
 * IndexedDB 本地存储层（离线优先的核心）。
 *
 * 数据库结构（anchor-mobile-db v2）：
 * - `kv`     : 单例键值存储，保存工作区快照、知识库目录树、同步配置、同步状态、界面偏好
 * - `docs`   : 知识库 Markdown 正文缓存（按需拉取后写入，键为 relPath）
 * - `assets` : 附件二进制缓存（图片等，键为 relPath，值为 Blob + sha）
 *
 * 协作对象：
 * - `store/workbench.ts` 负责读写工作区与偏好、文档/附件缓存
 * - `sync/engine.ts` 负责读写同步配置、同步状态（lastSyncedShas / docsBaseShas）与文档推送
 */

const DB_NAME = 'anchor-mobile-db';
const DB_VERSION = 2;

/** 知识库文档本地缓存条目（含未推送编辑状态） */
export interface CachedDoc {
  relPath: string;
  content: string;
  updatedAt: number;
  /** 本地缓存内容对应的远端 blob sha（未知时为空） */
  sha?: string;
  /** 编辑前的远端基线 sha，用于判断两端是否同时修改 */
  baseSha?: string;
  /** 本地存在尚未推送的编辑 */
  dirty?: boolean;
}

/** 同步状态持久化结构 */
export interface SyncState {
  /** 上次成功同步的 Unix 毫秒时间戳，从未同步为 null */
  lastSyncAt: number | null;
  /** 远端各分片文件的 SHA（path -> sha），用于增量判断是否需要拉取 */
  lastSyncedShas: Record<string, string>;
  /** 知识库文档的基线 SHA（relPath -> sha），双方同改时用于识别冲突 */
  docsBaseShas: Record<string, string>;
  /** 仓库 attachments/** 的 SHA 索引（relPath -> sha），用于按需读取图片附件 */
  assetShas: Record<string, string>;
  /** 文档最近一次被检测到内容变化的本地时间戳（relPath -> ms），用于复盘「知识库更新」统计 */
  docUpdatedAt: Record<string, number>;
  /** 本地是否存在尚未推送的改动 */
  dirty: boolean;
  /** 本地有改动但尚未确认与远端一致的分片文件名列表 */
  dirtyShards: string[];
  /** 本地有未推送编辑的知识库文档 relPath 列表 */
  dirtyDocs: string[];
  /** 移动/重命名后待清理的旧远端路径（仓库相对路径，如 `docs/旧.md`），下次同步自动删除 */
  pendingDeletes?: string[];
  /** 上次同步对应的远端提交/分支 HEAD sha */
  lastHeadSha: string | null;
}

/** 默认同步状态 */
export const EMPTY_SYNC_STATE: SyncState = {
  lastSyncAt: null,
  lastSyncedShas: {},
  docsBaseShas: {},
  assetShas: {},
  docUpdatedAt: {},
  dirty: false,
  dirtyShards: [],
  dirtyDocs: [],
  pendingDeletes: [],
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

/** 默认界面偏好：满船星河 + 航标绿强调 + 跟随系统深浅 + 中文 + 正常字号（与 PC 端默认配置对齐） */
export const PREFS_VERSION = 2;

export const DEFAULT_PREFS: UiPrefs = {
  theme: 'system',
  uiSkin: 'frost-night',
  uiAccent: 'green',
  lang: 'zh',
  fontScale: 'md',
  prefsVersion: PREFS_VERSION,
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
        if (!db.objectStoreNames.contains('assets')) {
          db.createObjectStore('assets');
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
export async function getCachedDoc(relPath: string): Promise<CachedDoc | undefined> {
  const db = await getDb();
  return (await db.get('docs', relPath)) as CachedDoc | undefined;
}

/** 读取全部文档离线缓存（供同步引擎推送脏文档与刷新过期缓存） */
export async function getAllCachedDocs(): Promise<CachedDoc[]> {
  const db = await getDb();
  return (await db.getAll('docs')) as CachedDoc[];
}

/** 写入或覆盖单个文档的离线缓存 */
export async function setCachedDoc(entry: CachedDoc): Promise<void> {
  const db = await getDb();
  await db.put('docs', entry, entry.relPath);
}

/** 删除单个文档的离线缓存 */
export async function deleteCachedDoc(relPath: string): Promise<void> {
  const db = await getDb();
  await db.delete('docs', relPath);
}

/** 附件缓存条目（二进制 Blob + 对应远端 sha） */
export interface CachedAsset {
  relPath: string;
  blob: Blob;
  sha?: string;
  updatedAt: number;
}

/** 读取附件缓存 */
export async function getCachedAsset(relPath: string): Promise<CachedAsset | undefined> {
  const db = await getDb();
  return (await db.get('assets', relPath)) as CachedAsset | undefined;
}

/** 读取全部附件缓存（知识库文档移动后重映射 `docs/` 内资源缓存键使用） */
export async function getAllCachedAssets(): Promise<CachedAsset[]> {
  const db = await getDb();
  return (await db.getAll('assets')) as CachedAsset[];
}

/** 写入或覆盖附件缓存 */
export async function setCachedAsset(entry: CachedAsset): Promise<void> {
  const db = await getDb();
  await db.put('assets', entry, entry.relPath);
}

/** 删除附件缓存 */
export async function deleteCachedAsset(relPath: string): Promise<void> {
  const db = await getDb();
  await db.delete('assets', relPath);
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
  const stored = await kvGet<UiPrefs>('prefs');
  let merged: UiPrefs = { ...DEFAULT_PREFS, ...(stored ?? {}) };
  // v1 → v2：旧版默认皮肤为海月潮生 + 黄铜，与 PC 默认（满船星河 + 航标绿）不一致，首次升级时迁移；
  // 仅当仍是旧默认值时才改，用户主动改过的皮肤/强调色保留。
  if (!stored || stored.prefsVersion !== PREFS_VERSION) {
    const legacyDefaultSkin = !stored || stored.uiSkin === 'nautical' || stored.uiSkin === undefined;
    const legacyDefaultAccent = !stored || stored.uiAccent === 'brass' || stored.uiAccent === undefined;
    merged = {
      ...merged,
      uiSkin: legacyDefaultSkin ? DEFAULT_PREFS.uiSkin : merged.uiSkin,
      uiAccent: legacyDefaultAccent ? DEFAULT_PREFS.uiAccent : merged.uiAccent,
      prefsVersion: PREFS_VERSION,
    };
    merged = { ...merged, fontScale: normalizeFontScale(merged.fontScale) };
    await savePrefs(merged);
    return merged;
  }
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
  await Promise.all([db.clear('kv'), db.clear('docs'), db.clear('assets')]);
  try {
    localStorage.removeItem(PREFS_STORAGE_KEY);
  } catch {
    // 忽略 localStorage 清理失败
  }
}
