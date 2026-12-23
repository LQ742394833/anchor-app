import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ALargeSmall,
  BarChart3,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Cloud,
  Lightbulb,
  Moon,
  RefreshCw,
  Search,
  Sun,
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
import { AppearancePanel } from '@/components/AppearancePanel';
import { Toast } from '@/components/Toast';
import { UpdateBanner } from '@/components/UpdateBanner';
import {
  checkForAppUpdate,
  isNativeShell,
  readIgnoredUpdateVersion,
  shouldShowUpdatePrompt,
  writeIgnoredUpdateVersion,
  type UpdateCheckResult,
} from '@/services/updater';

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

/** 锚点品牌标记（与 PC 端同款 SVG） */
function AnchorMark() {
  return (
    <svg
      width={15}
      height={15}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="5.5" r="2.2" />
      <path d="M12 7.7v11.8M8.5 11h7" />
      <path d="M5.5 14.5C5.5 18 8.4 20 12 20s6.5-2 6.5-5.5" />
    </svg>
  );
}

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
 * - 顶栏（锚点标记 + 页签标题 + 同步状态点 + 搜索 / 刷新 / 主题 / 设置）；
 * - 五等分底部滑块导航；
 * - 全局浮层：待办编辑、随手记编辑、同步设置、全局搜索、Toast；
 * - 跨午夜自动刷新「今天」，回到前台 / 联网自动拉取。
 */
export function App() {
  const hydrate = useWorkbench((s) => s.hydrate);
  const hydrated = useWorkbench((s) => s.hydrated);
  const loadError = useWorkbench((s) => s.loadError);
  const prefs = useWorkbench((s) => s.prefs);
  const setTheme = useWorkbench((s) => s.setTheme);
  const syncNow = useWorkbench((s) => s.syncNow);
  const syncing = useWorkbench((s) => s.syncing);
  const showToast = useWorkbench((s) => s.showToast);
  const tasks = useWorkbench((s) => s.workspace.tasks);
  const notes = useWorkbench((s) => s.workspace.notes);
  const indicator = useSyncIndicator();

  const [tab, setTab] = useState<MobileTab>('knowledge');
  const [today, setToday] = useState(() => currentToday());
  /** 当前生效的明暗极性（用于顶栏太阳/月亮图标） */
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
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  /** Android 原生壳的新版本检查结果（仅 available 时有值） */
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);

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

  /* ---------- 自动同步监听（回到前台 / 联网） ---------- */
  useEffect(() => {
    const dispose = installAutoSyncListeners();
    return dispose;
  }, []);

  /* ---------- Android 原生壳：启动后静默检查 GitHub Release 新版本 ---------- */
  useEffect(() => {
    // PWA / 浏览器由 Service Worker 自动更新，不弹整包更新提示
    if (!isNativeShell()) return;
    let cancelled = false;
    void checkForAppUpdate()
      .then((res) => {
        if (cancelled) return;
        const ignored = readIgnoredUpdateVersion();
        if (!shouldShowUpdatePrompt({ available: res.available, version: res.version, ignoredVersion: ignored })) {
          return;
        }
        setUpdateInfo(res);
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

  /** 主题快捷切换：仅动态极性诗境（海月潮生）可直接切换；固定极性诗境提示去设置里换诗境 */
  const handleToggleTheme = useCallback(() => {
    if (prefs.uiSkin !== 'nautical') {
      showToast('当前诗境为固定深浅，请在设置中切换诗境');
      return;
    }
    const next = polarity === 'dark' ? 'light' : 'dark';
    void setTheme(next);
    showToast(next === 'dark' ? '已切换深色' : '已切换浅色');
  }, [prefs.uiSkin, polarity, setTheme, showToast]);

  /** 手动刷新：未配置同步时直接打开设置 */
  const handleManualSync = useCallback(async () => {
    if (syncing) return;
    const ok = await syncNow();
    if (ok) showToast('同步完成');
    else {
      const state = useWorkbench.getState();
      if (state.syncError === '请先配置 Gitee 仓库与私人令牌') {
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

  const tabIndex = useMemo(() => Math.max(0, TAB_META.findIndex((t) => t.key === tab)), [tab]);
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
            <AnchorMark />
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
          <span
            title={indicator.label}
            aria-label={indicator.label}
            className={indicator.spinning ? 'ap-pulse' : undefined}
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: indicator.dotColor,
              flexShrink: 0,
            }}
          />
          {indicator.stale && !indicator.spinning && (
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
          <HeaderIconButton label="切换深浅" onClick={handleToggleTheme}>
            {polarity === 'dark' ? (
              <Sun size={17} strokeWidth={1.9} />
            ) : (
              <Moon size={17} strokeWidth={1.9} />
            )}
          </HeaderIconButton>
          <HeaderIconButton
            label="外观与字号"
            onClick={() => setAppearanceOpen((v) => !v)}
          >
            <ALargeSmall size={18} strokeWidth={1.9} />
          </HeaderIconButton>
          <HeaderIconButton label="同步设置" onClick={() => setSyncOpen(true)}>
            <Cloud size={17} strokeWidth={1.9} />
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
            {tab === 'knowledge' && <KnowledgeTab />}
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
      <AppearancePanel
        open={appearanceOpen}
        onClose={() => setAppearanceOpen(false)}
        polarity={polarity}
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
