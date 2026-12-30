// 变动浏览器渲染调度回归单测（2026-12-30）：
// 所有会触发重绘的入口（月份/日期切换、按月/按日切换、月历折叠与点日、文件夹进入/返回、折叠、搜索等）
// 必须统一走 render() 的重入排队通道（isRendering / pendingRender / finally 补跑），
// 禁止在别处直接调用 doRender()：doRender 内部会 contentEl.empty() 并 await loadMonth，
// 绕开排队并发执行时两次渲染会互相清空 DOM、乱序落地，且 isRendering 标志失真。

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const VIEW = join(
  process.cwd(),
  "src",
  "modules",
  "changelog",
  "ports",
  "01",
  "views",
  "changelog-explorer-view.ts",
);
const src = readFileSync(VIEW, "utf8");

test("doRender 只在 render() 内部被调用一次，其余入口全走排队通道", () => {
  const calls = src.match(/this\.doRender\(/g) ?? [];
  assert.equal(calls.length, 1, `doRender 只应被 render() 内部 await 一次，实际 ${calls.length} 处`);
  assert.ok(src.includes("await this.doRender();"), "render() 内部保留 await this.doRender()");
  assert.ok(!/void\s+this\.doRender\(/.test(src), "不得存在绕开排队的 void this.doRender()");
  assert.ok(!/else\s+this\.doRender\(/.test(src), "回退分支也必须走 this.render()");
});

test("render() 保留重入熔断与补跑队列", () => {
  assert.ok(src.includes("if (this.isRendering) { this.pendingRender = true; return; }"), "重入时只记 pendingRender 排队");
  assert.ok(src.includes("if (this.pendingRender && !this.closed)"), "渲染结束后补跑排队中的那次渲染");
  assert.ok(src.includes("this.isRendering = false;"), "finally 里复位渲染标志");
  assert.ok(src.includes("this.lastRenderFp = this.stateFp();"), "渲染完成后记录状态指纹");
});

test("月份/日期/颗粒度切换与月历点击均调用 this.render()", () => {
  const renderCalls = src.match(/this\.render\(\)/g) ?? [];
  assert.ok(renderCalls.length >= 18, `渲染入口数量不足（${renderCalls.length}），疑似有按钮仍绕开 render()`);
});
