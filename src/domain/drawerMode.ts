/**
 * 待办 / 随手记抽屉的「预览 ↔ 编辑」初始相位策略（v1.9.6 起，双端一致）。
 *
 * 背景：待办与随手记卡片点击后曾经直接打开源码编辑框（textarea + 弹键盘），
 * 但多数点击意图是「看看这条写了什么」。现统一为：
 * - 已存在的记录（有 `id`）默认进入**只读预览态**，正文走 Markdown 渲染；
 * - 新建记录默认进入**编辑态**，直接聚焦输入框。
 *
 * 单独抽成纯函数是为了让两个抽屉共用同一口径，并在单测里锁定该口径
 * （组件层依赖 DOM，vitest 运行在 node 环境，无法直接挂载 React 组件）。
 */
export type DrawerMode = 'preview' | 'edit';

/**
 * 解析抽屉打开时的初始相位。
 * @param hasExistingRecord 是否有已存在的记录（`task != null` / `note != null`）
 */
export function resolveDrawerMode(hasExistingRecord: boolean): DrawerMode {
  return hasExistingRecord ? 'preview' : 'edit';
}
