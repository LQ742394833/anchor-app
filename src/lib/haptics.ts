/**
 * 轻触感反馈工具：统一封装移动端按压/勾选时的轻震动。
 *
 * 适用场景：设置页开关切换、底栏与分段条切换、日程选日、知识库行按压、任务勾选等交互反馈。
 * 受偏好 `hapticsEnabled` 控制：关闭后一律不触发。
 * 通道兼容：
 * - Android / 支持 Web Vibration API 的环境：调用 `navigator.vibrate(durationMs)`；
 * - iOS 17.4+ Safari / 主屏 PWA：利用原生 `<input type="checkbox" switch>` 控件在用户手势中
 *   通过隐藏 `<label>.click()` 触发真实 iPhone Taptic Engine 轻触感（旧版 iOS 自动静默降级）。
 */

let iosSwitchLabel: HTMLLabelElement | null = null;

/** 检测当前是否为 iOS / iPadOS WebKit 环境（支持 iOS 17.4+ switch 原生 Taptic 触感） */
function isIosWebKit(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  return navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1;
}

/** 懒创建隐藏的 iOS 原生 switch 控件（单实例复用，零布局抖动） */
function ensureIosSwitchLabel(): HTMLLabelElement | null {
  if (typeof document === 'undefined' || !document.body) return null;
  if (iosSwitchLabel && iosSwitchLabel.isConnected) return iosSwitchLabel;

  const id = '__anchor_ios_haptic_switch';
  const existing = document.getElementById(id) as HTMLLabelElement | null;
  if (existing) {
    iosSwitchLabel = existing;
    return existing;
  }

  const label = document.createElement('label');
  label.id = id;
  label.setAttribute('aria-hidden', 'true');
  label.style.cssText =
    'position:fixed;top:-9999px;left:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden;';

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.setAttribute('switch', '');
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  label.appendChild(input);
  document.body.appendChild(label);

  iosSwitchLabel = label;
  return label;
}

/** 当前环境是否具备触感反馈能力（Android Vibration API 或 iOS 17.4+ switch Taptic） */
export function supportsHaptics(): boolean {
  if (typeof navigator === 'undefined') return false;
  return 'vibrate' in navigator || isIosWebKit();
}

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
      return;
    }
    if (isIosWebKit()) {
      ensureIosSwitchLabel()?.click();
    }
  } catch {
    // 部分浏览器不支持震动或被策略拦截，忽略即可
  }
}
