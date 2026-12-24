import { useMemo } from 'react';
import { parseLocalDate, weekdayLabel } from '@/domain/date';

const MONTH_ZH = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];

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
 * 待办页顶部「今日锚点」展开态罗盘表盘（对齐 PC TodayGauge）：
 * 54px 24 刻度罗盘 + DIN 大日期 + 周X · 月 + 今日进度条。
 * 刻度按今日完成进度点亮强调色；罗盘中心已显示 done/total，
 * 右侧不再重复写同一组数字（避免与待办列表「今日」计数口径不一致造成困惑），
 * 改为一条极细进度条：罗盘=进度可视化，列表分段=待办计数，职责分开。
 */
export function TodayGaugeExpanded(props: { today: string; done: number; total: number }) {
  const { today, done, total } = props;
  const litCount = useMemo(() => {
    if (total <= 0) return 0;
    return Math.min(24, Math.max(0, Math.round((done / total) * 24)));
  }, [done, total]);
  const progressPct = useMemo(() => {
    if (total <= 0) return 0;
    return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
  }, [done, total]);

  const dateObj = useMemo(() => parseLocalDate(today), [today]);
  const dayNum = dateObj.getDate();
  const monthText = MONTH_ZH[dateObj.getMonth()];
  const weekText = weekdayLabel(today, 'zh');

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
      <svg
        viewBox="0 0 60 60"
        width={46}
        height={46}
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
      <div style={{ minWidth: 0, whiteSpace: 'nowrap' }}>
        <div
          className="ap-din"
          style={{
            fontSize: 'calc(32px * var(--fs))',
            lineHeight: 0.92,
            fontWeight: 700,
            color: 'var(--text-1)',
          }}
        >
          {dayNum}
        </div>
        <div
          style={{
            fontSize: 'calc(11px * var(--fs))',
            marginTop: 3,
            lineHeight: 1.35,
            color: 'var(--text-2)',
          }}
        >
          <div>
            {weekText} · {monthText}
          </div>
          <div
            style={{ display: 'flex', alignItems: 'center', gap: 6 }}
            aria-label={`今日进度 ${progressPct}%`}
          >
            <span>今日</span>
            <span
              style={{
                display: 'inline-block',
                width: 56,
                height: 4,
                borderRadius: 999,
                background: 'var(--line)',
                overflow: 'hidden',
              }}
            >
              <span
                style={{
                  display: 'block',
                  height: '100%',
                  width: `${progressPct}%`,
                  background: 'var(--accent)',
                  borderRadius: 999,
                  transition: 'width 360ms var(--ease)',
                }}
              />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 兼容保留：38px 紧凑罗盘表盘（仅显示完成/总数，供窄位复用） */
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
