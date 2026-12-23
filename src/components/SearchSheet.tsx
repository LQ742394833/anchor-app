import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Lightbulb, Search, X } from 'lucide-react';
import { searchWorkspace } from '@/domain/search';
import { BottomSheet } from '@/components/sheet';
import { useWorkbench } from '@/store/workbench';

/** 搜索命中的本地条目（仅任务 / 项目 / 随手记） */
interface ResultItem {
  kind: 'task' | 'project' | 'note';
  entityId: string;
  title: string;
  subtitle: string;
  matchedAttachment?: string;
}

/**
 * 全局搜索抽屉：
 * - 直接复用 PC `domain/search.ts` 的 `searchWorkspace`，排除桌面便签（sticky）；
 * - 点击任务打开待办编辑抽屉，点击随手记打开随手记抽屉，点击项目切到待办页项目视图；
 * - 知识库文档 Phase 1 不进入正文搜索，仅在知识库占位页提示。
 */
export function SearchSheet(props: {
  open: boolean;
  onClose: () => void;
  onPickTask: (id: string) => void;
  onPickProject: (id: string) => void;
  onPickNote: (id: string) => void;
}) {
  const { open, onClose, onPickTask, onPickProject, onPickNote } = props;
  const workspace = useWorkbench((s) => s.workspace);
  const prefs = useWorkbench((s) => s.prefs);
  const [query, setQuery] = useState('');

  // 每次打开重置关键词
  useEffect(() => {
    if (open) setQuery('');
  }, [open]);

  const hits = useMemo<ResultItem[]>(() => {
    const q = query.trim();
    if (!q) return [];
    const raw = searchWorkspace(workspace, q, 30, prefs.lang, {
      excludeKinds: ['sticky'],
    });
    return raw
      .filter((h) => h.kind === 'task' || h.kind === 'project' || h.kind === 'note')
      .map((h) => ({
        kind: h.kind as ResultItem['kind'],
        entityId: h.entityId,
        title: h.title,
        subtitle: h.subtitle,
        matchedAttachment: h.matchedAttachment,
      }));
  }, [workspace, query, prefs.lang]);

  function pick(item: ResultItem) {
    if (item.kind === 'task') onPickTask(item.entityId);
    else if (item.kind === 'project') onPickProject(item.entityId);
    else onPickNote(item.entityId);
  }

  return (
    <BottomSheet open={open} onClose={onClose} compact label="全局搜索">
      {/* 搜索输入行 */}
      <div
        style={{
          padding: '12px 14px',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          flexShrink: 0,
          borderBottom: '1px solid var(--hairline-soft)',
        }}
      >
        <div
          className="ap-lg ap-lg-field"
          style={{
            position: 'relative',
            flex: 1,
            borderRadius: 12,
            overflow: 'hidden',
          }}
        >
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
              background: 'transparent',
              padding: '10px 32px 10px 36px',
              fontSize: 'calc(14.5px * var(--fs))',
              border: 0,
              width: '100%',
            }}
            placeholder="搜索待办、项目、灵感…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="搜索关键词"
            autoFocus
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="清空关键词"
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
        <button
          type="button"
          onClick={onClose}
          style={{
            border: 0,
            background: 'transparent',
            padding: '8px 10px',
            fontSize: 'calc(14px * var(--fs))',
            fontWeight: 500,
            color: 'var(--accent)',
            flexShrink: 0,
            cursor: 'pointer',
          }}
        >
          关闭
        </button>
      </div>

      {/* 结果列表 */}
      <div
        className="m-scroll"
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '12px 14px 16px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        {!query.trim() ? (
          <div style={{ padding: '56px 0', textAlign: 'center', fontSize: 'calc(13.5px * var(--fs))', color: 'var(--text-3)' }}>
            输入关键词检索待办、项目与随手记
          </div>
        ) : hits.length === 0 ? (
          <div style={{ padding: '56px 0', textAlign: 'center', fontSize: 'calc(13.5px * var(--fs))', color: 'var(--text-3)' }}>
            未找到匹配内容
          </div>
        ) : (
          hits.map((h) => (
            <button
              key={`${h.kind}:${h.entityId}`}
              type="button"
              onClick={() => pick(h)}
              style={{
                width: '100%',
                textAlign: 'left',
                borderRadius: 12,
                padding: '10px 14px',
                minHeight: 44,
                display: 'flex',
                alignItems: 'flex-start',
                gap: 10,
                background: 'var(--surface)',
                border: '0.5px solid var(--line)',
                cursor: 'pointer',
              }}
            >
              <span style={{ color: 'var(--accent)', marginTop: 2, display: 'flex' }}>
                {h.kind === 'task' ? (
                  <CheckCircle2 size={16} strokeWidth={2} />
                ) : (
                  <Lightbulb size={16} strokeWidth={2} />
                )}
              </span>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div
                  style={{
                    fontSize: 'calc(14px * var(--fs))',
                    fontWeight: 500,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    color: 'var(--text-1)',
                  }}
                >
                  {h.title}
                </div>
                <div
                  style={{
                    fontSize: 'calc(11.5px * var(--fs))',
                    marginTop: 2,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    color: 'var(--text-3)',
                  }}
                >
                  {h.kind === 'project' && '项目 · '}
                  {h.kind === 'task' && '待办 · '}
                  {h.kind === 'note' && '随手记 · '}
                  {h.subtitle}
                  {h.matchedAttachment ? ` · 附件 ${h.matchedAttachment}` : ''}
                </div>
              </div>
            </button>
          ))
        )}
      </div>
    </BottomSheet>
  );
}
