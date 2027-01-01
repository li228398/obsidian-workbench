// 标签树 v3 模型单测：锁死 X/Z/W/直属口径、字数格式与父节点去重（豆包工作 2027-01-01）

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  buildTagTreeModel,
  collectAncestors,
  countNoteChars,
  flattenSkipRoots,
  formatCount,
  formatRatio,
  formatWordCount,
  normalizeIgnoreRule,
  outsideTags,
  renameTagRules,
  sortTagNodes,
  type TagFileInput,
} from "../modules/changelog/ports/01/core/tag-tree-model.ts";

function f(path: string, tags: string[], words: number): TagFileInput {
  return { path, basename: path.replace(/\.md$/, ""), tags, words };
}

const SAMPLE: TagFileInput[] = [
  f("a.md", ["联邦制/德国", "历史"], 100),
  f("b.md", ["联邦制/德国", "联邦制/美国"], 200),
  f("c.md", ["联邦制"], 50),
  f("d.md", [], 30),
  f("e.md", ["高亮块/摘录"], 40),
];

test("formatWordCount：不足 1w 绝不用 w，也不出现 k", () => {
  assert.equal(formatWordCount(0), "0");
  assert.equal(formatWordCount(999), "999");
  assert.equal(formatWordCount(1000), "1000");
  assert.equal(formatWordCount(3820), "3820");
  assert.equal(formatWordCount(9400), "9400");
  assert.equal(formatWordCount(9999), "9999");
  assert.equal(formatWordCount(10000), "1.00w");
  assert.equal(formatWordCount(15300), "1.53w");
  assert.equal(formatWordCount(124000), "12.40w");
});

test("formatRatio / formatCount：X=Z 省 Z，>=1w 压缩为 w，其余整数", () => {
  assert.equal(formatRatio(42, 42), "42");
  assert.equal(formatRatio(42, 51), "42/51");
  assert.equal(formatRatio(666, 908), "666/908");
  assert.equal(formatCount(9999), "9999");
  assert.equal(formatCount(12000), "1.20w");
  assert.equal(formatRatio(12000, 15000), "1.20w/1.50w");
});

test("countNoteChars：去 frontmatter 与纯空白，含标题与代码块内容", () => {
  const text = "---\ntags: [a]\nwords: 999\naliases: [x, y]\n---\n# 标题\n\n正文\n```ts\nconst a = 1;\n```\n";
  // 去掉 frontmatter 与空白后：# 标 题 正 文 ```ts consta=1; ``` → 非空白字符数
  assert.equal(countNoteChars("---\ntags: [a]\n---\n# 标题\n\n正文"), 5);
  assert.ok(countNoteChars(text) > 7);
  assert.equal(countNoteChars("a b\nc"), 3);
});

test("buildTagTreeModel：X/Z/W/直属口径与跨分支字数去重", () => {
  const m = buildTagTreeModel(SAMPLE, { ignoreRoots: ["高亮块*"] });
  assert.equal(m.totalFiles, 5);
  assert.equal(m.taggedX, 3);
  assert.equal(m.taggedZ, 5);
  assert.equal(m.taggedWords, 350);
  assert.equal(m.untaggedX, 2); // d 无标签 + e 仅带被忽略的高亮块前缀
  assert.equal(m.untaggedWords, 70);
  assert.equal(m.excludedFiles.length, 1);
  assert.equal(m.taggedX + m.untaggedX, m.totalFiles); // 每篇 md 都能在树里被看到

  const fed = m.allNodes.get("联邦制");
  assert.ok(fed);
  assert.equal(fed.direct, 1);
  assert.equal(fed.directFiles[0].path, "c.md");
  assert.equal(fed.x, 3); // a/b/c 去重
  assert.equal(fed.z, 4); // c + 德国 2 + 美国 1
  assert.equal(fed.words, 350); // a/b 跨兄弟分支不重复计入父节点
  assert.equal(fed.directWords, 50);

  const ger = m.allNodes.get("联邦制/德国");
  assert.ok(ger);
  assert.equal(ger.x, 2);
  assert.equal(ger.z, 2); // 叶子 X=Z
  assert.equal(ger.words, 300);
  assert.equal(ger.depth, 2);

  const his = m.allNodes.get("历史");
  assert.ok(his);
  assert.equal(his.x, 1);
  assert.equal(his.z, 1);
  assert.equal(his.words, 100);
});

test("buildTagTreeModel：自动补全中间层，直属为 0 但 X 含子孙", () => {
  const m = buildTagTreeModel([f("x.md", ["联邦制/德国/普鲁士"], 88)]);
  const fed = m.allNodes.get("联邦制");
  const ger = m.allNodes.get("联邦制/德国");
  const pru = m.allNodes.get("联邦制/德国/普鲁士");
  assert.ok(fed && ger && pru);
  assert.equal(fed.direct, 0);
  assert.equal(ger.direct, 0);
  assert.equal(fed.x, 1);
  assert.equal(fed.z, 1);
  assert.equal(fed.words, 88);
  assert.equal(pru.direct, 1);
  assert.equal(fed.x <= fed.z, true);
});

test("buildTagTreeModel：同一文件同时写父标签与子标签时，直属分别计入、Z 计两次、X 去重", () => {
  const m = buildTagTreeModel([f("both.md", ["联邦制", "联邦制/德国"], 120)]);
  const fed = m.allNodes.get("联邦制");
  const ger = m.allNodes.get("联邦制/德国");
  assert.ok(fed && ger);
  assert.equal(fed.direct, 1);
  assert.equal(fed.x, 1);
  assert.equal(fed.z, 2);
  assert.equal(fed.words, 120);
  assert.equal(m.taggedZ, 2);
});

test("忽略规则：星号后缀按前缀忽略（高亮块/xx、高亮块摘录都命中），其它前缀不误伤", () => {
  assert.equal(normalizeIgnoreRule(" #高亮块* "), "高亮块*");
  assert.equal(normalizeIgnoreRule("高亮块"), "高亮块");
  assert.equal(normalizeIgnoreRule("高*亮"), "");
  assert.equal(normalizeIgnoreRule("高亮块**"), "");
  assert.equal(normalizeIgnoreRule("*"), "");
  const m = buildTagTreeModel(
    [
      f("a.md", ["高亮块/摘录"], 10),
      f("b.md", ["高亮块摘录"], 10),
      f("c.md", ["联邦制"], 10),
    ],
    { ignoreRoots: ["高亮块*"] },
  );
  assert.equal(m.allNodes.size, 1);
  assert.equal(m.allNodes.has("联邦制"), true);
  assert.equal(m.untaggedX, 2);
  assert.equal(m.taggedX, 1);
  assert.equal(m.totalFiles, 3);
});

test("忽略规则：不带星号只隐藏该标签与下级，同前缀的另一个根不被误伤", () => {
  const m = buildTagTreeModel(
    [
      f("a.md", ["日常"], 10),
      f("b.md", ["日常/记录"], 10),
      f("c.md", ["日常记录"], 10),
    ],
    { ignoreRoots: ["日常"] },
  );
  assert.equal(m.allNodes.has("日常"), false);
  assert.equal(m.allNodes.has("日常/记录"), false);
  assert.equal(m.allNodes.has("日常记录"), true);
  assert.equal(m.untaggedX, 2);
  assert.equal(m.taggedX, 1);
});

test("outsideTags：支持传入忽略列表，忽略标签不会进入第三行标签或跨标签判断", () => {
  const file = f("z.md", ["联邦制/德国", "历史", "高亮块摘录"], 1);
  assert.deepEqual(outsideTags(file, "联邦制"), ["历史", "高亮块摘录"]);
  assert.deepEqual(outsideTags(file, "联邦制", ["高亮块*"]), ["历史"]);
});

test("renameTagRules：标签改名后同步忽略 / 去一级规则（含子路径与末尾星号）", () => {
  assert.deepEqual(renameTagRules(["高亮块*", "联邦制", "历史"], "高亮块", "摘录"), [
    "摘录*",
    "联邦制",
    "历史",
  ]);
  assert.deepEqual(renameTagRules(["联邦制", "联邦制*", "领域/联邦制/德国"], "联邦制", "政体"), [
    "政体",
    "政体*",
    "领域/联邦制/德国",
  ]);
  assert.deepEqual(renameTagRules(["关键词"], "领域", "学科"), ["关键词"]);
});

test("flattenSkipRoots：无直属的跳根被提升，有直属或无子节点保留", () => {
  const m = buildTagTreeModel([
    f("x.md", ["领域/子类"], 10),
    f("y.md", ["领域"], 5),
  ]);
  const skip = flattenSkipRoots(m.roots, ["领域"]);
  assert.equal(skip[0].full, "领域"); // 有直属，不提升
  const m2 = buildTagTreeModel([f("x.md", ["领域/子类"], 10)]);
  const skip2 = flattenSkipRoots(m2.roots, ["领域"]);
  assert.equal(skip2[0].full, "领域/子类");
});

test("outsideTags / collectAncestors / sortTagNodes", () => {
  const file = f("z.md", ["联邦制/德国", "历史", "方法"], 1);
  assert.deepEqual(outsideTags(file, "联邦制"), ["历史", "方法"]);
  assert.deepEqual(outsideTags(file, "联邦制/德国"), ["历史", "方法"]);
  assert.deepEqual(collectAncestors("联邦制/德国/普鲁士"), [
    "联邦制",
    "联邦制/德国",
    "联邦制/德国/普鲁士",
  ]);
  const m = buildTagTreeModel([
    f("a.md", ["甲"], 5),
    f("b.md", ["乙"], 500),
    f("c.md", ["乙"], 500),
  ]);
  assert.deepEqual(sortTagNodes(m.roots, "name").map((n) => n.full), ["甲", "乙"]);
  assert.deepEqual(sortTagNodes(m.roots, "files").map((n) => n.full), ["乙", "甲"]);
  assert.deepEqual(sortTagNodes(m.roots, "words").map((n) => n.full), ["乙", "甲"]);
});
