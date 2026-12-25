/**
 * 轻触感反馈工具：统一封装移动端按压/勾选时的轻震动。
 *
 * 适用场景：设置页开关切换、知识库行按压、任务勾选等交互反馈。
 * 受偏好 `hapticsEnabled` 控制：关闭后一律不触发；浏览器不支持 `navigator.vibrate` 时静默忽略，
 * 不向调用方抛错（震动只是增强反馈，不是功能本身）。
 */

/** 本次震动是否被允许（读取当前偏好开关；存储不可用时按默认开启处理） */
function hapticsAllowed(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true;
    const raw = localStorage.getItem('anchor_mobile_prefs_v1');
    if (!raw) return true;
    const parsed = JSON.parse(raw) as { hapticsEnabled?: boolean };
    return parsed.hapticsEnabled !== false;
  } catch {
    return true;
  }
}

/**
 * 触发一次轻震动（默认 8ms；关闭触感或环境不支持时无操作）。
 * 设置页切换「触感反馈」自身时本地持久化尚未写盘，用 `allowed` 显式传入目标开关值，避免读到旧值。
 */
export function tapHaptic(durationMs = 8, allowed?: boolean): void {
  if (!(allowed ?? hapticsAllowed())) return;
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate?.(durationMs);
    }
  } catch {
    // 部分浏览器不支持震动或被策略拦截，忽略即可
  }
}
