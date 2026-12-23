import { describe, expect, it } from 'vitest';
import { searchDocs, type DocSearchCandidate } from '../search';

/** 构造知识库检索候选 */
function makeCandidate(
  relPath: string,
  content = '',
  overrides: Partial<DocSearchCandidate> = {},
): DocSearchCandidate {
  const segs = relPath.split('/');
  return { relPath, name: segs[segs.length - 1], isDir: false, content, ...overrides };
}

describe('domain/search searchDocs 知识库文档检索', () => {
  const candidates: DocSearchCandidate[] = [
    makeCandidate('方案/架构设计.md', '# 架构设计\n\n本文描述移动端与 PC 端的同步协议。'),
    makeCandidate('方案/部署手册.pdf'),
    makeCandidate('页面/演示.html'),
    makeCandidate('杂项/笔记.md', '这里提到同步协议的一个边界情况。'),
    makeCandidate('方案', '', { isDir: true, name: '方案' }),
  ];

  it('空查询与纯空白返回空结果', () => {
    expect(searchDocs(candidates, '')).toEqual([]);
    expect(searchDocs(candidates, '   ')).toEqual([]);
  });

  it('标题命中优先于正文命中，且目录不参与检索', () => {
    const hits = searchDocs(candidates, '同步');
    // 仅「架构设计」正文与「笔记」正文命中
    expect(hits.map((h) => h.relPath)).toEqual(['方案/架构设计.md', '杂项/笔记.md']);
    // 目录节点不参与
    expect(hits.some((h) => h.relPath === '方案')).toBe(false);
  });

  it('标题命中排在正文命中之前', () => {
    const list = [
      makeCandidate('a.md', '正文里出现关键词 关键词 关键词'),
      makeCandidate('关键词说明.md', '无正文命中'),
    ];
    const hits = searchDocs(list, '关键词');
    expect(hits[0].relPath).toBe('关键词说明.md');
    expect(hits[1].relPath).toBe('a.md');
  });

  it('路径命中排在最末，标题剥离受管后缀', () => {
    const list = [
      makeCandidate('方案/手册.pdf'),
      makeCandidate('归档/方案记录.md', ''),
    ];
    const hits = searchDocs(list, '方案');
    // 标题命中「方案记录」优先，路径命中「方案/手册.pdf」其次
    expect(hits.map((h) => h.title)).toEqual(['方案记录', '手册']);
    expect(hits[1].subtitle).toBe('方案/手册.pdf');
  });

  it('正文命中时截取上下文片段并用省略号标记截断', () => {
    const longPrefix = '前'.repeat(60);
    const longSuffix = '后'.repeat(60);
    const list = [makeCandidate('长文.md', `${longPrefix}目标词${longSuffix}`)];
    const hits = searchDocs(list, '目标词');
    expect(hits).toHaveLength(1);
    expect(hits[0].subtitle.startsWith('…')).toBe(true);
    expect(hits[0].subtitle.endsWith('…')).toBe(true);
    expect(hits[0].subtitle).toContain('目标词');
  });

  it('支持 HTML / PDF 文档按名称与路径命中', () => {
    expect(searchDocs(candidates, '演示').map((h) => h.relPath)).toEqual(['页面/演示.html']);
    expect(searchDocs(candidates, '部署').map((h) => h.relPath)).toEqual(['方案/部署手册.pdf']);
  });

  it('limit 截断结果数量', () => {
    const many = Array.from({ length: 20 }, (_, i) => makeCandidate(`文档${i}.md`, ''));
    expect(searchDocs(many, '文档', 5)).toHaveLength(5);
    expect(searchDocs(many, '文档')).toHaveLength(12);
  });
});
