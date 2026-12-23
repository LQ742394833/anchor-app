import { describe, expect, it } from 'vitest';
import {
  computeRelativeMdPath,
  encodeMdLinkSegment,
  findMdLinkCloseParen,
  mapRenamedDocRel,
  percentDecodeUtf8,
  resolveRelativeMdTarget,
  rewriteAttachmentRelativeDepth,
  rewriteMdLinksInContent,
  shouldInspectDocForLinkRewrite,
  splitMdLinkTargetAndTitle,
} from '../docMove';

describe('docMove link helpers (ported from PC docs.rs)', () => {
  it('percent-decodes UTF-8 without mangling non-encoded text', () => {
    expect(percentDecodeUtf8('%E6%96%B9%E6%A1%88.md')).toBe('方案.md');
    expect(percentDecodeUtf8('a%20b%28c%29.md')).toBe('a b(c).md');
    expect(percentDecodeUtf8('中文 空格.md')).toBe('中文 空格.md');
    // 非法百分号序列原样保留
    expect(percentDecodeUtf8('100%zz.md')).toBe('100%zz.md');
  });

  it('encodes only minimal link segments', () => {
    expect(encodeMdLinkSegment('a b(c)#d%.md')).toBe('a%20b%28c%29%23d%25.md');
    expect(encodeMdLinkSegment('方案.md')).toBe('方案.md');
  });

  it('splits link target and optional title', () => {
    expect(splitMdLinkTargetAndTitle('./a.md "说明"')).toEqual({ target: './a.md', title: '"说明"' });
    expect(splitMdLinkTargetAndTitle("<./a b.md> 'title'")).toEqual({
      target: './a b.md',
      title: "'title'",
    });
    expect(splitMdLinkTargetAndTitle('./a.md')).toEqual({ target: './a.md', title: null });
  });

  it('resolves relative md targets and rejects external / out-of-tree links', () => {
    expect(resolveRelativeMdTarget('docs/a/current.md', '../b/target.md')).toBe('docs/b/target.md');
    expect(resolveRelativeMdTarget('a/current.md', './b%20c.md')).toBe('a/b c.md');
    expect(resolveRelativeMdTarget('a/current.md', 'target.pdf')).toBe('a/target.pdf');
    // 外链、纯锚点、图片、越界 .. 均不处理
    expect(resolveRelativeMdTarget('a/current.md', 'https://x.com/a.md')).toBeNull();
    expect(resolveRelativeMdTarget('a/current.md', '#section')).toBeNull();
    expect(resolveRelativeMdTarget('a/current.md', 'img.png')).toBeNull();
    // 根层文档的 `..` 越界返回 null；子目录文档的 `../target.md` 合法解析回根层
    expect(resolveRelativeMdTarget('current.md', '../target.md')).toBeNull();
    expect(resolveRelativeMdTarget('a/current.md', '../target.md')).toBe('target.md');
  });

  it('computes portable relative md paths', () => {
    expect(computeRelativeMdPath('a/b.md', 'a/c.md')).toBe('./c.md');
    expect(computeRelativeMdPath('a/b/c.md', 'a/d.md')).toBe('../d.md');
    expect(computeRelativeMdPath('a/b.md', 'x y.md')).toBe('../x%20y.md');
    // 大小写不敏感的共同目录匹配
    expect(computeRelativeMdPath('Docs/a/b.md', 'docs/c.md')).toBe('../c.md');
  });

  it('maps renamed doc rel path for both single file and folder', () => {
    expect(mapRenamedDocRel('a/old.md', 'a/old.md', 'b/new.md', false)).toBe('b/new.md');
    expect(mapRenamedDocRel('A/OLD.md', 'a/old.md', 'b/new.md', false)).toBe('b/new.md');
    expect(mapRenamedDocRel('src/sub/x.md', 'src', 'dst', true)).toBe('dst/sub/x.md');
    expect(mapRenamedDocRel('src2/x.md', 'src', 'dst', true)).toBeNull();
    // 大小写不敏感匹配目录段
    expect(mapRenamedDocRel('SRC/sub/x.md', 'src', 'dst', true)).toBe('dst/sub/x.md');
  });

  it('finds balanced closing paren respecting angle brackets, quotes and nested parens', () => {
    expect(findMdLinkCloseParen('./a.md)')).toBe(6);
    expect(findMdLinkCloseParen('(nested) tail)')).toBe(13);
    expect(findMdLinkCloseParen('<a b> tail)')).toBe(10);
    expect(findMdLinkCloseParen('./a.md "t (x)")')).toBe(14);
    expect(findMdLinkCloseParen('unclosed')).toBeNull();
  });
});

describe('rewriteMdLinksInContent', () => {
  it('rewrites links pointing to a moved file across directories', () => {
    const content = '# 索引\n\n见 [方案](./sub/方案.md) 和 [纪要](./sub/方案.md#二)。\n';
    const out = rewriteMdLinksInContent(content, 'root.md', 'root.md', 'sub/方案.md', 'archive/方案.md', false);
    expect(out).not.toBeNull();
    expect(out).toContain('[方案](./archive/方案.md)');
    expect(out).toContain('[纪要](./archive/方案.md#二)');
  });

  it('preserves anchors and optional titles', () => {
    const content = '[文档](./a/target.md#heading "标题文字")';
    const out = rewriteMdLinksInContent(content, 'x.md', 'x.md', 'a/target.md', 'b/target.md', false);
    expect(out).toBe('[文档](./b/target.md#heading "标题文字")');
  });

  it('rewrites links when a folder containing the document itself is moved', () => {
    // 同级目录移动（深度不变）无需改写
    expect(rewriteMdLinksInContent('[其它](../other.md)', 'dir/doc.md', 'newdir/doc.md', 'dir', 'newdir', true)).toBeNull();
    // 目录整体移入更深的层级：指向外部根层文档的相对链接需要多加一层 ../
    const deeper = rewriteMdLinksInContent('[其它](../../other.md)', 'dir/sub/doc.md', 'deep/nest/sub/doc.md', 'dir', 'deep/nest', true);
    expect(deeper).toBe('[其它](../../../other.md)');
    // 目录内文档指向同目录兄弟文档的链接保持不变（无需改写返回 null）
    expect(rewriteMdLinksInContent('[兄弟](./a.md)', 'dir/sub/doc.md', 'deep/nest/sub/doc.md', 'dir', 'deep/nest', true)).toBeNull();
  });

  it('skips fenced code blocks, inline code and image syntax', () => {
    const content = [
      '```md',
      '[示例](./sub/target.md)',
      '```',
      '行内 `[示例](./sub/target.md)` 不动',
      '图片 ![图](./sub/target.md) 不动',
      '链接 [真链接](./sub/target.md) 要改',
    ].join('\n');
    const out = rewriteMdLinksInContent(content, 'root.md', 'root.md', 'sub/target.md', 'dst/target.md', false);
    expect(out).not.toBeNull();
    expect(out).toContain('```md\n[示例](./sub/target.md)\n```');
    expect(out).toContain('行内 `[示例](./sub/target.md)` 不动');
    expect(out).toContain('图片 ![图](./sub/target.md) 不动');
    expect(out).toContain('链接 [真链接](./dst/target.md) 要改');
  });

  it('returns null when no link changes', () => {
    const content = '无链接的文档，以及 [外链](https://example.com/a.md) 和 [锚点](#x)';
    expect(rewriteMdLinksInContent(content, 'root.md', 'root.md', 'sub/a.md', 'sub/b.md', false)).toBeNull();
    // 指向未受影响的文档不应改动
    expect(rewriteMdLinksInContent('[x](./other.md)', 'a.md', 'a.md', 'src/t.md', 'dst/t.md', false)).toBeNull();
  });

  it('handles links with spaces in filenames needing encoding', () => {
    const content = '[规则](../规则/文档 (2).md)';
    const out = rewriteMdLinksInContent(content, 'a/b.md', 'c/d/b.md', '规则', '规范', true);
    expect(out).toBe('[规则](../../规范/文档%20%282%29.md)');
  });
});

describe('rewriteAttachmentRelativeDepth', () => {
  it('adjusts ../ depth when a doc moves deeper', () => {
    const content = '![图](../../attachments/a.png)';
    const out = rewriteAttachmentRelativeDepth(content, 'a/b/doc.md');
    expect(out).toBe('![图](../../../attachments/a.png)');
  });

  it('adjusts depth when moved shallower and keeps non-workspace attachments untouched', () => {
    const content = '![图](../../attachments/a.png) 外链 ![x](https://x.com/attachments/a.png)';
    const out = rewriteAttachmentRelativeDepth(content, 'doc.md');
    // 仅改写相对前缀的 attachments/ 引用，外链 URL 中的 attachments/ 保持不变
    expect(out).toContain('![图](../attachments/a.png)');
    expect(out).toContain('https://x.com/attachments/a.png');
  });

  it('returns null when depth already matches', () => {
    expect(rewriteAttachmentRelativeDepth('![图](../attachments/a.png)', 'doc.md')).toBeNull();
    expect(rewriteAttachmentRelativeDepth('无附件引用', 'a/b.md')).toBeNull();
  });
});

describe('shouldInspectDocForLinkRewrite', () => {
  it('includes docs in same top-level folder, root docs, and subtrees', () => {
    expect(shouldInspectDocForLinkRewrite('project/a.md', 'project/x.md', 'archive/x.md', false)).toBe(true);
    expect(shouldInspectDocForLinkRewrite('root.md', 'project/x.md', 'archive/x.md', false)).toBe(true);
    expect(shouldInspectDocForLinkRewrite('dir/sub/a.md', 'dir', 'new/dir', true)).toBe(true);
    expect(shouldInspectDocForLinkRewrite('newdir/sub/a.md', 'dir', 'newdir', true)).toBe(true);
  });

  it('excludes docs in unrelated top-level folders', () => {
    expect(shouldInspectDocForLinkRewrite('personal/a.md', 'project/x.md', 'archive/x.md', false)).toBe(false);
  });
});
