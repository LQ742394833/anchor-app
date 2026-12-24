import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearAllLocalData,
  clearAssetCache,
  clearDocBlobCache,
  clearDocCache,
  getCacheStats,
  getCachedDoc,
  setCachedAsset,
  setCachedDoc,
  setCachedDocBlob,
} from '@/storage/db';

/** 构造带指定字节大小的 Blob（用于断言二进制缓存占用统计） */
function makeBlob(bytes: number): Blob {
  return new Blob([new Uint8Array(bytes)]);
}

describe('storage/db 缓存统计与分区清理', () => {
  beforeEach(async () => {
    await clearAllLocalData();
  });

  it('getCacheStats 按分区统计条目数、字节数与脏文档数量', async () => {
    await setCachedDoc({ relPath: 'a.md', content: 'abc', updatedAt: 1, dirty: false });
    await setCachedDoc({ relPath: 'b.md', content: '12345', updatedAt: 2, dirty: true });
    await setCachedDocBlob({ relPath: 'x.pdf', blob: makeBlob(100), updatedAt: 1 });
    await setCachedDocBlob({ relPath: 'y.pdf', blob: makeBlob(50), updatedAt: 1 });
    await setCachedAsset({ relPath: 'img/a.png', blob: makeBlob(30), updatedAt: 1 });

    const stats = await getCacheStats();
    expect(stats.docs).toEqual({ count: 2, bytes: 8, dirtyCount: 1 });
    expect(stats.docBlobs).toEqual({ count: 2, bytes: 150, dirtyCount: 0 });
    expect(stats.assets).toEqual({ count: 1, bytes: 30, dirtyCount: 0 });
  });

  it('clearDocCache 清除干净文档缓存但保留未推送的脏文档', async () => {
    await setCachedDoc({ relPath: 'clean.md', content: 'clean', updatedAt: 1, dirty: false });
    await setCachedDoc({ relPath: 'dirty.md', content: 'dirty!', updatedAt: 2, dirty: true });

    const res = await clearDocCache();
    expect(res).toEqual({ removed: 1, bytes: 5 });
    expect(await getCachedDoc('clean.md')).toBeUndefined();
    expect((await getCachedDoc('dirty.md'))?.content).toBe('dirty!');

    const stats = await getCacheStats();
    expect(stats.docs).toEqual({ count: 1, bytes: 6, dirtyCount: 1 });
  });

  it('clearDocBlobCache / clearAssetCache 清空对应分区并返回释放字节数', async () => {
    await setCachedDocBlob({ relPath: 'x.pdf', blob: makeBlob(100), updatedAt: 1 });
    await setCachedAsset({ relPath: 'img/a.png', blob: makeBlob(30), updatedAt: 1 });

    await expect(clearDocBlobCache()).resolves.toEqual({ removed: 1, bytes: 100 });
    await expect(clearAssetCache()).resolves.toEqual({ removed: 1, bytes: 30 });

    const stats = await getCacheStats();
    expect(stats.docBlobs.count).toBe(0);
    expect(stats.assets.count).toBe(0);
  });

  it('空库统计为零', async () => {
    const stats = await getCacheStats();
    expect(stats).toEqual({
      docs: { count: 0, bytes: 0, dirtyCount: 0 },
      docBlobs: { count: 0, bytes: 0, dirtyCount: 0 },
      assets: { count: 0, bytes: 0, dirtyCount: 0 },
    });
  });
});
