import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { MobileTab } from '@/app-types';
import type { BottomWaveNavItem } from '@/components/BottomWaveNav';
import {
  CAPSULE_SPRING_OMEGA,
  stepCriticallyDampedSpring,
} from '@/domain/bottomWaveNav';

interface BottomCapsuleNavProps {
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
 * 悬浮液态玻璃胶囊导航栏（iOS 26 风格 · 模式 2）：
 * - 底部悬浮磨砂胶囊（左右各 14px，底部 10px + safe-area，高度 62px，全圆角，内边距 5px）；
 * - 临界阻尼弹簧（omega = 10.5 rad/s）驱动滑动液态玻璃透镜胶囊，滑行中叠加与速度成比例的横向液态拉伸
 *   scaleX = 1 + min(0.08, |velX| / 3600) 与顶部折射高光；
 * - 全部颜色由 CSS 变量 --accent / --glass / --surface / --hairline / --text-3 动态派生。
 */
export function BottomCapsuleNav({ items, activeTab, onSelect }: BottomCapsuleNavProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const lensRef = useRef<HTMLDivElement | null>(null);

  const activeIndex = useMemo(
    () => Math.max(0, items.findIndex((item) => item.key === activeTab)),
    [items, activeTab],
  );

  const motionRef = useRef({
    initialized: false,
    slotWidth: 68,
    x: 0,
    targetX: 0,
    velocity: 0,
    activeIndex,
    tabCount: items.length,
    rafId: 0,
    lastTime: 0,
  });

  const applyLens = useRef((x: number, slotWidth: number, velocity: number) => {
    const lensEl = lensRef.current;
    if (!lensEl) return;
    const stretch = prefersReducedMotion()
      ? 1
      : 1 + Math.min(0.08, Math.abs(velocity) / 3600);
    lensEl.style.width = `${slotWidth.toFixed(2)}px`;
    lensEl.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0) scaleX(${stretch.toFixed(4)})`;
  }).current;

  /** 测量轨道净宽并在首帧或窗口变更时精准对齐透镜胶囊 */
  useLayoutEffect(() => {
    const trackEl = trackRef.current;
    if (!trackEl) return;

    const syncDimensions = () => {
      const rect = trackEl.getBoundingClientRect();
      const trackWidth = rect.width > 0 ? rect.width : Math.max(240, (window.innerWidth || 390) - 38);
      const state = motionRef.current;
      const slotWidth = trackWidth / Math.max(1, state.tabCount);
      const nextTarget = state.activeIndex * slotWidth;
      state.slotWidth = slotWidth;
      state.targetX = nextTarget;

      if (!state.initialized || state.rafId === 0) {
        state.initialized = true;
        state.x = nextTarget;
        state.velocity = 0;
        applyLens(state.x, slotWidth, 0);
      }
    };

    syncDimensions();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(syncDimensions);
      ro.observe(trackEl);
    }
    window.addEventListener('resize', syncDimensions);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', syncDimensions);
    };
  }, [applyLens]);

  /** 页签切换时以临界阻尼弹簧（omega = 10.5）平滑滑动透镜并施加液态拉伸 */
  useEffect(() => {
    const state = motionRef.current;
    state.activeIndex = activeIndex;
    state.tabCount = items.length;
    const nextTarget = activeIndex * state.slotWidth;
    state.targetX = nextTarget;

    if (!state.initialized) {
      state.initialized = true;
      state.x = nextTarget;
      state.velocity = 0;
      applyLens(state.x, state.slotWidth, 0);
      return;
    }

    if (prefersReducedMotion()) {
      if (state.rafId) {
        cancelAnimationFrame(state.rafId);
        state.rafId = 0;
      }
      state.x = nextTarget;
      state.velocity = 0;
      applyLens(state.x, state.slotWidth, 0);
      return;
    }

    if (Math.abs(state.targetX - state.x) < 0.05 && Math.abs(state.velocity) < 0.1) {
      state.x = nextTarget;
      state.velocity = 0;
      applyLens(state.x, state.slotWidth, 0);
      return;
    }

    if (state.rafId !== 0) {
      return;
    }

    state.lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - state.lastTime) / 1000));
      state.lastTime = now;

      const next = stepCriticallyDampedSpring(
        state.x,
        state.velocity,
        state.targetX,
        dt,
        CAPSULE_SPRING_OMEGA,
      );
      state.x = next.x;
      state.velocity = next.velocity;

      const settled =
        Math.abs(state.targetX - state.x) < 0.05 && Math.abs(state.velocity) < 0.1;

      if (settled) {
        state.x = state.targetX;
        state.velocity = 0;
        applyLens(state.x, state.slotWidth, 0);
        state.rafId = 0;
        return;
      }

      applyLens(state.x, state.slotWidth, state.velocity);
      state.rafId = requestAnimationFrame(tick);
    };

    state.rafId = requestAnimationFrame(tick);
  }, [activeIndex, items.length, applyLens]);

  useEffect(() => {
    return () => {
      const state = motionRef.current;
      if (state.rafId) {
        cancelAnimationFrame(state.rafId);
        state.rafId = 0;
      }
    };
  }, []);

  return (
    <nav aria-label="主导航" className="m-capsule-nav">
      <div ref={trackRef} className="m-capsule-track">
        {/* 滑动液态玻璃透镜胶囊 */}
        <div ref={lensRef} aria-hidden="true" className="m-capsule-lens" />

        {/* 5 等分稳定页签按钮 */}
        <div className="m-capsule-grid">
          {items.map((item) => {
            const active = item.key === activeTab;
            const Icon = item.Icon;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelect(item.key)}
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                className={`m-capsule-btn${active ? ' is-active' : ''}`}
              >
                <span className="m-capsule-btn-inner">
                  <Icon size={19} strokeWidth={active ? 2.25 : 1.75} aria-hidden />
                  <span className="m-capsule-label">{item.label}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
