import { describe, expect, it } from 'vitest';
import { GiteeClient } from '../gitee';
import { GitHubClient } from '../github';
import { GitLabClient } from '../gitlab';
import { MAX_COMMIT_DETAILS, parseCommitTimestamp, selectCommitWindow } from '../remote';
import type { HttpTransport, TransportRequest, TransportResponse } from '../transport';

/** 按路径模式返回预设响应的假传输层 */
class FakeCommitTransport implements HttpTransport {
  readonly kind = 'direct' as const;
  readonly paths: string[] = [];

  constructor(
    private readonly handler: (path: string, query?: Record<string, string | undefined>) => unknown,
  ) {}

  private ok(data: unknown): TransportResponse {
    return { status: 200, ok: true, data, headers: {} };
  }

  async request(req: TransportRequest): Promise<TransportResponse> {
    this.paths.push(req.path);
    return this.ok(this.handler(req.path, req.query));
  }
}

const T1 = '2026-12-29T10:00:00+08:00';
const T2 = '2026-12-29T11:30:00+08:00';
const TS2 = Date.parse(T2);

describe('sync/remote 提交历史解析公共工具', () => {
  it('parseCommitTimestamp 解析 ISO-8601，非法值返回 0', () => {
    expect(parseCommitTimestamp(T2)).toBe(TS2);
    expect(parseCommitTimestamp(null)).toBe(0);
    expect(parseCommitTimestamp('bad-date')).toBe(0);
  });

  it('selectCommitWindow 在 fromSha 处截止并转为时间升序', () => {
    const list = [
      { sha: 'c3', timestamp: 3 },
      { sha: 'c2', timestamp: 2 },
      { sha: 'c1', timestamp: 1 },
    ];
    expect(selectCommitWindow(list, 'c1')).toEqual([
      { sha: 'c2', timestamp: 2 },
      { sha: 'c3', timestamp: 3 },
    ]);
    expect(selectCommitWindow(list, 'c3')).toEqual([]);
  });

  it('selectCommitWindow 最多回溯 MAX_COMMIT_DETAILS 个提交', () => {
    const list = Array.from({ length: MAX_COMMIT_DETAILS + 20 }, (_, i) => ({
      sha: `c${MAX_COMMIT_DETAILS + 20 - i}`,
      timestamp: MAX_COMMIT_DETAILS + 20 - i,
    }));
    const window = selectCommitWindow(list, null);
    expect(window.length).toBe(MAX_COMMIT_DETAILS);
    expect(window[0].sha).toBe('c21');
    expect(window[window.length - 1].sha).toBe(`c${MAX_COMMIT_DETAILS + 20}`);
  });
});

describe('sync/provider getCommits', () => {
  it('GiteeClient 解析列表与单提交 files', async () => {
    const transport = new FakeCommitTransport((path) => {
      if (path.endsWith('/commits')) {
        return [
          { sha: 'c2', commit: { author: { date: T2 } } },
          { sha: 'c1', commit: { author: { date: T1 } } },
        ];
      }
      if (path.endsWith('/commits/c2')) {
        return {
          commit: { author: { date: T2 } },
          files: [{ filename: 'docs/工作/日报.md', status: 'modified' }],
        };
      }
      return {};
    });
    const client = new GiteeClient(transport, { owner: 'u', repo: 'r', token: 'tok' });

    const commits = await client.getCommits('c1', 'c2');

    expect(commits).toEqual([
      { sha: 'c2', timestamp: TS2, files: ['docs/工作/日报.md'] },
    ]);
    expect(transport.paths).not.toContain('repos/u/r/commits/c1');
  });

  it('GitHubClient 解析列表与单提交 files', async () => {
    const transport = new FakeCommitTransport((path) => {
      if (path.endsWith('/commits')) {
        return [
          { sha: 'c2', commit: { author: { date: T2 } } },
          { sha: 'c1', commit: { author: { date: T1 } } },
        ];
      }
      if (path.endsWith('/commits/c2')) {
        return {
          commit: { author: { date: T2 } },
          files: [{ filename: 'docs/a.md', status: 'added' }],
        };
      }
      return {};
    });
    const client = new GitHubClient(transport, { owner: 'u', repo: 'r', token: 'tok' });

    const commits = await client.getCommits('c1', 'c2');

    expect(commits).toEqual([{ sha: 'c2', timestamp: TS2, files: ['docs/a.md'] }]);
  });

  it('GitLabClient 解析列表与 /diff（删除取 old_path）', async () => {
    const transport = new FakeCommitTransport((path) => {
      if (path.endsWith('/repository/commits')) {
        return [
          { id: 'c2', created_at: T2 },
          { id: 'c1', created_at: T1 },
        ];
      }
      if (path.endsWith('/commits/c2/diff')) {
        return [
          { new_path: 'docs/b.md', old_path: 'docs/b.md' },
          { new_path: null, old_path: 'docs/old.md' },
        ];
      }
      return [];
    });
    const client = new GitLabClient(transport, { owner: 'u', repo: 'r', token: 'tok' });

    const commits = await client.getCommits('c1', 'c2');

    expect(commits).toEqual([{ sha: 'c2', timestamp: TS2, files: ['docs/b.md', 'docs/old.md'] }]);
  });
});
