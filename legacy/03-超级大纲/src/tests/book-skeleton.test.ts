/**
 * 成书骨架（book-skeleton.ts）纯逻辑护栏（2026-12-07，V1 · 03-A）。
 *
 * 这层只出报告、不碰文件，但结论会直接驱动"这本书能不能排"的判断，
 * 所以把最容易漂的四处钉死：篇序解析、缺号/重号、跨篇同名、书稿目录缩进。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
    analyzeBookSkeleton,
    buildSkeletonMarkdown,
    parsePieceName,
    normalizeBookTitle,
    type BookPieceInput,
} from "../book-skeleton";

const piece = (name: string, headings: [string, number, number][], chars = 1000, path = `书/${name}.md`): BookPieceInput => ({
    path,
    name,
    // 测试里用 `# 标题` 的写法便于读数，喂给分析模块前要剥掉井号（metadataCache 里本来就没有）
    headings: headings.map(([text, level, line]) => ({ text: text.replace(/^#+\s*/, ""), level, line })),
    chars,
});

test("成书骨架：篇序解析认《》/空格/第N篇，不把年份当编号", () => {
    assert.deepEqual(parsePieceName("1《长夜》"), { order: 1, title: "长夜" });
    assert.deepEqual(parsePieceName("02 长夜"), { order: 2, title: "长夜" });
    assert.deepEqual(parsePieceName("第3篇 长夜"), { order: 3, title: "长夜" });
    assert.deepEqual(parsePieceName("4-长夜"), { order: 4, title: "长夜" });
    // 年份 / 索引说明这类不是篇序
    assert.equal(parsePieceName("2026 年总结").order, null);
    assert.equal(parsePieceName("长夜").order, null);
    // 篇名尾部的卷册标记不影响"同一本书"的判定
    assert.equal(normalizeBookTitle("长夜（上）"), normalizeBookTitle("长夜 下"));
});

test("成书骨架：篇序重号与缺号分别报，且都算硬伤", () => {
    const report = analyzeBookSkeleton([
        piece("1《长夜》", [["# 长夜", 1, 0]]),
        piece("2《长夜》", [["# 长夜", 1, 0]]),
        piece("2《长夜》", [["# 长夜", 1, 0]], 1000, "书/2《长夜》副本.md"),
        piece("4《长夜》", [["# 长夜", 1, 0]]),
    ]);
    const kinds = report.issues.map((i) => i.kind);
    assert.ok(kinds.includes("order-dup"));
    assert.ok(kinds.includes("order-gap"));
    const gap = report.issues.find((i) => i.kind === "order-gap");
    assert.match(gap?.detail ?? "", /缺 1 篇：3/);
    assert.equal(report.stats.must >= 2, true);
});

test("成书骨架：整篇无标题是硬伤，正文过短只是建议", () => {
    const report = analyzeBookSkeleton([
        piece("1《书》", [], 5000),
        piece("2《书》", [["# 书", 1, 0]], 10),
    ]);
    const noHeading = report.issues.find((i) => i.kind === "no-heading");
    assert.equal(noHeading?.severity, "must");
    const thin = report.issues.find((i) => i.kind === "thin-piece");
    assert.equal(thin?.severity, "hint");
    assert.match(thin?.detail ?? "", /只有 10 字/);
});

test("成书骨架：层级跳跃只报第一次，H1→H2 正常不报", () => {
    const bad = analyzeBookSkeleton([
        piece("1《书》", [["# 书", 1, 0], ["### 直接三级", 3, 5], ["#### 四级", 4, 9]]),
    ]);
    const skips = bad.issues.filter((i) => i.kind === "level-skip");
    assert.equal(skips.length, 1);
    assert.match(skips[0].detail, /H1 直接跳到 H3/);

    const ok = analyzeBookSkeleton([piece("1《书》", [["# 书", 1, 0], ["## 二级", 2, 3], ["### 三级", 3, 6]])]);
    assert.equal(ok.issues.some((i) => i.kind === "level-skip"), false);
});

test("成书骨架：跨篇同名章节会报，通用名（前言/小结）与篇内同名不报", () => {
    const report = analyzeBookSkeleton([
        piece("1《书》", [["# 书", 1, 0], ["## 前言", 2, 2], ["## 主角的第一次选择", 2, 8]]),
        piece("2《书》", [["# 书", 1, 0], ["## 前言", 2, 2], ["## 主角的第一次选择", 2, 8]]),
    ]);
    const dups = report.issues.filter((i) => i.kind === "dup-heading");
    assert.equal(dups.length, 1);
    assert.match(dups[0].detail, /主角的第一次选择/);
    assert.equal(dups[0].alsoIn?.length, 1);
});

test("成书骨架：书名漂移只提示，且上下卷不算漂移", () => {
    const same = analyzeBookSkeleton([
        piece("1《长夜》上", [["# 长夜", 1, 0]]),
        piece("2《长夜》下", [["# 长夜", 1, 0]]),
    ]);
    assert.equal(same.issues.some((i) => i.kind === "title-drift"), false);

    const drift = analyzeBookSkeleton([
        piece("1《长夜》", [["# 长夜", 1, 0]]),
        piece("2《白昼》", [["# 白昼", 1, 0]]),
    ]);
    const d = drift.issues.find((i) => i.kind === "title-drift");
    assert.equal(d?.severity, "hint");
    assert.match(d?.detail ?? "", /2 种写法/);
});

test("成书骨架：书稿目录按篇缩进，跳过篇名那条 H1，并标明只读", () => {
    const pieces = [
        piece("1《长夜》", [["# 长夜", 1, 0], ["## 第一章", 2, 4], ["### 一节", 3, 9]]),
        piece("2《长夜》", [["# 长夜", 1, 0], ["## 第二章", 2, 4]]),
    ];
    const report = analyzeBookSkeleton(pieces, "长夜");
    const md = report.markdown;
    assert.match(md, /^# 长夜/m);
    assert.match(md, /只读生成，未改动任何笔记/);
    assert.match(md, /1\. \*\*01《长夜》\*\*/);
    assert.match(md, /^ {3}- 第一章$/m);
    assert.match(md, /^ {6}- 一节$/m);
    assert.match(md, /2\. \*\*02《长夜》\*\*/);
    // 篇名那条 H1 不重复出现成目录项
    assert.equal(md.split("- 长夜").length - 1, 0);
});

test("成书骨架：buildSkeletonMarkdown 对无编号篇用位置序号补位", () => {
    const pieces = [piece("甲", [["# 甲", 1, 0], ["## 一节", 2, 3]], 500)];
    const md = buildSkeletonMarkdown(
        [{ path: pieces[0].path, name: "甲", order: null, title: "甲", headings: 2, chars: 500, issues: 0 }],
        pieces,
        { bookName: "", stats: { pieces: 1, headings: 2, chars: 500 } },
    );
    assert.match(md, /1\. \*\*01《甲》\*\*/);
    assert.match(md, /500 字/);
});
