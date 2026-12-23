import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Check,
  FolderPlus,
  ImageIcon,
  Paperclip,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { Project, Task, TaskStatus } from '@/domain/types';
import { getProjectColorMeta } from '@/domain/projectColor';
import { dayDiff, todayStr } from '@/domain/date';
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
import { TodayGaugeCompact } from '@/components/TodayGaugeCompact';
import { NEXT_STATUS, STATUS_LABEL } from '@/components/StatusRoute';
import { TASK_STATUS_ORDER } from '@/domain/types';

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

/**
 * 待办页（对齐 PC MobileTasksTab）：
 * 头部罗盘读数 + 三段玻璃分段控件 + 搜索 + 列表筛选药丸/看板状态/项目视图 + 任务行 + FAB。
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
  const setTaskStatus = useWorkbench((s) => s.setTaskStatus);
  const softDeleteProject = useWorkbench((s) => s.softDeleteProject);
  const createProject = useWorkbench((s) => s.createProject);
  const updateProject = useWorkbench((s) => s.updateProject);
  const showToast = useWorkbench((s) => s.showToast);

  const today = todayStr();
  const [sonarIds, setSonarIds] = useState<Record<string, boolean>>({});
  const [projectComposerOpen, setProjectComposerOpen] = useState(false);
  const [projectName, setProjectName] = useState('');
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [editingProjectName, setEditingProjectName] = useState('');

  const todayTasks = useMemo(
    () => tasks.filter((t) => t.due === today && !isTaskDone(t)),
    [tasks, today],
  );
  const doneToday = useMemo(
    () => tasks.filter((t) => t.due === today && isTaskDone(t)),
    [tasks, today],
  );
  const overdueCount = useMemo(
    () => tasks.filter((t) => overdueDays(t, today) > 0).length,
    [tasks, today],
  );

  const q = taskQuery.trim().toLowerCase();
  const matchQuery = (t: Task) =>
    !q ||
    t.title.toLowerCase().includes(q) ||
    (t.note || '').toLowerCase().includes(q) ||
    getTaskDisplayTitle(t, 'zh').toLowerCase().includes(q);

  const listTasks = useMemo(() => {
    let list = tasks.filter(matchQuery);
    if (projectFilter) list = list.filter((t) => t.projectId === projectFilter);
    if (listFilter === 'today') list = list.filter((t) => t.due === today && !isTaskDone(t));
    else if (listFilter === 'overdue') list = list.filter((t) => overdueDays(t, today) > 0);
    else if (listFilter === 'open') list = list.filter((t) => !isTaskDone(t));
    return list.sort(
      (a, b) => a.prio - b.prio || (b.updatedAt || 0) - (a.updatedAt || 0),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, projectFilter, listFilter, today, q]);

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

  /* ---------- 项目视图：新建/编辑/删除 ---------- */
  function submitProject() {
    const name = projectName.trim();
    if (!name) {
      showToast('请填写项目名称', 'err');
      return;
    }
    const p = createProject(name);
    if (p) {
      setProjectName('');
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
    updateProject(id, { name });
    setEditingProjectId(null);
    setEditingProjectName('');
    showToast('项目已重命名');
  }

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', position: 'relative' }}>
      {/* 头部 */}
      <div
        style={{
          padding: '10px 16px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <div style={{ marginBottom: -12, marginTop: -4 }}>
            <TodayGaugeCompact done={doneToday.length} total={todayTasks.length + doneToday.length} />
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'baseline',
              gap: 10,
              fontSize: 'calc(12px * var(--fs))',
              flexWrap: 'wrap',
              minWidth: 0,
            }}
          >
            <span style={{ color: 'var(--text-2)' }}>
              <span
                className="ap-din"
                style={{
                  fontSize: 'calc(15px * var(--fs))',
                  fontWeight: 700,
                  color: 'var(--text-1)',
                  marginRight: 2,
                }}
              >
                {todayTasks.length}
              </span>
              今日
            </span>
            {overdueCount > 0 && (
              <span style={{ color: 'var(--status-red)' }}>
                <span
                  className="ap-din"
                  style={{ fontSize: 'calc(15px * var(--fs))', fontWeight: 700, marginRight: 2 }}
                >
                  {overdueCount}
                </span>
                逾期
              </span>
            )}
            <span style={{ color: 'var(--text-3)' }}>
              <span
                className="ap-din"
                style={{
                  fontSize: 'calc(15px * var(--fs))',
                  fontWeight: 700,
                  color: 'var(--text-2)',
                  marginRight: 2,
                }}
              >
                {doneToday.length}
              </span>
              完成
            </span>
          </div>
        </div>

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

        {/* 列表筛选药丸 + 项目药丸 */}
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
              const badge = f.key === 'overdue' ? overdueCount : 0;
              let bg = 'var(--bg-subtle)';
              let fg = 'var(--text-2)';
              if (active) {
                bg = f.key === 'overdue' ? 'var(--status-red)' : 'var(--accent)';
                fg = '#fff';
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
                    padding: '5px 12px',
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
                  {badge > 0 && (
                    <span className="ap-din" style={{ fontSize: 'calc(11px * var(--fs))', fontWeight: 600, opacity: 0.9 }}>
                      {badge}
                    </span>
                  )}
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
              {projectComposerOpen ? (
                <div className="ap-card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <input
                    className="ap-input"
                    placeholder="项目名称"
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') submitProject();
                    }}
                    autoFocus
                  />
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
              ) : (
                <button
                  type="button"
                  className="ap-ease"
                  onClick={() => setProjectComposerOpen(true)}
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    borderRadius: 12,
                    fontSize: 'calc(13.5px * var(--fs))',
                    fontWeight: 600,
                    background: 'var(--accent-soft)',
                    color: 'var(--accent)',
                    border: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    cursor: 'pointer',
                  }}
                >
                  <FolderPlus size={16} strokeWidth={2} />
                  新建项目分类
                </button>
              )}

              {projects.length === 0 && (
                <div style={{ padding: '40px 0', textAlign: 'center', fontSize: 'calc(13.5px * var(--fs))', color: 'var(--text-3)' }}>
                  暂无项目，先建一个分类来归置待办
                </div>
              )}

              {projects.map((p) => {
                const m = getProjectColorMeta(p);
                const pt = tasks.filter((t) => t.projectId === p.id);
                const open = pt.filter((t) => !isTaskDone(t)).length;
                const editing = editingProjectId === p.id;
                return (
                  <div
                    key={p.id}
                    className="ap-card"
                    style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span
                        style={{
                          width: 12,
                          height: 12,
                          borderRadius: '50%',
                          background: m.dot,
                          flexShrink: 0,
                        }}
                      />
                      {editing ? (
                        <>
                          <input
                            className="ap-input"
                            style={{ flex: 1, padding: '4px 8px', fontSize: 'calc(13.5px * var(--fs))'}}
                            value={editingProjectName}
                            onChange={(e) => setEditingProjectName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') submitRenameProject(p.id);
                              if (e.key === 'Escape') setEditingProjectId(null);
                            }}
                            autoFocus
                          />
                          <button
                            type="button"
                            className="ap-tap"
                            onClick={() => submitRenameProject(p.id)}
                            aria-label="保存项目名称"
                            style={{
                              padding: 6,
                              borderRadius: 8,
                              background: 'var(--accent-soft)',
                              color: 'var(--accent)',
                              display: 'grid',
                              placeItems: 'center',
                            }}
                          >
                            <Check size={14} strokeWidth={2.2} />
                          </button>
                          <button
                            type="button"
                            className="ap-tap"
                            onClick={() => setEditingProjectId(null)}
                            aria-label="取消重命名"
                            style={{
                              padding: 6,
                              borderRadius: 8,
                              background: 'var(--bg-subtle)',
                              color: 'var(--text-2)',
                              display: 'grid',
                              placeItems: 'center',
                            }}
                          >
                            <X size={14} strokeWidth={2} />
                          </button>
                        </>
                      ) : (
                        <>
                          <span
                            style={{
                              fontSize: 'calc(15px * var(--fs))',
                              fontWeight: 600,
                              flex: 1,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              color: 'var(--text-1)',
                            }}
                          >
                            {p.name}
                          </span>
                          <span className="ap-din" style={{ fontSize: 'calc(12px * var(--fs))', color: 'var(--text-3)' }}>
                            {open}/{pt.length}
                          </span>
                          <button
                            type="button"
                            className="ap-tap"
                            onClick={() => onNewTask({ projectId: p.id })}
                            aria-label={`在 ${p.name} 下新建待办`}
                            style={{
                              padding: 6,
                              borderRadius: 8,
                              background: m.soft,
                              color: m.dot,
                              display: 'grid',
                              placeItems: 'center',
                            }}
                          >
                            <Plus size={14} strokeWidth={2.2} />
                          </button>
                          <button
                            type="button"
                            className="ap-tap"
                            onClick={() => {
                              setEditingProjectId(p.id);
                              setEditingProjectName(p.name);
                            }}
                            aria-label={`编辑项目 ${p.name}`}
                            style={{
                              padding: 6,
                              borderRadius: 8,
                              background: 'var(--bg-subtle)',
                              color: 'var(--text-2)',
                              display: 'grid',
                              placeItems: 'center',
                            }}
                          >
                            <Pencil size={14} strokeWidth={2} />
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
                              padding: 6,
                              borderRadius: 8,
                              background: 'var(--status-red-soft)',
                              color: 'var(--status-red)',
                              display: 'grid',
                              placeItems: 'center',
                            }}
                          >
                            <Trash2 size={14} strokeWidth={2} />
                          </button>
                        </>
                      )}
                    </div>

                    {pt.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 4 }}>
                        {pt.slice(0, 6).map((t) => {
                          const done = isTaskDone(t);
                          return (
                            <div
                              key={t.id}
                              onClick={() => onEditTask(t)}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 8,
                                padding: '4px 8px',
                                borderRadius: 8,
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
                                aria-label={done ? '恢复为待办' : '标记完成'}
                                style={{
                                  width: 32,
                                  height: 32,
                                  marginLeft: -6,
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
                                    background: done ? m.dot : 'transparent',
                                    border: `1.5px solid ${m.dot}`,
                                    color: '#fff',
                                  }}
                                >
                                  {done && <Check size={10} strokeWidth={3} />}
                                </span>
                              </button>
                              <span
                                style={{
                                  fontSize: 'calc(13px * var(--fs))',
                                  flex: 1,
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                  color: 'var(--text-1)',
                                  textDecoration: done ? 'line-through' : undefined,
                                  opacity: done ? 0.55 : 1,
                                }}
                              >
                                {getTaskDisplayTitle(t, 'zh')}
                              </span>
                            </div>
                          );
                        })}
                        {pt.length > 6 && (
                          <div style={{ fontSize: 'calc(11.5px * var(--fs))', color: 'var(--text-3)', paddingLeft: 6 }}>
                            还有 {pt.length - 6} 条，去列表筛选查看
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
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
              due: subView === 'list' && listFilter === 'today' ? today : '',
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
    </div>
  );
}
