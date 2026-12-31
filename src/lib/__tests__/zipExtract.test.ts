import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractDocsMarkdownFromZip } from '@/lib/zipExtract';

/** 计算标准 IEEE 802.3 CRC-32，用于构造真实合法的测试 ZIP 字节流 */
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i];
    for (let b = 0; b < 8; b += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface TestZipEntryInput {
  name: string;
  content: string | Uint8Array;
  method?: 0 | 8;
  /** 模拟 Git 归档常见场景：Local Header 置 bit 3 (Data Descriptor) 且写 0 长度，真实长度只在 Central Directory */
  useDataDescriptor?: boolean;
}

/** 构造符合 PKWARE 标准的真实 ZIP 归档字节流（支持 UTF-8 文件名、STORE/DEFLATE 与 Data Descriptor） */
function buildTestZip(entries: TestZipEntryInput[], comment = ''): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;

  for (const item of entries) {
    const method = item.method ?? 0;
    const nameBytes = encoder.encode(item.name);
    const rawBytes =
      typeof item.content === 'string' ? encoder.encode(item.content) : item.content;
    const payload = method === 8 ? new Uint8Array(deflateRawSync(rawBytes)) : rawBytes;
    const crc = crc32(rawBytes);
    // Bit 11 = UTF-8 filename flag; Bit 3 = Data Descriptor
    const flags = 0x0800 | (item.useDataDescriptor ? 0x0008 : 0);

    const lh = new Uint8Array(30 + nameBytes.length);
    const lhDv = new DataView(lh.buffer);
    lhDv.setUint32(0, 0x04034b50, true);
    lhDv.setUint16(4, 20, true);
    lhDv.setUint16(6, flags, true);
    lhDv.setUint16(8, method, true);
    lhDv.setUint32(14, item.useDataDescriptor ? 0 : crc, true);
    lhDv.setUint32(18, item.useDataDescriptor ? 0 : payload.length, true);
    lhDv.setUint32(22, item.useDataDescriptor ? 0 : rawBytes.length, true);
    lhDv.setUint16(26, nameBytes.length, true);
    lhDv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    localParts.push(lh, payload);
    const localOffset = offset;
    offset += lh.length + payload.length;

    if (item.useDataDescriptor) {
      const dd = new Uint8Array(16);
      const ddDv = new DataView(dd.buffer);
      ddDv.setUint32(0, 0x08074b50, true);
      ddDv.setUint32(4, crc, true);
      ddDv.setUint32(8, payload.length, true);
      ddDv.setUint32(12, rawBytes.length, true);
      localParts.push(dd);
      offset += dd.length;
    }

    const cd = new Uint8Array(46 + nameBytes.length);
    const cdDv = new DataView(cd.buffer);
    cdDv.setUint32(0, 0x02014b50, true);
    cdDv.setUint16(4, 20, true);
    cdDv.setUint16(6, 20, true);
    cdDv.setUint16(8, flags, true);
    cdDv.setUint16(10, method, true);
    cdDv.setUint32(16, crc, true);
    cdDv.setUint32(20, payload.length, true);
    cdDv.setUint32(24, rawBytes.length, true);
    cdDv.setUint16(28, nameBytes.length, true);
    cdDv.setUint32(42, localOffset, true);
    cd.set(nameBytes, 46);
    cdParts.push(cd);
  }

  const cdOffset = offset;
  let cdSize = 0;
  for (const part of cdParts) cdSize += part.length;

  const commentBytes = encoder.encode(comment);
  const eocd = new Uint8Array(22 + commentBytes.length);
  const eocdDv = new DataView(eocd.buffer);
  eocdDv.setUint32(0, 0x06054b50, true);
  eocdDv.setUint16(8, entries.length, true);
  eocdDv.setUint16(10, entries.length, true);
  eocdDv.setUint32(12, cdSize, true);
  eocdDv.setUint32(16, cdOffset, true);
  eocdDv.setUint16(20, commentBytes.length, true);
  eocd.set(commentBytes, 22);

  const totalLen = cdOffset + cdSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of [...localParts, ...cdParts, eocd]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

describe('lib/zipExtract 零依赖纯 TS ZIP 提取器', () => {
  it('支持 STORE(0) 与 DEFLATE(8) 混合归档、UTF-8 中文路径、自动剥离根目录并跳过非目标文件', async () => {
    const zip = buildTestZip(
      [
        { name: 'my-vault-main/', content: '', method: 0 },
        { name: 'my-vault-main/docs/', content: '', method: 0 },
        {
          name: 'my-vault-main/docs/我的日报/2026-12.md',
          content: '# 十二月日报\n\n关联 [[知识星球]] 与 [设计稿](../设计/方案.md)',
          method: 8,
          useDataDescriptor: true,
        },
        {
          name: 'my-vault-main/docs/设计/方案.md',
          content: '## 架构方案\n支持 STORE 无压缩模式。',
          method: 0,
        },
        {
          name: 'my-vault-main/docs/不需要的文档.md',
          content: '这份文档不在 wantedRelPaths 内，应被跳过',
          method: 8,
        },
        {
          name: 'my-vault-main/docs/配图/demo.png',
          content: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]),
          method: 0,
        },
        {
          name: 'my-vault-main/docs/手册.pdf',
          content: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
          method: 8,
        },
        {
          name: 'my-vault-main/README.md',
          content: '仓库根目录的 README 不在 docs/ 下，应被忽略',
          method: 8,
        },
        {
          name: 'my-vault-main/tasks.json',
          content: '{"tasks":[]}',
          method: 8,
        },
      ],
      'git archive commit 1234567890',
    );

    const wanted = new Set(['我的日报/2026-12.md', '设计/方案.md', '缺失文档.md']);
    const extracted = await extractDocsMarkdownFromZip(zip, wanted);

    expect(Object.keys(extracted).sort()).toEqual(['我的日报/2026-12.md', '设计/方案.md']);
    expect(extracted['我的日报/2026-12.md']).toBe(
      '# 十二月日报\n\n关联 [[知识星球]] 与 [设计稿](../设计/方案.md)',
    );
    expect(extracted['设计/方案.md']).toBe('## 架构方案\n支持 STORE 无压缩模式。');
  });

  it('兼容无顶层目录直接以 docs/ 开头且包含空 Markdown 文件的归档', async () => {
    const zip = buildTestZip([
      { name: 'docs/空笔记.md', content: '', method: 8 },
      { name: 'docs/intro.md', content: 'Hello Anchor', method: 8 },
    ]);

    const extracted = await extractDocsMarkdownFromZip(zip, new Set(['空笔记.md', 'intro.md']));
    expect(extracted).toEqual({
      '空笔记.md': '',
      'intro.md': 'Hello Anchor',
    });
  });

  it('损坏、截断或非 ZIP 字节流时安全抛错而非静默返回乱码', async () => {
    await expect(
      extractDocsMarkdownFromZip(new Uint8Array([1, 2, 3, 4]), new Set(['a.md'])),
    ).rejects.toThrow();

    await expect(
      extractDocsMarkdownFromZip(new TextEncoder().encode('<html>404 Not Found</html>'), new Set(['a.md'])),
    ).rejects.toThrow();

    // 截断合法 ZIP 头部触发本地文件头损坏校验
    const valid = buildTestZip([{ name: 'repo-main/docs/a.md', content: 'hello', method: 0 }]);
    const corrupted = new Uint8Array(valid);
    corrupted[0] = 0x00;
    await expect(extractDocsMarkdownFromZip(corrupted, new Set(['a.md']))).rejects.toThrow();
  });
});
