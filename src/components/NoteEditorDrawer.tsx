import { useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import type { Attachment, Note } from '@/domain/types';
import { markdownToHtml } from '@/domain/markdown';
import { resolveDrawerMode } from '@/domain/drawerMode';
import { FullScreenPage, SheetHeader } from '@/components/sheet';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { AttachmentGallery, AttachmentPicker } from '@/components/AttachmentPicker';
import { parseTagsInput, useWorkbench } from '@/store/workbench';
import { tapHaptic } from '@/lib/haptics';
import type { NoteDraft } from '@/app-types';

/**
 * 标签数量上限：与 PC 端 `normalizeWorkspace` 的 `tags.slice(0, 6)` 口径一致。
 * 正文与单个标签长度在 PC 端数据结构中无上限，这里不自行发明限制。
 */
const MAX_TAGS = 6;
/** 已有常用标签不足时补齐的默认快捷标签 */
const FALLBACK_QUICK_TAGS = ['灵感', '工作', '复盘'] as const;

/**
 * 随手记详情全屏页（预览态 + 编辑态一体，v1.9.6 起由底部抽屉改为全屏页面）：
 * - 已存在随手记（`note != null`）默认进入**只读预览态**：正文直接 `markdownToHtml` 渲染，
 *   标签以只读 chip 展示，图片附件只读缩略图，顶栏右上角提供「编辑」入口；
 * - 新建随手记默认进入编辑态（正文 textarea + 实时预览切换）；
 * - 编辑态保留原有「Markdown 预览 / 继续编辑」切换、标签输入与附件选择。
 */
export function NoteEditorDrawer(props: {
  open: boolean;
  note: Note | null;
  onClose: () => void;
}) {
  const { open, note, onClose } = props;
  const createNote = useWorkbench((s) => s.createNote);
  const updateNote = useWorkbench((s) => s.updateNote);
  const softDeleteNote = useWorkbench((s) => s.softDeleteNote);
  const showToast = useWorkbench((s) => s.showToast);
  const allNotes = useWorkbench((s) => s.workspace.notes);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [draft, setDraft] = useState<NoteDraft>({ text: '', tags: '', attachments: [] });
  /** 是否处于编辑态：已有随手记默认只读预览，新建默认编辑 */
  const [editing, setEditing] = useState(false);
  const [preview, setPreview] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (note) {
      setDraft({ text: note.text, tags: note.tags.join(' '), attachments: note.attachments ?? [] });
    } else {
      setDraft({ text: '', tags: '', attachments: [] });
    }
    setPreview(false);
    setConfirmDelete(false);
    setEditing(resolveDrawerMode(note != null) === 'edit');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, note?.id]);

  const parsedTags = parseTagsInput(draft.tags);
  const tagOverflow = parsedTags.length > MAX_TAGS;
  const canSave = draft.text.trim().length > 0 && !tagOverflow;

  /** 汇总已有随手记常用标签（按频次降序），不足时补齐 #灵感 / #工作 / #复盘 */
  const quickTags = useMemo(() => {
    const freq = new Map<string, number>();
    for (const item of allNotes) {
      if (item.deletedAt) continue;
      for (const rawTag of item.tags ?? []) {
        const clean = rawTag.trim();
        if (!clean) continue;
        freq.set(clean, (freq.get(clean) ?? 0) + 1);
      }
    }
    const sorted = Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hans-CN'))
      .map(([tag]) => tag);
    const result: string[] = [];
    for (const tag of sorted) {
      if (!result.includes(tag)) result.push(tag);
      if (result.length >= 8) break;
    }
    for (const fallback of FALLBACK_QUICK_TAGS) {
      if (result.length >= 8) break;
      if (!result.includes(fallback)) result.push(fallback);
    }
    return result;
  }, [allNotes]);

  /** 轻点快捷 #标签：在光标处插入 `#标签 ` 到正文，并同步补入标签栏（未达上限时） */
  function handleInsertQuickTag(tag: string) {
    tapHaptic();
    const token = `#${tag}`;
    const ta = textareaRef.current;
    let nextCursor = -1;

    setDraft((prev) => {
      const current = prev.text;
      const start = ta && !preview ? (ta.selectionStart ?? current.length) : current.length;
      const end = ta && !preview ? (ta.selectionEnd ?? start) : current.length;
      const before = current.slice(0, start);
      const after = current.slice(end);
      const needLeadSpace = before.length > 0 && !/[\s\n]$/.test(before);
      const needTailSpace = after.length === 0 || !/^[\s\n]/.test(after);
      const insertStr = `${needLeadSpace ? ' ' : ''}${token}${needTailSpace ? ' ' : ''}`;
      const nextText = `${before}${insertStr}${after}`;
      nextCursor = before.length + insertStr.length;

      const curTags = parseTagsInput(prev.tags);
      const nextTags =
        !curTags.includes(tag) && curTags.length < MAX_TAGS
          ? [...curTags, tag].join(' ')
          : prev.tags;

      return { ...prev, text: nextText, tags: nextTags };
    });

    if (preview) {
      setPreview(false);
    }
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      if (nextCursor >= 0) {
        el.setSelectionRange(nextCursor, nextCursor);
      }
    });
  }

  function handleSave() {
    const text = draft.text.trim();
    if (!text) {
      showToast('请填写灵感内容', 'err');
      return;
    }
    if (tagOverflow) {
      showToast(`标签最多 ${MAX_TAGS} 个`, 'err');
      return;
    }
    const clean: NoteDraft = {
      text,
      tags: parsedTags.join(' '),
      attachments: draft.attachments ?? [],
    };
    if (note) {
      updateNote(note.id, clean);
      showToast('灵感已更新并加入同步队列');
    } else {
      const created = createNote(clean);
      if (!created) {
        showToast('请填写灵感内容', 'err');
        return;
      }
      showToast('灵感已保存并加入同步队列');
    }
    onClose();
  }

  function handleDelete() {
    if (!note) return;
    softDeleteNote(note.id);
    setConfirmDelete(false);
    showToast('灵感已删除并加入同步队列');
    onClose();
  }

  return (
    <>
      <FullScreenPage
        open={open}
        onClose={onClose}
        label={!note ? '记一条灵感' : editing ? '编辑随手记' : '随手记详情'}
      >
        <SheetHeader
          title={!note ? '记一条灵感' : editing ? '编辑灵感' : '随手记详情'}
          onCancel={onClose}
          right={
            !editing ? (
              /* 编辑入口：v1.9.8 起纯图标（36×36 立体方形，与关闭按钮同规格） */
              <button
                type="button"
                onClick={() => setEditing(true)}
                aria-label="编辑随手记"
                title="编辑随手记"
                className="m-iconbtn"
              >
                <Pencil size={16} strokeWidth={2.2} />
              </button>
            ) : (
              <button
                type="button"
                disabled={!canSave}
                onClick={handleSave}
                className="ap-btn-primary ap-ease"
                style={{
                  border: 0,
                  padding: '6px 14px',
                  borderRadius: 10,
                  fontSize: 'calc(13.5px * var(--fs))',
                  fontWeight: 600,
                  cursor: canSave ? 'pointer' : 'not-allowed',
                  opacity: canSave ? 1 : 0.42,
                }}
              >
                保存
              </button>
            )
          }
        />

        {!editing ? (
          <NotePreview note={note} />
        ) : (
        <div
          className="m-scroll"
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '16px 16px calc(24px + env(safe-area-inset-bottom, 0px))',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          {/* 快捷 #标签点选条（自动汇总常用标签 + 默认补齐 #灵感/#工作/#复盘，轻点直插正文） */}
          <div
            className="m-scroll"
            role="group"
            aria-label="快捷标签"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              overflowX: 'auto',
              paddingBottom: 2,
              flexShrink: 0,
            }}
          >
            {quickTags.map((tag) => {
              const active = parsedTags.includes(tag) || draft.text.includes(`#${tag}`);
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => handleInsertQuickTag(tag)}
                  className="ap-tap"
                  style={{
                    flexShrink: 0,
                    padding: '4px 10px',
                    borderRadius: 999,
                    border: active
                      ? '1px solid color-mix(in srgb, var(--accent) 40%, transparent)'
                      : '1px solid var(--hairline-soft)',
                    background: active ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                    color: active ? 'var(--accent)' : 'var(--text-2)',
                    fontSize: 'calc(12px * var(--fs))',
                    fontWeight: active ? 600 : 500,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  #{tag}
                </button>
              );
            })}
          </div>

          {preview ? (
            <div
              className="m-md-prose"
              style={{
                // 纵向 flex 滚动容器内禁压缩，避免预览卡片被压短后正文溢出
                flexShrink: 0,
                minHeight: 140,
                padding: '12px 14px',
                borderRadius: 12,
                background: 'var(--bg-subtle)',
                border: '1px solid var(--hairline-soft)',
              }}
              dangerouslySetInnerHTML={{ __html: markdownToHtml(draft.text, { lang: 'zh' }) }}
            />
          ) : (
            <textarea
              ref={textareaRef}
              rows={5}
              value={draft.text}
              onChange={(e) => setDraft((prev) => ({ ...prev, text: e.target.value }))}
              placeholder="记录此刻的想法…（支持 Markdown）"
              aria-label="随手记正文"
              style={{
                width: '100%',
                fontSize: 'calc(15px * var(--fs))',
                lineHeight: 1.7,
                padding: '12px 14px',
                borderRadius: 12,
                resize: 'none',
                background: 'var(--bg-subtle)',
                color: 'var(--text-1)',
                border: '1px solid var(--hairline-soft)',
                outline: 'none',
                fontFamily: 'var(--font-sans)',
              }}
            />
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ fontSize: 'calc(12px * var(--fs))', color: 'var(--text-3)' }}>
              正文 {draft.text.length} 字
            </span>
            <button
              type="button"
              onClick={() => setPreview((v) => !v)}
              style={{
                border: 0,
                padding: '4px 10px',
                borderRadius: 8,
                fontSize: 'calc(12px * var(--fs))',
                fontWeight: 500,
                cursor: 'pointer',
                background: preview ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                color: preview ? 'var(--accent)' : 'var(--text-2)',
              }}
            >
              {preview ? '继续编辑' : 'Markdown 预览'}
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <input
              className="ap-input"
              value={draft.tags}
              onChange={(e) => setDraft((prev) => ({ ...prev, tags: e.target.value }))}
              placeholder="标签，以空格或逗号分隔（最多 6 个）"
              aria-label="标签"
            />
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, minHeight: 18 }}>
              {parsedTags.map((t) => (
                <span
                  key={t}
                  style={{
                    padding: '1px 6px',
                    borderRadius: 6,
                    fontSize: 'calc(11px * var(--fs))',
                    fontWeight: 500,
                    background: 'var(--accent-soft)',
                    color: 'var(--accent)',
                  }}
                >
                  #{t}
                </span>
              ))}
              {tagOverflow && (
                <span style={{ fontSize: 'calc(11.5px * var(--fs))', color: 'var(--status-red)' }}>
                  标签最多 {MAX_TAGS} 个，当前 {parsedTags.length} 个
                </span>
              )}
            </div>
          </div>

          {/* 图片附件（Phase 2：压缩后上传到仓库 attachments/） */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span style={{ fontSize: 'calc(12px * var(--fs))', fontWeight: 500, color: 'var(--text-3)' }}>
              图片附件
            </span>
            <AttachmentPicker
              attachments={(draft.attachments ?? []) as Attachment[]}
              onChange={(next) => setDraft((prev) => ({ ...prev, attachments: next }))}
            />
          </div>

          {note && (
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
                marginTop: 4,
              }}
            >
              <Trash2 size={14} strokeWidth={2} />
              删除这条灵感
            </button>
          )}
        </div>
        )}
      </FullScreenPage>

      <ConfirmDialog
        open={confirmDelete}
        title="删除这条随手记？"
        message="删除采用软删除：本地立即隐藏并随下次同步通知 PC 端，3 天后彻底清理。"
        confirmText="删除"
        danger
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(false)}
      />
    </>
  );
}

/**
 * 随手记只读预览态（默认视图）：
 * - 正文用统一的 `markdownToHtml` 渲染成 `m-md-prose`（与知识库阅读一致）；
 * - 标签只读 chip：`#标签`；
 * - 图片附件只读缩略图（AttachmentGallery），不提供编辑动作；
 * - 空正文时给出占位提示，不出现 textarea 与软键盘。
 */
function NotePreview(props: { note: Note | null }) {
  const { note } = props;
  if (!note) return null;
  const text = (note.text || '').trim();
  const tags = note.tags ?? [];
  const attachmentCount = (note.attachments ?? []).length;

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
      <div
        className="m-md-prose"
        style={{
          padding: '14px 16px',
          borderRadius: 14,
          background: 'var(--bg-subtle)',
          border: '1px solid var(--hairline-soft)',
          flexShrink: 0,
          minHeight: 96,
        }}
      >
        {text ? (
          <div dangerouslySetInnerHTML={{ __html: markdownToHtml(text, { lang: 'zh' }) }} />
        ) : (
          <span style={{ color: 'var(--text-3)', fontSize: 'calc(14px * var(--fs))' }}>
            这条随手记还没有正文，点右上角「编辑」补充。
          </span>
        )}
      </div>

      {tags.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {tags.map((t) => (
            <span
              key={t}
              style={{
                padding: '2px 8px',
                borderRadius: 6,
                fontSize: 'calc(11.5px * var(--fs))',
                fontWeight: 500,
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
              }}
            >
              #{t}
            </span>
          ))}
        </div>
      )}

      {attachmentCount > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ fontSize: 'calc(12px * var(--fs))', fontWeight: 500, color: 'var(--text-3)' }}>
            图片附件（{attachmentCount}）
          </span>
          <AttachmentGallery attachments={(note.attachments ?? []) as Attachment[]} />
        </div>
      )}
    </div>
  );
}
