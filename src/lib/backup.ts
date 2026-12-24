import type { WorkspaceData } from '@/domain/types';
import type { DocEntry } from '@/domain/docs';
import type { UiPrefs } from '@/app-types';

/**
 * 工作区本地备份（导出 / 恢复）工具：
 *
 * 职责：
 * - 把本机 IndexedDB 中的工作区数据（待办 / 项目 / 随手记 / 文档顺序 / 收藏置顶 / 偏好）序列化为 JSON 文本；
 * - 在浏览器侧触发文件下载（Blob + a[download]）；
 * - 校验用户选择的备份文件，解析为结构化对象供 store 恢复。
 *
 * 约束：
 * - **绝不包含 Gitee 私人令牌**：备份文件可能被用户转发或长期保存，令牌必须是唯一不落文件的东西；
 * - 仅做格式与必要性校验，不做数据「修复」：字段缺失或类型不符直接报错，避免把脏数据写回本机。
 *
 * 协作对象：`SettingsSheet` 调用下载与读取；`useWorkbench.importWorkspaceBackup` 消费解析结果。
 */

/** 备份文件格式标识与版本：后续字段变更时递增，旧版本可按需兼容 */
export const BACKUP_FORMAT = 'anchor-mobile-backup';
export const BACKUP_VERSION = 1;

/** 备份载荷：恢复所需的全部本机数据（不含令牌与缓存正文） */
export interface BackupPayload {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  workspace: WorkspaceData;
  docsTree: DocEntry[];
  pinnedDocs: string[];
  prefs: UiPrefs;
}

/** 组装备份载荷：只挑必要字段，显式排除令牌 */
export function buildBackupPayload(input: {
  workspace: WorkspaceData;
  docsTree: DocEntry[];
  pinnedDocs: string[];
  prefs: UiPrefs;
  now?: number;
}): BackupPayload {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date(input.now ?? Date.now()).toISOString(),
    // 深拷贝一层，避免后续异步写入影响快照
    workspace: JSON.parse(JSON.stringify(input.workspace)) as WorkspaceData,
    docsTree: JSON.parse(JSON.stringify(input.docsTree)) as DocEntry[],
    pinnedDocs: [...input.pinnedDocs],
    prefs: { ...input.prefs },
  };
}

/** 备份文件名：anchor-backup-YYYYMMDD-HHmmss.json（本地时间） */
export function buildBackupFileName(now: number = Date.now()): string {
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `anchor-backup-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.json`;
}

/** 触发浏览器下载（iOS Safari 亦可用 a[download] 保存到文件） */
export function downloadTextFile(fileName: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // 延迟释放，兼容部分浏览器点击后异步读取
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 解析结果：成功返回载荷，失败返回可展示的错误文案（不抛异常，由调用方提示） */
export type ParseBackupResult =
  | { ok: true; payload: BackupPayload }
  | { ok: false; error: string };

/** 备份中必须存在的顶层数组字段及其名称 */
const REQUIRED_ARRAYS: ReadonlyArray<{ key: 'tasks' | 'projects' | 'notes'; label: string }> = [
  { key: 'tasks', label: '待办' },
  { key: 'projects', label: '项目' },
  { key: 'notes', label: '随手记' },
];

/**
 * 校验并解析备份文本。
 * 只做结构校验（格式标识、版本、工作区三类数组存在且为数组）；
 * 工作区内部字段交由 `normalizeWorkspace` 在恢复时归一化。
 */
export function parseBackupText(raw: string): ParseBackupResult {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { ok: false, error: '备份文件内容为空' };
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, error: '不是合法的 JSON 文件，请确认选择了正确的备份文件' };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, error: '备份文件结构不正确' };
  }
  const obj = data as Record<string, unknown>;
  if (obj.format !== BACKUP_FORMAT) {
    return { ok: false, error: '不是锚点移动端导出的备份文件' };
  }
  if (typeof obj.version !== 'number' || !Number.isInteger(obj.version)) {
    return { ok: false, error: '备份文件缺少版本号' };
  }
  if (obj.version > BACKUP_VERSION) {
    return { ok: false, error: `备份文件版本过高（v${obj.version}），请先升级应用后再恢复` };
  }
  const ws = obj.workspace;
  if (!ws || typeof ws !== 'object' || Array.isArray(ws)) {
    return { ok: false, error: '备份文件缺少工作区数据' };
  }
  const wsObj = ws as Record<string, unknown>;
  for (const { key, label } of REQUIRED_ARRAYS) {
    if (!Array.isArray(wsObj[key])) {
      return { ok: false, error: `备份文件中的${label}数据缺失或格式错误` };
    }
  }
  const docsTree = Array.isArray(obj.docsTree) ? (obj.docsTree as DocEntry[]) : [];
  const pinnedDocs = Array.isArray(obj.pinnedDocs)
    ? (obj.pinnedDocs as unknown[]).filter((x): x is string => typeof x === 'string')
    : [];
  const prefs = obj.prefs && typeof obj.prefs === 'object' ? (obj.prefs as UiPrefs) : null;
  if (!prefs) {
    return { ok: false, error: '备份文件缺少界面偏好数据' };
  }
  return {
    ok: true,
    payload: {
      format: BACKUP_FORMAT,
      version: obj.version,
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : '',
      workspace: ws as WorkspaceData,
      docsTree,
      pinnedDocs,
      prefs,
    },
  };
}
