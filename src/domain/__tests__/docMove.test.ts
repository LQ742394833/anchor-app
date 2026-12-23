import { describe, expect, it } from 'vitest';
import {
  computeRelativeMdPath,
  encodeMdLinkSegment,
  extractRelativeMdLinkTargets,
  findMdLinkCloseParen,
  isLinkTargetAffected,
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

  it('仅保留同父目录、祖先目录链与目录子树，其余同顶层目录文档不再扫描', () => {
    // 同父目录（源/目标）必查
    expect(shouldInspectDocForLinkRewrite('document/a.md', 'document/x.md', 'archive/2026/x.md', false)).toBe(true);
    expect(shouldInspectDocForLinkRewrite('archive/2026/b.md', 'document/x.md', 'archive/2026/x.md', false)).toBe(true);
    // 祖先目录链：document/ 的兄弟目录文档不在链上，不查
    expect(shouldInspectDocForLinkRewrite('document/other/a.md', 'document/x.md', 'archive/2026/x.md', false)).toBe(false);
    expect(shouldInspectDocForLinkRewrite('document/sub/a.md', 'document/x.md', 'archive/x.md', false)).toBe(false);
    // 根目录文档始终在祖先链上
    expect(shouldInspectDocForLinkRewrite('a.md', 'document/x.md', 'archive/x.md', false)).toBe(true);
    // 目录移动时源子树与目标子树内的文档都要查
    expect(shouldInspectDocForLinkRewrite('src/deep/a.md', 'src', 'dst', true)).toBe(true);
    expect(shouldInspectDocForLinkRewrite('src/a.md', 'src', 'dst', true)).toBe(true);
    expect(shouldInspectDocForLinkRewrite('dst/a.md', 'src', 'dst', true)).toBe(true);
    // 目录移动时，仅同顶层但既不在父子链也不在子树里的文档被排除
    expect(shouldInspectDocForLinkRewrite('document/other/a.md', 'document/x', 'archive/2026/x', true)).toBe(false);
  });
});

describe('extractRelativeMdLinkTargets', () => {
  it('提取相对 .md / .pdf 链接目标并去重，跳过外链与锚点', () => {
    const content = [
      '# 索引',
      '[方案](./sub/方案.md) 和 [纪要](./sub/方案.md#二)',
      '[PDF](./规范/规则.pdf "标题")',
      '[外链](https://x.com/a.md) [锚点](#x)',
    ].join('\n');
    expect(extractRelativeMdLinkTargets('root.md', content).sort()).toEqual(['sub/方案.md', '规范/规则.pdf'].sort());
  });

  it('跳过围栏代码块、行内代码与图片语法（与 rewrite 同口径）', () => {
    const content = [
      '```md',
      '[示例](./fake/a.md)',
      '```',
      '行内 `[示例](./fake/b.md)` 不动',
      '图片 ![图](./fake/c.png) 与 ![图](./fake/d.md) 不动',
      '真链接 [真](./real.md)',
    ].join('\n');
    expect(extractRelativeMdLinkTargets('root.md', content)).toEqual(['real.md']);
  });

  it('根目录文档越界的 ../ 链接不会进入索引', () => {
    expect(extractRelativeMdLinkTargets('a.md', '[越界](../b.md)')).toEqual([]);
    expect(extractRelativeMdLinkTargets('dir/a.md', '[合法](../b.md)')).toEqual(['b.md']);
  });
});

describe('isLinkTargetAffected', () => {
  it('文件移动按全等匹配，大小写不敏感', () => {
    expect(isLinkTargetAffected('document/x.md', 'document/x.md', false)).toBe(true);
    expect(isLinkTargetAffected('Document/X.MD', 'document/x.md', false)).toBe(true);
    expect(isLinkTargetAffected('document/x.md.bak', 'document/x.md', false)).toBe(false);
    expect(isLinkTargetAffected('document/other.md', 'document/x.md', false)).toBe(false);
  });

  it('目录移动按前缀匹配，不误伤同名前缀目录', () => {
    expect(isLinkTargetAffected('document/x/a.md', 'document/x', true)).toBe(true);
    expect(isLinkTargetAffected('document/x', 'document/x', true)).toBe(true);
    expect(isLinkTargetAffected('DOCUMENT/X/Deep/a.md', 'document/x', true)).toBe(true);
    expect(isLinkTargetAffected('document/xy/a.md', 'document/x', true)).toBe(false);
  });
});

describe('受管文档链接目标（新增 HTML / HTM）', () => {
  it('resolveRelativeMdTarget 接受 .markdown / .html / .htm', () => {
    expect(resolveRelativeMdTarget('a/current.md', 'b.markdown')).toBe('a/b.markdown');
    expect(resolveRelativeMdTarget('a/current.md', './page.html')).toBe('a/page.html');
    expect(resolveRelativeMdTarget('a/current.md', '../demo.HTM')).toBe('demo.HTM');
    expect(resolveRelativeMdTarget('a/current.md', 'img.png')).toBeNull();
  });

  it('rewriteMdLinksInContent 在文档移动时同步改写 html 链接', () => {
    const out = rewriteMdLinksInContent(
      '见 [报告](./old/page.html)',
      'index.md',
      'index.md',
      'old',
      'new',
      true,
    );
    expect(out).toBe('见 [报告](./new/page.html)');
  });
});
