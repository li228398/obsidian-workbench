// 批量七项纯逻辑单测（ui/batch-actions.ts）
//
// 覆盖：编号重排（隐形铁律/前缀分组/顺序拉直）、双链加拆（幂等/整行删/行内拆标）、
// 导出清单（表头/占位）。执行器（vault IO）不在纯函数层，另行走冒烟。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
	addBacklink,
	buildExportList,
	buildRenumberPlan,
	removeBacklinks,
} from "../modules/changelog/ports/01/ui/batch-actions.ts";

// ── 编号重排 ──

test("编号重排：按顺序拉直末段，未编号文件隐形不塞号", () => {
	const plan = buildRenumberPlan(["3.1.5a.md", "未编号.md", "3.1.9b.md", "3.1.2c.md"], true);
	// 未编号.md 不出现；末段按数组顺序拉直为 1/2/3，标题/前缀/扩展名原样
	assert.deepEqual(
		plan.map((p) => p.from),
		["3.1.5a.md", "3.1.9b.md", "3.1.2c.md"],
	);
	assert.deepEqual(
		plan.map((p) => p.to),
		["3.1.1a.md", "3.1.2b.md", "3.1.3c.md"],
	);
});

test("编号重排：不同前缀各自独立拉直，前缀与标题原样保留", () => {
	const plan = buildRenumberPlan(["2.1.3x评.md", "2.2.7b.md", "2.1.1a.md"], true);
	const by = new Map(plan.map((p) => [p.from, p.to]));
	assert.equal(by.get("2.1.3x评.md"), "2.1.1x评.md"); // 同组按数组顺序：x评 在前
	assert.equal(by.get("2.1.1a.md"), "2.1.2a.md");
	assert.equal(by.get("2.2.7b.md"), "2.2.1b.md"); // 另一前缀组独立从 1 起
});

test("编号重排：已对齐的不动，只产出变化项", () => {
	const plan = buildRenumberPlan(["2.1a.md", "2.2b.md", "2.3c.md"], true);
	assert.equal(plan.length, 0);
});

// ── 双链加/拆 ──

test("加双链：无链接时追加，已有（含别名）幂等不动", () => {
	const a = addBacklink("正文", "目标");
	assert.equal(a.changed, true);
	assert.match(a.content, /- \[\[目标\]\]\n$/);
	const b = addBacklink("正文\n- [[目标|别名]]\n", "目标");
	assert.equal(b.changed, false);
});

test("拆双链：整行删行，行内拆标留文字", () => {
	const src = ["标题", "", "- [[目标]]", "正文 [[目标|别名]] 与 [[目标]] 收尾", ""].join("\n");
	const r = removeBacklinks(src, "目标");
	assert.ok(!r.content.includes("- [[目标]]"), "整行链接应删掉");
	assert.ok(r.content.includes("正文 别名 与 目标 收尾"), "行内拆标保留别名/目标名");
	assert.equal(r.removed, 3);
});

test("拆双链：无关链接不动（精确匹配目标名）", () => {
	const src = "- [[目标二]]";
	const r = removeBacklinks(src, "目标");
	assert.equal(r.removed, 0);
	assert.equal(r.content, src);
});

// ── 导出清单 ──

test("导出清单：表头计数、优先级空值占位", () => {
	const md = buildExportList(
		[
			{ title: "笔记A", path: "f/笔记A.md", words: 1200, status: "已读", priority: "优先" },
			{ title: "笔记B", path: "f/笔记B.md", words: 800, status: "未读", priority: "" },
		],
		"2026-12-19",
	);
	assert.match(md, /共 2 篇/);
	assert.match(md, /\| \[\[笔记A\]\] \| f\/笔记A\.md \| 1200 \| 已读 \| 优先 \|/);
	assert.match(md, /\| \[\[笔记B\]\] \|.*\| 未读 \| — \|/);
	assert.match(md, /\| 笔记 \| 路径 \| 字数 \| 阅读状态 \| 优先级 \|/);
});
