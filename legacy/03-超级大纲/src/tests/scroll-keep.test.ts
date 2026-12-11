/**
 * 视口锚点（design/scroll-keep）纯逻辑验收
 * ================================================
 * 背景：列表整块重绘后只还原 `scrollTop` 数字，用户「刚才看到的那一条」会被上方
 * 高度变化挤走（2026-12-11 用户反馈的普遍问题）。锚点记录改记「视口顶部第一条
 * 带 data-key 的节点 + 它的偏移」。
 *
 * 这里只验不依赖布局的那一半：从一组几何里挑「第一条与视口相交的」。
 * 真实 DOM 尺寸在 node 里拿不到，所以刻意把挑点逻辑抽成 pickFirstVisible。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import { pickFirstVisible } from "../design/scroll-keep";

const box = (top: number, height: number) => ({ top, bottom: top + height, height });

test("视口锚点：整条在视口上方的不算可见", () => {
    // 第一条整条在视口顶（100）之上，第二条跨过视口顶 → 选第二条
    const boxes = [box(0, 40), box(80, 40), box(140, 40)];
    assert.equal(pickFirstVisible(boxes, 100), 1);
});

test("视口锚点：第一条正好贴着视口顶仍算可见", () => {
    const boxes = [box(100, 40), box(150, 40)];
    assert.equal(pickFirstVisible(boxes, 100), 0);
});

test("视口锚点：第一条恰好结束在视口顶之上 1px 就跳过", () => {
    const boxes = [box(60, 39), box(120, 40)];
    assert.equal(pickFirstVisible(boxes, 100), 1);
});

test("视口锚点：零高度节点（display:none 的残留）不参与锚定", () => {
    const boxes = [box(0, 0), box(120, 40)];
    assert.equal(pickFirstVisible(boxes, 100), 1);
});

test("视口锚点：全在视口上方时返回 -1（不做还原，别乱滚）", () => {
    const boxes = [box(0, 40), box(50, 40)];
    assert.equal(pickFirstVisible(boxes, 100), -1);
});

test("视口锚点：空列表返回 -1", () => {
    assert.equal(pickFirstVisible([], 100), -1);
});
