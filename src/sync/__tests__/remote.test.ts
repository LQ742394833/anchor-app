import { describe, expect, it } from 'vitest';
import { SyncError, type SyncConfig } from '@/app-types';
import { GiteeClient } from '../gitee';
import { GitHubClient } from '../github';
import { GitLabClient } from '../gitlab';
import { ProxyTransport } from '../transport';
import {
  base64ToBytes,
  base64ToUtf8,
  bytesToBase64,
  createRemoteClient,
  encodeRepoFilePath,
  extractRemoteMessage,
  mapRemoteHttpError,
  utf8ToBase64,
} from '../remote';

function cfg(overrides: Partial<SyncConfig> = {}): SyncConfig {
  return {
    provider: 'gitee',
    repo: 'tester/anchor-data',
    branch: 'main',
    token: '  fake-token  ',
    autoPull: true,
    autoPush: false,
    ...overrides,
  };
}

describe('createRemoteClient 工厂', () => {
  const transport = new ProxyTransport();

  it('gitee 配置返回 GiteeClient 并 trim 令牌', () => {
    const client = createRemoteClient(cfg(), transport);
    expect(client).toBeInstanceOf(GiteeClient);
    // 令牌在建客户端时已 trim：私有字段通过调用行为间接验证（访问令牌无首尾空格）
    expect((client as unknown as { opts: { token: string } }).opts.token).toBe('fake-token');
  });

  it('github 配置返回 GitHubClient', () => {
    const client = createRemoteClient(cfg({ provider: 'github' }), transport);
    expect(client).toBeInstanceOf(GitHubClient);
  });

  it('gitlab 配置返回 GitLabClient', () => {
    const client = createRemoteClient(cfg({ provider: 'gitlab' }), transport);
    expect(client).toBeInstanceOf(GitLabClient);
  });

  it('仓库路径非法时抛 config 类型 SyncError', () => {
    const err = (() => {
      try {
        createRemoteClient(cfg({ repo: 'tester' }), transport);
      } catch (e) {
        return e as SyncError;
      }
      return null;
    })();
    expect(err).toBeInstanceOf(SyncError);
    expect(err?.code).toBe('config');
  });
});

describe('错误映射 mapRemoteHttpError', () => {
  it('401/403 映射为认证失败', () => {
    const e1 = mapRemoteHttpError('github', 401, { message: 'Bad credentials' });
    expect(e1.code).toBe('auth');
    expect(e1.message).toContain('Bad credentials');
    const e2 = mapRemoteHttpError('gitlab', 403, { message: 'Forbidden' });
    expect(e2.code).toBe('auth');
  });

  it('GitHub 403 且配额耗尽时提示限流而非认证失败', () => {
    const e = mapRemoteHttpError(
      'github',
      403,
      { message: 'API rate limit exceeded' },
      '',
      { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1700000000' },
    );
    expect(e.code).toBe('server');
    expect(e.message).toContain('限流');
    expect(e.message).toContain('1700000000');
  });

  it('429 映射为限流 server 错误', () => {
    const e = mapRemoteHttpError('gitlab', 429, { message: 'Too many requests' });
    expect(e.code).toBe('server');
    expect(e.message).toContain('限流');
  });

  it('404 / 409 / 422 / 5xx 各自映射', () => {
    expect(mapRemoteHttpError('github', 404, {}).code).toBe('not_found');
    expect(mapRemoteHttpError('github', 409, {}).code).toBe('conflict');
    expect(mapRemoteHttpError('gitlab', 422, { message: { sha: ['is invalid'] } }).code).toBe('conflict');
    expect(mapRemoteHttpError('github', 500, { message: 'oops' }).code).toBe('server');
    expect(mapRemoteHttpError('gitee', 400, { message: 'bad' }).code).toBe('unknown');
  });

  it('Gitee 400 且 messages 为数组时提取首条原因（content is empty）', () => {
    const e = mapRemoteHttpError('gitee', 400, { messages: ['content is empty'] });
    expect(e.code).toBe('unknown');
    expect(e.message).toContain('Gitee 请求失败');
    expect(e.message).toContain('content is empty');
  });

  it('错误文案带数据源名称', () => {
    expect(mapRemoteHttpError('github', 500, { message: 'x' }).message).toContain('GitHub');
    expect(mapRemoteHttpError('gitlab', 500, { message: 'x' }).message).toContain('GitLab');
  });
});

describe('extractRemoteMessage', () => {
  it('依次取 message 字符串 / message 对象 / error / error_description', () => {
    expect(extractRemoteMessage({ message: 'm1' })).toBe('m1');
    expect(extractRemoteMessage({ message: { a: ['bad'] } })).toContain('bad');
    expect(extractRemoteMessage({ error: 'e1' })).toBe('e1');
    expect(extractRemoteMessage({ error_description: 'd1' })).toBe('d1');
    // Gitee 校验类错误：messages 数组取首条非空项
    expect(extractRemoteMessage({ messages: ['content is empty'] })).toBe('content is empty');
    expect(extractRemoteMessage({ messages: ['', 'second'] })).toBe('second');
    expect(extractRemoteMessage({}, 'fallback')).toBe('fallback');
    expect(extractRemoteMessage(null, 'fallback')).toBe('fallback');
  });
});

describe('编解码与路径编码', () => {
  it('UTF-8 文本与 Base64 互转（含中文与 emoji）', () => {
    const text = '锚点 Anchor —— 同步测试 🚀';
    expect(base64ToUtf8(utf8ToBase64(text))).toBe(text);
  });

  it('字节数组与 Base64 互转', () => {
    const bytes = new Uint8Array([0, 1, 254, 255, 128]);
    expect(Array.from(base64ToBytes(bytesToBase64(bytes)))).toEqual(Array.from(bytes));
  });

  it('encodeRepoFilePath 逐段编码并保留斜杠', () => {
    expect(encodeRepoFilePath('docs/方案 a/notes#1.md')).toBe(
      'docs/%E6%96%B9%E6%A1%88%20a/notes%231.md',
    );
  });
});
