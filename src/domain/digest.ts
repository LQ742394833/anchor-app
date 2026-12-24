import type { Task } from './types';

/**
 * 打开应用时的「今日摘要」统计（纯函数，不依赖 store 与浏览器 API）。
 *
 * 口径：
 * - 今日待办：未完成、且 due <= today（含今天到期的和已逾期的）；无 due 的不计；
 * - 已逾期：未完成、有 due、due < today；
 * - 未排期：未完成、没有 due；
 * - 今日已完成：doneAt 落在今天的已完成任务数。
 *
 * 协作对象：`components/DailyDigestSheet.tsx` 渲染；`App.tsx` 决定今天是否首次打开时弹出。
 */
export interface DailyDigest {
  /** 今日待办数（含逾期） */
  todayCount: number;
  /** 已逾期数 */
  overdueCount: number;
  /** 未排期数 */
  unscheduledCount: number;
  /** 今日已完成数 */
  doneTodayCount: number;
  /** 是否有任何活跃未完成待办（全空时不弹摘要，避免打扰） */
  hasAnyActive: boolean;
}

/** 是否已完成（done 与 status 双口径） */
function isDone(task: Pick<Task, 'done' | 'status'>): boolean {
  return !!(task.done || task.status === 'done');
}

/** 计算今日摘要 */
export function buildDailyDigest(tasks: Task[], today: string): DailyDigest {
  let todayCount = 0;
  let overdueCount = 0;
  let unscheduledCount = 0;
  let doneTodayCount = 0;
  let hasAnyActive = false;

  for (const t of tasks) {
    if (t.deletedAt) continue;
    if (isDone(t)) {
      // doneAt 落在今天的已完成任务
      if (t.doneAt) {
        const d = new Date(t.doneAt);
        const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        if (ymd === today) doneTodayCount += 1;
      }
      continue;
    }
    hasAnyActive = true;
    if (!t.due) {
      unscheduledCount += 1;
      continue;
    }
    if (t.due < today) {
      overdueCount += 1;
      todayCount += 1;
    } else if (t.due === today) {
      todayCount += 1;
    }
  }

  return { todayCount, overdueCount, unscheduledCount, doneTodayCount, hasAnyActive };
}
