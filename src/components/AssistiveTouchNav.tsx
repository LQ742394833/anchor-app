import { startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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

/** 圆形五宫特效舞台常量（256×256 舞台，内嵌 244×244 毛玻璃圆盘 + 双环反向光弧） */
const STAGE_SIZE = 256;
const STAGE_CENTER = STAGE_SIZE / 2; // 128
const OUTER_RING_R = 122;
const INNER_RING_R = 40;
const OUTER_CIRCUMFERENCE = 2 * Math.PI * OUTER_RING_R;
const INNER_CIRCUMFERENCE = 2 * Math.PI * INNER_RING_R;
const RADIAL_RADIUS = 82;
const OPEN_DURATION_MS = 560;
const CLOSE_DURATION_MS = 240;

type TuckedSide = null | 'left' | 'right';

function getViewportSize(): { vw: number; vh: number } {
  if (typeof window === 'undefined') return { vw: 390, vh: 844 };
  return {
    vw: Math.max(280, window.innerWidth || 390),
    vh: Math.max(480, window.innerHeight || 844),
  };
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function easeOutCubic(t: number): number {
  const k = 1 - t;
  return 1 - k * k * k;
}

function easeOutExpo(t: number): number {
  return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
}

/**
 * 悬浮小白点 + 贴边竖向圆柱变形 + 「双环反向光弧 + 星轨螺旋旋出」圆形五宫菜单（模式 3）：
 * - 激活后隐藏底部导航栏释放全屏高度；
 * - 54×54 液态玻璃圆球（内嵌 36×36 强调色内环与当前页签图标），默认停在右下角安全位置（避让 FAB）；
 * - Pointer Events 自由拖拽：移动 <= 6px 视作点击，> 6px 切入零延迟拖拽态（pointerdown 不立即禁用过渡，
 *   保障圆柱 -> 圆点丝滑展开）；松手距左右边 <= 48px 平滑吸附至 8px，静止 ~1.1s 后变形为 11×58px 竖向圆柱；
 * - 展开特效（560ms rAF，零 React 逐帧重渲染）：
 *   1) 外环 r=122 两条强调色发光弧线从 -90° / +90° 顺时针各绘半圆（同步顺转 +42°）；
 *   2) 内环 r=40 两条更细腻发光弧线逆时针反方向各绘半圆（同步逆转 -78°）；
 *   3) 244×244 毛玻璃圆盘在双环汇合中柔和浮现（scale 0.86 -> 1.0）；
 *   4) 5 个页签图标从圆心沿星轨以 -54° -> 0° 螺旋旋出至 82px 五宫落位（scale 0.45 -> 1.0）；
 *   5) 中央 52×52 关闭键（×）伴随 -135° -> 0° 螺旋旋出（scale 0.35 -> 1.0）；
 * - 收起保持利落 240ms 缩放淡出回悬浮球；尊重 prefers-reduced-motion 与 pure-print 墨水屏退化。
 */
export function AssistiveTouchNav({ items, activeTab, onSelect }: AssistiveTouchNavProps) {
  const ballRef = useRef<HTMLDivElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const auraRef = useRef<HTMLDivElement | null>(null);
  const orbitRef = useRef<HTMLDivElement | null>(null);
  const innerOrbitRef = useRef<HTMLDivElement | null>(null);
  const discRef = useRef<HTMLDivElement | null>(null);
  const outerArc1Ref = useRef<SVGCircleElement | null>(null);
  const outerArc2Ref = useRef<SVGCircleElement | null>(null);
  const innerArc1Ref = useRef<SVGCircleElement | null>(null);
  const innerArc2Ref = useRef<SVGCircleElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const centerBtnRef = useRef<HTMLButtonElement | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);

  const activeItem = useMemo(
    () => items.find((item) => item.key === activeTab) ?? items[0],
    [items, activeTab],
  );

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
    stageLeft: number;
    stageTop: number;
    fxRafId: number;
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
    stageLeft: 67,
    stageTop: 294,
    fxRafId: 0,
    tuckTimer: null,
    initialized: false,
  });

  const clearTuckTimer = useCallback(() => {
    if (stateRef.current.tuckTimer !== null) {
      clearTimeout(stateRef.current.tuckTimer);
      stateRef.current.tuckTimer = null;
    }
  }, []);

  const cancelFxRaf = useCallback(() => {
    if (stateRef.current.fxRafId) {
      cancelAnimationFrame(stateRef.current.fxRafId);
      stateRef.current.fxRafId = 0;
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

  /** 按归一化进度 t ∈ [0, 1] 渲染「双环反向光弧 + 星轨螺旋旋出」单帧 */
  const renderOpenFrame = useCallback(
    (t: number) => {
      const p = easeOutCubic(t);
      const halfOuter = OUTER_CIRCUMFERENCE * 0.5;
      const halfInner = INNER_CIRCUMFERENCE * 0.5;

      // 1) 外环 r=122：两条弧线从 -90° / 90° 顺时针各绘半圆，同步整体顺转 +42°
      const outerOp = t < 0.84 ? 0.94 : 0.94 - ((t - 0.84) / 0.16) * 0.42;
      const outerOffset = (OUTER_CIRCUMFERENCE - halfOuter * p).toFixed(2);
      const outerRot = 42 * p;
      const arc1 = outerArc1Ref.current;
      const arc2 = outerArc2Ref.current;
      if (arc1 && arc2) {
        arc1.style.opacity = outerOp.toFixed(2);
        arc2.style.opacity = outerOp.toFixed(2);
        arc1.style.strokeDashoffset = outerOffset;
        arc2.style.strokeDashoffset = outerOffset;
        arc1.setAttribute('transform', `rotate(${(-90 + outerRot).toFixed(1)} ${STAGE_CENTER} ${STAGE_CENTER})`);
        arc2.setAttribute('transform', `rotate(${(90 + outerRot).toFixed(1)} ${STAGE_CENTER} ${STAGE_CENTER})`);
      }

      // 2) 内环 r=40：父级 <g> 水平镜像，因此正角度旋转即视觉逆时针反方向各绘半圆并逆转 -78°
      const ipRing = easeOutCubic(clamp01((t - 0.04) / 0.92));
      const innerOp = t < 0.84 ? 0.82 : 0.82 - ((t - 0.84) / 0.16) * 0.46;
      const innerOffset = (INNER_CIRCUMFERENCE - halfInner * ipRing).toFixed(2);
      const innerRot = 78 * ipRing;
      const in1 = innerArc1Ref.current;
      const in2 = innerArc2Ref.current;
      if (in1 && in2) {
        in1.style.opacity = innerOp.toFixed(2);
        in2.style.opacity = innerOp.toFixed(2);
        in1.style.strokeDashoffset = innerOffset;
        in2.style.strokeDashoffset = innerOffset;
        in1.setAttribute('transform', `rotate(${(-90 + innerRot).toFixed(1)} ${STAGE_CENTER} ${STAGE_CENTER})`);
        in2.setAttribute('transform', `rotate(${(90 + innerRot).toFixed(1)} ${STAGE_CENTER} ${STAGE_CENTER})`);
      }

      // 3) 244×244 毛玻璃圆盘 + 柔光外晕 + 双轨星晕环在双环汇合中柔和浮现（scale 0.86 -> 1.0）
      const dp = easeOutCubic(clamp01((t - 0.10) / 0.72));
      const disc = discRef.current;
      if (disc) {
        disc.style.opacity = dp.toFixed(2);
        disc.style.transform = `scale(${(0.86 + 0.14 * dp).toFixed(3)})`;
      }
      const aura = auraRef.current;
      if (aura) {
        aura.style.opacity = dp.toFixed(2);
        aura.style.transform = `scale(${(0.90 + 0.10 * dp).toFixed(3)})`;
      }
      const orbit = orbitRef.current;
      if (orbit) {
        orbit.style.opacity = dp.toFixed(2);
      }
      const innerOrbit = innerOrbitRef.current;
      if (innerOrbit) {
        innerOrbit.style.opacity = dp.toFixed(2);
      }

      // 4) 中央 52×52 关闭键（×）：scale 0.35 -> 1.0 伴随 -135° -> 0° 逆向呼应螺旋旋出
      const cp = easeOutExpo(clamp01((t - 0.12) / 0.68));
      const centerBtn = centerBtnRef.current;
      if (centerBtn) {
        centerBtn.style.opacity = Math.min(1, cp * 1.4).toFixed(2);
        centerBtn.style.transform = `scale(${(0.35 + 0.65 * cp).toFixed(3)}) rotate(${(-135 * (1 - cp)).toFixed(1)}deg)`;
      }

      // 5) 5 个菜单图标：从圆心沿星轨带着 -54° -> 0° 旋角螺旋旋出至 82px 五宫落位（scale 0.45 -> 1.0）
      const count = Math.max(1, items.length);
      const stepDeg = 360 / count;
      for (let i = 0; i < count; i++) {
        const el = itemRefs.current[i];
        if (!el) continue;
        const it = clamp01((t - 0.10 - i * 0.032) / 0.74);
        const ip = easeOutExpo(it);
        const targetDeg = -90 + i * stepDeg;
        const swirlOffsetDeg = -54 * (1 - ip);
        const radAng = ((targetDeg + swirlOffsetDeg) * Math.PI) / 180;
        const radius = RADIAL_RADIUS * ip;
        const tx = radius * Math.cos(radAng);
        const ty = radius * Math.sin(radAng);
        el.style.opacity = Math.min(1, it * 2.0).toFixed(2);
        el.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${(0.45 + 0.55 * ip).toFixed(3)})`;
      }
    },
    [items.length],
  );

  /** 将舞台内部全部视觉复位为完全隐藏 */
  const hideStageVisuals = useCallback(() => {
    const stage = stageRef.current;
    if (stage) {
      stage.style.opacity = '0';
      stage.style.transform = 'translate3d(0, 0, 0) scale(1)';
    }
    if (outerArc1Ref.current) outerArc1Ref.current.style.opacity = '0';
    if (outerArc2Ref.current) outerArc2Ref.current.style.opacity = '0';
    if (innerArc1Ref.current) innerArc1Ref.current.style.opacity = '0';
    if (innerArc2Ref.current) innerArc2Ref.current.style.opacity = '0';
    if (discRef.current) discRef.current.style.opacity = '0';
    if (auraRef.current) auraRef.current.style.opacity = '0';
    if (orbitRef.current) orbitRef.current.style.opacity = '0';
    if (innerOrbitRef.current) innerOrbitRef.current.style.opacity = '0';
    if (centerBtnRef.current) centerBtnRef.current.style.opacity = '0';
    for (let i = 0; i < itemRefs.current.length; i++) {
      const el = itemRefs.current[i];
      if (el) el.style.opacity = '0';
    }
  }, []);

  /** 打开或收起圆形五宫菜单：展开 560ms 双环反向光弧 + 星轨螺旋旋出，收起 240ms 利落缩回悬浮球 */
  const toggleMenu = useCallback(
    (open: boolean) => {
      const st = stateRef.current;
      const scrim = scrimRef.current;
      const stage = stageRef.current;
      const ball = ballRef.current;
      if (!scrim || !stage) return;

      cancelFxRaf();
      clearTuckTimer();
      st.open = open;
      startTransition(() => {
        setMenuOpen(open);
      });

      const { vw, vh } = getViewportSize();

      if (open) {
        let visualCenterY = st.y + BALL_SIZE / 2;
        if (ball) {
          const rect = ball.getBoundingClientRect();
          if (rect.height > 0) {
            visualCenterY = rect.top + rect.height / 2;
          }
        }

        const targetLeft = Math.max(12, Math.min(vw - STAGE_SIZE - 12, (vw - STAGE_SIZE) / 2));
        const targetTop = Math.max(88, Math.min(vh - STAGE_SIZE - 56, visualCenterY - STAGE_CENTER));
        st.stageLeft = targetLeft;
        st.stageTop = targetTop;

        stage.style.left = `${targetLeft.toFixed(1)}px`;
        stage.style.top = `${targetTop.toFixed(1)}px`;
        stage.style.opacity = '1';
        stage.style.transform = 'translate3d(0, 0, 0) scale(1)';

        // 预设周长 dasharray
        if (outerArc1Ref.current) outerArc1Ref.current.style.strokeDasharray = `${OUTER_CIRCUMFERENCE}`;
        if (outerArc2Ref.current) outerArc2Ref.current.style.strokeDasharray = `${OUTER_CIRCUMFERENCE}`;
        if (innerArc1Ref.current) innerArc1Ref.current.style.strokeDasharray = `${INNER_CIRCUMFERENCE}`;
        if (innerArc2Ref.current) innerArc2Ref.current.style.strokeDasharray = `${INNER_CIRCUMFERENCE}`;

        scrim.classList.add('is-open');
        stage.classList.add('is-open');
        applyBallVisual();

        if (prefersReducedMotion()) {
          renderOpenFrame(1);
          return;
        }

        renderOpenFrame(0);
        const startTs = performance.now();
        const frame = (now: number) => {
          if (!stateRef.current.open) return;
          const t = clamp01((now - startTs) / OPEN_DURATION_MS);
          renderOpenFrame(t);
          if (t < 1) {
            stateRef.current.fxRafId = requestAnimationFrame(frame);
          } else {
            stateRef.current.fxRafId = 0;
          }
        };
        stateRef.current.fxRafId = requestAnimationFrame(frame);
        return;
      }

      // 收起：240ms 利落缩放淡出并朝向恢复后的悬浮球中心缩回
      scrim.classList.remove('is-open');
      stage.classList.remove('is-open');
      applyBallVisual();
      scheduleAutoTuck(TUCK_DELAY_MS);

      if (prefersReducedMotion()) {
        hideStageVisuals();
        return;
      }

      const toX = st.x + BALL_SIZE / 2 - (st.stageLeft + STAGE_CENTER);
      const toY = st.y + BALL_SIZE / 2 - (st.stageTop + STAGE_CENTER);
      const startTs = performance.now();

      const closeFrame = (now: number) => {
        if (stateRef.current.open) return;
        const t = clamp01((now - startTs) / CLOSE_DURATION_MS);
        const p = easeOutCubic(t);
        const tx = toX * p * 0.45;
        const ty = toY * p * 0.45;
        const sc = 1 - 0.56 * p;
        stage.style.opacity = `${(1 - p).toFixed(2)}`;
        stage.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${sc.toFixed(3)})`;

        const ringFade = Math.max(0, 1 - t * 2.2).toFixed(2);
        if (outerArc1Ref.current) outerArc1Ref.current.style.opacity = ringFade;
        if (outerArc2Ref.current) outerArc2Ref.current.style.opacity = ringFade;
        if (innerArc1Ref.current) innerArc1Ref.current.style.opacity = ringFade;
        if (innerArc2Ref.current) innerArc2Ref.current.style.opacity = ringFade;

        if (t < 1) {
          stateRef.current.fxRafId = requestAnimationFrame(closeFrame);
        } else {
          stateRef.current.fxRafId = 0;
          hideStageVisuals();
        }
      };

      stateRef.current.fxRafId = requestAnimationFrame(closeFrame);
    },
    [applyBallVisual, cancelFxRaf, clearTuckTimer, hideStageVisuals, renderOpenFrame, scheduleAutoTuck],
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

  /** Escape 键收起圆形菜单，卸载时清理定时器与 rAF */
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
      cancelFxRaf();
    };
  }, [cancelFxRaf, clearTuckTimer, toggleMenu]);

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

      {/* 256×256 双环反向光弧 + 星轨螺旋旋出圆形五宫舞台 */}
      <div
        ref={stageRef}
        role="dialog"
        aria-label="主导航菜单"
        aria-hidden={!menuOpen}
        className="m-assistive-stage"
      >
        {/* 方案 C：柔散氛围外晕 + 外圈逆转/内圈顺转双星轨与行星微光点（纯 GPU 合成层） */}
        <div ref={auraRef} aria-hidden="true" className="m-assistive-aura" />
        <div ref={orbitRef} aria-hidden="true" className="m-assistive-orbit" />

        {/* 内嵌 244×244 液态毛玻璃圆盘 */}
        <div ref={discRef} aria-hidden="true" className="m-assistive-disc" />
        <div ref={innerOrbitRef} aria-hidden="true" className="m-assistive-orbit-inner" />

        {/* 双环反向强调色发光弧线（外环 r=122 顺转 +42° / 内环 r=40 逆转 -78°，使用 GPU drop-shadow 替代逐帧 SVG feGaussianBlur） */}
        <svg
          aria-hidden="true"
          className="m-assistive-svg"
          viewBox={`0 0 ${STAGE_SIZE} ${STAGE_SIZE}`}
        >
          {/* 外环：顺时针双弧 */}
          <circle
            ref={outerArc1Ref}
            cx={STAGE_CENTER}
            cy={STAGE_CENTER}
            r={OUTER_RING_R}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={2}
            strokeLinecap="round"
            transform={`rotate(-90 ${STAGE_CENTER} ${STAGE_CENTER})`}
            className="m-assistive-arc"
          />
          <circle
            ref={outerArc2Ref}
            cx={STAGE_CENTER}
            cy={STAGE_CENTER}
            r={OUTER_RING_R}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={2}
            strokeLinecap="round"
            transform={`rotate(90 ${STAGE_CENTER} ${STAGE_CENTER})`}
            className="m-assistive-arc"
          />
          {/* 内环：水平镜像容器使正角旋转呈逆时针反方向 */}
          <g transform={`translate(${STAGE_CENTER},${STAGE_CENTER}) scale(-1,1) translate(-${STAGE_CENTER},-${STAGE_CENTER})`}>
            <circle
              ref={innerArc1Ref}
              cx={STAGE_CENTER}
              cy={STAGE_CENTER}
              r={INNER_RING_R}
              fill="none"
              stroke="var(--accent)"
              strokeWidth={1.6}
              strokeLinecap="round"
              transform={`rotate(-90 ${STAGE_CENTER} ${STAGE_CENTER})`}
              className="m-assistive-arc"
            />
            <circle
              ref={innerArc2Ref}
              cx={STAGE_CENTER}
              cy={STAGE_CENTER}
              r={INNER_RING_R}
              fill="none"
              stroke="var(--accent)"
              strokeWidth={1.6}
              strokeLinecap="round"
              transform={`rotate(90 ${STAGE_CENTER} ${STAGE_CENTER})`}
              className="m-assistive-arc"
            />
          </g>
        </svg>

        {/* 5 个星轨螺旋旋出页签项（锚定圆心 128, 128，由 rAF 驱动 translate3d + scale） */}
        {items.map((item, idx) => {
          const active = item.key === activeTab;
          const Icon = item.Icon;
          return (
            <button
              key={item.key}
              ref={(node) => {
                itemRefs.current[idx] = node;
              }}
              type="button"
              tabIndex={menuOpen ? 0 : -1}
              onClick={() => handleSelectRadialTab(item.key)}
              aria-label={item.label}
              aria-current={active ? 'page' : undefined}
              className={`m-assistive-item${active ? ' is-active' : ''}`}
            >
              <Icon size={19} strokeWidth={active ? 2.25 : 1.85} aria-hidden />
              <span className="m-assistive-item-label">{item.label}</span>
            </button>
          );
        })}

        {/* 中心 52×52 关闭按钮（-135° -> 0° 螺旋旋出） */}
        <button
          ref={centerBtnRef}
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
