import { describe, expect, it } from 'vitest';
import { createEmptyWorkspace } from '@/domain/merge';
import type { Note, Task, WorkspaceData } from '@/domain/types';
import { todayStr } from '@/domain/date';
import type { DocEntry } from '@/domain/docs';
import type { SyncConfig } from '@/app-types';
import { SyncError } from '@/app-types';
import { EMPTY_SYNC_STATE, type CachedDoc, type SyncState } from '@/storage/db';
import { base64ToUtf8, utf8ToBase64, parseRepoPath, normalizeRepoPath } from '../gitee';
import {
  buildDocsIndexFromTree,
  formatCommitMessage,
  runSync,
  serializeShard,
  testConnection,
  type SyncStorageAdapter,
} from '../engine';
import type { HttpTransport, TransportRequest, TransportResponse } from '../transport';

/** 测试用配置：仓库 owner/repo，分支 main，假令牌 */
const CONFIG: SyncConfig = {
  provider: 'gitee',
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
  /** 按时间升序的提交历史（用于验证 docUpdatedAt 还原） */
  commits: Array<{ sha: string; date: string; files: string[] }> = [];
  private commitSeq = 0;

  /** 追加一条提交，返回其 sha */
  addCommit(date: string, files: string[]): string {
    this.commitSeq += 1;
    const sha = `c${this.commitSeq}`;
    this.commits.push({ sha, date, files });
    return sha;
  }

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
      const head = this.commits.length > 0 ? this.commits[this.commits.length - 1].sha : `head-${this.shaSeq}`;
      return this.ok({ name, commit: { sha: head } });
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

    // 删除文件（Gitee DELETE contents，sha 通过查询串传入）
    if (contentsMatch && req.method === 'DELETE') {
      const filePath = contentsMatch[1]
        .split('/')
        .map((seg) => decodeURIComponent(seg))
        .join('/');
      this.writes.push({ method: 'DELETE', path: filePath, body: req.query });
      const sha = req.query?.sha;
      const existing = this.files.get(filePath);
      if (!existing) return { status: 404, ok: false, data: { message: 'not found' } };
      if (existing.sha !== sha) return { status: 422, ok: false, data: { message: 'sha mismatch' } };
      this.files.delete(filePath);
      return this.ok({ content: null }, 200);
    }

    // 提交列表（时间倒序）与单提交详情
    const commitsListMatch = /^repos\/[^/]+\/[^/]+\/commits$/.exec(path);
    if (commitsListMatch && req.method === 'GET') {
      return this.ok(
        [...this.commits].reverse().map((c) => ({ sha: c.sha, commit: { author: { date: c.date } } })),
      );
    }
    const commitDetailMatch = /^repos\/[^/]+\/[^/]+\/commits\/([^/]+)$/.exec(path);
    if (commitDetailMatch && req.method === 'GET') {
      const sha = decodeURIComponent(commitDetailMatch[1]);
      const found = this.commits.find((c) => c.sha === sha);
      if (!found) return { status: 404, ok: false, data: { message: 'commit not found' } };
      return this.ok({
        commit: { author: { date: found.date } },
        files: found.files.map((filename) => ({ filename })),
      });
    }

    return { status: 404, ok: false, data: { message: `unhandled ${req.method} ${path}` } };
  }
}

/** 内存版 SyncStorageAdapter（替代 IndexedDB） */
class MemoryStorage implements SyncStorageAdapter {
  workspace: WorkspaceData | null = null;
  syncState: SyncState = { ...EMPTY_SYNC_STATE, lastSyncedShas: {}, docsBaseShas: {} };
  docsTree: DocEntry[] = [];
  docs = new Map<string, CachedDoc>();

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
  async loadCachedDocs() {
    return [...this.docs.values()];
  }
  async saveCachedDoc(doc: CachedDoc) {
    this.docs.set(doc.relPath, doc);
  }
  async deleteCachedDoc(relPath: string) {
    this.docs.delete(relPath);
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

  it('知识库文档：本地脏编辑且远端未变时 PUT 推送并清除脏标记', async () => {
    const transport = new FakeGitee();
    const remoteSha = transport.putRemote('docs/方案/架构.md', '# 旧内容\n');
    const storage = new MemoryStorage();
    storage.workspace = makeWorkspace();
    storage.syncState = {
      ...EMPTY_SYNC_STATE,
      docsBaseShas: { '方案/架构.md': remoteSha },
      dirtyDocs: ['方案/架构.md'],
    };
    storage.docs.set('方案/架构.md', {
      relPath: '方案/架构.md',
      content: '# 新内容\n',
      updatedAt: Date.now(),
      baseSha: remoteSha,
      dirty: true,
    });

    const result = await runSync(CONFIG, storage, transport);

    expect(result.pushed).toContain('docs/方案/架构.md');
    expect(result.conflicts).toEqual([]);
    expect(transport.files.get('docs/方案/架构.md')?.text).toBe('# 新内容\n');
    expect(storage.docs.get('方案/架构.md')?.dirty).toBe(false);
    expect(result.syncState.dirtyDocs).toEqual([]);
  });

  it('知识库文档：清空正文后推送改写为换行占位，避免 Gitee 400 空 content（v1.9.8）', async () => {
    const transport = new FakeGitee();
    const remoteSha = transport.putRemote('docs/空文档.md', '# 旧内容\n');
    const storage = new MemoryStorage();
    storage.workspace = makeWorkspace();
    storage.syncState = {
      ...EMPTY_SYNC_STATE,
      docsBaseShas: { '空文档.md': remoteSha },
      dirtyDocs: ['空文档.md'],
    };
    storage.docs.set('空文档.md', {
      relPath: '空文档.md',
      content: '',
      updatedAt: Date.now(),
      baseSha: remoteSha,
      dirty: true,
    });

    const result = await runSync(CONFIG, storage, transport);

    expect(result.pushed).toContain('docs/空文档.md');
    expect(transport.files.get('docs/空文档.md')?.text).toBe('\n');
    expect(result.syncState.dirtyDocs).toEqual([]);
  });

  it('知识库文档：两端同改时保留远端主文件并生成冲突副本', async () => {
    const transport = new FakeGitee();
    const baseSha = transport.putRemote('docs/readme.md', '# v1\n');
    // 本地基线是 baseSha，但远端已被 PC 端改成新内容（remoteSha 与 baseSha 不同）
    const remoteSha = transport.putRemote('docs/readme.md', '# PC 端修改\n');
    expect(remoteSha).not.toBe(baseSha);

    const storage = new MemoryStorage();
    storage.workspace = makeWorkspace();
    storage.syncState = {
      ...EMPTY_SYNC_STATE,
      docsBaseShas: { 'readme.md': remoteSha },
      dirtyDocs: ['readme.md'],
    };
    storage.docs.set('readme.md', {
      relPath: 'readme.md',
      content: '# 手机端修改\n',
      updatedAt: Date.now(),
      baseSha,
      dirty: true,
    });

    const result = await runSync(CONFIG, storage, transport);

    // 主文件保留远端内容
    expect(transport.files.get('docs/readme.md')?.text).toBe('# PC 端修改\n');
    // 生成一份冲突副本且内容为本地版本
    expect(result.conflicts).toHaveLength(1);
    const conflictPath = result.conflicts[0];
    expect(conflictPath).toMatch(/^readme\.conflict-\d{8}-\d{6}\.md$/);
    expect(transport.files.get(`docs/${conflictPath}`)?.text).toBe('# 手机端修改\n');
    // 主文档缓存回到远端基线，脏标记清除
    expect(storage.docs.get('readme.md')?.content).toBe('# PC 端修改\n');
    expect(storage.docs.get('readme.md')?.dirty).toBe(false);
    expect(result.syncState.dirtyDocs).toEqual([]);
  });

  it('知识库文档：冲突副本会立即加入目录索引，避免同步后目录不刷新', async () => {
    const transport = new FakeGitee();
    const baseSha = transport.putRemote('docs/方案/架构.md', '# 基线\n');
    const remoteSha = transport.putRemote('docs/方案/架构.md', '# 远端更新\n');
    expect(remoteSha).not.toBe(baseSha);

    const storage = new MemoryStorage();
    storage.workspace = makeWorkspace();
    storage.docsTree = [
      { relPath: '方案', name: '方案', isDir: true, updatedAt: 0, size: 0 },
      { relPath: '方案/架构.md', name: '架构.md', isDir: false, updatedAt: 0, size: 6 },
    ];
    storage.syncState = {
      ...EMPTY_SYNC_STATE,
      docsBaseShas: { '方案/架构.md': remoteSha },
      dirtyDocs: ['方案/架构.md'],
    };
    storage.docs.set('方案/架构.md', {
      relPath: '方案/架构.md',
      content: '# 本地版本\n',
      updatedAt: Date.now(),
      baseSha,
      dirty: true,
    });

    const result = await runSync(CONFIG, storage, transport);

    expect(result.conflicts).toHaveLength(1);
    const conflictRelPath = result.conflicts[0];
    expect(conflictRelPath).toMatch(/^方案\/架构\.conflict-\d{8}-\d{6}\.md$/);
    // 冲突副本节点进入持久化后的目录索引
    expect(storage.docsTree.some((d) => !d.isDir && d.relPath === conflictRelPath)).toBe(true);
    // 目录按 relPath 排序保持稳定，且原文档节点仍在
    expect(storage.docsTree.some((d) => !d.isDir && d.relPath === '方案/架构.md')).toBe(true);
    // 冲突副本同样被记为基线，避免下次同步误判
    expect(result.syncState.docsBaseShas[conflictRelPath]).toBeTruthy();
  });

  it('知识库文档：脏列表里无本地缓存的条目会被跳过，不影响其它文档推送', async () => {
    const transport = new FakeGitee();
    const okSha = transport.putRemote('docs/ok.md', '# ok-base\n');
    const storage = new MemoryStorage();
    storage.workspace = makeWorkspace();
    storage.syncState = {
      ...EMPTY_SYNC_STATE,
      docsBaseShas: { 'ok.md': okSha },
      dirtyDocs: ['ghost.md', 'ok.md'],
    };
    // 仅缓存了 ok.md，ghost.md 无正文缓存
    storage.docs.set('ok.md', {
      relPath: 'ok.md',
      content: '# ok-local\n',
      updatedAt: Date.now(),
      baseSha: okSha,
      dirty: true,
    });

    const result = await runSync(CONFIG, storage, transport);

    expect(transport.files.get('docs/ok.md')?.text).toBe('# ok-local\n');
    expect(result.pushed).toContain('docs/ok.md');
    expect(result.syncState.dirtyDocs).toEqual([]);
  });

  it('资源 SHA 索引：attachments/** 记完整路径，docs 内资源记相对 docs 的路径', async () => {
    const transport = new FakeGitee();
    const attSha = transport.putRemote('attachments/att-x.png', 'png');
    const docsAssetSha = transport.putRemote('docs/方案/img/local.png', 'png2');
    const tocSha = transport.putRemote('docs/guide.md', '# 指南\n');
    const metaSha = transport.putRemote('docs/meta.json', '{}');
    const storage = new MemoryStorage();
    storage.workspace = makeWorkspace();
    storage.syncState = { ...EMPTY_SYNC_STATE, docsBaseShas: { 'guide.md': tocSha }, lastSyncedShas: {} };
    storage.docsTree = [
      { relPath: 'guide.md', name: 'guide.md', isDir: false, updatedAt: 0, size: 7 },
    ];

    const result = await runSync(CONFIG, storage, transport);

    expect(result.syncState.assetShas).toEqual({
      'attachments/att-x.png': attSha,
      '方案/img/local.png': docsAssetSha,
    });
    // 受管文档进入 docsBaseShas，docs/meta.json 按约定不纳入索引
    expect(result.syncState.docsBaseShas['guide.md']).toBe(tocSha);
    expect(result.syncState.docsBaseShas['meta.json']).toBeUndefined();
    expect(metaSha).toBeTruthy();
  });

  it('docUpdatedAt：首次同步不计，内容变化时记录本次同步时间，未变则沿用', async () => {
    const transport = new FakeGitee();
    transport.putRemote('docs/a.md', '# A\n');
    transport.putRemote('docs/b.md', '# B\n');
    const storage = new MemoryStorage();
    storage.workspace = makeWorkspace();

    const first = await runSync(CONFIG, storage, transport);
    // 首次同步（无历史基线）不把全库文档都算作「更新」
    expect(first.syncState.docUpdatedAt).toEqual({});

    // 第二次同步：b.md 内容变化 → 记录变化时间；a.md 未变 → 沿用旧值
    transport.putRemote('docs/b.md', '# B v2\n');
    const beforeSecond = Date.now();
    const second = await runSync(CONFIG, storage, transport);
    expect(second.syncState.docUpdatedAt['a.md']).toBeUndefined();
    expect(second.syncState.docUpdatedAt['b.md']).toBeGreaterThanOrEqual(beforeSecond);

    // 第三次同步：无变化 → b.md 沿用第二次记录的时间
    const kept = second.syncState.docUpdatedAt['b.md'];
    const third = await runSync(CONFIG, storage, transport);
    expect(third.syncState.docUpdatedAt['b.md']).toBe(kept);

    // 已同步过基线后新增文档 → 记为本次发现时间
    transport.putRemote('docs/c.md', '# C\n');
    const beforeFourth = Date.now();
    const fourth = await runSync(CONFIG, storage, transport);
    expect(fourth.syncState.docUpdatedAt['c.md']).toBeGreaterThanOrEqual(beforeFourth);
    expect(fourth.syncState.docUpdatedAt['b.md']).toBe(kept);
  });

  it('docUpdatedAt：提交历史存在时还原每篇文档的真实修改时间（对齐 PC mtime）', async () => {
    const transport = new FakeGitee();
    transport.putRemote('docs/a.md', '# A\n');
    transport.putRemote('docs/b.md', '# B\n');
    const tsA = Date.parse('2026-12-29T10:00:00+08:00');
    const tsB = Date.parse('2026-12-29T11:00:00+08:00');
    const tsC = Date.parse('2026-12-29T11:30:00+08:00');
    transport.addCommit('2026-12-29T10:00:00+08:00', ['docs/a.md']);
    const storage = new MemoryStorage();
    storage.workspace = makeWorkspace();

    const first = await runSync(CONFIG, storage, transport);
    // 首次同步无 lastHeadSha，不拉提交历史，也不把全库文档算作「更新」
    expect(first.syncState.docUpdatedAt).toEqual({});

    transport.putRemote('docs/b.md', '# B v2\n');
    transport.addCommit('2026-12-29T11:00:00+08:00', ['docs/b.md']);
    const second = await runSync(CONFIG, storage, transport);
    expect(second.syncState.docUpdatedAt['a.md']).toBeUndefined();
    expect(second.syncState.docUpdatedAt['b.md']).toBe(tsB);

    transport.putRemote('docs/a.md', '# A v2\n');
    transport.addCommit('2026-12-29T11:30:00+08:00', ['docs/a.md']);
    const third = await runSync(CONFIG, storage, transport);
    expect(third.syncState.docUpdatedAt['a.md']).toBe(tsC);
    expect(third.syncState.docUpdatedAt['b.md']).toBe(tsB);
    expect(tsA).toBeLessThan(tsB);
  });

  it('pendingDeletes：同步末尾自动删除远端遗留的旧路径', async () => {
    const transport = new FakeGitee();
    const oldSha = transport.putRemote('docs/old.md', '# old\n');
    transport.putRemote('docs/new.md', '# new\n');
    const storage = new MemoryStorage();
    storage.workspace = makeWorkspace();
    storage.syncState = { ...EMPTY_SYNC_STATE, pendingDeletes: ['docs/old.md', 'docs/missing.md'] };

    const result = await runSync(CONFIG, storage, transport);

    expect(transport.files.has('docs/old.md')).toBe(false);
    expect(transport.files.has('docs/new.md')).toBe(true);
    // 仍在的旧路径已删除，不存在的直接略过，二者都不再留在待删除队列
    expect(result.syncState.pendingDeletes).toEqual([]);
    expect(result.pushed).toContain('docs/old.md');
    expect(oldSha).toBeTruthy();
  });

  it('同步末尾：用已缓存正文重算 linkIndex，并清理指向已删文档的 pendingLinkCheck', async () => {
    const transport = new FakeGitee();
    transport.putRemote('docs/index.md', '见 [方案](./sub/方案.md) 与 [外链](https://x.com/a.md)');
    transport.putRemote('docs/sub/方案.md', '# 方案');
    const storage = new MemoryStorage();
    storage.workspace = makeWorkspace();
    // 预置缓存正文（应进入索引）与已不存在文档的待补校验记录（应被清理）
    storage.docs.set('index.md', {
      relPath: 'index.md',
      content: '见 [方案](./sub/方案.md)',
      updatedAt: Date.now(),
    });
    storage.docs.set('ghost.md', {
      relPath: 'ghost.md',
      content: '[x](./y.md)',
      updatedAt: Date.now(),
    });
    storage.syncState = {
      ...EMPTY_SYNC_STATE,
      lastSyncedShas: {},
      docsBaseShas: {},
      pendingLinkCheck: [
        { relPath: 'ghost.md', oldNorm: 'old.md', newNorm: 'new.md', isDir: false },
        { relPath: 'index.md', oldNorm: 'old.md', newNorm: 'new.md', isDir: false },
      ],
    };

    const result = await runSync(CONFIG, storage, transport);

    // 仅保留远端仍存在且已缓存的 markdown 文档
    expect(result.syncState.linkIndex?.['index.md']).toEqual(['sub/方案.md']);
    expect(result.syncState.linkIndex?.['ghost.md']).toBeUndefined();
    expect(result.syncState.pendingLinkCheck).toEqual([
      { relPath: 'index.md', oldNorm: 'old.md', newNorm: 'new.md', isDir: false },
    ]);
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

describe('sync/engine buildDocsIndexFromTree 目录索引合成', () => {
  it('仅含 .keep 的空目录产出目录节点；受管 Markdown/PDF/HTML 进文件节点；资源与占位文件不入索引', () => {
    const entries = [
      { path: 'docs/meta.json', sha: 's1', size: 10, type: 'blob' as const },
      { path: 'docs/空目录/.keep', sha: 's2', size: 0, type: 'blob' as const },
      { path: 'docs/方案/a.md', sha: 's3', size: 12, type: 'blob' as const },
      { path: 'docs/方案/手册.pdf', sha: 's4', size: 99, type: 'blob' as const },
      { path: 'docs/方案/页面.html', sha: 's5', size: 50, type: 'blob' as const },
      { path: 'docs/方案/img/local.png', sha: 's6', size: 30, type: 'blob' as const },
      { path: 'docs/方案', sha: 's7', size: 0, type: 'tree' as const },
      { path: 'attachments/a.png', sha: 's8', size: 20, type: 'blob' as const },
    ];
    const index = buildDocsIndexFromTree(entries);
    const byPath = new Map(index.map((e) => [e.relPath, e]));

    // 空目录与资源目录都补齐了目录节点，且目录节点标记 isDir
    expect(byPath.get('空目录')?.isDir).toBe(true);
    expect(byPath.get('方案')?.isDir).toBe(true);
    expect(byPath.get('方案/img')?.isDir).toBe(true);

    // 只有受管文档是文件节点
    const files = index.filter((e) => !e.isDir).map((e) => e.relPath).sort();
    expect(files).toEqual(['方案/a.md', '方案/手册.pdf', '方案/页面.html'].sort());

    // 非 docs/ 路径、meta.json、`.keep`、资源文件都不成为节点
    expect(byPath.has('meta.json')).toBe(false);
    expect(byPath.has('空目录/.keep')).toBe(false);
    expect(byPath.has('方案/img/local.png')).toBe(false);
    expect(byPath.has('attachments/a.png')).toBe(false);

    // 按 relPath 升序返回
    const paths = index.map((e) => e.relPath);
    expect(paths).toEqual([...paths].sort((a, b) => a.localeCompare(b)));
  });

  it('空树返回空索引', () => {
    expect(buildDocsIndexFromTree([])).toEqual([]);
  });
});
