import { useEffect, useMemo, useState } from 'react';
import { BookOpen, CheckCircle2, FolderKanban, Lightbulb, Search, X } from 'lucide-react';
import { searchDocs, searchWorkspace, type DocSearchCandidate, type DocSearchHit } from '@/domain/search';
import { getAllCachedDocs } from '@/storage/db';
import { BottomSheet } from '@/components/sheet';
import { useWorkbench } from '@/store/workbench';

/** 本地实体命中（任务/项目/随手记） */
type LocalHit = {
  kind: 'task' | 'project' | 'note';
  entityId: string;
  title: string;
  subtitle: string;
  matchedAttachment?: string;
};

/** 搜索结果条目：本地实体或知识库文档 */
type ResultItem = LocalHit | {
  kind: 'doc';
  relPath: string;
  title: string;
  subtitle: string;
};

/** 最近搜索记录的 localStorage 键与上限 */
const RECENT_SEARCH_KEY = 'anchor_search_recent_v1';
const RECENT_SEARCH_MAX = 8;

/** 读取最近搜索记录；内容损坏或结构不对时回落空数组（不抛出） */
function readRecentSearches(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_SEARCH_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, RECENT_SEARCH_MAX);
  } catch {
    return [];
  }
}

/** 写入最近搜索记录（去重、置顶、截断）并落盘 */
function saveRecentSearches(list: string[]): void {
  try {
    window.localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(list.slice(0, RECENT_SEARCH_MAX)));
  } catch {
    // 隐私模式写入失败时忽略：记录只在本次会话内有效
  }
}

/**
 * 全局搜索抽屉：
 * - 复用 PC `domain/search.ts` 的 `searchWorkspace` 检索任务 / 项目 / 随手记（排除桌面便签）；
 * - 知识库文档：匹配文档名、路径与已缓存正文（离线可搜），点击切到知识库并打开阅读；
 * - 点击任务打开待办编辑抽屉，点击随手记打开随手记抽屉，点击项目切到待办页项目视图。
 */
export function SearchSheet(props: {
  open: boolean;
  onClose: () => void;
  onPickTask: (id: string) => void;
  onPickProject: (id: string) => void;
  onPickNote: (id: string) => void;
  onPickDoc: (relPath: string) => void;
}) {
  const { open, onClose, onPickTask, onPickProject, onPickNote, onPickDoc } = props;
  const workspace = useWorkbench((s) => s.workspace);
  const prefs = useWorkbench((s) => s.prefs);
  const docsTree = useWorkbench((s) => s.docsTree);
  const [query, setQuery] = useState('');
  /** 已缓存知识库正文（打开搜索时异步加载一次，供正文检索） */
  const [cachedContents, setCachedContents] = useState<Map<string, string>>(new Map());
  const [docHits, setDocHits] = useState<DocSearchHit[]>([]);
  /** 最近搜索记录（localStorage 持久化，最多 8 条，点选即回填） */
  const [recentSearches, setRecentSearches] = useState<string[]>(() => readRecentSearches());
  /** 本次搜索中命中「正文」的文档数（用于提示正文检索范围仅限已缓存文档） */
  const docBodyHitCount = useMemo(
    () => docHits.filter((d) => d.matchedIn === 'content').length,
    [docHits],
  );

  // 每次打开重置关键词并刷新已缓存正文索引
  useEffect(() => {
    if (!open) return;
    setQuery('');
    let cancelled = false;
    void getAllCachedDocs()
      .then((list) => {
        if (cancelled) return;
        setCachedContents(new Map(list.map((d) => [d.relPath, d.content])));
      })
      .catch(() => {
        // 本地缓存读取失败时退化为仅按标题 / 路径检索
        if (!cancelled) setCachedContents(new Map());
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const hits = useMemo<LocalHit[]>(() => {
    const q = query.trim();
    if (!q) return [];
    const raw = searchWorkspace(workspace, q, 30, prefs.lang, {
      excludeKinds: ['sticky'],
    });
    return raw
      .filter((h) => h.kind === 'task' || h.kind === 'project' || h.kind === 'note')
      .map((h) => ({
        kind: h.kind as 'task' | 'project' | 'note',
        entityId: h.entityId,
        title: h.title,
        subtitle: h.subtitle,
        matchedAttachment: h.matchedAttachment,
      }));
  }, [workspace, query, prefs.lang]);

  // 知识库文档命中（与本地实体分开渲染：文档区置顶展示）
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setDocHits([]);
      return;
    }
    const candidates: DocSearchCandidate[] = docsTree.map((e) => ({
      relPath: e.relPath,
      name: e.name,
      isDir: e.isDir,
      content: cachedContents.get(e.relPath),
    }));
    setDocHits(searchDocs(candidates, q, 12));
  }, [query, docsTree, cachedContents]);

  function pick(item: ResultItem) {
    // 选中结果即视为一次有效搜索：写入最近搜索（空白不回填）
    const q = query.trim();
    if (q) {
      const next = [q, ...recentSearches.filter((x) => x !== q)].slice(0, RECENT_SEARCH_MAX);
      setRecentSearches(next);
      saveRecentSearches(next);
    }
    if (item.kind === 'doc') onPickDoc(item.relPath);
    else if (item.kind === 'task') onPickTask(item.entityId);
    else if (item.kind === 'project') onPickProject(item.entityId);
    else onPickNote(item.entityId);
  }

  /** 清空最近搜索记录 */
  function clearRecentSearches() {
    setRecentSearches([]);
    saveRecentSearches([]);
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
            placeholder="搜索待办、项目、灵感、知识库…"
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
          recentSearches.length > 0 ? (
            /* 空态展示最近搜索：一键回填，避免每次从头敲 */
            <div style={{ padding: '4px 2px' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '0 0 8px',
                }}
              >
                <span
                  style={{
                    fontSize: 'calc(11px * var(--fs))',
                    fontWeight: 600,
                    color: 'var(--text-3)',
                  }}
                >
                  最近搜索
                </span>
                <button
                  type="button"
                  onClick={clearRecentSearches}
                  className="ap-tap"
                  style={{
                    border: 0,
                    background: 'transparent',
                    padding: '2px 4px',
                    fontSize: 'calc(11.5px * var(--fs))',
                    fontWeight: 500,
                    color: 'var(--text-3)',
                    cursor: 'pointer',
                  }}
                >
                  清除
                </button>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {recentSearches.map((kw) => (
                  <button
                    key={kw}
                    type="button"
                    onClick={() => setQuery(kw)}
                    className="ap-tap"
                    style={{
                      border: '0.5px solid var(--line)',
                      borderRadius: 999,
                      padding: '6px 12px',
                      background: 'var(--surface)',
                      color: 'var(--text-2)',
                      fontSize: 'calc(12.5px * var(--fs))',
                      cursor: 'pointer',
                      maxWidth: '100%',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {kw}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div style={{ padding: '56px 0', textAlign: 'center', fontSize: 'calc(13.5px * var(--fs))', color: 'var(--text-3)' }}>
              输入关键词检索待办、项目、随手记与知识库文档
            </div>
          )
        ) : docHits.length === 0 && hits.length === 0 ? (
          <div style={{ padding: '56px 0', textAlign: 'center', fontSize: 'calc(13.5px * var(--fs))', color: 'var(--text-3)' }}>
            未找到匹配内容
          </div>
        ) : (
          <>
            {docHits.length > 0 && (
              <div
                style={{
                  fontSize: 'calc(11px * var(--fs))',
                  fontWeight: 600,
                  color: 'var(--text-3)',
                  padding: '2px 2px 0',
                }}
              >
                知识库文档
              </div>
            )}
            {docHits.map((d) => (
              <button
                key={`doc:${d.relPath}`}
                type="button"
                onClick={() => pick({ kind: 'doc', relPath: d.relPath, title: d.title, subtitle: d.subtitle })}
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
                  <BookOpen size={16} strokeWidth={2} />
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
                    {d.title}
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
                    文档 · {d.subtitle}
                  </div>
                </div>
              </button>
            ))}
            {/* 正文检索范围说明：知识库正文只有打开过的文档会缓存在本机，未打开过的只按标题/路径匹配。
                仅在「有文档结果」且「没有正文命中」时提示，避免用户误判为「没有这篇文档」。 */}
            {docHits.length > 0 && docBodyHitCount === 0 && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 5,
                  padding: '0 2px',
                  fontSize: 'calc(11px * var(--fs))',
                  lineHeight: 1.5,
                  color: 'var(--text-3)',
                }}
              >
                <span style={{ flexShrink: 0, marginTop: 1 }}>ℹ</span>
                <span>
                  当前仅检索已打开过的文档正文；未打开过的文档只按标题与路径匹配，打开一次后会纳入正文检索。
                </span>
              </div>
            )}
            {docHits.length > 0 && hits.length > 0 && (
              <div
                style={{
                  fontSize: 'calc(11px * var(--fs))',
                  fontWeight: 600,
                  color: 'var(--text-3)',
                  padding: '4px 2px 0',
                }}
              >
                工作区
              </div>
            )}
            {hits.map((h) => (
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
                  ) : h.kind === 'project' ? (
                    <FolderKanban size={16} strokeWidth={2} />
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
            ))}
          </>
        )}
      </div>
    </BottomSheet>
  );
}
