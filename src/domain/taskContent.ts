import type { Attachment, Lang, Task } from './types';
import { markdownToPlainText } from './markdown';

const MAX_DERIVED_TITLE_LEN = 140;

function firstNonEmptyPlainLine(markdown: string): string {
  const plain = markdownToPlainText(markdown || '');
  for (const rawLine of plain.split(/\r?\n/)) {
    const clean = rawLine.replace(/\s+/g, ' ').trim();
    if (clean) {
      return clean.slice(0, MAX_DERIVED_TITLE_LEN);
    }
  }
  return '';
}

/**
 * Derives a compact single-line display title from unified Markdown task content,
 * falling back to the first attachment name when a task contains only media/files.
 */
export function deriveTaskTitle(
  content: string,
  attachments?: Attachment[],
  fallback = '',
): string {
  const fromText = firstNonEmptyPlainLine(content);
  if (fromText) return fromText;
  const attName = attachments?.[0]?.name?.trim();
  if (attName) return attName.slice(0, MAX_DERIVED_TITLE_LEN);
  return fallback;
}

/**
 * Returns the unified Markdown body to load into a single-box task editor.
 * Seamlessly preserves legacy tasks that stored separate `title` and `note`:
 * - If `note` already starts with `title` (unified format), returns `note` verbatim (preserves cursor/whitespace).
 * - If `note` is empty, returns `title`.
 * - If legacy `title` and `note` differ on the first line, joins them as `title + "\n\n" + note`.
 */
export function getTaskEditorContent(
  task: Pick<Task, 'title' | 'note'>,
): string {
  const rawNote = task.note ?? '';
  const cleanTitle = (task.title || '').trim();
  if (!rawNote.trim()) {
    return cleanTitle;
  }
  if (!cleanTitle) {
    return rawNote;
  }
  const firstNoteLine = firstNonEmptyPlainLine(rawNote);
  if (
    firstNoteLine === cleanTitle ||
    firstNoteLine.startsWith(cleanTitle) ||
    cleanTitle.startsWith(firstNoteLine)
  ) {
    return rawNote;
  }
  return `${cleanTitle}\n\n${rawNote}`;
}

/**
 * 根据统一编辑器正文构建持久化字段 `{ title, note }`。
 * 仅从正文首行提取显式文本标题，不再将附件文件名回写进持久化 `title`（展示兜底交由 `getTaskDisplayTitle` 负责），
 * 防止带附件待办清空正文后编辑器反复回填附件名。
 */
export function buildTaskFieldsFromContent(
  content: string,
  _attachments?: Attachment[],
  trimNote = false,
): { title: string; note: string } {
  const note = trimNote ? content.trim() : content;
  const title = firstNonEmptyPlainLine(content);
  return { title, note };
}

/**
 * Returns compact single-line display title for lists, Kanban cards, calendar pills, and reports.
 */
export function getTaskDisplayTitle(
  task: Pick<Task, 'title' | 'note' | 'attachments'>,
  lang: Lang = 'zh',
): string {
  const explicit = (task.title || '').trim();
  if (explicit) return explicit;
  const derived = deriveTaskTitle(task.note || '', task.attachments);
  if (derived) return derived;
  return lang === 'en' ? 'Untitled task' : '未命名待办';
}

const LEADING_SEP_RE = /^[\s·•‧・|｜/\\\-–—:：,，;；。.、]+/;
const SEGMENT_SEP_RE = /(?:\s*[·•‧・|｜]\s*|\s+[-–—]\s+|[:：]\s*)/;

function longestCommonPrefixLen(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a[i] === b[i]) i += 1;
  return i;
}

/**
 * 剔除副文本首行与主标题重复的前段（含完整重合、标题前缀 + 分隔符、截断前缀或高重合前缀），
 * 仅保留真正有价值的元信息或后续正文。
 */
function stripDuplicateTitleFromLine(line: string, cleanTitle: string): string {
  if (!cleanTitle || !line) return line;

  const lineLower = line.toLowerCase();
  const titleLower = cleanTitle.toLowerCase();

  // 1) 首行与标题完全一致，或首行只是标题的更短前缀 -> 整行视为重复
  if (lineLower === titleLower || titleLower.startsWith(lineLower)) {
    return '';
  }

  // 2) 首行以完整标题开头：紧跟分隔符/空白或标题长度 >= 6 时剥离标题与前导分隔符
  if (lineLower.startsWith(titleLower)) {
    const after = line.slice(cleanTitle.length);
    if (LEADING_SEP_RE.test(after) || cleanTitle.length >= 6) {
      return after.replace(LEADING_SEP_RE, '').trim();
    }
    return line;
  }

  // 3) 首行按常见分隔符（· / | / - / ：）分段：首段是标题前缀或与标题高度重合时，仅保留后续段
  const sepMatch = SEGMENT_SEP_RE.exec(line);
  if (sepMatch && sepMatch.index > 0) {
    const head = line.slice(0, sepMatch.index).trim();
    const headLower = head.toLowerCase();
    const tail = line.slice(sepMatch.index + sepMatch[0].length).replace(LEADING_SEP_RE, '').trim();
    const lcp = longestCommonPrefixLen(headLower, titleLower);
    const minLen = Math.min(headLower.length, titleLower.length);
    const headDuplicatesTitle =
      headLower.length >= 3 &&
      (titleLower.startsWith(headLower) ||
        headLower.startsWith(titleLower) ||
        (lcp >= 4 && minLen > 0 && lcp / minLen >= 0.65));
    if (headDuplicatesTitle) {
      return tail;
    }
  }

  // 4) 无显式分隔符但首行前段与较长主标题高度重合（如「排查接口超时问题，记录日志」vs「排查接口超时问题并补监控」）
  const lcp = longestCommonPrefixLen(lineLower, titleLower);
  if (lcp >= 6 && lcp / titleLower.length >= 0.65) {
    const after = line.slice(lcp);
    if (!after.trim() || LEADING_SEP_RE.test(after)) {
      return after.replace(LEADING_SEP_RE, '').trim();
    }
  }

  return line;
}

/**
 * Returns secondary preview text *excluding* the leading duplicate title prefix (full match,
 * `title · metadata`, truncated prefix, or high-overlap prefix), keeping only genuinely useful
 * metadata or body text. Returns `''` if nothing meaningful remains.
 */
export function getTaskSecondaryPreview(
  task: Pick<Task, 'title' | 'note'>,
): string {
  const rawNote = (task.note || '').trim();
  if (!rawNote) return '';
  const cleanTitle = (task.title || '').replace(/\s+/g, ' ').trim();
  const plainLines = markdownToPlainText(rawNote)
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (plainLines.length === 0) return '';

  const rest: string[] = [];
  let strippingHead = true;
  for (const line of plainLines) {
    if (strippingHead) {
      const cleaned = stripDuplicateTitleFromLine(line, cleanTitle);
      if (!cleaned) continue;
      rest.push(cleaned);
      strippingHead = false;
    } else {
      rest.push(line);
    }
  }
  return rest.join(' · ').replace(LEADING_SEP_RE, '').trim();
}
