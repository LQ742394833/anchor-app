import { useEffect, useId, useLayoutEffect, useMemo, useRef, type ComponentType } from 'react';
import type { MobileTab } from '@/app-types';
import {
  BOTTOM_WAVE_BAR_HEIGHT,
  DEFAULT_REPULSION_PX,
  ORB_CY,
  ORB_R,
  SPRING_OMEGA,
  buildBottomTangentConcavePath,
  computeTabCenterX,
  computeTabRepulsionOffsetX,
  stepCriticallyDampedSpring,
} from '@/domain/bottomWaveNav';

export interface BottomWaveNavItem {
  key: MobileTab;
  label: string;
  Icon: ComponentType<{ size?: number; strokeWidth?: number; 'aria-hidden'?: boolean }>;
}

interface BottomWaveNavProps {
  items: ReadonlyArray<BottomWaveNavItem>;
  activeTab: MobileTab;
  onSelect: (key: MobileTab) => void;
}

/** 检测系统是否开启减弱动态效果无障碍偏好 */
function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 纯平海平线贴底 · 三圆弧水波凹湾悬浮球导航栏（方案 1）：
 * - 全宽贴底（62px + safe-area-inset-bottom），顶部海平线纯平无左右圆角；
 * - 悬浮正圆岛直径 52px（向上柔和探出 11px），与毛玻璃凹湾保持 4px 严格同心间隙；
 * - 解析式临界阻尼弹簧（omega = 9.5 rad/s）直接驱动 DOM Refs，零超调、60/120fps 零卡顿；
 * - 5 个页签按钮节点永不重建，选中态仅切换内部图标文字 opacity，由悬浮圆球承接当前页签展示；
 * - 全部颜色由 CSS 变量 --accent / --glass / --surface / --hairline / --text-1 / --text-3 动态派生。
 */
export function BottomWaveNav({ items, activeTab, onSelect }: BottomWaveNavProps) {
  const rawId = useId();
  const gradId = useMemo(
    () => `m-wave-top-grad-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`,
    [rawId],
  );

  const navRef = useRef<HTMLElement | null>(null);
  const glassRef = useRef<HTMLDivElement | null>(null);
  const strokePathRef = useRef<SVGPathElement | null>(null);
  const orbRef = useRef<HTMLDivElement | null>(null);
  const stop1Ref = useRef<SVGStopElement | null>(null);
  const stop2Ref = useRef<SVGStopElement | null>(null);
  const stop3Ref = useRef<SVGStopElement | null>(null);
  const tabInnerRefs = useRef<Array<HTMLSpanElement | null>>([]);

  const activeIndex = useMemo(
    () => Math.max(0, items.findIndex((item) => item.key === activeTab)),
    [items, activeTab],
  );
  const activeItem = items[activeIndex] ?? items[0];

  const motionRef = useRef({
    initialized: false,
    width: 390,
    height: BOTTOM_WAVE_BAR_HEIGHT,
    cx: computeTabCenterX(390, activeIndex, items.length),
    targetCx: computeTabCenterX(390, activeIndex, items.length),
    velocity: 0,
    activeIndex,
    tabCount: items.length,
    rafId: 0,
    lastTime: 0,
  });

  /** 将当前帧几何同步写入毛玻璃 clip-path、顶部弧光描边、渐变高亮与悬浮圆球位姿 */
  const applyGeometry = useRef((cx: number, width: number, height: number, tabCount: number) => {
    const geom = buildBottomTangentConcavePath(width, height, cx, { tabCount });

    const glassEl = glassRef.current;
    if (glassEl) {
      const clip = `path('${geom.clipPath}')`;
      glassEl.style.clipPath = clip;
      glassEl.style.setProperty('-webkit-clip-path', clip);
    }

    const strokeEl = strokePathRef.current;
    if (strokeEl) {
      strokeEl.setAttribute('d', geom.strokePath);
    }

    const orbEl = orbRef.current;
    if (orbEl) {
      const x = geom.cx - ORB_R;
      const y = ORB_CY - ORB_R;
      orbEl.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
    }

    // 顶部弧光渐变高光带实时跟随凹湾中心滑行
    const pctCenter = (geom.cx / Math.max(1, geom.width)) * 100;
    const pctSpread = Math.max(9, (geom.dx / Math.max(1, geom.width)) * 100 * 1.18);
    const leftStop = Math.max(0, pctCenter - pctSpread);
    const rightStop = Math.min(100, pctCenter + pctSpread);
    stop1Ref.current?.setAttribute('offset', `${leftStop.toFixed(2)}%`);
    stop2Ref.current?.setAttribute('offset', `${pctCenter.toFixed(2)}%`);
    stop3Ref.current?.setAttribute('offset', `${rightStop.toFixed(2)}%`);

    // 9px 连续水波排斥微交互：实时驱动各页签内部图标文字水平平滑避让（零 React 重渲染）
    const tabStep = geom.width / Math.max(1, tabCount);
    const reduced = prefersReducedMotion();
    for (let i = 0; i < tabCount; i++) {
      const innerEl = tabInnerRefs.current[i];
      if (!innerEl) continue;
      if (reduced) {
        innerEl.style.transform = 'translate3d(0px, 0, 0)';
        continue;
      }
      const tabCenter = computeTabCenterX(geom.width, i, tabCount);
      const shiftX = computeTabRepulsionOffsetX(
        tabCenter,
        geom.cx,
        tabStep,
        i,
        tabCount,
        DEFAULT_REPULSION_PX,
      );
      innerEl.style.transform = `translate3d(${shiftX.toFixed(2)}px, 0, 0)`;
    }
  }).current;

  /** 测量底栏实际尺寸并在首帧或窗口尺寸变更时无跳变对齐 */
  useLayoutEffect(() => {
    const navEl = navRef.current;
    if (!navEl) return;

    const syncDimensions = () => {
      const rect = navEl.getBoundingClientRect();
      const width = rect.width > 0 ? rect.width : window.innerWidth || 390;
      const height = rect.height > 0 ? rect.height : BOTTOM_WAVE_BAR_HEIGHT;
      const state = motionRef.current;
      const nextTarget = computeTabCenterX(width, state.activeIndex, state.tabCount);
      state.width = width;
      state.height = height;
      state.targetCx = nextTarget;

      if (!state.initialized || state.rafId === 0) {
        state.initialized = true;
        state.cx = nextTarget;
        state.velocity = 0;
        applyGeometry(state.cx, width, height, state.tabCount);
      }
    };

    syncDimensions();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(syncDimensions);
      ro.observe(navEl);
    }
    window.addEventListener('resize', syncDimensions);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', syncDimensions);
    };
  }, [applyGeometry]);

  /** 页签切换时启动解析临界阻尼弹簧动画（尊重 prefers-reduced-motion） */
  useEffect(() => {
    const state = motionRef.current;
    state.activeIndex = activeIndex;
    state.tabCount = items.length;
    const nextTarget = computeTabCenterX(state.width, activeIndex, items.length);
    state.targetCx = nextTarget;

    if (!state.initialized) {
      state.initialized = true;
      state.cx = nextTarget;
      state.velocity = 0;
      applyGeometry(state.cx, state.width, state.height, state.tabCount);
      return;
    }

    if (prefersReducedMotion()) {
      if (state.rafId) {
        cancelAnimationFrame(state.rafId);
        state.rafId = 0;
      }
      state.cx = nextTarget;
      state.velocity = 0;
      applyGeometry(state.cx, state.width, state.height, state.tabCount);
      return;
    }

    if (Math.abs(state.targetCx - state.cx) < 0.05 && Math.abs(state.velocity) < 0.1) {
      state.cx = nextTarget;
      state.velocity = 0;
      applyGeometry(state.cx, state.width, state.height, state.tabCount);
      return;
    }

    if (state.rafId !== 0) {
      // 动画已在运行中，直接复用同一 RAF 循环并由最新 targetCx 接力平滑转向
      return;
    }

    state.lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - state.lastTime) / 1000));
      state.lastTime = now;

      const next = stepCriticallyDampedSpring(
        state.cx,
        state.velocity,
        state.targetCx,
        dt,
        SPRING_OMEGA,
      );
      state.cx = next.x;
      state.velocity = next.velocity;

      const settled =
        Math.abs(state.targetCx - state.cx) < 0.05 && Math.abs(state.velocity) < 0.1;

      if (settled) {
        state.cx = state.targetCx;
        state.velocity = 0;
        applyGeometry(state.cx, state.width, state.height, state.tabCount);
        state.rafId = 0;
        return;
      }

      applyGeometry(state.cx, state.width, state.height, state.tabCount);
      state.rafId = requestAnimationFrame(tick);
    };

    state.rafId = requestAnimationFrame(tick);
  }, [activeIndex, items.length, applyGeometry]);

  /** 组件卸载时清理未结束的动画帧 */
  useEffect(() => {
    return () => {
      const state = motionRef.current;
      if (state.rafId) {
        cancelAnimationFrame(state.rafId);
        state.rafId = 0;
      }
    };
  }, []);

  const ActiveIcon = activeItem?.Icon;

  return (
    <nav ref={navRef} aria-label="主导航" className="m-wave-nav">
      {/* 裁切后的全宽毛玻璃底栏 */}
      <div ref={glassRef} aria-hidden="true" className="m-wave-nav-glass" />

      {/* 仅绘制顶部海平线 + 三圆弧水波凹湾的 1.25px 渐变弧光描边（无左右底方框边） */}
      <svg aria-hidden="true" className="m-wave-nav-svg">
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="var(--m-wave-stroke)" />
            <stop ref={stop1Ref} offset="38%" stopColor="var(--m-wave-stroke)" />
            <stop ref={stop2Ref} offset="50%" stopColor="var(--m-wave-cove-glow)" />
            <stop ref={stop3Ref} offset="62%" stopColor="var(--m-wave-stroke)" />
            <stop offset="100%" stopColor="var(--m-wave-stroke)" />
          </linearGradient>
        </defs>
        <path
          ref={strokePathRef}
          fill="none"
          stroke={`url(#${gradId})`}
          strokeWidth={1.25}
          strokeLinecap="butt"
        />
      </svg>

      {/* 5 等分稳定交互按钮槽位（永不重建节点，选中项仅隐藏视觉内容由悬浮球呈现） */}
      <div className="m-wave-nav-grid">
        {items.map((item, idx) => {
          const active = item.key === activeTab;
          const Icon = item.Icon;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelect(item.key)}
              aria-label={item.label}
              aria-current={active ? 'page' : undefined}
              className="m-wave-nav-btn"
            >
              <span
                ref={(node) => {
                  tabInnerRefs.current[idx] = node;
                }}
                aria-hidden={active || undefined}
                className="m-wave-nav-btn-inner"
                style={{ opacity: active ? 0 : 1 }}
              >
                <Icon size={19} strokeWidth={1.75} aria-hidden />
                <span className="m-wave-nav-label">{item.label}</span>
              </span>
            </button>
          );
        })}
      </div>

      {/* 同心悬浮正圆岛（直径 52px，向上柔和探出 11px，内含当前页签图标 + 10.5px 名称） */}
      {activeItem && ActiveIcon && (
        <div ref={orbRef} aria-hidden="true" className="m-wave-orb">
          <ActiveIcon size={19} strokeWidth={2.25} aria-hidden />
          <span className="m-wave-orb-label">{activeItem.label}</span>
        </div>
      )}
    </nav>
  );
}
