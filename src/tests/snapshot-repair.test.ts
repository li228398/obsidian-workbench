// 2026-12-19 回归：重复 create 事件导致的「added 版本刷屏 + 整篇字数重复计净新增」自愈。
import { test } from "node:test";
import assert from "node:assert/strict";
import {
	emptyIndex,
	repairRepeatedAddedVersions,
	rebuildMonthIndex,
	type IndexVersion,
} from "../modules/changelog/ports/01/backends/snapshot-index.ts";

function ver(partial: Partial<IndexVersion> & { ref: string }): IndexVersion {
	return {
		timestamp: "2026-12-19T03:00:00.000Z",
		addedLines: 0,
		removedLines: 0,
		words: 0,
		status: "added",
		blob: "",
		...partial,
	};
}

test("重复 added 版本被剔除/降级，净字数不再按整篇重复累计", () => {
	const idx = emptyIndex();
	idx.files["a.md"] = {
		path: "a.md",
		createdAt: "2026-12-19T03:00:00.000Z",
		currentStatus: "added",
		deleted: false,
		versions: [
			ver({ ref: "r1", words: 100, netWords: 100, addedLines: 10 }),
			ver({ ref: "r2", words: 100, netWords: 100 }), // 同字数 0 行变化：伪新增，剔除
			ver({ ref: "r3", words: 150, netWords: 150, addedLines: 5 }), // 真变化：降级 modified，净 +50
		],
	};
	idx.files["b.md"] = {
		path: "b.md",
		createdAt: "2026-12-19T03:00:00.000Z",
		currentStatus: "added",
		deleted: false,
		versions: [ver({ ref: "b1", words: 40, netWords: 40 })],
	};
	rebuildMonthIndex(idx);

	assert.equal(repairRepeatedAddedVersions(idx), true);
	assert.deepEqual(
		idx.files["a.md"].versions.map((v) => [v.ref, v.status, v.netWords]),
		[
			["r1", "added", 100],
			["r3", "modified", 50],
		],
	);
	rebuildMonthIndex(idx);
	const md = idx.monthIndex["2026-12"] ?? [];
	assert.equal(
		md.reduce((s, c) => s + c.netWords, 0),
		190,
		"应只统计 100 + 50 + 40，而不是把 100 整篇重复计入",
	);
	assert.equal(repairRepeatedAddedVersions(idx), false, "第二次执行应幂等");
});