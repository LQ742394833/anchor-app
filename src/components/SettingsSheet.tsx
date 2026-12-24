import { useCallback, useEffect, useState } from 'react';
import { Check, Cloud, Database, FileText, Image as ImageIcon, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import type { AccentColor, PoeticSkinId, ThemeMode } from '@/domain/types';
import type { FontScale } from '@/app-types';
import { FONT_SCALE_LABEL } from '@/app-types';
import { POETIC_THEMES, getPoeticThemePreset } from '@/domain/poeticThemes';
import { useWorkbench } from '@/store/workbench';
import { BottomSheet, SheetHeader } from '@/components/sheet';
import { ConfirmDialog } from '@/components/ConfirmDialog';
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
  isNativeShell,
  openDownloadUrl,
  shouldShowUpdatePrompt,
} from '@/services/updater';

/** 字号档位顺序（小 → 超大） */
const FONT_SCALES: ReadonlyArray<FontScale> = ['sm', 'md', 'lg', 'xl'];

/** 主题选项：浅色 / 深色 / 跟随系统 */
const THEME_OPTIONS: ReadonlyArray<{ key: ThemeMode; label: string }> = [
  { key: 'light', label: '浅色' },
  { key: 'dark', label: '深色' },
  { key: 'system', label: '自动' },
];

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

/** 统计四类缓存的总占用字节数 */
function totalBytes(stats: StorageStats): number {
  return (
    stats.cache.docs.bytes +
    stats.cache.docBlobs.bytes +
    stats.cache.assets.bytes +
    stats.runtime.bytes
  );
}

/** 设置分组：标题 + 圆角卡片容器（组内行用细分割线隔开） */
function SettingGroup(props: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  const { title, hint, children } = props;
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'baseline',
          justifyContent: 'space-between',
          gap: 8,
          paddingLeft: 2,
        }}
      >
        <span style={{ fontSize: 'calc(12px * var(--fs))', fontWeight: 700, color: 'var(--text-2)' }}>
          {title}
        </span>
        {hint && (
          <span style={{ fontSize: 'calc(11px * var(--fs))', color: 'var(--text-3)' }}>{hint}</span>
        )}
      </div>
      <div
        className="ap-card"
        style={{ padding: '0 14px', boxShadow: 'none', display: 'flex', flexDirection: 'column' }}
      >
        {children}
      </div>
    </section>
  );
}

/** 设置行：左侧标题（可带说明），右侧控件；行与行之间由上方细线分隔 */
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
        padding: '12px 0',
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
        padding: '12px 0',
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
 * 设置抽屉：顶栏右侧「设置」入口的全部内容，按分组组织：
 * 1. 主题设置：浅色 / 深色 / 自动切换、11 套诗境皮肤、5 档强调色；
 * 2. 字体设置：4 档字号缩放；
 * 3. 数据存储：Gitee 同步设置入口与当前连接摘要；
 * 4. 存储空间：总占用 + 全部清除 + 四类缓存分区清理（保留未推送的本地编辑）；
 * 5. 版本与更新（页脚）。
 *
 * 协作对象：`useWorkbench` 的 prefs / updatePrefs / syncConfig；App 负责开合与打开 SyncSheet。
 */
export function SettingsSheet(props: {
  open: boolean;
  onClose: () => void;
  /** 当前生效的明暗极性（固定诗境时用于预览卡与提示） */
  polarity: 'light' | 'dark';
  /** 打开 Gitee 同步设置抽屉 */
  onOpenSync: () => void;
}) {
  const { open, onClose, polarity, onOpenSync } = props;
  const prefs = useWorkbench((s) => s.prefs);
  const updatePrefs = useWorkbench((s) => s.updatePrefs);
  const syncConfig = useWorkbench((s) => s.syncConfig);
  const syncState = useWorkbench((s) => s.syncState);
  const showToast = useWorkbench((s) => s.showToast);
  const native = isNativeShell();

  const [checking, setChecking] = useState(false);
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [busyPartition, setBusyPartition] = useState<CachePartition | 'all' | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);

  /** 刷新存储统计 */
  const refreshStats = useCallback(async () => {
    const [cache, runtime] = await Promise.all([getCacheStats(), getRuntimeCacheStats()]);
    setStats({ cache, runtime });
  }, []);

  // 每次打开设置时重新统计；打开期间同步更新会改变缓存，因此同时依赖 open 与 syncState.lastSyncAt
  useEffect(() => {
    if (!open) return;
    void refreshStats();
  }, [open, refreshStats, syncState.lastSyncAt]);

  /** 手动检查更新：有新版直接跳转下载，无新版给出提示 */
  const handleCheckUpdate = async () => {
    if (checking) return;
    setChecking(true);
    try {
      const res = await checkForAppUpdate();
      if (!shouldShowUpdatePrompt({ available: res.available, version: res.version })) {
        showToast('当前已是最新版本');
        return;
      }
      const url = res.downloadUrl || res.htmlUrl;
      showToast(`发现新版本 v${res.version}，正在打开下载…`);
      await openDownloadUrl(url);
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
  const total = stats ? totalBytes(stats) : null;
  const docsDirty = stats?.cache.docs.dirtyCount ?? 0;
  /** 是否还有「可清除」的缓存（脏文档会被保留，不计入可清除项） */
  const hasClearable = stats
    ? stats.cache.docs.count - stats.cache.docs.dirtyCount > 0 ||
      stats.cache.docBlobs.count > 0 ||
      stats.cache.assets.count > 0 ||
      stats.runtime.count > 0
    : false;

  return (
    <>
      <BottomSheet open={open} onClose={onClose} maxHeight="92%" label="设置">
        <SheetHeader title="设置" onCancel={onClose} cancelText="关闭" />
        <div
          className="m-scroll"
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '14px 16px 24px',
            display: 'flex',
            flexDirection: 'column',
            gap: 18,
          }}
        >
          {/* ================= 主题设置 ================= */}
          <SettingGroup title="主题设置" hint="仅保存在本机，不随同步写入仓库">
            {/* 明暗三态：浅色 / 深色 / 自动 */}
            <SettingRow
              divider={false}
              stacked
              title="主题"
              desc={themeDesc}
            >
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
                    preset.polarity === 'dark' || (preset.polarity === 'dynamic' && polarity === 'dark');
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
          </SettingGroup>

          {/* ================= 字体设置 ================= */}
          <SettingGroup title="字体设置" hint="正文与列表整体缩放">
            <SettingRow divider={false} title="字号" desc="小 / 正常 / 大 / 超大 四档">
              <Segmented<FontScale>
                ariaLabel="字号"
                value={prefs.fontScale}
                options={FONT_SCALES.map((scale) => ({ key: scale, label: FONT_SCALE_LABEL[scale] }))}
                onChange={(scale) => void updatePrefs({ fontScale: scale })}
                columns={4}
              />
            </SettingRow>
          </SettingGroup>

          {/* ================= 数据存储（同步） ================= */}
          <SettingGroup title="数据存储" hint="仓库与本地数据">
            <button
              type="button"
              onClick={onOpenSync}
              className="ap-tap"
              style={{
                width: '100%',
                padding: '12px 0',
                border: 0,
                background: 'transparent',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                textAlign: 'left',
                cursor: 'pointer',
                color: 'var(--text-1)',
              }}
            >
              <span
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 9,
                  display: 'grid',
                  placeItems: 'center',
                  background: 'var(--accent-soft)',
                  color: 'var(--accent)',
                  flexShrink: 0,
                }}
              >
                <Cloud size={17} strokeWidth={1.9} />
              </span>
              <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontSize: 'calc(13px * var(--fs))', fontWeight: 600 }}>Gitee 同步设置</span>
                <span
                  style={{
                    fontSize: 'calc(11px * var(--fs))',
                    color: 'var(--text-3)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {configured
                    ? `${syncConfig.repo} · ${syncConfig.branch} · ${syncState.lastSyncAt ? '已同步' : '尚未同步'}`
                    : '尚未配置仓库与私人令牌，点击配置'}
                </span>
              </span>
              <span style={{ fontSize: 'calc(12px * var(--fs))', color: 'var(--text-3)', flexShrink: 0 }}>
                管理 ›
              </span>
            </button>
          </SettingGroup>

          {/* ================= 存储空间 ================= */}
          <SettingGroup title="存储空间" hint="清除缓存不影响远端数据">
            <div
              style={{
                padding: '12px 0',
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
          </SettingGroup>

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
              清除缓存不影响 Gitee 仓库与 PC 端数据，也不会删除待办、随手记与同步配置；若要连令牌一起清除，请到「Gitee
              同步设置 — 危险操作」。
            </span>
          </div>

          {/* ================= 版本与更新 ================= */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              fontSize: 'calc(11px * var(--fs))',
              color: 'var(--text-3)',
              borderTop: '0.5px solid var(--hairline-soft)',
              paddingTop: 10,
            }}
          >
            <span>当前版本 {formatCurrentVersion()}</span>
            {native && (
              <button
                type="button"
                onClick={() => void handleCheckUpdate()}
                disabled={checking}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  border: '0.5px solid var(--hairline)',
                  background: 'transparent',
                  borderRadius: 9,
                  padding: '4px 8px',
                  fontSize: 'calc(11px * var(--fs))',
                  fontWeight: 600,
                  color: 'var(--text-2)',
                  cursor: checking ? 'default' : 'pointer',
                  opacity: checking ? 0.6 : 1,
                }}
              >
                <RefreshCw size={12} strokeWidth={2} className={checking ? 'ap-spin' : undefined} />
                {checking ? '检查中' : '检查更新'}
              </button>
            )}
          </div>
        </div>
      </BottomSheet>

      <ConfirmDialog
        open={confirmAll}
        title="清除全部本地缓存？"
        message={
          docsDirty > 0
            ? `将清除知识库正文、PDF、图片附件与离线资源缓存，并保留 ${docsDirty} 篇尚未推送的本地编辑。不影响 Gitee 仓库与 PC 端数据，清除后文件在下次打开时按需重新下载。`
            : '将清除知识库正文、PDF、图片附件与离线资源缓存。不影响 Gitee 仓库与 PC 端数据，清除后文件在下次打开时按需重新下载。'
        }
        confirmText="确认清除"
        danger
        onConfirm={() => void clearAll()}
        onCancel={() => setConfirmAll(false)}
      />
    </>
  );
}
