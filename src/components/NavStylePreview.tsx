import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Lightbulb,
  X,
} from 'lucide-react';
import type { NavStyle } from '@/app-types';
import {
  CAPSULE_SPRING_OMEGA,
  SPRING_OMEGA,
  buildBottomTangentConcavePath,
  computeTabCenterX,
  computeTabRepulsionOffsetX,
  stepCriticallyDampedSpring,
} from '@/domain/bottomWaveNav';
import { tapHaptic } from '@/lib/haptics';

interface NavStylePreviewProps {
  navStyle: NavStyle;
}

const PREVIEW_TABS = [
  { key: 'tasks', label: '待办', Icon: CheckCircle2 },
  { key: 'schedule', label: '日程', Icon: CalendarDays },
  { key: 'knowledge', label: '知识库', Icon: BookOpen },
  { key: 'notes', label: '随手记', Icon: Lightbulb },
  { key: 'review', label: '复盘', Icon: BarChart3 },
] as const;

const PREVIEW_CAPTIONS: Record<NavStyle, string> = {
  wave: '贴底纯平海平线 + 真·三圆弧发光凹湾 + 邻项水波排斥，点上方任意页签即可体验手感。',
  capsule: '底部悬浮液态玻璃胶囊 + 临界阻尼弹性透镜滑块，点上方任意页签即可体验手感。',
  assistive: '隐藏底栏释放全屏纵向空间，拖近左右边缘自动收拢为竖向圆柱，轻点绽放双环星轨五宫菜单。',
};

/** 预览画布内缩比例后的水波凹湾几何常量（保持与主底栏完全同构的三圆弧外切关系） */
const MINI_BAR_H = 54;
const MINI_ORB_R = 20;
const MINI_COVE_GAP = 3.2;
const MINI_R1 = MINI_ORB_R + MINI_COVE_GAP; // 23.2
const MINI_R2 = 15.5;
const MINI_ORB_CY = 11.5; // 向上柔和探出 8.5px
const MINI_REPULSION_PX = 7;

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 设置页「导航样式」正下方的实时可交互预览卡（高度 200px）：
 * - 微弱航海等高线背景 + 模拟内容占位卡（悬浮球模式自动多展示 1 条体现全屏增益）；
 * - wave：真实三圆弧 G1 相切凹湾 + clip-path + SVG 渐变发光弧线 + 临界阻尼弹簧悬浮球 + 邻项水波排斥；
 * - capsule：底部悬浮磨砂胶囊 + 临界阻尼弹簧弹性滑动透镜（含速度微拉伸）；
 * - assistive：左侧 9×42px 贴边竖向圆柱 + 右下角迷你悬浮球 + 中央双环圆形五宫菜单示意，均可点选体验。
 */
export function NavStylePreview({ navStyle }: NavStylePreviewProps) {
  const rawId = useId();
  const gradId = useMemo(
    () => `m-preview-wave-grad-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`,
    [rawId],
  );

  const [previewIdx, setPreviewIdx] = useState(2);

  // Wave 预览 DOM Refs
  const stageRef = useRef<HTMLDivElement | null>(null);
  const waveGlassRef = useRef<HTMLDivElement | null>(null);
  const waveSvgRef = useRef<SVGSVGElement | null>(null);
  const waveStrokeRef = useRef<SVGPathElement | null>(null);
  const waveOrbRef = useRef<HTMLDivElement | null>(null);
  const stop1Ref = useRef<SVGStopElement | null>(null);
  const stop2Ref = useRef<SVGStopElement | null>(null);
  const stop3Ref = useRef<SVGStopElement | null>(null);
  const waveTabInnerRefs = useRef<Array<HTMLSpanElement | null>>([]);

  // Capsule 预览 DOM Refs
  const capTrackRef = useRef<HTMLDivElement | null>(null);
  const capLensRef = useRef<HTMLDivElement | null>(null);

  const waveMotionRef = useRef({
    initialized: false,
    width: 320,
    cx: 160,
    targetCx: 160,
    velocity: 0,
    activeIdx: previewIdx,
    rafId: 0,
    lastTime: 0,
  });

  const capMotionRef = useRef({
    initialized: false,
    slotWidth: 56,
    x: 0,
    targetX: 0,
    velocity: 0,
    activeIdx: previewIdx,
    rafId: 0,
    lastTime: 0,
  });

  /** 将真实三圆弧凹湾、弧光渐变、40px 迷你圆球与 7px 邻项排斥同步写入 DOM */
  const applyWaveFrame = useRef((cx: number, width: number) => {
    const tabCount = PREVIEW_TABS.length;
    const geom = buildBottomTangentConcavePath(width, MINI_BAR_H, cx, {
      tabCount,
      r1: MINI_R1,
      r2: MINI_R2,
      cy: MINI_ORB_CY,
      edgeMargin: 1.5,
    });

    const glassEl = waveGlassRef.current;
    if (glassEl) {
      const clip = `path('${geom.clipPath}')`;
      glassEl.style.clipPath = clip;
      glassEl.style.setProperty('-webkit-clip-path', clip);
    }

    const svgEl = waveSvgRef.current;
    if (svgEl) {
      svgEl.setAttribute('viewBox', `0 0 ${geom.width} ${MINI_BAR_H}`);
    }

    waveStrokeRef.current?.setAttribute('d', geom.strokePath);

    const orbEl = waveOrbRef.current;
    if (orbEl) {
      const x = geom.cx - MINI_ORB_R;
      const y = MINI_ORB_CY - MINI_ORB_R;
      orbEl.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
    }

    const pctCenter = (geom.cx / Math.max(1, geom.width)) * 100;
    const pctSpread = Math.max(11, (geom.dx / Math.max(1, geom.width)) * 100 * 1.2);
    stop1Ref.current?.setAttribute('offset', `${Math.max(0, pctCenter - pctSpread).toFixed(2)}%`);
    stop2Ref.current?.setAttribute('offset', `${pctCenter.toFixed(2)}%`);
    stop3Ref.current?.setAttribute('offset', `${Math.min(100, pctCenter + pctSpread).toFixed(2)}%`);

    const tabStep = geom.width / tabCount;
    const reduced = prefersReducedMotion();
    for (let i = 0; i < tabCount; i++) {
      const innerEl = waveTabInnerRefs.current[i];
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
        MINI_REPULSION_PX,
      );
      innerEl.style.transform = `translate3d(${shiftX.toFixed(2)}px, 0, 0)`;
    }
  }).current;

  /** 将胶囊预览滑动透镜位姿与液态微拉伸同步写入 DOM */
  const applyCapsuleFrame = useRef((x: number, slotWidth: number, velocity: number) => {
    const lensEl = capLensRef.current;
    if (!lensEl || slotWidth <= 0) return;
    const stretch = prefersReducedMotion()
      ? 1
      : 1 + Math.min(0.08, Math.abs(velocity) / 3600);
    lensEl.style.width = `${slotWidth.toFixed(2)}px`;
    lensEl.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0) scaleX(${stretch.toFixed(4)})`;
  }).current;

  /** 测量预览画布宽度并对齐当前模式的初始帧 */
  useLayoutEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;

    const syncAll = () => {
      const stageWidth = stageEl.getBoundingClientRect().width;
      if (stageWidth > 0) {
        const wm = waveMotionRef.current;
        wm.width = stageWidth;
        const target = computeTabCenterX(stageWidth, wm.activeIdx, PREVIEW_TABS.length);
        wm.targetCx = target;
        if (!wm.initialized || wm.rafId === 0) {
          wm.initialized = true;
          wm.cx = target;
          wm.velocity = 0;
          if (navStyle === 'wave') {
            applyWaveFrame(wm.cx, stageWidth);
          }
        }
      }

      const capTrack = capTrackRef.current;
      if (capTrack) {
        const trackW = capTrack.getBoundingClientRect().width;
        if (trackW > 0) {
          const cm = capMotionRef.current;
          const slotW = trackW / PREVIEW_TABS.length;
          const target = cm.activeIdx * slotW;
          cm.slotWidth = slotW;
          cm.targetX = target;
          if (!cm.initialized || cm.rafId === 0) {
            cm.initialized = true;
            cm.x = target;
            cm.velocity = 0;
            if (navStyle === 'capsule') {
              applyCapsuleFrame(cm.x, slotW, 0);
            }
          }
        }
      }
    };

    syncAll();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(syncAll);
      ro.observe(stageEl);
    }
    window.addEventListener('resize', syncAll);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', syncAll);
    };
  }, [navStyle, applyWaveFrame, applyCapsuleFrame]);

  /** 驱动 wave 预览的临界阻尼弹簧 */
  useEffect(() => {
    const wm = waveMotionRef.current;
    wm.activeIdx = previewIdx;
    if (navStyle !== 'wave') {
      if (wm.rafId) {
        cancelAnimationFrame(wm.rafId);
        wm.rafId = 0;
      }
      return;
    }

    const stageW = stageRef.current?.getBoundingClientRect().width || wm.width;
    wm.width = stageW;
    const target = computeTabCenterX(stageW, previewIdx, PREVIEW_TABS.length);
    wm.targetCx = target;

    if (!wm.initialized || prefersReducedMotion()) {
      if (wm.rafId) {
        cancelAnimationFrame(wm.rafId);
        wm.rafId = 0;
      }
      wm.initialized = true;
      wm.cx = target;
      wm.velocity = 0;
      applyWaveFrame(wm.cx, wm.width);
      return;
    }

    if (Math.abs(wm.targetCx - wm.cx) < 0.05 && Math.abs(wm.velocity) < 0.1) {
      wm.cx = target;
      wm.velocity = 0;
      applyWaveFrame(wm.cx, wm.width);
      return;
    }

    if (wm.rafId !== 0) return;
    wm.lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - wm.lastTime) / 1000));
      wm.lastTime = now;
      const next = stepCriticallyDampedSpring(wm.cx, wm.velocity, wm.targetCx, dt, SPRING_OMEGA);
      wm.cx = next.x;
      wm.velocity = next.velocity;

      if (Math.abs(wm.targetCx - wm.cx) < 0.05 && Math.abs(wm.velocity) < 0.1) {
        wm.cx = wm.targetCx;
        wm.velocity = 0;
        applyWaveFrame(wm.cx, wm.width);
        wm.rafId = 0;
        return;
      }

      applyWaveFrame(wm.cx, wm.width);
      wm.rafId = requestAnimationFrame(tick);
    };

    wm.rafId = requestAnimationFrame(tick);
  }, [navStyle, previewIdx, applyWaveFrame]);

  /** 驱动 capsule 预览的临界阻尼弹簧 */
  useEffect(() => {
    const cm = capMotionRef.current;
    cm.activeIdx = previewIdx;
    if (navStyle !== 'capsule') {
      if (cm.rafId) {
        cancelAnimationFrame(cm.rafId);
        cm.rafId = 0;
      }
      return;
    }

    const trackW = capTrackRef.current?.getBoundingClientRect().width || cm.slotWidth * PREVIEW_TABS.length;
    const slotW = trackW / PREVIEW_TABS.length;
    cm.slotWidth = slotW;
    const target = previewIdx * slotW;
    cm.targetX = target;

    if (!cm.initialized || prefersReducedMotion()) {
      if (cm.rafId) {
        cancelAnimationFrame(cm.rafId);
        cm.rafId = 0;
      }
      cm.initialized = true;
      cm.x = target;
      cm.velocity = 0;
      applyCapsuleFrame(cm.x, slotW, 0);
      return;
    }

    if (Math.abs(cm.targetX - cm.x) < 0.05 && Math.abs(cm.velocity) < 0.1) {
      cm.x = target;
      cm.velocity = 0;
      applyCapsuleFrame(cm.x, slotW, 0);
      return;
    }

    if (cm.rafId !== 0) return;
    cm.lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - cm.lastTime) / 1000));
      cm.lastTime = now;
      const next = stepCriticallyDampedSpring(
        cm.x,
        cm.velocity,
        cm.targetX,
        dt,
        CAPSULE_SPRING_OMEGA,
      );
      cm.x = next.x;
      cm.velocity = next.velocity;

      if (Math.abs(cm.targetX - cm.x) < 0.05 && Math.abs(cm.velocity) < 0.1) {
        cm.x = cm.targetX;
        cm.velocity = 0;
        applyCapsuleFrame(cm.x, cm.slotWidth, 0);
        cm.rafId = 0;
        return;
      }

      applyCapsuleFrame(cm.x, cm.slotWidth, cm.velocity);
      cm.rafId = requestAnimationFrame(tick);
    };

    cm.rafId = requestAnimationFrame(tick);
  }, [navStyle, previewIdx, applyCapsuleFrame]);

  /** 卸载清理动画帧 */
  useEffect(() => {
    return () => {
      if (waveMotionRef.current.rafId) {
        cancelAnimationFrame(waveMotionRef.current.rafId);
        waveMotionRef.current.rafId = 0;
      }
      if (capMotionRef.current.rafId) {
        cancelAnimationFrame(capMotionRef.current.rafId);
        capMotionRef.current.rafId = 0;
      }
    };
  }, []);

  const handleSelectPreview = (idx: number) => {
    if (idx !== previewIdx) {
      tapHaptic();
      setPreviewIdx(idx);
    }
  };

  const activeTab = PREVIEW_TABS[previewIdx] ?? PREVIEW_TABS[2];
  const ActiveIcon = activeTab.Icon;

  // 悬浮球预览中央迷你五宫位置（圆盘 118×118，中心 59，五边形半径 38px）
  const miniPentagon = useMemo(() => {
    const center = 59;
    const radius = 38;
    return PREVIEW_TABS.map((t, i) => {
      const rad = ((-90 + i * 72) * Math.PI) / 180;
      return {
        ...t,
        idx: i,
        left: center + radius * Math.cos(rad),
        top: center + radius * Math.sin(rad),
      };
    });
  }, []);

  return (
    <div className="m-preview-wrap">
      <div
        ref={stageRef}
        className="m-preview-stage"
        aria-label="导航样式实时交互预览"
      >
        {/* 微弱航海等高线背景 */}
        <svg className="m-preview-contour" viewBox="0 0 360 200" preserveAspectRatio="xMidYMid slice" fill="none" aria-hidden="true">
          <g stroke="var(--contour-color)" strokeWidth="1.2">
            <ellipse cx="64" cy="36" rx="46" ry="30" />
            <ellipse cx="64" cy="36" rx="84" ry="54" />
            <ellipse cx="64" cy="36" rx="124" ry="80" />
            <ellipse cx="308" cy="144" rx="48" ry="32" />
            <ellipse cx="308" cy="144" rx="88" ry="58" />
            <ellipse cx="308" cy="144" rx="130" ry="86" />
          </g>
        </svg>

        {/* 模拟内容占位卡（悬浮球模式多展示 1 条，直观呈现释放的纵向阅读空间） */}
        <div className="m-preview-cards" aria-hidden="true">
          <div className="m-preview-card" style={{ width: '100%', opacity: 0.82 }}>
            <span className="m-preview-card-dot" />
            <span className="m-preview-card-line" style={{ width: '58%' }} />
          </div>
          <div className="m-preview-card" style={{ width: '82%', opacity: 0.62 }}>
            <span className="m-preview-card-dot" style={{ opacity: 0.6 }} />
            <span className="m-preview-card-line" style={{ width: '66%' }} />
          </div>
          {navStyle === 'assistive' && (
            <div className="m-preview-card" style={{ width: '68%', opacity: 0.45 }}>
              <span className="m-preview-card-dot" style={{ opacity: 0.45 }} />
              <span className="m-preview-card-line" style={{ width: '52%' }} />
            </div>
          )}
        </div>

        {/* 模式 1：真·三圆弧水波凹湾实时可交互预览 */}
        {navStyle === 'wave' && (
          <div className="m-preview-wave">
            <div ref={waveGlassRef} aria-hidden="true" className="m-preview-wave-glass" />
            <svg ref={waveSvgRef} aria-hidden="true" className="m-preview-wave-svg">
              <defs>
                <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="var(--m-wave-stroke)" />
                  <stop ref={stop1Ref} offset="36%" stopColor="var(--m-wave-stroke)" />
                  <stop ref={stop2Ref} offset="50%" stopColor="var(--m-wave-cove-glow)" />
                  <stop ref={stop3Ref} offset="64%" stopColor="var(--m-wave-stroke)" />
                  <stop offset="100%" stopColor="var(--m-wave-stroke)" />
                </linearGradient>
              </defs>
              <path
                ref={waveStrokeRef}
                fill="none"
                stroke={`url(#${gradId})`}
                strokeWidth={1.25}
                strokeLinecap="butt"
              />
            </svg>
            <div className="m-preview-wave-grid">
              {PREVIEW_TABS.map((item, idx) => {
                const active = idx === previewIdx;
                const Icon = item.Icon;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => handleSelectPreview(idx)}
                    aria-label={`预览切换至${item.label}`}
                    aria-pressed={active}
                    className="m-preview-wave-btn"
                  >
                    <span
                      ref={(node) => {
                        waveTabInnerRefs.current[idx] = node;
                      }}
                      className="m-preview-wave-btn-inner"
                      style={{ opacity: active ? 0 : 1 }}
                    >
                      <Icon size={14} strokeWidth={1.8} aria-hidden />
                      <span>{item.label}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <div ref={waveOrbRef} aria-hidden="true" className="m-preview-wave-orb">
              <ActiveIcon size={14} strokeWidth={2.2} aria-hidden />
              <span>{activeTab.label}</span>
            </div>
          </div>
        )}

        {/* 模式 2：悬浮液态玻璃胶囊实时可交互预览 */}
        {navStyle === 'capsule' && (
          <div className="m-preview-capsule">
            <div ref={capTrackRef} className="m-preview-capsule-track">
              <div ref={capLensRef} aria-hidden="true" className="m-preview-capsule-lens" />
              <div className="m-preview-capsule-grid">
                {PREVIEW_TABS.map((item, idx) => {
                  const active = idx === previewIdx;
                  const Icon = item.Icon;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => handleSelectPreview(idx)}
                      aria-label={`预览切换至${item.label}`}
                      aria-pressed={active}
                      className={`m-preview-capsule-btn${active ? ' is-active' : ''}`}
                    >
                      <Icon size={14} strokeWidth={active ? 2.2 : 1.75} aria-hidden />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* 模式 3：悬浮球 + 左侧 9×42 贴边圆柱 + 中央双环五宫菜单 + 右下角迷你球 */}
        {navStyle === 'assistive' && (
          <div className="m-preview-assistive">
            {/* 左侧边缘 9×42px 竖向圆柱示意 */}
            <div className="m-preview-assistive-pill" aria-hidden="true">
              <span className="m-preview-assistive-pill-bar" />
            </div>

            {/* 中央圆形双环五宫菜单示意（可点击体验高亮） */}
            <div className="m-preview-assistive-disc">
              <svg className="m-preview-assistive-rings" viewBox="0 0 118 118" fill="none" aria-hidden="true">
                <circle cx="59" cy="59" r="56" stroke="var(--accent)" strokeWidth="1.2" opacity="0.46" />
                <circle cx="59" cy="59" r="19" stroke="var(--accent)" strokeWidth="1" opacity="0.38" />
              </svg>
              {miniPentagon.map((item) => {
                const active = item.idx === previewIdx;
                const Icon = item.Icon;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => handleSelectPreview(item.idx)}
                    aria-label={`预览选中${item.label}`}
                    aria-pressed={active}
                    className={`m-preview-assistive-node${active ? ' is-active' : ''}`}
                    style={{ left: `${item.left.toFixed(1)}px`, top: `${item.top.toFixed(1)}px` }}
                  >
                    <Icon size={13} strokeWidth={active ? 2.25 : 1.85} aria-hidden />
                  </button>
                );
              })}
              <span className="m-preview-assistive-hub" aria-hidden="true">
                <X size={11} strokeWidth={2.2} />
              </span>
            </div>

            {/* 右下角迷你悬浮球示意（点击轮换当前预览页签） */}
            <button
              type="button"
              onClick={() => handleSelectPreview((previewIdx + 1) % PREVIEW_TABS.length)}
              aria-label="点击切换悬浮球预览图标"
              className="m-preview-assistive-ball"
            >
              <span className="m-preview-assistive-ball-ring">
                <ActiveIcon size={13} strokeWidth={2.2} aria-hidden />
              </span>
            </button>
          </div>
        )}
      </div>

      <p className="m-preview-caption">{PREVIEW_CAPTIONS[navStyle]}</p>
    </div>
  );
}
