import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Cloud,
  Database,
  Download,
  FileText,
  Image as ImageIcon,
  Info,
  Languages,
  Loader2,
  Palette,
  RefreshCw,
  RotateCcw,
  Share2,
  Trash2,
  Type,
  Upload,
  Vibrate,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { AccentColor, PoeticSkinId, ThemeMode } from '@/domain/types';
import type { FontScale } from '@/app-types';
import { FONT_SCALE_LABEL, SYNC_PROVIDER_LABEL } from '@/app-types';
import { POETIC_THEMES, getPoeticThemePreset } from '@/domain/poeticThemes';
import { CHANGELOG, CHANGELOG_TYPE_LABEL, getCurrentChangelog } from '@/domain/changelog';
import { useWorkbench } from '@/store/workbench';
import { createPortal } from 'react-dom';
import { SheetHeader } from '@/components/sheet';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { TrashSheet } from '@/components/TrashSheet';
import {
  clearAssetCache,
  clearDocBlobCache,
  clearDocCache,
  getCacheStats,
  type CacheStats,
} from '@/storage/db';
import {
  clearRuntimeCaches,
  formatBytes,
  getRuntimeCacheStats,
} from '@/lib/runtimeCache';
import {
  checkForAppUpdate,
  formatCurrentVersion,
  getAppVersionNumber,
  isNativeShell,
  openDownloadUrl,
  readIgnoredUpdateVersion,
  shouldShowUpdatePrompt,
  type UpdateCheckResult,
} from '@/services/updater';
import { isIOSDevice, shareAppLink } from '@/lib/share';
import { tapHaptic } from '@/lib/haptics';
import {
  buildBackupFileName,
  downloadTextFile,
  parseBackupText,
  type BackupPayload,
} from '@/lib/backup';

/** 字号档位顺序（小 → 超大） */
const FONT_SCALES: ReadonlyArray<FontScale> = ['sm', 'md', 'lg', 'xl'];

/** 主题选项：浅色 / 深色 / 跟随系统 */
const THEME_OPTIONS: ReadonlyArray<{ key: ThemeMode; label: string }> = [
  { key: 'light', label: '浅色' },
  { key: 'dark', label: '深色' },
  { key: 'system', label: '自动' },
];

/** 主题设置右侧摘要文案 */
const THEME_MODE_LABEL: Record<ThemeMode, string> = {
  light: '浅色',
  dark: '深色',
  system: '自动',
};

/** 5 档强调色（与 PC SettingsView 一致） */
const ACCENTS: ReadonlyArray<{ key: AccentColor; label: string; swatch: string }> = [
  { key: 'brass', label: '黄铜', swatch: 'var(--swatch-brass)' },
  { key: 'blue', label: '系统蓝', swatch: 'var(--swatch-blue)' },
  { key: 'chart', label: '海图蓝', swatch: 'var(--swatch-chart)' },
  { key: 'green', label: '航标绿', swatch: 'var(--swatch-green)' },
  { key: 'graphite', label: '石墨', swatch: 'var(--swatch-graphite)' },
];

/** 存储空间统计（本地缓存 + 运行时缓存） */
interface StorageStats {
  cache: CacheStats;
  runtime: { count: number; bytes: number };
}

/** 各缓存分区标识 */
type CachePartition = 'docs' | 'docBlobs' | 'assets' | 'runtime';

/** 设置子页：null 表示分组主列表，其余为二级详情页（更新日志已并入「关于锚点」，不再有独立子页） */
type SettingPage = null | 'theme' | 'font' | 'storage' | 'about';

/** 统计四类缓存的总占用字节数 */
function totalBytes(stats: StorageStats): number {
  return (
    stats.cache.docs.bytes +
    stats.cache.docBlobs.bytes +
    stats.cache.assets.bytes +
    stats.runtime.bytes
  );
}

/** 分组标题（卡片外的小字标题，对齐 iOS Inset Grouped 分组名） */
function SectionLabel(props: { children: ReactNode }) {
  return <div className="m-slabel">{props.children}</div>;
}

/** 分组卡片容器（Inset Grouped：组内行用左缩进细分割线隔开，行高 52） */
function GroupCard(props: { children: ReactNode }) {
  return <div className="m-igroup">{props.children}</div>;
}

/** 分组导航行：彩色图标 + 标题 + 右侧当前值 + 可选红点 + 箭头（点击进入二级页） */
function NavRow(props: {
  icon: ReactNode;
  title: string;
  value?: string;
  /** 图标主题色（CSS 颜色值）；不传则沿用强调色 */
  tint?: string;
  /** 右侧是否显示「有新版本」红点 */
  dot?: boolean;
  onClick: () => void;
  ariaLabel?: string;
}) {
  const { icon, title, value, tint, dot, onClick, ariaLabel } = props;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel ?? title}
      className="m-irow ap-tap"
    >
      <span className="m-irow-ic" style={tint ? ({ ['--ic' as string]: tint } as React.CSSProperties) : undefined}>
        {icon}
      </span>
      <b>{title}</b>
      {value && <em>{value}</em>}
      {dot && <span className="m-vdot" aria-label="有新版本" />}
      <ChevronRight size={15} strokeWidth={2} style={{ color: 'var(--text-4)', flexShrink: 0 }} />
    </button>
  );
}

/** 分组开关行：图标 + 标题 + iOS 风格开关（触感反馈 / 本地待办提醒，直接切换不进二级页） */
function SwitchRow(props: {
  icon: ReactNode;
  title: string;
  tint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  const { icon, title, tint, checked, onChange } = props;
  return (
    <div
      className="m-irow"
      role="switch"
      aria-checked={checked}
      aria-label={title}
      tabIndex={0}
      onClick={() => onChange(!checked)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onChange(!checked);
        }
      }}
      style={{ cursor: 'pointer' }}
    >
      <span className="m-irow-ic" style={tint ? ({ ['--ic' as string]: tint } as React.CSSProperties) : undefined}>
        {icon}
      </span>
      <b>{title}</b>
      <button
        type="button"
        className={`m-swt${checked ? ' on' : ''}`}
        aria-label={title}
        tabIndex={-1}
        onClick={(e) => {
          e.stopPropagation();
          onChange(!checked);
        }}
      />
    </div>
  );
}

/** 二级页内的设置行：左侧标题（可带说明），右侧控件；行与行之间由上方细线分隔 */
function SettingRow(props: {
  title: string;
  desc?: string;
  /** 是否显示顶部分割线（每组第一行传 false） */
  divider?: boolean;
  children: ReactNode;
  /** 控件是否换行到标题下方 */
  stacked?: boolean;
}) {
  const { title, desc, divider = true, children, stacked = false } = props;
  return (
    <div
      style={{
        padding: '12px 14px',
        borderTop: divider ? '0.5px solid var(--hairline-soft)' : 'none',
        display: 'flex',
        flexDirection: stacked ? 'column' : 'row',
        alignItems: stacked ? 'stretch' : 'center',
        justifyContent: 'space-between',
        gap: stacked ? 8 : 10,
      }}
    >
      <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span style={{ fontSize: 'calc(13px * var(--fs))', fontWeight: 600, color: 'var(--text-1)' }}>
          {title}
        </span>
        {desc && (
          <span style={{ fontSize: 'calc(11px * var(--fs))', color: 'var(--text-3)', lineHeight: 1.5 }}>
            {desc}
          </span>
        )}
      </div>
      <div style={{ flexShrink: 0 }}>{children}</div>
    </div>
  );
}

/** 分段控件（浅色 / 深色 / 自动 与 字号共用） */
function Segmented<T extends string>(props: {
  value: T | null;
  options: ReadonlyArray<{ key: T; label: string }>;
  onChange: (key: T) => void;
  columns: number;
  disabled?: boolean;
  ariaLabel: string;
}) {
  const { value, options, onChange, columns, disabled, ariaLabel } = props;
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="ap-lg ap-lg-field"
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(${columns}, 1fr)`,
        padding: 3,
        borderRadius: 11,
        opacity: disabled ? 0.55 : 1,
      }}
    >
      {options.map((opt) => {
        const active = value === opt.key;
        return (
          <button
            key={opt.key}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            onClick={() => onChange(opt.key)}
            className={active ? 'ap-lg ap-lg-lens' : undefined}
            style={{
              border: 0,
              background: active ? undefined : 'transparent',
              padding: '7px 12px',
              borderRadius: 8,
              fontSize: 'calc(12.5px * var(--fs))',
              fontWeight: 600,
              cursor: disabled ? 'default' : 'pointer',
              color: active ? 'var(--text-1)' : 'var(--text-3)',
              transition: 'color 160ms var(--ease)',
              whiteSpace: 'nowrap',
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/** 存储空间单项：图标 + 名称 + 占用大小 + 说明 + 右侧「清除」按钮 */
function StorageRow(props: {
  icon: ReactNode;
  title: string;
  desc: string;
  size?: string;
  disabled?: boolean;
  busy?: boolean;
  /** 是否显示顶部分割线（卡片内第一行传 false） */
  divider?: boolean;
  onClear: () => void;
}) {
  const { icon, title, desc, size, disabled, busy, divider = true, onClear } = props;
  return (
    <div
      style={{
        padding: '12px 14px',
        borderTop: divider ? '0.5px solid var(--hairline-soft)' : 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
      }}
    >
      <span
        style={{
          width: 32,
          height: 32,
          borderRadius: 9,
          display: 'grid',
          placeItems: 'center',
          background: 'var(--bg-subtle)',
          color: 'var(--text-2)',
          flexShrink: 0,
        }}
      >
        {icon}
      </span>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <span style={{ fontSize: 'calc(13px * var(--fs))', fontWeight: 600, color: 'var(--text-1)' }}>
            {title}
          </span>
          {size && (
            <span className="ap-din" style={{ fontSize: 'calc(12px * var(--fs))', color: 'var(--text-2)' }}>
              {size}
            </span>
          )}
        </div>
        <span style={{ fontSize: 'calc(11px * var(--fs))', color: 'var(--text-3)', lineHeight: 1.5 }}>
          {desc}
        </span>
      </div>
      <button
        type="button"
        onClick={onClear}
        disabled={disabled || busy}
        className="ap-tap"
        style={{
          flexShrink: 0,
          minWidth: 56,
          padding: '7px 12px',
          borderRadius: 999,
          border: '0.5px solid var(--hairline)',
          background: 'var(--bg-subtle)',
          color: disabled ? 'var(--text-4)' : 'var(--text-1)',
          fontSize: 'calc(12px * var(--fs))',
          fontWeight: 600,
          cursor: disabled || busy ? 'default' : 'pointer',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 4,
          opacity: disabled ? 0.55 : 1,
        }}
      >
        {busy && <Loader2 size={12} strokeWidth={2.2} className="ap-spin" />}
        清除
      </button>
    </div>
  );
}

/**
 * 设置抽屉：顶栏右侧「设置」入口的全部内容，采用「分组主列表 + 二级详情页」两段式导航
 * （对齐主流 App 设置页的分组列表样式）：
 * - 外观与偏好：主题设置（浅色 / 深色 / 自动 + 11 套诗境 + 5 档强调色）、字体设置（4 档字号）；
 * - 数据与存储：远程同步设置（打开 SyncSheet，按当前数据源显示 Gitee/GitHub/GitLab）、存储空间（总占用 + 全部清除 + 四类分区）；
 * - 关于：关于锚点（版本信息 + 原生端检查更新）、当前版本（点击进入更新日志）。
 *
 * 协作对象：`useWorkbench` 的 prefs / updatePrefs / syncConfig；App 负责开合与打开 SyncSheet。
 */
export function SettingsSheet(props: {
  open: boolean;
  onClose: () => void;
  /** 当前生效的明暗极性（固定诗境时用于预览卡与提示） */
  polarity: 'light' | 'dark';
  /** 打开远程同步设置抽屉 */
  onOpenSync: () => void;
  /** 打开时落到的子页：'main' 为分组主列表（默认），'about' 直达「关于锚点」（启动自动更新用） */
  initialMode?: 'main' | 'about';
  /** 打开后是否自动开始下载安装（仅原生壳且 initialUpdate 命中新版本时生效，同一次打开只触发一次） */
  autoStartUpdate?: boolean;
  /** 调用方已检查过的新版本结果：传入时不再重复请求，直接展示更新卡并供自动更新使用 */
  initialUpdate?: UpdateCheckResult | null;
}) {
  const {
    open,
    onClose,
    polarity,
    onOpenSync,
    initialMode = 'main',
    autoStartUpdate = false,
    initialUpdate = null,
  } = props;
  const prefs = useWorkbench((s) => s.prefs);
  const updatePrefs = useWorkbench((s) => s.updatePrefs);
  const syncConfig = useWorkbench((s) => s.syncConfig);
  /** 当前数据源展示名（Gitee / GitHub / GitLab），界面文案统一取这里 */
  const syncProviderLabel = SYNC_PROVIDER_LABEL[syncConfig.provider] ?? SYNC_PROVIDER_LABEL.gitee;
  const workspace = useWorkbench((s) => s.workspace);
  const syncState = useWorkbench((s) => s.syncState);
  const showToast = useWorkbench((s) => s.showToast);
  const exportWorkspaceBackup = useWorkbench((s) => s.exportWorkspaceBackup);
  const importWorkspaceBackup = useWorkbench((s) => s.importWorkspaceBackup);
  const native = isNativeShell();
  /** 仅 iOS 设备显示「分享给好友」入口（Android 侧不需要） */
  const showShare = isIOSDevice();
  const versionNumber = getAppVersionNumber();
  const currentChangelog = getCurrentChangelog(versionNumber);

  /** 当前子页：null 表示分组主列表 */
  const [page, setPage] = useState<SettingPage>(null);
  const [checking, setChecking] = useState(false);
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [busyPartition, setBusyPartition] = useState<CachePartition | 'all' | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  /** 待确认恢复的备份载荷（用户选完文件后先校验，再二次确认是否覆盖本机数据） */
  const [restoreCandidate, setRestoreCandidate] = useState<BackupPayload | null>(null);
  /** 恢复执行中标记，避免重复点击 */
  const [restoring, setRestoring] = useState(false);
  /** 隐藏的备份文件选择框（「从备份恢复」入口触发） */
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  /** 回收站抽屉开关 */
  const [trashOpen, setTrashOpen] = useState(false);
  /** 启动期检查到的新版本（仅原生壳且未被忽略时有值，用于「关于锚点」红点与版本与更新卡） */
  const [availableVersion, setAvailableVersion] = useState<UpdateCheckResult | null>(null);
  /** 历史版本列表中展开的版本号（null 表示全部折叠） */
  const [expandedVersion, setExpandedVersion] = useState<string | null>(null);
  /** 「关于锚点」页底部「更多 · 历史版本」折叠入口是否展开（默认折叠，只突出当前版本 / 更新卡） */
  const [historyExpanded, setHistoryExpanded] = useState(false);
  /** 更新包下载调起状态：idle 空闲 / opening 正在调起系统下载 / opened 已调起（等待用户在通知栏安装） */
  const [updatePhase, setUpdatePhase] = useState<'idle' | 'opening' | 'opened'>('idle');
  /** 自动更新单次触发标记（同一次打开只自动下载一次，避免重复调起） */
  const autoStartGuardRef = useRef(false);

  // 每次打开：按调用方指定落点进入子页（默认主列表；启动自动更新直达「关于锚点」），并复位临时状态
  useEffect(() => {
    if (!open) return;
    setPage(initialMode === 'about' ? 'about' : null);
    setRestoreCandidate(null);
    setHistoryExpanded(false);
    setUpdatePhase('idle');
    autoStartGuardRef.current = false;
    if (initialUpdate) setAvailableVersion(initialUpdate);
    // 仅在开合切换时执行：落点 / 预置结果取打开那一刻的入参，后续手动切页不受影响
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /** 导出本机数据为 JSON 备份文件（不含 Gitee 令牌） */
  const handleExportBackup = () => {
    const payload = exportWorkspaceBackup();
    const fileName = buildBackupFileName();
    downloadTextFile(fileName, JSON.stringify(payload, null, 2));
    showToast(`已导出备份 ${fileName}（不含同步令牌）`);
  };

  /** 读取用户选择的备份文件并校验：合法则进入二次确认，非法直接提示错误 */
  const handlePickBackupFile = async (file: File | null | undefined) => {
    if (!file) return;
    const text = await file.text();
    const parsed = parseBackupText(text);
    if (!parsed.ok) {
      showToast(`无法恢复：${parsed.error}`, 'err');
      return;
    }
    setRestoreCandidate(parsed.payload);
  };

  /** 确认恢复：覆盖本机数据并进入待推送队列 */
  const handleConfirmRestore = async () => {
    if (!restoreCandidate || restoring) return;
    setRestoring(true);
    try {
      await importWorkspaceBackup(restoreCandidate);
      setRestoreCandidate(null);
      showToast('已从备份恢复，数据已进入待同步队列');
    } catch (err) {
      showToast(`恢复失败：${err instanceof Error ? err.message : String(err)}`, 'err');
    } finally {
      setRestoring(false);
    }
  };

  /** 刷新存储统计 */
  const refreshStats = useCallback(async () => {
    const [cache, runtime] = await Promise.all([getCacheStats(), getRuntimeCacheStats()]);
    setStats({ cache, runtime });
  }, []);

  // 静默检查更新：与 App 启动检查同口径（仅原生壳），失败不打扰用户；
  // 调用方已预置 initialUpdate 时直接复用结果，不再重复请求 GitHub API
  useEffect(() => {
    if (!native || initialUpdate) return;
    let cancelled = false;
    void checkForAppUpdate()
      .then((res) => {
        if (cancelled) return;
        if (!shouldShowUpdatePrompt({ available: res.available, version: res.version, ignoredVersion: readIgnoredUpdateVersion() })) {
          return;
        }
        setAvailableVersion(res);
      })
      .catch(() => {
        // 无网 / API 限流等失败静默处理
      });
    return () => {
      cancelled = true;
    };
  }, [native, initialUpdate]);

  // 每次打开设置时重新统计；打开期间同步更新会改变缓存，因此同时依赖 open 与 syncState.lastSyncAt
  useEffect(() => {
    if (!open) return;
    void refreshStats();
  }, [open, refreshStats, syncState.lastSyncAt]);

  /**
   * 调起新版本下载（原生壳经 Custom Tab / 系统浏览器下载 APK，完成后由通知栏拉起安装器）：
   * 当前下载已在调起中时直接忽略，避免连点重复打开；返回是否已成功调起。
   */
  const startUpdateDownload = async (info: UpdateCheckResult): Promise<boolean> => {
    if (updatePhase === 'opening') return false;
    const url = info.downloadUrl || info.htmlUrl;
    if (!url) {
      showToast('该版本暂无可用安装包，请到 Releases 页面手动下载', 'err');
      return false;
    }
    setUpdatePhase('opening');
    try {
      await openDownloadUrl(url);
      setUpdatePhase('opened');
      showToast(`已开始下载 v${info.version}，完成后在通知栏点击安装`, 'ok');
      return true;
    } catch (err) {
      setUpdatePhase('idle');
      showToast(`打开下载失败：${err instanceof Error ? err.message : String(err)}`, 'err');
      return false;
    }
  };

  // 启动自动更新：打开时已直达「关于锚点」且预置了新版本，则自动开始下载安装（每次打开只触发一次）
  useEffect(() => {
    if (!open || !autoStartUpdate || !native) return;
    if (autoStartGuardRef.current) return;
    const info = availableVersion ?? initialUpdate;
    if (!info || !info.available || !(info.downloadUrl || info.htmlUrl)) return;
    autoStartGuardRef.current = true;
    void startUpdateDownload(info);
    // 仅在「打开且预置结果就绪」时触发一次；后续手动点「下载并安装」走按钮回调
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, autoStartUpdate, native, availableVersion, initialUpdate]);

  /** 手动检查更新：有新版直接跳转下载，无新版给出提示 */
  const handleCheckUpdate = async () => {
    if (checking) return;
    setChecking(true);
    try {
      const res = await checkForAppUpdate();
      // 手动检查：不套用「忽略此版本」，只要高于当前版本就展示更新卡并引导下载
      if (!res.available) {
        showToast('当前已是最新版本');
        return;
      }
      // 检查到新版本同步到状态：更新卡立即展示「发现新版本」与下载进度区
      setAvailableVersion(res);
      setHistoryExpanded(false);
      await startUpdateDownload(res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '检查更新失败', 'err');
    } finally {
      setChecking(false);
    }
  };

  /** 清理单个缓存分区 */
  const clearPartition = async (part: CachePartition) => {
    if (busyPartition) return;
    setBusyPartition(part);
    try {
      let removed = 0;
      let bytes = 0;
      const keptDirty = stats?.cache.docs.dirtyCount ?? 0;
      if (part === 'docs') {
        const res = await clearDocCache();
        removed = res.removed;
        bytes = res.bytes;
      } else if (part === 'docBlobs') {
        const res = await clearDocBlobCache();
        removed = res.removed;
        bytes = res.bytes;
      } else if (part === 'assets') {
        const res = await clearAssetCache();
        removed = res.removed;
        bytes = res.bytes;
      } else {
        const res = await clearRuntimeCaches();
        removed = res.removed;
      }
      await refreshStats();
      if (part === 'docs' && keptDirty > 0) {
        showToast(`已清除 ${removed} 项（释放 ${formatBytes(bytes)}），保留 ${keptDirty} 篇未推送编辑`);
      } else if (part === 'runtime') {
        showToast(removed > 0 ? '已清除离线资源缓存，下次打开文件时按需重新下载' : '没有可清除的离线资源缓存');
      } else {
        showToast(removed > 0 ? `已清除 ${removed} 项（释放 ${formatBytes(bytes)}）` : '没有可清除的缓存');
      }
    } finally {
      setBusyPartition(null);
    }
  };

  /** 全部清除（保留未推送的本地编辑） */
  const clearAll = async () => {
    if (busyPartition) return;
    setBusyPartition('all');
    try {
      const [docsRes, blobsRes, assetsRes] = await Promise.all([
        clearDocCache(),
        clearDocBlobCache(),
        clearAssetCache(),
      ]);
      await clearRuntimeCaches();
      const removed = docsRes.removed + blobsRes.removed + assetsRes.removed;
      const bytes = docsRes.bytes + blobsRes.bytes + assetsRes.bytes;
      const keptDirty = stats?.cache.docs.dirtyCount ?? 0;
      await refreshStats();
      setConfirmAll(false);
      if (keptDirty > 0) {
        showToast(`已清除 ${removed} 项缓存（释放 ${formatBytes(bytes)}），保留 ${keptDirty} 篇未推送编辑`);
      } else {
        showToast(`已清除全部缓存（释放 ${formatBytes(bytes)}）`);
      }
    } finally {
      setBusyPartition(null);
    }
  };

  /** 分享应用链接：iOS 调起系统分享面板，不支持时回退复制链接 */
  const handleShare = async () => {
    const res = await shareAppLink();
    if (res.mode === 'copy') {
      showToast(res.ok ? '已复制分享链接，可粘贴给微信好友' : '复制失败，请检查剪贴板权限', res.ok ? 'ok' : 'err');
      return;
    }
    if (res.mode === 'share' && !res.ok) return; // 用户主动取消分享面板
    if (res.mode === 'fail') showToast('分享失败，请稍后重试', 'err');
  };

  /** 当前诗境的固有极性：仅「海月潮生」为 dynamic，其余十套各固定浅 / 深 */
  const skinPreset = getPoeticThemePreset(prefs.uiSkin);
  const skinFixed = skinPreset.polarity !== 'dynamic';
  /** 当前选中的深浅是否与固定诗境固有极性相反（此时实际使用通用海图色板渲染） */
  const themeAgainstSkin = skinFixed && skinPreset.polarity !== polarity;
  const themeDesc = themeAgainstSkin
    ? `已选${prefs.theme === 'dark' ? '深色' : '浅色'}，与固定诗境「${skinPreset.nameZh}」固有极性相反，当前改用通用海图色板渲染；切回「自动」可恢复该诗境原配色`
    : skinFixed
      ? `仅保存本机；固定诗境「${skinPreset.nameZh}」在「自动」下保持自身${skinPreset.polarity === 'dark' ? '深' : '浅'}色，选相反深浅会改用通用海图色板`
      : '浅色 / 深色 / 自动（跟随系统）';

  const selectTheme = (mode: ThemeMode) => {
    void updatePrefs({ theme: mode });
  };

  /**
   * 选择诗境皮肤：十套古典诗境各自只有一个固定浅 / 深纸墨色板，
   * 因此选中固定诗境时同步把深浅对齐到该诗境的固有极性，保证切换后配色立即可见；
   * 「海月潮生」则保留用户当前的浅 / 深 / 自动 选择。
   */
  const selectSkin = (skin: PoeticSkinId) => {
    const preset = getPoeticThemePreset(skin);
    if (preset.polarity === 'dynamic') {
      void updatePrefs({ uiSkin: skin });
      return;
    }
    void updatePrefs({ uiSkin: skin, theme: preset.polarity });
  };

  const configured = !!syncConfig.repo.trim() && !!syncConfig.token.trim();
  /** 回收站条数：已软删除（有 deletedAt）的待办与随手记数量 */
  const trashCount =
    workspace.tasks.filter((t) => !!t.deletedAt).length +
    workspace.notes.filter((n) => !!n.deletedAt).length;
  const total = stats ? totalBytes(stats) : null;
  const docsDirty = stats?.cache.docs.dirtyCount ?? 0;
  /** 是否还有「可清除」的缓存（脏文档会被保留，不计入可清除项） */
  const hasClearable = stats
    ? stats.cache.docs.count - stats.cache.docs.dirtyCount > 0 ||
      stats.cache.docBlobs.count > 0 ||
      stats.cache.assets.count > 0 ||
      stats.runtime.count > 0
    : false;

  /** 二级页标题映射 */
  const PAGE_TITLE: Record<Exclude<SettingPage, null>, string> = {
    theme: '主题设置',
    font: '字体设置',
    storage: '存储空间',
    about: '关于锚点',
  };

  return (
    <>
      {/* 设置全屏页：portal 挂到 body，固定在视口最上层（盖住底部悬浮栏）；顶部带安全区，
          内容区 .m-scroll 独立滚动并隐藏滚动条，避免底部抽屉圆角裁切标题行。 */}
      {open &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="设置"
            className="ap-fade-in"
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 50,
              display: 'flex',
              flexDirection: 'column',
              background: 'var(--canvas)',
              color: 'var(--text-1)',
              paddingTop: 'env(safe-area-inset-top, 0px)',
            }}
          >
            {page === null ? (
              <SheetHeader title="设置" onCancel={onClose} cancelText="关闭" />
            ) : (
              <SheetHeader
                title={PAGE_TITLE[page]}
                left={
                  <button
                    type="button"
                    onClick={() => setPage(null)}
                    className="m-iconbtn"
                    aria-label="返回"
                    title="返回"
                  >
                    <ChevronLeft size={18} strokeWidth={2.2} />
                  </button>
                }
                right={<span style={{ minWidth: 36 }} />}
              />
            )}

        <div
          className="m-scroll"
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '14px 16px calc(24px + env(safe-area-inset-bottom, 0px))',
            display: 'flex',
            flexDirection: 'column',
            gap: 18,
          }}
        >
          {/* ================= 分组主列表（iOS Inset Grouped 四组） ================= */}
          {page === null && (
            <>
              {/* 外观 */}
              <div>
                <SectionLabel>外观</SectionLabel>
                <GroupCard>
                  <NavRow
                    icon={<Palette size={17} strokeWidth={1.9} />}
                    tint="#D2AA6B"
                    title="主题设置"
                    value={`${THEME_MODE_LABEL[prefs.theme]} · ${skinPreset.nameZh}`}
                    onClick={() => setPage('theme')}
                  />
                  <NavRow
                    icon={<Type size={17} strokeWidth={1.9} />}
                    tint="#4A9BFF"
                    title="字体设置"
                    value={FONT_SCALE_LABEL[prefs.fontScale]}
                    onClick={() => setPage('font')}
                  />
                  <NavRow
                    icon={<Languages size={17} strokeWidth={1.9} />}
                    tint="#57C08A"
                    title="语言"
                    value={prefs.lang === 'en' ? 'English' : '简体中文'}
                    onClick={() => {
                      void updatePrefs({ lang: prefs.lang === 'en' ? 'zh' : 'en' });
                      showToast(prefs.lang === 'en' ? '已切换为简体中文' : 'Switched to English');
                    }}
                  />
                </GroupCard>
              </div>

              {/* 系统 */}
              <div>
                <SectionLabel>系统</SectionLabel>
                <GroupCard>
                  {/* 本地待办提醒：仅原生壳支持系统本地通知，PWA 环境直接给出说明 */}
                  <SwitchRow
                    icon={<Bell size={17} strokeWidth={1.9} />}
                    tint="#E0AE60"
                    title="本地待办提醒"
                    checked={!!prefs.remindersEnabled}
                    onChange={(next) => {
                      if (next && !native) {
                        showToast('网页端不支持系统本地通知，请使用 Android 原生端', 'err');
                        return;
                      }
                      void (async () => {
                        // 开启时先申请系统通知权限：未授权直接不落库，避免开关显示开而实际无提醒
                        if (next) {
                          const m = await import('@/services/reminders');
                          const perm = await m.requestReminderPermission();
                          if (perm !== 'granted') {
                            showToast('未授予通知权限，无法开启本地待办提醒', 'err');
                            return;
                          }
                        }
                        await updatePrefs({ remindersEnabled: next });
                        // 开关落库后立即全量重排：开启写入最新计划，关闭由重排内部清空队列
                        const m = await import('@/services/reminders');
                        await m.rescheduleReminders(
                          useWorkbench.getState().workspace.tasks,
                          useWorkbench.getState().prefs.lang,
                        );
                        tapHaptic();
                        showToast(next ? '已开启本地待办提醒' : '已关闭本地待办提醒');
                      })();
                    }}
                  />
                  <SwitchRow
                    icon={<Vibrate size={17} strokeWidth={1.9} />}
                    tint="#A98BD6"
                    title="触感反馈"
                    checked={prefs.hapticsEnabled !== false}
                    onChange={(next) => {
                      // 切换本身按目标值给一次触感：开启时能立刻感知，关闭时不震
                      tapHaptic(8, next);
                      void updatePrefs({ hapticsEnabled: next });
                    }}
                  />
                  <NavRow
                    icon={<Cloud size={17} strokeWidth={1.9} />}
                    tint="#6FA8DC"
                    title={`${syncProviderLabel} 同步设置`}
                    value={configured ? `${syncConfig.repo} · ${syncConfig.branch}` : '尚未配置'}
                    onClick={onOpenSync}
                    ariaLabel={`${syncProviderLabel} 同步设置`}
                  />
                </GroupCard>
              </div>

              {/* 数据 */}
              <div>
                <SectionLabel>数据</SectionLabel>
                <GroupCard>
                  <NavRow
                    icon={<Database size={17} strokeWidth={1.9} />}
                    tint="#8094A4"
                    title="存储空间"
                    value={total === null ? '…' : formatBytes(total)}
                    onClick={() => setPage('storage')}
                  />
                  {/* 回收站：软删除的待办与随手记可恢复或彻底删除 */}
                  <NavRow
                    icon={<RotateCcw size={17} strokeWidth={1.9} />}
                    tint="#EC7872"
                    title="回收站"
                    value={trashCount > 0 ? `${trashCount} 条` : '空'}
                    onClick={() => setTrashOpen(true)}
                    ariaLabel="回收站"
                  />
                  {/* 本地备份：导出为 JSON（不含令牌）；从备份恢复覆盖本机数据 */}
                  <NavRow
                    icon={<Download size={17} strokeWidth={1.9} />}
                    tint="#D2AA6B"
                    title="导出备份"
                    value="JSON · 不含令牌"
                    onClick={handleExportBackup}
                    ariaLabel="导出本地备份"
                  />
                  <NavRow
                    icon={<Upload size={17} strokeWidth={1.9} />}
                    tint="#D2AA6B"
                    title="从备份恢复"
                    value="覆盖本机数据"
                    onClick={() => backupInputRef.current?.click()}
                    ariaLabel="从备份文件恢复"
                  />
                  {/* 隐藏文件选择框：选择后交给 parseBackupText 校验，不合法直接报错不弹确认 */}
                  <input
                    ref={backupInputRef}
                    type="file"
                    accept="application/json,.json"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const file = e.target.files?.[0] ?? null;
                      // 清空 value 以便同一文件可再次选择
                      e.target.value = '';
                      void handlePickBackupFile(file);
                    }}
                  />
                </GroupCard>
              </div>

              {/* 关于：关于锚点与当前版本合并为单行，右侧显示版本号 + 有新版本时的红点 */}
              <div>
                <SectionLabel>关于</SectionLabel>
                <GroupCard>
                  <NavRow
                    icon={<Info size={17} strokeWidth={1.9} />}
                    tint="#8094A4"
                    title="关于锚点"
                    value={formatCurrentVersion()}
                    dot={!!availableVersion}
                    onClick={() => setPage('about')}
                    ariaLabel="关于锚点与版本信息"
                  />
                  {/* 仅 iOS 显示：调起系统分享面板，把 PWA 链接直接发给微信好友 */}
                  {showShare && (
                    <button
                      type="button"
                      onClick={() => void handleShare()}
                      className="m-irow ap-tap"
                    >
                      <span className="m-irow-ic" style={{ ['--ic' as string]: '#6FA8DC' } as React.CSSProperties}>
                        <Share2 size={17} strokeWidth={1.9} />
                      </span>
                      <b>分享给好友</b>
                      <em>发给微信好友</em>
                      <ChevronRight size={15} strokeWidth={2} style={{ color: 'var(--text-4)', flexShrink: 0 }} />
                    </button>
                  )}
                </GroupCard>
              </div>
            </>
          )}

          {/* ================= 主题设置 ================= */}
          {page === 'theme' && (
            <>
              <GroupCard>
                <SettingRow divider={false} stacked title="主题" desc={themeDesc}>
                  <Segmented<ThemeMode>
                    ariaLabel="主题"
                    value={prefs.theme}
                    options={THEME_OPTIONS}
                    onChange={selectTheme}
                    columns={3}
                  />
                </SettingRow>

                {/* 诗境皮肤（11 套） */}
                <SettingRow stacked title="诗境皮肤" desc="与 PC 端一致，共 11 套">
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 6 }}>
                    {POETIC_THEMES.map((preset) => {
                      const active = prefs.uiSkin === preset.id;
                      const dark =
                        preset.polarity === 'dark' ||
                        (preset.polarity === 'dynamic' && polarity === 'dark');
                      const bg = dark ? preset.canvasBgDark : preset.canvasBg;
                      const cardBg = dark ? preset.surfaceBgDark : preset.surfaceBg;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => selectSkin(preset.id)}
                          style={{
                            border: active ? '1.5px solid var(--accent)' : '1px solid var(--hairline)',
                            background: 'var(--bg-subtle)',
                            borderRadius: 10,
                            padding: 6,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 7,
                            cursor: 'pointer',
                            textAlign: 'left',
                            minWidth: 0,
                          }}
                        >
                          <span
                            style={{
                              width: 26,
                              height: 26,
                              borderRadius: 8,
                              background: bg,
                              border: '1px solid var(--hairline)',
                              display: 'grid',
                              placeItems: 'center',
                              flexShrink: 0,
                            }}
                          >
                            <span
                              style={{
                                width: 10,
                                height: 10,
                                borderRadius: 3,
                                background: cardBg,
                                border: `1px solid ${preset.accent}`,
                              }}
                            />
                          </span>
                          <span
                            style={{
                              flex: 1,
                              minWidth: 0,
                              fontSize: 'calc(12px * var(--fs))',
                              fontWeight: active ? 700 : 500,
                              color: active ? 'var(--accent)' : 'var(--text-2)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {preset.nameZh}
                          </span>
                          {active && (
                            <Check size={13} strokeWidth={2.4} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </SettingRow>

                {/* 强调色 */}
                <SettingRow title="强调色" desc="所有诗境皮肤均生效">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, paddingRight: 2 }}>
                    {ACCENTS.map((a) => {
                      const active = prefs.uiAccent === a.key;
                      return (
                        <button
                          key={a.key}
                          type="button"
                          title={a.label}
                          aria-label={a.label}
                          aria-pressed={active}
                          onClick={() => void updatePrefs({ uiAccent: a.key })}
                          style={{
                            width: 26,
                            height: 26,
                            borderRadius: '50%',
                            border: 0,
                            background: a.swatch,
                            outline: active ? '2px solid var(--text-1)' : 'none',
                            outlineOffset: 2,
                            cursor: 'pointer',
                            padding: 0,
                          }}
                        />
                      );
                    })}
                  </div>
                </SettingRow>
              </GroupCard>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 6,
                  fontSize: 'calc(11px * var(--fs))',
                  color: 'var(--text-3)',
                  lineHeight: 1.55,
                }}
              >
                <Check size={13} strokeWidth={2} style={{ flexShrink: 0, color: 'var(--accent)', marginTop: 2 }} />
                <span>主题、诗境皮肤与强调色仅保存在本机，不随同步写入仓库。</span>
              </div>
            </>
          )}

          {/* ================= 字体设置 ================= */}
          {page === 'font' && (
            <GroupCard>
              <SettingRow divider={false} title="字号" desc="小 / 正常 / 大 / 超大 四档">
                <Segmented<FontScale>
                  ariaLabel="字号"
                  value={prefs.fontScale}
                  options={FONT_SCALES.map((scale) => ({ key: scale, label: FONT_SCALE_LABEL[scale] }))}
                  onChange={(scale) => void updatePrefs({ fontScale: scale })}
                  columns={4}
                />
              </SettingRow>
              <SettingRow title="预览" desc="当前字号下的正文效果">
                <span style={{ fontSize: 'calc(13px * var(--fs))', color: 'var(--text-2)' }}>
                  锚点 · 记录每一天
                </span>
              </SettingRow>
            </GroupCard>
          )}

          {/* ================= 存储空间 ================= */}
          {page === 'storage' && (
            <>
              <GroupCard>
                <div
                  style={{
                    padding: '12px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                  }}
                >
                  <span
                    className="ap-din"
                    style={{ fontSize: 'calc(22px * var(--fs))', fontWeight: 700, color: 'var(--text-1)' }}
                  >
                    {total === null ? '…' : formatBytes(total)}
                  </span>
                  <button
                    type="button"
                    disabled={total === null || !hasClearable || busyPartition !== null}
                    onClick={() => setConfirmAll(true)}
                    className="ap-tap"
                    style={{
                      flexShrink: 0,
                      padding: '8px 16px',
                      borderRadius: 999,
                      border: 0,
                      background: 'var(--text-1)',
                      color: 'var(--canvas)',
                      fontSize: 'calc(12.5px * var(--fs))',
                      fontWeight: 700,
                      cursor: total === null || !hasClearable ? 'default' : 'pointer',
                      opacity: total === null || !hasClearable ? 0.45 : 1,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    {busyPartition === 'all' && <Loader2 size={13} strokeWidth={2.2} className="ap-spin" />}
                    全部清除
                  </button>
                </div>
                <StorageRow
                  icon={<FileText size={16} strokeWidth={1.9} />}
                  title="知识库文档缓存"
                  size={stats ? formatBytes(stats.cache.docs.bytes) : '…'}
                  desc={
                    docsDirty > 0
                      ? `Markdown / HTML 正文缓存（${stats?.cache.docs.count ?? 0} 篇），其中 ${docsDirty} 篇有未推送的本地编辑将被保留；清除后再次打开会从远端重新读取。`
                      : 'Markdown / HTML 正文缓存，清除后不影响正常使用；再次打开文档时从远端按需重新读取。'
                  }
                  disabled={!stats || stats.cache.docs.count === 0}
                  busy={busyPartition === 'docs'}
                  onClear={() => void clearPartition('docs')}
                />
                <StorageRow
                  icon={<Database size={16} strokeWidth={1.9} />}
                  title="PDF 文档缓存"
                  size={stats ? formatBytes(stats.cache.docBlobs.bytes) : '…'}
                  desc="已浏览 PDF 的本地二进制缓存，通常是占用大头；清除后下次打开 PDF 时需重新下载。"
                  disabled={!stats || stats.cache.docBlobs.count === 0}
                  busy={busyPartition === 'docBlobs'}
                  onClear={() => void clearPartition('docBlobs')}
                />
                <StorageRow
                  icon={<ImageIcon size={16} strokeWidth={1.9} />}
                  title="图片附件缓存"
                  size={stats ? formatBytes(stats.cache.assets.bytes) : '…'}
                  desc="知识库图片与附件缓存；清除后再次查看图片时按需重新下载，不影响远端文件。"
                  disabled={!stats || stats.cache.assets.count === 0}
                  busy={busyPartition === 'assets'}
                  onClear={() => void clearPartition('assets')}
                />
                <StorageRow
                  icon={<Trash2 size={16} strokeWidth={1.9} />}
                  title="离线资源缓存"
                  size={stats ? formatBytes(stats.runtime.bytes) : '…'}
                  desc="PDF 中文字体等运行时资源缓存（共 168 个字体映射文件）；清除后下次打开 PDF 时按需重新下载。"
                  disabled={!stats || stats.runtime.count === 0}
                  busy={busyPartition === 'runtime'}
                  onClear={() => void clearPartition('runtime')}
                />
              </GroupCard>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 6,
                  fontSize: 'calc(11px * var(--fs))',
                  color: 'var(--text-3)',
                  lineHeight: 1.55,
                }}
              >
                <Check size={13} strokeWidth={2} style={{ flexShrink: 0, color: 'var(--accent)', marginTop: 2 }} />
                <span>
                  清除缓存不影响 {syncProviderLabel} 仓库与 PC 端数据，也不会删除待办、随手记与同步配置；若要连令牌一起清除，请到「同步设置
                  — 危险操作」。
                </span>
              </div>
            </>
          )}

          {/* ================= 关于锚点 ================= */}
          {page === 'about' && (
            <>
              {/* 品牌头：真实应用图标 + 名称 + 当前版本 */}
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 6,
                  padding: '14px 0 18px',
                }}
              >
                <img
                  src="/app-icon.png"
                  alt="Anchor 锚点"
                  width={72}
                  height={72}
                  style={{
                    width: 72,
                    height: 72,
                    borderRadius: 18,
                    display: 'block',
                    boxShadow: '0 8px 22px rgba(0, 0, 0, 0.22)',
                  }}
                />
                <b style={{ fontSize: 'calc(16px * var(--fs))', fontWeight: 700, color: 'var(--text-1)' }}>
                  Anchor 锚点
                </b>
                <span style={{ fontSize: 'calc(12.5px * var(--fs))', color: 'var(--text-3)' }}>
                  v{versionNumber}
                </span>
              </div>

              <div>
                <SectionLabel>版本与更新</SectionLabel>
                {availableVersion ? (
                  <>
                    <div
                      style={{
                        marginTop: 2,
                        background: 'var(--accent-soft)',
                        border: '1px solid var(--accent)',
                        borderRadius: 14,
                        padding: '13px 14px',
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
                        <b style={{ fontSize: 'calc(13.5px * var(--fs))', fontWeight: 700, color: 'var(--text-1)' }}>
                          发现新版本 v{availableVersion.version}
                        </b>
                        <span
                          style={{
                            marginLeft: 'auto',
                            fontSize: 'calc(10.5px * var(--fs))',
                            fontWeight: 600,
                            color: 'var(--accent)',
                            border: '1px solid var(--accent)',
                            borderRadius: 7,
                            padding: '1px 7px',
                          }}
                        >
                          建议更新
                        </span>
                      </div>
                      {!!availableVersion.body && (
                        <div
                          style={{
                            fontSize: 'calc(12px * var(--fs))',
                            color: 'var(--text-2)',
                            lineHeight: 1.6,
                            marginTop: 6,
                            whiteSpace: 'pre-wrap',
                          }}
                        >
                          {availableVersion.body.slice(0, 400)}
                        </div>
                      )}
                      {/* 下载进度区：自动更新 / 点击下载后展示流动进度条与状态说明 */}
                      {updatePhase !== 'idle' && (
                        <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <div
                            className="m-update-bar"
                            role="progressbar"
                            aria-label="正在下载新版本安装包"
                            aria-valuetext={updatePhase === 'opening' ? '正在调起下载' : '已开始下载'}
                          >
                            <i />
                          </div>
                          <span style={{ fontSize: 'calc(11.5px * var(--fs))', color: 'var(--text-2)', lineHeight: 1.5 }}>
                            {updatePhase === 'opening'
                              ? '正在打开下载通道…'
                              : '已开始下载，完成后在通知栏点击安装即可覆盖升级，本机数据不会丢失'}
                          </span>
                        </div>
                      )}
                      <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
                        <button
                          type="button"
                          className="ap-tap"
                          onClick={() => void handleCheckUpdate()}
                          disabled={checking || updatePhase === 'opening'}
                          style={{
                            flex: 1,
                            padding: '9px 12px',
                            borderRadius: 11,
                            border: '0.5px solid var(--line)',
                            background: 'var(--surface)',
                            color: 'var(--text-1)',
                            fontSize: 'calc(12.5px * var(--fs))',
                            fontWeight: 600,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 5,
                            cursor: checking ? 'default' : 'pointer',
                            opacity: checking || updatePhase === 'opening' ? 0.6 : 1,
                          }}
                        >
                          <RefreshCw size={13} strokeWidth={2} className={checking ? 'ap-spin' : undefined} />
                          {checking ? '检查中' : '检查更新'}
                        </button>
                        <button
                          type="button"
                          className="ap-tap"
                          onClick={() => void startUpdateDownload(availableVersion)}
                          disabled={updatePhase === 'opening'}
                          style={{
                            flex: 1,
                            padding: '9px 12px',
                            borderRadius: 11,
                            border: 0,
                            background: 'var(--accent)',
                            color: 'var(--accent-ink)',
                            fontSize: 'calc(12.5px * var(--fs))',
                            fontWeight: 700,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 5,
                            cursor: updatePhase === 'opening' ? 'default' : 'pointer',
                            opacity: updatePhase === 'opening' ? 0.72 : 1,
                          }}
                        >
                          {updatePhase === 'opening' ? (
                            <Loader2 size={13} strokeWidth={2.2} className="ap-spin" />
                          ) : (
                            <Download size={13} strokeWidth={2.2} />
                          )}
                          {updatePhase === 'opening' ? '下载中…' : updatePhase === 'opened' ? '重新打开下载' : '下载并安装'}
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <GroupCard>
                      {/* 当前版本：只展示版本号与当前版本标题，不铺开说明文案 */}
                      <SettingRow divider={false} title="当前版本" desc={currentChangelog ? currentChangelog.title : '与 PC 端数据互通'}>
                        <span
                          className="ap-din"
                          style={{ fontSize: 'calc(13px * var(--fs))', fontWeight: 700, color: 'var(--text-1)' }}
                        >
                          {formatCurrentVersion()}
                        </span>
                      </SettingRow>
                      {/* 最新版本：原生端可立即检查并下载，PWA 由 Service Worker 自动更新 */}
                      <SettingRow
                        title="最新版本"
                        desc={native ? '从 GitHub Releases 检查并下载安装包覆盖安装' : 'PWA 自动更新，重开或下拉刷新即可'}
                      >
                        {native ? (
                          <button
                            type="button"
                            onClick={() => void handleCheckUpdate()}
                            disabled={checking}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 5,
                              border: '0.5px solid var(--line)',
                              background: 'var(--bg-subtle)',
                              borderRadius: 999,
                              padding: '7px 12px',
                              fontSize: 'calc(12px * var(--fs))',
                              fontWeight: 600,
                              color: 'var(--text-1)',
                              cursor: checking ? 'default' : 'pointer',
                              opacity: checking ? 0.6 : 1,
                            }}
                          >
                            <RefreshCw size={12} strokeWidth={2} className={checking ? 'ap-spin' : undefined} />
                            {checking ? '检查中' : '检查更新'}
                          </button>
                        ) : (
                          <span style={{ fontSize: 'calc(12px * var(--fs))', color: 'var(--text-3)' }}>自动</span>
                        )}
                      </SettingRow>
                    </GroupCard>
                  </>
                )}
              </div>

              {/* 历史版本入口：默认折叠为一行不显眼的小字按钮，展开后才渲染版本列表（当前版本带圆点、可逐条展开） */}
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <button
                  type="button"
                  className="ap-tap"
                  onClick={() => {
                    setHistoryExpanded((v) => !v);
                    // 收起时同步清掉单条展开态，下次展开保持「当前版本默认折叠」的初始观感
                    if (historyExpanded) setExpandedVersion(null);
                  }}
                  aria-expanded={historyExpanded}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 3,
                    padding: '6px 10px',
                    borderRadius: 10,
                    fontSize: 'calc(11.5px * var(--fs))',
                    fontWeight: 500,
                    color: 'var(--text-4)',
                    cursor: 'pointer',
                  }}
                >
                  {historyExpanded ? '收起 · 历史版本' : '更多 · 历史版本'}
                  {historyExpanded ? <ChevronUp size={13} strokeWidth={2} /> : <ChevronDown size={13} strokeWidth={2} />}
                </button>
                {historyExpanded && (
                  <div style={{ width: '100%' }}>
                    <SectionLabel>历史版本</SectionLabel>
                    {CHANGELOG.map((entry) => {
                  const isCurrent = entry.version === versionNumber;
                  const open = expandedVersion === entry.version;
                  return (
                    <div key={entry.version} style={{ marginBottom: 10 }}>
                      <button
                        type="button"
                        className="m-igroup ap-tap"
                        onClick={() => setExpandedVersion((prev) => (prev === entry.version ? null : entry.version))}
                        aria-expanded={open}
                        style={{
                          width: '100%',
                          padding: '12px 13px',
                          textAlign: 'left',
                          cursor: 'pointer',
                          border: 0,
                          background: 'var(--card-grad)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                        }}
                      >
                        {isCurrent && (
                          <i
                            style={{
                              width: 7,
                              height: 7,
                              borderRadius: '50%',
                              background: 'var(--accent)',
                              display: 'inline-block',
                              flexShrink: 0,
                            }}
                          />
                        )}
                        <b
                          className="ap-din"
                          style={{ fontSize: 'calc(13px * var(--fs))', fontWeight: 700, color: 'var(--text-1)' }}
                        >
                          {entry.version}
                        </b>
                        <span style={{ fontSize: 'calc(11.5px * var(--fs))', color: 'var(--text-3)' }}>
                          {isCurrent ? `当前版本 · ${entry.date}` : entry.date}
                        </span>
                        <ChevronRight
                          size={14}
                          strokeWidth={2}
                          style={{
                            marginLeft: 'auto',
                            color: 'var(--text-4)',
                            transform: open ? 'rotate(90deg)' : 'none',
                            transition: 'transform 160ms ease',
                          }}
                        />
                      </button>
                      {open && (
                        <div
                          style={{
                            padding: '12px 13px 4px',
                            border: '1px solid var(--hairline-soft)',
                            borderTop: 0,
                            borderRadius: '0 0 14px 14px',
                            background: 'var(--card-grad)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 8,
                          }}
                        >
                          <span
                            style={{
                              fontSize: 'calc(13px * var(--fs))',
                              fontWeight: 600,
                              color: 'var(--text-1)',
                            }}
                          >
                            {entry.title}
                          </span>
                          {entry.items.map((item, i) => {
                            const tone =
                              item.type === 'feat'
                                ? { bg: 'var(--accent-soft)', fg: 'var(--accent)' }
                                : item.type === 'fix'
                                  ? { bg: 'var(--status-red-soft)', fg: 'var(--status-red)' }
                                  : { bg: 'var(--bg-subtle)', fg: 'var(--text-2)' };
                            return (
                              <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                                <span
                                  style={{
                                    flexShrink: 0,
                                    marginTop: 1,
                                    padding: '1px 6px',
                                    borderRadius: 6,
                                    background: tone.bg,
                                    color: tone.fg,
                                    fontSize: 'calc(10.5px * var(--fs))',
                                    fontWeight: 600,
                                  }}
                                >
                                  {CHANGELOG_TYPE_LABEL[item.type]}
                                </span>
                                <span
                                  style={{
                                    fontSize: 'calc(12px * var(--fs))',
                                    lineHeight: 1.6,
                                    color: 'var(--text-2)',
                                  }}
                                >
                                  {item.text}
                                </span>
                              </div>
                            );
                          })}
                          <div style={{ height: 8 }} />
                        </div>
                      )}
                    </div>
                  );
                })}
                  </div>
                )}
              </div>

              <div
                style={{
                  fontSize: 'calc(11.5px * var(--fs))',
                  color: 'var(--text-3)',
                  marginTop: 2,
                  textAlign: 'center',
                }}
              >
                © 2026 Anchor · 与 PC 端 v1.8.3 数据互通
              </div>
            </>
          )}

        </div>

            {/* 确认弹窗放在全屏页容器内，绝对定位（inset:0）正好覆盖整页 */}
            <ConfirmDialog
              open={confirmAll}
              title="清除全部本地缓存？"
              message={
                docsDirty > 0
                  ? `将清除知识库正文、PDF、图片附件与离线资源缓存，并保留 ${docsDirty} 篇尚未推送的本地编辑。不影响 ${syncProviderLabel} 仓库与 PC 端数据，清除后文件在下次打开时按需重新下载。`
                  : `将清除知识库正文、PDF、图片附件与离线资源缓存。不影响 ${syncProviderLabel} 仓库与 PC 端数据，清除后文件在下次打开时按需重新下载。`
              }
              confirmText="确认清除"
              danger
              onConfirm={() => void clearAll()}
              onCancel={() => setConfirmAll(false)}
            />

            {/* 从备份恢复二次确认：明确说明覆盖范围与本机现状的差异 */}
            <ConfirmDialog
              open={!!restoreCandidate}
              title="从备份恢复本机数据？"
              message={
                restoreCandidate
                  ? `将用备份（导出于 ${restoreCandidate.exportedAt || '未知时间'}）覆盖当前本机的待办、项目、随手记与偏好设置。${syncProviderLabel} 仓库与已同步的远端内容不受影响；恢复后本机数据会标记为待推送。${syncProviderLabel} 令牌不在备份中，无需重配。`
                  : ''
              }
              confirmText={restoring ? '正在恢复…' : '确认覆盖恢复'}
              danger
              onConfirm={() => void handleConfirmRestore()}
              onCancel={() => {
                if (restoring) return;
                setRestoreCandidate(null);
              }}
            />
          </div>,
          document.body,
        )}

      {/* 回收站抽屉：打开期间保留设置页；关闭后回到设置主列表 */}
      <TrashSheet open={trashOpen} onClose={() => setTrashOpen(false)} />
    </>
  );
}
