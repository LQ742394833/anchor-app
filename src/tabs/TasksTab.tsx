import { startTransition, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type UIEvent } from 'react';
import {
  ArrowRight,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  FastForward,
  ImageIcon,
  Paperclip,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { Project, ProjectColor, Task, TaskStatus } from '@/domain/types';
import { PROJECT_COLOR_PALETTE, getProjectColorMeta } from '@/domain/projectColor';
import { dayDiff, formatDate, monthEnd, shiftDate, todayStr, weekEnd } from '@/domain/date';
import { getTaskDisplayTitle, getTaskSecondaryPreview } from '@/domain/taskContent';
import {
  TASK_LIST_FILTERS,
  TASK_SUBVIEWS,
  isTaskDone,
  useActiveProjects,
  useActiveTasks,
  useWorkbench,
} from '@/store/workbench';
import type { TaskListFilter, TaskSubView } from '@/app-types';
import { TodayGaugeExpanded } from '@/components/TodayGauge';
import { LiquidSegmented } from '@/components/LiquidSegmented';
import { NEXT_STATUS, STATUS_LABEL } from '@/components/StatusRoute';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { QuickRescheduleSheet } from '@/components/QuickRescheduleSheet';
import { SwipeableTaskRow } from '@/components/SwipeableTaskRow';
import { TASK_STATUS_ORDER } from '@/domain/types';
import { useReminderPermission } from '@/services/reminders';
import { tapHaptic } from '@/lib/haptics';

/** 待办列表/看板首屏渐进渲染批大小（避免 500+ 条任务一次挂载导致切换卡顿） */
const INITIAL_VISIBLE_TASKS = 36;
const LOAD_MORE_TASKS_BATCH = 48;

/** 优先级颜色 token */
const PRIO_COLOR: Record<number, string> = {
  1: 'var(--status-red)',
  2: 'var(--status-orange)',
  3: 'var(--accent)',
  4: 'var(--status-gray)',
};

/** 逾期天数：未完成且有 due 且 due < 今天 */
function overdueDays(task: Task, today: string): number {
  if (isTaskDone(task) || !task.due) return 0;
  const diff = dayDiff(task.due, today);
  return diff > 0 ? diff : 0;
}

/** 判断单条任务是否命中指定列表分段（与 PC 桌面 doesTaskMatchSeg 完全同口径） */
function matchesListFilter(
  task: Task,
  filter: TaskListFilter,
  today: string,
  wEnd: string,
  mEnd: string,
): boolean {
  const done = isTaskDone(task);
  if (filter === 'all') return true;
  if (filter === 'done') return done;
  if (filter === 'today') {
    if (!done && (!task.due || task.due <= today)) return true;
    return !!(done && task.doneAt && formatDate(new Date(task.doneAt)) === today);
  }
  if (filter === 'overdue') return !done && !!task.due && task.due < today;
  if (filter === 'week') return !done && !!task.due && task.due > today && task.due <= wEnd;
  if (filter === 'month') return !done && !!task.due && task.due > wEnd && task.due <= mEnd;
  return true;
}

/**
 * 待办页（业务口径对齐 PC 桌面 TasksView + PC 移动端 MobileTasksTab）：
 * 头部「今日锚点」展开态罗盘（含今日完成 done/total，不再重复展示今日/完成计数）+ 顺延逾期按钮；
 * 三段玻璃分段控件（列表 / 状态看板 / 项目）+ 行内新建待办快建条 +
 * 搜索 + 6 分段筛选（今日/逾期/本周/本月/全部/已完成，均带计数）+ 项目药丸 +
 * 任务行 + FAB。
 */
/**
 * 看板风琴分页器：整屏横向分页（每页一列占满屏宽），左右滑动切换；
 * 当前页正常比例，邻页按滚动进度缩小并淡出（scale 0.94 + opacity 0.6 的「风琴」效果）；
 * 底部页码索引圆点：当前页为加长胶囊，可点击跳转到对应页。
 * 用原生横向滚动（snap 由内联 scrollSnapType 提供）承接触摸惯性，避免与列内纵向滚动 / 任务点击冲突。
 */
function BoardPager(props: {
  count: number;
  /** 当前页索引（受控，外部切换筛选或数据变化时需调用方通过 setIndex 同步） */
  index: number;
  onIndexChange: (i: number) => void;
  /** 每页无障碍标签（如「待办」「进行中」/ 项目名） */
  pageLabels: string[];
  renderPage: (i: number) => ReactNode;
}) {
  const { count, index, onIndexChange, pageLabels, renderPage } = props;
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  /** 各页横向缩放 / 透明度：由滚动位置直接写 DOM，不经过 React 重渲染（滚动每帧都触发） */
  const pageElsRef = useRef<Array<HTMLDivElement | null>>([]);
  const scrollEndTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const indexRef = useRef(index);
  indexRef.current = index;

  /** 按滚动偏移量重算每页风琴比例与透明度（距当前偏移越远越小越淡） */
  const applyAccordion = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const w = el.clientWidth;
    if (w <= 0) return;
    // 以「滚动偏移 / 单页宽度」作为连续页码：离当前视口越远，缩放越小、越透明（邻页 scale 0.94 + opacity 0.6）
    const page = el.scrollLeft / w;
    for (let i = 0; i < count; i += 1) {
      const node = pageElsRef.current[i];
      if (!node) continue;
      const delta = Math.min(1, Math.abs(page - i));
      node.style.transform = `scale(${(1 - 0.06 * delta).toFixed(4)})`;
      node.style.opacity = (1 - 0.4 * delta).toFixed(3);
    }
  }, [count]);

  /** 页码圆点跳转：平滑滚动到目标页（滚动期间由 scroll 监听实时更新圆点，停下后再落定当前页） */
  const goTo = useCallback(
    (i: number) => {
      const el = scrollerRef.current;
      const target = Math.max(0, Math.min(count - 1, i));
      if (!el) {
        onIndexChange(target);
        return;
      }
      const left = target * el.clientWidth;
      if (Math.abs(el.scrollLeft - left) <= 2) {
        if (target !== indexRef.current) onIndexChange(target);
        return;
      }
      el.scrollTo({ left, behavior: 'smooth' });
    },
    [count, onIndexChange],
  );

  // 当前页变化时：把滚动位置对齐到该页（数据变化 / 外部切换导致页数变化时同步，不重复滚动）
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const w = el.clientWidth;
    if (w <= 0) return;
    const clamped = Math.max(0, Math.min(count - 1, index));
    const targetLeft = clamped * w;
    if (Math.abs(el.scrollLeft - targetLeft) > 2) {
      el.scrollLeft = targetLeft;
    }
    applyAccordion();
  }, [index, count, applyAccordion]);

  // 横向滚动：rAF 节流刷新风琴比例；滚动停下后把最近的一页回写为当前页
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    let raf = 0;
    const commit = () => {
      const w = el.clientWidth;
      if (w <= 0) return;
      applyAccordion();
      const next = Math.max(0, Math.min(count - 1, Math.round(el.scrollLeft / w)));
      if (next !== indexRef.current) onIndexChange(next);
    };
    const onScroll = () => {
      if (scrollEndTimerRef.current) clearTimeout(scrollEndTimerRef.current);
      if (!raf) {
        raf = requestAnimationFrame(() => {
          raf = 0;
          applyAccordion();
        });
      }
      // 等滚动真正停下再落定页码
      scrollEndTimerRef.current = setTimeout(commit, 110);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
      if (scrollEndTimerRef.current) clearTimeout(scrollEndTimerRef.current);
    };
  }, [count, applyAccordion, onIndexChange]);

  // 首帧与容器尺寸变化（横竖屏 / 分屏）时重新对齐当前页与风琴比例
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        const w = el.clientWidth;
        if (w <= 0) return;
        const target = Math.max(0, Math.min(count - 1, indexRef.current)) * w;
        if (Math.abs(el.scrollLeft - target) > 2) el.scrollLeft = target;
        applyAccordion();
      });
      ro.observe(el);
    }
    applyAccordion();
    return () => {
      ro?.disconnect();
    };
  }, [count, applyAccordion]);

  /** 当前页（四舍五入）用于页码圆点高亮：滚动中实时跟随 */
  const [dotIndex, setDotIndex] = useState(index);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const w = el.clientWidth;
        if (w <= 0) return;
        const next = Math.max(0, Math.min(count - 1, Math.round(el.scrollLeft / w)));
        setDotIndex(next);
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [count]);

  // 外部 index 变化（如点击页码 / 数据变更）时同步圆点高亮
  useEffect(() => {
    setDotIndex(Math.max(0, Math.min(count - 1, index)));
  }, [index, count]);

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div
        ref={scrollerRef}
        className="m-scroll"
        role="group"
        aria-roledescription="可左右滑动切换的分页看板"
        aria-label="看板分页"
        style={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          overflowX: 'auto',
          overflowY: 'hidden',
          scrollSnapType: 'x mandatory',
          overscrollBehaviorX: 'contain',
          WebkitOverflowScrolling: 'touch',
        }}
      >
        {Array.from({ length: count }, (_, i) => {
          // 仅挂载当前页及左右邻页内容，远页用轻量占位避免 500+ 任务全列同时构建 DOM
          const shouldRender = Math.abs(i - dotIndex) <= 1;
          return (
            <div
              key={i}
              ref={(node) => {
                pageElsRef.current[i] = node;
              }}
              role="group"
              aria-label={pageLabels[i] ?? `第 ${i + 1} 页`}
              style={{
                flex: '0 0 100%',
                width: '100%',
                minWidth: 0,
                height: '100%',
                boxSizing: 'border-box',
                scrollSnapAlign: 'center',
                scrollSnapStop: 'always',
                display: 'flex',
                flexDirection: 'column',
                padding: '0 16px',
                willChange: 'transform, opacity',
              }}
            >
              {shouldRender ? (
                renderPage(i)
              ) : (
                <div className="ap-card" style={{ flex: 1, minHeight: 0, opacity: 0.4 }} />
              )}
            </div>
          );
        })}
      </div>

      {/* 底部页码索引：统一紧凑圆点/胶囊点，贴近底栏以释放更大看板卡片空间 */}
      {count > 1 && (
        <div
          role="tablist"
          aria-label="看板页码"
          style={{
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 2,
            padding: '2px 12px var(--m-nav-pager-pb, calc(74px + env(safe-area-inset-bottom, 0px)))',
          }}
        >
          {Array.from({ length: count }, (_, i) => {
            const active = i === dotIndex;
            return (
              <button
                key={i}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={`第 ${i + 1} 页${pageLabels[i] ? `：${pageLabels[i]}` : ''}`}
                onClick={() => {
                  tapHaptic();
                  goTo(i);
                }}
                style={{
                  // 视觉 6px 高圆点 / 18px 胶囊，点击热区保持 28×20 便于拇指操作且不挤占卡片高度
                  display: 'grid',
                  placeItems: 'center',
                  width: 28,
                  height: 20,
                  border: 0,
                  background: 'transparent',
                  padding: 0,
                  cursor: 'pointer',
                }}
              >
                <i
                  style={{
                    display: 'block',
                    width: active ? 18 : 6,
                    height: 6,
                    borderRadius: 3,
                    background: active ? 'var(--accent)' : 'color-mix(in srgb, var(--text-4) 60%, transparent)',
                    transition: 'width 220ms var(--ease), background 220ms var(--ease)',
                  }}
                />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function TasksTab(props: {
  subView: TaskSubView;
  onSubViewChange: (v: TaskSubView) => void;
  listFilter: TaskListFilter;
  onListFilterChange: (f: TaskListFilter) => void;
  boardStatus: TaskStatus;
  onBoardStatusChange: (s: TaskStatus) => void;
  projectFilter: string;
  onProjectFilterChange: (id: string) => void;
  taskQuery: string;
  onTaskQueryChange: (q: string) => void;
  onEditTask: (task: Task) => void;
  onNewTask: (defaults?: { due?: string; projectId?: string; status?: TaskStatus }) => void;
}) {
  const {
    subView,
    onSubViewChange,
    listFilter,
    onListFilterChange,
    boardStatus,
    onBoardStatusChange,
    projectFilter,
    onProjectFilterChange,
    taskQuery,
    onTaskQueryChange,
    onEditTask,
    onNewTask,
  } = props;

  const tasks = useActiveTasks();
  const projects = useActiveProjects();
  const toggleDone = useWorkbench((s) => s.toggleDone);
  const assignTaskDueDate = useWorkbench((s) => s.assignTaskDueDate);
  const setTaskStatus = useWorkbench((s) => s.setTaskStatus);
  const postponeAllOverdue = useWorkbench((s) => s.postponeAllOverdue);
  const softDeleteProject = useWorkbench((s) => s.softDeleteProject);
  const createProject = useWorkbench((s) => s.createProject);
  const updateProject = useWorkbench((s) => s.updateProject);
  const showToast = useWorkbench((s) => s.showToast);
  /** 设置页「本地待办提醒」开关：关闭后不再顶置权限引导条，避免关掉提醒还一直催授权 */
  const remindersEnabled = useWorkbench((s) => !!s.prefs.remindersEnabled);
  /** 本地提醒权限：仅原生壳需要引导（PWA 无本地通知能力，不显示引导） */
  const reminderPerm = useReminderPermission();
  /** 用户点击「开启提醒」正在请求权限 */
  const [reminderRequesting, setReminderRequesting] = useState(false);

  const today = todayStr();
  const wEnd = weekEnd(today, 0);
  const mEnd = monthEnd(today);

  const [sonarIds, setSonarIds] = useState<Record<string, boolean>>({});
  const [confirmRollOpen, setConfirmRollOpen] = useState(false);
  /** 快速改期面板当前目标任务（null 表示未打开） */
  const [rescheduleTask, setRescheduleTask] = useState<Task | null>(null);
  /** 视图切换条本地即时状态：点击瞬间启动胶囊弹簧滑行，重列表切换走 startTransition 零阻塞 */
  const [visualSubView, setVisualSubView] = useState<TaskSubView>(subView);
  useEffect(() => {
    setVisualSubView(subView);
  }, [subView]);
  /** 渐进渲染条数上限：首屏仅挂载前 36 条，滚到底部自动追加 48 条 */
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_TASKS);
  /** 列表/看板滚动时右下角 FAB 平滑缩小半透明避让，停滚 ~320ms 恢复 */
  const [fabDimmed, setFabDimmed] = useState(false);
  const fabScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleScrollDodge = useCallback(() => {
    setFabDimmed(true);
    if (fabScrollTimerRef.current) clearTimeout(fabScrollTimerRef.current);
    fabScrollTimerRef.current = setTimeout(() => {
      fabScrollTimerRef.current = null;
      setFabDimmed(false);
    }, 320);
  }, []);

  const handleProgressiveScroll = useCallback(
    (e: UIEvent<HTMLDivElement>, totalCount: number) => {
      handleScrollDodge();
      if (visibleLimit >= totalCount) return;
      const el = e.currentTarget;
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 320) {
        setVisibleLimit((prev) => (prev >= totalCount ? prev : Math.min(totalCount, prev + LOAD_MORE_TASKS_BATCH)));
      }
    },
    [handleScrollDodge, visibleLimit],
  );

  useEffect(() => {
    return () => {
      if (fabScrollTimerRef.current) clearTimeout(fabScrollTimerRef.current);
    };
  }, []);
  const [projectComposerOpen, setProjectComposerOpen] = useState(false);
  const [projectName, setProjectName] = useState('');
  const [projectColor, setProjectColor] = useState<ProjectColor>('blue');
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [editingProjectName, setEditingProjectName] = useState('');
  const [editingProjectColor, setEditingProjectColor] = useState<ProjectColor>('blue');

  /** 分段计数（与 PC 桌面 counts 同口径） */
  const counts = useMemo(() => {
    let overdue = 0;
    let todayOpen = 0;
    let week = 0;
    let month = 0;
    let allOpen = 0;
    let done = 0;
    for (const k of tasks) {
      if (isTaskDone(k)) {
        done += 1;
        continue;
      }
      allOpen += 1;
      if (!k.due || k.due <= today) {
        todayOpen += 1;
        if (k.due && k.due < today) {
          overdue += 1;
        }
      } else if (k.due <= wEnd) {
        week += 1;
      } else if (k.due <= mEnd) {
        month += 1;
      }
    }
    return { overdue, todayOpen, week, month, allOpen, all: tasks.length, done };
  }, [tasks, today, wEnd, mEnd]);

  /** 今日完成数（完成日在今天，与 PC Sidebar taskStats 同口径） */
  const doneTodayCount = useMemo(
    () =>
      tasks.filter(
        (t) => isTaskDone(t) && !!t.doneAt && formatDate(new Date(t.doneAt)) === today,
      ).length,
    [tasks, today],
  );
  const todayTotal = counts.todayOpen + doneTodayCount;

  /** 当前分段下快速新建时的默认截止日（与 PC defaultDueForSeg 一致） */
  const defaultDueForFilter = (filter: TaskListFilter): string => {
    if (filter === 'week') {
      const nextDay = shiftDate(today, 1);
      return nextDay <= wEnd ? nextDay : today;
    }
    if (filter === 'month') {
      const nextAfterWeek = shiftDate(wEnd, 1);
      if (nextAfterWeek <= mEnd) return nextAfterWeek;
      const nextDay = shiftDate(today, 1);
      if (nextDay <= mEnd) return nextDay;
      return today;
    }
    return today;
  };

  const q = taskQuery.trim().toLowerCase();
  const matchQuery = (t: Task) =>
    !q ||
    t.title.toLowerCase().includes(q) ||
    (t.note || '').toLowerCase().includes(q) ||
    getTaskDisplayTitle(t, 'zh').toLowerCase().includes(q);

  const listTasks = useMemo(() => {
    let list = tasks.filter((t) => matchesListFilter(t, listFilter, today, wEnd, mEnd));
    if (projectFilter) list = list.filter((t) => t.projectId === projectFilter);
    list = list.filter(matchQuery);
    return [...list].sort((a, b) => {
      if (listFilter === 'done') return (b.doneAt || 0) - (a.doneAt || 0);
      const aDone = isTaskDone(a) ? 1 : 0;
      const bDone = isTaskDone(b) ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      if (a.prio !== b.prio) return a.prio - b.prio;
      const aDue = a.due || '9999-99-99';
      const bDue = b.due || '9999-99-99';
      return aDue.localeCompare(bDue);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, projectFilter, listFilter, today, wEnd, mEnd, q]);

  /** 项目看板：每个项目一页 + 末尾「未分组」页（任务未绑定项目或所属项目已删除） */
  const ungroupedTasks = useMemo(() => {
    const ids = new Set(projects.map((p) => p.id));
    return tasks.filter((t) => !t.projectId || !ids.has(t.projectId));
  }, [tasks, projects]);
  const projectPageCount = projects.length + (ungroupedTasks.length > 0 ? 1 : 0);
  const projectPageLabels = useMemo(
    () => [...projects.map((p) => p.name), ...(ungroupedTasks.length > 0 ? ['未分组'] : [])],
    [projects, ungroupedTasks.length],
  );
  /** 项目看板当前页（独立于列表视图的 projectFilter，滑到哪页看哪页） */
  const [projectBoardIndex, setProjectBoardIndex] = useState(0);
  // 项目数量变化（新建 / 删除）或任务归组变化时把页码夹回有效范围
  useEffect(() => {
    setProjectBoardIndex((prev) => Math.max(0, Math.min(Math.max(0, projectPageCount - 1), prev)));
  }, [projectPageCount]);

  /** 状态看板当前页下标（由 App 的 boardStatus 受控，翻页即切换当前状态） */
  const boardIndex = Math.max(0, TASK_STATUS_ORDER.indexOf(boardStatus));
  /** 看板页面标题（无障碍 / 页码圆点 aria-label） */
  const statusPageLabels = useMemo(() => TASK_STATUS_ORDER.map((st) => STATUS_LABEL[st]), []);
  const handleBoardIndexChange = useCallback(
    (i: number) => {
      const next = TASK_STATUS_ORDER[Math.max(0, Math.min(TASK_STATUS_ORDER.length - 1, i))];
      if (next && next !== boardStatus) onBoardStatusChange(next);
    },
    [boardStatus, onBoardStatusChange],
  );
  const handleProjectBoardIndexChange = useCallback((i: number) => {
    setProjectBoardIndex(i);
  }, []);

  // 切换视图 / 筛选 / 看板页时重置首屏渐进条数，保证切换帧 DOM 轻量
  useEffect(() => {
    setVisibleLimit(INITIAL_VISIBLE_TASKS);
  }, [subView, listFilter, projectFilter, q, boardIndex, projectBoardIndex]);

  /** 勾选完成：先置声呐动画标记，950ms 后移除（3 圈扩散与 PC apSonar 一致） */
  function handleToggleDone(task: Task) {
    // 勾选/取消完成的轻触感反馈（受设置页「触感反馈」开关控制）
    tapHaptic();
    const nextDone = toggleDone(task.id);
    showToast(nextDone ? '已完成 · 已加入待同步队列' : '已恢复为待办');
    if (nextDone) {
      setSonarIds((prev) => ({ ...prev, [task.id]: true }));
      setTimeout(() => {
        setSonarIds((prev) => {
          const next = { ...prev };
          delete next[task.id];
          return next;
        });
      }, 950);
    }
  }

  /** 顺延全部逾期任务（对齐 PC postponeAllOverdue） */
  function handleRollAllOverdue() {
    setConfirmRollOpen(false);
    const n = postponeAllOverdue();
    showToast(n > 0 ? `${n} 条逾期任务已顺延到明天` : '没有可顺延的逾期任务');
  }

  /** 渲染单条任务行（对齐原型 taskRow / PC renderTaskRow） */
  function renderTaskRow(task: Task, showFlowBtn: boolean) {
    const done = isTaskDone(task);
    const st: TaskStatus = (task.status || (done ? 'done' : 'todo')) as TaskStatus;
    const od = overdueDays(task, today);
    const overdue = od > 0;
    const proj = projOf(task.projectId);
    const pm = proj ? getProjectColorMeta(proj) : null;
    const atts = task.attachments || [];
    const imgCount = atts.filter((a) => a.kind === 'image').length;
    const otherCount = atts.length - imgCount;
    const secondary = getTaskSecondaryPreview(task);
    const dateText =
      (task.startDate && task.startDate !== task.due
        ? `${task.startDate.slice(5)}→${task.due.slice(5)}`
        : task.due
          ? task.due.slice(5)
          : '') + (task.startTime ? ` ${task.startTime}` : '');
    const prioColor = PRIO_COLOR[task.prio] || 'var(--text-3)';

    return (
      <SwipeableTaskRow
        key={task.id}
        done={done}
        onToggleDone={() => handleToggleDone(task)}
        onReschedule={() => setRescheduleTask(task)}
        borderRadius={12}
      >
        <div
          style={{
            position: 'relative',
            borderRadius: 12,
            padding: '10px 12px',
            display: 'flex',
            alignItems: 'flex-start',
            gap: 8,
            // 看板列是纵向 flex 滚动容器：不锁住收缩，子项会被压扁而不是触发滚动（行内容被 overflow 裁掉）
            flexShrink: 0,
            overflow: 'hidden',
            background: 'var(--surface)',
            border: '0.5px solid var(--line)',
            transition: 'opacity 240ms var(--ease), transform 240ms var(--ease)',
            opacity: done ? 0.72 : 1,
          }}
        >
        {/* 逾期左侧 2px 红条 */}
        {overdue && (
          <span
            aria-hidden="true"
            style={{
              position: 'absolute',
              left: 0,
              top: 8,
              bottom: 8,
              width: 2,
              borderRadius: '0 999px 999px 0',
              background: 'var(--status-red)',
            }}
          />
        )}

        {/* 圆形勾选环 + 声呐扩散 */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleToggleDone(task);
          }}
          aria-label={done ? '恢复为待办' : '标记完成'}
          style={{
            width: 40,
            height: 40,
            marginLeft: -8,
            marginTop: -4,
            border: 0,
            background: 'transparent',
            display: 'grid',
            placeItems: 'center',
            flexShrink: 0,
            cursor: 'pointer',
          }}
        >
          <span
            style={{
              position: 'relative',
              width: 20,
              height: 20,
              borderRadius: '50%',
              display: 'grid',
              placeItems: 'center',
              background: done
                ? 'var(--status-green)'
                : `color-mix(in srgb, ${prioColor} 10%, transparent)`,
              border: `1.6px solid ${done ? 'var(--status-green)' : prioColor}`,
              color: '#fff',
            }}
          >
            {sonarIds[task.id] && (
              <>
                <span className="ap-sonar-ring" />
                <span className="ap-sonar-ring ap-sonar-ring-2" />
                <span className="ap-sonar-ring ap-sonar-ring-3" />
              </>
            )}
            {done && <Check size={12} strokeWidth={3} />}
          </span>
        </button>

        {/* 主体：点击打开抽屉 */}
        <div
          style={{ minWidth: 0, flex: 1 }}
          onClick={() => onEditTask(task)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onEditTask(task);
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
            <div
              style={{
                fontSize: 'calc(14.5px * var(--fs))',
                fontWeight: 500,
                lineHeight: 1.4,
                wordBreak: 'break-word',
                flex: 1,
                minWidth: 0,
                color: 'var(--text-1)',
                textDecoration: done ? 'line-through' : undefined,
                opacity: done ? 0.55 : 1,
              }}
            >
              {getTaskDisplayTitle(task, 'zh')}
            </div>
            {(overdue || task.rolls > 0) && (
              <div
                className="ap-din"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  flexShrink: 0,
                  paddingTop: 2,
                  fontSize: 'calc(12px * var(--fs))',
                  fontWeight: 700,
                }}
              >
                {task.rolls > 0 && <span style={{ color: 'var(--status-orange)' }}>↻{task.rolls}</span>}
                {overdue && <span style={{ color: 'var(--status-red)' }}>{od}d</span>}
              </div>
            )}
          </div>

          {secondary && (
            <div
              style={{
                marginTop: 1,
                fontSize: 'calc(12.5px * var(--fs))',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                color: 'var(--text-3)',
              }}
            >
              {secondary}
            </div>
          )}

          {/* 标签 pill 行 */}
          <div
            style={{
              marginTop: 6,
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 6,
              fontSize: 'calc(11px * var(--fs))',
            }}
          >
            <span
              className="ap-din"
              style={{
                padding: '1px 6px',
                borderRadius: 6,
                fontWeight: 600,
                background: 'var(--bg-subtle)',
                color: prioColor,
              }}
            >
              P{task.prio}
            </span>
            {proj && pm && (
              <span
                style={{
                  padding: '1px 6px',
                  borderRadius: 6,
                  fontWeight: 500,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  background: pm.soft,
                  color: pm.dot,
                }}
              >
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: '50%',
                    background: pm.dot,
                  }}
                />
                {proj.name}
              </span>
            )}
            {task.due && (
              <span
                style={{
                  padding: '1px 6px',
                  borderRadius: 6,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  fontWeight: 500,
                  background: overdue ? 'var(--status-red-soft)' : 'var(--bg-subtle)',
                  color: overdue ? 'var(--status-red)' : 'var(--text-2)',
                }}
              >
                <Calendar size={12} strokeWidth={2} />
                <span className="ap-din">{dateText}</span>
              </span>
            )}
            {!showFlowBtn && st !== 'todo' && st !== 'done' && (
              <span
                style={{
                  padding: '1px 6px',
                  borderRadius: 6,
                  fontWeight: 500,
                  background: 'var(--accent-soft)',
                  color: 'var(--accent)',
                }}
              >
                {STATUS_LABEL[st]}
              </span>
            )}
            {imgCount > 0 && (
              <span
                className="ap-din"
                style={{
                  padding: '1px 6px',
                  borderRadius: 6,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 2,
                  background: 'var(--bg-subtle)',
                  color: 'var(--text-3)',
                }}
              >
                <ImageIcon size={12} strokeWidth={2} />
                {imgCount}
              </span>
            )}
            {otherCount > 0 && (
              <span
                className="ap-din"
                style={{
                  padding: '1px 6px',
                  borderRadius: 6,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 2,
                  background: 'var(--bg-subtle)',
                  color: 'var(--text-3)',
                }}
              >
                <Paperclip size={12} strokeWidth={2} />
                {otherCount}
              </span>
            )}
            {/* 快捷改期：点击日历胶囊直接打开改期面板，不必进编辑抽屉（未完成且有排期时显示） */}
            {!done && (
              <button
                type="button"
                aria-label={`快速改期：${getTaskDisplayTitle(task, 'zh')}`}
                title="快速改期"
                onClick={(e) => {
                  e.stopPropagation();
                  setRescheduleTask(task);
                }}
                className="ap-tap"
                style={{
                  border: 0,
                  padding: '1px 6px',
                  borderRadius: 6,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  fontWeight: 600,
                  fontSize: 'calc(11px * var(--fs))',
                  background: 'transparent',
                  color: 'var(--accent)',
                  cursor: 'pointer',
                }}
              >
                <Calendar size={12} strokeWidth={2.2} />
                改期
              </button>
            )}
          </div>

          {/* 看板视图：状态流转按钮 */}
          {showFlowBtn && (
            <div
              style={{
                marginTop: 8,
                paddingTop: 8,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                borderTop: '0.5px solid var(--hairline-soft)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                {TASK_STATUS_ORDER.filter((s) => s !== st).map((target) => {
                  const isNext = target === NEXT_STATUS[st];
                  return (
                    <button
                      key={target}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setTaskStatus(task.id, target);
                        showToast(`状态已更新为「${STATUS_LABEL[target]}」`);
                      }}
                      style={{
                        border: 0,
                        padding: '4px 8px',
                        borderRadius: 7,
                        fontSize: 'calc(11px * var(--fs))',
                        fontWeight: 500,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 2,
                        cursor: 'pointer',
                        background: isNext ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                        color: isNext ? 'var(--accent)' : 'var(--text-3)',
                      }}
                    >
                      {isNext && <ArrowRight size={12} strokeWidth={2} />}
                      {STATUS_LABEL[target]}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
        </div>
      </SwipeableTaskRow>
    );
  }

  const projOf = (id: string): Project | null => projects.find((p) => p.id === id) || null;

  /* ---------- 项目视图：新建/编辑/删除（含颜色选择） ---------- */
  function submitProject() {
    const name = projectName.trim();
    if (!name) {
      showToast('请填写项目名称', 'err');
      return;
    }
    const p = createProject(name, projectColor);
    if (p) {
      setProjectName('');
      setProjectColor('blue');
      setProjectComposerOpen(false);
      showToast('项目已创建并加入同步队列');
    }
  }

  function submitRenameProject(id: string) {
    const name = editingProjectName.trim();
    if (!name) {
      showToast('请填写项目名称', 'err');
      return;
    }
    updateProject(id, { name, color: editingProjectColor });
    setEditingProjectId(null);
    setEditingProjectName('');
    showToast('项目已更新');
  }

  /* ---------- 看板分页器页面：状态列 / 项目列 / 未分组列（每页占满一屏，列内独立纵向滚动） ---------- */

  /** 状态看板单列：列头（状态名 + 计数）+ 列内纵向滚动的任务卡（保留行内状态流转按钮） */
  function renderStatusColumn(st: TaskStatus) {
    const colTasks = tasks
      .filter((t) => (t.status || 'todo') === st && matchQuery(t))
      .sort((a, b) => a.prio - b.prio || (b.updatedAt || 0) - (a.updatedAt || 0));
    return (
      <div
        className="ap-card"
        style={{
          flex: 1,
          minHeight: 0,
          padding: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            padding: '12px 14px 9px',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            flexShrink: 0,
          }}
        >
          <span style={{ fontSize: 'calc(14.5px * var(--fs))', fontWeight: 700, color: 'var(--text-1)' }}>
            {STATUS_LABEL[st]}
          </span>
          <span className="ap-din" style={{ fontSize: 'calc(12px * var(--fs))', color: 'var(--text-3)' }}>
            {colTasks.length}
          </span>
        </div>
        <div style={{ height: 1, background: 'var(--hairline-soft)', flexShrink: 0 }} />
        <div
          className="m-scroll"
          onScroll={(e) => handleProgressiveScroll(e, colTasks.length)}
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            padding: '10px 10px 18px',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          {colTasks.length === 0 ? (
            <div
              style={{
                padding: '36px 8px',
                textAlign: 'center',
                fontSize: 'calc(12.5px * var(--fs))',
                color: 'var(--text-4)',
              }}
            >
              暂无任务
            </div>
          ) : (
            <>
              {colTasks.slice(0, visibleLimit).map((t) => renderTaskRow(t, true))}
              {colTasks.length > visibleLimit && (
                <button
                  type="button"
                  className="ap-btn"
                  onClick={() =>
                    setVisibleLimit((prev) => Math.min(colTasks.length, prev + LOAD_MORE_TASKS_BATCH))
                  }
                  style={{ margin: '4px auto 0', fontSize: 'calc(12px * var(--fs))', color: 'var(--text-3)' }}
                >
                  继续加载（剩余 {colTasks.length - visibleLimit} 条）
                </button>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  /** 项目看板单列：列头（项目名 / 完成比 / 编辑 / 删除）+ 水位进度条 + 列内任务 + 列底「新建待办」 */
  function renderProjectColumn(p: Project) {
    const m = getProjectColorMeta(p);
    const pt = tasks.filter((t) => t.projectId === p.id);
    const open = pt.filter((t) => !isTaskDone(t)).length;
    const done = pt.length - open;
    const pct = pt.length ? Math.round((done / pt.length) * 100) : 0;
    const editing = editingProjectId === p.id;
    const sorted = [...pt].sort((a, b) => {
      const aDone = isTaskDone(a) ? 1 : 0;
      const bDone = isTaskDone(b) ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      if (a.prio !== b.prio) return a.prio - b.prio;
      return (a.due || '9999-99-99').localeCompare(b.due || '9999-99-99');
    });
    return (
      <div
        key={p.id}
        className="ap-card"
        style={{
          flex: 1,
          minHeight: 0,
          padding: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: 0,
          overflow: 'hidden',
        }}
      >
        {/* 2px 项目色纯色顶线（对齐 PC 项目看板列头） */}
        <div style={{ height: 2, width: '100%', background: m.dot, flexShrink: 0 }} />

        {editing ? (
          <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <input
              className="ap-input"
              style={{ padding: '5px 8px', fontSize: 'calc(13px * var(--fs))' }}
              value={editingProjectName}
              onChange={(e) => setEditingProjectName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitRenameProject(p.id);
                if (e.key === 'Escape') setEditingProjectId(null);
              }}
              aria-label="项目名称"
              autoFocus
            />
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {PROJECT_COLOR_PALETTE.map((c) => {
                const active = editingProjectColor === c.key;
                return (
                  <button
                    key={c.key}
                    type="button"
                    title={c.labelZh}
                    aria-label={c.labelZh}
                    aria-pressed={active}
                    onClick={() => setEditingProjectColor(c.key)}
                    style={{
                      width: 26,
                      height: 26,
                      borderRadius: '50%',
                      border: 0,
                      background: c.dot,
                      display: 'grid',
                      placeItems: 'center',
                      outline: active ? '2px solid var(--text-1)' : 'none',
                      outlineOffset: 2,
                      cursor: 'pointer',
                    }}
                  >
                    {active && <Check size={13} strokeWidth={3} color="#fff" />}
                  </button>
                );
              })}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <button type="button" className="ap-btn" onClick={() => setEditingProjectId(null)}>
                取消
              </button>
              <button
                type="button"
                className="ap-btn ap-btn-primary"
                onClick={() => submitRenameProject(p.id)}
              >
                保存
              </button>
            </div>
          </div>
        ) : (
          <div style={{ padding: '12px 12px 10px', display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: 2,
                background: m.dot,
                flexShrink: 0,
              }}
            />
            <span
              style={{
                fontSize: 'calc(14px * var(--fs))',
                fontWeight: 600,
                flex: 1,
                minWidth: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                color: 'var(--text-1)',
              }}
            >
              {p.name}
            </span>
            <span
              className="ap-din"
              style={{
                fontSize: 'calc(12px * var(--fs))',
                fontWeight: 700,
                color: 'var(--text-2)',
                flexShrink: 0,
              }}
            >
              {done}/{pt.length}
            </span>
            <button
              type="button"
              className="ap-tap"
              onClick={() => {
                setEditingProjectId(p.id);
                setEditingProjectName(p.name);
                setEditingProjectColor(getProjectColorMeta(p).key);
              }}
              aria-label={`编辑项目 ${p.name}`}
              style={{
                padding: 4,
                borderRadius: 7,
                background: 'var(--bg-subtle)',
                color: 'var(--text-2)',
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0,
              }}
            >
              <Pencil size={13} strokeWidth={2} />
            </button>
            <button
              type="button"
              className="ap-tap"
              onClick={() => {
                softDeleteProject(p.id, 'keep');
                showToast('项目已删除（任务已解绑保留）');
              }}
              aria-label={`删除项目 ${p.name}`}
              style={{
                padding: 4,
                borderRadius: 7,
                background: 'var(--status-red-soft)',
                color: 'var(--status-red)',
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0,
              }}
            >
              <Trash2 size={13} strokeWidth={2} />
            </button>
          </div>
        )}

        {!editing && (
          <>
            {/* 水位进度条（对齐 PC 项目看板） */}
            <div style={{ padding: '0 12px 10px', flexShrink: 0 }}>
              <div
                style={{
                  height: 3,
                  borderRadius: 999,
                  overflow: 'hidden',
                  background: 'var(--line)',
                }}
              >
                <div
                  style={{
                    height: '100%',
                    width: `${pct}%`,
                    borderRadius: 999,
                    background: pct === 100 && pt.length > 0 ? 'var(--status-green)' : m.dot,
                    transition: 'width 300ms var(--ease)',
                  }}
                />
              </div>
            </div>

            {/* 列内任务列表（独立纵向滚动，点击可编辑 / 勾选完成） */}
            <div
              className="m-scroll"
              onScroll={(e) => handleProgressiveScroll(e, sorted.length)}
              style={{
                flex: 1,
                minHeight: 0,
                overflowY: 'auto',
                padding: '0 10px 8px',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              {sorted.length === 0 ? (
                <div
                  style={{
                    padding: '18px 8px',
                    borderRadius: 10,
                    background: 'var(--bg-subtle)',
                    textAlign: 'center',
                    fontSize: 'calc(12px * var(--fs))',
                    color: 'var(--text-3)',
                  }}
                >
                  暂无关联待办，点下方「新建待办」添加
                </div>
              ) : (
                sorted.slice(0, visibleLimit).map((t) => {
                  const doneFlag = isTaskDone(t);
                  const st = (t.status || (doneFlag ? 'done' : 'todo')) as TaskStatus;
                  return (
                    <SwipeableTaskRow
                      key={t.id}
                      done={doneFlag}
                      onToggleDone={() => handleToggleDone(t)}
                      onReschedule={() => setRescheduleTask(t)}
                      borderRadius={9}
                    >
                      <div
                        onClick={() => onEditTask(t)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          padding: '7px 8px',
                          borderRadius: 9,
                          background: 'var(--bg-subtle)',
                          cursor: 'pointer',
                          flexShrink: 0,
                        }}
                      >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleDone(t);
                        }}
                        aria-label={doneFlag ? '恢复为待办' : '标记完成'}
                        style={{
                          width: 30,
                          height: 30,
                          marginLeft: -4,
                          border: 0,
                          background: 'transparent',
                          display: 'grid',
                          placeItems: 'center',
                          flexShrink: 0,
                          cursor: 'pointer',
                        }}
                      >
                        <span
                          style={{
                            width: 16,
                            height: 16,
                            borderRadius: '50%',
                            display: 'grid',
                            placeItems: 'center',
                            background: doneFlag ? m.dot : 'transparent',
                            border: `1.5px solid ${m.dot}`,
                            color: '#fff',
                          }}
                        >
                          {doneFlag && <Check size={10} strokeWidth={3} />}
                        </span>
                      </button>
                      <span
                        style={{
                          fontSize: 'calc(13px * var(--fs))',
                          flex: 1,
                          minWidth: 0,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          lineHeight: 1.35,
                          color: 'var(--text-1)',
                          textDecoration: doneFlag ? 'line-through' : undefined,
                          opacity: doneFlag ? 0.55 : 1,
                        }}
                      >
                        {getTaskDisplayTitle(t, 'zh')}
                      </span>
                      {!doneFlag && st !== 'todo' && (
                        <span
                          style={{
                            flexShrink: 0,
                            padding: '1px 6px',
                            borderRadius: 6,
                            fontSize: 'calc(10.5px * var(--fs))',
                            fontWeight: 600,
                            background: 'var(--accent-soft)',
                            color: 'var(--accent)',
                          }}
                        >
                          {STATUS_LABEL[st]}
                        </span>
                      )}
                      </div>
                    </SwipeableTaskRow>
                  );
                })
              )}
            </div>

            {/* 列底：在该项目下新建待办（闭环） */}
            <button
              type="button"
              className="ap-ease"
              onClick={() => onNewTask({ projectId: p.id })}
              aria-label={`在 ${p.name} 下新建待办`}
              style={{
                width: '100%',
                padding: '9px 10px',
                border: 0,
                borderTop: '0.5px solid var(--hairline-soft)',
                background: 'transparent',
                color: m.dot,
                fontSize: 'calc(12.5px * var(--fs))',
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 4,
                cursor: 'pointer',
                flexShrink: 0,
              }}
            >
              <Plus size={14} strokeWidth={2.2} />
              新建待办
            </button>
          </>
        )}
      </div>
    );
  }

  /** 项目看板末尾「未分组」列：未绑定项目（或所属项目已删除）的任务 */
  function renderUngroupedColumn() {
    const sorted = [...ungroupedTasks].sort((a, b) => {
      const aDone = isTaskDone(a) ? 1 : 0;
      const bDone = isTaskDone(b) ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      if (a.prio !== b.prio) return a.prio - b.prio;
      return (a.due || '9999-99-99').localeCompare(b.due || '9999-99-99');
    });
    const gray = 'var(--text-3)';
    return (
      <div
        className="ap-card"
        style={{
          flex: 1,
          minHeight: 0,
          padding: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: 0,
          overflow: 'hidden',
        }}
      >
        <div style={{ height: 2, width: '100%', background: gray, flexShrink: 0 }} />
        <div style={{ padding: '12px 14px 10px', display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: gray, flexShrink: 0 }} />
          <span
            style={{
              fontSize: 'calc(14px * var(--fs))',
              fontWeight: 600,
              flex: 1,
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              color: 'var(--text-1)',
            }}
          >
            未分组
          </span>
          <span className="ap-din" style={{ fontSize: 'calc(12px * var(--fs))', fontWeight: 700, color: 'var(--text-2)' }}>
            {sorted.length}
          </span>
        </div>
        <div
          className="m-scroll"
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            padding: '0 10px 10px',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          {sorted.map((t) => {
            const doneFlag = isTaskDone(t);
            const st = (t.status || (doneFlag ? 'done' : 'todo')) as TaskStatus;
            return (
              <SwipeableTaskRow
                key={t.id}
                done={doneFlag}
                onToggleDone={() => handleToggleDone(t)}
                onReschedule={() => setRescheduleTask(t)}
                borderRadius={9}
              >
                <div
                  onClick={() => onEditTask(t)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '7px 8px',
                    borderRadius: 9,
                    background: 'var(--bg-subtle)',
                    cursor: 'pointer',
                    flexShrink: 0,
                  }}
                >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleToggleDone(t);
                  }}
                  aria-label={doneFlag ? '恢复为待办' : '标记完成'}
                  style={{
                    width: 30,
                    height: 30,
                    marginLeft: -4,
                    border: 0,
                    background: 'transparent',
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                    cursor: 'pointer',
                  }}
                >
                  <span
                    style={{
                      width: 16,
                      height: 16,
                      borderRadius: '50%',
                      display: 'grid',
                      placeItems: 'center',
                      background: doneFlag ? gray : 'transparent',
                      border: `1.5px solid ${gray}`,
                      color: '#fff',
                    }}
                  >
                    {doneFlag && <Check size={10} strokeWidth={3} />}
                  </span>
                </button>
                <span
                  style={{
                    fontSize: 'calc(13px * var(--fs))',
                    flex: 1,
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    lineHeight: 1.35,
                    color: 'var(--text-1)',
                    textDecoration: doneFlag ? 'line-through' : undefined,
                    opacity: doneFlag ? 0.55 : 1,
                  }}
                >
                  {getTaskDisplayTitle(t, 'zh')}
                </span>
                {!doneFlag && st !== 'todo' && (
                  <span
                    style={{
                      flexShrink: 0,
                      padding: '1px 6px',
                      borderRadius: 6,
                      fontSize: 'calc(10.5px * var(--fs))',
                      fontWeight: 600,
                      background: 'var(--accent-soft)',
                      color: 'var(--accent)',
                    }}
                  >
                    {STATUS_LABEL[st]}
                  </span>
                )}
                </div>
              </SwipeableTaskRow>
            );
          })}
        </div>
        <button
          type="button"
          className="ap-ease"
          onClick={() => onNewTask({})}
          aria-label="新建未归组待办"
          style={{
            width: '100%',
            padding: '9px 10px',
            border: 0,
            borderTop: '0.5px solid var(--hairline-soft)',
            background: 'transparent',
            color: 'var(--accent)',
            fontSize: 'calc(12.5px * var(--fs))',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
            cursor: 'pointer',
            flexShrink: 0,
          }}
        >
          <Plus size={14} strokeWidth={2.2} />
          新建待办
        </button>
      </div>
    );
  }

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', position: 'relative' }}>
      {/* 头部：PC 展开态今日锚点 + 计数 + 顺延逾期 */}
      <div
        style={{
          padding: '10px 16px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <TodayGaugeExpanded today={today} done={doneTodayCount} total={todayTotal} />
          </div>
          {counts.overdue > 0 && (
            <button
              type="button"
              onClick={() => setConfirmRollOpen(true)}
              aria-label={`顺延逾期 ${counts.overdue} 条`}
              className="ap-ease"
              style={{
                flexShrink: 0,
                border: 0,
                padding: '6px 10px',
                borderRadius: 999,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 'calc(12px * var(--fs))',
                fontWeight: 600,
                background: 'var(--status-red-soft)',
                color: 'var(--status-red)',
                cursor: 'pointer',
              }}
            >
              <FastForward size={13} strokeWidth={2} />
              顺延逾期
              <span className="ap-din" style={{ fontWeight: 700 }}>
                {counts.overdue}
              </span>
            </button>
          )}
        </div>

        {/* 本地提醒权限引导条：仅原生壳且未授权时显示，拒绝时提示用户去系统设置开启 */}
        {reminderPerm.supported && remindersEnabled && reminderPerm.permission !== 'granted' && (
          <div
            className="ap-fade-in"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '8px 10px',
              borderRadius: 12,
              background: 'var(--accent-soft)',
              color: 'var(--accent)',
            }}
          >
            <Bell size={15} strokeWidth={2} style={{ flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0, fontSize: 'calc(12px * var(--fs))', lineHeight: 1.5 }}>
              {reminderPerm.permission === 'denied'
                ? '系统通知已关闭，待办到期不会提醒；请在系统设置中开启「锚点」的通知权限'
                : '开启系统通知，待办到期时自动提醒你'}
            </div>
            {reminderPerm.permission !== 'denied' && (
              <button
                type="button"
                className="ap-tap"
                disabled={reminderRequesting}
                onClick={() => {
                  if (reminderRequesting) return;
                  setReminderRequesting(true);
                  void reminderPerm
                    .request()
                    .then(async (next) => {
                      if (next === 'granted') {
                        // 授权成功即视为用户确认开启提醒：同步打开设置页的「本地待办提醒」开关并落库，
                        // 否则重排会被 remindersEnabledNow() 门控拦下，出现「授权了却不提醒」
                        await useWorkbench.getState().updatePrefs({ remindersEnabled: true });
                        showToast('系统通知已开启，将在待办到期时提醒');
                        // 授权后立即按当前任务全量排一次提醒（此前因未授权没有写入通知队列）
                        const m = await import('@/services/reminders');
                        await m.rescheduleReminders(
                          useWorkbench.getState().workspace.tasks,
                          useWorkbench.getState().prefs.lang,
                        );
                      } else if (next === 'denied') {
                        showToast('未授予通知权限，可在系统设置中开启', 'err');
                      }
                    })
                    .finally(() => setReminderRequesting(false));
                }}
                style={{
                  flexShrink: 0,
                  border: 0,
                  padding: '5px 10px',
                  borderRadius: 8,
                  background: 'var(--accent)',
                  color: 'var(--accent-ink)',
                  fontSize: 'calc(12px * var(--fs))',
                  fontWeight: 600,
                  cursor: reminderRequesting ? 'default' : 'pointer',
                  opacity: reminderRequesting ? 0.6 : 1,
                }}
              >
                {reminderRequesting ? '请求中…' : '开启提醒'}
              </button>
            )}
          </div>
        )}

        {/* 三段分段控件：ap-lg-field 轨道 + 绝对定位的 ap-lg-lens 滑块（320ms easeOutCubic 滑动指示条，与底栏滑块同套观感） */}
        <LiquidSegmented<TaskSubView>
          role="tablist"
          ariaLabel="待办视图切换"
          value={visualSubView}
          options={TASK_SUBVIEWS}
          ignoreActiveClick
          onChange={(key) => {
            tapHaptic();
            setVisualSubView(key);
            startTransition(() => {
              onSubViewChange(key);
            });
          }}
        />

        {subView !== 'projects' && (
          <div style={{ position: 'relative' }}>
            <span
              style={{
                position: 'absolute',
                left: 12,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-3)',
                display: 'flex',
              }}
            >
              <Search size={16} strokeWidth={2} />
            </span>
            <input
              className="ap-input"
              style={{ paddingLeft: 36, paddingRight: 32, paddingTop: 8, paddingBottom: 8, width: '100%' }}
              placeholder="筛选待办…"
              value={taskQuery}
              onChange={(e) => onTaskQueryChange(e.target.value)}
              aria-label="筛选待办"
            />
            {taskQuery && (
              <button
                type="button"
                onClick={() => onTaskQueryChange('')}
                aria-label="清空筛选"
                style={{
                  position: 'absolute',
                  right: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  border: 0,
                  background: 'transparent',
                  color: 'var(--text-3)',
                  display: 'flex',
                  cursor: 'pointer',
                }}
              >
                <X size={15} strokeWidth={2} />
              </button>
            )}
          </div>
        )}

        {/* 项目看板：顶部操作条（对齐 PC 项目看板右上角「＋ 新建项目」） */}
        {subView === 'projects' && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ fontSize: 'calc(12px * var(--fs))', color: 'var(--text-3)' }}>
              共 {projects.length} 个项目 · {tasks.filter((t) => !!t.projectId).length} 条已归类待办
            </span>
            <button
              type="button"
              className="ap-tap"
              onClick={() => {
                setProjectName('');
                setProjectColor('blue');
                setProjectComposerOpen(true);
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '6px 12px',
                borderRadius: 999,
                border: 0,
                background: 'var(--accent)',
                color: 'var(--accent-ink)',
                fontSize: 'calc(12.5px * var(--fs))',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <Plus size={14} strokeWidth={2.4} />
              新建项目
            </button>
          </div>
        )}

        {/* 列表视图：6 分段筛选（带计数）+ 项目药丸 */}
        {subView === 'list' && (
          <div
            className="m-scroll"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              overflowX: 'auto',
              paddingBottom: 2,
            }}
          >
            {TASK_LIST_FILTERS.map((f) => {
              const active = listFilter === f.key;
              const badge =
                f.key === 'today'
                  ? counts.todayOpen
                  : f.key === 'overdue'
                    ? counts.overdue
                    : f.key === 'week'
                      ? counts.week
                      : f.key === 'month'
                        ? counts.month
                        : f.key === 'done'
                          ? counts.done
                          : counts.all;
              let bg = 'var(--bg-subtle)';
              let fg = 'var(--text-2)';
              if (active) {
                bg = f.key === 'overdue' ? 'var(--status-red)' : 'var(--accent)';
                fg = f.key === 'overdue' ? '#fff' : 'var(--accent-ink)';
              } else if (f.key === 'overdue' && badge > 0) {
                bg = 'var(--status-red-soft)';
                fg = 'var(--status-red)';
              }
              return (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => onListFilterChange(f.key)}
                  style={{
                    border: 0,
                    padding: '5px 11px',
                    borderRadius: 999,
                    fontSize: 'calc(12.5px * var(--fs))',
                    fontWeight: 500,
                    whiteSpace: 'nowrap',
                    background: bg,
                    color: fg,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    flexShrink: 0,
                    cursor: 'pointer',
                  }}
                >
                  <span>{f.label}</span>
                  <span
                    className="ap-din"
                    style={{
                      fontSize: 'calc(11px * var(--fs))',
                      fontWeight: 600,
                      opacity: badge > 0 ? 0.9 : 0.55,
                    }}
                  >
                    {badge}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {subView === 'list' && projects.length > 0 && (
          <div
            className="m-scroll"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              overflowX: 'auto',
              paddingBottom: 2,
            }}
          >
            <button
              type="button"
              onClick={() => onProjectFilterChange('')}
              style={{
                border: 0,
                padding: '4px 10px',
                borderRadius: 999,
                fontSize: 'calc(12px * var(--fs))',
                whiteSpace: 'nowrap',
                flexShrink: 0,
                cursor: 'pointer',
                background: projectFilter === '' ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                color: projectFilter === '' ? 'var(--accent)' : 'var(--text-2)',
              }}
            >
              全部项目
            </button>
            {projects.map((p) => {
              const m = getProjectColorMeta(p);
              const active = projectFilter === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onProjectFilterChange(projectFilter === p.id ? '' : p.id)}
                  style={{
                    border: 0,
                    padding: '4px 10px',
                    borderRadius: 999,
                    fontSize: 'calc(12px * var(--fs))',
                    fontWeight: 500,
                    whiteSpace: 'nowrap',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    flexShrink: 0,
                    cursor: 'pointer',
                    background: active ? m.dot : m.soft,
                    color: active ? '#fff' : m.dot,
                  }}
                >
                  <span
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: '50%',
                      background: active ? '#fff' : m.dot,
                    }}
                  />
                  {p.name}
                </button>
              );
            })}
          </div>
        )}

      </div>

      {/* 项目看板：新建项目内联卡片（顶部「新建项目」按钮触发），位于分页器上方 */}
      {subView === 'projects' && projectComposerOpen && (
        <div style={{ padding: '0 16px 8px', flexShrink: 0 }}>
          <div className="ap-card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input
              className="ap-input"
              placeholder="项目名称"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitProject();
                if (e.key === 'Escape') setProjectComposerOpen(false);
              }}
              aria-label="项目名称"
              autoFocus
            />
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {PROJECT_COLOR_PALETTE.map((c) => {
                const active = projectColor === c.key;
                return (
                  <button
                    key={c.key}
                    type="button"
                    title={c.labelZh}
                    aria-label={c.labelZh}
                    aria-pressed={active}
                    onClick={() => setProjectColor(c.key)}
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: '50%',
                      border: 0,
                      background: c.dot,
                      display: 'grid',
                      placeItems: 'center',
                      outline: active ? '2px solid var(--text-1)' : 'none',
                      outlineOffset: 2,
                      cursor: 'pointer',
                    }}
                  >
                    {active && <Check size={14} strokeWidth={3} color="#fff" />}
                  </button>
                );
              })}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <button
                type="button"
                className="ap-btn"
                onClick={() => {
                  setProjectComposerOpen(false);
                  setProjectName('');
                }}
              >
                取消
              </button>
              <button type="button" className="ap-btn ap-btn-primary" onClick={submitProject}>
                创建
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 列表视图：纵向滚动内容区 */}
      {subView === 'list' && (
        <div
          className="m-scroll"
          onScroll={(e) => handleProgressiveScroll(e, listTasks.length)}
          style={{ flex: 1, overflowY: 'auto' }}
        >
          <div
            style={{
              padding: '0 16px calc(var(--m-nav-scroll-pb, calc(116px + env(safe-area-inset-bottom, 0px))) + 32px)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            {listTasks.length === 0 ? (
              listFilter === 'today' && !q && counts.done > 0 ? (
                <div
                  className="ap-card"
                  style={{
                    marginTop: 18,
                    padding: '28px 18px 22px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 10,
                    textAlign: 'center',
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: '50%',
                      background: 'var(--status-green-soft)',
                      color: 'var(--status-green)',
                      display: 'grid',
                      placeItems: 'center',
                    }}
                  >
                    <CheckCircle2 size={24} strokeWidth={2.1} />
                  </span>
                  <div style={{ fontSize: 'calc(15px * var(--fs))', fontWeight: 700, color: 'var(--text-1)' }}>
                    今日待办已清空 · 最近已完成 {counts.done} 项
                  </div>
                  <div style={{ fontSize: 'calc(12.5px * var(--fs))', color: 'var(--text-3)', lineHeight: 1.5 }}>
                    今天节奏很稳，随时可以补一条新待办或回看已完成记录。
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
                    <button
                      type="button"
                      className="ap-btn ap-btn-primary"
                      onClick={() => onNewTask({ due: today, projectId: projectFilter, status: 'todo' })}
                    >
                      <Plus size={14} strokeWidth={2.3} />
                      新建待办
                    </button>
                    <button
                      type="button"
                      className="ap-btn"
                      onClick={() => onListFilterChange('done')}
                    >
                      查看已完成
                    </button>
                  </div>
                </div>
              ) : (
                <div style={{ padding: '64px 0', textAlign: 'center', fontSize: 'calc(13.5px * var(--fs))', color: 'var(--text-3)' }}>
                  当前筛选下暂无待办，点右下角 + 新建一条吧
                </div>
              )
            ) : (
              <>
                {listTasks.slice(0, visibleLimit).map((t) => renderTaskRow(t, false))}
                {listTasks.length > visibleLimit && (
                  <button
                    type="button"
                    className="ap-btn"
                    onClick={() =>
                      setVisibleLimit((prev) => Math.min(listTasks.length, prev + LOAD_MORE_TASKS_BATCH))
                    }
                    style={{ margin: '4px auto 0', fontSize: 'calc(12px * var(--fs))', color: 'var(--text-3)' }}
                  >
                    继续加载（剩余 {listTasks.length - visibleLimit} 条）
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* 状态看板：4 个状态各占一页，整屏横向滑动切换（BoardPager）+ 风琴效果 + 紧凑底部页码圆点 */}
      {subView === 'board' && (
        <BoardPager
          count={TASK_STATUS_ORDER.length}
          index={boardIndex}
          onIndexChange={handleBoardIndexChange}
          pageLabels={statusPageLabels}
          renderPage={(i) => renderStatusColumn(TASK_STATUS_ORDER[i] || 'todo')}
        />
      )}

      {/* 项目看板：每个项目一页（末尾附「未分组」页），整屏横向滑动切换 */}
      {subView === 'projects' && (
        projects.length === 0 ? (
          <div className="m-scroll" style={{ flex: 1, overflowY: 'auto' }}>
            <div style={{ padding: '0 16px var(--m-nav-scroll-pb, calc(116px + env(safe-area-inset-bottom, 0px)))' }}>
              <div
                style={{
                  padding: projectComposerOpen ? '24px 16px 48px' : '48px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 10,
                  textAlign: 'center',
                }}
              >
                <span style={{ fontSize: 'calc(13.5px * var(--fs))', color: 'var(--text-3)' }}>
                  暂无项目看板，先建一个项目来归置待办
                </span>
                <button
                  type="button"
                  className="ap-btn ap-btn-primary"
                  onClick={() => {
                    setProjectName('');
                    setProjectColor('blue');
                    setProjectComposerOpen(true);
                  }}
                >
                  <Plus size={14} strokeWidth={2.4} />
                  新建项目
                </button>
              </div>
            </div>
          </div>
        ) : (
          <BoardPager
            count={projectPageCount}
            index={projectBoardIndex}
            onIndexChange={handleProjectBoardIndexChange}
            pageLabels={projectPageLabels}
            renderPage={(i) => {
              const p = projects[i];
              return p ? renderProjectColumn(p) : renderUngroupedColumn();
            }}
          />
        )
      )}

      {/* FAB：PC 样式固定右下 */}
      {subView !== 'projects' && (
        <button
          type="button"
          onClick={() =>
            onNewTask({
              due: subView === 'list' ? defaultDueForFilter(listFilter) : today,
              projectId: projectFilter,
              status: subView === 'board' ? boardStatus : 'todo',
            })
          }
          aria-label="新建待办"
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
          <Plus size={21} strokeWidth={2.2} />
        </button>
      )}

      {/* 顺延逾期二次确认（对齐 PC ConfirmDialog） */}
      <ConfirmDialog
        open={confirmRollOpen}
        title="顺延全部逾期"
        message={`将 ${counts.overdue} 条逾期任务统一顺延到明天？顺延次数会 +1。`}
        confirmText="顺延到明天"
        onConfirm={handleRollAllOverdue}
        onCancel={() => setConfirmRollOpen(false)}
      />

      {/* 任务行快捷改期：今天做不完推到明天，一步完成，不进编辑抽屉 */}
      <QuickRescheduleSheet
        open={!!rescheduleTask}
        taskTitle={rescheduleTask ? getTaskDisplayTitle(rescheduleTask, 'zh') : ''}
        currentDue={rescheduleTask?.due ?? ''}
        onClose={() => setRescheduleTask(null)}
        onPick={(ymd) => {
          const target = rescheduleTask;
          setRescheduleTask(null);
          if (!target) return;
          assignTaskDueDate(target.id, ymd);
          showToast(ymd ? `已改期到 ${ymd.slice(5)}` : '已清除排期日期');
        }}
      />
    </div>
  );
}
