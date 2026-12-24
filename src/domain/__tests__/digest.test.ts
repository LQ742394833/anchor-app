import { describe, expect, it } from 'vitest';
import { buildDailyDigest } from '../digest';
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

describe('buildDailyDigest 今日摘要', () => {
  const today = '2026-12-24';

  it('按 due 口径统计今日 / 逾期 / 未排期 / 今日已完成，并忽略软删除', () => {
    const tasks: Task[] = [
      mkTask('today-a', { due: today }),
      mkTask('today-b', { due: today }),
      mkTask('overdue-a', { due: '2026-12-20' }),
      mkTask('future', { due: '2026-12-28' }),
      mkTask('unscheduled'),
      mkTask('done-today', {
        done: true,
        status: 'done',
        doneAt: new Date(2026, 11, 24, 10, 0).getTime(),
      }),
      mkTask('done-other-day', {
        done: true,
        status: 'done',
        doneAt: new Date(2026, 11, 20, 10, 0).getTime(),
      }),
      mkTask('deleted', { due: today, deletedAt: 1 }),
    ];
    const d = buildDailyDigest(tasks, today);
    // 今日 = 今天到期 2 + 逾期 1
    expect(d.todayCount).toBe(3);
    expect(d.overdueCount).toBe(1);
    expect(d.unscheduledCount).toBe(1);
    expect(d.doneTodayCount).toBe(1);
    expect(d.hasAnyActive).toBe(true);
  });

  it('周期外（未来）任务不计入今日，但存在活跃待办时 hasAnyActive 仍为 true', () => {
    const d = buildDailyDigest([mkTask('future', { due: '2026-12-30' })], today);
    expect(d.todayCount).toBe(0);
    expect(d.overdueCount).toBe(0);
    expect(d.hasAnyActive).toBe(true);
  });

  it('只有已完成任务时 hasAnyActive 为 false（不弹摘要打扰）', () => {
    const d = buildDailyDigest(
      [
        mkTask('done', {
          done: true,
          status: 'done',
          doneAt: new Date(2026, 11, 24, 9, 0).getTime(),
        }),
      ],
      today,
    );
    expect(d.hasAnyActive).toBe(false);
    expect(d.doneTodayCount).toBe(1);
  });
});
