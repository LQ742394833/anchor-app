import { describe, expect, it } from 'vitest';
import {
  buildDocMarkdownLink,
  extractExternalMarkdownAssets,
  resolveDocRelativeLink,
  resolveDuplicateDocRelPath,
} from '../docs';
import {
  buildExternalAssetCacheKey,
  buildRootDisplayNameMap,
  classifyDocAssetRef,
  computeExternalAssetRelPath,
  deriveImageAltFromFileName,
  EXT_ROOT_PREFIX,
  extractPastedLocalImagePath,
  filterWorkspaceDocOrder,
  getDocRootId,
  isExternalVirtualPath,
  isSameDocRoot,
  makeExternalRootVirtualPath,
  parseVirtualDocPath,
  toVirtualDocPath,
} from '../docRoots';

describe('docRoots domain helpers', () => {
  it('encodes and decodes virtual paths without colliding with workspace paths', () => {
    expect(toVirtualDocPath(null, '工作/方案.md')).toBe('工作/方案.md');
    expect(isExternalVirtualPath('工作/方案.md')).toBe(false);
    expect(getDocRootId('工作/方案.md')).toBeNull();

    const rootNode = makeExternalRootVirtualPath('r1');
    expect(rootNode).toBe(`${EXT_ROOT_PREFIX}/r1`);
    expect(parseVirtualDocPath(rootNode)).toEqual({
      rootId: 'r1',
      relPath: '',
      isRootNode: true,
    });

    const nested = toVirtualDocPath('r1', 'guide/设计.md');
    expect(nested).toBe('.ext/r1/guide/设计.md');
    expect(parseVirtualDocPath(nested)).toEqual({
      rootId: 'r1',
      relPath: 'guide/设计.md',
      isRootNode: false,
    });
    expect(isExternalVirtualPath(nested)).toBe(true);
    expect(isSameDocRoot(nested, '.ext/r1/README.md')).toBe(true);
    expect(isSameDocRoot(nested, '.ext/r2/README.md')).toBe(false);
    expect(isSameDocRoot(nested, 'README.md')).toBe(false);
  });

  it('disambiguates same-name external roots with parent segments', () => {
    const map = buildRootDisplayNameMap([
      { id: 'a', path: '/Users/dev/work/app-a/docs' },
      { id: 'b', path: '/Users/dev/work/app-b/docs' },
      { id: 'c', path: '/Users/dev/notes' },
    ]);
    expect(map).toEqual({
      a: 'app-a/docs',
      b: 'app-b/docs',
      c: 'notes',
    });

    const winMap = buildRootDisplayNameMap([
      { id: 'w1', path: 'D:\\Projects\\Alpha\\docs' },
      { id: 'w2', path: 'D:\\Projects\\Beta\\docs' },
    ]);
    expect(winMap).toEqual({
      w1: 'Alpha/docs',
      w2: 'Beta/docs',
    });
  });

  it('prevents external relative links from escaping their root and allows .markdown inside external roots', () => {
    // 越过外部根上跳必须拦截，绝不落到工作区路径
    expect(resolveDocRelativeLink('.ext/r1/guide/a.md', '../../leak.md')).toBeNull();
    expect(resolveDocRelativeLink('.ext/r1/a.md', '../leak.md')).toBeNull();

    // 同根内正常解析，且允许 .markdown 后缀
    expect(resolveDocRelativeLink('.ext/r1/guide/a.md', '../intro.markdown#概览')).toEqual({
      targetDocRelPath: '.ext/r1/intro.markdown',
      anchor: '概览',
    });

    // 工作区仍只认 .md / .pdf，不放开 .markdown
    expect(resolveDocRelativeLink('guide/a.md', '../intro.markdown')).toBeNull();
    expect(resolveDocRelativeLink('guide/a.md', '../intro.md#章节')).toEqual({
      targetDocRelPath: 'intro.md',
      anchor: '章节',
    });
  });

  it('strips virtual prefix for same-root copy link and rejects cross-root links', () => {
    const sameRootLink = buildDocMarkdownLink('.ext/r1/guide/a.md', '.ext/r1/api/spec.md');
    expect(sameRootLink).toBe('[spec](../api/spec.md)');
    expect(sameRootLink).not.toContain('.ext/');

    // 跨根引用链接必须拒绝返回空串
    expect(buildDocMarkdownLink('.ext/r1/a.md', '.ext/r2/b.md')).toBe('');
    expect(buildDocMarkdownLink('.ext/r1/a.md', 'workspace.md')).toBe('');
    expect(buildDocMarkdownLink('workspace.md', '.ext/r1/a.md')).toBe('');
  });

  it('preserves .markdown extension when duplicating external docs while keeping workspace .md', () => {
    const extDup = resolveDuplicateDocRelPath(
      ['.ext/r1/notes/intro.markdown'],
      '.ext/r1/notes/intro.markdown',
      'zh',
    );
    expect(extDup).toBe('.ext/r1/notes/intro 副本.markdown');

    const wsDup = resolveDuplicateDocRelPath(['notes/intro.md'], 'notes/intro.md', 'zh');
    expect(wsDup).toBe('notes/intro 副本.md');
  });

  it('filters external virtual paths out of workspace docOrder before Git sync', () => {
    const filtered = filterWorkspaceDocOrder({
      '': ['工作', '规划.md', '.ext/r1'],
      工作: ['方案.md'],
      '.ext': ['r1'],
      '.ext/r1': ['README.md'],
      '.ext/r1/guide': ['a.md'],
    });
    expect(filtered).toEqual({
      '': ['工作', '规划.md'],
      工作: ['方案.md'],
    });
  });

  it('classifies asset references and computes Typora .assets relative paths & cache keys', () => {
    expect(classifyDocAssetRef('https://example.com/a.png').kind).toBe('remote');
    expect(classifyDocAssetRef('data:image/png;base64,AAA').kind).toBe('data');

    const angle = classifyDocAssetRef('<my folder/pic 1.png>');
    expect(angle).toEqual({
      kind: 'local',
      target: 'my folder/pic 1.png',
      decodedTarget: 'my folder/pic 1.png',
      isAbsolute: false,
    });

    const encoded = classifyDocAssetRef('设计.assets/my%20pic.png');
    expect(encoded.decodedTarget).toBe('设计.assets/my pic.png');
    expect(encoded.isAbsolute).toBe(false);

    expect(classifyDocAssetRef('/Users/demo/Typora/img/a.png').isAbsolute).toBe(true);
    expect(classifyDocAssetRef('file:///Users/demo/img.png').isAbsolute).toBe(true);
    expect(classifyDocAssetRef('C:\\Users\\demo\\img.png').isAbsolute).toBe(true);

    expect(computeExternalAssetRelPath('.ext/r1/guide/设计.md', 'image-123.png')).toBe(
      '设计.assets/image-123.png',
    );
    expect(computeExternalAssetRelPath('.ext/r1/spec.markdown', 'pic.webp')).toBe(
      'spec.assets/pic.webp',
    );
    expect(deriveImageAltFromFileName('image-20261217103406123.png')).toBe(
      'image-20261217103406123',
    );
    expect(buildExternalAssetCacheKey('r1', '.ext/r1/a/doc.md', 'doc.assets/1.png')).not.toBe(
      buildExternalAssetCacheKey('r2', '.ext/r2/a/doc.md', 'doc.assets/1.png'),
    );
  });

  it('extracts single-line pasted local bitmap image paths and skips .markdown doc links in asset scan', () => {
    expect(extractPastedLocalImagePath('/Users/demo/Pictures/shot 1.png')).toBe(
      '/Users/demo/Pictures/shot 1.png',
    );
    expect(extractPastedLocalImagePath('"/Users/demo/Pictures/shot.webp"')).toBe(
      '/Users/demo/Pictures/shot.webp',
    );
    expect(extractPastedLocalImagePath('~/Documents/Typora/img/pic.jpg')).toBe(
      '~/Documents/Typora/img/pic.jpg',
    );
    expect(extractPastedLocalImagePath('file:///Users/demo/my%20pic.png')).toBe(
      '/Users/demo/my pic.png',
    );
    expect(extractPastedLocalImagePath('file:///C:/Users/demo/a%20b.png')).toBe(
      'C:/Users/demo/a b.png',
    );
    expect(extractPastedLocalImagePath('C:\\Users\\demo\\pic.avif')).toBe(
      'C:\\Users\\demo\\pic.avif',
    );

    // 拒绝多行、远程 URL、相对路径、非位图扩展名（如 .svg / .md）
    expect(extractPastedLocalImagePath('/Users/demo/a.png\n/Users/demo/b.png')).toBeNull();
    expect(extractPastedLocalImagePath('https://example.com/a.png')).toBeNull();
    expect(extractPastedLocalImagePath('./images/a.png')).toBeNull();
    expect(extractPastedLocalImagePath('/Users/demo/vector.svg')).toBeNull();
    expect(extractPastedLocalImagePath('/Users/demo/readme.md')).toBeNull();

    // `.markdown` 互链不应被误判为外部未归档本地附件
    const refs = extractExternalMarkdownAssets(
      '参见 [另一篇](./other.markdown#概览) 和 ![图](./local/pic.png)',
    );
    expect(refs).toEqual([{ rawPath: './local/pic.png', kind: 'relative', isImage: true }]);
  });
});
