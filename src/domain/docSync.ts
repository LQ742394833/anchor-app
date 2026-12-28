import { getParentRelPath, joinDocRelPath, normalizeDocRelPath, stripMdExtension } from './docs';
import { parseMarkdownImageTarget } from './markdown';

/**
 * 知识库文档同步相关的纯函数（无 IO，便于单测）：
 * - 冲突副本命名：`<stem>.conflict-YYYYMMDD-HHMMSS.md`（PRD 5.2）；
 * - 图片相对路径换算与 Markdown 图片片段构造（与 PC 端 `buildRelativeAttachmentMarkdown` 同口径）。
 */

/** 将时间戳格式化为 YYYYMMDD-HHMMSS（本地时间） */
export function formatConflictStamp(now: Date | number = new Date()): string {
  const d = typeof now === 'number' ? new Date(now) : now;
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${y}${mo}${da}-${hh}${mi}${ss}`;
}

/**
 * 构造冲突副本相对路径：与原文档同目录，文件名为 `<stem>.conflict-YYYYMMDD-HHMMSS.md`。
 * 若同名已存在，则追加 `-2`、`-3`… 保证不覆盖已有文件。
 */
export function buildConflictCopyRelPath(
  docRelPath: string,
  now: Date | number = new Date(),
  existingRelPaths: string[] = [],
): string {
  const norm = normalizeDocRelPath(docRelPath);
  const dir = getParentRelPath(norm);
  const base = stripMdExtension(norm.split('/').pop() || 'doc') || 'doc';
  const stamp = formatConflictStamp(now);
  const taken = new Set(existingRelPaths.map((p) => normalizeDocRelPath(p).toLowerCase()));
  let candidate = joinDocRelPath(dir, `${base}.conflict-${stamp}.md`);
  let seq = 2;
  while (taken.has(candidate.toLowerCase()) && seq < 1000) {
    candidate = joinDocRelPath(dir, `${base}.conflict-${stamp}-${seq}.md`);
    seq += 1;
  }
  return candidate;
}

/** 判断路径是否为 Markdown 文档（`.md` / `.markdown`） */
export function isMarkdownDocPath(relPath: string): boolean {
  return /\.(?:md|markdown)$/i.test(relPath);
}

/** 判断路径是否为 HTML 文档（`.html` / `.htm`，仅预览，不支持编辑） */
export function isHtmlDocPath(relPath: string): boolean {
  return /\.html?$/i.test(relPath);
}

/** 判断路径是否为 PDF 文档（仅预览，不支持编辑） */
export function isPdfDocPath(relPath: string): boolean {
  return /\.pdf$/i.test(relPath);
}

/** 判断路径是否为知识库受管文档（Markdown / PDF / HTML），与同步引擎目录索引同口径 */
export function isManageableDocPath(relPath: string): boolean {
  if (!relPath || relPath === 'meta.json') return false;
  return isMarkdownDocPath(relPath) || isPdfDocPath(relPath) || isHtmlDocPath(relPath);
}

/** 知识库空目录占位文件名（点开头，PC 端 `walk_docs_dir` 会忽略该文件但保留目录） */
export const DOC_DIR_PLACEHOLDER_NAME = '.keep';

/**
 * 空目录占位文件的远端内容。
 * Gitee contents API 拒绝空 content（返回 400 `{"messages":["content is empty"]}`），
 * 因此占位文件必须写入单个换行符，否则月/年复盘归档补建目录时必然失败。
 */
export const DOC_DIR_PLACEHOLDER_CONTENT = '\n';

/**
 * 计算推送到远端时应写入的文档正文。
 * Gitee 等平台不接受空内容，正文为空时改写为单个换行，避免清空文档后同步直接 400。
 */
export function remoteDocContent(content: string): string {
  return content === '' ? DOC_DIR_PLACEHOLDER_CONTENT : content;
}

/**
 * 构造文档内引用附件（`attachments/<file>`）的可移植相对路径。
 * 文档位于 `docs/<docRelPath>`，到工作区根的层级数是 docRelPath 的路径段数（至少 1 层）。
 */
export function buildAttachmentLinkFromDoc(docRelPath: string, attachmentRelPath: string): string {
  const cleanDoc = normalizeDocRelPath(docRelPath);
  const cleanAtt = normalizeDocRelPath(attachmentRelPath);
  const segments = cleanDoc ? cleanDoc.split('/').filter(Boolean) : [];
  const depth = Math.max(1, segments.length);
  return `${'../'.repeat(depth)}${cleanAtt}`;
}

/** 构造插入文档正文的 Markdown 图片片段（alt 做最小安全清理） */
export function buildAttachmentImageMarkdown(
  docRelPath: string,
  attachmentRelPath: string,
  altName = 'image',
): string {
  const href = buildAttachmentLinkFromDoc(docRelPath, attachmentRelPath);
  const safeAlt = (altName || 'image').replace(/[\[\]\r\n]/g, '').trim() || 'image';
  return `![${safeAlt}](${href})`;
}

/**
 * 把文档内的图片 src 解析为仓库相对路径（如 `../../attachments/a.png` → `attachments/a.png`）。
 * 仅处理仓库内相对路径；外部 URL、data: 与绝对路径返回 null。
 */
export function resolveDocAssetRelPath(docRelPath: string, rawSrc: string): string | null {
  const clean = parseMarkdownImageTarget(rawSrc).replace(/\\/g, '/');
  if (!clean || /^(https?:|data:|blob:|file:)/i.test(clean) || clean.startsWith('/')) return null;
  const normDoc = normalizeDocRelPath(docRelPath);
  const baseDir = getParentRelPath(normDoc);
  const stack = baseDir ? baseDir.split('/').filter(Boolean) : [];
  for (const seg of clean.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      // 超出 docs/ 根目录（如指向 attachments/）
      if (stack.length === 0) {
        // 继续累计 .. 后交由调用方按仓库根解析
        stack.push('..');
        continue;
      }
      if (stack[stack.length - 1] === '..') {
        stack.push('..');
      } else {
        stack.pop();
      }
    } else {
      stack.push(seg);
    }
  }
  const docsPrefix = 'docs/';
  const joined = stack.join('/');
  if (joined.startsWith(docsPrefix)) {
    return joined.slice(docsPrefix.length);
  }
  // 位于 docs/ 之外（例如 ../attachments/x.png 已经消掉了 docs 层级）
  const cleaned = joined.replace(/^(\.\.\/)+/, '');
  if (cleaned.startsWith('attachments/')) return cleaned;
  if (!cleaned.startsWith('..')) return cleaned;
  return null;
}

/** 计算附件在仓库中的相对路径（attachments/<id>.<ext>）与展示文件名 */
export function buildAttachmentFileName(ext: string, now: number = Date.now()): { id: string; relPath: string } {
  const cleanExt = (ext || 'bin').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
  const rand = Math.random().toString(36).slice(2, 8);
  const id = `att-${now.toString(16)}-${rand}`;
  return { id, relPath: `attachments/${id}.${cleanExt}` };
}
