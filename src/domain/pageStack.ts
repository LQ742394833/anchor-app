/**
 * 全屏页面栈的返回键路由纯函数（v1.9.6）。
 *
 * 背景：PWA 的内容型浮层（待办/随手记/文档/同步/回收站/搜索/设置/知识星球）从底部抽屉
 * 改为全屏页面后，Android 物理返回键 / 浏览器返回键必须先关掉当前页面，而不是直接退出应用。
 *
 * 难点：页面关闭常常紧跟「立刻打开另一个页面」（如全局搜索选中待办），此时异步 `history.back()`
 * 会落在新记录上把新页面顶掉；另外每次 push 都会留下一条记录，程序内关闭后若不清理，
 * 下一次按返回键会先落在失效记录上「没反应」。
 *
 * 解法（由 `components/sheet.tsx` 的 FullScreenPage 调用）：
 * - push 时携带单调递增 token；
 * - 程序内关闭只把 token 标记为失效（stale），等 history 栈顶仍是它时才退一格；
 * - 按返回键（popstate）时，若命中的是失效 token 就自动再退一格跳过，命中存活 token 才真正关页面。
 */
export interface PageStackState {
  /** 当前仍存活的页面 token（按打开顺序，栈顶在末尾） */
  live: number[];
  /** 已被程序内关闭、等待从 history 栈里跳过的失效 token */
  stale: Set<number>;
  /** 下一个可用 token 自增序列 */
  seq: number;
}

/** 创建空页面栈状态 */
export function createPageStack(): PageStackState {
  return { live: [], stale: new Set<number>(), seq: 0 };
}

/** 打开一个全屏页面：分配 token 并入栈 */
export function pushPage(state: PageStackState): number {
  const token = ++state.seq;
  state.live.push(token);
  return token;
}

/**
 * 程序内关闭页面：把 token 从存活栈移除并记为失效。
 * 返回该 token 在栈顶被关闭时是否需要立刻退一格 history（其它情况由返回键兜底跳过）。
 */
export function closePage(state: PageStackState, token: number): boolean {
  const idx = state.live.indexOf(token);
  const wasTop = idx >= 0 && idx === state.live.length - 1;
  if (idx >= 0) state.live.splice(idx, 1);
  state.stale.add(token);
  return wasTop;
}

/**
 * 处理一次系统返回键（popstate）。
 *
 * 路由规则：
 * - 命中的 token 仍存活（或还有页面开着）→ 关掉**当前栈顶存活页面**（用户按返回的意图是关掉
 *   屏幕上正在看的那个页面，而不是被历史记录指针指到的那一个）；
 * - 命中的是失效 token 且已没有任何存活页面 → 返回 `skip`：继续再退一格跳过这条幽灵记录，
 *   避免出现「按返回没反应」；
 * - 命中应用初始记录（无 token）→ 返回 `none`，交回浏览器默认行为。
 */
export type PopStateAction =
  | { kind: 'skip'; token: number }
  | { kind: 'close'; token: number }
  | { kind: 'none' };

export function handlePopState(state: PageStackState, token: number | null | undefined): PopStateAction {
  const hitStale = typeof token === 'number' && state.stale.has(token);
  if (hitStale) state.stale.delete(token!);
  const top = state.live[state.live.length - 1];
  if (top != null) return { kind: 'close', token: top };
  if (hitStale) return { kind: 'skip', token: token! };
  return { kind: 'none' };
}

/** 当前是否有全屏页面打开（用于根节点视差与滚动锁定） */
export function hasOpenPage(state: PageStackState): boolean {
  return state.live.length > 0;
}
