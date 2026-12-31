import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Plus,
} from 'lucide-react';
import type { Task } from '@/domain/types';
import {
  buildMonthGrid,
  buildWeekDates,
  computeCalendarDayMarks,
  formatTimeRange,
  getTaskDateRange,
  parseTimeToMinutes,
} from '@/domain/schedule';
import { stepCriticallyDampedSpring } from '@/domain/bottomWaveNav';
import { getLunarDate } from '@/domain/lunar';
import { getProjectColorMeta } from '@/domain/projectColor';
import { parseLocalDate, shiftDate, weekdayLabel } from '@/domain/date';
import { getTaskDisplayTitle } from '@/domain/taskContent';
import { isTaskDone, useActiveProjects, useActiveTasks, useWorkbench } from '@/store/workbench';
import { QuickRescheduleSheet } from '@/components/QuickRescheduleSheet';
import { SwipeableTaskRow } from '@/components/SwipeableTaskRow';
import { tapHaptic } from '@/lib/haptics';

const WEEKDAYS_ZH = ['日', '一', '二', '三', '四', '五', '六'];

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 日程页（Phase 2）：
 * - 月 / 周切换（周日为一周起点）、农历短标、任务圆点（按当前可见网格求交集，支持跨天长任务）；
 * - 选中日任务列表：时间范围 / 全天 / 跨天区间 / 项目色条 / 完成勾选；
 * - 未排期任务折叠池：可「排入此日」；右下角 + 号 FAB 带入选中日期新建。
 */
export function ScheduleTab(props: {
  onEditTask: (task: Task) => void;
  onNewTaskOnDate: (ymd: string) => void;
}) {
  const { onEditTask, onNewTaskOnDate } = props;
  const tasks = useActiveTasks();
  const projects = useActiveProjects();
  const toggleDone = useWorkbench((s) => s.toggleDone);
  const assignTaskDueDate = useWorkbench((s) => s.assignTaskDueDate);
  const showToast = useWorkbench((s) => s.showToast);

  const today = useMemo(() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }, []);

  const [selectedYmd, setSelectedYmd] = useState(today);
  /** 默认周视图（紧凑单周）：日历更矮，下方至少能露出 2 条任务；点「展开月历」才切到整月 */
  const [compactWeek, setCompactWeek] = useState(true);
  const [showUnscheduled, setShowUnscheduled] = useState(false);
  /** 当日已完成任务显示开关 */
  const [hideCompleted, setHideCompleted] = useState(false);
  /** 左滑快捷改期目标任务 */
  const [rescheduleTask, setRescheduleTask] = useState<Task | null>(null);
  /** 日程列表滚动时右下角 FAB 平滑缩小半透明避让 */
  const [fabDimmed, setFabDimmed] = useState(false);
  const fabScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [sonarSeqMap, setSonarSeqMap] = useState<Record<string, number>>({});
  const sonarTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const handleAgendaScroll = useCallback(() => {
    setFabDimmed(true);
    if (fabScrollTimerRef.current) clearTimeout(fabScrollTimerRef.current);
    fabScrollTimerRef.current = setTimeout(() => {
      fabScrollTimerRef.current = null;
      setFabDimmed(false);
    }, 320);
  }, []);

  useEffect(() => {
    const timers = sonarTimersRef.current;
    return () => {
      for (const timer of Object.values(timers)) clearTimeout(timer);
      if (fabScrollTimerRef.current) clearTimeout(fabScrollTimerRef.current);
    };
  }, []);

  const selectedDate = parseLocalDate(selectedYmd);
  const viewYear = selectedDate.getFullYear();
  const viewMonth = selectedDate.getMonth();

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  /**
   * 月历只保留「与本月有交集」的周：buildMonthGrid 的 42 格（6 周）里，
   * 首周整周属于上月或末周整周属于下月时整行裁剪掉，避免首尾出现整行空白日期。
   */
  const monthWeeks = useMemo(() => {
    const all = buildMonthGrid(viewYear, viewMonth, 0);
    const monthPrefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;
    const inMonth = (week: string[]) => week.some((d) => d.startsWith(monthPrefix));
    let first = 0;
    let last = all.length - 1;
    while (first < last && !inMonth(all[first])) first += 1;
    while (last > first && !inMonth(all[last])) last -= 1;
    return all.slice(first, last + 1);
  }, [viewYear, viewMonth]);
  const weekDates = useMemo(() => buildWeekDates(selectedYmd, 0), [selectedYmd]);

  const visibleDates = useMemo(
    () => (compactWeek ? weekDates : monthWeeks.flat()),
    [compactWeek, weekDates, monthWeeks],
  );
  /**
   * 日历格子状态点（v1.9.7）：有待办且全部完成 → 绿点；有未完成 → 红点；没有任务 → 不画点。
   * 按区间与可见网格求交集，跨天长任务覆盖中间每一天；口径与 Flutter 端 computeDayMarks 一致。
   */
  const dayMarks = useMemo(() => computeCalendarDayMarks(tasks, visibleDates), [tasks, visibleDates]);

  const dayTasks = useMemo(
    () =>
      tasks
        .filter((t) => {
          const range = getTaskDateRange(t);
          return !!range && range.start <= selectedYmd && range.end >= selectedYmd;
        })
        .sort((a, b) => {
          const aDone = isTaskDone(a) ? 1 : 0;
          const bDone = isTaskDone(b) ? 1 : 0;
          if (aDone !== bDone) return aDone - bDone;
          const am = parseTimeToMinutes(a.startTime);
          const bm = parseTimeToMinutes(b.startTime);
          if (am !== null && bm !== null && am !== bm) return am - bm;
          if (am !== null && bm === null) return -1;
          if (am === null && bm !== null) return 1;
          return a.prio - b.prio;
        }),
    [tasks, selectedYmd],
  );

  const completedDayCount = useMemo(
    () => dayTasks.filter((t) => isTaskDone(t)).length,
    [dayTasks],
  );
  const visibleDayTasks = useMemo(
    () => (hideCompleted ? dayTasks.filter((t) => !isTaskDone(t)) : dayTasks),
    [dayTasks, hideCompleted],
  );

  const unscheduledTasks = useMemo(
    () =>
      tasks
        .filter((t) => !isTaskDone(t) && !getTaskDateRange(t))
        .sort((a, b) => a.prio - b.prio || (b.updatedAt || 0) - (a.updatedAt || 0)),
    [tasks],
  );

  const shiftPeriod = (dir: -1 | 1) => {
    if (compactWeek) {
      setSelectedYmd(shiftDate(selectedYmd, dir * 7));
    } else {
      const d = new Date(viewYear, viewMonth + dir, 1);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      setSelectedYmd(`${y}-${m}-01`);
    }
  };

  const handleToggle = (t: Task) => {
    const nextDone = !isTaskDone(t);
    if (nextDone) {
      setSonarSeqMap((prev) => ({ ...prev, [t.id]: (prev[t.id] || 0) + 1 }));
      if (sonarTimersRef.current[t.id]) clearTimeout(sonarTimersRef.current[t.id]);
      sonarTimersRef.current[t.id] = setTimeout(() => {
        setSonarSeqMap((prev) => {
          const next = { ...prev };
          delete next[t.id];
          return next;
        });
        delete sonarTimersRef.current[t.id];
      }, 950);
    }
    toggleDone(t.id);
  };

  const handleAssignDate = (t: Task) => {
    assignTaskDueDate(t.id, selectedYmd);
    showToast(`已排入 ${selectedYmd}`);
  };

  const lunarInfo = getLunarDate(selectedYmd);
  const rows = useMemo(() => (compactWeek ? [weekDates] : monthWeeks), [compactWeek, weekDates, monthWeeks]);
  const flatCells = useMemo(
    () =>
      rows.flat().map((ymd) => {
        const d = parseLocalDate(ymd);
        const lunar = getLunarDate(ymd);
        return {
          ymd,
          dayNum: d.getDate(),
          inMonth: d.getMonth() === viewMonth,
          lunarShort: lunar ? lunar.shortLabel : null,
        };
      }),
    [rows, viewMonth],
  );
  const monthTitle = `${viewYear}年${viewMonth + 1}月`;
  /** 用于判定是否跨周期（切月 / 切周 / 展开收起）：周期变化时滑块直接瞬移到位，绝不乱飞 */
  const periodKey = compactWeek ? `w:${weekDates[0] ?? ''}` : `m:${viewYear}-${viewMonth}`;

  // ==================== 2D 临界阻尼弹簧液态玻璃选中滑块（omega = 11.5） ====================
  const CALENDAR_SPRING_OMEGA = 11.5;
  const gridWrapRef = useRef<HTMLDivElement | null>(null);
  const lensRef = useRef<HTMLDivElement | null>(null);
  const cellMapRef = useRef<Map<string, HTMLButtonElement>>(new Map());
  const selectedYmdRef = useRef(selectedYmd);
  selectedYmdRef.current = selectedYmd;
  const springRef = useRef({
    initialized: false,
    lastPeriodKey: '',
    lastWrapW: 0,
    lastWrapH: 0,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    tx: 0,
    ty: 0,
    w: 0,
    h: 0,
    visible: false,
    rafId: 0,
    lastTime: 0,
  });

  const paintLens = useCallback((x: number, y: number, w: number, h: number, vx: number, vy: number, visible: boolean) => {
    const lens = lensRef.current;
    if (!lens) return;
    if (!visible || w <= 0 || h <= 0) {
      lens.style.opacity = '0';
      return;
    }
    const reduced = prefersReducedMotion();
    const sx = reduced ? 1 : 1 + Math.min(0.06, Math.abs(vx) / 3800);
    const sy = reduced ? 1 : 1 + Math.min(0.06, Math.abs(vy) / 3800);
    lens.style.opacity = '1';
    lens.style.width = `${w.toFixed(2)}px`;
    lens.style.height = `${h.toFixed(2)}px`;
    lens.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`;
  }, []);

  const syncLensTarget = useCallback(
    (forceSnap: boolean) => {
      const st = springRef.current;
      const cell = cellMapRef.current.get(selectedYmdRef.current);
      if (!cell || cell.offsetWidth <= 0 || cell.offsetHeight <= 0) {
        if (st.rafId) {
          cancelAnimationFrame(st.rafId);
          st.rafId = 0;
        }
        st.visible = false;
        paintLens(st.x, st.y, st.w, st.h, 0, 0, false);
        return;
      }

      // 保持圆润正方形比例（展开月历与收起周历尺寸完全一致，不拉长不变扁）
      const side = Math.min(cell.offsetWidth, cell.offsetHeight);
      const nextTx = cell.offsetLeft + (cell.offsetWidth - side) / 2;
      const nextTy = cell.offsetTop + (cell.offsetHeight - side) / 2;
      const nextW = side;
      const nextH = side;
      st.tx = nextTx;
      st.ty = nextTy;
      st.w = nextW;
      st.h = nextH;
      st.visible = true;

      const shouldSnap = forceSnap || !st.initialized || prefersReducedMotion();
      if (shouldSnap) {
        if (st.rafId) {
          cancelAnimationFrame(st.rafId);
          st.rafId = 0;
        }
        st.initialized = true;
        st.x = nextTx;
        st.y = nextTy;
        st.vx = 0;
        st.vy = 0;
        paintLens(st.x, st.y, st.w, st.h, 0, 0, true);
        return;
      }

      const alreadySettled =
        Math.abs(st.tx - st.x) < 0.05 &&
        Math.abs(st.ty - st.y) < 0.05 &&
        Math.abs(st.vx) < 0.1 &&
        Math.abs(st.vy) < 0.1;
      if (alreadySettled) {
        st.x = nextTx;
        st.y = nextTy;
        st.vx = 0;
        st.vy = 0;
        paintLens(st.x, st.y, st.w, st.h, 0, 0, true);
        return;
      }

      if (st.rafId !== 0) return;

      st.lastTime = performance.now();
      const tick = (now: number) => {
        const cur = springRef.current;
        const dt = Math.min(0.05, Math.max(0.001, (now - cur.lastTime) / 1000));
        cur.lastTime = now;

        const nx = stepCriticallyDampedSpring(cur.x, cur.vx, cur.tx, dt, CALENDAR_SPRING_OMEGA);
        const ny = stepCriticallyDampedSpring(cur.y, cur.vy, cur.ty, dt, CALENDAR_SPRING_OMEGA);
        cur.x = nx.x;
        cur.vx = nx.velocity;
        cur.y = ny.x;
        cur.vy = ny.velocity;

        const settled =
          Math.abs(cur.tx - cur.x) < 0.05 &&
          Math.abs(cur.ty - cur.y) < 0.05 &&
          Math.abs(cur.vx) < 0.1 &&
          Math.abs(cur.vy) < 0.1;

        if (settled) {
          cur.x = cur.tx;
          cur.y = cur.ty;
          cur.vx = 0;
          cur.vy = 0;
          paintLens(cur.x, cur.y, cur.w, cur.h, 0, 0, cur.visible);
          cur.rafId = 0;
          return;
        }

        paintLens(cur.x, cur.y, cur.w, cur.h, cur.vx, cur.vy, cur.visible);
        cur.rafId = requestAnimationFrame(tick);
      };

      st.rafId = requestAnimationFrame(tick);
    },
    [paintLens],
  );

  /** 首次挂载、切换日期或切换月/周视图时同步滑块（切周期瞬移防乱飞，同周期 2D 弹簧飞滑） */
  useLayoutEffect(() => {
    const st = springRef.current;
    const periodChanged = st.lastPeriodKey !== periodKey;
    st.lastPeriodKey = periodKey;
    syncLensTarget(periodChanged);
  }, [periodKey, selectedYmd, syncLensTarget]);

  /** 仅在容器真实宽高变化时重测对齐，绝不因点选日期重建 ResizeObserver 掐断弹簧动画 */
  useEffect(() => {
    const wrap = gridWrapRef.current;
    if (!wrap) return;
    springRef.current.lastWrapW = wrap.clientWidth;
    springRef.current.lastWrapH = wrap.clientHeight;
    const onResize = () => {
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      if (Math.abs(w - springRef.current.lastWrapW) < 0.5 && Math.abs(h - springRef.current.lastWrapH) < 0.5) {
        return;
      }
      springRef.current.lastWrapW = w;
      springRef.current.lastWrapH = h;
      syncLensTarget(true);
    };
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(onResize);
      ro.observe(wrap);
    }
    window.addEventListener('resize', onResize);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [syncLensTarget]);

  /** 卸载清理未完成的弹簧动画帧 */
  useEffect(() => {
    return () => {
      if (springRef.current.rafId) {
        cancelAnimationFrame(springRef.current.rafId);
        springRef.current.rafId = 0;
      }
    };
  }, []);

  return (
    <div style={{ position: 'relative', height: '100%', display: 'flex', flexDirection: 'column' }}>
      {/* 日历头部：更紧凑的格高与行距，周视图下方至少能露出 2 条任务 */}
      <div
        className="m-glass-bar"
        style={{
          padding: '8px 16px 8px',
          flexShrink: 0,
          borderBottom: '1px solid var(--hairline-soft)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
            <button
              type="button"
              onClick={() => shiftPeriod(-1)}
              aria-label="上一周期"
              style={{
                padding: 6,
                borderRadius: 8,
                border: 0,
                background: 'transparent',
                color: 'var(--text-2)',
                display: 'flex',
                cursor: 'pointer',
              }}
            >
              <ChevronLeft size={16} strokeWidth={2} />
            </button>
            <span
              className="ap-din"
              style={{ fontSize: 'calc(14.5px * var(--fs))', fontWeight: 600, color: 'var(--text-1)', padding: '0 4px' }}
            >
              {monthTitle}
            </span>
            <button
              type="button"
              onClick={() => shiftPeriod(1)}
              aria-label="下一周期"
              style={{
                padding: 6,
                borderRadius: 8,
                border: 0,
                background: 'transparent',
                color: 'var(--text-2)',
                display: 'flex',
                cursor: 'pointer',
              }}
            >
              <ChevronRight size={16} strokeWidth={2} />
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {selectedYmd !== today && (
              <button
                type="button"
                onClick={() => setSelectedYmd(today)}
                style={{
                  padding: '4px 10px',
                  borderRadius: 8,
                  border: 0,
                  fontSize: 'calc(12px * var(--fs))',
                  fontWeight: 600,
                  background: 'var(--accent-soft)',
                  color: 'var(--accent)',
                  cursor: 'pointer',
                }}
              >
                今天
              </button>
            )}
            <button
              type="button"
              onClick={() => setCompactWeek((v) => !v)}
              style={{
                padding: '4px 8px',
                borderRadius: 8,
                border: 0,
                fontSize: 'calc(12px * var(--fs))',
                background: 'var(--bg-subtle)',
                color: 'var(--text-2)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 2,
                cursor: 'pointer',
              }}
            >
              {compactWeek ? '展开月历' : '收起周历'}
              {compactWeek ? <ChevronDown size={14} strokeWidth={2} /> : <ChevronUp size={14} strokeWidth={2} />}
            </button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', textAlign: 'center', marginBottom: 2 }}>
          {WEEKDAYS_ZH.map((w) => (
            <div
              key={w}
              style={{ fontSize: 'calc(10.5px * var(--fs))', lineHeight: 1.3, fontWeight: 500, color: 'var(--text-3)' }}
            >
              {w}
            </div>
          ))}
        </div>

        <div ref={gridWrapRef} className="m-cal-grid-wrap">
          {/* 2D 临界阻尼弹簧圆润方囊（14px）液态玻璃选中滑块 */}
          <div ref={lensRef} aria-hidden="true" className="m-cal-lens" />

          <div
            className="m-cal-grid"
            style={{
              gap: 3,
              // 月历与周历统一 48px 格高，确保展开/收起均为工整圆润正方形比例
              gridAutoRows: 48,
            }}
          >
            {flatCells.map((cell) => {
              const { ymd, dayNum, inMonth, lunarShort } = cell;
              const isSelected = ymd === selectedYmd;
              const isToday = ymd === today;
              const mark = dayMarks.get(ymd) ?? 'none';

              // 任务状态点：完成全绿 / 有未完成红 / 无任务不显示
              const dotBg =
                mark === 'done'
                  ? 'var(--status-green)'
                  : mark === 'pending'
                    ? 'var(--status-red)'
                    : 'transparent';

              return (
                <button
                  key={ymd}
                  ref={(node) => {
                    if (node) cellMapRef.current.set(ymd, node);
                    else cellMapRef.current.delete(ymd);
                  }}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => {
                    if (ymd !== selectedYmd) {
                      tapHaptic();
                      setSelectedYmd(ymd);
                    }
                  }}
                  className={`m-cal-cell${isToday ? ' is-today' : ''}${isSelected ? ' is-selected' : ''}${!inMonth && !compactWeek ? ' is-other-month' : ''}`}
                  style={{ padding: compactWeek ? '2px 0' : '1px 0' }}
                >
                  <span
                    className="ap-din m-cal-day"
                    style={{
                      fontSize: 'calc(15.5px * var(--fs))',
                      lineHeight: 1.15,
                    }}
                  >
                    {dayNum}
                  </span>
                  {lunarShort && (
                    <span
                      className="m-cal-lunar"
                      style={{
                        fontSize: 'calc(9.5px * var(--fs))',
                        lineHeight: 1.1,
                        marginTop: 1,
                      }}
                    >
                      {lunarShort}
                    </span>
                  )}
                  <span
                    style={{
                      width: 5,
                      height: 5,
                      borderRadius: '50%',
                      marginTop: compactWeek ? 2 : 1,
                      background: dotBg,
                    }}
                  />
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 选中日日程列表 */}
      <div
        className="m-scroll"
        onScroll={handleAgendaScroll}
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '8px 16px calc(var(--m-nav-scroll-pb, calc(116px + env(safe-area-inset-bottom, 0px))) + 32px)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span className="ap-din" style={{ fontSize: 'calc(14.5px * var(--fs))', fontWeight: 600, color: 'var(--text-1)' }}>
                {selectedYmd} · {weekdayLabel(selectedYmd, 'zh')}
              </span>
              <span
                className="ap-din"
                style={{
                  padding: '1px 7px',
                  borderRadius: 999,
                  fontSize: 'calc(11px * var(--fs))',
                  fontWeight: 600,
                  background: 'var(--bg-subtle)',
                  color: 'var(--text-2)',
                }}
              >
                共 {dayTasks.length} 项
              </span>
            </div>
            {lunarInfo && (
              <div style={{ fontSize: 'calc(11.5px * var(--fs))', color: 'var(--text-3)' }}>
                {lunarInfo.fullLabel}
              </div>
            )}
          </div>
          {completedDayCount > 0 && (
            <button
              type="button"
              onClick={() => {
                tapHaptic();
                setHideCompleted((v) => !v);
              }}
              style={{
                flexShrink: 0,
                padding: '4px 10px',
                borderRadius: 999,
                border: 0,
                fontSize: 'calc(11.5px * var(--fs))',
                fontWeight: 600,
                background: hideCompleted ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                color: hideCompleted ? 'var(--accent)' : 'var(--text-2)',
                cursor: 'pointer',
              }}
            >
              {hideCompleted ? '显示已完成' : '隐藏已完成'}
            </button>
          )}
        </div>

        {dayTasks.length === 0 ? (
          <div
            style={{
              padding: '40px 0',
              borderRadius: 14,
              textAlign: 'center',
              fontSize: 'calc(13px * var(--fs))',
              background: 'var(--bg-card)',
              border: '1px dashed var(--hairline)',
              color: 'var(--text-3)',
            }}
          >
            这一天暂无排期任务
          </div>
        ) : visibleDayTasks.length === 0 ? (
          <div
            style={{
              padding: '28px 16px',
              borderRadius: 14,
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 8,
              background: 'var(--bg-card)',
              border: '1px dashed var(--hairline)',
              color: 'var(--text-3)',
              fontSize: 'calc(13px * var(--fs))',
            }}
          >
            <span>当日 {completedDayCount} 项待办均已完成</span>
            <button
              type="button"
              className="ap-btn ap-btn-sm"
              onClick={() => setHideCompleted(false)}
            >
              显示已完成
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {visibleDayTasks.map((t) => {
              const done = isTaskDone(t);
              const sonarSeq = sonarSeqMap[t.id] || 0;
              const proj = t.projectId ? projectMap.get(t.projectId) : undefined;
              const meta = proj ? getProjectColorMeta(proj) : null;
              const timeStr = formatTimeRange(t.startTime, t.endTime);
              const range = getTaskDateRange(t);
              const isSpan = !!range && range.start < range.end;
              const stripeColor = meta ? meta.dot : 'var(--accent)';
              const cardBg = meta ? `color-mix(in srgb, ${meta.dot} 8%, var(--surface))` : 'var(--surface)';

              return (
                <SwipeableTaskRow
                  key={t.id}
                  done={done}
                  onToggleDone={() => handleToggle(t)}
                  onReschedule={() => setRescheduleTask(t)}
                  borderRadius={12}
                >
                  <div
                    onClick={() => onEditTask(t)}
                    style={{
                      position: 'relative',
                      borderRadius: 12,
                      padding: '10px 12px 10px 14px',
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 10,
                      overflow: 'hidden',
                      background: cardBg,
                      border: '0.5px solid var(--line)',
                      cursor: 'pointer',
                    }}
                  >
                  <span
                    aria-hidden="true"
                    style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, background: stripeColor }}
                  />
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggle(t);
                    }}
                    aria-label="切换任务完成状态"
                    style={{
                      width: 40,
                      height: 40,
                      marginLeft: -8,
                      marginTop: -4,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                      border: 0,
                      background: 'transparent',
                      cursor: 'pointer',
                    }}
                  >
                    <span
                      style={{
                        position: 'relative',
                        width: 20,
                        height: 20,
                        borderRadius: '50%',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: done ? 'var(--status-green)' : 'transparent',
                        border: done ? '1.6px solid var(--status-green)' : '1.6px solid var(--text-3)',
                        color: '#ffffff',
                      }}
                    >
                      {sonarSeq > 0 && (
                        <span key={sonarSeq} aria-hidden="true" style={{ pointerEvents: 'none' }}>
                          <span className="ap-sonar-ring" />
                          <span className="ap-sonar-ring ap-sonar-ring-2" />
                          <span className="ap-sonar-ring ap-sonar-ring-3" />
                        </span>
                      )}
                      {done && <Check size={12} strokeWidth={2.8} />}
                    </span>
                  </button>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontSize: 'calc(14px * var(--fs))',
                        fontWeight: 500,
                        color: 'var(--text-1)',
                        textDecoration: done ? 'line-through' : undefined,
                        opacity: done ? 0.55 : 1,
                      }}
                    >
                      {getTaskDisplayTitle(t, 'zh')}
                    </div>
                    <div
                      style={{
                        marginTop: 4,
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 'calc(11px * var(--fs))',
                      }}
                    >
                      {timeStr ? (
                        <span
                          className="ap-din"
                          style={{
                            padding: '2px 6px',
                            borderRadius: 6,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            fontWeight: 500,
                            background: 'var(--accent-soft)',
                            color: 'var(--accent)',
                          }}
                        >
                          <Clock size={12} strokeWidth={2} />
                          {timeStr}
                        </span>
                      ) : (
                        <span
                          style={{
                            padding: '2px 6px',
                            borderRadius: 6,
                            background: 'var(--bg-subtle)',
                            color: 'var(--text-3)',
                          }}
                        >
                          全天
                        </span>
                      )}
                      {isSpan && range && (
                        <span
                          className="ap-din"
                          style={{
                            padding: '2px 6px',
                            borderRadius: 6,
                            background: 'var(--bg-subtle)',
                            color: 'var(--text-2)',
                          }}
                        >
                          {range.start.slice(5)} → {range.end.slice(5)}
                        </span>
                      )}
                      {proj && meta && (
                        <span
                          style={{
                            padding: '2px 6px',
                            borderRadius: 6,
                            fontWeight: 500,
                            background: meta.soft,
                            color: meta.dot,
                          }}
                        >
                          {proj.name}
                        </span>
                      )}
                    </div>
                  </div>
                  </div>
                </SwipeableTaskRow>
              );
            })}
          </div>
        )}

        {/* 未排期任务池 */}
        {unscheduledTasks.length > 0 && (
          <div className="ap-card" style={{ overflow: 'hidden' }}>
            <button
              type="button"
              onClick={() => setShowUnscheduled((v) => !v)}
              style={{
                width: '100%',
                padding: '10px 14px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontSize: 'calc(13px * var(--fs))',
                fontWeight: 600,
                color: 'var(--text-2)',
                border: 0,
                background: 'transparent',
                cursor: 'pointer',
              }}
            >
              <span>未排期待办（{unscheduledTasks.length}）</span>
              {showUnscheduled ? <ChevronUp size={16} strokeWidth={2} /> : <ChevronDown size={16} strokeWidth={2} />}
            </button>
            {showUnscheduled && (
              <div style={{ padding: '0 12px 12px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                {unscheduledTasks.map((t) => (
                  <div
                    key={t.id}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 10,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      background: 'var(--bg-subtle)',
                    }}
                  >
                    <span
                      onClick={() => onEditTask(t)}
                      style={{
                        fontSize: 'calc(13px * var(--fs))',
                        flex: 1,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        color: 'var(--text-1)',
                        cursor: 'pointer',
                      }}
                    >
                      {getTaskDisplayTitle(t, 'zh')}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleAssignDate(t)}
                      style={{
                        padding: '4px 10px',
                        borderRadius: 8,
                        border: 0,
                        fontSize: 'calc(11.5px * var(--fs))',
                        fontWeight: 600,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        flexShrink: 0,
                        background: 'var(--accent-soft)',
                        color: 'var(--accent)',
                        cursor: 'pointer',
                      }}
                    >
                      <CalendarPlus size={13} strokeWidth={2} />
                      排入此日
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 右下角 + 号 FAB：与其他页位置、尺寸、样式一致，带入当前选中日期新建任务 */}
      <button
        type="button"
        onClick={() => onNewTaskOnDate(selectedYmd)}
        aria-label="排入新任务"
        className="m-fab-bottom ap-ease"
        style={{
          position: 'absolute',
          right: 18,
          width: 44,
          height: 44,
          borderRadius: 999,
          border: 0,
          background: 'var(--accent)',
          color: 'var(--accent-ink)',
          display: 'grid',
          placeItems: 'center',
          boxShadow: 'var(--shadow-md)',
          zIndex: 30,
          cursor: 'pointer',
          transform: fabDimmed ? 'scale(0.84)' : 'scale(1)',
          opacity: fabDimmed ? 0.36 : 1,
          transition: 'transform 220ms var(--ease), opacity 220ms var(--ease)',
        }}
      >
        <Plus size={21} strokeWidth={2.2} />
      </button>

      {/* 左滑快捷改期面板 */}
      <QuickRescheduleSheet
        open={!!rescheduleTask}
        taskTitle={rescheduleTask ? getTaskDisplayTitle(rescheduleTask, 'zh') : ''}
        currentDue={rescheduleTask?.due ?? ''}
        onClose={() => setRescheduleTask(null)}
        onPick={(ymd) => {
          const target = rescheduleTask;
          setRescheduleTask(null);
          if (!target) return;
          assignTaskDueDate(target.id, ymd);
          showToast(ymd ? `已改期到 ${ymd.slice(5)}` : '已清除排期日期');
        }}
      />
    </div>
  );
}
