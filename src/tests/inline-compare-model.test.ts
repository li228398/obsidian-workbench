// 正文内历史对比纯逻辑单测（豆包工作 · P1-1）
import test from "node:test";
import assert from "node:assert/strict";
import {
	hunksFromStructured,
	hunkActiveLines,
	hunkAnchorLine,
	hunkDeletedLines,
	inlineHunkKey,
	restoreHunkInText,
} from "../modules/changelog/inline-compare-model.ts";

const SAMPLE = [
	{ type: "equal", old: "标题", new: "标题" },
	{ type: "change", old: "旧一\n旧二", new: "新一" },
	{ type: "equal", old: "保留", new: "保留" },
	{ type: "change", old: "", new: "新增行" },
	{ type: "equal", old: "尾", new: "尾" },
	{ type: "change", old: "删掉", new: "" },
];

test("结构化 hunk 转换为 add / mod / del 并带正确行号", () => {
	const hunks = hunksFromStructured(SAMPLE);
	assert.equal(hunks.length, 3);
	assert.deepEqual(
		hunks.map((h) => [h.kind, h.oldStart, h.newStart, h.oldLines.length, h.newLines.length]),
		[
			["mod", 2, 2, 2, 1],
			["add", 5, 4, 0, 1],
			["del", 6, 6, 1, 0],
		],
	);
	assert.equal(hunks[0].index, 0);
	assert.equal(hunks[2].index, 2);
	assert.deepEqual(hunkDeletedLines(hunks[0]), ["旧二"]);
	assert.deepEqual(hunkDeletedLines(hunks[1]), []);
	assert.deepEqual(hunkDeletedLines(hunks[2]), ["删掉"]);
});

test("空 hunk 被忽略，相同结构指纹稳定", () => {
	const a = hunksFromStructured([{ type: "change", old: "", new: "" }, { type: "equal", old: "x", new: "x" }]);
	assert.equal(a.length, 0);
	assert.equal(inlineHunkKey(a), "");
	const hunks = hunksFromStructured(SAMPLE);
	assert.equal(inlineHunkKey(hunks), inlineHunkKey(hunksFromStructured(SAMPLE)));
	assert.notEqual(inlineHunkKey(hunks), inlineHunkKey(hunks.slice(0, 1)));
});

test("锚点与高亮区间在当前稿行数内收敛", () => {
	const hunks = hunksFromStructured(SAMPLE);
	assert.deepEqual(hunkActiveLines(hunks[0], 10), { start: 2, end: 2 });
	assert.equal(hunkActiveLines(hunks[2], 10), null);
	assert.equal(hunkAnchorLine(hunks[2], 10), 6);
	assert.equal(hunkAnchorLine(hunks[2], 2), 2);
	assert.deepEqual(hunkActiveLines(hunks[0], 1), { start: 1, end: 1 });
});

test("单处恢复：替换修改行 / 插入删除行 / 去掉新增行，保留 CRLF 与末尾换行", () => {
	const hunks = hunksFromStructured(SAMPLE);
	const cur = "标题\n新一\n保留\n新增行\n尾\n";
	assert.equal(restoreHunkInText(cur, hunks[0]), "标题\n旧一\n旧二\n保留\n新增行\n尾\n");
	assert.equal(restoreHunkInText(cur, hunks[2]), "标题\n新一\n保留\n新增行\n尾\n删掉\n");
	assert.equal(restoreHunkInText(cur, hunks[1]), "标题\n新一\n保留\n尾\n");
	const crlf = "标题\r\n新一\r\n保留\r\n新增行\r\n尾\r\n";
	assert.equal(restoreHunkInText(crlf, hunks[0]), "标题\r\n旧一\r\n旧二\r\n保留\r\n新增行\r\n尾\r\n");
});