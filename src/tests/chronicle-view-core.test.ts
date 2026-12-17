import assert from "node:assert/strict";
import test from "node:test";
import type { ChronicleRecord } from "../modules/changelog/ports/01/core/chronicle.ts";
import type { Beat } from "../modules/changelog/ports/01/core/chronicle-story.ts";
import {
  beatMonth,
  beatRecords,
  describeRecord,
  monthPulses,
  peakHour,
  recentRecords,
  relativeTime,
  shortPath,
  topFiles,
} from "../modules/changelog/chronicle-view-core.ts";

function at(y: number, m: number, d: number, h = 8): number {
  return new Date(y, m - 1, d, h, 0, 0, 0).getTime();
}

const recs: ChronicleRecord[] = [
  { t: at(2026, 11, 3), k: "file.new", p: "甲/一.md" },
  { t: at(2026, 11, 5, 10), k: "act.edit", p: "甲/一.md", h: 10 },
  { t: at(2026, 12, 1, 9), k: "act.edit", p: "甲/一.md", h: 9 },
  { t: at(2026, 12, 1, 10), k: "act.edit", p: "乙/二.md", h: 10 },
  { t: at(2026, 12, 2, 21), k: "op.bulk", n: 3 },
  { t: at(2026, 12, 2, 21), k: "act.edit", p: "乙/二.md", h: 21 },
];

test("月度脉搏：按月汇总事实数 / 活跃天 / 文件数，升序", () => {
  const pulses = monthPulses(recs);
  assert.equal(pulses.length, 2);
  assert.deepEqual(pulses[0], { key: "2026-11", label: "11月", total: 2, activeDays: 2, files: 1 });
  assert.deepEqual(pulses[1], { key: "2026-12", label: "12月", total: 4, activeDays: 2, files: 2 });
  assert.equal(monthPulses(recs, 1).length, 1);
});

test("活跃文件榜：按出现次数降序并算占比", () => {
  const tops = topFiles(recs);
  assert.equal(tops[0].path, "甲/一.md");
  assert.equal(tops[0].count, 3);
  assert.equal(Math.round(tops[0].share * 100), 60);
  assert.equal(tops[1].path, "乙/二.md");
});

test("节拍关联记录：大日子取当天、爆发周取 7 天、静默月取整月", () => {
  const big: Beat = { kind: "bigday", at: at(2026, 12, 1), label: "12-01", sentence: "", weight: 1, count: 2, dayKey: "2026-12-01" };
  assert.equal(beatRecords(big, recs).length, 2);
  const burst: Beat = { kind: "burst", at: at(2026, 12, 2), label: "12-02", sentence: "", weight: 1, count: 4, dayKey: "2026-12-02" };
  assert.equal(beatRecords(burst, recs).length, 4);
  const silent: Beat = { kind: "silent", at: at(2026, 11, 1), label: "2026-11", sentence: "", weight: 1, count: 2, monthKey: "2026-11" };
  assert.equal(beatRecords(silent, recs).length, 2);
  assert.equal(beatMonth(silent), "2026-11");
  assert.equal(beatMonth(burst), "2026-12");
});

test("写作高峰小时：只统计带 h 的 act.edit", () => {
  const peak = peakHour(recs);
  assert.ok(peak);
  assert.equal(peak?.hour, 10);
  assert.equal(peak?.count, 2);
  assert.equal(peakHour([]), null);
});

test("最近事实：倒序且截断", () => {
  const recent = recentRecords(recs, 2);
  assert.equal(recent.length, 2);
  assert.ok(recent[0].t >= recent[1].t);
  assert.equal(recent[0].t, at(2026, 12, 2, 21));
});

test("文案辅助：相对时间 / 描述 / 短路径", () => {
  const now = at(2026, 12, 17, 12);
  assert.equal(relativeTime(now - 30 * 1000, now), "刚刚");
  assert.equal(relativeTime(now - 5 * 60 * 1000, now), "5 分钟前");
  assert.equal(relativeTime(now - 3 * 3600 * 1000, now), "3 小时前");
  assert.equal(relativeTime(now - 2 * 86400 * 1000, now), "2 天前");
  assert.equal(describeRecord({ t: 0, k: "act.edit", h: 8 }), "编辑 · 08 时");
  assert.equal(describeRecord({ t: 0, k: "op.bulk", n: 4 }), "批量属性 · 4 篇");
  assert.equal(shortPath("甲/乙/丙/笔记.md"), "甲 / … / 笔记");
  assert.equal(shortPath("甲/笔记.md"), "甲 / 笔记");
});