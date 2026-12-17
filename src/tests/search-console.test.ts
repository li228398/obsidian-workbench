// 检索台核心单测：语法解析、字段匹配、AND/OR/排除、大纲模式、摘要高亮与排序。
// 只测纯函数，不 import obsidian。

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  collectSnippets,
  conditionChips,
  describeSearchQuery,
  evaluateSearchDoc,
  highlightTerms,
  needsSearchContent,
  parseSearchQuery,
  sortSearchHits,
  splitHighlight,
  type RankedSearchHit,
  type SearchDoc,
} from "../modules/changelog/search-console-core.ts";

function makeDoc(overrides: Partial<SearchDoc> = {}): SearchDoc {
  return {
    path: "地理/台地总述.md",
    basename: "台地总述",
    mtime: 100,
    tags: ["#地理/台地", "#读书"],
    headings: [
      { level: 1, heading: "台地总述", line: 0 },
      { level: 2, heading: "台地的形成条件", line: 6 },
      { level: 3, heading: "泉水出露", line: 12 },
    ],
    content:
      "台地的形成条件\n台地由山前洪积扇抬升而成，边缘常见陡坎与泉水出露。\n泉水出露处宜置聚落。\n台地台地",
    ...overrides,
  };
}

test("检索式解析：空格=AND，OR 分组，引号短语保留", () => {
  const andQuery = parseSearchQuery("台地 泉水");
  assert.equal(andQuery.empty, false);
  assert.equal(andQuery.groups.length, 1);
  assert.deepEqual(andQuery.terms.map((t) => t.value), ["台地", "泉水"]);

  const phrase = parseSearchQuery('"山前 洪积扇"');
  assert.equal(phrase.terms.length, 1);
  assert.equal(phrase.terms[0].value, "山前 洪积扇");
  assert.equal(phrase.terms[0].phrase, true);

  const orQuery = parseSearchQuery("台地 OR 泉水");
  assert.equal(orQuery.groups.length, 2);
  assert.deepEqual(orQuery.groups.map((g) => g.map((t) => t.value)), [["台地"], ["泉水"]]);
});

test("检索式解析：字段、否定、#标签与未知前缀兜底", () => {
  const q = parseSearchQuery('tag:地理 h2:"形成条件" -path:归档 title:总述 body:泉水 #读书');
  assert.equal(q.groups.length, 1);
  const find = (field: string, value: string) =>
    q.terms.find((term) => term.field === field && term.value === value);
  assert.equal(find("tag", "地理")?.field, "tag");
  assert.equal(find("h2", "形成条件")?.field, "h2");
  assert.equal(find("h2", "形成条件")?.phrase, true);
  assert.equal(find("path", "归档")?.negated, true);
  assert.equal(find("title", "总述")?.field, "title");
  assert.equal(find("body", "泉水")?.field, "body");
  assert.equal(find("tag", "读书")?.field, "tag");

  const unknown = parseSearchQuery("2026:12");
  assert.equal(unknown.terms.length, 1);
  assert.equal(unknown.terms[0].field, "any");
  assert.equal(unknown.terms[0].value, "2026:12");
});

test("检索式解析：空字段/悬空 OR/空短语温和提示 incomplete，不吓人", () => {
  const emptyField = parseSearchQuery("tag:");
  assert.equal(emptyField.empty, true);
  assert.equal(emptyField.incomplete, true);
  assert.equal(emptyField.errors.length, 0);

  const midField = parseSearchQuery("tag: 台地");
  assert.ok(midField.errors.some((e) => e.includes("缺少关键词")));
  assert.equal(midField.terms.length, 1);

  const trailingFieldWithTerm = parseSearchQuery("台地 h2:");
  assert.equal(trailingFieldWithTerm.incomplete, true);
  assert.equal(trailingFieldWithTerm.errors.length, 0);
  assert.equal(trailingFieldWithTerm.terms.length, 1);

  const orphanOr = parseSearchQuery("OR 台地");
  assert.equal(orphanOr.groups.length, 1);
  assert.ok(orphanOr.errors.some((e) => e.includes("OR")));

  const trailingOr = parseSearchQuery("台地 OR");
  assert.equal(trailingOr.incomplete, true);
  assert.equal(trailingOr.terms.length, 1);

  const emptyPhrase = parseSearchQuery('""');
  assert.equal(emptyPhrase.empty, true);
  assert.equal(emptyPhrase.incomplete, true);

  const unclosed = parseSearchQuery('"台地');
  assert.ok(unclosed.errors.some((e) => e.includes("引号未闭合")));
  assert.equal(unclosed.terms[0].value, "台地");
});

test("字段匹配：标签前缀含子标签，标题/路径/大纲层级各自生效", () => {
  const doc = makeDoc();
  const hit = (q: string) => evaluateSearchDoc(doc, parseSearchQuery(q), "full").matched;

  assert.equal(hit("tag:地理"), true);
  assert.equal(hit("tag:地理/台地"), true);
  assert.equal(hit("tag:地理/水文"), false);
  assert.equal(hit("title:总述"), true);
  assert.equal(hit("title:台地"), true);
  assert.equal(hit("path:地理"), true);
  assert.equal(hit("path:历史"), false);
  assert.equal(hit("heading:形成条件"), true);
  assert.equal(hit("h2:形成条件"), true);
  assert.equal(hit("h3:形成条件"), false);
  assert.equal(hit("h3:泉水"), true);
  assert.equal(hit("body:洪积扇"), true);
});

test("布尔语义：AND 同时满足、OR 任一满足、排除命中即整组失败", () => {
  const doc = makeDoc();
  const hit = (q: string) => evaluateSearchDoc(doc, parseSearchQuery(q), "full").matched;

  assert.equal(hit("台地 泉水"), true);
  assert.equal(hit("台地 不存在的词"), false);
  assert.equal(hit("不存在的词 OR 泉水"), true);
  assert.equal(hit("不存在的词 OR 另一个没有"), false);
  assert.equal(hit("台地 -tag:归档"), true);
  assert.equal(hit("台地 -tag:地理"), false);
  assert.equal(hit("台地 -path:不存在的目录"), true);
});

test("大纲模式：不读正文，只命中标题/大纲/标签/路径", () => {
  const doc = makeDoc({ content: "独特正文词只出现在这里" });
  const bodyQuery = parseSearchQuery("独特正文词");
  assert.equal(needsSearchContent(bodyQuery, "full"), true);
  assert.equal(needsSearchContent(bodyQuery, "outline"), false);
  assert.equal(evaluateSearchDoc(doc, bodyQuery, "full").matched, true);
  assert.equal(evaluateSearchDoc(doc, bodyQuery, "outline").matched, false);

  const tagQuery = parseSearchQuery("tag:地理");
  assert.equal(needsSearchContent(tagQuery, "full"), false);
  assert.equal(evaluateSearchDoc(doc, tagQuery, "outline").matched, true);
});

test("相关度：标题命中高于正文命中，命中大纲会带回标题条目", () => {
  const q = parseSearchQuery("台地");
  const titleDoc = makeDoc({ path: "a.md", basename: "台地", content: "" });
  const bodyDoc = makeDoc({ path: "b.md", basename: "杂记", content: "开头台地" });
  const titleRes = evaluateSearchDoc(titleDoc, q, "full");
  const bodyRes = evaluateSearchDoc(bodyDoc, q, "full");
  assert.ok(titleRes.score > bodyRes.score);
  assert.ok(titleRes.headingHits.length >= 1);

  const h2Query = parseSearchQuery("h2:形成条件");
  const h2Res = evaluateSearchDoc(makeDoc(), h2Query, "full");
  assert.equal(h2Res.matched, true);
  assert.equal(h2Res.headingHits.length, 1);
  assert.equal(h2Res.headingHits[0].level, 2);
});

test("命中摘要：按词轮询取行，保留行号；高亮切段不走正则", () => {
  const doc = makeDoc();
  const parsed = parseSearchQuery("台地 泉水");
  const snippets = collectSnippets(doc, parsed, 2);
  assert.equal(snippets.length, 2);
  assert.equal(snippets[0].line, 1);
  assert.ok(snippets[0].text.includes("台地"));
  assert.equal(snippets[1].line, 2);
  assert.ok(snippets[1].text.includes("泉水"));
  assert.deepEqual(highlightTerms(parsed).sort(), ["台地", "泉水"].sort());

  const segs = splitHighlight("台地由山前抬升", ["台地"]);
  assert.deepEqual(segs, [
    { text: "台地", hit: true },
    { text: "由山前抬升", hit: false },
  ]);
  assert.deepEqual(splitHighlight("Hello World", ["world"]), [
    { text: "Hello ", hit: false },
    { text: "World", hit: true },
  ]);
  // 点号是普通字符，不是正则通配符
  assert.deepEqual(splitHighlight("abc", ["."]), [{ text: "abc", hit: false }]);
});

test("排序：相关度 / 最近修改 / 标题三档可切", () => {
  const a: RankedSearchHit = { doc: makeDoc({ path: "a.md", basename: "乙", mtime: 10 }), score: 3, headingHits: [], snippets: [] };
  const b: RankedSearchHit = { doc: makeDoc({ path: "b.md", basename: "甲", mtime: 50 }), score: 9, headingHits: [], snippets: [] };
  assert.deepEqual(sortSearchHits([a, b], "relevance").map((h) => h.doc.basename), ["甲", "乙"]);
  assert.deepEqual(sortSearchHits([a, b], "updated").map((h) => h.doc.basename), ["甲", "乙"]);
  assert.deepEqual(sortSearchHits([a, b], "title").map((h) => h.doc.basename), ["甲", "乙"]);
});

test("检索式描述：条件胶囊与整句都能读成人话", () => {
  const parsed = parseSearchQuery("tag:地理 -path:归档 h2:形成 OR 泉水");
  const chips = conditionChips(parsed);
  assert.ok(chips.includes("标签 #地理"));
  assert.ok(chips.includes("不含 路径「归档」"));
  assert.ok(chips.includes("H2「形成」"));
  const desc = describeSearchQuery(parsed);
  assert.ok(desc.includes(" 且 "));
  assert.ok(desc.includes(" 或 "));
  assert.equal(describeSearchQuery(parseSearchQuery("")), "（无关键词）");
});