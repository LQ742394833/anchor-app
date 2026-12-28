import { describe, expect, it } from 'vitest';
import { resolveDrawerMode } from '../drawerMode';

/**
 * 抽屉初始相位口径回归：已有记录默认预览、新建默认编辑。
 * 该口径决定待办/随手记点击后是否直接弹出源码编辑框与软键盘，改动前请先看本测试。
 */
describe('待办/随手记抽屉初始相位', () => {
  it('已存在的待办/随手记默认进入只读预览态', () => {
    expect(resolveDrawerMode(true)).toBe('preview');
  });

  it('新建待办/随手记默认进入编辑态', () => {
    expect(resolveDrawerMode(false)).toBe('edit');
  });
});
