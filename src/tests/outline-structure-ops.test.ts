// 大纲结构工作台 · 纯逻辑单测（2026-12-18）
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  defaultCollapsedLines,
  descendantCount,
  duplicateTitleLines,
  hasChildNodes,
  moveSection,
  nudgeSection,
  outlineToMarkdown,
  parseOutline,
  setHeadingLevels,
  setHeadingLevelsTo,
  visibleOutlineLines,
} from "../core/views/outline-structure-ops.ts";

const DOC = [
  "# 第一章",
  "开场文字。",
  "",
  "## 第一节",
  "正文一。",
  "",
  "### 小节 A",
  "小节正文。",
  "",
  "## 第二节",
  "正文二。",
].join("\n");

test("parseOutline：虚拟编号 1 / 1.1 / 1.1.1 / 2，并带每节字数", () => {
  const nodes = parseOutline(DOC.split("\n"));
  assert.deepEqual(
    nodes.map((n) => [n.number, n.level, n.text, n.depth]),
    [
      ["1", 1, "第一章", 0],
      ["1.1", 2, "第一节", 1],
      ["1.1.1", 3, "小节 A", 2],
      ["1.2", 2, "第二节", 1],
    ],
  );
  assert.ok(nodes[0]!.selfCount > 0);
  assert.equal(nodes[1]!.endLine, 9); // 第一节止于「## 第二节」
  assert.equal(nodes[0]!.endLine, 11); // 第一章到文末
});

test("parseOutline：超过三级显示 1.H4，不出现超长编号", () => {
  const doc = ["# A", "## B", "### C", "#### D", "##### E", "###### F"].join("\n");
  const nodes = parseOutline(doc.split("\n"));
  assert.deepEqual(
    nodes.map((n) => n.number),
    ["1", "1.1", "1.1.1", "1.H4", "1.H5", "1.H6"],
  );
});

test("setHeadingLevels：只改选中标题的 # 数并夹在 1~6", () => {
  const next = setHeadingLevels(DOC, [3, 6], -1); // 第一节 H2→H1，小节 A H3→H2
  const nodes = parseOutline(next.split("\n"));
  assert.equal(nodes[1]!.level, 1);
  assert.equal(nodes[2]!.level, 2);
  assert.equal(nodes[0]!.level, 1);
  const max = setHeadingLevels("# A\n###### F", [0, 1], 1);
  assert.deepEqual(parseOutline(max.split("\n")).map((n) => n.level), [2, 6]);
});

test("moveSection：整节（含子节）移动；不能拖进自己的子节", () => {
  const moved = moveSection(DOC, 3, 0, "before"); // 把第一节（含小节 A）移到最前
  const nodes = parseOutline(moved.split("\n"));
  assert.deepEqual(
    nodes.map((n) => n.text),
    ["第一节", "小节 A", "第一章", "第二节"],
  );
  // 目标在自己的子树内：原样返回
  assert.equal(moveSection(DOC, 0, 3, "before"), DOC);
  // 拖到第二节之后
  const after = moveSection(DOC, 3, 9, "after");
  const afterNodes = parseOutline(after.split("\n"));
  assert.deepEqual(
    afterNodes.map((n) => n.text),
    ["第一章", "第二节", "第一节", "小节 A"],
  );
});

test("nudgeSection：同级上移/下移；无同级原样返回", () => {
  const down = nudgeSection(DOC, 3, 1); // 第一节与第二节换位
  const nodes = parseOutline(down.split("\n"));
  assert.deepEqual(
    nodes.map((n) => n.text),
    ["第一章", "第二节", "第一节", "小节 A"],
  );
  assert.equal(nudgeSection(DOC, 0, -1), DOC);
  assert.equal(nudgeSection(DOC, 9, 1), DOC);
});

test("outlineToMarkdown：嵌套列表含编号与字数", () => {
  const md = outlineToMarkdown(parseOutline(DOC.split("\n")), false);
  assert.equal(md, ["- 1 第一章", "  - 1.1 第一节", "    - 1.1.1 小节 A", "  - 1.2 第二节"].join("\n"));
});

test("setHeadingLevelsTo：选中标题统一设为指定等级（多行一起）", () => {
  const next = setHeadingLevelsTo(DOC, [0, 3, 6, 9], 2);
  const nodes = parseOutline(next.split("\n"));
  assert.deepEqual(nodes.map((n) => n.level), [2, 2, 2, 2]);
  const six = setHeadingLevelsTo("## A", [0], 99);
  assert.ok(six.startsWith("###### "));
});

test("折叠：默认折叠 H3 以下（有子节的 H3/H4…），H1/H2 展开", () => {
  const nodes = parseOutline(DOC.split("\n"));
  // 文档：H1 > H2(有 H3 与同级 H2)；无 H3 子节，所以默认无折叠线
  assert.equal(defaultCollapsedLines(nodes).size, 0);
  const deep = parseOutline(
    ["# A", "## B", "### C", "#### D", "##### E", "## F"].join("\n").split("\n"),
  );
  assert.equal(hasChildNodes(deep, 0), true);
  assert.equal(hasChildNodes(deep, 2), true); // C 有子节 D
  assert.equal(hasChildNodes(deep, 4), false); // E 无子节
  const defs = defaultCollapsedLines(deep);
  // C(H3)、D(H4) 都有子节 → 默认折叠；其余无子节不生成折叠线
  assert.deepEqual([...defs].sort((a, b) => a - b), [2, 3]);
  const vis = visibleOutlineLines(deep, defs);
  assert.equal(vis.has(0), true);
  assert.equal(vis.has(1), true);
  assert.equal(vis.has(2), true);
  assert.equal(vis.has(3), false); // H4 被 C 折叠
  assert.equal(vis.has(4), false); // H5 被 C 折叠
  assert.equal(vis.has(5), true); // 下一个 H2 可见
});

test("visibleOutlineLines：展开折叠后恢复子节可见，多层折叠隐藏整棵子树", () => {
  const deep = parseOutline(["# A", "## B", "### C", "#### D", "##### E"].join("\n").split("\n"));
  assert.equal([...visibleOutlineLines(deep, new Set())].length, 5);
  assert.equal([...visibleOutlineLines(deep, new Set([0]))].join(","), "0");
  assert.equal([...visibleOutlineLines(deep, new Set([1]))].join(","), "0,1");
});

test("descendantCount：折叠时显示下辖子标题数量", () => {
  const deep = parseOutline(["# A", "## B", "### C", "#### D", "##### E", "## F"].join("\n").split("\n"));
  assert.equal(descendantCount(deep, 0), 5); // A 下 5 个
  assert.equal(descendantCount(deep, 1), 3); // B 下 C/D/E
  assert.equal(descendantCount(deep, 2), 2); // C 下 D/E
  assert.equal(descendantCount(deep, 4), 0); // E 无子节
  assert.equal(descendantCount(deep, 5), 0); // F 无子节
});

test("duplicateTitleLines：同名标题（忽略大小写/多余空白）标出", () => {
  const nodes = parseOutline(["## 重复", "正文", "##  重复 ", "正文"].join("\n").split("\n"));
  assert.equal(duplicateTitleLines(nodes).size, 2);
});