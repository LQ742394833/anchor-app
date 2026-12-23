import { useEffect, useMemo, useState } from 'react';
import { Calendar, Clock, Trash2 } from 'lucide-react';
import type { Attachment, Priority, Task, TaskStatus } from '@/domain/types';
import { getProjectColorMeta } from '@/domain/projectColor';
import { getTaskEditorContent } from '@/domain/taskContent';
import { shiftDate, todayStr } from '@/domain/date';
import { StatusRoute } from '@/components/StatusRoute';
import { BottomSheet, SheetHeader } from '@/components/sheet';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { AttachmentPicker } from '@/components/AttachmentPicker';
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
 * 待办编辑抽屉：顶部取消 / 标题 / 保存，正文单框 Markdown（首行自动做摘要），
 * 航线状态条、优先级、所属项目、排期日期与时间、删除按钮。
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
  const createTask = useWorkbench((s) => s.createTask);
  const updateTask = useWorkbench((s) => s.updateTask);
  const softDeleteTask = useWorkbench((s) => s.softDeleteTask);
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

  function handleDelete() {
    if (!task) return;
    softDeleteTask(task.id);
    setConfirmDelete(false);
    showToast('待办已删除并加入同步队列');
    onClose();
  }

  return (
    <>
      <BottomSheet open={open} onClose={onClose} maxHeight="92%" label={task ? '编辑待办' : '新建待办'}>
        <SheetHeader
          title={task ? '编辑待办' : '新建待办'}
          onCancel={onClose}
          right={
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
          }
        />

        <div
          className="m-scroll"
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '16px 16px 24px',
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          {/* 统一正文：首行自动作为摘要标题，支持 Markdown 与 - [ ] 子清单 */}
          <textarea
            rows={4}
            value={draft.content}
            onChange={(e) => patch({ content: e.target.value })}
            placeholder="写下待办内容（首行自动作为摘要，支持 Markdown 与 - [ ] 子清单）…"
            aria-label="待办内容"
            style={{
              width: '100%',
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
            </div>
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

          {/* 排期：起始日期与时间段 */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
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
              <Clock size={14} strokeWidth={2} />
              跨天起始与时间段（可选）
            </span>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
              <input
                type="date"
                className="ap-input ap-din"
                value={draft.startDate}
                onChange={(e) => patch({ startDate: e.target.value })}
                aria-label="起始日期"
                style={{ fontSize: 'calc(12.5px * var(--fs))'}}
              />
              <input
                type="time"
                className="ap-input ap-din"
                value={draft.startTime}
                onChange={(e) => patch({ startTime: e.target.value })}
                aria-label="开始时间"
                style={{ fontSize: 'calc(12.5px * var(--fs))'}}
              />
              <input
                type="time"
                className="ap-input ap-din"
                value={draft.endTime}
                onChange={(e) => patch({ endTime: e.target.value })}
                aria-label="结束时间"
                style={{ fontSize: 'calc(12.5px * var(--fs))'}}
              />
            </div>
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
      </BottomSheet>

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
