import { describe, expect, it } from 'vitest';
import { clearRuntimeCaches, formatBytes, getRuntimeCacheStats } from '@/lib/runtimeCache';

describe('lib/runtimeCache formatBytes', () => {
  it('按量级输出易读单位', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(-1)).toBe('0 B');
    expect(formatBytes(Number.NaN)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(15360)).toBe('15 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
    expect(formatBytes(45.56 * 1024 * 1024)).toBe('45.6 MB');
    expect(formatBytes(1024 * 1024 * 1024)).toBe('1.00 GB');
  });
});

describe('lib/runtimeCache 无 Cache Storage 环境降级', () => {
  it('caches 不可用时统计与清理都返回零值而不抛错', async () => {
    await expect(getRuntimeCacheStats()).resolves.toEqual({ count: 0, bytes: 0 });
    await expect(clearRuntimeCaches()).resolves.toEqual({ removed: 0 });
  });
});
