import { parseMarkdownImageTarget } from './markdown';
import type { DocOrderMap } from './docs';

/** 外部根在前端知识库中使用的保留虚拟路径前缀（工作区校验禁止 `.` 开头路径段，天然无冲突） */
export const EXT_ROOT_PREFIX = '.ext';

/** 本机配置中持久化的单个外部挂载根定义 */
export interface DocRootConfig {
  id: string;
  path: string;
  kind: 'folder' | 'file';
  addedAt: number;
}

/** 后端返回的外部挂载根运行态信息（含可用性与单文件相对路径） */
export interface DocRootInfo extends DocRootConfig {
  name: string;
  available: boolean;
  /** 单文件根对应的根内相对路径（即文件名） */
  fileRelPath?: string;
}

/** 虚拟路径拆解结果 */
export interface ParsedVirtualDocPath {
  /** 外部根编号；`null` 表示工作区知识库 */
  rootId: string | null;
  /** 所属根内的真实 POSIX 相对路径；空字符串表示根本身 */
  relPath: string;
  /** 是否指向外部根本身（如 `.ext/<rootId>`） */
  isRootNode: boolean;
}

/** 挂载新文件夹根时自动并入的旧单文件根迁移记录 */
export interface AbsorbedFileRoot {
  oldRootId: string;
  fileName: string;
  newRelPath: string;
}

/** 选择 / 挂载 / 重新定位外部根的后端返回结果 */
export interface PickDocRootResult {
  outcome: 'mounted' | 'existing' | 'workspaceDoc' | 'workspaceDir' | 'relocated';
  root?: DocRootInfo;
  relPath?: string;
  absorbedFileRoots: AbsorbedFileRoot[];
}

/** 系统级打开（打开方式 / 拖到程序坞 / 命令行参数）的后端处理结果 */
export interface SystemOpenPathResult {
  kind: 'workspaceDoc' | 'workspaceDir' | 'externalDoc' | 'externalFolder' | 'ignored';
  rootId?: string;
  relPath?: string;
  message?: string;
  absorbedFileRoots?: AbsorbedFileRoot[];
}

/** 文档图片引用的分类结果 */
export interface ClassifiedDocAssetRef {
  kind: 'remote' | 'data' | 'local';
  /** 剥离尖括号与标题后的目标路径字符串 */
  target: string;
  /** 对本地路径执行百分号解码后的可读路径 */
  decodedTarget: string;
  /** 是否为绝对本地路径或 `file://` URI */
  isAbsolute: boolean;
}

/** 规范化虚拟或相对路径为无首尾斜杠的正斜杠格式 */
function normalizeRawPath(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/{2,}/g, '/');
}

/** 构造外部根节点本身的虚拟路径（`.ext/<rootId>`） */
export function makeExternalRootVirtualPath(rootId: string): string {
  const cleanId = rootId.trim().replace(/^\/+|\/+$/g, '');
  return `${EXT_ROOT_PREFIX}/${cleanId}`;
}

/** 将「所属根编号 + 根内真实相对路径」拼装为前端统一使用的文档路径 */
export function toVirtualDocPath(
  rootId: string | null | undefined,
  relPath: string,
): string {
  const normRel = normalizeRawPath(relPath);
  if (!rootId) {
    return normRel;
  }
  const rootPrefix = makeExternalRootVirtualPath(rootId);
  if (!normRel) {
    return rootPrefix;
  }
  return `${rootPrefix}/${normRel}`;
}

/** 将前端文档路径拆解为所属根编号与根内真实相对路径 */
export function parseVirtualDocPath(
  virtualPath: string | null | undefined,
): ParsedVirtualDocPath {
  const norm = normalizeRawPath(virtualPath);
  if (!norm || norm === EXT_ROOT_PREFIX) {
    return { rootId: null, relPath: '', isRootNode: false };
  }
  const extPrefix = `${EXT_ROOT_PREFIX}/`;
  if (!norm.startsWith(extPrefix)) {
    return { rootId: null, relPath: norm, isRootNode: false };
  }
  const rest = norm.slice(extPrefix.length);
  const slashIdx = rest.indexOf('/');
  if (slashIdx === -1) {
    return { rootId: rest, relPath: '', isRootNode: true };
  }
  const rootId = rest.slice(0, slashIdx);
  const relPath = rest.slice(slashIdx + 1);
  return { rootId, relPath, isRootNode: relPath.length === 0 };
}

/** 判断前端路径是否隶属于外部挂载根 */
export function isExternalVirtualPath(path: string | null | undefined): boolean {
  return parseVirtualDocPath(path).rootId !== null;
}

/** 提取前端路径所属的外部根编号（工作区返回 `null`） */
export function getDocRootId(path: string | null | undefined): string | null {
  return parseVirtualDocPath(path).rootId;
}

/** 判断两个前端文档路径是否位于同一个根（同为工作区或同一外部根） */
export function isSameDocRoot(
  pathA: string | null | undefined,
  pathB: string | null | undefined,
): boolean {
  return getDocRootId(pathA) === getDocRootId(pathB);
}

/** 拆解操作系统绝对路径为非空路径段列表（兼容 POSIX 与 Windows 分隔符） */
function splitOsPathSegments(absPath: string): string[] {
  return absPath
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+$/g, '')
    .split('/')
    .filter((seg) => seg.length > 0 && !/^[a-zA-Z]:$/.test(seg));
}

/** 为多个已挂载外部根生成展示名称映射，同名根自动向前补齐父目录段消歧 */
export function buildRootDisplayNameMap(
  roots: Array<{ id: string; path: string; name?: string }>,
): Record<string, string> {
  const segmentsById = new Map<string, string[]>();
  const baseCount = new Map<string, number>();

  for (const root of roots) {
    const segs = splitOsPathSegments(root.path);
    const fallbackName = root.name?.trim() || root.path;
    const effectiveSegs = segs.length > 0 ? segs : [fallbackName];
    segmentsById.set(root.id, effectiveSegs);
    const baseKey = effectiveSegs[effectiveSegs.length - 1].toLowerCase();
    baseCount.set(baseKey, (baseCount.get(baseKey) ?? 0) + 1);
  }

  // 对存在同名的根按层递增父目录深度直到彼此唯一
  const depthById = new Map<string, number>();
  for (const root of roots) {
    const segs = segmentsById.get(root.id) ?? [];
    const baseKey = (segs[segs.length - 1] ?? '').toLowerCase();
    const hasDup = (baseCount.get(baseKey) ?? 0) > 1;
    depthById.set(root.id, hasDup ? Math.min(2, segs.length) : 1);
  }

  for (let round = 0; round < 6; round += 1) {
    const labelGroups = new Map<string, string[]>();
    for (const root of roots) {
      const segs = segmentsById.get(root.id) ?? [];
      const depth = depthById.get(root.id) ?? 1;
      const label = segs.slice(Math.max(0, segs.length - depth)).join('/').toLowerCase();
      const list = labelGroups.get(label) ?? [];
      list.push(root.id);
      labelGroups.set(label, list);
    }

    let grew = false;
    for (const ids of labelGroups.values()) {
      if (ids.length <= 1) continue;
      for (const id of ids) {
        const segs = segmentsById.get(id) ?? [];
        const curDepth = depthById.get(id) ?? 1;
        if (curDepth < segs.length) {
          depthById.set(id, curDepth + 1);
          grew = true;
        }
      }
    }
    if (!grew) break;
  }

  const result: Record<string, string> = {};
  for (const root of roots) {
    const segs = segmentsById.get(root.id) ?? [];
    const depth = depthById.get(root.id) ?? 1;
    result[root.id] = segs.slice(Math.max(0, segs.length - depth)).join('/');
  }
  return result;
}

/** 过滤工作区 `docOrder`，彻底剔除任何外部根虚拟路径键，防止写入 `meta.json` 同步进 Git */
export function filterWorkspaceDocOrder(docOrder: DocOrderMap): DocOrderMap {
  const clean: DocOrderMap = {};
  for (const [parentKey, names] of Object.entries(docOrder)) {
    if (parentKey === EXT_ROOT_PREFIX || parentKey.startsWith(`${EXT_ROOT_PREFIX}/`)) {
      continue;
    }
    if (!Array.isArray(names)) continue;
    clean[parentKey] = names.filter(
      (n) => n !== EXT_ROOT_PREFIX && !n.startsWith(`${EXT_ROOT_PREFIX}/`),
    );
  }
  return clean;
}

/** 安全执行 URL 百分号解码，非法编码串保持原样 */
export function safeDecodeUriComponent(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** 判断目标路径是否为本地绝对路径或 `file://` URI */
export function isAbsoluteLocalAssetPath(raw: string): boolean {
  const s = raw.trim();
  if (/^file:\/\//i.test(s)) return true;
  if (/^~\//.test(s)) return true;
  if (/^[a-zA-Z]:[\\/]/.test(s)) return true;
  if (s.startsWith('/') && !s.startsWith('//')) return true;
  return false;
}

/** 对 Markdown 图片目标路径分类（远程链接 / Data URL / 本地资源），自动处理 `<...>` 与 `%20` 编码 */
export function classifyDocAssetRef(rawSrc: string): ClassifiedDocAssetRef {
  const target = parseMarkdownImageTarget(rawSrc);
  if (/^https?:\/\//i.test(target)) {
    return { kind: 'remote', target, decodedTarget: target, isAbsolute: false };
  }
  if (/^(?:data:|blob:)/i.test(target)) {
    return { kind: 'data', target, decodedTarget: target, isAbsolute: false };
  }
  const decodedTarget = safeDecodeUriComponent(target);
  return {
    kind: 'local',
    target,
    decodedTarget,
    isAbsolute: isAbsoluteLocalAssetPath(decodedTarget),
  };
}

/** 按 Typora 规则计算外部文档的资源文件夹名称（`<文档去扩展名>.assets`） */
export function getExternalAssetsFolderName(docFileName: string): string {
  const base = normalizeRawPath(docFileName).split('/').pop() ?? docFileName;
  const stem = base.replace(/\.(?:md|markdown)$/i, '').trim() || 'document';
  return `${stem}.assets`;
}

/** 按 Typora 规则构造外部文档图片写入正文的标准相对路径（`文档名.assets/文件名.png`） */
export function computeExternalAssetRelPath(
  docRelPath: string,
  assetFileName: string,
): string {
  const parsed = parseVirtualDocPath(docRelPath);
  const folderName = getExternalAssetsFolderName(parsed.relPath || docRelPath);
  const cleanAsset = assetFileName.trim().replace(/\\/g, '/').split('/').pop() ?? assetFileName;
  return `${folderName}/${cleanAsset}`;
}

/** 按「文档所在根 + 所在目录 + 原始引用」生成有界图片缓存键，杜绝不同根/同目录名图片串图 */
export function buildExternalAssetCacheKey(
  rootId: string,
  docRelPath: string,
  rawSrc: string,
): string {
  const parsed = parseVirtualDocPath(docRelPath);
  const norm = parsed.relPath;
  const slashIdx = norm.lastIndexOf('/');
  const parentDir = slashIdx === -1 ? '' : norm.slice(0, slashIdx);
  return `ext:${rootId}:${parentDir}::${rawSrc}`;
}

/** 从本地文件名提取默认图片 alt 文本（去扩展名与前导点，对齐 Typora `generateAlt`） */
export function deriveImageAltFromFileName(fileName: string): string {
  const base = fileName.trim().replace(/\\/g, '/').split('/').pop() ?? '';
  return base.replace(/^\./, '').replace(/\.[^.]+$/, '');
}

const PASTED_LOCAL_IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|bmp|avif)$/i;

/**
 * 识别剪贴板中粘贴的单行本机位图图片绝对路径或 `file://` 路径（支持剥离成对引号与百分号解码），
 * 非本机图片路径或含多行文本时返回 `null`。
 */
export function extractPastedLocalImagePath(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed || /[\r\n]/.test(trimmed)) return null;

  let unwrapped = trimmed;
  if (
    unwrapped.length >= 2 &&
    ((unwrapped.startsWith('"') && unwrapped.endsWith('"')) ||
      (unwrapped.startsWith("'") && unwrapped.endsWith("'")))
  ) {
    unwrapped = unwrapped.slice(1, -1).trim();
  }
  if (!unwrapped || /^(?:https?:|data:|blob:)/i.test(unwrapped)) return null;

  let normalized = unwrapped;
  if (/^file:\/\//i.test(normalized)) {
    let rest = normalized.replace(/^file:\/\/(?:localhost)?/i, '');
    rest = safeDecodeUriComponent(rest);
    if (/^\/[a-zA-Z]:[\\/]/.test(rest)) {
      rest = rest.slice(1);
    }
    normalized = rest;
  }

  const isLocalAbs =
    /^~[\\/]/.test(normalized) ||
    /^[a-zA-Z]:[\\/]/.test(normalized) ||
    (normalized.startsWith('/') && !normalized.startsWith('//'));
  if (!isLocalAbs) return null;
  if (!PASTED_LOCAL_IMAGE_EXT_RE.test(normalized)) return null;
  return normalized;
}

/** 将「被新文件夹根吸收的旧单文件根」映射为 `旧虚拟路径 -> 新虚拟路径` 替换表 */
export function buildAbsorbedFileRootsPathMap(
  absorbed: AbsorbedFileRoot[] | undefined,
  newRootId: string | null | undefined,
): Map<string, string> {
  const map = new Map<string, string>();
  if (!absorbed || absorbed.length === 0 || !newRootId) return map;
  for (const item of absorbed) {
    const oldPath = toVirtualDocPath(item.oldRootId, item.fileName);
    const newPath = toVirtualDocPath(newRootId, item.newRelPath);
    if (oldPath && newPath && oldPath !== newPath) {
      map.set(oldPath, newPath);
    }
  }
  return map;
}
