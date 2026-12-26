// 反向创作列表分批展示纯逻辑单测（豆包工作 2026-12-26）
import test from "node:test";
import assert from "node:assert/strict";
import {
	REVERSE_LIST_BATCH,
	reverseMoreLabel,
	reverseNextLimit,
	reverseVisibleSlice,
} from "../core/reverse-creation/paging.ts";

test("反向创作分页：首批只切出 30 条并报告剩余", () => {
	const items = Array.from({ length: 75 }, (_, i) => i);
	const page = reverseVisibleSlice(items, REVERSE_LIST_BATCH);
	assert.equal(page.shown.length, 30);
	assert.equal(page.shown[0], 0);
	assert.equal(page.shown[29], 29);
	assert.equal(page.total, 75);
	assert.equal(page.remaining, 45);
	assert.equal(page.hasMore, true);
});

test("反向创作分页：数量不足/非法上限被收敛，不越界", () => {
	assert.deepEqual(reverseVisibleSlice([1, 2, 3], 30), { shown: [1, 2, 3], total: 3, remaining: 0, hasMore: false });
	assert.equal(reverseVisibleSlice([1, 2, 3], 0).shown.length, 1);
	assert.equal(reverseVisibleSlice([], 30).hasMore, false);
});

test("反向创作分页：每次追加一批", () => {
	assert.equal(reverseNextLimit(30), 60);
	assert.equal(reverseNextLimit(30, 10), 40);
	assert.equal(reverseNextLimit(0), REVERSE_LIST_BATCH + 1);
});

test("反向创作分页：按钮文案区分多批与最后一批", () => {
	assert.equal(reverseMoreLabel(45, "块"), "再看 30 块");
	assert.equal(reverseMoreLabel(31, "篇"), "再看 30 篇");
	assert.equal(reverseMoreLabel(30, "块"), "展开其余 30 块");
	assert.equal(reverseMoreLabel(8, "组"), "展开其余 8 组");
	assert.equal(reverseMoreLabel(0, "块"), "");
});