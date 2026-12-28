import { createPortal } from 'react-dom';
import { useWorkbench } from '@/store/workbench';

/**
 * 全局 Toast：实色高对比反色条，不叠玻璃（对齐 PC MobileApp）。
 * 错误态使用红色底白字；带 action（如「撤销」）时允许点击并阻止穿透。
 *
 * 层级约定（v1.9.6）：Toast 90+ > 确认框 80 > 底部抽屉 50 > 全屏页面 48。
 * Toast 与确认框都用 Portal 挂到 body，避免被 App 根节点的 `isolation: isolate` 困在底层。
 */
export function Toast() {
  const toast = useWorkbench((s) => s.toast);
  const dismissToast = useWorkbench((s) => s.dismissToast);
  if (!toast) return null;
  const isErr = toast.tone === 'err';
  const hasAction = !!toast.action;
  // v1.9.6：Toast 改为 Portal 挂到 body。
  // 原因：App 根节点 `.ap-contour-bg` 带 `isolation: isolate`，其内部 z-index 全部被限制在该层叠上下文内；
  // 全屏页面（z-index 48）与底部抽屉（z-index 50）挂在 body 下，会盖住原来留在根节点里的 Toast，
  // 导致页面内保存 / 删除 / 清除缓存等提示看不到。
  return createPortal(
    <div
      role="status"
      aria-live="polite"
      className="ap-fade-in"
      style={{
        position: 'fixed',
        top: 'calc(64px + env(safe-area-inset-top, 0px))',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 95,
        maxWidth: '86vw',
        padding: hasAction ? '6px 8px 6px 14px' : '8px 14px',
        borderRadius: 12,
        fontSize: 'calc(13px * var(--fs))',
        fontWeight: 500,
        color: isErr ? '#FFFFFF' : 'var(--toast-fg)',
        background: isErr ? 'var(--status-red)' : 'var(--toast-bg)',
        boxShadow: 'var(--shadow-modal)',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 10,
        minWidth: 0,
        pointerEvents: hasAction ? 'auto' : 'none',
      }}
    >
      <span
        style={{
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {toast.text}
      </span>
      {toast.action && (
        <button
          type="button"
          onClick={() => {
            const fn = toast.action?.onClick;
            dismissToast();
            fn?.();
          }}
          className="ap-tap"
          style={{
            flexShrink: 0,
            padding: '4px 10px',
            borderRadius: 8,
            border: 0,
            background: isErr ? 'rgba(255,255,255,0.22)' : 'var(--accent)',
            color: isErr ? '#FFFFFF' : 'var(--accent-ink)',
            fontSize: 'calc(12.5px * var(--fs))',
            fontWeight: 600,
            cursor: 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          {toast.action.label}
        </button>
      )}
    </div>,
    document.body,
  );
}
