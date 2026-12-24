import { CalendarDays, Eraser, Sun, Sunrise, CalendarRange } from 'lucide-react';
import { shiftDate, todayStr } from '@/domain/date';
import { BottomSheet } from '@/components/sheet';

/**
 * 任务「快速改期」底部面板：
 *
 * 职责：
 * - 给任务行提供不经编辑抽屉的极速改期入口（手机上最高频操作：今天做不完推到明天）；
 * - 提供今天 / 明天 / 本周末 / 下周一共 4 个快捷目标日 + 清除排期。
 *
 * 协作对象：`TasksTab` 在任务行尾触发；回调 `onPick(ymd)` 由调用方落到 `assignTaskDueDate`
 *（ymd 为空串表示清除 due）。不直接访问 store，保持纯展示与可测。
 */
export function QuickRescheduleSheet(props: {
  open: boolean;
  /** 被改期的任务标题（显示在面板顶部，避免误改到别的任务） */
  taskTitle: string;
  /** 当前 due（YYYY-MM-DD），空串表示未排期 */
  currentDue: string;
  onClose: () => void;
  onPick: (ymd: string) => void;
}) {
  const { open, taskTitle, currentDue, onClose, onPick } = props;
  const today = todayStr();
  const tomorrow = shiftDate(today, 1);
  // 本周末（本周日）；今天已是周日时取下一个周日，避免「本周末」变成过去
  const weekday = new Date(`${today}T00:00:00`).getDay();
  const weekend = weekday === 0 ? shiftDate(today, 7) : shiftDate(today, 7 - weekday);
  const nextWeek = shiftDate(weekend, 1);

  /** 快捷选项：label + 目标日期 + 图标 */
  const options: Array<{
    key: string;
    label: string;
    sub: string;
    ymd: string;
    icon: React.ReactNode;
  }> = [
    { key: 'today', label: '今天', sub: today.slice(5), ymd: today, icon: <Sun size={17} strokeWidth={1.9} /> },
    { key: 'tomorrow', label: '明天', sub: tomorrow.slice(5), ymd: tomorrow, icon: <Sunrise size={17} strokeWidth={1.9} /> },
    { key: 'weekend', label: '本周末', sub: weekend.slice(5), ymd: weekend, icon: <CalendarDays size={17} strokeWidth={1.9} /> },
    { key: 'nextweek', label: '下周一', sub: nextWeek.slice(5), ymd: nextWeek, icon: <CalendarRange size={17} strokeWidth={1.9} /> },
  ];

  return (
    <BottomSheet open={open} onClose={onClose} compact autoHeight label="快捷改期">
      <div style={{ padding: '14px 16px 6px' }}>
        <div
          style={{
            fontSize: 'calc(10.5px * var(--fs))',
            fontWeight: 600,
            color: 'var(--text-3)',
            letterSpacing: 0.3,
            padding: '0 2px 4px',
          }}
        >
          快速改期
        </div>
        <div
          style={{
            fontSize: 'calc(14px * var(--fs))',
            fontWeight: 600,
            color: 'var(--text-1)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            padding: '0 2px 10px',
          }}
        >
          {taskTitle}
        </div>
      </div>

      <div style={{ padding: '0 12px 6px', display: 'flex', flexDirection: 'column', gap: 2 }}>
        {options.map((opt) => {
          const active = currentDue === opt.ymd;
          return (
            <button
              key={opt.key}
              type="button"
              className="ap-tap"
              onClick={() => onPick(opt.ymd)}
              style={{
                width: '100%',
                border: 0,
                borderRadius: 12,
                background: active ? 'var(--accent-soft)' : 'transparent',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '11px 10px',
                textAlign: 'left',
                cursor: 'pointer',
                color: active ? 'var(--accent)' : 'var(--text-1)',
              }}
            >
              <span
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 9,
                  display: 'grid',
                  placeItems: 'center',
                  flexShrink: 0,
                  background: active ? 'var(--accent)' : 'var(--bg-subtle)',
                  color: active ? 'var(--accent-ink)' : 'var(--text-2)',
                }}
              >
                {opt.icon}
              </span>
              <span style={{ flex: 1, minWidth: 0, fontSize: 'calc(13.5px * var(--fs))', fontWeight: 600 }}>
                {opt.label}
              </span>
              <span
                className="ap-din"
                style={{
                  fontSize: 'calc(12px * var(--fs))',
                  color: active ? 'var(--accent)' : 'var(--text-3)',
                  flexShrink: 0,
                }}
              >
                {opt.sub}
              </span>
            </button>
          );
        })}
        {/* 清除排期：仅在已有 due 时显示，避免把未排期任务「清除」成空操作 */}
        {currentDue && (
          <button
            type="button"
            className="ap-tap"
            onClick={() => onPick('')}
            style={{
              width: '100%',
              border: 0,
              borderRadius: 12,
              background: 'transparent',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '11px 10px',
              textAlign: 'left',
              cursor: 'pointer',
              color: 'var(--status-red)',
            }}
          >
            <span
              style={{
                width: 32,
                height: 32,
                borderRadius: 9,
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0,
                background: 'var(--status-red-soft)',
                color: 'var(--status-red)',
              }}
            >
              <Eraser size={17} strokeWidth={1.9} />
            </span>
            <span style={{ flex: 1, fontSize: 'calc(13.5px * var(--fs))', fontWeight: 600 }}>清除排期日期</span>
          </button>
        )}
      </div>
      <div style={{ height: 8 }} />
    </BottomSheet>
  );
}
