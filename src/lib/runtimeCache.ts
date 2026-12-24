/**
 * 运行时缓存（Cache Storage）统计与清理。
 *
 * 适用范围：仅处理 Workbox 运行时缓存（当前为 PDF 字体 cmaps 的 `anchor-pdf-cmaps`），
 * 不触碰 Workbox 预缓存（precache，离线首屏应用外壳），避免清缓存后离线打不开。
 *
 * 协作对象：设置面板「存储空间」分区调用；浏览器不支持 Cache Storage 时返回 0 并静默降级。
 */

/** 允许清理的运行时缓存名前缀（与 vite.config.ts workbox.runtimeCaching 保持一致） */
const RUNTIME_CACHE_PREFIX = 'anchor-';

/** 统计运行时缓存占用（条目数与近似字节数，优先使用 Cache Storage API 的估算值） */
export async function getRuntimeCacheStats(): Promise<{ count: number; bytes: number }> {
  if (typeof caches === 'undefined') return { count: 0, bytes: 0 };
  let count = 0;
  let bytes = 0;
  try {
    const names = (await caches.keys()).filter((n) => n.startsWith(RUNTIME_CACHE_PREFIX));
    for (const name of names) {
      const cache = await caches.open(name);
      const keys = await cache.keys();
      count += keys.length;
      for (const req of keys) {
        try {
          const res = await cache.match(req);
          if (!res) continue;
          const buf = await res.clone().arrayBuffer();
          bytes += buf.byteLength;
        } catch {
          // 单个条目读取失败不影响整体统计
        }
      }
    }
  } catch {
    // 隐私模式或 API 不可用时返回已累计值
  }
  return { count, bytes };
}

/** 清理运行时缓存（仅 `anchor-*` 前缀），返回删除的缓存个数 */
export async function clearRuntimeCaches(): Promise<{ removed: number }> {
  if (typeof caches === 'undefined') return { removed: 0 };
  let removed = 0;
  try {
    const names = (await caches.keys()).filter((n) => n.startsWith(RUNTIME_CACHE_PREFIX));
    for (const name of names) {
      const ok = await caches.delete(name);
      if (ok) removed += 1;
    }
  } catch {
    // 清理失败时保留现状，由调用方给出提示
  }
  return { removed };
}

/** 把字节数格式化为易读文本（如 45.56 MB / 12.3 KB / 0 B） */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}
