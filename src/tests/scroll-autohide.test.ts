// 豆包工作 · 视图切换条滚动自动显隐纯函数单测（2026-12-26）
import test from "node:test";
import assert from "node:assert/strict";
import { stepAutoHide } from "../core/ui/scroll-autohide.ts";

test("切换条显隐：顶部区域始终显示，即使向下滚", () => {
  assert.deepEqual(stepAutoHide("hidden", 0, 10), { state: "shown", lastY: 10 });
  assert.deepEqual(stepAutoHide("hidden", 20, 24), { state: "shown", lastY: 24 });
});

test("切换条显隐：向下滚过顶部后收起，向上滚恢复", () => {
  let s = stepAutoHide("shown", 20, 40);
  assert.equal(s.state, "hidden");
  s = stepAutoHide(s.state, s.lastY, 110);
  assert.equal(s.state, "hidden");
  s = stepAutoHide(s.state, s.lastY, 90);
  assert.equal(s.state, "shown");
});

test("切换条显隐：微小抖动不改变状态，但会累计位置", () => {
  const jitter = stepAutoHide("shown", 100, 101);
  assert.deepEqual(jitter, { state: "shown", lastY: 101 });
  const up = stepAutoHide("hidden", 100, 96);
  assert.equal(up.state, "shown");
});

test("切换条显隐：回顶自动恢复，异常滚动值有兜底", () => {
  assert.equal(stepAutoHide("hidden", 200, 0).state, "shown");
  assert.equal(stepAutoHide("shown", NaN, -5).state, "shown");
});