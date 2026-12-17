// 使用概况纯函数核心单测（2026-12-17 深度融合：变动日历「使用概况」数据内核）
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildUsageOverview,
  formatUsageDuration,
  recentDateKeys,
  readUsageOverview,
  usageDateKey,
  type UsageViewMeta,
  type UsageReadAdapter,
} from "../core/usage/usage-overview.ts";

const VIEWS: UsageViewMeta[] = [
  { id: "vault-changelog-calendar", label: "变动日历", moduleId: "changelog", moduleLabel: "仓库变动" },
  { id: "vault-changelog-channel", label: "频道", moduleId: "changelog", moduleLabel: "仓库变动" },
  { id: "outline-board-view", label: "大纲看板", moduleId: "outline", moduleLabel: "大纲与质量" },
  { id: "writing-desk-view", label: "写作台", moduleId: "knowledge", moduleLabel: "知识花园" },
  { id: "memoria-view", label: "闪念灵感", moduleId: "knowledge", moduleLabel: "知识花园" },
];

test("近期日期键：含今天、升序、跨月正确", () => {
  const keys = recentDateKeys("2026-03-02", 3);
  assert.deepEqual(keys, ["2026-02-28", "2026-03-01", "2026-03-02"]);
  assert.equal(usageDateKey(new Date(2026, 11, 17)), "2026-12-17");
});

test("分档：hot 按占比/并列第一，cold 为不足 60 秒的浅尝，未出现的视图进 unused", () => {
  const o = buildUsageOverview({
    today: "2026-12-17",
    allViews: VIEWS,
    days: [
      {
        date: "2026-12-17",
        table: { "vault-changelog-calendar": 600, "vault-changelog-channel": 300, "outline-board-view": 20, "writing-desk-view": 1000 },
      },
      { date: "2026-12-15", table: { "writing-desk-view": 500, "outline-board-view": 10 } },
    ],
  });

  assert.equal(o.totalSec, 600 + 300 + 20 + 1000 + 500 + 10);
  assert.equal(o.todaySec, 600 + 300 + 20 + 1000);
  assert.equal(o.weekSec, o.totalSec);
  assert.equal(o.activeDays, 2);

  // 降序
  assert.deepEqual(o.rows.map((r) => r.id), [
    "writing-desk-view",
    "vault-changelog-calendar",
    "vault-changelog-channel",
    "outline-board-view",
  ]);
  const byId = new Map(o.rows.map((r) => [r.id, r]));
  assert.equal(byId.get("writing-desk-view")?.temperature, "hot");
  assert.equal(byId.get("vault-changelog-calendar")?.temperature, "hot"); // 600/2430 ≈ 24.7%
  assert.equal(byId.get("vault-changelog-channel")?.temperature, "warm"); // 300/2430 ≈ 12.3% < 15%
  assert.equal(byId.get("outline-board-view")?.temperature, "cold"); // 30 秒 < 60
  assert.equal(byId.get("outline-board-view")?.todaySeconds, 20);
  assert.deepEqual(o.unused.map((v) => v.id), ["memoria-view"]);
  assert.equal(byId.get("vault-changelog-calendar")?.label, "变动日历");
  assert.equal(byId.get("writing-desk-view")?.moduleLabel, "知识花园");
});

test("近 14 天趋势：缺的日期补 0，窗口外日期不计入", () => {
  const o = buildUsageOverview({
    today: "2026-12-17",
    allViews: VIEWS,
    days: [
      { date: "2026-12-17", table: { "vault-changelog-calendar": 120 } },
      { date: "2026-12-04", table: { "vault-changelog-calendar": 999 } }, // 14 天趋势的起点
      { date: "2026-12-03", table: { "vault-changelog-calendar": 888 } }, // 在第 14 天窗口外，但仍在 180 天累计内
      { date: "2025-01-01", table: { "vault-changelog-calendar": 777 } }, // 超出 180 天窗口
    ],
  });
  assert.equal(o.totalSec, 120 + 999 + 888);
  assert.equal(o.daily.length, 14);
  assert.equal(o.daily[0].date, "2026-12-04");
  assert.equal(o.daily[0].sec, 999);
  assert.equal(o.daily[13].date, "2026-12-17");
  assert.equal(o.daily[13].sec, 120);
  assert.equal(o.daily[1].sec, 0);
});

test("互动记录：按次数降序、中文标签、未知类型保留原 key", () => {
  const o = buildUsageOverview({
    today: "2026-12-17",
    allViews: VIEWS,
    days: [],
    eventCounts: { collect: 5, review: 9, weird: 2, zero: 0 },
  });
  assert.equal(o.eventTotal, 16);
  assert.deepEqual(o.eventKinds.map((e) => e.kind), ["review", "collect", "weird"]);
  assert.equal(o.eventKinds[0].label, "复习");
  assert.equal(o.eventKinds[2].label, "weird");
  // 空数据：全走 unused，不抛错
  assert.equal(o.unused.length, VIEWS.length);
  assert.equal(o.rows.length, 0);
});

test("格式化时长：秒 / 分钟 / 小时分钟", () => {
  assert.equal(formatUsageDuration(0), "0 分");
  assert.equal(formatUsageDuration(45), "45 秒");
  assert.equal(formatUsageDuration(60), "1 分钟");
  assert.equal(formatUsageDuration(3600), "1 小时");
  assert.equal(formatUsageDuration(3900), "1 小时 5 分");
  assert.equal(formatUsageDuration(NaN), "0 分");
});

test("读盘：遍历 view-dwell 与 memory-logs，坏文件/超期文件静默跳过", async () => {
  const root = ".obsidian/plugins/obsidian-workbench";
  const files: Record<string, string> = {
    [`${root}/data/view-dwell/2026-12-17.json`]: JSON.stringify({ "vault-changelog-calendar": 90, "outline-board-view": 5 }),
    [`${root}/data/view-dwell/2026-12-16.json`]: "{ 这不是 JSON",
    [`${root}/data/view-dwell/2020-01-01.json`]: JSON.stringify({ "vault-changelog-calendar": 9999 }),
    [`${root}/data/memory-logs/2026-12-17.json`]: JSON.stringify([
      { ts: 1, kind: "collect", brief: "采集" },
      { ts: 2, kind: "review", brief: "复习" },
      { ts: 3, kind: "review", brief: "复习" },
    ]),
  };
  const listed: Record<string, string[]> = {
    [`${root}/data/view-dwell`]: [
      `${root}/data/view-dwell/2026-12-17.json`,
      `${root}/data/view-dwell/2026-12-16.json`,
      `${root}/data/view-dwell/2020-01-01.json`,
      `${root}/data/view-dwell/notes.txt`,
    ],
    [`${root}/data/memory-logs`]: [`${root}/data/memory-logs/2026-12-17.json`],
  };
  const adapter: UsageReadAdapter = {
    exists: async (p) => p in listed,
    list: async (p) => ({ files: listed[p] ?? [] }),
    read: async (p) => files[p],
  };

  const o = await readUsageOverview(adapter, root, { today: "2026-12-17", allViews: VIEWS });
  assert.equal(o.totalSec, 95);
  assert.equal(o.eventTotal, 3);
  assert.equal(o.eventKinds[0].label, "复习");
  assert.equal(o.eventKinds[0].count, 2);
});

test("读盘：目录不存在返回全空概况，不抛错", async () => {
  const adapter: UsageReadAdapter = {
    exists: async () => false,
    list: async () => ({ files: [] }),
    read: async () => "",
  };
  const o = await readUsageOverview(adapter, ".obsidian/plugins/obsidian-workbench", { today: "2026-12-17" });
  assert.equal(o.totalSec, 0);
  assert.equal(o.eventTotal, 0);
  assert.ok(o.unused.length > 0);
});