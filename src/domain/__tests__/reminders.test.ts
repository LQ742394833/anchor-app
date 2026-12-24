import { describe, expect, it } from 'vitest';
import { buildReminderPlans, reminderIdForTask, reminderTimestamp } from '../reminders';
import type { Task } from '../types';

/** 构造一条最小任务，默认未完成、无排期 */
function mkTask(id: string, patch: Partial<Task> = {}): Task {
  return {
    id,
    title: id,
    note: '',
    prio: 2,
    status: 'todo',
    due: '',
    done: false,
    doneAt: null,
    projectId: '',
    rolls: 0,
    carriedDate: null,
    attachments: [],
    createdAt: 0,
    updatedAt: 0,
    ...patch,
  };
}

describe('reminderTimestamp 提醒时间计算', () => {
  it('有 startTime 时按该时刻触发，无时间时用默认 09:00', () => {
    const withTime = reminderTimestamp('2026-12-24', '14:30');
    const d = new Date(withTime);
    expect(d.getHours()).toBe(14);
    expect(d.getMinutes()).toBe(30);

    const noTime = reminderTimestamp('2026-12-24', undefined);
    expect(new Date(noTime).getHours()).toBe(9);
    expect(new Date(noTime).getMinutes()).toBe(0);
  });

  it('非法时间格式回落到默认小时', () => {
    const ts = reminderTimestamp('2026-12-24', '99:99');
    expect(new Date(ts).getHours()).toBe(9);
  });
});

describe('reminderIdForTask 通知 id 映射', () => {
  it('同一任务 id 稳定映射、不同任务 id 不冲突，且为 31 位非负整数', () => {
    const a = reminderIdForTask('task-1');
    expect(reminderIdForTask('task-1')).toBe(a);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThanOrEqual(0x7fffffff);
    expect(reminderIdForTask('task-2')).not.toBe(a);
  });
});

describe('buildReminderPlans 待办提醒排期', () => {
  const now = new Date(2026, 11, 24, 8, 0, 0).getTime();
  const today = '2026-12-24';

  it('只为未完成且未来到期的任务排期，已完成/已删除/已过期/无日期的一律跳过', () => {
    const tasks: Task[] = [
      mkTask('later-today', { due: today, startTime: '18:00' }),
      mkTask('future', { due: '2026-12-26' }),
      mkTask('done', { due: today, done: true, status: 'done' }),
      mkTask('deleted', { due: today, deletedAt: 1 }),
      mkTask('past', { due: '2026-12-20' }),
      mkTask('no-due'),
      mkTask('too-far', { due: '2027-03-01' }),
    ];
    const plans = buildReminderPlans(tasks, now, today, 'zh');
    expect(plans.map((p) => p.taskId)).toEqual(['later-today', 'future']);
    const laterToday = plans.find((p) => p.taskId === 'later-today')!;
    expect(new Date(laterToday.at).getHours()).toBe(18);
    expect(laterToday.body).toContain('今天到期');
  });

  it('当天但触发时刻已过（无时间的 09:00 早于 now）不排期', () => {
    const lateNow = new Date(2026, 11, 24, 10, 0, 0).getTime();
    const plans = buildReminderPlans([mkTask('today-no-time', { due: today })], lateNow, today);
    expect(plans).toHaveLength(0);
  });

  it('按触发时间升序排列', () => {
    const tasks: Task[] = [
      mkTask('b', { due: '2026-12-27' }),
      mkTask('a', { due: '2026-12-25' }),
      mkTask('c', { due: today, startTime: '20:00' }),
    ];
    const plans = buildReminderPlans(tasks, now, today);
    expect(plans.map((p) => p.taskId)).toEqual(['c', 'a', 'b']);
  });
});
