import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  FileText,
  Folder,
  FolderClosed,
  FolderOpen,
  Search,
  X,
} from 'lucide-react';
import { useWorkbench } from '@/store/workbench';
import { formatClock, todayStr } from '@/domain/date';
import {
  buildDocTree,
  countFolderDocsMap,
  isPdfDocPath,
  stripDocExtension,
  type DocTreeNode,
} from '@/domain/docs';
import { isMarkdownDocPath } from '@/domain/docSync';
import { DocReaderDrawer } from '@/components/DocReaderDrawer';

/**
 * 知识库页（Phase 2：目录树 + 按需阅读/编辑）：
 * 随同步把远端 `docs/**` 的目录索引写入本地（`docsTree`），按文件夹层级展示目录树，
 * 支持逐级展开/收起、一键全部展开/收起与按文件名/路径筛选；
 * 点击 Markdown 文档打开阅读/编辑抽屉（正文按需拉取并缓存，冲突由同步引擎生成副本）。
 */
export function KnowledgeTab() {
  const docsTree = useWorkbench((s) => s.docsTree);
  const syncState = useWorkbench((s) => s.syncState);
  const syncConfig = useWorkbench((s) => s.syncConfig);
  const showToast = useWorkbench((s) => s.showToast);
  const [query, setQuery] = useState('');
  /** 当前打开的文档 relPath（null 表示未打开阅读抽屉） */
  const [readingRelPath, setReadingRelPath] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    try {
      const raw = window.localStorage.getItem('anchor_kb_expanded_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed as Record<string, boolean>;
      }
    } catch {
      // 忽略损坏的展开状态缓存
    }
    return {};
  });

  // 展开状态本地持久化，切 Tab / 刷新后仍保持
  useEffect(() => {
    try {
      window.localStorage.setItem('anchor_kb_expanded_v1', JSON.stringify(expanded));
    } catch {
      // 隐私模式等写入失败时忽略
    }
  }, [expanded]);

  const configured = !!syncConfig.repo.trim() && !!syncConfig.token.trim();
  const today = todayStr();

  /** 远端目录索引里的真实文件 */
  const files = useMemo(() => docsTree.filter((d) => !d.isDir), [docsTree]);

  /** 目录树（文件夹在前、自然序）与每个文件夹的文档数 */
  const tree = useMemo(() => buildDocTree(docsTree, 'name'), [docsTree]);
  const folderCounts = useMemo(() => countFolderDocsMap(docsTree), [docsTree]);
  const dirPaths = useMemo(() => docsTree.filter((d) => d.isDir).map((d) => d.relPath), [docsTree]);

  const allExpanded = dirPaths.length > 0 && dirPaths.every((p) => expanded[p]);

  const toggleDir = useCallback((relPath: string) => {
    setExpanded((prev) => ({ ...prev, [relPath]: !prev[relPath] }));
  }, []);

  const toggleAll = useCallback(() => {
    if (allExpanded) {
      setExpanded({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const p of dirPaths) next[p] = true;
    setExpanded(next);
  }, [allExpanded, dirPaths]);

  /** 筛选结果（扁平列出命中文件，不保留目录层级） */
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return files.filter(
      (f) => f.name.toLowerCase().includes(q) || f.relPath.toLowerCase().includes(q),
    );
  }, [files, query]);

  /** 按当前展开状态把目录树摊平成可见行 */
  const visibleRows = useMemo(() => {
    const out: Array<{ node: DocTreeNode; depth: number }> = [];
    const walk = (nodes: DocTreeNode[], depth: number) => {
      for (const node of nodes) {
        out.push({ node, depth });
        if (node.entry.isDir && expanded[node.entry.relPath] && node.children.length > 0) {
          walk(node.children, depth + 1);
        }
      }
    };
    walk(tree, 0);
    return out;
  }, [tree, expanded]);

  const searching = query.trim().length > 0;
  // 只要本地已有目录索引就展示目录树（未配置同步时也允许浏览已同步的索引）
  const renderEmpty = files.length === 0;

  /** 打开文档：Markdown 进入阅读/编辑抽屉；PDF 留待 Phase 3 */
  const openDoc = useCallback(
    (relPath: string) => {
      if (isMarkdownDocPath(relPath)) {
        setReadingRelPath(relPath);
        return;
      }
      if (isPdfDocPath(relPath)) {
        showToast('PDF 预览将在 Phase 3 接入');
      }
    },
    [showToast],
  );

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      {/* 头部：搜索 + 同步目录状态 + 展开控制 */}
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
            style={{ paddingLeft: 36, paddingRight: 32, paddingTop: 8, paddingBottom: 8, width: '100%' }}
            placeholder="筛选知识库文档（文件名 / 路径）…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="筛选知识库目录"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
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
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 'calc(12px * var(--fs))',
            color: 'var(--text-3)',
            minHeight: 24,
          }}
        >
          <BookOpen size={14} strokeWidth={2} style={{ flexShrink: 0 }} />
          <span style={{ flex: 1, minWidth: 0 }}>
            {!configured
              ? '尚未配置同步：知识库目录需从 Gitee 仓库同步获取'
              : syncState.lastSyncAt
                ? `目录索引同步于 ${formatClock(syncState.lastSyncAt, 'zh', today)} · 共 ${files.length} 篇`
                : '尚未同步：完成一次同步后可在此浏览目录索引'}
          </span>
          {!searching && dirPaths.length > 0 && (
            <button
              type="button"
              onClick={toggleAll}
              aria-label={allExpanded ? '收起全部文件夹' : '展开全部文件夹'}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                border: 0,
                padding: '4px 8px',
                borderRadius: 8,
                background: 'var(--bg-subtle)',
                color: 'var(--text-2)',
                fontSize: 'calc(11.5px * var(--fs))',
                cursor: 'pointer',
                flexShrink: 0,
              }}
            >
              {allExpanded ? (
                <ChevronsDownUp size={13} strokeWidth={2} />
              ) : (
                <ChevronsUpDown size={13} strokeWidth={2} />
              )}
              {allExpanded ? '收起全部' : '展开全部'}
            </button>
          )}
        </div>
      </div>

      <div
        className="m-scroll"
        style={{ flex: 1, overflowY: 'auto', padding: '0 16px 112px' }}
      >
        {renderEmpty ? (
          <div
            style={{
              padding: '56px 0',
              textAlign: 'center',
              fontSize: 'calc(13.5px * var(--fs))',
              lineHeight: 1.8,
              color: 'var(--text-3)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 8, color: 'var(--text-4)' }}>
              <FolderClosed size={28} strokeWidth={1.6} />
            </div>
            {configured
              ? '已配置同步但暂无目录索引，点击右上角刷新执行一次同步'
              : '尚未配置 Gitee 同步，或仓库 docs/ 下暂无 Markdown/PDF 文档'}
          </div>
        ) : searching ? (
          filtered.length === 0 ? (
            <div
              style={{
                padding: '56px 0',
                textAlign: 'center',
                fontSize: 'calc(13.5px * var(--fs))',
                color: 'var(--text-3)',
              }}
            >
              未找到匹配的文档名
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {filtered.map((d) => {
                const isMd = d.name.toLowerCase().endsWith('.md');
                return (
                  <button
                    key={d.relPath}
                    type="button"
                    onClick={() => openDoc(d.relPath)}
                    className="ap-card"
                    style={{
                      padding: '12px 14px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      textAlign: 'left',
                      cursor: 'pointer',
                      border: '0.5px solid var(--line)',
                    }}
                  >
                    <span
                      style={{
                        width: 36,
                        height: 36,
                        borderRadius: 10,
                        display: 'grid',
                        placeItems: 'center',
                        flexShrink: 0,
                        background: isMd ? 'var(--accent-soft)' : 'var(--status-green-soft)',
                        color: isMd ? 'var(--accent)' : 'var(--status-green)',
                      }}
                    >
                      <FileText size={18} strokeWidth={1.8} />
                    </span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontSize: 'calc(14px * var(--fs))',
                          fontWeight: 600,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          color: 'var(--text-1)',
                        }}
                      >
                        {stripDocExtension(d.name)}
                      </div>
                      <div
                        className="ap-din"
                        style={{
                          fontSize: 'calc(11.5px * var(--fs))',
                          marginTop: 2,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          color: 'var(--text-3)',
                        }}
                      >
                        {d.relPath} · 正文按需拉取
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )
        ) : (
          <div
            className="ap-card"
            style={{
              padding: '4px 0',
              border: '0.5px solid var(--line)',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {visibleRows.map(({ node, depth }) => {
              const e = node.entry;
              const hasChildren = e.isDir && node.children.length > 0;
              const isOpen = !!expanded[e.relPath];
              const isMd = e.name.toLowerCase().endsWith('.md');
              const indent = 10 + Math.min(depth, 6) * 15;
              if (e.isDir) {
                return (
                  <button
                    key={e.relPath}
                    type="button"
                    aria-expanded={hasChildren ? isOpen : false}
                    onClick={() => hasChildren && toggleDir(e.relPath)}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '9px 10px 9px ' + `${indent}px`,
                      border: 0,
                      background: 'transparent',
                      textAlign: 'left',
                      cursor: hasChildren ? 'pointer' : 'default',
                      color: 'var(--text-1)',
                    }}
                  >
                    <span
                      style={{
                        display: 'flex',
                        color: 'var(--text-3)',
                        flexShrink: 0,
                        transform: isOpen ? 'rotate(90deg)' : 'none',
                        transition: 'transform 0.15s ease',
                        opacity: hasChildren ? 1 : 0,
                      }}
                    >
                      <ChevronRight size={15} strokeWidth={2} />
                    </span>
                    <span
                      style={{
                        display: 'flex',
                        color: isOpen && hasChildren ? 'var(--accent)' : 'var(--accent)',
                        flexShrink: 0,
                        opacity: isOpen ? 1 : 0.85,
                      }}
                    >
                      {isOpen && hasChildren ? (
                        <FolderOpen size={17} strokeWidth={1.8} />
                      ) : (
                        <Folder size={17} strokeWidth={1.8} />
                      )}
                    </span>
                    <span
                      style={{
                        flex: 1,
                        minWidth: 0,
                        fontSize: 'calc(14px * var(--fs))',
                        fontWeight: 600,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {e.name}
                    </span>
                    <span
                      className="ap-din"
                      style={{
                        fontSize: 'calc(11.5px * var(--fs))',
                        color: 'var(--text-3)',
                        flexShrink: 0,
                        paddingRight: 4,
                      }}
                    >
                      {folderCounts.get(e.relPath) ?? node.children.length}
                    </span>
                  </button>
                );
              }
              return (
                <button
                  key={e.relPath}
                  type="button"
                  onClick={() => openDoc(e.relPath)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '9px 10px 9px ' + `${indent + 21}px`,
                    border: 0,
                    background: 'transparent',
                    textAlign: 'left',
                    cursor: 'pointer',
                    color: 'var(--text-1)',
                  }}
                >
                  <span
                    style={{
                      display: 'flex',
                      flexShrink: 0,
                      color: isMd ? 'var(--accent)' : 'var(--status-green)',
                    }}
                  >
                    <FileText size={16} strokeWidth={1.8} />
                  </span>
                  <span
                    style={{
                      flex: 1,
                      minWidth: 0,
                      fontSize: 'calc(13.5px * var(--fs))',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {stripDocExtension(e.name)}
                  </span>
                  {!isMd && (
                    <span
                      className="ap-din"
                      style={{
                        fontSize: 'calc(10.5px * var(--fs))',
                        color: 'var(--status-green)',
                        flexShrink: 0,
                        paddingRight: 4,
                      }}
                    >
                      PDF
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 文档阅读 / 编辑抽屉 */}
      <DocReaderDrawer relPath={readingRelPath} onClose={() => setReadingRelPath(null)} />
    </div>
  );
}
