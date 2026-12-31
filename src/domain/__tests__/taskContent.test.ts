import { describe, expect, it } from 'vitest';
import {
  buildTaskFieldsFromContent,
  deriveTaskTitle,
  getTaskDisplayTitle,
  getTaskEditorContent,
  getTaskSecondaryPreview,
} from '../taskContent';
import type { Attachment } from '../types';

const sampleImage: Attachment = {
  id: 'a1',
  kind: 'image',
  name: 'design-mockup.png',
  relPath: 'attachments/att-1.png',
  createdAt: 1000,
};

describe('taskContent unified single-body helpers', () => {
  it('derives clean plain-text title from first non-empty markdown line or attachment', () => {
    expect(deriveTaskTitle('\n\n- [ ] **修复登录接口**\n补充日志')).toBe('修复登录接口');
    expect(deriveTaskTitle('## 季度评审\n准备 PPT')).toBe('季度评审');
    expect(deriveTaskTitle('   ', [sampleImage])).toBe('design-mockup.png');
    expect(deriveTaskTitle('')).toBe('');
  });

  it('hydrates unified editor content losslessly for both legacy and unified tasks', () => {
    // Legacy title-only task
    expect(getTaskEditorContent({ title: '买牛奶', note: '' })).toBe('买牛奶');

    // Legacy task with separate title + note -> merged cleanly
    expect(
      getTaskEditorContent({
        title: '发布 v0.9.4',
        note: '- [ ] 跑单测\n- [ ] 打标签',
      }),
    ).toBe('发布 v0.9.4\n\n- [ ] 跑单测\n- [ ] 打标签');

    // Unified task where note already starts with title -> returned verbatim (no duplication)
    expect(
      getTaskEditorContent({
        title: '发布 v0.9.4',
        note: '发布 v0.9.4\n\n- [ ] 跑单测\n',
      }),
    ).toBe('发布 v0.9.4\n\n- [ ] 跑单测\n');
  });

  it('avoids duplicate secondary preview for unified single-line tasks', () => {
    expect(getTaskSecondaryPreview({ title: '买牛奶', note: '买牛奶' })).toBe('');
    expect(
      getTaskSecondaryPreview({
        title: '买牛奶',
        note: '买牛奶\n全脂 2 盒\n顺便买面包',
      }),
    ).toBe('全脂 2 盒 · 顺便买面包');
    // Legacy separate note still previews fully
    expect(
      getTaskSecondaryPreview({
        title: '买牛奶',
        note: '去盒马买全脂',
      }),
    ).toBe('去盒马买全脂');
  });

  it('智能剔除副文本开头重复的主标题前段，仅保留精简元信息或有效正文', () => {
    // 典型场景：主标题 + · + 来源元信息（保留后面的来源信息，不整行吞掉也不重复主标题）
    expect(
      getTaskSecondaryPreview({
        title: 'BI大屏BUG修复',
        note: 'BI大屏BUG修复 · 来源：我的日报/2026-12.md · 12.29',
      }),
    ).toBe('来源：我的日报/2026-12.md · 12.29');

    // 大小写不一致也能去重并保留原大小写尾巴
    expect(
      getTaskSecondaryPreview({
        title: 'BI大屏BUG修复',
        note: 'bi大屏bug修复：排查图表接口超时\n补充监控告警',
      }),
    ).toBe('排查图表接口超时 · 补充监控告警');

    // 副文本前段是主标题的截断前缀 + 分隔符 -> 剔除前段，保留后续元信息
    expect(
      getTaskSecondaryPreview({
        title: 'BI大屏BUG修复与回归验证',
        note: 'BI大屏BUG修复 · 来源：我的日报/2026-12.md',
      }),
    ).toBe('来源：我的日报/2026-12.md');

    // 高重合前缀 + 中文标点分隔
    expect(
      getTaskSecondaryPreview({
        title: '排查数据看板接口超时问题并补监控',
        note: '排查数据看板接口超时问题，先查慢查询日志',
      }),
    ).toBe('先查慢查询日志');

    // 剔除重复主标题与分隔符后无剩余有效信息 -> 返回空串
    expect(
      getTaskSecondaryPreview({
        title: 'BI大屏BUG修复',
        note: 'BI大屏BUG修复 ·  ',
      }),
    ).toBe('');
    expect(
      getTaskSecondaryPreview({
        title: 'BI大屏BUG修复与上线',
        note: 'BI大屏BUG修复',
      }),
    ).toBe('');

    // 短词无分隔符的真正不同正文不被误截
    expect(
      getTaskSecondaryPreview({
        title: '复盘',
        note: '复盘本周发布流程并整理改进清单',
      }),
    ).toBe('复盘本周发布流程并整理改进清单');
  });

  it('builds fields preserving trailing whitespace during live editing and trimming on submit', () => {
    const live = buildTaskFieldsFromContent('跟进接口 ', undefined, false);
    expect(live.title).toBe('跟进接口');
    expect(live.note).toBe('跟进接口 ');

    const submitted = buildTaskFieldsFromContent('  跟进接口\n细节  ', undefined, true);
    expect(submitted.title).toBe('跟进接口');
    expect(submitted.note).toBe('跟进接口\n细节');

    expect(getTaskDisplayTitle({ title: '', note: '', attachments: [] }, 'zh')).toBe('未命名待办');
  });
});
