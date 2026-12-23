import { useWorkbench, isSyncConfigured } from '@/store/workbench';

/**
 * 同步调度管理器：负责「回到前台 / 启动时自动静默拉取」（PRD 5.3）。
 *
 * 规则：
 * - 距上次同步超过 5 分钟、已配置仓库、且当前有网络时才触发；
 * - 正在同步时忽略重复触发；
 * - 无论同步成功与否都不阻塞 UI，由顶栏状态点反馈结果。
 */

/** 自动拉取的最小间隔：5 分钟 */
export const AUTO_PULL_MIN_INTERVAL_MS = 5 * 60 * 1000;

/** 判断当前是否满足自动拉取条件 */
export function shouldAutoPull(lastSyncAt: number | null, now: number = Date.now()): boolean {
  if (lastSyncAt === null) return true;
  return now - lastSyncAt >= AUTO_PULL_MIN_INTERVAL_MS;
}

/** 触发一次静默同步（不弹 Toast，仅更新顶栏状态） */
export async function triggerAutoSync(): Promise<void> {
  const state = useWorkbench.getState();
  if (state.syncing) return;
  if (!isSyncConfigured(state.syncConfig)) return;
  if (!state.syncConfig.autoPull) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (!shouldAutoPull(state.syncState.lastSyncAt)) return;
  await state.syncNow();
}

/**
 * 安装前台/联网自动同步监听，返回清理函数。
 * 在 App 挂载后调用一次即可。
 */
export function installAutoSyncListeners(): () => void {
  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      void triggerAutoSync();
    }
  };
  const onOnline = () => {
    void triggerAutoSync();
  };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('online', onOnline);
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('online', onOnline);
  };
}
