/**
 * 通知收敛护栏（2026-11-17）。
 * 锁的是「批量导入只弹一条、单条保留详情、零条不弹」这个口径——
 * 它正是截图里十几条 Notice 堆叠的根因，改回去会立刻复现刷屏。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
    buildCrossDuplicateNoticePlan,
    type CrossDupNoticeItem,
} from "../cross-dup-notice";

const exact = (over: Partial<CrossDupNoticeItem> = {}): CrossDupNoticeItem => ({
    coreTitle: "标题A",
    status: "exact",
    filePath: "当前.md",
    otherFilePath: "别人.md",
    otherLine: 7,
    totalInLibrary: 2,
    ...over,
});

test("通知收敛：零条不弹", () => {
    assert.equal(buildCrossDuplicateNoticePlan([]), null);
});

test("通知收敛：单条完全重复保留原详情与跳转落点", () => {
    const plan = buildCrossDuplicateNoticePlan([exact({ coreTitle: "民主与民本", totalInLibrary: 3 })]);
    assert.ok(plan);
    assert.equal(plan.count, 1);
    assert.match(plan.text!, /已收录过/);
    assert.match(plan.text!, /共出现 3 处/);
    assert.deepEqual(plan.jumpTarget, { filePath: "别人.md", line: 7 });
    assert.equal(plan.showTaskBoard, false);
});

test("通知收敛：单条相似标题保留原详情", () => {
    const plan = buildCrossDuplicateNoticePlan([
        exact({ status: "similar", coreTitle: "联邦制", otherFilePath: "比较联邦制.md", otherLine: 12 }),
    ]);
    assert.ok(plan);
    assert.match(plan.text!, /相似标题/);
    assert.match(plan.text!, /比较联邦制\.md/);
    assert.equal(plan.showTaskBoard, false);
});

test("通知收敛：多条合并成一条，不再逐条列标题", () => {
    const items = [
        exact({ coreTitle: "A" }),
        exact({ coreTitle: "B", status: "similar" }),
        exact({ coreTitle: "C", status: "similar" }),
    ];
    const plan = buildCrossDuplicateNoticePlan(items);
    assert.ok(plan);
    assert.equal(plan.count, 3);
    assert.equal(plan.exactCount, 1);
    assert.equal(plan.similarCount, 2);
    assert.equal(plan.showTaskBoard, true);
    // 汇总文案只报数量与分类，不逐条列标题（否则又是一屏）
    assert.match(plan.text!, /本次新增 3 处/);
    assert.ok(!plan.text!.includes("《A》"), "汇总文案不应逐条列标题");
    assert.equal(plan.jumpTarget, undefined);
});

test("通知收敛：批量场景仍有完整分类计数，任务记录不依赖文案", () => {
    const items = Array.from({ length: 13 }, (_, i) =>
        exact({ coreTitle: `T${i}`, status: i < 5 ? "exact" : "similar" })
    );
    const plan = buildCrossDuplicateNoticePlan(items);
    assert.ok(plan);
    assert.equal(plan.count, 13);
    assert.equal(plan.exactCount, 5);
    assert.equal(plan.similarCount, 8);
    assert.equal(plan.showTaskBoard, true);
});
