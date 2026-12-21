// 逐个审查档单测（2026-12-21）：审查队列 = 全部视图 - 已审，打开/标记销一个，
// 全销完一轮结束、开新一轮归零。规则在 nav-state.ts，这里只钉纯逻辑。

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  allNavHits,
  markReviewed,
  reviewQueue,
  reviewRoundDone,
} from "../core/views/nav-state.ts";

test("审查队列：初始即全部视图（导航顺序），销一个少一个", () => {
  const all = allNavHits();
  assert.ok(all.length >= 38, `审查牌堆应覆盖导航全部视图，实得 ${all.length}`);

  const q0 = reviewQueue(undefined);
  assert.equal(q0.length, all.length);

  const first = q0[0]!.view.id;
  const done = markReviewed(undefined, first);
  const q1 = reviewQueue(done);
  assert.equal(q1.length, all.length - 1);
  assert.ok(!q1.some((h) => h.view.id === first), "已审的不应再出现在待审队列");
  assert.equal(q1[0]!.view.id, q0[1]!.view.id, "销一个不该打乱剩余顺序");
});

test("标记已审：重复标记不重复计，坏值不进账", () => {
  const first = allNavHits()[0]!.view.id;
  const once = markReviewed(undefined, first);
  const twice = markReviewed(once, first);
  assert.deepEqual(twice, [first], "重复标记幂等");

  const dirty = markReviewed(["not-a-view", 42, null, first], "also-not-a-view");
  assert.deepEqual(dirty, [first], "盘上坏值与未知 id 都被丢掉");
});

test("一轮结束：全销完为 done，开新一轮归零恢复全队列", () => {
  const all = allNavHits();
  assert.equal(reviewRoundDone(undefined), false);

  let done: string[] = [];
  for (const hit of all) done = markReviewed(done, hit.view.id);
  assert.equal(reviewRoundDone(done), true);
  assert.equal(reviewQueue(done).length, 0);

  // 开新一轮 = 清空进度
  done = [];
  assert.equal(reviewRoundDone(done), false);
  assert.equal(reviewQueue(done).length, all.length);
});
