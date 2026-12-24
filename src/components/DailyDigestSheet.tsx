import type { ReactNode } from 'react';
import { ArrowRight, CircleAlert, CalendarClock, Inbox } from 'lucide-react';
import type { DailyDigest } from '@/domain/digest';
import { BottomSheet } from '@/components/sheet';

/**
 * 打开应用时的「今日摘要」浮层：
 * 展示今日待办 / 已逾期 / 未排期 / 今日已完成四项统计，并提供「看待办」「关掉」两个出口。
 *
 * 说明：不依赖任何通知权限，PWA 与原生端通用；打开后不再次打扰，由 App 按
 * 「今天首次打开」判定后弹出。
 *
 * 协作对象：`domain/digest.ts` 的 `buildDailyDigest` 提供数据；`App.tsx` 控制开合。
 */
export function DailyDigestSheet(props: {
  open: boolean;
  digest: DailyDigest;
  onClose: () => void;
  /** 点击「看待办」：关闭摘要并切到待办页 */
  onOpenTasks: () => void;
}) {
  const { open, digest, onClose, onOpenTasks } = props;

  const rows: ReadonlyArray<{
    key: string;
    icon: ReactNode;
    label: string;
    value: number;
    color: string;
    soft: string;
  }> = [
    {
      key: 'today',
      icon: <CalendarClock size={16} strokeWidth={1.9} />,
      label: '今日待办',
      value: digest.todayCount,
      color: 'var(--accent)',
      soft: 'var(--accent-soft)',
    },
    {
      key: 'overdue',
      icon: <CircleAlert size={16} strokeWidth={1.9} />,
      label: '已逾期',
      value: digest.overdueCount,
      color: 'var(--status-red)',
      soft: 'var(--status-red-soft)',
    },
    {
      key: 'unscheduled',
      icon: <Inbox size={16} strokeWidth={1.9} />,
      label: '未排期',
      value: digest.unscheduledCount,
      color: 'var(--text-2)',
      soft: 'var(--bg-subtle)',
    },
  ];

  return (
    <BottomSheet open={open} onClose={onClose} compact autoHeight label="今日摘要">
      <div style={{ padding: '16px 16px 12px', display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ fontSize: 'calc(16px * var(--fs))', fontWeight: 700, color: 'var(--text-1)' }}>
          今日摘要
        </div>
        <div style={{ fontSize: 'calc(12px * var(--fs))', color: 'var(--text-3)' }}>
          {digest.hasAnyActive
            ? `今天有 ${digest.todayCount} 项待办，已完成 ${digest.doneTodayCount} 项`
            : '今天没有待办，好好休息'}
        </div>
      </div>

      <div style={{ padding: '0 12px 4px', display: 'flex', flexDirection: 'column', gap: 2 }}>
        {rows.map((r) => (
          <div
            key={r.key}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '10px 10px',
              borderRadius: 12,
              background: 'var(--bg-subtle)',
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
                background: r.soft,
                color: r.color,
              }}
            >
              {r.icon}
            </span>
            <span style={{ flex: 1, minWidth: 0, fontSize: 'calc(13.5px * var(--fs))', fontWeight: 600, color: 'var(--text-1)' }}>
              {r.label}
            </span>
            <span className="ap-din" style={{ fontSize: 'calc(15px * var(--fs))', fontWeight: 700, color: r.color }}>
              {r.value}
            </span>
          </div>
        ))}

        {/* 今日已完成：只展示计数，不单独占一行，避免浮层信息过载 */}
        <div
          style={{
            padding: '8px 10px 2px',
            fontSize: 'calc(12px * var(--fs))',
            color: 'var(--text-3)',
          }}
        >
          今日已完成 <span className="ap-din" style={{ color: 'var(--status-green)', fontWeight: 700 }}>{digest.doneTodayCount}</span> 项
        </div>
      </div>

      <div style={{ padding: '8px 12px 12px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <button
          type="button"
          className="ap-tap"
          onClick={onClose}
          style={{
            border: 0,
            padding: '11px 0',
            borderRadius: 12,
            background: 'var(--bg-subtle)',
            color: 'var(--text-1)',
            fontSize: 'calc(13.5px * var(--fs))',
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          稍后再说
        </button>
        <button
          type="button"
          className="ap-tap"
          onClick={onOpenTasks}
          style={{
            border: 0,
            padding: '11px 0',
            borderRadius: 12,
            background: 'var(--accent)',
            color: 'var(--accent-ink)',
            fontSize: 'calc(13.5px * var(--fs))',
            fontWeight: 600,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
            cursor: 'pointer',
          }}
        >
          看待办
          <ArrowRight size={14} strokeWidth={2.2} />
        </button>
      </div>
    </BottomSheet>
  );
}
