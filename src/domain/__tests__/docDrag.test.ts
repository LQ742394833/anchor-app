import { describe, expect, it } from 'vitest';
import { dropZoneKey, resolveDropZone } from '../docDrag';

/**
 * 拖拽落点解析单测：
 * 覆盖「目录 vs 文件」「同目录 vs 跨目录」「行内比例边界」三类组合，
 * 确保拖拽判定的行为稳定（尤其是文件拖到目录行不再受上下窄边影响）。
 */
describe('resolveDropZone', () => {
  it('文件拖到目录行：整行都算移入该目录（不再受行内比例影响）', () => {
    for (const ratio of [0.05, 0.2, 0.5, 0.8, 0.95]) {
      const zone = resolveDropZone({
        srcRelPath: 'a.md',
        srcIsDir: false,
        targetRelPath: 'dir',
        targetIsDir: true,
        ratio,
      });
      expect(zone).toEqual({ kind: 'inside', dirRelPath: 'dir' });
    }
  });

  it('目录拖到目录行：上下 20% 为插入线，中间 60% 为移入', () => {
    const base = {
      srcRelPath: 'foo',
      srcIsDir: true,
      targetRelPath: 'bar',
      targetIsDir: true,
    };
    expect(resolveDropZone({ ...base, ratio: 0.1 })).toEqual({
      kind: 'before',
      targetRelPath: 'bar',
      parentDir: '',
    });
    expect(resolveDropZone({ ...base, ratio: 0.5 })).toEqual({ kind: 'inside', dirRelPath: 'bar' });
    expect(resolveDropZone({ ...base, ratio: 0.9 })).toEqual({
      kind: 'after',
      targetRelPath: 'bar',
      parentDir: '',
    });
  });

  it('文件拖到文件行：上下各半区决定插前/插后', () => {
    const base = {
      srcRelPath: 'a.md',
      srcIsDir: false,
      targetRelPath: 'b.md',
      targetIsDir: false,
    };
    expect(resolveDropZone({ ...base, ratio: 0.3 })).toEqual({
      kind: 'before',
      targetRelPath: 'b.md',
      parentDir: '',
    });
    expect(resolveDropZone({ ...base, ratio: 0.7 })).toEqual({
      kind: 'after',
      targetRelPath: 'b.md',
      parentDir: '',
    });
  });

  it('目录拖到同目录文件行：返回 null（目录恒在文件之前，无法相对文件排序）', () => {
    expect(
      resolveDropZone({
        srcRelPath: 'dirA',
        srcIsDir: true,
        targetRelPath: 'note.md',
        targetIsDir: false,
        ratio: 0.5,
      }),
    ).toBeNull();
  });

  it('目录拖到跨目录文件行：移入该文件所在目录', () => {
    expect(
      resolveDropZone({
        srcRelPath: 'dirA',
        srcIsDir: true,
        targetRelPath: 'other/note.md',
        targetIsDir: false,
        ratio: 0.5,
      }),
    ).toEqual({ kind: 'inside', dirRelPath: 'other' });
  });

  it('不能拖进自身子树，也不能拖到自身', () => {
    expect(
      resolveDropZone({
        srcRelPath: 'dirA',
        srcIsDir: true,
        targetRelPath: 'dirA',
        targetIsDir: true,
        ratio: 0.5,
      }),
    ).toBeNull();
    expect(
      resolveDropZone({
        srcRelPath: 'dirA',
        srcIsDir: true,
        targetRelPath: 'dirA/sub',
        targetIsDir: true,
        ratio: 0.5,
      }),
    ).toBeNull();
  });

  it('dropZoneKey 对相同意图返回稳定键，null 返回空串', () => {
    expect(dropZoneKey(null)).toBe('');
    expect(dropZoneKey({ kind: 'inside', dirRelPath: 'a' })).toBe('in:a');
    expect(
      dropZoneKey({ kind: 'before', targetRelPath: 'a/b.md', parentDir: 'a' }),
    ).toBe('before:a/b.md');
  });
});
