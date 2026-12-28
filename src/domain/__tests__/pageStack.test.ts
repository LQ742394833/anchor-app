import { describe, expect, it } from 'vitest';
import {
  closePage,
  createPageStack,
  handlePopState,
  hasOpenPage,
  pushPage,
} from '../pageStack';

/**
 * 全屏页面栈返回键路由回归（v1.9.6）。
 * 锁定的口径：返回键先关当前页面；程序内关闭留下的 history 记录会被自动跳过，
 * 不会出现「按一次返回没反应」或「关闭旧页把刚开的新页顶掉」。
 */
describe('全屏页面栈返回键路由', () => {
  it('打开页面后返回键关闭栈顶页面', () => {
    const stack = createPageStack();
    const t1 = pushPage(stack);
    expect(hasOpenPage(stack)).toBe(true);

    const action = handlePopState(stack, t1);
    expect(action).toEqual({ kind: 'close', token: t1 });

    closePage(stack, t1);
    expect(hasOpenPage(stack)).toBe(false);
  });

  it('嵌套页面按返回键先关最内层，再关外层', () => {
    const stack = createPageStack();
    const outer = pushPage(stack);
    const inner = pushPage(stack);
    expect(handlePopState(stack, inner)).toEqual({ kind: 'close', token: inner });
    closePage(stack, inner);
    expect(handlePopState(stack, outer)).toEqual({ kind: 'close', token: outer });
  });

  it('命中失效记录但仍有页面存活：返回键关掉当前栈顶页面，不跳过', () => {
    const stack = createPageStack();
    const t1 = pushPage(stack);
    const t2 = pushPage(stack);
    // 程序内关掉栈顶 t2：留下失效记录，t1 仍存活
    expect(closePage(stack, t2)).toBe(true);
    expect(hasOpenPage(stack)).toBe(true);

    // 返回键落在失效的 t2 记录上：用户要的是关掉屏幕上的 t1
    expect(handlePopState(stack, t2)).toEqual({ kind: 'close', token: t1 });
  });

  it('命中失效记录且已无存活页面：跳过并继续退一格，避免按返回没反应', () => {
    const stack = createPageStack();
    const t1 = pushPage(stack);
    closePage(stack, t1);
    expect(hasOpenPage(stack)).toBe(false);

    expect(handlePopState(stack, t1)).toEqual({ kind: 'skip', token: t1 });
    // 再退一格落到应用初始记录 → 交回浏览器
    expect(handlePopState(stack, null)).toEqual({ kind: 'none' });
  });

  it('关闭中间层不影响栈顶，栈顶仍由返回键关闭', () => {
    const stack = createPageStack();
    const t1 = pushPage(stack);
    const t2 = pushPage(stack);
    const t3 = pushPage(stack);
    closePage(stack, t1);
    expect(handlePopState(stack, t3)).toEqual({ kind: 'close', token: t3 });
    closePage(stack, t3);
    expect(handlePopState(stack, t2)).toEqual({ kind: 'close', token: t2 });
  });

  it('落在应用初始记录上返回 none，交回浏览器默认行为', () => {
    const stack = createPageStack();
    expect(handlePopState(stack, null)).toEqual({ kind: 'none' });
    expect(handlePopState(stack, 999)).toEqual({ kind: 'none' });
  });

  it('关闭非栈顶页面时返回 false（无需立刻清理 history）', () => {
    const stack = createPageStack();
    const t1 = pushPage(stack);
    const t2 = pushPage(stack);
    expect(closePage(stack, t1)).toBe(false);
    expect(stack.live).toEqual([t2]);
  });
});
