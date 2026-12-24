import { describe, expect, it } from 'vitest';
import { SyncError } from '@/app-types';
import { GitHubClient } from '../github';
import { createRemoteClient, base64ToUtf8, utf8ToBase64 } from '../remote';
import type { HttpTransport, TransportRequest, TransportResponse } from '../transport';

/** 记录的单次请求 */
interface Recorded {
  method: string;
  path: string;
  query?: Record<string, string | undefined>;
  headers?: Record<string, string>;
  body?: unknown;
}

/** 伪造的 GitHub REST API：内存仓库，集中记录所有请求供断言 */
class FakeGitHub implements HttpTransport {
  readonly kind = 'direct' as const;
  requests: Recorded[] = [];
  files = new Map<string, { sha: string; text: string }>();
  truncated = false;
  /** 下一次 PATCH ref 返回 422（模拟并发推进），仅生效一次 */
  failNextRefUpdate = false;
  private seq = 0;
  private refSeq = 0;

  putRemote(path: string, text: string): string {
    this.seq += 1;
    const sha = `blob${this.seq}`;
    this.files.set(path, { sha, text });
    return sha;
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

    // 分支 HEAD
    const branch = /^repos\/[^/]+\/[^/]+\/branches\/(.+)$/.exec(path);
    if (branch && req.method === 'GET') {
      return this.ok({ name: decodeURIComponent(branch[1]), commit: { sha: 'head-sha' } });
    }

    // 递归文件树
    if (/^repos\/[^/]+\/[^/]+\/git\/trees\/[^/]+$/.test(path) && req.method === 'GET') {
      const tree = [...this.files.entries()].map(([p, f]) => ({
        path: p,
        sha: f.sha,
        size: new TextEncoder().encode(f.text).byteLength,
        type: 'blob',
      }));
      return this.ok({ tree, truncated: this.truncated });
    }

    // 新建 tree
    if (/^repos\/[^/]+\/[^/]+\/git\/trees$/.test(path) && req.method === 'POST') {
      this.seq += 1;
      return this.ok({ sha: `tree${this.seq}` }, 201);
    }

    // 读取 blob
    const blob = /^repos\/[^/]+\/[^/]+\/git\/blobs\/([^/]+)$/.exec(path);
    if (blob && req.method === 'GET') {
      const found = [...this.files.values()].find((f) => f.sha === blob[1]);
      if (!found) return { status: 404, ok: false, data: { message: 'Not Found' }, headers: {} };
      return this.ok({ content: utf8ToBase64(found.text), encoding: 'base64' });
    }

    // 新建 blob
    if (/^repos\/[^/]+\/[^/]+\/git\/blobs$/.test(path) && req.method === 'POST') {
      this.seq += 1;
      const sha = `newblob${this.seq}`;
      const body = req.body as { content?: string };
      this.files.set(`__blob_${sha}`, { sha, text: body.content ? base64ToUtf8(body.content) : '' });
      return this.ok({ sha }, 201);
    }

    // 读取 ref
    if (/^repos\/[^/]+\/[^/]+\/git\/ref\/heads\/.+$/.test(path) && req.method === 'GET') {
      return this.ok({ object: { sha: `parent${this.refSeq + 1}` } });
    }

    // 更新 ref
    if (/^repos\/[^/]+\/[^/]+\/git\/refs\/heads\/.+$/.test(path) && req.method === 'PATCH') {
      if (this.failNextRefUpdate) {
        this.failNextRefUpdate = false;
        return { status: 422, ok: false, data: { message: 'Update is not a fast forward' }, headers: {} };
      }
      this.refSeq += 1;
      return this.ok({ object: { sha: (req.body as { sha?: string })?.sha } });
    }

    // 读取 commit
    const commitGet = /^repos\/[^/]+\/[^/]+\/git\/commits\/([^/]+)$/.exec(path);
    if (commitGet && req.method === 'GET') {
      return this.ok({ sha: commitGet[1], tree: { sha: 'base-tree-sha' } });
    }

    // 新建 commit
    if (/^repos\/[^/]+\/[^/]+\/git\/commits$/.test(path) && req.method === 'POST') {
      this.seq += 1;
      return this.ok({ sha: `commit${this.seq}` }, 201);
    }

    // contents 读写删
    const contents = /^repos\/[^/]+\/[^/]+\/contents\/(.+)$/.exec(path);
    if (contents) {
      const filePath = contents[1]
        .split('/')
        .map((seg) => decodeURIComponent(seg))
        .join('/');
      if (req.method === 'GET') {
        const found = this.files.get(filePath);
        if (!found) return { status: 404, ok: false, data: { message: 'Not Found' }, headers: {} };
        // 超过 1MB 时 GitHub 返回空 content 且 encoding 为 none
        const big = new TextEncoder().encode(found.text).byteLength > 1024 * 1024;
        return this.ok({
          content: big ? '' : utf8ToBase64(found.text),
          encoding: big ? 'none' : 'base64',
          sha: found.sha,
        });
      }
      if (req.method === 'PUT' || req.method === 'POST') {
        const body = req.body as { content?: string; sha?: string };
        const exists = this.files.get(filePath);
        // GitHub 语义：新建时不带 sha，更新时必须带旧 sha
        if (exists && !body.sha) {
          return { status: 422, ok: false, data: { message: 'sha wasn\'t supplied' }, headers: {} };
        }
        if (!exists && body.sha) {
          return { status: 422, ok: false, data: { message: 'sha does not match' }, headers: {} };
        }
        const text = body.content ? base64ToUtf8(body.content) : '';
        this.seq += 1;
        const sha = `sha${this.seq}`;
        this.files.set(filePath, { sha, text });
        return this.ok({ content: { sha, path: filePath } }, req.method === 'POST' ? 201 : 200);
      }
      if (req.method === 'DELETE') {
        const exists = this.files.get(filePath);
        if (!exists) return { status: 404, ok: false, data: { message: 'Not Found' }, headers: {} };
        this.files.delete(filePath);
        return this.ok({ commit: { sha: 'del-commit' } });
      }
    }

    return { status: 404, ok: false, data: { message: `unhandled ${req.method} ${path}` }, headers: {} };
  }
}

function makeClient(fake: FakeGitHub): GitHubClient {
  return new GitHubClient(fake, { owner: 'tester', repo: 'anchor-data', token: 'ghp_fake' });
}

describe('GitHubClient 认证与基础读取', () => {
  it('所有请求都带 Bearer 认证头与 GitHub API 版本头', async () => {
    const fake = new FakeGitHub();
    const client = makeClient(fake);
    await client.getBranch('main');
    const req = fake.requests[0];
    expect(req.headers?.Authorization).toBe('Bearer ghp_fake');
    expect(req.headers?.['X-GitHub-Api-Version']).toBe('2022-11-28');
    expect(req.path).toBe('repos/tester/anchor-data/branches/main');
  });

  it('getBranch 返回分支名与 HEAD sha', async () => {
    const fake = new FakeGitHub();
    const branch = await makeClient(fake).getBranch('main');
    expect(branch).toEqual({ name: 'main', sha: 'head-sha' });
  });

  it('getTree 递归拉取文件树；truncated 为真直接报错', async () => {
    const fake = new FakeGitHub();
    fake.putRemote('docs/a.md', '# a');
    const tree = await makeClient(fake).getTree('head-sha');
    expect(tree).toHaveLength(1);
    expect(tree[0].path).toBe('docs/a.md');
    expect(fake.requests[0].query).toEqual({ recursive: '1' });

    fake.truncated = true;
    await expect(makeClient(fake).getTree('head-sha')).rejects.toMatchObject({
      code: 'server',
    });
  });

  it('getBlobText / getBlobBytes 按 sha 读取内容', async () => {
    const fake = new FakeGitHub();
    const sha = fake.putRemote('docs/a.md', '你好 GitHub');
    const client = makeClient(fake);
    expect(await client.getBlobText(sha)).toBe('你好 GitHub');
    expect(new TextDecoder().decode(await client.getBlobBytes(sha))).toBe('你好 GitHub');
  });

  it('getFileContent 小文件直接解码；大文件回退 git/blobs', async () => {
    const fake = new FakeGitHub();
    const smallSha = fake.putRemote('docs/small.md', 'small');
    const client = makeClient(fake);
    const small = await client.getFileContent('docs/small.md', 'main');
    expect(small).toEqual({ text: 'small', sha: smallSha });

    // 构造超过 1MB 的文本：contents 返回空 content，应回退到 git/blobs
    const bigText = 'a'.repeat(1024 * 1024 + 10);
    const bigSha = fake.putRemote('docs/big.md', bigText);
    const big = await client.getFileContent('docs/big.md', 'main');
    expect(big.sha).toBe(bigSha);
    expect(big.text.length).toBe(bigText.length);
    expect(fake.requests.some((r) => r.path.endsWith(`/git/blobs/${bigSha}`))).toBe(true);
  });
});

describe('GitHubClient 写入', () => {
  it('小文件走 contents：新建不带 sha，更新带旧 sha', async () => {
    const fake = new FakeGitHub();
    const client = makeClient(fake);
    const created = await client.putFile('tasks.json', '{"a":1}', {
      branch: 'main',
      message: 'create',
      sha: null,
    });
    expect(created.sha).toBeTruthy();
    expect(fake.requests[0].method).toBe('PUT');
    expect((fake.requests[0].body as Record<string, unknown>).sha).toBeUndefined();

    const updated = await client.putFile('tasks.json', '{"a":2}', {
      branch: 'main',
      message: 'update',
      sha: created.sha,
    });
    expect(updated.sha).toBeTruthy();
    expect((fake.requests[1].body as Record<string, unknown>).sha).toBe(created.sha);
    expect(utf8ToBase64('{"a":2}')).toBe((fake.requests[1].body as { content: string }).content);
  });

  it('putBytes 在 1MB 以内走 contents 接口', async () => {
    const fake = new FakeGitHub();
    const client = makeClient(fake);
    const bytes = new Uint8Array(1024).fill(7);
    const res = await client.putBytes('assets/a.png', bytes, {
      branch: 'main',
      message: 'upload',
      sha: null,
    });
    expect(res.sha).toBeTruthy();
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0].path).toContain('/contents/assets/a.png');
  });

  it('超过 1MB 的文件走 Git Data API 四步调用并返回 blob sha', async () => {
    const fake = new FakeGitHub();
    const client = makeClient(fake);
    const big = new Uint8Array(1024 * 1024 + 5).fill(1);
    const res = await client.putBytes('assets/big.bin', big, {
      branch: 'main',
      message: 'upload big',
      sha: null,
    });
    expect(res.sha).toMatch(/^newblob\d+$/);
    const methods = fake.requests.map((r) => `${r.method} ${r.path.split('/').slice(3).join('/')}`);
    expect(methods).toEqual([
      'GET git/ref/heads/main',
      'GET git/commits/parent1',
      'POST git/blobs',
      'POST git/trees',
      'POST git/commits',
      'PATCH git/refs/heads/main',
    ]);
    // tree 请求应基于 base_tree 且只替换目标路径
    const treeBody = fake.requests[3].body as {
      base_tree?: string;
      tree?: Array<{ path?: string; sha?: string; mode?: string }>;
    };
    expect(treeBody.base_tree).toBe('base-tree-sha');
    expect(treeBody.tree?.[0]).toMatchObject({ path: 'assets/big.bin', mode: '100644' });
    // commit 请求的父提交应为分支 HEAD
    const commitBody = fake.requests[4].body as { parents?: string[] };
    expect(commitBody.parents).toEqual(['parent1']);
    // 更新 ref 时必须 force=false
    const refBody = fake.requests[5].body as { force?: boolean };
    expect(refBody?.force).toBe(false);
  });

  it('Git Data API 更新 ref 冲突（422）时重新拉 HEAD 并重试成功', async () => {
    const fake = new FakeGitHub();
    fake.failNextRefUpdate = true;
    const client = makeClient(fake);
    const big = new Uint8Array(1024 * 1024 + 5).fill(2);
    const res = await client.putBytes('assets/big.bin', big, {
      branch: 'main',
      message: 'upload big',
      sha: null,
    });
    expect(res.sha).toMatch(/^newblob\d+$/);
    const refGets = fake.requests.filter((r) => r.method === 'GET' && r.path.includes('/git/ref/'));
    expect(refGets).toHaveLength(2);
    const refPatches = fake.requests.filter((r) => r.method === 'PATCH');
    expect(refPatches).toHaveLength(2);
  });

  it('deleteFile 把 message / sha / branch 放入请求体', async () => {
    const fake = new FakeGitHub();
    const sha = fake.putRemote('docs/old.md', '# old');
    const client = makeClient(fake);
    await client.deleteFile('docs/old.md', { branch: 'main', message: 'rm old', sha });
    const del = fake.requests.find((r) => r.method === 'DELETE');
    expect(del?.path).toContain('/contents/docs/old.md');
    expect(del?.body).toEqual({ message: 'rm old', sha, branch: 'main' });
    expect(fake.files.has('docs/old.md')).toBe(false);
  });
});

describe('GitHubClient 错误映射', () => {
  it('403 且配额耗尽映射为限流错误', async () => {
    const fake = new FakeGitHub();
    const client = makeClient(fake);
    const orig = fake.request.bind(fake);
    fake.request = async () => {
      void orig;
      return {
        status: 403,
        ok: false,
        data: { message: 'API rate limit exceeded' },
        headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1700000000' },
      };
    };
    const err = await client.getBranch('main').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SyncError);
    expect((err as SyncError).code).toBe('server');
    expect((err as SyncError).message).toContain('限流');
  });

  it('分支不存在返回 not_found', async () => {
    const fake = new FakeGitHub();
    const client = makeClient(fake);
    const orig = fake.request.bind(fake);
    fake.request = async (req) => {
      if (req.path.includes('/branches/')) {
        return { status: 404, ok: false, data: { message: 'Branch not found' }, headers: {} };
      }
      return orig(req);
    };
    await expect(client.getBranch('nope')).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('工厂分派到 GitHubClient', () => {
  it('provider 为 github 时返回 GitHubClient', () => {
    const fake = new FakeGitHub();
    const client = createRemoteClient(
      {
        provider: 'github',
        repo: 'tester/anchor-data',
        branch: 'main',
        token: ' ghp_fake ',
        autoPull: false,
        autoPush: false,
      },
      fake,
    );
    expect(client).toBeInstanceOf(GitHubClient);
  });
});
