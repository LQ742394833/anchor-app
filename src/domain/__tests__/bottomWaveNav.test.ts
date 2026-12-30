import { describe, expect, it } from 'vitest';
import {
  BOTTOM_WAVE_BAR_HEIGHT,
  COVE_EDGE_MARGIN,
  COVE_GAP,
  COVE_R1,
  COVE_R2_DEFAULT,
  DEFAULT_REPULSION_PX,
  ORB_CY,
  ORB_R,
  SPRING_OMEGA,
  buildBottomTangentConcavePath,
  computeTabCenterX,
  computeTabRepulsionOffsetX,
  resolveSafeShoulderRadius,
  stepCriticallyDampedSpring,
} from '@/domain/bottomWaveNav';

describe('domain/bottomWaveNav 底部水波凹湾几何', () => {
  it('核心常量符合设计规格（52px 圆球、4px 同心间隙、R1=30、R2=22、圆心下沉 15px）', () => {
    expect(ORB_R).toBe(26);
    expect(COVE_GAP).toBe(4);
    expect(COVE_R1).toBe(30);
    expect(COVE_R2_DEFAULT).toBe(22);
    expect(ORB_CY).toBe(15);
    expect(BOTTOM_WAVE_BAR_HEIGHT).toBe(62);
  });

  it('宽屏保持默认 R2=22，dx、同心距离与 G1 外切点精确且 largeCenter=0', () => {
    const width = 600;
    const cx = computeTabCenterX(width, 2, 5); // 中间页签 300
    const g = buildBottomTangentConcavePath(width, 62, cx);

    const expectedDx = Math.sqrt((30 + 22) ** 2 - (15 - 22) ** 2);
    expect(g.r2).toBe(22);
    expect(g.dx).toBeCloseTo(expectedDx, 6);
    expect(g.cx).toBeCloseTo(300, 6);

    // 切点与中心凹弧圆心距离严格等于 R1 = 30.0（与 26px 圆球同心且留 4px 间隙）
    expect(Math.hypot(g.tx1 - g.cx, g.ty - g.cy)).toBeCloseTo(COVE_R1, 6);
    expect(Math.hypot(g.tx2 - g.cx, g.ty - g.cy)).toBeCloseTo(COVE_R1, 6);

    // 切点与左右肩倒角弧圆心距离严格等于 R2 = 22.0（外切 G1 连续）
    expect(Math.hypot(g.tx1 - g.xStart, g.ty - g.r2)).toBeCloseTo(g.r2, 6);
    expect(Math.hypot(g.tx2 - g.xEnd, g.ty - g.r2)).toBeCloseTo(g.r2, 6);

    // 切点到圆心连线距离等于 R1 + R2
    expect(Math.hypot(g.cx - g.xStart, g.cy - g.r2)).toBeCloseTo(COVE_R1 + g.r2, 6);
    expect(Math.hypot(g.xEnd - g.cx, g.cy - g.r2)).toBeCloseTo(COVE_R1 + g.r2, 6);

    // R2 = 22 > cy = 15 => 切点在圆心下方 (ty > cy) => 中心弧 < 180° => largeCenter = 0
    expect(g.ty).toBeGreaterThan(g.cy);
    expect(g.largeCenter).toBe(0);

    // 描边路径仅绘顶部海平线与水波凹湾（无左右底方框边，无闭合 Z，无顶圆角 Q）
    expect(g.strokePath.startsWith('M 0 0 L ')).toBe(true);
    expect(g.strokePath.endsWith('L 600.00 0')).toBe(true);
    expect(g.strokePath).not.toContain('Z');
    expect(g.strokePath).not.toContain('Q ');

    // clip-path 在描边路径后闭合底部矩形
    expect(g.clipPath).toBe(`${g.strokePath} L 600.00 62.00 L 0 62.00 Z`);
  });

  it('窄屏（430 / 390 / 375 / 360 / 320px）自动收敛 R2，首尾「待办 / 复盘」永不撞边', () => {
    for (const width of [430, 390, 375, 360, 320]) {
      const tab0X = computeTabCenterX(width, 0, 5);
      const tab4X = computeTabCenterX(width, 4, 5);

      const gLeft = buildBottomTangentConcavePath(width, 62, tab0X);
      const gRight = buildBottomTangentConcavePath(width, 62, tab4X);

      // 窄屏下自动收敛 R2，确保 dx < tab0X
      expect(gLeft.r2).toBeLessThan(COVE_R2_DEFAULT);
      expect(gLeft.dx).toBeLessThan(tab0X);
      expect(gLeft.xStart).toBeGreaterThanOrEqual(COVE_EDGE_MARGIN - 1e-6);
      expect(gRight.xEnd).toBeLessThanOrEqual(width - COVE_EDGE_MARGIN + 1e-6);

      // 即使收敛 R2，三圆弧依然严格同心与 G1 外切
      expect(Math.hypot(gLeft.tx1 - gLeft.cx, gLeft.ty - gLeft.cy)).toBeCloseTo(COVE_R1, 6);
      expect(Math.hypot(gLeft.tx1 - gLeft.xStart, gLeft.ty - gLeft.r2)).toBeCloseTo(gLeft.r2, 6);
      expect(Math.hypot(gRight.tx2 - gRight.cx, gRight.ty - gRight.cy)).toBeCloseTo(COVE_R1, 6);
      expect(Math.hypot(gRight.tx2 - gRight.xEnd, gRight.ty - gRight.r2)).toBeCloseTo(gRight.r2, 6);

      // 320~430px 手机屏幕下 R2 < cy(15)，切点高于圆心 (ty < cy)，中心凹弧 > 180° => largeCenter = 1
      expect(gLeft.ty).toBeLessThan(gLeft.cy);
      expect(gLeft.largeCenter).toBe(1);
    }
  });

  it('校验 largeCenter 符号切换边界：r2 > cy 为 0，r2 === cy 为 0，r2 < cy 为 1', () => {
    const gt = buildBottomTangentConcavePath(800, 62, 400, { r2: 22, cy: 15 });
    expect(gt.ty).toBeGreaterThan(15);
    expect(gt.largeCenter).toBe(0);

    const eq = buildBottomTangentConcavePath(800, 62, 400, { r2: 15, cy: 15 });
    expect(eq.ty).toBeCloseTo(15, 6);
    expect(eq.largeCenter).toBe(0);

    const lt = buildBottomTangentConcavePath(800, 62, 400, { r2: 10, cy: 15 });
    expect(lt.ty).toBeLessThan(15);
    expect(lt.largeCenter).toBe(1);
  });

  it('极窄屏（240px）兜底不出现 NaN 且起止点严格落在 [0, width] 内', () => {
    const r2 = resolveSafeShoulderRadius(240, 5);
    expect(Number.isFinite(r2)).toBe(true);
    expect(r2).toBeGreaterThan(0);

    const g0 = buildBottomTangentConcavePath(240, 62, computeTabCenterX(240, 0, 5));
    const g4 = buildBottomTangentConcavePath(240, 62, computeTabCenterX(240, 4, 5));

    expect(g0.xStart).toBeGreaterThanOrEqual(0);
    expect(g0.xEnd).toBeLessThanOrEqual(240);
    expect(g4.xStart).toBeGreaterThanOrEqual(0);
    expect(g4.xEnd).toBeLessThanOrEqual(240);
    expect(g0.strokePath).not.toContain('NaN');
    expect(g4.clipPath).not.toContain('NaN');
  });
});

describe('domain/bottomWaveNav 解析式临界阻尼弹簧', () => {
  it('从静止出发单调逼近目标，严格零超调且 ~480ms 丝滑到位', () => {
    let x = 39;
    let vel = 0;
    const target = 351;
    const dt = 1 / 60;

    for (let step = 0; step < 60; step++) {
      const next = stepCriticallyDampedSpring(x, vel, target, dt, SPRING_OMEGA);
      expect(next.x).toBeGreaterThanOrEqual(x);
      expect(next.x).toBeLessThanOrEqual(target + 1e-9);
      x = next.x;
      vel = next.velocity;
    }

    // 480ms 时应已完成 > 93% 行程且无超调
    const at480 = stepCriticallyDampedSpring(39, 0, 351, 0.48, SPRING_OMEGA);
    const progress480 = (at480.x - 39) / (351 - 39);
    expect(progress480).toBeGreaterThan(0.93);
    expect(at480.x).toBeLessThanOrEqual(target);
  });

  it('解析解严格满足时间步长无关性（60Hz 单步与 120Hz 两步轨迹完全重合）', () => {
    const oneStep = stepCriticallyDampedSpring(50, 120, 260, 1 / 60, SPRING_OMEGA);
    const half1 = stepCriticallyDampedSpring(50, 120, 260, 1 / 120, SPRING_OMEGA);
    const half2 = stepCriticallyDampedSpring(half1.x, half1.velocity, 260, 1 / 120, SPRING_OMEGA);

    expect(half2.x).toBeCloseTo(oneStep.x, 10);
    expect(half2.velocity).toBeCloseTo(oneStep.velocity, 10);
  });
});

describe('domain/bottomWaveNav 水波排斥偏移 computeTabRepulsionOffsetX', () => {
  const width = 390;
  const count = 5;
  const step = width / count; // 78px

  it('中心对称：圆球居中时自身偏移为 0，左右紧邻项对称且达到峰值 ±9px', () => {
    const orbX = computeTabCenterX(width, 2, count);
    const selfShift = computeTabRepulsionOffsetX(orbX, orbX, step, 2, count);
    const left1 = computeTabRepulsionOffsetX(computeTabCenterX(width, 1, count), orbX, step, 1, count);
    const right1 = computeTabRepulsionOffsetX(computeTabCenterX(width, 3, count), orbX, step, 3, count);
    const left2 = computeTabRepulsionOffsetX(computeTabCenterX(width, 0, count), orbX, step, 0, count);
    const right2 = computeTabRepulsionOffsetX(computeTabCenterX(width, 4, count), orbX, step, 4, count);

    expect(selfShift).toBe(0);
    expect(left1).toBeCloseTo(-DEFAULT_REPULSION_PX, 6);
    expect(right1).toBeCloseTo(DEFAULT_REPULSION_PX, 6);
    expect(left1).toBeCloseTo(-right1, 10);

    // 次邻项（d = 2）按 exp(-0.72) 平滑衰减且保持左右对称
    const expectedD2 = DEFAULT_REPULSION_PX * Math.exp(-0.72);
    expect(left2).toBeCloseTo(-expectedD2, 6);
    expect(right2).toBeCloseTo(expectedD2, 6);
    expect(left2).toBeCloseTo(-right2, 10);
  });

  it('边缘限幅：首尾页签向外推开时受 edgeClamp = min(12, maxPush * 0.8) 限幅（默认 7.2px）', () => {
    // 圆球在 tab1 时，紧邻的 tab0（最左）原排斥为 -9px，应限幅为 -7.2px
    const orbAt1 = computeTabCenterX(width, 1, count);
    const tab0Shift = computeTabRepulsionOffsetX(computeTabCenterX(width, 0, count), orbAt1, step, 0, count);
    expect(tab0Shift).toBeCloseTo(-7.2, 6);

    // 圆球在 tab3 时，紧邻的 tab4（最右）原排斥为 +9px，应限幅为 +7.2px
    const orbAt3 = computeTabCenterX(width, 3, count);
    const tab4Shift = computeTabRepulsionOffsetX(computeTabCenterX(width, 4, count), orbAt3, step, 4, count);
    expect(tab4Shift).toBeCloseTo(7.2, 6);

    // 自定义较大 maxPush = 20 时，edgeClamp 上限不超过 12px
    const largePushTab0 = computeTabRepulsionOffsetX(computeTabCenterX(width, 0, count), orbAt1, step, 0, count, 20);
    expect(largePushTab0).toBe(-12);
  });

  it('零步长 / 非正参数安全返回 0，无 NaN', () => {
    expect(computeTabRepulsionOffsetX(100, 50, 0, 1, 5)).toBe(0);
    expect(computeTabRepulsionOffsetX(100, 50, -10, 1, 5)).toBe(0);
    expect(computeTabRepulsionOffsetX(100, 50, 78, 1, 5, 0)).toBe(0);
    expect(computeTabRepulsionOffsetX(100, 50, 78, 1, 0)).toBe(0);
  });
});
