import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import {
  SEGMENTED_SPRING_OMEGA,
  stepCriticallyDampedSpring,
} from '@/domain/bottomWaveNav';

export interface LiquidSegmentedOption<T extends string> {
  key: T;
  label: string;
}

export interface LiquidSegmentedProps<T extends string> {
  value: T | null;
  options: ReadonlyArray<LiquidSegmentedOption<T>>;
  onChange: (key: T) => void;
  ariaLabel: string;
  /** 语义角色：页面视图切换用 tablist/tab，设置项用 group/aria-pressed */
  role?: 'tablist' | 'group';
  disabled?: boolean;
  /** 已选中项再次点击时是否忽略回调（默认 false） */
  ignoreActiveClick?: boolean;
  /** 尺寸档位：默认 md，紧凑四档可用 sm */
  size?: 'sm' | 'md';
}

/** 检测系统是否开启减弱动态效果无障碍偏好 */
function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 全圆角液态胶囊分段切换器：
 * - 外层轨道与内部滑块均采用 border-radius: 999px 全圆角胶囊造型；
 * - 独立绝对定位滑块 `.m-seg-thumb` 由解析式临界阻尼弹簧（omega = 13.5 rad/s）直接驱动 GPU
 *   `translate3d` + 速度微拉伸 `scaleX = 1 + min(0.06, |vel| / 4200)`，零超调、零卡顿、不丢点击；
 * - 全部颜色由 CSS 变量 --accent / --field / --surface / --hairline / --text-3 动态派生，
 *   完整适配深浅双极性、5 档强调色、11 套诗意皮肤及 pure-print 墨水屏退化。
 */
export function LiquidSegmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  role = 'group',
  disabled = false,
  ignoreActiveClick = false,
  size = 'md',
}: LiquidSegmentedProps<T>) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);

  const count = Math.max(1, options.length);
  const activeIndex = useMemo(
    () => (value === null ? -1 : options.findIndex((opt) => opt.key === value)),
    [options, value],
  );

  const motionRef = useRef({
    initialized: false,
    slotWidth: 0,
    x: 0,
    targetX: 0,
    velocity: 0,
    activeIndex,
    count,
    rafId: 0,
    lastTime: 0,
  });

  const applyThumb = useRef((x: number, slotWidth: number, velocity: number, visible: boolean) => {
    const thumbEl = thumbRef.current;
    if (!thumbEl) return;
    if (!visible || slotWidth <= 0) {
      thumbEl.style.opacity = '0';
      return;
    }
    const stretch = prefersReducedMotion()
      ? 1
      : 1 + Math.min(0.06, Math.abs(velocity) / 4200);
    thumbEl.style.opacity = '1';
    thumbEl.style.width = `${slotWidth.toFixed(2)}px`;
    thumbEl.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0) scaleX(${stretch.toFixed(4)})`;
  }).current;

  /** 测量轨道净宽，并在首帧或尺寸变化（含字号切换）时精准对齐滑块 */
  useLayoutEffect(() => {
    const trackEl = trackRef.current;
    if (!trackEl) return;

    const syncDimensions = () => {
      const rect = trackEl.getBoundingClientRect();
      if (rect.width <= 0) return;
      const state = motionRef.current;
      const slotWidth = rect.width / Math.max(1, state.count);
      const validIndex = state.activeIndex >= 0 ? state.activeIndex : 0;
      const nextTarget = validIndex * slotWidth;
      state.slotWidth = slotWidth;
      state.targetX = nextTarget;

      if (!state.initialized || state.rafId === 0) {
        state.initialized = true;
        state.x = nextTarget;
        state.velocity = 0;
        applyThumb(state.x, slotWidth, 0, state.activeIndex >= 0);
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
  }, [applyThumb]);

  /** 选中项变化时启动临界阻尼弹簧平滑滑动（尊重 prefers-reduced-motion） */
  useEffect(() => {
    const state = motionRef.current;
    state.activeIndex = activeIndex;
    state.count = count;

    if (activeIndex < 0) {
      if (state.rafId) {
        cancelAnimationFrame(state.rafId);
        state.rafId = 0;
      }
      applyThumb(state.x, state.slotWidth, 0, false);
      return;
    }

    if (state.slotWidth <= 0) {
      const rect = trackRef.current?.getBoundingClientRect();
      if (rect && rect.width > 0) {
        state.slotWidth = rect.width / count;
      }
    }

    const nextTarget = activeIndex * state.slotWidth;
    state.targetX = nextTarget;

    if (!state.initialized || state.slotWidth <= 0) {
      if (state.slotWidth > 0) {
        state.initialized = true;
        state.x = nextTarget;
        state.velocity = 0;
        applyThumb(state.x, state.slotWidth, 0, true);
      }
      return;
    }

    if (prefersReducedMotion()) {
      if (state.rafId) {
        cancelAnimationFrame(state.rafId);
        state.rafId = 0;
      }
      state.x = nextTarget;
      state.velocity = 0;
      applyThumb(state.x, state.slotWidth, 0, true);
      return;
    }

    if (Math.abs(state.targetX - state.x) < 0.05 && Math.abs(state.velocity) < 0.1) {
      state.x = nextTarget;
      state.velocity = 0;
      applyThumb(state.x, state.slotWidth, 0, true);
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
        SEGMENTED_SPRING_OMEGA,
      );
      state.x = next.x;
      state.velocity = next.velocity;

      const settled =
        Math.abs(state.targetX - state.x) < 0.05 && Math.abs(state.velocity) < 0.1;

      if (settled) {
        state.x = state.targetX;
        state.velocity = 0;
        applyThumb(state.x, state.slotWidth, 0, state.activeIndex >= 0);
        state.rafId = 0;
        return;
      }

      applyThumb(state.x, state.slotWidth, state.velocity, state.activeIndex >= 0);
      state.rafId = requestAnimationFrame(tick);
    };

    state.rafId = requestAnimationFrame(tick);
  }, [activeIndex, count, applyThumb]);

  useEffect(() => {
    return () => {
      const state = motionRef.current;
      if (state.rafId) {
        cancelAnimationFrame(state.rafId);
        state.rafId = 0;
      }
    };
  }, []);

  const isTabList = role === 'tablist';

  return (
    <div
      role={role}
      aria-label={ariaLabel}
      className={`m-seg m-seg-${size}${disabled ? ' is-disabled' : ''}`}
    >
      <div
        ref={trackRef}
        className="m-seg-track"
        style={{ gridTemplateColumns: `repeat(${count}, 1fr)` }}
      >
        {/* 独立绝对定位滑块层：临界阻尼弹簧 + 速度微拉伸 */}
        <div ref={thumbRef} aria-hidden="true" className="m-seg-thumb" />

        {options.map((opt) => {
          const active = value === opt.key;
          return (
            <button
              key={opt.key}
              type="button"
              disabled={disabled}
              role={isTabList ? 'tab' : undefined}
              aria-selected={isTabList ? active : undefined}
              aria-pressed={!isTabList ? active : undefined}
              onClick={() => {
                if (disabled) return;
                if (ignoreActiveClick && active) return;
                onChange(opt.key);
              }}
              className={`m-seg-btn${active ? ' is-active' : ''}`}
            >
              <span className="m-seg-btn-label">{opt.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
