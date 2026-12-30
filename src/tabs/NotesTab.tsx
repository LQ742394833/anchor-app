import { useMemo, useState } from 'react';
import { BookPlus, CheckSquare, Plus, Search, X } from 'lucide-react';
import type { Note } from '@/domain/types';
import { dayDiff, formatClock, todayStr } from '@/domain/date';
import { markdownToHtml } from '@/domain/markdown';
import { useActiveNotes, useWorkbench } from '@/store/workbench';
import { stripDocExtension } from '@/domain/docs';

/** 笔记分组日期标题：今天 / 昨天 / 具体日期 */
function groupDayLabel(ymd: string, today: string): string {
  const diff = dayDiff(ymd, today);
  if (diff === 0) return `今天 · ${ymd.slice(5)}`;
  if (diff === 1) return `昨天 · ${ymd.slice(5)}`;
  return ymd.replace(/-/g, '/');
}

/** 把时间戳转为本地 YYYY-MM-DD */
function tsToYmd(ts: number): string {
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/**
 * 随手记页（对齐 MobileNotesTab）：
 * 搜索 + 标签药丸 + 按日分组时间流 + 卡片（Markdown 渲染）+ FAB 新建。
 * Phase 1 不写入知识库文档（知识库阅读/编辑属于 Phase 2），因此只保留「转为待办」。
 */
export function NotesTab(props: {
  onEditNote: (note: Note) => void;
  onNewNote: () => void;
}) {
  const { onEditNote, onNewNote } = props;
  const notes = useActiveNotes();
  const createTask = useWorkbench((s) => s.createTask);
  const createDocEntry = useWorkbench((s) => s.createDocEntry);
  const showToast = useWorkbench((s) => s.showToast);

  const [query, setQuery] = useState('');
  const [activeTag, setActiveTag] = useState('');

  const today = todayStr();
  const allTags = useMemo(
    () => Array.from(new Set(notes.flatMap((n) => n.tags || []))).sort(),
    [notes],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return notes
      .filter((n) => {
        if (q) {
          const hitText =
            n.text.toLowerCase().includes(q) ||
            n.tags.some((t) => t.toLowerCase().includes(q));
          if (!hitText) return false;
        }
        if (activeTag && !n.tags.includes(activeTag)) return false;
        return true;
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [notes, query, activeTag]);

  /** 按本地日期分组（列表已按时间倒序，分组顺序天然倒序） */
  const groups = useMemo(() => {
    const list: Array<{ key: string; items: Note[] }> = [];
    for (const n of filtered) {
      const key = tsToYmd(n.createdAt);
      let g = list.find((x) => x.key === key);
      if (!g) {
        g = { key, items: [] };
        list.push(g);
      }
      g.items.push(n);
    }
    return list;
  }, [filtered]);

  /** 转为今日待办：正文原样作为任务内容，去重截断到首行 140 字以内由 buildTaskFields 处理 */
  function convertToTask(note: Note) {
    const created = createTask({
      content: note.text,
      prio: 2,
      status: 'todo',
      projectId: '',
      due: today,
      startDate: '',
      startTime: '',
      endTime: '',
    });
    if (created) {
      showToast('已转为今日待办并加入同步队列');
    } else {
      showToast('该随手记内容为空，无法转为待办', 'err');
    }
  }

  /** 转为知识库文档进行中标记：按笔记 id 记录，避免重复点击造成同名写入 */
  const [convertingId, setConvertingId] = useState<string | null>(null);

  /**
   * 转为知识库 Markdown 文档（写入 docs/notes/ 目录，标题取正文首行，正文原样作为文档内容）。
   * 需要已配置 Gitee 同步；未配置或写入失败时明确报错，不静默降级。
   */
  async function convertToDoc(note: Note) {
    if (convertingId) return;
    const body = note.text.trim();
    if (!body) {
      showToast('该随手记内容为空，无法转为知识库文档', 'err');
      return;
    }
    // 标题取首行纯文本（去掉 Markdown 标记），兜底用日期
    const firstLine = body.split(/\r?\n/)[0].replace(/^[#>*\-\s]+/, '').trim();
    const rawTitle = (firstLine || `随手记 ${today}`).slice(0, 40);
    const fileName = stripDocExtension(rawTitle) || `随手记 ${today}`;
    setConvertingId(note.id);
    try {
      // 目标目录 notes/ 若尚未存在（仓库还没有该目录），由 createDocEntry 校验；不存在时先建目录再写文档
      const hasNotesDir = useWorkbench.getState().docsTree.some((e) => e.isDir && e.relPath === 'notes');
      if (!hasNotesDir) {
        const dirRes = await createDocEntry('', 'notes', 'dir');
        if (!dirRes.ok) {
          showToast(`转为文档失败：${dirRes.error}`, 'err');
          return;
        }
      }
      const res = await createDocEntry('notes', fileName, 'doc', body);
      if (!res.ok) {
        showToast(`转为文档失败：${res.error}`, 'err');
        return;
      }
      showToast(`已转为知识库文档：notes/${res.relPath.split('/').pop() ?? fileName}`);
    } finally {
      setConvertingId(null);
    }
  }

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', position: 'relative' }}>
      {/* 头部：搜索 + 标签药丸 */}
      <div
        style={{
          padding: '10px 16px 8px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          flexShrink: 0,
        }}
      >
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
            style={{
              paddingLeft: 36,
              paddingRight: 32,
              paddingTop: 8,
              paddingBottom: 8,
              width: '100%',
            }}
            placeholder="搜索灵感与标签…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="搜索随手记"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="清空搜索"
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

        {allTags.length > 0 && (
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
              onClick={() => setActiveTag('')}
              style={{
                border: 0,
                padding: '4px 10px',
                borderRadius: 999,
                fontSize: 'calc(12px * var(--fs))',
                fontWeight: 500,
                whiteSpace: 'nowrap',
                flexShrink: 0,
                cursor: 'pointer',
                background: activeTag === '' ? 'var(--accent)' : 'var(--bg-subtle)',
                color: activeTag === '' ? 'var(--accent-ink)' : 'var(--text-2)',
              }}
            >
              全部
            </button>
            {allTags.map((tag) => {
              const active = activeTag === tag;
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setActiveTag(active ? '' : tag)}
                  style={{
                    border: 0,
                    padding: '4px 10px',
                    borderRadius: 999,
                    fontSize: 'calc(12px * var(--fs))',
                    fontWeight: 500,
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                    cursor: 'pointer',
                    background: active ? 'var(--accent)' : 'var(--bg-subtle)',
                    color: active ? 'var(--accent-ink)' : 'var(--text-2)',
                  }}
                >
                  #{tag}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 内容区：按日分组时间流 */}
      <div className="m-scroll" style={{ flex: 1, overflowY: 'auto' }}>
        <div
          style={{
            padding: '0 16px var(--m-nav-scroll-pb, calc(116px + env(safe-area-inset-bottom, 0px)))',
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          {groups.length === 0 ? (
            <div
              style={{
                padding: '64px 0',
                textAlign: 'center',
                fontSize: 'calc(13.5px * var(--fs))',
                color: 'var(--text-3)',
              }}
            >
              {notes.length === 0
                ? '暂无灵感记录，点右下角 + 记一条'
                : '当前筛选下没有匹配的随手记'}
            </div>
          ) : (
            groups.map((g) => (
              <section key={g.key} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingTop: 2 }}>
                  <span
                    className="ap-din"
                    style={{
                      fontSize: 'calc(12px * var(--fs))',
                      fontWeight: 600,
                      color: 'var(--text-3)',
                      flexShrink: 0,
                    }}
                  >
                    {groupDayLabel(g.key, today)}
                  </span>
                  <span style={{ flex: 1, height: 1, background: 'var(--hairline-soft)' }} />
                  <span
                    className="ap-din"
                    style={{ fontSize: 'calc(11px * var(--fs))', color: 'var(--text-4)', flexShrink: 0 }}
                  >
                    {g.items.length}
                  </span>
                </div>

                {g.items.map((n) => (
                  <div
                    key={n.id}
                    className="ap-card"
                    onClick={() => onEditNote(n)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') onEditNote(n);
                    }}
                    style={{
                      padding: 14,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  >
                    <div
                      className="m-md-prose"
                      style={{ fontSize: 'calc(14.5px * var(--fs))'}}
                      dangerouslySetInnerHTML={{
                        __html: markdownToHtml(n.text, { lang: 'zh' }),
                      }}
                    />
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        paddingTop: 6,
                        borderTop: '0.5px solid var(--hairline-soft)',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          flexWrap: 'wrap',
                          minWidth: 0,
                        }}
                      >
                        <span
                          className="ap-din"
                          style={{ fontSize: 'calc(11.5px * var(--fs))', color: 'var(--text-3)' }}
                        >
                          {formatClock(n.createdAt, 'zh', today)}
                        </span>
                        {n.tags.map((tag) => (
                          <span
                            key={tag}
                            style={{
                              padding: '1px 6px',
                              borderRadius: 6,
                              fontSize: 'calc(11px * var(--fs))',
                              fontWeight: 500,
                              background: 'var(--accent-soft)',
                              color: 'var(--accent)',
                            }}
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void convertToDoc(n);
                          }}
                          disabled={convertingId === n.id}
                          aria-label={`转为知识库文档：${n.id}`}
                          style={{
                            border: 0,
                            background: 'transparent',
                            padding: '4px 0',
                            fontSize: 'calc(11.5px * var(--fs))',
                            fontWeight: 500,
                            color: 'var(--accent)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            flexShrink: 0,
                            cursor: convertingId === n.id ? 'default' : 'pointer',
                            opacity: convertingId === n.id ? 0.5 : 1,
                          }}
                        >
                          <BookPlus size={14} strokeWidth={2} />
                          转文档
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            convertToTask(n);
                          }}
                          style={{
                            border: 0,
                            background: 'transparent',
                            padding: '4px 0',
                            fontSize: 'calc(11.5px * var(--fs))',
                            fontWeight: 500,
                            color: 'var(--accent)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            flexShrink: 0,
                            cursor: 'pointer',
                          }}
                        >
                          <CheckSquare size={14} strokeWidth={2} />
                          转为待办
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </section>
            ))
          )}
        </div>
      </div>

      {/* FAB */}
      <button
        type="button"
        onClick={onNewNote}
        aria-label="新建随手记"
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
        }}
      >
        <Plus size={21} strokeWidth={2.2} />
      </button>
    </div>
  );
}
