// 小镇居民长列表分批展示纯逻辑单测（豆包工作 2026-12-26；不 import obsidian）
import test from "node:test";
import assert from "node:assert/strict";
import {
	RESIDENT_BATCH_SIZE,
	nextResidentExtraCount,
	residentMoreLabel,
	residentVisibleCount,
} from "../modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/residentPaging.ts";

test("居民分页：首批只显示 pageSize，追加后每次只多一批", () => {
	assert.equal(residentVisibleCount(6, 0, 2544), 6);
	assert.equal(residentVisibleCount(6, RESIDENT_BATCH_SIZE, 2544), 30);
	assert.equal(residentVisibleCount(9, RESIDENT_BATCH_SIZE * 2, 2544), 57);
});

test("居民分页：不会超过总数，负数与非法输入被收敛", () => {
	assert.equal(residentVisibleCount(6, 9999, 20), 20);
	assert.equal(residentVisibleCount(0, -5, 20), 1);
	assert.equal(residentVisibleCount(6, 0, 0), 0);
});

test("居民分页：点展开只追加一批，全部显示后返回 0 表示收起", () => {
	assert.equal(nextResidentExtraCount(0, 6, 2544), 24);
	assert.equal(nextResidentExtraCount(24, 30, 2544), 48);
	assert.equal(nextResidentExtraCount(48, 50, 50), 0);
});

test("居民分页：按钮文案区分多批与最后一批", () => {
	assert.equal(residentMoreLabel(2538), "再看 24 位居民");
	assert.equal(residentMoreLabel(25), "再看 24 位居民");
	assert.equal(residentMoreLabel(24), "展开其余 24 位居民");
	assert.equal(residentMoreLabel(10), "展开其余 10 位居民");
	assert.equal(residentMoreLabel(0), "");
});