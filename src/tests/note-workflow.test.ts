import test from "node:test";
import assert from "node:assert/strict";
import {
	buildWorkflowHeadLines,
	computeWorkflowStats,
	countHighlightBlocks,
	formatWordWan,
	formatWorkflowFilename,
	gradeOfRating,
	normalizeKeyword,
	readWorkflowHead,
	splitFrontmatterText,
	stripWorkflowHeadBlock,
	stripWorkflowSuffix,
	upsertWorkflowContent,
	upsertWorkflowHead,
} from "../core/note-workflow.ts";

test("gradeOfRating：S=5/6、A=4、B=3、C=2、D=1，未评分不写括号", () => {
	assert.equal(gradeOfRating(0), null);
	assert.equal(gradeOfRating(1), "D");
	assert.equal(gradeOfRating(2), "C");
	assert.equal(gradeOfRating(3), "B");
	assert.equal(gradeOfRating(4), "A");
	assert.equal(gradeOfRating(5), "S");
	assert.equal(gradeOfRating(6), "S");
});

test("formatWordWan：向下取整到整万，不写精确长数字", () => {
	assert.equal(formatWordWan(33000), "3万");
	assert.equal(formatWordWan(39999), "3万");
	assert.equal(formatWordWan(29999), "2万");
	assert.equal(formatWordWan(20000), "2万");
	assert.equal(formatWordWan(19999), "1万");
	assert.equal(formatWordWan(10000), "1万");
	assert.equal(formatWordWan(9999), "0万");
	assert.equal(formatWordWan(0), "0万");
	assert.equal(formatWordWan(Number.NaN), "0万");
});

test("formatWorkflowFilename：2.14盛世(A)3万,2", () => {
	assert.equal(
		formatWorkflowFilename({ baseTitle: "2.14盛世", rating: 4, wordCount: 33000, highlightCount: 2 }),
		"2.14盛世(A)3万,2",
	);
	assert.equal(
		formatWorkflowFilename({ baseTitle: "2.14盛世", rating: 6, wordCount: 33000, highlightCount: 2 }),
		"2.14盛世(S)3万,2",
	);
	assert.equal(
		formatWorkflowFilename({ baseTitle: "2.14盛世", rating: 5, wordCount: 33000, highlightCount: 0 }),
		"2.14盛世(S)3万,0",
	);
	assert.equal(
		formatWorkflowFilename({ baseTitle: "短记", rating: 0, wordCount: 8500, highlightCount: 1 }),
		"短记0万,1",
	);
	assert.equal(
		formatWorkflowFilename({ baseTitle: "两万线的记录", rating: 3, wordCount: 29999, highlightCount: 4 }),
		"两万线的记录(B)2万,4",
	);
});

test("stripWorkflowSuffix：重复整理不叠后缀，标题里的日期与数字不动", () => {
	assert.equal(stripWorkflowSuffix("2.14盛世(A)3万,2"), "2.14盛世");
	assert.equal(stripWorkflowSuffix("2.14盛世（S）12万,0"), "2.14盛世");
	assert.equal(stripWorkflowSuffix("短记0万,1"), "短记");
	assert.equal(stripWorkflowSuffix("旧稿8500字,1"), "旧稿");
	assert.equal(stripWorkflowSuffix("2.14盛世(A),2"), "2.14盛世");
	assert.equal(stripWorkflowSuffix("2.14盛世(A)3万"), "2.14盛世");
	assert.equal(stripWorkflowSuffix("2.14盛世"), "2.14盛世");
	assert.equal(
		formatWorkflowFilename({ baseTitle: "2.14盛世(A)3万,2", rating: 6, wordCount: 35000, highlightCount: 3 }),
		"2.14盛世(S)3万,3",
	);
});

test("normalizeKeyword：补默认标签根、保留自定义根、去重", () => {
	assert.equal(normalizeKeyword("内阁制"), "关键词/内阁制");
	assert.equal(normalizeKeyword("#关键词/内阁制"), "关键词/内阁制");
	assert.equal(normalizeKeyword(" #其他/宪法 "), "其他/宪法");
	assert.equal(normalizeKeyword("  "), "");
	assert.equal(normalizeKeyword("a b", "文章"), "文章/a-b");
});

test("upsertWorkflowHead：插入文档首、幂等更新、清空移除", () => {
	const head1 = { summary: "讲内阁制的起源", keywords: ["内阁制", "关键词/英国"] };
	const body0 = "## 正文\n\n第一段。";
	const once = upsertWorkflowHead(body0, head1);
	assert.ok(once.startsWith("# 内容总结：讲内阁制的起源\n\n关键词：\n#关键词/内阁制 #关键词/英国\n\n## 正文"));
	assert.equal(upsertWorkflowHead(once, head1), once, "同内容重复写入必须幂等");

	const changed = upsertWorkflowHead(once, { summary: "改了总结", keywords: ["其他/制度"] });
	assert.ok(changed.startsWith("# 内容总结：改了总结\n\n关键词：\n#其他/制度\n\n## 正文"));
	assert.equal(changed.includes("内阁制的起源"), false);
	assert.equal(changed.includes("讲内阁制的起源"), false);

	const removed = upsertWorkflowHead(changed, { summary: "", keywords: [] });
	assert.equal(removed, body0, "清空后还原原文");
});

test("upsertWorkflowContent：frontmatter 原样保留，只改正文", () => {
	const raw = "---\n评分: 4\ntags:\n  - 测试\n---\n# 旧标题\n\n正文\n";
	const next = upsertWorkflowContent(raw, { summary: "总结一句", keywords: ["内阁制"] });
	assert.ok(next.startsWith("---\n评分: 4\ntags:\n  - 测试\n---\n# 内容总结：总结一句\n\n关键词：\n#关键词/内阁制\n\n# 旧标题"));
});

test("readWorkflowHead：读回总结与行内关键词；兼容同行标签", () => {
	const body = "# 内容总结：讲内阁制\n\n关键词：\n#关键词/内阁制 #关键词/英国\n\n正文";
	assert.deepEqual(readWorkflowHead(body), {
		summary: "讲内阁制",
		keywords: ["关键词/内阁制", "关键词/英国"],
		found: true,
	});
	assert.deepEqual(readWorkflowHead("关键词：#关键词/内阁制\n\n其他"), {
		summary: "",
		keywords: ["关键词/内阁制"],
		found: true,
	});
	// 关键词同行写法也能读回
	assert.deepEqual(readWorkflowHead("# 内容总结：甲\n\n关键词：#关键词/甲"), {
		summary: "甲",
		keywords: ["关键词/甲"],
		found: true,
	});
	// 无总结、仅关键词块的写法：可读回，重复写入幂等
	const kwOnly = upsertWorkflowHead("正文", { summary: "", keywords: ["内阁制"] });
	assert.equal(kwOnly.startsWith("关键词：\n#关键词/内阁制"), true);
	assert.deepEqual(readWorkflowHead(kwOnly), { summary: "", keywords: ["关键词/内阁制"], found: true });
	assert.equal(upsertWorkflowHead(kwOnly, { summary: "", keywords: ["内阁制"] }), kwOnly);
});

test("countHighlightBlocks / computeWorkflowStats：跳代码围栏、剥 frontmatter 与总结块", () => {
	const raw = [
		"---",
		"评分: 4",
		"---",
		"# 内容总结：这篇总结也会被从字数里剥掉",
		"",
		"关键词：",
		"#关键词/内阁制",
		"",
		"> [!highlight] 标题",
		"> 一块内容",
		"> ^hl-aaa",
		"",
		"```md",
		"> [!highlight] 示例里的不算",
		"> ^hl-bbb",
		"```",
		"",
		"> [!highlight] 第二块",
		"> 内容",
		"> ^hl-ccc",
		"正文".repeat(100),
	].join("\n");
	assert.equal(countHighlightBlocks(raw), 2);
	const stats = computeWorkflowStats(raw);
	assert.equal(stats.highlightCount, 2);
	// 总结块文字（含「内容总结」「这篇总结也会被从字数里剥掉」等）不应计入
	const pure = computeWorkflowStats("正文".repeat(100));
	assert.equal(pure.wordCount, 200);
	const withHead = upsertWorkflowContent("正文".repeat(100), {
		summary: "这段总结文字很长很长很长很长绝对不该算进正文字数",
		keywords: ["内阁制", "英国"],
	});
	assert.equal(computeWorkflowStats(withHead).wordCount, pure.wordCount);
	assert.ok(stats.wordCount > 200);
});

test("splitFrontmatterText / stripWorkflowHeadBlock：边界不误伤", () => {
	assert.deepEqual(splitFrontmatterText("没有属性\n正文"), { frontmatter: "", body: "没有属性\n正文" });
	const b = "关键词：\n#关键词/甲\n\n正文\n";
	assert.equal(stripWorkflowHeadBlock(b), "正文\n");
	assert.equal(buildWorkflowHeadLines("", []).length, 0);
});