import assert from "node:assert/strict";
import test from "node:test";
import type { HighlightBlock } from "../modules/knowledge/ports/02/types.ts";
import type { MemoriaNote } from "../modules/knowledge/ports/02/services/memoriaStore.ts";
import {
  buildFlomoTimeline,
  countTimelineWords,
  filterBySource,
  filterMemoriaTimeline,
  groupTimelineItems,
  interleaveMemoriaByTime,
  parseMemoriaTimestamp,
  sortTimelineItems,
  toHighlightTimelineItem,
  toMemoriaTimelineItem,
} from "../modules/knowledge/ports/02/services/flomoTimeline.ts";

function note(over: Partial<MemoriaNote> = {}): MemoriaNote {
  return {
    id: "2026-12-18_09:30_1",
    date: "2026-12-18",
    time: "09:30",
    content: "灵光一现 #想法",
    kind: "flash",
    tags: ["想法"],
    path: "闪念/2026.md",
    startLine: 1,
    endLine: 1,
    hasImage: false,
    taskTotal: 0,
    taskOpen: 0,
    ...over,
  };
}

function block(over: Partial<HighlightBlock> = {}): HighlightBlock {
  return {
    id: "hl-1",
    content: "一条高亮摘录 #摘录",
    title: "",
    tags: ["摘录"],
    filePath: "书.md",
    lineNumber: 1,
    createdAt: new Date(2026, 11, 18, 10, 0, 0).getTime(),
    updatedAt: new Date(2026, 11, 18, 10, 0, 0).getTime(),
    ...over,
  } as HighlightBlock;
}

test("parseMemoriaTimestamp 按本地时间解析，非法日期回退 0", () => {
  const ts = parseMemoriaTimestamp("2026-12-18", "09:30");
  assert.equal(ts, new Date(2026, 11, 18, 9, 30, 0, 0).getTime());
  assert.equal(parseMemoriaTimestamp("bad", "09:30"), 0);
});

test("buildFlomoTimeline 保留来源且不把闪念伪造成高亮块", () => {
  const items = buildFlomoTimeline([block()], [note()]);
  assert.equal(items.length, 2);
  const mem = items.find((x) => x.source === "memoria");
  assert.ok(mem?.note);
  assert.equal(mem?.block, undefined);
  assert.equal(mem?.key.startsWith("memoria:"), true);
  const hi = items.find((x) => x.source === "highlight");
  assert.ok(hi?.block);
  assert.equal(hi?.note, undefined);
});

test("filterBySource：全部 / 仅闪念 / 仅高亮块", () => {
  const items = buildFlomoTimeline([block()], [note()]);
  assert.equal(filterBySource(items, "all").length, 2);
  assert.deepEqual(filterBySource(items, "memoria").map((x) => x.source), ["memoria"]);
  assert.deepEqual(filterBySource(items, "highlight").map((x) => x.source), ["highlight"]);
});

test("filterMemoriaTimeline 支持标签、搜索、日期、时间与主题排除", () => {
  const now = new Date(2026, 11, 18, 12, 0, 0).getTime();
  const items = [
    toMemoriaTimelineItem(note()),
    toMemoriaTimelineItem(note({ id: "n2", date: "2026-12-17", time: "20:00", content: "旧的一条 #旧", tags: ["旧"] })),
  ];
  assert.equal(filterMemoriaTimeline(items, { selectedTag: "想法" }).length, 1);
  assert.equal(filterMemoriaTimeline(items, { selectedTag: "不存在" }).length, 0);
  assert.equal(filterMemoriaTimeline(items, { searchText: "灵光" }).length, 1);
  assert.equal(filterMemoriaTimeline(items, { searchText: "#旧" }).length, 1);
  assert.equal(filterMemoriaTimeline(items, { selectedDate: "2026-12-17" }).length, 1);
  assert.equal(filterMemoriaTimeline(items, { selectedTimeFilter: "today", now }).length, 1);
  assert.equal(filterMemoriaTimeline(items, { selectedTheme: "文学" }).length, 0);
  assert.equal(filterMemoriaTimeline(items, { selectedTimeFilter: "favorites" }).length, 0);
});

test("sortTimelineItems 与 groupTimelineItems 按时间顺序稳定分组", () => {
  const a = toHighlightTimelineItem(block({ id: "a", createdAt: new Date(2026, 11, 18, 8).getTime(), updatedAt: new Date(2026, 11, 18, 8).getTime() }));
  const b = toMemoriaTimelineItem(note({ date: "2026-12-18", time: "09:30" }));
  const c = toHighlightTimelineItem(block({ id: "c", createdAt: new Date(2025, 11, 10, 8).getTime(), updatedAt: new Date(2025, 11, 10, 8).getTime() }));
  const sorted = sortTimelineItems([a, b, c], "createdAt", "desc");
  assert.deepEqual(sorted.map((x) => x.key), [b.key, a.key, c.key]);
  const grouped = groupTimelineItems(sorted, "createdAt", new Date(2026, 11, 18, 12).getTime());
  assert.ok(grouped["今天"].some((x) => x.key === b.key));
  assert.ok(grouped["更早"].some((x) => x.key === c.key));
});

test("interleaveMemoriaByTime 保留高亮块相对顺序并按时间插入闪念", () => {
  const hi1 = toHighlightTimelineItem(block({ id: "h1", createdAt: new Date(2026, 11, 18, 12).getTime(), updatedAt: new Date(2026, 11, 18, 12).getTime() }));
  const hi2 = toHighlightTimelineItem(block({ id: "h2", createdAt: new Date(2026, 11, 18, 8).getTime(), updatedAt: new Date(2026, 11, 18, 8).getTime() }));
  const mem = toMemoriaTimelineItem(note({ time: "10:00" }));
  const merged = interleaveMemoriaByTime([hi1, hi2], [mem]);
  assert.deepEqual(merged.map((x) => x.key), [hi1.key, mem.key, hi2.key]);
});

test("countTimelineWords 中文逐字 + 拉丁词块，忽略 markdown 标记", () => {
  assert.equal(countTimelineWords("你好 world test"), 2 + 2);
  assert.equal(countTimelineWords(""), 0);
});