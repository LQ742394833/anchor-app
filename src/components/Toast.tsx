import { useWorkbench } from '@/store/workbench';

/**
 * 全局 Toast：实色高对比反色条，不叠玻璃（对齐 PC MobileApp）。
 * 错误态使用红色底白字。
 */
export function Toast() {
  const toast = useWorkbench((s) => s.toast);
  if (!toast) return null;
  const isErr = toast.tone === 'err';
  return (
    <div
      role="status"
      aria-live="polite"
      className="ap-fade-in"
      style={{
        position: 'absolute',
        top: 'calc(64px + env(safe-area-inset-top, 0px))',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 90,
        maxWidth: '86vw',
        padding: '8px 14px',
        borderRadius: 12,
        fontSize: 'calc(13px * var(--fs))',
        fontWeight: 500,
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        pointerEvents: 'none',
        background: isErr ? 'var(--status-red)' : 'var(--toast-bg)',
        color: isErr ? '#FFFFFF' : 'var(--toast-fg)',
        boxShadow: 'var(--shadow-modal)',
      }}
    >
      {toast.text}
    </div>
  );
}
