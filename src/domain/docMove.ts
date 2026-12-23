import { getParentRelPath, normalizeDocRelPath } from '@/domain/docs';

/**
 * 知识库文档/目录移动时的正文相对路径重写（移植自 PC 端 `src-tauri/src/docs.rs`）：
 * - `rewriteMdLinksInContent`：全知识库扫描，自动修正指向被移动/重命名文档的相对 `.md`/`.pdf` 链接
 *   （严格跳过围栏代码块、行内代码与图片语法 `![...](...)`）；
 * - `rewriteAttachmentRelativeDepth`：跨目录层级移动时，修正文档内 `attachments/` 相对路径的 `../` 前缀深度；
 * - 其余辅助函数（百分号解码、链接段安全编码、目标/标题拆分、闭合括号查找、相对路径计算、路径映射）
 *   与 PC 端保持逐函数同口径，便于两端行为一致并各自单测。
 *
 * 本文件全部为无副作用纯函数，不访问网络与本地存储。
 */

/** 拆分 Markdown 链接括号内的目标路径与可选标题（例如 `./a.md "说明"` 或 `<./a b.md> 'title'`） */
export function splitMdLinkTargetAndTitle(rawInside: string): {
  target: string;
  title: string | null;
} {
  const trimmed = rawInside.trim();
  if (trimmed.startsWith('<')) {
    const gtIdx = trimmed.indexOf('>');
    if (gtIdx !== -1) {
      const target = trimmed.slice(1, gtIdx);
      const tail = trimmed.slice(gtIdx + 1).trim();
      if (!tail) return { target, title: null };
      return { target, title: tail };
    }
  }
  // 查找带空白分隔的引号标题部分（` "..."` 或 ` '...'`）
  for (let idx = 0; idx < trimmed.length; idx += 1) {
    const ch = trimmed[idx];
    if ((ch === ' ' || ch === '\t') && idx + 1 < trimmed.length) {
      const rest = trimmed.slice(idx).trim();
      const quoted =
        (rest.startsWith('"') && rest.endsWith('"')) ||
        (rest.startsWith("'") && rest.endsWith("'"));
      if (quoted && rest.length >= 2) {
        return { target: trimmed.slice(0, idx).trimEnd(), title: rest };
      }
    }
  }
  return { target: trimmed, title: null };
}

/** 对链接路径中的 UTF-8 百分号编码（如 `%20`、`%28`、`%29`）执行安全解码 */
export function percentDecodeUtf8(raw: string): string {
  const bytes = new TextEncoder().encode(raw);
  const out: number[] = [];
  let i = 0;
  while (i < bytes.length) {
    if (bytes[i] === 0x25 && i + 2 < bytes.length) {
      const hex = String.fromCharCode(bytes[i + 1], bytes[i + 2]);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        out.push(parseInt(hex, 16));
        i += 3;
        continue;
      }
    }
    out.push(bytes[i]);
    i += 1;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(out));
  } catch {
    return raw;
  }
}

/** 对重算后的路径段中空格、括号、井号与百分号进行最小安全编码（保持中文可读） */
export function encodeMdLinkSegment(seg: string): string {
  let out = '';
  for (const ch of seg) {
    switch (ch) {
      case '%':
        out += '%25';
        break;
      case ' ':
        out += '%20';
        break;
      case '(':
        out += '%28';
        break;
      case ')':
        out += '%29';
        break;
      case '#':
        out += '%23';
        break;
      default:
        out += ch;
    }
  }
  return out;
}

/**
 * 将单篇文档所在目录与相对链接合并解析为 `<docs>/` 内的规范相对路径。
 * 仅接受相对路径的 `.md` / `.pdf` / `.html` / `.htm` 目标；外链、纯锚点、越界 `..` 返回 null。
 */
export function resolveRelativeMdTarget(fromDocRel: string, rawPath: string): string | null {
  const decoded = percentDecodeUtf8(rawPath.trim()).replace(/\\/g, '/');
  const trimmed = decoded.trim();
  if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//') || trimmed.includes(':')) {
    return null;
  }
  const lower = trimmed.toLowerCase();
  if (
    !lower.endsWith('.md') &&
    !lower.endsWith('.markdown') &&
    !lower.endsWith('.pdf') &&
    !lower.endsWith('.html') &&
    !lower.endsWith('.htm')
  ) {
    return null;
  }
  const slashIdx = fromDocRel.lastIndexOf('/');
  const parentDir = slashIdx === -1 ? '' : fromDocRel.slice(0, slashIdx);
  const stack = parentDir ? parentDir.split('/').filter(Boolean) : [];
  for (const seg of trimmed.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length === 0) return null;
      stack.pop();
      continue;
    }
    stack.push(seg);
  }
  if (stack.length === 0) return null;
  return stack.join('/');
}

/** 根据源文档路径与目标文档路径计算便携相对路径（对空格与括号执行安全编码） */
export function computeRelativeMdPath(fromDocRel: string, toDocRel: string): string {
  const slashIdx = fromDocRel.lastIndexOf('/');
  const fromDir = slashIdx === -1 ? [] : fromDocRel.slice(0, slashIdx).split('/').filter(Boolean);
  const toParts = toDocRel.split('/').filter(Boolean);
  let common = 0;
  while (
    common < fromDir.length &&
    common + 1 < toParts.length &&
    fromDir[common].toLowerCase() === toParts[common].toLowerCase()
  ) {
    common += 1;
  }
  const upCount = fromDir.length - common;
  const relParts: string[] = [];
  if (upCount === 0) {
    relParts.push('.');
  } else {
    for (let i = 0; i < upCount; i += 1) relParts.push('..');
  }
  for (const seg of toParts.slice(common)) relParts.push(encodeMdLinkSegment(seg));
  return relParts.join('/');
}

/** 将旧文档或文件夹下的路径映射为新路径（兼容大小写不敏感文件系统；未命中返回 null） */
export function mapRenamedDocRel(
  candidate: string,
  oldNorm: string,
  newNorm: string,
  isDir: boolean,
): string | null {
  if (!isDir) {
    return candidate.toLowerCase() === oldNorm.toLowerCase() ? newNorm : null;
  }
  const prefix = `${oldNorm}/`;
  if (candidate.startsWith(prefix)) {
    return `${newNorm}/${candidate.slice(prefix.length)}`;
  }
  const oldSegs = oldNorm.split('/');
  const candSegs = candidate.split('/');
  if (candSegs.length > oldSegs.length) {
    const matched = oldSegs.every((a, i) => a.toLowerCase() === candSegs[i].toLowerCase());
    if (matched) {
      return `${newNorm}/${candSegs.slice(oldSegs.length).join('/')}`;
    }
  }
  return null;
}

/** 查找 Markdown 链接 `](...)` 真正匹配的闭合右括号位置（支持 `<含空格路径>`、成对括号与引号标题内括号） */
export function findMdLinkCloseParen(slice: string): number | null {
  let idx = 0;
  let parenDepth = 0;
  let inAngle = false;
  let quoteChar: string | null = null;

  while (idx < slice.length) {
    const b = slice[idx];
    if (b === '\\' && idx + 1 < slice.length) {
      idx += 2;
      continue;
    }
    if (quoteChar) {
      if (b === quoteChar) quoteChar = null;
      idx += 1;
      continue;
    }
    if (inAngle) {
      if (b === '>') inAngle = false;
      idx += 1;
      continue;
    }
    if (idx === 0 && b === '<') {
      inAngle = true;
      idx += 1;
      continue;
    }
    if ((b === '"' || b === "'") && idx > 0 && (slice[idx - 1] === ' ' || slice[idx - 1] === '\t')) {
      quoteChar = b;
      idx += 1;
      continue;
    }
    if (b === '(') {
      parenDepth += 1;
    } else if (b === ')') {
      if (parenDepth === 0) return idx;
      parenDepth -= 1;
    }
    idx += 1;
  }
  return null;
}

/** 统计字符串开头连续指定字符个数 */
function countLeadingChar(text: string, ch: string): number {
  let n = 0;
  while (n < text.length && text[n] === ch) n += 1;
  return n;
}

/**
 * 改写单篇文档中的相对 `.md`/`.pdf` 链接（严格跳过围栏代码块、行内代码与图片语法）。
 * 仅当目标确实被重命名/移动，或当前文档所在目录发生变更时才改写；未发生任何变更返回 null。
 */
export function rewriteMdLinksInContent(
  content: string,
  oldSelfRel: string,
  newSelfRel: string,
  oldNorm: string,
  newNorm: string,
  isDir: boolean,
): string | null {
  let changed = false;
  const outLines: string[] = [];
  let inFence: { ch: string; len: number } | null = null;

  const oldSelfParent = oldSelfRel.includes('/') ? oldSelfRel.slice(0, oldSelfRel.lastIndexOf('/')) : '';
  const newSelfParent = newSelfRel.includes('/') ? newSelfRel.slice(0, newSelfRel.lastIndexOf('/')) : '';
  const selfDirMoved = oldSelfParent !== newSelfParent;

  for (const line of content.split('\n')) {
    const trimmed = line.trimStart();
    if (inFence) {
      outLines.push(line);
      const markerLen = countLeadingChar(trimmed, inFence.ch);
      if (markerLen >= inFence.len && trimmed.slice(markerLen).trim() === '') {
        inFence = null;
      }
      continue;
    }
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      const fChar = trimmed[0];
      const fLen = countLeadingChar(trimmed, fChar);
      const infoRest = trimmed.slice(fLen);
      // 遵循 CommonMark：反引号围栏 info 字符串不能再包含反引号，避免单行 ```code``` 误开未闭合围栏
      if (fLen >= 3 && !(fChar === '`' && infoRest.includes('`'))) {
        inFence = { ch: fChar, len: fLen };
        outLines.push(line);
        continue;
      }
    }

    let cursor = 0;
    let rebuilt = '';
    while (cursor < line.length) {
      // 严格跳过行内代码（支持单反引号与多反引号定界）
      if (line[cursor] === '`') {
        let tickCount = 0;
        while (cursor + tickCount < line.length && line[cursor + tickCount] === '`') {
          tickCount += 1;
        }
        let search = cursor + tickCount;
        let foundEnd = -1;
        while (search < line.length) {
          if (line[search] === '`') {
            let closeTicks = 0;
            while (search + closeTicks < line.length && line[search + closeTicks] === '`') {
              closeTicks += 1;
            }
            if (closeTicks === tickCount) {
              foundEnd = search + closeTicks;
              break;
            }
            search += closeTicks;
            continue;
          }
          search += 1;
        }
        const nextPos = foundEnd === -1 ? cursor + tickCount : foundEnd;
        rebuilt += line.slice(cursor, nextPos);
        cursor = nextPos;
        continue;
      }
      if (line[cursor] === ']' && cursor + 1 < line.length && line[cursor + 1] === '(') {
        // 确认不是图片语法 `![...](...)`
        const prefix = line.slice(0, cursor);
        const openIdx = prefix.lastIndexOf('[');
        const isImg = openIdx > 0 && line[openIdx - 1] === '!';
        if (!isImg) {
          const closeRel = findMdLinkCloseParen(line.slice(cursor + 2));
          if (closeRel !== null) {
            const rawInside = line.slice(cursor + 2, cursor + 2 + closeRel);
            const trimmedInside = rawInside.trim();
            const { target: innerUnwrapped, title: optTitle } = splitMdLinkTargetAndTitle(trimmedInside);
            const hashIdx = innerUnwrapped.indexOf('#');
            const pathPart = hashIdx === -1 ? innerUnwrapped : innerUnwrapped.slice(0, hashIdx);
            const anchorPart = hashIdx === -1 ? null : innerUnwrapped.slice(hashIdx);
            const oldTarget = resolveRelativeMdTarget(oldSelfRel, pathPart);
            if (oldTarget) {
              const mapped = mapRenamedDocRel(oldTarget, oldNorm, newNorm, isDir);
              if (mapped !== null || selfDirMoved) {
                const newTarget = mapped ?? oldTarget;
                let nextHref = computeRelativeMdPath(newSelfRel, newTarget);
                if (anchorPart) nextHref += anchorPart;
                const formatted = optTitle ? `${nextHref} ${optTitle}` : nextHref;
                if (formatted !== trimmedInside) {
                  changed = true;
                  rebuilt += `](${formatted})`;
                  cursor += 2 + closeRel + 1;
                  continue;
                }
              }
            }
          }
        }
      }
      const cp = line.codePointAt(cursor);
      if (cp === undefined) break;
      const ch = String.fromCodePoint(cp);
      rebuilt += ch;
      cursor += ch.length;
    }
    outLines.push(rebuilt);
  }

  if (!changed) return null;
  return outLines.join('\n');
}

/**
 * 重算单篇 Markdown 文档中指向工作区 `attachments/` 的相对路径层级深度。
 * 文档相对路径每多一层目录，前缀多一个 `../`；没有需要修正的前缀时返回 null。
 */
export function rewriteAttachmentRelativeDepth(content: string, newRelPath: string): string | null {
  const depth = newRelPath.split('/').length - 1;
  const expectedPrefix = '../'.repeat(depth + 1);
  const needle = 'attachments/';
  let out = '';
  let rest = content;
  let changed = false;
  const boundaryChars = new Set(['(', '"', "'", '<', '=', ' ', '\t', '\n', '\r']);

  while (true) {
    const idx = rest.indexOf(needle);
    if (idx === -1) break;
    const before = rest.slice(0, idx);
    let prefixStart = before.length;
    while (prefixStart >= 3 && before.slice(prefixStart - 3, prefixStart) === '../') {
      prefixStart -= 3;
    }
    const prevCh = prefixStart > 0 ? before[prefixStart - 1] : '';
    const validBoundary =
      prefixStart < before.length && (prefixStart === 0 || boundaryChars.has(prevCh));
    if (validBoundary) {
      const oldPrefix = before.slice(prefixStart);
      out += before.slice(0, prefixStart) + expectedPrefix + needle;
      if (oldPrefix !== expectedPrefix) changed = true;
    } else {
      out += rest.slice(0, idx + needle.length);
    }
    rest = rest.slice(idx + needle.length);
  }
  if (!changed) return null;
  out += rest;
  return out;
}

/** 规范化后判断路径是否等于或位于某个目录前缀下（`dir` 为空串表示知识库根） */
export function isRelPathUnder(relPath: string, dirRelPath: string): boolean {
  const norm = normalizeDocRelPath(relPath);
  const dir = normalizeDocRelPath(dirRelPath);
  if (!dir) return true;
  return norm === dir || norm.startsWith(`${dir}/`);
}

/**
 * 移动/重命名文档或目录时，判断一篇「未被移动的其它文档」是否位于移动相关的邻近目录：
 * 只有同目录、祖先链目录、移动子树内的文档才可能用相对路径引用被移动路径，
 * 其余文档的引用情况交给本地 `linkIndex` 精确命中和 `pendingLinkCheck` 兜底。
 *
 * 收紧后一次普通移动通常只需检查个位数文档（而非全库 300+ 篇），
 * 大幅降低移动时逐篇拉取 Gitee 正文的网络开销。
 */
export function shouldInspectDocForLinkRewrite(
  docRelPath: string,
  srcNorm: string,
  dstNorm: string,
  isDir: boolean,
): boolean {
  const norm = normalizeDocRelPath(docRelPath);
  const src = normalizeDocRelPath(srcNorm);
  const dst = normalizeDocRelPath(dstNorm);
  const docDir = getParentRelPath(norm);
  const srcParent = getParentRelPath(src);
  const dstParent = getParentRelPath(dst);
  // 同目录（被移动项的父目录 / 目标父目录）
  if (docDir === srcParent || docDir === dstParent) return true;
  // 祖先目录链（含知识库根目录 ''）：祖先目录里的文档常用 `../` 相对路径引用下层文档
  const isAncestorOrSelf = (dir: string, target: string): boolean =>
    dir === '' || dir === target || target.startsWith(`${dir}/`);
  if (isAncestorOrSelf(docDir, srcParent) || isAncestorOrSelf(docDir, dstParent)) return true;
  // 目录移动时，被子树整体搬迁的文档（或目标子树内已有文档）也需要检查外部相对链接
  if (isDir && (isRelPathUnder(norm, src) || isRelPathUnder(norm, dst))) return true;
  return false;
}

/**
 * 提取一篇 Markdown 正文中所有指向 `.md`/`.pdf` 的相对链接目标（`docs/` 内规范相对路径、去重）。
 * 扫描规则与 `rewriteMdLinksInContent` 完全一致：跳过围栏代码块、行内代码与图片语法。
 * 用于建立本地链接索引（`SyncState.linkIndex`），移动时据此精确筛选需要拉取正文的文档。
 */
export function extractRelativeMdLinkTargets(fromDocRel: string, content: string): string[] {
  const targets = new Set<string>();
  let inFence: { ch: string; len: number } | null = null;
  for (const line of content.split('\n')) {
    const trimmed = line.trimStart();
    if (inFence) {
      const markerLen = countLeadingChar(trimmed, inFence.ch);
      if (markerLen >= inFence.len && trimmed.slice(markerLen).trim() === '') inFence = null;
      continue;
    }
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      const fChar = trimmed[0];
      const fLen = countLeadingChar(trimmed, fChar);
      const infoRest = trimmed.slice(fLen);
      if (fLen >= 3 && !(fChar === '`' && infoRest.includes('`'))) {
        inFence = { ch: fChar, len: fLen };
        continue;
      }
    }
    let cursor = 0;
    while (cursor < line.length) {
      if (line[cursor] === '`') {
        let tickCount = 0;
        while (cursor + tickCount < line.length && line[cursor + tickCount] === '`') tickCount += 1;
        let search = cursor + tickCount;
        let foundEnd = -1;
        while (search < line.length) {
          if (line[search] === '`') {
            let closeTicks = 0;
            while (search + closeTicks < line.length && line[search + closeTicks] === '`') closeTicks += 1;
            if (closeTicks === tickCount) {
              foundEnd = search + closeTicks;
              break;
            }
            search += closeTicks;
            continue;
          }
          search += 1;
        }
        cursor = foundEnd === -1 ? cursor + tickCount : foundEnd;
        continue;
      }
      if (line[cursor] === ']' && cursor + 1 < line.length && line[cursor + 1] === '(') {
        const prefix = line.slice(0, cursor);
        const openIdx = prefix.lastIndexOf('[');
        const isImg = openIdx > 0 && line[openIdx - 1] === '!';
        if (!isImg) {
          const closeRel = findMdLinkCloseParen(line.slice(cursor + 2));
          if (closeRel !== null) {
            const rawInside = line.slice(cursor + 2, cursor + 2 + closeRel);
            const { target: inner } = splitMdLinkTargetAndTitle(rawInside.trim());
            const hashIdx = inner.indexOf('#');
            const pathPart = hashIdx === -1 ? inner : inner.slice(0, hashIdx);
            const resolved = resolveRelativeMdTarget(fromDocRel, pathPart);
            if (resolved) targets.add(resolved);
            cursor += 2 + closeRel + 1;
            continue;
          }
        }
      }
      cursor += 1;
    }
  }
  return Array.from(targets);
}

/** 相对链接目标是否落在被移动/重命名的路径上（大小写不敏感；目录按前缀匹配） */
export function isLinkTargetAffected(target: string, srcNorm: string, isDir: boolean): boolean {
  const t = target.toLowerCase();
  const s = srcNorm.toLowerCase();
  if (!isDir) return t === s;
  return t === s || t.startsWith(`${s}/`);
}
