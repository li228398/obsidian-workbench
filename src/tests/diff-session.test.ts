// 共享 DiffSession 纯逻辑单测（不 import obsidian）
import test from "node:test";
import assert from "node:assert/strict";
import { DiffSession } from "../modules/changelog/ports/01/core/diff-session.ts";

test("DiffSession：默认 live 且无临时基线", () => {
	const s = new DiffSession();
	assert.deepEqual(s.getState(), { mode: "live", baseline: null, diff: null });
	assert.equal(s.baselineFor("a.md"), null);
	assert.equal(s.diffFor("a.md"), null);
});

test("DiffSession：进入版本对比后只对匹配路径生效", () => {
	const s = new DiffSession();
	s.compareVersion("docs/a.md", "旧内容", "第 3 版", "v3");
	assert.equal(s.getState().mode, "version");
	assert.equal(s.baselineFor("docs/a.md")?.content, "旧内容");
	assert.equal(s.baselineFor("docs/a.md")?.label, "第 3 版");
	assert.equal(s.baselineFor("docs/a.md")?.ref, "v3");
	assert.equal(s.baselineFor("docs/b.md"), null);
});

test("DiffSession：重新对比会替换基线并通知订阅者", () => {
	const s = new DiffSession();
	const seen: string[] = [];
	const off = s.subscribe((st) => seen.push(`${st.mode}:${st.baseline?.label ?? ""}`));
	s.compareVersion("a.md", "x", "第 1 版");
	s.compareVersion("a.md", "y", "第 2 版");
	assert.deepEqual(seen, ["version:第 1 版", "version:第 2 版"]);
	off();
	s.compareVersion("a.md", "z", "第 3 版");
	assert.deepEqual(seen, ["version:第 1 版", "version:第 2 版"]);
});

test("DiffSession：reset 回到 live，live 下重复 reset 不重复通知", () => {
	const s = new DiffSession();
	let count = 0;
	s.subscribe(() => count++);
	s.reset();
	assert.equal(count, 0);
	s.compareVersion("a.md", "x", "第 1 版");
	assert.equal(count, 1);
	s.reset();
	assert.equal(count, 2);
	assert.deepEqual(s.getState(), { mode: "live", baseline: null, diff: null });
	s.reset();
	assert.equal(count, 2);
});

test("DiffSession：共享 diff 按路径隔离，reset 会一起清掉", () => {
	const s = new DiffSession();
	const diff = {
		path: "a.md",
		hunks: [],
		stops: [],
		stats: { stops: 0, added: 0, removed: 0, hunks: 0 },
	};
	s.setDiff(diff);
	assert.deepEqual(s.diffFor("a.md"), diff);
	assert.equal(s.diffFor("b.md"), null);
	s.reset();
	assert.equal(s.diffFor("a.md"), null);
});

test("DiffSession：单个订阅方抛错不影响其他订阅方", () => {
	const s = new DiffSession();
	const seen: string[] = [];
	s.subscribe(() => {
		throw new Error("boom");
	});
	s.subscribe((st) => seen.push(st.mode));
	s.compareVersion("a.md", "x", "第 1 版");
	assert.deepEqual(seen, ["version"]);
});