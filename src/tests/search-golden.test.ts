// 检索语义金样（2026-12-21 · S-05）
// 固定语境：短语、同行/同段/同节、排除、标题、OR 与字段优先级，防止后续改动悄悄漂移。
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSearchQuery, evaluateSearchDoc, highlightTerms, type SearchDoc } from "../modules/changelog/search-console-core.ts";

const doc: SearchDoc = {
  path: "知识/记忆森林.md",
  basename: "记忆森林",
  mtime: 1700000000000,
  tags: ["#主题/记忆", "#计划引用"],
  headings: [
    { level: 1, heading: "记忆森林总览", line: 0 },
    { level: 2, heading: "冻土与树影", line: 2 },
  ],
  content: [
    "# 记忆森林总览",
    "",
    "复习是沿着河岸行走，冻土在清晨发出细小声响。",
    "树影落在手记上，memory forest 的香气很淡。",
    "",
    "## 冻土与树影",
    "",
    "大河田野需要耐心，复习需要节奏。",
    "冻土下面藏着种子。",
  ].join("\n"),
};

function matched(q: string, mode: "full" | "outline" = "full"): boolean {
  return evaluateSearchDoc(doc, parseSearchQuery(q), mode).matched;
}

test("标题命中：title 只认标题，any 同时看标题/正文", () => {
  assert.equal(matched("title:记忆森林"), true);
  assert.equal(matched("title:河岸"), false);
  assert.equal(matched("any:河岸"), true);
});

test("短语：引号内整体匹配，顺序错开不算", () => {
  assert.equal(matched('"记忆森林"'), true);
  assert.equal(matched('"森林记忆"'), false);
  assert.equal(matched('body:"森林 记忆"'), false);
});

test("同行 line：多个词必须在同一行", () => {
  assert.equal(matched('line:"复习 河岸"'), true);
  assert.equal(matched('line:"复习 种子"'), false, "复习与种子不在同一行");
});

test("同段 para：空行切段，同一段内即可", () => {
  assert.equal(matched('para:"复习 手记"'), true);
  assert.equal(matched('para:"复习 种子"'), true, "第二节正文同段");
  assert.equal(matched('para:"河岸 种子"'), false, "河岸在上一段，种子在下一节");
});

test("同节 section：按 markdown 标题切节，同节内即可", () => {
  assert.equal(matched('section:"大河田野 种子"'), true);
  assert.equal(matched('section:"河岸 种子"'), false, "分属两节");
});

test("排除：-词命中即整组失败，不影响其他 OR 组", () => {
  assert.equal(matched("记忆森林 -不存在的词"), true);
  assert.equal(matched("记忆森林 -种子"), false);
  assert.equal(matched("记忆森林 -种子 OR 大河田野"), true);
});

test("标签/路径/大纲模式：大纲不读正文", () => {
  assert.equal(matched("#计划引用"), true);
  assert.equal(matched("path:知识/记忆"), true);
  assert.equal(matched("h2:冻土"), true);
  assert.equal(matched("河岸"), true);
  assert.equal(matched("河岸", "outline"), false);
});

test("高亮词：短语与范围算子拆词输出，排除词不参与高亮", () => {
  const terms = highlightTerms(parseSearchQuery('para:"复习 种子" -河岸 "记忆森林"'));
  assert.deepEqual(terms.sort(), ["复习", "种子", "记忆森林"].sort());
});