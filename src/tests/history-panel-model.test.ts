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
	splitBlocks,
	diffBlocks,
	computeVisibleBlocks,
	stepDelayMs,
	estimateReplayDuration,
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

test("回放：按空行切块", () => {
	assert.deepEqual(splitBlocks("第一段\n\n第二段\n\n\n第三段\n"), ["第一段", "第二段", "第三段"]);
	assert.deepEqual(splitBlocks("  \n\n"), []);
	assert.deepEqual(splitBlocks("只有一段"), ["只有一段"]);
});

test("回放：段落级 diff（新增 / 删除 / 替换 / 末尾追加）", () => {
	// 追加
	let ops = diffBlocks(["A", "B"], ["A", "B", "C"]);
	assert.deepEqual(ops.map((o) => o.type), ["insert"]);
	// 删除
	ops = diffBlocks(["A", "B", "C"], ["A", "C"]);
	assert.deepEqual(ops.map((o) => o.type), ["delete"]);
	// 替换成对
	ops = diffBlocks(["A", "旧"], ["A", "新"]);
	assert.equal(ops.length, 1);
	assert.equal(ops[0].type, "replace");
	if (ops[0].type === "replace") {
		assert.equal(ops[0].oldBlock, "旧");
		assert.equal(ops[0].newBlock, "新");
	}
	// 一删一加 + 一段插入
	ops = diffBlocks(["A", "旧1", "旧2", "尾"], ["A", "新1", "尾", "尾后"]);
	const types = ops.map((o) => o.type);
	assert.equal(types.includes("replace"), true);
	assert.equal(types.includes("delete"), true);
	assert.equal(types.includes("insert"), true);
	// 相同 → 空
	assert.deepEqual(diffBlocks(["A", "B"], ["A", "B"]), []);
});

test("回放：可见块随应用进度变化（未应用显示旧态、应用后出现新态、删除前淡出）", () => {
	const prev = ["A", "旧", "删"];
	const next = ["A", "新", "B"];
	const ops = diffBlocks(prev, next);
	// 未应用任何操作：显示 prev 原样（旧块以 :old 占位，新块尚未出现）
	const zero = computeVisibleBlocks(prev, next, ops, 0);
	assert.deepEqual(zero.map((b) => b.text), ["A", "旧", "删"]);
	assert.equal(zero[1].key, "n1:old");
	// 完整应用后 = next
	const done = computeVisibleBlocks(prev, next, ops, ops.length);
	assert.deepEqual(done.map((b) => b.text), next);
	assert.equal(done[1].key, "n1");
	// 替换应用后：新块 replaced，旧块消失
	const first = ops[0];
	assert.equal(first.type, "replace");
	const afterOne = computeVisibleBlocks(prev, next, ops, 1);
	const replaced = afterOne.find((b) => b.key === "n1");
	assert.ok(replaced);
	assert.equal(replaced!.kind, "replaced");
	assert.equal(afterOne.some((b) => b.key === "n1:old"), false);

	// 纯删除：未删前该块带 removing（淡出），删后消失
	const delOps = diffBlocks(["甲", "乙", "丙"], ["甲", "丙"]);
	assert.deepEqual(delOps.map((o) => o.type), ["delete"]);
	const beforeDel = computeVisibleBlocks(["甲", "乙", "丙"], ["甲", "丙"], delOps, 0);
	const victim = beforeDel.find((b) => b.kind === "removing");
	assert.ok(victim);
	assert.equal(victim!.text, "乙");
	const afterDel = computeVisibleBlocks(["甲", "乙", "丙"], ["甲", "丙"], delOps, 1);
	assert.deepEqual(afterDel.map((b) => b.text), ["甲", "丙"]);
});

test("回放：节奏 15–30 秒自适应与倍速", () => {
	const slow = stepDelayMs(30, 1);
	assert.equal(slow, 600);
	const many = stepDelayMs(200, 1);
	assert.equal(many, 220);
	const few = stepDelayMs(3, 1);
	assert.equal(few, 700);
	assert.equal(stepDelayMs(30, 3), 200);
	assert.equal(stepDelayMs(30, 5), 120);
	assert.ok(estimateReplayDuration(30, 1) === 18000);
});