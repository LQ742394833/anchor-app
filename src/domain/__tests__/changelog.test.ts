import { describe, expect, it } from 'vitest';
import {
  CHANGELOG,
  CHANGELOG_TYPE_LABEL,
  getChangelogByVersion,
  getCurrentChangelog,
} from '../changelog';

describe('domain/changelog 移动端更新日志', () => {
  it('按版本倒序排列，首项为最新版本', () => {
    expect(CHANGELOG.length).toBeGreaterThan(0);
    for (let i = 0; i < CHANGELOG.length; i += 1) {
      const cur = CHANGELOG[i];
      expect(cur.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(cur.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(cur.title.length).toBeGreaterThan(0);
      expect(cur.items.length).toBeGreaterThan(0);
      for (const item of cur.items) {
        expect(Object.keys(CHANGELOG_TYPE_LABEL)).toContain(item.type);
        expect(item.text.trim().length).toBeGreaterThan(0);
      }
      if (i > 0) {
        const prev = CHANGELOG[i - 1].version.split('.').map(Number);
        const next = cur.version.split('.').map(Number);
        expect(prev[0] * 10000 + prev[1] * 100 + prev[2]).toBeGreaterThan(
          next[0] * 10000 + next[1] * 100 + next[2],
        );
      }
    }
  });

  it('getChangelogByVersion 忽略前导 v', () => {
    const first = CHANGELOG[0];
    expect(getChangelogByVersion(first.version)?.version).toBe(first.version);
    expect(getChangelogByVersion(`v${first.version}`)?.version).toBe(first.version);
    expect(getChangelogByVersion('9.9.9')).toBeNull();
  });

  it('getCurrentChangelog 未匹配时回退到最新一条', () => {
    expect(getCurrentChangelog(CHANGELOG[0].version)?.version).toBe(CHANGELOG[0].version);
    expect(getCurrentChangelog('0.0.0')?.version).toBe(CHANGELOG[0].version);
  });
});
