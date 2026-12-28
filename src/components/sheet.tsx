import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import {
  closePage,
  createPageStack,
  handlePopState,
  hasOpenPage,
  pushPage,
} from '@/domain/pageStack';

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

/** 全局页面栈实例：路由规则见 `domain/pageStack.ts`，此处只负责与 DOM / history 对接 */
const pageStack = createPageStack();
/** 页面 token → 关闭回调：popstate 命中栈顶存活页面时调用 */
const pageCloseRegistry = new Map<number, () => void>();
let pagePopListenerBound = false;

/** 有全屏页面打开时给根节点挂 `ap-page-open`，驱动底层页面左移视差 */
function syncPageOpenClass() {
  try {
    document.documentElement.classList.toggle('ap-page-open', hasOpenPage(pageStack));
  } catch {
    // classList 不可用时忽略：只失去视差动效，不影响页面开合
  }
}

/** 注册唯一的 popstate 监听：把系统/浏览器返回键翻译成关闭栈顶页面 */
function ensurePagePopListener() {
  if (pagePopListenerBound) return;
  pagePopListenerBound = true;
  window.addEventListener('popstate', (ev) => {
    const state = (ev as PopStateEvent).state as { __anchorPage?: number } | null;
    const action = handlePopState(pageStack, state?.__anchorPage);
    if (action.kind === 'skip') {
      // 命中已关闭页面的幽灵记录：跳过它，继续向上退一层
      try {
        window.history.back();
      } catch {
        // 回退失败时保持现状，不吞异常也不阻断后续返回
      }
      return;
    }
    if (action.kind === 'close') {
      pageCloseRegistry.get(action.token)?.();
    }
  });
}

/**
 * 全屏页面容器：替代内容型抽屉（待办/随手记/文档/同步/回收站/搜索/设置/知识星球）。
 *
 * 交互约定（v1.9.6，对齐原生页面栈体验）：
 * - 复用 `.ap-page-stack` / `.ap-page-panel` / `.ap-page-scrim` 三类样式：新页面从右侧
 *   `translateX(100% → 0)` 滑入，底层页面同步左移视差并压一层遮罩，`320ms` 统一缓动；
 *   关闭时反向播放，并保持挂载到退场动画结束（`data-closing`）再卸载，避免瞬间闪掉。
 * - 点遮罩不关闭页面（误触代价高，统一由返回/关闭按钮退出）。
 * - 按系统返回键时先关当前页面（见上方全局页面栈说明）。
 * - Portal 挂到 `document.body`：App 根节点下的 `main` 带 `position: relative; z-index: 1`，
 *   就地渲染会被固定底栏遮挡。
 *
 * 协作对象：`TaskEditorDrawer`、`NoteEditorDrawer`、`DocReaderDrawer`、`SyncSheet`、
 * `TrashSheet`、`SearchSheet`、`SettingsSheet`、`KnowledgePlanetSheet`。
 */
export function FullScreenPage(props: {
  open: boolean;
  /** 关闭回调：页面内关闭按钮 / 系统返回键都会走它 */
  onClose?: () => void;
  /** 无障碍标签 */
  label: string;
  /** 退场动画时长（毫秒），与 CSS `.ap-page-panel` 的 320ms 保持一致 */
  exitMs?: number;
  children: ReactNode;
}) {
  const { open, onClose, label, exitMs = 320, children } = props;
  /** `open` 变为 false 后保留挂载一段时间，让退场动画播完再卸载 */
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  /** 最新 onClose 引用：popstate 监听只注册一次，需读到最新回调 */
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // 退场延迟卸载：打开立即挂载；关闭后等动画播完再卸载
  useEffect(() => {
    if (open) {
      setMounted(true);
      setClosing(false);
      return;
    }
    if (!mounted) return;
    setClosing(true);
    const timer = window.setTimeout(() => {
      setMounted(false);
      setClosing(false);
    }, exitMs);
    return () => window.clearTimeout(timer);
  }, [open, mounted, exitMs]);

  // 页面栈：打开时压一条带 token 的 history，关闭时失效该 token（不立即 back，见 domain/pageStack 说明）
  useEffect(() => {
    if (!open) return;
    ensurePagePopListener();
    const token = pushPage(pageStack);
    pageCloseRegistry.set(token, () => onCloseRef.current?.());
    syncPageOpenClass();
    try {
      window.history.pushState({ __anchorPage: token }, '');
    } catch {
      // history 不可用（如受限 WebView）时退化为仅按钮关闭，不阻断页面打开
    }
    return () => {
      const closedTop = closePage(pageStack, token);
      pageCloseRegistry.delete(token);
      syncPageOpenClass();
      if (!closedTop) return;
      // 程序内关闭栈顶页面：把当前 history 记录退回一格（否则下一次返回键会先落在失效记录上）；
      // 放到下一个任务执行：若紧接着又打开新页面（如搜索选中待办），栈顶已不是本 token，
      // 这里就跳过不回退，避免把刚打开的新页面顶掉。
      window.setTimeout(() => {
        try {
          const cur = window.history.state as { __anchorPage?: number } | null;
          if (cur?.__anchorPage === token) window.history.back();
        } catch {
          // history 不可用时跳过
        }
      }, 0);
    };
  }, [open]);

  if (!mounted) return null;

  return createPortal(
    <div
      className="ap-page-stack"
      data-closing={closing ? 'true' : undefined}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="ap-page-scrim" aria-hidden="true" />
      <div className="ap-page-panel">{children}</div>
    </div>,
    document.body,
  );
}

/**
 * 页面头部：左侧返回/关闭，中间标题，右侧主要动作。
 *
 * 标题居中口径（v1.9.7）：用三列网格 `minmax(max-content,1fr) minmax(0,max-content) minmax(max-content,1fr)`，
 * 左右两列平分剩余空间，标题列严格居中且不被两侧按钮宽度差带偏；左右按钮组不参与压缩。
 * 标题过长时中间列先收缩到两侧按钮之间并单行省略（不会压到按钮），与原生 NavigationToolbar 行为一致。
 */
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
        display: 'grid',
        gridTemplateColumns: 'minmax(max-content, 1fr) minmax(0, max-content) minmax(max-content, 1fr)',
        alignItems: 'center',
        gap: 8,
        flexShrink: 0,
        borderBottom: '1px solid var(--hairline-soft)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-start', minWidth: 0 }}>
        {left ?? (
          <button type="button" onClick={onCancel} className="m-iconbtn" aria-label={cancelText} title={cancelText}>
            <X size={16} strokeWidth={2.2} />
          </button>
        )}
      </div>
      <span
        title={title}
        style={{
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
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', minWidth: 0 }}>
        {right ?? <span style={{ minWidth: 36 }} />}
      </div>
    </div>
  );
}
