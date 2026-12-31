import { useRef, useState, type ReactNode } from 'react';
import { CalendarClock, Check, RotateCcw } from 'lucide-react';
import { tapHaptic } from '@/lib/haptics';

export interface SwipeableTaskRowProps {
  /** 当前任务是否已完成（控制右滑底衬文案为「完成 / 重开」） */
  done: boolean;
  /** 点击右滑露出的「完成 / 重开」按钮确认后触发 */
  onToggleDone: () => void;
  /** 点击左滑露出的「改期」按钮确认后触发（不传则仅允许右滑） */
  onReschedule?: () => void;
  /** 右滑动作标签覆盖 */
  rightSwipeLabel?: string;
  /** 左滑动作标签覆盖 */
  leftSwipeLabel?: string;
  /** 外层圆角（默认 12，与任务卡片对齐） */
  borderRadius?: number;
  children: ReactNode;
}

const ACTION_WIDTH = 88;
const OPEN_THRESHOLD = 46;
const VERTICAL_UNLOCK_PX = 8;
const HORIZONTAL_LOCK_PX = 10;
const MAX_OFFSET_PX = 116;
const SETTLE_TRANSITION = 'transform 320ms cubic-bezier(0.22, 1, 0.36, 1)';

function isReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isPurePrintSkin(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.skin === 'pure-print';
}

/** 柔和阻尼曲线：0.78× 跟手阻尼 + 超过停靠宽后的橡皮筋缓冲，滑动更沉稳丝滑 */
function applySilkyDrag(raw: number): number {
  const sign = raw < 0 ? -1 : 1;
  const damped = Math.abs(raw) * 0.78;
  if (damped <= ACTION_WIDTH) return sign * damped;
  return sign * Math.min(MAX_OFFSET_PX, ACTION_WIDTH + (damped - ACTION_WIDTH) * 0.22);
}

/**
 * 可复用移动端任务行横向滑动操作抽屉（二次确认防误触）：
 * - 严格方向锁：纵向位移超过 8px 立即放行原生垂直滚动，不与列表滚动冲突；
 * - 仅响应触摸 / 触控笔（pointerType !== 'mouse'），桌面端鼠标点击与选择完全不受影响；
 * - 右滑松手：平滑停靠露出左侧绿色「完成 / 重开」按钮，点击按钮二次确认后执行 onToggleDone；
 * - 左滑松手：平滑停靠露出右侧琥珀色「改期」按钮，点击按钮二次确认后执行 onReschedule；
 * - 展开状态下轻点卡片主体或反向轻划即可丝滑合上，绝不误触发详情或动作；
 * - 完整适配 pure-print 墨水屏退化与 prefers-reduced-motion。
 */
export function SwipeableTaskRow({
  done,
  onToggleDone,
  onReschedule,
  rightSwipeLabel,
  leftSwipeLabel = '改期',
  borderRadius = 12,
  children,
}: SwipeableTaskRowProps) {
  const [openSide, setOpenSide] = useState<'none' | 'left' | 'right'>('none');
  const fgRef = useRef<HTMLDivElement | null>(null);
  const leftBgRef = useRef<HTMLButtonElement | null>(null);
  const rightBgRef = useRef<HTMLButtonElement | null>(null);
  const leftBadgeRef = useRef<HTMLDivElement | null>(null);
  const rightBadgeRef = useRef<HTMLDivElement | null>(null);

  const gestureRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    baseOffset: number;
    lock: 'none' | 'x' | 'y';
    dx: number;
    crossed: boolean;
    purePrint: boolean;
    suppressClickUntil: number;
  }>({
    active: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    baseOffset: 0,
    lock: 'none',
    dx: 0,
    crossed: false,
    purePrint: false,
    suppressClickUntil: 0,
  });

  const paintSwipe = (dx: number, purePrint: boolean) => {
    const fg = fgRef.current;
    const leftBg = leftBgRef.current;
    const rightBg = rightBgRef.current;
    const leftBadge = leftBadgeRef.current;
    const rightBadge = rightBadgeRef.current;

    if (fg) {
      fg.style.transform = `translate3d(${dx.toFixed(1)}px, 0, 0)`;
    }

    const showRight = dx > 1;
    const showLeft = dx < -1 && !!onReschedule;
    const progress = Math.min(1, Math.abs(dx) / ACTION_WIDTH);

    if (leftBg) {
      leftBg.style.opacity = showRight ? Math.min(1, 0.25 + progress * 0.75).toFixed(2) : '0';
      if (purePrint) {
        leftBg.style.background = 'var(--bg-subtle)';
        leftBg.style.color = 'var(--text-1)';
        leftBg.style.boxShadow = 'inset 0 0 0 1px var(--hairline)';
      } else {
        leftBg.style.background = 'var(--status-green)';
        leftBg.style.color = '#ffffff';
        leftBg.style.boxShadow = 'none';
      }
    }
    if (leftBadge) {
      const scale = 0.84 + progress * 0.16;
      leftBadge.style.transform = `scale(${scale.toFixed(3)})`;
    }

    if (rightBg) {
      rightBg.style.opacity = showLeft ? Math.min(1, 0.25 + progress * 0.75).toFixed(2) : '0';
      if (purePrint) {
        rightBg.style.background = 'var(--bg-subtle)';
        rightBg.style.color = 'var(--text-1)';
        rightBg.style.boxShadow = 'inset 0 0 0 1px var(--hairline)';
      } else {
        rightBg.style.background = 'var(--status-orange)';
        rightBg.style.color = '#ffffff';
        rightBg.style.boxShadow = 'none';
      }
    }
    if (rightBadge) {
      const scale = 0.84 + progress * 0.16;
      rightBadge.style.transform = `scale(${scale.toFixed(3)})`;
    }
  };

  const settleTo = (targetSide: 'none' | 'left' | 'right') => {
    const targetX =
      targetSide === 'right'
        ? ACTION_WIDTH
        : targetSide === 'left' && onReschedule
          ? -ACTION_WIDTH
          : 0;
    const fg = fgRef.current;
    const reduced = isReducedMotion();
    if (fg) {
      fg.style.transition = reduced ? 'none' : SETTLE_TRANSITION;
    }
    gestureRef.current.dx = targetX;
    paintSwipe(targetX, isPurePrintSkin());
    setOpenSide(targetX > 0 ? 'right' : targetX < 0 ? 'left' : 'none');
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse') return;
    // 若点击的是已露出的操作按钮，交给按钮自身 onClick 处理，不抢占
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('[data-swipe-action="true"]')) return;

    const g = gestureRef.current;
    g.active = true;
    g.pointerId = e.pointerId;
    g.startX = e.clientX;
    g.startY = e.clientY;
    g.baseOffset = openSide === 'right' ? ACTION_WIDTH : openSide === 'left' ? -ACTION_WIDTH : 0;
    g.lock = 'none';
    g.dx = g.baseOffset;
    g.crossed = openSide !== 'none';
    g.purePrint = isPurePrintSkin();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g.active || e.pointerId !== g.pointerId) return;

    const rawDeltaX = e.clientX - g.startX;
    const rawDeltaY = e.clientY - g.startY;

    if (g.lock === 'none') {
      if (Math.abs(rawDeltaY) > VERTICAL_UNLOCK_PX) {
        g.lock = 'y';
        g.active = false;
        return;
      }
      if (Math.abs(rawDeltaX) > HORIZONTAL_LOCK_PX && Math.abs(rawDeltaX) > Math.abs(rawDeltaY) * 1.25) {
        if (g.baseOffset === 0 && rawDeltaX < 0 && !onReschedule) {
          g.lock = 'y';
          g.active = false;
          return;
        }
        g.lock = 'x';
        if (fgRef.current) fgRef.current.style.transition = 'none';
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // 忽略不支持 pointer capture 的环境
        }
      } else {
        return;
      }
    }

    if (g.lock !== 'x') return;

    const rawTotal = g.baseOffset / 0.78 + rawDeltaX;
    const clampedRaw = !onReschedule && rawTotal < 0 ? 0 : rawTotal;
    const nextDx = applySilkyDrag(clampedRaw);
    g.dx = nextDx;

    const nowCrossed = Math.abs(nextDx) >= OPEN_THRESHOLD;
    if (nowCrossed && !g.crossed) {
      g.crossed = true;
      tapHaptic();
    } else if (!nowCrossed && g.crossed) {
      g.crossed = false;
    }

    paintSwipe(nextDx, g.purePrint);
  };

  const finishGesture = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const g = gestureRef.current;
    if (!g.active || e.pointerId !== g.pointerId) return;
    const wasHorizontal = g.lock === 'x';
    const finalDx = g.dx;
    g.active = false;
    g.pointerId = -1;
    g.lock = 'none';

    if (!wasHorizontal) return;

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // 忽略释放异常
    }

    // 拦截松手后的合成 click，防止滑动操作误触发打开任务详情
    g.suppressClickUntil = Date.now() + 320;

    if (cancelled) {
      settleTo('none');
      return;
    }

    // 松手后仅平滑停靠露出确认按钮，绝不直接触发动作！
    if (finalDx >= OPEN_THRESHOLD) {
      settleTo('right');
    } else if (finalDx <= -OPEN_THRESHOLD && onReschedule) {
      settleTo('left');
    } else {
      settleTo('none');
    }
  };

  const completeText = rightSwipeLabel ?? (done ? '重开' : '完成');

  return (
    <div
      style={{
        position: 'relative',
        flexShrink: 0,
        borderRadius,
        overflow: 'hidden',
        touchAction: 'pan-y',
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => finishGesture(e, false)}
      onPointerCancel={(e) => finishGesture(e, true)}
      onClickCapture={(e) => {
        const targetEl = e.target as HTMLElement | null;
        if (targetEl?.closest('[data-swipe-action="true"]')) return;
        if (Date.now() < gestureRef.current.suppressClickUntil) {
          e.stopPropagation();
          e.preventDefault();
          return;
        }
        // 展开状态下轻点卡片主体先平滑合上，不误开详情
        if (openSide !== 'none') {
          e.stopPropagation();
          e.preventDefault();
          settleTo('none');
        }
      }}
    >
      {/* 左侧操作按钮（右滑停靠露出：点击二次确认完成 / 重开） */}
      <button
        ref={leftBgRef}
        type="button"
        data-swipe-action="true"
        tabIndex={openSide === 'right' ? 0 : -1}
        aria-label={completeText}
        onClick={(e) => {
          e.stopPropagation();
          tapHaptic();
          settleTo('none');
          onToggleDone();
        }}
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          bottom: 0,
          width: ACTION_WIDTH,
          border: 0,
          borderRadius,
          background: 'var(--status-green)',
          color: '#ffffff',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          opacity: 0,
          cursor: 'pointer',
          pointerEvents: openSide === 'right' ? 'auto' : 'none',
          transition: 'opacity 180ms ease',
        }}
      >
        <div
          ref={leftBadgeRef}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            fontSize: 'calc(12.5px * var(--fs))',
            fontWeight: 700,
            transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {done ? <RotateCcw size={15} strokeWidth={2.3} /> : <Check size={16} strokeWidth={2.6} />}
          <span>{completeText}</span>
        </div>
      </button>

      {/* 右侧操作按钮（左滑停靠露出：点击二次确认改期） */}
      {onReschedule && (
        <button
          ref={rightBgRef}
          type="button"
          data-swipe-action="true"
          tabIndex={openSide === 'left' ? 0 : -1}
          aria-label={leftSwipeLabel}
          onClick={(e) => {
            e.stopPropagation();
            tapHaptic();
            settleTo('none');
            onReschedule();
          }}
          style={{
            position: 'absolute',
            right: 0,
            top: 0,
            bottom: 0,
            width: ACTION_WIDTH,
            border: 0,
            borderRadius,
            background: 'var(--status-orange)',
            color: '#ffffff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            opacity: 0,
            cursor: 'pointer',
            pointerEvents: openSide === 'left' ? 'auto' : 'none',
            transition: 'opacity 180ms ease',
          }}
        >
          <div
            ref={rightBadgeRef}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              fontSize: 'calc(12.5px * var(--fs))',
              fontWeight: 700,
              transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          >
            <CalendarClock size={15} strokeWidth={2.2} />
            <span>{leftSwipeLabel}</span>
          </div>
        </button>
      )}

      {/* 前景任务卡片层 */}
      <div
        ref={fgRef}
        style={{
          position: 'relative',
          zIndex: 1,
          willChange: 'transform',
        }}
      >
        {children}
      </div>
    </div>
  );
}
