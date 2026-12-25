import type { Note } from './types';
import {
  isExternalVirtualPath,
  parseVirtualDocPath,
  toVirtualDocPath,
} from './docRoots';
import {
  extractFrontmatter,
  extractMarkdownImageTargets,
  isCodeFenceClose,
  markdownToPlainText,
  matchCodeFenceStart,
  matchHtmlBlockHeading,
  parseMarkdownImageTarget,
  type CodeFenceState,
} from './markdown';

export interface DocEntry {
  relPath: string;
  name: string;
  isDir: boolean;
  updatedAt: number;
  size: number;
  /** 外部文档同目录是否存在同名 `<文档名>.assets/` 资源目录（工作区缺省） */
  hasAssets?: boolean;
}

export interface ExternalDocAssetRef {
  rawPath: string;
  kind: 'absolute' | 'relative';
  isImage: boolean;
}

export interface DocFileContent {
  relPath: string;
  content: string;
  updatedAt: number;
}

export interface DocSearchHit {
  relPath: string;
  name: string;
  snippet: string;
  updatedAt: number;
  /** 后端相关性评分（用于多根结果混排保持相关性顺序） */
  score?: number;
}

export interface DocTreeNode {
  entry: DocEntry;
  children: DocTreeNode[];
}

export interface DocTocItem {
  id: string;
  level: 1 | 2 | 3 | 4 | 5 | 6;
  text: string;
  /** 标题在原始 Markdown 文档中的 0-based 行号，用于源码/分屏视图精准滚动定位 */
  lineIndex: number;
}

export interface DocStats {
  words: number;
  chars: number;
  readMinutes: number;
}

export interface DetailedDocStats extends DocStats {
  cjkChars: number;
  latinWords: number;
  charsWithSpaces: number;
  lines: number;
  paragraphs: number;
}

export interface ResolvedDocLink {
  targetDocRelPath: string | null;
  anchor: string | null;
}

export type DocSortBy = 'manual' | 'name' | 'updated';
export type DocOrderMap = Record<string, string[]>;
export type DocTemplateKind =
  | 'blank'
  | 'daily'
  | 'meeting'
  | 'tech'
  | 'troubleshoot'
  | 'reading';

export const DEFAULT_DOCS_SIDEBAR_WIDTH = 252;
export const MIN_DOCS_SIDEBAR_WIDTH = 200;
export const MAX_DOCS_SIDEBAR_WIDTH = 480;
const MIN_DOCS_EDITOR_RESERVE = 420;

export function clampDocsSidebarWidth(
  rawWidth: number | undefined | null,
  viewportWidth?: number,
): number {
  const base =
    typeof rawWidth === 'number' && Number.isFinite(rawWidth)
      ? Math.round(rawWidth)
      : DEFAULT_DOCS_SIDEBAR_WIDTH;
  const dynamicMax =
    typeof viewportWidth === 'number' && Number.isFinite(viewportWidth) && viewportWidth > 0
      ? Math.max(MIN_DOCS_SIDEBAR_WIDTH, Math.min(MAX_DOCS_SIDEBAR_WIDTH, Math.floor(viewportWidth - MIN_DOCS_EDITOR_RESERVE)))
      : MAX_DOCS_SIDEBAR_WIDTH;
  return Math.max(MIN_DOCS_SIDEBAR_WIDTH, Math.min(dynamicMax, base));
}

/**
 * Only flush/write back to disk when the user actually edited the document and the content
 * differs from what is already stored on disk. Prevents untouched reads from rewriting files
 * when TipTap round-trip serialization normalizes trailing newlines or Markdown syntax.
 */
export function shouldFlushDocEditor(
  hasUserEdit: boolean,
  nextContent: string,
  diskContent: string,
): boolean {
  if (!hasUserEdit) return false;
  return nextContent !== diskContent;
}

export function normalizeDocRelPath(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/{2,}/g, '/');
}

export function getParentRelPath(relPath: string): string {
  const norm = normalizeDocRelPath(relPath);
  const idx = norm.lastIndexOf('/');
  return idx === -1 ? '' : norm.slice(0, idx);
}

export function getBaseName(relPath: string): string {
  const norm = normalizeDocRelPath(relPath);
  const idx = norm.lastIndexOf('/');
  return idx === -1 ? norm : norm.slice(idx + 1);
}

/** 判断知识库相对路径是否为 PDF 文档 */
export function isPdfDocPath(relPath: string | null | undefined): boolean {
  return Boolean(relPath && /\.pdf$/i.test(relPath));
}

/** 判断知识库相对路径是否为 HTML 文档（仅预览，不支持编辑） */
export function isHtmlDocPath(relPath: string | null | undefined): boolean {
  return Boolean(relPath && /\.html?$/i.test(relPath));
}

/** 判断知识库相对路径是否为 Markdown 文档（唯一支持编辑的类型） */
export function isMarkdownDocFile(relPath: string | null | undefined): boolean {
  return Boolean(relPath && /\.(?:md|markdown)$/i.test(relPath));
}

/** 判断知识库相对路径是否属于受管文档（Markdown / PDF / HTML） */
export function isManageableDocFile(relPath: string | null | undefined): boolean {
  if (!relPath) return false;
  return isMarkdownDocFile(relPath) || isPdfDocPath(relPath) || isHtmlDocPath(relPath);
}

/** 剥离 Markdown 文件扩展名（`.md` / `.markdown`） */
export function stripMdExtension(name: string): string {
  return name.replace(/\.(?:md|markdown)$/i, '');
}

/** 剥离知识库支持的文件扩展名（`.md` / `.markdown` / `.pdf` / `.html` / `.htm`）用于标题与目录树展示 */
export function stripDocExtension(name: string): string {
  return name.replace(/\.(?:md|markdown|pdf|html?)$/i, '');
}

export function sanitizeEntryName(raw: string): string {
  return raw
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/g, '')
    .trim();
}

export function ensureMdFileName(raw: string): string {
  const clean = sanitizeEntryName(stripMdExtension(raw));
  return `${clean || '未命名文档'}.md`;
}

/** 根据原文档类型规范化重命名后的文件名（保留原受管后缀 `.md` / `.pdf` / `.html` / `.htm`） */
export function ensureDocFileName(raw: string, isPdf: boolean): string {
  if (!isPdf) return ensureMdFileName(raw);
  const clean = sanitizeEntryName(stripDocExtension(raw));
  return `${clean || '未命名文档'}.pdf`;
}

/** 规范化重命名后的文件名：按原文件名保留受管扩展名（pdf/html/htm/md/markdown） */
export function ensureRenamedDocFileName(raw: string, originalFileName: string): string {
  const originalLower = originalFileName.toLowerCase();
  let ext = '.md';
  if (originalLower.endsWith('.pdf')) ext = '.pdf';
  else if (originalLower.endsWith('.html')) ext = '.html';
  else if (originalLower.endsWith('.htm')) ext = '.htm';
  else if (originalLower.endsWith('.markdown')) ext = '.markdown';
  const clean = sanitizeEntryName(stripDocExtension(raw));
  return `${clean || '未命名文档'}${ext}`;
}

/** 规范化外部挂载根中的文档文件名（支持 `.md` / `.markdown`、`.pdf` 与 `.html/.htm`，无后缀时沿用原扩展名或默认 `.md`） */
export function ensureExternalDocFileName(
  raw: string,
  originalFileName?: string,
): string {
  const trimmed = raw.trim();
  if (originalFileName && /\.pdf$/i.test(originalFileName)) {
    const clean = sanitizeEntryName(stripDocExtension(trimmed));
    return `${clean || '未命名文档'}.pdf`;
  }
  if (originalFileName && /\.html?$/i.test(originalFileName)) {
    const ext = /\.html$/i.test(originalFileName) ? '.html' : '.htm';
    const clean = sanitizeEntryName(stripDocExtension(trimmed));
    return `${clean || '未命名文档'}${ext}`;
  }
  const explicitExtMatch = trimmed.match(/\.(md|markdown)$/i);
  const originalExtMatch = originalFileName?.match(/\.(md|markdown)$/i);
  let ext = '.md';
  if (explicitExtMatch) {
    ext = `.${explicitExtMatch[1].toLowerCase()}`;
  } else if (originalExtMatch) {
    ext = `.${originalExtMatch[1].toLowerCase()}`;
  }
  const clean = sanitizeEntryName(stripMdExtension(trimmed));
  return `${clean || '未命名文档'}${ext}`;
}

export function joinDocRelPath(parentDir: string, name: string): string {
  const p = normalizeDocRelPath(parentDir);
  const n = normalizeDocRelPath(name);
  if (!p) return n;
  if (!n) return p;
  return `${p}/${n}`;
}

/** 文档或文件夹重命名/移动后同步映射收藏列表 `pinnedDocs`，保持去重与原顺序 */
export function remapPinnedDocsOnRename(
  pinnedDocs: string[],
  oldRelPath: string,
  newRelPath: string,
  isDir: boolean,
): string[] {
  const oldNorm = normalizeDocRelPath(oldRelPath);
  const newNorm = normalizeDocRelPath(newRelPath);
  if (!oldNorm || !newNorm || oldNorm === newNorm || pinnedDocs.length === 0) {
    return pinnedDocs;
  }
  const prefix = `${oldNorm}/`;
  const next: string[] = [];
  const seen = new Set<string>();
  for (const item of pinnedDocs) {
    const norm = normalizeDocRelPath(item);
    let mapped = norm;
    if (norm === oldNorm) {
      mapped = newNorm;
    } else if (isDir && norm.startsWith(prefix)) {
      mapped = `${newNorm}/${norm.slice(prefix.length)}`;
    }
    if (mapped && !seen.has(mapped)) {
      seen.add(mapped);
      next.push(mapped);
    }
  }
  return next;
}

/** 文档或文件夹删除后同步清理收藏列表 `pinnedDocs` 中的失效路径 */
export function prunePinnedDocsOnDelete(
  pinnedDocs: string[],
  relPath: string,
  isDir: boolean,
): string[] {
  const targetNorm = normalizeDocRelPath(relPath);
  if (!targetNorm || pinnedDocs.length === 0) {
    return pinnedDocs;
  }
  const prefix = `${targetNorm}/`;
  return pinnedDocs.filter((item) => {
    const norm = normalizeDocRelPath(item);
    if (norm === targetNorm) return false;
    if (isDir && norm.startsWith(prefix)) return false;
    return true;
  });
}

function compareNamesNatural(a: string, b: string): number {
  return a.localeCompare(b, undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

export function buildDocTree(
  entries: DocEntry[],
  sortBy: DocSortBy = 'manual',
  docOrder?: DocOrderMap,
): DocTreeNode[] {
  const nodeMap = new Map<string, DocTreeNode>();
  const roots: DocTreeNode[] = [];

  for (const entry of entries) {
    nodeMap.set(entry.relPath, { entry, children: [] });
  }

  for (const entry of entries) {
    const node = nodeMap.get(entry.relPath)!;
    const parentPath = getParentRelPath(entry.relPath);
    if (parentPath && nodeMap.has(parentPath)) {
      nodeMap.get(parentPath)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const sortList = (list: DocTreeNode[], parentPath: string) => {
    const savedNames = sortBy === 'manual' && docOrder ? docOrder[parentPath] : undefined;
    const rankMap = new Map<string, number>();
    if (Array.isArray(savedNames)) {
      savedNames.forEach((name, idx) => {
        if (!rankMap.has(name)) rankMap.set(name, idx);
      });
    }

    list.sort((a, b) => {
      if (a.entry.isDir !== b.entry.isDir) return a.entry.isDir ? -1 : 1;
      if (sortBy === 'manual' && rankMap.size > 0) {
        const ra = rankMap.get(a.entry.name);
        const rb = rankMap.get(b.entry.name);
        if (ra !== undefined && rb !== undefined && ra !== rb) return ra - rb;
        if (ra !== undefined && rb === undefined) return -1;
        if (ra === undefined && rb !== undefined) return 1;
      }
      if (sortBy === 'updated' && !a.entry.isDir) {
        if (b.entry.updatedAt !== a.entry.updatedAt) {
          return b.entry.updatedAt - a.entry.updatedAt;
        }
      }
      return compareNamesNatural(a.entry.name, b.entry.name);
    });

    for (const n of list) {
      if (n.children.length > 0) {
        sortList(n.children, n.entry.relPath);
      }
    }
  };
  sortList(roots, '');

  return roots;
}

function getOrderedSameKindNames(
  entries: DocEntry[],
  docOrder: DocOrderMap,
  parentDir: string,
  isDir: boolean,
): string[] {
  const normParent = normalizeDocRelPath(parentDir);
  const siblings = entries.filter(
    (e) => e.isDir === isDir && getParentRelPath(e.relPath) === normParent,
  );
  const saved = docOrder[normParent] ?? [];
  const rankMap = new Map<string, number>();
  saved.forEach((name, idx) => {
    if (!rankMap.has(name)) rankMap.set(name, idx);
  });
  siblings.sort((a, b) => {
    const ra = rankMap.get(a.name);
    const rb = rankMap.get(b.name);
    if (ra !== undefined && rb !== undefined && ra !== rb) return ra - rb;
    if (ra !== undefined && rb === undefined) return -1;
    if (ra === undefined && rb !== undefined) return 1;
    return compareNamesNatural(a.name, b.name);
  });
  return siblings.map((s) => s.name);
}

/**
 * Reorders `movedRelPath` before or after `targetRelPath` within `parentDir`, preserving
 * the custom order of the opposite entry kind (folders vs files) inside `docOrder[parentDir]`.
 */
export function reorderDocSiblings(
  entries: DocEntry[],
  docOrder: DocOrderMap,
  parentDir: string,
  movedRelPath: string,
  targetRelPath: string,
  position: 'before' | 'after',
): DocOrderMap {
  const normParent = normalizeDocRelPath(parentDir);
  const movedEntry = entries.find((e) => e.relPath === movedRelPath);
  const targetEntry = entries.find((e) => e.relPath === targetRelPath);
  if (!movedEntry || !targetEntry) return docOrder;
  if (movedEntry.isDir !== targetEntry.isDir) return docOrder;
  if (movedEntry.relPath === targetEntry.relPath) return docOrder;

  const sameKind = getOrderedSameKindNames(entries, docOrder, normParent, movedEntry.isDir);
  const otherKind = getOrderedSameKindNames(entries, docOrder, normParent, !movedEntry.isDir);

  const withoutMoved = sameKind.filter((n) => n !== movedEntry.name);
  const targetIdx = withoutMoved.indexOf(targetEntry.name);
  if (targetIdx === -1) return docOrder;
  const insertAt = position === 'before' ? targetIdx : targetIdx + 1;
  withoutMoved.splice(insertAt, 0, movedEntry.name);

  const combined = movedEntry.isDir
    ? [...withoutMoved, ...otherKind]
    : [...otherKind, ...withoutMoved];

  return {
    ...docOrder,
    [normParent]: combined,
  };
}

/**
 * Keeps custom `docOrder` in sync whenever a doc or folder is renamed or moved across folders.
 */
export function remapDocOrderOnRename(
  docOrder: DocOrderMap,
  oldRelPath: string,
  newRelPath: string,
  isDir: boolean,
  insertHint?: { targetName: string; position: 'before' | 'after' },
): DocOrderMap {
  const oldNorm = normalizeDocRelPath(oldRelPath);
  const newNorm = normalizeDocRelPath(newRelPath);
  if (!oldNorm || !newNorm || oldNorm === newNorm) return docOrder;

  const oldParent = getParentRelPath(oldNorm);
  const newParent = getParentRelPath(newNorm);
  const oldName = getBaseName(oldNorm);
  const newName = getBaseName(newNorm);

  const next: DocOrderMap = {};
  const oldPrefix = `${oldNorm}/`;

  for (const [dirKey, names] of Object.entries(docOrder)) {
    const normKey = normalizeDocRelPath(dirKey);
    let mappedKey = normKey;
    if (isDir) {
      if (normKey === oldNorm) {
        mappedKey = newNorm;
      } else if (normKey.startsWith(oldPrefix)) {
        mappedKey = `${newNorm}/${normKey.slice(oldPrefix.length)}`;
      }
    }
    next[mappedKey] = [...names];
  }

  if (oldParent === newParent) {
    if (next[oldParent]) {
      next[oldParent] = next[oldParent].map((n) => (n === oldName ? newName : n));
    }
  } else {
    if (next[oldParent]) {
      const filtered = next[oldParent].filter((n) => n !== oldName);
      if (filtered.length > 0) {
        next[oldParent] = filtered;
      } else {
        delete next[oldParent];
      }
    }

    if (insertHint || next[newParent]) {
      const baseList = (next[newParent] ?? []).filter((n) => n !== newName);
      if (insertHint) {
        const idx = baseList.indexOf(insertHint.targetName);
        if (idx !== -1) {
          const at = insertHint.position === 'before' ? idx : idx + 1;
          baseList.splice(at, 0, newName);
        } else {
          baseList.push(newName);
        }
      } else {
        baseList.push(newName);
      }
      next[newParent] = baseList;
    }
  }

  return next;
}

/**
 * Removes deleted files/folders (and any nested folder keys) from `docOrder`.
 */
export function pruneDocOrderOnDelete(
  docOrder: DocOrderMap,
  deletedRelPath: string,
  isDir: boolean,
): DocOrderMap {
  const norm = normalizeDocRelPath(deletedRelPath);
  if (!norm) return docOrder;
  const parent = getParentRelPath(norm);
  const name = getBaseName(norm);
  const prefix = `${norm}/`;

  const next: DocOrderMap = {};
  for (const [dirKey, names] of Object.entries(docOrder)) {
    const normKey = normalizeDocRelPath(dirKey);
    if (isDir && (normKey === norm || normKey.startsWith(prefix))) {
      continue;
    }
    if (normKey === parent) {
      const filtered = names.filter((n) => n !== name);
      if (filtered.length > 0) next[normKey] = filtered;
    } else {
      next[normKey] = [...names];
    }
  }
  return next;
}

export function extractToc(markdown: string): DocTocItem[] {
  const normalized = (markdown || '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const fm = extractFrontmatter(normalized);
  const startLine = fm ? fm.lineCount : 0;
  const toc: DocTocItem[] = [];
  let fence: CodeFenceState | null = null;
  let headingIdx = 0;

  for (let lineIndex = startLine; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    if (fence) {
      if (isCodeFenceClose(line, fence)) fence = null;
      continue;
    }
    const start = matchCodeFenceStart(line);
    if (start) {
      fence = start;
      continue;
    }
    const htmlHeading = matchHtmlBlockHeading(lines, lineIndex);
    if (htmlHeading) {
      if (htmlHeading.plainText) {
        toc.push({
          id: `doc-heading-${headingIdx}`,
          level: htmlHeading.level,
          text: htmlHeading.plainText,
          lineIndex,
        });
        headingIdx += 1;
      }
      lineIndex = htmlHeading.endIdx;
      continue;
    }
    const m = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (m) {
      const level = m[1].length as 1 | 2 | 3 | 4 | 5 | 6;
      const text = m[2]
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .trim();
      if (text) {
        toc.push({
          id: `doc-heading-${headingIdx}`,
          level,
          text,
          lineIndex,
        });
        headingIdx += 1;
      }
    }
  }

  return toc;
}

export function countDocStats(markdown: string): DocStats {
  const normalized = (markdown || '').replace(/\r\n?/g, '\n');
  const fm = extractFrontmatter(normalized);
  const body = fm ? fm.body : normalized;
  const plain = body
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```[^\n]*/g, ''))
    .replace(/!\[([^\]]*)\]\([^)]+\)(?:\{[^}\n]+\})?/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#>*`~_|=-]/g, ' ')
    .trim();

  if (!plain) return { words: 0, chars: 0, readMinutes: 0 };

  const cjkMatches = plain.match(/[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]/g) || [];
  // 仅统计真实拉丁字母与数字单词，彻底排除中文与英文标点符号被误计为英文词
  const latinWords =
    plain
      .replace(/[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]/g, ' ')
      .match(/[A-Za-z0-9]+(?:['’.-][A-Za-z0-9]+)*/g) || [];

  const words = cjkMatches.length + latinWords.length;
  const chars = plain.replace(/\s+/g, '').length;
  const readMinutes = Math.max(1, Math.ceil(words / 300));
  return { words, chars, readMinutes };
}

/** 统计文档或选区的精细字数指标（中文字符数、英文词数、含/不含空白字符数、行数与段落数） */
export function countDetailedDocStats(markdown: string): DetailedDocStats {
  const normalized = (markdown || '').replace(/\r\n?/g, '\n');
  const fm = extractFrontmatter(normalized);
  const body = fm ? fm.body : normalized;
  const lines = body ? body.split('\n').length : 0;
  const paragraphs = body
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean).length;

  const plain = body
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```[^\n]*/g, ''))
    .replace(/!\[([^\]]*)\]\([^)]+\)(?:\{[^}\n]+\})?/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#>*`~_|=-]/g, ' ')
    .trim();

  if (!plain) {
    return {
      words: 0,
      chars: 0,
      charsWithSpaces: body.length,
      cjkChars: 0,
      latinWords: 0,
      lines,
      paragraphs,
      readMinutes: 0,
    };
  }

  const cjkMatches = plain.match(/[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]/g) || [];
  // 仅统计真实拉丁字母与数字单词，避免中文标点符号虚增英文词数与总字数
  const latinList =
    plain
      .replace(/[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]/g, ' ')
      .match(/[A-Za-z0-9]+(?:['’.-][A-Za-z0-9]+)*/g) || [];

  const cjkChars = cjkMatches.length;
  const latinWords = latinList.length;
  const words = cjkChars + latinWords;
  const chars = plain.replace(/\s+/g, '').length;
  const readMinutes = Math.max(1, Math.ceil(words / 300));
  return {
    words,
    chars,
    charsWithSpaces: body.length,
    cjkChars,
    latinWords,
    lines,
    paragraphs,
    readMinutes,
  };
}

/** 将文档内的相对 `.md` 链接或 `#章节` 锚点解析为规范化的知识库目标路径与章节锚点 */
export function resolveDocRelativeLink(
  currentDocRelPath: string,
  rawHref: string,
): ResolvedDocLink | null {
  const s = (rawHref || '').trim();
  if (!s) return null;
  if (s.startsWith('#')) {
    const anchor = decodeAnchorSafely(s.slice(1));
    return { targetDocRelPath: null, anchor: anchor || null };
  }
  const hashIdx = s.indexOf('#');
  const rawPathPart = hashIdx >= 0 ? s.slice(0, hashIdx) : s;
  const rawAnchorPart = hashIdx >= 0 ? s.slice(hashIdx + 1) : '';
  const decodedPath = decodeAnchorSafely(rawPathPart).replace(/\\/g, '/');
  const parsedCurrent = parseVirtualDocPath(currentDocRelPath);
  // 工作区根沿用「.md / .pdf」口径（`.markdown` 仅外部挂载根支持）；HTML 预览新增后两种根都可引用
  const isExternal = parsedCurrent.rootId !== null;
  const validExtRe = isExternal ? /\.(?:md|markdown|pdf|html?)$/i : /\.(?:md|pdf|html?)$/i;
  if (!decodedPath || !validExtRe.test(decodedPath)) return null;

  const baseDir = getParentRelPath(parsedCurrent.relPath);
  const stack = baseDir ? baseDir.split('/').filter(Boolean) : [];
  for (const seg of decodedPath.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length === 0) return null;
      stack.pop();
    } else {
      stack.push(seg);
    }
  }
  if (stack.length === 0) return null;
  const resolvedInner = stack.join('/');
  return {
    targetDocRelPath: toVirtualDocPath(parsedCurrent.rootId, resolvedInner),
    anchor: rawAnchorPart ? decodeAnchorSafely(rawAnchorPart) : null,
  };
}

function decodeAnchorSafely(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** 规范化标题锚点文本，用于匹配 GitHub 风格连字符锚点或中文标题直链 */
function normalizeAnchorSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s]+/g, '-')
    .replace(/[^\p{L}\p{N}\-_]/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/** 根据锚点名在目录项列表中定位对应章节与序号（支持 `doc-heading-N`、原文本与 Slug 匹配） */
export function matchHeadingByAnchor(
  toc: DocTocItem[],
  anchor: string,
): { item: DocTocItem; index: number } | null {
  const clean = (anchor || '').replace(/^#/, '').trim();
  if (!clean) return null;
  const exactIdIdx = toc.findIndex((item) => item.id === clean);
  if (exactIdIdx >= 0) {
    return { item: toc[exactIdIdx], index: exactIdIdx };
  }
  const lowerClean = clean.toLowerCase();
  const exactTextIdx = toc.findIndex((item) => item.text.trim().toLowerCase() === lowerClean);
  if (exactTextIdx >= 0) {
    return { item: toc[exactTextIdx], index: exactTextIdx };
  }
  const slugTarget = normalizeAnchorSlug(clean);
  if (!slugTarget) return null;
  const slugIdx = toc.findIndex((item) => normalizeAnchorSlug(item.text) === slugTarget);
  if (slugIdx >= 0) {
    return { item: toc[slugIdx], index: slugIdx };
  }
  return null;
}

/**
 * Computes a portable relative Markdown image path from `<dataDir>/docs/<docRelPath>`
 * to `<dataDir>/<attachmentRelPath>` (e.g. `attachments/abc.png` -> `../attachments/abc.png`).
 */
export function computeAttachmentRelPath(docRelPath: string, attachmentRelPath: string): string {
  const normDoc = normalizeDocRelPath(docRelPath);
  const normAtt = normalizeDocRelPath(attachmentRelPath);
  const depth = normDoc ? normDoc.split('/').length : 1; // docs/ itself adds 1 level
  return `${'../'.repeat(depth)}${normAtt}`;
}

/**
 * Extracts a workspace-relative `attachments/...` path from a Markdown image src
 * (e.g. `../../attachments/img.png` -> `attachments/img.png`), or returns null for external URLs.
 */
export function extractWorkspaceAttachmentRelPath(src: string): string | null {
  const clean = parseMarkdownImageTarget(src).replace(/\\/g, '/');
  if (!clean || /^(https?:|data:|blob:)/i.test(clean)) return null;
  const stripped = clean.replace(/^(\.\.\/|\.\/)+/, '');
  if (stripped.startsWith('attachments/') && !stripped.includes('..')) {
    return stripped;
  }
  return null;
}

function isAbsoluteLocalRef(raw: string): boolean {
  const s = raw.trim();
  if (/^file:\/\//i.test(s)) return true;
  if (/^~\//.test(s)) return true;
  if (/^[a-zA-Z]:[\\/]/.test(s)) return true;
  if (s.startsWith('/') && !s.startsWith('//')) return true;
  return false;
}

/**
 * Finds local image/file asset references in a Markdown document that are NOT already
 * stored in Anchor's `<dataDir>/attachments/` directory (ignoring fenced code blocks & URLs).
 */
export function extractExternalMarkdownAssets(markdown: string): ExternalDocAssetRef[] {
  const lines = (markdown || '').replace(/\r\n?/g, '\n').split('\n');
  const seen = new Set<string>();
  const results: ExternalDocAssetRef[] = [];
  let fence: CodeFenceState | null = null;

  const inspect = (rawTarget: string, isImage: boolean) => {
    const cleaned = parseMarkdownImageTarget(rawTarget);
    if (!cleaned) return;
    if (/^(https?:|mailto:|data:|blob:|#)/i.test(cleaned)) return;
    if (extractWorkspaceAttachmentRelPath(cleaned)) return;
    // Skip links to other Markdown docs or non-file paths without an extension
    if (!isImage) {
      if (/\.(?:md|markdown)(#.*)?$/i.test(cleaned)) return;
      if (!/\.[a-zA-Z0-9]{1,8}$/.test(cleaned)) return;
    }
    if (seen.has(cleaned)) return;
    seen.add(cleaned);
    results.push({
      rawPath: cleaned,
      kind: isAbsoluteLocalRef(cleaned) ? 'absolute' : 'relative',
      isImage,
    });
  };

  for (const imgTarget of extractMarkdownImageTargets(markdown)) {
    inspect(imgTarget, true);
  }

  for (const line of lines) {
    if (fence) {
      if (isCodeFenceClose(line, fence)) fence = null;
      continue;
    }
    const start = matchCodeFenceStart(line);
    if (start) {
      fence = start;
      continue;
    }

    // Markdown images & links: ![alt](target) or [label](target)
    const re = /(!?)\[[^\]]*\]\(([^)\n]+)\)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      inspect(m[2], m[1] === '!');
    }
  }

  return results;
}

/** 按模板类型生成内置 Markdown 模板默认文件名与内容（支持 {{date}}/{{time}}/{{title}} 动态变量） */
export function buildDocTemplate(
  kind: DocTemplateKind,
  today: string,
  lang: 'zh' | 'en',
): { fileName: string; content: string } {
  const zh = lang !== 'en';
  if (kind === 'daily') {
    return {
      fileName: zh ? `${today} 日常记录.md` : `${today} Daily Note.md`,
      content: zh
        ? `# ${today} 日常记录\n\n> 日期：{{date}}（{{weekday}}） {{time}}\n\n## 今日重点\n- [ ] \n\n## 记录与思考\n\n`
        : `# ${today} Daily Note\n\n> Date: {{date}} ({{weekday}}) {{time}}\n\n## Focus\n- [ ] \n\n## Notes & Thoughts\n\n`,
    };
  }
  if (kind === 'meeting') {
    return {
      fileName: zh ? `${today} 会议纪要.md` : `${today} Meeting Notes.md`,
      content: zh
        ? `# 会议纪要（${today}）\n\n- **时间**：{{datetime}}（{{weekday}}）\n- **主题**：\n- **参与人**：\n\n## 核心结论\n1. \n\n## 行动项\n- [ ] \n`
        : `# Meeting Notes (${today})\n\n- **Time**: {{datetime}} ({{weekday}})\n- **Topic**: \n- **Attendees**: \n\n## Key Decisions\n1. \n\n## Action Items\n- [ ] \n`,
    };
  }
  if (kind === 'tech') {
    return {
      fileName: zh ? `${today} 技术方案设计.md` : `${today} Tech Design Spec.md`,
      content: zh
        ? `# {{title}}\n\n- **作者**：\n- **创建日期**：{{date}}\n- **状态**：草案\n\n## 1. 背景与目标\n\n## 2. 架构与核心流程\n\n## 3. 数据模型与接口变更\n\n## 4. 风险评估与回滚方案\n\n## 5. 实施里程碑\n- [ ] 方案评审\n- [ ] 研发与联调\n- [ ] 灰度与验证\n`
        : `# {{title}}\n\n- **Author**: \n- **Date**: {{date}}\n- **Status**: Draft\n\n## 1. Context & Goals\n\n## 2. Architecture & Flow\n\n## 3. Data Model & API Changes\n\n## 4. Risks & Rollback Plan\n\n## 5. Milestones\n- [ ] Design review\n- [ ] Implementation & testing\n- [ ] Rollout & verification\n`,
    };
  }
  if (kind === 'troubleshoot') {
    return {
      fileName: zh ? `${today} 故障排查复盘.md` : `${today} Incident Postmortem.md`,
      content: zh
        ? `# {{title}}\n\n- **发生时间**：{{datetime}}\n- **影响范围**：\n- **当前状态**：定位中 / 已恢复\n\n## 1. 现象与告警\n\n## 2. 排查时间线\n| 时间 | 操作与发现 | 负责人 |\n| --- | --- | --- |\n| {{time}} |  |  |\n\n## 3. 根因分析\n\n## 4. 止血与修复方案\n\n## 5. 长期改进项\n- [ ] \n`
        : `# {{title}}\n\n- **Occurred At**: {{datetime}}\n- **Impact**: \n- **Status**: Investigating / Resolved\n\n## 1. Symptoms & Alerts\n\n## 2. Investigation Timeline\n| Time | Action & Findings | Owner |\n| --- | --- | --- |\n| {{time}} |  |  |\n\n## 3. Root Cause\n\n## 4. Mitigation & Fix\n\n## 5. Follow-up Actions\n- [ ] \n`,
    };
  }
  if (kind === 'reading') {
    return {
      fileName: zh ? `${today} 读书笔记.md` : `${today} Reading Notes.md`,
      content: zh
        ? `# {{title}}\n\n- **来源 / 作者**：\n- **记录日期**：{{date}}\n- **关键词**：\n\n## 核心观点\n1. \n\n## 精彩摘录\n> \n\n## 思考与启发\n\n## 行动转化\n- [ ] \n`
        : `# {{title}}\n\n- **Source / Author**: \n- **Date**: {{date}}\n- **Tags**: \n\n## Key Takeaways\n1. \n\n## Highlights\n> \n\n## Reflections\n\n## Actionable Next Steps\n- [ ] \n`,
    };
  }
  return {
    fileName: zh ? '未命名文档.md' : 'Untitled.md',
    content: zh ? '# 未命名文档\n\n' : '# Untitled\n\n',
  };
}

const WEEKDAYS_ZH = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const WEEKDAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** 渲染文档模板中的动态占位符变量（{{date}}、{{time}}、{{datetime}}、{{weekday}}、{{title}}） */
export function renderDocTemplateVariables(
  raw: string,
  ctx: { title?: string; date?: Date; lang?: 'zh' | 'en' },
): string {
  const now = ctx.date ?? new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const dateStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const timeStr = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const datetimeStr = `${dateStr} ${timeStr}`;
  const weekday =
    ctx.lang === 'en' ? WEEKDAYS_EN[now.getDay()] : WEEKDAYS_ZH[now.getDay()];
  const title = (ctx.title ?? '').trim() || (ctx.lang === 'en' ? 'Untitled' : '未命名文档');

  const vars: Record<string, string> = {
    date: dateStr,
    time: timeStr,
    datetime: datetimeStr,
    weekday,
    title,
  };
  return raw.replace(/\{\{\s*(date|time|datetime|weekday|title)\s*\}\}/gi, (match, key: string) => {
    const lower = key.toLowerCase();
    return Object.prototype.hasOwnProperty.call(vars, lower) ? vars[lower] : match;
  });
}

/** 扫描知识库顶层 `_templates/` 目录下的全部自定义 Markdown 模板文件（忽略大小写，按名称排序） */
export function listCustomTemplateEntries(entries: DocEntry[]): DocEntry[] {
  return entries
    .filter((entry) => {
      if (entry.isDir) return false;
      const lower = entry.relPath.toLowerCase();
      return lower.startsWith('_templates/') && lower.endsWith('.md');
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' }));
}

export type ConsolidateNotesOrder = 'asc' | 'desc';
export type ConsolidateNotesStyle = 'dated_sections' | 'compact_divider';

export interface ConsolidateNotesOptions {
  title: string;
  targetDocRelPath: string;
  today: string;
  lang: 'zh' | 'en';
  order?: ConsolidateNotesOrder;
  style?: ConsolidateNotesStyle;
}

function formatLocalDateTime(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function escapeMdBracketText(raw: string): string {
  return (raw || '').replace(/[\[\]\r\n]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Derives a sensible default document title from 1 or more selected Notes.
 */
export function suggestConsolidatedDocTitle(
  notes: Note[],
  today: string,
  lang: 'zh' | 'en',
): string {
  const zh = lang !== 'en';
  if (notes.length === 1) {
    const first = notes[0];
    const firstLine = (first.text || '')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => markdownToPlainText(line).trim())
      .find(Boolean);
    if (firstLine) {
      const clipped = firstLine.length > 32 ? firstLine.slice(0, 32).trim() : firstLine;
      const clean = sanitizeEntryName(clipped);
      if (clean) return clean;
    }
    const attName = first.attachments[0]?.name
      ? sanitizeEntryName(first.attachments[0].name.replace(/\.[^.]+$/, ''))
      : '';
    if (attName) return attName;
    return zh ? `${today} 灵感记录` : `${today} Note`;
  }

  if (notes.length > 1) {
    const firstTags = notes[0].tags || [];
    const commonTags = firstTags.filter((tg) =>
      notes.every((n) => (n.tags || []).includes(tg)),
    );
    if (commonTags.length === 1) {
      const cleanTag = sanitizeEntryName(commonTags[0]);
      if (cleanTag) {
        return zh ? `${today} ${cleanTag} 灵感整理` : `${today} ${cleanTag} Notes`;
      }
    }
  }

  return zh ? `${today} 灵感整理` : `${today} Notes Consolidation`;
}

/**
 * Resolves a collision-free `.md` relative path inside `dirRelPath`, appending ` (2)`, ` (3)`, ...
 * when an existing entry matches case-insensitively (safe on macOS APFS & Windows NTFS).
 */
export function resolveUniqueDocRelPath(
  existingRelPaths: string[],
  dirRelPath: string,
  rawTitle: string,
): { relPath: string; renamedFromConflict: boolean } {
  const existingLower = new Set(
    existingRelPaths.map((p) => normalizeDocRelPath(p).toLowerCase()),
  );
  const base = sanitizeEntryName(stripMdExtension(rawTitle)) || '未命名文档';
  const dir = normalizeDocRelPath(dirRelPath);

  const firstCandidate = joinDocRelPath(dir, `${base}.md`);
  if (!existingLower.has(firstCandidate.toLowerCase())) {
    return { relPath: firstCandidate, renamedFromConflict: false };
  }

  let idx = 2;
  while (idx < 1000) {
    const candidate = joinDocRelPath(dir, `${base} (${idx}).md`);
    if (!existingLower.has(candidate.toLowerCase())) {
      return { relPath: candidate, renamedFromConflict: true };
    }
    idx += 1;
  }
  return {
    relPath: joinDocRelPath(dir, `${base} (${Date.now()}).md`),
    renamedFromConflict: true,
  };
}

/**
 * Merges 1 or more Notes into a clean standard Markdown document with deduplicated tags
 * and portable relative paths for workspace attachments.
 */
export function buildConsolidatedNotesMarkdown(
  notes: Note[],
  options: ConsolidateNotesOptions,
): string {
  const {
    title,
    targetDocRelPath,
    today,
    lang,
    order = 'asc',
    style = 'dated_sections',
  } = options;
  const zh = lang !== 'en';
  const cleanTitle = sanitizeEntryName(stripMdExtension(title)) || (zh ? '灵感整理' : 'Notes');

  const sorted = [...notes].sort((a, b) =>
    order === 'desc' ? b.createdAt - a.createdAt : a.createdAt - b.createdAt,
  );

  const uniqueTags: string[] = [];
  const seenTags = new Set<string>();
  for (const n of sorted) {
    for (const tg of n.tags || []) {
      const clean = tg.trim();
      if (clean && !seenTags.has(clean)) {
        seenTags.add(clean);
        uniqueTags.push(clean);
      }
    }
  }

  const metaParts: string[] = [];
  if (sorted.length === 1) {
    const dt = formatLocalDateTime(sorted[0].createdAt) || today;
    metaParts.push(zh ? `沉淀自灵感速记 · ${dt}` : `Consolidated from Quick Notes · ${dt}`);
  } else {
    metaParts.push(
      zh
        ? `沉淀自 ${sorted.length} 条灵感 · ${today}`
        : `Consolidated from ${sorted.length} notes · ${today}`,
    );
  }
  if (uniqueTags.length > 0) {
    const tagStr = uniqueTags.map((tg) => `#${tg}`).join(' ');
    metaParts.push(zh ? `标签：${tagStr}` : `Tags: ${tagStr}`);
  }

  const sections = sorted.map((note) => {
    const chunks: string[] = [];
    if (sorted.length > 1 && style === 'dated_sections') {
      const dt = formatLocalDateTime(note.createdAt);
      if (dt) chunks.push(`## ${dt}`);
    }

    const body = (note.text || '').replace(/\r\n?/g, '\n').trim();
    if (body) chunks.push(body);

    const imageLines: string[] = [];
    const extraLinkLines: string[] = [];

    for (const att of note.attachments || []) {
      if (att.kind === 'image') {
        const target = att.relPath
          ? computeAttachmentRelPath(targetDocRelPath, att.relPath)
          : att.dataUrl || '';
        if (!target) continue;
        if (body.includes(target) || (att.relPath && body.includes(att.relPath))) continue;
        const alt = escapeMdBracketText(att.name || 'image');
        imageLines.push(`![${alt}](${target})`);
      } else if (att.kind === 'link' && att.url) {
        if (body.includes(att.url)) continue;
        const label = escapeMdBracketText(att.name || att.url);
        extraLinkLines.push(`- 🔗 [${label}](${att.url})`);
      } else if (att.kind === 'file' && att.relPath) {
        const target = computeAttachmentRelPath(targetDocRelPath, att.relPath);
        if (body.includes(target) || body.includes(att.relPath)) continue;
        const label = escapeMdBracketText(att.name || 'file');
        extraLinkLines.push(`- 📎 [${label}](${target})`);
      }
    }

    if (imageLines.length > 0) chunks.push(imageLines.join('\n\n'));
    if (extraLinkLines.length > 0) chunks.push(extraLinkLines.join('\n'));

    return chunks.join('\n\n');
  });

  const nonEmptySections = sections.filter(Boolean);
  const header = `# ${cleanTitle}\n\n> ${metaParts.join(' · ')}`;
  if (nonEmptySections.length === 0) {
    return `${header}\n`;
  }
  return `${header}\n\n${nonEmptySections.join('\n\n---\n\n')}\n`;
}

/** 对相对链接中的空格与括号进行最小安全编码，保留中文直观可读且兼容 Markdown 链接解析 */
function encodeMarkdownLinkSegment(raw: string): string {
  return raw
    .replace(/%/g, '%25')
    .replace(/ /g, '%20')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29')
    .replace(/#/g, '%23');
}

/** 计算从当前文档路径指向目标文档路径的标准相对路径（跨根拒绝并返回空串，同根剥离虚拟前缀） */
export function computeRelativeDocPath(
  fromDocRelPath: string,
  targetDocRelPath: string,
): string {
  const fromParsed = parseVirtualDocPath(fromDocRelPath);
  const targetParsed = parseVirtualDocPath(targetDocRelPath);
  if (fromParsed.rootId !== targetParsed.rootId) {
    return '';
  }
  const fromDir = getParentRelPath(fromParsed.relPath);
  const targetNorm = normalizeDocRelPath(targetParsed.relPath);
  if (!targetNorm) return '';

  const fromParts = fromDir ? fromDir.split('/').filter(Boolean) : [];
  const targetParts = targetNorm.split('/').filter(Boolean);
  let common = 0;
  while (
    common < fromParts.length &&
    common < targetParts.length - 1 &&
    fromParts[common] === targetParts[common]
  ) {
    common += 1;
  }

  const upCount = fromParts.length - common;
  const downParts = targetParts.slice(common).map(encodeMarkdownLinkSegment);
  if (upCount === 0) {
    return `./${downParts.join('/')}`;
  }
  return `${'../'.repeat(upCount)}${downParts.join('/')}`;
}

/** 构造跨文档或带章节锚点的标准 Markdown 引用链接（可直接粘贴并在应用内直达；跨根返回空串） */
export function buildDocMarkdownLink(
  fromDocRelPath: string,
  targetDocRelPath: string,
  anchorText?: string,
): string {
  const relPath = computeRelativeDocPath(fromDocRelPath, targetDocRelPath);
  if (!relPath) return '';
  const docTitle = escapeMdBracketText(stripDocExtension(getBaseName(targetDocRelPath))) || '文档';
  const cleanAnchor = anchorText ? escapeMdBracketText(anchorText) : '';
  if (!cleanAnchor) {
    return `[${docTitle}](${relPath})`;
  }
  const encodedAnchor = encodeMarkdownLinkSegment(cleanAnchor);
  return `[${docTitle} § ${cleanAnchor}](${relPath}#${encodedAnchor})`;
}

/** 构造仅限当前文档内部跳转的 `#章节锚点` 标准 Markdown 链接 */
export function buildHeadingAnchorLink(anchorText: string): string {
  const cleanAnchor = escapeMdBracketText(anchorText);
  if (!cleanAnchor) return '';
  const encodedAnchor = encodeMarkdownLinkSegment(cleanAnchor);
  return `[${cleanAnchor}](#${encodedAnchor})`;
}

/** 统计每个文件夹递归包含的 Markdown 文档总数（不含子文件夹本身） */
export function countFolderDocsMap(entries: DocEntry[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    if (entry.isDir) {
      if (!counts.has(entry.relPath)) {
        counts.set(entry.relPath, 0);
      }
      continue;
    }
    let parent = getParentRelPath(entry.relPath);
    while (parent) {
      counts.set(parent, (counts.get(parent) ?? 0) + 1);
      parent = getParentRelPath(parent);
    }
  }
  return counts;
}

/** 将当前展开状态的文档树按视觉渲染顺序扁平化，供目录树键盘方向键导航使用 */
export function flattenVisibleTreeNodes(
  nodes: DocTreeNode[],
  expandedDirs: Record<string, boolean>,
  forceExpandAll: boolean,
): DocTreeNode[] {
  const result: DocTreeNode[] = [];
  const walk = (list: DocTreeNode[]) => {
    for (const node of list) {
      result.push(node);
      const isExpanded = forceExpandAll || Boolean(expandedDirs[node.entry.relPath]);
      if (node.entry.isDir && isExpanded && node.children.length > 0) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return result;
}

/** 为「创建副本」在同级目录下生成大小写不敏感的无碰撞副本路径（外部 `.markdown` 保留原扩展名） */
export function resolveDuplicateDocRelPath(
  existingRelPaths: string[],
  sourceRelPath: string,
  lang: 'zh' | 'en',
): string {
  const existingLower = new Set(
    existingRelPaths.map((p) => normalizeDocRelPath(p).toLowerCase()),
  );
  const parentDir = getParentRelPath(sourceRelPath);
  const rawBaseName = getBaseName(sourceRelPath);
  const keepMarkdownExt =
    isExternalVirtualPath(sourceRelPath) && /\.markdown$/i.test(rawBaseName);
  const ext = keepMarkdownExt ? '.markdown' : '.md';
  const baseName = stripMdExtension(rawBaseName) || (lang === 'en' ? 'Untitled' : '未命名文档');
  const suffixWord = lang === 'en' ? 'Copy' : '副本';

  const firstCandidate = joinDocRelPath(parentDir, `${baseName} ${suffixWord}${ext}`);
  if (!existingLower.has(firstCandidate.toLowerCase())) {
    return firstCandidate;
  }

  let idx = 2;
  while (idx < 1000) {
    const candidate = joinDocRelPath(parentDir, `${baseName} ${suffixWord} ${idx}${ext}`);
    if (!existingLower.has(candidate.toLowerCase())) {
      return candidate;
    }
    idx += 1;
  }
  return joinDocRelPath(parentDir, `${baseName} ${suffixWord} ${Date.now()}${ext}`);
}
