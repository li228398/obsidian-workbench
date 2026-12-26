// 段落级 diff 停靠点纯逻辑单测（豆包工作 · P0-3，不 import obsidian）
import test from "node:test";
import assert from "node:assert/strict";
import {
	buildDiffStops,
	buildDiffStopsFromHunks,
	stopIndexAtLine,
} from "../modules/changelog/ports/01/core/diff-stops.ts";
import { diffLinesStructured } from "../modules/changelog/ports/01/backends/diff.ts";
import { computeAddedRanges } from "../modules/changelog/ports/01/core/change-marks.ts";

test("diff-stops：同段落内被未变行隔开的改写合并为一处停靠点", () => {
	const oldText = "第一段甲\n第一段乙\n第一段丙\n\n第二段";
	const newText = "第一段甲改\n第一段乙\n第一段丙补\n\n第二段";
	const { stops, stats } = buildDiffStops(oldText, newText);
	assert.equal(stops.length, 1);
	assert.equal(stops[0].kind, "mod");
	assert.equal(stops[0].added, 2);
	assert.equal(stops[0].removed, 2);
	assert.equal(stops[0].startLine, 1);
	assert.equal(stops[0].endLine, 3);
	assert.equal(stats.stops, 1);
});

test("diff-stops：跨空行（段落边界）的两处改写不合并", () => {
	const oldText = "甲\n\n乙";
	const newText = "甲改\n\n乙改";
	const { stops } = buildDiffStops(oldText, newText);
	assert.equal(stops.length, 2);
	assert.equal(stops[0].index, 0);
	assert.equal(stops[1].index, 1);
	assert.equal(stops[0].startLine, 1);
	assert.equal(stops[1].startLine, 3);
});

test("diff-stops：文末纯删除锚定到当前稿末行并标记 atEnd", () => {
	const oldText = "甲\n乙\n丙\n丁";
	const newText = "甲\n乙";
	const { stops, stats } = buildDiffStops(oldText, newText);
	assert.equal(stops.length, 1);
	assert.equal(stops[0].kind, "del");
	assert.equal(stops[0].added, 0);
	assert.equal(stops[0].removed, 2);
	assert.equal(stops[0].startLine, 2);
	assert.equal(stops[0].endLine, 2);
	assert.equal(stops[0].atEnd, true);
	assert.deepEqual(stops[0].oldLines, ["丙", "丁"]);
	assert.equal(stats.removed, 2);
});

test("diff-stops：空文档删除全部行时锚定第 1 行且不崩", () => {
	const { stops } = buildDiffStops("甲\n乙", "");
	assert.equal(stops.length, 1);
	assert.equal(stops[0].kind, "del");
	assert.equal(stops[0].startLine, 1);
	assert.equal(stops[0].endLine, 1);
	assert.equal(stops[0].removed, 2);
});

test("diff-stops：可由外部 hunks 构造并定位当前停靠点", () => {
	const oldText = "甲\n乙\n\n丙";
	const newText = "甲改\n乙\n\n丙改";
	const hunks = diffLinesStructured(oldText, newText);
	const stops = buildDiffStopsFromHunks(hunks, 4, 4);
	assert.equal(stops.length, 2);
	assert.equal(stopIndexAtLine(stops, 1), 0);
	assert.equal(stopIndexAtLine(stops, 4), 1);
	assert.equal(stopIndexAtLine(stops, 2), -1);
});

test("computeAddedRanges：文末纯删除锚定末行生成 delOnly 段", () => {
	const ranges = computeAddedRanges("甲\n乙\n丙\n丁", "甲\n乙", 2);
	assert.equal(ranges.length, 1);
	assert.equal(ranges[0].delOnly, true);
	assert.equal(ranges[0].start, 1);
	assert.equal(ranges[0].end, 1);
	assert.equal(ranges[0].removed, 2);
});

test("computeAddedRanges：删除后紧跟改写仍把删除行数挂到紧邻改动段", () => {
	// 旧「甲/乙/丙」→ 新「甲/丙改」：删乙 + 改写丙同属一个 change 块，删除行共 2 行。
	const ranges = computeAddedRanges("甲\n乙\n丙", "甲\n丙改", 2);
	assert.equal(ranges.length, 1);
	assert.equal(ranges[0].delOnly, undefined);
	assert.equal(ranges[0].removed, 2);
	assert.equal(ranges[0].start, 1);
});