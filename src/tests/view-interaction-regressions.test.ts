// 视图交互回归单测（2026-12-30 审查批二）：
// A) 未完成笔记：搜索输入框原来每敲一个字就 renderDom() 整页重建（输入框被换掉 → 丢焦点、IME 组字被打断），
//    且 800ms 防抖刷新整页重绘会把列表滚动跳回顶部。现改为：组字期不重建 + 重建后回焦还原光标；
//    列表条件未变的重绘恢复滚动位置。
// B) 频道视图：时间窗滑块 input 直接 this.render()，拖动中 contentEl.empty() 把滑块换掉导致拖一格就断；
//    现改为拖动只更新标签，change 时才重绘，并给键盘步进还原焦点。
// C) 属性浏览器：.vc-pt-body 是滚动容器，整页重绘后从不恢复滚动；现改为条件未变时保留滚动位置。

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (...parts: string[]): string => readFileSync(join(process.cwd(), ...parts), "utf8");

const incomplete = read("src", "modules", "changelog", "ports", "01", "views", "incomplete-notes-view.ts");
const channel = read("src", "modules", "changelog", "ports", "01", "views", "channel-view.ts");
const propTree = read("src", "modules", "changelog", "ports", "01", "views", "property-tree-view.ts");
const bookmark = read("src", "modules", "outline", "ports", "03", "bookmark-view.ts");

test("未完成笔记：搜索框组字期不重建，重建后回焦并还原光标", () => {
  assert.ok(incomplete.includes("searchComposing"), "需有组字期标记");
  assert.ok(incomplete.includes('search.addEventListener("compositionstart"'), "需监听 compositionstart");
  assert.ok(incomplete.includes('search.addEventListener("compositionend"'), "需监听 compositionend 并在结束时落一次渲染");
  const inputHandler = incomplete.slice(incomplete.indexOf('search.addEventListener("input"'), incomplete.indexOf('search.addEventListener("input"') + 400);
  assert.ok(/if \(this\.searchComposing \|\| \(ev as InputEvent\)\.isComposing\) return;/.test(inputHandler), "组字期 input 必须直接返回不重建");
  assert.ok(incomplete.includes("searchHadFocus"), "需记录搜索框是否持有焦点");
  assert.ok(incomplete.includes("nextSearch.focus()"), "重建后需恢复搜索框焦点");
  assert.ok(incomplete.includes("setSelectionRange(pos, pos)"), "重建后需还原光标位置");
});

test("未完成笔记：列表条件未变的重绘恢复滚动位置，换条件回顶部", () => {
  assert.ok(incomplete.includes("lastRenderKey"), "需有上次渲染条件键");
  assert.ok(incomplete.includes("const keepScroll = this.lastRenderKey === listKey && this.listEl ? this.listEl.scrollTop : 0;"), "条件相同才保留 scrollTop");
  assert.ok(incomplete.includes("if (keepScroll > 0) list.scrollTop = keepScroll;"), "渲染结束后恢复列表滚动");
  assert.ok(incomplete.includes("this.listEl = list;"), "需记录列表滚动容器");
});

test("频道视图：时间窗滑块拖动中不整页重绘，change 后再应用筛选并回焦", () => {
  const i = channel.indexOf('slider.addEventListener("input"');
  assert.ok(i > 0, "需存在滑块 input 监听");
  const handler = channel.slice(i, channel.indexOf('slider.addEventListener("change"', i));
  assert.ok(!/this\.render\(\)/.test(handler), "input 处理器内不得直接 this.render()（会换掉正在拖的滑块）");
  assert.ok(/vc-ch-window-label/.test(handler) && /textContent/.test(handler), "拖动过程应实时更新标签文案");
  assert.ok(channel.includes('slider.addEventListener("change", () => this.render())'), "松手 / 步进后 change 再重绘应用筛选");
  assert.ok(channel.includes("sliderHadFocus"), "需记录滑块焦点");
  assert.ok(channel.includes('.querySelector<HTMLElement>(".vc-ch-window-slider")?.focus()'), "重绘后需把焦点还给新滑块");
});

test("属性浏览器：整页重绘按列表条件恢复滚动位置", () => {
  assert.ok(propTree.includes("lastRenderedKey"), "需有上次渲染条件键");
  assert.ok(propTree.includes("const keepScroll = this.lastRenderedKey === listKey && this.bodyEl ? this.bodyEl.scrollTop : 0;"), "条件相同才保留旧 bodyEl 的 scrollTop");
  assert.ok(propTree.includes("if (keepScroll > 0) this.bodyEl.scrollTop = keepScroll;"), "renderBody 后恢复滚动");
});

test("大纲收藏：重绘恢复滚动位置，两个搜索框都有组字期守卫", () => {
  assert.ok(bookmark.includes("private lastRenderKey = \"\""), "需有上次渲染条件键");
  assert.ok(bookmark.includes("const keepScroll = this.lastRenderKey === renderKey ? container.scrollTop : 0;"), "条件相同才保留容器滚动位置");
  assert.ok(bookmark.includes("if (keepScroll > 0) container.scrollTop = keepScroll;"), "收藏列表渲染后恢复滚动");
  assert.ok(bookmark.includes("this.renderWaypoints(container.createDiv({ cls: \"hdbm-wp-host\" }), keepScroll)"), "路标页也要把滚动量传下去");
  assert.ok(bookmark.includes("if (keepScroll > 0 && host.parentElement) host.parentElement.scrollTop = keepScroll;"), "路标页渲染后恢复外层滚动");
  assert.ok(bookmark.includes('searchInput.addEventListener("compositionstart"'), "收藏搜索框需监听 compositionstart");
  assert.ok(bookmark.includes("if (composing || (ev as InputEvent).isComposing) return;"), "收藏搜索框组字期不得触发筛选重绘");
  assert.ok(bookmark.includes('search.addEventListener("compositionstart"'), "路标搜索框需监听 compositionstart");
  assert.ok(bookmark.includes("if (wpComposing || (ev as InputEvent).isComposing) return;"), "路标搜索框组字期不得重绘");
});

test("大纲收藏（批四）：搜索框重建后光标回原位置，路标页空结果也回焦", () => {
  // 收藏页：记录 / 还原光标位置，不再固定跳末尾
  assert.ok(bookmark.includes("this.searchCaret = searchInput.selectionStart;"), "需记录收藏搜索框光标");
  assert.ok(bookmark.includes("Math.min(this.searchCaret ?? searchInput.value.length, searchInput.value.length)"), "回焦时按记录位置还原光标");
  // 路标页：同样记录/还原光标，且回焦块位于空结果分支之前
  assert.ok(bookmark.includes("this.waypointCaret = search.selectionStart;"), "需记录路标搜索框光标");
  assert.ok(bookmark.includes("Math.min(this.waypointCaret ?? search.value.length, search.value.length)"), "路标搜索回焦按记录位置");
  const wpFocus = bookmark.indexOf("if (this.waypointSearchFocused) {");
  const wpEmpty = bookmark.indexOf("if (sorted.length === 0) {", wpFocus > 0 ? wpFocus - 1200 : 0);
  assert.ok(wpFocus > 0, "路标页需有回焦块");
  assert.ok(wpEmpty > wpFocus, "路标回焦块必须在空结果分支之前（搜到 0 条也保持焦点）");
  assert.ok(!/没有匹配的路标[\s\S]{0,60}?return;/.test(bookmark), "空结果分支不得提前 return 跳过回焦与滚动恢复");
});
