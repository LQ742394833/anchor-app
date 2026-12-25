import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Bell,
  Calendar,
  Check,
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
import { NEXT_STATUS, STATUS_LABEL } from '@/components/StatusRoute';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { QuickRescheduleSheet } from '@/components/QuickRescheduleSheet';
import { TASK_STATUS_ORDER } from '@/domain/types';
import { useReminderPermission } from '@/services/reminders';
import { tapHaptic } from '@/lib/haptics';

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
    return { overdue, todayOpen, week, month, allOpen, done };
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

  const boardTasks = useMemo(
    () =>
      tasks
        .filter((t) => (t.status || 'todo') === boardStatus && matchQuery(t))
        .sort((a, b) => a.prio - b.prio || (b.updatedAt || 0) - (a.updatedAt || 0)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tasks, boardStatus, q],
  );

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
      <div
        key={task.id}
        style={{
          position: 'relative',
          borderRadius: 12,
          padding: '10px 12px',
          display: 'flex',
          alignItems: 'flex-start',
          gap: 8,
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

        {/* 三段分段控件：ap-lg-field 轨道 + ap-lg-lens 滑块 */}
        <div
          className="ap-lg ap-lg-field"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            padding: 3,
            borderRadius: 11,
          }}
        >
          {TASK_SUBVIEWS.map((s) => {
            const active = subView === s.key;
            return (
              <button
                key={s.key}
                type="button"
                onClick={() => onSubViewChange(s.key)}
                className={active ? 'ap-lg ap-lg-lens' : undefined}
                style={{
                  border: 0,
                  background: 'transparent',
                  padding: '6px 0',
                  borderRadius: 8,
                  fontSize: 'calc(13px * var(--fs))',
                  fontWeight: 600,
                  cursor: 'pointer',
                  color: active ? 'var(--text-1)' : 'var(--text-3)',
                  transition: 'color 160ms var(--ease)',
                }}
              >
                {s.label}
              </button>
            );
          })}
        </div>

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
                          : counts.allOpen;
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
            <span
              style={{
                width: 1,
                height: 16,
                background: 'var(--hairline)',
                margin: '0 2px',
                flexShrink: 0,
              }}
            />
            <button
              type="button"
              onClick={() => onProjectFilterChange('')}
              style={{
                border: 0,
                padding: '5px 10px',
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
                    padding: '5px 10px',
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

        {/* 看板视图：四状态筛选 */}
        {subView === 'board' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
            {TASK_STATUS_ORDER.map((st) => {
              const active = boardStatus === st;
              const count = tasks.filter((t) => (t.status || 'todo') === st).length;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => onBoardStatusChange(st)}
                  style={{
                    border: 0,
                    padding: '6px 4px',
                    borderRadius: 10,
                    fontSize: 'calc(12px * var(--fs))',
                    fontWeight: 600,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 4,
                    cursor: 'pointer',
                    background: active ? 'var(--accent)' : 'var(--bg-subtle)',
                    color: active ? 'var(--accent-ink)' : 'var(--text-2)',
                  }}
                >
                  <span>{STATUS_LABEL[st]}</span>
                  <span className="ap-din" style={{ fontSize: 'calc(11px * var(--fs))', opacity: 0.8 }}>
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 内容区 */}
      <div className="m-scroll" style={{ flex: 1, overflowY: 'auto' }}>
        <div
          style={{
            padding: '0 16px 112px',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          {subView === 'list' && (
            listTasks.length === 0 ? (
              <div style={{ padding: '64px 0', textAlign: 'center', fontSize: 'calc(13.5px * var(--fs))', color: 'var(--text-3)' }}>
                当前筛选下暂无待办，点右下角 + 新建一条吧
              </div>
            ) : (
              listTasks.map((t) => renderTaskRow(t, false))
            )
          )}

          {subView === 'board' && (
            boardTasks.length === 0 ? (
              <div style={{ padding: '64px 0', textAlign: 'center', fontSize: 'calc(13.5px * var(--fs))', color: 'var(--text-3)' }}>
                该状态下暂无任务
              </div>
            ) : (
              boardTasks.map((t) => renderTaskRow(t, true))
            )
          )}

          {subView === 'projects' && (
            <div style={{ paddingTop: 4, display: 'flex', flexDirection: 'column', gap: 12 }}>
              {/* 新建项目内联卡片（顶部「新建项目」按钮触发） */}
              {projectComposerOpen && (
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
              )}

              {projects.length === 0 ? (
                <div
                  style={{
                    padding: '48px 16px',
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
              ) : (
                <div
                  className="m-scroll"
                  style={{
                    display: 'flex',
                    gap: 10,
                    overflowX: 'auto',
                    alignItems: 'stretch',
                    paddingBottom: 4,
                  }}
                >
                  {projects.map((p) => {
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
                          flex: '0 0 264px',
                          width: 264,
                          padding: 0,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 0,
                          overflow: 'hidden',
                          alignSelf: 'flex-start',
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
                              <button
                                type="button"
                                className="ap-btn"
                                onClick={() => setEditingProjectId(null)}
                              >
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
                          <div style={{ padding: '12px 12px 10px', display: 'flex', alignItems: 'center', gap: 8 }}>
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
                            <div style={{ padding: '0 12px 10px' }}>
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

                            {/* 列内任务列表 */}
                            <div style={{ padding: '0 10px 8px', display: 'flex', flexDirection: 'column', gap: 6 }}>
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
                                sorted.map((t) => {
                                  const doneFlag = isTaskDone(t);
                                  const st = (t.status || (doneFlag ? 'done' : 'todo')) as TaskStatus;
                                  return (
                                    <div
                                      key={t.id}
                                      onClick={() => onEditTask(t)}
                                      style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 8,
                                        padding: '7px 8px',
                                        borderRadius: 9,
                                        background: 'var(--bg-subtle)',
                                        cursor: 'pointer',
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
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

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
            right: 20,
            width: 52,
            height: 52,
            borderRadius: '50%',
            border: 0,
            background: 'var(--accent)',
            color: 'var(--accent-ink)',
            display: 'grid',
            placeItems: 'center',
            boxShadow: 'var(--shadow-md)',
            zIndex: 30,
            cursor: 'pointer',
          }}
        >
          <Plus size={24} strokeWidth={2.2} />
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
