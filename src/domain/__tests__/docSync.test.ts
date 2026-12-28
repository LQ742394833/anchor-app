import { describe, expect, it } from 'vitest';
import {
  DOC_DIR_PLACEHOLDER_CONTENT,
  DOC_DIR_PLACEHOLDER_NAME,
  remoteDocContent,
  buildAttachmentFileName,
  buildAttachmentLinkFromDoc,
  buildAttachmentImageMarkdown,
  buildConflictCopyRelPath,
  formatConflictStamp,
  isHtmlDocPath,
  isManageableDocPath,
  isMarkdownDocPath,
  isPdfDocPath,
  resolveDocAssetRelPath,
} from '../docSync';

describe('domain/docSync 冲突副本与附件路径', () => {
  it('formatConflictStamp 输出 YYYYMMDD-HHMMSS', () => {
    expect(formatConflictStamp(new Date(2026, 11, 23, 9, 5, 7))).toBe('20261223-090507');
  });

  it('buildConflictCopyRelPath 与原文档同目录并按时间戳命名', () => {
    const now = new Date(2026, 0, 2, 3, 4, 5);
    expect(buildConflictCopyRelPath('方案/架构.md', now)).toBe(
      '方案/架构.conflict-20260102-030405.md',
    );
    expect(buildConflictCopyRelPath('readme.md', now)).toBe('readme.conflict-20260102-030405.md');
  });

  it('buildConflictCopyRelPath 遇到同名已存在文件时追加序号', () => {
    const now = new Date(2026, 0, 2, 3, 4, 5);
    const first = buildConflictCopyRelPath('readme.md', now, []);
    const second = buildConflictCopyRelPath('readme.md', now, [first]);
    expect(second).toBe('readme.conflict-20260102-030405-2.md');
    const third = buildConflictCopyRelPath('readme.md', now, [first, second]);
    expect(third).toBe('readme.conflict-20260102-030405-3.md');
  });

  it('isMarkdownDocPath 仅识别 md/markdown 后缀', () => {
    expect(isMarkdownDocPath('a/b.md')).toBe(true);
    expect(isMarkdownDocPath('a/b.MARKDOWN')).toBe(true);
    expect(isMarkdownDocPath('a/b.pdf')).toBe(false);
    expect(isMarkdownDocPath('a/b.txt')).toBe(false);
  });

  it('buildAttachmentLinkFromDoc 按文档层级生成相对路径', () => {
    expect(buildAttachmentLinkFromDoc('readme.md', 'attachments/a.png')).toBe(
      '../attachments/a.png',
    );
    expect(buildAttachmentLinkFromDoc('方案/架构.md', 'attachments/a.png')).toBe(
      '../../attachments/a.png',
    );
    expect(buildAttachmentImageMarkdown('方案/架构.md', 'attachments/a.png', '架构图')).toBe(
      '![架构图](../../attachments/a.png)',
    );
  });

  it('resolveDocAssetRelPath 把文档内图片地址解析为仓库相对路径', () => {
    expect(resolveDocAssetRelPath('readme.md', '../attachments/a.png')).toBe('attachments/a.png');
    expect(resolveDocAssetRelPath('方案/架构.md', '../../attachments/a.png')).toBe(
      'attachments/a.png',
    );
    expect(
      resolveDocAssetRelPath('方案/架构.md', '../../attachments/att-1745000000123456789-4210-1.bmp'),
    ).toBe('attachments/att-1745000000123456789-4210-1.bmp');
    expect(
      resolveDocAssetRelPath('readme.md', '../attachments/att-1745000000123456999-4210-2.avif'),
    ).toBe('attachments/att-1745000000123456999-4210-2.avif');
    expect(resolveDocAssetRelPath('方案/架构.md', 'img/local.png')).toBe('方案/img/local.png');
    expect(resolveDocAssetRelPath('readme.md', 'https://example.com/a.png')).toBeNull();
    expect(resolveDocAssetRelPath('readme.md', 'data:image/png;base64,xxx')).toBeNull();
  });

  it('buildAttachmentFileName 生成 att-{hex}-{rand}.{ext} 形式路径（含 bmp / avif）', () => {
    const { id, relPath } = buildAttachmentFileName('PNG', 0x1234);
    expect(id.startsWith('att-1234-')).toBe(true);
    expect(relPath).toBe(`attachments/${id}.png`);
    expect(relPath).toMatch(/^attachments\/att-[0-9a-f]+-[a-z0-9]+\.png$/);

    const bmp = buildAttachmentFileName('BMP', 0x1234);
    expect(bmp.relPath).toBe(`attachments/${bmp.id}.bmp`);
    const avif = buildAttachmentFileName('avif', 0x1234);
    expect(avif.relPath).toBe(`attachments/${avif.id}.avif`);
  });
});

describe('domain/docSync 受管文档判定与空目录占位', () => {
  it('isManageableDocPath 覆盖 Markdown / PDF / HTML，并排除 meta.json、占位文件与资源', () => {
    expect(isMarkdownDocPath('a.md')).toBe(true);
    expect(isMarkdownDocPath('a.markdown')).toBe(true);
    expect(isPdfDocPath('手册.pdf')).toBe(true);
    expect(isHtmlDocPath('页面.html')).toBe(true);
    expect(isHtmlDocPath('页面.HTM')).toBe(true);

    expect(isManageableDocPath('a.md')).toBe(true);
    expect(isManageableDocPath('a.pdf')).toBe(true);
    expect(isManageableDocPath('a.html')).toBe(true);
    expect(isManageableDocPath('a.htm')).toBe(true);

    // 元数据、空目录占位、docs 内资源与非受管后缀都不进入目录索引
    expect(isManageableDocPath('meta.json')).toBe(false);
    expect(isManageableDocPath(`dir/${DOC_DIR_PLACEHOLDER_NAME}`)).toBe(false);
    expect(isManageableDocPath('img/local.png')).toBe(false);
    expect(isManageableDocPath('a.md.bak')).toBe(false);
    expect(isManageableDocPath('')).toBe(false);
  });

  it('DOC_DIR_PLACEHOLDER_NAME 为点开头的 .keep（PC 端扫描忽略但保留目录）', () => {
    expect(DOC_DIR_PLACEHOLDER_NAME).toBe('.keep');
    expect(DOC_DIR_PLACEHOLDER_NAME.startsWith('.')).toBe(true);
    expect(isMarkdownDocPath(DOC_DIR_PLACEHOLDER_NAME)).toBe(false);
  });
});

describe('domain/docSync 空内容占位（v1.9.8）', () => {
  it('空目录占位内容为单个换行，Gitee 不接受空 content', () => {
    expect(DOC_DIR_PLACEHOLDER_NAME).toBe('.keep');
    expect(DOC_DIR_PLACEHOLDER_CONTENT).toBe('\n');
  });

  it('remoteDocContent 仅改写空字符串，非空正文原样返回', () => {
    expect(remoteDocContent('')).toBe('\n');
    expect(remoteDocContent('   ')).toBe('   ');
    expect(remoteDocContent('# 标题\n')).toBe('# 标题\n');
  });
});
