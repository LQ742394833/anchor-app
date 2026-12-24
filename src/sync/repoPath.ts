import { SYNC_PROVIDER_LABEL, SyncError, type SyncProvider } from '@/app-types';

/**
 * 仓库路径归一化与解析（按数据源区分规则）。
 *
 * 三家数据源的仓库标识差异：
 * - Gitee / GitHub：固定两段 `owner/repo`；
 * - GitLab：允许两段及以上 `group/repo`、`group/sub/repo`（多级命名空间）。
 *
 * 返回值形态统一为 `{ owner, repo }`：
 * - 两段路径：`owner = 第一段`，`repo = 第二段`；
 * - GitLab 多级路径：`owner = 除最后一段外的整段组路径`（如 `group/sub`），`repo = 最后一段`。
 * 这样各客户端用 `owner + '/' + repo` 拼出的项目全路径与原输入完全一致。
 */

/** 仓库路径中每一段允许的字符（与 Gitee / GitHub / GitLab 的命名规则兼容） */
const SEGMENT_RE = /^[A-Za-z0-9._-]+$/;

/** 各家数据源对应的 web 主机名（用于剥离完整仓库地址的前缀） */
const PROVIDER_HOST: Record<SyncProvider, string> = {
  gitee: 'gitee.com',
  github: 'github.com',
  gitlab: 'gitlab.com',
};

/**
 * 归一化仓库路径：
 * - 兼容用户直接粘贴完整仓库地址（如 `https://github.com/owner/repo`、`git@gitlab.com:group/sub/repo.git`）；
 * - 去掉查询串 / hash、`.git` 后缀与首尾斜杠；
 * - 只剥离当前数据源对应域名的前缀；其他域名不做剥离，交由 parseRepoPath 报格式错误。
 */
export function normalizeRepoPath(input: string, provider: SyncProvider = 'gitee'): string {
  let s = input.trim();
  if (!s) return '';
  s = s.replace(/[?#].*$/, '');
  const host = PROVIDER_HOST[provider].replace(/\./g, '\\.');
  s = s.replace(new RegExp(`^(?:https?:\\/\\/)?(?:www\\.)?${host}\\/`, 'i'), '');
  s = s.replace(new RegExp(`^git@${host}:`, 'i'), '');
  s = s.replace(/\.git$/i, '');
  s = s.replace(/^\/+|\/+$/g, '');
  return s;
}

/**
 * 解析仓库路径为 `{ owner, repo }`（自动兼容完整仓库地址），非法时抛 SyncError(config)。
 * @param repo 用户输入的仓库路径或完整地址
 * @param provider 数据源，缺省 gitee（兼容旧调用）
 */
export function parseRepoPath(
  repo: string,
  provider: SyncProvider = 'gitee',
): { owner: string; repo: string } {
  const label = SYNC_PROVIDER_LABEL[provider];
  const normalized = normalizeRepoPath(repo, provider);
  const parts = normalized.split('/');
  const minParts = 2;
  const maxParts = provider === 'gitlab' ? Infinity : 2;
  const valid =
    parts.length >= minParts &&
    parts.length <= maxParts &&
    !/\s/.test(normalized) &&
    parts.every((p) => SEGMENT_RE.test(p));
  if (!valid) {
    const example = provider === 'gitlab' ? 'group/sub/repo' : 'owner/repo';
    const sample = provider === 'gitlab' ? 'my-group/my-daily-report' : 'xiaoaijun/my-daily-report';
    throw new SyncError(
      'config',
      0,
      `仓库路径格式应为 ${example}（例如 ${sample}），可直接粘贴 ${label} 仓库地址，但不要填源码仓库`,
    );
  }
  // GitLab 多级命名空间：把前面的组路径整体作为 owner，最后一段作为 repo
  const repoName = parts[parts.length - 1];
  const owner = parts.slice(0, -1).join('/');
  return { owner, repo: repoName };
}
