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
	normalizeRecoverySnapshots,
	mergeTimelineVersions,
	diffBlocks,
	computeVisibleBlocks,
	stepDelayMs,
	estimateReplayDuration,
	stepDiffIndex,
	summarizeVersionDiff,
	versionDiffSummaryText,
	versionRestoreNote,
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

test("P2：File Recovery 快照规范化（字段别名 / 秒级时间戳 / 路径过滤 / 去重 / 倒序）", () => {
	const ts = new Date(2026, 11, 24, 9, 0).toISOString();
	const list = [
		{ id: "a", timestamp: ts, content: "甲" },
		{ id: "b", ts: Math.floor(new Date(2026, 11, 24, 10, 0).getTime() / 1000), data: "乙" },
		{ id: "c", time: "2026-12-24T11:00:00+08:00", text: "丙", path: "笔记/甲.md" },
		{ id: "d", time: "2026-12-24T12:00:00+08:00", text: "别的文件", path: "笔记/乙.md" },
		{ id: "dup", timestamp: ts, content: "甲" },
		{ id: "bad", timestamp: "not-a-date", content: "忽略" },
		{ id: "empty", timestamp: ts, content: "" },
	];
	const out = normalizeRecoverySnapshots(list, "笔记/甲.md");
	assert.equal(out.length, 3);
	// 倒序：11:00 → 10:00 → 09:00
	assert.equal(out[0].content, "丙");
	assert.equal(out[1].content, "乙");
	assert.equal(out[2].content, "甲");
	// 支持 { snapshots: [...] } 包装
	assert.equal(normalizeRecoverySnapshots({ snapshots: [{ ts: Date.now(), content: "包" }] }).length, 1);
	assert.deepEqual(normalizeRecoverySnapshots(null), []);
});

test("P2：时间轴合并（来源标记 / 同刻去重 / 倒序 / 补充源不出现在最新版槽位）", () => {
	const base = [
		{ ref: "r3", timestamp: new Date(2026, 11, 24, 18, 0).toISOString(), addedLines: 1, removedLines: 0, words: 1200, versionNo: 3 },
		{ ref: "r1", timestamp: new Date(2026, 11, 24, 8, 0).toISOString(), addedLines: 1, removedLines: 0, words: 600, versionNo: 1 },
	];
	const extras = [
		{ id: "same", timestamp: new Date(2026, 11, 24, 18, 0, 0, 500).toISOString(), content: "同刻" },
		{ id: "x1", timestamp: new Date(2026, 11, 24, 12, 0).toISOString(), content: "午间 快照" },
		{ id: "x2", timestamp: new Date(2026, 11, 24, 19, 0).toISOString(), content: "晚间 补充" },
	];
	const { timeline, contents } = mergeTimelineVersions(base as any, extras);
	assert.equal(timeline.length, 4);
	assert.equal(timeline[0].ref, "fr:x2");
	assert.equal(timeline[0].source, "file-recovery");
	assert.equal(timeline[1].ref, "r3");
	assert.equal(timeline[1].source, "snapshot");
	assert.equal(timeline[2].ref, "fr:x1");
	assert.equal(timeline[3].ref, "r1");
	assert.equal(contents["fr:x1"], "午间 快照");
	assert.equal(contents["fr:x2"]?.replace(/\s+/g, "").length, 4);

	const rows = buildTimelineRows(timeline, new Date(2026, 11, 24, 20, 0));
	// 最新版槽位只属于本插件最新快照
	assert.equal(rows[0].isLatest, false);
	assert.match(rows[0].title, /文件恢复快照/);
	assert.equal(rows[1].isLatest, true);
	assert.match(rows[1].title, /^最新版本 · 第 3 版/);
	assert.equal(rows[1].source, "snapshot");
});

test("差异导航游标：首尾循环、反向回绕、空列表返回 -1", () => {
	assert.equal(stepDiffIndex(-1, 3, 1), 0);
	assert.equal(stepDiffIndex(0, 3, 1), 1);
	assert.equal(stepDiffIndex(2, 3, 1), 0);
	assert.equal(stepDiffIndex(-1, 3, -1), 2);
	assert.equal(stepDiffIndex(0, 3, -1), 2);
	assert.equal(stepDiffIndex(1, 3, -1), 0);
	assert.equal(stepDiffIndex(0, 0, 1), -1);
	assert.equal(stepDiffIndex(-1, 0, -1), -1);
});

test("P1-2 选中版差异摘要：增删统计、一致、护栏、文案与恢复确认注记", () => {
	const diff = (a: string, b: string) => [
		{ type: "equal", old: a, new: a },
		{ type: "change", old: "旧行", new: b || "新行" },
	];
	const s = summarizeVersionDiff("旧文", "新文", 1000, 100, diff);
	assert.equal(s.same, false);
	assert.equal(s.tooBig, false);
	assert.equal(s.hunks, 1);
	assert.equal(s.added, 1);
	assert.equal(s.removed, 1);
	assert.deepEqual(versionDiffSummaryText(s, false, true), {
		text: "较当前稿：+1 行 / −1 行 · 1 处改动",
		tone: "diff",
	});
	const same = summarizeVersionDiff("同文", "同文", 1000, 100, () => [{ type: "equal", old: "同文", new: "同文" }]);
	assert.equal(same.same, true);
	assert.equal(versionDiffSummaryText(same, false, true).tone, "same");
	const big = summarizeVersionDiff("x".repeat(200), "y", 10, 100, diff);
	assert.equal(big.tooBig, true);
	assert.equal(versionDiffSummaryText(big, false, true).tone, "muted");
	assert.equal(versionDiffSummaryText(null, true, true).tone, "loading");
	assert.equal(versionDiffSummaryText(null, false, false).text, "正文已清理，无法对比");
	assert.match(versionRestoreNote({ ...s, key: "a.md|r1" }, "a.md|r1"), /差异摘要：.*\+1 行 \/ −1 行（1 处改动）/);
	assert.equal(versionRestoreNote({ ...s, key: "a.md|r1" }, "b.md|r2"), "");
	assert.equal(versionRestoreNote({ ...same, key: "a.md|r1" }, "a.md|r1"), "");
});