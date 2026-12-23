import { useMemo, useState } from 'react';
import { BookOpen, FileText, FolderClosed, Search, X } from 'lucide-react';
import { useWorkbench } from '@/store/workbench';
import { formatClock, todayStr } from '@/domain/date';

/**
 * 知识库页（Phase 1 占位 + 目录索引浏览）：
 * 按 PRD 规划，知识库 Markdown 按需拉取/阅读/编辑与冲突副本属于 Phase 2。
 * Phase 1 会随同步把远端 `docs/**` 的目录索引写入本地（`docsTree`），这里展示目录与同步时间，
 * 明确告知正文阅读在下一阶段接入，不做假跳转、不伪造文档正文。
 */
export function KnowledgeTab() {
  const docsTree = useWorkbench((s) => s.docsTree);
  const syncState = useWorkbench((s) => s.syncState);
  const syncConfig = useWorkbench((s) => s.syncConfig);
  const showToast = useWorkbench((s) => s.showToast);
  const [query, setQuery] = useState('');

  const configured = !!syncConfig.repo.trim() && !!syncConfig.token.trim();
  const today = todayStr();

  /** 远端目录索引里的真实文件（当前 Phase 1 只展示文件，不渲染目录节点） */
  const files = useMemo(
    () => docsTree.filter((d) => !d.isDir),
    [docsTree],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return files;
    return files.filter(
      (f) => f.name.toLowerCase().includes(q) || f.relPath.toLowerCase().includes(q),
    );
  }, [files, query]);

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      {/* 头部：搜索 + 同步目录状态 */}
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
            placeholder="筛选知识库目录（仅文件名）…"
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
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'calc(12px * var(--fs))', color: 'var(--text-3)' }}>
          <BookOpen size={14} strokeWidth={2} />
          <span>
            {!configured
              ? '尚未配置同步：知识库目录需从 Gitee 仓库同步获取'
              : syncState.lastSyncAt
                ? `目录索引同步于 ${formatClock(syncState.lastSyncAt, 'zh', today)} · 共 ${files.length} 篇`
                : '尚未同步：完成一次同步后可在此浏览目录索引'}
          </span>
        </div>
      </div>

      <div
        className="m-scroll"
        style={{ flex: 1, overflowY: 'auto', padding: '0 16px 112px' }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {files.length === 0 ? (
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
          ) : (
            filtered.length === 0 ? (
              <div style={{ padding: '56px 0', textAlign: 'center', fontSize: 'calc(13.5px * var(--fs))', color: 'var(--text-3)' }}>
                未找到匹配的文档名
              </div>
            ) : (
              filtered.map((d) => {
                const isMd = d.name.toLowerCase().endsWith('.md');
                return (
                  <button
                    key={d.relPath}
                    type="button"
                    onClick={() => showToast('文档正文阅读与编辑将在 Phase 2 接入')}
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
                        {d.name.replace(/\.md$/i, '')}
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
                        {d.relPath} · 正文按需拉取（Phase 2）
                      </div>
                    </div>
                  </button>
                );
              })
            )
          )}
        </div>
      </div>
    </div>
  );
}
