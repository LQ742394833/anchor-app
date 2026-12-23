import { useMemo } from 'react';

/** 24 刻度罗盘环预计算坐标（与 PC TodayGauge.tsx 同几何） */
const COMPASS_TICKS = Array.from({ length: 24 }, (_, idx) => {
  const angle = (idx / 24) * Math.PI * 2 - Math.PI / 2;
  const isMajor = idx % 6 === 0;
  const r1 = 22;
  const r2 = isMajor ? 27 : 25.5;
  return {
    idx,
    isMajor,
    x1: Number((30 + r1 * Math.cos(angle)).toFixed(2)),
    y1: Number((30 + r1 * Math.sin(angle)).toFixed(2)),
    x2: Number((30 + r2 * Math.cos(angle)).toFixed(2)),
    y2: Number((30 + r2 * Math.sin(angle)).toFixed(2)),
  };
});

/**
 * 待办页头部「今日锚点」紧凑罗盘表盘（38px）。
 * 刻度按今日完成进度点亮强调色，中心显示 `完成/总数`。
 */
export function TodayGaugeCompact(props: { done: number; total: number }) {
  const { done, total } = props;
  const litCount = useMemo(() => {
    if (total <= 0) return 0;
    return Math.min(24, Math.max(0, Math.round((done / total) * 24)));
  }, [done, total]);

  return (
    <svg
      viewBox="0 0 60 60"
      width={38}
      height={38}
      style={{ flexShrink: 0 }}
      aria-label={`今日完成 ${done}/${total}`}
    >
      {COMPASS_TICKS.map((tick) => (
        <line
          key={tick.idx}
          x1={tick.x1}
          y1={tick.y1}
          x2={tick.x2}
          y2={tick.y2}
          stroke={tick.idx < litCount ? 'var(--accent)' : 'var(--line)'}
          strokeWidth={tick.isMajor ? 2 : 1.4}
          strokeLinecap="round"
          style={{ transition: 'stroke 360ms var(--ease)' }}
        />
      ))}
      <text
        x="30"
        y="33.5"
        textAnchor="middle"
        className="ap-din"
        fontSize="11"
        fontWeight="700"
        fill="var(--text-1)"
      >
        {done}
        <tspan fill="var(--text-3)" fontSize="8">
          /{total}
        </tspan>
      </text>
    </svg>
  );
}
