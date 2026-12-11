/**
 * UI 审查交接包 T1 回归护栏（2026-11-28）。
 * BUG-01 悬浮目录签名 / BUG-02 书签降序 / BUG-07 书签筛选。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import { buildTocSignature } from "../floating-toc";
import { sortBookmarkNodes, filterBookmarkNodes } from "../bookmark-sort";
import type { FtocNode } from "../floating-toc";
import type { BookmarkNode, HeadingBookmark, BookmarkGroup } from "../bookmark-store";

const toc = (line: number, text = "小节"): FtocNode => ({
  index: 0, text, raw: text, level: 2, depth: 1, line, hasChildren: false, collapsedHidden: false,
});

// ---------- BUG-01 ----------
test("悬浮目录签名纳入文件字节数：标题不变、正文增删也要变", () => {
  const nodes = [toc(0, "甲"), toc(12, "乙")];
  const a = buildTocSignature(nodes, 1000);
  const b = buildTocSignature(nodes, 1400);
  assert.notEqual(a, b, "正文增删导致 size 变化时签名必须变");
});

test("悬浮目录签名纳入标题行号：正文插入导致行位移也要变", () => {
  const a = buildTocSignature([toc(0, "甲"), toc(12, "乙")], 1000);
  const b = buildTocSignature([toc(0, "甲"), toc(18, "乙")], 1000);
  assert.notEqual(a, b, "行号位移必须触发重算");
});

test("悬浮目录签名：完全无变化时保持稳定（不产生无谓重算）", () => {
  const nodes = [toc(0, "甲"), toc(12, "乙")];
  assert.equal(buildTocSignature(nodes, 1000), buildTocSignature(nodes, 1000));
});

// ---------- BUG-02 ----------
const bm = (id: string, createdAt: number, wordCount: number): HeadingBookmark => ({
  id, type: "bookmark", filePath: `${id}.md`, title: id, originalTitle: id, coreTitle: id,
  level: 2, line: 0, ancestorTitles: [], contentFingerprint: "", occurrence: 0,
  note: "", createdAt, updatedAt: createdAt, wordCount, wordCountAt: createdAt,
  status: "ok", lastResolvedAt: 0,
});

test("书签降序：时间与字数都从大到小（默认 desc）", () => {
  const items: BookmarkNode[] = [bm("旧少", 100, 10), bm("新多", 300, 30), bm("中", 200, 20)];
  const desc = sortBookmarkNodes(items, "time", "desc");
  assert.deepEqual(desc.map((n) => (n as HeadingBookmark).id), ["新多", "中", "旧少"]);
  const words = sortBookmarkNodes(items, "words", "desc");
  assert.deepEqual(words.map((n) => (n as HeadingBookmark).id), ["新多", "中", "旧少"]);
});

test("书签升序：时间与字数都从小到大", () => {
  const items: BookmarkNode[] = [bm("旧少", 100, 10), bm("新多", 300, 30), bm("中", 200, 20)];
  const asc = sortBookmarkNodes(items, "time", "asc");
  assert.deepEqual(asc.map((n) => (n as HeadingBookmark).id), ["旧少", "中", "新多"]);
});

// ---------- BUG-07 ----------
const group = (title: string, children: BookmarkNode[]): BookmarkGroup => ({
  id: `g-${title}`, type: "group", title, children, collapsed: false, createdAt: 0, updatedAt: 0,
});

test("书签筛选：文件夹名命中但子项无一命中时，显示为空组而非整组全显", () => {
  const nodes: BookmarkNode[] = [
    group("目标文件夹", [bm("无关A", 1, 1), bm("无关B", 2, 2)]),
    bm("别处命中", 3, 3),
  ];
  // 让「别处命中」的 title 也包含查询词，确保只有文件夹标题命中、子项不命中
  const out = filterBookmarkNodes(nodes, "目标");
  assert.equal(out.length, 1, "只保留命中的文件夹");
  const g = out[0] as BookmarkGroup;
  assert.equal(g.type, "group");
  assert.equal(g.children.length, 0, "子项无一命中时必须为空组，不能塞回全部");
});

test("书签筛选：子项命中时保留命中子项", () => {
  const nodes: BookmarkNode[] = [group("文件夹", [bm("目标子项", 1, 1), bm("无关", 2, 2)])];
  const out = filterBookmarkNodes(nodes, "目标子项");
  const g = out[0] as BookmarkGroup;
  assert.equal(g.children.length, 1);
  assert.equal((g.children[0] as HeadingBookmark).id, "目标子项");
});
