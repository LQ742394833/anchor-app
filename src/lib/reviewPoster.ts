import type { Project, Task } from '@/domain/types';
import type { ReviewSnapshot } from '@/domain/review';
import { parseLocalDate } from '@/domain/date';
import { getProjectColorMeta } from '@/domain/projectColor';
import { getTaskDisplayTitle } from '@/domain/taskContent';

export interface ReviewPosterHeatCell {
  ymd: string;
  count: number;
  level: number;
}

export interface ReviewPosterInput {
  review: ReviewSnapshot;
  projects: Project[];
  heatCells: ReviewPosterHeatCell[];
  lang?: 'zh' | 'en';
}

export interface ReviewPosterExportResult {
  mode: 'share' | 'download' | 'cancelled';
  fileName: string;
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

interface PosterPalette {
  isDark: boolean;
  canvas: string;
  surface: string;
  bgSubtle: string;
  accent: string;
  accentRgb: Rgb;
  sky: string;
  green: string;
  orange: string;
  red: string;
  text1: string;
  text2: string;
  text3: string;
  line: string;
  glassFill: string;
  glassBorder: string;
  glassInnerTop: string;
}

const POSTER_W = 750;
const POSTER_DPR = 2;
const PAD_X = 40;
const CARD_W = POSTER_W - PAD_X * 2;
const FONT_SANS =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
const FONT_DIN = '"DIN Alternate", "Bahnschrift", "SF Pro Rounded", sans-serif';

function parseColor(raw: string, fallback: Rgb): Rgb {
  const s = raw.trim();
  if (s.startsWith('#')) {
    let hex = s.slice(1);
    if (hex.length === 3) {
      hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    }
    if (hex.length >= 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return { r, g, b };
      }
    }
  }
  const m = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (m) {
    return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]) };
  }
  return fallback;
}

function rgba(rgb: Rgb, alpha: number): string {
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
}

/** 解析 CSS 变量或颜色字符串为 Canvas 可用的真实色值 */
function resolveCssColor(styles: CSSStyleDeclaration, raw: string, fallback: string): string {
  const trimmed = raw.trim();
  const varMatch = trimmed.match(/^var\((--[^,)]+)(?:,\s*([^)]+))?\)$/);
  if (varMatch) {
    const val = styles.getPropertyValue(varMatch[1]).trim();
    if (val) return val;
    if (varMatch[2]) return varMatch[2].trim();
    return fallback;
  }
  return trimmed || fallback;
}

function readPosterPalette(): PosterPalette {
  const root = document.documentElement;
  const styles = getComputedStyle(root);
  const get = (token: string, fallback: string) =>
    styles.getPropertyValue(token).trim() || fallback;
  const isDark = root.getAttribute('data-theme') === 'dark';

  const canvas = get('--canvas', isDark ? '#111921' : '#E7EEF0');
  const surface = get('--bg-card-solid', isDark ? '#19242F' : '#F8FBFC');
  const bgSubtle = get('--bg-subtle', isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,35,43,0.05)');
  const accent = get('--accent', isDark ? '#DDA95E' : '#9A7330');
  const accentRgb = parseColor(accent, isDark ? { r: 221, g: 169, b: 94 } : { r: 154, g: 115, b: 48 });
  const sky = get('--status-sky', isDark ? '#66BBE2' : '#2579A3');
  const green = get('--status-green', isDark ? '#52C991' : '#1F9960');
  const orange = get('--status-orange', isDark ? '#E8A559' : '#C97B23');
  const red = get('--status-red', isDark ? '#EA766E' : '#CF4340');
  const text1 = get('--text-1', isDark ? '#F1F6FA' : '#10242C');
  const text2 = get('--text-2', isDark ? '#B3C3D0' : '#445C66');
  const text3 = get('--text-3', isDark ? '#7B90A1' : '#6D838D');
  const line = get('--line', isDark ? 'rgba(255,255,255,0.12)' : 'rgba(16,36,44,0.12)');

  return {
    isDark,
    canvas,
    surface,
    bgSubtle,
    accent,
    accentRgb,
    sky,
    green,
    orange,
    red,
    text1,
    text2,
    text3,
    line,
    glassFill: isDark ? 'rgba(24, 35, 46, 0.78)' : 'rgba(255, 255, 255, 0.80)',
    glassBorder: isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(16, 36, 44, 0.09)',
    glassInnerTop: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 255, 255, 0.90)',
  };
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawGlassCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  pal: PosterPalette,
) {
  ctx.save();
  ctx.shadowColor = pal.isDark ? 'rgba(0, 0, 0, 0.32)' : 'rgba(16, 36, 44, 0.08)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  roundRect(ctx, x, y, w, h, r);
  ctx.fillStyle = pal.glassFill;
  ctx.fill();
  ctx.restore();

  // 顶部微高光
  ctx.save();
  roundRect(ctx, x, y, w, h, r);
  ctx.clip();
  const topGrad = ctx.createLinearGradient(x, y, x, y + 36);
  topGrad.addColorStop(0, pal.glassInnerTop);
  topGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = topGrad;
  ctx.fillRect(x, y, w, 36);
  ctx.restore();

  // 细描边
  roundRect(ctx, x, y, w, h, r);
  ctx.strokeStyle = pal.glassBorder;
  ctx.lineWidth = 1;
  ctx.stroke();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = '…';
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(text.slice(0, mid) + ellipsis).width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return text.slice(0, Math.max(0, lo)) + ellipsis;
}

/** 绘制 Anchor 简洁锚徽标 */
function drawAnchorEmblem(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 顶环
  ctx.beginPath();
  ctx.arc(cx, cy - r * 0.52, r * 0.2, 0, Math.PI * 2);
  ctx.stroke();

  // 竖杆
  ctx.beginPath();
  ctx.moveTo(cx, cy - r * 0.32);
  ctx.lineTo(cx, cy + r * 0.56);
  ctx.stroke();

  // 横杠
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.38, cy - r * 0.08);
  ctx.lineTo(cx + r * 0.38, cy - r * 0.08);
  ctx.stroke();

  // 底部弧爪
  ctx.beginPath();
  ctx.arc(cx, cy + r * 0.05, r * 0.54, Math.PI * 0.16, Math.PI * 0.84);
  ctx.stroke();

  ctx.restore();
}

function heatCellColor(level: number, pal: PosterPalette): string {
  if (level <= 0) return pal.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(16,36,44,0.06)';
  if (level === 1) return rgba(pal.accentRgb, pal.isDark ? 0.24 : 0.22);
  if (level === 2) return rgba(pal.accentRgb, pal.isDark ? 0.54 : 0.52);
  return pal.accent;
}

/**
 * 纯离线 Canvas 2D 绘制 Anchor 磨砂玻璃复盘长图（2x Retina，宽 750px，自适应高度）
 */
export function renderReviewPosterCanvas(input: ReviewPosterInput): HTMLCanvasElement {
  const { review, projects, heatCells, lang = 'zh' } = input;
  const pal = readPosterPalette();
  const rootStyles = getComputedStyle(document.documentElement);
  const projMap = new Map(projects.map((p) => [p.id, p]));

  // 取最多 28 天热力格，并对齐到周一..周日列
  const matrixCells = heatCells.slice(-28);
  const leadingBlanks =
    matrixCells.length > 0 ? (parseLocalDate(matrixCells[0].ymd).getDay() + 6) % 7 : 0;
  const totalSlots = leadingBlanks + matrixCells.length;
  const heatRows = Math.max(1, Math.ceil(totalSlots / 7));

  const effortItems = review.personal.effortByProject.slice(0, 8);
  const MAX_DONE_ROWS = 30;
  const MAX_CREATED_ROWS = 25;
  const MAX_DOC_ROWS = 20;
  const doneItems: Task[] = review.personal.doneTasks.slice(0, MAX_DONE_ROWS);
  const doneOverflow = Math.max(0, review.personal.doneTasks.length - doneItems.length);
  const createdItems: Task[] = review.personal.createdTasks.slice(0, MAX_CREATED_ROWS);
  const createdOverflow = Math.max(0, review.personal.createdTasks.length - createdItems.length);
  const docItems = review.personal.docs.slice(0, MAX_DOC_ROWS);
  const docOverflow = Math.max(0, review.personal.docs.length - docItems.length);

  // 预先精确计算总高度
  const headerH = review.personal.bestDay ? 156 : 134;
  const kpiCardH = 148;
  const heatCellSize = 36;
  const heatGap = 10;
  const heatCardH = matrixCells.length > 0 ? 78 + 26 + heatRows * heatCellSize + (heatRows - 1) * heatGap + 24 : 0;
  const effortCardH = effortItems.length > 0 ? 64 + effortItems.length * 42 + 12 : 0;
  const doneCardH =
    doneItems.length > 0
      ? 66 + doneItems.length * 52 + (doneOverflow > 0 ? 32 : 0) + 12
      : 0;
  const createdCardH =
    createdItems.length > 0
      ? 66 + createdItems.length * 46 + (createdOverflow > 0 ? 32 : 0) + 12
      : 0;
  const docsCardH =
    docItems.length > 0
      ? 66 + docItems.length * 44 + (docOverflow > 0 ? 32 : 0) + 12
      : 94;
  const footerH = 74;

  const sectionGap = 20;
  let totalH = 38 + headerH + sectionGap + kpiCardH;
  if (heatCardH > 0) totalH += sectionGap + heatCardH;
  if (effortCardH > 0) totalH += sectionGap + effortCardH;
  if (doneCardH > 0) totalH += sectionGap + doneCardH;
  if (createdCardH > 0) totalH += sectionGap + createdCardH;
  if (docsCardH > 0) totalH += sectionGap + docsCardH;
  totalH += sectionGap + footerH;

  const canvas = document.createElement('canvas');
  canvas.width = POSTER_W * POSTER_DPR;
  canvas.height = totalH * POSTER_DPR;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.scale(POSTER_DPR, POSTER_DPR);

  // 1. 背景底色 + 柔和强调色氛围晕光
  ctx.fillStyle = pal.canvas;
  ctx.fillRect(0, 0, POSTER_W, totalH);

  const glow1 = ctx.createRadialGradient(POSTER_W * 0.86, 90, 10, POSTER_W * 0.86, 90, 360);
  glow1.addColorStop(0, rgba(pal.accentRgb, pal.isDark ? 0.22 : 0.16));
  glow1.addColorStop(1, rgba(pal.accentRgb, 0));
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, POSTER_W, totalH);

  const glow2 = ctx.createRadialGradient(POSTER_W * 0.14, totalH * 0.72, 10, POSTER_W * 0.14, totalH * 0.72, 340);
  glow2.addColorStop(0, rgba(pal.accentRgb, pal.isDark ? 0.14 : 0.11));
  glow2.addColorStop(1, rgba(pal.accentRgb, 0));
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, POSTER_W, totalH);

  let y = 38;

  // 2. Anchor 品牌头与周期标题
  {
    // 左侧品牌徽标
    roundRect(ctx, PAD_X, y, 42, 42, 12);
    ctx.fillStyle = rgba(pal.accentRgb, pal.isDark ? 0.22 : 0.15);
    ctx.fill();
    ctx.strokeStyle = rgba(pal.accentRgb, 0.38);
    ctx.lineWidth = 1;
    ctx.stroke();
    drawAnchorEmblem(ctx, PAD_X + 21, y + 21, 14, pal.accent);

    ctx.fillStyle = pal.text1;
    ctx.font = `700 18px ${FONT_SANS}`;
    ctx.textBaseline = 'middle';
    ctx.fillText('ANCHOR · 锚点复盘', PAD_X + 54, y + 14);

    ctx.fillStyle = pal.text3;
    ctx.font = `500 13px ${FONT_DIN}`;
    ctx.fillText(`${review.period.startDate} ~ ${review.period.endDate}`, PAD_X + 54, y + 34);

    // 周期主标题
    ctx.fillStyle = pal.text1;
    ctx.font = `700 34px ${FONT_SANS}`;
    ctx.textBaseline = 'alphabetic';
    const titleText = truncateText(ctx, review.period.label, CARD_W);
    ctx.fillText(titleText, PAD_X, y + 98);

    // 最佳日副标
    if (review.personal.bestDay) {
      const bestStr = `最高产的一天：${review.personal.bestDay.date} · 完成 ${review.personal.bestDay.count} 项`;
      ctx.fillStyle = pal.text2;
      ctx.font = `500 15px ${FONT_SANS}`;
      ctx.fillText(bestStr, PAD_X, y + 132);
    }

    y += headerH + sectionGap;
  }

  // 3. 五项核心 KPI + 圆环完成率
  {
    drawGlassCard(ctx, PAD_X, y, CARD_W, kpiCardH, 22, pal);

    const ringColW = 152;
    const metricsW = CARD_W - ringColW;
    const colW = metricsW / 4;
    const metrics = [
      { label: '完成', value: review.personal.doneCount, color: pal.accent },
      { label: '新建', value: review.personal.createdCount, color: pal.sky },
      { label: '文档', value: review.personal.docsCount, color: pal.green },
      { label: '灵感', value: review.personal.notesCount, color: pal.orange },
    ];
    const maxVal = Math.max(1, ...metrics.map((m) => m.value));

    metrics.forEach((m, idx) => {
      const cx = PAD_X + colW * idx + colW / 2;
      if (idx > 0) {
        ctx.beginPath();
        ctx.moveTo(PAD_X + colW * idx, y + 24);
        ctx.lineTo(PAD_X + colW * idx, y + kpiCardH - 24);
        ctx.strokeStyle = pal.glassBorder;
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = pal.text1;
      ctx.font = `700 36px ${FONT_DIN}`;
      ctx.fillText(String(m.value), cx, y + 54);

      ctx.fillStyle = pal.text3;
      ctx.font = `500 15px ${FONT_SANS}`;
      ctx.fillText(m.label, cx, y + 92);

      // 底部迷你进度条
      const barW = colW - 36;
      const barX = cx - barW / 2;
      const barY = y + 116;
      roundRect(ctx, barX, barY, barW, 5, 3);
      ctx.fillStyle = pal.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(16,36,44,0.08)';
      ctx.fill();

      const fillPct = m.value > 0 ? Math.max(0.14, m.value / maxVal) : 0;
      if (fillPct > 0) {
        roundRect(ctx, barX, barY, barW * fillPct, 5, 3);
        ctx.fillStyle = m.color;
        ctx.fill();
      }
    });

    // 分割线 + 第 5 栏圆环完成率
    const ringSepX = PAD_X + metricsW;
    ctx.beginPath();
    ctx.moveTo(ringSepX, y + 20);
    ctx.lineTo(ringSepX, y + kpiCardH - 20);
    ctx.strokeStyle = pal.glassBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    const rcx = ringSepX + ringColW / 2;
    const rcy = y + 64;
    const ringR = 36;
    const rate = Math.min(100, Math.max(0, review.personal.completionRate));

    ctx.beginPath();
    ctx.arc(rcx, rcy, ringR, 0, Math.PI * 2);
    ctx.strokeStyle = pal.isDark ? 'rgba(255,255,255,0.10)' : 'rgba(16,36,44,0.09)';
    ctx.lineWidth = 7;
    ctx.stroke();

    if (rate > 0) {
      ctx.beginPath();
      ctx.arc(rcx, rcy, ringR, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * rate) / 100);
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = pal.accent;
    ctx.font = `700 20px ${FONT_DIN}`;
    ctx.fillText(`${rate}%`, rcx, rcy + 1);

    ctx.fillStyle = pal.text3;
    ctx.font = `500 13px ${FONT_SANS}`;
    ctx.fillText('完成率', rcx, y + 122);

    ctx.textAlign = 'left';
    y += kpiCardH + sectionGap;
  }

  // 4. 完成热力矩阵
  if (heatCardH > 0) {
    drawGlassCard(ctx, PAD_X, y, CARD_W, heatCardH, 22, pal);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = pal.text1;
    ctx.font = `600 18px ${FONT_SANS}`;
    ctx.fillText(`完成热力 · 近 ${matrixCells.length} 天`, PAD_X + 24, y + 36);

    // 右侧图例
    const legendRight = PAD_X + CARD_W - 24;
    ctx.textAlign = 'right';
    ctx.fillStyle = pal.text3;
    ctx.font = `500 13px ${FONT_SANS}`;
    ctx.fillText('多', legendRight, y + 36);
    for (let lv = 3; lv >= 0; lv -= 1) {
      const lx = legendRight - 22 - (3 - lv) * 18 - 12;
      roundRect(ctx, lx, y + 30, 12, 12, 3);
      ctx.fillStyle = heatCellColor(lv, pal);
      ctx.fill();
    }
    ctx.fillText('少', legendRight - 22 - 4 * 18 - 4, y + 36);

    // 7 列居中排版
    const gridW = 7 * heatCellSize + 6 * heatGap;
    const gridStartX = PAD_X + (CARD_W - gridW) / 2;
    const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
    ctx.textAlign = 'center';
    ctx.fillStyle = pal.text3;
    ctx.font = `500 12px ${FONT_SANS}`;
    weekdays.forEach((wd, col) => {
      const wx = gridStartX + col * (heatCellSize + heatGap) + heatCellSize / 2;
      ctx.fillText(wd, wx, y + 74);
    });

    const cellsTop = y + 92;
    matrixCells.forEach((cell, i) => {
      const slot = leadingBlanks + i;
      const row = Math.floor(slot / 7);
      const col = slot % 7;
      const cx = gridStartX + col * (heatCellSize + heatGap);
      const cy = cellsTop + row * (heatCellSize + heatGap);
      roundRect(ctx, cx, cy, heatCellSize, heatCellSize, 8);
      ctx.fillStyle = heatCellColor(cell.level, pal);
      ctx.fill();
      if (cell.level === 1) {
        ctx.strokeStyle = rgba(pal.accentRgb, 0.45);
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    });

    ctx.textAlign = 'left';
    y += heatCardH + sectionGap;
  }

  // 5. 项目精力分布条
  if (effortCardH > 0) {
    drawGlassCard(ctx, PAD_X, y, CARD_W, effortCardH, 22, pal);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = pal.text1;
    ctx.font = `600 18px ${FONT_SANS}`;
    ctx.fillText('项目精力分布', PAD_X + 24, y + 34);

    let rowY = y + 68;
    const innerW = CARD_W - 48;
    effortItems.forEach((item) => {
      const proj = item.projectId === '__none' ? null : projMap.get(item.projectId) ?? null;
      const meta = getProjectColorMeta(proj);
      const dotColor = proj ? resolveCssColor(rootStyles, meta.dot, pal.accent) : pal.text3;

      ctx.beginPath();
      ctx.arc(PAD_X + 29, rowY, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = dotColor;
      ctx.fill();

      ctx.fillStyle = pal.text2;
      ctx.font = `500 15px ${FONT_SANS}`;
      ctx.textAlign = 'left';
      ctx.fillText(truncateText(ctx, item.name || '未归类', innerW - 110), PAD_X + 42, rowY);

      ctx.fillStyle = pal.text3;
      ctx.font = `600 14px ${FONT_DIN}`;
      ctx.textAlign = 'right';
      ctx.fillText(`${item.count} (${item.share}%)`, PAD_X + CARD_W - 24, rowY);

      const barY = rowY + 14;
      roundRect(ctx, PAD_X + 24, barY, innerW, 6, 3);
      ctx.fillStyle = pal.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(16,36,44,0.07)';
      ctx.fill();

      const barFillW = Math.max(8, (innerW * Math.min(100, item.share)) / 100);
      roundRect(ctx, PAD_X + 24, barY, barFillW, 6, 3);
      ctx.fillStyle = dotColor;
      ctx.fill();

      rowY += 42;
    });

    ctx.textAlign = 'left';
    y += effortCardH + sectionGap;
  }

  // 6. 已完成待办明细（完整覆盖至多 30 条）
  if (doneCardH > 0) {
    drawGlassCard(ctx, PAD_X, y, CARD_W, doneCardH, 22, pal);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = pal.text1;
    ctx.font = `600 18px ${FONT_SANS}`;
    ctx.fillText('已完成待办明细', PAD_X + 24, y + 34);

    ctx.textAlign = 'right';
    ctx.fillStyle = pal.green;
    ctx.font = `600 14px ${FONT_DIN}`;
    ctx.fillText(`共 ${review.personal.doneTasks.length} 项`, PAD_X + CARD_W - 24, y + 34);

    const prioMap: Record<number, string> = {
      1: pal.red,
      2: pal.orange,
      3: pal.accent,
      4: pal.text3,
    };

    let rowY = y + 72;
    doneItems.forEach((task, idx) => {
      if (idx > 0) {
        ctx.beginPath();
        ctx.moveTo(PAD_X + 44, rowY - 24);
        ctx.lineTo(PAD_X + CARD_W - 24, rowY - 24);
        ctx.strokeStyle = pal.glassBorder;
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      const pColor = prioMap[task.prio] || pal.text3;
      ctx.beginPath();
      ctx.arc(PAD_X + 30, rowY, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = pColor;
      ctx.fill();

      const proj = task.projectId ? projMap.get(task.projectId) ?? null : null;
      const rightReserve = proj ? 148 : 54;
      const titleMaxW = CARD_W - 48 - 22 - rightReserve;

      ctx.textAlign = 'left';
      ctx.fillStyle = pal.text1;
      ctx.font = `500 16px ${FONT_SANS}`;
      const title = truncateText(ctx, getTaskDisplayTitle(task, lang), titleMaxW);
      ctx.fillText(title, PAD_X + 44, rowY);

      // 右侧 P1..P4 徽标 + 可选项目标签
      let rx = PAD_X + CARD_W - 24;
      ctx.font = `600 12px ${FONT_DIN}`;
      const prioLabel = `P${task.prio}`;
      const prioW = ctx.measureText(prioLabel).width + 14;
      roundRect(ctx, rx - prioW, rowY - 11, prioW, 22, 7);
      ctx.fillStyle = pal.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(16,36,44,0.06)';
      ctx.fill();
      ctx.textAlign = 'center';
      ctx.fillStyle = pColor;
      ctx.fillText(prioLabel, rx - prioW / 2, rowY + 0.5);
      rx -= prioW + 8;

      if (proj) {
        const meta = getProjectColorMeta(proj);
        const dotColor = resolveCssColor(rootStyles, meta.dot, pal.accent);
        const pRgb = parseColor(dotColor, pal.accentRgb);
        ctx.font = `500 12px ${FONT_SANS}`;
        const pName = truncateText(ctx, proj.name, 88);
        const pW = ctx.measureText(pName).width + 16;
        roundRect(ctx, rx - pW, rowY - 11, pW, 22, 11);
        ctx.fillStyle = rgba(pRgb, pal.isDark ? 0.2 : 0.14);
        ctx.fill();
        ctx.textAlign = 'center';
        ctx.fillStyle = dotColor;
        ctx.fillText(pName, rx - pW / 2, rowY + 0.5);
      }

      rowY += 52;
    });

    if (doneOverflow > 0) {
      ctx.textAlign = 'center';
      ctx.fillStyle = pal.text3;
      ctx.font = `500 13px ${FONT_SANS}`;
      ctx.fillText(`还有 ${doneOverflow} 项已完成待办未全部展开`, POSTER_W / 2, rowY - 8);
    }

    ctx.textAlign = 'left';
    y += doneCardH + sectionGap;
  }

  // 7. 新建待办明细
  if (createdCardH > 0) {
    drawGlassCard(ctx, PAD_X, y, CARD_W, createdCardH, 22, pal);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = pal.text1;
    ctx.font = `600 18px ${FONT_SANS}`;
    ctx.fillText('新建待办明细', PAD_X + 24, y + 34);

    ctx.textAlign = 'right';
    ctx.fillStyle = pal.sky;
    ctx.font = `600 14px ${FONT_DIN}`;
    ctx.fillText(`共 ${review.personal.createdTasks.length} 项`, PAD_X + CARD_W - 24, y + 34);

    const statusLabel: Record<string, { text: string; color: string }> = {
      done: { text: '已完成', color: pal.green },
      doing: { text: '进行中', color: pal.sky },
      confirm: { text: '待确认', color: pal.orange },
      todo: { text: '待办', color: pal.text3 },
    };

    let rowY = y + 70;
    createdItems.forEach((task, idx) => {
      if (idx > 0) {
        ctx.beginPath();
        ctx.moveTo(PAD_X + 24, rowY - 22);
        ctx.lineTo(PAD_X + CARD_W - 24, rowY - 22);
        ctx.strokeStyle = pal.glassBorder;
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      const stKey = task.status || (task.done ? 'done' : 'todo');
      const stInfo = statusLabel[stKey] || statusLabel.todo;
      const stRgb = parseColor(stInfo.color, pal.accentRgb);

      // 左侧状态胶囊
      ctx.font = `600 12px ${FONT_SANS}`;
      const stW = ctx.measureText(stInfo.text).width + 16;
      roundRect(ctx, PAD_X + 24, rowY - 11, stW, 22, 11);
      ctx.fillStyle = rgba(stRgb, pal.isDark ? 0.18 : 0.12);
      ctx.fill();
      ctx.textAlign = 'center';
      ctx.fillStyle = stInfo.color;
      ctx.fillText(stInfo.text, PAD_X + 24 + stW / 2, rowY + 0.5);

      const proj = task.projectId ? projMap.get(task.projectId) ?? null : null;
      const rightReserve = proj ? 116 : 0;
      const titleX = PAD_X + 24 + stW + 10;
      const titleMaxW = PAD_X + CARD_W - 24 - rightReserve - titleX;

      ctx.textAlign = 'left';
      ctx.fillStyle = stKey === 'done' ? pal.text3 : pal.text1;
      ctx.font = `500 15px ${FONT_SANS}`;
      const title = truncateText(ctx, getTaskDisplayTitle(task, lang), Math.max(80, titleMaxW));
      ctx.fillText(title, titleX, rowY);

      if (proj) {
        const meta = getProjectColorMeta(proj);
        const dotColor = resolveCssColor(rootStyles, meta.dot, pal.accent);
        const pRgb = parseColor(dotColor, pal.accentRgb);
        ctx.font = `500 12px ${FONT_SANS}`;
        const pName = truncateText(ctx, proj.name, 96);
        const pW = ctx.measureText(pName).width + 16;
        const px = PAD_X + CARD_W - 24 - pW;
        roundRect(ctx, px, rowY - 11, pW, 22, 11);
        ctx.fillStyle = rgba(pRgb, pal.isDark ? 0.2 : 0.14);
        ctx.fill();
        ctx.textAlign = 'center';
        ctx.fillStyle = dotColor;
        ctx.fillText(pName, px + pW / 2, rowY + 0.5);
      }

      rowY += 46;
    });

    if (createdOverflow > 0) {
      ctx.textAlign = 'center';
      ctx.fillStyle = pal.text3;
      ctx.font = `500 13px ${FONT_SANS}`;
      ctx.fillText(`还有 ${createdOverflow} 项新建待办未全部展开`, POSTER_W / 2, rowY - 6);
    }

    ctx.textAlign = 'left';
    y += createdCardH + sectionGap;
  }

  // 8. 知识库文档记录
  if (docsCardH > 0) {
    drawGlassCard(ctx, PAD_X, y, CARD_W, docsCardH, 22, pal);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = pal.text1;
    ctx.font = `600 18px ${FONT_SANS}`;
    ctx.fillText('知识库文档记录', PAD_X + 24, y + 34);

    ctx.textAlign = 'right';
    ctx.fillStyle = pal.text3;
    ctx.font = `600 14px ${FONT_DIN}`;
    ctx.fillText(`共 ${review.personal.docs.length} 篇`, PAD_X + CARD_W - 24, y + 34);

    if (docItems.length === 0) {
      ctx.textAlign = 'left';
      ctx.fillStyle = pal.text3;
      ctx.font = `400 14px ${FONT_SANS}`;
      ctx.fillText('该时间范围内暂无新增或更新的知识库文档', PAD_X + 24, y + 66);
    } else {
      let rowY = y + 68;
      docItems.forEach((doc, idx) => {
        if (idx > 0) {
          ctx.beginPath();
          ctx.moveTo(PAD_X + 24, rowY - 21);
          ctx.lineTo(PAD_X + CARD_W - 24, rowY - 21);
          ctx.strokeStyle = pal.glassBorder;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = pal.text1;
        ctx.font = `500 15px ${FONT_SANS}`;
        const label = doc.relPath.replace(/\.md$/i, '');
        ctx.fillText(truncateText(ctx, label, CARD_W - 48), PAD_X + 24, rowY);
        rowY += 44;
      });
      if (docOverflow > 0) {
        ctx.textAlign = 'center';
        ctx.fillStyle = pal.text3;
        ctx.font = `500 13px ${FONT_SANS}`;
        ctx.fillText(`还有 ${docOverflow} 篇文档未全部展开`, POSTER_W / 2, rowY - 6);
      }
    }

    ctx.textAlign = 'left';
    y += docsCardH + sectionGap;
  }

  // 9. 底部水印
  {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = pal.text3;
    ctx.font = `500 13px ${FONT_SANS}`;
    const now = new Date();
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}/${pad2(now.getMonth() + 1)}/${pad2(now.getDate())} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
    ctx.fillText(`Anchor · 锚点复盘长图  ·  ${stamp}`, POSTER_W / 2, y + 26);
  }

  return canvas;
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('无法导出 PNG 图片'));
      },
      'image/png',
      1,
    );
  });
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * 导出复盘磨砂长图 PNG：
 * 优先尝试系统分享 `navigator.share({ files: [pngFile] })`，不支持或失败时自动回退浏览器下载。
 */
export async function exportReviewPoster(input: ReviewPosterInput): Promise<ReviewPosterExportResult> {
  const canvas = renderReviewPosterCanvas(input);
  const blob = await canvasToPngBlob(canvas);
  const safeKey = input.review.period.periodKey.replace(/[^a-zA-Z0-9_-]/g, '-');
  const fileName = `anchor-review-${safeKey}.png`;

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File !== 'undefined') {
    const file = new File([blob], fileName, { type: 'image/png' });
    const canShareFiles =
      typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : false;
    if (canShareFiles) {
      try {
        await navigator.share({
          title: `Anchor 复盘 · ${input.review.period.label}`,
          files: [file],
        });
        return { mode: 'share', fileName };
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return { mode: 'cancelled', fileName };
        }
        // 其他分享异常自动回退下载
      }
    }
  }

  triggerBlobDownload(blob, fileName);
  return { mode: 'download', fileName };
}
