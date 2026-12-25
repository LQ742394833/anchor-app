import { useCallback, useEffect, useState } from 'react';
import type { Lang, Task } from '@/domain/types';
import { buildReminderPlans, type ReminderPlan } from '@/domain/reminders';
import { todayStr } from '@/domain/date';
import { isNativeShell } from '@/services/updater';

/**
 * 待办本地提醒调度服务（仅在 Capacitor 原生壳内生效）。
 *
 * 职责：
 * - 把 `domain/reminders.ts` 算出的提醒计划写入系统本地通知队列；
 * - 每次任务增删改后「全量重排」：先取当前待发通知并逐一取消，再按最新计划重新写入，
 *   避免用局部 id 增删导致残留通知与任务状态不一致；
 * - Android 13+ 需运行时通知权限；拒绝时向 UI 暴露状态，由调用方给出明确引导而不是静默失败。
 *
 * 协作对象：`store/workbench.ts` 在 tasks 分片写入后调用 `rescheduleReminders`；
 * `tabs/TasksTab.tsx` 用 `useReminderPermission` 展示权限引导条。
 */

/** 通知权限的简化状态 */
export type ReminderPermission = 'granted' | 'denied' | 'prompt' | 'unsupported';

/** 全量重排的并发保护：避免连续写入时多次重排互相覆盖 */
let rescheduleChain: Promise<void> = Promise.resolve();

/** 判断当前环境是否支持本地通知（仅原生壳） */
export function remindersSupported(): boolean {
  return isNativeShell();
}

/**
 * 读取偏好中的「本地待办提醒」开关（设置页 SwitchRow 的持久化镜像）。
 * 未设置或读取失败一律视为关闭：提醒属于用户显式开启的能力，不做默认开启兜底。
 */
export function remindersEnabledNow(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const raw = localStorage.getItem('anchor_mobile_prefs_v1');
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { remindersEnabled?: boolean };
    return parsed.remindersEnabled === true;
  } catch {
    return false;
  }
}

/** 读取当前通知权限状态（未在原生壳内返回 unsupported） */
export async function getReminderPermission(): Promise<ReminderPermission> {
  if (!remindersSupported()) return 'unsupported';
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    const status = await LocalNotifications.checkPermissions();
    if (status.display === 'granted') return 'granted';
    if (status.display === 'denied') return 'denied';
    return 'prompt';
  } catch {
    return 'unsupported';
  }
}

/** 申请通知权限（仅原生壳）；返回申请后的状态 */
export async function requestReminderPermission(): Promise<ReminderPermission> {
  if (!remindersSupported()) return 'unsupported';
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    const status = await LocalNotifications.requestPermissions();
    if (status.display === 'granted') return 'granted';
    if (status.display === 'denied') return 'denied';
    return 'prompt';
  } catch {
    return 'unsupported';
  }
}

/** 打开系统应用设置页（Android 上用于用户手工开启通知权限） */
export async function openAppNotificationSettings(): Promise<void> {
  if (!remindersSupported()) return;
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    // 仅在确实需要精确闹钟时调用；版本差异下该方法可能不存在，失败不抛给调用方
    if (typeof LocalNotifications.changeExactNotificationSetting === 'function') {
      await LocalNotifications.changeExactNotificationSetting();
    }
  } catch {
    // 用户取消或系统不支持时无操作
  }
}

/**
 * 按当前任务列表全量重排本地提醒：
 * 先取消全部待发通知，再写入最新计划。仅在原生壳且已授权时生效；
 * 未授权 / 非原生壳时静默跳过（权限状态由 UI 单独展示，不在这里吞错误提示）。
 */
export function rescheduleReminders(tasks: Task[], lang: Lang): Promise<void> {
  rescheduleChain = rescheduleChain
    .then(async () => {
      if (!remindersSupported()) return;
      const { LocalNotifications } = await import('@capacitor/local-notifications');
      const status = await LocalNotifications.checkPermissions();
      if (status.display !== 'granted') return;

      // 取消当前所有待发通知（不依赖 id 反查，避免历史残留）
      const pending = await LocalNotifications.getPending();
      if (pending.notifications.length > 0) {
        await LocalNotifications.cancel({
          notifications: pending.notifications.map((n) => ({ id: n.id })),
        });
      }

      // 设置页开关关闭：上一步已清空通知队列，这里直接返回，不再写入新提醒
      if (!remindersEnabledNow()) return;

      const plans: ReminderPlan[] = buildReminderPlans(tasks, Date.now(), todayStr(), lang);
      if (plans.length === 0) return;

      await LocalNotifications.schedule({
        notifications: plans.map((p) => ({
          id: p.id,
          title: p.title,
          body: p.body,
          schedule: { at: new Date(p.at), allowWhileIdle: true },
        })),
      });
    })
    .catch((err) => {
      // 重排失败不影响任务数据；记录到控制台便于排查，不向用户弹错（任务本身已保存）
      console.warn('[reminders] 重排本地提醒失败', err);
    });
  return rescheduleChain;
}

/**
 * 订阅通知权限状态（供待办页顶部引导条使用）。
 * 每次原生壳内进入页面时查询一次；返回的 refresh 供用户点击「开启提醒」后刷新状态。
 */
export function useReminderPermission(): {
  permission: ReminderPermission;
  supported: boolean;
  refresh: () => void;
  request: () => Promise<ReminderPermission>;
} {
  const supported = remindersSupported();
  const [permission, setPermission] = useState<ReminderPermission>(supported ? 'prompt' : 'unsupported');

  const refresh = useCallback(() => {
    void getReminderPermission().then(setPermission);
  }, []);

  useEffect(() => {
    if (!supported) return;
    refresh();
  }, [supported, refresh]);

  const request = useCallback(async () => {
    const next = await requestReminderPermission();
    setPermission(next);
    return next;
  }, []);

  return { permission, supported, refresh, request };
}
