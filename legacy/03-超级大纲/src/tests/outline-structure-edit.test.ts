/**
 * 书籍大纲「编辑模式（结构手术台）」纯逻辑护栏（2026-11-17，3.0 序 6）。
 * 这是**写正文**的操作，回归一旦broken就是用户笔记损坏，故把边界钉死：
 * 整节不丢行、子节跟随、相邻同级交换、代码块不动、行号漂移必拒。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
    findAdjacentSiblingRange,
    planAdjustSectionLevel,
    planMoveSection,
    shiftHeadingLineLevel,
    verifySectionAnchor,
    type OutlineHeading,
} from "../outline-structure-edit";

const h = (heading: string, level: number, startLine: number): OutlineHeading => ({
    heading, level, startLine,
});

test("结构手术台：行号复核——标题还是那个标题才放行，漂移/越界拒绝", () => {
    const lines = ["# 书", "## 甲", "正文", "## 乙"];
    const hs = [h("书", 1, 0), h("甲", 2, 1), h("乙", 2, 3)];
    assert.equal(verifySectionAnchor(lines, hs, 1), true);
    assert.equal(verifySectionAnchor(lines, [h("甲", 2, 1)], 0), true);
    // 同一行被换成别的标题 → 拒绝写回
    assert.equal(verifySectionAnchor(["# 书", "## 被改了", "正文"], [h("甲", 2, 1)], 0), false);
    assert.equal(verifySectionAnchor(lines, hs, 9), false);
});

test("结构手术台：上移整节——含子节与正文，行数不变、顺序交换", () => {
    const lines = ["## A节", "A正文", "### A子", "## B节", "B正文", "### B子"];
    const hs = [h("A节", 2, 0), h("A子", 3, 2), h("B节", 2, 3), h("B子", 3, 5)];
    const out = planMoveSection(lines, hs, 2, -1); // 上移 B节（index 2）
    assert.ok(out);
    assert.equal(out.length, lines.length);
    assert.deepEqual(out, ["## B节", "B正文", "### B子", "## A节", "A正文", "### A子"]);
});

test("结构手术台：下移整节——与下一同级节交换，子节跟随", () => {
    const lines = ["## A节", "A正文", "## B节", "B正文", "### B子"];
    const hs = [h("A节", 2, 0), h("B节", 2, 2), h("B子", 3, 4)];
    const out = planMoveSection(lines, hs, 0, 1); // 下移 A节
    assert.ok(out);
    assert.deepEqual(out, ["## B节", "B正文", "### B子", "## A节", "A正文"]);
});

test("结构手术台：上移后再次上移可逆（回到原始顺序）", () => {
    const lines = ["## A", "a", "## B", "b"];
    const hs = [h("A", 2, 0), h("B", 2, 2)];
    const movedUp = planMoveSection(lines, hs, 1, -1)!;
    // 移动后 headings 行号要跟着更新
    const hs2 = [h("B", 2, 0), h("A", 2, 2)];
    const movedDown = planMoveSection(movedUp, hs2, 0, 1)!;
    assert.deepEqual(movedDown, lines);
});

test("结构手术台：首节上移 / 末节下移 / 跨出父节一律拒绝", () => {
    const lines = ["## A", "a", "## B", "b"];
    const hs = [h("A", 2, 0), h("B", 2, 2)];
    assert.equal(planMoveSection(lines, hs, 0, -1), null);
    assert.equal(planMoveSection(lines, hs, 1, 1), null);
    // 子节不能跨父边界交换
    const lines2 = ["# 父", "## 子1", "## 子2", "# 另一父"];
    const hs2 = [h("父", 1, 0), h("子1", 2, 1), h("子2", 2, 2), h("另一父", 1, 3)];
    assert.equal(findAdjacentSiblingRange(hs2, 1, -1, lines2.length), null); // 前面是父标题
    assert.equal(planMoveSection(lines2, hs2, 2, 1), null); // 后面是父标题
});

test("结构手术台：写回前被改动的行拒绝生成计划（防覆盖用户新编辑）", () => {
    const lines = ["## A", "a", "## B", "b"];
    const hs = [h("A", 2, 0), h("B", 2, 2)];
    const stale = ["## A", "a", "## 不是B了", "b"];
    assert.equal(planMoveSection(stale, hs, 1, -1), null);
    assert.equal(planAdjustSectionLevel(stale, hs, 1, 1), null);
});

test("结构手术台：整节升级降级——父子一起平移，相对层级不变", () => {
    const lines = ["## A", "正文", "### A子", "## B"];
    const hs = [h("A", 2, 0), h("A子", 3, 2), h("B", 2, 3)];
    const up = planAdjustSectionLevel(lines, hs, 0, -1)!;
    assert.ok(up);
    assert.deepEqual(up, ["# A", "正文", "## A子", "## B"]); // 只动 A 节，B 节不动
});

test("结构手术台：升降级钳制在 H1~H6，到边界返回 null", () => {
    const lines = ["# A", "正文"];
    const hs = [h("A", 1, 0)];
    assert.equal(planAdjustSectionLevel(lines, hs, 0, -1), null); // 已是 H1
    assert.equal(shiftHeadingLineLevel("# A", -3), "# A");
    assert.equal(shiftHeadingLineLevel("###### A", 5), "###### A");
});

test("结构手术台：代码块里的 # 不当标题改", () => {
    const lines = ["## A", "```sh", "# 这是注释", "```", "正文"];
    const hs = [h("A", 2, 0)];
    const up = planAdjustSectionLevel(lines, hs, 0, -1)!;
    assert.ok(up);
    assert.equal(up[0], "# A");
    assert.equal(up[2], "# 这是注释"); // 代码块内原样
});

test("结构手术台：移动保留空行分隔，不吞行", () => {
    const lines = ["## A", "a", "", "## B", "b", ""];
    const hs = [h("A", 2, 0), h("B", 2, 3)];
    const out = planMoveSection(lines, hs, 1, -1)!;
    assert.ok(out);
    assert.equal(out.length, lines.length);
    // 全部原始行都还在（不丢行）
    for (const l of ["## A", "a", "## B", "b"]) assert.ok(out.includes(l));
});
