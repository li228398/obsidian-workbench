import { test } from "node:test";
import assert from "node:assert/strict";
import {
	applyReplace,
	buildFindRegex,
	buildProtectContext,
	collectHitGroups,
	parseExclusions,
	type ReplaceOptions,
} from "../modules/outline/ports/03/replace-core.ts";

const EXCLUSIONS = "!\nline:> [!highlight\nline:%%ht:";

function opts(overrides: Partial<ReplaceOptions> = {}): ReplaceOptions {
	return {
		find: "联邦制",
		replacement: "联邦",
		regexMode: false,
		exclusions: EXCLUSIONS,
		protectCallout: true,
		protectFrontmatter: true,
		protectBlocks: true,
		...overrides,
	};
}

function regexOf(o: ReplaceOptions): RegExp {
	const rules = parseExclusions(o.exclusions, o.protectCallout);
	const { re, error } = buildFindRegex(o, rules);
	assert.equal(error, null);
	assert.ok(re);
	return re;
}

test("无效正则返回中文错误，空查找给出提示", () => {
	const rules = parseExclusions("", false);
	const bad = buildFindRegex(opts({ find: "([", regexMode: true }), rules);
	assert.equal(bad.re, null);
	assert.match(bad.error ?? "", /正则表达式无效/);
	const empty = buildFindRegex(opts({ find: "" }), rules);
	assert.equal(empty.re, null);
	assert.equal(empty.error, "请填写查找内容");
});

test("保护 frontmatter、高亮块整块（正文与锚点）与行规则", () => {
	const content = [
		"---",
		"tags: [联邦制]",
		"---",
		"联邦制正文第一行",
		"> [!highlight-笔记] 联邦制标题",
		"> 联邦制正文续行",
		"> ^hl-123",
		"%%ht: 联邦制 高亮",
	].join("\n");
	const o = opts();
	const rules = parseExclusions(o.exclusions, o.protectCallout);
	const ctx = buildProtectContext(content, rules, o);
	const re = regexOf(o);
	const groups = collectHitGroups(content, re, o, ctx);

	assert.equal(groups.total, 5);
	assert.equal(groups.fmCount, 1);
	assert.equal(groups.blockCount, 2, "高亮块首行与正文续行都被整块保护");
	assert.equal(groups.lineCount, 1, "%%ht: 行规则保护");
	assert.equal(groups.replaceable, 1);

	const out = applyReplace(content, re, o, ctx);
	assert.equal(out.count, 1);
	assert.equal(out.text, content.replace("联邦制正文第一行", "联邦正文第一行"));
	assert.ok(out.text.includes("tags: [联邦制]"));
	assert.ok(out.text.includes("> 联邦制正文续行"));
	assert.ok(out.text.includes("> ^hl-123"));
});

test("保护 callout 标记：不破坏 [ ! 语法但普通链接照常替换", () => {
	const content = "[普通链接]\n> [!highlight] 标题\n[! 引用提示";
	const o = opts({ find: "[", replacement: "x", protectBlocks: false });
	const rules = parseExclusions(o.exclusions, o.protectCallout);
	const ctx = buildProtectContext(content, rules, o);
	const out = applyReplace(content, regexOf(o), o, ctx);
	assert.equal(out.count, 1);
	assert.equal(out.text, "x普通链接]\n> [!highlight] 标题\n[! 引用提示");
});

test("关闭保护后同一正文全部命中可替换", () => {
	const content = "---\nkey: 联邦制\n---\n联邦制";
	const o = opts({ protectFrontmatter: false, protectCallout: false, protectBlocks: false });
	const rules = parseExclusions(o.exclusions, false);
	const ctx = buildProtectContext(content, rules, o);
	const out = applyReplace(content, regexOf(o), o, ctx);
	assert.equal(out.count, 2);
	assert.equal(out.text, "---\nkey: 联邦\n---\n联邦");
});

test("正则捕获组展开与逐行勾选替换", () => {
	const content = "[甲](https://a.example) 和 [乙](https://b.example)";
	const o = opts({
		find: "\\[([^\\]]+)\\]\\(\\s*https?://[^)]*\\)",
		replacement: "$1",
		regexMode: true,
	});
	const rules = parseExclusions("", false);
	const ctx = buildProtectContext(content, rules, o);
	const re = regexOf(o);
	// 只允许第二行（内容只有一行且 lineStart=0，这里用 allowLine 开关模拟勾选）
	const skipped = applyReplace(content, re, o, ctx, () => false);
	assert.equal(skipped.count, 0);
	assert.equal(skipped.text, content);
	const all = applyReplace(content, re, o, ctx);
	assert.equal(all.count, 2);
	assert.equal(all.text, "甲 和 乙");
});

test("命中聚合返回正确行号且不串味复用正则 lastIndex", () => {
	const content = "第一行\n联邦制第二行\n联邦制第三行";
	const o = opts();
	const rules = parseExclusions(o.exclusions, o.protectCallout);
	const ctx = buildProtectContext(content, rules, o);
	const re = regexOf(o);
	// 先跑一次让 lastIndex 可能停在末尾
	re.exec(content);
	const groups = collectHitGroups(content, re, o, ctx);
	assert.deepEqual(
		groups.groups.map((g) => g.lineNo),
		[2, 3]
	);
	assert.equal(groups.replaceable, 2);
});