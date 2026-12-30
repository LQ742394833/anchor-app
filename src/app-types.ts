import type { AccentColor, Attachment, Lang, PoeticSkinId, ThemeMode } from '@/domain/types';

/**
 * 移动端全局共享类型定义。
 * 与 PC 端 `src/domain/types.ts` 保持同构，仅补充移动端同步与偏好相关类型。
 */

/** 仓库中允许移动端读写的四个 JSON 分片键 */
export type ShardKey = 'meta' | 'tasks' | 'projects' | 'notes';

/**
 * 同步数据源提供方：
 * - gitee：Gitee OpenAPI v5（浏览器经同源代理，原生端直连）；
 * - github：GitHub REST API v3（支持 CORS，浏览器与原生端均直连）；
 * - gitlab：GitLab API v4（仅支持 gitlab.com，支持 CORS）。
 */
export type SyncProvider = 'gitee' | 'github' | 'gitlab';

/** 全部受支持的数据源（用于界面三选一与归一化校验） */
export const SYNC_PROVIDERS: readonly SyncProvider[] = ['gitee', 'github', 'gitlab'];

/** 某家数据源的展示名称与仓库/令牌的说明文案（界面与错误提示统一取这里） */
export const SYNC_PROVIDER_LABEL: Record<SyncProvider, string> = {
  gitee: 'Gitee',
  github: 'GitHub',
  gitlab: 'GitLab',
};

/** 同步配置（存储在本地 IndexedDB，Token 仅保存在私人设备） */
export interface SyncConfig {
  /** 数据源提供方，默认 gitee（兼容旧配置：缺省时按 gitee 处理） */
  provider: SyncProvider;
  /** 仓库路径：Gitee/GitHub 为 `owner/repo`，GitLab 为 `group/sub/repo` 或 `owner/repo` */
  repo: string;
  /** 同步分支，默认 main */
  branch: string;
  /** 私人令牌（Gitee 需 projects 权限；GitHub fine-grained 需 Contents 读写） */
  token: string;
  /** 回到前台/启动时是否自动拉取 */
  autoPull: boolean;
  /** 本地修改后是否自动推送 */
  autoPush: boolean;
}

/** 同步状态机状态 */
export type SyncPhase = 'idle' | 'syncing' | 'ok' | 'error' | 'offline';

/** 一次同步的结果摘要 */
export interface SyncOutcome {
  /** 从远端拉取并合并的分片路径 */
  pulled: string[];
  /** 推送到远端的文件路径 */
  pushed: string[];
  /** 生成冲突副本的文档路径 */
  conflicts: string[];
  /** 同步耗时（毫秒） */
  durationMs: number;
  /** 本次同步对应的远端提交 sha（分支 HEAD） */
  headSha: string | null;
}

/** 同步失败时抛出的结构化错误 */
export class SyncError extends Error {
  /** HTTP 状态码，网络错误为 0 */
  status: number;
  /** 便于界面区分处理的错误码 */
  code: 'config' | 'auth' | 'not_found' | 'conflict' | 'network' | 'server' | 'unknown';

  constructor(code: SyncError['code'], status: number, message: string) {
    super(message);
    this.name = 'SyncError';
    this.status = status;
    this.code = code;
  }
}

/** 字号档位：小 / 正常 / 大 / 超大（通过根节点 data-font 与 CSS 变量 --fs 生效） */
export type FontScale = 'sm' | 'md' | 'lg' | 'xl';

/** 字号档位对应的缩放倍率（与 app.css 中 --fs 定义保持一致） */
export const FONT_SCALE_FACTOR: Record<FontScale, number> = {
  sm: 0.875,
  md: 1,
  lg: 1.125,
  xl: 1.25,
};

/** 字号档位中文标签 */
export const FONT_SCALE_LABEL: Record<FontScale, string> = {
  sm: '小',
  md: '正常',
  lg: '大',
  xl: '超大',
};

/** 移动端导航样式（仅本机设备偏好，绝不同步到 PC 仓库） */
export type NavStyle = 'wave' | 'capsule' | 'assistive';

/** 移动端导航样式中文标签 */
export const NAV_STYLE_LABEL: Record<NavStyle, string> = {
  wave: '水波底栏',
  capsule: '液态胶囊',
  assistive: '悬浮球',
};

/** 界面偏好（同步写入 localStorage 供首帧脚本读取，同时存 IndexedDB） */
export interface UiPrefs {
  theme: ThemeMode;
  uiSkin: PoeticSkinId;
  uiAccent: AccentColor;
  lang: Lang;
  /** 字号档位，默认正常 */
  fontScale: FontScale;
  /** 导航样式：水波底栏 / 液态胶囊 / 悬浮球（默认水波底栏，仅存本机） */
  navStyle: NavStyle;
  /** 触感反馈开关（按压/勾选时的轻震动，默认开启；关闭后不触发 navigator.vibrate） */
  hapticsEnabled?: boolean;
  /** 本地待办提醒开关（仅原生壳生效，默认关闭；开启时按任务时间写入系统本地通知） */
  remindersEnabled?: boolean;
  /** 偏好结构版本（用于把旧默认皮肤迁移到与 PC 对齐的新默认值） */
  prefsVersion?: number;
}

/** 底部导航页签键（Phase 1 先实现其中 3 个 + 2 个占位） */
export type MobileTab = 'tasks' | 'schedule' | 'knowledge' | 'notes' | 'review';

/** 待办页子视图 */
export type TaskSubView = 'list' | 'board' | 'projects';

/** 待办列表筛选项（与 PC 桌面 6 分段口径一致） */
export type TaskListFilter = 'today' | 'overdue' | 'week' | 'month' | 'all' | 'done';

/** 任务编辑器草稿（单框 Markdown 正文，保存时按 PC 同款规则拆为 title / note） */
export interface TaskDraft {
  /** 统一正文：首行自动作为摘要标题（对齐 PC getTaskEditorContent / buildTaskFieldsFromContent） */
  content: string;
  prio: 1 | 2 | 3 | 4;
  status: 'todo' | 'doing' | 'confirm' | 'done';
  projectId: string;
  due: string;
  startDate: string;
  startTime: string;
  endTime: string;
  /** 图片等附件（Phase 2：编辑器内压缩上传后随保存写入） */
  attachments?: Attachment[];
}

/** 随手记编辑器草稿 */
export interface NoteDraft {
  text: string;
  tags: string;
  /** 图片等附件（Phase 2） */
  attachments?: Attachment[];
}

/** 全局 Toast 消息 */
export interface ToastMsg {
  text: string;
  tone: 'ok' | 'err';
  /** 可选操作按钮（如知识库移动后的「撤销」）：存在时 Toast 不自动消失，需点击操作或关闭 */
  action?: {
    label: string;
    onClick: () => void;
  };
}

/** 全局确认弹窗选项 */
export interface ConfirmOptions {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}
