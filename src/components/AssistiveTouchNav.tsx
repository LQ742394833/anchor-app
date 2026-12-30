import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { MobileTab } from '@/app-types';
import type { BottomWaveNavItem } from '@/components/BottomWaveNav';
import { tapHaptic } from '@/lib/haptics';

interface AssistiveTouchNavProps {
  items: ReadonlyArray<BottomWaveNavItem>;
  activeTab: MobileTab;
  onSelect: (key: MobileTab) => void;
}

const BALL_SIZE = 54;
const PILL_W = 11;
const PILL_INSET = 3;
const EDGE_SNAP_ZONE = 48;
const EDGE_REST_INSET = 8;
const DRAG_THRESHOLD_PX = 6;
const TUCK_DELAY_MS = 1100;
const INITIAL_TUCK_DELAY_MS = 1800;
const PANEL_SIZE = 244;
const RADIAL_RADIUS = 80;

type TuckedSide = null | 'left' | 'right';

function getViewportSize(): { vw: number; vh: number } {
  if (typeof window === 'undefined') return { vw: 390, vh: 844 };
  return {
    vw: Math.max(280, window.innerWidth || 390),
    vh: Math.max(480, window.innerHeight || 844),
  };
}

/**
 * 悬浮小白点 + 贴边竖向圆柱变形 + 同源滑飞绽放圆形五宫菜单（模式 3）：
 * - 激活后隐藏底部导航栏释放全屏高度；
 * - 54×54 液态玻璃圆球（内嵌 36×36 强调色内环与当前页签图标），默认停在右下角安全位置（避让 FAB）；
 * - Pointer Events 自由拖拽：移动 <= 6px 视作点击，> 6px 切入零延迟拖拽态（pointerdown 不立即禁用过渡，
 *   保障圆柱 -> 圆点丝滑展开）；松手距左右边 <= 48px 平滑吸附至 8px，静止 ~1.1s 后平滑变形为 11×58px 竖向圆柱；
 * - 点击圆点/圆柱时，244×244 圆形液态玻璃五宫菜单从圆点/圆柱精确视觉中心滑飞绽放至居中，
 *   5 个页签呈五边形（半径 80px，顶部 -90° 起始）26ms 错峰径向舒展，中心 52×52 关闭按钮。
 */
export function AssistiveTouchNav({ items, activeTab, onSelect }: AssistiveTouchNavProps) {
  const ballRef = useRef<HTMLDivElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);

  const activeItem = useMemo(
    () => items.find((item) => item.key === activeTab) ?? items[0],
    [items, activeTab],
  );

  // 五边形径向布局预计算（顶部 -90° 起始，半径 80px，26ms 错峰）
  const radialPositions = useMemo(() => {
    const center = PANEL_SIZE / 2;
    const stepDeg = 360 / Math.max(1, items.length);
    return items.map((_, i) => {
      const rad = ((-90 + i * stepDeg) * Math.PI) / 180;
      return {
        left: center + RADIAL_RADIUS * Math.cos(rad),
        top: center + RADIAL_RADIUS * Math.sin(rad),
        inX: -20 * Math.cos(rad),
        inY: -20 * Math.sin(rad),
        staggerMs: 45 + i * 26,
      };
    });
  }, [items]);

  const stateRef = useRef<{
    x: number;
    y: number;
    tuckedSide: TuckedSide;
    open: boolean;
    dragging: boolean;
    moved: boolean;
    startPX: number;
    startPY: number;
    startX: number;
    startY: number;
    tuckTimer: ReturnType<typeof setTimeout> | null;
    initialized: boolean;
  }>({
    x: 322,
    y: 642,
    tuckedSide: null,
    open: false,
    dragging: false,
    moved: false,
    startPX: 0,
    startPY: 0,
    startX: 322,
    startY: 642,
    tuckTimer: null,
    initialized: false,
  });

  const clearTuckTimer = useCallback(() => {
    if (stateRef.current.tuckTimer !== null) {
      clearTimeout(stateRef.current.tuckTimer);
      stateRef.current.tuckTimer = null;
    }
  }, []);

  /** 将当前坐标、贴边圆柱形态与显隐状态同步写入悬浮球 DOM */
  const applyBallVisual = useCallback(() => {
    const ball = ballRef.current;
    if (!ball) return;
    const st = stateRef.current;
    const { vw } = getViewportSize();

    let renderX = st.x;
    let renderY = st.y;
    if (st.tuckedSide === 'left') {
      renderX = PILL_INSET;
      renderY = st.y - 2; // 54px -> 58px 保持垂直中线对齐
    } else if (st.tuckedSide === 'right') {
      renderX = vw - PILL_W - PILL_INSET;
      renderY = st.y - 2;
    }

    ball.style.left = `${renderX.toFixed(1)}px`;
    ball.style.top = `${renderY.toFixed(1)}px`;
    ball.classList.toggle('is-tucked', st.tuckedSide !== null);
    ball.style.opacity = st.open ? '0' : '';
    ball.style.pointerEvents = st.open ? 'none' : 'auto';
  }, []);

  /** 松手或关闭菜单后：距左右边 <= 48px 先平滑吸附至 8px，静止 ~1.1s 后变形为贴边竖向圆柱 */
  const scheduleAutoTuck = useCallback(
    (delayMs = TUCK_DELAY_MS) => {
      clearTuckTimer();
      const st = stateRef.current;
      if (st.open || st.dragging) return;
      const { vw } = getViewportSize();
      const nearLeft = st.x <= EDGE_SNAP_ZONE;
      const nearRight = vw - (st.x + BALL_SIZE) <= EDGE_SNAP_ZONE;
      if (!nearLeft && !nearRight) {
        st.tuckedSide = null;
        applyBallVisual();
        return;
      }

      st.x = nearLeft ? EDGE_REST_INSET : Math.max(EDGE_REST_INSET, vw - BALL_SIZE - EDGE_REST_INSET);
      st.tuckedSide = null;
      applyBallVisual();

      st.tuckTimer = setTimeout(() => {
        const cur = stateRef.current;
        cur.tuckTimer = null;
        if (cur.open || cur.dragging) return;
        cur.tuckedSide = nearLeft ? 'left' : 'right';
        applyBallVisual();
      }, delayMs);
    },
    [applyBallVisual, clearTuckTimer],
  );

  /** 打开或收起圆形五宫菜单：精确从圆点/圆柱当前视觉中心滑飞绽放并沿原路缩回 */
  const toggleMenu = useCallback(
    (open: boolean) => {
      const st = stateRef.current;
      const scrim = scrimRef.current;
      const panel = panelRef.current;
      const ball = ballRef.current;
      if (!scrim || !panel) return;

      st.open = open;
      setMenuOpen(open);
      clearTuckTimer();

      const { vw, vh } = getViewportSize();

      // 计算发射/回收锚点：打开时优先取实时渲染中心（兼容圆柱展开中途），关闭时指向恢复后的圆球中心
      let visualCenterX = st.x + BALL_SIZE / 2;
      let visualCenterY = st.y + BALL_SIZE / 2;
      if (open && ball) {
        const rect = ball.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          visualCenterX = rect.left + rect.width / 2;
          visualCenterY = rect.top + rect.height / 2;
        } else if (st.tuckedSide === 'left') {
          visualCenterX = PILL_INSET + PILL_W / 2;
        } else if (st.tuckedSide === 'right') {
          visualCenterX = vw - PILL_INSET - PILL_W / 2;
        }
      }

      const targetLeft = Math.max(16, Math.min(vw - PANEL_SIZE - 16, (vw - PANEL_SIZE) / 2));
      const desiredTop = visualCenterY - PANEL_SIZE / 2;
      const targetTop = Math.max(96, Math.min(vh - PANEL_SIZE - 56, desiredTop));

      const fromX = visualCenterX - (targetLeft + PANEL_SIZE / 2);
      const fromY = visualCenterY - (targetTop + PANEL_SIZE / 2);

      if (open) {
        panel.style.left = `${targetLeft.toFixed(1)}px`;
        panel.style.top = `${targetTop.toFixed(1)}px`;
        panel.style.setProperty('--from-x', `${fromX.toFixed(1)}px`);
        panel.style.setProperty('--from-y', `${fromY.toFixed(1)}px`);
        // 强制提交首帧，确保从悬浮球/圆柱精确中心平滑飞出绽放
        void panel.offsetWidth;
        scrim.classList.add('is-open');
        panel.classList.add('is-open');
      } else {
        panel.style.setProperty('--from-x', `${fromX.toFixed(1)}px`);
        panel.style.setProperty('--from-y', `${fromY.toFixed(1)}px`);
        scrim.classList.remove('is-open');
        panel.classList.remove('is-open');
        scheduleAutoTuck(TUCK_DELAY_MS);
      }

      applyBallVisual();
    },
    [applyBallVisual, clearTuckTimer, scheduleAutoTuck],
  );

  /** 首帧定位右下角安全停泊位（避开页面右下角 FAB）并响应视口尺寸变化 */
  useLayoutEffect(() => {
    const st = stateRef.current;
    const { vw, vh } = getViewportSize();

    if (!st.initialized) {
      st.initialized = true;
      st.x = Math.max(EDGE_REST_INSET, vw - BALL_SIZE - 14);
      st.y = Math.max(88, vh - BALL_SIZE - 148);
      applyBallVisual();
      scheduleAutoTuck(INITIAL_TUCK_DELAY_MS);
    }

    const onResize = () => {
      const { vw: nextW, vh: nextH } = getViewportSize();
      const cur = stateRef.current;
      if (cur.tuckedSide === 'right') {
        cur.x = Math.max(EDGE_REST_INSET, nextW - BALL_SIZE - EDGE_REST_INSET);
      } else if (cur.tuckedSide === 'left') {
        cur.x = EDGE_REST_INSET;
      } else {
        cur.x = Math.max(4, Math.min(nextW - BALL_SIZE - 4, cur.x));
      }
      cur.y = Math.max(64, Math.min(nextH - BALL_SIZE - 24, cur.y));
      applyBallVisual();
    };

    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, [applyBallVisual, scheduleAutoTuck]);

  /** Escape 键收起圆形菜单，卸载时清理定时器 */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && stateRef.current.open) {
        toggleMenu(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      clearTuckTimer();
    };
  }, [clearTuckTimer, toggleMenu]);

  /** Pointer Events 拖拽与点击：pointerdown 不立即禁用过渡，保障圆柱 -> 圆点平滑过渡 */
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    clearTuckTimer();

    const st = stateRef.current;
    const { vw } = getViewportSize();
    const wasTucked = st.tuckedSide !== null;
    if (st.tuckedSide === 'left') {
      st.x = EDGE_REST_INSET;
    } else if (st.tuckedSide === 'right') {
      st.x = Math.max(EDGE_REST_INSET, vw - BALL_SIZE - EDGE_REST_INSET);
    }
    st.tuckedSide = null;
    st.dragging = true;
    st.moved = false;
    st.startPX = e.clientX;
    st.startPY = e.clientY;
    st.startX = st.x;
    st.startY = st.y;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 部分测试环境不支持 pointer capture，静默忽略
    }

    if (wasTucked) {
      applyBallVisual();
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = stateRef.current;
    if (!st.dragging) return;
    const dx = e.clientX - st.startPX;
    const dy = e.clientY - st.startPY;

    if (!st.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
      st.moved = true;
      ballRef.current?.classList.add('is-dragging');
    }
    if (!st.moved) return;

    const { vw, vh } = getViewportSize();
    st.x = Math.max(4, Math.min(vw - BALL_SIZE - 4, st.startX + dx));
    st.y = Math.max(64, Math.min(vh - BALL_SIZE - 24, st.startY + dy));
    applyBallVisual();
  };

  const finishPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = stateRef.current;
    if (!st.dragging) return;
    st.dragging = false;
    ballRef.current?.classList.remove('is-dragging');
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // 忽略释放异常
    }

    if (!st.moved) {
      tapHaptic();
      toggleMenu(!st.open);
    } else {
      scheduleAutoTuck(TUCK_DELAY_MS);
    }
  };

  const handleSelectRadialTab = (key: MobileTab) => {
    tapHaptic();
    onSelect(key);
    toggleMenu(false);
  };

  const ActiveIcon = activeItem?.Icon;

  return (
    <div className="m-assistive-root" aria-label="悬浮导航">
      {/* 半透明磨砂遮罩 */}
      <div
        ref={scrimRef}
        className="m-assistive-scrim"
        aria-hidden={!menuOpen}
        onClick={() => toggleMenu(false)}
      />

      {/* 244×244 圆形液态玻璃五宫径向菜单 */}
      <div
        ref={panelRef}
        role="dialog"
        aria-label="主导航菜单"
        aria-hidden={!menuOpen}
        className="m-assistive-panel"
      >
        {items.map((item, idx) => {
          const pos = radialPositions[idx];
          const active = item.key === activeTab;
          const Icon = item.Icon;
          return (
            <button
              key={item.key}
              type="button"
              tabIndex={menuOpen ? 0 : -1}
              onClick={() => handleSelectRadialTab(item.key)}
              aria-label={item.label}
              aria-current={active ? 'page' : undefined}
              className={`m-assistive-item${active ? ' is-active' : ''}`}
              style={
                {
                  left: `${pos.left.toFixed(1)}px`,
                  top: `${pos.top.toFixed(1)}px`,
                  '--in-x': `${pos.inX.toFixed(1)}px`,
                  '--in-y': `${pos.inY.toFixed(1)}px`,
                  '--stagger': `${pos.staggerMs}ms`,
                } as React.CSSProperties
              }
            >
              <Icon size={19} strokeWidth={active ? 2.25 : 1.85} aria-hidden />
              <span className="m-assistive-item-label">{item.label}</span>
            </button>
          );
        })}

        {/* 中心 52×52 关闭按钮 */}
        <button
          type="button"
          tabIndex={menuOpen ? 0 : -1}
          onClick={() => toggleMenu(false)}
          aria-label="收起导航菜单"
          title="收起导航菜单"
          className="m-assistive-center"
        >
          <X size={18} strokeWidth={2.2} aria-hidden />
        </button>
      </div>

      {/* 54×54 可拖拽悬浮小白点（贴边自动液态变形为 11×58px 竖向圆柱） */}
      <div
        ref={ballRef}
        role="button"
        tabIndex={0}
        aria-label={`打开导航菜单（当前：${activeItem?.label ?? ''}）`}
        aria-expanded={menuOpen}
        className="m-assistive-ball"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={finishPointer}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            tapHaptic();
            toggleMenu(!stateRef.current.open);
          }
        }}
      >
        <div className="m-assistive-ring" aria-hidden="true">
          {ActiveIcon && <ActiveIcon size={19} strokeWidth={2.1} aria-hidden />}
        </div>
        <div className="m-assistive-pill-bar" aria-hidden="true" />
      </div>
    </div>
  );
}
