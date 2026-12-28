import { createPortal } from 'react-dom';

/**
 * 轻量二次确认弹窗：用于删除待办 / 删除随手记 / 清除本地数据等不可逆操作。
 *
 * v1.9.6：改为 Portal 挂到 `document.body` + `position: fixed`。
 * 原因：App 根节点 `.ap-contour-bg` 带 `isolation: isolate`，其内部的 z-index 只在自身层叠上下文内生效；
 * 全屏页面（body 下 z-index 48）与底部抽屉（z-index 50）会盖住留在根节点里的确认框，
 * 导致「删除 / 清除缓存」弹确认时用户看不到确认框。挂到 body 后稳定位于页面之上、Toast（95）之下。
 */
export function ConfirmDialog(props: {
  open: boolean;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const {
    open,
    title,
    message,
    confirmText = '确认',
    cancelText = '取消',
    danger = false,
    onConfirm,
    onCancel,
  } = props;
  if (!open) return null;

  return createPortal(
    <div
      className="ap-fade-in"
      onClick={onCancel}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 80,
        display: 'grid',
        placeItems: 'center',
        padding: '0 28px',
        background: 'var(--backdrop-mask)',
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="ap-lg ap-lg-thick"
        style={{
          width: '100%',
          maxWidth: 320,
          borderRadius: 18,
          padding: '18px 18px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <div style={{ fontSize: 'calc(15.5px * var(--fs))', fontWeight: 700, color: 'var(--text-1)' }}>{title}</div>
        <div style={{ fontSize: 'calc(13px * var(--fs))', lineHeight: 1.65, color: 'var(--text-2)' }}>{message}</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 8 }}>
          <button
            type="button"
            className="ap-btn"
            onClick={onCancel}
            style={{
              border: 0,
              padding: '10px 0',
              borderRadius: 10,
              fontSize: 'calc(13.5px * var(--fs))',
              fontWeight: 600,
              background: 'var(--bg-subtle)',
              color: 'var(--text-1)',
              cursor: 'pointer',
            }}
          >
            {cancelText}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            style={{
              border: 0,
              padding: '10px 0',
              borderRadius: 10,
              fontSize: 'calc(13.5px * var(--fs))',
              fontWeight: 600,
              cursor: 'pointer',
              background: danger ? 'var(--status-red)' : 'var(--accent)',
              color: danger ? '#FFFFFF' : 'var(--accent-ink)',
            }}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
