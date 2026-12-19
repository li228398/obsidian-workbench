// 布局自检（src/design/layout-probe.ts）纯函数单测：
// 占比换算 + 压扁 / 横向裁切 / 模块占比异常判定 + 短标签。

import { test } from "node:test";
import assert from "node:assert/strict";

import { pctOf, detectZoneIssues, squeezeShortLabel, nativeRelationLabel, parseCssRgb, isNearWhiteBg } from "../design/layout-probe.ts";

const base = {
  w: 600,
  h: 300,
  clientW: 600,
  clientH: 300,
  scrollW: 600,
  scrollH: 300,
  overflowX: "visible",
  overflowY: "visible",
  state: "ok" as const,
  tier: "inner",
  pctW: 100,
  pctH: 50,
  hasContent: true,
  baseW: 600,
  baseH: 600,
};

test("pctOf：占比保留 1 位小数，基准为 0 时返回 0", () => {
  assert.equal(pctOf(360, 720), 50);
  assert.equal(pctOf(1, 3), 33.3);
  assert.equal(pctOf(10, 0), 0);
});

test("detectZoneIssues：正常分区不误报", () => {
  assert.deepEqual(detectZoneIssues(base), []);
});

test("detectZoneIssues：隐藏与零尺寸", () => {
  assert.deepEqual(detectZoneIssues({ ...base, state: "hidden" }), ["不可见"]);
  assert.deepEqual(detectZoneIssues({ ...base, state: "zero" }), ["被压扁（零尺寸）"]);
  assert.deepEqual(detectZoneIssues({ ...base, h: 0, w: 0 }), ["被压扁（零尺寸）"]);
});

test("detectZoneIssues：过矮有内容判压扁（按层级阈值），空容器 / 小组件不误判", () => {
  const short = detectZoneIssues({ ...base, tier: "head", h: 16, clientH: 16, scrollH: 16 });
  assert.ok(short.some((s) => s.includes("被压扁")));
  assert.deepEqual(detectZoneIssues({ ...base, tier: "head", h: 16, clientH: 16, scrollH: 16, hasContent: false }), []);
  // 组件阈值更低：20px 热力图小格 / 图标不应被当成压扁
  assert.deepEqual(detectZoneIssues({ ...base, tier: "inner", h: 20, clientH: 20, scrollH: 20, hasContent: true, w: 20, pctH: 3.3 }), []);
});

test("detectZoneIssues：overflow hidden 内容超出判高度被硬裁；auto 列表可滚动不误报", () => {
  const clipped = detectZoneIssues({ ...base, overflowY: "hidden", clientH: 200, scrollH: 500 });
  assert.ok(clipped.some((s) => s.includes("高度被硬裁")));
  assert.deepEqual(detectZoneIssues({ ...base, overflowY: "auto", clientH: 300, scrollH: 800 }), []);
  const tiny = detectZoneIssues({ ...base, overflowY: "auto", clientH: 80, scrollH: 400 });
  assert.ok(tiny.some((s) => s.includes("可视高度过小")));
});

test("detectZoneIssues：横向被裁 / 横向溢出 / 过窄", () => {
  const hClip = detectZoneIssues({ ...base, overflowX: "hidden", clientW: 300, scrollW: 420 });
  assert.ok(hClip.some((s) => s.includes("横向被裁")));
  const hScroll = detectZoneIssues({ ...base, overflowX: "auto", clientW: 300, scrollW: 420 });
  assert.ok(hScroll.some((s) => s.includes("横向溢出")));
  const narrow = detectZoneIssues({ ...base, tier: "list", w: 100, clientW: 100, scrollW: 100, hasContent: true, pctW: 16.7 });
  assert.ok(narrow.some((s) => s.includes("宽度被压扁")));
});

test("detectZoneIssues：模块占高异常只判命名分区", () => {
  const listSmall = detectZoneIssues({ ...base, tier: "list", h: 100, clientH: 100, scrollH: 100, pctH: 16.7, baseH: 600 });
  assert.ok(listSmall.some((s) => s.includes("列表区占比偏小")));
  const headBig = detectZoneIssues({ ...base, tier: "head", h: 360, clientH: 360, scrollH: 360, pctH: 60, baseH: 600 });
  assert.ok(headBig.some((s) => s.includes("头卡占比过大")));
  // 同尺寸的普通组件不判占比异常
  const innerSmall = detectZoneIssues({ ...base, tier: "inner", h: 100, clientH: 100, scrollH: 100, pctH: 16.7, baseH: 600 });
  assert.deepEqual(innerSmall, []);
});

test("nativeRelationLabel：原生栏与可用区关系文案", () => {
  assert.equal(nativeRelationLabel("overlap"), "与可用区重叠");
  assert.equal(nativeRelationLabel("above"), "位于可用区上方（占位）");
  assert.equal(nativeRelationLabel("below"), "位于可用区下方（占位）");
  assert.equal(nativeRelationLabel("hidden"), "隐藏");
});

test("squeezeShortLabel：短标签映射", () => {
  assert.equal(squeezeShortLabel([], "ok"), "");
  assert.equal(squeezeShortLabel(["不可见"], "hidden"), "隐藏");
  assert.equal(squeezeShortLabel(["被压扁（零尺寸）"], "zero"), "零尺寸");
  assert.equal(squeezeShortLabel(["高度被硬裁（内容 500px / 可视 200px）"], "ok"), "压扁");
  assert.equal(squeezeShortLabel(["横向被裁（内容 420px / 可视 300px）"], "ok"), "横向裁切");
  assert.equal(squeezeShortLabel(["宽度被压扁（100px，占可用宽 12.5%）"], "ok"), "过窄");
  assert.equal(squeezeShortLabel(["列表区占比偏小（占高 16.7%）"], "ok"), "占比异常");
});

test("parseCssRgb：rgb/rgba/斜杠透明度解析，其他格式返回 null", () => {
  assert.deepEqual(parseCssRgb("rgb(255, 255, 255)"), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(parseCssRgb("rgba(250, 251, 252, 0.5)"), { r: 250, g: 251, b: 252, a: 0.5 });
  assert.deepEqual(parseCssRgb("rgb(255 255 255 / 30%)"), { r: 255, g: 255, b: 255, a: 0.3 });
  assert.equal(parseCssRgb("transparent"), null);
  assert.equal(parseCssRgb("color-mix(in srgb, #fff 50%, transparent)"), null);
});

test("isNearWhiteBg：近白判定含阈值与透明度口径", () => {
  assert.equal(isNearWhiteBg("rgb(255, 255, 255)"), true);
  assert.equal(isNearWhiteBg("rgb(250, 250, 250)"), true);
  assert.equal(isNearWhiteBg("rgb(249, 250, 250)"), false);
  // 半透明白不算纯白点（洒在纸底上呈现的不是 #fff）
  assert.equal(isNearWhiteBg("rgba(255, 255, 255, 0.14)"), false);
  assert.equal(isNearWhiteBg("rgb(63, 125, 89)"), false);
  assert.equal(isNearWhiteBg("transparent"), false);
});
