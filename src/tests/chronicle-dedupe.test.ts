import { test } from "node:test";
import assert from "node:assert/strict";
import {
	dedupeLifecycleRecords,
	livePathsOf,
} from "../modules/changelog/ports/01/core/chronicle-dedupe.ts";
import type { ChronicleRecord } from "../modules/changelog/ports/01/core/chronicle.ts";

function r(t: number, k: ChronicleRecord["k"], p?: string, o?: string): ChronicleRecord {
	return { t, k, p, o };
}

test("重载重放的 file.new 只保留首次", () => {
	const input = [
		r(3, "file.new", "a.md"),
		r(2, "file.new", "a.md"),
		r(1, "file.new", "a.md"),
		r(4, "act.edit", "a.md"),
	];
	const out = dedupeLifecycleRecords(input);
	assert.equal(out.filter((x) => x.k === "file.new").length, 1);
	assert.equal(out.length, 2);
	assert.deepEqual(livePathsOf(out), new Set(["a.md"]));
});

test("删除后同路径重新创建仍会记一条", () => {
	const out = dedupeLifecycleRecords([
		r(1, "file.new", "a.md"),
		r(2, "file.del", "a.md"),
		r(3, "file.new", "a.md"),
	]);
	assert.equal(out.filter((x) => x.k === "file.new").length, 2);
	assert.deepEqual(livePathsOf(out), new Set(["a.md"]));
});

test("重命名切换存活路径，旧路径的 create 重放不再算存活", () => {
	const out = dedupeLifecycleRecords([
		r(1, "file.new", "a.md"),
		r(2, "file.ren", "b.md", "a.md"),
		r(3, "file.new", "a.md"),
	]);
	assert.equal(out.filter((x) => x.k === "file.new").length, 2);
	assert.deepEqual(livePathsOf(out), new Set(["b.md", "a.md"]));
});

test("不同路径的新建互不影响", () => {
	const out = dedupeLifecycleRecords([
		r(1, "file.new", "a.md"),
		r(2, "file.new", "b.md"),
		r(3, "file.new", "b.md"),
	]);
	assert.equal(out.filter((x) => x.k === "file.new").length, 2);
	assert.deepEqual(livePathsOf(out), new Set(["a.md", "b.md"]));
});