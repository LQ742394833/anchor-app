import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkbench } from '@/store/workbench';
import {
  EMPTY_SYNC_CONFIG,
  EMPTY_SYNC_STATE,
  clearAllLocalData,
  getPrefs,
  getSyncConfig,
  getSyncState,
  saveLocalWorkspace,
  saveSyncConfig,
} from '@/storage/db';
import { createEmptyWorkspace } from '@/domain/merge';
import { shiftDate, todayStr } from '@/domain/date';
import type { Task } from '@/domain/types';

function makeTask(id: string, overrides: Partial<Task> = {}): Task {
  const now = Date.now();
  return {
    id,
    title: `任务 ${id}`,
    note: `任务 ${id}`,
    prio: 2,
    status: 'todo',
    due: '',
    done: false,
    doneAt: null,
    projectId: '',
    rolls: 0,
    carriedDate: null,
    attachments: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('store/workbench 待办与知识库顺序动作', () => {
  beforeEach(async () => {
    useWorkbench.setState({
      workspace: createEmptyWorkspace(todayStr()),
      docsTree: [],
      syncConfig: { ...EMPTY_SYNC_CONFIG },
      syncState: { ...EMPTY_SYNC_STATE },
      syncError: null,
    });
    await useWorkbench.getState().hydrate();
  });

  it('postponeAllOverdue 仅顺延活跃且逾期的未完成任务到明天，并累加 rolls', async () => {
    const today = todayStr();
    const tomorrow = shiftDate(today, 1);
    const yesterday = shiftDate(today, -1);
    const workspace = useWorkbench.getState().workspace;
    const tasks: Task[] = [
      makeTask('overdue', { due: yesterday, rolls: 1 }),
      makeTask('overdue-with-start', { due: yesterday, startDate: shiftDate(today, 5) }),
      makeTask('today', { due: today }),
      makeTask('done', { due: yesterday, status: 'done', done: true, doneAt: Date.now() }),
      makeTask('deleted', { due: yesterday, deletedAt: Date.now() }),
      makeTask('no-due', { due: '' }),
    ];
    useWorkbench.setState({ workspace: { ...workspace, tasks } });
    await saveLocalWorkspace({ ...workspace, tasks });

    const count = useWorkbench.getState().postponeAllOverdue();
    expect(count).toBe(2);

    const next = useWorkbench.getState().workspace.tasks;
    const byId = (id: string) => next.find((t) => t.id === id)!;
    expect(byId('overdue').due).toBe(tomorrow);
    expect(byId('overdue').rolls).toBe(2);
    expect(byId('overdue').carriedDate).toBeNull();
    // startDate 晚于明天时清空，保持单日排期
    expect(byId('overdue-with-start').startDate).toBe('');
    expect(byId('overdue-with-start').due).toBe(tomorrow);
    expect(byId('today').due).toBe(today);
    expect(byId('done').due).toBe(yesterday);
    expect(byId('deleted').due).toBe(yesterday);
    expect(byId('no-due').due).toBe('');

    // 无逾期任务时不落盘、返回 0
    expect(useWorkbench.getState().postponeAllOverdue()).toBe(0);
  });

  it('updateDocOrder 写入 meta.docOrder 与 docOrderUpdatedAt 并标记 meta.json 脏分片', async () => {
    const order = { '': ['b.md', 'a.md'], 工作: ['方案.md', '纪要.md'] };
    useWorkbench.getState().updateDocOrder(order);

    const meta = useWorkbench.getState().workspace.meta;
    expect(meta.docOrder).toEqual(order);
    expect(meta.docOrderUpdatedAt).toBeGreaterThan(0);
    expect(useWorkbench.getState().syncState.dirtyShards).toContain('meta.json');
  });
});

describe('storage/db 偏好迁移（与 PC 默认皮肤对齐）', () => {
  it('旧版默认皮肤（海月潮生/黄铜）迁移为满船星河/航标绿', async () => {
    // 直接写一条无 prefsVersion 的旧偏好
    const { openDB } = await import('idb');
    const db = await openDB('anchor-mobile-db', 2);
    await db.put('kv', { theme: 'dark', uiSkin: 'nautical', uiAccent: 'brass', lang: 'zh', fontScale: 'lg' }, 'prefs');
    db.close();

    const prefs = await getPrefs();
    expect(prefs.uiSkin).toBe('frost-night');
    expect(prefs.uiAccent).toBe('green');
    expect(prefs.prefsVersion).toBe(2);
    // 其余偏好保留
    expect(prefs.theme).toBe('dark');
    expect(prefs.fontScale).toBe('lg');
  });

  it('用户主动设置过的非默认皮肤/强调色在升级时保留', async () => {
    // 取一套真实存在的非满船星河皮肤，验证旧版已自行改过的皮肤不会被迁移覆盖
    const { POETIC_THEMES } = await import('@/domain/poeticThemes');
    const otherSkin = POETIC_THEMES.find((p) => p.id !== 'frost-night' && p.id !== 'nautical')!;
    const { openDB } = await import('idb');
    const db = await openDB('anchor-mobile-db', 2);
    await db.put(
      'kv',
      { theme: 'light', uiSkin: otherSkin.id, uiAccent: 'blue', lang: 'zh', fontScale: 'md' },
      'prefs',
    );
    db.close();

    const prefs = await getPrefs();
    expect(prefs.uiSkin).toBe(otherSkin.id);
    expect(prefs.uiAccent).toBe('blue');
    expect(prefs.prefsVersion).toBe(2);
  });
});

describe('storage/db 同步状态默认值', () => {
  it('getSyncState 为旧数据补齐 pendingDeletes 与 docUpdatedAt', async () => {
    const { openDB } = await import('idb');
    const db = await openDB('anchor-mobile-db', 2);
    await db.put('kv', { lastSyncAt: null, lastSyncedShas: {}, docsBaseShas: {}, dirty: false, dirtyShards: [], dirtyDocs: [] }, 'syncState');
    db.close();

    const state = await getSyncState();
    expect(state.pendingDeletes).toEqual([]);
    expect(state.docUpdatedAt).toEqual({});
    expect(state.assetShas).toEqual({});
  });
});

/** 简易 localStorage 替代实现（vitest node 环境没有 localStorage） */
function installLocalStorageStub(): Map<string, string> {
  const store = new Map<string, string>();
  const stub = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
  vi.stubGlobal('localStorage', stub);
  return store;
}

describe('storage/db 同步配置本地镜像兜底（升级/存储回收后免重配）', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('IndexedDB 被清空后，可从 localStorage 镜像自动回填同步配置并写回 IndexedDB', async () => {
    const store = installLocalStorageStub();
    const cfg = {
      ...EMPTY_SYNC_CONFIG,
      repo: 'xiaoaijun/my-daily-report',
      branch: 'main',
      token: 'tok-abc-123',
      autoPull: true,
      autoPush: false,
    };
    await saveSyncConfig(cfg);
    // 配置应同时落到 localStorage 镜像
    expect(store.get('anchor_mobile_sync_v1')).toContain('tok-abc-123');

    // 模拟浏览器/WebView 回收 IndexedDB：清空 kv 存储
    const { openDB } = await import('idb');
    const db = await openDB('anchor-mobile-db', 2);
    await db.clear('kv');
    db.close();

    // 读取时自动回填
    const restored = await getSyncConfig();
    expect(restored.repo).toBe('xiaoaijun/my-daily-report');
    expect(restored.token).toBe('tok-abc-123');
    expect(restored.branch).toBe('main');

    // 并写回了 IndexedDB，后续读取不再依赖镜像
    const db2 = await openDB('anchor-mobile-db', 2);
    const stored = (await db2.get('kv', 'syncConfig')) as { token?: string } | undefined;
    db2.close();
    expect(stored?.token).toBe('tok-abc-123');
  });

  it('用户主动清空配置或清除全部本地数据时，镜像同步清空，不会复活旧令牌', async () => {
    installLocalStorageStub();
    await saveSyncConfig({
      ...EMPTY_SYNC_CONFIG,
      repo: 'xiaoaijun/my-daily-report',
      token: 'tok-abc-123',
    });
    // 用户主动保存空令牌（清空配置）
    await saveSyncConfig({ ...EMPTY_SYNC_CONFIG });
    expect((await getSyncConfig()).token).toBe('');

    // 再次写入后执行「清除本地令牌与全部本地数据」
    await saveSyncConfig({
      ...EMPTY_SYNC_CONFIG,
      repo: 'xiaoaijun/my-daily-report',
      token: 'tok-abc-123',
    });
    await clearAllLocalData();
    const afterWipe = await getSyncConfig();
    expect(afterWipe.repo).toBe('');
    expect(afterWipe.token).toBe('');
  });
});
