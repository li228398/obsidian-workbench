import assert from "node:assert/strict";
import test from "node:test";
import type { App, TFile } from "obsidian";
import { isBulkProtected } from "../modules/changelog/ports/01/core/bulk-protect.ts";

const file = { path: "x.md" } as TFile;

function fakeApp(frontmatter: Record<string, unknown> | undefined): App {
	return {
		metadataCache: {
			getFileCache: (f: TFile) => (f === file ? (frontmatter ? { frontmatter } : {}) : null),
		},
	} as unknown as App;
}

test("isBulkProtected 保护大纲收藏备份与 hb 生成物", () => {
	assert.equal(isBulkProtected(fakeApp({ "outline-bookmark-backup": true }), file), true);
	assert.equal(isBulkProtected(fakeApp({ "outline-bookmark-backup": "true" }), file), true);
	assert.equal(isBulkProtected(fakeApp({ "hb-generated": "book" }), file), true);
	assert.equal(isBulkProtected(fakeApp({ "hb-generated": "article" }), file), true);
});

test("isBulkProtected 不误伤普通笔记与关闭标记", () => {
	assert.equal(isBulkProtected(fakeApp(undefined), file), false);
	assert.equal(isBulkProtected(fakeApp({}), file), false);
	assert.equal(isBulkProtected(fakeApp({ "outline-bookmark-backup": false }), file), false);
	assert.equal(isBulkProtected(fakeApp({ "hb-generated": "" }), file), false);
	assert.equal(isBulkProtected(fakeApp({ "阅读状态": "在读" }), file), false);
});