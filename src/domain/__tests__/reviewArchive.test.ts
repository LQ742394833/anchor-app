import { describe, expect, it } from 'vitest';
import { planReviewArchive } from '../reviewArchive';
import { resolveReviewPeriod } from '../review';
import type { DocEntry } from '../docs';

/** 构造目录节点 */
function dir(relPath: string): DocEntry {
  return { relPath, name: relPath.split('/').pop() || relPath, isDir: true, updatedAt: 0, size: 0 };
}

/** 构造文档节点 */
function doc(relPath: string): DocEntry {
  return { relPath, name: relPath.split('/').pop() || relPath, isDir: false, updatedAt: 0, size: 0 };
}

describe('planReviewArchive 复盘归档计划', () => {
  const today = '2026-12-24';

  it('空知识库：返回完整缺失目录链与目标路径', () => {
    const period = resolveReviewPeriod({ granularity: 'week', today, lang: 'zh' });
    const plan = planReviewArchive(period, 'zh', []);
    expect(plan.folderRelPath).toBe('复盘/周复盘');
    expect(plan.missingDirs).toEqual(['复盘', '复盘/周复盘']);
    expect(plan.fileName.endsWith('.md')).toBe(true);
    expect(plan.targetRelPath).toBe(`复盘/周复盘/${plan.fileName}`);
    expect(plan.exists).toBe(false);
  });

  it('已有外层目录时只补缺失的内层目录', () => {
    const period = resolveReviewPeriod({ granularity: 'week', today, lang: 'zh' });
    const plan = planReviewArchive(period, 'zh', [dir('复盘')]);
    expect(plan.missingDirs).toEqual(['复盘/周复盘']);
  });

  it('目录与目标文档都已存在时 exists 为 true 且无缺失目录', () => {
    const period = resolveReviewPeriod({ granularity: 'month', today, lang: 'zh' });
    const base = planReviewArchive(period, 'zh', [dir('复盘'), dir('复盘/月复盘')]);
    expect(base.missingDirs).toEqual([]);
    const withDoc = planReviewArchive(period, 'zh', [
      dir('复盘'),
      dir('复盘/月复盘'),
      doc(base.targetRelPath),
    ]);
    expect(withDoc.exists).toBe(true);
  });

  it('英文环境使用 Reviews/Daily 等目录名', () => {
    const period = resolveReviewPeriod({ granularity: 'day', today, lang: 'en' });
    const plan = planReviewArchive(period, 'en', []);
    expect(plan.folderRelPath).toBe('Reviews/Daily');
    expect(plan.targetRelPath.startsWith('Reviews/Daily/')).toBe(true);
  });

  it('周期键为周时文件名含 Wxx', () => {
    const period = resolveReviewPeriod({ granularity: 'week', today, lang: 'zh' });
    const plan = planReviewArchive(period, 'zh', []);
    expect(plan.fileName).toContain('W');
    expect(plan.targetRelPath).toContain(period.periodKey);
  });

  it('不依赖传入 today：不同周期生成互不相同目标路径', () => {
    const p1 = resolveReviewPeriod({ granularity: 'week', today, offset: 0, lang: 'zh' });
    const p2 = resolveReviewPeriod({ granularity: 'week', today, offset: -1, lang: 'zh' });
    const a = planReviewArchive(p1, 'zh', []);
    const b = planReviewArchive(p2, 'zh', []);
    expect(a.targetRelPath).not.toBe(b.targetRelPath);
  });
});
