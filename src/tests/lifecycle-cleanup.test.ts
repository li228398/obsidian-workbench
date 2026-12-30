// 插件生命周期清理回归单测（2026-12-30 审查修复）：
// 1) 验收标记诊断工具原先在模块顶层无条件挂 document 点击/按键捕获监听，且 wb-review-* 窗口事件
//    随模块求值注册、卸载不摘 —— 日常不用也常驻监听，插件每次重载还会叠一份旧实例（旧闭包 / 幽灵弹层）。
//    现在轨迹监听只在面板开启期间 bind/unbind，窗口事件与清理走 main.ts 的 registerDomEvent / register。
// 2) 变更总览条管理器构造器挂了 window 的 wb-change-ruler-compare 监听，此前从不解绑；
//    现在有 dispose() 且由 01 模块卸载时调用。
// 3) 头部卡 ResizeObserver 随每次 render 新建、旧 observer 从不 disconnect 会把已摘下的卡头 DOM 留住；
//    现在元素脱离文档后自断，且首帧未入树时不会误断。

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (...parts: string[]): string => readFileSync(join(process.cwd(), ...parts), "utf8");

const reviewMarker = read("src", "core", "review", "review-marker.ts");
const mainTs = read("src", "main.ts");
const changeRuler = read("src", "modules", "changelog", "ports", "01", "ui", "change-ruler.ts");
const changelogIndex = read("src", "modules", "changelog", "index.ts");
const headerCard = read("src", "modules", "changelog", "ports", "01", "ui", "header-card.ts");

test("验收标记：轨迹监听只在 bind/unbind 配对，模块顶层不再无条件挂 document 监听", () => {
  const top = reviewMarker.slice(0, reviewMarker.indexOf("function bind(): void"));
  assert.ok(!/document\.addEventListener\(/.test(top), "模块顶层不得直接 document.addEventListener");
  assert.ok(!/window\.addEventListener\("wb-review-/.test(reviewMarker), "wb-review-* 不得在模块顶层注册");
  const bindBody = reviewMarker.slice(reviewMarker.indexOf("function bind(): void"), reviewMarker.indexOf("function unbind(): void"));
  const unbindBody = reviewMarker.slice(reviewMarker.indexOf("function unbind(): void"), reviewMarker.indexOf("function schedulePins"));
  for (const ev of ['"click", traceClick', '"keydown", traceKey']) {
    assert.ok(bindBody.includes(`addEventListener(${ev}`), `bind() 缺少 ${ev}`);
    const [, type, fn] = /"(click|keydown)", (trace\w+)/.exec(ev)!;
    assert.ok(unbindBody.includes(`removeEventListener("${type}", ${fn}`), `unbind() 缺少 ${ev} 的摘除`);
  }
});

test("验收标记：窗口事件经 main.ts 走插件生命周期注册，并在卸载时关面板", () => {
  assert.ok(reviewMarker.includes("export function installReviewMarkerHooks("), "需导出 installReviewMarkerHooks");
  assert.ok(mainTs.includes("installReviewMarkerHooks("), "main.ts 需调用 installReviewMarkerHooks");
  assert.ok(mainTs.includes("registerDomEvent("), "窗口事件必须走 registerDomEvent（卸载自动摘）");
  assert.ok(reviewMarker.includes("registerCleanup(() => {"), "需注册卸载清理");
  assert.ok(reviewMarker.includes("if (active) setActive(false)"), "卸载时若面板开着要退回关闭态");
});

test("变更总览条：管理器有 dispose() 摘窗口监听并清定时器/总览条，由 01 模块卸载调用", () => {
  const start = changeRuler.indexOf("\tdispose(): void {");
  assert.ok(start > 0, "ChangeRulerManager 缺少 dispose()");
  const body = changeRuler.slice(start, start + 700);
  assert.ok(body.includes('removeEventListener("wb-change-ruler-compare"'), "dispose 必须摘掉 wb-change-ruler-compare");
  assert.ok(body.includes("clearTimeout("), "dispose 必须清理去抖定时器");
  assert.ok(body.includes("s.destroy()"), "dispose 必须销毁已挂总览条");
  assert.ok(changelogIndex.includes("rulerRef.dispose()"), "01 模块卸载时必须 dispose 变更总览条管理器");
  assert.ok(changelogIndex.includes("disposers.push(() => rulerRef.dispose())"), "dispose 需挂进 disposers");
});

test("头部卡：ResizeObserver 脱离文档自断，首次未入树不误断", () => {
  assert.ok(headerCard.includes("wasConnected"), "需记录是否曾经入树");
  assert.ok(headerCard.includes("ro.disconnect()"), "脱离文档后需 disconnect");
  const i = headerCard.indexOf("wasConnected");
  const snippet = headerCard.slice(i, i + 600);
  assert.ok(/root\.isConnected[\s\S]*wasConnected = true/.test(snippet), "在文档内先记 wasConnected");
  assert.ok(/else if \(wasConnected\)\s*\{\s*ro\.disconnect\(\)/.test(snippet), "曾入树且现已脱离才断开");
});
