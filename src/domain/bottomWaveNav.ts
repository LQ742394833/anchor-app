/**
 * 底部「纯平海平线贴底 · 三圆弧水波凹湾悬浮球导航栏」纯几何与弹簧物理模块：
 * - 三圆弧外切 G1 切线连续凹湾路径（左肩倒角弧 R2 -> 中心同心抱岛凹弧 R1 -> 右肩倒角弧 R2）；
 * - 顶部左右海平线保持纯平（topCornerR = 0），描边路径仅绘顶部海平线与水波凹湾（无左右底方框边）；
 * - 窄屏下自动按安全解析公式收敛肩部倒角 R2，确保首尾「待办 / 复盘」永不撞边；
 * - 时间步长无关的解析临界阻尼弹簧（omega = 9.5 rad/s，零超调、约 480ms 丝滑滑行）。
 */

/** 底栏主体高度（不含底部安全区 env(safe-area-inset-bottom)） */
export const BOTTOM_WAVE_BAR_HEIGHT = 62;

/** 悬浮正圆岛半径（直径 52px） */
export const ORB_R = 26;
export const ORB_DIAMETER = ORB_R * 2;

/** 正圆岛与中心抱岛凹弧之间的统一同心间隙 */
export const COVE_GAP = 4.0;

/** 中心同心抱岛圆弧半径 R1 = ORB_R + COVE_GAP = 30.0 */
export const COVE_R1 = ORB_R + COVE_GAP;

/** 宽屏默认柔缓肩部倒角弧半径 R2 */
export const COVE_R2_DEFAULT = 22.0;

/** 极窄屏下肩部倒角弧安全下限 */
export const COVE_R2_MIN = 1.0;

/** 悬浮圆球圆心位于底栏海平线顶边（y = 0）下方的距离（向上柔和探出 11px） */
export const ORB_CY = 15;

/** 首尾页签凹湾距屏幕左右边缘的最小安全留白 */
export const COVE_EDGE_MARGIN = 1.5;

/** 临界阻尼弹簧角频率（rad/s）：约 480ms 丝滑落位且严格零超调 */
export const SPRING_OMEGA = 9.5;

/** 液态胶囊滑动透镜临界阻尼弹簧角频率（rad/s） */
export const CAPSULE_SPRING_OMEGA = 10.5;

/** 全圆角液态分段切换器滑块临界阻尼弹簧角频率（rad/s） */
export const SEGMENTED_SPRING_OMEGA = 13.5;

/** 水波凹湾邻项默认水平排斥峰值（px） */
export const DEFAULT_REPULSION_PX = 9;

export interface BottomWavePathOptions {
  /** 页签数量（默认 5 等分） */
  tabCount?: number;
  /** 中心抱岛凹弧半径（默认 30.0） */
  r1?: number;
  /** 期望肩部倒角弧半径（默认 22.0，窄屏自动安全收敛） */
  r2?: number;
  /** 悬浮圆球圆心 y 坐标（相对顶边 y = 0，默认 15） */
  cy?: number;
  /** 首尾页签凹湾起止点距左右边缘的最小留白（默认 1.5） */
  edgeMargin?: number;
}

export interface BottomWaveGeometry {
  width: number;
  height: number;
  /** 安全收敛后的凹湾/圆球中心 x */
  cx: number;
  /** 凹湾/圆球中心 y（相对顶边 y = 0） */
  cy: number;
  /** 中心抱岛凹弧半径 R1 */
  r1: number;
  /** 实际生效的肩部倒角弧半径 R2（宽屏 22，窄屏自动收敛） */
  r2: number;
  /** 凹湾半跨度（cx 到肩部海平线切点的水平距离） */
  dx: number;
  /** 左侧海平线进入倒角弧的起点 x */
  xStart: number;
  /** 右侧倒角弧回归海平线的终点 x */
  xEnd: number;
  /** 左肩倒角弧与中心凹弧的 G1 外切点 x */
  tx1: number;
  /** 右肩倒角弧与中心凹弧的 G1 外切点 x */
  tx2: number;
  /** 左右 G1 外切点的公共 y 坐标 */
  ty: number;
  /** 中心凹弧 SVG large-arc-flag：切点在圆心上方（ty < cy）时跨度 > 180° 取 1，否则取 0 */
  largeCenter: 0 | 1;
  /** 开放路径：仅绘制顶部海平线 + 三圆弧水波凹湾描边（无左右底方框边） */
  strokePath: string;
  /** 闭合路径：用于毛玻璃底栏 clip-path: path(...) 裁切 */
  clipPath: string;
}

/** 计算等分底部导航栏第 tabIndex 个页签的中心 x 坐标 */
export function computeTabCenterX(width: number, tabIndex: number, tabCount = 5): number {
  const safeCount = Math.max(1, tabCount);
  const clampedIdx = Math.max(0, Math.min(safeCount - 1, tabIndex));
  return ((clampedIdx + 0.5) / safeCount) * width;
}

/**
 * 求解窄屏下不撞边的安全肩部倒角弧半径 R2：
 * 由外切勾股关系 dx² = (R1 + R2)² - (cy - R2)² = (R1² - cy²) + 2(R1 + cy)R2，
 * 可得 R2 关于 dx² 精确呈线性关系，直接解析反解即可避免迭代误差。
 */
export function resolveSafeShoulderRadius(
  width: number,
  tabCount = 5,
  r1 = COVE_R1,
  desiredR2 = COVE_R2_DEFAULT,
  cy = ORB_CY,
  edgeMargin = COVE_EDGE_MARGIN,
): number {
  const tab0X = width / (Math.max(1, tabCount) * 2);
  const maxDx = Math.max(0, tab0X - edgeMargin);
  const rawDx = Math.sqrt(Math.max(0, (r1 + desiredR2) ** 2 - (cy - desiredR2) ** 2));

  // 宽屏下默认 R2 即可满足首尾页签不越界
  if (rawDx < maxDx) {
    return desiredR2;
  }

  const baseSq = r1 * r1 - cy * cy;
  const denom = 2 * (r1 + cy);
  if (denom <= 0 || maxDx * maxDx <= baseSq) {
    return Math.min(desiredR2, COVE_R2_MIN);
  }
  const solved = (maxDx * maxDx - baseSq) / denom;
  return Math.max(COVE_R2_MIN, Math.min(desiredR2, solved));
}

/**
 * 生成底部贴底纯平海平线 + CAD 级三圆弧 G1 外切水波凹湾几何与路径：
 * - 顶边海平线 y = 0（无左右顶圆角，topCornerR = 0）；
 * - 左肩倒角弧（圆心 (xStart, r2)，半径 r2，顺时针 sweep=1）与中心凹弧（圆心 (cx, cy)，半径 r1，逆时针 sweep=0）
 *   外切于 (tx1, ty)，右肩对称外切于 (tx2, ty)，切线一阶连续无折角；
 * - 当 ty < cy（即 r2 < cy，常见于窄屏收敛态）时中心凹弧圆心角 > 180°，largeCenter = 1；反之取 0。
 */
export function buildBottomTangentConcavePath(
  width: number,
  height: number,
  cx: number,
  options: BottomWavePathOptions = {},
): BottomWaveGeometry {
  const safeW = Math.max(120, width);
  const safeH = Math.max(BOTTOM_WAVE_BAR_HEIGHT, height);
  const tabCount = options.tabCount ?? 5;
  const r1 = options.r1 ?? COVE_R1;
  const desiredR2 = options.r2 ?? COVE_R2_DEFAULT;
  const cy = options.cy ?? ORB_CY;
  const edgeMargin = options.edgeMargin ?? COVE_EDGE_MARGIN;

  const r2 = resolveSafeShoulderRadius(safeW, tabCount, r1, desiredR2, cy, edgeMargin);
  const dy = cy - r2;
  const sumR = r1 + r2;
  const dx = Math.sqrt(Math.max(1, sumR * sumR - dy * dy));

  // 兜底钳制圆心，确保即便在极窄屏或动画异常输入下也不越过 [0, safeW]
  const minCx = Math.min(safeW / 2, dx + edgeMargin);
  const maxCx = Math.max(safeW / 2, safeW - dx - edgeMargin);
  const safeCx = dx * 2 <= safeW ? Math.max(Math.min(minCx, dx), Math.min(Math.max(maxCx, safeW - dx), cx)) : safeW / 2;
  // 若有足够留白则优先保留 edgeMargin 约束
  const clampedCx =
    dx * 2 + edgeMargin * 2 <= safeW
      ? Math.max(dx + edgeMargin, Math.min(safeW - dx - edgeMargin, cx))
      : safeCx;

  const xStart = Math.max(0, clampedCx - dx);
  const xEnd = Math.min(safeW, clampedCx + dx);

  const ratio = r2 / sumR;
  const tx1 = xStart + ratio * dx;
  const tx2 = xEnd - ratio * dx;
  const ty = r2 + ratio * dy;
  const largeCenter: 0 | 1 = ty < cy ? 1 : 0;

  const fmt = (n: number) => n.toFixed(2);
  const strokePath = [
    `M 0 0`,
    `L ${fmt(xStart)} 0`,
    `A ${fmt(r2)} ${fmt(r2)} 0 0 1 ${fmt(tx1)} ${fmt(ty)}`,
    `A ${fmt(r1)} ${fmt(r1)} 0 ${largeCenter} 0 ${fmt(tx2)} ${fmt(ty)}`,
    `A ${fmt(r2)} ${fmt(r2)} 0 0 1 ${fmt(xEnd)} 0`,
    `L ${fmt(safeW)} 0`,
  ].join(' ');

  const clipPath = `${strokePath} L ${fmt(safeW)} ${fmt(safeH)} L 0 ${fmt(safeH)} Z`;

  return {
    width: safeW,
    height: safeH,
    cx: clampedCx,
    cy,
    r1,
    r2,
    dx,
    xStart,
    xEnd,
    tx1,
    tx2,
    ty,
    largeCenter,
    strokePath,
    clipPath,
  };
}

export interface SpringState {
  x: number;
  velocity: number;
}

/**
 * 解析式临界阻尼弹簧单步推进（ζ = 1，严格时间步长无关、无超调、60/120Hz 轨迹一致）：
 * 解方程 u'' + 2ω u' + ω² u = 0（其中 u = x - target）。
 */
export function stepCriticallyDampedSpring(
  x: number,
  velocity: number,
  target: number,
  dtSec: number,
  omega = SPRING_OMEGA,
): SpringState {
  if (dtSec <= 0 || omega <= 0) {
    return { x, velocity };
  }
  const u0 = x - target;
  const b = velocity + omega * u0;
  const decay = Math.exp(-omega * dtSec);
  const nextU = (u0 + b * dtSec) * decay;
  const nextV = (velocity - b * omega * dtSec) * decay;
  return {
    x: target + nextU,
    velocity: nextV,
  };
}

/**
 * 计算水波悬浮球滑行时对第 index 个页签的 C1 连续水平排斥位移（px）：
 * - dist = tabCenterX - orbX，归一化距离 d = |dist| / tabStep；
 * - C1 连续权重：d < 1 为 sin(d * π / 2)，d >= 1 为 exp(-0.72 * (d - 1)²)；
 * - 边缘限幅 edgeClamp = min(12, maxPush * 0.8)（默认 7.2px），防止首尾页签推出屏幕边界。
 */
export function computeTabRepulsionOffsetX(
  tabCenterX: number,
  orbX: number,
  tabStep: number,
  index: number,
  count: number,
  maxPush = DEFAULT_REPULSION_PX,
): number {
  if (tabStep <= 0 || maxPush <= 0 || count <= 0) {
    return 0;
  }
  const dist = tabCenterX - orbX;
  if (dist === 0) {
    return 0;
  }
  const d = Math.abs(dist) / tabStep;
  const weight = d < 1 ? Math.sin((d * Math.PI) / 2) : Math.exp(-0.72 * (d - 1) * (d - 1));
  let shiftX = (dist >= 0 ? 1 : -1) * maxPush * weight;
  const edgeClamp = Math.min(12, maxPush * 0.8);
  if (index === 0) {
    shiftX = Math.max(-edgeClamp, shiftX);
  }
  if (index === count - 1) {
    shiftX = Math.min(edgeClamp, shiftX);
  }
  return shiftX;
}
