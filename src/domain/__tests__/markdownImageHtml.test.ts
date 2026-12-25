import { describe, expect, it } from 'vitest';
import {
  extractMarkdownImageTargets,
  markdownToHtml,
  matchHtmlBlockHeading,
  wrapCodeHtmlIntoLines,
} from '../markdown';
import { extractToc } from '../docs';

/**
 * 覆盖 PC v1.8.3 移植到移动端的三组能力：
 * 1) Markdown 图片目标括号/尖括号/嵌套 alt 容错扫描；
 * 2) 安全 HTML 居中排版块（<p align="center"> / <img> / <h1~h6 align>）；
 * 3) HTML 块级标题纳入 extractToc 与 [TOC]。
 */
describe('markdown 图片目标扫描容错', () => {
  it('识别路径含成对圆括号的图片（旧正则会在首个 ) 处截断）', () => {
    expect(extractMarkdownImageTargets('![截图](attachments/b (1).png)')).toEqual([
      'attachments/b (1).png',
    ]);
  });

  it('识别尖括号包裹的目标与 alt 含嵌套方括号的图片', () => {
    const targets = extractMarkdownImageTargets(
      ['![嵌套 [x] alt](attachments/c.png)', '![尖括号](<attachments/d e.png>)'].join('\n'),
    );
    expect(targets).toEqual(['attachments/c.png', 'attachments/d e.png']);
  });

  it('同时识别安全 HTML <img src>，并忽略代码围栏与行内代码中的伪图片', () => {
    const md = [
      '<p align="center"><img src="attachments/a.png" width="120"></p>',
      '',
      '```md',
      '![代码块内不应提取](attachments/in-fence.png)',
      '```',
      '',
      '`![行内代码不应提取](attachments/in-inline.png)`',
    ].join('\n');
    expect(extractMarkdownImageTargets(md)).toEqual(['attachments/a.png']);
  });

  it('阻断 javascript: 等不安全图片协议', () => {
    expect(extractMarkdownImageTargets('![x](javascript:alert(1))')).toEqual([]);
  });
});

describe('安全 HTML 居中排版块', () => {
  it('将 <p align="center"><img ...></p> 渲染为居中段落与图片', () => {
    const html = markdownToHtml('<p align="center"><img src="attachments/a.png" width="120"></p>');
    expect(html).toContain('data-align="center"');
    expect(html).toContain('text-align:center');
    expect(html).toContain('<img src="attachments/a.png"');
  });

  it('matchHtmlBlockHeading 解析带对齐属性的块级标题', () => {
    const matched = matchHtmlBlockHeading(['<h1 align="center">居中标题</h1>'], 0);
    expect(matched).not.toBeNull();
    expect(matched?.level).toBe(1);
    expect(matched?.align).toBe('center');
    expect(matched?.plainText).toBe('居中标题');
  });

  it('拒绝非白名单 HTML 标签（script / iframe）', () => {
    const html = markdownToHtml('<script>alert(1)</script>\n\n<iframe src="x"></iframe>');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<iframe');
  });
});

describe('HTML 标题纳入 TOC', () => {
  it('extractToc 同时收录 Markdown 标题与 HTML 块级标题，并保持顺序', () => {
    const md = ['## 普通标题', '', '<h2 align="center">HTML 标题</h2>', '', '### 三级'].join('\n');
    const toc = extractToc(md);
    expect(toc.map((t) => `${t.level}:${t.text}`)).toEqual([
      '2:普通标题',
      '2:HTML 标题',
      '3:三级',
    ]);
  });

  it('文内 [TOC] 收录 HTML 块级标题', () => {
    const md = ['[TOC]', '', '## 第一节', '', '<h3>HTML 小节</h3>'].join('\n');
    const html = markdownToHtml(md);
    expect(html).toContain('HTML 小节');
    expect(html).toMatch(/href="#doc-heading-\d+"/);
  });
});

describe('代码块逐行包裹', () => {
  it('按逻辑换行拆分为 .ap-code-line 且闭合跨行 span', () => {
    const wrapped = wrapCodeHtmlIntoLines(
      '<span class="hljs-keyword">const</span> a = 1;\n<span class="hljs-number">2</span>',
    );
    expect(wrapped.startsWith('<span class="ap-code-line">')).toBe(true);
    expect(wrapped.match(/class="ap-code-line"/g)?.length).toBe(2);
    // 跨行 span 正确闭合与重开：总开闭标签数平衡
    const opens = wrapped.match(/<span\b/g)?.length ?? 0;
    const closes = wrapped.match(/<\/span>/g)?.length ?? 0;
    expect(opens).toBe(closes);
  });

  it('markdownToHtml 输出代码块时已逐行包裹', () => {
    const html = markdownToHtml('```ts\nconst a = 1;\nconst b = 2;\n```');
    expect(html).toContain('ap-code-line');
  });
});
