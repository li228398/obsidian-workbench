/**
 * 统计口径唯一实现（src/core/stats/time-stats.ts）的等值 / 口径机检 —— 豆包工作 · 2026-12-26（P2-4）。
 *
 * 锁住三件事：
 *  1. 日键 / 月键一律本地时区（不能用 toISOString 的 UTC 切片）；
 *  2. 活跃天数 / 覆盖月数 / 涉及文件数 / 高峰桶的口径在三处消费方之间一致；
 *  3. 空数据不返回峰值（peakBucket → null），空直方图全零。
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  activeDayCount,
  activeMonthCount,
  dayHistogram,
  distinctCount,
  hourHistogram,
  monthHistogram,
  peakBucket,
  periodHistogram,
  summarizeTimes,
  timeToDayKey,
  timeToMonthKey,
  weekdayHistogram,
} from "../core/stats/time-stats.ts";

const at = (y: number, m: number, d: number, h = 0, min = 0): number =>
  new Date(y, m - 1, d, h, min, 0, 0).getTime();

test("本地日键 / 月键：跨午夜不漂移到前一天", () => {
  const early = at(2026, 3, 1, 0, 30);
  assert.equal(timeToDayKey(early), "2026-03-01");
  assert.equal(timeToMonthKey(early), "2026-03");
  assert.equal(timeToDayKey(at(2026, 12, 31, 23, 59)), "2026-12-31");
  assert.equal(timeToMonthKey(at(2026, 12, 31, 23, 59)), "2026-12");
  assert.equal(timeToDayKey(Number.NaN), "");
  assert.equal(timeToMonthKey(Number.POSITIVE_INFINITY), "");
});

test("activeDayCount / activeMonthCount：去重数与日键口径一致", () => {
  const times = [
    at(2026, 11, 3, 8),
    at(2026, 11, 3, 23),
    at(2026, 11, 4, 1),
    at(2026, 12, 1, 9),
    at(2026, 12, 1, 10),
  ];
  assert.equal(activeDayCount(times), 3);
  assert.equal(activeMonthCount(times), 2);
  assert.equal(activeDayCount([]), 0);
  assert.equal(activeMonthCount([]), 0);
});

test("distinctCount：忽略 null / undefined / 空串，三处涉及文件数同口径", () => {
  assert.equal(distinctCount(["a.md", "b.md", "a.md"]), 2);
  assert.equal(distinctCount(["a.md", null, undefined, ""]), 1);
  assert.equal(distinctCount([]), 0);
});

test("hourHistogram / periodHistogram：24 桶合计等于条数，四时段折叠守恒", () => {
  const times = [at(2026, 12, 1, 0), at(2026, 12, 1, 5), at(2026, 12, 1, 6), at(2026, 12, 1, 13), at(2026, 12, 1, 23)];
  const hours = hourHistogram(times);
  assert.equal(hours.length, 24);
  assert.equal(hours.reduce((a, b) => a + b, 0), 5);
  assert.equal(hours[0], 1);
  assert.equal(hours[23], 1);
  assert.deepEqual(periodHistogram(hours), [2, 1, 1, 1]);
  assert.deepEqual(hourHistogram([]), new Array(24).fill(0));
});

test("monthHistogram：12 桶，索引 0 = 1 月", () => {
  const months = monthHistogram([at(2026, 1, 2, 9), at(2026, 1, 20, 9), at(2026, 12, 1, 9)]);
  assert.equal(months.length, 12);
  assert.equal(months[0], 2);
  assert.equal(months[11], 1);
  assert.equal(months.reduce((a, b) => a + b, 0), 3);
});

test("dayHistogram：按本地日键计数并保持键升序", () => {
  const hist = dayHistogram([at(2026, 12, 2, 9), at(2026, 12, 1, 9), at(2026, 12, 1, 22)]);
  assert.deepEqual(hist, { "2026-12-01": 2, "2026-12-02": 1 });
  assert.deepEqual(Object.keys(hist), ["2026-12-01", "2026-12-02"]);
});

test("weekdayHistogram：只计窗口内时间，周一为 0、周日为 6", () => {
  // 2026-12-14 是周一，2026-12-20 是周日
  const start = at(2026, 12, 14, 0);
  const end = at(2026, 12, 20, 23, 59);
  const inside = [at(2026, 12, 14, 8), at(2026, 12, 16, 8), at(2026, 12, 20, 8)];
  const outside = [at(2026, 12, 13, 23), at(2026, 12, 21, 0)];
  const w = weekdayHistogram([...inside, ...outside], start, end);
  assert.deepEqual(w, [1, 0, 1, 0, 0, 0, 1]);
});

test("peakBucket：取第一个最大桶；全零 / 空数组返回 null", () => {
  const h = new Array(24).fill(0);
  h[10] = 3;
  h[15] = 3;
  assert.deepEqual(peakBucket(h), { index: 10, count: 3, share: 0.5 });
  assert.equal(peakBucket(new Array(24).fill(0)), null);
  assert.equal(peakBucket([]), null);
});

test("summarizeTimes：总数 / 覆盖月数 / 活跃天数 / 起止日一次给齐", () => {
  const times = [at(2026, 11, 3, 8), at(2026, 11, 5, 23), at(2026, 12, 1, 0, 30), Number.NaN];
  assert.deepEqual(summarizeTimes(times), {
    total: 3,
    monthCount: 2,
    activeDays: 3,
    firstDay: "2026-11-03",
    lastDay: "2026-12-01",
  });
  assert.deepEqual(summarizeTimes([]), {
    total: 0,
    monthCount: 0,
    activeDays: 0,
    firstDay: null,
    lastDay: null,
  });
});