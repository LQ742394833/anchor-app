import { describe, expect, it } from 'vitest';
import { SyncError } from '@/app-types';
import { normalizeRepoPath, parseRepoPath } from '../repoPath';

describe('normalizeRepoPath 按数据源剥离域名前缀', () => {
  it('gitee（缺省）行为与旧实现一致', () => {
    expect(normalizeRepoPath('  https://gitee.com/xiaoaijun/my-daily-report.git  ')).toBe(
      'xiaoaijun/my-daily-report',
    );
    expect(normalizeRepoPath('gitee.com/xiaoaijun/my-daily-report')).toBe('xiaoaijun/my-daily-report');
    expect(normalizeRepoPath('git@gitee.com:xiaoaijun/my-daily-report.git')).toBe(
      'xiaoaijun/my-daily-report',
    );
    expect(normalizeRepoPath('xiaoaijun/my-daily-report/')).toBe('xiaoaijun/my-daily-report');
    expect(normalizeRepoPath('xiaoaijun/my-daily-report?tab=readme')).toBe(
      'xiaoaijun/my-daily-report',
    );
    expect(normalizeRepoPath('')).toBe('');
  });

  it('github 剥离 github.com 前缀，不剥离 gitee.com', () => {
    expect(normalizeRepoPath('https://github.com/foo/bar.git', 'github')).toBe('foo/bar');
    expect(normalizeRepoPath('github.com/foo/bar', 'github')).toBe('foo/bar');
    expect(normalizeRepoPath('git@github.com:foo/bar.git', 'github')).toBe('foo/bar');
    expect(normalizeRepoPath('https://gitee.com/foo/bar', 'github')).toBe(
      'https://gitee.com/foo/bar',
    );
  });

  it('gitlab 保留多级命名空间并剥离 gitlab.com 前缀', () => {
    expect(normalizeRepoPath('https://gitlab.com/group/sub/repo.git', 'gitlab')).toBe(
      'group/sub/repo',
    );
    expect(normalizeRepoPath('git@gitlab.com:group/sub/repo.git', 'gitlab')).toBe(
      'group/sub/repo',
    );
    expect(normalizeRepoPath('group/sub/repo/', 'gitlab')).toBe('group/sub/repo');
  });
});

describe('parseRepoPath 按数据源校验段数', () => {
  it('gitee / github 固定两段', () => {
    expect(parseRepoPath('tester/anchor-data')).toEqual({ owner: 'tester', repo: 'anchor-data' });
    expect(parseRepoPath('tester/anchor-data', 'github')).toEqual({
      owner: 'tester',
      repo: 'anchor-data',
    });
    expect(() => parseRepoPath('tester', 'github')).toThrow(SyncError);
    expect(() => parseRepoPath('a/b/c', 'github')).toThrow(SyncError);
  });

  it('gitlab 允许两段及多级路径，owner 为组路径整体', () => {
    expect(parseRepoPath('group/repo', 'gitlab')).toEqual({ owner: 'group', repo: 'repo' });
    expect(parseRepoPath('group/sub/repo', 'gitlab')).toEqual({
      owner: 'group/sub',
      repo: 'repo',
    });
    expect(parseRepoPath('https://gitlab.com/group/sub/repo.git', 'gitlab')).toEqual({
      owner: 'group/sub',
      repo: 'repo',
    });
    expect(() => parseRepoPath('onlyone', 'gitlab')).toThrow(SyncError);
  });

  it('按数据源拒绝其他平台地址与非法字符', () => {
    expect(() => parseRepoPath('https://github.com/foo/bar', 'gitee')).toThrow(SyncError);
    expect(() => parseRepoPath('https://gitee.com/foo/bar', 'github')).toThrow(SyncError);
    expect(() => parseRepoPath('owner/repo with space', 'github')).toThrow(SyncError);
    expect(() => parseRepoPath('https://gitee.com/owner/repo/extra', 'gitee')).toThrow(SyncError);
    expect(() => parseRepoPath('group//repo', 'gitlab')).toThrow(SyncError);
  });

  it('错误提示按数据源给出对应格式示例', () => {
    const giteeErr = (() => {
      try {
        parseRepoPath('bad', 'gitee');
      } catch (e) {
        return e as SyncError;
      }
      return null;
    })();
    expect(giteeErr?.code).toBe('config');
    expect(giteeErr?.message).toContain('owner/repo');
    expect(giteeErr?.message).toContain('Gitee');

    const gitlabErr = (() => {
      try {
        parseRepoPath('bad', 'gitlab');
      } catch (e) {
        return e as SyncError;
      }
      return null;
    })();
    expect(gitlabErr?.message).toContain('group/sub/repo');
    expect(gitlabErr?.message).toContain('GitLab');
  });
});
