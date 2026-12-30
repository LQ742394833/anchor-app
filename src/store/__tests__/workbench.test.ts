import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkbench } from '@/store/workbench';
import {
  EMPTY_SYNC_CONFIG,
  EMPTY_SYNC_STATE,
  clearAllLocalData,
  getCachedDoc,
  getPinnedDocs,
  getPrefs,
  getSyncConfig,
  getSyncState,
  saveLocalWorkspace,
  saveSyncConfig,
  setCachedDoc,
  setCachedDocBlob,
} from '@/storage/db';
import { createEmptyWorkspace } from '@/domain/merge';
import { shiftDate, todayStr } from '@/domain/date';
import type { Note, Task } from '@/domain/types';
import { isActive } from '@/domain/types';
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
  /** 明文 → base64（与真实 Gitee contents 接口 content 字段同格式，验证解码链路） */
  const toBase64 = (text: string): string => {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin);
  };
  const fromBase64 = (b64: string): string => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  };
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
        // git blobs：返回 base64 内容（getBlobText / getBlobBytes 共用）
        const blobMatch = /\/git\/blobs\/(.+)$/.exec(req.path);
        if (blobMatch && req.method === 'GET') {
          const target = [...files.entries()].find(([, f]) => f.sha === blobMatch[1]);
          if (!target) return { status: 404, ok: false, data: { message: 'blob not found' } };
          return ok({ sha: target[1].sha, content: toBase64(target[1].text), encoding: 'base64' });
        }
        const contentMatch = /\/contents\/(.+)$/.exec(req.path);
        if (contentMatch) {
          const filePath = contentMatch[1]
            .split('/')
            .map((seg) => decodeURIComponent(seg))
            .join('/');
          if (req.method === 'GET') {
            const existing = files.get(filePath);
            if (!existing) return { status: 404, ok: false, data: { message: 'not found' } };
            return ok({
              content: toBase64(existing.text),
              encoding: 'base64',
              sha: existing.sha,
              type: 'file',
            });
          }
          if (req.method === 'DELETE') {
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
          if (req.method === 'POST' || req.method === 'PUT') {
            const body = (req.body ?? {}) as { content?: string; sha?: string };
            const existing = files.get(filePath);
            if (req.method === 'PUT') {
              if (!existing) return { status: 404, ok: false, data: { message: 'not found' } };
              if (existing.sha !== body.sha) {
                return { status: 422, ok: false, data: { message: 'sha mismatch' } };
              }
            } else if (existing) {
              // POST 已存在同名文件 → 409（与 Gitee 行为一致）
              return { status: 409, ok: false, data: { message: 'file exists' } };
            }
            const text = body.content ? fromBase64(body.content) : '';
            seq += 1;
            const sha = `sha${seq}`;
            files.set(filePath, { sha, text });
            return ok({ content: { sha, path: filePath } }, req.method === 'POST' ? 201 : 200);
          }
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
    const db = await openDB('anchor-mobile-db', 3);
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
    const db = await openDB('anchor-mobile-db', 3);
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
    const db = await openDB('anchor-mobile-db', 3);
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
    const db = await openDB('anchor-mobile-db', 3);
    await db.clear('kv');
    db.close();

    // 读取时自动回填
    const restored = await getSyncConfig();
    expect(restored.repo).toBe('xiaoaijun/my-daily-report');
    expect(restored.token).toBe('tok-abc-123');
    expect(restored.branch).toBe('main');

    // 并写回了 IndexedDB，后续读取不再依赖镜像
    const db2 = await openDB('anchor-mobile-db', 3);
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

describe('store/workbench 知识库新建 / 重命名 / 副本 / 收藏 / 引用链接', () => {
  beforeEach(async () => {
    fakeGitee.reset();
    await resetWorkbench();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('createDocEntry 未配置 / 同步中 / 父目录不存在 / 重名时拒绝，不触碰远端', async () => {
    useWorkbench.setState({ docsTree: [makeDocEntry('dir', true)] });

    const notConfigured = await useWorkbench.getState().createDocEntry('', '方案', 'doc');
    expect(notConfigured).toMatchObject({ ok: false, error: expect.stringContaining('Gitee') });

    setSyncConfigured();
    useWorkbench.setState({ syncing: true });
    const syncing = await useWorkbench.getState().createDocEntry('', '方案', 'doc');
    expect(syncing).toMatchObject({ ok: false, error: expect.stringContaining('同步进行中') });
    useWorkbench.setState({ syncing: false });

    const missingParent = await useWorkbench.getState().createDocEntry('ghost', '方案', 'doc');
    expect(missingParent).toMatchObject({ ok: false, error: expect.stringContaining('目标目录不存在') });

    // 同名冲突（大小写不敏感）
    useWorkbench.setState({ docsTree: [makeDocEntry('dir', true), makeDocEntry('dir/', false)] });
    const conflictDoc = await useWorkbench.getState().createDocEntry('', 'README', 'doc');
    expect(conflictDoc.ok).toBe(true);
    const caseConflict = await useWorkbench.getState().createDocEntry('', 'readme', 'doc');
    expect(caseConflict.ok).toBe(false);
    expect(fakeGitee.requests.filter((r) => r.method === 'POST')).toHaveLength(1);
    expect(fakeGitee.requests.some((r) => r.method === 'POST')).toBe(true);
  });

  it('createDocEntry 新建 Markdown 文档：写入 `# 标题\\n\\n`，并更新本地索引 / 基线 / 缓存', async () => {
    setSyncConfigured();
    const result = await useWorkbench.getState().createDocEntry('', '方案设计', 'doc');
    expect(result.ok).toBe(true);
    expect(result.relPath).toBe('方案设计.md');

    const remote = fakeGitee.files.get('docs/方案设计.md');
    expect(remote?.text).toBe('# 方案设计\n\n');

    const postReq = fakeGitee.requests.find((r) => r.method === 'POST');
    expect(postReq?.path).toContain('/contents/docs/');

    const state = useWorkbench.getState();
    expect(state.docsTree.map((e) => e.relPath)).toContain('方案设计.md');
    expect(state.syncState.docsBaseShas['方案设计.md']).toBe(remote?.sha);
    expect(state.syncState.docUpdatedAt['方案设计.md']).toBeGreaterThan(0);
    expect(state.syncState.linkIndex?.['方案设计.md']).toEqual([]);

    const cached = await getCachedDoc('方案设计.md');
    expect(cached).toMatchObject({ content: '# 方案设计\n\n', dirty: false, sha: remote?.sha, baseSha: remote?.sha });
  });

  it('createDocEntry 在已有目录下新建文档：补齐父子目录节点并写入正确路径', async () => {
    setSyncConfigured();
    const shaDir = fakeGitee.putRemote('docs/项目/.keep', '');
    useWorkbench.setState({
      docsTree: [makeDocEntry('项目', true)],
      syncState: { ...EMPTY_SYNC_STATE, docsBaseShas: {} },
    });
    expect(shaDir).toMatch(/^sha/);

    const result = await useWorkbench.getState().createDocEntry('项目', '子目录/备忘', 'doc');
    // 名称含 `/` 会被清洗为 `-`（不允许嵌套创建）
    expect(result.ok).toBe(true);
    expect(result.relPath).toBe('项目/子目录-备忘.md');
    expect(fakeGitee.files.get('docs/项目/子目录-备忘.md')?.text).toBe('# 子目录-备忘\n\n');
    expect(useWorkbench.getState().docsTree.map((e) => e.relPath)).toEqual(
      ['项目', '项目/子目录-备忘.md'].sort((a, b) => a.localeCompare(b)),
    );
  });

  it('createDocEntry 新建目录：写入 `.keep` 占位文件，目录节点进入索引且无基线', async () => {
    setSyncConfigured();
    const result = await useWorkbench.getState().createDocEntry('', '空目录', 'dir');
    expect(result).toMatchObject({ ok: true, relPath: '空目录' });
    expect(fakeGitee.files.has('docs/空目录/.keep')).toBe(true);
    // v1.9.8：Gitee 拒绝空 content，占位文件必须写换行
    expect(fakeGitee.files.get('docs/空目录/.keep')?.text).toBe('\n');

    const state = useWorkbench.getState();
    const node = state.docsTree.find((e) => e.relPath === '空目录');
    expect(node).toMatchObject({ isDir: true, name: '空目录' });
    // 占位文件不是文档，不进入基线、不上缓存
    expect(state.syncState.docsBaseShas['空目录']).toBeUndefined();
    expect(await getCachedDoc('空目录')).toBeUndefined();
  });

  it('createDocEntry 拦截保留名 meta.json 与非法空名称', async () => {
    setSyncConfigured();
    const reservedDir = await useWorkbench.getState().createDocEntry('', 'meta.json', 'dir');
    expect(reservedDir).toMatchObject({ ok: false, error: expect.stringContaining('保留') });

    const emptyDoc = await useWorkbench.getState().createDocEntry('', '   ', 'doc');
    // 空名称回退为「未命名文档.md」，属于受管文档，允许创建
    expect(emptyDoc).toMatchObject({ ok: true, relPath: '未命名文档.md' });
  });

  it('renameDocEntry 文档改名保留原后缀（md/pdf/html）并迁移索引与缓存', async () => {
    setSyncConfigured();
    const sha = fakeGitee.putRemote('docs/旧名.md', '[旧名内容](./other.md)');
    fakeGitee.putRemote('docs/other.md', '# 其他');
    await setCachedDoc({ relPath: '旧名.md', content: '[旧名内容](./other.md)', updatedAt: 1 });
    useWorkbench.setState({
      docsTree: [makeDocEntry('旧名.md'), makeDocEntry('other.md')],
      syncState: {
        ...EMPTY_SYNC_STATE,
        docsBaseShas: { '旧名.md': sha, 'other.md': 'x' },
        linkIndex: { '旧名.md': ['other.md'], 'other.md': [] },
      },
      pinnedDocs: ['旧名.md'],
    });

    const result = await useWorkbench.getState().renameDocEntry('旧名.md', '新名字');
    expect(result).toMatchObject({ ok: true, newRelPath: '新名字.md' });
    expect(fakeGitee.files.has('docs/新名字.md')).toBe(true);
    expect(fakeGitee.files.has('docs/旧名.md')).toBe(false);

    const state = useWorkbench.getState();
    expect(state.docsTree.map((e) => e.relPath).sort()).toEqual(['other.md', '新名字.md'].sort());
    expect(state.syncState.docsBaseShas['旧名.md']).toBeUndefined();
    expect(state.syncState.docsBaseShas['新名字.md']).toBe(
      fakeGitee.files.get('docs/新名字.md')?.sha,
    );
    expect(state.pinnedDocs).toEqual(['新名字.md']);
    expect(await getCachedDoc('旧名.md')).toBeUndefined();
    expect((await getCachedDoc('新名字.md'))?.content).toContain('旧名内容');
  });

  it('renameDocEntry 名称未变、同名冲突、目标不存在时短路或拒绝', async () => {
    setSyncConfigured();
    const sha = fakeGitee.putRemote('docs/a.md', '# a');
    fakeGitee.putRemote('docs/b.md', '# b');
    useWorkbench.setState({
      docsTree: [makeDocEntry('a.md'), makeDocEntry('b.md')],
      syncState: { ...EMPTY_SYNC_STATE, docsBaseShas: { 'a.md': sha, 'b.md': 'x' } },
    });

    await expect(useWorkbench.getState().renameDocEntry('a.md', 'a.md')).resolves.toEqual({
      ok: true,
      newRelPath: 'a.md',
    });
    const conflict = await useWorkbench.getState().renameDocEntry('a.md', 'b');
    expect(conflict).toMatchObject({ ok: false, error: expect.stringContaining('同名') });
    const missing = await useWorkbench.getState().renameDocEntry('ghost.md', 'x');
    expect(missing).toMatchObject({ ok: false, error: expect.stringContaining('不存在') });
  });

  it('renameDocEntry PDF / HTML 保留原扩展名', async () => {
    setSyncConfigured();
    const shaPdf = fakeGitee.putRemote('docs/手册.pdf', 'PDFDATA');
    const shaHtml = fakeGitee.putRemote('docs/页面.html', '<h1>x</h1>');
    useWorkbench.setState({
      docsTree: [makeDocEntry('手册.pdf'), makeDocEntry('页面.html')],
      syncState: { ...EMPTY_SYNC_STATE, docsBaseShas: { '手册.pdf': shaPdf, '页面.html': shaHtml } },
    });

    const pdfRes = await useWorkbench.getState().renameDocEntry('手册.pdf', '最新手册');
    expect(pdfRes).toMatchObject({ ok: true, newRelPath: '最新手册.pdf' });
    expect(fakeGitee.files.has('docs/最新手册.pdf')).toBe(true);

    const htmlRes = await useWorkbench.getState().renameDocEntry('页面.html', '演示页');
    expect(htmlRes).toMatchObject({ ok: true, newRelPath: '演示页.html' });
    expect(fakeGitee.files.get('docs/演示页.html')?.text).toBe('<h1>x</h1>');
  });

  it('renameDocEntry 目录改名迁移子树文档与 `.keep` 占位文件', async () => {
    setSyncConfigured();
    const shaDoc = fakeGitee.putRemote('docs/旧目录/a.md', '# a');
    const shaKeep = fakeGitee.putRemote('docs/旧目录/.keep', '');
    useWorkbench.setState({
      docsTree: [makeDocEntry('旧目录', true), makeDocEntry('旧目录/a.md')],
      syncState: { ...EMPTY_SYNC_STATE, docsBaseShas: { '旧目录/a.md': shaDoc } },
      pinnedDocs: ['旧目录/a.md'],
    });

    const result = await useWorkbench.getState().renameDocEntry('旧目录', '新目录');
    expect(result).toMatchObject({ ok: true, newRelPath: '新目录' });
    expect(fakeGitee.files.has('docs/新目录/a.md')).toBe(true);
    expect(fakeGitee.files.has('docs/旧目录/a.md')).toBe(false);
    // `.keep` 占位文件一并迁移到新目录并清理旧目录
    expect(fakeGitee.files.has('docs/新目录/.keep')).toBe(true);
    expect(fakeGitee.files.has('docs/旧目录/.keep')).toBe(false);
    expect(shaKeep).toMatch(/^sha/);

    const state = useWorkbench.getState();
    expect(state.docsTree.map((e) => e.relPath).sort()).toEqual(['新目录', '新目录/a.md'].sort());
    expect(state.pinnedDocs).toEqual(['新目录/a.md']);
  });

  it('duplicateDocEntry 仅支持 Markdown；同目录按「副本 / 副本 2」递进命名', async () => {
    setSyncConfigured();
    const sha = fakeGitee.putRemote('docs/方案.md', '# 方案\n\n正文');
    await setCachedDoc({ relPath: '方案.md', content: '# 方案\n\n正文', updatedAt: 1 });
    useWorkbench.setState({
      docsTree: [makeDocEntry('方案.md'), makeDocEntry('手册.pdf')],
      syncState: { ...EMPTY_SYNC_STATE, docsBaseShas: { '方案.md': sha, '手册.pdf': 'p' } },
    });

    const pdfRes = await useWorkbench.getState().duplicateDocEntry('手册.pdf');
    expect(pdfRes).toMatchObject({ ok: false, error: expect.stringContaining('Markdown') });

    const first = await useWorkbench.getState().duplicateDocEntry('方案.md');
    expect(first).toMatchObject({ ok: true, newRelPath: '方案 副本.md' });
    expect(fakeGitee.files.get('docs/方案 副本.md')?.text).toBe('# 方案\n\n正文');

    const second = await useWorkbench.getState().duplicateDocEntry('方案.md');
    expect(second).toMatchObject({ ok: true, newRelPath: '方案 副本 2.md' });

    const state = useWorkbench.getState();
    expect(state.docsTree.map((e) => e.relPath)).toContain('方案 副本 2.md');
    expect(await getCachedDoc('方案 副本.md')).toMatchObject({ content: '# 方案\n\n正文' });
  });

  it('togglePinDoc 对文件与目录均可切换收藏并落盘，不存在项被忽略', async () => {
    useWorkbench.setState({
      docsTree: [makeDocEntry('dir', true), makeDocEntry('a.md'), makeDocEntry('手册.pdf')],
      pinnedDocs: [],
    });

    await useWorkbench.getState().togglePinDoc('ghost.md');
    expect(useWorkbench.getState().pinnedDocs).toEqual([]);

    await useWorkbench.getState().togglePinDoc('a.md');
    await useWorkbench.getState().togglePinDoc('手册.pdf');
    await useWorkbench.getState().togglePinDoc('dir');
    expect(useWorkbench.getState().pinnedDocs).toEqual(['a.md', '手册.pdf', 'dir']);
    expect(await getPinnedDocs()).toEqual(['a.md', '手册.pdf', 'dir']);

    await useWorkbench.getState().togglePinDoc('a.md');
    expect(useWorkbench.getState().pinnedDocs).toEqual(['手册.pdf', 'dir']);
  });

  it('copyDocRefLink 生成相对引用链接并写入剪贴板；跨根场景返回失败', async () => {
    const copied: string[] = [];
    vi.stubGlobal('navigator', {
      clipboard: { writeText: async (text: string) => { copied.push(text); } },
    });
    vi.stubGlobal('window', { isSecureContext: true });

    const res = await useWorkbench.getState().copyDocRefLink('方案/架构.md', '索引.md');
    expect(res).toEqual({ ok: true, link: '[架构](./方案/架构.md)' });
    expect(copied).toEqual(['[架构](./方案/架构.md)']);

    const fromRoot = await useWorkbench.getState().copyDocRefLink('方案/架构.md');
    expect(fromRoot.link).toBe('[架构](./方案/架构.md)');

    // 跨根（外部挂载根 `.ext/<rootId>/...` vs 工作区根）无法生成相对链接
    const crossRoot = await useWorkbench.getState().copyDocRefLink('方案/架构.md', '.ext/other/note.md');
    expect(crossRoot).toEqual({ ok: false, link: '' });
  });

  it('readHtmlDocContent 仅接受 HTML 文档；缓存命中直接返回，未缓存时经 contents 拉取并回写缓存', async () => {
    const wrongType = await useWorkbench.getState().readHtmlDocContent('a.md');
    expect(wrongType).toEqual({ error: '仅支持 HTML 文档预览' });

    // 未配置同步 + 有缓存 → 直接读缓存
    await setCachedDoc({ relPath: 'p.html', content: '<h1>缓存</h1>', updatedAt: 1 });
    const cachedRes = await useWorkbench.getState().readHtmlDocContent('p.html');
    expect(cachedRes).toEqual({ content: '<h1>缓存</h1>', fromCache: true });

    // 未配置同步且无缓存 → 明确报错
    const noCacheNoConfig = await useWorkbench.getState().readHtmlDocContent('q.html');
    expect(noCacheNoConfig).toEqual({ error: expect.stringContaining('Gitee') });

    // 已配置同步，远端拉取并写入缓存
    setSyncConfigured();
    const sha = fakeGitee.putRemote('docs/q.html', '<p>远端</p>');
    useWorkbench.setState({
      syncState: { ...EMPTY_SYNC_STATE, docsBaseShas: { 'q.html': sha } },
    });
    const remoteRes = await useWorkbench.getState().readHtmlDocContent('q.html');
    expect(remoteRes).toEqual({ content: '<p>远端</p>', fromCache: false });
    expect(await getCachedDoc('q.html')).toMatchObject({ content: '<p>远端</p>', dirty: false });
  });

  it('readDocBlob 缓存命中直接返回；未缓存时按基线 sha 拉取二进制并缓存', async () => {
    // 未配置且无缓存 → 抛错
    await expect(useWorkbench.getState().readDocBlob('手册.pdf')).rejects.toThrow('Gitee');

    // 预置缓存 → 直接命中
    const cachedBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'application/pdf' });
    await setCachedDocBlob({ relPath: '手册.pdf', blob: cachedBlob, sha: 's-cached', updatedAt: 1 });
    const hit = await useWorkbench.getState().readDocBlob('手册.pdf');
    expect(hit.fromCache).toBe(true);
    expect(hit.blob.size).toBe(3);

    // 未缓存 → 经 git blobs 拉取并缓存
    setSyncConfigured();
    const sha = fakeGitee.putRemote('docs/远端.pdf', 'PDF-BYTES');
    useWorkbench.setState({
      syncState: { ...EMPTY_SYNC_STATE, docsBaseShas: { '远端.pdf': sha } },
    });
    const fetched = await useWorkbench.getState().readDocBlob('远端.pdf');
    expect(fetched.fromCache).toBe(false);
    expect(fetched.blob.type).toBe('application/pdf');
    expect(await fetched.blob.text()).toBe('PDF-BYTES');
  });

  it('restoreTask 只恢复处于软删除态的任务，未删除或不存在的返回 false', async () => {
    const task = makeTask('soft-deleted');
    useWorkbench.setState({
      workspace: { ...useWorkbench.getState().workspace, tasks: [task] },
    });

    // 未删除 → 拒绝
    expect(useWorkbench.getState().restoreTask('soft-deleted')).toBe(false);
    // 不存在 → 拒绝
    expect(useWorkbench.getState().restoreTask('ghost')).toBe(false);

    useWorkbench.getState().softDeleteTask('soft-deleted');
    expect(useWorkbench.getState().workspace.tasks[0].deletedAt).toBeTypeOf('number');
    expect(isActive(useWorkbench.getState().workspace.tasks[0])).toBe(false);

    expect(useWorkbench.getState().restoreTask('soft-deleted')).toBe(true);
    const restored = useWorkbench.getState().workspace.tasks[0];
    expect(restored.deletedAt).toBeUndefined();
    expect(isActive(restored)).toBe(true);
    // 已恢复后再调用 → 无删除标记可撤，返回 false
    expect(useWorkbench.getState().restoreTask('soft-deleted')).toBe(false);
  });

  it('导出备份后再导入：工作区与收藏恢复且标记为待推送，备份不含令牌', async () => {
    useWorkbench.setState({
      workspace: {
        ...useWorkbench.getState().workspace,
        tasks: [makeTask('t1', { title: '保留的待办' })],
      },
      pinnedDocs: ['a.md'],
      syncConfig: { ...EMPTY_SYNC_CONFIG, repo: 'o/r', token: 'secret-token-value' },
    });
    const payload = useWorkbench.getState().exportWorkspaceBackup();
    expect(JSON.stringify(payload)).not.toContain('secret-token-value');

    // 清空本地后导入
    useWorkbench.setState({
      workspace: createEmptyWorkspace(todayStr()),
      pinnedDocs: [],
      syncState: { ...EMPTY_SYNC_STATE },
    });
    await useWorkbench.getState().importWorkspaceBackup(payload);
    expect(useWorkbench.getState().workspace.tasks.map((t) => t.id)).toEqual(['t1']);
    expect(useWorkbench.getState().pinnedDocs).toEqual(['a.md']);
    const state = useWorkbench.getState().syncState;
    expect(state.dirty).toBe(true);
    expect(state.dirtyShards).toEqual(['meta.json', 'tasks.json', 'projects.json', 'notes.json']);
  });
});

describe('store/workbench 回收站（恢复 / 彻底删除 / 清空）', () => {
  /** 构造一条随手记 */
  const makeNote = (id: string, overrides: Partial<Note> = {}): Note => ({
    id,
    text: `随手记 ${id}`,
    tags: [],
    attachments: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  });

  beforeEach(() => {
    useWorkbench.setState({
      workspace: createEmptyWorkspace(todayStr()),
      docsTree: [],
      syncConfig: { ...EMPTY_SYNC_CONFIG },
      syncState: { ...EMPTY_SYNC_STATE },
    });
  });

  it('restoreNote 只恢复已软删除的随手记', () => {
    useWorkbench.setState({
      workspace: { ...useWorkbench.getState().workspace, notes: [makeNote('n1')] },
    });
    // 未删除 → 拒绝
    expect(useWorkbench.getState().restoreNote('n1')).toBe(false);
    expect(useWorkbench.getState().restoreNote('ghost')).toBe(false);

    useWorkbench.getState().softDeleteNote('n1');
    expect(useWorkbench.getState().workspace.notes[0].deletedAt).toBeTypeOf('number');

    expect(useWorkbench.getState().restoreNote('n1')).toBe(true);
    const restored = useWorkbench.getState().workspace.notes[0];
    expect(restored.deletedAt).toBeUndefined();
    expect(isActive(restored)).toBe(true);
  });

  it('purgeDeletedTask / purgeDeletedNote 只能物理删除已软删除的记录', () => {
    useWorkbench.setState({
      workspace: {
        ...useWorkbench.getState().workspace,
        tasks: [makeTask('t-active'), makeTask('t-deleted', { deletedAt: Date.now() })],
        notes: [makeNote('n-active'), makeNote('n-deleted', { deletedAt: Date.now() })],
      },
    });

    // 活跃任务不允许被物理移除
    expect(useWorkbench.getState().purgeDeletedTask('t-active')).toBe(false);
    expect(useWorkbench.getState().workspace.tasks.map((t) => t.id)).toContain('t-active');
    expect(useWorkbench.getState().purgeDeletedTask('t-deleted')).toBe(true);
    expect(useWorkbench.getState().workspace.tasks.map((t) => t.id)).toEqual(['t-active']);

    expect(useWorkbench.getState().purgeDeletedNote('n-active')).toBe(false);
    expect(useWorkbench.getState().purgeDeletedNote('n-deleted')).toBe(true);
    expect(useWorkbench.getState().workspace.notes.map((n) => n.id)).toEqual(['n-active']);
    // 已彻底删除后再调用 → false
    expect(useWorkbench.getState().purgeDeletedTask('t-deleted')).toBe(false);
  });

  it('purgeAllDeleted 只清空已软删除记录并返回移除条数', () => {
    useWorkbench.setState({
      workspace: {
        ...useWorkbench.getState().workspace,
        tasks: [
          makeTask('t1'),
          makeTask('t2', { deletedAt: Date.now() }),
          makeTask('t3', { deletedAt: Date.now() }),
        ],
        notes: [makeNote('n1'), makeNote('n2', { deletedAt: Date.now() })],
      },
    });
    const removed = useWorkbench.getState().purgeAllDeleted();
    expect(removed).toBe(3);
    expect(useWorkbench.getState().workspace.tasks.map((t) => t.id)).toEqual(['t1']);
    expect(useWorkbench.getState().workspace.notes.map((n) => n.id)).toEqual(['n1']);
    // 再次调用无可移除 → 0
    expect(useWorkbench.getState().purgeAllDeleted()).toBe(0);
  });
});

describe('workbench 本地导航样式偏好 navStyle', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('默认回落 wave，切换 capsule / assistive 立即生效并同步持久化至 IndexedDB 与 localStorage 且不污染同步脏分片', async () => {
    const ls = installLocalStorageStub();
    const { DEFAULT_PREFS, PREFS_STORAGE_KEY, normalizeNavStyle } = await import('@/storage/db');
    useWorkbench.setState({
      prefs: { ...DEFAULT_PREFS },
      syncState: { ...EMPTY_SYNC_STATE },
    });

    expect(normalizeNavStyle(undefined)).toBe('wave');
    expect(normalizeNavStyle('invalid')).toBe('wave');
    expect(normalizeNavStyle('capsule')).toBe('capsule');
    expect(normalizeNavStyle('assistive')).toBe('assistive');

    // 初始默认值为 wave
    const initial = await getPrefs();
    expect(initial.navStyle).toBe('wave');

    // 切换到液态胶囊
    await useWorkbench.getState().updatePrefs({ navStyle: 'capsule' });
    expect(useWorkbench.getState().prefs.navStyle).toBe('capsule');
    expect((await getPrefs()).navStyle).toBe('capsule');
    expect(JSON.parse(ls.get(PREFS_STORAGE_KEY) || '{}').navStyle).toBe('capsule');

    // 切换到悬浮小白点
    await useWorkbench.getState().updatePrefs({ navStyle: 'assistive' });
    expect(useWorkbench.getState().prefs.navStyle).toBe('assistive');
    expect((await getPrefs()).navStyle).toBe('assistive');
    expect(JSON.parse(ls.get(PREFS_STORAGE_KEY) || '{}').navStyle).toBe('assistive');

    // 本地设备偏好绝不产生远端同步脏分片
    expect(useWorkbench.getState().syncState.dirty).toBe(false);
    expect(useWorkbench.getState().syncState.dirtyShards).toEqual([]);
  });
});
