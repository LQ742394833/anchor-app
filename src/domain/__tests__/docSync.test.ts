import { describe, expect, it } from 'vitest';
import {
  buildAttachmentFileName,
  buildAttachmentLinkFromDoc,
  buildAttachmentImageMarkdown,
  buildConflictCopyRelPath,
  formatConflictStamp,
  isMarkdownDocPath,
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
    expect(resolveDocAssetRelPath('方案/架构.md', 'img/local.png')).toBe('方案/img/local.png');
    expect(resolveDocAssetRelPath('readme.md', 'https://example.com/a.png')).toBeNull();
    expect(resolveDocAssetRelPath('readme.md', 'data:image/png;base64,xxx')).toBeNull();
  });

  it('buildAttachmentFileName 生成 att-{hex}-{rand}.{ext} 形式路径', () => {
    const { id, relPath } = buildAttachmentFileName('PNG', 0x1234);
    expect(id.startsWith('att-1234-')).toBe(true);
    expect(relPath).toBe(`attachments/${id}.png`);
    expect(relPath).toMatch(/^attachments\/att-[0-9a-f]+-[a-z0-9]+\.png$/);
  });
});
