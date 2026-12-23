import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { Attachment, Note } from '@/domain/types';
import { markdownToHtml } from '@/domain/markdown';
import { BottomSheet, SheetHeader } from '@/components/sheet';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { AttachmentPicker } from '@/components/AttachmentPicker';
import { parseTagsInput, useWorkbench } from '@/store/workbench';
import type { NoteDraft } from '@/app-types';

/**
 * 标签数量上限：与 PC 端 `normalizeWorkspace` 的 `tags.slice(0, 6)` 口径一致。
 * 正文与单个标签长度在 PC 端数据结构中无上限，这里不自行发明限制。
 */
const MAX_TAGS = 6;

/**
 * 随手记编辑抽屉：正文 Markdown 输入 + 实时预览切换 + 标签输入 + 删除。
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

  const [draft, setDraft] = useState<NoteDraft>({ text: '', tags: '', attachments: [] });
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, note?.id]);

  const parsedTags = parseTagsInput(draft.tags);
  const tagOverflow = parsedTags.length > MAX_TAGS;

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
      <BottomSheet open={open} onClose={onClose} maxHeight="90%" label={note ? '编辑随手记' : '记一条灵感'}>
        <SheetHeader
          title={note ? '编辑灵感' : '记一条灵感'}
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
            padding: 16,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          {preview ? (
            <div
              className="m-md-prose"
              style={{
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
                resize: 'vertical',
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
      </BottomSheet>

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
