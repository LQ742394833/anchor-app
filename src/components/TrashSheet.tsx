import { useMemo, useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import type { Note, Task } from '@/domain/types';
import { formatClock, todayStr } from '@/domain/date';
import { getTaskDisplayTitle } from '@/domain/taskContent';
import { markdownToPlainText } from '@/domain/markdown';
import { useWorkbench } from '@/store/workbench';
import { FullScreenPage, SheetHeader } from '@/components/sheet';
import { ConfirmDialog } from '@/components/ConfirmDialog';

/**
 * 回收站抽屉：列出已被软删除（写入了 deletedAt）的待办与随手记，支持逐条恢复 / 彻底删除 / 清空。
 *
 * 清空入口位于顶栏右上角（纯图标，仅回收站非空时显示，点击后经 ConfirmDialog 二次确认），与 Flutter 端一致。
 * 说明：知识库文档不在回收站内——文档删除会直接 DELETE Gitee 远端文件，不做本地保留。
 * 软删除数据会随工作区分片同步，覆盖范围与「已删除但未物理移除」的现状一致。
 *
 * 协作对象：`useWorkbench` 的 restoreTask / restoreNote / purgeDeletedTask / purgeDeletedNote /
 * purgeAllDeleted；由 SettingsSheet 的「回收站」入口打开。
 */
export function TrashSheet(props: { open: boolean; onClose: () => void }) {
  const { open, onClose } = props;
  const workspace = useWorkbench((s) => s.workspace);
  const prefs = useWorkbench((s) => s.prefs);
  const restoreTask = useWorkbench((s) => s.restoreTask);
  const restoreNote = useWorkbench((s) => s.restoreNote);
  const purgeDeletedTask = useWorkbench((s) => s.purgeDeletedTask);
  const purgeDeletedNote = useWorkbench((s) => s.purgeDeletedNote);
  const purgeAllDeleted = useWorkbench((s) => s.purgeAllDeleted);
  const showToast = useWorkbench((s) => s.showToast);

  const today = todayStr();
  /** 待确认彻底删除的单条目标（避免误点） */
  const [purgeTarget, setPurgeTarget] = useState<{ kind: 'task' | 'note'; id: string; name: string } | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  /** 已删除的待办，按删除时间倒序（最近删除的排在最前） */
  const deletedTasks = useMemo<Task[]>(
    () =>
      workspace.tasks
        .filter((t) => !!t.deletedAt)
        .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0)),
    [workspace.tasks],
  );

  /** 已删除的随手记，按删除时间倒序 */
  const deletedNotes = useMemo<Note[]>(
    () =>
      workspace.notes
        .filter((n) => !!n.deletedAt)
        .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0)),
    [workspace.notes],
  );

  const totalCount = deletedTasks.length + deletedNotes.length;

  const handleRestoreTask = (id: string) => {
    if (restoreTask(id)) showToast('待办已恢复');
    else showToast('恢复失败：该待办已不存在', 'err');
  };

  const handleRestoreNote = (id: string) => {
    if (restoreNote(id)) showToast('随手记已恢复');
    else showToast('恢复失败：该随手记已不存在', 'err');
  };

  const handleConfirmPurge = () => {
    if (!purgeTarget) return;
    const ok =
      purgeTarget.kind === 'task'
        ? purgeDeletedTask(purgeTarget.id)
        : purgeDeletedNote(purgeTarget.id);
    setPurgeTarget(null);
    showToast(ok ? '已彻底删除' : '删除失败：记录已不存在', ok ? 'ok' : 'err');
  };

  const handleConfirmClearAll = () => {
    const removed = purgeAllDeleted();
    setConfirmClearAll(false);
    showToast(removed > 0 ? `已清空回收站（${removed} 条）` : '回收站已经是空的');
  };

  /** 渲染一组已删除条目（待办与随手记共用同一行样式） */
  const renderRow = (opts: {
    key: string;
    kind: 'task' | 'note';
    id: string;
    title: string;
    deletedAt: number;
    onRestore: () => void;
  }) => (
    <div
      key={opts.key}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '10px 0',
        borderTop: '0.5px solid var(--hairline-soft)',
      }}
    >
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span
          style={{
            fontSize: 'calc(13px * var(--fs))',
            fontWeight: 600,
            color: 'var(--text-1)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {opts.title}
        </span>
        <span style={{ fontSize: 'calc(11px * var(--fs))', color: 'var(--text-3)' }}>
          删除于 {formatClock(opts.deletedAt, prefs.lang, today)}
        </span>
      </div>
      <button
        type="button"
        className="ap-tap"
        onClick={opts.onRestore}
        aria-label={`恢复 ${opts.title}`}
        style={{
          flexShrink: 0,
          border: 0,
          padding: '6px 10px',
          borderRadius: 8,
          background: 'var(--accent-soft)',
          color: 'var(--accent)',
          fontSize: 'calc(12px * var(--fs))',
          fontWeight: 600,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          cursor: 'pointer',
        }}
      >
        <RotateCcw size={13} strokeWidth={2} />
        恢复
      </button>
      <button
        type="button"
        className="ap-tap"
        onClick={() => setPurgeTarget({ kind: opts.kind, id: opts.id, name: opts.title })}
        aria-label={`彻底删除 ${opts.title}`}
        style={{
          flexShrink: 0,
          border: 0,
          padding: 6,
          borderRadius: 8,
          background: 'var(--status-red-soft)',
          color: 'var(--status-red)',
          display: 'grid',
          placeItems: 'center',
          cursor: 'pointer',
        }}
      >
        <Trash2 size={14} strokeWidth={2} />
      </button>
    </div>
  );

  return (
    <>
      <FullScreenPage open={open} onClose={onClose} label="回收站">
        {/* 右上角纯图标清空入口：仅回收站非空时显示，点击后走二次确认，避免误触 */}
        <SheetHeader
          title="回收站"
          onCancel={onClose}
          cancelText="关闭"
          right={
            totalCount > 0 ? (
              <button
                type="button"
                className="m-iconbtn"
                onClick={() => setConfirmClearAll(true)}
                aria-label="清空回收站"
                title={`清空回收站（${totalCount} 条）`}
                style={{
                  background: 'var(--status-red-soft)',
                  color: 'var(--status-red)',
                }}
              >
                <Trash2 size={16} strokeWidth={2} />
              </button>
            ) : undefined
          }
        />
        <div
          className="m-scroll"
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '12px 16px calc(24px + env(safe-area-inset-bottom, 0px))',
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          {totalCount === 0 ? (
            <div
              style={{
                padding: '36px 0',
                textAlign: 'center',
                fontSize: 'calc(13px * var(--fs))',
                color: 'var(--text-3)',
                lineHeight: 1.7,
              }}
            >
              回收站是空的
              <br />
              被删除的待办与随手记会先进入这里，可恢复或彻底删除
            </div>
          ) : (
            <>
              {deletedTasks.length > 0 && (
                <div>
                  <div
                    style={{
                      fontSize: 'calc(11.5px * var(--fs))',
                      fontWeight: 600,
                      color: 'var(--text-3)',
                      marginBottom: 2,
                    }}
                  >
                    待办（{deletedTasks.length}）
                  </div>
                  {deletedTasks.map((t) =>
                    renderRow({
                      key: t.id,
                      kind: 'task',
                      id: t.id,
                      title: getTaskDisplayTitle(t, prefs.lang) || '（无标题待办）',
                      deletedAt: t.deletedAt ?? t.updatedAt ?? 0,
                      onRestore: () => handleRestoreTask(t.id),
                    }),
                  )}
                </div>
              )}

              {deletedNotes.length > 0 && (
                <div>
                  <div
                    style={{
                      fontSize: 'calc(11.5px * var(--fs))',
                      fontWeight: 600,
                      color: 'var(--text-3)',
                      marginBottom: 2,
                    }}
                  >
                    随手记（{deletedNotes.length}）
                  </div>
                  {deletedNotes.map((n) =>
                    renderRow({
                      key: n.id,
                      kind: 'note',
                      id: n.id,
                      title: markdownToPlainText(n.text).split('\n')[0] || '（空随手记）',
                      deletedAt: n.deletedAt ?? n.updatedAt ?? 0,
                      onRestore: () => handleRestoreNote(n.id),
                    }),
                  )}
                </div>
              )}

              <div
                style={{
                  fontSize: 'calc(11px * var(--fs))',
                  color: 'var(--text-3)',
                  textAlign: 'center',
                  lineHeight: 1.6,
                }}
              >
                彻底删除后不可恢复；知识库文档删除不进入回收站
              </div>
            </>
          )}
        </div>
      </FullScreenPage>

      {/* 单条彻底删除二次确认 */}
      <ConfirmDialog
        open={!!purgeTarget}
        title="彻底删除这条记录？"
        message={
          purgeTarget
            ? `将彻底删除「${purgeTarget.name}」，删除后无法恢复，且会同步到远端工作区。`
            : ''
        }
        confirmText="彻底删除"
        danger
        onConfirm={handleConfirmPurge}
        onCancel={() => setPurgeTarget(null)}
      />

      {/* 清空回收站二次确认 */}
      <ConfirmDialog
        open={confirmClearAll}
        title="清空回收站？"
        message={`将彻底删除回收站内的 ${totalCount} 条记录（待办 ${deletedTasks.length} 条、随手记 ${deletedNotes.length} 条），删除后无法恢复。`}
        confirmText="确认清空"
        danger
        onConfirm={handleConfirmClearAll}
        onCancel={() => setConfirmClearAll(false)}
      />
    </>
  );
}
