import { useRef, type ReactNode } from 'react';
import { CalendarClock, Check, RotateCcw } from 'lucide-react';
import { tapHaptic } from '@/lib/haptics';

export interface SwipeableTaskRowProps {
  /** 当前任务是否已完成（控制右滑底衬文案为「完成 / 重开」） */
  done: boolean;
  /** 右滑超过阈值（> 64px）松手触发 */
  onToggleDone: () => void;
  /** 左滑超过阈值（< -64px）松手触发（不传则仅允许右滑） */
  onReschedule?: () => void;
  /** 右滑动作标签覆盖 */
  rightSwipeLabel?: string;
  /** 左滑动作标签覆盖 */
  leftSwipeLabel?: string;
  /** 外层圆角（默认 12，与任务卡片对齐） */
  borderRadius?: number;
  children: ReactNode;
}

const SWIPE_THRESHOLD = 64;
const VERTICAL_UNLOCK_PX = 8;
const HORIZONTAL_LOCK_PX = 10;
const MAX_OFFSET_PX = 104;
const RETURN_TRANSITION = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';

function isReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isPurePrintSkin(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.skin === 'pure-print';
}

/** 超过阈值后施加柔和橡皮筋阻尼 */
function applyRubberBand(raw: number): number {
  const sign = raw < 0 ? -1 : 1;
  const abs = Math.abs(raw);
  if (abs <= 76) return raw;
  return sign * Math.min(MAX_OFFSET_PX, 76 + (abs - 76) * 0.28);
}

/**
 * 可复用移动端任务行横向滑动手势容器：
 * - 严格方向锁：纵向位移超过 8px 立即放行原生垂直滚动，不与列表滚动冲突；
 * - 仅响应触摸 / 触控笔（pointerType !== 'mouse'），桌面端鼠标点击与选择完全不受影响；
 * - 右滑 > 64px：露出左侧绿色「完成 / 重开」操作底衬，过阈值震动一次，松手触发 onToggleDone；
 * - 左滑 < -64px：露出右侧琥珀色「改期」操作底衬，过阈值震动一次，松手触发 onReschedule；
 * - 拖拽全程直接操作 DOM Ref，零 React 逐帧重渲染，松手 220ms 平滑回位；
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
  const fgRef = useRef<HTMLDivElement | null>(null);
  const leftBgRef = useRef<HTMLDivElement | null>(null);
  const rightBgRef = useRef<HTMLDivElement | null>(null);
  const leftBadgeRef = useRef<HTMLDivElement | null>(null);
  const rightBadgeRef = useRef<HTMLDivElement | null>(null);

  const gestureRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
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
    const progress = Math.min(1, Math.abs(dx) / SWIPE_THRESHOLD);
    const ready = Math.abs(dx) >= SWIPE_THRESHOLD;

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
      const scale = ready ? 1.08 : 0.86 + progress * 0.14;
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
      const scale = ready ? 1.08 : 0.86 + progress * 0.14;
      rightBadge.style.transform = `scale(${scale.toFixed(3)})`;
    }
  };

  const resetSwipe = () => {
    const fg = fgRef.current;
    const reduced = isReducedMotion();
    if (fg) {
      fg.style.transition = reduced ? 'none' : RETURN_TRANSITION;
      fg.style.transform = 'translate3d(0px, 0, 0)';
    }
    if (leftBgRef.current) leftBgRef.current.style.opacity = '0';
    if (rightBgRef.current) rightBgRef.current.style.opacity = '0';
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // 桌面端鼠标点击与框选不受横向滑动拦截影响
    if (e.pointerType === 'mouse') return;
    const g = gestureRef.current;
    g.active = true;
    g.pointerId = e.pointerId;
    g.startX = e.clientX;
    g.startY = e.clientY;
    g.lock = 'none';
    g.dx = 0;
    g.crossed = false;
    g.purePrint = isPurePrintSkin();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g.active || e.pointerId !== g.pointerId) return;

    const rawDx = e.clientX - g.startX;
    const rawDy = e.clientY - g.startY;

    if (g.lock === 'none') {
      // 严格方向锁：纵向滚动超过 8px 立即放行垂直滚动
      if (Math.abs(rawDy) > VERTICAL_UNLOCK_PX) {
        g.lock = 'y';
        g.active = false;
        return;
      }
      if (Math.abs(rawDx) > HORIZONTAL_LOCK_PX && Math.abs(rawDx) > Math.abs(rawDy) * 1.25) {
        // 若未配置左滑回调且向左滑，不抢占手势
        if (rawDx < 0 && !onReschedule) {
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

    const clampedRaw = !onReschedule && rawDx < 0 ? 0 : rawDx;
    const nextDx = applyRubberBand(clampedRaw);
    g.dx = nextDx;

    const nowCrossed = Math.abs(nextDx) >= SWIPE_THRESHOLD;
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
    g.dx = 0;
    g.crossed = false;

    if (!wasHorizontal) return;

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // 忽略释放异常
    }

    // 拦截松手后的合成 click，防止滑动操作误触发打开任务详情抽屉
    g.suppressClickUntil = Date.now() + 320;
    resetSwipe();

    if (cancelled) return;
    if (finalDx > SWIPE_THRESHOLD) {
      onToggleDone();
    } else if (finalDx < -SWIPE_THRESHOLD && onReschedule) {
      onReschedule();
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
        if (Date.now() < gestureRef.current.suppressClickUntil) {
          e.stopPropagation();
          e.preventDefault();
        }
      }}
    >
      {/* 左侧操作底衬（右滑露出：绿色完成 / 重开） */}
      <div
        ref={leftBgRef}
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          borderRadius,
          background: 'var(--status-green)',
          color: '#ffffff',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-start',
          paddingLeft: 16,
          opacity: 0,
          pointerEvents: 'none',
          transition: 'opacity 140ms ease',
        }}
      >
        <div
          ref={leftBadgeRef}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            fontSize: 'calc(12.5px * var(--fs))',
            fontWeight: 700,
            transition: 'transform 140ms var(--ease)',
          }}
        >
          {done ? <RotateCcw size={15} strokeWidth={2.3} /> : <Check size={16} strokeWidth={2.6} />}
          <span>{completeText}</span>
        </div>
      </div>

      {/* 右侧操作底衬（左滑露出：琥珀色改期） */}
      {onReschedule && (
        <div
          ref={rightBgRef}
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius,
            background: 'var(--status-orange)',
            color: '#ffffff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            paddingRight: 16,
            opacity: 0,
            pointerEvents: 'none',
            transition: 'opacity 140ms ease',
          }}
        >
          <div
            ref={rightBadgeRef}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              fontSize: 'calc(12.5px * var(--fs))',
              fontWeight: 700,
              transition: 'transform 140ms var(--ease)',
            }}
          >
            <span>{leftSwipeLabel}</span>
            <CalendarClock size={15} strokeWidth={2.2} />
          </div>
        </div>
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
