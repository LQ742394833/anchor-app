import { applyPoeticAppearanceToRoot } from '@/domain/poeticThemes';
import type { UiPrefs } from '@/app-types';

/**
 * 将界面偏好（诗境 / 深浅 / 强调色 / 语言 / 字号档位）挂载到文档根节点：
 * - 复用 PC 端 `applyPoeticAppearanceToRoot`（双属性正交：data-theme + data-skin）；
 * - 字号档位写入 `data-font`，供 app.css 中的 `html[data-font=...]` 覆盖 `--fs`；
 * - 返回最终生效的明暗极性，供需要区分的图标（太阳/月亮）使用；
 * - 同时把实色画布底色写入 `--mobile-canvas-bg` 以覆盖 iOS 状态栏/ overscroll 露底。
 */
export function applyPrefsToRoot(prefs: UiPrefs): 'light' | 'dark' {
  const resolved = applyPoeticAppearanceToRoot(document.documentElement, {
    uiSkin: prefs.uiSkin,
    theme: prefs.theme,
    uiAccent: prefs.uiAccent,
    lang: prefs.lang,
  });
  document.documentElement.dataset.font = prefs.fontScale || 'md';
  document.documentElement.dataset.navStyle = prefs.navStyle || 'wave';
  // 同步 meta theme-color，让 iOS Safari 状态栏与页面底色一致
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim();
    if (bg) meta.setAttribute('content', bg);
  }
  return resolved;
}
