import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
    analyzeOutlineDuplicates,
    formatOutlineDupReport,
    parseHeadingEntries,
    stripHeadingNumbering,
} from "../modules/outline/outline-dup-check.ts";

test("类成书体检：解析标题带行号，跳过 frontmatter / 围栏 / 空标题", () => {
    const md = [
        "---",
        "title: 甲",
        "---",
        "# 第一章 起因",
        "```md",
        "# 代码标题不算",
        "```",
        "## 1.1 人物设定 ##",
        "### ",
        "#### 结尾",
    ].join("\r\n");
    const heads = parseHeadingEntries("a.md", md);
    assert.deepEqual(
        heads.map((h) => ({ level: h.level, text: h.text, line: h.line })),
        [
            { level: 1, text: "第一章 起因", line: 3 },
            { level: 2, text: "1.1 人物设定", line: 7 },
            { level: 4, text: "结尾", line: 9 },
        ],
    );
    assert.equal(heads[1].core, "人物设定");
});

test("类成书体检：去掉常见章节序号前缀", () => {
    assert.equal(stripHeadingNumbering("第3章 人物设定"), "人物设定");
    assert.equal(stripHeadingNumbering("第 12 节：核心冲突"), "核心冲突");
    assert.equal(stripHeadingNumbering("1.2.3 伏笔回收"), "伏笔回收");
    assert.equal(stripHeadingNumbering("3、人物弧线"), "人物弧线");
    assert.equal(stripHeadingNumbering("三、时间线"), "时间线");
    assert.equal(stripHeadingNumbering("（2）世界观"), "世界观");
    assert.equal(stripHeadingNumbering("Chapter 4: 结尾"), "结尾");
    assert.equal(stripHeadingNumbering("2026年计划"), "2026年计划");
});

test("类成书体检：跨篇同名 / 相似标题成组，并认出整篇结构相近", () => {
    const docs = [
        {
            file: "书/第一章.md",
            markdown: "# 第1章 起因\n## 人物设定\n正文不会进报告\n## 核心冲突\n## 伏笔安排\n",
        },
        {
            file: "书/第二章.md",
            markdown: "# 第2章 承接\n## 1. 人物设定\n## 核心冲突\n## 伏笔安排表\n",
        },
    ];
    const report = analyzeOutlineDuplicates(docs);
    assert.equal(report.fileCount, 2);
    assert.equal(report.headingCount, 6);
    assert.equal(report.skippedCount, 2); // 「起因」「承接」只有 2 字
    assert.equal(report.findings.length, 3);

    const exact = report.findings.filter((f) => f.kind === "exact");
    assert.equal(exact.length, 2);
    assert.deepEqual(exact.map((f) => f.title).sort(), ["人物设定", "核心冲突"].sort());
    for (const f of exact) {
        assert.equal(f.occurrences.length, 2);
        assert.deepEqual(f.occurrences.map((o) => o.file), ["书/第一章.md", "书/第二章.md"]);
    }

    const similar = report.findings.find((f) => f.kind === "similar")!;
    assert.ok(similar);
    assert.equal(similar.occurrences.length, 2);
    assert.ok(similar.score >= 0.72, String(similar.score));

    assert.equal(report.pairs.length, 1);
    const pair = report.pairs[0];
    assert.equal(pair.matched, 3);
    assert.equal(pair.ratio, 1);
    assert.equal(pair.countA, 3);
    assert.equal(pair.countB, 3);

    const text = formatOutlineDupReport("书", report, true);
    assert.match(text, /范围：书（含子文件夹）/);
    assert.match(text, /整篇结构相近/);
    assert.match(text, /人物设定/);
    assert.equal(text.includes("正文不会进报告"), false);
});

test("类成书体检：同名组可吸收相近标题，标为同名/相近", () => {
    const report = analyzeOutlineDuplicates([
        { file: "a.md", markdown: "## 人物设定\n" },
        { file: "b.md", markdown: "## 人物设定\n" },
        { file: "c.md", markdown: "## 人物设定表\n" },
    ]);
    assert.equal(report.findings.length, 1);
    const f = report.findings[0];
    assert.equal(f.kind, "mixed");
    assert.equal(f.occurrences.length, 3);
    assert.deepEqual(f.occurrences.map((o) => o.file), ["a.md", "b.md", "c.md"]);
});

test("类成书体检：单篇内重复、过短、纯编号与通用结构标题不刷屏", () => {
    const report = analyzeOutlineDuplicates([
        {
            file: "a.md",
            markdown: "## 人物设定\n## 人物设定\n## 目录\n## 前言\n## 小结\n## 冲突\n## 第1章\n",
        },
        {
            file: "b.md",
            markdown: "## 人物设定\n## 目录\n## 前言\n## 小结\n## 冲突\n## 第2章\n",
        },
    ]);
    // 只有「人物设定」跨篇同名；单篇内的第二次出现不增组
    assert.equal(report.findings.length, 1);
    assert.equal(report.findings[0].title, "人物设定");
    assert.equal(report.findings[0].occurrences.length, 2);
    assert.equal(report.headingCount, 2); // a.md / b.md 各 1 个有效标题
    assert.ok(report.skippedCount >= 9);
    assert.equal(report.pairs.length, 0);
});

test("类成书体检：两篇各 2 个标题全重合也提示结构相近；2/5 则不提示", () => {
    const mini = analyzeOutlineDuplicates([
        { file: "x/a.md", markdown: "## 人物设定\n## 核心冲突\n" },
        { file: "x/b.md", markdown: "## 人物设定\n## 核心冲突\n" },
    ]);
    assert.equal(mini.pairs.length, 1);
    assert.equal(mini.pairs[0].ratio, 1);

    const spread = analyzeOutlineDuplicates([
        { file: "y/a.md", markdown: "## 人物设定\n## 核心冲突\n## 开篇场景\n## 伏笔清单\n## 道具系统\n" },
        { file: "y/b.md", markdown: "## 人物设定\n## 核心冲突\n## 结尾反转\n## 地理设定\n## 势力分布\n" },
    ]);
    assert.equal(spread.findings.length, 2);
    assert.equal(spread.pairs.length, 0);
});

test("类成书体检：空范围与无重复时报告可读", () => {
    const empty = analyzeOutlineDuplicates([]);
    assert.equal(empty.findings.length, 0);
    assert.equal(empty.pairs.length, 0);
    const text = formatOutlineDupReport("库根目录", empty, false);
    assert.match(text, /范围：库根目录（仅当前层）/);
    assert.match(text, /未发现跨篇同名或高度相似的标题/);

    const single = analyzeOutlineDuplicates([{ file: "only.md", markdown: "# 甲\n## 人物设定\n" }]);
    assert.equal(single.findings.length, 0);
    assert.equal(single.pairs.length, 0);
});
