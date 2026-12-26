/**
 * 阅读模式只读差异纯逻辑（reading-diff-model.ts）单测 · 豆包工作 2026-12-26（P2-3）。
 * 锁住：行号换算（新稿 1-based）、纯删除锚点、块分类（修改优先）、未改动折叠分组、文案。
 */
import assert from "node:assert/strict";
import test from "node:test";
import type { DiffHunk } from "../modules/changelog/ports/01/backends/diff.ts";
import {
  buildReadingDiff,
  classifyReadingBlock,
  deletionMarkerText,
  foldGroups,
  foldLabelText,
  hasReadingDiff,
  readingDiffSummaryText,
} from "../modules/changelog/reading-diff-model.ts";

const eq = (line: string): DiffHunk => ({ type: "equal", old: line, new: line });
const chg = (oldText: string, newText: string): DiffHunk => ({ type: "change", old: oldText, new: newText });

test("buildReadingDiff：修改 / 新增 / 纯删除分别落到正确的新稿行号", () => {
  const hunks: DiffHunk[] = [
    eq("标题"), // 新稿第 1 行
    chg("旧段落A", "新段落A"), // 第 2 行：修改
    eq("未改"), // 第 3 行
    chg("", "新增一\n新增二"), // 第 4–5 行：纯新增
    eq("尾"), // 第 6 行
    chg("删一\n删二", ""), // 锚在第 7 行之前：纯删除
  ];
  const plan = buildReadingDiff(hunks);
  assert.deepEqual(plan.ranges, [
    { start: 2, end: 2, kind: "mod" },
    { start: 4, end: 5, kind: "add" },
  ]);
  assert.deepEqual(plan.deletions, [{ atLine: 7, lines: ["删一", "删二"], kind: "del" }]);
  assert.equal(plan.added, 3);
  assert.equal(plan.removed, 3);
  assert.equal(plan.modified, 1);
  assert.equal(plan.addedBlocks, 1);
  assert.equal(plan.deletedBlocks, 1);
  assert.equal(hasReadingDiff(plan), true);
});

test("buildReadingDiff：完全一致时无范围、无删除、hasReadingDiff=false", () => {
  const plan = buildReadingDiff([eq("甲"), eq("乙")]);
  assert.deepEqual(plan.ranges, []);
  assert.deepEqual(plan.deletions, []);
  assert.equal(hasReadingDiff(plan), false);
  assert.equal(readingDiffSummaryText(plan, "第 2 版"), "与「第 2 版」内容一致，没有差异");
});

test("classifyReadingBlock：重叠才算变更；同块命中多段时修改优先于新增", () => {
  const ranges = [
    { start: 2, end: 3, kind: "add" as const },
    { start: 5, end: 6, kind: "mod" as const },
  ];
  assert.equal(classifyReadingBlock(1, 1, ranges), "same");
  assert.equal(classifyReadingBlock(3, 4, ranges), "add");
  assert.equal(classifyReadingBlock(5, 5, ranges), "mod");
  assert.equal(classifyReadingBlock(6, 8, ranges), "mod");
  assert.equal(classifyReadingBlock(7, 9, ranges), "same");
  // 同一块里既有 add 又有 mod → mod 优先
  assert.equal(classifyReadingBlock(2, 6, ranges), "mod");
});

test("foldGroups：只折叠连续的 same，unknown 与变更块把组切断", () => {
  const groups = foldGroups(["same", "same", "add", "same", "unknown", "same", "mod", "same"]);
  assert.deepEqual(groups, [
    { from: 0, to: 1, count: 2 },
    { from: 3, to: 3, count: 1 },
    { from: 5, to: 5, count: 1 },
    { from: 7, to: 7, count: 1 },
  ]);
  assert.deepEqual(foldGroups(["add", "mod"]), []);
  assert.deepEqual(foldGroups([]), []);
});

test("只读差异文案：摘要先结论后细分；删除 / 折叠标签带数量", () => {
  const plan = buildReadingDiff([
    eq("甲"),
    chg("", "新一"),
    chg("旧二", "新二"),
    chg("删三", ""),
  ]);
  const text = readingDiffSummaryText(plan, "第 3 版");
  assert.match(text, /与「第 3 版」对比/);
  assert.match(text, /\+2 行/);
  assert.match(text, /−2 行/);
  assert.match(text, /修改 1 处/);
  assert.match(text, /新增 1 段/);
  assert.match(text, /删除 1 段/);
  assert.equal(deletionMarkerText(3), "⋯ 此处删除了 3 行（点击查看旧文）");
  assert.equal(foldLabelText(4), "⋯ 未改动 4 段 · 点击展开");
  assert.equal(deletionMarkerText(0), "⋯ 此处删除了 1 行（点击查看旧文）");
});