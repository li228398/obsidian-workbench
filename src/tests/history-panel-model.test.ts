// 历史版本悬浮面板纯逻辑单测（不 import obsidian）
import test from "node:test";
import assert from "node:assert/strict";
import {
	versionNoOf,
	relTime,
	formatAbsTime,
	buildTimelineRows,
	indexOfRef,
	pickSelectedRef,
	spanLabel,
	totalsFromHunks,
	exceedsDiffGuard,
} from "../modules/changelog/ports/01/ui/history-panel-model.ts";

const NOW = new Date(2026, 11, 24, 18, 30);

test("版本号：优先 versionNo，旧数据按总数倒推", () => {
	assert.equal(versionNoOf({ versionNo: 7 }, 0, 10), 7);
	assert.equal(versionNoOf({}, 0, 10), 10);
	assert.equal(versionNoOf({ versionNo: 0 }, 2, 10), 8);
});

test("时间格式：相对时间与绝对时间", () => {
	const now = NOW.getTime();
	assert.equal(relTime(new Date(now - 20_000).toISOString(), now), "刚刚");
	assert.equal(relTime(new Date(now - 5 * 60_000).toISOString(), now), "5 分钟前");
	assert.equal(relTime(new Date(now - 3 * 3_600_000).toISOString(), now), "3 小时前");
	assert.equal(relTime(new Date(now - 2 * 86_400_000).toISOString(), now), "2 天前");
	assert.equal(relTime("bad", now), "");
	assert.match(formatAbsTime(new Date(2026, 11, 24, 9, 5).toISOString(), NOW), /^12-24 09:05$/);
	assert.match(formatAbsTime(new Date(2025, 0, 3, 7, 8).toISOString(), NOW), /^2025-01-03 07:08$/);
});

test("时间轴行：最新版高亮文案、旧版带绝对时间与相对时间", () => {
	const versions = [
		{ ref: "r3", versionNo: 3, timestamp: new Date(2026, 11, 24, 18, 20).toISOString(), addedLines: 2, removedLines: 0, words: 1200 },
		{ ref: "r2", timestamp: new Date(2026, 11, 24, 10, 0).toISOString(), addedLines: 1, removedLines: 1, words: 1000 },
		{ ref: "r1", versionNo: 1, timestamp: new Date(2026, 11, 20, 8, 0).toISOString(), addedLines: 1, removedLines: 0, words: 700, hasContent: false },
	];
	const rows = buildTimelineRows(versions as any, NOW);
	assert.equal(rows.length, 3);
	assert.equal(rows[0].isLatest, true);
	assert.equal(rows[0].title, "最新版本 · 第 3 版 · 1200 字");
	assert.match(rows[0].subtitle, /^12-24 18:20 · 10 分钟前$/);
	assert.equal(rows[1].title, "12-24 10:00 · 第 2 版 · 1000 字");
	assert.equal(rows[1].subtitle, "8 小时前");
	assert.equal(rows[2].versionNo, 1);
	assert.equal(rows[2].hasContent, false);
});

test("选中规则：切文件选最新，刷新同文件保留已选，失效回退最新", () => {
	const versions = [{ ref: "r3" }, { ref: "r2" }, { ref: "r1" }] as any;
	assert.equal(indexOfRef(versions, "r2"), 1);
	assert.equal(indexOfRef(versions, "missing"), 0);
	assert.equal(indexOfRef(versions, null), 0);
	assert.equal(pickSelectedRef(versions, "r2", true), "r2");
	assert.equal(pickSelectedRef(versions, "r9", true), "r3");
	assert.equal(pickSelectedRef(versions, "r2", false), "r3");
	assert.equal(pickSelectedRef([], "r2", true), null);
});

test("跨度文案", () => {
	assert.equal(spanLabel([]), "");
	assert.equal(spanLabel([{ ref: "r1" }] as any), "");
	assert.equal(spanLabel([{ ref: "a", timestamp: new Date(2026, 11, 20, 8).toISOString() }, { ref: "b", timestamp: new Date(2026, 11, 24, 8).toISOString() }] as any), "跨 4 天");
	assert.equal(spanLabel([{ ref: "a", timestamp: new Date(2026, 11, 24, 8).toISOString() }, { ref: "b", timestamp: new Date(2026, 11, 24, 11).toISOString() }] as any), "跨 3 小时");
});

test("hunk 统计与护栏判断", () => {
	const hunks = [
		{ type: "equal", old: "a\nb", new: "a\nb" },
		{ type: "change", old: "旧一\n旧二", new: "新一" },
		{ type: "insert", new: "新增" },
		{ type: "delete", old: "删掉" },
	];
	assert.deepEqual(totalsFromHunks(hunks), { added: 2, removed: 3 });
	assert.deepEqual(totalsFromHunks([{ type: "insert", new: "" }]), { added: 0, removed: 0 });
	assert.equal(exceedsDiffGuard("a\nb", "a\nb", 100, 10), false);
	assert.equal(exceedsDiffGuard("x".repeat(200), "a", 100, 10), true);
});