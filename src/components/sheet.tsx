import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * 通用底部抽屉容器：负责遮罩、点击遮罩关闭、iOS 安全区与液态玻璃面板。
 * 任务抽屉 / 随手记抽屉 / 同步设置 / 全局搜索 / 文档阅读共用。
 *
 * 采用 Portal 直接挂到 document.body：App 根节点下的 `main` 因 `.ap-contour-bg > *`
 * 规则带有 `position: relative; z-index: 1`，形成独立层叠上下文，会使就地渲染的抽屉
 * 被 fixed 底栏（z-index: 30）遮挡；挂到 body 后抽屉稳定处于最顶层。
 */
export function BottomSheet(props: {
  open: boolean;
  onClose: () => void;
  /** 面板最大高度，如 '92%' */
  maxHeight?: string;
  /** 是否使用满屏搜索样式（内边距更小、圆角 20） */
  compact?: boolean;
  /**
   * 配合 compact 使用：面板高度随内容自适应，不撑满屏幕。
   * 适合「新建 / 操作菜单」这类只有几行动作的面板；满屏列表（如搜索）保持 false。
   */
  autoHeight?: boolean;
  /** 无障碍标题 */
  label: string;
  children: ReactNode;
}) {
  const { open, onClose, maxHeight = '92%', compact = false, autoHeight = false, label, children } = props;
  if (!open) return null;
  return createPortal(
    <div
      className="ap-fade-in"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 50,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
        background: 'var(--backdrop-mask)',
        padding: compact ? '12px 12px 16px' : undefined,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="ap-lg ap-lg-thick ap-sheet-in"
        style={{
          maxHeight,
          borderRadius: compact ? 20 : '20px 20px 0 0',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          borderBottom: compact ? undefined : 0,
          borderLeft: compact ? undefined : 0,
          borderRight: compact ? undefined : 0,
          // 满屏列表撑满剩余高度；autoHeight 时按内容收缩，避免出现大片空白
          ...(compact ? (autoHeight ? { flex: '0 0 auto' } : { flex: 1, maxHeight: '100%' }) : {}),
          ...(compact && autoHeight ? { maxHeight } : {}),
        }}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** 抽屉头部：左侧取消/关闭，中间标题，右侧主要动作 */
export function SheetHeader(props: {
  title: string;
  onCancel?: () => void;
  cancelText?: string;
  left?: ReactNode;
  right?: ReactNode;
}) {
  const { title, onCancel, cancelText = '取消', left, right } = props;
  return (
    <div
      style={{
        padding: '12px 16px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        flexShrink: 0,
        borderBottom: '1px solid var(--hairline-soft)',
      }}
    >
      {/* 左右按钮组不参与压缩（flexShrink:0），标题过长时只压缩标题并单行省略，避免按钮被挤扁 */}
      <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
        {left ?? (
          <button
            type="button"
            onClick={onCancel}
            className="ap-tap"
            style={{ padding: '4px 8px', fontSize: 'calc(14px * var(--fs))', color: 'var(--text-2)' }}
          >
            {cancelText}
          </button>
        )}
      </div>
      <span
        title={title}
        style={{
          flex: '1 1 auto',
          minWidth: 0,
          textAlign: 'center',
          fontSize: 'calc(15px * var(--fs))',
          fontWeight: 600,
          color: 'var(--text-1)',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {title}
      </span>
      <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
        {right ?? <span style={{ minWidth: 44 }} />}
      </div>
    </div>
  );
}
