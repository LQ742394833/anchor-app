import { todayStr } from '@/domain/date';

/** 计算到本地次日 00:00:00.200 的毫秒数（跨午夜自动刷新「今天」） */
export function msUntilNextMidnight(now: Date = new Date()): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 200);
  return Math.max(1000, next.getTime() - now.getTime());
}

/** 当前日期串（YYYY-MM-DD，本地时区） */
export function currentToday(): string {
  return todayStr();
}
