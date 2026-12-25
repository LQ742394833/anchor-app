import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Eye, List, Pencil, Save, X } from 'lucide-react';
import { BottomSheet, SheetHeader } from '@/components/sheet';
import { DocPdfPreview } from '@/components/DocPdfPreview';
import { useWorkbench } from '@/store/workbench';
import { extractMarkdownImageTargets, markdownToHtml } from '@/domain/markdown';
import {
  countDocStats,
  extractToc,
  getBaseName,
  isHtmlDocPath,
  isMarkdownDocFile,
  isPdfDocPath,
  stripDocExtension,
  type DocTocItem,
} from '@/domain/docs';
import { resolveDocAssetRelPath } from '@/domain/docSync';
import {
  ensureDocumentCodeLanguages,
  highlightCodeToHtml,
} from '@/services/codeHighlight';

/**
 * 知识库文档阅读 / 编辑抽屉（Phase 2 + Phase 3）：
 * - Markdown：按需读取正文（缓存优先，缺失或基线过期时经 Gitee 拉取并写缓存）；阅读态 markdownToHtml 渲染，
 *   编辑态源码编辑并保存为本地脏文档，冲突由同步引擎生成副本；
 * - PDF：`DocPdfPreview` 按需读取二进制缓存并用 pdfjs-dist 渲染（只读预览，支持翻页 / 缩放 / 适宽 / 旋转）；
 * - HTML：`readHtmlDocContent` 读取正文后以 `<iframe sandbox="">` 预览（**完全禁用脚本**，仅允许排版渲染），
 *   只读不可编辑。
 */
export function DocReaderDrawer(props: { relPath: string | null; onClose: () => void }) {
  const { relPath, onClose } = props;
  const readDocContent = useWorkbench((s) => s.readDocContent);
  const readHtmlDocContent = useWorkbench((s) => s.readHtmlDocContent);
  const saveDocContent = useWorkbench((s) => s.saveDocContent);
  const loadAssetObjectUrl = useWorkbench((s) => s.loadAssetObjectUrl);
  const syncState = useWorkbench((s) => s.syncState);
  const showToast = useWorkbench((s) => s.showToast);

  const [content, setContent] = useState('');
  const [original, setOriginal] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [assetUrls, setAssetUrls] = useState<Record<string, string>>({});
  const [showToc, setShowToc] = useState(false);
  const createdUrlsRef = useRef<string[]>([]);
  /** 冷门代码语种按需加载完成后触发一次重渲染 */
  const [codeLangTick, setCodeLangTick] = useState(0);

  const isPdf = !!relPath && isPdfDocPath(relPath);
  const isHtml = !!relPath && isHtmlDocPath(relPath);
  const isMd = !!relPath && isMarkdownDocFile(relPath);

  // 扫描文档内代码围栏语言，按需加载冷门语法定义（仅 Markdown）
  useEffect(() => {
    if (!relPath || !isMd || !content) return;
    let cancelled = false;
    void ensureDocumentCodeLanguages(content).then((changed) => {
      if (changed && !cancelled) setCodeLangTick((v) => v + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [relPath, isMd, content]);

  /** 文档里的图片引用 → 仓库相对路径后批量按需加载为 blob URL（仅 Markdown） */
  useEffect(() => {
    if (!relPath || !isMd || !content) return;
    const targets = new Set<string>();
    // 统一走 markdown.ts 的图片目标扫描器：兼容目标路径含成对圆括号 `(...)`、尖括号 `<...>`、alt 含嵌套 `[...]` 与安全 HTML `<img src>`；
    // 旧正则 /!\[[^\]]*\]\(([^)\n]+)\)/g 会在这些场景截断或漏匹配，导致图片不加载并残留原始文本
    for (const target of extractMarkdownImageTargets(content)) {
      const asset = resolveDocAssetRelPath(relPath, target);
      // asset 已由 resolveDocAssetRelPath 归一：attachments/<file> 或 docs 内相对路径（如 方案/img/local.png）
      if (asset) {
        targets.add(asset);
      }
    }
    if (targets.size === 0) return;
    let cancelled = false;
    void (async () => {
      for (const target of targets) {
        const url = await loadAssetObjectUrl(target);
        if (!url) continue;
        if (cancelled) {
          URL.revokeObjectURL(url);
          continue;
        }
        createdUrlsRef.current.push(url);
        setAssetUrls((prev) => (prev[target] ? prev : { ...prev, [target]: url }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [relPath, isMd, content, loadAssetObjectUrl]);

  // 抽屉关闭时释放所有 blob URL
  useEffect(() => {
    if (relPath) return;
    for (const u of createdUrlsRef.current) URL.revokeObjectURL(u);
    createdUrlsRef.current = [];
    setAssetUrls({});
  }, [relPath]);

  useEffect(() => {
    if (!relPath) return;
    setEditing(false);
    setShowToc(false);
    setContent('');
    setOriginal('');
    setAssetUrls({});
    setError(null);
    // PDF 由 DocPdfPreview 自行读取二进制并渲染，这里不做文本拉取
    if (isPdfDocPath(relPath)) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void (async () => {
      const res = isHtmlDocPath(relPath) ? await readHtmlDocContent(relPath) : await readDocContent(relPath);
      if (cancelled) return;
      if ('error' in res) {
        setError(res.error);
      } else {
        setContent(res.content);
        setOriginal(res.content);
      }
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [relPath, readDocContent, readHtmlDocContent]);

  const toc: DocTocItem[] = useMemo(() => extractToc(content), [content]);
  const stats = useMemo(() => countDocStats(content), [content]);
  const html = useMemo(() => {
    if (!relPath || !isMd) return '';
    return markdownToHtml(content, {
      lang: 'zh',
      addHeadingIds: true,
      highlightCode: highlightCodeToHtml,
      resolveImageSrc: (src) => {
        const asset = resolveDocAssetRelPath(relPath, src);
        if (asset && assetUrls[asset]) return assetUrls[asset];
        // 未命中缓存时保留空占位，避免加载远端仓库原始路径 404
        if (asset) return '';
        return src;
      },
    });
  }, [relPath, isMd, content, assetUrls, codeLangTick]);

  const dirty = content !== original;
  const isDirtyOnSync = relPath ? syncState.dirtyDocs?.includes(relPath) : false;

  const handleSave = useCallback(async () => {
    if (!relPath) return;
    setSaving(true);
    try {
      const ok = await saveDocContent(relPath, content);
      if (ok) {
        setOriginal(content);
        setEditing(false);
        showToast('文档已保存到本地，并加入同步队列');
      } else {
        showToast('保存失败：仅支持 Markdown 文档', 'err');
      }
    } finally {
      setSaving(false);
    }
  }, [relPath, content, saveDocContent, showToast]);

  const handleClose = useCallback(() => {
    if (editing && dirty) {
      // 放弃未保存修改前给出提示确认（简化为 toast 提示后直接关闭，保留已保存内容）
      showToast('未保存的修改已丢弃', 'err');
    }
    onClose();
  }, [editing, dirty, onClose, showToast]);

  const jumpToHeading = (item: DocTocItem) => {
    const el = document.getElementById(item.id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setShowToc(false);
  };

  if (!relPath) return null;

  return (
    <BottomSheet open={!!relPath} onClose={handleClose} maxHeight="96%" label="知识库文档">
      <SheetHeader
        title={stripDocExtension(getBaseName(relPath))}
        left={
          <button
            type="button"
            onClick={handleClose}
            className="ap-tap"
            style={{
              padding: '4px 8px',
              fontSize: 'calc(14px * var(--fs))',
              color: 'var(--text-2)',
              border: 0,
              background: 'transparent',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            关闭
          </button>
        }
        right={
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {toc.length > 0 && !editing && (
              <button
                type="button"
                aria-label="切换目录"
                onClick={() => setShowToc((v) => !v)}
                style={{
                  padding: '5px 8px',
                  borderRadius: 8,
                  border: 0,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  fontSize: 'calc(12px * var(--fs))',
                  background: showToc ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                  color: showToc ? 'var(--accent)' : 'var(--text-2)',
                  cursor: 'pointer',
                }}
              >
                <List size={14} strokeWidth={2} />
                目录
              </button>
            )}
            {editing ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setContent(original);
                    setEditing(false);
                  }}
                  style={{
                    padding: '5px 10px',
                    borderRadius: 8,
                    border: 0,
                    fontSize: 'calc(12.5px * var(--fs))',
                    background: 'var(--bg-subtle)',
                    color: 'var(--text-2)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    cursor: 'pointer',
                  }}
                >
                  <X size={14} strokeWidth={2} />
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving || !dirty}
                  className="ap-btn-primary"
                  style={{
                    padding: '5px 12px',
                    borderRadius: 8,
                    border: 0,
                    fontSize: 'calc(12.5px * var(--fs))',
                    fontWeight: 600,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    cursor: saving || !dirty ? 'default' : 'pointer',
                    opacity: saving || !dirty ? 0.55 : 1,
                  }}
                >
                  <Save size={14} strokeWidth={2} />
                  保存
                </button>
              </>
            ) : isMd ? (
              <button
                type="button"
                onClick={() => setEditing(true)}
                disabled={loading || !!error}
                style={{
                  padding: '5px 10px',
                  borderRadius: 8,
                  border: 0,
                  fontSize: 'calc(12.5px * var(--fs))',
                  fontWeight: 600,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  background: 'var(--accent-soft)',
                  color: 'var(--accent)',
                  cursor: loading || error ? 'default' : 'pointer',
                  opacity: loading || error ? 0.55 : 1,
                }}
              >
                <Pencil size={14} strokeWidth={2} />
                编辑
              </button>
            ) : (
              <span
                style={{
                  padding: '5px 10px',
                  borderRadius: 8,
                  fontSize: 'calc(11.5px * var(--fs))',
                  fontWeight: 600,
                  background: 'var(--bg-subtle)',
                  color: 'var(--text-3)',
                  whiteSpace: 'nowrap',
                }}
              >
                {isPdf ? 'PDF 只读' : 'HTML 只读'}
              </span>
            )}
          </div>
        }
      />

      <div
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 0,
          display: 'flex',
        }}
      >
        {showToc && toc.length > 0 && !editing && (
          <>
            {/* 遮罩：点击空白处关闭目录，同时压暗正文避免目录与正文混在一起 */}
            <div
              aria-hidden="true"
              onClick={() => setShowToc(false)}
              style={{
                position: 'absolute',
                inset: 0,
                zIndex: 6,
                background: 'rgba(0, 0, 0, 0.28)',
              }}
            />
            {/* 悬浮目录：脱离滚动流，贴右上角悬浮在正文之上，不再随内容被裁切或挤压 */}
            <div
              aria-label="文内目录"
              role="dialog"
              style={{
                position: 'absolute',
                top: 8,
                right: 12,
                zIndex: 7,
                width: 'min(220px, 62vw)',
                maxHeight: '52vh',
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
                padding: '8px 10px',
                borderRadius: 12,
                background: 'var(--surface)',
                border: '0.5px solid var(--line)',
                boxShadow: '0 10px 28px rgba(0,0,0,0.34)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                  marginBottom: 2,
                  fontSize: 'calc(11px * var(--fs))',
                  fontWeight: 600,
                  color: 'var(--text-3)',
                }}
              >
                <span>目录 · {toc.length}</span>
                <button
                  type="button"
                  aria-label="关闭目录"
                  onClick={() => setShowToc(false)}
                  className="ap-tap"
                  style={{ display: 'inline-flex', color: 'var(--text-3)', padding: 2 }}
                >
                  <X size={13} strokeWidth={2} />
                </button>
              </div>
              {toc.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => jumpToHeading(item)}
                  style={{
                    border: 0,
                    background: 'transparent',
                    textAlign: 'left',
                    padding: '5px 4px',
                    paddingLeft: (item.level - 1) * 10 + 4,
                    borderRadius: 6,
                    fontSize: 'calc(12px * var(--fs))',
                    color: 'var(--text-2)',
                    cursor: 'pointer',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {item.text}
                </button>
              ))}
            </div>
          </>
        )}

        <div
          className={isPdf ? undefined : 'm-scroll'}
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: isPdf ? 'hidden' : 'auto',
            padding: isPdf ? '10px 16px 12px' : '10px 16px 24px',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 'calc(11.5px * var(--fs))',
            color: 'var(--text-3)',
            flexWrap: 'wrap',
          }}
        >
          <span style={{ display: 'flex', flex: 1, minWidth: 0, alignItems: 'center', gap: 6 }}>
            <span
              className="ap-din"
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                flex: 1,
                minWidth: 0,
              }}
            >
              docs/{relPath}
            </span>
            {stats.words > 0 && isMd && (
              <span className="ap-din" style={{ flexShrink: 0 }}>
                {stats.words} 字 · 约 {stats.readMinutes} 分钟
              </span>
            )}
          </span>
          {isDirtyOnSync && (
            <span style={{ color: 'var(--status-orange)', fontWeight: 600 }}>有未推送修改</span>
          )}
        </div>

        {isPdf ? (
          <DocPdfPreview relPath={relPath} />
        ) : loading ? (
          <div
            style={{
              padding: '48px 0',
              textAlign: 'center',
              fontSize: 'calc(13px * var(--fs))',
              color: 'var(--text-3)',
            }}
          >
            正在读取文档正文…
          </div>
        ) : error ? (
          <div
            style={{
              padding: '16px 14px',
              borderRadius: 12,
              background: 'var(--status-red-soft)',
              color: 'var(--status-red)',
              fontSize: 'calc(12.5px * var(--fs))',
              lineHeight: 1.7,
            }}
          >
            读取失败：{error}
          </div>
        ) : editing ? (
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            aria-label="Markdown 源码"
            spellCheck={false}
            style={{
              width: '100%',
              minHeight: '55vh',
              fontSize: 'calc(14px * var(--fs))',
              lineHeight: 1.7,
              padding: '12px 14px',
              borderRadius: 12,
              resize: 'vertical',
              background: 'var(--bg-subtle)',
              color: 'var(--text-1)',
              border: '1px solid var(--hairline-soft)',
              outline: 'none',
              fontFamily: 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)',
            }}
          />
        ) : isHtml ? (
          <>
            <iframe
              title={`${getBaseName(relPath)} 预览`}
              // 安全基线：sandbox="" 完全禁用脚本（含内联事件、javascript: 链接）与同源访问，仅保留排版渲染
              sandbox=""
              referrerPolicy="no-referrer"
              srcDoc={content}
              style={{
                width: '100%',
                flex: 1,
                minHeight: '58vh',
                border: '1px solid var(--hairline-soft)',
                borderRadius: 12,
                background: '#ffffff',
              }}
            />
            <div
              style={{
                marginTop: 2,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 'calc(11.5px * var(--fs))',
                color: 'var(--text-3)',
              }}
            >
              <Eye size={13} strokeWidth={2} />
              HTML 只读预览 · 已禁用脚本执行，外部链接不可跳转
            </div>
          </>
        ) : (
          <>
            {content.trim() ? (
              <div className="m-md-prose" dangerouslySetInnerHTML={{ __html: html }} />
            ) : (
              <div
                style={{
                  padding: '40px 0',
                  textAlign: 'center',
                  fontSize: 'calc(13px * var(--fs))',
                  color: 'var(--text-3)',
                }}
              >
                文档内容为空，点击右上角「编辑」开始撰写
              </div>
            )}

            <div
              style={{
                marginTop: 8,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 'calc(11.5px * var(--fs))',
                color: 'var(--text-3)',
              }}
            >
              <Eye size={13} strokeWidth={2} />
              预览模式 · 正文已缓存到本机，离线可读
            </div>
          </>
        )}
        </div>
      </div>
    </BottomSheet>
  );
}
