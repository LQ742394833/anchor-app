import { useEffect, useRef, useState } from 'react';
import { Check, RefreshCw } from 'lucide-react';
import type { AccentColor, PoeticSkinId, ThemeMode } from '@/domain/types';
import type { FontScale } from '@/app-types';
import { FONT_SCALE_LABEL } from '@/app-types';
import { POETIC_THEMES } from '@/domain/poeticThemes';
import { useWorkbench } from '@/store/workbench';
import {
  checkForAppUpdate,
  formatCurrentVersion,
  isNativeShell,
  openDownloadUrl,
  shouldShowUpdatePrompt,
} from '@/services/updater';

/** 字号档位顺序（小 → 超大） */
const FONT_SCALES: ReadonlyArray<FontScale> = ['sm', 'md', 'lg', 'xl'];

/** 主题选项：浅色 / 深色 / 跟随系统 */
const THEME_OPTIONS: ReadonlyArray<{ key: ThemeMode; label: string }> = [
  { key: 'light', label: '浅色' },
  { key: 'dark', label: '深色' },
  { key: 'system', label: '自动' },
];

/** 5 档强调色（与 PC SettingsView 一致） */
const ACCENTS: ReadonlyArray<{ key: AccentColor; label: string; swatch: string }> = [
  { key: 'brass', label: '黄铜', swatch: 'var(--swatch-brass)' },
  { key: 'blue', label: '系统蓝', swatch: 'var(--swatch-blue)' },
  { key: 'chart', label: '海图蓝', swatch: 'var(--swatch-chart)' },
  { key: 'green', label: '航标绿', swatch: 'var(--swatch-green)' },
  { key: 'graphite', label: '石墨', swatch: 'var(--swatch-graphite)' },
];

/**
 * 外观面板（锚定在顶栏 Aa 按钮下方）：
 * - 主题分段控件：浅色 / 深色 / 自动（仅海月潮生可切换，固定诗境给出提示）；
 * - 诗境皮肤：11 套古典诗境（与 PC tokens.css 完全同源）；
 * - 强调色：5 档（与 PC 一致）；
 * - 字号分段控件：小 / 正常 / 大 / 超大；
 * - 点击面板外部或按 Esc 关闭。
 *
 * 协作对象：`useWorkbench` 的 prefs 与 updatePrefs；App 负责开合状态。
 */
export function AppearancePanel(props: {
  open: boolean;
  onClose: () => void;
  /** 当前生效的明暗极性（诗境为固定极性时用于提示） */
  polarity: 'light' | 'dark';
}) {
  const { open, onClose, polarity } = props;
  const prefs = useWorkbench((s) => s.prefs);
  const updatePrefs = useWorkbench((s) => s.updatePrefs);
  const showToast = useWorkbench((s) => s.showToast);
  const panelRef = useRef<HTMLDivElement | null>(null);
  /** 手动检查更新状态：仅 Android 原生壳可用 */
  const [checking, setChecking] = useState(false);
  const native = isNativeShell();

  /** 手动检查更新：有新版直接跳转下载，无新版给出提示 */
  const handleCheckUpdate = async () => {
    if (checking) return;
    setChecking(true);
    try {
      const res = await checkForAppUpdate();
      if (!shouldShowUpdatePrompt({ available: res.available, version: res.version })) {
        showToast('当前已是最新版本');
        return;
      }
      const url = res.downloadUrl || res.htmlUrl;
      showToast(`发现新版本 v${res.version}，正在打开下载…`);
      await openDownloadUrl(url);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '检查更新失败', 'err');
    } finally {
      setChecking(false);
    }
  };

  // 点击外部区域关闭
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    // 延迟到下一帧再挂监听，避免触发当前那次点击立即关闭
    const timer = setTimeout(() => {
      document.addEventListener('pointerdown', onPointerDown);
      document.addEventListener('keydown', onKeyDown);
    }, 0);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const fixedPolarity = prefs.uiSkin !== 'nautical';

  const selectSkin = (skin: PoeticSkinId) => {
    void updatePrefs({ uiSkin: skin });
  };

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="外观设置"
      className="ap-lg ap-lg-thick ap-fade-in"
      style={{
        position: 'absolute',
        top: 66,
        right: 12,
        zIndex: 45,
        width: 280,
        maxHeight: 'calc(100vh - 180px)',
        overflowY: 'auto',
        padding: 14,
        borderRadius: 16,
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
      }}
    >
      {/* 主题 */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 'calc(12px * var(--fs))',
            fontWeight: 600,
            color: 'var(--text-2)',
          }}
        >
          <span>主题</span>
          {fixedPolarity && (
            <span style={{ fontWeight: 500, color: 'var(--text-3)' }}>
              当前诗境固定{polarity === 'dark' ? '深色' : '浅色'}
            </span>
          )}
        </div>
        <div
          className="ap-lg ap-lg-field"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            padding: 3,
            borderRadius: 11,
            opacity: fixedPolarity ? 0.55 : 1,
          }}
        >
          {THEME_OPTIONS.map((opt) => {
            const active = prefs.theme === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                disabled={fixedPolarity}
                onClick={() => void updatePrefs({ theme: opt.key })}
                className={active ? 'ap-lg ap-lg-lens' : undefined}
                style={{
                  border: 0,
                  background: 'transparent',
                  padding: '6px 0',
                  borderRadius: 8,
                  fontSize: 'calc(12.5px * var(--fs))',
                  fontWeight: 600,
                  cursor: fixedPolarity ? 'default' : 'pointer',
                  color: active ? 'var(--text-1)' : 'var(--text-3)',
                  transition: 'color 160ms var(--ease)',
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 诗境皮肤（11 套） */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 'calc(12px * var(--fs))', fontWeight: 600, color: 'var(--text-2)' }}>
            诗境皮肤
          </span>
          <span style={{ fontSize: 'calc(11.5px * var(--fs))', color: 'var(--text-3)' }}>与 PC 端一致</span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 6 }}>
          {POETIC_THEMES.map((preset) => {
            const active = prefs.uiSkin === preset.id;
            const dark = preset.polarity === 'dark' || (preset.polarity === 'dynamic' && polarity === 'dark');
            const bg = dark ? preset.canvasBgDark : preset.canvasBg;
            const cardBg = dark ? preset.surfaceBgDark : preset.surfaceBg;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={active}
                onClick={() => selectSkin(preset.id)}
                style={{
                  border: active ? '1.5px solid var(--accent)' : '1px solid var(--hairline)',
                  background: 'var(--bg-subtle)',
                  borderRadius: 10,
                  padding: 6,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 7,
                  cursor: 'pointer',
                  textAlign: 'left',
                  minWidth: 0,
                }}
              >
                <span
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: 8,
                    background: bg,
                    border: '1px solid var(--hairline)',
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                  }}
                >
                  <span style={{ width: 10, height: 10, borderRadius: 3, background: cardBg, border: `1px solid ${preset.accent}` }} />
                </span>
                <span
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontSize: 'calc(12px * var(--fs))',
                    fontWeight: active ? 700 : 500,
                    color: active ? 'var(--accent)' : 'var(--text-2)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {preset.nameZh}
                </span>
                {active && <Check size={13} strokeWidth={2.4} style={{ color: 'var(--accent)', flexShrink: 0 }} />}
              </button>
            );
          })}
        </div>
      </div>

      {/* 强调色 */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 'calc(12px * var(--fs))', fontWeight: 600, color: 'var(--text-2)' }}>
            强调色
          </span>
          <span style={{ fontSize: 'calc(11.5px * var(--fs))', color: 'var(--text-3)' }}>
            {prefs.uiSkin === 'nautical' ? '海月潮生生效' : '部分固定诗境使用自带主色'}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingLeft: 2 }}>
          {ACCENTS.map((a) => {
            const active = prefs.uiAccent === a.key;
            return (
              <button
                key={a.key}
                type="button"
                title={a.label}
                aria-label={a.label}
                aria-pressed={active}
                onClick={() => void updatePrefs({ uiAccent: a.key })}
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: '50%',
                  border: 0,
                  background: a.swatch,
                  outline: active ? '2px solid var(--text-1)' : 'none',
                  outlineOffset: 2,
                  cursor: 'pointer',
                  padding: 0,
                }}
              />
            );
          })}
        </div>
      </div>

      {/* 字号 */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 'calc(12px * var(--fs))', fontWeight: 600, color: 'var(--text-2)' }}>
            字号
          </span>
          <span style={{ fontSize: 'calc(11.5px * var(--fs))', color: 'var(--text-3)' }}>
            正文与列表整体缩放
          </span>
        </div>
        <div
          className="ap-lg ap-lg-field"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(4, 1fr)',
            padding: 3,
            borderRadius: 11,
          }}
        >
          {FONT_SCALES.map((scale) => {
            const active = prefs.fontScale === scale;
            return (
              <button
                key={scale}
                type="button"
                aria-pressed={active}
                onClick={() => void updatePrefs({ fontScale: scale })}
                className={active ? 'ap-lg ap-lg-lens' : undefined}
                style={{
                  border: 0,
                  background: 'transparent',
                  padding: '6px 0',
                  borderRadius: 8,
                  fontSize: 'calc(12.5px * var(--fs))',
                  fontWeight: 600,
                  cursor: 'pointer',
                  color: active ? 'var(--text-1)' : 'var(--text-3)',
                  transition: 'color 160ms var(--ease)',
                }}
              >
                {FONT_SCALE_LABEL[scale]}
              </button>
            );
          })}
        </div>
      </div>

      {/* 版本与更新：原生壳可手动检查 GitHub Release，PWA 由 Service Worker 自动更新 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          fontSize: 'calc(11.5px * var(--fs))',
          color: 'var(--text-3)',
          borderTop: '0.5px solid var(--hairline-soft)',
          paddingTop: 10,
        }}
      >
        <span>当前版本 {formatCurrentVersion()}</span>
        {native && (
          <button
            type="button"
            onClick={() => void handleCheckUpdate()}
            disabled={checking}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              border: '0.5px solid var(--hairline)',
              background: 'transparent',
              borderRadius: 9,
              padding: '4px 8px',
              fontSize: 'calc(11.5px * var(--fs))',
              fontWeight: 600,
              color: 'var(--text-2)',
              cursor: checking ? 'default' : 'pointer',
              opacity: checking ? 0.6 : 1,
            }}
          >
            <RefreshCw size={12} strokeWidth={2} className={checking ? 'ap-spin' : undefined} />
            {checking ? '检查中' : '检查更新'}
          </button>
        )}
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          fontSize: 'calc(11.5px * var(--fs))',
          color: 'var(--text-3)',
          lineHeight: 1.55,
        }}
      >
        <Check size={13} strokeWidth={2} style={{ flexShrink: 0, color: 'var(--accent)' }} />
        外观与字号仅保存在本机，不随同步写入仓库
      </div>
    </div>
  );
}
