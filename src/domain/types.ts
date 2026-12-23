export type Priority = 1 | 2 | 3 | 4;
export type TaskStatus = 'todo' | 'doing' | 'confirm' | 'done';
export type StorageMode = 'local' | 'git';
export type ProjectColor =
  | 'blue'
  | 'indigo'
  | 'purple'
  | 'pink'
  | 'orange'
  | 'green'
  | 'teal'
  | 'slate';
export type ThemeMode = 'system' | 'light' | 'dark';
export type AccentColor = 'brass' | 'blue' | 'chart' | 'green' | 'graphite';

/** 十一套古典诗境全局主题枚举标识 */
export type PoeticSkinId =
  | 'nautical'
  | 'lapis'
  | 'bamboo'
  | 'briefing'
  | 'column'
  | 'academic'
  | 'flexoki'
  | 'newsprint'
  | 'xuan'
  | 'frost-night'
  | 'pure-print';

/** 默认原生诗境标识（「海月潮生」） */
export const DEFAULT_POETIC_SKIN: PoeticSkinId = 'nautical';

/** 判断输入值是否为有效的古典诗境主题标识 */
export function isPoeticSkinId(value: unknown): value is PoeticSkinId {
  return (
    value === 'nautical' ||
    value === 'lapis' ||
    value === 'bamboo' ||
    value === 'briefing' ||
    value === 'column' ||
    value === 'academic' ||
    value === 'flexoki' ||
    value === 'newsprint' ||
    value === 'xuan' ||
    value === 'frost-night' ||
    value === 'pure-print'
  );
}

/** 归一化诗境主题标识，缺省或非法值回落至原生「海月潮生」 */
export function normalizePoeticSkinId(value: unknown): PoeticSkinId {
  if (isPoeticSkinId(value)) {
    return value;
  }
  return DEFAULT_POETIC_SKIN;
}

/** 判断输入值是否为有效的系统强调色枚举 */
export function isAccentColor(value: unknown): value is AccentColor {
  return (
    value === 'brass' ||
    value === 'blue' ||
    value === 'chart' ||
    value === 'green' ||
    value === 'graphite'
  );
}
export type Lang = 'zh' | 'en';
export type QuickCaptureDefaultMode = 'last' | 'note' | 'task';
export type ClipboardRetention = '24h' | '3d' | '7d' | '14d' | '30d' | 'session';
export type TranslationLangCode =
  | 'en'
  | 'zh-Hans'
  | 'zh-Hant'
  | 'ja'
  | 'ko'
  | 'de'
  | 'fr'
  | 'es'
  | 'ru';
export type TranslationTargetPref = 'auto' | TranslationLangCode;
export type ViewKey =
  | 'tasks'
  | 'kanban'
  | 'schedule'
  | 'projects'
  | 'knowledge'
  | 'notes'
  | 'stickies'
  | 'review'
  | 'settings';

export type StickyColor = 'yellow' | 'blue' | 'green' | 'pink' | 'purple' | 'graphite';

export const TASK_STATUS_ORDER: readonly TaskStatus[] = [
  'todo',
  'doing',
  'confirm',
  'done',
] as const;

export interface BaseEntity {
  id: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
  _sample?: boolean;
}

export interface Meta {
  schemaVersion: 1;
  lastOpenDate: string; // YYYY-MM-DD
  hasSample: boolean;
  lastExportAt: number | null;
  docOrder?: Record<string, string[]>;
  docOrderUpdatedAt?: number;
}

export type AttachmentKind = 'link' | 'image' | 'file';

export interface Attachment {
  id: string;
  kind: AttachmentKind;
  name: string;
  url?: string;       // For link attachments
  relPath?: string;   // Relative POSIX path inside <dataDir>, e.g. "attachments/<id>.png"
  mimeType?: string;
  size?: number;
  dataUrl?: string;   // Browser-only preview fallback (not persisted in desktop JSON)
  createdAt: number;
}

export interface Task extends BaseEntity {
  title: string;
  note: string;
  prio: Priority;
  status: TaskStatus; // Kanban flow stage: todo -> doing -> confirm -> done
  due: string; // YYYY-MM-DD or '' (schedule end date / due date)
  startDate?: string; // Optional YYYY-MM-DD (schedule start date; empty means single-day on `due`)
  startTime?: string; // Optional "HH:mm"
  endTime?: string; // Optional "HH:mm"
  order?: number; // Optional sort weight inside Kanban column
  done: boolean;
  doneAt: number | null;
  projectId: string;
  rolls: number;
  carriedDate: string | null;
  attachments: Attachment[];
}

export interface Project extends BaseEntity {
  name: string;
  color: ProjectColor;
}

export interface Note extends BaseEntity {
  text: string;
  tags: string[];
  attachments: Attachment[];
}

export interface StickyNote extends BaseEntity {
  title: string;
  content: string;
  color: StickyColor;
  pinned: boolean;
  autoOpen: boolean;
}

export type GitAuthMode = 'system' | 'https_token';

export interface MobileTunnelStatus {
  state: 'idle' | 'starting' | 'connected' | 'error' | string;
  publicUrl: string | null;
  error: string | null;
  errorCode?: string | null;
  binaryPath: string | null;
}

export interface MobileSessionInfo {
  id: string;
  deviceName: string;
  clientIp: string;
  pairedAt: number;
  lastSeenAt: number;
}

export interface MobileServerStatus {
  running: boolean;
  port: number;
  baseUrl: string | null;
  pairUrl: string | null;
  pairExpiresAt: number | null;
  pairConsumed: boolean;
  tunnel: MobileTunnelStatus;
  sessions: MobileSessionInfo[];
  autoStopMinutes: number;
  lastActivityAt: number | null;
}

export interface MobileShardUpdateEvent {
  shard: 'tasks' | 'projects' | 'notes';
  items: unknown[];
}

/** 本机智能体协议（MCP）单条操作审计流水 */
export interface McpAuditEntry {
  id: string;
  timestamp: number;
  clientName: string;
  tool: string;
  action: string;
  summary: string;
  targetView?: string;
  targetRootId?: string;
  targetPath?: string;
}

/** 本地智能体协议（MCP）服务运行态快照 */
export interface McpServerStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  endpointUrl: string;
  sseUrl: string;
  token: string;
  confirmDelete: boolean;
  lastError: string | null;
  recentLogs: McpAuditEntry[];
}

export interface AppConfig {
  storageMode: StorageMode;
  localDataDir: string;
  gitDataDir: string;
  dataDir: string;
  theme: ThemeMode;
  uiAccent: AccentColor;
  /** 全局古典诗境主题标识（本机私有偏好，默认海月潮生） */
  uiSkin: PoeticSkinId;
  lang: Lang;
  closeToTray: boolean;
  quickCaptureEnabled: boolean;
  quickCaptureShortcut: string;
  quickCaptureDefaultMode: QuickCaptureDefaultMode;
  stickyShortcutEnabled: boolean;
  stickyShortcut: string;
  clipboardEnabled?: boolean;
  clipboardShortcut?: string;
  clipboardRetention?: ClipboardRetention;
  clipboardMaxSizeMb?: number;
  clipboardIgnoredApps?: string[];
  screenshotEnabled?: boolean;
  screenshotShortcut?: string;
  screenshotTranslateTargetLang?: TranslationTargetPref;
  gitRemoteUrl: string;
  gitBranch: string;
  gitAuthMode: GitAuthMode;
  gitUsername: string;
  gitToken: string;
  gitPullOnStart: boolean;
  gitAutoPush: boolean;
  gitLastSyncAt: number | null;
  ignoredUpdateVersion: string;
  pinnedDocs?: string[];
  docsSidebarWidth?: number;
  docsSortBy?: 'manual' | 'name' | 'updated';
  mobileAutoStopMinutes?: number;
  /** 已挂载外部知识库根列表（本机私有配置，不进 Git） */
  docRoots?: Array<{
    id: string;
    path: string;
    kind: 'folder' | 'file';
    addedAt: number;
  }>;
  /** 外部文档重命名/移动时是否默认同时移动同名 `.assets/` 图片文件夹而不再弹窗询问 */
  autoMoveDocAssetsOnRename?: boolean;
  /** 是否启用本地智能体协议（MCP）服务 */
  mcpEnabled?: boolean;
  /** 本地智能体协议监听端口 */
  mcpPort?: number;
  /** 智能体删除操作前是否强制二次确认 */
  mcpConfirmDelete?: boolean;
}

export interface GitAuth {
  mode: GitAuthMode;
  username: string;
  token: string;
}

export interface GitCommitInfo {
  hash: string;
  message: string;
  date: string;
}

export interface GitStatus {
  gitAvailable: boolean;
  gitVersion: string;
  isRepo: boolean;
  remoteUrl: string;
  branch: string;
  /** 当前仓库是否处于分离头指针状态 */
  isDetached?: boolean;
  dirtyCount: number;
  ahead: number;
  behind: number;
  recentCommits: GitCommitInfo[];
}

export interface GitConnectionResult {
  ok: boolean;
  defaultBranch: string;
  message: string;
}

export interface OrphanCleanupResult {
  removedCount: number;
  freedBytes: number;
}

export interface WorkspaceData {
  meta: Meta;
  tasks: Task[];
  projects: Project[];
  notes: Note[];
  stickies: StickyNote[];
}

export interface SnapshotInfo {
  dateKey: string;
  fileCount: number;
}

export interface WorkspaceLoadResult {
  data: WorkspaceData;
  isNewWorkspace: boolean;
  warnings: string[];
}

/** 统一软删除墓碑保留时长（3 天），到期后在写盘与合并阶段自动彻底清理 */
export const TOMBSTONE_TTL_MS = 3 * 24 * 60 * 60 * 1000;

export function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function isActive<T extends BaseEntity>(item: T): boolean {
  return !item.deletedAt;
}
