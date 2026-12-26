import assert from "node:assert/strict";
import test from "node:test";
import {
  cloneFormula,
  describeFormula,
  evaluateFormula,
  FORMULA_TEMPLATES,
  groupKeyOf,
  normalizeFormula,
  tagMatches,
  type FormulaDoc,
  type SearchFormula,
} from "../modules/changelog/search-console-formula.ts";

const doc: FormulaDoc = {
  path: "项目/甲/笔记一.md",
  basename: "笔记一",
  tags: ["#稍后整理", "#项目/甲"],
  props: { words: 1200, 整理次数: 0, status: "草稿", aliases: ["甲", "笔记"] },
  mtime: 1000,
};

test("标签匹配：忽略 # 并支持嵌套子标签", () => {
  assert.equal(tagMatches(doc.tags, "稍后整理"), true);
  assert.equal(tagMatches(doc.tags, "#稍后整理"), true);
  assert.equal(tagMatches(doc.tags, "项目"), true);
  assert.equal(tagMatches(doc.tags, "项目/甲"), true);
  assert.equal(tagMatches(doc.tags, "项目/乙"), false);
});

test("属性条件：等于 / 数值比较 / 包含 / 存在", () => {
  const f = (cond: Parameters<typeof evaluateFormula>[1]["conditions"][0]): SearchFormula => ({
    conditions: [cond],
    groupBy: "none",
  });
  assert.equal(evaluateFormula(doc, f({ field: "prop", op: "eq", propKey: "整理次数", value: "0" })), true);
  assert.equal(evaluateFormula(doc, f({ field: "prop", op: "eq", propKey: "status", value: "草稿" })), true);
  assert.equal(evaluateFormula(doc, f({ field: "prop", op: "lt", propKey: "words", value: "2000" })), true);
  assert.equal(evaluateFormula(doc, f({ field: "prop", op: "gte", propKey: "words", value: "2000" })), false);
  assert.equal(evaluateFormula(doc, f({ field: "prop", op: "contains", propKey: "aliases", value: "笔记" })), true);
  assert.equal(evaluateFormula(doc, f({ field: "prop", op: "exists", propKey: "status", value: "" })), true);
  assert.equal(evaluateFormula(doc, f({ field: "prop", op: "exists", propKey: "不存在", value: "" })), false);
});

test("多条件 AND + 排除标签 + 路径/标题条件", () => {
  const formula: SearchFormula = {
    conditions: [
      { field: "tag", op: "contains", value: "稍后整理" },
      { field: "tag", op: "not-contains", value: "归档" },
      { field: "path", op: "contains", value: "项目/" },
      { field: "title", op: "eq", value: "笔记一" },
    ],
    groupBy: "folder",
  };
  assert.equal(evaluateFormula(doc, formula), true);
  assert.equal(evaluateFormula({ ...doc, path: "归档/项目/笔记一.md" }, { ...formula, conditions: [...formula.conditions, { field: "tag", op: "not-contains", value: "稍后整理" }] }), false);
});

test("模板：稍后整理匹配带标签文件，按文件夹分组", () => {
  const tidy = FORMULA_TEMPLATES.find((t) => t.key === "tidy-later");
  assert.ok(tidy);
  assert.equal(evaluateFormula(doc, tidy.formula), true);
  assert.equal(groupKeyOf(doc, tidy.formula), "项目/甲");
  assert.equal(evaluateFormula({ ...doc, tags: ["#项目"] }, tidy.formula), false);
  assert.match(describeFormula(tidy.formula), /标签包含 稍后整理/);
  assert.match(describeFormula(tidy.formula), /按文件夹分组/);
});

test("分组键：根目录 / 标签 / 属性 / 未设置", () => {
  assert.equal(groupKeyOf({ ...doc, path: "笔记.md" }, { conditions: [], groupBy: "folder" }), "根目录");
  assert.equal(groupKeyOf(doc, { conditions: [], groupBy: "tag" }), "稍后整理");
  assert.equal(groupKeyOf(doc, { conditions: [], groupBy: "prop", groupProp: "status" }), "草稿");
  assert.equal(groupKeyOf(doc, { conditions: [], groupBy: "prop", groupProp: "无此属性" }), "（未设置 无此属性）");
});

test("字数与修改时间条件：数值比较 / 日期比较 / 缺失不匹配", () => {
  const d: FormulaDoc = { ...doc, mtime: new Date(2026, 11, 10, 9).getTime(), words: 1200 };
  const f = (cond: SearchFormula["conditions"][0]): SearchFormula => ({ conditions: [cond], groupBy: "none" });
  assert.equal(evaluateFormula(d, f({ field: "words", op: "lt", value: "3000" })), true);
  assert.equal(evaluateFormula(d, f({ field: "words", op: "gte", value: "3000" })), false);
  assert.equal(evaluateFormula(d, f({ field: "words", op: "exists", value: "" })), true);
  assert.equal(evaluateFormula({ ...d, words: undefined }, f({ field: "words", op: "exists", value: "" })), false);
  assert.equal(evaluateFormula(d, f({ field: "mtime", op: "gte", value: "2026-12-01" })), true);
  assert.equal(evaluateFormula(d, f({ field: "mtime", op: "lt", value: "2026-12-01" })), false);
  assert.equal(evaluateFormula(d, f({ field: "mtime", op: "eq", value: "2026-12-10" })), true);
});

test("多条件任一满足（OR）：match=any 时命中任意一条即可", () => {
  const formula: SearchFormula = {
    match: "any",
    conditions: [
      { field: "tag", op: "contains", value: "不存在" },
      { field: "prop", op: "eq", propKey: "status", value: "草稿" },
    ],
    groupBy: "none",
  };
  assert.equal(evaluateFormula(doc, formula), true);
  assert.equal(evaluateFormula({ ...doc, props: { status: "成稿" } }, formula), false);
  assert.match(describeFormula(formula), /或/);
  assert.equal(normalizeFormula({ ...formula })?.match, "any");
  assert.equal(normalizeFormula({ conditions: [], groupBy: "none", match: "bad" }), null);
  assert.equal(cloneFormula(formula).match, "any");
});

test("相对日期 7d：只匹配最近 7 天修改过的文件", () => {
  const now = Date.now();
  const recent: FormulaDoc = { ...doc, mtime: now - 2 * 86_400_000 };
  const old: FormulaDoc = { ...doc, mtime: now - 30 * 86_400_000 };
  const f: SearchFormula = { conditions: [{ field: "mtime", op: "gte", value: "7d" }], groupBy: "folder" };
  assert.equal(evaluateFormula(recent, f), true);
  assert.equal(evaluateFormula(old, f), false);
});

test("内置模板包含动态视图：最近 7 天改过 / 长文", () => {
  const recent = FORMULA_TEMPLATES.find((t) => t.key === "recent-week");
  const long = FORMULA_TEMPLATES.find((t) => t.key === "long-notes");
  assert.ok(recent && long);
  assert.equal(evaluateFormula({ ...doc, mtime: Date.now() - 1000 }, recent.formula), true);
  assert.equal(evaluateFormula({ ...doc, words: 4000 }, long.formula), true);
  assert.equal(evaluateFormula({ ...doc, words: 100 }, long.formula), false);
});

test("normalizeFormula 拦截坏档并补全 propKey/groupProp", () => {
  assert.equal(normalizeFormula(null), null);
  assert.equal(normalizeFormula({ conditions: "x", groupBy: "folder" }), null);
  const ok = normalizeFormula({
    conditions: [{ field: "prop", op: "eq", propKey: "status", value: "草稿" }],
    groupBy: "prop",
    groupProp: "status",
  });
  assert.ok(ok);
  assert.equal(ok?.groupProp, "status");
});