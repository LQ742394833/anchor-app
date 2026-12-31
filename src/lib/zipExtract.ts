/**
 * 零依赖纯 TypeScript ZIP 归档解析与定向提取器：
 * - 基于标准 ZIP EOCD + Central Directory（支持 ZIP64 回退与 Data Descriptor 位），
 *   支持 STORE (0) 与 DEFLATE (8，经原生 `DecompressionStream('deflate-raw')` 解压)；
 * - 专用于知识星球等场景：从仓库分支 ZIP 归档包中仅解压 `docs/<relPath>` 且命中 `wantedRelPaths`
 *   的 Markdown 文档，直接跳过图片、PDF 与非目标文件，零多余内存与 CPU 开销。
 */

const SIG_LOCAL_FILE_HEADER = 0x04034b50;
const SIG_CENTRAL_DIR_HEADER = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const SIG_ZIP64_EOCD_LOCATOR = 0x07064b50;
const SIG_ZIP64_EOCD = 0x06064b50;

const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;

const utf8Decoder = new TextDecoder('utf-8');

interface ZipCentralEntry {
  relPath: string;
  method: number;
  compressedSize: number;
  localHeaderOffset: number;
}

/** 定位 EOCD 偏移（反向扫描，并校验注释长度与文件总长精确匹配） */
function findEocdOffset(bytes: Uint8Array, dv: DataView): number {
  const minPos = Math.max(0, bytes.byteLength - 22 - 0xffff);
  for (let pos = bytes.byteLength - 22; pos >= minPos; pos -= 1) {
    if (dv.getUint32(pos, true) !== SIG_EOCD) continue;
    const commentLen = dv.getUint16(pos + 20, true);
    if (pos + 22 + commentLen === bytes.byteLength) {
      return pos;
    }
  }
  return -1;
}

/** 安全读取 64 位无符号小端整数（仅支持 JS 安全整数范围内的归档偏移） */
function readUint64AsNumber(dv: DataView, offset: number): number {
  const lo = dv.getUint32(offset, true);
  const hi = dv.getUint32(offset + 4, true);
  return hi * 0x100000000 + lo;
}

/**
 * 把归档内路径映射为知识库 `docs/` 相对路径：
 * - 自动剥离仓库归档首层目录名（如 `repo-main/docs/工作/日报.md` -> `工作/日报.md`）；
 * - 兼容无首层目录直接以 `docs/` 开头的归档；
 * - 目录、非 `.md`/`.markdown`、或含 `..` 路径穿越条目一律返回 null。
 */
function extractDocsRelPath(entryName: string): string | null {
  const norm = entryName.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!norm || norm.endsWith('/')) return null;

  let afterDocs: string | null = null;
  if (norm.startsWith('docs/')) {
    afterDocs = norm.slice('docs/'.length);
  } else {
    const firstSlash = norm.indexOf('/');
    if (firstSlash >= 0) {
      const stripped = norm.slice(firstSlash + 1);
      if (stripped.startsWith('docs/')) {
        afterDocs = stripped.slice('docs/'.length);
      }
    }
  }
  if (!afterDocs) return null;

  const clean = afterDocs.replace(/^\/+/, '').replace(/\/+/g, '/');
  if (!clean || clean.split('/').some((seg) => seg === '..')) return null;
  const lower = clean.toLowerCase();
  if (!lower.endsWith('.md') && !lower.endsWith('.markdown')) return null;
  return clean;
}

/** 经浏览器 / Node 原生 DecompressionStream('deflate-raw') 解压单条 DEFLATE 载荷 */
async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前运行环境不支持 DecompressionStream(deflate-raw)');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();

  // 拷贝为独立 Uint8Array，既满足 BufferSource 严格类型，也不持有整包大 ArrayBuffer 引用
  const writePromise = writer
    .write(new Uint8Array(compressed))
    .then(() => writer.close());

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
    await writePromise;
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * 从仓库分支 ZIP 归档字节流中，定向提取 `docs/<relPath>` 且 `<relPath>` 在 `wantedRelPaths`
 * 内的 Markdown 文档正文（UTF-8）。非目标文件、图片、PDF 等会被直接跳过，不触发解压。
 */
export async function extractDocsMarkdownFromZip(
  zipBytes: Uint8Array,
  wantedRelPaths: ReadonlySet<string>,
): Promise<Record<string, string>> {
  if (!(zipBytes instanceof Uint8Array) || zipBytes.byteLength < 22) {
    throw new Error('ZIP 归档数据过短或格式无效');
  }

  const dv = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const eocdPos = findEocdOffset(zipBytes, dv);
  if (eocdPos < 0) {
    throw new Error('未找到有效的 ZIP EOCD 目录尾记录');
  }

  let entryCount = dv.getUint16(eocdPos + 10, true);
  let cdSize = dv.getUint32(eocdPos + 12, true);
  let cdOffset = dv.getUint32(eocdPos + 16, true);

  // ZIP64 兼容：若标准 EOCD 字段达到溢出哨兵值，则从 ZIP64 Locator 读取真实目录位置
  if (entryCount === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const locPos = eocdPos - 20;
    if (locPos < 0 || dv.getUint32(locPos, true) !== SIG_ZIP64_EOCD_LOCATOR) {
      throw new Error('ZIP64 归档缺少有效的定位记录');
    }
    const z64Pos = readUint64AsNumber(dv, locPos + 8);
    if (z64Pos < 0 || z64Pos + 56 > eocdPos || dv.getUint32(z64Pos, true) !== SIG_ZIP64_EOCD) {
      throw new Error('ZIP64 EOCD 记录损坏');
    }
    entryCount = readUint64AsNumber(dv, z64Pos + 32);
    cdSize = readUint64AsNumber(dv, z64Pos + 40);
    cdOffset = readUint64AsNumber(dv, z64Pos + 48);
  }

  if (cdOffset < 0 || cdSize < 0 || cdOffset + cdSize > eocdPos) {
    throw new Error('ZIP Central Directory 范围越界或归档损坏');
  }

  // 若目标集合为空，在校验完 ZIP 合法性后直接返回空对象
  if (wantedRelPaths.size === 0) {
    return {};
  }

  const matched: ZipCentralEntry[] = [];
  let ptr = cdOffset;
  const cdEnd = cdOffset + cdSize;

  for (let i = 0; i < entryCount && ptr < cdEnd; i += 1) {
    if (ptr + 46 > cdEnd || dv.getUint32(ptr, true) !== SIG_CENTRAL_DIR_HEADER) {
      throw new Error('ZIP Central Directory 条目头损坏');
    }
    const method = dv.getUint16(ptr + 10, true);
    let compressedSize = dv.getUint32(ptr + 20, true);
    const uncompressedSize = dv.getUint32(ptr + 24, true);
    const nameLen = dv.getUint16(ptr + 28, true);
    const extraLen = dv.getUint16(ptr + 30, true);
    const commentLen = dv.getUint16(ptr + 32, true);
    let localHeaderOffset = dv.getUint32(ptr + 42, true);

    const nameStart = ptr + 46;
    const extraStart = nameStart + nameLen;
    const nextPtr = extraStart + extraLen + commentLen;
    if (nextPtr > cdEnd) {
      throw new Error('ZIP Central Directory 条目长度越界');
    }

    // 处理单条目 ZIP64 Extra Field (headerId = 0x0001)
    if (
      (compressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) &&
      extraLen >= 4
    ) {
      let ex = extraStart;
      const exEnd = extraStart + extraLen;
      while (ex + 4 <= exEnd) {
        const headerId = dv.getUint16(ex, true);
        const fieldSize = dv.getUint16(ex + 2, true);
        const fieldStart = ex + 4;
        if (fieldStart + fieldSize > exEnd) break;
        if (headerId === 0x0001) {
          let f = fieldStart;
          if (uncompressedSize === 0xffffffff && f + 8 <= fieldStart + fieldSize) f += 8;
          if (compressedSize === 0xffffffff && f + 8 <= fieldStart + fieldSize) {
            compressedSize = readUint64AsNumber(dv, f);
            f += 8;
          }
          if (localHeaderOffset === 0xffffffff && f + 8 <= fieldStart + fieldSize) {
            localHeaderOffset = readUint64AsNumber(dv, f);
          }
          break;
        }
        ex = fieldStart + fieldSize;
      }
    }

    const entryName = utf8Decoder.decode(zipBytes.subarray(nameStart, nameStart + nameLen));
    const relPath = extractDocsRelPath(entryName);
    if (relPath && wantedRelPaths.has(relPath)) {
      matched.push({ relPath, method, compressedSize, localHeaderOffset });
    }

    ptr = nextPtr;
  }

  const result: Record<string, string> = {};
  const BATCH_SIZE = 16;

  for (let start = 0; start < matched.length; start += BATCH_SIZE) {
    const slice = matched.slice(start, start + BATCH_SIZE);
    const decoded = await Promise.all(
      slice.map(async (entry) => {
        const lh = entry.localHeaderOffset;
        if (lh < 0 || lh + 30 > zipBytes.byteLength || dv.getUint32(lh, true) !== SIG_LOCAL_FILE_HEADER) {
          throw new Error(`ZIP 本地文件头损坏：${entry.relPath}`);
        }
        const lhNameLen = dv.getUint16(lh + 26, true);
        const lhExtraLen = dv.getUint16(lh + 28, true);
        const dataStart = lh + 30 + lhNameLen + lhExtraLen;
        const dataEnd = dataStart + entry.compressedSize;
        if (dataEnd > zipBytes.byteLength) {
          throw new Error(`ZIP 文件载荷越界：${entry.relPath}`);
        }
        const payload = zipBytes.subarray(dataStart, dataEnd);
        let rawBytes: Uint8Array;
        if (entry.method === METHOD_STORE) {
          rawBytes = payload;
        } else if (entry.method === METHOD_DEFLATE) {
          rawBytes = payload.byteLength === 0 ? new Uint8Array(0) : await inflateRaw(payload);
        } else {
          throw new Error(`不支持的 ZIP 压缩方式 (${entry.method})：${entry.relPath}`);
        }
        return [entry.relPath, utf8Decoder.decode(rawBytes)] as const;
      }),
    );
    for (const [relPath, text] of decoded) {
      result[relPath] = text;
    }
  }

  return result;
}
