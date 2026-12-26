/**
 * 时间桶统计口径的**唯一实现**（P2-4，豆包工作 · 2026-12-26）
 * ------------------------------------------------------------------
 * 背景：仪表盘（仓库变动）、统计报告（高亮块）、编年史三处原本各算一套 —
 * 同一个「活跃天数 / 覆盖月数 / 高峰时段 / 涉及文件数」在三处可能给出不同数字，
 * 且三处各自 new Set(...).size、各自写 24 桶 / 12 桶的累加样板。
 *
 * 本文件是这些统计口径的单一来源（纯函数，无 Obsidian / DOM 依赖）：
 *   - 日键 / 月键：**一律本地时区**（YYYY-MM-DD / YYYY-MM）。
 *     禁止用 `toISOString().slice(0, 10)` 切 UTC —— 东八区 00:00–08:00 的改动会被算到前一天。
 *   - 活跃天数 = 本地日键去重数；覆盖月数 = 本地月键去重数；涉及文件数 = 路径去重数（忽略空值）。
 *   - 小时直方图 = 本地小时 0–23；月直方图 = 本地月份 0–11（1 月为 0）；星期直方图 = 周一为 0。
 *   - 峰值桶 = 第一个达到最大值的桶（并列取靠前），全零返回 null。
 *
 * 消费方（三处统一到这里，不得再各写一套）：
 *   - 仓库仪表盘：ports/01/views/changelog-dashboard-view.ts、ports/01/ui/components.ts、ports/01/utils/agg.ts
 *   - 统计报告：knowledge/ports/02/views/StatsView/MemoriaStats.tsx
 *   - 编年史：changelog/chronicle-view.ts、changelog/chronicle-view-core.ts、ports/01/core/chronicle.ts
 * 等值 / 口径机检见 `src/tests/time-stats.test.ts`。
 */

import { dateToStr } from "../util/date-range.ts";

/** 时间戳（epoch ms）→ 本地日键 YYYY-MM-DD；非法输入返回 ""。 */
export function timeToDayKey(ms: number): string {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return "";
  return dateToStr(new Date(ms));
}

/** 时间戳（epoch ms）→ 本地月键 YYYY-MM；非法输入返回 ""。 */
export function timeToMonthKey(ms: number): string {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return "";
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** 去重计数：忽略 null / undefined / 空串（空白的路径不算一篇文件）。 */
export function distinctCount(values: Iterable<string | null | undefined>): number {
  const set = new Set<string>();
  for (const v of values) {
    if (v == null) continue;
    if (v === "") continue;
    set.add(v);
  }
  return set.size;
}

/** 活跃天数：本地日键去重数。 */
export function activeDayCount(times: Iterable<number>): number {
  const days = new Set<string>();
  for (const t of times) {
    const k = timeToDayKey(t);
    if (k) days.add(k);
  }
  return days.size;
}

/** 覆盖月数：本地月键去重数。 */
export function activeMonthCount(times: Iterable<number>): number {
  const months = new Set<string>();
  for (const t of times) {
    const k = timeToMonthKey(t);
    if (k) months.add(k);
  }
  return months.size;
}

/** 小时直方图：本地小时 0–23，共 24 桶。 */
export function hourHistogram(times: Iterable<number>): number[] {
  const out = new Array<number>(24).fill(0);
  for (const t of times) {
    if (typeof t !== "number" || !Number.isFinite(t)) continue;
    const h = new Date(t).getHours();
    if (h >= 0 && h < 24) out[h]++;
  }
  return out;
}

/** 月直方图：本地月份 0–11（1 月 = 0），共 12 桶。 */
export function monthHistogram(times: Iterable<number>): number[] {
  const out = new Array<number>(12).fill(0);
  for (const t of times) {
    if (typeof t !== "number" || !Number.isFinite(t)) continue;
    const m = new Date(t).getMonth();
    if (m >= 0 && m < 12) out[m]++;
  }
  return out;
}

/** 按本地日计数：YYYY-MM-DD → 条数（键升序）。 */
export function dayHistogram(times: Iterable<number>): Record<string, number> {
  const acc: Record<string, number> = {};
  for (const t of times) {
    const k = timeToDayKey(t);
    if (!k) continue;
    acc[k] = (acc[k] ?? 0) + 1;
  }
  const out: Record<string, number> = {};
  for (const k of Object.keys(acc).sort()) out[k] = acc[k];
  return out;
}

/** 星期直方图：只统计落在 [startMs, endMs] 闭区间内的时间，索引 0 = 周一 … 6 = 周日。 */
export function weekdayHistogram(times: Iterable<number>, startMs: number, endMs: number): number[] {
  const out = new Array<number>(7).fill(0);
  for (const t of times) {
    if (typeof t !== "number" || !Number.isFinite(t)) continue;
    if (t < startMs || t > endMs) continue;
    const day = new Date(t).getDay();
    out[day === 0 ? 6 : day - 1]++;
  }
  return out;
}

/** 四段时段（夜 0–5 / 早 6–11 / 中 12–17 / 晚 18–23），由 24 小时直方图折叠而来。 */
export function periodHistogram(hourHist: number[]): [number, number, number, number] {
  const sum = (from: number, to: number): number => {
    let n = 0;
    for (let i = from; i < to; i++) n += hourHist[i] ?? 0;
    return n;
  };
  return [sum(0, 6), sum(6, 12), sum(12, 18), sum(18, 24)];
}

export interface PeakBucket {
  /** 桶下标（小时 0–23 / 星期 0–6 等）。 */
  index: number;
  count: number;
  /** 占全部桶之和的比例 0–1。 */
  share: number;
}

/** 峰值桶：第一个达到最大值的桶；全部为 0 返回 null。 */
export function peakBucket(buckets: number[]): PeakBucket | null {
  let total = 0;
  let best = 0;
  let bestCount = 0;
  for (let i = 0; i < buckets.length; i++) {
    const n = buckets[i] ?? 0;
    total += n;
    if (n > bestCount) {
      bestCount = n;
      best = i;
    }
  }
  if (total <= 0 || bestCount <= 0) return null;
  return { index: best, count: bestCount, share: bestCount / total };
}

export interface TimeSpanSummary {
  /** 记录总条数。 */
  total: number;
  /** 覆盖的本地月数（去重）。 */
  monthCount: number;
  /** 活跃天数（本地日去重）。 */
  activeDays: number;
  /** 最早一条的本地日键；无数据为 null。 */
  firstDay: string | null;
  /** 最晚一条的本地日键；无数据为 null。 */
  lastDay: string | null;
}

/** 时间段概览：总数 / 覆盖月数 / 活跃天数 / 起止日（一次遍历，三处概览卡共用）。 */
export function summarizeTimes(times: Iterable<number>): TimeSpanSummary {
  let total = 0;
  let min = Infinity;
  let max = -Infinity;
  const days = new Set<string>();
  const months = new Set<string>();
  for (const t of times) {
    if (typeof t !== "number" || !Number.isFinite(t)) continue;
    total++;
    if (t < min) min = t;
    if (t > max) max = t;
    const d = timeToDayKey(t);
    if (d) days.add(d);
    const m = timeToMonthKey(t);
    if (m) months.add(m);
  }
  return {
    total,
    monthCount: months.size,
    activeDays: days.size,
    firstDay: total ? timeToDayKey(min) : null,
    lastDay: total ? timeToDayKey(max) : null,
  };
}