import { openDB, type IDBPDatabase } from 'idb';
import type { DocEntry } from '@/domain/docs';
import type { WorkspaceData } from '@/domain/types';
import type { SyncConfig, UiPrefs } from '@/app-types';

/**
 * IndexedDB 本地存储层（离线优先的核心）。
 *
 * 数据库结构（anchor-mobile-db v3）：
 * - `kv`       : 单例键值存储，保存工作区快照、知识库目录树、同步配置、同步状态、界面偏好、收藏置顶列表
 * - `docs`     : 知识库 Markdown / HTML 正文缓存（按需拉取后写入，键为 relPath）
 * - `assets`   : 附件二进制缓存（图片等，键为 relPath，值为 Blob + sha）
 * - `docBlobs` : 知识库 PDF 等二进制文档缓存（按需拉取后写入，键为 relPath，值为 Blob + sha）
 *
 * 协作对象：
 * - `store/workbench.ts` 负责读写工作区与偏好、文档/附件缓存
 * - `sync/engine.ts` 负责读写同步配置、同步状态（lastSyncedShas / docsBaseShas）与文档推送
 */

const DB_NAME = 'anchor-mobile-db';
const DB_VERSION = 3;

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

/** 待补校验链接的文档记录（缺少本地索引时延后校验） */
export interface PendingLinkCheck {
  /** 待校验的未移动文档 relPath */
  relPath: string;
  /** 被移动/重命名的源路径（规范化） */
  oldNorm: string;
  /** 移动后的新路径（规范化） */
  newNorm: string;
  /** 被移动项是否为目录 */
  isDir: boolean;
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
  /**
   * 本地相对链接索引（relPath -> 该文档正文指向的其它 .md/.pdf 目标列表）：
   * 移动时据此精确筛选需要拉取正文做链接改写的文档，避免扫描整个知识库。
   */
  linkIndex?: Record<string, string[]>;
  /**
   * 因缺少链接索引而暂未校验的文档（记录文档路径与本次移动的源/目标映射）：
   * 这些文档在移动发生时没有索引、且不位于关键目录，留待下次打开阅读时本地补校验并改写，
   * 真有链接需要改写则标记为脏文档由同步写回，避免漏改。
   */
  pendingLinkCheck?: PendingLinkCheck[];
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
  linkIndex: {},
  pendingLinkCheck: [],
  lastHeadSha: null,
};

/** 默认同步配置（未配置时 repo / token 为空；数据源默认 gitee，兼容旧版配置） */
export const EMPTY_SYNC_CONFIG: SyncConfig = {
  provider: 'gitee',
  repo: '',
  branch: 'main',
  token: '',
  autoPull: true,
  autoPush: false,
};

/** 校验并归一化数据源：非法值（含旧配置缺省）一律回落 gitee */
export function normalizeProvider(value: unknown): SyncConfig['provider'] {
  return value === 'github' || value === 'gitlab' || value === 'gitee' ? value : 'gitee';
}

/** 默认界面偏好：满船星河 + 航标绿强调 + 跟随系统深浅 + 中文 + 正常字号（与 PC 端默认配置对齐） */
export const PREFS_VERSION = 2;

export const DEFAULT_PREFS: UiPrefs = {
  theme: 'system',
  uiSkin: 'frost-night',
  uiAccent: 'green',
  lang: 'zh',
  fontScale: 'md',
  navStyle: 'wave',
  hapticsEnabled: true,
  // remindersEnabled 故意不写默认值：undefined 表示「旧数据未设置」，由启动校准按系统通知权限迁移；
  // 若这里默认 false，会把已有通知权限的老用户升级后静默降级为关闭
  prefsVersion: PREFS_VERSION,
};

/** 校验字号档位是否合法（旧版本本地偏好缺该字段时回落到正常） */
function normalizeFontScale(value: unknown): UiPrefs['fontScale'] {
  return value === 'sm' || value === 'md' || value === 'lg' || value === 'xl' ? value : 'md';
}

/** 校验导航样式是否合法（旧版本缺该字段或非法值时一律回落水波底栏） */
export function normalizeNavStyle(value: unknown): UiPrefs['navStyle'] {
  return value === 'wave' || value === 'capsule' || value === 'assistive' ? value : 'wave';
}

/** 供首帧脚本读取的 localStorage 偏好键（与 index.html 首帧脚本保持一致） */
export const PREFS_STORAGE_KEY = 'anchor_mobile_prefs_v1';

/**
 * 同步配置的 localStorage 镜像键：
 * 部分浏览器/WebView 在服务升级、标签页回收或存储压力下可能回收 IndexedDB，
 * 这里额外写一份轻量镜像作为兜底；读取时若 IndexedDB 为空会自动用镜像回填。
 */
export const SYNC_CONFIG_STORAGE_KEY = 'anchor_mobile_sync_v1';

/** 是否已有可用同步配置（仓库与令牌均非空） */
function hasSyncCredentials(config: Pick<SyncConfig, 'repo' | 'token'>): boolean {
  return !!config.repo.trim() && !!config.token.trim();
}

/**
 * 申请持久化存储配额：降低浏览器在低存储/长时间未访问时自动回收 IndexedDB 的概率，
 * 避免重装/升级后本地同步配置与缓存被清空需要重配。不支持或隐私模式时静默忽略。
 */
export function ensurePersistentStorage(): void {
  try {
    const storage = navigator.storage;
    if (storage && typeof storage.persist === 'function') {
      void storage.persist().catch(() => {});
    }
  } catch {
    // 隐私模式或环境不支持时忽略
  }
}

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
        // v3 新增：PDF 等二进制文档正文缓存（与图片附件缓存分离，避免混用解析口径）
        if (!db.objectStoreNames.contains('docBlobs')) {
          db.createObjectStore('docBlobs');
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

/** 知识库二进制文档缓存条目（PDF 预览用） */
export interface CachedDocBlob {
  relPath: string;
  blob: Blob;
  /** 对应远端 blob sha（用于判断缓存是否过期） */
  sha?: string;
  updatedAt: number;
}

/** 读取单个二进制文档缓存 */
export async function getCachedDocBlob(relPath: string): Promise<CachedDocBlob | undefined> {
  const db = await getDb();
  return (await db.get('docBlobs', relPath)) as CachedDocBlob | undefined;
}

/** 写入或覆盖二进制文档缓存 */
export async function setCachedDocBlob(entry: CachedDocBlob): Promise<void> {
  const db = await getDb();
  await db.put('docBlobs', entry, entry.relPath);
}

/** 删除单个二进制文档缓存 */
export async function deleteCachedDocBlob(relPath: string): Promise<void> {
  const db = await getDb();
  await db.delete('docBlobs', relPath);
}

/** 读取全部二进制文档缓存（知识库移动/删除时同步迁移或清理缓存键） */
export async function getAllCachedDocBlobs(): Promise<CachedDocBlob[]> {
  const db = await getDb();
  return (await db.getAll('docBlobs')) as CachedDocBlob[];
}

/** 读取收藏置顶的知识库文档 relPath 列表（本地偏好，不入 Git） */
export async function getPinnedDocs(): Promise<string[]> {
  const list = await kvGet<string[]>('pinnedDocs');
  return Array.isArray(list) ? list.filter((p) => typeof p === 'string' && p.length > 0) : [];
}

/** 保存收藏置顶的知识库文档 relPath 列表（本地偏好，不入 Git，与 PC config.json 同口径） */
export async function savePinnedDocs(list: string[]): Promise<void> {
  const unique = Array.from(new Set(list.filter((p) => typeof p === 'string' && p.length > 0)));
  await kvSet('pinnedDocs', unique);
}

/** 单个缓存分区的占用统计（条目数 / 字节数 / 其中尚未推送的条目数） */
export interface CachePartitionStats {
  count: number;
  bytes: number;
  /** 尚未推送的脏条目数量（仅文档缓存分区可能非零；清理时需保留以免丢失本地编辑） */
  dirtyCount: number;
}

/** 知识库本地缓存的整体占用统计（供「设置 — 存储空间」展示） */
export interface CacheStats {
  /** Markdown / HTML 正文缓存 */
  docs: CachePartitionStats;
  /** PDF 等二进制文档缓存 */
  docBlobs: CachePartitionStats;
  /** 图片等附件缓存 */
  assets: CachePartitionStats;
}

/** Blob 字节大小（测试环境或异常对象缺 size 时按 0 处理） */
function blobSize(blob: unknown): number {
  const size = (blob as { size?: unknown } | null | undefined)?.size;
  return typeof size === 'number' && Number.isFinite(size) ? size : 0;
}

/** 统计知识库三类本地缓存（docs / docBlobs / assets）的条目数与占用字节数 */
export async function getCacheStats(): Promise<CacheStats> {
  const db = await getDb();
  const [docs, docBlobs, assets] = await Promise.all([
    db.getAll('docs'),
    db.getAll('docBlobs'),
    db.getAll('assets'),
  ]);
  let docsBytes = 0;
  let docsDirty = 0;
  for (const item of docs as CachedDoc[]) {
    const content = typeof item?.content === 'string' ? item.content : '';
    // 用 UTF-8 字节数近似估算正文占用（与 IndexedDB 实际存储量级一致）
    docsBytes += new TextEncoder().encode(content).length;
    if (item?.dirty) docsDirty += 1;
  }
  let blobBytes = 0;
  for (const item of docBlobs as CachedDocBlob[]) blobBytes += blobSize(item?.blob);
  let assetBytes = 0;
  for (const item of assets as CachedAsset[]) assetBytes += blobSize(item?.blob);
  return {
    docs: { count: docs.length, bytes: docsBytes, dirtyCount: docsDirty },
    docBlobs: { count: docBlobs.length, bytes: blobBytes, dirtyCount: 0 },
    assets: { count: assets.length, bytes: assetBytes, dirtyCount: 0 },
  };
}

/**
 * 清理知识库正文缓存（docs store）：
 * 保留尚未推送的本地编辑（dirty=true），避免用户未同步的改动被清掉。
 * 返回实际删除的条目数与释放的字节数。
 */
export async function clearDocCache(): Promise<{ removed: number; bytes: number }> {
  const db = await getDb();
  const all = (await db.getAll('docs')) as CachedDoc[];
  let removed = 0;
  let bytes = 0;
  for (const item of all) {
    if (item?.dirty) continue;
    const content = typeof item?.content === 'string' ? item.content : '';
    await db.delete('docs', item.relPath);
    removed += 1;
    bytes += new TextEncoder().encode(content).length;
  }
  return { removed, bytes };
}

/** 清理 PDF 等二进制文档缓存（docBlobs store），返回删除条目数与释放字节数 */
export async function clearDocBlobCache(): Promise<{ removed: number; bytes: number }> {
  const db = await getDb();
  const all = (await db.getAll('docBlobs')) as CachedDocBlob[];
  let bytes = 0;
  for (const item of all) bytes += blobSize(item?.blob);
  const removed = all.length;
  await db.clear('docBlobs');
  return { removed, bytes };
}

/** 清理图片附件缓存（assets store），返回删除条目数与释放字节数 */
export async function clearAssetCache(): Promise<{ removed: number; bytes: number }> {
  const db = await getDb();
  const all = (await db.getAll('assets')) as CachedAsset[];
  let bytes = 0;
  for (const item of all) bytes += blobSize(item?.blob);
  const removed = all.length;
  await db.clear('assets');
  return { removed, bytes };
}

/** 读取 localStorage 中的同步配置镜像（解析失败或结构不合法返回 null） */
function readSyncConfigMirror(): SyncConfig | null {
  try {
    const raw = localStorage.getItem(SYNC_CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SyncConfig> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      ...EMPTY_SYNC_CONFIG,
      provider: normalizeProvider(parsed.provider),
      repo: typeof parsed.repo === 'string' ? parsed.repo : '',
      branch: typeof parsed.branch === 'string' && parsed.branch.trim() ? parsed.branch : 'main',
      token: typeof parsed.token === 'string' ? parsed.token : '',
      autoPull: parsed.autoPull !== false,
      autoPush: parsed.autoPush === true,
    };
  } catch {
    return null;
  }
}

/** 写入 localStorage 同步配置镜像（失败时静默忽略，IndexedDB 仍是主存储） */
function writeSyncConfigMirror(config: SyncConfig): void {
  try {
    localStorage.setItem(SYNC_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // 隐私模式或存储受限时忽略
  }
}

/**
 * 读取同步配置：
 * - 主存储为 IndexedDB；若其中没有有效仓库/令牌（例如升级或存储回收后被清空），
 *   自动回退到 localStorage 镜像并回填 IndexedDB，避免用户重配；
 * - 用户在界面主动清空配置时，镜像会同步清空，不会复活旧值。
 */
export async function getSyncConfig(): Promise<SyncConfig> {
  const raw = (await kvGet<SyncConfig>('syncConfig')) ?? {};
  // 旧版本写入的配置没有 provider 字段（或值非法），统一归一化为 gitee
  const stored: SyncConfig = {
    ...EMPTY_SYNC_CONFIG,
    ...raw,
    provider: normalizeProvider((raw as Partial<SyncConfig>).provider),
  };
  if (hasSyncCredentials(stored)) return stored;
  const mirror = readSyncConfigMirror();
  if (mirror && hasSyncCredentials(mirror)) {
    await kvSet('syncConfig', mirror);
    return mirror;
  }
  return stored;
}

/** 保存同步配置（同时写 IndexedDB 与 localStorage 镜像，并申请持久化存储） */
export async function saveSyncConfig(config: SyncConfig): Promise<void> {
  // 落盘前再归一化一次数据源，避免调用方传入非法值污染本地配置
  const normalized: SyncConfig = { ...config, provider: normalizeProvider(config.provider) };
  await kvSet('syncConfig', normalized);
  writeSyncConfigMirror(normalized);
  if (hasSyncCredentials(normalized)) ensurePersistentStorage();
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
    merged = {
      ...merged,
      fontScale: normalizeFontScale(merged.fontScale),
      navStyle: normalizeNavStyle(merged.navStyle),
    };
    await savePrefs(merged);
    return merged;
  }
  return {
    ...merged,
    fontScale: normalizeFontScale(merged.fontScale),
    navStyle: normalizeNavStyle(merged.navStyle),
  };
}

/**
 * 保存界面偏好：同时写 IndexedDB 与 localStorage（首帧脚本只读 localStorage，避免闪白）。
 */
export async function savePrefs(prefs: UiPrefs): Promise<void> {
  const normalized: UiPrefs = {
    ...prefs,
    fontScale: normalizeFontScale(prefs.fontScale),
    navStyle: normalizeNavStyle(prefs.navStyle),
  };
  await kvSet('prefs', normalized);
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(normalized));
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
  await Promise.all([
    db.clear('kv'),
    db.clear('docs'),
    db.clear('assets'),
    db.clear('docBlobs'),
  ]);
  try {
    localStorage.removeItem(PREFS_STORAGE_KEY);
    // 同步配置镜像也一并清掉，否则下次启动会被当作「丢了配置」而自动回填
    localStorage.removeItem(SYNC_CONFIG_STORAGE_KEY);
  } catch {
    // 忽略 localStorage 清理失败
  }
}
