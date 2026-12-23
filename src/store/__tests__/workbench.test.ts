import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkbench } from '@/store/workbench';
import {
  EMPTY_SYNC_CONFIG,
  EMPTY_SYNC_STATE,
  clearAllLocalData,
  getCachedDoc,
  getPrefs,
  getSyncConfig,
  getSyncState,
  saveLocalWorkspace,
  saveSyncConfig,
  setCachedDoc,
} from '@/storage/db';
import { createEmptyWorkspace } from '@/domain/merge';
import { shiftDate, todayStr } from '@/domain/date';
import type { Task } from '@/domain/types';
import type { DocEntry } from '@/domain/docs';

/**
 * 假 Gitee 传输层：只实现 store 删除流程用到的分支 HEAD、递归文件树与 DELETE contents 三组接口。
 * 通过 vi.hoisted 暴露给 vi.mock，保证 workbench.ts 顶层的 createTransport 导入拿到同一实例。
 */
const fakeGitee = vi.hoisted(() => {
  const files = new Map<string, { sha: string; text: string }>();
  const requests: Array<{ method: string; path: string; query?: Record<string, string | undefined> }> = [];
  let seq = 0;
  let failDeleteStatus: number | null = null;
  let forceDelete404 = false;
  const ok = (data: unknown, status = 200) => ({ status, ok: status >= 200 && status < 300, data });
  return {
    files,
    requests,
    reset() {
      files.clear();
      requests.length = 0;
      seq = 0;
      failDeleteStatus = null;
      forceDelete404 = false;
    },
    putRemote(path: string, text: string): string {
      seq += 1;
      const sha = `sha${seq}`;
      files.set(path, { sha, text });
      return sha;
    },
    setFailDelete(status: number | null) {
      failDeleteStatus = status;
    },
    setForceDelete404(flag: boolean) {
      forceDelete404 = flag;
    },
    transport: {
      kind: 'proxy' as const,
      async request(req: {
        method: string;
        path: string;
        query?: Record<string, string | undefined>;
        body?: unknown;
      }) {
        requests.push({ method: req.method, path: req.path, query: req.query });
        if (/\/branches\/.+$/.test(req.path) && req.method === 'GET') {
          return ok({ name: 'main', commit: { sha: 'head-sha' } });
        }
        if (/\/git\/trees\/.+$/.test(req.path) && req.method === 'GET') {
          const tree = [...files.entries()].map(([p, f]) => ({
            path: p,
            sha: f.sha,
            size: f.text.length,
            type: 'blob',
          }));
          return ok({ tree, truncated: false });
        }
        const contentMatch = /\/contents\/(.+)$/.exec(req.path);
        if (contentMatch && req.method === 'DELETE') {
          const filePath = contentMatch[1]
            .split('/')
            .map((seg) => decodeURIComponent(seg))
            .join('/');
          if (failDeleteStatus !== null) {
            return { status: failDeleteStatus, ok: false, data: { message: 'injected failure' } };
          }
          if (forceDelete404) return { status: 404, ok: false, data: { message: 'not found' } };
          const existing = files.get(filePath);
          if (!existing) return { status: 404, ok: false, data: { message: 'not found' } };
          if (existing.sha !== req.query?.sha) {
            return { status: 422, ok: false, data: { message: 'sha mismatch' } };
          }
          files.delete(filePath);
          return ok({ content: null });
        }
        return { status: 404, ok: false, data: { message: `unhandled ${req.method} ${req.path}` } };
      },
    },
  };
});

vi.mock('@/sync/transport', () => ({
  createTransport: () => fakeGitee.transport,
}));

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

/** 构造一条知识库索引项 */
function makeDocEntry(relPath: string, isDir = false): DocEntry {
  const segs = relPath.split('/');
  return { relPath, name: segs[segs.length - 1], isDir, updatedAt: 0, size: 0 };
}

/** 配置好一个可用的假 Gitee 同步配置 */
function setSyncConfigured(): void {
  useWorkbench.setState({
    syncConfig: {
      ...EMPTY_SYNC_CONFIG,
      repo: 'tester/anchor-data',
      branch: 'main',
      token: 'fake-token',
      autoPull: true,
      autoPush: false,
    },
  });
}

/** 重置 store 内存状态 + IndexedDB，保证每条用例互不影响 */
async function resetWorkbench(): Promise<void> {
  await clearAllLocalData();
  useWorkbench.setState({
    workspace: createEmptyWorkspace(todayStr()),
    docsTree: [],
    syncConfig: { ...EMPTY_SYNC_CONFIG },
    syncState: { ...EMPTY_SYNC_STATE },
    syncing: false,
    syncError: null,
  });
  await useWorkbench.getState().hydrate();
}

describe('store/workbench 知识库删除（deleteDocEntry）', () => {
  beforeEach(async () => {
    fakeGitee.reset();
    await resetWorkbench();
  });

  it('未配置同步、同步进行中、目标不存在时直接拒绝，不触碰远端', async () => {
    useWorkbench.setState({ docsTree: [makeDocEntry('a.md')] });
    const notConfigured = await useWorkbench.getState().deleteDocEntry('a.md', false);
    expect(notConfigured).toMatchObject({ ok: false, deletedCount: 0, error: expect.stringContaining('Gitee') });

    setSyncConfigured();
    useWorkbench.setState({ syncing: true });
    const syncing = await useWorkbench.getState().deleteDocEntry('a.md', false);
    expect(syncing).toMatchObject({ ok: false, error: expect.stringContaining('同步进行中') });
    useWorkbench.setState({ syncing: false });

    const missing = await useWorkbench.getState().deleteDocEntry('ghost.md', false);
    expect(missing).toMatchObject({ ok: false, error: expect.stringContaining('不存在') });
    expect(fakeGitee.requests).toHaveLength(0);
  });

  it('远端在基线之后被改动时中止删除，本地状态保持不动', async () => {
    setSyncConfigured();
    const remoteSha = fakeGitee.putRemote('docs/a.md', '# a');
    fakeGitee.putRemote('docs/b.md', '# b');
    // 本地记录的基线 sha 与远端当前 sha 不一致（模拟 PC 端已更新）
    useWorkbench.setState({
      docsTree: [makeDocEntry('a.md'), makeDocEntry('b.md')],
      syncState: {
        ...EMPTY_SYNC_STATE,
        docsBaseShas: { 'a.md': 'stale-sha', 'b.md': remoteSha },
      },
    });

    const result = await useWorkbench.getState().deleteDocEntry('a.md', false);
    expect(result).toMatchObject({ ok: false, deletedCount: 0, error: expect.stringContaining('远端已有新改动') });
    expect(fakeGitee.files.has('docs/a.md')).toBe(true);
    expect(useWorkbench.getState().docsTree.map((d) => d.relPath)).toEqual(['a.md', 'b.md']);
    expect(useWorkbench.getState().syncState.docsBaseShas['a.md']).toBe('stale-sha');
  });

  it('删除单个文档：远端 DELETE 携带基线 sha，本地索引/基线/链接索引/缓存/排序一并清理', async () => {
    setSyncConfigured();
    const sha = fakeGitee.putRemote('docs/a.md', '# a\n');
    fakeGitee.putRemote('docs/other.md', '[a](./a.md)');
    await setCachedDoc({ relPath: 'a.md', content: '# a\n', updatedAt: 1 });
    await setCachedDoc({ relPath: 'other.md', content: '[a](./a.md)', updatedAt: 1 });
    useWorkbench.setState({
      docsTree: [makeDocEntry('a.md'), makeDocEntry('other.md')],
      syncState: {
        ...EMPTY_SYNC_STATE,
        docsBaseShas: { 'a.md': sha, 'other.md': 'x' },
        linkIndex: { 'a.md': [], 'other.md': ['a.md'] },
        pendingLinkCheck: [
          { relPath: 'a.md', oldNorm: 'x.md', newNorm: 'y.md', isDir: false },
          { relPath: 'other.md', oldNorm: 'x.md', newNorm: 'y.md', isDir: false },
        ],
        dirtyDocs: ['a.md', 'other.md'],
      },
      workspace: {
        ...useWorkbench.getState().workspace,
        meta: {
          ...useWorkbench.getState().workspace.meta,
          docOrder: { '': ['a.md', 'other.md'] },
        },
      },
    });

    const result = await useWorkbench.getState().deleteDocEntry('a.md', false);
    expect(result).toEqual({ ok: true, deletedCount: 1, cleanupFailed: 0, error: undefined });
    expect(fakeGitee.files.has('docs/a.md')).toBe(false);
    const deleteReq = fakeGitee.requests.find((r) => r.method === 'DELETE');
    expect(deleteReq?.path).toContain('/contents/docs/a.md');
    expect(deleteReq?.query?.sha).toBe(sha);

    const state = useWorkbench.getState();
    expect(state.docsTree.map((d) => d.relPath)).toEqual(['other.md']);
    expect(state.syncState.docsBaseShas['a.md']).toBeUndefined();
    expect(state.syncState.linkIndex?.['a.md']).toBeUndefined();
    expect(state.syncState.linkIndex?.['other.md']).toEqual(['a.md']);
    expect(state.syncState.pendingLinkCheck?.map((p) => p.relPath)).toEqual(['other.md']);
    expect(state.syncState.dirtyDocs).toEqual(['other.md']);
    expect(state.syncState.pendingDeletes).toEqual([]);
    expect(state.workspace.meta.docOrder?.['']).toEqual(['other.md']);
    expect(await getCachedDoc('a.md')).toBeUndefined();
    // 落盘的同步状态与内存一致
    expect((await getSyncState()).docsBaseShas['a.md']).toBeUndefined();
  });

  it('删除目录：递归删除子树内全部文件，并移除目录节点及其后代节点', async () => {
    setSyncConfigured();
    const shaA = fakeGitee.putRemote('docs/dir/a.md', '# a');
    const shaB = fakeGitee.putRemote('docs/dir/sub/b.md', '# b');
    fakeGitee.putRemote('docs/keep.md', '# keep');
    useWorkbench.setState({
      docsTree: [
        makeDocEntry('dir', true),
        makeDocEntry('dir/a.md'),
        makeDocEntry('dir/sub', true),
        makeDocEntry('dir/sub/b.md'),
        makeDocEntry('keep.md'),
      ],
      syncState: {
        ...EMPTY_SYNC_STATE,
        docsBaseShas: { 'dir/a.md': shaA, 'dir/sub/b.md': shaB, 'keep.md': 'k' },
        linkIndex: { 'keep.md': ['dir/a.md'], 'dir/a.md': [] },
        pendingLinkCheck: [
          { relPath: 'keep.md', oldNorm: 'dir/a.md', newNorm: 'x.md', isDir: false },
          { relPath: 'dir/a.md', oldNorm: 'x.md', newNorm: 'y.md', isDir: false },
        ],
      },
    });

    const result = await useWorkbench.getState().deleteDocEntry('dir', true);
    expect(result).toEqual({ ok: true, deletedCount: 2, cleanupFailed: 0, error: undefined });
    expect(fakeGitee.files.has('docs/dir/a.md')).toBe(false);
    expect(fakeGitee.files.has('docs/dir/sub/b.md')).toBe(false);
    expect(fakeGitee.files.has('docs/keep.md')).toBe(true);
    const state = useWorkbench.getState();
    expect(state.docsTree.map((d) => d.relPath)).toEqual(['keep.md']);
    expect(Object.keys(state.syncState.docsBaseShas)).toEqual(['keep.md']);
    expect(state.syncState.linkIndex?.['dir/a.md']).toBeUndefined();
    expect(state.syncState.pendingLinkCheck?.map((p) => p.relPath)).toEqual(['keep.md']);
  });

  it('部分文件删除失败：仍清理本地并记入 pendingDeletes，提示下次同步补删', async () => {
    setSyncConfigured();
    const shaA = fakeGitee.putRemote('docs/dir/a.md', '# a');
    const shaB = fakeGitee.putRemote('docs/dir/b.md', '# b');
    fakeGitee.setFailDelete(500);
    useWorkbench.setState({
      docsTree: [makeDocEntry('dir', true), makeDocEntry('dir/a.md'), makeDocEntry('dir/b.md')],
      syncState: {
        ...EMPTY_SYNC_STATE,
        docsBaseShas: { 'dir/a.md': shaA, 'dir/b.md': shaB },
      },
    });

    const result = await useWorkbench.getState().deleteDocEntry('dir', true);
    expect(result.ok).toBe(true);
    expect(result.cleanupFailed).toBe(2);
    expect(result.error).toContain('下次同步自动补删');
    expect(useWorkbench.getState().docsTree).toEqual([]);
    expect(useWorkbench.getState().syncState.pendingDeletes?.sort()).toEqual(['docs/dir/a.md', 'docs/dir/b.md']);
  });

  it('远端已不存在（404）视为删除成功，不记入 pendingDeletes', async () => {
    setSyncConfigured();
    const sha = fakeGitee.putRemote('docs/a.md', '# a');
    fakeGitee.setForceDelete404(true);
    useWorkbench.setState({
      docsTree: [makeDocEntry('a.md')],
      syncState: { ...EMPTY_SYNC_STATE, docsBaseShas: { 'a.md': sha } },
    });

    const result = await useWorkbench.getState().deleteDocEntry('a.md', false);
    expect(result.deletedCount).toBe(0);
    expect(result.cleanupFailed).toBe(0);
    expect(useWorkbench.getState().syncState.pendingDeletes).toEqual([]);
    expect(useWorkbench.getState().docsTree).toEqual([]);
  });
});

describe('store/workbench 打开文档时补校验 pendingLinkCheck', () => {
  beforeEach(async () => {
    await resetWorkbench();
  });

  it('命中待补校验：本地改写相对链接、写回缓存并标记脏文档', async () => {
    await setCachedDoc({
      relPath: 'index.md',
      content: '见 [方案](./old/x.md) 与 [其它](./other.md)',
      updatedAt: 1,
    });
    useWorkbench.setState({
      // 未配置同步时直接走离线缓存路径，无需网络
      syncConfig: { ...EMPTY_SYNC_CONFIG },
      syncState: {
        ...EMPTY_SYNC_STATE,
        pendingLinkCheck: [{ relPath: 'index.md', oldNorm: 'old/x.md', newNorm: 'new/x.md', isDir: false }],
        linkIndex: {},
      },
    });

    const res = await useWorkbench.getState().readDocContent('index.md');
    expect('content' in res && res.content).toBe('见 [方案](./new/x.md) 与 [其它](./other.md)');

    const cached = await getCachedDoc('index.md');
    expect(cached?.content).toBe('见 [方案](./new/x.md) 与 [其它](./other.md)');
    expect(cached?.dirty).toBe(true);

    const state = useWorkbench.getState();
    expect(state.syncState.pendingLinkCheck).toEqual([]);
    expect(state.syncState.dirtyDocs).toContain('index.md');
    expect(state.syncState.dirty).toBe(true);
    expect(state.syncState.linkIndex?.['index.md']?.sort()).toEqual(['new/x.md', 'other.md'].sort());
    // 落盘的同步状态同步更新
    const persisted = await getSyncState();
    expect(persisted.pendingLinkCheck).toEqual([]);
    expect(persisted.dirtyDocs).toContain('index.md');
  });

  it('未命中待补校验：不改内容、不标脏，只移出队列并刷新链接索引', async () => {
    await setCachedDoc({
      relPath: 'index.md',
      content: '无关链接 [其它](./other.md)',
      updatedAt: 1,
    });
    useWorkbench.setState({
      syncConfig: { ...EMPTY_SYNC_CONFIG },
      syncState: {
        ...EMPTY_SYNC_STATE,
        pendingLinkCheck: [{ relPath: 'index.md', oldNorm: 'old/x.md', newNorm: 'new/x.md', isDir: false }],
        linkIndex: {},
      },
    });

    const res = await useWorkbench.getState().readDocContent('index.md');
    expect('content' in res && res.content).toBe('无关链接 [其它](./other.md)');
    const cached = await getCachedDoc('index.md');
    expect(cached?.dirty).toBeFalsy();
    const state = useWorkbench.getState();
    expect(state.syncState.pendingLinkCheck).toEqual([]);
    expect(state.syncState.dirtyDocs).toEqual([]);
    expect(state.syncState.linkIndex?.['index.md']).toEqual(['other.md']);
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
