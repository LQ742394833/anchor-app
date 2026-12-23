import { X } from 'lucide-react';
import type { UpdateCheckResult } from '@/services/updater';
import { openDownloadUrl } from '@/services/updater';

/**
 * 新版本提示条（Android 原生壳内使用）：
 * - 固定在底部导航栏上方，显示「发现新版本 vX.Y.Z」；
 * - 两个动作：去下载（系统浏览器打开 APK 直链，下载后由系统安装器覆盖安装）、忽略此版本（本机记住不再提示）；
 * - 右上角 X 仅关闭本次提示（下次启动仍会提示）。
 *
 * 协作对象：App.tsx 负责检查更新与状态管理；本组件只负责展示与触发下载/忽略。
 */
export function UpdateBanner(props: {
  /** 检查结果（必为 available=true 才会渲染） */
  info: UpdateCheckResult;
  onDismiss: () => void;
  onSkip: (version: string) => void;
}) {
  const { info, onDismiss, onSkip } = props;

  const handleDownload = () => {
    // 资产缺失时退回 Release 页面，由用户手动选包下载
    const url = info.downloadUrl || info.htmlUrl;
    // 打开外部浏览器不阻塞 UI；失败时用 Release 页面兜底
    void openDownloadUrl(url).catch(() => {
      window.open(info.htmlUrl, '_blank', 'noopener,noreferrer');
    });
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="ap-fade-in ap-lg ap-lg-thick"
      style={{
        position: 'absolute',
        left: 12,
        right: 12,
        bottom: 'calc(76px + env(safe-area-inset-bottom, 0px))',
        zIndex: 40,
        padding: '12px 14px',
        borderRadius: 16,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        boxShadow: 'var(--shadow-float)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span
          style={{
            width: 8,
            height: 8,
            borderRadius: '50%',
            background: 'var(--accent)',
            flexShrink: 0,
          }}
        />
        <span
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 'calc(13.5px * var(--fs))',
            fontWeight: 650,
            color: 'var(--text-1)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          发现新版本 v{info.version}
        </span>
        <button
          type="button"
          aria-label="关闭提示"
          onClick={onDismiss}
          style={{
            width: 28,
            height: 28,
            border: 0,
            background: 'transparent',
            borderRadius: 8,
            display: 'grid',
            placeItems: 'center',
            color: 'var(--text-3)',
            cursor: 'pointer',
            flexShrink: 0,
          }}
        >
          <X size={16} strokeWidth={2} />
        </button>
      </div>

      <div
        style={{
          fontSize: 'calc(12px * var(--fs))',
          lineHeight: 1.55,
          color: 'var(--text-2)',
        }}
      >
        当前版本 v{info.currentVersion}。下载新安装包后覆盖安装即可，本机数据不会丢失。
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button
          type="button"
          onClick={handleDownload}
          style={{
            flex: 1,
            height: 36,
            border: 0,
            borderRadius: 11,
            background: 'var(--accent)',
            color: 'var(--accent-ink)',
            fontSize: 'calc(13px * var(--fs))',
            fontWeight: 650,
            cursor: 'pointer',
          }}
        >
          去下载
        </button>
        <button
          type="button"
          onClick={() => onSkip(info.version)}
          style={{
            height: 36,
            padding: '0 14px',
            border: '0.5px solid var(--hairline)',
            borderRadius: 11,
            background: 'transparent',
            color: 'var(--text-2)',
            fontSize: 'calc(12.5px * var(--fs))',
            fontWeight: 550,
            cursor: 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          忽略此版本
        </button>
      </div>
    </div>
  );
}
