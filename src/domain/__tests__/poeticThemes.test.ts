import { describe, expect, it } from 'vitest';
import {
  applyPoeticAppearanceToRoot,
  getPoeticThemePreset,
  resolveEffectivePolarity,
  resolveEffectiveSkin,
} from '../poeticThemes';

/** 简易 DOM 根节点桩：只记录 dataset 与 lang 赋值 */
function makeRootStub(): { root: HTMLElement; data: Record<string, string> } {
  const data: Record<string, string> = {};
  const root = {
    dataset: new Proxy(data, {
      set(target, key: string, value: string) {
        target[key] = value;
        return true;
      },
    }),
    lang: '',
  } as unknown as HTMLElement;
  return { root, data };
}

describe('domain/poeticThemes 深浅三态优先级（移动端调整）', () => {
  it('显式浅 / 深优先于固定诗境的固有极性', () => {
    // 满船星河固定深色，但用户显式选浅色时应真正生效
    expect(resolveEffectivePolarity('frost-night', 'light', false)).toBe('light');
    // 雨过天青固定浅色，但用户显式选深色时应真正生效
    expect(resolveEffectivePolarity('lapis', 'dark', false)).toBe('dark');
    // 海月潮生为动态诗境，三态都按其值生效
    expect(resolveEffectivePolarity('nautical', 'light', true)).toBe('light');
    expect(resolveEffectivePolarity('nautical', 'dark', false)).toBe('dark');
  });

  it('自动（跟随系统）时固定诗境维持固有极性，仅有动态诗境跟随系统', () => {
    expect(resolveEffectivePolarity('frost-night', 'system', false)).toBe('dark');
    expect(resolveEffectivePolarity('lapis', 'system', true)).toBe('light');
    expect(resolveEffectivePolarity('nautical', 'system', true)).toBe('dark');
    expect(resolveEffectivePolarity('nautical', 'system', false)).toBe('light');
  });

  it('深浅与固定诗境极性相反时回落为通用海图色板，一致时保留原皮肤', () => {
    expect(resolveEffectiveSkin('frost-night', 'dark')).toBe('frost-night');
    expect(resolveEffectiveSkin('frost-night', 'light')).toBe('nautical');
    expect(resolveEffectiveSkin('lapis', 'light')).toBe('lapis');
    expect(resolveEffectiveSkin('lapis', 'dark')).toBe('nautical');
    // 动态诗境不受影响
    expect(resolveEffectiveSkin('nautical', 'light')).toBe('nautical');
    expect(resolveEffectiveSkin('nautical', 'dark')).toBe('nautical');
  });

  it('applyPoeticAppearanceToRoot 把生效皮肤与极性写入根节点', () => {
    const { root, data } = makeRootStub();
    const resolved = applyPoeticAppearanceToRoot(root, {
      uiSkin: 'frost-night',
      theme: 'light',
      uiAccent: 'blue',
      lang: 'zh',
      prefersDark: false,
    });
    expect(resolved).toBe('light');
    // 与固定诗境极性相反 → data-skin 回落为通用海图色板
    expect(data.skin).toBe('nautical');
    expect(data.theme).toBe('light');
    expect(data.accent).toBe('blue');

    const second = makeRootStub();
    applyPoeticAppearanceToRoot(second.root, {
      uiSkin: 'frost-night',
      theme: 'system',
      uiAccent: 'green',
      prefersDark: false,
    });
    expect(second.data.skin).toBe('frost-night');
    expect(second.data.theme).toBe('dark');
  });

  it('十套固定诗境与动态诗境的极性元数据与预设一致', () => {
    expect(getPoeticThemePreset('nautical').polarity).toBe('dynamic');
    expect(getPoeticThemePreset('frost-night').polarity).toBe('dark');
    expect(getPoeticThemePreset('lapis').polarity).toBe('light');
  });
});
