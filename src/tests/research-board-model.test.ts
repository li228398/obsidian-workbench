// 专题看板纯逻辑单测（不 import obsidian）
import test from "node:test";
import assert from "node:assert/strict";
import {
	bodyLinkTargets,
	bodyLinksToTarget,
	buildChapterDeps,
	collectEvidence,
	countChapterStatuses,
	evidenceMapStats,
	evidenceRelationChips,
} from "../modules/knowledge/ports/02/components/writing-desk/longform/research-board-model.ts";

const chapters = [
	{
		index: 0,
		displayTitle: "联邦制的起源",
		linkTarget: "联邦制的起源",
		status: "草稿",
		words: 1200,
		plannedRefs: [
			{ linkRaw: "[[托克维尔|托克维尔]]", target: "托克维尔", display: "托克维尔", fileTarget: "托克维尔" },
			{ linkRaw: "[[联邦党人文集]]", target: "联邦党人文集", display: "联邦党人文集", fileTarget: "联邦党人文集" },
		],
	},
	{
		index: 1,
		displayTitle: "纵向分权",
		linkTarget: "纵向分权",
		status: "定稿",
		words: 2400,
		plannedRefs: [
			{ linkRaw: "[[托克维尔|托克维尔]]", target: "托克维尔", display: "托克维尔", fileTarget: "托克维尔" },
		],
	},
];

test("正文链接解析：去掉别名与块锚点", () => {
	assert.deepEqual(bodyLinkTargets("参见 [[托克维尔#^abc|托克维尔]] 与 ![[联邦党人文集]]"), ["托克维尔", "联邦党人文集"]);
	assert.equal(bodyLinksToTarget("参见 [[lib/托克维尔|托克维尔]]", "托克维尔"), true);
	assert.equal(bodyLinksToTarget("只是提到托克维尔", "托克维尔"), false);
	assert.equal(bodyLinksToTarget("", "托克维尔"), false);
});

test("证据矩阵：计划篇目去重、落地按正文 wikilink 判定", () => {
	const rows = collectEvidence(chapters, {
		0: "这一章参考了 [[托克维尔|托克维尔]] 的论述。",
		1: "还没写引用。",
	});
	assert.equal(rows.length, 2);
	const tocqueville = rows.find((r) => r.linkRaw === "[[托克维尔|托克维尔]]");
	assert.ok(tocqueville);
	assert.deepEqual(tocqueville!.planning, ["联邦制的起源", "纵向分权"]);
	assert.deepEqual(tocqueville!.landed, ["联邦制的起源"]);
	const federalist = rows.find((r) => r.linkRaw === "[[联邦党人文集]]");
	assert.deepEqual(federalist!.planning, ["联邦制的起源"]);
	assert.deepEqual(federalist!.landed, []);
});

test("证据矩阵：仅普通文字提及不算已落地", () => {
	const rows = collectEvidence(chapters, { 0: "这里只是写了托克维尔的名字", 1: "" });
	assert.deepEqual(rows.find((r) => r.linkRaw === "[[托克维尔|托克维尔]]")!.landed, []);
});

test("篇目依赖：正文 wikilink 匹配其他篇目，排除自身", () => {
	const rows = buildChapterDeps(chapters, {
		0: "后文见 [[纵向分权]]。",
		1: "回顾 [[联邦制的起源|起源]]。",
	});
	assert.deepEqual(rows[0].related, ["纵向分权"]);
	assert.deepEqual(rows[1].related, ["联邦制的起源"]);
	assert.equal(rows[0].bodyLen, "后文见 [[纵向分权]]。".length);
});

test("篇目状态计数：未出现状态不丢失，四项基数固定", () => {
	const counts = countChapterStatuses([{ status: "草稿" }, { status: "定稿" }, { status: "草稿" }]);
	assert.deepEqual(counts, { 待写: 0, 草稿: 2, 修订: 0, 定稿: 1 });
});

test("概念关系精简：统计落地/待落并限制每条概念的 chips 数量", () => {
	const rows = collectEvidence(chapters, {
		0: "这一章参考了 [[托克维尔|托克维尔]] 的论述。",
		1: "还没写引用。",
	});
	const tocqueville = rows.find((r) => r.linkRaw === "[[托克维尔|托克维尔]]")!;
	assert.equal(tocqueville.target, "托克维尔");
	assert.deepEqual(evidenceMapStats(rows), { total: 2, landedAll: 0, pending: 2 });
	const rel = evidenceRelationChips(tocqueville, 1);
	assert.deepEqual(rel.chips, [{ title: "联邦制的起源", landed: true }]);
	assert.equal(rel.rest, 1);
	assert.deepEqual(evidenceRelationChips(tocqueville, 6), {
		chips: [
			{ title: "联邦制的起源", landed: true },
			{ title: "纵向分权", landed: false },
		],
		rest: 0,
	});
});