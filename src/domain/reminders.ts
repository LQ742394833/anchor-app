import type { Lang, Task } from './types';
import { parseLocalDate, shiftDate } from './date';
import { getTaskDisplayTitle } from './taskContent';

/** 是否已完成（done 与 status 双口径，与 store 的 isTaskDone 同义；此处内联避免 domain 反向依赖 store） */
function isDone(task: Pick<Task, 'done' | 'status'>): boolean {
  return !!(task.done || task.status === 'done');
}

/**
 * 待办本地提醒的排期计算（纯函数，不触碰原生插件与 IndexedDB）。
 *
 * 规则：
 * - 只对「活跃、未完成、有 due」的任务生成提醒；
 * - 有 `startTime` 的任务按 `due + startTime` 触发；没有时间只有日期的任务按当天 09:00 触发；
 * - 触发时间必须晚于当前时间（已过期的历史日期不再补发）；
 * - 最多排未来 30 天内到期的任务，避免一次性向系统闹钟队列写入过多条目。
 *
 * 协作对象：`services/reminders.ts` 把结果映射成 Capacitor LocalNotifications 的通知条目；
 * `store/workbench.ts` 在任务增删改完成后调用调度入口。
 */

/** 只有日期没有时间的任务，默认在当天几点提醒（00:00 起算的小时数） */
export const DEFAULT_REMINDER_HOUR = 9;

/** 最多排期的天数窗口（今天起算） */
export const REMINDER_WINDOW_DAYS = 30;

/** 单条提醒计划（与 Capacitor 通知字段一一对应） */
export interface ReminderPlan {
  /** 32 位整数通知 id（Android 要求），按任务 id 稳定映射 */
  id: number;
  /** 来源任务 id（取消提醒时据此反查） */
  taskId: string;
  /** 通知标题 */
  title: string;
  /** 通知正文 */
  body: string;
  /** 触发时间戳（毫秒） */
  at: number;
}

/** 把字符串稳定映射为 32 位正整数（FNV-1a 变体），用于通知 id */
export function reminderIdForTask(taskId: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < taskId.length; i += 1) {
    hash ^= taskId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  // 取低 31 位，避开 Android 通知 id 的符号位
  return hash & 0x7fffffff;
}

/** 按本地时间把 `ymd` 与 `hhmm` 合成时间戳；`hhmm` 非法或缺失时用默认提醒小时 */
export function reminderTimestamp(ymd: string, hhmm: string | undefined, fallbackHour: number = DEFAULT_REMINDER_HOUR): number {
  const d = parseLocalDate(ymd);
  const m = hhmm ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim()) : null;
  const hour = m ? Number(m[1]) : fallbackHour;
  const minute = m ? Number(m[2]) : 0;
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
}

/**
 * 生成待办提醒计划列表。
 * @param tasks 工作区全部任务
 * @param now 当前时间戳（毫秒）
 * @param today 今天 YYYY-MM-DD
 * @param lang 界面语言
 */
export function buildReminderPlans(
  tasks: Task[],
  now: number,
  today: string,
  lang: Lang = 'zh',
): ReminderPlan[] {
  const horizonEnd = shiftDate(today, REMINDER_WINDOW_DAYS);
  const plans: ReminderPlan[] = [];

  for (const task of tasks) {
    // 已软删除 / 已完成 / 没有日期的任务不提醒
    if (task.deletedAt || isDone(task) || !task.due) continue;
    const due = task.due.trim();
    if (!due || due < today || due > horizonEnd) continue;

    const at = reminderTimestamp(due, task.startTime);
    if (at <= now) continue;

    const title = getTaskDisplayTitle(task, lang) || '待办提醒';
    const bodyParts: string[] = [];
    if (task.startTime) bodyParts.push(task.startTime + (task.endTime ? `–${task.endTime}` : ''));
    bodyParts.push(due === today ? '今天到期' : `${due.slice(5)} 到期`);
    if (task.prio === 1) bodyParts.push('P1 高优先');

    plans.push({
      id: reminderIdForTask(task.id),
      taskId: task.id,
      title,
      body: bodyParts.join(' · '),
      at,
    });
  }

  plans.sort((a, b) => a.at - b.at || a.id - b.id);
  return plans;
}
