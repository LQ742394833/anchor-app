import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BarChart3,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Lightbulb,
  RefreshCw,
  Search,
  Settings,
} from 'lucide-react';
import type { Note, Task, TaskStatus } from '@/domain/types';
import type { MobileTab, TaskListFilter, TaskSubView } from '@/app-types';
import { msUntilNextMidnight, currentToday } from '@/lib/time';
import { applyPrefsToRoot } from '@/lib/theme';
import { installAutoSyncListeners, triggerAutoSync } from '@/sync/manager';
import { useSyncIndicator, useWorkbench } from '@/store/workbench';
import { TasksTab } from '@/tabs/TasksTab';
import { ScheduleTab } from '@/tabs/ScheduleTab';
import { KnowledgeTab } from '@/tabs/KnowledgeTab';
import { NotesTab } from '@/tabs/NotesTab';
import { ReviewTab } from '@/tabs/ReviewTab';
import { TaskEditorDrawer, type TaskEditorDefaults } from '@/components/TaskEditorDrawer';
import { NoteEditorDrawer } from '@/components/NoteEditorDrawer';
import { SyncSheet } from '@/components/SyncSheet';
import { SearchSheet } from '@/components/SearchSheet';
import { SettingsSheet } from '@/components/SettingsSheet';
import { Toast } from '@/components/Toast';
import { UpdateBanner } from '@/components/UpdateBanner';
import { DailyDigestSheet } from '@/components/DailyDigestSheet';
import { buildDailyDigest } from '@/domain/digest';
import {
  checkForAppUpdate,
  isNativeShell,
  readIgnoredUpdateVersion,
  shouldShowUpdatePrompt,
  writeIgnoredUpdateVersion,
  type UpdateCheckResult,
} from '@/services/updater';

/** localStorage 键：记录「今日摘要」上次弹出的日期（本机私有，不入 Git、不产生同步脏分片） */
const DIGEST_SHOWN_KEY = 'anchor_digest_shown_v1';

/** 底部导航页签元数据（图标与 PC 端一致） */
const TAB_META: ReadonlyArray<{
  key: MobileTab;
  label: string;
  Icon: typeof CheckCircle2;
}> = [
  { key: 'tasks', label: '待办', Icon: CheckCircle2 },
  { key: 'schedule', label: '日程', Icon: CalendarDays },
  { key: 'knowledge', label: '知识库', Icon: BookOpen },
  { key: 'notes', label: '随手记', Icon: Lightbulb },
  { key: 'review', label: '复盘', Icon: BarChart3 },
];

/** 顶栏图标按钮（40×40 触控区） */
function HeaderIconButton(props: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      onClick={props.onClick}
      disabled={props.disabled}
      style={{
        width: 40,
        height: 40,
        border: 0,
        background: 'transparent',
        borderRadius: 10,
        display: 'grid',
        placeItems: 'center',
        color: 'var(--text-2)',
        cursor: props.disabled ? 'default' : 'pointer',
        opacity: props.disabled ? 0.45 : 1,
        flexShrink: 0,
      }}
    >
      {props.children}
    </button>
  );
}

/**
 * 移动端应用外壳：
 * - 首屏 hydrate IndexedDB，应用偏好（诗境 / 深浅 / 强调色）到根节点；
 * - 顶栏（页签图标随 tab 切换 + 同步状态点 + 搜索 / 立即同步 / 设置）；
 * - 五等分底部滑块导航；
 * - 全局浮层：待办编辑、随手记编辑、同步设置、全局搜索、Toast；
 * - 跨午夜自动刷新「今天」，回到前台 / 联网自动拉取。
 */
export function App() {
  const hydrate = useWorkbench((s) => s.hydrate);
  const hydrated = useWorkbench((s) => s.hydrated);
  const loadError = useWorkbench((s) => s.loadError);
  const prefs = useWorkbench((s) => s.prefs);
  const syncNow = useWorkbench((s) => s.syncNow);
  const syncing = useWorkbench((s) => s.syncing);
  const showToast = useWorkbench((s) => s.showToast);
  const tasks = useWorkbench((s) => s.workspace.tasks);
  const notes = useWorkbench((s) => s.workspace.notes);
  const indicator = useSyncIndicator();

  const [tab, setTab] = useState<MobileTab>('knowledge');
  const [today, setToday] = useState(() => currentToday());
  /** 当前生效的明暗极性（设置面板中固定诗境的深浅提示使用） */
  const [polarity, setPolarity] = useState<'light' | 'dark'>('light');

  /* ---------- 待办页内部状态（与原型一致） ---------- */
  const [taskSubView, setTaskSubView] = useState<TaskSubView>('list');
  const [listFilter, setListFilter] = useState<TaskListFilter>('today');
  const [boardStatus, setBoardStatus] = useState<TaskStatus>('todo');
  const [projectFilter, setProjectFilter] = useState('');
  const [taskQuery, setTaskQuery] = useState('');

  /* ---------- 浮层状态 ---------- */
  const [taskEditor, setTaskEditor] = useState<{
    open: boolean;
    task: Task | null;
    defaults?: TaskEditorDefaults;
  }>({ open: false, task: null });
  const [noteEditor, setNoteEditor] = useState<{ open: boolean; note: Note | null }>({
    open: false,
    note: null,
  });
  const [syncOpen, setSyncOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** 全局搜索选中的知识库文档：切到知识库页后由 KnowledgeTab 打开并自增 seq 复用 */
  const [docOpenRequest, setDocOpenRequest] = useState<{ relPath: string; seq: number } | null>(null);
  /** Android 原生壳的新版本检查结果（仅 available 时有值） */
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  /** 设置面板打开时的落点与自动更新入参：启动自动更新命中新版本时直达「关于锚点」并自动开始下载 */
  const [settingsLaunch, setSettingsLaunch] = useState<{
    mode: 'main' | 'about';
    autoUpdate: boolean;
    info: UpdateCheckResult | null;
  }>({ mode: 'main', autoUpdate: false, info: null });
  /** 启动自动更新是否已触发过（保证只自动跳转 / 自动下载一次） */
  const autoUpdateRef = useRef(false);
  /** 今日摘要浮层：每天首次打开且有待办时弹出一次 */
  const [digestOpen, setDigestOpen] = useState(false);

  /* ---------- 首屏加载 ---------- */
  const bootedRef = useRef(false);
  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    void hydrate();
  }, [hydrate]);

  /* ---------- 偏好挂载到文档根节点 ---------- */
  useEffect(() => {
    setPolarity(applyPrefsToRoot(prefs));
  }, [prefs]);

  // 跟随系统深浅：当主题为 system 且诗境为 dynamic（海月潮生）时监听系统变化
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      setPolarity(applyPrefsToRoot(useWorkbench.getState().prefs));
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  /* ----------  hydrated 后首次尝试自动拉取 ---------- */
  useEffect(() => {
    if (!hydrated || loadError) return;
    void triggerAutoSync();
  }, [hydrated, loadError]);

  /* ---------- 启动后校准本地提醒队列（原生壳内生效，非原生壳为空操作） ---------- */
  useEffect(() => {
    if (!hydrated || loadError) return;
    const state = useWorkbench.getState();
    void import('@/services/reminders').then(async (m) => {
      // 旧数据迁移：remindersEnabled 为 undefined（1.9.0 之前无此开关）时，
      // 按「已授予系统通知权限」推断为已开启，避免老用户升级后提醒被静默停掉。
      // 用户主动关掉会显式落库 false，不再命中这里。
      if (state.prefs.remindersEnabled === undefined && m.remindersSupported()) {
        const perm = await m.getReminderPermission();
        await state.updatePrefs({ remindersEnabled: perm === 'granted' });
      }
      await m.rescheduleReminders(
        useWorkbench.getState().workspace.tasks,
        useWorkbench.getState().prefs.lang,
      );
    });
  }, [hydrated, loadError, today]);

  /* ---------- 自动同步监听（回到前台 / 联网） ---------- */
  useEffect(() => {
    const dispose = installAutoSyncListeners();
    return dispose;
  }, []);

  /* ---------- 离线状态监听：online/offline 不会触发 React 重渲染，需镜像进 store ---------- */
  const setOffline = useWorkbench((s) => s.setOffline);
  useEffect(() => {
    // 挂载时同步一次真实状态，避免 store 初始值与当前网络不一致
    setOffline(typeof navigator !== 'undefined' && navigator.onLine === false);
    const onOffline = () => setOffline(true);
    const onOnline = () => {
      const wasOffline = useWorkbench.getState().offline;
      setOffline(false);
      // 断网期间积累的本地改动在恢复联网后自动补推；仅在确有未推送改动时提示，避免打扰
      const state = useWorkbench.getState();
      const pending =
        (state.syncState.dirtyShards?.length ?? 0) + (state.syncState.dirtyDocs?.length ?? 0);
      if (wasOffline && pending > 0 && state.syncConfig.autoPush) {
        showToast('网络已恢复，正在同步本地改动…');
      }
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [setOffline, showToast]);

  /* ---------- 今日摘要：每天首次打开且存在活跃待办时弹出一次 ---------- */
  useEffect(() => {
    if (!hydrated || loadError) return;
    // 用本机 localStorage 记录「今天是否已弹过」：跨设备各自独立，且不写回 meta.json 避免每天产生脏分片
    const shownDate = (() => {
      try {
        return localStorage.getItem(DIGEST_SHOWN_KEY) ?? '';
      } catch {
        return '';
      }
    })();
    if (shownDate === today) return;
    const digest = buildDailyDigest(tasks, today);
    // 先写入记录，保证即使用户不点「看待办」也不会在同一天重复弹出
    try {
      localStorage.setItem(DIGEST_SHOWN_KEY, today);
    } catch {
      // 存储不可用时仍允许本次弹出，下次打开会再弹
    }
    if (!digest.hasAnyActive) return;
    setDigestOpen(true);
  }, [hydrated, loadError, today, tasks]);

  /* ---------- PWA 快捷方式：长按主屏图标直达（/?shortcut=new-task 等） ---------- */
  useEffect(() => {
    if (!hydrated || loadError) return;
    let key = '';
    try {
      key = new URLSearchParams(window.location.search).get('shortcut') || '';
    } catch {
      key = '';
    }
    if (!key) return;
    // 处理完即从地址栏移除参数，避免刷新页面时重复触发「新建」
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('shortcut');
      window.history.replaceState(null, '', url.toString());
    } catch {
      // replaceState 失败不影响本次动作
    }
    if (key === 'new-task') {
      setTab('tasks');
      setTaskEditor({ open: true, task: null, defaults: { due: today } });
    } else if (key === 'new-note') {
      setTab('notes');
      setNoteEditor({ open: true, note: null });
    } else if (key === 'knowledge') {
      setTab('knowledge');
    }
  }, [hydrated, loadError, today]);

  /* ---------- Android 原生壳：启动后静默检查 GitHub Release 新版本 ---------- */
  useEffect(() => {
    // PWA / 浏览器由 Service Worker 自动更新，不弹整包更新提示、不做自动跳转
    if (!isNativeShell()) return;
    let cancelled = false;
    void checkForAppUpdate()
      .then((res) => {
        if (cancelled) return;
        const ignored = readIgnoredUpdateVersion();
        if (!shouldShowUpdatePrompt({ available: res.available, version: res.version, ignoredVersion: ignored })) {
          // 被忽略过的版本 / 已是最新：不打扰（不自动跳转、不弹横幅）
          return;
        }
        setUpdateInfo(res);
        // 命中未忽略的新版本：自动打开设置并直达「关于锚点」，自动开始下载安装（只触发一次）
        if (!autoUpdateRef.current) {
          autoUpdateRef.current = true;
          setSettingsLaunch({ mode: 'about', autoUpdate: true, info: res });
          setSettingsOpen(true);
        }
      })
      .catch(() => {
        // 启动静默检查失败不打扰用户（无网 / API 限流），下次启动会重试
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /* ---------- 跨午夜刷新 today ---------- */
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => {
        setToday(currentToday());
        schedule();
      }, msUntilNextMidnight());
    };
    schedule();
    return () => clearTimeout(timer);
  }, []);

  /* ---------- 顶栏动作 ---------- */

  /** 手动刷新：未配置同步时打开同步设置抽屉 */
  const handleManualSync = useCallback(async () => {
    if (syncing) return;
    const ok = await syncNow();
    if (ok) showToast('同步完成');
    else {
      const state = useWorkbench.getState();
      // 未配置同步：各数据源的提示文案前缀一致（「请先配置 Gitee/GitHub/GitLab 仓库与私人令牌」）
      if (state.syncError && state.syncError.includes('请先配置')) {
        setSettingsOpen(false);
        setSyncOpen(true);
      } else {
        showToast(state.syncError ?? '同步失败', 'err');
      }
    }
  }, [syncing, syncNow, showToast]);

  /* ---------- 打开编辑器 ---------- */

  const openNewTask = useCallback((defaults?: TaskEditorDefaults) => {
    setTaskEditor({ open: true, task: null, defaults });
  }, []);

  const openEditTask = useCallback((task: Task) => {
    setTaskEditor({ open: true, task });
  }, []);

  const openTaskById = useCallback(
    (id: string) => {
      const target = tasks.find((t) => t.id === id);
      if (target) setTaskEditor({ open: true, task: target });
    },
    [tasks],
  );

  const openNoteById = useCallback(
    (id: string) => {
      const target = notes.find((n) => n.id === id);
      if (target) setNoteEditor({ open: true, note: target });
    },
    [notes],
  );

  /** 关闭待办抽屉后清空引用，避免下次新建误用旧任务 */
  const closeTaskEditor = useCallback(() => {
    setTaskEditor({ open: false, task: null, defaults: undefined });
  }, []);

  const closeNoteEditor = useCallback(() => {
    setNoteEditor({ open: false, note: null });
  }, []);

  /** 搜索选中项目：切到待办页「项目」子视图 */
  const handlePickProject = useCallback((id: string) => {
    setSearchOpen(false);
    setTab('tasks');
    setTaskSubView('projects');
    setProjectFilter(id);
  }, []);

  /** 搜索选中知识库文档：切到知识库页并请求打开阅读抽屉 */
  const handlePickDoc = useCallback((relPath: string) => {
    setSearchOpen(false);
    setTab('knowledge');
    setDocOpenRequest((prev) => ({ relPath, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  const tabIndex = useMemo(() => Math.max(0, TAB_META.findIndex((t) => t.key === tab)), [tab]);
  /** 今日摘要数据：随任务变化实时更新（摘要浮层打开期间若任务有变动也能反映最新值） */
  const digest = useMemo(() => buildDailyDigest(tasks, today), [tasks, today]);
  /** 当前页签对应的图标：顶栏左上角品牌位随底部选中页签同步切换 */
  const TabIcon = TAB_META[tabIndex]?.Icon ?? CheckCircle2;
  const tabLabel = TAB_META[tabIndex]?.label ?? '待办';

  return (
    <div
      className="ap-contour-bg"
      style={{
        height: '100%',
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      {/* 顶栏 */}
      <header
        className="m-glass-bar m-safe-header-top"
        style={{
          padding: '14px 16px 10px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexShrink: 0,
          borderBottom: '1px solid var(--hairline-soft)',
          zIndex: 20,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <span
            style={{
              width: 26,
              height: 26,
              borderRadius: 8,
              background: 'var(--accent)',
              color: 'var(--accent-ink)',
              display: 'grid',
              placeItems: 'center',
              flexShrink: 0,
            }}
          >
            <TabIcon size={15} strokeWidth={2.1} aria-hidden="true" />
          </span>
          <span
            style={{
              fontSize: 'calc(16px * var(--fs))',
              fontWeight: 700,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              color: 'var(--text-1)',
            }}
          >
            {tabLabel}
          </span>
          {/* 状态点可点开同步设置：8px 圆点本身信息量太低，让它成为进入同步详情的入口 */}
          <button
            type="button"
            title={indicator.label}
            aria-label={`同步状态：${indicator.label}`}
            onClick={() => setSyncOpen(true)}
            className="ap-tap"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: 0,
              border: 0,
              background: 'transparent',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <span
              className={indicator.spinning ? 'ap-pulse' : undefined}
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: indicator.dotColor,
                flexShrink: 0,
              }}
            />
            {/* 非正常态显示极短状态词：离线 / 待推送 N（正常态不占标题空间） */}
            {indicator.offline && !indicator.spinning && (
              <span
                style={{
                  fontSize: 'calc(10.5px * var(--fs))',
                  fontWeight: 600,
                  padding: '1px 6px',
                  borderRadius: 999,
                  background: 'var(--status-orange-soft)',
                  color: 'var(--status-orange)',
                  whiteSpace: 'nowrap',
                }}
              >
                离线
              </span>
            )}
            {!indicator.offline && !indicator.spinning && indicator.pendingCount > 0 && (
              <span
                style={{
                  fontSize: 'calc(10.5px * var(--fs))',
                  fontWeight: 600,
                  padding: '1px 6px',
                  borderRadius: 999,
                  background: 'var(--status-orange-soft)',
                  color: 'var(--status-orange)',
                  whiteSpace: 'nowrap',
                }}
              >
                待推送 {indicator.pendingCount}
              </span>
            )}
            {indicator.stale && !indicator.spinning && !indicator.offline && (
              <span
                style={{
                  fontSize: 'calc(10.5px * var(--fs))',
                  fontWeight: 600,
                  padding: '1px 6px',
                  borderRadius: 999,
                  background: 'var(--status-orange-soft)',
                  color: 'var(--status-orange)',
                  whiteSpace: 'nowrap',
                }}
              >
                超 48h 未同步
              </span>
            )}
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
          <HeaderIconButton label="全局搜索" onClick={() => setSearchOpen(true)}>
            <Search size={18} strokeWidth={1.9} />
          </HeaderIconButton>
          <HeaderIconButton
            label={syncing ? '正在同步' : '立即同步'}
            onClick={() => void handleManualSync()}
            disabled={syncing}
          >
            <RefreshCw
              size={17}
              strokeWidth={1.9}
              className={syncing ? 'ap-spin' : undefined}
            />
          </HeaderIconButton>
          <HeaderIconButton
            label="设置"
            onClick={() => {
              // 手动打开设置：回到默认主列表，不触发自动更新（除非启动自动更新已预置且尚未消费）
              setSettingsLaunch((prev) =>
                prev.autoUpdate ? prev : { mode: 'main', autoUpdate: false, info: null },
              );
              setSettingsOpen(true);
            }}
          >
            <Settings size={18} strokeWidth={1.9} />
          </HeaderIconButton>
        </div>
      </header>

      {/* 首次加载错误：仅提示，不静默吞掉 */}
      {loadError && (
        <div
          role="alert"
          style={{
            padding: '10px 16px',
            fontSize: 'calc(12.5px * var(--fs))',
            lineHeight: 1.6,
            background: 'var(--status-red-soft)',
            color: 'var(--status-red)',
            borderBottom: '1px solid var(--status-red-line)',
            flexShrink: 0,
          }}
        >
          {loadError}
        </div>
      )}

      {/* 主体：每个 Tab 内部自行控制滚动，避免整页滚动导致底栏失效 */}
      <main style={{ flex: 1, minHeight: 0, position: 'relative', overflow: 'hidden' }}>
        {!hydrated ? (
          <div
            style={{
              height: '100%',
              display: 'grid',
              placeItems: 'center',
              fontSize: 'calc(13.5px * var(--fs))',
              color: 'var(--text-3)',
            }}
          >
            正在加载本地工作区…
          </div>
        ) : (
          // 用 today 作为 key：跨午夜时整体重挂载，各页的「今日」筛选与罗盘读数立即刷新
          <div key={today} style={{ height: '100%', position: 'relative' }}>
            {tab === 'tasks' && (
              <TasksTab
                subView={taskSubView}
                onSubViewChange={setTaskSubView}
                listFilter={listFilter}
                onListFilterChange={setListFilter}
                boardStatus={boardStatus}
                onBoardStatusChange={setBoardStatus}
                projectFilter={projectFilter}
                onProjectFilterChange={setProjectFilter}
                taskQuery={taskQuery}
                onTaskQueryChange={setTaskQuery}
                onEditTask={openEditTask}
                onNewTask={openNewTask}
              />
            )}
            {tab === 'schedule' && (
              <ScheduleTab
                onEditTask={openEditTask}
                onNewTaskOnDate={(ymd) => openNewTask({ due: ymd })}
              />
            )}
            {tab === 'knowledge' && (
              <KnowledgeTab openRequest={docOpenRequest} onRequestSync={() => setSyncOpen(true)} />
            )}
            {tab === 'notes' && (
              <NotesTab
                onEditNote={(note) => setNoteEditor({ open: true, note })}
                onNewNote={() => setNoteEditor({ open: true, note: null })}
              />
            )}
            {tab === 'review' && <ReviewTab />}
          </div>
        )}
      </main>

      {/* 底部五等分滑块导航 */}
      <nav aria-label="主导航" className="m-floating-tabbar ap-lg ap-lg-thick">
        <div
          style={{
            position: 'relative',
            display: 'grid',
            gridTemplateColumns: 'repeat(5, 1fr)',
          }}
        >
          <div
            aria-hidden="true"
            className="ap-lg ap-lg-lens"
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: 0,
              width: '20%',
              borderRadius: 19,
              transform: `translate3d(${tabIndex * 100}%, 0, 0)`,
              transition: 'transform 420ms var(--spring)',
            }}
          />
          {TAB_META.map((item) => {
            const active = tab === item.key;
            const Icon = item.Icon;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                style={{
                  position: 'relative',
                  zIndex: 10,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 2,
                  minHeight: 48,
                  border: 0,
                  background: 'transparent',
                  borderRadius: 19,
                  color: active ? 'var(--accent)' : 'var(--text-3)',
                  transition: 'color 200ms var(--ease)',
                  cursor: 'pointer',
                  padding: 0,
                }}
              >
                <Icon size={19} strokeWidth={active ? 2.25 : 1.75} />
                <span
                  style={{
                    fontSize: 'calc(10.5px * var(--fs))',
                    lineHeight: 1,
                    fontWeight: active ? 600 : 500,
                  }}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* 全局浮层 */}
      <SettingsSheet
        open={settingsOpen}
        onClose={() => {
          setSettingsOpen(false);
          // 关闭设置后消费掉「启动自动更新」入参：下次手动打开回到普通主列表
          setSettingsLaunch({ mode: 'main', autoUpdate: false, info: null });
        }}
        polarity={polarity}
        initialMode={settingsLaunch.mode}
        autoStartUpdate={settingsLaunch.autoUpdate}
        initialUpdate={settingsLaunch.info}
        onOpenSync={() => {
          setSettingsOpen(false);
          setSettingsLaunch({ mode: 'main', autoUpdate: false, info: null });
          setSyncOpen(true);
        }}
      />
      <TaskEditorDrawer
        open={taskEditor.open}
        task={taskEditor.task}
        defaults={taskEditor.defaults}
        onClose={closeTaskEditor}
      />
      <NoteEditorDrawer open={noteEditor.open} note={noteEditor.note} onClose={closeNoteEditor} />
      <SyncSheet
        open={syncOpen}
        onClose={() => setSyncOpen(false)}
        onWiped={() => {
          setTab('knowledge');
          setTaskSubView('list');
          setListFilter('today');
          setProjectFilter('');
          setTaskQuery('');
        }}
      />
      <SearchSheet
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onPickTask={(id) => {
          setSearchOpen(false);
          openTaskById(id);
        }}
        onPickProject={handlePickProject}
        onPickNote={(id) => {
          setSearchOpen(false);
          openNoteById(id);
        }}
        onPickDoc={handlePickDoc}
      />
      {/* 今日摘要：每天首次打开且有待办时弹出一次 */}
      <DailyDigestSheet
        open={digestOpen}
        digest={digest}
        onClose={() => setDigestOpen(false)}
        onOpenTasks={() => {
          setDigestOpen(false);
          setTab('tasks');
        }}
      />

      {/* Android 新版本提示条 */}
      {updateInfo && (
        <UpdateBanner
          info={updateInfo}
          onDismiss={() => setUpdateInfo(null)}
          onSkip={(version) => {
            writeIgnoredUpdateVersion(version);
            setUpdateInfo(null);
          }}
        />
      )}

      {/* Toast */}
      <Toast />
    </div>
  );
}
