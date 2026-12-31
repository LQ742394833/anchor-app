import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Compass,
  EyeOff,
  Loader2,
  Minus,
  Plus,
  Radar,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { FullScreenPage } from '@/components/sheet';
import { useWorkbench } from '@/store/workbench';
import { getAllCachedDocs } from '@/storage/db';
import { isMarkdownDocFile } from '@/domain/docs';
import {
  MAX_PLANET_ZOOM,
  MIN_PLANET_ZOOM,
  buildKnowledgeGraphFromLocal,
  buildPlanetLayoutNodes,
  computeArcControlPoint,
  computeFitAllCamera,
  computeGalaxyAnchors,
  computePlanetVisualScale,
  doesLabelBoxOverlap,
  getTopLevelFolder,
  sampleQuadraticBezier,
  screenToWorld,
  seededNoise,
  stepPlanetLayout,
  worldToScreen,
  type KnowledgeGraphEdge,
  type PlanetArchetype,
  type PlanetCameraState,
  type PlanetGalaxyAnchor,
  type PlanetLabelBox,
  type PlanetLayoutNode,
} from '@/domain/knowledgeGraph';

/** 知识星球「横竖屏切换」图标：左侧实线竖屏矩形 + 右侧虚线横屏矩形（参考设计图） */
export function RotateDeviceIcon({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {/* 竖屏手机：实线矩形 + 底部按键点 */}
      <rect x="3" y="3" width="8.5" height="18" rx="2" />
      <path d="M6.4 17.6h1.7" />
      {/* 横屏手机：右侧虚线矩形 */}
      <rect x="13.2" y="7.5" width="8" height="10.5" rx="1.8" strokeDasharray="2.4 2.2" />
    </svg>
  );
}

/** 知识星球「回到中心（聚焦）」图标：圆环 + 四个向内刻度线（准星） */
export function FocusCenterIcon({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="7" />
      {/* 四向内刻度：上下左右各一条短线 */}
      <path d="M12 2.8v3.4M12 17.8v3.4M2.8 12h3.4M17.8 12h3.4" />
    </svg>
  );
}

/** 知识星球行内轨道图标（供顶栏与知识库入口复用） */
export function PlanetOrbitIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="5" />
      <ellipse cx="12" cy="12" rx="10.5" ry="3.8" transform="rotate(-24 12 12)" />
      <circle cx="19.5" cy="7.5" r="1.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

interface RgbTuple {
  r: number;
  g: number;
  b: number;
}

interface PrecomputedColorStyle {
  key: string;
  hex: string;
  rgb: RgbTuple;
  nebulaInner: string;
  nebulaMid: string;
  nebulaHoverInner: string;
  nebulaHoverMid: string;
  nebulaZero: string;
  crownStroke: string;
  crownHoverStroke: string;
  edgeStroke: string;
  particleFill: string;
  ringBack: string;
  ringFront: string;
  ringFrontHi: string;
  ringOuterBack: string;
  ringOuterFront: string;
  ringOrb: string;
  moonOrbit: string;
}

interface PlanetThemePalette {
  key: string;
  isDark: boolean;
  isPurePrint: boolean;
  accent: string;
  sky: string;
  green: string;
  red: string;
  text1: string;
  text2: string;
  text3: string;
  text4: string;
  canvas: string;
  line: string;
  cardBg: string;
  labelPill: string;
  shadowRgb: RgbTuple;
  dustRgb: RgbTuple;
  reticleStroke: string;
  dimEdgeStroke: string;
  galaxyStyles: PrecomputedColorStyle[];
  pdfStyle: PrecomputedColorStyle;
}

interface PlanetBodySprite {
  canvas: HTMLCanvasElement;
  pad: number;
  qRadius: number;
}

const SPRITE_DPR = 2;
const MAX_BODY_SPRITES = 128;
const MAX_TEXT_WIDTH_CACHE = 2048;
const MAX_IDLE_PARTICLES = 36;
const MAX_VISIBLE_LABELS = 48;

function parseColorToRgb(colorStr: string): RgbTuple {
  const clean = colorStr.trim();
  if (clean.startsWith('#')) {
    let hex = clean.slice(1);
    if (hex.length === 3) {
      hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    }
    if (hex.length >= 6) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
      };
    }
  }
  const rgbMatch = clean.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    return {
      r: Number(rgbMatch[1]),
      g: Number(rgbMatch[2]),
      b: Number(rgbMatch[3]),
    };
  }
  return { r: 160, g: 180, b: 196 };
}

function formatShadedRgb(rgb: RgbTuple, shift: number, alpha: number): string {
  let r = rgb.r;
  let g = rgb.g;
  let b = rgb.b;
  if (shift > 0) {
    r = Math.round(r + (255 - r) * shift);
    g = Math.round(g + (255 - g) * shift);
    b = Math.round(b + (255 - b) * shift);
  } else if (shift < 0) {
    const k = 1 + shift;
    r = Math.round(r * k);
    g = Math.round(g * k);
    b = Math.round(b * k);
  }
  const clamp = (v: number) => Math.max(0, Math.min(255, v));
  return `rgba(${clamp(r)}, ${clamp(g)}, ${clamp(b)}, ${alpha})`;
}

function buildPrecomputedColorStyle(key: string, hex: string): PrecomputedColorStyle {
  const rgb = parseColorToRgb(hex);
  return {
    key,
    hex,
    rgb,
    nebulaInner: formatShadedRgb(rgb, 0.1, 0.086),
    nebulaMid: formatShadedRgb(rgb, 0, 0.036),
    nebulaHoverInner: formatShadedRgb(rgb, 0.1, 0.04),
    nebulaHoverMid: formatShadedRgb(rgb, 0, 0.017),
    nebulaZero: formatShadedRgb(rgb, 0, 0),
    crownStroke: formatShadedRgb(rgb, 0.15, 0.36),
    crownHoverStroke: formatShadedRgb(rgb, 0.15, 0.16),
    edgeStroke: formatShadedRgb(rgb, 0.04, 0.3),
    particleFill: formatShadedRgb(rgb, 0.45, 0.62),
    ringBack: formatShadedRgb(rgb, 0.32, 0.34),
    ringFront: formatShadedRgb(rgb, 0.32, 0.64),
    ringFrontHi: formatShadedRgb(rgb, 0.32, 0.85),
    ringOuterBack: formatShadedRgb(rgb, 0.48, 0.22),
    ringOuterFront: formatShadedRgb(rgb, 0.48, 0.44),
    ringOrb: formatShadedRgb(rgb, 0.65, 0.95),
    moonOrbit: formatShadedRgb(rgb, 0.25, 0.24),
  };
}

/** 读取当前 11 套诗境主题 CSS Token 并预解析画布绘制调色板 */
function readPlanetThemePalette(): PlanetThemePalette {
  const root = document.documentElement;
  const styles = getComputedStyle(root);
  const get = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback;
  const isDark = root.getAttribute('data-theme') === 'dark';
  const isPurePrint = root.getAttribute('data-skin') === 'pure-print';
  const skin = root.getAttribute('data-skin') || 'default';
  const accentAttr = root.getAttribute('data-accent') || 'default';

  const accent = get('--accent', isDark ? '#DDA95E' : '#8F6A28');
  const sky = get('--status-sky', isDark ? '#66BBE2' : '#2579A3');
  const green = get('--status-green', isDark ? '#52C991' : '#1F9960');
  const red = get('--status-red', isDark ? '#EA766E' : '#CF4340');
  const text1 = get('--text-1', isDark ? '#F0F5F9' : '#0F232B');
  const text2 = get('--text-2', isDark ? '#B4C4D1' : '#435B65');
  const text3 = get('--text-3', isDark ? '#7E93A4' : '#647B84');
  const text4 = get('--text-4', isDark ? '#526676' : '#92A6AE');
  const canvas = get('--canvas', isDark ? '#131C24' : '#E3ECEF');
  const line = get('--line', isDark ? '#2C3D4D' : '#CBD9DE');
  const cardBg = get('--bg-card-solid', isDark ? '#1B2530' : '#F6F9F9');
  const labelPill = get('--thick', isDark ? 'rgba(27,39,51,0.90)' : 'rgba(248,252,253,0.92)');

  const shadowHex = isDark ? '#050A10' : '#1A2D38';
  const dustHex = isDark ? text2 : text3;
  const lineRgb = parseColorToRgb(line);

  let galaxyColors: string[];
  if (isPurePrint) {
    galaxyColors = [
      '#2E2E2E',
      '#3B596A',
      '#6E532C',
      '#3F614E',
      '#5F496E',
      '#73483B',
      '#3D4E70',
      '#586138',
    ];
  } else if (isDark) {
    galaxyColors = [
      '#E2AC58',
      '#5BB8E6',
      '#4EC994',
      '#A888EC',
      '#EC885E',
      '#7698F2',
      '#E67AA8',
      '#A6C656',
    ];
  } else {
    galaxyColors = [
      '#BA7E22',
      '#2378A6',
      '#1D8F63',
      '#7753B5',
      '#C86035',
      '#395AB8',
      '#B54877',
      '#6B8626',
    ];
  }

  const galaxyStyles = galaxyColors.map((hex, idx) => buildPrecomputedColorStyle(`g${idx}`, hex));
  const pdfStyle = buildPrecomputedColorStyle('pdf', red);

  return {
    key: `${skin}|${isDark ? 'd' : 'l'}|${accentAttr}|${accent}|${sky}|${canvas}`,
    isDark,
    isPurePrint,
    accent,
    sky,
    green,
    red,
    text1,
    text2,
    text3,
    text4,
    canvas,
    line,
    cardBg,
    labelPill,
    shadowRgb: parseColorToRgb(shadowHex),
    dustRgb: parseColorToRgb(dustHex),
    reticleStroke: isDark ? 'rgba(170, 210, 236, 0.075)' : 'rgba(28, 68, 86, 0.085)',
    dimEdgeStroke: formatShadedRgb(lineRgb, 0, 0.16),
    galaxyStyles,
    pdfStyle,
  };
}

/** 预生成分入 3 个闪烁批次的深空微星尘 */
const STARFIELD_BUCKETS = (() => {
  const buckets: Array<Array<{ x: number; y: number; size: number; depth: number }>> = [[], [], []];
  for (let i = 0; i < 84; i += 1) {
    buckets[i % 3].push({
      x: (seededNoise(i * 3 + 1) - 0.5) * 1800,
      y: (seededNoise(i * 3 + 2) - 0.5) * 1400,
      size: 0.65 + seededNoise(i * 3 + 3) * 1.2,
      depth: 0.18 + seededNoise(i * 7 + 5) * 0.5,
    });
  }
  return buckets;
})();

function resolveArchetypeLabel(node: PlanetLayoutNode): string {
  if (node.isPdf) return 'PDF 晶核星';
  if (node.planetArchetype === 'gas-giant') return '气态星环枢纽';
  if (node.planetArchetype === 'terrestrial') return '伴星关联行星';
  return '岩石孤星';
}

function drawSwallowtailArrow(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  targetRadius: number,
  color: string,
) {
  const chord = Math.hypot(x1 - x0, y1 - y0) || 1;
  const stopRatio = Math.max(0.52, 1 - (targetRadius + 6) / chord);
  const tip = sampleQuadraticBezier(x0, y0, cx, cy, x1, y1, stopRatio);
  const len = 8.5;
  const wing = 3.6;
  const bx = tip.x - tip.ux * len;
  const by = tip.y - tip.uy * len;
  const nx = tip.x - tip.ux * (len * 0.72);
  const ny = tip.y - tip.uy * (len * 0.72);

  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  ctx.lineTo(bx - tip.uy * wing, by + tip.ux * wing);
  ctx.lineTo(nx, ny);
  ctx.lineTo(bx + tip.uy * wing, by - tip.ux * wing);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function getOrCreateMoonSprite(
  cache: Map<string, HTMLCanvasElement>,
  style: PrecomputedColorStyle,
  shadowRgb: RgbTuple,
): HTMLCanvasElement {
  const existing = cache.get(style.key);
  if (existing) return existing;

  const logicalSize = 16;
  const center = logicalSize / 2;
  const r = 6;
  const c = document.createElement('canvas');
  c.width = logicalSize * SPRITE_DPR;
  c.height = logicalSize * SPRITE_DPR;
  const sctx = c.getContext('2d');
  if (sctx) {
    sctx.scale(SPRITE_DPR, SPRITE_DPR);
    const g = sctx.createRadialGradient(
      center - r * 0.35,
      center - r * 0.35,
      r * 0.1,
      center,
      center,
      r * 1.2,
    );
    g.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
    g.addColorStop(0.45, formatShadedRgb(style.rgb, 0.35, 0.95));
    g.addColorStop(1, formatShadedRgb(shadowRgb, 0, 0.9));
    sctx.beginPath();
    sctx.arc(center, center, r, 0, Math.PI * 2);
    sctx.fillStyle = g;
    sctx.fill();
  }
  cache.set(style.key, c);
  return c;
}

function getOrCreatePlanetBodySprite(params: {
  cache: Map<string, PlanetBodySprite>;
  archetype: PlanetArchetype;
  hasRing: boolean;
  qRadius: number;
  style: PrecomputedColorStyle;
  shadowRgb: RgbTuple;
  isPurePrint: boolean;
  isFocus: boolean;
}): PlanetBodySprite {
  const { cache, archetype, hasRing, qRadius, style, shadowRgb, isPurePrint, isFocus } = params;
  const spriteKey = `${archetype}:${hasRing ? 1 : 0}:${style.key}:${qRadius}:${isFocus ? 1 : 0}:${isPurePrint ? 1 : 0}`;
  const hit = cache.get(spriteKey);
  if (hit) return hit;

  if (cache.size >= MAX_BODY_SPRITES) {
    cache.clear();
  }

  const r = qRadius;
  const atmoMult = isFocus ? 1.85 : 1.52;
  const pad = Math.ceil(r * (isPurePrint ? 1.15 : atmoMult)) + 2;
  const logicalSize = pad * 2;
  const c = document.createElement('canvas');
  c.width = logicalSize * SPRITE_DPR;
  c.height = logicalSize * SPRITE_DPR;
  const sctx = c.getContext('2d');

  if (sctx) {
    sctx.scale(SPRITE_DPR, SPRITE_DPR);

    if (!isPurePrint) {
      const atmoR = r * atmoMult;
      const atmoGrad = sctx.createRadialGradient(
        pad - r * 0.18,
        pad - r * 0.18,
        r * 0.72,
        pad,
        pad,
        atmoR,
      );
      atmoGrad.addColorStop(0, formatShadedRgb(style.rgb, 0.35, isFocus ? 0.34 : 0.2));
      atmoGrad.addColorStop(0.55, formatShadedRgb(style.rgb, 0.15, isFocus ? 0.14 : 0.07));
      atmoGrad.addColorStop(1, formatShadedRgb(style.rgb, 0, 0));
      sctx.beginPath();
      sctx.arc(pad, pad, atmoR, 0, Math.PI * 2);
      sctx.fillStyle = atmoGrad;
      sctx.fill();
    }

    sctx.save();
    sctx.beginPath();
    sctx.arc(pad, pad, r, 0, Math.PI * 2);
    sctx.clip();

    const bodyGrad = sctx.createRadialGradient(
      pad - r * 0.38,
      pad - r * 0.38,
      r * 0.08,
      pad + r * 0.15,
      pad + r * 0.15,
      r * 1.25,
    );
    bodyGrad.addColorStop(0, formatShadedRgb(style.rgb, 0.58, 1));
    bodyGrad.addColorStop(0.36, formatShadedRgb(style.rgb, 0.16, 1));
    bodyGrad.addColorStop(0.76, formatShadedRgb(style.rgb, -0.22, 1));
    bodyGrad.addColorStop(1, formatShadedRgb(style.rgb, -0.52, 1));
    sctx.fillStyle = bodyGrad;
    sctx.fillRect(pad - r, pad - r, r * 2, r * 2);

    sctx.save();
    sctx.translate(pad, pad);
    sctx.rotate(-0.2);
    if (archetype === 'gas-giant') {
      const bands = [-0.52, -0.22, 0.08, 0.38, 0.64];
      bands.forEach((by, bIdx) => {
        const bandH = r * (bIdx % 2 === 0 ? 0.18 : 0.11);
        sctx.fillStyle =
          bIdx % 2 === 0
            ? formatShadedRgb(style.rgb, 0.38, 0.24)
            : formatShadedRgb(style.rgb, -0.35, 0.2);
        sctx.fillRect(-r * 1.2, by * r - bandH / 2, r * 2.4, bandH);
      });
    } else if (archetype === 'terrestrial') {
      sctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
      sctx.beginPath();
      sctx.ellipse(-r * 0.16, -r * 0.24, r * 0.52, r * 0.15, 0.12, 0, Math.PI * 2);
      sctx.fill();
      sctx.beginPath();
      sctx.ellipse(r * 0.2, r * 0.26, r * 0.44, r * 0.13, -0.1, 0, Math.PI * 2);
      sctx.fill();
    } else if (archetype === 'crystal') {
      sctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
      sctx.lineWidth = 1.0;
      sctx.beginPath();
      sctx.ellipse(0, 0, r * 0.54, r * 0.95, 0, 0, Math.PI * 2);
      sctx.stroke();
      sctx.beginPath();
      sctx.ellipse(0, 0, r * 0.95, r * 0.44, 0, 0, Math.PI * 2);
      sctx.stroke();
    } else {
      sctx.fillStyle = formatShadedRgb(style.rgb, -0.35, 0.22);
      sctx.beginPath();
      sctx.arc(-r * 0.18, -r * 0.15, r * 0.22, 0, Math.PI * 2);
      sctx.fill();
      sctx.beginPath();
      sctx.arc(r * 0.24, r * 0.26, r * 0.15, 0, Math.PI * 2);
      sctx.fill();
    }

    if (hasRing) {
      sctx.fillStyle = formatShadedRgb(shadowRgb, 0, 0.22);
      sctx.fillRect(-r * 1.2, r * 0.06, r * 2.4, r * 0.09);
    }
    sctx.restore();

    const shadowGrad = sctx.createRadialGradient(
      pad - r * 0.45,
      pad - r * 0.45,
      r * 0.45,
      pad - r * 0.12,
      pad - r * 0.12,
      r * 1.38,
    );
    shadowGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    shadowGrad.addColorStop(0.58, 'rgba(0, 0, 0, 0.06)');
    shadowGrad.addColorStop(0.84, formatShadedRgb(shadowRgb, 0, 0.52));
    shadowGrad.addColorStop(1, formatShadedRgb(shadowRgb, 0, 0.76));
    sctx.fillStyle = shadowGrad;
    sctx.fillRect(pad - r, pad - r, r * 2, r * 2);

    sctx.beginPath();
    sctx.arc(pad, pad, Math.max(1, r - 0.5), Math.PI * 0.82, Math.PI * 1.68);
    sctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    sctx.lineWidth = Math.max(1.1, r * 0.085);
    sctx.lineCap = 'round';
    sctx.stroke();

    sctx.restore();
  }

  const created: PlanetBodySprite = { canvas: c, pad, qRadius };
  cache.set(spriteKey, created);
  return created;
}

function drawPlanetaryRingHalf(
  ctx: CanvasRenderingContext2D,
  node: PlanetLayoutNode,
  r: number,
  style: PrecomputedColorStyle,
  clockSeconds: number,
  isFront: boolean,
  isHighlighted: boolean,
  animateOrb: boolean,
) {
  const rx = r * 1.75;
  const ry = r * 0.48;
  const startAngle = isFront ? 0 : Math.PI;
  const endAngle = isFront ? Math.PI : Math.PI * 2;

  ctx.save();
  ctx.translate(node.x, node.y);
  ctx.rotate(node.ringTilt);

  let mainStroke = style.ringBack;
  if (isFront && isHighlighted) {
    mainStroke = style.ringFrontHi;
  } else if (isFront) {
    mainStroke = style.ringFront;
  }
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, startAngle, endAngle);
  ctx.strokeStyle = mainStroke;
  ctx.lineWidth = Math.max(1.5, r * 0.16);
  ctx.stroke();

  ctx.beginPath();
  ctx.ellipse(0, 0, rx * 1.16, ry * 1.16, 0, startAngle, endAngle);
  ctx.strokeStyle = isFront ? style.ringOuterFront : style.ringOuterBack;
  ctx.lineWidth = Math.max(0.75, r * 0.055);
  ctx.stroke();

  if (animateOrb) {
    const orbAngle = (clockSeconds * 0.65 + node.seed * 2.1) % (Math.PI * 2);
    const inThisHalf = isFront ? orbAngle >= 0 && orbAngle < Math.PI : orbAngle >= Math.PI;
    if (inThisHalf) {
      ctx.beginPath();
      ctx.arc(
        Math.cos(orbAngle) * rx,
        Math.sin(orbAngle) * ry,
        Math.max(1.4, r * 0.09),
        0,
        Math.PI * 2,
      );
      ctx.fillStyle = style.ringOrb;
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawPlanetWithLod(params: {
  ctx: CanvasRenderingContext2D;
  node: PlanetLayoutNode;
  style: PrecomputedColorStyle;
  pal: PlanetThemePalette;
  bodyCache: Map<string, PlanetBodySprite>;
  moonCache: Map<string, HTMLCanvasElement>;
  camScale: number;
  visualScale: number;
  ambientMotion: boolean;
  clockSeconds: number;
  isFocus: boolean;
  isOutNei: boolean;
  isInNei: boolean;
  dimmed: boolean;
}) {
  const {
    ctx,
    node,
    style,
    pal,
    bodyCache,
    moonCache,
    camScale,
    visualScale,
    ambientMotion,
    clockSeconds,
    isFocus,
    isOutNei,
    isInNei,
    dimmed,
  } = params;

  const r = node.radius * node.hoverScale * visualScale;
  const screenR = r * camScale;
  const isHighlighted = isFocus || isOutNei || isInNei;
  const showFineDetail = !dimmed && (isHighlighted || screenR >= 9);

  ctx.save();
  if (dimmed) {
    ctx.globalAlpha = 0.16;
  }

  if (node.hasRing) {
    drawPlanetaryRingHalf(
      ctx,
      node,
      r,
      style,
      clockSeconds,
      false,
      isHighlighted,
      showFineDetail && ambientMotion,
    );
  }

  let moonPos: { x: number; y: number; inFront: boolean; r: number } | null = null;
  let moonSprite: HTMLCanvasElement | null = null;
  if (node.hasMoon && showFineDetail) {
    const mAngle = (clockSeconds * node.moonSpeed + node.moonPhase) % (Math.PI * 2);
    const orbitRx = r * 1.68;
    const orbitRy = r * 0.68;
    const tilt = node.ringTilt * 0.8;
    const lx = Math.cos(mAngle) * orbitRx;
    const ly = Math.sin(mAngle) * orbitRy;
    moonPos = {
      x: node.x + lx * Math.cos(tilt) - ly * Math.sin(tilt),
      y: node.y + lx * Math.sin(tilt) + ly * Math.cos(tilt),
      inFront: Math.sin(mAngle) >= 0,
      r: Math.max(2.1, r * 0.17),
    };
    moonSprite = getOrCreateMoonSprite(moonCache, style, pal.shadowRgb);

    ctx.save();
    ctx.translate(node.x, node.y);
    ctx.rotate(tilt);
    ctx.beginPath();
    ctx.ellipse(0, 0, orbitRx, orbitRy, 0, 0, Math.PI * 2);
    ctx.strokeStyle = style.moonOrbit;
    ctx.lineWidth = 0.75;
    ctx.stroke();
    ctx.restore();

    if (!moonPos.inFront) {
      const mSpan = moonPos.r * (16 / 6);
      ctx.drawImage(moonSprite, moonPos.x - mSpan / 2, moonPos.y - mSpan / 2, mSpan, mSpan);
    }
  }

  // PDF 晶星双环光圈
  if (node.isPdf) {
    ctx.save();
    ctx.translate(node.x, node.y);
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.32, 0, Math.PI * 2);
    ctx.strokeStyle = style.ringFront;
    ctx.lineWidth = 1.0;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.56, 0, Math.PI * 2);
    ctx.strokeStyle = style.ringOuterFront;
    ctx.lineWidth = 0.7;
    ctx.stroke();
    ctx.restore();
  }

  const qRadius = Math.max(4, Math.round(node.radius * 2) / 2);
  const bodySprite = getOrCreatePlanetBodySprite({
    cache: bodyCache,
    archetype: node.planetArchetype,
    hasRing: node.hasRing,
    qRadius,
    style,
    shadowRgb: pal.shadowRgb,
    isPurePrint: pal.isPurePrint,
    isFocus,
  });
  const drawHalf = bodySprite.pad * (r / bodySprite.qRadius);
  ctx.drawImage(bodySprite.canvas, node.x - drawHalf, node.y - drawHalf, drawHalf * 2, drawHalf * 2);

  if (isHighlighted) {
    let hiCol = pal.accent;
    if (isInNei && !isOutNei && !isFocus) {
      hiCol = pal.sky;
    }
    ctx.beginPath();
    ctx.arc(node.x, node.y, r + 2.4, 0, Math.PI * 2);
    ctx.strokeStyle = hiCol;
    ctx.lineWidth = isFocus ? 2.0 : 1.4;
    ctx.stroke();
  }

  if (node.hasRing) {
    drawPlanetaryRingHalf(
      ctx,
      node,
      r,
      style,
      clockSeconds,
      true,
      isHighlighted,
      showFineDetail && ambientMotion,
    );
  }
  if (moonPos && moonPos.inFront && moonSprite) {
    const mSpan = moonPos.r * (16 / 6);
    ctx.drawImage(moonSprite, moonPos.x - mSpan / 2, moonPos.y - mSpan / 2, mSpan, mSpan);
  }

  ctx.restore();
}

export interface KnowledgePlanetSheetProps {
  open: boolean;
  onClose: () => void;
  onOpenDoc: (relPath: string) => void;
}

/**
 * 移动端「知识星球」关系图谱全屏抽屉：
 * - 基于本地 `docsTree` + 已缓存文档正文 + `syncState.linkIndex` 实时构图；
 * - 支持单指平移、双指捏合缩放、点击星球浮出毛玻璃信息卡并直达 `DocReaderDrawer`；
 * - 支持「扫描建图」批量拉取未缓存 Markdown 正文以补全引用航线；
 * - 动态读取 11 套诗境主题 CSS Token，实时响应主题/深浅/强调色切换。
 */
export function KnowledgePlanetSheet({ open, onClose, onOpenDoc }: KnowledgePlanetSheetProps) {
  const docsTree = useWorkbench((s) => s.docsTree);
  const syncState = useWorkbench((s) => s.syncState);
  const syncConfig = useWorkbench((s) => s.syncConfig);
  const readDocContent = useWorkbench((s) => s.readDocContent);
  const batchFetchDocsFromArchive = useWorkbench((s) => s.batchFetchDocsFromArchive);
  const showToast = useWorkbench((s) => s.showToast);

  const [cachedDocs, setCachedDocs] = useState<Record<string, string>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [ambientMotion, setAmbientMotion] = useState(() => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return false;
    }
    return true;
  });
  const [hideOrphans, setHideOrphans] = useState(false);
  const [zoomPercent, setZoomPercent] = useState(100);
  const [selectedNode, setSelectedNode] = useState<PlanetLayoutNode | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanMode, setScanMode] = useState<'idle' | 'archive' | 'single'>('idle');
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  /** 用户是否请求横屏（本页是应用内唯一允许横屏的页面） */
  const [landscapeRequested, setLandscapeRequested] = useState(false);
  /** 视口是否仍为竖向：lock 成功时浏览器会真转屏，此时无需 CSS 旋转；lock 失败（如 iOS Safari）才退化 CSS 旋转 */
  const [viewportPortrait, setViewportPortrait] = useState(
    () => typeof window === 'undefined' || window.innerHeight >= window.innerWidth,
  );
  /**
   * 当前真实可视视口（px，含相对布局视口的偏移）：CSS 旋转兜底时用它而不是 100vh/100vw。
   * 移动浏览器里 100vh 取的是「大视口」（含隐藏的地址栏 / 状态栏），比实际可见区域大，
   * 旋转后容器底部与右侧被顶出屏幕，导致关闭按钮、第二行功能按钮与缩放条被裁切遮挡；
   * 用 visualViewport 的实测尺寸与偏移精确贴合可见区域（退回窗口 inner 尺寸）。
   */
  const [viewportBox, setViewportBox] = useState(() => {
    if (typeof window === 'undefined') return { left: 0, top: 0, width: 390, height: 844 };
    const vv = window.visualViewport;
    if (vv && vv.width > 0 && vv.height > 0) {
      return { left: vv.offsetLeft, top: vv.offsetTop, width: vv.width, height: vv.height };
    }
    return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
  });
  /** CSS 旋转状态（镜像到 ref 供渲染/指针换算读取，避免闭包拿到旧值） */
  const cssRotateRef = useRef(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scanAbortRef = useRef(false);

  /** 是否施加 CSS 90° 旋转：请求了横屏且视口仍是竖向时才需要 */
  const cssRotate = landscapeRequested && viewportPortrait;
  cssRotateRef.current = cssRotate;

  /** 逻辑视口宽高：CSS 旋转后包围盒宽高与画布局部尺寸互换，统一在这里换算 */
  const logicalSize = useCallback((el: HTMLElement): { width: number; height: number } => {
    const rect = el.getBoundingClientRect();
    return cssRotateRef.current
      ? { width: rect.height, height: rect.width }
      : { width: rect.width, height: rect.height };
  }, []);

  /** 屏幕坐标 → 画布局部坐标：CSS 旋转 90° 时做逆变换（局部 x = 屏幕 Y，局部 y = 屏幕 X 反向） */
  const clientToLocal = useCallback((el: HTMLElement, clientX: number, clientY: number) => {
    const rect = el.getBoundingClientRect();
    if (cssRotateRef.current) {
      return { x: clientY - rect.top, y: rect.right - clientX };
    }
    return { x: clientX - rect.left, y: clientY - rect.top };
  }, []);

  // 监听视口尺寸变化：横屏请求期间一旦浏览器真转屏，就撤掉 CSS 旋转；同时同步真实可视视口
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => {
      setViewportPortrait(window.innerHeight >= window.innerWidth);
      const vv = window.visualViewport;
      if (vv && vv.width > 0 && vv.height > 0) {
        setViewportBox({ left: vv.offsetLeft, top: vv.offsetTop, width: vv.width, height: vv.height });
      } else {
        setViewportBox({ left: 0, top: 0, width: window.innerWidth, height: window.innerHeight });
      }
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    // visualViewport 的 scroll 会改变 offsetLeft/offsetTop（地址栏收起/键盘弹出），需同步容器定位
    window.visualViewport?.addEventListener('scroll', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('scroll', onResize);
    };
  }, []);

  // 请求横屏：优先调用 screen.orientation.lock('landscape')，失败（iOS Safari 等）时由 cssRotate 兜底
  useEffect(() => {
    if (!open) {
      setLandscapeRequested(false);
      try {
        void (screen as unknown as { orientation?: { unlock?: () => void } }).orientation?.unlock?.();
      } catch {
        // 某些环境不支持 unlock，忽略
      }
      return;
    }
    if (!landscapeRequested) return;
    let cancelled = false;
    const orientation = (screen as unknown as {
      orientation?: { lock?: (o: string) => Promise<void> };
    }).orientation;
    if (orientation?.lock) {
      void orientation.lock('landscape').catch(() => {
        // lock 失败（iOS Safari / 非全屏）：保持 CSS 旋转布局
      });
    }
    return () => {
      cancelled = true;
      void cancelled;
    };
  }, [open, landscapeRequested]);

  const paletteRef = useRef<PlanetThemePalette>(readPlanetThemePalette());
  const cameraRef = useRef<PlanetCameraState>({ x: 0, y: 0, scale: 0.92 });
  const cameraTargetRef = useRef<PlanetCameraState | null>(null);
  const nodesRef = useRef<PlanetLayoutNode[]>([]);
  const visibleNodesRef = useRef<PlanetLayoutNode[]>([]);
  const sortedVisibleNodesRef = useRef<PlanetLayoutNode[]>([]);
  const nodeMapRef = useRef<Map<string, PlanetLayoutNode>>(new Map());
  const edgesRef = useRef<KnowledgeGraphEdge[]>([]);
  const anchorsRef = useRef<PlanetGalaxyAnchor[]>([]);
  const anchorMapRef = useRef<Map<string, PlanetGalaxyAnchor>>(new Map());
  const folderColorMapRef = useRef<Map<string, number>>(new Map());
  const selectedNodeRef = useRef<PlanetLayoutNode | null>(null);
  const ambientMotionRef = useRef(ambientMotion);
  ambientMotionRef.current = ambientMotion;
  const hideOrphansRef = useRef(hideOrphans);
  hideOrphansRef.current = hideOrphans;

  const simAlphaRef = useRef(0);
  const clockRef = useRef(0);
  const lastFrameRef = useRef(0);
  const rafIdRef = useRef(0);
  const hasFittedInitialRef = useRef(false);

  /** 聚焦/全图时的可见区域遮挡：底部缩放条（约 48）常驻，选中星球时另有信息卡（约 130） */
  const fitInsetsFor = useCallback(() => {
    return {
      top: 12,
      bottom: selectedNodeRef.current ? 140 : 56,
      left: 12,
      right: 12,
    };
  }, []);

  const bodySpriteCacheRef = useRef<{ paletteKey: string; map: Map<string, PlanetBodySprite> }>({
    paletteKey: '',
    map: new Map(),
  });
  const moonSpriteCacheRef = useRef<{ paletteKey: string; map: Map<string, HTMLCanvasElement> }>({
    paletteKey: '',
    map: new Map(),
  });
  const textWidthCacheRef = useRef<Map<string, number>>(new Map());

  // 触控手势状态
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const tapStartRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const panLastRef = useRef<{ x: number; y: number } | null>(null);
  const pinchPrevRef = useRef<{ dist: number; midX: number; midY: number } | null>(null);
  const isInteractingRef = useRef(false);

  // 打开抽屉时加载全部本地已缓存文档正文，并复位扫描取消标记
  useEffect(() => {
    if (!open) {
      scanAbortRef.current = true;
      return;
    }
    scanAbortRef.current = false;
    let cancelled = false;
    void getAllCachedDocs()
      .then((list) => {
        if (cancelled) return;
        const map: Record<string, string> = {};
        for (const item of list) {
          if (item?.relPath && typeof item.content === 'string') {
            map[item.relPath] = item.content;
          }
        }
        setCachedDocs(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open]);

  // 构图：从 docsTree + cachedDocs + syncState.linkIndex 计算节点与有向边
  const graph = useMemo(
    () =>
      buildKnowledgeGraphFromLocal({
        docsTree,
        cachedDocs,
        linkIndex: syncState.linkIndex,
        docUpdatedAt: syncState.docUpdatedAt,
        workspaceName: '知识库星系',
      }),
    [docsTree, cachedDocs, syncState.linkIndex, syncState.docUpdatedAt],
  );

  // 为顶层目录分配稳定色板序号（根目录 0，其余顶层目录按字母序 1..7）
  useEffect(() => {
    const folders = new Set<string>();
    for (const n of graph.nodes) {
      const top = getTopLevelFolder(n.relPath);
      if (top) folders.add(top);
    }
    const sorted = Array.from(folders).sort((a, b) => a.localeCompare(b));
    const map = new Map<string, number>();
    map.set('', 0);
    sorted.forEach((f, idx) => {
      map.set(f, (idx + 1) % 8);
    });
    folderColorMapRef.current = map;
  }, [graph.nodes]);

  const galaxyAnchors = useMemo(() => computeGalaxyAnchors(graph.galaxies), [graph.galaxies]);
  const galaxyAnchorMap = useMemo(
    () => new Map(galaxyAnchors.map((a) => [a.id, a])),
    [galaxyAnchors],
  );
  anchorsRef.current = galaxyAnchors;
  anchorMapRef.current = galaxyAnchorMap;

  const isNodeVisible = useCallback((node: PlanetLayoutNode) => {
    if (!hideOrphansRef.current) return true;
    return node.inNeighbors.size > 0 || node.outNeighbors.size > 0;
  }, []);

  const syncVisibleNodesCache = useCallback(() => {
    const visible = nodesRef.current.filter((n) => isNodeVisible(n));
    visibleNodesRef.current = visible;
    sortedVisibleNodesRef.current = [...visible].sort(
      (a, b) => b.inNeighbors.size * 2 + b.radius - (a.inNeighbors.size * 2 + a.radius),
    );
  }, [isNodeVisible]);

  const syncZoomReadout = useCallback((scale: number) => {
    const pct = Math.round(scale * 100);
    setZoomPercent((prev) => (prev === pct ? prev : pct));
  }, []);

  /** 主 2D Canvas 渲染函数 */
  const renderCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rectRaw = canvas.getBoundingClientRect();
    // CSS 旋转 90° 时包围盒宽高互换，统一用逻辑宽高参与布局与绘制
    const rect = cssRotateRef.current
      ? { width: rectRaw.height, height: rectRaw.width, left: rectRaw.left, top: rectRaw.top }
      : rectRaw;
    if (rect.width <= 0 || rect.height <= 0) return;

    const visibleNodes = visibleNodesRef.current;
    const rawDpr = window.devicePixelRatio || 1;
    const dpr = Math.min(rawDpr, 2);
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const pal = paletteRef.current;
    const cam = cameraRef.current;
    const focus = selectedNodeRef.current;
    const clockSeconds = clockRef.current;

    if (bodySpriteCacheRef.current.paletteKey !== pal.key) {
      bodySpriteCacheRef.current = { paletteKey: pal.key, map: new Map() };
      moonSpriteCacheRef.current = { paletteKey: pal.key, map: new Map() };
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = pal.canvas;
    ctx.fillRect(0, 0, rect.width, rect.height);

    // 0. 深空微星尘
    if (!pal.isPurePrint) {
      const baseAlpha = pal.isDark ? 0.16 : 0.09;
      const dustShift = pal.isDark ? 0.25 : 0;
      for (let bIdx = 0; bIdx < STARFIELD_BUCKETS.length; bIdx += 1) {
        const bucket = STARFIELD_BUCKETS[bIdx];
        const twinkle = 0.58 + 0.42 * Math.sin(clockSeconds * (0.85 + bIdx * 0.28) + bIdx * 2.1);
        ctx.beginPath();
        for (const star of bucket) {
          const px = ((star.x - cam.x * star.depth) * 0.75) % rect.width;
          const py = ((star.y - cam.y * star.depth) * 0.75) % rect.height;
          const sx = px < 0 ? px + rect.width : px;
          const sy = py < 0 ? py + rect.height : py;
          ctx.moveTo(sx + star.size, sy);
          ctx.arc(sx, sy, star.size, 0, Math.PI * 2);
        }
        ctx.fillStyle = formatShadedRgb(pal.dustRgb, dustShift, baseAlpha * twinkle);
        ctx.fill();
      }
    }

    // 1. 海图雷达圆环与 24 方位刻度
    {
      ctx.save();
      const dialCenter = worldToScreen(0, 0, rect.width, rect.height, cam);
      ctx.strokeStyle = pal.reticleStroke;
      ctx.lineWidth = 1;
      const dialRadii = [145, 290, 435];
      dialRadii.forEach((dr, idx) => {
        const sr = dr * Math.pow(cam.scale, 0.45);
        ctx.beginPath();
        ctx.setLineDash(idx === 1 ? [3, 8] : []);
        ctx.arc(dialCenter.x, dialCenter.y, sr, 0, Math.PI * 2);
        ctx.stroke();
      });
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(0, dialCenter.y);
      ctx.lineTo(rect.width, dialCenter.y);
      ctx.moveTo(dialCenter.x, 0);
      ctx.lineTo(dialCenter.x, rect.height);
      ctx.stroke();

      const outerDialR = dialRadii[1] * Math.pow(cam.scale, 0.45);
      for (let i = 0; i < 24; i += 1) {
        const ang = (i / 24) * Math.PI * 2;
        const tickHalf = i % 6 === 0 ? 6 : 3;
        ctx.beginPath();
        ctx.moveTo(
          dialCenter.x + Math.cos(ang) * (outerDialR - tickHalf),
          dialCenter.y + Math.sin(ang) * (outerDialR - tickHalf),
        );
        ctx.lineTo(
          dialCenter.x + Math.cos(ang) * (outerDialR + tickHalf),
          dialCenter.y + Math.sin(ang) * (outerDialR + tickHalf),
        );
        ctx.stroke();
      }
      ctx.fillStyle = pal.text4;
      ctx.globalAlpha = 0.46;
      ctx.font = '600 9.5px "DIN Alternate", "Bahnschrift", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('000° N', dialCenter.x + 22, Math.max(22, dialCenter.y - outerDialR - 6));
      ctx.fillText('090° E', Math.min(rect.width - 28, dialCenter.x + outerDialR + 24), dialCenter.y - 5);
      ctx.fillText('180° S', dialCenter.x + 22, Math.min(rect.height - 16, dialCenter.y + outerDialR + 14));
      ctx.fillText('270° W', Math.max(28, dialCenter.x - outerDialR - 24), dialCenter.y - 5);
      ctx.restore();
    }

    const visualScale = computePlanetVisualScale(cam.scale);

    // 进入世界坐标空间
    ctx.save();
    ctx.translate(rect.width / 2, rect.height / 2);
    ctx.scale(cam.scale, cam.scale);
    ctx.translate(-cam.x, -cam.y);

    const viewMinX = cam.x - rect.width / 2 / cam.scale - 90;
    const viewMaxX = cam.x + rect.width / 2 / cam.scale + 90;
    const viewMinY = cam.y - rect.height / 2 / cam.scale - 90;
    const viewMaxY = cam.y + rect.height / 2 / cam.scale + 90;

    // 2. 星系柔和星云晕场
    if (!pal.isPurePrint && visibleNodes.length > 0) {
      let mx = 0;
      let my = 0;
      for (const n of visibleNodes) {
        mx += n.baseX;
        my += n.baseY;
      }
      mx /= visibleNodes.length;
      my /= visibleNodes.length;
      let maxR = 80;
      for (const n of visibleNodes) {
        const d = Math.hypot(n.baseX - mx, n.baseY - my) + n.radius + 42;
        if (d > maxR) maxR = d;
      }
      const gStyle = pal.galaxyStyles[0];
      const nebR = maxR * 1.18;
      const grad = ctx.createRadialGradient(mx, my, 8, mx, my, nebR);
      grad.addColorStop(0, focus ? gStyle.nebulaHoverInner : gStyle.nebulaInner);
      grad.addColorStop(0.62, focus ? gStyle.nebulaHoverMid : gStyle.nebulaMid);
      grad.addColorStop(1, gStyle.nebulaZero);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(mx, my, nebR, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. 二次贝塞尔航线与双向高亮
    const nodeMap = nodeMapRef.current;
    const allEdges = edgesRef.current;
    if (!focus) {
      const normalLineW = 1.25 / Math.pow(cam.scale, 0.25);
      const visibleEdges: Array<{ s: PlanetLayoutNode; dst: PlanetLayoutNode; cx: number; cy: number; idx: number }> = [];
      for (let i = 0; i < allEdges.length; i += 1) {
        const edge = allEdges[i];
        const s = nodeMap.get(edge.source);
        const dst = nodeMap.get(edge.target);
        if (!s || !dst || !isNodeVisible(s) || !isNodeVisible(dst)) continue;
        if (
          (s.x < viewMinX && dst.x < viewMinX) ||
          (s.x > viewMaxX && dst.x > viewMaxX) ||
          (s.y < viewMinY && dst.y < viewMinY) ||
          (s.y > viewMaxY && dst.y > viewMaxY)
        ) {
          continue;
        }
        const isMutual = s.inNeighbors.has(dst.path);
        const ctrl = computeArcControlPoint(s.x, s.y, dst.x, dst.y, isMutual);
        visibleEdges.push({ s, dst, cx: ctrl.cx, cy: ctrl.cy, idx: i });
      }

      const gStyle = pal.galaxyStyles[0];
      ctx.strokeStyle = gStyle.edgeStroke;
      ctx.lineWidth = normalLineW;
      ctx.beginPath();
      for (const item of visibleEdges) {
        ctx.moveTo(item.s.x, item.s.y);
        ctx.quadraticCurveTo(item.cx, item.cy, item.dst.x, item.dst.y);
      }
      ctx.stroke();

      if (ambientMotionRef.current && !pal.isPurePrint && visibleEdges.length > 0) {
        const stride = Math.max(1, Math.ceil(visibleEdges.length / MAX_IDLE_PARTICLES));
        ctx.fillStyle = gStyle.particleFill;
        ctx.beginPath();
        for (let i = 0; i < visibleEdges.length; i += stride) {
          const item = visibleEdges[i];
          const u = (clockSeconds * 0.16 + ((item.idx * 0.37) % 1)) % 1;
          const pt = sampleQuadraticBezier(item.s.x, item.s.y, item.cx, item.cy, item.dst.x, item.dst.y, u);
          ctx.moveTo(pt.x + 1.5, pt.y);
          ctx.arc(pt.x, pt.y, 1.5, 0, Math.PI * 2);
        }
        ctx.fill();
      }
    } else {
      const activeItems: Array<{
        s: PlanetLayoutNode;
        dst: PlanetLayoutNode;
        cx: number;
        cy: number;
        isOut: boolean;
        idx: number;
      }> = [];

      ctx.strokeStyle = pal.dimEdgeStroke;
      ctx.lineWidth = 0.85 / cam.scale;
      ctx.beginPath();
      for (let i = 0; i < allEdges.length; i += 1) {
        const edge = allEdges[i];
        const s = nodeMap.get(edge.source);
        const dst = nodeMap.get(edge.target);
        if (!s || !dst || !isNodeVisible(s) || !isNodeVisible(dst)) continue;
        const isOut = s === focus;
        const isIn = dst === focus;
        const isMutual = s.inNeighbors.has(dst.path);
        const ctrl = computeArcControlPoint(s.x, s.y, dst.x, dst.y, isMutual);
        if (isOut || isIn) {
          activeItems.push({ s, dst, cx: ctrl.cx, cy: ctrl.cy, isOut, idx: i });
        } else {
          ctx.moveTo(s.x, s.y);
          ctx.quadraticCurveTo(ctrl.cx, ctrl.cy, dst.x, dst.y);
        }
      }
      ctx.stroke();

      const hiLineW = 2.0 / Math.pow(cam.scale, 0.25);
      const hiDotR = 2.6 / Math.pow(cam.scale, 0.2);
      for (const item of activeItems) {
        const activeCol = item.isOut ? pal.accent : pal.sky;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(item.s.x, item.s.y);
        ctx.quadraticCurveTo(item.cx, item.cy, item.dst.x, item.dst.y);
        ctx.strokeStyle = activeCol;
        ctx.globalAlpha = 0.94;
        ctx.lineWidth = hiLineW;
        ctx.stroke();
        drawSwallowtailArrow(
          ctx,
          item.s.x,
          item.s.y,
          item.cx,
          item.cy,
          item.dst.x,
          item.dst.y,
          item.dst.radius * item.dst.hoverScale * visualScale,
          activeCol,
        );
        if (ambientMotionRef.current) {
          const fastU = (clockSeconds * 0.52 + ((item.idx * 0.37) % 1)) % 1;
          const pt = sampleQuadraticBezier(
            item.s.x,
            item.s.y,
            item.cx,
            item.cy,
            item.dst.x,
            item.dst.y,
            fastU,
          );
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, hiDotR, 0, Math.PI * 2);
          ctx.fillStyle = activeCol;
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // 4. 立体星球本体
    const bodyCache = bodySpriteCacheRef.current.map;
    const moonCache = moonSpriteCacheRef.current.map;
    const inViewNodes: PlanetLayoutNode[] = [];
    for (const n of visibleNodes) {
      if (n.x >= viewMinX && n.x <= viewMaxX && n.y >= viewMinY && n.y <= viewMaxY) {
        inViewNodes.push(n);
      }
    }

    for (const node of inViewNodes) {
      const isFocus = focus === node;
      const isOutNei = Boolean(focus && focus.outNeighbors.has(node.path));
      const isInNei = Boolean(focus && focus.inNeighbors.has(node.path));
      const dimmed = Boolean(focus && !isFocus && !isOutNei && !isInNei);

      const style = node.isPdf
        ? pal.pdfStyle
        : pal.galaxyStyles[
            (folderColorMapRef.current.get(getTopLevelFolder(node.relPath)) ?? 0) %
              pal.galaxyStyles.length
          ];

      drawPlanetWithLod({
        ctx,
        node,
        style,
        pal,
        bodyCache,
        moonCache,
        camScale: cam.scale,
        visualScale,
        ambientMotion: ambientMotionRef.current,
        clockSeconds,
        isFocus,
        isOutNei,
        isInNei,
        dimmed,
      });
    }

    // 退出世界空间，在屏幕空间绘制防重叠锐利标题
    ctx.restore();

    const screenPosMap = new Map<string, { sx: number; sy: number; screenR: number }>();
    const planetDiscBoxes: Array<{ path: string; box: PlanetLabelBox }> = [];
    for (const n of inViewNodes) {
      const pt = worldToScreen(n.x, n.y, rect.width, rect.height, cam);
      const sR = n.radius * n.hoverScale * visualScale * cam.scale;
      const ringSpanX = n.hasRing ? sR * 1.55 : sR;
      screenPosMap.set(n.path, { sx: pt.x, sy: pt.y, screenR: sR });
      if (sR >= 2.6) {
        planetDiscBoxes.push({
          path: n.path,
          box: {
            left: pt.x - ringSpanX,
            right: pt.x + ringSpanX,
            top: pt.y - sR,
            bottom: pt.y + sR,
          },
        });
      }
    }

    const candidateNodes: PlanetLayoutNode[] = [];
    const seen = new Set<string>();
    const pushCandidate = (n: PlanetLayoutNode | null | undefined) => {
      if (!n || seen.has(n.path) || !screenPosMap.has(n.path)) return;
      seen.add(n.path);
      candidateNodes.push(n);
    };
    pushCandidate(focus);
    if (focus) {
      for (const p of focus.outNeighbors) pushCandidate(nodeMap.get(p));
      for (const p of focus.inNeighbors) pushCandidate(nodeMap.get(p));
    } else {
      for (const n of sortedVisibleNodesRef.current) pushCandidate(n);
    }

    const widthCache = textWidthCacheRef.current;
    if (widthCache.size > MAX_TEXT_WIDTH_CACHE) widthCache.clear();
    const normalFont = '500 11px -apple-system, "PingFang SC", sans-serif';
    const boldFont = '600 12px -apple-system, "PingFang SC", sans-serif';

    const placedBoxes: PlanetLabelBox[] = [];
    for (const node of candidateNodes) {
      if (placedBoxes.length >= MAX_VISIBLE_LABELS && node !== focus) break;
      const isFocus = focus === node;
      const isNeighbor = Boolean(
        focus && (focus.outNeighbors.has(node.path) || focus.inNeighbors.has(node.path)),
      );
      if (focus && !isFocus && !isNeighbor) continue;

      const showLabel = isFocus || isNeighbor || cam.scale >= 0.5 || node.inNeighbors.size >= 2;
      if (!showLabel) continue;

      const sp = screenPosMap.get(node.path);
      if (!sp) continue;

      const isBold = isFocus || isNeighbor;
      const fontSize = isBold ? 12 : 11;
      const fontSpec = isBold ? boldFont : normalFont;
      const displayTitle =
        !isFocus && node.title.length > 14 ? `${node.title.slice(0, 13)}…` : node.title;
      const cacheKey = `${isBold ? 1 : 0}:${displayTitle}`;
      let textW = widthCache.get(cacheKey);
      if (textW === undefined) {
        ctx.font = fontSpec;
        textW = ctx.measureText(displayTitle).width;
        widthCache.set(cacheKey, textW);
      }

      const ringPadY = node.hasRing ? Math.min(7, sp.screenR * 0.24) : 0;
      const labelY = sp.sy + sp.screenR + ringPadY + fontSize * 0.62 + 5;
      const boxH = fontSize + 6;
      const boxW = textW + 14;
      const box: PlanetLabelBox = {
        left: sp.sx - boxW / 2,
        right: sp.sx + boxW / 2,
        top: labelY - boxH / 2,
        bottom: labelY + boxH / 2,
      };
      if (!isFocus && doesLabelBoxOverlap(box, placedBoxes)) continue;
      if (!isFocus && !isNeighbor) {
        let hitsPlanet = false;
        for (const other of planetDiscBoxes) {
          if (other.path === node.path) continue;
          const ob = other.box;
          if (
            box.left < ob.right + 3 &&
            box.right > ob.left - 3 &&
            box.top < ob.bottom + 2 &&
            box.bottom > ob.top - 2
          ) {
            hitsPlanet = true;
            break;
          }
        }
        if (hitsPlanet) continue;
      }
      placedBoxes.push(box);

      ctx.save();
      ctx.font = fontSpec;
      if (isFocus) {
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
          ctx.roundRect(box.left, box.top, boxW, boxH, boxH / 2);
        } else {
          ctx.rect(box.left, box.top, boxW, boxH);
        }
        ctx.fillStyle = pal.labelPill;
        ctx.fill();
        ctx.strokeStyle = pal.accent;
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        ctx.strokeStyle = pal.canvas;
        ctx.lineWidth = 3.2;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeText(displayTitle, sp.sx, labelY + 0.5);
      }
      ctx.fillStyle = isBold ? pal.text1 : pal.text2;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(displayTitle, sp.sx, labelY + 0.5);
      ctx.restore();
    }

    ctx.restore();
  }, [isNodeVisible]);

  /** 按需帧循环：静止且关闭律动时自动停帧省电 */
  const scheduleFrame = useCallback(() => {
    if (rafIdRef.current || !open) return;
    lastFrameRef.current = performance.now();
    const tick = (now: number) => {
      rafIdRef.current = 0;
      if (document.hidden) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameRef.current) / 1000));
      lastFrameRef.current = now;
      if (ambientMotionRef.current) {
        clockRef.current += dt;
      }

      let transient = false;
      const target = cameraTargetRef.current;
      if (target) {
        const cam = cameraRef.current;
        const dx = target.x - cam.x;
        const dy = target.y - cam.y;
        const ds = target.scale - cam.scale;
        cam.x += dx * 0.18;
        cam.y += dy * 0.18;
        cam.scale += ds * 0.18;
        if (Math.abs(dx) < 0.25 && Math.abs(dy) < 0.25 && Math.abs(ds) < 0.002) {
          cam.x = target.x;
          cam.y = target.y;
          cam.scale = target.scale;
          cameraTargetRef.current = null;
        } else {
          transient = true;
        }
        syncZoomReadout(cam.scale);
      }

      const visibleNodes = visibleNodesRef.current;
      if (simAlphaRef.current > 0.0025) {
        const maxSpd = stepPlanetLayout({
          nodes: visibleNodes,
          edges: edgesRef.current,
          nodeMap: nodeMapRef.current,
          anchorMap: anchorMapRef.current,
          alpha: simAlphaRef.current,
          draggedPath: null,
        });
        simAlphaRef.current *= 0.94;
        if (maxSpd < 0.04) {
          simAlphaRef.current = 0;
        }
        transient = true;
      }

      const focusNode = selectedNodeRef.current;
      for (const node of visibleNodes) {
        const targetScale = focusNode === node ? 1.18 : 1;
        node.hoverScale += (targetScale - node.hoverScale) * 0.22;
        if (Math.abs(targetScale - node.hoverScale) > 0.004) {
          transient = true;
        }
        if (ambientMotionRef.current) {
          const damp = focusNode === node ? 0.18 : 1;
          const phase = clockRef.current * node.driftFreq + node.driftPhase;
          const ox = Math.cos(phase) * node.driftAmpX * damp;
          const oy = Math.sin(phase * 1.3 + node.driftPhase) * node.driftAmpY * damp;
          node.x += (node.baseX + ox - node.x) * 0.14;
          node.y += (node.baseY + oy - node.y) * 0.14;
        } else {
          const dx = node.baseX - node.x;
          const dy = node.baseY - node.y;
          node.x += dx * 0.28;
          node.y += dy * 0.28;
          if (Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05) {
            transient = true;
          }
        }
      }

      renderCanvas();
      if (ambientMotionRef.current || transient || isInteractingRef.current) {
        rafIdRef.current = requestAnimationFrame(tick);
      }
    };
    rafIdRef.current = requestAnimationFrame(tick);
  }, [open, renderCanvas, syncZoomReadout]);

  // 横竖屏切换后重新适配全图：等一帧让旋转/布局落定再计算
  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => {
      const stage = stageRef.current;
      if (!stage) return;
      const size = logicalSize(stage);
      if (size.width <= 0 || size.height <= 0) return;
      const target = computeFitAllCamera(
        visibleNodesRef.current.length > 0 ? visibleNodesRef.current : nodesRef.current,
        size.width,
        size.height,
        fitInsetsFor(),
      );
      cameraTargetRef.current = target;
      scheduleFrame();
    }, 220);
    return () => window.clearTimeout(id);
  }, [cssRotate, fitInsetsFor, logicalSize, open, scheduleFrame]);


  // 增量同步最新图谱快照与预热布局
  useEffect(() => {
    if (!open) return;
    const isInitialBuild = nodeMapRef.current.size === 0;
    const { nodes, nodeMap } = buildPlanetLayoutNodes(
      graph,
      galaxyAnchors,
      nodeMapRef.current,
    );
    nodesRef.current = nodes;
    nodeMapRef.current = nodeMap;
    edgesRef.current = graph.edges;
    syncVisibleNodesCache();

    if (isInitialBuild && nodes.length > 0) {
      const warmupSteps = nodes.length > 400 ? 28 : 45;
      let alpha = 1;
      for (let i = 0; i < warmupSteps; i += 1) {
        stepPlanetLayout({
          nodes,
          edges: graph.edges,
          nodeMap,
          anchorMap: galaxyAnchorMap,
          alpha,
          draggedPath: null,
        });
        alpha *= 0.935;
      }
      for (const n of nodes) {
        n.x = n.baseX;
        n.y = n.baseY;
      }
      simAlphaRef.current = 0.2;
    } else {
      simAlphaRef.current = Math.max(simAlphaRef.current, 0.28);
    }

    if (!hasFittedInitialRef.current && nodes.length > 0 && stageRef.current) {
      const size = logicalSize(stageRef.current);
      const fitted = computeFitAllCamera(
        visibleNodesRef.current.length > 0 ? visibleNodesRef.current : nodes,
        size.width || 390,
        size.height || 560,
        fitInsetsFor(),
      );
      cameraRef.current = fitted;
      syncZoomReadout(fitted.scale);
      hasFittedInitialRef.current = true;
    }

    if (selectedNodeRef.current) {
      const refreshed = nodeMap.get(selectedNodeRef.current.path) ?? null;
      const kept = refreshed && isNodeVisible(refreshed) ? refreshed : null;
      selectedNodeRef.current = kept;
      setSelectedNode(kept);
    }

    scheduleFrame();
  }, [
    galaxyAnchorMap,
    galaxyAnchors,
    fitInsetsFor,
    graph,
    isNodeVisible,
    logicalSize,
    open,
    scheduleFrame,
    syncVisibleNodesCache,
    syncZoomReadout,
  ]);

  // 切换「隐藏孤星」或「星轨律动」时刷新可见集合与动画帧
  useEffect(() => {
    if (!open) return;
    syncVisibleNodesCache();
    if (selectedNodeRef.current && !isNodeVisible(selectedNodeRef.current)) {
      selectedNodeRef.current = null;
      setSelectedNode(null);
    }
    scheduleFrame();
  }, [ambientMotion, hideOrphans, isNodeVisible, open, scheduleFrame, syncVisibleNodesCache]);

  // 监听主题切换（11 套诗境主题实时同步）、画布尺寸与页面可见性
  useEffect(() => {
    if (!open) {
      if (rafIdRef.current) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = 0;
      }
      hasFittedInitialRef.current = false;
      return;
    }

    paletteRef.current = readPlanetThemePalette();

    const mo = new MutationObserver(() => {
      paletteRef.current = readPlanetThemePalette();
      renderCanvas();
    });
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-skin', 'data-accent', 'class', 'style'],
    });

    const stage = stageRef.current;
    const ro = stage
      ? new ResizeObserver(() => {
          renderCanvas();
        })
      : null;
    if (stage && ro) ro.observe(stage);

    const onVis = () => {
      if (!document.hidden) {
        scheduleFrame();
      } else if (rafIdRef.current) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = 0;
      }
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      mo.disconnect();
      ro?.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      if (rafIdRef.current) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = 0;
      }
    };
  }, [open, renderCanvas, scheduleFrame]);

  // 桌面/平板滚轮缩放支持
  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const logical = cssRotateRef.current
        ? { width: rect.height, height: rect.width }
        : { width: rect.width, height: rect.height };
      const local = clientToLocal(canvas, e.clientX, e.clientY);
      const sx = local.x;
      const sy = local.y;
      const cam = cameraRef.current;
      const before = screenToWorld(sx, sy, logical.width, logical.height, cam);
      const factor = Math.exp(-e.deltaY * 0.0015);
      const nextScale = Math.max(MIN_PLANET_ZOOM, Math.min(MAX_PLANET_ZOOM, cam.scale * factor));
      cam.scale = nextScale;
      cam.x = before.x - (sx - logical.width / 2) / nextScale;
      cam.y = before.y - (sy - logical.height / 2) / nextScale;
      cameraTargetRef.current = null;
      syncZoomReadout(nextScale);
      renderCanvas();
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [clientToLocal, open, renderCanvas, syncZoomReadout]);

  /** 命中检测（移动端放大触摸热区 +14px 便于手指点选） */
  const hitTestNode = useCallback((sx: number, sy: number): PlanetLayoutNode | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const logical = cssRotateRef.current
      ? { width: rect.height, height: rect.width }
      : { width: rect.width, height: rect.height };
    const cam = cameraRef.current;
    const visualScale = computePlanetVisualScale(cam.scale);
    const world = screenToWorld(sx, sy, logical.width, logical.height, cam);
    const visible = visibleNodesRef.current;
    for (let i = visible.length - 1; i >= 0; i -= 1) {
      const n = visible[i];
      const hitR = n.radius * n.hoverScale * visualScale + 14 / cam.scale;
      if (Math.hypot(world.x - n.x, world.y - n.y) <= hitR) {
        return n;
      }
    }
    return null;
  }, []);

  /** Pointer Events：单指平移 + 双指捏合缩放 + 单击选星/空白取消 */
  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // 忽略不支持捕获的环境
    }
    const pt = clientToLocal(canvas, e.clientX, e.clientY);
    activePointersRef.current.set(e.pointerId, pt);
    isInteractingRef.current = true;
    cameraTargetRef.current = null;

    if (activePointersRef.current.size === 1) {
      tapStartRef.current = { x: pt.x, y: pt.y, moved: false };
      panLastRef.current = pt;
      pinchPrevRef.current = null;
    } else if (activePointersRef.current.size === 2) {
      if (tapStartRef.current) tapStartRef.current.moved = true;
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      pinchPrevRef.current = {
        dist,
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
      };
      panLastRef.current = null;
    }
  }, [clientToLocal]);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!activePointersRef.current.has(e.pointerId)) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rectRaw = canvas.getBoundingClientRect();
      const logical = cssRotateRef.current
        ? { width: rectRaw.height, height: rectRaw.width }
        : { width: rectRaw.width, height: rectRaw.height };
      const pt = clientToLocal(canvas, e.clientX, e.clientY);
      activePointersRef.current.set(e.pointerId, pt);
      const cam = cameraRef.current;

      if (activePointersRef.current.size >= 2) {
        const pts = Array.from(activePointersRef.current.values());
        const dist = Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        const prev = pinchPrevRef.current;
        if (prev) {
          const worldBefore = screenToWorld(prev.midX, prev.midY, logical.width, logical.height, cam);
          const factor = dist / prev.dist;
          const nextScale = Math.max(MIN_PLANET_ZOOM, Math.min(MAX_PLANET_ZOOM, cam.scale * factor));
          cam.scale = nextScale;
          cam.x = worldBefore.x - (midX - logical.width / 2) / nextScale;
          cam.y = worldBefore.y - (midY - logical.height / 2) / nextScale;
          syncZoomReadout(nextScale);
          renderCanvas();
        }
        pinchPrevRef.current = { dist, midX, midY };
      } else if (activePointersRef.current.size === 1 && panLastRef.current) {
        const dx = pt.x - panLastRef.current.x;
        const dy = pt.y - panLastRef.current.y;
        panLastRef.current = pt;
        if (tapStartRef.current) {
          if (Math.hypot(pt.x - tapStartRef.current.x, pt.y - tapStartRef.current.y) > 8) {
            tapStartRef.current.moved = true;
          }
        }
        cam.x -= dx / cam.scale;
        cam.y -= dy / cam.scale;
        renderCanvas();
      }
    },
    [clientToLocal, renderCanvas, syncZoomReadout],
  );

  const handlePointerUpOrCancel = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (canvas) {
        try {
          canvas.releasePointerCapture(e.pointerId);
        } catch {
          // 忽略
        }
      }
      const hadPointer = activePointersRef.current.delete(e.pointerId);
      if (!hadPointer) return;

      if (activePointersRef.current.size === 1) {
        // 双指抬起一根后平滑切回单指平移，不跳动
        const remaining = Array.from(activePointersRef.current.values())[0];
        panLastRef.current = remaining;
        pinchPrevRef.current = null;
        return;
      }

      if (activePointersRef.current.size === 0) {
        isInteractingRef.current = false;
        const tap = tapStartRef.current;
        tapStartRef.current = null;
        panLastRef.current = null;
        pinchPrevRef.current = null;

        if (tap && !tap.moved && e.type === 'pointerup') {
          const hit = hitTestNode(tap.x, tap.y);
          selectedNodeRef.current = hit;
          setSelectedNode(hit);
          setSearchFocused(false);
          scheduleFrame();
        }
      }
    },
    [hitTestNode, scheduleFrame],
  );

  /** 平滑飞回全图（相机对齐扣除顶栏/底部控件后的可见区域中心） */
  const handleFitAll = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const size = logicalSize(stage);
    cameraTargetRef.current = computeFitAllCamera(
      visibleNodesRef.current,
      size.width,
      size.height,
      fitInsetsFor(),
    );
    scheduleFrame();
  }, [fitInsetsFor, logicalSize, scheduleFrame]);

  /** 缩放步进或复位至 100% */
  const handleZoomStep = useCallback(
    (factor: number | 'reset') => {
      const cam = cameraRef.current;
      const nextScale =
        factor === 'reset'
          ? 1.0
          : Math.max(MIN_PLANET_ZOOM, Math.min(MAX_PLANET_ZOOM, cam.scale * factor));
      cameraTargetRef.current = { x: cam.x, y: cam.y, scale: nextScale };
      scheduleFrame();
    },
    [scheduleFrame],
  );

  /** 搜索结果飞跃定位并选中 */
  const handleFlyToNode = useCallback(
    (path: string) => {
      const target = nodeMapRef.current.get(path);
      if (!target) return;
      if (hideOrphansRef.current && !isNodeVisible(target)) {
        hideOrphansRef.current = false;
        setHideOrphans(false);
        syncVisibleNodesCache();
      }
      cameraTargetRef.current = {
        x: target.baseX,
        y: target.baseY,
        scale: Math.max(cameraRef.current.scale, 1.65),
      };
      selectedNodeRef.current = target;
      setSelectedNode(target);
      setSearchFocused(false);
      setSearchQuery('');
      scheduleFrame();
    },
    [isNodeVisible, scheduleFrame, syncVisibleNodesCache],
  );

  /** 批量扫描未缓存 Markdown 文档正文以补全关系航线 */
  const uncachedMdPaths = useMemo(() => {
    const out: string[] = [];
    for (const n of graph.nodes) {
      if (isMarkdownDocFile(n.relPath) && cachedDocs[n.relPath] === undefined) {
        out.push(n.relPath);
      }
    }
    return out;
  }, [graph.nodes, cachedDocs]);

  const handleScanBuildGraph = useCallback(async () => {
    if (scanning) {
      scanAbortRef.current = true;
      return;
    }
    const configured = !!syncConfig.repo.trim() && !!syncConfig.token.trim();
    if (!configured) {
      showToast('尚未配置远端同步，无法拉取未缓存文档正文', 'err');
      return;
    }
    const targets = uncachedMdPaths;
    if (targets.length === 0) {
      showToast('全部 Markdown 文档已在本地缓存，航线已是最新', 'ok');
      return;
    }

    scanAbortRef.current = false;
    setScanning(true);
    setScanProgress({ done: 0, total: targets.length });

    try {
      // 未缓存文档 >= 8 篇时，优先 1 次 HTTP 下载仓库 ZIP 归档包内存解压，彻底根治 Gitee 限流
      if (targets.length >= 8) {
        setScanMode('archive');
        const archiveRes = await batchFetchDocsFromArchive(targets);
        if (scanAbortRef.current) {
          showToast('已停止扫描');
          return;
        }
        const archiveCount = Object.keys(archiveRes.fetched).length;
        if (archiveCount > 0) {
          setCachedDocs((prev) => ({ ...prev, ...archiveRes.fetched }));
          setScanProgress({ done: archiveCount, total: targets.length });
          showToast(`归档极速建图完成，本次补全 ${archiveCount} 篇文档航线`, 'ok');
          return;
        }
        // 归档接口不可用或未命中目标时，自动无缝回退到温和节流逐篇扫描
      }

      setScanMode('single');
      let done = 0;
      let failed = 0;
      let consecutiveFailed = 0;
      let rateLimited = false;
      let cursor = 0;
      const CONCURRENCY = 2;
      const MAX_CONSECUTIVE_FAIL = 5;

      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const isRateLimitErr = (msg?: string) =>
        !!msg && /429|403|rate|limit|too many|频繁|限流|超限/i.test(msg);

      const worker = async () => {
        while (cursor < targets.length && !scanAbortRef.current && !rateLimited) {
          const idx = cursor;
          cursor += 1;
          const relPath = targets[idx];
          let res = await readDocContent(relPath);

          // 命中远端限流时退避重试一次，避免盲目高频轰炸 Gitee OpenAPI
          if (!('content' in res) && !scanAbortRef.current && isRateLimitErr(res.error)) {
            await sleep(1800);
            if (!scanAbortRef.current && !rateLimited) {
              res = await readDocContent(relPath);
            }
          }

          if ('content' in res) {
            consecutiveFailed = 0;
            setCachedDocs((prev) => ({ ...prev, [relPath]: res.content }));
          } else {
            failed += 1;
            consecutiveFailed += 1;
            if (consecutiveFailed >= MAX_CONSECUTIVE_FAIL) {
              rateLimited = true;
            }
          }
          done += 1;
          setScanProgress({ done, total: targets.length });

          // 温和节流（约 120ms/篇），降低触发 Gitee 瞬时频率限制的概率
          if (!scanAbortRef.current && !rateLimited && cursor < targets.length) {
            await sleep(120);
          }
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(CONCURRENCY, targets.length) }, () => worker()),
      );
      const okCount = done - failed;
      const remaining = Math.max(0, targets.length - okCount);
      if (scanAbortRef.current) {
        showToast(`已停止扫描（本次补全 ${okCount} 篇，剩余 ${remaining} 篇）`);
      } else if (rateLimited) {
        showToast(
          okCount > 0
            ? `远端接口触发限流已暂停：本次补全 ${okCount} 篇，剩余 ${remaining} 篇请 1 分钟后继续`
            : `远端接口触发限流（剩余 ${remaining} 篇），请约 1 分钟后再点继续扫描`,
          'err',
        );
      } else if (failed > 0) {
        showToast(`扫描完成：成功 ${okCount} 篇，失败 ${failed} 篇`, 'err');
      } else {
        showToast(`扫描建图完成，已补全 ${done} 篇文档航线`, 'ok');
      }
    } finally {
      setScanning(false);
      setScanMode('idle');
    }
  }, [batchFetchDocsFromArchive, readDocContent, scanning, showToast, syncConfig.repo, syncConfig.token, uncachedMdPaths]);

  /** 搜索候选列表 */
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return graph.nodes
      .filter(
        (n) => n.title.toLowerCase().includes(q) || n.relPath.toLowerCase().includes(q),
      )
      .slice(0, 12);
  }, [graph.nodes, searchQuery]);

  const visibleCount = useMemo(() => {
    if (!hideOrphans) return graph.nodes.length;
    return graph.nodes.filter((n) => n.inDegree > 0 || n.outDegree > 0).length;
  }, [graph.nodes, hideOrphans]);

  // 不再在关闭时直接 return null：退场动画与 history 回收由 FullScreenPage 负责，
  // 提前卸载会让关闭过程瞬间消失。
  return (
    <FullScreenPage open={open} onClose={onClose} label="知识星球关系图谱">
    <div
      // 横屏旋转态仍需要自持定位（旋转后以中心定位、宽高互换），
      // 因此外层不套满屏 flex 容器，只把面板本体作为全屏页内容区。
      style={
        cssRotate
          ? {
              // CSS 旋转兜底（screen.orientation.lock 不可用时）：以中心为轴顺时针 90°，
              // 宽高取真实可视视口（visualViewport）的反向尺寸并居中定位，使整页在竖屏视口内呈横屏排布；
              // 不能用 100vh/100vw：移动浏览器 100vh 为大视口高度（含隐藏的地址栏 / 状态栏），
              // 旋转后容器超出可见区域，右侧关闭按钮 / 功能按钮 / 缩放条会被裁切遮挡
              position: 'fixed',
              top: viewportBox.top + viewportBox.height / 2,
              left: viewportBox.left + viewportBox.width / 2,
              width: viewportBox.height,
              height: viewportBox.width,
              transform: 'translate(-50%, -50%) rotate(90deg)',
              transformOrigin: 'center center',
              zIndex: 48,
              display: 'flex',
              flexDirection: 'column',
              background: 'var(--canvas)',
              color: 'var(--text-1)',
              overflow: 'hidden',
            }
          : {
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              background: 'var(--canvas)',
              color: 'var(--text-1)',
            }
      }
    >
      {/* 顶栏：毛玻璃控制条 —— 第一行标题区独占（返回 + 标题 + 统计 + 关闭），第二行功能按钮横向排布 */}
      <div
        className="ap-lg ap-lg-thick"
        style={{
          // CSS 旋转兜底时：物理「顶部状态栏 / 刘海」映射到逻辑左侧、「底部手势条」映射到逻辑右侧，
          // 所以把物理 safe-area 换到左右内边距，避免横屏顶栏被状态栏 / 手势条遮挡
          paddingTop: cssRotate ? 'max(10px, env(safe-area-inset-right))' : 'max(10px, env(safe-area-inset-top))',
          paddingLeft: cssRotate ? 'max(12px, env(safe-area-inset-top))' : 'max(12px, env(safe-area-inset-left))',
          paddingRight: cssRotate ? 'max(12px, env(safe-area-inset-bottom))' : 'max(12px, env(safe-area-inset-right))',
          paddingBottom: 10,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          borderBottom: '0.5px solid var(--line)',
          flexShrink: 0,
          zIndex: 4,
        }}
      >
        {/* Row 1：标题区（标题与「N 星球 · M 航线」副标题完整可读）+ 单一右侧关闭按钮 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <span
            style={{
              width: 30,
              height: 30,
              borderRadius: 9,
              display: 'grid',
              placeItems: 'center',
              background: 'var(--accent-soft)',
              color: 'var(--accent)',
              flexShrink: 0,
            }}
          >
            <PlanetOrbitIcon size={17} />
          </span>
          <div style={{ minWidth: 0, flex: 1, overflow: 'hidden' }}>
            <div
              style={{
                fontSize: 'calc(15px * var(--fs))',
                fontWeight: 650,
                color: 'var(--text-1)',
                lineHeight: 1.2,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              知识星球
            </div>
            <div
              className="ap-din"
              style={{
                fontSize: 'calc(11px * var(--fs))',
                color: 'var(--text-3)',
                marginTop: 1,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {scanning
                ? scanMode === 'archive'
                  ? '正在打包拉取远端文档…'
                  : `扫描中 ${scanProgress.done}/${scanProgress.total}…`
                : `${visibleCount} 星球 · ${graph.edges.length} 航线${
                    uncachedMdPaths.length > 0 ? ` · ${uncachedMdPaths.length} 篇待扫描` : ''
                  }`}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭知识星球"
            title="关闭"
            className="m-iconbtn"
            style={{ width: 34, height: 34 }}
          >
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>

        {/* Row 2：搜索飞跃定位 + 横竖屏 / 星轨律动 / 隐藏孤星 / 全图 / 扫描建图（横向排布，窄屏可横向滑动） */}
        <div className="m-scroll" style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
            <span
              style={{
                position: 'absolute',
                left: 9,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-3)',
                display: 'flex',
                pointerEvents: 'none',
              }}
            >
              <Search size={13} strokeWidth={2} />
            </span>
            <input
              className="ap-input"
              value={searchQuery}
              onFocus={() => setSearchFocused(true)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchFocused(true);
              }}
              placeholder="搜索飞跃定位…"
              aria-label="搜索星球飞跃定位"
              style={{
                width: '100%',
                paddingLeft: 28,
                paddingRight: searchQuery ? 26 : 10,
                paddingTop: 6,
                paddingBottom: 6,
                fontSize: 'calc(12px * var(--fs))',
                borderRadius: 999,
              }}
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => setSearchQuery('')}
                style={{
                  position: 'absolute',
                  right: 7,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  border: 0,
                  background: 'transparent',
                  color: 'var(--text-3)',
                  display: 'flex',
                  cursor: 'pointer',
                  padding: 2,
                }}
              >
                <X size={13} strokeWidth={2.2} />
              </button>
            )}

            {/* 搜索结果下拉浮层 */}
            {searchFocused && searchQuery.trim().length > 0 && (
              <div
                className="ap-lg ap-lg-thick"
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  top: 'calc(100% + 6px)',
                  maxHeight: 240,
                  overflowY: 'auto',
                  borderRadius: 12,
                  border: '0.5px solid var(--line)',
                  boxShadow: 'var(--shadow-float)',
                  padding: 4,
                  zIndex: 10,
                }}
              >
                {searchResults.length === 0 ? (
                  <div
                    style={{
                      padding: '12px 10px',
                      textAlign: 'center',
                      fontSize: 'calc(12px * var(--fs))',
                      color: 'var(--text-3)',
                    }}
                  >
                    未找到匹配的文档星球
                  </div>
                ) : (
                  searchResults.map((item) => (
                    <button
                      key={item.path}
                      type="button"
                      onClick={() => handleFlyToNode(item.path)}
                      style={{
                        width: '100%',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'flex-start',
                        gap: 1,
                        padding: '7px 10px',
                        borderRadius: 8,
                        border: 0,
                        background: 'transparent',
                        textAlign: 'left',
                        cursor: 'pointer',
                      }}
                    >
                      <span
                        style={{
                          fontSize: 'calc(12.5px * var(--fs))',
                          fontWeight: 600,
                          color: 'var(--text-1)',
                          maxWidth: '100%',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {item.title}
                      </span>
                      <span
                        className="ap-din"
                        style={{
                          fontSize: 'calc(10.5px * var(--fs))',
                          color: 'var(--text-3)',
                          maxWidth: '100%',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {item.folder || '根目录'} · 出 {item.outDegree} / 入 {item.inDegree}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {/* 功能按钮组：同一行横向排布并保留 6px 间隙，不与标题区抢行宽 */}
          <button
            type="button"
            onClick={() => setLandscapeRequested((v) => !v)}
            aria-pressed={landscapeRequested}
            aria-label={landscapeRequested ? '恢复竖屏' : '进入横屏'}
            title={landscapeRequested ? '恢复竖屏' : '进入横屏'}
            className="m-iconbtn"
            style={{
              width: 32,
              height: 32,
              flexShrink: 0,
              ...(landscapeRequested ? { background: 'var(--accent-soft)', color: 'var(--accent)' } : null),
            }}
          >
            <RotateDeviceIcon size={16} />
          </button>

          <button
            type="button"
            onClick={() => setAmbientMotion((v) => !v)}
            aria-pressed={ambientMotion}
            aria-label="星轨律动开关"
            title={ambientMotion ? '关闭星轨律动' : '开启星轨律动'}
            className="m-iconbtn"
            style={{
              width: 32,
              height: 32,
              flexShrink: 0,
              ...(ambientMotion ? { background: 'var(--accent-soft)', color: 'var(--accent)' } : null),
            }}
          >
            <Sparkles size={15} strokeWidth={2.1} />
          </button>

          <button
            type="button"
            onClick={() => setHideOrphans((v) => !v)}
            aria-pressed={hideOrphans}
            aria-label="隐藏孤星开关"
            title={hideOrphans ? '显示孤星' : '隐藏孤星'}
            className="m-iconbtn"
            style={{
              width: 32,
              height: 32,
              flexShrink: 0,
              ...(hideOrphans ? { background: 'var(--accent-soft)', color: 'var(--accent)' } : null),
            }}
          >
            <EyeOff size={15} strokeWidth={2.1} />
          </button>

          <button
            type="button"
            onClick={handleFitAll}
            aria-label="回到中心"
            title="回到中心"
            className="m-iconbtn"
            style={{ width: 32, height: 32, flexShrink: 0 }}
          >
            <FocusCenterIcon size={16} />
          </button>

          <button
            type="button"
            onClick={() => void handleScanBuildGraph()}
            aria-label={scanning ? '停止扫描建图' : '扫描建图'}
            title={scanning ? '停止扫描建图' : '扫描建图'}
            className="m-iconbtn"
            style={{
              width: 32,
              height: 32,
              flexShrink: 0,
              ...(scanning ? { background: 'var(--accent-soft)', color: 'var(--accent)' } : null),
            }}
          >
            {scanning ? (
              <Loader2 size={15} strokeWidth={2.2} className="ap-spin" />
            ) : (
              <Radar size={15} strokeWidth={2.1} />
            )}
          </button>
        </div>
      </div>

      {/* 主画布舞台 */}
      <div
        ref={stageRef}
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 0,
          overflow: 'hidden',
        }}
      >
        {graph.nodes.length === 0 ? (
          <div
            style={{
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 28,
              textAlign: 'center',
              color: 'var(--text-3)',
              gap: 8,
            }}
          >
            <Compass size={32} strokeWidth={1.6} style={{ color: 'var(--text-4)' }} />
            <div style={{ fontSize: 'calc(14px * var(--fs))', fontWeight: 600, color: 'var(--text-2)' }}>
              暂无可展示的知识星球
            </div>
            <div style={{ fontSize: 'calc(12.5px * var(--fs))', lineHeight: 1.6 }}>
              同步知识库目录或新建文档后，即可在此星图探索文档间的引用关系。
            </div>
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUpOrCancel}
            onPointerCancel={handlePointerUpOrCancel}
            style={{
              width: '100%',
              height: '100%',
              display: 'block',
              touchAction: 'none',
            }}
          />
        )}

        {/* 扫描建图时在星图中央扩散的雷达扫描光环动效 */}
        {scanning && (
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              inset: 0,
              display: 'grid',
              placeItems: 'center',
              pointerEvents: 'none',
              zIndex: 2,
              overflow: 'hidden',
            }}
          >
            <span className="m-planet-radar-sweep" />
            <span className="m-planet-radar-ring" />
            <span className="m-planet-radar-ring" style={{ animationDelay: '0.7s' }} />
            <span className="m-planet-radar-ring" style={{ animationDelay: '1.4s' }} />
          </div>
        )}

        {/* 未扫描文档引导胶囊：存在未扫描文档时居中浮出，点击即触发扫描建图 */}
        {graph.nodes.length > 0 && (uncachedMdPaths.length > 0 || scanning) && !selectedNode && (
          <button
            type="button"
            onClick={() => void handleScanBuildGraph()}
            className="ap-lg ap-lg-thick ap-tap ap-fade-in"
            style={{
              position: 'absolute',
              left: '50%',
              transform: 'translateX(-50%)',
              bottom: cssRotate
                ? 'max(58px, calc(52px + env(safe-area-inset-left)))'
                : 'max(62px, calc(54px + env(safe-area-inset-bottom)))',
              maxWidth: 'calc(100% - 28px)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
              padding: '8px 14px',
              borderRadius: 999,
              border: '0.5px solid var(--accent-line)',
              boxShadow: 'var(--shadow-float)',
              color: 'var(--text-1)',
              fontSize: 'calc(12px * var(--fs))',
              fontWeight: 600,
              cursor: 'pointer',
              zIndex: 3,
              whiteSpace: 'nowrap',
            }}
          >
            {scanning ? (
              <Loader2 size={14} strokeWidth={2.2} className="ap-spin" style={{ color: 'var(--accent)', flexShrink: 0 }} />
            ) : (
              <Radar size={14} strokeWidth={2.1} style={{ color: 'var(--accent)', flexShrink: 0 }} />
            )}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {scanning
                ? scanMode === 'archive'
                  ? '正在打包拉取远端文档…'
                  : `正在扫描构建星图 ${scanProgress.done}/${scanProgress.total} · 点击停止`
                : `发现 ${uncachedMdPaths.length} 篇未关联文档 · 点击扫描构建星图`}
            </span>
          </button>
        )}

        {/* 右下角缩放条：- / 比例% / + */}
        {graph.nodes.length > 0 && (
          <div
            className="ap-lg ap-lg-thick"
            style={{
              position: 'absolute',
              // CSS 旋转兜底时逻辑右侧对应物理底部（手势条），用 env(safe-area-inset-bottom) 让开
              right: cssRotate ? 'max(12px, env(safe-area-inset-bottom))' : 'max(12px, env(safe-area-inset-right))',
              bottom: cssRotate
                ? selectedNode
                  ? 'calc(142px + env(safe-area-inset-left))'
                  : 'max(16px, env(safe-area-inset-left))'
                : selectedNode
                  ? 'calc(142px + env(safe-area-inset-bottom))'
                  : 'max(16px, env(safe-area-inset-bottom))',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 2,
              padding: '3px 4px',
              borderRadius: 999,
              border: '0.5px solid var(--line)',
              boxShadow: 'var(--shadow-float)',
              zIndex: 3,
              transition: 'bottom 0.2s var(--ease)',
            }}
          >
            <button
              type="button"
              aria-label="缩小星图"
              onClick={() => handleZoomStep(0.8)}
              className="ap-tap"
              style={{
                width: 28,
                height: 28,
                borderRadius: 999,
                border: 0,
                background: 'transparent',
                color: 'var(--text-2)',
                display: 'grid',
                placeItems: 'center',
                cursor: 'pointer',
              }}
            >
              <Minus size={14} strokeWidth={2.2} />
            </button>
            <button
              type="button"
              aria-label="重置缩放至 100%"
              onClick={() => handleZoomStep('reset')}
              className="ap-din ap-tap"
              style={{
                minWidth: 44,
                height: 28,
                borderRadius: 999,
                border: 0,
                background: 'transparent',
                color: 'var(--text-1)',
                fontSize: 'calc(11.5px * var(--fs))',
                fontWeight: 600,
                cursor: 'pointer',
                padding: '0 4px',
              }}
            >
              {zoomPercent}%
            </button>
            <button
              type="button"
              aria-label="放大星图"
              onClick={() => handleZoomStep(1.25)}
              className="ap-tap"
              style={{
                width: 28,
                height: 28,
                borderRadius: 999,
                border: 0,
                background: 'transparent',
                color: 'var(--text-2)',
                display: 'grid',
                placeItems: 'center',
                cursor: 'pointer',
              }}
            >
              <Plus size={14} strokeWidth={2.2} />
            </button>
          </div>
        )}

        {/* 选中星球毛玻璃信息卡 */}
        {selectedNode && (
          <div
            className="ap-lg ap-lg-thick ap-sheet-in"
            style={{
              position: 'absolute',
              // CSS 旋转兜底时：逻辑左=物理顶（状态栏）、逻辑右=物理底（手势条）、逻辑底=物理左
              left: cssRotate ? 'max(12px, env(safe-area-inset-top))' : 12,
              right: cssRotate ? 'max(12px, env(safe-area-inset-bottom))' : 12,
              bottom: cssRotate ? 'max(12px, env(safe-area-inset-left))' : 'max(12px, env(safe-area-inset-bottom))',
              borderRadius: 16,
              border: '0.5px solid var(--line)',
              boxShadow: 'var(--shadow-float)',
              padding: '12px 14px',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              zIndex: 4,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    marginBottom: 4,
                    flexWrap: 'wrap',
                  }}
                >
                  <span
                    style={{
                      fontSize: 'calc(10.5px * var(--fs))',
                      fontWeight: 600,
                      padding: '2px 7px',
                      borderRadius: 999,
                      background: 'var(--accent-soft)',
                      color: 'var(--accent)',
                    }}
                  >
                    {resolveArchetypeLabel(selectedNode)}
                  </span>
                  <span
                    className="ap-din"
                    style={{
                      fontSize: 'calc(11px * var(--fs))',
                      color: 'var(--text-3)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {selectedNode.folder || '根目录'}
                  </span>
                </div>
                <div
                  style={{
                    fontSize: 'calc(15px * var(--fs))',
                    fontWeight: 650,
                    color: 'var(--text-1)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {selectedNode.title}
                </div>
              </div>
              <button
                type="button"
                aria-label="取消选中星球"
                onClick={() => {
                  selectedNodeRef.current = null;
                  setSelectedNode(null);
                  scheduleFrame();
                }}
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 999,
                  border: 0,
                  background: 'var(--bg-subtle)',
                  color: 'var(--text-3)',
                  display: 'grid',
                  placeItems: 'center',
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                <X size={14} strokeWidth={2.2} />
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div
                className="ap-din"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  fontSize: 'calc(12px * var(--fs))',
                  color: 'var(--text-2)',
                }}
              >
                <span>
                  出链 <strong style={{ color: 'var(--accent)' }}>{selectedNode.outDegree}</strong>
                </span>
                <span>
                  入链 <strong style={{ color: 'var(--status-sky)' }}>{selectedNode.inDegree}</strong>
                </span>
              </div>

              <button
                type="button"
                onClick={() => onOpenDoc(selectedNode.path)}
                className="ap-tap"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '8px 14px',
                  borderRadius: 999,
                  border: 0,
                  background: 'var(--accent)',
                  color: 'var(--accent-ink)',
                  fontSize: 'calc(12.5px * var(--fs))',
                  fontWeight: 600,
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                <BookOpen size={14} strokeWidth={2.1} />
                <span>打开文档</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
    </FullScreenPage>
  );
}
