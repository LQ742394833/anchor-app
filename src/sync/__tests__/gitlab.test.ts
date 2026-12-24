import { describe, expect, it } from 'vitest';
import { SyncError } from '@/app-types';
import { GitLabClient } from '../gitlab';
import { base64ToUtf8, utf8ToBase64 } from '../remote';
import type { HttpTransport, TransportRequest, TransportResponse } from '../transport';

/** 记录的单次请求 */
interface Recorded {
  method: string;
  path: string;
  query?: Record<string, string | undefined>;
  headers?: Record<string, string>;
  body?: unknown;
}

/** 伪造的 GitLab API v4：内存仓库，支持分页树、文件元信息与乐观锁 */
class FakeGitLab implements HttpTransport {
  readonly kind = 'direct' as const;
  requests: Recorded[] = [];
  files = new Map<string, { blobId: string; content: string; lastCommitId: string }>();
  /** 树接口每页返回条数（默认 100，测试分页时可调小） */
  treePageSize = 100;
  /** 注入一次 400 冲突响应（模拟更新时远端已变化），仅生效一次 */
  failNextPutWith400 = false;
  private seq = 0;

  putRemote(path: string, content: string): string {
    this.seq += 1;
    const blobId = `blob${this.seq}`;
    this.files.set(path, { blobId, content, lastCommitId: `commit${this.seq}` });
    return blobId;
  }

  private ok(data: unknown, status = 200): TransportResponse {
    return { status, ok: status >= 200 && status < 300, data, headers: {} };
  }

  async request(req: TransportRequest): Promise<TransportResponse> {
    this.requests.push({
      method: req.method,
      path: req.path,
      query: req.query,
      headers: req.headers,
      body: req.body,
    });
    const path = req.path;
    const project = /^projects\/([^/]+)\/(.+)$/.exec(path);
    if (!project) {
      return { status: 404, ok: false, data: { message: `unhandled ${path}` }, headers: {} };
    }
    const rest = project[2];

    // 分支 HEAD
    const branch = /^repository\/branches\/(.+)$/.exec(rest);
    if (branch && req.method === 'GET') {
      return this.ok({ name: decodeURIComponent(branch[1]), commit: { id: 'head-sha' } });
    }

    // 递归文件树（分页）
    if (rest === 'repository/tree' && req.method === 'GET') {
      const page = Number(req.query?.page ?? '1');
      const per = Math.min(Number(req.query?.per_page ?? '100'), this.treePageSize);
      const all = [...this.files.entries()].map(([p, f]) => ({
        path: p,
        id: f.blobId,
        type: 'blob',
      }));
      const start = (page - 1) * per;
      return this.ok(all.slice(start, start + per));
    }

    // blob 读取
    const blob = /^repository\/blobs\/([^/]+)$/.exec(rest);
    if (blob && req.method === 'GET') {
      const found = [...this.files.values()].find((f) => f.blobId === blob[1]);
      if (!found) return { status: 404, ok: false, data: { message: 'Not Found' }, headers: {} };
      return this.ok({ content: utf8ToBase64(found.content), encoding: 'base64' });
    }

    // 文件读取 / 删除 / 更新：files/:encodedPath
    const fileOp = /^repository\/files\/(.+)$/.exec(rest);
    if (fileOp) {
      const filePath = decodeURIComponent(fileOp[1]);
      const exists = this.files.get(filePath);
      if (req.method === 'GET') {
        if (!exists) return { status: 404, ok: false, data: { message: 'Not Found' }, headers: {} };
        return this.ok({
          content: utf8ToBase64(exists.content),
          encoding: 'base64',
          blob_id: exists.blobId,
          last_commit_id: exists.lastCommitId,
        });
      }
      if (req.method === 'POST') {
        if (exists) {
          return {
            status: 400,
            ok: false,
            data: { message: 'A file with this name already exists' },
            headers: {},
          };
        }
        const body = req.body as { content?: string; commit_message?: string };
        const content = body.content ? base64ToUtf8(body.content) : '';
        this.seq += 1;
        this.files.set(filePath, {
          blobId: `blob${this.seq}`,
          content,
          lastCommitId: `commit${this.seq}`,
        });
        return this.ok({ file_path: filePath, branch: (req.body as { branch?: string }).branch });
      }
      if (req.method === 'PUT') {
        if (!exists) return { status: 404, ok: false, data: { message: 'Not Found' }, headers: {} };
        if (this.failNextPutWith400) {
          this.failNextPutWith400 = false;
          return {
            status: 400,
            ok: false,
            data: { message: 'You are not allowed to push into this branch. File has changed' },
            headers: {},
          };
        }
        const body = req.body as { content?: string; last_commit_id?: string };
        // 模拟乐观锁：last_commit_id 与当前不一致则 400
        if (body.last_commit_id && body.last_commit_id !== exists.lastCommitId) {
          return {
            status: 400,
            ok: false,
            data: { message: 'You are not allowed to push. File has changed' },
            headers: {},
          };
        }
        const content = body.content ? base64ToUtf8(body.content) : '';
        this.seq += 1;
        this.files.set(filePath, {
          blobId: `blob${this.seq}`,
          content,
          lastCommitId: `commit${this.seq}`,
        });
        return this.ok({ file_path: filePath });
      }
      if (req.method === 'DELETE') {
        if (!exists) return { status: 404, ok: false, data: { message: 'Not Found' }, headers: {} };
        this.files.delete(filePath);
        return this.ok({});
      }
    }

    return { status: 404, ok: false, data: { message: `unhandled ${req.method} ${path}` }, headers: {} };
  }
}

function makeClient(fake: FakeGitLab): GitLabClient {
  return new GitLabClient(fake, { owner: 'my-group', repo: 'anchor-data', token: 'glpat-fake' });
}

describe('GitLabClient 认证与路径编码', () => {
  it('认证走 Authorization Bearer；项目路径整体 URL 编码', async () => {
    const fake = new FakeGitLab();
    await makeClient(fake).getBranch('main');
    const req = fake.requests[0];
    expect(req.headers?.Authorization).toBe('Bearer glpat-fake');
    expect(req.path).toBe('projects/my-group%2Fanchor-data/repository/branches/main');
  });

  it('文件路径整体编码（斜杠也编码为 %2F）', async () => {
    const fake = new FakeGitLab();
    const sha = fake.putRemote('docs/方案/a.md', '# a');
    await makeClient(fake).getFileContent('docs/方案/a.md', 'main');
    const get = fake.requests.find((r) => r.method === 'GET' && r.path.includes('/files/'));
    expect(get?.path).toBe(
      `projects/my-group%2Fanchor-data/repository/files/${encodeURIComponent('docs/方案/a.md')}`,
    );
    expect(sha).toBeTruthy();
  });

  it('getBranch 返回分支名与 commit id', async () => {
    const fake = new FakeGitLab();
    expect(await makeClient(fake).getBranch('main')).toEqual({ name: 'main', sha: 'head-sha' });
  });
});

describe('GitLabClient 文件树分页', () => {
  it('树接口按每页 100 条循环拉取，直到不满一页', async () => {
    const fake = new FakeGitLab();
    for (let i = 1; i <= 205; i += 1) fake.putRemote(`docs/f${i}.md`, `# ${i}`);
    fake.treePageSize = 100;
    const tree = await makeClient(fake).getTree('head-sha');
    expect(tree).toHaveLength(205);
    const pages = fake.requests.filter((r) => r.path.endsWith('/repository/tree'));
    expect(pages).toHaveLength(3);
    expect(pages.map((r) => r.query?.page)).toEqual(['1', '2', '3']);
    expect(pages[0].query).toMatchObject({ recursive: 'true', per_page: '100' });
    // GitLab 树接口不返回 size，统一填 0
    expect(tree.every((e) => e.size === 0)).toBe(true);
  });

  it('每页恰好满页时继续请求下一页（最后一页为空才结束）', async () => {
    const fake = new FakeGitLab();
    for (let i = 1; i <= 100; i += 1) fake.putRemote(`docs/f${i}.md`, `# ${i}`);
    fake.treePageSize = 100;
    const tree = await makeClient(fake).getTree('head-sha');
    expect(tree).toHaveLength(100);
    const pages = fake.requests.filter((r) => r.path.endsWith('/repository/tree'));
    expect(pages).toHaveLength(2);
  });
});

describe('GitLabClient 读写与乐观锁', () => {
  it('getFileContent 返回文本与 blob_id', async () => {
    const fake = new FakeGitLab();
    const sha = fake.putRemote('tasks.json', '[]');
    expect(await makeClient(fake).getFileContent('tasks.json', 'main')).toEqual({
      text: '[]',
      sha,
    });
  });

  it('getBlobText / getBlobBytes 按 blob id 读取', async () => {
    const fake = new FakeGitLab();
    const sha = fake.putRemote('docs/a.md', '你好 GitLab');
    const client = makeClient(fake);
    expect(await client.getBlobText(sha)).toBe('你好 GitLab');
    expect(new TextDecoder().decode(await client.getBlobBytes(sha))).toBe('你好 GitLab');
  });

  it('新建文件走 POST，写完回查 blob_id 作为返回 sha', async () => {
    const fake = new FakeGitLab();
    const res = await makeClient(fake).putFile('notes.json', '[]', {
      branch: 'main',
      message: 'create',
      sha: null,
    });
    expect(res.sha).toMatch(/^blob\d+$/);
    const post = fake.requests.find((r) => r.method === 'POST');
    expect(post?.body).toMatchObject({
      branch: 'main',
      commit_message: 'create',
      encoding: 'base64',
      content: utf8ToBase64('[]'),
    });
    // POST 后应有一次 GET 元信息回查（外加可能的无，因为没先查基线）
    const metaGets = fake.requests.filter((r) => r.method === 'GET' && r.path.includes('/files/'));
    expect(metaGets).toHaveLength(1);
  });

  it('新建时远端已存在（400 already exists）映射为 conflict', async () => {
    const fake = new FakeGitLab();
    fake.putRemote('notes.json', 'old');
    await expect(
      makeClient(fake).putFile('notes.json', 'new', { branch: 'main', message: 'create', sha: null }),
    ).rejects.toMatchObject({ code: 'conflict', status: 400 });
  });

  it('更新文件先校验基线 blob_id，不一致抛 conflict 且不发 PUT', async () => {
    const fake = new FakeGitLab();
    fake.putRemote('notes.json', 'old');
    await expect(
      makeClient(fake).putFile('notes.json', 'new', {
        branch: 'main',
        message: 'update',
        sha: 'stale-sha',
      }),
    ).rejects.toMatchObject({ code: 'conflict', status: 409 });
    expect(fake.requests.some((r) => r.method === 'PUT')).toBe(false);
  });

  it('更新文件基线一致时 PUT 携带 last_commit_id，并回查新 blob_id', async () => {
    const fake = new FakeGitLab();
    const sha = fake.putRemote('notes.json', 'old');
    const client = makeClient(fake);
    const res = await client.putFile('notes.json', 'new', {
      branch: 'main',
      message: 'update',
      sha,
    });
    expect(res.sha).not.toBe(sha);
    const put = fake.requests.find((r) => r.method === 'PUT');
    expect(put?.body).toMatchObject({ last_commit_id: 'commit1', commit_message: 'update' });
    expect(fake.files.get('notes.json')?.content).toBe('new');
  });

  it('PUT 返回 400「File has changed」映射为 conflict 供引擎重试', async () => {
    const fake = new FakeGitLab();
    const sha = fake.putRemote('notes.json', 'old');
    fake.failNextPutWith400 = true;
    await expect(
      makeClient(fake).putFile('notes.json', 'new', { branch: 'main', message: 'update', sha }),
    ).rejects.toMatchObject({ code: 'conflict', status: 400 });
  });

  it('putBytes 以 base64 写入二进制内容', async () => {
    const fake = new FakeGitLab();
    const bytes = new Uint8Array([1, 2, 3, 255]);
    const res = await makeClient(fake).putBytes('assets/a.png', bytes, {
      branch: 'main',
      message: 'upload',
      sha: null,
    });
    expect(res.sha).toBeTruthy();
    const post = fake.requests.find((r) => r.method === 'POST');
    expect((post?.body as { content: string }).content).toBe(
      Buffer.from(bytes).toString('base64'),
    );
  });

  it('deleteFile 先校验 blob_id，再带 last_commit_id 走请求体删除', async () => {
    const fake = new FakeGitLab();
    const sha = fake.putRemote('docs/old.md', '# old');
    const client = makeClient(fake);
    await client.deleteFile('docs/old.md', { branch: 'main', message: 'rm', sha });
    const del = fake.requests.find((r) => r.method === 'DELETE');
    expect(del?.body).toMatchObject({
      branch: 'main',
      commit_message: 'rm',
      last_commit_id: 'commit1',
    });
    expect(fake.files.has('docs/old.md')).toBe(false);
  });

  it('deleteFile 基线不一致抛 conflict 且不发 DELETE', async () => {
    const fake = new FakeGitLab();
    fake.putRemote('docs/old.md', '# old');
    await expect(
      makeClient(fake).deleteFile('docs/old.md', { branch: 'main', message: 'rm', sha: 'stale' }),
    ).rejects.toMatchObject({ code: 'conflict', status: 409 });
    expect(fake.requests.some((r) => r.method === 'DELETE')).toBe(false);
  });
});

describe('GitLabClient 错误映射', () => {
  it('401 映射为 auth；404 映射为 not_found', async () => {
    const fake = new FakeGitLab();
    const client = makeClient(fake);
    const orig = fake.request.bind(fake);
    fake.request = async (req) => {
      if (req.path.includes('/branches/')) {
        return { status: 401, ok: false, data: { message: '401 Unauthorized' }, headers: {} };
      }
      return orig(req);
    };
    const err = await client.getBranch('main').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SyncError);
    expect((err as SyncError).code).toBe('auth');

    await expect(client.getFileContent('nope.md', 'main')).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});
