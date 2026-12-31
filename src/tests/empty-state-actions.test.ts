// 空态「多出口」扩展单测（2026-12-31 审查 P1：空态三件套 = 总数 + 为什么是 0 + 一键下一步）。
//
// 钉住两套空态组件的行为：
//   1. ui/empty-state.ts（01 仓库变动）—— buildEmptyState 支持 actions 并列按钮：
//      第 1 颗默认主按钮、其余默认次按钮（data-tone="ghost"），显式 primary 可覆盖，点击各自路由；
//      旧单 action 写法仍然可用（向后兼容）。
//   2. design/kit.ts（03 超级大纲）—— emptyState 的 actions 也并排渲染（.hd-empty-actions），
//      单 action 时自动升为主按钮（hd-btn--primary），一屏仍只有一颗 primary。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

// jsdom 没装 @types，走 createRequire 拿 any；测试里只用到 window/document 的最小面
const nodeRequire = createRequire(import.meta.url);
const { JSDOM } = nodeRequire("jsdom") as { JSDOM: new (html: string) => { window: any } };
const dom = new JSDOM("<!doctype html><html><body></body></html>");
const win: any = dom.window;
const g = globalThis as any;
g.window = win;
g.document = win.document;
g.HTMLElement = win.HTMLElement;
g.Element = win.Element;
g.Node = win.Node;

// Obsidian 在 HTMLElement.prototype 上补的那几个方法，这里按最小可用集补上
const P = win.HTMLElement.prototype as any;
P.createEl = function (tag: string, o: { cls?: string; text?: string } = {}) {
  const el = win.document.createElement(tag);
  if (o.cls) el.className = o.cls;
  if (o.text !== undefined) el.textContent = String(o.text);
  this.appendChild(el);
  return el;
};
P.createDiv = function (o: { cls?: string; text?: string } = {}) {
  return this.createEl("div", o);
};
P.createSpan = function (o: { cls?: string; text?: string } = {}) {
  return this.createEl("span", o);
};
P.setText = function (t: string) {
  this.textContent = String(t);
};
P.empty = function () {
  this.innerHTML = "";
};

const { buildEmptyState } = await import("../modules/changelog/ports/01/ui/empty-state.ts");
const kit = await import("../modules/outline/ports/03/design/kit.ts");

test("buildEmptyState：actions 并列渲染，第 1 颗主动作、其余 ghost，点击各自路由", () => {
  const hits: string[] = [];
  const el = buildEmptyState({
    text: "编年史 · 0 条事实",
    sub: "账本还没有事实",
    actions: [
      { label: "打开变动浏览器", onClick: () => hits.push("explorer") },
      { label: "刷新", onClick: () => hits.push("refresh") },
    ],
  });
  const row = el.querySelector(".vc-empty-state-actions");
  assert.ok(row, "应渲染 .vc-empty-state-actions 按钮排");
  const btns = Array.from(el.querySelectorAll<HTMLButtonElement>(".vc-empty-state-action"));
  assert.equal(btns.length, 2);
  assert.equal(btns[0].textContent, "打开变动浏览器");
  assert.equal(btns[0].dataset.tone, undefined, "第 1 颗默认主按钮（无 ghost 标记）");
  assert.equal(btns[1].dataset.tone, "ghost", "其余默认次按钮");
  btns[0].dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
  btns[1].dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
  assert.deepEqual(hits, ["explorer", "refresh"]);
});

test("buildEmptyState：显式 primary 可反转主次；旧的单个 action 仍可用", () => {
  const el = buildEmptyState({
    text: "x",
    actions: [
      { label: "次", onClick: () => {}, primary: false },
      { label: "主", onClick: () => {}, primary: true },
    ],
  });
  const btns = Array.from(el.querySelectorAll<HTMLButtonElement>(".vc-empty-state-action"));
  assert.equal(btns[0].dataset.tone, "ghost");
  assert.equal(btns[1].dataset.tone, undefined);

  let clicked = 0;
  const legacy = buildEmptyState({ text: "y", action: { label: "重试", onClick: () => clicked++ } });
  const one = legacy.querySelector<HTMLButtonElement>(".vc-empty-state-action");
  assert.ok(one);
  assert.equal(one!.textContent, "重试");
  one!.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
  assert.equal(clicked, 1);
});

test("kit.emptyState：actions 走 .hd-empty-actions，单 action 升为主按钮", () => {
  const host = win.document.createElement("div");
  let a = 0;
  kit.emptyState(host, {
    title: "还没有收藏 · 0 条",
    desc: "点下面按钮收藏",
    actions: [
      { label: "收藏当前标题", icon: "bookmark-plus", onClick: () => a++ },
      { label: "看全库", onClick: () => a++ },
    ],
  });
  const row = host.querySelector(".hd-empty-actions");
  assert.ok(row, "应渲染 .hd-empty-actions");
  const btns = Array.from(row.querySelectorAll("button")) as any[];
  assert.equal(btns.length, 2);
  assert.ok(btns[0].classList.contains("hd-btn--primary"), "第 1 颗默认 primary");
  assert.ok(!btns[1].classList.contains("hd-btn--primary"), "第 2 颗不是 primary（一屏一颗）");
  btns[0].dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
  btns[1].dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
  assert.equal(a, 2);

  const host2 = win.document.createElement("div");
  kit.emptyState(host2, { title: "空", action: { label: "新建", onClick: () => {} } });
  const single = host2.querySelector(".hd-empty-actions button") as any;
  assert.ok(single && single.classList.contains("hd-btn--primary"), "单 action 也是主按钮");
});
