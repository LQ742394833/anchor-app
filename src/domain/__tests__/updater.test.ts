import { describe, expect, it } from 'vitest';
import { parseReleasePayload, shouldShowUpdatePrompt } from '@/services/updater';
import { compareSemver, isNewerVersion } from '@/domain/semver';

describe('Android 更新检查（GitHub Release 解析与提示判定）', () => {
  it('semver 比较：v前缀、缺省段、多段版本号均正确', () => {
    expect(compareSemver('v1.0.1', '1.0.0')).toBe(1);
    expect(compareSemver('1.0.0', '1.0.1')).toBe(-1);
    expect(compareSemver('v1.0', '1.0.0')).toBe(0);
    expect(compareSemver('1.2.3', '1.2.3')).toBe(0);
    expect(isNewerVersion('v1.0.10', '1.0.9')).toBe(true);
    expect(isNewerVersion('1.0.1', '1.0.1')).toBe(false);
  });

  it('解析 Release：取 tag_name、asset 下载地址、html_url 与正文', () => {
    const payload = {
      tag_name: 'v1.0.1',
      body: '修复若干问题',
      published_at: '2026-12-23T18:30:00Z',
      html_url: 'https://github.com/LQ742394833/anchor-app/releases/tag/v1.0.1',
      assets: [
        { name: 'apk.sha256', browser_download_url: 'https://example.com/apk.sha256' },
        {
          name: 'anchor-mobile-v1.0.1.apk',
          browser_download_url: 'https://example.com/anchor-mobile-v1.0.1.apk',
        },
      ],
    };
    const res = parseReleasePayload(payload, '1.0.0');
    expect(res.available).toBe(true);
    expect(res.version).toBe('1.0.1');
    expect(res.body).toBe('修复若干问题');
    expect(res.downloadUrl).toBe('https://example.com/anchor-mobile-v1.0.1.apk');
    expect(res.htmlUrl).toBe('https://github.com/LQ742394833/anchor-app/releases/tag/v1.0.1');
    expect(res.currentVersion).toBe('1.0.0');
  });

  it('解析 Release：当前已是最新版本时 available=false', () => {
    const payload = { tag_name: 'v1.0.0', assets: [] };
    const res = parseReleasePayload(payload, '1.0.0');
    expect(res.available).toBe(false);
    expect(res.downloadUrl).toBe('');
    // 资产缺失时 htmlUrl 回退到 Releases 页面
    expect(res.htmlUrl).toBe('https://github.com/LQ742394833/anchor-app/releases/latest');
  });

  it('解析 Release：坏数据不抛错，返回空结果', () => {
    expect(parseReleasePayload(null, '1.0.0').available).toBe(false);
    expect(parseReleasePayload({}, '1.0.0').available).toBe(false);
    expect(parseReleasePayload({ tag_name: '', assets: 'oops' }, '1.0.0').version).toBe('');
  });

  it('提示判定：仅未忽略且未暂缓的更高版本才提示', () => {
    expect(
      shouldShowUpdatePrompt({ available: false, version: '1.0.2' }),
    ).toBe(false);
    expect(
      shouldShowUpdatePrompt({ available: true, version: 'v1.0.2', ignoredVersion: '' }),
    ).toBe(true);
    expect(
      shouldShowUpdatePrompt({ available: true, version: '1.0.2', ignoredVersion: '1.0.2' }),
    ).toBe(false);
    expect(
      shouldShowUpdatePrompt({ available: true, version: '1.0.2', ignoredVersion: 'v1.0.2' }),
    ).toBe(false);
    expect(
      shouldShowUpdatePrompt({ available: true, version: '1.0.2', snoozedVersion: '1.0.2' }),
    ).toBe(false);
    // 忽略旧版后，更新版本仍需提示
    expect(
      shouldShowUpdatePrompt({ available: true, version: '1.0.3', ignoredVersion: '1.0.2' }),
    ).toBe(true);
  });
});
