// M1-2 单测：标题切段与字数口径 / 视图注册守卫
// 只测纯逻辑，不 import obsidian。

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  attachHeadingWords,
  countWords,
  longestHeadings,
  parseHeadings,
  stripCodeFences,
  stripFrontmatter,
  summarize,
} from "../core/data/headings.ts";
import { ViewRegistry, isValidNewViewId } from "../core/views/registrar.ts";

test("frontmatter 只剥文件开头的块", () => {
  const text = "---\ntitle: x\n---\n正文";
  assert.equal(stripFrontmatter(text), "正文");
  assert.equal(stripFrontmatter("正文\n---\ntitle: x\n---"), "正文\n---\ntitle: x\n---");
});

test("代码块被清空但行号不变", () => {
  const text = "a\n```\n# 假标题\n```\nb";
  const out = stripCodeFences(text);
  assert.equal(out.split("\n").length, 5);
  assert.ok(!out.includes("假标题"));
});

test("字数口径：中文按字、英文数字按词、标点不算", () => {
  assert.equal(countWords("中文"), 2);
  assert.equal(countWords("hello world"), 2);
  assert.equal(countWords("中文abc123"), 3); // 中文2 + 连续字母数字算1个词
  assert.equal(countWords("，。！？ 　"), 0);
  assert.equal(countWords("混合：中文 + React 19"), 6); // 混合2 + 中文2 + React1 + 19(1)
});

test("标题解析：跳过代码块内的 #，保留行号", () => {
  const rows = parseHeadings("# 一\n\n```\n# 假\n```\n\n## 二", "a.md");
  assert.deepEqual(rows.map((r) => [r.level, r.text, r.line]), [
    [1, "一", 1],
    [2, "二", 7],
  ]);
});

test("切段字数：各标题只算直属段落，子节不重复计，标题行不算", () => {
  const text = [
    "开头两句。",     // 1: preamble
    "# 一",           // 2
    "三个字。",        // 3
    "## 一甲",        // 4
    "两字",           // 5
    "# 二",           // 6
    "四五六七",        // 7
  ].join("\n");
  const { rows, preamble } = attachHeadingWords(text, "a.md");
  assert.equal(preamble, 4); // 开头两句。= 4 字
  assert.deepEqual(rows.map((r) => [r.text, r.words]), [
    ["一", 3],
    ["一甲", 2],
    ["二", 4],
  ]);
});

test("汇总：按级别计数与平均值", () => {
  const rows = [
    { level: 1, text: "a", words: 10, line: 1, file: "x" },
    { level: 1, text: "b", words: 20, line: 5, file: "x" },
    { level: 2, text: "c", words: 4, line: 9, file: "y" },
  ];
  const s = summarize(rows, 2);
  assert.equal(s.files, 2);
  assert.equal(s.headings, 3);
  assert.equal(s.words, 34);
  assert.deepEqual(s.byLevel, [
    { level: 1, count: 2, words: 30, avg: 15 },
    { level: 2, count: 1, words: 4, avg: 4 },
  ]);
});

test("最长标题：降序取前 n，不改原数组", () => {
  const rows = [
    { level: 1, text: "a", words: 1, line: 1, file: "x" },
    { level: 1, text: "b", words: 9, line: 2, file: "x" },
    { level: 1, text: "c", words: 5, line: 3, file: "x" },
  ];
  assert.deepEqual(longestHeadings(rows, 2).map((r) => r.text), ["b", "c"]);
  assert.equal(rows[0]!.text, "a");
});

test("视图注册：51 个旧 id 直接放行", () => {
  const reg = new ViewRegistry();
  reg.register("heading-word-count", () => ({}), "大纲字数");
  reg.register("vault-changelog-home", () => ({}));
  assert.equal(reg.ids().length, 2);
  assert.deepEqual(reg.stats(), { legacy: 2, added: 0 });
});

test("视图注册：新 id 必须是 workbench-<模块>-<功能>", () => {
  assert.equal(isValidNewViewId("workbench-outline-quick"), true);
  assert.equal(isValidNewViewId("workbench-ghost-quick"), false);
  assert.equal(isValidNewViewId("workbench-changelog"), false);
  const reg = new ViewRegistry();
  assert.throws(() => reg.register("workbench-ghost-x", () => ({})), /不合规/);
  reg.register("workbench-outline-quick", () => ({}));
  assert.deepEqual(reg.stats(), { legacy: 0, added: 1 });
});

test("视图注册：同一 id 不许注册两次（否则菜单出现两份）", () => {
  const reg = new ViewRegistry();
  reg.register("heading-word-count", () => ({}));
  assert.throws(() => reg.register("heading-word-count", () => ({})), /重复注册/);
});

test("视图注册：factory 必须是函数", () => {
  const reg = new ViewRegistry();
  assert.throws(() => reg.register("heading-word-count", "nope" as never), /factory 不是函数/);
});
