// M3-28 起：02 写面窄面的 H4 锚点校验闸门单测。
//
// 背景（docs/52 §六）：写面真写（vault.process）没实机验证过（GUI 绑 Electron 不通），
// 但「写坏用户笔记」是不可接受的，所以先把 BlockService 依赖的锚点定位 / 归属校验
// 这条纯函数链用测试钉住。只测零副作用的纯函数：
//   - scanService.findCalloutRangeInFile（写回闸门的定位入口）
//   - core/anchorGuard 全量（归属判定 / 深度 / 严格锚点 / 重复 ID）
// 不测 BlockService.updateBlockInFile/deleteBlock 的完整写回（那要 mock vault.process +
// 墓碑落盘，留到下一批），本批先钉「会不会定位错、会不会误判存活」这个最容易污染文档的环节。

import { test } from "node:test";
import assert from "node:assert/strict";
import { installTestHooks } from "./helpers/test-hooks.mjs";

// 先装 resolve hook（obsidian stub + .ts 补后缀），再动态 import 02 端口源码，
// 否则 scanService 顶层的 `import { App, TFile } from 'obsidian'` 会 ERR_MODULE_NOT_FOUND。
installTestHooks();

const { findCalloutRangeInFile } = await import(
  "../modules/knowledge/ports/02/services/scanService.ts"
);
const ag = await import("../modules/knowledge/ports/02/core/anchorGuard.ts");

// ---------- scanService.findCalloutRangeInFile ----------

test("定位：正常 callout 锚点命中（calloutStart=头行，calloutEnd=锚点行）", () => {
  const lines = [
    "> [!highlight-a]",
    "> 台地边缘陡坎，古城多据其上台平缓处",
    "> ^hl-abc",
  ];
  assert.deepEqual(findCalloutRangeInFile(lines, "hl-abc"), {
    calloutStart: 0,
    calloutEnd: 2,
  });
});

test("定位：锚点丢失返回 -1/-1", () => {
  const lines = ["> [!highlight-a]", "> 台地边缘陡坎"];
  assert.deepEqual(findCalloutRangeInFile(lines, "hl-abc"), {
    calloutStart: -1,
    calloutEnd: -1,
  });
});

test("定位：引用方正文行尾的锚点不算（防误删引用方文件）", () => {
  // 2026-10-22 修复的核心：`参见 ^hl-abc 的说明` 行尾带锚点，但不是「整行就是锚点」。
  // 若误判，findBlockFileAnywhere 会命中引用方文件，把别人的正文当 callout 改写。
  const lines = ["参见 ^hl-abc 的说明", "另起一段"];
  assert.deepEqual(findCalloutRangeInFile(lines, "hl-abc"), {
    calloutStart: -1,
    calloutEnd: -1,
  });
});

test("定位：嵌套子 callout 锚点归属子块，不冒到父块", () => {
  const lines = [
    "> [!highlight-parent]",
    "> 父块正文",
    "> > [!highlight-child]",
    "> > 子块正文",
    "> > ^hl-child",
    "> ^hl-parent",
  ];
  const r = findCalloutRangeInFile(lines, "hl-child");
  assert.deepEqual(r, { calloutStart: 2, calloutEnd: 4 });
});

// ---------- core/anchorGuard ----------

test("calloutDepth：引用层数", () => {
  assert.equal(ag.calloutDepth("> [!highlight]"), 1);
  assert.equal(ag.calloutDepth("> > [!highlight]"), 2);
  assert.equal(ag.calloutDepth("普通正文"), 0);
});

test("strictAnchorRe：整行锚点才认，行尾宽松不认", () => {
  assert.match("> ^hl-a", ag.strictAnchorRe("hl-a"));
  assert.match("> > ^hl-a", ag.strictAnchorRe("hl-a"));
  assert.doesNotMatch("> 正文 ^hl-a", ag.strictAnchorRe("hl-a"));
});

test("anchorOwnership：有主锚点 ok", () => {
  const lines = ["> [!highlight-a]", "> 正文", "> ^hl-a"];
  assert.equal(ag.anchorOwnership(lines, 2, "hl-a").ok, true);
  assert.equal(ag.anchorOwnership(lines, 2, "hl-a").calloutStart, 0);
});

test("anchorOwnership：锚点上方无 callout（幽灵块）→ no-callout", () => {
  const lines = ["正文", "> ^hl-a"]; // 锚点在，但上面没有 callout 头
  const r = ag.anchorOwnership(lines, 1, "hl-a");
  assert.equal(r.ok, false);
  assert.equal(r.reason, "no-callout");
});

test("anchorOwnership：中间夹别的锚点 → foreign-anchor-between", () => {
  // b 的锚点落在 a 的 callout 区间内，且 a 自己的锚点夹在中间
  const lines = [
    "> [!highlight-a]",
    "> a 正文",
    "> ^hl-a",
    "> ^hl-b",
  ];
  const r = ag.anchorOwnership(lines, 3, "hl-b");
  assert.equal(r.ok, false);
  assert.equal(r.reason, "foreign-anchor-between");
});

test("countStrictAnchors：区间内严格锚点计数（写回闸门要求恰为 1）", () => {
  const lines = ["> [!highlight-a]", "> 正文", "> ^hl-a"];
  assert.equal(ag.countStrictAnchors(lines, 0, 2, 1), 1);
});

test("countStrictAnchorsForId：重复 ID 检测", () => {
  const lines = ["> ^hl-dup", "> ^hl-dup"];
  assert.equal(ag.countStrictAnchorsForId(lines, "hl-dup"), 2);
  const single = ["> ^hl-dup"];
  assert.equal(ag.countStrictAnchorsForId(single, "hl-dup"), 1);
});
