import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Calendar, Check, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Attachment, Priority, Project, ProjectColor, Task, TaskStatus } from '@/domain/types';
import {
  PROJECT_COLOR_PALETTE,
  getProjectColorMeta,
  pickNextProjectColor,
} from '@/domain/projectColor';
import { getTaskEditorContent } from '@/domain/taskContent';
import { resolveDrawerMode } from '@/domain/drawerMode';
import { markdownToHtml } from '@/domain/markdown';
import { shiftDate, todayStr } from '@/domain/date';
import { STATUS_LABEL, StatusRoute } from '@/components/StatusRoute';
import { FullScreenPage, SheetHeader } from '@/components/sheet';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { AttachmentGallery, AttachmentPicker } from '@/components/AttachmentPicker';
import { useActiveProjects, useWorkbench } from '@/store/workbench';
import type { TaskDraft } from '@/app-types';

/** 优先级元数据（值 / 标签 / 颜色 token） */
const PRIO_OPTIONS: ReadonlyArray<{ value: Priority; label: string; color: string }> = [
  { value: 1, label: 'P1', color: 'var(--status-red)' },
  { value: 2, label: 'P2', color: 'var(--status-orange)' },
  { value: 3, label: 'P3', color: 'var(--accent)' },
  { value: 4, label: 'P4', color: 'var(--status-gray)' },
];

/** 新建待办的默认值来源（FAB / 项目行 / 看板列 / 日程页） */
export interface TaskEditorDefaults {
  due?: string;
  projectId?: string;
  status?: TaskStatus;
}

/**
 * 待办详情全屏页（预览态 + 编辑态一体，v1.9.6 起由底部抽屉改为全屏页面）：
 * - 已存在待办（`task != null`）默认进入**只读预览态**：正文走 Markdown 渲染（`m-md-prose`），
 *   元数据以只读 chip 展示（状态 / 优先级 / 所属项目 / 截止日期），图片附件只读缩略图，
 *   顶栏右上角提供「编辑」入口；避免一点卡片就掉进源码 textarea 并弹键盘。
 * - 新建待办始终直接进入编辑态（`handleSave` 无草稿时提示）。
 * - 编辑态保持原有单框 Markdown 输入（首行自动做摘要）+ 状态航线 / 优先级 / 项目 / 排期 /
 *   图片附件 / 软删除按钮。
 */
export function TaskEditorDrawer(props: {
  open: boolean;
  /** 编辑的任务；为 null 时表示新建 */
  task: Task | null;
  defaults?: TaskEditorDefaults;
  onClose: () => void;
}) {
  const { open, task, defaults, onClose } = props;
  const projects = useActiveProjects();
  /** 是否处于编辑态：已有待办默认只读预览，新建待办默认编辑 */
  const [editing, setEditing] = useState(false);
  const createTask = useWorkbench((s) => s.createTask);
  const createProject = useWorkbench((s) => s.createProject);
  const updateTask = useWorkbench((s) => s.updateTask);
  const softDeleteTask = useWorkbench((s) => s.softDeleteTask);
  const restoreTask = useWorkbench((s) => s.restoreTask);
  const showToast = useWorkbench((s) => s.showToast);

  const today = todayStr();
  const tomorrow = useMemo(() => shiftDate(today, 1), [today]);

  const [draft, setDraft] = useState<TaskDraft>({
    content: '',
    prio: 2,
    status: 'todo',
    projectId: '',
    due: today,
    startDate: '',
    startTime: '',
    endTime: '',
    attachments: [],
  });
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** 所属项目内联新建：点「＋ 新建项目」后展开名称 + 颜色选择，创建完成自动选中 */
  const [creatingProject, setCreatingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectColor, setNewProjectColor] = useState<ProjectColor>('blue');

  // 每次打开抽屉时按目标任务或默认值重置草稿
  useEffect(() => {
    if (!open) return;
    if (task) {
      setDraft({
        content: getTaskEditorContent(task),
        prio: task.prio,
        status: task.status || (task.done ? 'done' : 'todo'),
        projectId: task.projectId || '',
        due: task.due || '',
        startDate: task.startDate || '',
        startTime: task.startTime || '',
        endTime: task.endTime || '',
        attachments: task.attachments ?? [],
      });
    } else {
      setDraft({
        content: '',
        prio: 2,
        status: defaults?.status ?? 'todo',
        projectId: defaults?.projectId ?? '',
        due: defaults?.due !== undefined ? defaults.due : today,
        startDate: '',
        startTime: '',
        endTime: '',
        attachments: [],
      });
    }
    setConfirmDelete(false);
    setCreatingProject(false);
    setNewProjectName('');
    setNewProjectColor(pickNextProjectColor(projects.length));
    // 已有待办先看只读预览，新建才直接进入编辑（口径见 domain/drawerMode.ts）
    setEditing(resolveDrawerMode(task != null) === 'edit');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task?.id]);

  function patch(p: Partial<TaskDraft>) {
    setDraft((prev) => ({ ...prev, ...p }));
  }

  function handleSave() {
    if (!draft.content.trim()) {
      showToast('请填写待办内容', 'err');
      return;
    }
    if (task) {
      updateTask(task.id, draft);
      showToast('待办已更新并加入同步队列');
    } else {
      const created = createTask(draft);
      if (!created) {
        showToast('请填写待办内容', 'err');
        return;
      }
      showToast('待办已创建并加入同步队列');
    }
    onClose();
  }

  /** 所属项目内联新建：创建后立刻选中到当前草稿（PC 端新建待办同样可直接建项目） */
  function handleCreateProject() {
    const name = newProjectName.trim();
    if (!name) {
      showToast('请填写项目名称', 'err');
      return;
    }
    const created = createProject(name, newProjectColor);
    if (!created) {
      showToast('创建项目失败', 'err');
      return;
    }
    patch({ projectId: created.id });
    setCreatingProject(false);
    setNewProjectName('');
    showToast('项目已创建并选中');
  }

  function handleDelete() {
    if (!task) return;
    const deletedId = task.id;
    softDeleteTask(deletedId);
    setConfirmDelete(false);
    // 删除后给 6 秒撤销窗口（与知识库移动一致）：撤销即恢复软删除，同时自动重新打开该待办
    showToast('待办已删除', 'ok', {
      label: '撤销',
      onClick: () => {
        if (restoreTask(deletedId)) {
          showToast('已撤销删除');
        } else {
          showToast('撤销失败：该待办已不存在', 'err');
        }
      },
    });
    onClose();
  }

  return (
    <>
      <FullScreenPage
        open={open}
        onClose={onClose}
        label={!task ? '新建待办' : editing ? '编辑待办' : '待办详情'}
      >
        <SheetHeader
          title={!task ? '新建待办' : editing ? '编辑待办' : '待办详情'}
          onCancel={onClose}
          right={
            editing ? (
              <button
                type="button"
                onClick={handleSave}
                className="ap-btn-primary ap-ease"
                style={{
                  border: 0,
                  padding: '6px 14px',
                  borderRadius: 10,
                  fontSize: 'calc(13.5px * var(--fs))',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                保存
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setEditing(true)}
                aria-label="编辑待办"
                title="编辑待办"
                className="ap-ease"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 4,
                  minHeight: 32,
                  padding: '6px 12px',
                  borderRadius: 10,
                  border: '1px solid var(--hairline-soft)',
                  background: 'var(--bg-subtle)',
                  color: 'var(--text-1)',
                  fontSize: 'calc(12.5px * var(--fs))',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                <Pencil size={14} strokeWidth={2.2} />
                编辑
              </button>
            )
          }
        />

        {!editing ? (
          <TaskPreview task={task} projects={projects} />
        ) : (
        <div
          className="m-scroll"
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '16px 16px calc(24px + env(safe-area-inset-bottom, 0px))',
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          {/* 统一正文：首行自动作为摘要标题，支持 Markdown 与 - [ ] 子清单；最小高度约 8 行、可纵向拖拽加高 */}
          <textarea
            rows={8}
            value={draft.content}
            onChange={(e) => patch({ content: e.target.value })}
            placeholder="写下待办内容（首行自动作为摘要，支持 Markdown 与 - [ ] 子清单）…"
            aria-label="待办内容"
            style={{
              width: '100%',
              // 纵向 flex 滚动容器内的显式 minHeight 会替代 min-height:auto 保护，必须禁止压缩
              flexShrink: 0,
              minHeight: 190,
              fontSize: 'calc(15.5px * var(--fs))',
              lineHeight: 1.6,
              padding: '12px 14px',
              borderRadius: 12,
              resize: 'vertical',
              background: 'var(--bg-subtle)',
              color: 'var(--text-1)',
              border: '1px solid var(--hairline-soft)',
              outline: 'none',
              fontFamily: 'var(--font-sans)',
            }}
          />

          {/* 航线状态条 */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 'calc(12px * var(--fs))', fontWeight: 500, color: 'var(--text-3)' }}>任务状态</div>
            <StatusRoute status={draft.status} onChange={(st) => patch({ status: st })} />
          </div>

          {/* 优先级 */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 'calc(12px * var(--fs))', fontWeight: 500, color: 'var(--text-3)' }}>优先级</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
              {PRIO_OPTIONS.map((p) => {
                const active = draft.prio === p.value;
                return (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => patch({ prio: p.value })}
                    className="ap-din"
                    style={{
                      minHeight: 40,
                      padding: '8px 0',
                      borderRadius: 10,
                      fontSize: 'calc(12.5px * var(--fs))',
                      fontWeight: 600,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 6,
                      cursor: 'pointer',
                      background: active ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                      color: active ? p.color : 'var(--text-2)',
                      border: active ? `1px solid ${p.color}` : '1px solid transparent',
                    }}
                  >
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: p.color,
                      }}
                    />
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 所属项目 */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 'calc(12px * var(--fs))', fontWeight: 500, color: 'var(--text-3)' }}>所属项目</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              <button
                type="button"
                onClick={() => patch({ projectId: '' })}
                style={{
                  border: 0,
                  padding: '6px 12px',
                  borderRadius: 999,
                  fontSize: 'calc(12.5px * var(--fs))',
                  fontWeight: 500,
                  cursor: 'pointer',
                  background: !draft.projectId ? 'var(--accent)' : 'var(--bg-subtle)',
                  color: !draft.projectId ? 'var(--accent-ink)' : 'var(--text-2)',
                }}
              >
                未分类
              </button>
              {projects.map((p) => {
                const m = getProjectColorMeta(p);
                const active = draft.projectId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => patch({ projectId: p.id })}
                    style={{
                      border: 0,
                      padding: '6px 12px',
                      borderRadius: 999,
                      fontSize: 'calc(12.5px * var(--fs))',
                      fontWeight: 500,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      cursor: 'pointer',
                      background: active ? m.dot : m.soft,
                      color: active ? '#FFFFFF' : m.dot,
                    }}
                  >
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: active ? '#FFFFFF' : m.dot,
                      }}
                    />
                    {p.name}
                  </button>
                );
              })}
              {/* 闭环入口：新建待办时可直接创建项目，创建后自动选中 */}
              <button
                type="button"
                onClick={() => {
                  setNewProjectColor(pickNextProjectColor(projects.length));
                  setNewProjectName('');
                  setCreatingProject((v) => !v);
                }}
                aria-expanded={creatingProject}
                style={{
                  border: '1px dashed var(--hairline)',
                  padding: '6px 12px',
                  borderRadius: 999,
                  fontSize: 'calc(12.5px * var(--fs))',
                  fontWeight: 600,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  cursor: 'pointer',
                  background: 'transparent',
                  color: 'var(--accent)',
                }}
              >
                <Plus size={13} strokeWidth={2.4} />
                新建项目
              </button>
            </div>

            {creatingProject && (
              <div
                className="ap-card"
                style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}
              >
                <input
                  className="ap-input"
                  placeholder="项目名称"
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCreateProject();
                    if (e.key === 'Escape') setCreatingProject(false);
                  }}
                  aria-label="新项目名称"
                  autoFocus
                />
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {PROJECT_COLOR_PALETTE.map((c) => {
                    const active = newProjectColor === c.key;
                    return (
                      <button
                        key={c.key}
                        type="button"
                        title={c.labelZh}
                        aria-label={c.labelZh}
                        aria-pressed={active}
                        onClick={() => setNewProjectColor(c.key)}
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
                    onClick={() => setCreatingProject(false)}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="ap-btn ap-btn-primary"
                    onClick={handleCreateProject}
                  >
                    创建并选中
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 排期：截止日期 */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span
                style={{
                  fontSize: 'calc(12px * var(--fs))',
                  fontWeight: 500,
                  color: 'var(--text-3)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <Calendar size={14} strokeWidth={2} />
                截止日期
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  onClick={() => patch({ due: today })}
                  style={{
                    border: 0,
                    padding: '2px 8px',
                    borderRadius: 8,
                    fontSize: 'calc(11.5px * var(--fs))',
                    fontWeight: 500,
                    cursor: 'pointer',
                    background: draft.due === today ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                    color: draft.due === today ? 'var(--accent)' : 'var(--text-2)',
                  }}
                >
                  今天
                </button>
                <button
                  type="button"
                  onClick={() => patch({ due: tomorrow })}
                  style={{
                    border: 0,
                    padding: '2px 8px',
                    borderRadius: 8,
                    fontSize: 'calc(11.5px * var(--fs))',
                    fontWeight: 500,
                    cursor: 'pointer',
                    background: draft.due === tomorrow ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                    color: draft.due === tomorrow ? 'var(--accent)' : 'var(--text-2)',
                  }}
                >
                  明天
                </button>
                <button
                  type="button"
                  onClick={() => patch({ due: '' })}
                  style={{
                    border: 0,
                    padding: '2px 8px',
                    borderRadius: 8,
                    fontSize: 'calc(11.5px * var(--fs))',
                    fontWeight: 500,
                    cursor: 'pointer',
                    background: 'var(--bg-subtle)',
                    color: 'var(--text-2)',
                  }}
                >
                  清除
                </button>
              </div>
            </div>
            <input
              type="date"
              className="ap-input ap-din"
              value={draft.due}
              onChange={(e) => patch({ due: e.target.value })}
              aria-label="截止日期"
            />
          </div>

          {/* 图片附件（Phase 2：压缩后上传到仓库 attachments/） */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span style={{ fontSize: 'calc(12px * var(--fs))', fontWeight: 500, color: 'var(--text-3)' }}>
              图片附件
            </span>
            <AttachmentPicker
              attachments={(draft.attachments ?? []) as Attachment[]}
              onChange={(next) => patch({ attachments: next })}
            />
          </div>

          {/* 仅编辑态提供软删除 */}
          {task && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 4 }}>
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  padding: '10px 0',
                  borderRadius: 10,
                  fontSize: 'calc(13px * var(--fs))',
                  fontWeight: 600,
                  cursor: 'pointer',
                  background: 'var(--status-red-soft)',
                  color: 'var(--status-red)',
                  border: 0,
                }}
              >
                <Trash2 size={14} strokeWidth={2} />
                删除待办
              </button>
              <div style={{ fontSize: 'calc(11.5px * var(--fs))', color: 'var(--text-3)', textAlign: 'center' }}>
                软删除写入 deletedAt，3 天后随同步彻底清理
              </div>
            </div>
          )}
        </div>
        )}
      </FullScreenPage>

      <ConfirmDialog
        open={confirmDelete}
        title="删除这条待办？"
        message="删除采用软删除：本地立即隐藏，并随下次同步通知 PC 端；同时清除 3 天后彻底移除。"
        confirmText="删除"
        danger
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(false)}
      />
    </>
  );
}

/** 只读元数据 chip 的统一样式 */
function metaChipStyle(background: string, color: string): CSSProperties {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    padding: '4px 10px',
    borderRadius: 999,
    fontSize: 'calc(11.5px * var(--fs))',
    fontWeight: 600,
    background,
    color,
    lineHeight: 1.4,
  };
}

/**
 * 待办只读预览态（默认视图）：
 * - 正文用统一的 `markdownToHtml` 渲染成 `m-md-prose`（与知识库阅读一致），首行即摘要；
 * - 元数据只读 chip：状态 / 优先级 / 所属项目 / 截止日期；
 * - 图片附件只读缩略图（AttachmentGallery），不提供编辑动作；
 * - 空正文时给出占位提示，不出现 textarea 与软键盘。
 */
function TaskPreview(props: { task: Task | null; projects: Project[] }) {
  const { task, projects } = props;
  if (!task) return null;

  const content = getTaskEditorContent(task);
  const html = markdownToHtml(content, { lang: 'zh' });
  const status: TaskStatus = task.status || (task.done ? 'done' : 'todo');
  const prioMeta = PRIO_OPTIONS.find((p) => p.value === task.prio) ?? PRIO_OPTIONS[1];
  const project = projects.find((p) => p.id === task.projectId);
  const projectMeta = project ? getProjectColorMeta(project) : null;
  const dueText = task.due
    ? task.startDate && task.startDate !== task.due
      ? `${task.startDate} ~ ${task.due}`
      : task.due
    : '未排期';
  const timeText = task.startTime || task.endTime ? `${task.startTime || '--:--'} - ${task.endTime || '--:--'}` : '';
  const attachmentCount = (task.attachments ?? []).length;

  return (
    <div
      className="m-scroll"
      style={{
        flex: 1,
        overflowY: 'auto',
        padding: '16px 16px 28px',
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
      }}
    >
      {/* 元数据只读 chip 区 */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        <span style={metaChipStyle('var(--accent-soft)', 'var(--accent)')}>{STATUS_LABEL[status]}</span>
        <span style={metaChipStyle('var(--bg-subtle)', prioMeta.color)}>
          <span
            style={{ width: 7, height: 7, borderRadius: '50%', background: prioMeta.color, flexShrink: 0 }}
          />
          {prioMeta.label}
        </span>
        {projectMeta ? (
          <span style={metaChipStyle(projectMeta.soft, projectMeta.dot)}>
            <span
              style={{ width: 7, height: 7, borderRadius: '50%', background: projectMeta.dot, flexShrink: 0 }}
            />
            {project?.name}
          </span>
        ) : (
          <span style={metaChipStyle('var(--bg-subtle)', 'var(--text-3)')}>未分类</span>
        )}
        <span
          style={metaChipStyle('var(--bg-subtle)', task.due ? 'var(--text-2)' : 'var(--text-3)')}
        >
          <Calendar size={12} strokeWidth={2} />
          {dueText}
          {timeText ? ` ${timeText}` : ''}
        </span>
      </div>

      {/* 正文：Markdown 正式渲染，首行自动成为摘要标题 */}
      <div
        className="m-md-prose"
        style={{
          padding: '14px 16px',
          borderRadius: 14,
          background: 'var(--bg-subtle)',
          border: '1px solid var(--hairline-soft)',
          // flexShrink:0：否则正文超长时卡片被 flex 压到 minHeight，内容溢出遮挡下方附件区
          flexShrink: 0,
          minHeight: 96,
        }}
      >
        {content.trim() ? (
          <div dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <span style={{ color: 'var(--text-3)', fontSize: 'calc(14px * var(--fs))' }}>
            这条待办还没有正文内容，点右上角「编辑」补充。
          </span>
        )}
      </div>

      {/* 图片附件只读缩略图 */}
      {attachmentCount > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ fontSize: 'calc(12px * var(--fs))', fontWeight: 500, color: 'var(--text-3)' }}>
            图片附件（{attachmentCount}）
          </span>
          <AttachmentGallery attachments={(task.attachments ?? []) as Attachment[]} />
        </div>
      )}
    </div>
  );
}
