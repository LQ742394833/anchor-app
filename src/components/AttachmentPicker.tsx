import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Loader2, X } from 'lucide-react';
import type { Attachment } from '@/domain/types';
import { useWorkbench } from '@/store/workbench';

/**
 * 图片附件只读展示（预览态专用）：
 * - 仅渲染图片附件的缩略图（按需从本地资产缓存读取 object URL），不提供添加/移除入口；
 * - 与编辑态的 AttachmentPicker 共用同一套 `loadAssetObjectUrl` 读取逻辑；
 * - 无可展示图片时不渲染任何内容，由调用方决定是否展示「图片附件」标题。
 */
export function AttachmentGallery(props: { attachments: Attachment[] }) {
  const { attachments } = props;
  const loadAssetObjectUrl = useWorkbench((s) => s.loadAssetObjectUrl);
  const [urls, setUrls] = useState<Record<string, string | null>>({});
  const createdUrlsRef = useRef<string[]>([]);
  const imageAttachments = attachments.filter((a) => a.kind === 'image' && a.relPath);

  useEffect(() => {
    let cancelled = false;
    const pending = imageAttachments.filter((a) => !(a.relPath && a.relPath in urls));
    if (pending.length === 0) return;
    void (async () => {
      for (const att of pending) {
        if (!att.relPath) continue;
        const url = await loadAssetObjectUrl(att.relPath);
        if (cancelled) {
          if (url) URL.revokeObjectURL(url);
          continue;
        }
        if (url) createdUrlsRef.current.push(url);
        setUrls((prev) => ({ ...prev, [att.relPath as string]: url }));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageAttachments.map((a) => a.relPath).join(',')]);

  useEffect(() => {
    return () => {
      for (const u of createdUrlsRef.current) URL.revokeObjectURL(u);
      createdUrlsRef.current = [];
    };
  }, []);

  if (imageAttachments.length === 0) return null;

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      {imageAttachments.map((att) => {
        const url = att.relPath ? urls[att.relPath] : null;
        return (
          <div
            key={att.id}
            style={{
              width: 96,
              height: 96,
              borderRadius: 10,
              overflow: 'hidden',
              background: 'var(--bg-subtle)',
              border: '0.5px solid var(--line)',
            }}
          >
            {url ? (
              <img
                src={url}
                alt={att.name}
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
            ) : (
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  display: 'grid',
                  placeItems: 'center',
                  fontSize: 'calc(10px * var(--fs))',
                  color: 'var(--text-3)',
                  padding: 4,
                  textAlign: 'center',
                  wordBreak: 'break-all',
                }}
              >
                {att.name}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * 图片附件选择器（Phase 2）：
 * - 选择本地图片后压缩并经 Gitee 上传到 `attachments/`，成功后加入附件列表；
 * - 已有附件通过本地资产缓存按需读取并展示缩略图；
 * - 支持移除（仅从本条记录移除引用，不删除仓库附件，符合 PRD 移动端不删孤儿附件约束）。
 */
export function AttachmentPicker(props: {
  attachments: Attachment[];
  onChange: (next: Attachment[]) => void;
  /** 无同步配置时禁用上传并提示 */
  disabled?: boolean;
}) {
  const { attachments, onChange, disabled = false } = props;
  const uploadImageAttachment = useWorkbench((s) => s.uploadImageAttachment);
  const loadAssetObjectUrl = useWorkbench((s) => s.loadAssetObjectUrl);
  const showToast = useWorkbench((s) => s.showToast);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [urls, setUrls] = useState<Record<string, string | null>>({});
  const createdUrlsRef = useRef<string[]>([]);

  const imageAttachments = attachments.filter((a) => a.kind === 'image' && a.relPath);

  useEffect(() => {
    let cancelled = false;
    const pending = imageAttachments.filter((a) => !(a.relPath && a.relPath in urls));
    if (pending.length === 0) return;
    void (async () => {
      for (const att of pending) {
        if (!att.relPath) continue;
        const url = await loadAssetObjectUrl(att.relPath);
        if (cancelled) {
          if (url) URL.revokeObjectURL(url);
          continue;
        }
        if (url) createdUrlsRef.current.push(url);
        setUrls((prev) => ({ ...prev, [att.relPath as string]: url }));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageAttachments.map((a) => a.relPath).join(',')]);

  useEffect(() => {
    return () => {
      for (const u of createdUrlsRef.current) URL.revokeObjectURL(u);
      createdUrlsRef.current = [];
    };
  }, []);

  async function handlePickFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const added: Attachment[] = [];
      for (const file of Array.from(files)) {
        const att = await uploadImageAttachment(file);
        if (att) added.push(att);
      }
      if (added.length > 0) {
        onChange([...attachments, ...added]);
        showToast(`已上传 ${added.length} 张图片`);
      }
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  function handleRemove(att: Attachment) {
    onChange(attachments.filter((a) => a.id !== att.id));
    if (att.relPath) {
      setUrls((prev) => {
        const next = { ...prev };
        delete next[att.relPath as string];
        return next;
      });
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {imageAttachments.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {imageAttachments.map((att) => {
            const url = att.relPath ? urls[att.relPath] : null;
            return (
              <div
                key={att.id}
                style={{
                  position: 'relative',
                  width: 72,
                  height: 72,
                  borderRadius: 10,
                  overflow: 'hidden',
                  background: 'var(--bg-subtle)',
                  border: '0.5px solid var(--line)',
                }}
              >
                {url ? (
                  <img
                    src={url}
                    alt={att.name}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                ) : (
                  <div
                    style={{
                      width: '100%',
                      height: '100%',
                      display: 'grid',
                      placeItems: 'center',
                      fontSize: 'calc(10px * var(--fs))',
                      color: 'var(--text-3)',
                      padding: 4,
                      textAlign: 'center',
                      wordBreak: 'break-all',
                    }}
                  >
                    {att.name}
                  </div>
                )}
                <button
                  type="button"
                  aria-label="移除图片"
                  onClick={() => handleRemove(att)}
                  style={{
                    position: 'absolute',
                    top: 2,
                    right: 2,
                    width: 20,
                    height: 20,
                    borderRadius: '50%',
                    border: 0,
                    display: 'grid',
                    placeItems: 'center',
                    background: 'rgba(0,0,0,0.55)',
                    color: '#fff',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                >
                  <X size={12} strokeWidth={2.4} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button
          type="button"
          disabled={disabled || uploading}
          onClick={() => inputRef.current?.click()}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '8px 12px',
            borderRadius: 10,
            border: 0,
            fontSize: 'calc(12.5px * var(--fs))',
            fontWeight: 600,
            cursor: disabled || uploading ? 'default' : 'pointer',
            opacity: disabled || uploading ? 0.55 : 1,
            background: 'var(--bg-subtle)',
            color: 'var(--text-2)',
          }}
        >
          {uploading ? (
            <Loader2 size={15} strokeWidth={2} className="ap-spin" />
          ) : (
            <ImagePlus size={15} strokeWidth={2} />
          )}
          {uploading ? '正在压缩并上传…' : '添加图片'}
        </button>
        <span style={{ fontSize: 'calc(11px * var(--fs))', color: 'var(--text-3)', lineHeight: 1.5 }}>
          大图自动压缩至最长边 1920px，单张不超过 15MB
        </span>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*,.bmp,.avif"
        multiple
        hidden
        onChange={(e) => void handlePickFiles(e.target.files)}
      />
    </div>
  );
}
