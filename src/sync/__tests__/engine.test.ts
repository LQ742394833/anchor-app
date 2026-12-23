import { describe, expect, it } from 'vitest';
import { createEmptyWorkspace } from '@/domain/merge';
import type { Note, Task, WorkspaceData } from '@/domain/types';
import { todayStr } from '@/domain/date';
import type { DocEntry } from '@/domain/docs';
import type { SyncConfig } from '@/app-types';
import { SyncError } from '@/app-types';
import { EMPTY_SYNC_STATE, type SyncState } from '@/storage/db';
import { base64ToUtf8, utf8ToBase64, parseRepoPath, normalizeRepoPath } from '../gitee';
import { formatCommitMessage, runSync, serializeShard, testConnection, type SyncStorageAdapter } from '../engine';
import type { HttpTransport, TransportRequest, TransportResponse } from '../transport';

/** 测试用配置：仓库 owner/repo，分支 main，假令牌 */
const CONFIG: SyncConfig = {
  repo: 'tester/anchor-data',
  branch: 'main',
  token: 'fake-token',
  autoPull: true,
  autoPush: false,
};

/** 内存版远端仓库文件表：path -> { sha, text } */
interface FakeFile {
  sha: string;
  text: string;
}

/**
 * 伪造的 Gitee API v5 仓库：只用内存字典模拟分支、文件树、Blob 与 contents 写接口。
 * 通过 `failNextWriteStatus` 可注入一次写冲突（409/422），验证引擎整轮重试。
 */
class FakeGitee implements HttpTransport {
  readonly kind = 'proxy' as const;
  files = new Map<string, FakeFile>();
  writes: Array<{ method: string; path: string; body: unknown }> = [];
  private shaSeq = 0;
  private failNextWriteStatus: number | null = null;
  /** 409 冲突时模拟「PC 端同时写入」的钩子，在返回冲突前调用 */
  onConflictHook: (() => void) | null = null;

  /** 写入或覆盖一个远端文件，返回其 sha */
  putRemote(path: string, text: string): string {
    this.shaSeq += 1;
    const sha = `sha${this.shaSeq}`;
    this.files.set(path, { sha, text });
    return sha;
  }

  /** 让下一次写请求返回指定状态码（仅一次） */
  failNextWrite(status: number): void {
    this.failNextWriteStatus = status;
  }

  private ok(data: unknown, status = 200): TransportResponse {
    return { status, ok: status >= 200 && status < 300, data };
  }

  async request(req: TransportRequest): Promise<TransportResponse> {
    const path = req.path;

    // 分支 HEAD
    const branchMatch = /^repos\/[^/]+\/[^/]+\/branches\/(.+)$/.exec(path);
    if (branchMatch && req.method === 'GET') {
      const name = decodeURIComponent(branchMatch[1]);
      if (name !== CONFIG.branch) {
        return { status: 404, ok: false, data: { message: 'branch not found' } };
      }
      return this.ok({ name, commit: { sha: `head-${this.shaSeq}` } });
    }

    // 递归文件树
    const treeMatch = /^repos\/[^/]+\/[^/]+\/git\/trees\/(.+)$/.exec(path);
    if (treeMatch && req.method === 'GET') {
      const tree = [...this.files.entries()].map(([p, f]) => ({
        path: p,
        sha: f.sha,
        size: f.text.length,
        type: 'blob',
      }));
      return this.ok({ tree, truncated: false });
    }

    // Blob 读取
    const blobMatch = /^repos\/[^/]+\/[^/]+\/git\/blobs\/([^/]+)$/.exec(path);
    if (blobMatch && req.method === 'GET') {
      const sha = decodeURIComponent(blobMatch[1]);
      const found = [...this.files.values()].find((f) => f.sha === sha);
      if (!found) return { status: 404, ok: false, data: { message: 'blob not found' } };
      return this.ok({ content: utf8ToBase64(found.text), encoding: 'base64' });
    }

    // 写入文件
    const contentsMatch = /^repos\/[^/]+\/[^/]+\/contents\/(.+)$/.exec(path);
    if (contentsMatch && (req.method === 'POST' || req.method === 'PUT')) {
      const filePath = contentsMatch[1]
        .split('/')
        .map((seg) => decodeURIComponent(seg))
        .join('/');
      this.writes.push({ method: req.method, path: filePath, body: req.body });

      if (this.failNextWriteStatus !== null) {
        const status = this.failNextWriteStatus;
        this.failNextWriteStatus = null;
        this.onConflictHook?.();
        return { status, ok: false, data: { message: 'sha mismatch' } };
      }

      const body = req.body as { content: string; sha?: string };
      const existing = this.files.get(filePath);
      if (req.method === 'PUT' && (!existing || existing.sha !== body.sha)) {
        return { status: 422, ok: false, data: { message: 'sha mismatch' } };
      }
      if (req.method === 'POST' && existing) {
        return { status: 422, ok: false, data: { message: 'file exists' } };
      }
      const sha = this.putRemote(filePath, base64ToUtf8(body.content));
      return this.ok({ content: { sha } }, 201);
    }

    return { status: 404, ok: false, data: { message: `unhandled ${req.method} ${path}` } };
  }
}

/** 内存版 SyncStorageAdapter（替代 IndexedDB） */
class MemoryStorage implements SyncStorageAdapter {
  workspace: WorkspaceData | null = null;
  syncState: SyncState = { ...EMPTY_SYNC_STATE, lastSyncedShas: {}, docsBaseShas: {} };
  docsTree: DocEntry[] = [];

  async loadWorkspace() {
    return this.workspace;
  }
  async saveWorkspace(data: WorkspaceData) {
    this.workspace = data;
  }
  async loadSyncState() {
    return this.syncState;
  }
  async saveSyncState(state: SyncState) {
    this.syncState = state;
  }
  async loadDocsTree() {
    return this.docsTree;
  }
  async saveDocsTree(tree: DocEntry[]) {
    this.docsTree = tree;
  }
}

/** 构造一条最小可用的任务 */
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

/** 构造一条最小可用的随手记 */
function makeNote(id: string): Note {
  const now = Date.now();
  return { id, text: `灵感 ${id}`, tags: [], attachments: [], createdAt: now, updatedAt: now };
}

function makeWorkspace(partial: Partial<WorkspaceData> = {}): WorkspaceData {
  return { ...createEmptyWorkspace(todayStr()), ...partial };
}

describe('sync/gitee 基础工具', () => {
  it('parseRepoPath 只接受 owner/repo 两段路径', () => {
    expect(parseRepoPath('tester/anchor-data')).toEqual({ owner: 'tester', repo: 'anchor-data' });
    expect(() => parseRepoPath('tester')).toThrow(SyncError);
    expect(() => parseRepoPath('a/b/c')).toThrow(SyncError);
  });

  it('normalizeRepoPath 兼容完整 Gitee 地址与 .git 后缀', () => {
    expect(normalizeRepoPath('  https://gitee.com/xiaoaijun/my-daily-report.git  ')).toBe(
      'xiaoaijun/my-daily-report',
    );
    expect(normalizeRepoPath('gitee.com/xiaoaijun/my-daily-report')).toBe(
      'xiaoaijun/my-daily-report',
    );
    expect(normalizeRepoPath('git@gitee.com:xiaoaijun/my-daily-report.git')).toBe(
      'xiaoaijun/my-daily-report',
    );
    expect(normalizeRepoPath('xiaoaijun/my-daily-report/')).toBe('xiaoaijun/my-daily-report');
    expect(normalizeRepoPath('xiaoaijun/my-daily-report?tab=readme')).toBe(
      'xiaoaijun/my-daily-report',
    );
    expect(normalizeRepoPath('')).toBe('');
  });

  it('parseRepoPath 支持直接粘贴完整仓库地址，并对非法字符报错', () => {
    expect(parseRepoPath('https://gitee.com/xiaoaijun/my-daily-report.git')).toEqual({
      owner: 'xiaoaijun',
      repo: 'my-daily-report',
    });
    expect(() => parseRepoPath('https://github.com/foo/bar')).toThrow(SyncError);
    expect(() => parseRepoPath('owner/repo with space')).toThrow(SyncError);
    expect(() => parseRepoPath('https://gitee.com/owner/repo/extra')).toThrow(SyncError);
  });

  it('Base64 编解码支持中文与换行', () => {
    const text = '锚点移动端\n第二行 sync(anchor-mobile)';
    expect(base64ToUtf8(utf8ToBase64(text))).toBe(text);
  });

  it('formatCommitMessage 使用固定前缀与本地时间', () => {
    const msg = formatCommitMessage(new Date(2026, 11, 23, 9, 5));
    expect(msg).toBe('sync(anchor-mobile): 2026-12-23 09:05');
  });

  it('serializeShard 统一 2 空格缩进并保留末尾换行', () => {
    expect(serializeShard('tasks', [{ a: 1 }])).toBe('[\n  {\n    "a": 1\n  }\n]\n');
  });
});

describe('sync/engine 双向同步', () => {
  it('首次同步：拉取远端分片合并进本地，且不修改 stickies 等 PC 专属文件', async () => {
    const transport = new FakeGitee();
    transport.putRemote('tasks.json', JSON.stringify([makeTask('remote-1')], null, 2) + '\n');
    transport.putRemote('stickies.json', JSON.stringify([{ id: 's1' }]) + '\n');

    const storage = new MemoryStorage();
    storage.workspace = makeWorkspace();

    const result = await runSync(CONFIG, storage, transport);

    expect(result.pulled).toEqual(['tasks.json']);
    // 远端没有 projects/notes，本地为空；meta 未显式改动 → 不应产生任何写入
    expect(result.pushed).toEqual([]);
    expect(result.workspace.tasks.map((t) => t.id)).toEqual(['remote-1']);
    // 合并结果里的 stickies 保持为空数组，绝不把 PC 便签写进仓库
    expect(result.workspace.stickies).toEqual([]);
    expect(transport.files.has('stickies.json')).toBe(true);
    expect(transport.writes).toEqual([]);
    // 文档目录索引被回写
    expect(result.syncState.lastSyncAt).not.toBeNull();
    expect(result.syncState.dirty).toBe(false);
    expect(result.syncState.dirtyShards).toEqual([]);
    // 远端不存在 docs 目录时索引为空
    expect(storage.docsTree).toEqual([]);
  });

  it('合并本地与远端：LWW 后仅推送真正变化的分片，PUT 携带旧 sha', async () => {
    const transport = new FakeGitee();
    const now = Date.now();
    // 远端已有 tasks.json（含 remote-1）与 notes.json（含 note-old）
    const remoteTasksSha = transport.putRemote(
      'tasks.json',
      JSON.stringify([makeTask('remote-1', { updatedAt: now - 1000 })], null, 2) + '\n',
    );
    transport.putRemote(
      'notes.json',
      JSON.stringify([makeNote('note-old')], null, 2) + '\n',
    );

    const storage = new MemoryStorage();
    // 本地：新增一条任务（dirty tasks.json）+ 一条本地独有随手记（dirty notes.json）
    storage.workspace = makeWorkspace({
      tasks: [makeTask('local-1', { updatedAt: now })],
      notes: [makeNote('note-local')],
    });
    storage.syncState = {
      ...EMPTY_SYNC_STATE,
      dirty: true,
      dirtyShards: ['tasks.json', 'notes.json'],
    };
    // 模拟上次同步基线为空，让本次必须全量拉取对比
    storage.syncState.lastSyncedShas = {};

    const result = await runSync(CONFIG, storage, transport);

    // 拉取：tasks.json 与 notes.json SHA 均与基线不同
    expect(result.pulled).toEqual(['tasks.json', 'notes.json']);
    // 推送：两个分片合并结果都与远端不同
    expect(result.pushed).toEqual(['tasks.json', 'notes.json']);

    const taskWrite = transport.writes.find((w) => w.path === 'tasks.json');
    expect(taskWrite?.method).toBe('PUT');
    expect((taskWrite?.body as { sha: string }).sha).toBe(remoteTasksSha);

    // 合并后的任务包含双方，且本地较新的 local-1 胜出
    expect(result.workspace.tasks.map((t) => t.id).sort()).toEqual(['local-1', 'remote-1']);
    // 合并后的随手记包含双方
    expect(result.workspace.notes.map((n) => n.id).sort()).toEqual(['note-local', 'note-old']);
    // 写回远端的内容与本地合并结果一致
    const pushedTasks = JSON.parse(transport.files.get('tasks.json')!.text) as Task[];
    expect(pushedTasks.map((t) => t.id).sort()).toEqual(['local-1', 'remote-1']);
    // 同步完成后脏队列清空
    expect(result.syncState.dirty).toBe(false);
    expect(result.syncState.dirtyShards).toEqual([]);
    // 记录最新 SHA
    expect(result.syncState.lastSyncedShas['tasks.json']).toBe(transport.files.get('tasks.json')!.sha);
  });

  it('远端缺失分片时：有数据的分片走 POST 新建，空分片不创建', async () => {
    const transport = new FakeGitee();
    const storage = new MemoryStorage();
    storage.workspace = makeWorkspace({ notes: [makeNote('n1')] });
    storage.syncState = { ...EMPTY_SYNC_STATE, dirty: true, dirtyShards: ['notes.json'] };

    const result = await runSync(CONFIG, storage, transport);

    expect(result.pushed).toEqual(['notes.json']);
    const write = transport.writes.find((w) => w.path === 'notes.json');
    expect(write?.method).toBe('POST');
    // 空数组的 tasks/projects 与未显式改动的 meta 不应创建远端文件
    expect(transport.files.has('tasks.json')).toBe(false);
    expect(transport.files.has('projects.json')).toBe(false);
    expect(transport.files.has('meta.json')).toBe(false);
  });

  it('远端缺失 meta.json 时，只有本地显式标记 dirty meta.json 才新建', async () => {
    const transport = new FakeGitee();
    const storage = new MemoryStorage();
    storage.workspace = makeWorkspace();
    storage.syncState = { ...EMPTY_SYNC_STATE, dirty: true, dirtyShards: ['meta.json'] };

    const result = await runSync(CONFIG, storage, transport);

    expect(result.pushed).toEqual(['meta.json']);
    expect(transport.writes.find((w) => w.path === 'meta.json')?.method).toBe('POST');
  });

  it('无任何本地改动与远端变化时，不会重复推送', async () => {
    const transport = new FakeGitee();
    const tasksSha = transport.putRemote(
      'tasks.json',
      JSON.stringify([makeTask('t1')], null, 2) + '\n',
    );
    const storage = new MemoryStorage();
    storage.workspace = makeWorkspace();
    storage.syncState = {
      ...EMPTY_SYNC_STATE,
      lastSyncedShas: { 'tasks.json': tasksSha },
    };

    const result = await runSync(CONFIG, storage, transport);

    expect(result.pulled).toEqual([]);
    expect(result.pushed).toEqual([]);
    expect(transport.writes).toEqual([]);
  });

  it('推送遇到 409 冲突时整轮重试：重新拉取 PC 端新提交并合并双方改动', async () => {
    const transport = new FakeGitee();
    const now = Date.now();
    transport.putRemote(
      'tasks.json',
      JSON.stringify([makeTask('remote-base', { updatedAt: now - 5000 })], null, 2) + '\n',
    );
    // 第一次写 tasks.json 返回 409，同时模拟 PC 端在同步间隙提交了 remote-new
    transport.failNextWrite(409);
    transport.onConflictHook = () => {
      transport.putRemote(
        'tasks.json',
        JSON.stringify(
          [
            makeTask('remote-base', { updatedAt: now - 5000 }),
            makeTask('remote-new', { updatedAt: now + 1 }),
          ],
          null,
          2,
        ) + '\n',
      );
    };

    const storage = new MemoryStorage();
    storage.workspace = makeWorkspace({ tasks: [makeTask('local-1', { updatedAt: now })] });
    storage.syncState = { ...EMPTY_SYNC_STATE, dirty: true, dirtyShards: ['tasks.json'] };

    const result = await runSync(CONFIG, storage, transport);

    // 第一轮写 tasks.json 冲突（409），第二轮重新拉取后合并成功
    const taskWrites = transport.writes.filter((w) => w.path === 'tasks.json');
    expect(taskWrites).toHaveLength(2);
    expect(result.pushed).toEqual(['tasks.json']);
    const finalTasks = JSON.parse(transport.files.get('tasks.json')!.text) as Task[];
    expect(finalTasks.map((t) => t.id).sort()).toEqual(['local-1', 'remote-base', 'remote-new']);
  });

  it('冲突重试超过上限时抛出 SyncError(conflict)，不会静默吞错', async () => {
    const transport = new FakeGitee();
    transport.putRemote('tasks.json', JSON.stringify([makeTask('r1')], null, 2) + '\n');
    // 连续 3 次写冲突（上限 3 轮）
    transport.failNextWrite(422);
    transport.onConflictHook = () => {
      transport.failNextWrite(422);
    };

    const storage = new MemoryStorage();
    storage.workspace = makeWorkspace({ tasks: [makeTask('l1')] });
    storage.syncState = { ...EMPTY_SYNC_STATE, dirty: true, dirtyShards: ['tasks.json'] };

    await expect(runSync(CONFIG, storage, transport)).rejects.toBeInstanceOf(SyncError);
  });

  it('远端分片 JSON 非法时直接抛错并中止同步', async () => {
    const transport = new FakeGitee();
    transport.putRemote('tasks.json', '{not valid json');
    const storage = new MemoryStorage();
    storage.workspace = makeWorkspace();

    await expect(runSync(CONFIG, storage, transport)).rejects.toThrow(/不是合法 JSON/);
  });

  it('同步时根据远端树构建 docs 目录索引并记录文档基线 SHA', async () => {
    const transport = new FakeGitee();
    transport.putRemote('docs/方案/架构.md', '# 架构');
    transport.putRemote('docs/readme.md', '# 说明');
    transport.putRemote('docs/meta.json', '{}');
    transport.putRemote('docs/asset.png', 'binary');
    transport.putRemote('tasks.json', JSON.stringify([], null, 2) + '\n');

    const storage = new MemoryStorage();
    storage.workspace = makeWorkspace();

    const result = await runSync(CONFIG, storage, transport);

    const paths = storage.docsTree.map((d) => d.relPath).sort();
    expect(paths).toEqual(['readme.md', '方案', '方案/架构.md']);
    expect(storage.docsTree.find((d) => d.relPath === '方案')?.isDir).toBe(true);
    expect(result.syncState.docsBaseShas['readme.md']).toBeTruthy();
    expect(result.syncState.docsBaseShas['方案/架构.md']).toBeTruthy();
    expect(result.syncState.docsBaseShas['meta.json']).toBeUndefined();
    expect(result.syncState.docsBaseShas['asset.png']).toBeUndefined();
  });

  it('配置不完整时 runSync / testConnection 直接报 config 错误', async () => {
    const transport = new FakeGitee();
    const storage = new MemoryStorage();
    await expect(
      runSync({ ...CONFIG, repo: '' }, storage, transport),
    ).rejects.toMatchObject({ code: 'config' });
    await expect(
      testConnection({ repo: 'tester/anchor-data', branch: 'main', token: '' }, transport),
    ).rejects.toMatchObject({ code: 'config' });
  });

  it('testConnection 在分支不存在时返回 not_found 错误', async () => {
    const transport = new FakeGitee();
    await expect(
      testConnection({ repo: 'tester/anchor-data', branch: 'release', token: 'fake-token' }, transport),
    ).rejects.toMatchObject({ code: 'not_found', status: 404 });

    const ok = await testConnection(
      { repo: 'tester/anchor-data', branch: 'main', token: 'fake-token' },
      transport,
    );
    expect(ok).toEqual({ ok: true, branch: 'main', sha: expect.any(String) });
  });
});
