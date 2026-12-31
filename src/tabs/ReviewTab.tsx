import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileText,
  Lightbulb,
  ListPlus,
  Share2,
} from 'lucide-react';
import type { Task, TaskStatus } from '@/domain/types';
import {
  computeReview,
  generateReviewMarkdown,
  resolveReviewPeriod,
  type ReviewGranularity,
  type ReviewPeriod,
} from '@/domain/review';
import { formatDate, parseLocalDate, shiftDate, todayStr, weekdayLabel } from '@/domain/date';
import { getProjectColorMeta } from '@/domain/projectColor';
import { markdownToPlainText } from '@/domain/markdown';
import { getTaskDisplayTitle, getTaskSecondaryPreview } from '@/domain/taskContent';
import { getBaseName, getParentRelPath, stripMdExtension } from '@/domain/docs';
import { planReviewArchive } from '@/domain/reviewArchive';
import { exportReviewPoster } from '@/lib/reviewPoster';
import { useActiveProjects, useActiveTasks, useWorkbench } from '@/store/workbench';
import { STATUS_LABEL } from '@/components/StatusRoute';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DocReaderDrawer } from '@/components/DocReaderDrawer';
import { LiquidSegmented } from '@/components/LiquidSegmented';

/** 颗粒度分段：日 / 周 / 月 / 年 / 自定义 */
const GRANULARITIES: ReadonlyArray<{ key: ReviewGranularity; label: string }> = [
  { key: 'day', label: '日' },
  { key: 'week', label: '周' },
  { key: 'month', label: '月' },
  { key: 'year', label: '年' },
  { key: 'custom', label: '自定义' },
];

/** 列表预览条数上限（与 PC ReviewView 一致） */
const DONE_PREVIEW_LIMIT = 15;
const CREATED_PREVIEW_LIMIT = 12;
const DOCS_PREVIEW_LIMIT = 12;

/** 优先级颜色 token */
const PRIO_COLOR: Record<number, string> = {
  1: 'var(--status-red)',
  2: 'var(--status-orange)',
  3: 'var(--accent)',
  4: 'var(--status-gray)',
};

/** 状态颜色（与 PC STATUS_COLORS 一致） */
const STATUS_COLORS: Record<TaskStatus, { color: string; soft: string }> = {
  todo: { color: 'var(--text-2)', soft: 'var(--bg-subtle)' },
  doing: { color: 'var(--status-sky)', soft: 'var(--status-sky-soft)' },
  confirm: { color: 'var(--status-orange)', soft: 'var(--status-orange-soft)' },
  done: { color: 'var(--status-green)', soft: 'var(--status-green-soft)' },
};

/** 明细条目的时间展示：单日为 HH:mm，其余为 MM/DD（与 PC formatItemTime 一致） */
function formatItemTime(ts: number | null | undefined, singleDay: boolean): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  if (singleDay) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
}

/** 热力格：日期 + 当日完成数 + 热力等级 0..3（对齐原型 `.heat` 的 4 档） */
interface HeatCell {
  ymd: string;
  count: number;
  level: number;
}

/**
 * 生成热力日历区间：
 * - 日 / 短周期（跨度 < 14 天）→ 截止日往前补足 28 天（4 周）；
 * - 长周期（> 42 天）→ 取截止日往前 35 天；
 * - 其余按真实周期起止；
 * - 最长 42 格（6 行 × 7 列），默认折叠只显示最近 7 天（1 行）。
 */
function buildHeatmapRange(period: ReviewPeriod): { start: string; end: string } {
  const span = period.daySpan;
  if (period.granularity === 'day' || span < 14) {
    return { start: shiftDate(period.endDate, -27), end: period.endDate };
  }
  if (span > 42) {
    return { start: shiftDate(period.endDate, -34), end: period.endDate };
  }
  return { start: period.startDate, end: period.endDate };
}

/**
 * 按完成热力等级映射底色（对齐原型 `.heat` 4 档）：
 * 0 无完成 → bg-subtle；1 浅 → accent-soft（另加 accent-line 描边）；2 中 → accent 42%；3 满 → accent。
 */
function heatFill(level: number): string {
  if (level <= 0) return 'var(--bg-subtle)';
  if (level === 1) return 'var(--accent-soft)';
  if (level === 2) return 'color-mix(in srgb, var(--accent) 42%, transparent)';
  return 'var(--accent)';
}

/** 复制文本到剪贴板：优先 Clipboard API，不可用时回退 textarea + execCommand */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 继续尝试回退方案
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/** 折叠/展开按钮（对齐 PC 的「展开全部 N 条 / 收起」） */
function ExpandToggle(props: { expanded: boolean; total: number; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={props.onToggle}
      className="ap-ease"
      style={{
        width: '100%',
        padding: '6px 0',
        borderRadius: 8,
        border: 0,
        background: 'transparent',
        fontSize: 'calc(12px * var(--fs))',
        fontWeight: 600,
        color: 'var(--accent)',
        cursor: 'pointer',
      }}
    >
      {props.expanded ? '收起' : `展开全部 ${props.total} 条`}
    </button>
  );
}

/**
 * 复盘页（对齐 PC 桌面 ReviewView 的个人复盘部分）：
 * 5 段颗粒度 + 周期左右翻页 / 自定义区间 + 复制 Markdown 汇报 +
 * 四列仪表条（完成 / 新建 / 文档 / 灵感）+ 竖向完成率水深计 + 最佳日 +
 * 完成热力日历（横向撑满）+ 项目精力分布 + 已完成待办明细 + 新建待办明细 +
 * 知识库文档记录 + 周期灵感 + 待确认与逾期红卡。
 * 统计逻辑完全复用 PC `domain/review.ts`。
 */
export function ReviewTab(props: { onEditTask: (task: Task) => void }) {
  const { onEditTask } = props;
  const workspace = useWorkbench((s) => s.workspace);
  const docsTree = useWorkbench((s) => s.docsTree);
  const prefs = useWorkbench((s) => s.prefs);
  const docUpdatedAt = useWorkbench((s) => s.syncState.docUpdatedAt);
  const showToast = useWorkbench((s) => s.showToast);
  const activeProjects = useActiveProjects();
  const activeTasks = useActiveTasks();

  const today = todayStr();
  const [granularity, setGranularity] = useState<ReviewGranularity>('week');
  const [offset, setOffset] = useState(0);
  const [customStart, setCustomStart] = useState(shiftDate(today, -6));
  const [customEnd, setCustomEnd] = useState(today);
  const [showAllDone, setShowAllDone] = useState(false);
  const [showAllCreated, setShowAllCreated] = useState(false);
  const [showAllDocs, setShowAllDocs] = useState(false);
  /** 热力日历是否展开全部日期：默认折叠只显示最近 7 天（一行 7 格），展开后才显示完整区间（上限 42 天） */
  const [heatExpanded, setHeatExpanded] = useState(false);
  /** 当前点击查看的热力格日期（YYYY-MM-DD），再次点击或切换周期自动收起 */
  const [selectedHeatYmd, setSelectedHeatYmd] = useState<string | null>(null);
  /** 归档执行中标记（避免重复点击） */
  const [archiving, setArchiving] = useState(false);
  /** 导出复盘长图执行中标记 */
  const [exportingPoster, setExportingPoster] = useState(false);
  /** 列表滚动时右下角 FAB 自动半透明避让 */
  const [fabDimmed, setFabDimmed] = useState(false);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 目标文档已存在时的覆盖确认 */
  const [archiveOverwriteOpen, setArchiveOverwriteOpen] = useState(false);
  /** 知识库文档记录明细里正在阅读/编辑的文档路径（null 关闭阅读页） */
  const [readingRelPath, setReadingRelPath] = useState<string | null>(null);

  const period = useMemo(
    () =>
      resolveReviewPeriod({
        granularity,
        today,
        offset,
        customStart,
        customEnd,
        lang: prefs.lang,
      }),
    [granularity, today, offset, customStart, customEnd, prefs.lang],
  );

  /** 明细时间展示是否精确到时分（单日复盘时） */
  const isSingleDay = period.daySpan <= 1;

  /**
   * 知识库文档时间口径（与 PC 一致：按文档实际修改时间统计）：
   * Gitee 文件树不带 mtime，因此使用同步引擎记录的「本次检测到内容变化的时间」，
   * 从未变化的文档不计入任何周期，避免把全部文档算进当期。
   */
  const docEntries = useMemo(
    () =>
      docsTree.map((d) => ({
        ...d,
        updatedAt: d.updatedAt || docUpdatedAt?.[d.relPath] || 0,
      })),
    [docsTree, docUpdatedAt],
  );

  // 使用归一化后的 workspace 做统计（soft deleted 已在 computeReview 内部过滤）
  const review = useMemo(
    () => computeReview(workspace, period, today, docEntries),
    [workspace, period, today, docEntries],
  );

  const heatCells = useMemo<HeatCell[]>(() => {
    const counts = new Map<string, number>();
    for (const t of activeTasks) {
      const done = t.done || t.status === 'done';
      if (!done || !t.doneAt) continue;
      const d = formatDate(new Date(t.doneAt));
      counts.set(d, (counts.get(d) || 0) + 1);
    }
    const { start, end } = buildHeatmapRange(period);
    const raw: Array<{ ymd: string; count: number }> = [];
    let cur = start;
    let max = 0;
    for (let i = 0; i < 42 && cur <= end; i += 1) {
      const count = counts.get(cur) || 0;
      if (count > max) max = count;
      raw.push({ ymd: cur, count });
      cur = shiftDate(cur, 1);
    }
    return raw.map((it) => {
      // 4 档热力：0 无完成；其余按当日完成数 / 区间单日最大值的比例分 1 / 2 / 3 档（0.33、0.66 为分界）
      let level = 0;
      if (it.count > 0 && max > 0) {
        const ratio = it.count / max;
        level = ratio >= 0.66 ? 3 : ratio >= 0.33 ? 2 : 1;
      }
      return { ...it, level };
    });
  }, [activeTasks, period]);

  const projOf = (id: string) => activeProjects.find((p) => p.id === id) || null;

  /** 复制当前周期的 Markdown 复盘报告（PRD 核心提效入口） */
  async function handleCopyMarkdown() {
    const md = generateReviewMarkdown(review, workspace, today, prefs.lang);
    const ok = await copyText(md);
    showToast(ok ? '已复制复盘 Markdown 报告' : '复制失败，请检查浏览器剪贴板权限', ok ? 'ok' : 'err');
  }

  /** 一键生成并分享 / 下载当前周期的磨砂复盘长图 PNG */
  async function handleExportPoster() {
    if (exportingPoster) return;
    setExportingPoster(true);
    try {
      const res = await exportReviewPoster({
        review,
        projects: activeProjects,
        heatCells,
        lang: prefs.lang,
      });
      if (res.mode === 'share') {
        showToast('已调起系统分享复盘长图');
      } else if (res.mode === 'download') {
        showToast(`已保存复盘长图 ${res.fileName}`);
      }
    } catch (err) {
      showToast(`生成长图失败：${err instanceof Error ? err.message : '请稍后重试'}`, 'err');
    } finally {
      setExportingPoster(false);
    }
  }

  /** 列表滚动时让右下角 FAB 半透明缩小避让，停下 320ms 自动恢复 */
  function handleListScroll() {
    setFabDimmed(true);
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      setFabDimmed(false);
      scrollTimerRef.current = null;
    }, 320);
  }

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    };
  }, []);

  /**
   * 归档当前周期复盘到知识库：先按 `planReviewArchive` 补建缺失目录，
   * 再写入 Markdown 报告；目标文档已存在时先弹二次确认，不静默覆盖。
   */
  async function handleArchive(overwrite: boolean) {
    if (archiving) return;
    setArchiving(true);
    try {
      const state = useWorkbench.getState();
      const plan = planReviewArchive(period, prefs.lang, state.docsTree);
      // 目标文档已存在且未确认覆盖 → 弹确认框，等用户决定
      if (plan.exists && !overwrite) {
        setArchiveOverwriteOpen(true);
        return;
      }
      const md = generateReviewMarkdown(review, workspace, today, prefs.lang);
      // 逐级补建缺失目录（最外层到最内层）
      for (const dir of plan.missingDirs) {
        const parent = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '';
        const name = getBaseName(dir);
        const res = await state.createDocEntry(parent, name, 'dir');
        if (!res.ok) {
          showToast(`归档失败：${res.error ?? '创建目录失败'}`, 'err');
          return;
        }
      }
      if (plan.exists) {
        const saved = await state.saveDocContent(plan.targetRelPath, md);
        if (!saved) {
          showToast('归档失败：写入复盘文档失败', 'err');
          return;
        }
      } else {
        const res = await state.createDocEntry(plan.folderRelPath, plan.fileName, 'doc', md);
        if (!res.ok) {
          showToast(`归档失败：${res.error ?? '创建文档失败'}`, 'err');
          return;
        }
      }
      setArchiveOverwriteOpen(false);
      showToast(plan.exists ? `已更新归档 ${plan.targetRelPath}` : `已归档到 ${plan.targetRelPath}`);
    } finally {
      setArchiving(false);
    }
  }

  /** 切换到上一 / 下一周期；自定义模式下不提供翻页 */
  function shiftPeriod(delta: number) {
    setOffset((v) => v + delta);
  }

  // 仪表读数（对齐 PC 桌面）：完成 / 新建 / 文档 / 灵感
  const gauges = [
    { label: '完成', value: review.personal.doneCount, color: 'var(--accent)' },
    { label: '新建', value: review.personal.createdCount, color: 'var(--status-sky)' },
    { label: '文档', value: review.personal.docsCount, color: 'var(--status-green)' },
    { label: '灵感', value: review.personal.notesCount, color: 'var(--status-orange)' },
  ];
  const maxGaugeMetric = Math.max(1, ...gauges.map((g) => g.value));

  // 切换周期 / 颗粒度时收起热力日历与气泡，保持默认的紧凑单行视图
  useEffect(() => {
    setHeatExpanded(false);
    setSelectedHeatYmd(null);
  }, [granularity, offset, customStart, customEnd]);

  // 热力日历布局：一行 7 天（一周），gap 4px、格子 1:1 正方，横向撑满卡片
  const HEAT_COLS = 7;
  const HEAT_GAP = 4;
  const HEAT_WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'] as const;
  /** 折叠态只显示最近 7 天（一行 7 格 = 一周，含周期截止日）；展开后显示完整区间（上限 42 格 = 6 行） */
  const HEAT_COLLAPSED_DAYS = HEAT_COLS;
  const visibleHeatCells = heatExpanded ? heatCells : heatCells.slice(-HEAT_COLLAPSED_DAYS);
  /** 展开态按周一..周日列头对齐所需的前置空位数量 */
  const heatLeadingBlanks =
    heatExpanded && visibleHeatCells.length > 0
      ? (parseLocalDate(visibleHeatCells[0].ymd).getDay() + 6) % 7
      : 0;
  const selectedHeatCell = selectedHeatYmd
    ? visibleHeatCells.find((c) => c.ymd === selectedHeatYmd) ?? null
    : null;
  /** 折叠态还有更多日期未展示时才显示「展开」按钮 */
  const heatCanExpand = heatCells.length > HEAT_COLLAPSED_DAYS;
  /** 热力区间标题：跟随当前展示的格数（折叠 7 天 → 「最近 7 天」，展开 28 天 → 「最近 4 周」），避免标题与格数不符 */
  const heatRangeLabel =
    visibleHeatCells.length === 7
      ? '最近 7 天'
      : visibleHeatCells.length === 28
        ? '最近 4 周'
        : visibleHeatCells.length % 7 === 0
          ? `最近 ${visibleHeatCells.length / 7} 周`
          : `近 ${visibleHeatCells.length} 天`;

  const visibleDoneTasks = showAllDone
    ? review.personal.doneTasks
    : review.personal.doneTasks.slice(0, DONE_PREVIEW_LIMIT);
  const visibleCreatedTasks = showAllCreated
    ? review.personal.createdTasks
    : review.personal.createdTasks.slice(0, CREATED_PREVIEW_LIMIT);
  const visibleDocs = showAllDocs
    ? review.personal.docs
    : review.personal.docs.slice(0, DOCS_PREVIEW_LIMIT);

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', position: 'relative' }}>
      {/* 头部：5 段颗粒度 + 周期导航（复制 Markdown 汇报改为右下角悬浮按钮，避免占用头部高度） */}
      <div
        className="m-glass-bar"
        style={{
          padding: '10px 16px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          flexShrink: 0,
          borderBottom: '1px solid var(--hairline-soft)',
        }}
      >
        <LiquidSegmented<ReviewGranularity>
          value={granularity}
          options={GRANULARITIES}
          onChange={(next) => {
            setGranularity(next);
            setOffset(0);
          }}
          ariaLabel="复盘时间维度"
          role="tablist"
          size="sm"
        />

        {granularity === 'custom' ? (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <input
              type="date"
              className="ap-input ap-din"
              value={customStart}
              max={customEnd}
              onChange={(e) => {
                setCustomStart(e.target.value);
                setOffset(0);
              }}
              aria-label="自定义开始日期"
              style={{ fontSize: 'calc(12.5px * var(--fs))' }}
            />
            <input
              type="date"
              className="ap-input ap-din"
              value={customEnd}
              min={customStart}
              onChange={(e) => {
                setCustomEnd(e.target.value);
                setOffset(0);
              }}
              aria-label="自定义结束日期"
              style={{ fontSize: 'calc(12.5px * var(--fs))' }}
            />
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <button
              type="button"
              aria-label="上一周期"
              onClick={() => shiftPeriod(-1)}
              style={{
                border: 0,
                background: 'var(--bg-subtle)',
                padding: 6,
                borderRadius: 8,
                color: 'var(--text-2)',
                display: 'grid',
                placeItems: 'center',
                cursor: 'pointer',
              }}
            >
              <ChevronLeft size={16} strokeWidth={2} />
            </button>
            <div style={{ textAlign: 'center', minWidth: 0, flex: 1 }}>
              <div
                style={{
                  fontSize: 'calc(14px * var(--fs))',
                  fontWeight: 600,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  color: 'var(--text-1)',
                }}
              >
                {period.label}
              </div>
              <div className="ap-din" style={{ fontSize: 'calc(11px * var(--fs))', color: 'var(--text-3)' }}>
                {period.startDate} ~ {period.endDate}
              </div>
            </div>
            <button
              type="button"
              aria-label="下一周期"
              onClick={() => shiftPeriod(1)}
              style={{
                border: 0,
                background: 'var(--bg-subtle)',
                padding: 6,
                borderRadius: 8,
                color: 'var(--text-2)',
                display: 'grid',
                placeItems: 'center',
                cursor: 'pointer',
              }}
            >
              <ChevronRight size={16} strokeWidth={2} />
            </button>
          </div>
        )}
      </div>

      {/* 主体 */}
      <div
        className="m-scroll"
        onScroll={handleListScroll}
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '12px 16px var(--m-nav-review-pb, calc(136px + env(safe-area-inset-bottom, 0px)))',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        {/* 个人复盘标题行 + 最佳日（非单日时展示）+ 长图分享 & 归档到知识库 */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '0 2px' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0 }}>
            <span style={{ fontSize: 'calc(14px * var(--fs))', fontWeight: 700, color: 'var(--text-1)', flexShrink: 0 }}>
              个人复盘
            </span>
            {!isSingleDay && review.personal.bestDay && (
              <span
                className="ap-din"
                style={{
                  fontSize: 'calc(11.5px * var(--fs))',
                  color: 'var(--text-3)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                最多的一天：{review.personal.bestDay.date}（{review.personal.bestDay.count} 件）
              </span>
            )}
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            {/* 导出磨砂复盘长图 PNG */}
            <button
              type="button"
              className="ap-tap"
              onClick={() => void handleExportPoster()}
              disabled={exportingPoster}
              aria-label="导出复盘长图"
              title="导出复盘长图"
              style={{
                flexShrink: 0,
                border: '0.5px solid var(--line)',
                padding: '5px 9px',
                borderRadius: 8,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                background: 'var(--surface)',
                color: 'var(--text-1)',
                fontSize: 'calc(11.5px * var(--fs))',
                fontWeight: 600,
                cursor: exportingPoster ? 'default' : 'pointer',
                opacity: exportingPoster ? 0.6 : 1,
              }}
            >
              <Share2 size={12} strokeWidth={2.1} />
              {exportingPoster ? '生成中…' : '长图'}
            </button>
            {/* 归档到知识库：写入「复盘/xx复盘/周期键.md」，已存在时先二次确认再覆盖 */}
            <button
              type="button"
              className="ap-tap"
              onClick={() => void handleArchive(false)}
              disabled={archiving}
              aria-label="归档到知识库"
              title="归档到知识库"
              style={{
                flexShrink: 0,
                border: 0,
                padding: '5px 10px',
                borderRadius: 8,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
                fontSize: 'calc(11.5px * var(--fs))',
                fontWeight: 600,
                cursor: archiving ? 'default' : 'pointer',
                opacity: archiving ? 0.6 : 1,
              }}
            >
              <Archive size={12} strokeWidth={2.1} />
              {archiving ? '归档中…' : '归档'}
            </button>
          </div>
        </div>

        {/* 仪表读数条（完成 / 新建 / 文档 / 灵感）+ 右缘竖向完成率水深计 */}
        <div
          style={{
            flexShrink: 0,
            borderRadius: 14,
            display: 'flex',
            alignItems: 'stretch',
            overflow: 'hidden',
            background: 'var(--surface)',
            border: '0.5px solid var(--line)',
          }}
        >
          <div style={{ flex: 1, minWidth: 0, display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)' }}>
            {gauges.map((g, i) => {
              const pct = g.value > 0 ? Math.max(12, Math.round((g.value / maxGaugeMetric) * 100)) : 0;
              return (
                <div
                  key={g.label}
                  style={{
                    padding: '11px 8px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    textAlign: 'center',
                    minWidth: 0,
                    ...(i > 0 ? { borderLeft: '0.5px solid var(--hairline-soft)' } : {}),
                  }}
                >
                  <div
                    className="ap-din"
                    style={{
                      fontSize: 'calc(23px * var(--fs))',
                      fontWeight: 700,
                      lineHeight: 1,
                      color: 'var(--text-1)',
                    }}
                  >
                    {g.value}
                  </div>
                  <div
                    style={{
                      marginTop: 5,
                      fontSize: 'calc(11px * var(--fs))',
                      fontWeight: 500,
                      color: 'var(--text-3)',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {g.label}
                  </div>
                  <div
                    style={{
                      marginTop: 7,
                      height: 2.5,
                      width: '100%',
                      borderRadius: 999,
                      overflow: 'hidden',
                      background: 'var(--bg-subtle)',
                    }}
                  >
                    <div
                      style={{
                        height: '100%',
                        borderRadius: 999,
                        width: `${pct}%`,
                        background: g.color,
                        transition: 'width 260ms var(--ease)',
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          {/* 第 5 栏：迷你圆环完成率进度（SVG Ring） */}
          {(() => {
            const rate = Math.min(100, Math.max(0, review.personal.completionRate));
            const ringR = 18;
            const ringC = 2 * Math.PI * ringR;
            const dashOffset = ringC * (1 - rate / 100);
            return (
              <div
                aria-label={`完成率 ${rate}%`}
                style={{
                  flexShrink: 0,
                  width: 72,
                  padding: '8px 6px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 3,
                  borderLeft: '0.5px solid var(--hairline-soft)',
                }}
              >
                <div style={{ position: 'relative', width: 44, height: 44, display: 'grid', placeItems: 'center' }}>
                  <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true">
                    <circle
                      cx="22"
                      cy="22"
                      r={ringR}
                      fill="none"
                      stroke="var(--bg-subtle)"
                      strokeWidth="3.8"
                    />
                    <circle
                      cx="22"
                      cy="22"
                      r={ringR}
                      fill="none"
                      stroke="var(--accent)"
                      strokeWidth="3.8"
                      strokeLinecap="round"
                      strokeDasharray={ringC}
                      strokeDashoffset={dashOffset}
                      transform="rotate(-90 22 22)"
                      style={{
                        opacity: rate > 0 ? 1 : 0,
                        transition: 'stroke-dashoffset 320ms var(--ease), opacity 180ms var(--ease)',
                      }}
                    />
                  </svg>
                  <span
                    className="ap-din"
                    style={{
                      position: 'absolute',
                      fontSize: rate >= 100 ? 'calc(10.5px * var(--fs))' : 'calc(11.5px * var(--fs))',
                      fontWeight: 700,
                      color: rate > 0 ? 'var(--accent)' : 'var(--text-3)',
                      lineHeight: 1,
                    }}
                  >
                    {rate}%
                  </span>
                </div>
                <span style={{ fontSize: 'calc(10px * var(--fs))', fontWeight: 500, color: 'var(--text-3)', lineHeight: 1 }}>
                  完成率
                </span>
              </div>
            );
          })()}
        </div>

        {/* 热力图：一行 7 天（一周）网格、圆角 4px、4 档填充、无日期数字，格子悬停/长按提示日期与完成数 */}
        <div
          className="ap-card"
          style={{ flexShrink: 0, padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 6, minWidth: 0 }}>
              <span style={{ fontSize: 'calc(13px * var(--fs))', fontWeight: 600, color: 'var(--text-1)' }}>
                {heatRangeLabel}
              </span>
              <span style={{ fontSize: 'calc(10.5px * var(--fs))', color: 'var(--text-3)' }}>完成热力</span>
            </span>
            <span
              aria-hidden="true"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 'calc(10.5px * var(--fs))', color: 'var(--text-3)', flexShrink: 0 }}
            >
              <span>少</span>
              {[0, 1, 2, 3].map((lv) => (
                <span
                  key={lv}
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: 2.5,
                    background: heatFill(lv),
                    border: lv === 1 ? '1px solid var(--accent-line)' : lv === 0 ? '0.5px solid var(--hairline)' : 'none',
                    boxSizing: 'border-box',
                  }}
                />
              ))}
              <span>多</span>
            </span>
          </div>
          {/* 点击热力格后的磨砂浮层气泡 */}
          {selectedHeatCell && (
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <button
                type="button"
                onClick={() => setSelectedHeatYmd(null)}
                className="ap-lg ap-lg-thick ap-fade-in"
                style={{
                  border: '0.5px solid var(--line)',
                  borderRadius: 999,
                  padding: '5px 12px',
                  fontSize: 'calc(11.5px * var(--fs))',
                  fontWeight: 600,
                  color: 'var(--text-1)',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <span
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    background: selectedHeatCell.count > 0 ? 'var(--accent)' : 'var(--text-4)',
                  }}
                />
                <span className="ap-din">
                  {selectedHeatCell.ymd.slice(5).replace('-', '/')} {weekdayLabel(selectedHeatCell.ymd, 'zh')} · 完成{' '}
                  {selectedHeatCell.count} 项
                </span>
              </button>
            </div>
          )}
          {/* 展开 28 天热力图时顶部显示极细的周几列头 */}
          {heatExpanded && (
            <div
              aria-hidden="true"
              style={{
                display: 'grid',
                gridTemplateColumns: `repeat(${HEAT_COLS}, minmax(0, 1fr))`,
                gap: HEAT_GAP,
                width: '100%',
              }}
            >
              {HEAT_WEEKDAYS.map((wd) => (
                <span
                  key={wd}
                  style={{
                    textAlign: 'center',
                    fontSize: 'calc(10px * var(--fs))',
                    fontWeight: 500,
                    color: 'var(--text-4)',
                    lineHeight: 1.2,
                  }}
                >
                  {wd}
                </span>
              ))}
            </div>
          )}
          <div
            role="group"
            aria-label={`${heatRangeLabel}完成热力，共 ${visibleHeatCells.length} 天`}
            style={{
              display: 'grid',
              gridTemplateColumns: `repeat(${HEAT_COLS}, minmax(0, 1fr))`,
              gap: HEAT_GAP,
              width: '100%',
            }}
          >
            {Array.from({ length: heatLeadingBlanks }).map((_, idx) => (
              <span key={`blank-${idx}`} aria-hidden="true" style={{ display: 'block', aspectRatio: '1 / 1' }} />
            ))}
            {visibleHeatCells.map((c) => {
              const isToday = c.ymd === today;
              const isSelected = c.ymd === selectedHeatYmd;
              return (
                <button
                  key={c.ymd}
                  type="button"
                  onClick={() => setSelectedHeatYmd((prev) => (prev === c.ymd ? null : c.ymd))}
                  title={`${c.ymd}：完成 ${c.count} 项`}
                  aria-label={`${c.ymd} ${weekdayLabel(c.ymd, 'zh')}：完成 ${c.count} 项`}
                  aria-pressed={isSelected}
                  style={{
                    display: 'block',
                    width: '100%',
                    aspectRatio: '1 / 1',
                    padding: 0,
                    borderRadius: 4,
                    background: heatFill(c.level),
                    cursor: 'pointer',
                    transform: isSelected ? 'scale(0.92)' : 'scale(1)',
                    transition: 'transform 140ms var(--ease), box-shadow 140ms var(--ease)',
                    boxShadow: isSelected ? '0 0 0 2px var(--accent)' : undefined,
                    // 1 档按原型加 accent-line 细描边；无完成格用极淡 hairline 勾出占位；今天额外用 accent 描边区分
                    border: isToday
                      ? '1.5px solid var(--accent)'
                      : c.level === 1
                        ? '1px solid var(--accent-line)'
                        : c.level === 0
                          ? '0.5px solid var(--hairline-soft)'
                          : 'none',
                    boxSizing: 'border-box',
                  }}
                />
              );
            })}
          </div>
          {/* 默认折叠显示最近 7 天（一行 7 格），展开后显示完整区间（上限 42 天）；无更多日期时不显示 */}
          {heatCanExpand && (
            <button
              type="button"
              onClick={() => {
                setHeatExpanded((v) => !v);
                setSelectedHeatYmd(null);
              }}
              aria-expanded={heatExpanded}
              className="ap-ease"
              style={{
                width: '100%',
                padding: '6px 0',
                borderRadius: 8,
                border: 0,
                background: 'transparent',
                fontSize: 'calc(12px * var(--fs))',
                fontWeight: 600,
                color: 'var(--accent)',
                cursor: 'pointer',
              }}
            >
              {heatExpanded ? '收起' : `展开全部 ${heatCells.length} 天`}
            </button>
          )}
        </div>

        {/* 项目精力分布 */}
        {review.personal.effortByProject.length > 0 && (
          <div
            className="ap-card"
            style={{ flexShrink: 0, padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}
          >
            <span style={{ fontSize: 'calc(13px * var(--fs))', fontWeight: 600, color: 'var(--text-1)' }}>
              项目精力分布
            </span>
            {review.personal.effortByProject.map((it) => {
              const p = it.projectId === '__none' ? null : projOf(it.projectId);
              const m = getProjectColorMeta(p);
              return (
                <div key={it.projectId} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: 'calc(12px * var(--fs))',
                    }}
                  >
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        color: 'var(--text-2)',
                      }}
                    >
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          background: p ? m.dot : 'var(--text-3)',
                        }}
                      />
                      {it.name || '未归类'}
                    </span>
                    <span className="ap-din" style={{ color: 'var(--text-3)' }}>
                      {it.count} ({it.share}%)
                    </span>
                  </div>
                  <div
                    style={{
                      height: 4,
                      borderRadius: 999,
                      overflow: 'hidden',
                      background: 'var(--bg-subtle)',
                    }}
                  >
                    <div
                      style={{
                        height: '100%',
                        borderRadius: 999,
                        width: `${it.share}%`,
                        background: p ? m.dot : 'var(--text-3)',
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 已完成待办明细 */}
        <div
          className="ap-card"
          style={{ flexShrink: 0, padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 'calc(13px * var(--fs))',
                fontWeight: 600,
                color: 'var(--text-1)',
              }}
            >
              <span style={{ color: 'var(--status-green)', display: 'flex' }}>
                <CheckCircle2 size={16} strokeWidth={2} />
              </span>
              已完成待办明细
            </div>
            <span
              className="ap-din"
              style={{
                padding: '1px 8px',
                borderRadius: 999,
                fontSize: 'calc(11px * var(--fs))',
                fontWeight: 600,
                background: review.personal.doneTasks.length ? 'var(--status-green-soft)' : 'var(--bg-subtle)',
                color: review.personal.doneTasks.length ? 'var(--status-green)' : 'var(--text-3)',
              }}
            >
              {review.personal.doneTasks.length}
            </span>
          </div>
          {review.personal.doneTasks.length === 0 ? (
            <div style={{ fontSize: 'calc(12.5px * var(--fs))', color: 'var(--text-3)' }}>该时间范围内暂无已完成待办</div>
          ) : (
            <>
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {visibleDoneTasks.map((t, idx) => {
                  const proj = t.projectId ? projOf(t.projectId) : null;
                  const pm = proj ? getProjectColorMeta(proj) : null;
                  const secondary = getTaskSecondaryPreview(t);
                  const timeStr = formatItemTime(t.doneAt, isSingleDay);
                  const prioColor = PRIO_COLOR[t.prio] || 'var(--text-3)';
                  return (
                    <div key={t.id}>
                      <button
                        type="button"
                        onClick={() => onEditTask(t)}
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          justifyContent: 'space-between',
                          gap: 8,
                          width: '100%',
                          border: 0,
                          background: 'transparent',
                          padding: '9px 0',
                          textAlign: 'left',
                          cursor: 'pointer',
                          font: 'inherit',
                          color: 'inherit',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 7, minWidth: 0, flex: 1 }}>
                          <span
                            style={{
                              width: 7,
                              height: 7,
                              borderRadius: '50%',
                              background: prioColor,
                              flexShrink: 0,
                              marginTop: 5,
                            }}
                          />
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div
                              style={{
                                fontSize: 'calc(13px * var(--fs))',
                                fontWeight: 500,
                                lineHeight: 1.4,
                                color: 'var(--text-1)',
                                wordBreak: 'break-word',
                                display: '-webkit-box',
                                WebkitLineClamp: 2,
                                WebkitBoxOrient: 'vertical',
                                overflow: 'hidden',
                              }}
                            >
                              {getTaskDisplayTitle(t, prefs.lang)}
                            </div>
                            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 5, marginTop: 4 }}>
                              <span
                                className="ap-din"
                                style={{
                                  fontSize: 'calc(10.5px * var(--fs))',
                                  fontWeight: 600,
                                  padding: '1px 5px',
                                  borderRadius: 6,
                                  background: 'var(--bg-subtle)',
                                  color: prioColor,
                                }}
                              >
                                P{t.prio}
                              </span>
                              {proj && pm && (
                                <span
                                  style={{
                                    fontSize: 'calc(10.5px * var(--fs))',
                                    padding: '1px 6px',
                                    borderRadius: 999,
                                    background: pm.soft,
                                    color: pm.dot,
                                    fontWeight: 500,
                                  }}
                                >
                                  {proj.name}
                                </span>
                              )}
                            </div>
                            {secondary && (
                              <div
                                style={{
                                  marginTop: 3,
                                  fontSize: 'calc(11.5px * var(--fs))',
                                  color: 'var(--text-3)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {secondary}
                              </div>
                            )}
                          </div>
                        </div>
                        {timeStr && (
                          <span className="ap-din" style={{ fontSize: 'calc(11px * var(--fs))', color: 'var(--text-3)', flexShrink: 0, paddingTop: 2 }}>
                            {timeStr}
                          </span>
                        )}
                      </button>
                      {idx < visibleDoneTasks.length - 1 && (
                        <div
                          aria-hidden="true"
                          style={{
                            height: 1,
                            marginLeft: 14,
                            background: 'linear-gradient(90deg, var(--hairline) 0%, var(--hairline-soft) 78%, transparent 100%)',
                          }}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
              {review.personal.doneTasks.length > DONE_PREVIEW_LIMIT && (
                <ExpandToggle
                  expanded={showAllDone}
                  total={review.personal.doneTasks.length}
                  onToggle={() => setShowAllDone((v) => !v)}
                />
              )}
            </>
          )}
        </div>

        {/* 新建待办明细（对齐 PC 桌面 ReviewView 新增） */}
        <div
          className="ap-card"
          style={{ flexShrink: 0, padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 'calc(13px * var(--fs))',
                fontWeight: 600,
                color: 'var(--text-1)',
              }}
            >
              <span style={{ color: 'var(--accent)', display: 'flex' }}>
                <ListPlus size={16} strokeWidth={2} />
              </span>
              新建待办明细
            </div>
            <span
              className="ap-din"
              style={{
                padding: '1px 8px',
                borderRadius: 999,
                fontSize: 'calc(11px * var(--fs))',
                fontWeight: 600,
                background: 'var(--bg-subtle)',
                color: 'var(--text-2)',
              }}
            >
              {review.personal.createdTasks.length}
            </span>
          </div>
          {review.personal.createdTasks.length === 0 ? (
            <div style={{ fontSize: 'calc(12.5px * var(--fs))', color: 'var(--text-3)' }}>该时间范围内暂无新建待办</div>
          ) : (
            <>
              {visibleCreatedTasks.map((t) => {
                const st: TaskStatus = t.status || (t.done ? 'done' : 'todo');
                const stStyle = STATUS_COLORS[st];
                const proj = t.projectId ? projOf(t.projectId) : null;
                const pm = proj ? getProjectColorMeta(proj) : null;
                const timeStr = formatItemTime(t.createdAt, isSingleDay);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onEditTask(t)}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      justifyContent: 'space-between',
                      gap: 8,
                      width: '100%',
                      border: 0,
                      background: 'transparent',
                      padding: '3px 0',
                      textAlign: 'left',
                      cursor: 'pointer',
                      font: 'inherit',
                      color: 'inherit',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 5, minWidth: 0, flex: 1 }}>
                      <span
                        style={{
                          flexShrink: 0,
                          marginTop: 1,
                          fontSize: 'calc(10.5px * var(--fs))',
                          fontWeight: 600,
                          padding: '1px 6px',
                          borderRadius: 999,
                          background: stStyle.soft,
                          color: stStyle.color,
                        }}
                      >
                        {STATUS_LABEL[st]}
                      </span>
                      <span
                        style={{
                          flex: 1,
                          fontSize: 'calc(13px * var(--fs))',
                          fontWeight: 500,
                          lineHeight: 1.4,
                          color: 'var(--text-1)',
                          wordBreak: 'break-word',
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                          textDecoration: st === 'done' ? 'line-through' : undefined,
                          opacity: st === 'done' ? 0.65 : 1,
                          minWidth: 0,
                        }}
                      >
                        {getTaskDisplayTitle(t, prefs.lang)}
                      </span>
                      {proj && pm && (
                        <span
                          style={{
                            flexShrink: 0,
                            marginTop: 1,
                            fontSize: 'calc(10.5px * var(--fs))',
                            padding: '1px 6px',
                            borderRadius: 999,
                            background: pm.soft,
                            color: pm.dot,
                            fontWeight: 500,
                          }}
                        >
                          {proj.name}
                        </span>
                      )}
                    </div>
                    {timeStr && (
                      <span className="ap-din" style={{ fontSize: 'calc(11px * var(--fs))', color: 'var(--text-3)', flexShrink: 0, paddingTop: 2 }}>
                        {timeStr}
                      </span>
                    )}
                  </button>
                );
              })}
              {review.personal.createdTasks.length > CREATED_PREVIEW_LIMIT && (
                <ExpandToggle
                  expanded={showAllCreated}
                  total={review.personal.createdTasks.length}
                  onToggle={() => setShowAllCreated((v) => !v)}
                />
              )}
            </>
          )}
        </div>

        {/* 知识库文档记录（按目录索引展示，点击行在复盘页上层打开阅读/编辑页） */}
        <div
          className="ap-card"
          style={{ flexShrink: 0, padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 'calc(13px * var(--fs))',
                fontWeight: 600,
                color: 'var(--text-1)',
              }}
            >
              <span style={{ color: 'var(--status-green)', display: 'flex' }}>
                <BookOpen size={16} strokeWidth={2} />
              </span>
              知识库文档记录
            </div>
            <span
              className="ap-din"
              style={{
                padding: '1px 8px',
                borderRadius: 999,
                fontSize: 'calc(11px * var(--fs))',
                fontWeight: 600,
                background: 'var(--bg-subtle)',
                color: 'var(--text-2)',
              }}
            >
              {review.personal.docs.length}
            </span>
          </div>
          {review.personal.docs.length === 0 ? (
            <div style={{ fontSize: 'calc(12.5px * var(--fs))', color: 'var(--text-3)' }}>
              该时间范围内暂无新增或更新的知识库文档
            </div>
          ) : (
            <>
              {visibleDocs.map((d) => {
                const docTitle = stripMdExtension(getBaseName(d.relPath));
                const parentDir = getParentRelPath(d.relPath);
                const timeStr = formatItemTime(d.updatedAt, isSingleDay);
                return (
                  <button
                    key={d.relPath}
                    type="button"
                    onClick={() => setReadingRelPath(d.relPath)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      width: '100%',
                      border: 0,
                      background: 'transparent',
                      padding: '2px 0',
                      textAlign: 'left',
                      cursor: 'pointer',
                      font: 'inherit',
                      color: 'inherit',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
                      <span style={{ color: 'var(--text-3)', display: 'flex', flexShrink: 0 }}>
                        <FileText size={14} strokeWidth={2} />
                      </span>
                      <span
                        style={{
                          fontSize: 'calc(13px * var(--fs))',
                          fontWeight: 500,
                          color: 'var(--text-1)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          minWidth: 0,
                        }}
                      >
                        {docTitle}
                      </span>
                      {parentDir && (
                        <span
                          style={{
                            flexShrink: 0,
                            fontSize: 'calc(10.5px * var(--fs))',
                            padding: '1px 6px',
                            borderRadius: 999,
                            background: 'var(--bg-subtle)',
                            color: 'var(--text-3)',
                          }}
                        >
                          {parentDir}
                        </span>
                      )}
                    </div>
                    {timeStr && (
                      <span className="ap-din" style={{ fontSize: 'calc(11px * var(--fs))', color: 'var(--text-3)', flexShrink: 0 }}>
                        {timeStr}
                      </span>
                    )}
                  </button>
                );
              })}
              {review.personal.docs.length > DOCS_PREVIEW_LIMIT && (
                <ExpandToggle
                  expanded={showAllDocs}
                  total={review.personal.docs.length}
                  onToggle={() => setShowAllDocs((v) => !v)}
                />
              )}
            </>
          )}
        </div>

        {/* 周期灵感 */}
        {review.personal.notes.length > 0 && (
          <div
            className="ap-card"
            style={{ flexShrink: 0, padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 'calc(13px * var(--fs))',
                fontWeight: 600,
                color: 'var(--text-1)',
              }}
            >
              <span style={{ color: 'var(--status-orange)', display: 'flex' }}>
                <Lightbulb size={16} strokeWidth={2} />
              </span>
              周期灵感（{review.personal.notesCount}）
            </div>
            {review.personal.notes.map((n) => (
              <div
                key={n.id}
                style={{
                  fontSize: 'calc(13px * var(--fs))',
                  color: 'var(--text-2)',
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                }}
              >
                • {markdownToPlainText(n.text).split('\n')[0]}
              </div>
            ))}
          </div>
        )}

        {/* 待确认与逾期红卡 */}
        {review.blockers.items.length > 0 && (
          <div
            style={{
              flexShrink: 0,
              borderRadius: 14,
              padding: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              background: 'var(--status-red-soft)',
              border: '1px solid var(--status-red-line)',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 'calc(13px * var(--fs))',
                fontWeight: 600,
                color: 'var(--status-red)',
              }}
            >
              <AlertCircle size={16} strokeWidth={2} />
              当前待确认与逾期（{review.blockers.totalCount}）
            </div>
            {review.blockers.items.map((b) => {
              const tags: string[] = [];
              if (b.isConfirm) tags.push('待确认');
              if (b.overdueDays > 0) tags.push(`逾期 ${b.task.due}`);
              return (
                <div key={b.task.id} style={{ fontSize: 'calc(12.5px * var(--fs))', color: 'var(--text-1)' }}>
                  [{tags.join(' · ')}] {getTaskDisplayTitle(b.task, prefs.lang)}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 复制 Markdown 汇报：右下角悬浮按钮（与待办页 FAB 同规格），滚动时半透明缩小避让 */}
      <button
        type="button"
        onClick={() => void handleCopyMarkdown()}
        aria-label="复制 Markdown 汇报"
        title="复制 Markdown 汇报"
        className="m-fab-bottom ap-ease"
        style={{
          position: 'absolute',
          right: 18,
          width: 44,
          height: 44,
          borderRadius: 999,
          border: 0,
          background: 'var(--accent)',
          color: 'var(--accent-ink)',
          display: 'grid',
          placeItems: 'center',
          boxShadow: 'var(--shadow-md)',
          zIndex: 30,
          cursor: 'pointer',
          transform: fabDimmed ? 'scale(0.84)' : 'scale(1)',
          opacity: fabDimmed ? 0.36 : 1,
          transition: 'transform 220ms var(--ease), opacity 220ms var(--ease)',
        }}
      >
        <Copy size={20} strokeWidth={2.1} />
      </button>

      {/* 归档到知识库：目标文档已存在时的覆盖确认（不静默覆盖已有内容） */}
      <ConfirmDialog
        open={archiveOverwriteOpen}
        title="覆盖已存在的复盘文档？"
        message={(() => {
          const plan = planReviewArchive(period, prefs.lang, docsTree);
          return `知识库中已存在「${plan.targetRelPath}」。继续归档将用当前周期的复盘报告覆盖原有内容，原文档的其余手写内容会丢失。`;
        })()}
        confirmText={archiving ? '正在覆盖…' : '确认覆盖'}
        danger
        onConfirm={() => void handleArchive(true)}
        onCancel={() => {
          if (archiving) return;
          setArchiveOverwriteOpen(false);
        }}
      />

      {/* 知识库文档阅读 / 编辑页（全屏），由「知识库文档记录」明细行点击打开 */}
      <DocReaderDrawer relPath={readingRelPath} onClose={() => setReadingRelPath(null)} />
    </div>
  );
}
