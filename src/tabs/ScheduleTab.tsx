import { CalendarDays, ChevronRight, Clock3, ListTodo } from 'lucide-react';
import { useActiveTasks } from '@/store/workbench';
import { todayStr } from '@/domain/date';
import { isTaskDone } from '@/store/workbench';

/**
 * 日程页（Phase 1 占位）：
 * 按 PRD 规划，月历（公历 + 农历 + 任务标记点）与跨天任务排期属于 Phase 2。
 * Phase 1 先展示当前已排期任务的统计与功能预告，避免底栏出现空 Tab。
 */
export function ScheduleTab(props: { onGoTasks: () => void }) {
  const { onGoTasks } = props;
  const tasks = useActiveTasks();
  const today = todayStr();
  const scheduled = tasks.filter((t) => !isTaskDone(t) && (t.due || t.startDate));
  const todayCount = scheduled.filter((t) => t.due === today || t.startDate === today).length;
  const overdueCount = scheduled.filter((t) => t.due && t.due < today).length;

  const items = [
    {
      icon: <CalendarDays size={18} strokeWidth={1.8} />,
      title: '月历视图',
      desc: '公历 + 农历并排、任务标记点、点击日期查看当日与跨天任务',
    },
    {
      icon: <Clock3 size={18} strokeWidth={1.8} />,
      title: '时间段排期',
      desc: '按开始/结束时间在周视图内定位任务，支持多日任务横向跨格',
    },
    {
      icon: <ListTodo size={18} strokeWidth={1.8} />,
      title: '快捷排期',
      desc: '在任意日期上直接新建待办，自动带入该日期作为截止日',
    },
  ];

  return (
    <div className="m-scroll" style={{ height: '100%', overflowY: 'auto', padding: '14px 16px 112px' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {/* 排期概览 */}
        <div
          className="ap-card"
          style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 'calc(13px * var(--fs))', fontWeight: 600, color: 'var(--text-1)' }}>当前排期概览</span>
            <button
              type="button"
              onClick={onGoTasks}
              style={{
                border: 0,
                background: 'transparent',
                padding: 0,
                fontSize: 'calc(12px * var(--fs))',
                fontWeight: 500,
                color: 'var(--accent)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 2,
                cursor: 'pointer',
              }}
            >
              去待办查看
              <ChevronRight size={14} strokeWidth={2} />
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            {[
              { label: '已排期未完成', value: scheduled.length, color: 'var(--text-1)' },
              { label: '今天到期', value: todayCount, color: 'var(--accent)' },
              { label: '已逾期', value: overdueCount, color: overdueCount > 0 ? 'var(--status-red)' : 'var(--text-3)' },
            ].map((s) => (
              <div
                key={s.label}
                style={{
                  padding: '10px 10px',
                  borderRadius: 10,
                  background: 'var(--bg-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <span className="ap-din" style={{ fontSize: 'calc(22px * var(--fs))', fontWeight: 700, lineHeight: 1, color: s.color }}>
                  {s.value}
                </span>
                <span style={{ fontSize: 'calc(11px * var(--fs))', color: 'var(--text-3)' }}>{s.label}</span>
              </div>
            ))}
          </div>
        </div>

        {/* 功能预告 */}
        <div
          className="ap-card"
          style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 'calc(13px * var(--fs))', fontWeight: 600, color: 'var(--text-1)' }}>日程视图</span>
            <span
              style={{
                fontSize: 'calc(10.5px * var(--fs))',
                fontWeight: 600,
                padding: '1px 7px',
                borderRadius: 999,
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
              }}
            >
              Phase 2
            </span>
          </div>
          {items.map((it) => (
            <div key={it.title} style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
              <span
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 10,
                  display: 'grid',
                  placeItems: 'center',
                  flexShrink: 0,
                  background: 'var(--accent-soft)',
                  color: 'var(--accent)',
                }}
              >
                {it.icon}
              </span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 'calc(13.5px * var(--fs))', fontWeight: 600, color: 'var(--text-1)' }}>{it.title}</div>
                <div style={{ fontSize: 'calc(12px * var(--fs))', lineHeight: 1.6, color: 'var(--text-3)' }}>{it.desc}</div>
              </div>
            </div>
          ))}
          <div style={{ fontSize: 'calc(11.5px * var(--fs))', lineHeight: 1.6, color: 'var(--text-3)' }}>
            当前版本已支持在待办编辑抽屉中设置截止日期、起始日期与时间段；完整的月历与农历视图将在下一阶段接入。
          </div>
        </div>
      </div>
    </div>
  );
}
