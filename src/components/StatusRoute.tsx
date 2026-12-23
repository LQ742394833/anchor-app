import { TASK_STATUS_ORDER, type TaskStatus } from '@/domain/types';

/** 状态中文名（与 PC 看板/抽屉一致） */
export const STATUS_LABEL: Record<TaskStatus, string> = {
  todo: '待办',
  doing: '进行中',
  confirm: '待确认',
  done: '已完成',
};

/** 状态流转的下一步（与 PC 一致） */
export const NEXT_STATUS: Record<TaskStatus, TaskStatus> = {
  todo: 'doing',
  doing: 'confirm',
  confirm: 'done',
  done: 'todo',
};

const NODE_POS = [0, 33.333, 66.666, 100];

/**
 * 航线状态条（复刻 PC `StatusRoute`）。
 * 底轨 + 进度线 + 弹簧锚标 + 4 个可点击节点，用于任务抽屉切换 `todo → doing → confirm → done`。
 */
export function StatusRoute(props: { status: TaskStatus; onChange: (next: TaskStatus) => void }) {
  const curIdx = Math.max(0, TASK_STATUS_ORDER.indexOf(props.status));
  const pos = NODE_POS[curIdx];

  return (
    <div
      style={{
        padding: '8px 12px 4px',
        borderRadius: 12,
        background: 'var(--bg-subtle)',
        border: '0.5px solid var(--hairline-soft)',
      }}
    >
      <div style={{ position: 'relative', height: 62, userSelect: 'none' }}>
        {/* 底轨与进度线 */}
        <div
          style={{
            position: 'absolute',
            left: 14,
            right: 14,
            top: 30,
            height: 2,
            borderRadius: 999,
            background: 'var(--line)',
          }}
        >
          <i
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              bottom: 0,
              display: 'block',
              borderRadius: 999,
              width: `${pos}%`,
              background: 'var(--accent)',
              transition: 'width 320ms var(--spring)',
            }}
          />
        </div>

        {/* 锚标：按节点位置弹簧滑动 */}
        <div
          style={{
            position: 'absolute',
            left: 14,
            right: 14,
            top: 0,
            height: 18,
            pointerEvents: 'none',
          }}
        >
          <svg
            viewBox="0 0 24 24"
            width={18}
            height={18}
            style={{
              position: 'absolute',
              top: 0,
              marginLeft: -9,
              left: `${pos}%`,
              color: 'var(--accent)',
              transition: 'left 320ms var(--spring)',
            }}
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="5.5" r="2.2" />
            <path d="M12 7.7v11.8M8.5 11h7" />
            <path d="M5.5 14.5C5.5 18 8.4 20 12 20s6.5-2 6.5-5.5" />
          </svg>
        </div>

        {/* 4 个节点区域：点击区域需要与锚标同一坐标系（与外层 line 左右各缩进 14px 一致） */}
        <div style={{ position: 'absolute', left: 14, right: 14, top: 0, bottom: 0 }}>
          {TASK_STATUS_ORDER.map((st, idx) => {
            const isPast = idx < curIdx;
            const isCur = idx === curIdx;
            const left = NODE_POS[idx];
            return (
              <button
                key={st}
                type="button"
                onClick={() => props.onChange(st)}
                aria-label={`切换到 ${STATUS_LABEL[st]}`}
                style={{
                  position: 'absolute',
                  top: 14,
                  width: 64,
                  height: 48,
                  marginLeft: -32,
                  left: `${left}%`,
                  border: 0,
                  background: 'transparent',
                  padding: 0,
                  cursor: 'pointer',
                }}
              >
                <span
                  style={{
                    display: 'block',
                    position: 'absolute',
                    left: '50%',
                    top: 10,
                    marginLeft: -7,
                    width: 14,
                    height: 14,
                    borderRadius: '50%',
                    background: isPast ? 'var(--accent)' : 'var(--surface)',
                    border: `2px solid ${isPast || isCur ? 'var(--accent)' : 'var(--line)'}`,
                    boxShadow: isCur
                      ? '0 0 0 4px color-mix(in srgb, var(--accent) 22%, transparent)'
                      : 'none',
                    transition: 'all 200ms var(--ease)',
                  }}
                />
                <span
                  style={{
                    display: 'block',
                    position: 'absolute',
                    left: '50%',
                    top: 29,
                    transform: 'translateX(-50%)',
                    whiteSpace: 'nowrap',
                    fontSize: 'calc(12px * var(--fs))',
                    color: isCur ? 'var(--text-1)' : 'var(--text-3)',
                    fontWeight: isCur ? 600 : 400,
                  }}
                >
                  {STATUS_LABEL[st]}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
