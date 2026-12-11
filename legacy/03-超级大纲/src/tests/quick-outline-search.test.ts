/** 快速大纲搜索：纯算法护栏（匹配口径 / 排序 / 节范围 / 字数） */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
    buildQuickHeadings,
    MAX_QUICK_RESULTS,
    parseQuickQuery,
    searchQuickHeadings,
    SECTION_END_OF_FILE,
    sectionWordCount,
    splitHighlight,
} from "../quick-outline-search-core";

const source = {
    filePath: "笔记/2026/知识管理.md",
    headings: [
        { heading: "总纲", level: 1, line: 0 },
        { heading: "摘要", level: 2, line: 5 },
        { heading: "摘要与总结", level: 2, line: 10 },
        { heading: "小结", level: 3, line: 12 },
        { heading: "附录", level: 1, line: 20 },
    ],
};

test("建索引：H1~H6 全收，节范围止于下一个同级或更高级标题", () => {
    const entries = buildQuickHeadings([source]);
    assert.equal(entries.length, 5);
    assert.deepEqual(
        entries.map((h) => [h.original, h.level, h.startLine, h.endLine]),
        [
            ["总纲", 1, 0, 19],
            ["摘要", 2, 5, 9],
            ["摘要与总结", 2, 10, 19],
            ["小结", 3, 12, 19],
            ["附录", 1, 20, SECTION_END_OF_FILE],
        ]
    );
    // 查重索引会过滤短标题与 H4+，这个索引不会
    assert.ok(entries.some((h) => h.original.length < 5));
});

test("命中排序：完全同名 → 前缀 → 包含 → 仅文件名；空查询不返回全部", () => {
    const entries = buildQuickHeadings([
        source,
        {
            filePath: "别的/读书笔记.md",
            headings: [
                { heading: "某文件的摘要", level: 3, line: 2 },
                { heading: "2026 年计划", level: 1, line: 0 },
            ],
        },
    ]);
    const byTitle = searchQuickHeadings(entries, parseQuickQuery("摘要"));
    assert.deepEqual(byTitle.map((h) => h.original), [
        "摘要",
        "摘要与总结",
        "某文件的摘要",
    ]);

    // 标题没命中，但文件名含 "知识管理" → 仍可找到该文件下的大纲
    const byPath = searchQuickHeadings(entries, parseQuickQuery("知识管理"));
    assert.ok(byPath.length > 0);
    assert.ok(byPath.every((h) => h.filePath.includes("知识管理")));

    assert.deepEqual(searchQuickHeadings(entries, parseQuickQuery("")), []);
    assert.deepEqual(searchQuickHeadings(entries, parseQuickQuery("   ")), []);

    // 多词是 AND，不是 OR
    assert.deepEqual(searchQuickHeadings(entries, parseQuickQuery("摘要 不存在")), []);
});

test("结果上限固定 200，避免长列表拖慢输入", () => {
    const many = buildQuickHeadings([
        {
            filePath: "大库.md",
            headings: Array.from({ length: MAX_QUICK_RESULTS + 50 }, (_, i) => ({
                heading: `摘要 ${i}`,
                level: 2,
                line: i * 3,
            })),
        },
    ]);
    assert.equal(searchQuickHeadings(many, parseQuickQuery("摘要")).length, MAX_QUICK_RESULTS);
});

test("高亮切片按原文字面匹配，不把归一化后的标点删掉", () => {
    assert.deepEqual(splitHighlight("摘要与总结", ["摘要"]), [
        { text: "摘要", hit: true },
        { text: "与总结", hit: false },
    ]);
    assert.deepEqual(splitHighlight("无命中", ["摘要"]), [{ text: "无命中", hit: false }]);
});

test("字数：标题行自身不计，末行按文件实际行数 clamp，口径同 word-count-core", () => {
    const lines = ["## 摘要", "中文十二个字", "english words here", "---"];
    // 中文 6 + 英文 3 = 9；标题行与分隔线均不计入（分隔线由调用方 range 排除）
    assert.equal(sectionWordCount(lines, 0, 2), 9);
    assert.equal(sectionWordCount(lines, 0, SECTION_END_OF_FILE), 9);
    assert.equal(sectionWordCount(lines, 3, SECTION_END_OF_FILE), 0);
});

test("归一化查询：全角标点与大小写不影响命中", () => {
    const entries = buildQuickHeadings([
        { filePath: "A.md", headings: [{ heading: "ＡＢＣ 摘要", level: 1, line: 0 }] },
    ]);
    assert.equal(searchQuickHeadings(entries, parseQuickQuery("abc 摘要")).length, 1);
});
