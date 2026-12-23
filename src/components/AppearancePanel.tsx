import { useEffect, useRef } from 'react';
import { Check } from 'lucide-react';
import type { FontScale } from '@/app-types';
import { FONT_SCALE_LABEL } from '@/app-types';
import type { ThemeMode } from '@/domain/types';
import { useWorkbench } from '@/store/workbench';

/** 字号档位顺序（小 → 超大） */
const FONT_SCALES: ReadonlyArray<FontScale> = ['sm', 'md', 'lg', 'xl'];

/** 主题选项：浅色 / 深色 / 跟随系统 */
const THEME_OPTIONS: ReadonlyArray<{ key: ThemeMode; label: string }> = [
  { key: 'light', label: '浅色' },
  { key: 'dark', label: '深色' },
  { key: 'system', label: '自动' },
];

/**
 * 外观面板（锚定在顶栏 Aa 按钮下方）：
 * - 主题分段控件：浅色 / 深色 / 自动；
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
  const panelRef = useRef<HTMLDivElement | null>(null);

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
        width: 268,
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

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          fontSize: 'calc(11.5px * var(--fs))',
          color: 'var(--text-3)',
          lineHeight: 1.55,
          borderTop: '0.5px solid var(--hairline-soft)',
          paddingTop: 10,
        }}
      >
        <Check size={13} strokeWidth={2} style={{ flexShrink: 0, color: 'var(--accent)' }} />
        字号设置仅保存在本机，不随同步写入仓库
      </div>
    </div>
  );
}
