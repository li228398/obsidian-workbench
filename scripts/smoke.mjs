// 冒烟闸门（M2-8b）
//
// 目的：九个已注册视图一个都没在 Obsidian 里点过。GUI 绑不上（历史结论），
// 那就用最小代价换一个"至少能构造、能 onOpen、能画出东西"的证据：
//   · jsdom 提供 DOM，并补上 Obsidian 给 Element 加的那套 createEl/createDiv/empty…
//   · 一个手写的小 obsidian 模块替身（只实现本项目真实用到的那 12 个运行时导出）
//   · 加载生产构建 main.js → onload → 逐个视图 new + onOpen → 断言 contentEl 有子节点
//
// 这不是"实机验收"的替代品，是它的前一道闸：它抓得住"桥少给了东西"、"渲染路径里
// 解引用了 undefined"这类整批复制型错误；抓不住布局、样式、滚动这些要看真机的部分。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Module from "node:module";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";

const ROOT = process.cwd();
const BUNDLE = path.join(ROOT, "main.js");
const viewTimings = [];
if (!fs.existsSync(BUNDLE)) {
  console.error("没有 main.js，先跑 node esbuild.config.mjs production");
  process.exit(1);
}

// ---------- DOM ----------
const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.MouseEvent = window.MouseEvent;
globalThis.KeyboardEvent = window.KeyboardEvent;
globalThis.CustomEvent = window.CustomEvent;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = (fn) => setTimeout(() => fn(Date.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
// jsdom 的 window.MutationObserver 不一定被挂到 Node 全局；FieldManorView 用它观察 body class 做主题切换。
// 缺则补 no-op stub（冒烟不验主题观察，真机 Electron 自带）。
globalThis.MutationObserver =
  window.MutationObserver ??
  class {
    observe() {}
    disconnect() {}
    takeRecords() { return []; }
  };

/** Obsidian 给 DOM 元素加的那套快捷方法（项目里到处在用） */
function installObsidianDom() {
  const P = window.HTMLElement.prototype;
  const toNode = (v) => (typeof v === "string" ? window.document.createTextNode(v) : v);

  P.createEl = function (tag, o = {}) {
    const el = window.document.createElement(tag);
    if (o.cls) el.className = Array.isArray(o.cls) ? o.cls.join(" ") : o.cls;
    if (o.text !== undefined) el.textContent = String(o.text);
    if (o.attr) for (const [k, v] of Object.entries(o.attr)) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
    if (o.type) el.setAttribute("type", o.type);
    if (o.placeholder) el.setAttribute("placeholder", o.placeholder);
    if (o.value !== undefined) el.value = o.value;
    this.appendChild(el);
    return el;
  };
  P.createDiv = function (o) { return this.createEl("div", typeof o === "string" ? { cls: o } : o); };
  P.createSpan = function (o) { return this.createEl("span", typeof o === "string" ? { cls: o } : o); };
  // Obsidian 还往全局挂了 createEl / createDiv / createSpan（不挂在元素上，直接裸调）。
  // 重复大纲浏览器的异步渲染就用了裸 createEl —— 少这一个就是 unhandledRejection。
  globalThis.createEl = function (tag, o = {}, cb) {
    const el = window.document.createElement(tag);
    if (o.cls) el.className = Array.isArray(o.cls) ? o.cls.join(" ") : o.cls;
    if (o.text !== undefined) el.textContent = String(o.text);
    if (o.attr) for (const [k, v] of Object.entries(o.attr)) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
    if (typeof cb === "function") cb(el);
    return el;
  };
  globalThis.createDiv = (o) => globalThis.createEl("div", typeof o === "string" ? { cls: o } : o);
  globalThis.createSpan = (o) => globalThis.createEl("span", typeof o === "string" ? { cls: o } : o);

  P.createSvg = function (tag, o = {}) {
    const el = window.document.createElementNS("http://www.w3.org/2000/svg", tag);
    if (o.cls) el.setAttribute("class", o.cls);
    if (o.attr) for (const [k, v] of Object.entries(o.attr)) el.setAttribute(k, String(v));
    this.appendChild(el);
    return el;
  };
  P.empty = function () { while (this.firstChild) this.removeChild(this.firstChild); return this; };
  P.detach = function () { this.remove(); return this; };
  P.addClass = function (...c) { this.classList.add(...c.filter(Boolean)); return this; };
  P.removeClass = function (...c) { this.classList.remove(...c.filter(Boolean)); return this; };
  P.toggleClass = function (c, on) { this.classList.toggle(c, !!on); return this; };
  P.hasClass = function (c) { return this.classList.contains(c); };
  P.setText = function (t) { this.textContent = t == null ? "" : String(t); return this; };
  P.setAttr = function (k, v) { if (v === null || v === undefined) this.removeAttribute(k); else this.setAttribute(k, String(v)); return this; };
  P.appendText = function (t) { this.appendChild(toNode(t)); return this; };
  P.show = function () { this.style.display = ""; return this; };
  P.hide = function () { this.style.display = "none"; return this; };
  P.onClickEvent = function (fn) { this.addEventListener("click", fn); return this; };
  P.on = function (ev, sel, fn) {
    if (typeof sel === "function") this.addEventListener(ev, sel);
    else this.addEventListener(ev, (e) => { const t = e.target; if (t && t.closest && t.closest(sel)) fn(e, t); });
    return this;
  };
  P.setCssStyles = function (s) { Object.assign(this.style, s); return this; };
  P.setCssProps = function (p) { Object.assign(this.style, p); return this; };
  window.SVGElement.prototype.createSvg = P.createSvg;

  // Obsidian 的 DOM 上还有 `find/findAll/closest` 之类，jsdom 已有 closest，补前两个
  P.findAll = function (sel) { return [...this.querySelectorAll(sel)]; };
  P.find = function (sel) { return this.querySelector(sel); };
}
installObsidianDom();

const errors = [];
const cssWarns = [];
// 用户报障探针（2026-12-15）：菜单/功能入口"点了没反应、模态打不开"的开合证据
const modalProbe = [];
let failedModal = false;
function noteError(where, e) {
  errors.push(`${where}: ${e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : e}`);
}

// 异步渲染里的未捕获 rejection 与 console.error 也要算进来：搬迁件大量用 void 起异步任务，
// 有的被自己的 try/catch 兜住，有的没有 —— 后者在真机上就是控制台一片红。
process.on("unhandledRejection", (e) => noteError("unhandledRejection", e));
const realConsoleError = console.error.bind(console);
console.error = (...a) => {
  const msg = a.map(String).join(" ");
  // jsdom 的 cssstyle 比 Chromium 严格：legacy CSS 末尾多余的 `}` 等宽容语法会报
  // "Could not parse CSS stylesheet"，真机 Electron 不报（writing-desk 原仓 CSS 即有此写法）。
  // 归为软提示不算失败，避免把逐字节一致的搬迁件逼成 jsdom 误报红。
  if (msg.includes("Could not parse CSS stylesheet")) {
    cssWarns.push("CSS 解析提示（jsdom 严格 / 真机宽容）");
    realConsoleError(...a);
    return;
  }
  errors.push("console.error: " + msg.slice(0, 300));
  realConsoleError(...a);
};

// ---------- obsidian 替身 ----------
class TAbstractFile { constructor(p) { this.path = p; this.name = path.basename(p); } }
class TFile extends TAbstractFile {
  constructor(p) {
    super(p);
    this.extension = (p.split(".").pop() || "").toLowerCase();
    this.basename = path.basename(p, "." + this.extension);
    this.stat = { mtime: Date.now(), ctime: Date.now(), size: 0 };
  }
}
class TFolder extends TAbstractFile { constructor(p) { super(p); this.children = []; } }

class Notice {
  constructor(message, timeout) { notices.push({ message: String(message), timeout }); }
}
const notices = [];

class Menu {
  constructor() { this.items = []; globalThis.__lastMenu = this; }
  addItem(cb) { const item = { setTitle() { return item; }, setIcon() { return item; }, onClick(fn) { item._fn = fn; return item; } }; cb(item); this.items.push(item); return this; }
  addSeparator() { return this; }
  showAtMouseEvent() { return this; }
  showAtPosition() { return this; }
}

class Modal {
  // M3-65：原 stub 的 contentEl 是游离 div，open() 不挂 DOM —— 于是「真点一次弹窗」类探针
  // 永远查不到 .hb-xxx，假红。按真机 Obsidian 的结构补：containerEl > modalEl > (titleEl, contentEl)，
  // open() 挂到 body、close() 摘掉。不改产品代码，只让探针看得见。
  constructor(app) {
    this.app = app;
    this.containerEl = window.document.createElement("div");
    if (typeof this.containerEl.addClass === "function") this.containerEl.addClass("modal-container");
    this.modalEl = this.containerEl;
    this.titleEl = window.document.createElement("div");
    this.contentEl = window.document.createElement("div");
    this.modalEl.appendChild(this.titleEl);
    this.modalEl.appendChild(this.contentEl);
    // 真 Modal 自带 scope（快捷键注册用）；P3-2 起导航弹窗真的会注册 Ctrl+K / ↑↓ / 1-3。
    this.scope = { register: () => () => {}, unregister: () => {} };
  }
  open() {
    window.document.body.appendChild(this.containerEl);
    try { this.onOpen && this.onOpen(); } catch (e) { noteError("Modal.open", e); }
  }
  close() {
    this.containerEl.remove();
    try { this.onClose && this.onClose(); } catch (e) { noteError("Modal.close", e); }
  }
}

class Setting {
  static count = 0;
  constructor(containerEl) {
    this.containerEl = containerEl;
    this.settingEl = window.document.createElement("div");
    // 2026-12-27：新设置页多选控件会直接用 setting.controlEl 接管区域，替身补齐三栏结构
    this.infoEl = window.document.createElement("div");
    this.controlEl = window.document.createElement("div");
    this.settingEl.appendChild(this.infoEl);
    this.settingEl.appendChild(this.controlEl);
    // 真 Obsidian 会把 settingEl 挂进容器；替身原来只建不挂，导致冒烟里数 DOM 永远数不到设置项。
    // M3-85 实测：16 项的 changelog 区只数出 7 个 div（3 个组头 + 导航/容器），
    // 而旧的 `< 6` 断言是靠这 7 个巧合通过的 —— 一项都没画出来也会绿。
    containerEl?.appendChild?.(this.settingEl);
    Setting.count += 1;
  }
  setName() { return this; }
  setDesc() { return this; }
  setHeading() { return this; }
  setClass(cls) {
    this._cls = cls;
    // 真 Obsidian 的 setClass 会写进 class；替身原来只记在字段里，于是冒烟无法按类数设置项。
    for (const c of String(cls ?? "").split(/\s+/).filter(Boolean)) this.settingEl?.classList?.add?.(c);
    return this;
  }
  addText(cb) { cb(this._input()); return this; }
  addTextArea(cb) { cb(this._input()); return this; }
  addToggle(cb) { cb({ setValue() { return this; }, onChange() { return this; } }); return this; }
  addColorPicker(cb) {
    const c = { setValue() { return c; }, onChange() { return c; } };
    cb(c);
    return this;
  }
  addDropdown(cb) {
    const d = { addOption() { return d; }, setValue() { return d; }, onChange() { return d; } };
    cb(d);
    return this;
  }
  addSlider(cb) {
    const s = { setLimits() { return s; }, setValue() { return s; }, setDynamicTooltip() { return s; }, onChange() { return s; } };
    cb(s);
    return this;
  }
  addButton(cb) {
    const b = { setButtonText() { return b; }, setCta() { return b; }, setWarning() { return b; }, onClick(fn) { b._fn = fn; return b; } };
    cb(b);
    return this;
  }
  addExtraButton(cb) {
    const b = { setIcon() { return b; }, setTooltip() { return b; }, onClick(fn) { b._fn = fn; return b; } };
    cb(b);
    return this;
  }
  _input() {
    const input = { inputEl: window.document.createElement("input"), setPlaceholder() { return input; }, setValue() { return input; }, onChange() { return input; } };
    return input;
  }
}

class PluginSettingTab {
  constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = window.document.createElement("div"); }
}

class WorkspaceLeaf {
  constructor(app) {
    this.app = app;
    this.view = null;
    this.containerEl = window.document.createElement("div");
  }
  async setViewState(state) { await this.app.__setView(this, state); }
  getViewState() { return { type: this.view?.getViewType?.() }; }
  async openFile() {}
  async detach() {}
}

class View {
  constructor(leaf) {
    this.leaf = leaf;
    this.app = leaf.app;
    this.containerEl = window.document.createElement("div");
    this.containerEl.classList.add("workspace-leaf-content");
    // 真实 Obsidian 的结构是 containerEl > [view-header, view-content]：
    // 01 的搬迁件里有 `this.containerEl.children[1]` 取"内容区"的写法（书架 222/378 行），
    // 替身若只有 contentEl 一个孩子，children[1] 就是 undefined，视图当场 "Cannot read properties of undefined"。
    // 所以这里照真实结构补一个 header 占位，不可省。
    this.headerEl = window.document.createElement("div");
    this.headerEl.classList.add("view-header");
    this.containerEl.appendChild(this.headerEl);
    this.contentEl = window.document.createElement("div");
    this.contentEl.classList.add("view-content");
    this.containerEl.appendChild(this.contentEl);
    // 可见性判断（M3-18）：仪表盘 `isVisible()` 优先认 `containerEl.isShown`，否则回退 `offsetParent !== null`。
    // 替身的 containerEl 从不挂进 document.body，offsetParent 恒为 null → 会被判"不可见"，
    // render 首行 `if (!this.isVisible()) return;` 直接退出，只剩 headerEl+contentEl 两个空节点。
    // 照 Obsidian 真实语义补 isShown() 返回 true，别靠把替身挂 body（那会引入全局 DOM 噪音）。
    this.containerEl.isShown = () => true;
  }
  getViewType() { return "view"; }
  getDisplayText() { return ""; }
  getIcon() { return ""; }
  registerEvent(ref) { (this._refs ||= []).push(ref); }
  register(ref) { (this._refs ||= []).push(ref); }
  registerDomEvent(el, type, cb) { el?.addEventListener?.(type, cb); return undefined; }
  registerInterval(id) { (this._refs ||= []).push(id); return id; }
  addChild(c) { (this._children ||= []).push(c); return c; }
}

class ItemView extends View {
  constructor(leaf) {
    super(leaf);
    this.navigation = false;
  }
  async onOpen() {}
  async onClose() {}
}

class MarkdownView extends View {
  constructor(leaf) {
    super(leaf);
    this.editor = { lineCount: () => 1, setCursor() {}, scrollIntoView() {}, getCursor: () => ({ line: 0, ch: 0 }) };
  }
}

class Plugin {
  constructor(app, manifest) {
    this.app = app;
    this.manifest = manifest;
    this._data = undefined;
  }
  async loadData() { return this._data ?? null; }
  async saveData(d) { this._data = d; }
  addCommand(c) { (this._commands ||= []).push(c); return c; }
  addRibbonIcon(icon, title, cb) {
    const el = window.document.createElement("div");
    el.className = "side-dock-ribbon-action";
    el.setAttribute("data-icon", String(icon ?? ""));
    el.setAttribute("aria-label", String(title ?? ""));
    el.addEventListener("click", () => cb?.(new window.MouseEvent("click")));
    (this._ribbons ||= []).push(el);
    return el;
  }
  addSettingTab(t) { (this._tabs ||= []).push(t); }
  registerView(id, creator) { this.app.__creators.set(id, creator); }
  registerEvent() {}
  registerDomEvent() {}
  registerInterval(id) { return id; }
  // M3-48/49：编辑器侧能力（CM6 扩展 / 状态栏项）。视图之外的注册动作，
  // 真实 Obsidian 里随插件卸载自动清理；冒烟只收着，用来证明"装配根真的挂了"。
  registerEditorExtension(ext) { (this._editorExtensions ||= []).push(ext); return ext; }
  registerEditorSuggest(suggest) { (this._editorSuggests ||= []).push(suggest); return suggest; }
  registerMarkdownPostProcessor(fn) { (this._postProcessors ||= []).push(fn); return fn; }
  addStatusBarItem() {
    const el = window.document.createElement("div");
    (this._statusBarItems ||= []).push(el);
    return el;
  }
  register(fn) { (this._cleanups ||= []).push(fn); }
  onload() {}
  onunload() {}
}

const setIcon = (el) => { if (el && el.setAttribute) el.setAttribute("data-icon", "stub"); };

// ---------- App 替身 ----------
const vaultDir = fs.mkdtempSync(path.join(os.tmpdir(), "wb-smoke-"));
fs.mkdirSync(path.join(vaultDir, ".obsidian", "plugins", "obsidian-workbench"), { recursive: true });
// 六篇合成笔记：给聚合类视图（作者汇总 / 短书籍 / 书籍大纲 / 看板 / 重复标题）留得下东西，
// 否则全是空态，"通过"证明不了渲染行能画出来。
// 标题刻意写够 5 个字：重复检测的 minTitleLength 默认 5，短标题会被判"太短"直接不进索引。
const seed = [
  ["甲书·作者一.md", "---\nauthor: 作者一\ncategory: 地理\n---\n# 甲书总述\n\n## 台地地形分布\n\n正文台地一。\n\n## 水系与河流走向\n\n见 [[乙书·作者一]]。\n"],
  ["乙书·作者一.md", "---\nauthor: 作者一\ncategory: 地理\n---\n# 乙书总述\n\n## 台地地形分布\n\n正文台地二。\n\n## 气候与降水节律\n\n正文。\n"],
  ["丙书·作者二.md", "---\nauthor: 作者二\ncategory: 城建\n---\n# 丙书总述\n\n## 台地地形分布\n\n正文台地三，与 [[甲书·作者一]] 同题。\n\n### 子级标题也要够长\n\n正文。\n"],
  ["丁书·作者二.md", "---\nauthor: 作者二\ncategory: 城建\n---\n# 丁书总述\n\n## 生态植被带谱\n\n正文。\n"],
  ["戊文.md", "---\nauthor: 作者三\n---\n# 戊文总述\n\n## 台地边缘剖面\n\n正文。见 [外链](不存在的文件.md)。\n\n## 景观视野通廊\n\n正文。\n"],
  ["己文.md", "# 己文总述\n\n## 山体坡度分级\n\n正文。好锚点 [[乙书·作者一#台地地形分布]]，坏锚点 [[乙书·作者一#这个标题不存在]]。\n"],
  // 「作者 | 《书名》」是作者汇总与短书籍的共同识别口径，留一条真数据让这两视图的"行"真的画出来
  ["庚文.md", "---\ncategory: 地理\n---\n# 李明 | 《台地志》\n\n## 台地分布记录\n\n正文。\n"],
  // 显式「短书籍：」标记 = 用户确认过的短书籍，短书籍视图的「已标记」口径
  ["辛文.md", "# 短书籍：台地志简编\n\n## 简编条目大纲\n\n正文。\n"],
  // 一个文件夹 = 一本书（书库与书籍大纲的口径），用来验"收藏成书之后"的渲染路径。
  // M3-14 起卷一里**故意留了相邻两段逐字重复**（48 字 ≥ 20 字阈值）。
  // 为什么必须"相邻"：`findDocDuplicates` 是按**连续未屏蔽段**比对的（`core/doc-dup.ts:414`
  // 「分段比对可彻底避免跨代码块桥接的误判」），而标题行会被 headingMask 屏蔽、于是把文档切开 ——
  // 所以隔着 `##` 的重复本来就查不出来（01 的既有口径，不是本次搬坏），写在两个标题下的重复段落会得到
  // 「0 组」，和"链路断了"长得一样。
  ["台地志/卷一·台地总述.md", "# 卷一综述\n\n## 台地的形成条件\n\n台地由山前洪积扇抬升而成，边缘常见陡坎与泉水出露，古城多据其上台平缓处。\n\n台地由山前洪积扇抬升而成，边缘常见陡坎与泉水出露，古城多据其上台平缓处。\n\n## 台地与古城分布\n\n正文。\n"],
  ["台地志/卷二·水系考.md", "# 卷二综述\n\n## 水系与台地的关系\n\n台地由山前洪积扇抬升而成，边缘常见陡坎与泉水出露，古城多据其上台平缓处。\n"],
  // 收集箱（M3-17B）：捕获区根目录默认「收件箱」，这里放两篇"待分流"的真笔记，
  // 否则收集箱只剩空态文案，26 个节点里没有一条是"条目行"。
  ["收件箱/随手记 2026-12-11.md", "# 随手记\n\n待分流：台地边缘陡坎与古城选址的关系。\n"],
  ["收件箱/灵感.md", "# 灵感\n\n- 不周山的台地怎么画剖面\n- 两山台地对照表\n"],
  // 高亮块（M3-24）：02 的 blocks 加载链靠它验「缓存空 → 全量扫描 → 扫出真块」。
  // 两个 > [!highlight] callout + 各自 ^hl- 锚点，正好验 scanFileForBlocks 的
  // callout 收集 + 锚点前瞻 + parseCalloutToBlock 三段。空库扫出 0 块 = 链没断但没数据，
  // 和"链路断了"长得一样，必须真放数据才验得到。
  ["壬书·高亮.md", "# 壬书高亮\n\n> [!highlight]\n> 台地边缘陡坎，古城多据其上台平缓处，泉水出露处宜置聚落。\n^hl-taidi-001\n\n> [!highlight]\n> 不周山台地剖面呈三级阶状，每级台面各有不同植被带谱。\n^hl-taidi-002\n"],
];
for (const [name, text] of seed) {
  const abs = path.join(vaultDir, name);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
}

// `stat.size` 必须给真实字节数：01 的字数估算 `getNoteWordCount` 走
// `cache.frontmatter.words ?? max(1, round(stat.size/3))`，替身若一律 0，
// 每篇都算出「1 字」→ 知识地图的表头会打出「10 文档 · 10 字」这种一眼假的数，
// 而且字数相关的最小值/分档/排序全都测不出东西。
const mdFiles = seed.map(([name, text]) => {
  const f = new TFile(name);
  f.stat = { ...f.stat, size: Buffer.byteLength(text, "utf8") };
  return f;
});
// 真机 TFile 一定有 parent（TFolder）且 TFolder 有 children 树；替身原来两者皆无 →
// `file.parent` 判空的命令（新建编号笔记/文件夹）走"请先打开一个笔记"假红，
// `collectFilesInFolder`（走 folder.children 遍历）收集为空 → 批量属性假红"没有 Markdown 笔记"。
// 补一棵共享目录树：同目录的文件共用一个 TFolder 实例，children 互相挂好。
{
  const dirOf = (p) => (p.includes("/") ? p.split("/").slice(0, -1).join("/") : "");
  const dirs = new Map();
  const dirTF = (d) => {
    if (!dirs.has(d)) {
      const t = new TFolder(d || "/");
      t.children = [];
      dirs.set(d, t);
    }
    return dirs.get(d);
  };
  for (const f of mdFiles) {
    const t = dirTF(dirOf(f.path));
    f.parent = t;
    t.children.push(f);
  }
}
const activeFile = mdFiles.find((f) => f.path.startsWith("台地志/")) ?? mdFiles[0];

// 真解析一遍合成库：标题索引是从 metadataCache 拿标题的，替身如果只会返回一句假标题，
// 聚合类视图就全是空态，"通过"也就证明不了行渲染那一层。
function parseCache(text) {
  const lines = text.split(/\r?\n/);
  const frontmatter = {};
  let i = 0;
  if (lines[0] === "---") {
    i = 1;
    while (i < lines.length && lines[i] !== "---") {
      const m = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[i]);
      if (m) frontmatter[m[1]] = m[2].replace(/^["']|["']$/g, "");
      i += 1;
    }
    i += 1;
  }
  const headings = [];
  const links = [];
  const embeds = [];
  for (let ln = i; ln < lines.length; ln += 1) {
    const h = /^(#{1,6})\s+(.+?)\s*$/.exec(lines[ln]);
    if (h) headings.push({ heading: h[2], level: h[1].length, position: { start: { line: ln, col: 0, offset: 0 }, end: { line: ln, col: lines[ln].length, offset: 0 } } });
    // Obsidian 的 cache.links 是对象数组（{link, original, position}），不是字符串数组 ——
    // 替身这里给错，链接体检就会报 "x.indexOf is not a function"（踩过一次）
    for (const m of lines[ln].matchAll(/(!?)\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g)) {
      const target = m[2].trim();
      const rec = { link: target, original: m[0], position: { start: { line: ln, col: 0, offset: 0 }, end: { line: ln, col: lines[ln].length, offset: 0 } } };
      (m[1] ? embeds : links).push(rec);
    }
  }
  return { frontmatter, headings, links, embeds };
}

const cacheByPath = new Map();
const trace = { cacheCalls: 0, cachePaths: new Set(), activeCalls: 0, lastActive: "" };
const resolvedLinks = {};
for (const [name, text] of seed) {
  const c = parseCache(text);
  cacheByPath.set(name, c);
  resolvedLinks[name] = {};
  for (const target of c.links) {
    const raw = String(target.link ?? "").split("#")[0];
    if (!raw) continue;
    const hit = mdFiles.find((f) => f.basename === raw || f.path === raw || f.path === raw + ".md");
    if (hit) resolvedLinks[name][hit.path] = 1;
  }
}
// 库里的库都是按"绝对路径"读插件目录（manifest.dir）的，所以这里必须认绝对路径；
// 早一版一律拼 vaultDir，导致预置的收藏/书库文件明明在那儿却读不到（视图显示空）。
const absOf = (p) => (path.isAbsolute(p) ? p : path.join(vaultDir, p));
const adapter = {
  async exists(p) { return fs.existsSync(absOf(p)); },
  async read(p) { return fs.readFileSync(absOf(p), "utf8"); },
  async write(p, d) { fs.mkdirSync(path.dirname(absOf(p)), { recursive: true }); fs.writeFileSync(absOf(p), d); },
  async mkdir(p) { fs.mkdirSync(absOf(p), { recursive: true }); },
  async remove(p) { fs.rmSync(absOf(p), { force: true }); },
  // rename：导出记录 / 事件台账的"原子写"（tmp→rename）都要它。
  // 之前替身没有它，那两处都静默掉进 catch 回退分支（覆盖写 + 读回校验），
  // 冒烟照样绿 —— 那种绿是假的，补上才是真的走原子写。
  async rename(a, b) { fs.mkdirSync(path.dirname(absOf(b)), { recursive: true }); fs.renameSync(absOf(a), absOf(b)); },
  // copy：缓存 shudown 时的 ".lastgood" 备份用它（真 Adapter 有这个 API）。
  // M3-74 加了"卸载收尾真跑一次"的探针后暴露出来：缺它 → 备份静默失败 → 探针里记成过程错误。
  async copy(a, b) { fs.mkdirSync(path.dirname(absOf(b)), { recursive: true }); fs.copyFileSync(absOf(a), absOf(b)); },
  async stat(p) { try { const s = fs.statSync(absOf(p)); return { mtime: s.mtimeMs, size: s.size, ctime: s.ctimeMs }; } catch { return null; } },
  // 这一条是真踩到的：扫全库的视图会调 adapter.list，缺它就是"扫了个寂寞"
  async list(dir) {
    const abs = path.join(vaultDir, dir === "/" ? "" : dir);
    const out = { files: [], folders: [] };
    let entries = [];
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return out; }
    for (const e of entries) {
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      const rel = (dir === "/" ? "" : dir + "/") + e.name;
      if (e.isDirectory()) out.folders.push(rel);
      else out.files.push(rel);
    }
    return out;
  },
  getBasePath: () => vaultDir,
};

// ---------- 预置"用户资产"：收藏与书库 ----------
// 大纲收藏、书籍大纲这两个视图没有真数据就永远停在引导页，等于没验。
// 两个库都是插件目录里的独立 JSON（不塞 data.json），格式见 bookmark-store.ts / folder-books.ts。
const pluginDir = path.join(vaultDir, ".obsidian", "plugins", "obsidian-workbench");
const nowMs = Date.now();
const lineOf = (p, heading) =>
  cacheByPath.get(p)?.headings.find((h) => h.heading === heading)?.position.start.line ?? 0;

const bookmark = (id, filePath, title, level, extra = {}) => ({
  id,
  type: "bookmark", // 磁盘上的口径是 "bookmark"（isBookmark 只认这个），不是 "heading"
  filePath,
  title,
  coreTitle: title,
  level,
  line: lineOf(filePath, title),
  ancestorTitles: [],
  contentFingerprint: `fp-${id}`,
  occurrence: 0,
  note: "",
  createdAt: nowMs,
  updatedAt: nowMs,
  wordCount: 120,
  wordCountNow: 120,
  wordCountAt: nowMs,
  status: "ok",
  lastResolvedAt: nowMs,
  ...extra,
});

// 事件台账（M3-12 起）：大纲按日期视图 / 变动浏览器的徽章都读 `.repo-dashboard/events.json`。
// 不预置的话它永远是空账本，"画得对但从来没数据流过"是冒烟第五类坑 —— 空态能过、有数据未必能过。
fs.mkdirSync(path.join(vaultDir, ".repo-dashboard"), { recursive: true });
fs.writeFileSync(
  path.join(vaultDir, ".repo-dashboard", "events.json"),
  JSON.stringify(
    [
      {
        id: "ev-1",
        type: "custom",
        date: "2026-12-12",
        paths: ["台地志/卷一·台地总述.md"],
        note: "台地与古城分布",
        createdAt: nowMs,
        source: "manual",
        level: 2,
      },
      {
        id: "ev-2",
        type: "custom",
        date: "2026-12-12",
        paths: ["台地志/卷二·水系考.md"],
        note: "水系与台地的关系",
        createdAt: nowMs,
        source: "manual",
        level: 3,
      },
    ],
    null,
    2,
  ),
);

// 导出记录（M3-17B）：暂存区视图的"最近导出 / 导出历史"块读 `.repo-dashboard/export-history.json`
// （ExportHistoryStore 的 basePath）。不预置的话那块永远空，「暂存区一开就是 4 个节点」也能判 ok ——
// 第五类坑（空态能过、有数据未必能过）的又一例。这条同时验证了 persist 的 tmp→rename 原子写路径。
fs.writeFileSync(
  path.join(vaultDir, ".repo-dashboard", "export-history.json"),
  JSON.stringify(
    [
      {
        at: "2026-12-10T09:00:00.000Z",
        format: "zip",
        files: [
          { path: "台地志/卷一·台地总述.md", versionNo: 3, words: 1280 },
          { path: "台地志/卷二·水系考.md", versionNo: 2, words: 960 },
        ],
        archivePath: "仓库变动导出/台地志-20261210.zip",
      },
    ],
    null,
    2,
  ),
);

fs.writeFileSync(
  path.join(pluginDir, "heading-bookmarks.json"),
  JSON.stringify(
    {
      version: 1,
      root: {
        id: "grp-root",
        type: "group",
        title: "收藏",
        collapsed: false,
        createdAt: nowMs,
        updatedAt: nowMs,
        children: [
          bookmark("bm-1", "甲书·作者一.md", "台地地形分布", 2),
          bookmark("bm-2", "台地志/卷一·台地总述.md", "台地与古城分布", 2, { readState: "reading", progress: 40 }),
        ],
      },
      deletedIds: {},
    },
    null,
    2,
  ),
);

fs.writeFileSync(
  path.join(pluginDir, "folder-books.json"),
  JSON.stringify(
    {
      version: 1,
      books: [
        {
          id: "bk-smoke",
          name: "台地志",
          folderPath: "台地志",
          recursive: true,
          continuous: false,
          addedAt: nowMs,
          lastOpenedAt: nowMs,
        },
      ],
    },
    null,
    2,
  ),
);

const createdFiles = [];
/** 运行期建出来的文件夹路径（createFolder 登记，全量清单里回读，别让"刚建的目录"查不到） */
const folderPaths = [];
const vault = {
  configDir: ".obsidian",
  adapter,
  getName: () => "smoke",
  // 早一版只认 "笔记.md"：diff/合并那条链要按真实路径取文件，取不到就只弹"找不到文件"。
  getAbstractFileByPath: (p) => mdFiles.find((f) => f.path === p) ?? createdFiles.find((f) => f.path === p) ?? null,
  getMarkdownFiles: () => mdFiles,
  // 全量清单（M3-17B）：收集箱待处理判定（capture-triage）、自动整理、文件夹建议都靠它枚举整库。
  // 替身以前只有 getMarkdownFiles，所以这三处一调就 TypeError；给"文件 + 自建文件 + 文件夹"的并集，
  // 与真实 Obsidian 的语义一致（返回 TAbstractFile[]，含文件夹）。
  getAllLoadedFiles: () => [...mdFiles, ...createdFiles, ...folderPaths.map((p) => new TFolder(p))],
  // 根文件夹：`vault.getRoot()` 的调用方要 `.children`（这里只保证拿到对象、children 走全量清单，够结构判断）
  getRoot: () => {
    const root = new TFolder("/");
    root.children = [...folderPaths.map((p) => new TFolder(p)), ...mdFiles];
    return root;
  },
  getFiles: () => [...mdFiles, ...createdFiles],
  // M3-89：explorer 的「可自动展开文件夹」靠它也拿文件夹（缺了会被 swallow 成静默退化）
  getAllFolders: () => folderPaths.map((p) => new TFolder(p)),
  cachedRead: async (f) => fs.readFileSync(path.join(vaultDir, f.path), "utf8"),
  read: async (f) => fs.readFileSync(path.join(vaultDir, f.path), "utf8"),
  modify: async (f, d) => { fs.writeFileSync(path.join(vaultDir, f.path), d); },
  // 报告/合并结果都走 create：这里必须真写盘并留住文件，否则"写能力"等于没验
  create: async (p, d = "") => {
    fs.mkdirSync(path.dirname(path.join(vaultDir, p)), { recursive: true });
    fs.writeFileSync(path.join(vaultDir, p), d);
    const f = new TFile(p);
    createdFiles.push(f);
    return f;
  },
  createFolder: async (p) => { fs.mkdirSync(path.join(vaultDir, p), { recursive: true }); folderPaths.push(p); return new TFolder(p); },
  trash: async (f) => { try { fs.rmSync(path.join(vaultDir, f.path), { force: true }); } catch {} },
  on: () => ({ unload() {} }),
  offref() {},
  trigger() {},
};

const leaves = [];
let exportProbe = null;
let docDupProbe = null;
let booksCenterProbe = null;
let governanceProbe = null;
let advancedSearchProbe = null;
let reverseProbe = null;
let searchProbe = null;
let searchConsoleProbe = null;
let knowledgeProbe = null;
// M3-62：导出面板真挂出来没有（命令 → host.showExportModal → body 容器）
let exportModalProbe = false;
// M3-64：格式体检报告首行（probe 有值即说明整件服务搬对且真跑通）
let formatAuditProbe = "";
// M3-65：诊断弹窗报告首段（有值即说明命令 → host → 裸 DOM Modal 整条链通了）
let diagnosticProbe = "";
// M3-66：自检弹窗摘要行（「N 通过 N 警告 N 错误」出现即说明命令 → host → 自检执行整条链通了）
let selfCheckProbe = "";
// M3-67：多段选择在无编辑器时的提示文案
let markStartProbe = "";
// M3-68：战线面板首段（出现即说明 命令 → host → 首次 init 服务 → Modal + React 整条链通了）
let frontlineProbe = "";
// M3-69：用户画像面板首段（同上；它只读 blocks + settings，链更短）
let topographyProbe = "";
// M3-70：收件箱面板首段（判定比前两条更硬：它要 blocks 里真有块才不只是空态）
let inboxProbe = "";
// M3-71：溪流与地层选择页首段（三张卡片是本批唯一的静态可见面）
let streamStrataProbe = "";
// M3-72：主视图切换菜单项数（14 = TAB_VIEWS 全量，少一项就是 facade 缺方法）
let viewSwitcherProbe = "";
// M3-73：两个挂 body 的面板 + 两个只读 Modal 的开合结果
let dataMaintenanceProbe = "";
let tagManagementProbe = "";
let usageLogProbe = "";
let posDiagProbe = "";
let failedKnowledge = false;
let failedExport = false;
// P3：切换条是"装配根从外面挂"的，视图自己不会碰；挂漏了视图照样全绿、真机上就是少一条
let switcherBars = 0;
const app = {
  vault,
  __creators: new Map(),
  __setView: async (leaf, state) => {
    const creator = app.__creators.get(state.type);
    if (!creator) throw new Error(`没有注册视图 ${state.type}`);
    const view = creator(leaf);
    leaf.view = view;
    await view.onOpen();
    // P3：01/03 的视图应在 contentEl 顶部有一条切换条（左汉堡 + 中间名 + 右 ⋯）
    {
      const bar = view.contentEl?.querySelector?.(":scope > .wb-switcher-bar");
      if (bar) {
        switcherBars += 1;
        const btns = bar.querySelectorAll("button").length;
        if (btns !== 2) errors.push(`切换条按钮 ${btns} 个（应 2：汉堡 + ⋯）`);
        if (!(bar.querySelector(".wb-switcher-bar__title")?.textContent ?? "").trim()) {
          errors.push(`切换条没有视图名（${state.type}）`);
        }
      }
    }
    // 落定窗口：01 有不少视图是"先落壳、再防抖渲染"（标签树 refresh() 就是 220ms 防抖，
    // 书目/事件流同理）。onOpen 返回时 DOM 里只有空壳，同步量会得出
    // "3 个节点 / 0.1KB"这种假通过。等一拍再量，量到的才是用户真看到的东西。
    await new Promise((r) => setTimeout(r, 300));
    return view;
  },
  workspace: {
    getLeaf: () => { const l = new WorkspaceLeaf(app); leaves.push(l); return l; },
    getRightLeaf: () => { const l = new WorkspaceLeaf(app); leaves.push(l); return l; },
    getLeftLeaf: () => { const l = new WorkspaceLeaf(app); leaves.push(l); return l; },
    getLeavesOfType: () => [],
    getMostRecentLeaf: () => (leaves[leaves.length - 1] ?? null),
    // 假装用户正打开着书里的一篇：书籍大纲要"跟随当前笔记"才把整本书的大纲摊开。
    // 编辑器给**真方法**（M3-14 补）：doc-dup 的 `loadContent` 是
    //   `if (md?.file?.path === file.path && md.editor) return md.editor.getValue();`
    // 以前替身只给 `getCursor`，`md.editor` 为真、`getValue` 却没有 → 抛 TypeError 被视图 catch 成
    // 「读取笔记失败，请稍后重试。」，29 节点看着像正常空态。这是**替身缺口**，不是产品 bug。
    getActiveViewOfType: () => ({
      file: activeFile,
      editor: {
        getCursor: () => ({ line: 0, ch: 0 }),
        getValue: () => (activeFile ? fs.readFileSync(path.join(vaultDir, activeFile.path), "utf8") : ""),
        getLine: (n) => {
          const lines = activeFile
            ? fs.readFileSync(path.join(vaultDir, activeFile.path), "utf8").split("\n")
            : [];
          return lines[n] ?? "";
        },
        get lineCount() {
          return activeFile
            ? fs.readFileSync(path.join(vaultDir, activeFile.path), "utf8").split("\n").length
            : 0;
        },
        getSelection: () => "",
        setCursor: () => {},
        replaceRange: () => {},
        offsetToPos: (off) => ({ line: 0, ch: off }),
      },
    }),
    getActiveFile: () => { trace.activeCalls += 1; trace.lastActive = activeFile?.path; return activeFile; },
    revealLeaf: () => {},
    on: () => ({ unload() {} }),
    // M3-89：explorer 在 disable/卸载时逐条 offref（无判空），替身必须给
    offref() {},
    // 有些门面把 trigger 当"广播事件"用；给空实现即可，不影响断言
    trigger() {},
    onLayoutReady: (fn) => fn(),
    iterateAllLeaves: () => {},
    getLeafById: () => null,
  },
  metadataCache: {
    getFileCache: (file) => {
      trace.cacheCalls += 1;
      trace.cachePaths.add(file?.path ?? "?");
      return cacheByPath.get(file?.path ?? "") ?? null;
    },
    getCache: (p) => cacheByPath.get(p) ?? null,
    getFirstLinkpathDest: (link) => mdFiles.find((f) => f.basename === link || f.path === link || f.path === link + ".md") ?? null,
    on: () => ({ unload() {} }),
    // M3-89：explorer 的 metadataCache 订阅在 disable 时 offref（无判空）
    offref() {},
    resolvedLinks,
    unresolvedLinks: {},
  },
  commands: {
    commands: {},
    listCommands: () => [],
    __calls: [],
    // M3-60：替身不能永远返回 false —— 那会让"跳转根本没落地"这类问题一条都照不出来。
    // 真按 id 查本插件注册过的命令再执行；命令不存在才 false（与 Obsidian 语义一致）。
    executeCommandById(id) {
      this.__calls.push(id);
      const base = typeof id === "string" ? id.slice(id.indexOf(":") + 1) : "";
      const hit = (globalThis.__wbCommandOwner?._commands ?? []).find((c) => c?.id === base);
      if (!hit) return false;
      if (typeof hit.callback === "function") { void hit.callback(); return true; }
      // editorCallback 命令（split-merge-note / mark-reading-progress 等）：给真 editor + view
      // 上下文再执行——与命令面板同源。替身原来只跑 callback，editorCallback 命令会假通过。
      if (typeof hit.editorCallback === "function") {
        const md = app.workspace.getActiveViewOfType();
        hit.editorCallback(md?.editor ?? {}, md ?? {});
        return true;
      }
      return false;
    },
  },
  // M3-61：01 的 isPluginEnabled / pluginOf 都点查 `app.plugins.plugins[旧插件 id]`。
  // 替身必须有这一层，别名装没装上才验得出来（真实 Obsidian 里这层一定存在）。
  plugins: { plugins: {}, manifests: {}, enabledPlugins: new Set() },
  keymap: {},
  fileManager: { processFrontMatter: async () => {}, renameFile: async () => {} },
  setting: { open() {}, openTabById() {} },
};
vault.configDir = ".obsidian";

// AbstractInputSuggest：输入框联想基类（M3-8 起 ui/tag-suggest.ts 继承它）。
// 真实实现是 Obsidian 内部的弹层 + popover 定位；替身只提供"子类会调到的那几个成员"：
// setValue / close / app。子类自己实现 getSuggestions / renderSuggestion / selectSuggestion。
class AbstractInputSuggest {
  constructor(app, inputEl) {
    this.app = app;
    this.inputEl = inputEl;
    this.closed = false;
  }
  setValue(_v) {}
  getValue() { return ""; }
  close() { this.closed = true; }
  onSelect(_cb) {}
  open() {}
}

const obsidianStub = {
  App: class {},
  CachedMetadata: class {},
  HeadingCache: class {},
  AbstractInputSuggest,
  ItemView,  MarkdownView,
  Menu,
  Modal,
  Notice,
  Plugin,
  PluginManifest: class {},
  PluginSettingTab,
  setIcon,
  // M3-51：`BlockRefChild extends MarkdownRenderChild`（行内块引用的阅读模式渲染）。
  // 缺这个替身时 esbuild 会把基类兜成 undefined → **bundle 顶层求值就抛**
  // "Class extends value undefined"，整个插件连 onload 都进不去。
  MarkdownRenderChild: class MarkdownRenderChild {
    constructor(containerEl) {
      this.containerEl = containerEl;
    }
    onload() {}
    onunload() {}
  },
  // P2-2：`FloatingToc extends Component`。缺这个导出时 bundle 顶层求值即
  // "Class extends value undefined"，整个插件进不去 onload。冒烟默认不开启悬浮，
  // 壳只需可被继承并提供生命周期/事件注册 no-op（真机由 Obsidian 提供完整实现）。
  Component: class Component {
    register() {}
    registerEvent(ref) { return ref; }
    registerDomEvent() {}
    registerScope() {}
    load() {}
    unload() {}
  },
  // M3-18：仪表盘 `renderPublishCard` 等用 `import { setTooltip } from "obsidian"`，
  // 替身缺失时 esbuild 会把导出兜成 `(0, x.setTooltip)`，调用即 "is not a function"。
  // 照 Obsidian 语义落一个最小实现：给元素挂 title，返回原元素即可。
  setTooltip: (el, text) => { if (el && text != null) el.setAttribute?.("aria-label", String(text)); return el; },
  Setting,
  TAbstractFile,
  TFile,
  TFolder,
  WorkspaceLeaf,
  View,
  // 其余偶尔用到的
  FileSystemAdapter: class {},
  Platform: { isMobile: false, isDesktop: true, isMacOS: false },
  debounce: (fn) => fn,
  normalizePath: (p) => p,
  requestUrl: async () => ({ status: 200, text: "" }),
  moment: () => ({ format: () => "" }),
  MarkdownRenderer: { render: async () => {} },
  // M3-54：自动补全的两个基类。`VaultCompletionSuggest extends EditorSuggest`、
  // `CompletionManualModal extends SuggestModal` 都在**模块求值**时定类，
  // 缺 `EditorSuggest` 就是同一句 "Class extends value undefined"，bundle 顶层直接崩。
  // 冒烟不驱动弹窗（真机才验），只需要一个可被 extends 的壳。
  EditorSuggest: class EditorSuggest {
    constructor(app) { this.app = app; }
    close() {}
  },
  SuggestModal: Modal,
  FuzzySuggestModal: Modal,
  ButtonComponent: class {},
  TextComponent: class {},
  ToggleComponent: class {},
  DropdownComponent: class {},
  SliderComponent: class {},
  ExtraButtonComponent: class {},
  MenuItem: class {},
  getIcon: () => null,
  Vault: class {},
  Workspace: class {},
  MetadataCache: class {},
};

// ---------- 加载构建产物 ----------
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "obsidian") return obsidianStub;
  return originalLoad.call(this, request, parent, isMain);
};

// main.js 是 CJS，但 package.json 是 type:module —— 走 require 会被当 ESM 拒掉。
// 直接拿一个 Module 实例 _compile，绕开扩展名/包类型判定，等价于 Obsidian 里那次 CJS 求值。
const bundleMod = new Module(BUNDLE, null);
bundleMod.filename = BUNDLE;
bundleMod.paths = Module._nodeModulePaths(path.dirname(BUNDLE));
bundleMod._compile(fs.readFileSync(BUNDLE, "utf8"), BUNDLE);
const mod = bundleMod.exports;
const PluginClass = mod.default ?? mod;
const plugin = new PluginClass(app, {
  id: "obsidian-workbench",
  name: "工作台",
  version: "0.1.0",
  dir: path.join(vaultDir, ".obsidian", "plugins", "obsidian-workbench"),
  minAppVersion: "1.4.0",
});
globalThis.__wbCommandOwner = plugin; // 让 app.commands 替身能查到本插件注册的命令

const results = [];
const settle = (ms = 120) => new Promise((r) => setTimeout(r, ms));

// ---------- 桥的口径对账 ----------
// 搬迁件每次 `plugin.<成员>` 都是在向桥要东西；注册处忘了注入，视图不会报错，
// 只会安静地空着（作者汇总正是这样少了 headingIndex，显示"0 篇"）。
// 这里把每个视图源码里的成员访问扫出来，和"实例上真正的桥"逐个对：
//   `plugin.x`（硬调用）缺 → 失败；`plugin?.x`（软可选）缺 → 记一条待办，不算失败。
const PORTS_DIR = path.join(ROOT, "src/modules/outline/ports/03");
function scanBridgeNeeds() {
  const map = new Map();
  for (const f of fs.readdirSync(PORTS_DIR)) {
    if (!f.endsWith(".ts") || f.endsWith(".test.ts")) continue;
    const text = fs.readFileSync(path.join(PORTS_DIR, f), "utf8");
    const cls = /export\s+class\s+([A-Za-z_$][\w$]*)/.exec(text)?.[1];
    if (!cls) continue;
    const needs = new Map();
    for (const m of text.matchAll(/plugin(\?)?\.([A-Za-z_$][\w$]*)/g)) {
      const key = m[2];
      if (["then", "catch", "finally", "length"].includes(key)) continue;
      const hard = !m[1];
      needs.set(key, needs.get(key) === false ? false : hard);
    }
    map.set(cls, needs);
  }
  return map;
}
const BRIDGE_NEEDS = scanBridgeNeeds();
const softGaps = [];

async function main() {
  await plugin.onload();
  // M3-48/49 编辑器侧装配断言：视图通过数证明"壳子都在"，但编辑器扩展/状态栏项是看不见的注册动作 ——
  // 少了它们视图照样全绿、真机上却"什么都不显示"（这正是 A1 那批能力丢掉的形态）。
  // 这里显式数一遍：A1 四组（docDup / fragmentBadge / crossDoc / blockRefInline）
  // + A2-2 03 五组（书签标记 / 跳转闪烁 / 字数小签 / 章节评分 / 重复标题）= 9 组；
  // 状态栏项 docDup 1 个（移动端会跳过）。
  const editorExts = plugin._editorExtensions?.length ?? 0;
  const statusItems = plugin._statusBarItems?.length ?? 0;
  if (editorExts < 9) errors.push(`编辑器扩展只挂了 ${editorExts} 组（应 ≥9：A1 四组 + 03 五组装饰）`);
  if ((plugin._editorSuggests?.length ?? 0) < 1) errors.push(`编辑器建议 0 个（自动补全 VaultCompletionSuggest 应挂 1 个；不注册时输入完全不弹且不报错）`);
  if ((plugin._postProcessors?.length ?? 0) < 2) errors.push(`阅读模式后处理器只挂了 ${plugin._postProcessors?.length ?? 0} 个（应 ≥2：01 行内块引用 + 02 callout 渲染管线）`);
  if (statusItems < 1) errors.push(`状态栏项 0 个（docDup 计数应挂 1 个）`);
  // M3-83：01 设置区必须真的被统一设置页收到。
  // 模块里写了 `settingsSection()` 但 `host.sections()` 漏收 / 注册在 store 之后 —— 都是一行之差，
  // 页面上表现为"设置里根本没有这一栏"，而其它 250 条测试全绿。
  {
    const reg = plugin.registry;
    const secs = typeof reg?.list === "function" ? reg.list() : [];
    const sec = secs.find((s) => s?.id === "changelog");
    if (!sec) errors.push(`统一设置页里没有 changelog 区（host.sections() 没收到模块的 settingsSection）`);
    else if ((sec.items ?? []).length !== 105) {
      errors.push(`changelog 设置区有 ${(sec.items ?? []).length} 项（应 105：旧 52 + 标签与领域 3 + 扫描与排除 2 + 未完成笔记 4 + 属性治理 2 + 自动补全与词典 25 + 补全权重矩阵 17）`);
    }
    const store = plugin.store;
    if (!store) {
      errors.push(`store 未挂（设置区无法读写）`);
    } else {
      const seg = store.get("changelog", "numbering-max-segment");
      if (seg !== 99) errors.push(`设置区 numbering-max-segment 默认应为 99，实为 ${String(seg)}`);
      const roots = store.get("changelog", "numbering-roots");
      if (typeof roots !== "string") errors.push(`设置区 numbering-roots 默认应为字符串，实为 ${typeof roots}`);
    }
    if (!(plugin._tabs ?? []).length) errors.push(`addSettingTab 未调用（「设置 → 工作台」页不存在）`);
    // 真跑一次设置页渲染：`render.ts` 里任何一个控件方法在真机缺失都是"整页白屏"，
    // registry 有 section 不等于画得出来（addColor / addSlider 这类差异只有真渲染才暴露）。
    try {
      const tab = plugin._tabs?.[0];
      tab?.display?.();
      // `renderSettings` 只画 registry 里**第一个** section（左侧导航切页），
      // 所以必须先点 changelog 的导航按钮，否则数的是别的模块的行数（M3-85 实测：只有 7 个 div）。
      const navBtn = tab?.containerEl?.querySelector?.('[data-wb-module="changelog"]');
      if (!navBtn) errors.push("设置页顶部没有 changelog 模块页签（切不到 01 的区）");
      navBtn?.click?.();
      // 2026-12-27 重构：单栏 + 分组折叠卡片；更硬的一条是数真正画出的 Setting（替身会 append 到 DOM）
      const settingsDrawn = tab?.containerEl?.querySelectorAll?.(".wb-setting")?.length ?? 0;
      if (settingsDrawn < 105) errors.push(`设置页 changelog 区只画出 ${settingsDrawn} 个 Setting（应 105）`);
      const groups = [...(tab?.containerEl?.querySelectorAll?.(".wb-settings-group-name") ?? [])].map((n) => (n.textContent ?? "").trim());
      for (const g of ["变更总览条", "块操作", "排版整理", "文档整理卡", "频道视图", "标签与领域", "扫描与排除", "未完成笔记", "属性治理", "自动补全与词典", "补全权重 · 评分公式", "补全权重 · 各范围"]) {
        if (!groups.includes(g)) errors.push(`设置页没有「${g}」分组（实有：${groups.join(" / ")}）`);
      }
      if (!tab?.containerEl?.querySelector?.('[data-wb-action="reset-defaults"]')) {
        errors.push("设置页缺少「恢复默认」确认入口（data-wb-action=reset-defaults）");
      }
      for (const action of ["filter-modified", "export-settings", "import-settings", "reset-item"]) {
        if (!tab?.containerEl?.querySelector?.(`[data-wb-action="${action}"]`)) {
          errors.push(`设置页缺少入口（data-wb-action=${action}）`);
        }
      }
      const filterBtn = tab?.containerEl?.querySelector?.('[data-wb-action="filter-modified"]');
      if (filterBtn) {
        filterBtn.click?.();
        const heading = (tab?.containerEl?.querySelector?.(".wb-settings-head h3")?.textContent ?? "").trim();
        if (heading !== "已修改设置") errors.push(`「只看已修改」未切到已修改视图（标题为「${heading}」）`);
        navBtn?.click?.();
      }
    } catch (e) {
      errors.push(`设置页 display() 抛错：${e?.message ?? e}`);
    }
  }
  // P2：模块开关区必须真的排在设置页第一栏（关掉模块的唯一入口；默认三开）。
  {
    const secs = typeof plugin.registry?.list === "function" ? plugin.registry.list() : [];
    const sec = secs.find((s) => s?.id === "core");
    if (!sec) errors.push("设置页没有 core 区（模块开关无处可关）");
    else {
      const keys = (sec.items ?? []).map((i) => i.key);
      const expect = ["module-changelog", "module-outline", "module-knowledge"];
      if (keys.length !== 3) errors.push(`core 设置区有 ${keys.length} 项（应 3：三个模块开关）`);
      for (const key of expect) {
        if (!keys.includes(key)) errors.push(`core 设置区缺 ${key}（实有：${keys.join(" / ")}）`);
      }
      const off = sec.items.filter((i) => i.kind !== "toggle" || i.default !== true);
      if (off.length) errors.push(`core 开关应全是默认 true 的 toggle（异常：${off.map((i) => i.key).join(" / ")}）`);
      const first = secs[0];
      if (first?.id !== "core") errors.push(`设置页第一栏应为 core（实为 ${first?.id ?? "无"}）`);
      const store = plugin.store;
      if (store) {
        if (store.get("core", "module-changelog") !== true) errors.push("默认 module-changelog 应为 true");
        if (store.get("core", "module-outline") !== true) errors.push("默认 module-outline 应为 true");
        if (store.get("core", "module-knowledge") !== true) errors.push("默认 module-knowledge 应为 true");
      }
      try {
        const tab = plugin._tabs?.[0];
        const nav = tab?.containerEl?.querySelector?.('[data-wb-module="core"]');
        if (!nav) errors.push("设置页左侧没有 core 导航按钮（切不到模块开关）");
        nav?.click?.();
        const drawn = tab?.containerEl?.querySelectorAll?.(".wb-setting")?.length ?? 0;
        if (drawn !== 3) errors.push(`设置页 core 区画出 ${drawn} 个 Setting（应 3）`);
      } catch (e) {
        errors.push(`core 设置区渲染抛错：${e?.message ?? e}`);
      }
    }
  }
  // M3-88：02 的第一个设置区（外部镜像 / 离线包自动导出）必须真的进设置页。
  // 这两个开关是"写入侧从没被打开过"的入口 —— 没有它们，`.hb-mirror/` 永远是旧数据、
  // 离线包只有手动导出。所以这里查：区在、键在、默认值对、切得过去、画得出来。
  {
    const secs = typeof plugin.registry?.list === "function" ? plugin.registry.list() : [];
    const sec = secs.find((s) => s?.id === "knowledge");
    if (!sec) errors.push("设置页没有 knowledge 区（02 镜像 / 离线包开关无处可开）");
    else {
      const keys = (sec.items ?? []).map((i) => i.key);
      if (keys.length < 25) errors.push(`knowledge 设置区有 ${keys.length} 项（应 ≥25：外观/视图/溪流/扫描/回顾/回收站/田野/灯塔/对外通道）`);
      if (!sec.items.some((i) => i.key === "theme-management"))
        errors.push("knowledge 设置区缺少主题与样式管理入口（theme-management）");
      const mirror = sec.items.find((i) => i.key === "mirror-export");
      if (mirror?.default !== false) errors.push("knowledge mirror-export 默认应为 false（legacy 也是 opt-in）");
      const snap = sec.items.find((i) => i.key === "snapshot-offline-auto-export");
      if (snap?.default !== true) errors.push("knowledge snapshot-offline-auto-export 默认应为 true（对齐 snapshotAutoExport）");
      // 文案在 items 上查（冒烟的 Setting 替身 setName 是空实现，DOM 里读不到 label）
      const labels = (sec.items ?? []).map((i) => i.label ?? "").join(" / ");
      if (!labels.includes("镜像")) errors.push(`knowledge 设置区没有「镜像」文案（实有：${labels}）`);
      if (!labels.includes("离线包")) errors.push(`knowledge 设置区没有「离线包」文案（实有：${labels}）`);
      if (!labels.includes("主题")) errors.push(`knowledge 设置区没有「主题」文案（实有：${labels}）`);
      try {
        const tab = plugin._tabs?.[0];
        const nav = tab?.containerEl?.querySelector?.('[data-wb-module="knowledge"]');
        if (!nav) errors.push("设置页左侧没有 knowledge 导航按钮（切不到 02 的区）");
        nav?.click?.();
        const drawn = tab?.containerEl?.querySelectorAll?.(".wb-setting")?.length ?? 0;
        if (drawn !== keys.length) errors.push(`设置页 knowledge 区画出 ${drawn} 个 Setting（应等于注册项数 ${keys.length}）`);
      } catch (e) {
        errors.push(`knowledge 设置区渲染抛错：${e?.message ?? e}`);
      }
    }
  }
  // M3-55：正文划线三档是 **body 上的类/变量**，不注册任何东西，但也没有任何视图会因为缺它而报错 ——
  // 现象只是「文档标记」视图字号/行数永远默认、正文 `<u>` 永远实线。这里直接查 body。
  {
    const body = globalThis.document?.body;
    const cls = body?.className ?? "";
    if (!/vc-ul-style-(line|dashed|marker)/.test(cls)) errors.push(`body 上没有 vc-ul-style-* 档位类（applyUnderlineStyle 未生效；当前 "${cls}"）`);
    if (!/vc-ul-rows-(2|3|5)/.test(cls)) errors.push(`body 上没有 vc-ul-rows-N 行数档（默认展开行数会失效）`);
    if (!body?.style?.getPropertyValue("--vc-ul-font")) errors.push(`body 上没有 --vc-ul-font（「文档标记」视图字号会吃回退值）`);
  }
  // M3-56：02 卡片皮肤注入。同样是"不注册任何东西、缺了也不报错"的一类 ——
  // 只搬了生成器（core/cardSkins 462 行）没搬注入器时，body 上一个 hb-skin-* 类都没有，
  // 22 个皮肤在设置里怎么切都零效果。这里查两处外部可观察物：body 作用域类 + head 里的 <style>。
  {
    const doc = globalThis.document;
    const cls = doc?.body?.className ?? "";
    if (!/(^|\s)hb-skin-view(\s|$)/.test(cls)) errors.push(`body 上没有 hb-skin-view 基类（applyCardSkins 未生效，视图内皮肤全部不生效；当前 "${cls}"）`);
    if (!/(^|\s)hb-skin-doc(\s|$)/.test(cls)) errors.push(`body 上没有 hb-skin-doc 基类（文档内 callout 皮肤全部不生效）`);
    const styleEl = doc?.getElementById?.("highlight-blocks-card-skins");
    if (!styleEl) {
      errors.push(`<style id=highlight-blocks-card-skins> 未注入（皮肤 CSS 没写进 head）`);
    } else {
      const css = styleEl.textContent ?? "";
      if (!css.includes("--hb-skin-bg-image")) errors.push(`皮肤 <style> 里没有 --hb-skin-* 变量块`);
      const docBlocks = new Set((css.match(/body\.hb-skin-doc-\d+/g) ?? []));
      if (docBlocks.size < 20) errors.push(`皮肤 <style> 只生成了 ${docBlocks.size} 个文档内皮肤段（应 ≥20，生成器或 themes 遍历漏了）`);
    }
  }
  // M3-57：采集入口。`entryGroups.ts:44` 的「快速采集」项是 `p.openQuickCapture?.()` ——
  // 软调用，缺了不报错、点了没反应（这正是"视图全绿但功能不在"的典型）。
  // host 拿不到实例引用，这里对源码做文本契约（同 scanBridgeNeeds 的口径）。
  {
    const hostSrc = fs.readFileSync(path.join(ROOT, "src/modules/knowledge/host.ts"), "utf8");
    if (!/\bopenQuickCapture\s*:/.test(hostSrc)) errors.push(`host 上没有 openQuickCapture（功能中心「快速采集」点了没反应）`);
    if (!/new\s+QuickCaptureModal\s*\(/.test(hostSrc)) errors.push(`host 的 openQuickCapture 没有真的 new QuickCaptureModal`);
  }
  // M3-58：文档内「重复大纲」角标菜单。`duplicate-heading-mark.ts:325/401` 是
  // `plugin.openDuplicateLineMenu?.()` —— 桥里没有就静默跳过，点「×N」什么都不发生，
  // 视图冒烟照样全绿（A3-1 盘点"真缺口 0"背后最阴的一类）。三重文本契约：
  //   ① 装配根确实把实现挂上了；② 菜单文件在且动作项齐；③ 忽略两方法进了桥。
  {
    const indexSrc = fs.readFileSync(path.join(ROOT, "src/modules/outline/index.ts"), "utf8");
    if (!/openDuplicateLineMenu\s*=/.test(indexSrc)) errors.push(`outline/index.ts 没把 openDuplicateLineMenu 挂到桥（点「×N」角标无反应）`);
    if (!/openDuplicateLineMenu\(\s*$/m.test(indexSrc)) errors.push(`openDuplicateLineMenu 没有调用真实实现`);
    const menuSrc = fs.readFileSync(path.join(ROOT, "src/modules/outline/dup-line-menu.ts"), "utf8");
    for (const need of ["在重复浏览器中查看全部", "收藏此标题", "复制 Obsidian 链接", "忽略此标题"]) {
      if (!menuSrc.includes(need)) errors.push(`重复角标菜单缺动作项「${need}」`);
    }
    const bridgeSrc = fs.readFileSync(path.join(ROOT, "src/modules/outline/legacy-bridge.ts"), "utf8");
    for (const need of ["ignoreHeading", "unignoreHeading"]) {
      if (!new RegExp(`\\b${need}\\s*:`).test(bridgeSrc)) errors.push(`桥里没有 ${need}（角标菜单的忽略动作会静默失败）`);
    }
  }
  // M3-59：文档内「已收藏标题」的行菜单。此前桥里是降级（跳走 + 开收藏视图 + console.warn），
  // 点角标有反应但没用。契约四重：
  //   ① 桥挂的是真菜单（能查到 openBookmarkLineMenu 调用）；② 菜单文件动作项齐；
  //   ③ 改笔记动作走白名单文件；④ 撤销按钮的样式真的进了打包产物（否则按钮裸奔/无内距）。
  {
    const indexSrc = fs.readFileSync(path.join(ROOT, "src/modules/outline/index.ts"), "utf8");
    const cssText = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");
    if (!/bookmarkLineMenu\s*:/.test(indexSrc)) errors.push(`outline/index.ts 没把 bookmarkLineMenu 挂到桥（点收藏角标无反应）`);    if (!/openBookmarkLineMenu\(\s*$/m.test(indexSrc)) errors.push(`bookmarkLineMenu 没有调用真实实现（还是降级版）`);
    const menuSrc = fs.readFileSync(path.join(ROOT, "src/modules/outline/bookmark-line-menu.ts"), "utf8");
    for (const need of ["移动到文件夹…", "重命名标题（保持收藏）", "复制大纲名称", "复制 Obsidian 链接", "阅读状态", "取消收藏"]) {
      if (!menuSrc.includes(need)) errors.push(`书签行菜单缺动作项「${need}」`);
    }
    const renameSrc = fs.readFileSync(path.join(ROOT, "src/modules/outline/bookmark-rename.ts"), "utf8");
    for (const need of ["rewriteLinksToHeading", "validateHeadingTitle", "locateLine", "undoRename"]) {
      if (!renameSrc.includes(need)) errors.push(`改笔记动作缺「${need}」（白名单/链接同步/撤销任一缺失都不许上线）`);
    }
    for (const selector of [".hdd-undo-notice", ".hdd-undo-btn"]) {
      if (!cssText.includes(selector)) errors.push(`打包 styles.css 里没有 ${selector}（撤销按钮会裸奔：无内距、无边框、无法点击区分）`);
    }
    if (!/--ds-hair-2:\s*var\(--wb-hair-2\)/.test(cssText)) {
      errors.push(`tokens.css 缺 --ds-hair-2 别名（03 搬入样式的 hair 内距会整条失效，不报错、只是没间距）`);
    }
  }
  // M3-50 A1-3：跨文档基准的三条命令是这套功能的**唯一入口**（视图空态文案直接指向命令面板）。
  // 视图能开 ≠ 功能可用，所以按 id 点名验。
  const cmdIds = (plugin._commands ?? []).map((c) => c?.id);
  console.log(`[smoke] 已注册命令：${cmdIds.length} 条（去重 ${new Set(cmdIds).size}）`);
  try {
    fs.mkdirSync(path.join(ROOT, ".audit-out"), { recursive: true });
    fs.writeFileSync(
      path.join(ROOT, ".audit-out", "active-commands.json"),
      JSON.stringify({ generatedAt: new Date().toISOString(), count: new Set(cmdIds).size, ids: [...new Set(cmdIds)].sort() }, null, 2) + "\n",
      "utf8",
    );
  } catch (e) {
    console.warn("[smoke] 写 active-commands.json 失败:", e);
  }
  if (new Set(cmdIds).size !== cmdIds.length) {
    const dup = [...new Set(cmdIds.filter((id, i) => id && cmdIds.indexOf(id) !== i))];
    errors.push(`存在重复注册的命令 id：${dup.join(", ")}`);
  }
  for (const need of [
    "mark-cross-doc-baseline",
    "rescan-cross-doc-baselines",
    "cancel-cross-doc-scan",
    // M3-54：排版整理的三条命令是它**唯一**界面入口（模态只能从 open-linter 打开）
    "open-linter",
    "lint-current-note",
    "undo-lint",
  ]) {
    if (!cmdIds.includes(need)) errors.push(`命令 ${need} 未注册（跨文档基准没有入口）`);
  }
  // 2027-01-02：快速大纲搜索自 legacy 03 迁回，并上原生 ribbon 常用命令
  if (!cmdIds.includes("quick-outline-search")) errors.push("快速搜索大纲命令 quick-outline-search 未注册");
  if (!cmdIds.includes("compare-heading-content")) errors.push("悬浮大纲依赖的 compare-heading-content 命令未注册");
  // 2027-01-02 1.1.8：悬浮大纲 4 个可选回调 + 旧命令别名/恢复项
  for (const need of [
    "merge-duplicate-headings",
    "normalize-headings",
    "check-outline-health",
    "search-heading-duplicate",
    "export-heading-section",
    "tag-heading-time",
    "clean-time-tags",
    "open-health-center",
  ]) {
    if (!cmdIds.includes(need)) errors.push(`旧 03 能力恢复/别名命令 ${need} 未注册`);
  }
  // 2027-01-02 1.1.9：剩余高危/独立模态旧能力迁回（跨文件替换 / 作者分隔符 / 原生书签导入 / 横幅恢复）
  for (const need of [
    "replace-in-files",
    "normalize-author-separators",
    "bookmark-import-native",
    "show-doc-banner",
  ]) {
    if (!cmdIds.includes(need)) errors.push(`旧 03 剩余能力迁回命令 ${need} 未注册`);
  }
  const ribbonLabels = (plugin._ribbons ?? []).map((el) => el?.getAttribute?.("aria-label") ?? "");
  for (const label of [
    "大纲：快速搜索大纲（全库即时）",
    "工作台：文档整理卡（当前笔记）",
    "工作台：写作台（长篇创作）",
    "工作台：整理台（整理记录 / 分类参考 / D→A 落位）",
  ]) {
    if (!ribbonLabels.includes(label)) errors.push(`原生 ribbon 缺少常用命令图标：${label}`);
  }
  if (!fs.readFileSync(path.join(ROOT, "styles.css"), "utf8").includes(".hdd-qs-item")) errors.push("styles.css 缺少快速大纲搜索模态样式 .hdd-qs-item");

  // M3-60 B1 / M3-62 / M3-63：02 高亮块的命令目录本来是空的（legacy 靠 shim 删掉的 registerHighlightBlockCommands 填），
  // 合一一来命令面板里 02 一条都没有。这里按 id 点名 27 条 = 17 条视图 + 10 条动作（M3-62 增导出，M3-63 增维护五条）。
  const KB_COMMANDS = [
    "highlight-blocks-open",
    "highlight-blocks-open-writing-desk",
    "field-manor-open",
    "highlight-blocks-open-recycle-bin",
    "highlight-blocks-open-browse",
    "highlight-blocks-open-reference",
    "highlight-blocks-open-health-center",
    "memory-eco-open",
    "highlight-blocks-open-review",
    "highlight-blocks-open-starmap",
    "highlight-blocks-open-stats",
    "highlight-blocks-toggle-sidebar",
    "highlight-blocks-toggle-lighthouse",
    "highlight-blocks-add",
    "highlight-blocks-quick-capture",
    "highlight-blocks-quick-note",
    "highlight-blocks-open-reply-draft",
    "highlight-blocks-export",
    // M3-63 维护五条
    "highlight-blocks-refresh",
    "highlight-blocks-rescan-all",
    "highlight-blocks-cleanup-ghosts",
    "highlight-blocks-clean-dirty",
    "highlight-blocks-fix-defective",
    // M3-64 格式体检 / 采集
    "highlight-blocks-format-audit",
    "highlight-blocks-fix-anchor-spacing",
    "highlight-blocks-insert-draft-idea",
    // M3-65 诊断弹窗（同时是 02 头部菜单 / 功能中枢两处软调用的落点）
    "highlight-blocks-diagnostics",
    // M3-66 全面自检
    "highlight-blocks-selfcheck",
    // M3-67 多段选择（标记起点 / 完成）
    "highlight-blocks-mark-start",
    // M3-68 今日战线（每日模态）
    "highlight-blocks-open-frontline",
    // M3-69 用户画像（主题与标签总览）
    "highlight-blocks-open-topography",
    // M3-70 收件箱（同一面板的两半，一起验）
    "highlight-blocks-open-inbox",
    "highlight-blocks-collect-inbox",
    // M3-71 溪流与地层（选择页 + 随机漫游）
    "highlight-blocks-open-stream-strata",
    // M3-72 主视图切换 / 聚焦搜索 / 两条导出
    "highlight-blocks-open-view-switcher",
    "highlight-blocks-focus-search",
    "highlight-blocks-export-snapshot",
    "highlight-blocks-export-doc-full",
    // M3-73 02 收尾七条（面板 / 模态 / 维护动作）
    "highlight-blocks-check-and-fix-current",
    "highlight-blocks-pos-diag",
    "highlight-blocks-migrate-tags",
    "highlight-blocks-data-maintenance",
    "highlight-blocks-tag-management",
    "highlight-blocks-clean-metadata",
    "highlight-blocks-show-usage",
    // M3-74 02 名册最后一条（App 使用记录合并）
    "highlight-blocks-merge-app-usage",
  ];
  const missingKb = KB_COMMANDS.filter((id) => !cmdIds.includes(id));
  if (missingKb.length) errors.push(`02 命令未注册：${missingKb.join(", ")}（命令面板里点了没反应）`);
  const kbHits = cmdIds.filter((id) => KB_COMMANDS.includes(id)).length;
  if (kbHits !== KB_COMMANDS.length) {
    errors.push(`02 命令条数对不上：期望 ${KB_COMMANDS.length} 条，实到 ${kbHits} 条（多注册或漏注册）`);
  }

  // M3-75 B2-1：01 的**视图打开类 19 条**（legacy `commands/register.ts` 的 open-*）。
  // 这批最容易"看着注册了、点开却落在错的栏位"，所以除了点名，还验 callback 真挂着
  // （空 callback 等于假命令，用户点了没反应 —— 比不放更糟）。
  const CG_VIEW_COMMANDS = [
    "open-home",
    "open-changelog-panel",
    "open-changelog-dashboard",
    "open-changelog-explorer",
    "open-bookshelf",
    "open-reading-calendar",
    "open-tag-tree",
    "open-calendar",
    "open-incomplete-notes",
    "open-staging-view",
    "open-task-center",
    "open-sync-refs",
    "open-channel-view",
    "open-cross-doc",
    "open-outline-by-date",
    "open-card-workspace",
    "open-card-workspace-main",
    "open-advanced-search",
    "open-doc-dup",
  ];
  const missingCg = CG_VIEW_COMMANDS.filter((id) => !cmdIds.includes(id));
  if (missingCg.length) errors.push(`01 视图命令未注册：${missingCg.join(", ")}（命令面板里点了没反应）`);
  for (const id of CG_VIEW_COMMANDS) {
    const cmd = (plugin._commands ?? []).find((c) => c?.id === id);
    if (!cmd) continue;
    if (!/^工作台：/.test(String(cmd.name ?? ""))) errors.push(`01 命令 ${id} 的文案丢了「工作台：」前缀`);
    if (typeof cmd.callback !== "function") errors.push(`01 命令 ${id} 没有 callback（是假命令）`);
  }
  // M3-76 B2-2：01 的**动作类首批 13 条**。这批不是"点开视图"而是"真改东西/真写设置"，
  // 所以除了点名，还验 ① 有真的可执行回调；② 编辑器命令必须走 editorCallback（否则没有活动编辑器时
  // 也会出现在面板里，点了报错）；③ 至少真跑一条只碰内存的命令，证明通道连到了宿主而不是空壳。
  const CG_ACTION_COMMANDS = [
    "quick-task-insert",
    "quick-task-from-selection",
    "channel-next",
    "channel-prev",
    "outline-backfill-entries",
    "undo-last-export-batch",
    "create-capture-note",
    "add-selection-to-saved-phrase",
    "toggle-doc-dup-highlight",
    "mark-reading-progress",
    "jump-to-last-read",
    "reconcile-reading-progress",
    "refresh-changelog",
  ];
  const missingCgAct = CG_ACTION_COMMANDS.filter((id) => !cmdIds.includes(id));
  if (missingCgAct.length) {
    errors.push(`01 动作命令未注册：${missingCgAct.join(", ")}（命令面板里点了没反应）`);
  }
  const CG_EDITOR_COMMANDS = ["quick-task-insert", "quick-task-from-selection", "add-selection-to-saved-phrase"];
  for (const id of CG_ACTION_COMMANDS) {
    const cmd = (plugin._commands ?? []).find((c) => c?.id === id);
    if (!cmd) continue;
    if (!/^工作台：/.test(String(cmd.name ?? ""))) errors.push(`01 动作命令 ${id} 的文案丢了「工作台：」前缀`);
    if (CG_EDITOR_COMMANDS.includes(id)) {
      if (typeof cmd.editorCallback !== "function") errors.push(`01 动作命令 ${id} 没走 editorCallback（无活动编辑器时会变成点了报错的项）`);
    } else if (typeof cmd.callback !== "function") {
      errors.push(`01 动作命令 ${id} 没有 callback（是假命令）`);
    }
  }
  {
    // 只跑"碰内存不碰盘"的一条：store.refresh + Notice。它能证明动作通道真的连到宿主上。
    const cmd = (plugin._commands ?? []).find((c) => c?.id === "refresh-changelog");
    try {
      cmd?.callback?.();
    } catch (e) {
      errors.push(`01 动作命令 refresh-changelog 执行即报错：${String(e)}`);
    }
  }
  // M3-78：01 的**后端依赖类 17 条**（M3-77 快照后端就位后才第一次能真干活）。
  // 除了点名 + 前缀，还验两件只在真环境里才暴露的事：
  //   ① 每条都得有可执行 callback（这批全是普通 callback，不许走 editorCallback —— 它们不碰编辑器）；
  //   ② 真跑一条**只读**的「索引体检」：它会 new SnapshotStore 读缓存目录。
  //      这条能顺带证明门面 adapter 补的 `list/append/readBinary/writeBinary` 真的在位 ——
  //      M3-77 就是因为缺 `list`，`snapshot.init()` 抛错被 catch 吞掉，冒烟当时没能发现。
  const CG_BACKEND_COMMANDS = [
    "open-daily-report",
    "open-changelog-log",
    "open-changelog-log-legacy",
    "export-changelog",
    "export-changelog-zip",
    "export-incremental-staging",
    "open-file-history",
    "open-repo-diff",
    "check-stale-notes",
    "index-health-check",
    "rebuild-baseline",
    "detect-duplicate-files",
    "open-error-log",
    "open-audit-log",
    "clean-redundant-backups",
    "change-legend",
    "copy-repo-digest",
  ];
  const missingCgBackend = CG_BACKEND_COMMANDS.filter((id) => !cmdIds.includes(id));
  if (missingCgBackend.length) {
    errors.push(`01 后端依赖命令未注册：${missingCgBackend.join(", ")}（命令面板里点了没反应）`);
  }
  for (const id of CG_BACKEND_COMMANDS) {
    const cmd = (plugin._commands ?? []).find((c) => c?.id === id);
    if (!cmd) continue;
    if (!/^工作台：/.test(String(cmd.name ?? ""))) errors.push(`01 后端命令 ${id} 的文案丢了「工作台：」前缀`);
    if (typeof cmd.callback !== "function") errors.push(`01 后端命令 ${id} 没有 callback（是假命令）`);
  }
  {
    // 索引体检：只读 diagnose，不写盘、不弹模态。断言它念出了「索引健康」或「索引经自愈」这类结论，
    // 而不是一声不响（后者说明 store.diagnose 根本不存在，命令是空壳）。
    notices.length = 0;
    try {
      await (plugin._commands ?? []).find((c) => c?.id === "index-health-check")?.callback?.();
      await settle(120);
    } catch (e) {
      errors.push(`01 后端命令 index-health-check 执行即报错：${String(e)}`);
    }
    const msg = notices.map((n) => n?.message ?? String(n)).join(" | ");
    if (!/索引健康|索引经自愈|索引体检失败|索引体检没有返回结果/.test(msg)) {
      errors.push(`01 索引体检没有给出可读结论：实收 ${JSON.stringify(msg.slice(0, 120))}`);
    }
  }
  // ── M3-79：模态类 7 条（旬报 / 时间旅行 3 / 批量属性 3）------------------------------
  //   这批命令体只做"判前置 → 开模态"，所以在冒烟里能守的是：
  //     ① 7 条都在、都有 callback、都带前缀；
  //     ② 真跑一条**零副作用**的：撤销栈空时 `bulk-props-undo` 必须念「没有可撤销的批量操作记录」——
  //        这条能顺带证明宿主上的撤销栈真的装上了（`popBulkUndo` 不是 undefined）。
  const CG_MODAL_COMMANDS = [
    "open-period-report",
    "open-time-travel",
    "time-travel-doc",
    "clear-time-travel-markers",
    "bulk-props-current-folder",
    "bulk-props-current-file",
    "bulk-props-undo",
  ];
  const missingCgModal = CG_MODAL_COMMANDS.filter((id) => !cmdIds.includes(id));
  if (missingCgModal.length) {
    errors.push(`01 模态类命令未注册：${missingCgModal.join(", ")}（命令面板里点了没反应）`);
  }
  for (const id of CG_MODAL_COMMANDS) {
    const cmd = (plugin._commands ?? []).find((c) => c?.id === id);
    if (!cmd) continue;
    if (!/^工作台：/.test(String(cmd.name ?? ""))) errors.push(`01 模态命令 ${id} 的文案丢了「工作台：」前缀`);
    if (typeof cmd.callback !== "function") errors.push(`01 模态命令 ${id} 没有 callback（是假命令）`);
  }
  {
    notices.length = 0;
    try {
      await (plugin._commands ?? []).find((c) => c?.id === "bulk-props-undo")?.callback?.();
      await settle(120);
    } catch (e) {
      errors.push(`01 模态命令 bulk-props-undo 执行即报错：${String(e)}`);
    }
    const msg = notices.map((n) => n?.message ?? String(n)).join(" | ");
    if (!/没有可撤销的批量操作记录|已撤销/.test(msg)) {
      errors.push(`01 撤销命令没给出可读结论：实收 ${JSON.stringify(msg.slice(0, 120))}`);
    }
  }
  // ── M3-80：体检 / 格式 / 重构类 11 条 ----------------------------------------------
  //   4 条走编辑器通道（旧实现就是 editorCallback），其余 7 条普通 callback；
  //   真跑一条**零副作用**的：撤销分流在空栈时必须念「没有可撤销的摘录分流记录」，
  //   这条能顺带证明 `refactorUndoStack` 的懒字段兜底真的在（旧实现这里 TypeError 静默失败过）。
  const CG_CURATION_COMMANDS = [
    "repair-frontmatter",
    "note-health",
    "batch-switch-reading-status",
    "format-normalize",
    "undo-last-format-normalize",
    "completion-manual",
    "refactor-outline-view",
    "create-capture-note-titled",
    "refactor-route-split",
    "refactor-route-subsplit",
    "refactor-route-undo",
  ];
  const missingCgCuration = CG_CURATION_COMMANDS.filter((id) => !cmdIds.includes(id));
  if (missingCgCuration.length) {
    errors.push(`01 体检格式重构命令未注册：${missingCgCuration.join(", ")}（命令面板里点了没反应）`);
  }
  for (const id of CG_CURATION_COMMANDS) {
    const cmd = (plugin._commands ?? []).find((c) => c?.id === id);
    if (!cmd) continue;
    if (!/^工作台：/.test(String(cmd.name ?? ""))) errors.push(`01 体检命令 ${id} 的文案丢了「工作台：」前缀`);
    const hasCb = typeof cmd.callback === "function";
    const hasEd = typeof cmd.editorCallback === "function";
    if (hasCb === hasEd) errors.push(`01 体检命令 ${id} 必须恰好有一种触发通道（实收 cb=${hasCb} ed=${hasEd}）`);
  }
  {
    notices.length = 0;
    try {
      const cmd = (plugin._commands ?? []).find((c) => c?.id === "refactor-route-undo");
      await (cmd?.callback ?? cmd?.editorCallback)?.({});
      await settle(200);
    } catch (e) {
      errors.push(`01 体检命令 refactor-route-undo 执行即报错：${String(e)}`);
    }
    const msg = notices.map((n) => n?.message ?? String(n)).join(" | ");
    if (!/没有可撤销的摘录分流记录|已撤销/.test(msg)) {
      errors.push(`01 撤销分流命令没给出可读结论：实收 ${JSON.stringify(msg.slice(0, 120))}`);
    }
  }
  // M3-81：编号 / 整理台 + 大纲领域 10 条。
  //   1 条走编辑器通道（插入大纲领域，旧 editorCallback），其余 9 条普通 callback；
  //   真跑一条零副作用的：撤销整理在没有记录时必须念「没有可撤销的整理记录。」——
  //   顺带证明 `lastOrganizeRecord` 在宿主上真的是 null 而不是 undefined（旧实现读 undefined 会静默不弹）。
  const CG_ORGANIZE_COMMANDS = [
    "assign-numbering-cascade",
    "new-numbered-note-here",
    "new-numbered-folder-here",
    "open-organize",
    "organize-current-file",
    "organize-undo",
    "insert-outline-domain",
    "undo-last-outline-domain-insert",
    "open-domain-summary",
    "domain-variants",
  ];
  const missingCgOrganize = CG_ORGANIZE_COMMANDS.filter((id) => !cmdIds.includes(id));
  if (missingCgOrganize.length) {
    errors.push(`01 编号整理/领域命令未注册：${missingCgOrganize.join(", ")}（命令面板里点了没反应）`);
  }
  for (const id of CG_ORGANIZE_COMMANDS) {
    const cmd = (plugin._commands ?? []).find((c) => c?.id === id);
    if (!cmd) continue;
    if (!/^工作台：/.test(String(cmd.name ?? ""))) errors.push(`01 整理命令 ${id} 的文案丢了「工作台：」前缀`);
    const hasCb = typeof cmd.callback === "function";
    const hasEd = typeof cmd.editorCallback === "function";
    if (hasCb === hasEd) errors.push(`01 整理命令 ${id} 必须恰好有一种触发通道（实收 cb=${hasCb} ed=${hasEd}）`);
  }
  {
    notices.length = 0;
    try {
      const cmd = (plugin._commands ?? []).find((c) => c?.id === "organize-undo");
      await (cmd?.callback ?? cmd?.editorCallback)?.({});
      await settle(200);
    } catch (e) {
      errors.push(`01 整理命令 organize-undo 执行即报错：${String(e)}`);
    }
    const msg = notices.map((n) => n?.message ?? String(n)).join(" | ");
    if (!/没有可撤销的整理记录|已撤销/.test(msg)) {
      errors.push(`01 撤销整理命令没给出可读结论：实收 ${JSON.stringify(msg.slice(0, 120))}`);
    }
  }
  // M3-82：编辑器侧 4 条（来源是旧主类 `main.ts` 的 addCommand，不在 register.ts）。
  //   全部走编辑器通道；真跑一条**零副作用**的：`toggle-doc-underline` 在没有选中时第一行就返回，
  //   不写正文、不弹窗 —— 它同时也验证了"命令拿到空 editor 不会炸"（smoke 的 editor 没有 getSelection）。
  const CG_MAIN_EDITOR_COMMANDS = [
    "toggle-doc-underline",
    "toggle-doc-strikethrough",
    "delete-strikethrough-content",
    "new-numbered-note-current",
  ];
  const missingCgEditor = CG_MAIN_EDITOR_COMMANDS.filter((id) => !cmdIds.includes(id));
  if (missingCgEditor.length) {
    errors.push(`01 编辑器侧命令未注册：${missingCgEditor.join(", ")}（命令面板里点了没反应）`);
  }
  for (const id of CG_MAIN_EDITOR_COMMANDS) {
    const cmd = (plugin._commands ?? []).find((c) => c?.id === id);
    if (!cmd) continue;
    if (!/^工作台：/.test(String(cmd.name ?? ""))) errors.push(`01 编辑器命令 ${id} 的文案丢了「工作台：」前缀`);
    if (typeof cmd.editorCallback !== "function") errors.push(`01 编辑器命令 ${id} 不是编辑器通道`);
  }
  {
    try {
      const cmd = (plugin._commands ?? []).find((c) => c?.id === "toggle-doc-underline");
      await cmd?.editorCallback?.({});
      await settle(120);
    } catch (e) {
      errors.push(`01 编辑器命令 toggle-doc-underline 执行即报错：${String(e)}`);
    }
  }
  // M3-84：诊断与使用日志 3 条 + 异常清理 2 条里的 4 条。
  // 真跑两条**只读**的：使用频次面板（读 usage-log.json，库里没有就是空态）与诊断包（写剪贴板）。
  // 两条清理会删用户笔记里的标签/属性，只验注册与文案，**不点**。
  const CG_DIAGNOSTIC_COMMANDS = [
    "view-usage-frequency",
    "copy-diagnostics-bundle",
    "clean-anomalous-tags",
    "clean-anomalous-props",
  ];
  const missingCgDiag = CG_DIAGNOSTIC_COMMANDS.filter((id) => !cmdIds.includes(id));
  if (missingCgDiag.length) {
    errors.push(`01 诊断与清理命令未注册：${missingCgDiag.join(", ")}（命令面板里点了没反应）`);
  }
  for (const id of CG_DIAGNOSTIC_COMMANDS) {
    const cmd = (plugin._commands ?? []).find((c) => c?.id === id);
    if (!cmd) continue;
    if (!/^工作台：/.test(String(cmd.name ?? ""))) errors.push(`01 诊断命令 ${id} 的文案丢了「工作台：」前缀`);
    if (typeof cmd.callback !== "function") errors.push(`01 诊断命令 ${id} 没有 callback（点了没反应）`);
  }
  // P3-2：01 剩下的两条已接回（切换条诊断改用本仓 switch 条统计，不再依赖 FunctionMenuModal）。
  //   `open-function-menu` 现在指向真·功能菜单（视图+功能两段，2026-12-14 批一反馈二）；只验注册与回调。
  for (const id of ["open-function-menu", "diagnose-view-switcher"]) {
    const cmd = (plugin._commands ?? []).find((c) => c?.id === id);
    if (!cmd) errors.push(`01 遗留命令 ${id} 未注册（命令面板里点了没反应）`);
    else if (typeof cmd.callback !== "function") errors.push(`01 遗留命令 ${id} 没有 callback`);
  }
  {
    let copied = "";
    const prevNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    try {
      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: { clipboard: { writeText: async (t) => void (copied = String(t)) } },
      });
      await (plugin._commands ?? []).find((c) => c?.id === "copy-diagnostics-bundle")?.callback?.();
      await settle(120);
      if (!copied) errors.push("复制诊断包没有写入剪贴板（命令执行了但什么都没发生）");
      else if (!/obsidian-workbench/.test(copied)) errors.push(`诊断包缺 pluginId：${copied.slice(0, 80)}`);
      else if (copied.length < 120) errors.push(`诊断包只有 ${copied.length} 字符（四段没拼全）`);

      await (plugin._commands ?? []).find((c) => c?.id === "view-usage-frequency")?.callback?.();
      await settle(160);
      const usageModal = globalThis.document?.body?.innerHTML ?? "";
      if (!/使用频次/.test(usageModal)) errors.push("「查看使用频次」没有画出面板（Modal 未打开）");

      // 视图导航弹窗：真开一次，验搜索框 / 三个模块标签 / 行 / 输入过滤后行变少。
      (plugin._commands ?? []).find((c) => c?.id === "workbench-view-nav")?.callback?.();
      await settle(160);
      const navEl = globalThis.document?.body?.querySelector?.(".wb-nav-modal");
      if (!navEl) errors.push("P3-2 导航弹窗没画出来（.wb-nav-modal 不存在）");
      else {
        if (!navEl.querySelector(".wb-nav__search-input")) errors.push("导航弹窗缺搜索框");
        // 批一反馈七：分类栏 = 全部视图 + 常用视图（2026-12-21）+ 3 模块 + 逐个审查（2026-12-21）+ 3 落点（主区/左/右）+ 模态页面 + 收藏模态页面
        const railItems = navEl.querySelectorAll(".wb-nav__rail-item").length;
        if (railItems !== 11) errors.push(`导航弹窗分类栏应 11 项（含常用视图/逐个审查/模态页面/收藏模态页面），实收 ${railItems}`);
        const before = navEl.querySelectorAll(".wb-nav__row").length;
        if (before < 5) errors.push(`导航弹窗首屏行太少：${before}`);
        const input = navEl.querySelector(".wb-nav__search-input");
        input.value = "首页";
        input.dispatchEvent(new globalThis.window.Event("input"));
        await settle(120);
        const after = navEl.querySelectorAll(".wb-nav__row").length;
        if (after === 0 || after >= before) errors.push(`导航弹窗搜索没筛：${before} → ${after}`);
        // 逐个审查档（2026-12-21）：切过去应平铺全部视图、行尾带「✓ 已审」销号钮
        input.value = "";
        input.dispatchEvent(new globalThis.window.Event("input"));
        await settle(60);
        const reviewItem = [...navEl.querySelectorAll(".wb-nav__rail-item")].find(
          (b) => b.textContent?.includes("逐个审查"),
        );
        reviewItem?.click?.();
        await settle(120);
        const reviewRows = navEl.querySelectorAll('[data-wb-nav-body="true"] .wb-nav__row').length;
        const markBtns = navEl.querySelectorAll('[data-wb-nav-body="true"] [data-wb-mark="true"]').length;
        if (reviewRows < 30) errors.push(`逐个审查档应平铺全部视图，实收 ${reviewRows} 行`);
        if (markBtns !== reviewRows) errors.push(`逐个审查行应行行带 ✓ 销号钮：${markBtns}/${reviewRows}`);
      }
      navEl?.remove?.();

      // 功能菜单（导航页）：真开一次，验「视图 + 功能」两段都画出来、搜索会筛。
      (plugin._commands ?? []).find((c) => c?.id === "open-function-menu")?.callback?.();
      await settle(160);
      const fmEl = globalThis.document?.body?.querySelector?.(".wb-nav-modal");
      if (!fmEl) errors.push("功能菜单没画出来（.wb-nav-modal 不存在）");
      else {
        const fmRows = fmEl.querySelectorAll(".wb-nav__row").length;
        if (fmRows < 8) errors.push(`功能菜单行太少：${fmRows}（默认档应出全部视图行）`);
        // 批一反馈六：双栏分类栏（视图节4 + 功能节8，皮肤已撤）
        const fmRail = fmEl.querySelectorAll(".wb-nav__rail-item").length;
        if (fmRail !== 13) errors.push(`功能菜单分类栏应 13 项（视图节 4 + 功能节 9，含 P8-1 新增「帮助与引导」），实收 ${fmRail}`);
        const fmInput = fmEl.querySelector(".wb-nav__search-input");
        fmInput.value = "体检";
        fmInput.dispatchEvent(new globalThis.window.Event("input"));
        await settle(120);
        const fmAfter = fmEl.querySelectorAll(".wb-nav__row").length;
        if (fmAfter === 0 || fmAfter >= fmRows) errors.push(`功能菜单搜索没筛：${fmRows} → ${fmAfter}`);
      }
      fmEl?.remove?.();

      // 切换条诊断：只读，验它真产出报告且不依赖已删除的 FunctionMenuModal。
      copied = "";
      await (plugin._commands ?? []).find((c) => c?.id === "diagnose-view-switcher")?.callback?.();
      await settle(160);
      if (!/(切换条诊断|样式体检)/.test(copied)) errors.push(`切换条诊断没产出报告：${copied.slice(0, 80)}`);
    } catch (e) {
      errors.push(`01 诊断命令执行即报错：${String(e)}`);
    } finally {
      if (prevNav) Object.defineProperty(globalThis, "navigator", prevNav);
    }
  }
  // M3-85：变更总览条九条。这一批的特殊风险是"命令在、但右边那条子不存在"——
  // 九条命令全靠 `getStrip(cm)`，而 strip 来自 CM6 扩展 `changeRulerExtension`。
  // 扩展漏注册时**一条命令都不报错**，只是永远静默空转。所以这里三件事一起验：
  //   ① 九条命令都在且都是 editorCallback；
  //   ② 条子默认关（旧默认 false）时，pin-nav 走到"请先在设置里开启"分支且不抛；
  //   ③ 设置区把十项开关都摆出来了（否则命令等于不可达）。
  const CG_CHANGE_RULER_COMMANDS = [
    "jump-to-next-change",
    "jump-to-prev-change",
    "change-ruler-open-list",
    "change-ruler-diagnose",
    "change-ruler-pin-nav",
    "change-ruler-toggle-bookmark",
    "change-ruler-clear-bookmarks",
    "change-ruler-mark-selection",
    "change-ruler-clear-search",
  ];
  const missingCgRuler = CG_CHANGE_RULER_COMMANDS.filter((id) => !cmdIds.includes(id));
  if (missingCgRuler.length) {
    errors.push(`01 变更总览条命令未注册：${missingCgRuler.join(", ")}（命令面板里点了没反应）`);
  }
  for (const id of CG_CHANGE_RULER_COMMANDS) {
    const cmd = (plugin._commands ?? []).find((c) => c?.id === id);
    if (!cmd) continue;
    if (!/^工作台：/.test(String(cmd.name ?? ""))) errors.push(`01 总览条命令 ${id} 的文案丢了「工作台：」前缀`);
    if (typeof cmd.editorCallback !== "function") errors.push(`01 总览条命令 ${id} 没有 editorCallback（它是编辑器侧命令）`);
  }
  {
    // 真跑 pin-nav：默认总览条是关的，manager 拿不到 strip → 应走提示分支且不抛。
    // 传的 cm 是空对象：getStrip 内部按 WeakMap 查，查不到就是 undefined，零副作用。
    try {
      await (plugin._commands ?? []).find((c) => c?.id === "change-ruler-pin-nav")?.editorCallback?.({ cm: {} });
      await settle(60);
    } catch (e) {
      errors.push(`change-ruler-pin-nav 执行即报错：${String(e)}`);
    }
  }
  // 块操作两条（M3-86）：同样全靠 `getStrip` 之外的通道 —— 命令本身只做"取活动编辑器 → 开弹窗"，
  // 但手柄 CM6 扩展 `blockHandleExtension` 与首次引导 `maybeShowBlockGuide` 都在注册时挂上，
  // 通道（services.editor）缺失就整段不注册。所以：①两条命令在且都是 editorCallback；②默认关时
  // 不抛（弹窗自己会提示先开开关）。设置区七项另在设置页断言里数。
  const CG_BLOCK_COMMANDS = ["block-ops-current", "block-edit-current"];
  const missingCgBlock = CG_BLOCK_COMMANDS.filter((id) => !cmdIds.includes(id));
  if (missingCgBlock.length) {
    errors.push(`01 块操作命令未注册：${missingCgBlock.join(", ")}（命令面板里点了没反应）`);
  }
  for (const id of CG_BLOCK_COMMANDS) {
    const cmd = (plugin._commands ?? []).find((c) => c?.id === id);
    if (!cmd) continue;
    if (!/^工作台：/.test(String(cmd.name ?? ""))) errors.push(`01 块操作命令 ${id} 的文案丢了「工作台：」前缀`);
    if (typeof cmd.editorCallback !== "function") errors.push(`01 块操作命令 ${id} 没有 editorCallback（它是编辑器侧命令）`);
  }
  // 01 侧合计 110 条：视图打开 22 + 动作 13 + 后端依赖 17 + 模态 7 + 体检格式重构 11
  //                   + 编号整理与领域 10 + 编辑器侧 4 + 诊断与清理 4 + 变更总览条 9 + 块操作 2
  //                   + 今天与杂项 5（M3-87/89/90：今天面板、快捷任务、编年史统计、文件浏览器诊断、撤销大纲收录）+ 早前内联 6。
  // 多注册一条也会在这里露出来（`cmdIds` 里有重复就会被算两次）。
  const CG_MISC_COMMANDS = [
    "open-today-panel",
    "quick-task-new",
    "chronicle-stats",
    "debug-explorer-decor",
    "undo-last-outline-capture",
  ];
  const missingCgMisc = CG_MISC_COMMANDS.filter((id) => !cmdIds.includes(id));
  if (missingCgMisc.length) {
    errors.push(`01 今天与杂项命令未注册：${missingCgMisc.join(", ")}（命令面板里点了没反应）`);
  }
  for (const id of CG_MISC_COMMANDS) {
    const cmd = (plugin._commands ?? []).find((c) => c?.id === id);
    if (!cmd) continue;
    if (!/^工作台：/.test(String(cmd.name ?? ""))) errors.push(`01 杂项命令 ${id} 的文案丢了「工作台：」前缀`);
    if (typeof cmd.callback !== "function") errors.push(`01 杂项命令 ${id} 没有 callback（它是 app 级命令）`);
  }
  const CG_ALL = [
    ...CG_VIEW_COMMANDS,
    ...CG_ACTION_COMMANDS,
    ...CG_BACKEND_COMMANDS,
    ...CG_MODAL_COMMANDS,
    ...CG_CURATION_COMMANDS,
    ...CG_ORGANIZE_COMMANDS,
    ...CG_MAIN_EDITOR_COMMANDS,
    ...CG_DIAGNOSTIC_COMMANDS,
    ...CG_CHANGE_RULER_COMMANDS,
    ...CG_BLOCK_COMMANDS,
    ...CG_MISC_COMMANDS,
    "mark-cross-doc-baseline",
    "rescan-cross-doc-baselines",
    "cancel-cross-doc-scan",
    "open-linter",
    "lint-current-note",
    "undo-lint",
  ];
  const cgHits = cmdIds.filter((id) => CG_ALL.includes(id)).length;
  if (cgHits !== CG_ALL.length) {
    errors.push(`01 命令条数对不上：期望 ${CG_ALL.length} 条，实到 ${cgHits} 条（多注册或漏注册）`);
  }

  // 前缀桥：01 的「去复习」「打开大河田野」与 02 体检报告写死 `obsidian-highlight-blocks:xxx`，
  // 合一后前缀失效 → executeCommandById 返回 false，点了没反应也不报错。这里用一条**不存在的命令**验
  // "前缀被改写且确实走回原函数"，零副作用（真命令留到视图开完再验）。
  if (app.commands.executeCommandById?.__wbLegacyBridgeSelfId !== "obsidian-workbench") {
    errors.push("legacy 命令前缀桥没装上（01/02 里写死旧插件 id 的跳转会静默失败）");
  } else {
    app.commands.__calls.length = 0;
    app.commands.executeCommandById("obsidian-highlight-blocks:__probe_nonexistent__");
    if (!app.commands.__calls.includes("obsidian-workbench:__probe_nonexistent__")) {
      errors.push(`legacy 前缀没被改写成当前插件 id：实收 ${JSON.stringify(app.commands.__calls)}`);
    }
  }

  // M3-62：导出面板三个入口（命令面板 / 功能中枢卡片 / 浏览视图按钮）共用一个挂载器。
  // 真开一次：命令 → host.showExportModal → body 上出现 #hb-export-modal-container。
  // 只验"挂出来没有"，不验导出格式（那是纯函数，另有单测）。
  try {
    app.commands.executeCommandById("obsidian-workbench:highlight-blocks-export");
    await settle(400);
    const modalEl = window.document.getElementById("hb-export-modal-container");
    exportModalProbe = !!modalEl;
    if (!modalEl) errors.push("导出命令点了没挂出面板（#hb-export-modal-container 不存在）");
    else modalEl.remove();
  } catch (e) {
    errors.push(`导出面板打开抛错：${e instanceof Error ? e.message : String(e)}`);
  }

  // M3-63：维护域真点一次。选「修复脏数据」而不是「重扫全库」——它只对内存块做类型归一，
  // 不读盘不写库，冒烟里 2 个块都合法 → 应当弹「未发现需要修复的脏数据」，用来证明
  // host.cleanDirtyBlocks 真的接通了（而不是只注册了一条点不动的命令）。
  try {
    const noticesBefore = notices.slice();
    notices.length = 0;
    app.commands.executeCommandById("obsidian-workbench:highlight-blocks-clean-dirty");
    await settle(300);
    const msg = notices.map((n) => n.message).join(" | ");
    if (!/脏数据/.test(msg)) errors.push(`维护「修复脏数据」点了没提示：实收 ${JSON.stringify(msg)}`);
    // 恢复现场：Notice 清单后段还要用于汇报，别把前序提示吃掉
    notices.length = 0;
    notices.push(...noticesBefore);
  } catch (e) {
    errors.push(`维护动作抛错：${e instanceof Error ? e.message : String(e)}`);
  }

  // M3-64：格式体检（只读）真跑一次全库，验它能出报告——这条是「整件服务搬对了没有」的唯一活证据。
  // 只读、不写库，跑在冒烟里安全。
  try {
    const noticesBefore = notices.slice();
    notices.length = 0;
    app.commands.executeCommandById("obsidian-workbench:highlight-blocks-format-audit");
    await settle(900);
    const msg = notices.map((n) => n.message).join(" | ");
    if (!/格式体检/.test(msg)) errors.push(`格式体检点了没报告：实收 ${JSON.stringify(msg.slice(0, 120))}`);
    else formatAuditProbe = msg.split("\n")[0].slice(0, 60);
    notices.length = 0;
    notices.push(...noticesBefore);
  } catch (e) {
    errors.push(`格式体检抛错：${e instanceof Error ? e.message : String(e)}`);
  }

  // M3-65：诊断弹窗是 02 头部菜单与功能中枢「查看诊断 · 错误日志」的唯一落点（两处都是软调用）。
  // 真开一次：命令 → host.showDiagnosticModal → 弹窗内容里出现 .hb-diag 与报告文本。
  try {
    app.commands.executeCommandById("obsidian-workbench:highlight-blocks-diagnostics");
    await settle(500);
    const diagEl = window.document.querySelector(".hb-diag");
    const diagText = diagEl?.textContent ?? "";
    diagnosticProbe = diagEl ? diagText.replace(/\s+/g, " ").slice(0, 60) : "";
    if (!diagEl) errors.push("诊断命令点了没开弹窗（.hb-diag 不存在）");
    else if (!/诊断/.test(diagText)) errors.push("诊断弹窗开了但内容不对（找不到「诊断」字样）");
    // 收尾摘掉，别把 Modal 留在 DOM 里影响后续测量
    diagEl?.closest(".modal-container")?.remove();
  } catch (e) {
    errors.push(`诊断弹窗抛错：${e instanceof Error ? e.message : String(e)}`);
  }

  // M3-66：全面自检。自检是异步的（runSelfCheck 扫块/扫脏数据），要给足等待再取摘要行。
  try {
    app.commands.executeCommandById("obsidian-workbench:highlight-blocks-selfcheck");
    await settle(1200);
    const selfEl = window.document.querySelector(".hb-selfcheck");
    const summaryEl = selfEl?.querySelector(".hb-selfcheck-summary");
    const summaryText = (summaryEl?.textContent ?? "").replace(/\s+/g, " ").trim();
    const rows = selfEl?.querySelectorAll(".hb-selfcheck-row").length ?? 0;
    // 非 ok 项的「名称：详情」也打出来：警告是合一口径造成的真实差异还是装配错，靠它判断
    const notOk = Array.from(selfEl?.querySelectorAll('.hb-selfcheck-row:not([data-status="ok"])') ?? [])
      .map((r) => (r.textContent ?? "").replace(/\s+/g, " ").trim())
      .slice(0, 3);
    selfCheckProbe = selfEl
      ? `${summaryText} · ${rows} 项检查${notOk.length ? " · 非 ok：" + notOk.join(" | ") : ""}`
      : "";
    if (!selfEl) errors.push("自检命令点了没开弹窗（.hb-selfcheck 不存在）");
    // 2026-12-18：摘要行改成「状态符号 + 等宽数字 + 弱墨单位」的小格组（数字分权），
    // 小格之间靠 CSS gap 分隔、textContent 里没有空格，所以这里容错空白。
    else if (!/\d+\s*通过/.test(summaryText)) errors.push(`自检弹窗摘要行不对：「${summaryText}」`);
    else if (rows < 5) errors.push(`自检弹窗只渲染出 ${rows} 项检查（应远多于 5 项）`);
    selfEl?.closest(".modal-container")?.remove();
  } catch (e) {
    errors.push(`自检弹窗抛错：${e instanceof Error ? e.message : String(e)}`);
  }

  // M3-67：多段选择。这条命令最容易写成「点了没反应」，探针钉的是**必有可见反馈**：
  //   - 没有活动 MarkdownView → 「请先打开一个 Markdown 文件」
  //   - 有视图 → 「📍 已标记起点（第 N 行）」
  // jsdom 的 workspace 替身其实会给回一个带 editor 的视图，所以实测走的是第二条；
  // 两支都算通过，只把「静默无反应」判红。
  try {
    const before = notices.length;
    app.commands.executeCommandById("obsidian-workbench:highlight-blocks-mark-start");
    await settle(300);
    const said = notices.slice(before).map((n) => n.message).join(" | ");
    markStartProbe = said ? said.slice(0, 60) : "";
    if (!/请先打开一个 Markdown 文件|已标记起点/.test(said)) {
      errors.push(`多段选择第一次点击没给预期提示（实际：「${said}」）`);
    }

    // 再点一次：起点已存在 → 走「智能切换」的完成分支。光标没动 → 应提示起点与终点相同，
    // 绝不能真去建一个空块。这条钉的是 V1-D 合并后的边界守卫。
    const before2 = notices.length;
    app.commands.executeCommandById("obsidian-workbench:highlight-blocks-mark-start");
    await settle(400);
    const said2 = notices.slice(before2).map((n) => n.message).join(" | ");
    if (!/起点与终点相同|已切换文件|已选中跨段落内容/.test(said2)) {
      errors.push(`多段选择第二次点击（完成分支）没有守卫提示（实际：「${said2}」）`);
    }
    markStartProbe += said2 ? ` → ${said2.slice(0, 40)}` : "";
  } catch (e) {
    errors.push(`多段选择抛错：${e instanceof Error ? e.message : String(e)}`);
  }

  // M3-68：今日战线。整条链是「命令 → host.showFrontlineModal → 首次调用才 init 服务 → Modal 里挂 React 面板」，
  // 探针钉三件事：
  //   1. 面板真的出现（.hb-frontline 存在）—— 缺任一环（模块没注册 / 服务 init 抛 / React 没渲染）都会空
  //   2. 不是停在 loading 态 —— 那是「组件渲染了但 state 没载入」，看起来像好了
  //   3. 标题与连击区块在 —— 证明渲染的是这个组件本身，不是一个壳
  try {
    app.commands.executeCommandById("obsidian-workbench:highlight-blocks-open-frontline");
    await settle(1500); // state 走一次 async loadState，比自检轻但比诊断重
    const flEl = window.document.querySelector(".hb-frontline");
    const flText = (flEl?.textContent ?? "").replace(/\s+/g, " ").trim();
    frontlineProbe = flEl ? flText.slice(0, 56) : "";
    if (!flEl) errors.push("战线命令点了没开面板（.hb-frontline 不存在）");
    else if (flEl.classList.contains("hb-frontline--loading")) {
      errors.push("战线面板停在「正在集结今日战线…」（state 没载入）");
    } else if (!/今日战线/.test(flText)) errors.push(`战线面板内容不对（找不到「今日战线」，实际「${flText.slice(0, 40)}」）`);
    else if (!/连击/.test(flText)) errors.push("战线面板缺连击区块");
    flEl?.closest(".modal-container")?.remove();
  } catch (e) {
    errors.push(`战线面板抛错：${e instanceof Error ? e.message : String(e)}`);
  }

  // M3-69：用户画像（主题与标签总览）。链是「命令 → host.showTopographyModal → Modal + React 面板」。
  // 这条不 init 任何服务，全部数据从 host.blocks + host.settings 现算，所以判定比战线更硬：
  // 面板出现 + 有「画像/主题」这种本组件独有字样，就说明渲染的是真组件而不是空壳。
  try {
    app.commands.executeCommandById("obsidian-workbench:highlight-blocks-open-topography");
    await settle(1500);
    const topoEl = window.document.querySelector(".hb-topo-root");
    const topoText = (topoEl?.textContent ?? "").replace(/\s+/g, " ").trim();
    topographyProbe = topoEl ? topoText.slice(0, 56) : "";
    if (!topoEl) errors.push("用户画像命令点了没开面板（.hb-topo-root 不存在）");
    else if (!/画像|主题|标签/.test(topoText)) {
      errors.push(`用户画像面板内容不对（找不到「画像/主题/标签」，实际「${topoText.slice(0, 40)}」）`);
    }
    topoEl?.closest(".modal-container")?.remove();
  } catch (e) {
    errors.push(`用户画像面板抛错：${e instanceof Error ? e.message : String(e)}`);
  }

  // M3-70：收件箱（📥 集中处理还没分配主题的块）。链是
  // 「命令 → host.showInboxModal → Modal + InboxModal（纯受控）+ 4 件字节复制组件」。
  // 判定三件事：面板出现 / 范围切换与统计在 / 卡片区不是异常空态。
  // 注意 InboxModal 的根是 `.hb-inbox`（不是 .hb-inbox-root）。
  try {
    app.commands.executeCommandById("obsidian-workbench:highlight-blocks-open-inbox");
    await settle(1500);
    const inboxEl = window.document.querySelector(".hb-inbox");
    const inboxText = (inboxEl?.textContent ?? "").replace(/\s+/g, " ").trim();
    inboxProbe = inboxEl ? inboxText.slice(0, 64) : "";
    if (!inboxEl) errors.push("收件箱命令点了没开面板（.hb-inbox 不存在）");
    else {
      if (!/收件箱|待分配|全部/.test(inboxText)) {
        errors.push(`收件箱面板内容不对（找不到范围/统计字样，实际「${inboxText.slice(0, 40)}」）`);
      }
      if (inboxText.includes("加载出错")) errors.push("收件箱面板落进了 ErrorBoundary");
    }
    inboxEl?.closest(".modal-container")?.remove();
  } catch (e) {
    errors.push(`收件箱面板抛错：${e instanceof Error ? e.message : String(e)}`);
  }
  // `collect-inbox` 故意不实跑：它会把测试库里所有无主题的块真的改成「收件箱」主题并写回文件。
  // 冒烟不许改用户数据，所以只由上面的 KB_COMMANDS 断言「命令已注册」，链路正确性由单测覆盖。

  // M3-71：溪流与地层（选择页 → 溪流/降水/地层三种翻法）。链是
  // 「命令 → host.showStreamStrataModal → Modal + StreamStrataModal（字节复制）+ 内嵌 RandomRoamModal」。
  // 只验选择页：三张卡片是纯静态文案 + streamCount 插值，不依赖 blocks、不写数据；
  // 点进「溪流」会起随机批次与计时器，属有副作用分支，留实机手验。
  try {
    app.commands.executeCommandById("obsidian-workbench:highlight-blocks-open-stream-strata");
    await settle(1200);
    const ssEl = window.document.querySelector(".hb-stream-strata-modal");
    const ssText = (ssEl?.textContent ?? "").replace(/\s+/g, " ").trim();
    const ssCards = ssEl?.querySelectorAll(".hb-stream-strata-select-card") ?? [];
    streamStrataProbe = ssEl ? ssText.slice(0, 64) : "";
    if (!ssEl) errors.push("溪流命令点了没开面板（.hb-stream-strata-modal 不存在）");
    else {
      if (ssCards.length !== 3) errors.push(`溪流选择页卡片数不对：${ssCards.length}（应 3 张：溪流/降水/地层）`);
      if (!/溪流|降水|地层/.test(ssText)) {
        errors.push(`溪流面板内容不对（找不到「溪流/降水/地层」，实际「${ssText.slice(0, 40)}」）`);
      }
      if (ssText.includes("加载出错")) errors.push("溪流面板落进了 ErrorBoundary");
    }
    ssEl?.closest(".modal-container")?.remove();
  } catch (e) {
    errors.push(`溪流面板抛错：${e instanceof Error ? e.message : String(e)}`);
  }

  // M3-72：主视图切换菜单。链是「命令 → host.showViewSwitcher → 动态 import viewSwitcher →
  // 按 TAB_VIEWS 生成 14 个 activateXxx facade → Menu」。Menu 替身会记到 __lastMenu，
  // 所以可以直接数菜单项：少于 14 就是 facade 漏了方法（点了没反应的那种假菜单）。
  try {
    globalThis.__lastMenu = null;
    app.commands.executeCommandById("obsidian-workbench:highlight-blocks-open-view-switcher");
    await settle(400); // 菜单是 setTimeout(0) 弹的，等一拍
    const menu = globalThis.__lastMenu;
    if (!menu) errors.push("主视图切换：没有构造出 Menu（命令没走到 viewSwitcher）");
    else if (menu.items.length !== 17) {
      errors.push(`主视图切换菜单项数不对：${menu.items.length}（应 17 = 14 个视图 + 3 个低频维护动作，缺项=facade 少方法）`);
    } else {
      viewSwitcherProbe = `${menu.items.length} 项（14 视图 + 3 维护）`;
    }
  } catch (e) {
    errors.push(`主视图切换菜单抛错：${e instanceof Error ? e.message : String(e)}`);
  }

  // M3-72：聚焦搜索。legacy 原文是「有 leaf 就 reveal，没有就静默什么都不做」，
  // 冒烟替身 getLeavesOfType 返回空数组，所以正确表现就是**不抛错、不弹提示**。
  try {
    const beforeFocus = notices.length;
    app.commands.executeCommandById("obsidian-workbench:highlight-blocks-focus-search");
    await settle(150);
    if (notices.length !== beforeFocus) {
      errors.push(`聚焦搜索不该弹提示（legacy 静默）：弹了「${notices[notices.length - 1]?.message ?? ""}」`);
    }
  } catch (e) {
    errors.push(`聚焦搜索抛错：${e instanceof Error ? e.message : String(e)}`);
  }
  // 两条导出（export-snapshot / export-doc-full）故意不实跑：它们会真的写「高亮块镜像/」
  // 目录到测试库里（含全文与快照文件）。冒烟不许改用户库，只断言命令已注册。

  // M3-73：数据维护 / 标签治理两个「挂 body」的面板。链是
  // 「命令 → host.showXxxPanel → 动态 import 组件 → ReactDOM.createRoot(容器).render」。
  // 两个容器 id 照抄 legacy，所以直接按 id 断言「真的挂上去了且没落进 ErrorBoundary」。
  // 不点面板里的动作按钮：修复/清理都会真写文件。
  try {
    app.commands.executeCommandById("obsidian-workbench:highlight-blocks-data-maintenance");
    await settle(600);
    const dmEl = window.document.getElementById("hb-data-maintenance-container");
    const dmText = (dmEl?.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!dmEl) errors.push("数据维护：命令点了没挂容器（#hb-data-maintenance-container 不存在）");
    else if (!dmText) errors.push("数据维护：容器挂上了但内容为空（React 根没渲染）");
    else if (dmText.includes("加载出错")) errors.push("数据维护面板落进了 ErrorBoundary");
    else dataMaintenanceProbe = dmText.slice(0, 40);
    dmEl?.remove();
  } catch (e) {
    errors.push(`数据维护面板抛错：${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    app.commands.executeCommandById("obsidian-workbench:highlight-blocks-tag-management");
    await settle(600);
    const tmEl = window.document.getElementById("hb-tag-management-container");
    const tmText = (tmEl?.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!tmEl) errors.push("标签治理：命令点了没挂容器（#hb-tag-management-container 不存在）");
    else if (!tmText) errors.push("标签治理：容器挂上了但内容为空（React 根没渲染）");
    else if (tmText.includes("加载出错")) errors.push("标签治理面板落进了 ErrorBoundary");
    else tagManagementProbe = tmText.slice(0, 40);
    tmEl?.remove();
  } catch (e) {
    errors.push(`标签治理面板抛错：${e instanceof Error ? e.message : String(e)}`);
  }

  // M3-73：使用频次 / 定位诊断统计（两条原生 Modal）。都只读：一个读 usage-log.json
  // （不存在就当空表），一个读本会话 posDiag 计数（冒烟没渲染过文档 → 全 0，走「尚未采集样本」分支）。
  try {
    app.commands.executeCommandById("obsidian-workbench:highlight-blocks-show-usage");
    await settle(500);
    const usageText = (window.document.body.textContent ?? "").replace(/\s+/g, " ");
    if (!usageText.includes("使用频次")) errors.push("使用频次命令点了没开面板");
    else usageLogProbe = "已开";
    window.document.querySelectorAll(".modal-container").forEach((n) => n.remove());
  } catch (e) {
    errors.push(`使用频次面板抛错：${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    app.commands.executeCommandById("obsidian-workbench:highlight-blocks-pos-diag");
    await settle(300);
    const diagText = (window.document.body.textContent ?? "").replace(/\s+/g, " ");
    if (!diagText.includes("定位诊断统计")) errors.push("定位诊断统计命令点了没开面板");
    else posDiagProbe = "已开";
    window.document.querySelectorAll(".modal-container").forEach((n) => n.remove());
  } catch (e) {
    errors.push(`定位诊断统计抛错：${e instanceof Error ? e.message : String(e)}`);
  }

  await settle(400); // 标题索引是 onload 之后异步建的：等它建完再开视图，否则开在空索引上
  const ids = [...app.__creators.keys()].sort();
  for (const id of ids) {
    const leaf = new WorkspaceLeaf(app);
    leaves.push(leaf);
    const before = errors.length;
    const logBefore = globalThis.window?.__vcErrorLogCount ?? 0;
    try {
      const tOpen = performance.now();
      await leaf.setViewState({ type: id, active: true });
      await settle(); // 搬迁件大量 void 起异步渲染，等它把行画完再量
      viewTimings.push({
        id,
        openMs: +(performance.now() - tOpen).toFixed(1),
        nodes: leaf.view?.containerEl?.querySelectorAll?.("*")?.length ?? 0,
      });
      // P0-1：全部视图注册入口统一挂五季主题属性，视图根缺 data-season 说明季节令牌不生效
      if (!leaf.view?.containerEl?.dataset?.season) errors.push(`${id} 视图根缺 data-season（P0-1 季节令牌）`);
      // 体检中心是唯一一个"空态本身就是正确状态"的视图：它要用户点一下才扫。
      // 这里替用户点，让五项指标真的算一遍 —— 这是冒烟能覆盖到的最深一层。
      if (id === "outline-health-center-view") {
        const btn = [...(leaf.view?.contentEl?.querySelectorAll("button") ?? [])].find((b) =>
          (b.textContent ?? "").includes("开始体检"),
        );
        if (btn) {
          btn.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
          await settle(1200);
        }
      }
      // 重复大纲：点一次「导出」，把"整库报告写库"这条写路径真跑一遍
      // （它是 host.showAllDuplicates —— 旧 main.ts 的实现，纯靠冒烟才验得到）
      if (id === "heading-dup-browser") {
        const createdBefore = createdFiles.length;
        const noticesBefore = notices.length;
        const btn = [...(leaf.view?.contentEl?.querySelectorAll("button, .clickable-icon") ?? [])].find((b) =>
          (b.textContent ?? "").includes("导出"),
        );
        if (btn) {
          btn.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
          // 「导出」本身只弹一个 Menu（Markdown / HTML 两条），替用户点第一条 = 导出 Markdown
          const menu = globalThis.__lastMenu;
          const first = menu?.items?.[0];
          if (first?._fn) first._fn();
          await settle(600);
          exportProbe = {
            clicked: true,
            created: createdFiles.length - createdBefore,
            notice: notices.slice(noticesBefore).map((n) => n.message).join(" | "),
          };
        } else {
          exportProbe = { clicked: false, created: 0, notice: "" };
        }
      }
      // M3-14：doc-dup 的「跨文档」页签是这一批**唯一**会真跑 `fragIndex`（FragmentIndexManager）的路径：
      // 建索引 → 逐篇 cachedRead → 切片 → 落盘 `.repo-dashboard/frag-index.json`。
      // 不点它，冒烟只能看到「本文档」那一屏，等于没验第二个管理器。
      if (id === "vault-changelog-doc-dup") {
        const clickByText = (txt) =>
          [...(leaf.view?.contentEl?.querySelectorAll("button") ?? [])].find((b) =>
            (b.textContent ?? "").trim().includes(txt),
          );
        const sc = clickByText("跨文档");
        sc?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        await settle(300);
        const auto = clickByText("自动扫描");
        auto?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        await settle(1500); // 建索引是异步逐批读盘：10 篇够跑完，给足落定时间
        docDupProbe = { scope: !!sc, auto: !!auto, text: (leaf.view?.contentEl?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 160) };
      }

      // 融合 4：书籍中心 —— 三个页签依次切一遍，确认内嵌旧视图真挂载、切走只摘不毁、切回能复原
      if (id === "workbench-outline-books-center") {
        const root = leaf.view?.contentEl;
        const clickTab = (txt) =>
          [...(root?.querySelectorAll(".wb-books-seg .hd-seg-btn") ?? [])].find((b) =>
            (b.textContent ?? "").includes(txt),
          );
        const panelText = () => (root?.querySelector(".wb-books-panel")?.textContent ?? "").replace(/\s+/g, " ").trim();
        const booksShown = panelText().length > 0;
        clickTab("作者汇总")?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        await settle(500);
        const authorsOk = panelText().length > 0 && panelText().includes("作者");
        clickTab("短书籍")?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        await settle(500);
        const shortOk = panelText().length > 0 && !panelText().includes("作者是怎么认出来的");
        clickTab("书籍大纲")?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        await settle(400);
        const backOk = panelText().includes("书籍总览");
        const panelCount = root?.querySelectorAll(".wb-books-panel > .workspace-leaf-content").length ?? 0;
        booksCenterProbe = { booksShown, authorsOk, shortOk, backOk, panelCount };
        if (!booksShown) errors.push("书籍中心首屏（书籍大纲）没有渲染出内容");
        if (!authorsOk) errors.push("书籍中心切到「作者汇总」页签后没有挂载出内容");
        if (!shortOk) errors.push("书籍中心切到「短书籍」页签后没有挂载出内容");
        if (!backOk) errors.push("书籍中心切回「书籍大纲」后没有恢复原页签内容");
        if (panelCount !== 1) errors.push(`书籍中心面板里应只挂一个内嵌视图，实际 ${panelCount} 个`);
      }

      // 融合 5：治理中心 —— 三档模式 + 子页签依次切换，确认 6 个内嵌视图都能挂载
      if (id === "workbench-outline-governance") {
        const root = leaf.view?.contentEl;
        const panelText = () => (root?.querySelector(".wg-panel")?.textContent ?? "").replace(/\s+/g, " ").trim();
        const clickBtn = (sel, txt) =>
          [...(root?.querySelectorAll(`${sel} .hd-seg-btn`) ?? [])].find((b) =>
            (b.textContent ?? "").includes(txt),
          );
        const initial = panelText().length > 0;
        clickBtn(".wg-sub-seg", "链接体检")?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        await settle(900);
        const linksText = panelText();
        const linksOk = linksText.length > 0 && (linksText.includes("链接") || linksText.includes("标题"));
        clickBtn(".wg-mode-seg", "重复治理")?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        await settle(800);
        const dupText = panelText();
        const dupOk = dupText.length > 0 && dupText.includes("重复");
        clickBtn(".wg-sub-seg", "重复片段")?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        await settle(1200);
        const fragText = panelText();
        const fragOk = fragText.length > 0 && (fragText.includes("重复") || fragText.includes("片段"));
        clickBtn(".wg-mode-seg", "回收站")?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        await settle(900);
        const binText = panelText();
        const binOk = binText.length > 0 && (binText.includes("回收") || binText.includes("删除"));
        const panelCount = root?.querySelectorAll(".wg-panel > .workspace-leaf-content").length ?? 0;
        governanceProbe = { initial, linksOk, dupOk, fragOk, binOk, panelCount };
        if (!initial) errors.push("治理中心首屏（体检总览）没有渲染出内容");
        if (!linksOk) errors.push(`治理中心「质量体检 › 链接体检」没有挂载出内容：${linksText.slice(0, 60)}`);
        if (!dupOk) errors.push(`治理中心「重复治理 › 重复大纲」没有挂载出内容：${dupText.slice(0, 60)}`);
        if (!fragOk) errors.push(`治理中心「重复治理 › 重复片段」没有挂载出内容：${fragText.slice(0, 60)}`);
        if (!binOk) errors.push(`治理中心「回收站」没有挂载出内容：${binText.slice(0, 60)}`);
        if (panelCount !== 1) errors.push(`治理中心面板里应只挂一个内嵌视图，实际 ${panelCount} 个`);
      }

      // P1-9（2026-12-22）：高级搜索中心信息架构重做 —— 全库搜索（整屏首页 + 壳内搜索）/ 灯塔聚焦
      if (id === "workbench-changelog-advanced-search") {
        const root = leaf.view?.contentEl;
        const panelText = () => (root?.querySelector(".was-panel")?.textContent ?? "").replace(/\s+/g, " ").trim();
        const clickTab = (txt) =>
          [...(root?.querySelectorAll(".was-seg .hd-seg-btn") ?? [])].find((b) =>
            (b.textContent ?? "").includes(txt),
          );
        const vaultHome = !!root?.querySelector(".was-home");
        const vaultEmbed0 = root?.querySelectorAll(".was-panel > .was-embed").length ?? -1;
        const vaultShown = vaultHome && panelText().length > 0 && vaultEmbed0 === 0;
        clickTab("灯塔")?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        await settle(900);
        const lightText = panelText();
        const lightEmbed = root?.querySelectorAll(".was-panel > .was-embed").length ?? 0;
        const lightOk = lightText.length > 0 && lightEmbed === 1;
        clickTab("全库搜索")?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        await settle(500);
        const backOk = !!root?.querySelector(".was-home");
        // 高级语法按需挂载旧 ai-search：展开 → 有内容；收起 → 回到首页且不留内嵌宿主
        const advBtn = root?.querySelector(".was-adv-toggle");
        advBtn?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        await settle(900);
        const advOk = panelText().length > 0 && (root?.querySelectorAll(".was-panel > .was-embed").length ?? 0) === 1;
        advBtn?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        await settle(300);
        const advBackOk = !!root?.querySelector(".was-home");
        const panelCount = root?.querySelectorAll(".was-panel > .was-embed").length ?? 0;
        advancedSearchProbe = { vaultShown, lightOk, backOk, panelCount, advOk, advBackOk };
        if (!vaultShown) errors.push(`高级搜索中心首屏（全库搜索）没有渲染出整屏首页：home=${vaultHome} embed=${vaultEmbed0}`);
        if (!lightOk) errors.push(`高级搜索中心「灯塔聚焦」模式没有挂载出内容：embed=${lightEmbed} text=${lightText.slice(0, 60)}`);
        if (!backOk) errors.push("高级搜索中心切回「全库搜索」后没有回到整屏首页");
        if (!advOk) errors.push("高级搜索中心点「高级语法」后没有挂载出条件构建器");
        if (!advBackOk) errors.push("高级搜索中心收起「高级语法」后没有回到整屏首页");
        if (panelCount !== 0) errors.push(`高级搜索中心回到全库搜索首页后不应保留内嵌视图，实际 ${panelCount} 个`);
      }

      // P9-3：反向创作中心 —— 收纳一条素材 → 素材库出现条目 → 点复制复用次数累计
      if (id === "workbench-knowledge-reverse-creation") {
        const root = leaf.view?.contentEl;
        const clickTab = (txt) =>
          [...(root?.querySelectorAll(".rc-mode-seg .hd-seg-btn") ?? [])].find((b) =>
            (b.textContent ?? "").includes(txt),
          );
        const textarea = root?.querySelector("textarea.rc-textarea");
        if (textarea) {
          textarea.value = "反向创作验收文本：用于验证收纳、列表与复用计数。第二句用于近似判断。";
          textarea.dispatchEvent(new window.Event("input", { bubbles: true }));
        }
        const save = [...(root?.querySelectorAll(".rc-form-actions button") ?? [])].find((b) =>
          (b.textContent ?? "").includes("保存为作品"),
        );
        save?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        await settle(300);
        const notice = (root?.querySelector(".rc-notice")?.textContent ?? "").trim();
        clickTab("素材库")?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        await settle(250);
        const blockCount = root?.querySelectorAll(".rc-item").length ?? 0;
        const copyBtn = [...(root?.querySelectorAll(".rc-item .rc-btn") ?? [])].find((b) =>
          (b.textContent ?? "").includes("复制"),
        );
        copyBtn?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        await settle(250);
        const metaAfter = (root?.querySelector(".rc-meta-text")?.textContent ?? "").trim();
        const emptyOk = blockCount === 0 ? false : true;
        reverseProbe = { notice, blockCount, metaAfter };
        if (!notice.includes("已保存为")) errors.push("反向创作保存素材后没有出现成功提示");
        if (!emptyOk) errors.push("反向创作收纳后素材库没有出现条目");
        if (!metaAfter.includes("复用 1")) errors.push(`反向创作复制后复用次数没累计：${metaAfter}`);
        // v1.1：删除后可从提示条撤销，块数 1 → 0 → 1
        const delBtn = [...(root?.querySelectorAll(".rc-item .rc-btn-danger") ?? [])][0];
        delBtn?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        await settle(250);
        const afterDel = root?.querySelectorAll(".rc-item").length ?? -1;
        const undoBtn = [...(root?.querySelectorAll(".rc-notice .rc-btn") ?? [])].find((b) =>
          (b.textContent ?? "").includes("撤销"),
        );
        undoBtn?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        await settle(250);
        const afterUndo = root?.querySelectorAll(".rc-item").length ?? -1;
        reverseProbe.delUndo = `${afterDel}→${afterUndo}`;
        if (!(afterDel === 0 && afterUndo === 1)) errors.push(`反向创作删除/撤销异常：${afterDel}→${afterUndo}`);
      }

      // M3-15：高级搜索的「输词 → 出结果」链路。M3-13 只验到面板骨架与空态，
      // 那一屏"没有结果"和"搜索链路断了"长得一样。这里替他用户输一个合成库里真有的词
      // （"台地"，出现在卷一/卷二正文里），再等防抖 + 扫描跑完，看 resultsEl 里是否真出命中卡。
      if (id === "vault-changelog-ai-search") {
        const box = leaf.view?.contentEl?.querySelector(".vc-search-input");
        if (box) {
          box.value = "台地";
          box.dispatchEvent(new window.Event("input", { bubbles: true }));
          await settle(1200); // 防抖 + 全库扫描（10 篇）
          const res = leaf.view.contentEl.querySelector(".vc-search-results");
          const cards = res?.querySelectorAll(".vc-search-hit-card")?.length ?? 0;
          searchProbe = {
            typed: true,
            cards,
            text: (res?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 160),
          };
        } else {
          searchProbe = { typed: false, cards: 0, text: "没找到 .vc-search-input" };
        }
      }

      // 检索台：输词 → 命中卡 + 保存检索式配方，验证统一检索与配方持久化链路真跑通。
      if (id === "workbench-changelog-search-console") {
        const root = leaf.view?.contentEl;
        const box = root?.querySelector(".wb-sc__input");
        if (box) {
          box.value = "台地";
          box.dispatchEvent(new window.Event("input", { bubbles: true }));
          box.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
          await settle(900);
          const cards = root.querySelectorAll(".wb-sc__hit").length;
          const summary = (root.querySelector(".wb-sc__summary")?.textContent ?? "").replace(/\s+/g, " ").trim();
          const saveBtn = root.querySelector(".wb-sc__save-btn");
          saveBtn?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
          await settle(50);
          const saveInput = root.querySelector(".wb-sc__save-input");
          if (saveInput) {
            saveInput.value = "台地测试";
            saveInput.dispatchEvent(new window.Event("input", { bubbles: true }));
            root.querySelector(".wb-sc__save-confirm")?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
            await settle(80);
          }
          const recipeRows = root.querySelectorAll(".wb-sc__recipe").length;
          const historyRows = root.querySelectorAll(".wb-sc__history-row").length;
          const historySaveBtn = root.querySelector(".wb-sc__history-save");
          const clearBtn = root.querySelector(".wb-sc__clear");
          const clearVisible = !!clearBtn && !clearBtn.hidden;
          clearBtn?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
          await settle(80);
          const cleared = root.querySelectorAll(".wb-sc__hit").length === 0 && !!root.querySelector(".wb-sc__intro");
          const hint = [...root.querySelectorAll(".wb-sc__hint")].find((b) =>
            (b.textContent ?? "").includes("tag:项目"),
          );
          hint?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
          await settle(80);
          const incompleteTitle = (root.querySelector(".wb-sc__empty-title")?.textContent ?? "").trim();
          const incompleteOk = incompleteTitle.includes("继续输入字段值");
          searchConsoleProbe = {
            typed: true,
            cards,
            saved: recipeRows > 0,
            history: historyRows > 0 && !!historySaveBtn,
            clearVisible,
            cleared,
            incompleteOk,
            text: `${summary} ｜ 配方 ${recipeRows} 条 ｜ 历史 ${historyRows} 条 ｜ 清空 ${cleared ? "✅" : "❌"} ｜ 字段前缀提示 ${incompleteOk ? "✅" : "❌"}`.slice(0, 240),
          };
        } else {
          searchConsoleProbe = { typed: false, cards: 0, saved: false, text: "没找到 .wb-sc__input" };
        }
      }

      // M3-24：灯塔检索的 blocks 加载链。seed 里放了 2 个高亮块，缓存空 → 全量扫描应扫出 2 块；
      // 从视图的 plugin（= host）直接读 blocks.length，验证 onload 的 loadBlocks 真把数据填进宿主。
      // 只读 host.blocks 就够：能扫出 2 块 = scanFileForBlocks 的 callout 收集 / 锚点前瞻 /
      // parseCalloutToBlock 三段都真跑通了，空库扫 0 块和"链路断了"长得一样。
      if (id === "lighthouse-sidebar-view") {
        const blocks = leaf.view?.plugin?.blocks ?? [];
        knowledgeProbe = { blocks: blocks.length, first: (blocks[0]?.content ?? "").replace(/\s+/g, " ").slice(0, 40) };
        if (blocks.length < 2) failedKnowledge = true;

        // M3-61：01 判断"高亮块插件装没装"点查旧插件 id。别名必须指向 02 的真实运行期面，
        // 且 blocks 与宿主同一份 —— 否则首页会显示"已安装但 0 块"，比未安装更误导。
        const alias = app.plugins?.plugins?.["obsidian-highlight-blocks"];
        if (!alias) {
          errors.push("旧插件安装态别名没装上（01 首页会把已安装显示成未安装、卡片全走「去安装」）");
        } else if (!Array.isArray(alias.blocks)) {
          errors.push("别名 facade 的 blocks 不是数组（01 的块统计会全 0）");
        } else if (alias.blocks.length !== blocks.length) {
          errors.push(`别名 blocks 数与宿主不一致：别名 ${alias.blocks.length} / 宿主 ${blocks.length}`);
        }
        if (app.plugins?.manifests?.["obsidian-highlight-blocks"]?.id !== "obsidian-workbench") {
          errors.push("别名 manifests 没指向本插件（01 的 pluginDir 会算到不存在的旧目录）");
        }
      }

      // 量"这个视图到底画出来没有"。
      // 只看 contentEl 会误判：01 的搬迁件里有一部分把内容挂在 `containerEl`（Obsidian 里 containerEl 是
      // leaf 的内容容器、contentEl 是它里面的一个 div），挂在 containerEl 的视图在 contentEl 上量出来是 0，
      // 冒烟却照样算通过 —— 2026-12-12 阅读画像就是这样"通过但 0 节点"。
      // 所以量 containerEl（它包含 contentEl），并且数**后代元素**数而不是直接子节点数
      // （直接子节点恒为 1，就是那个 contentEl，等于没量）；一个都没画就判失败。
      const contentEl = leaf.view?.contentEl;
      const hostEl = leaf.view?.containerEl;
      const el = hostEl ?? contentEl;
      const html = el?.innerHTML ?? "";
      const nodes = el?.querySelectorAll?.("*")?.length ?? 0;
      const ok = errors.length === before;
      const rendered = nodes > 0;
      const text = (el?.textContent ?? "").replace(/\s+/g, " ").trim();
      // 对账：这个视图的类向桥要的成员，桥里有几个
      const cls = leaf.view?.constructor?.name ?? "";
      const needs = BRIDGE_NEEDS.get(cls) ?? new Map();
      const bridgeObj = leaf.view?.plugin ?? {};
      const hardMissing = [];
      const softMissing = [];
      for (const [member, hard] of needs) {
        if (member in bridgeObj) continue;
        if (hard) hardMissing.push(member);
        else softMissing.push(member);
      }
      if (softMissing.length) softGaps.push(`${id}: ${softMissing.join("/")}`);
      const bridgeOk = hardMissing.length === 0;
      // M3-16：吞掉的错误日志直接算失败。成因：搬迁件大量用
      //   `try { … } catch (e) { logError(…) }` 包住整屏渲染，而 logError 只进 ErrorLogManager
      //   的环形缓冲（不落 console），冒烟看不见 —— "整屏空白"和"画好了"在冒烟里长得一模一样。
      //   card-workspace 第一跑就是这样：3 节点 / 0.1KB 却"通过"，真因是门面缺
      //   `metadataCache.resolvedLinks`，`Object.keys(undefined)` 被 catch 吞了。
      //   ErrorLogManager 会把条数同步到 `window.__vcErrorLogCount`，用差值判。
      const logCount = () => globalThis.window?.__vcErrorLogCount ?? 0;
      const logGrew = logCount() - logBefore;
      results.push({
        id,
        ok: ok && bridgeOk && rendered && logGrew === 0,
        nodes,
        htmlKB: +(html.length / 1024).toFixed(1),
        text,
        bridgeBad: hardMissing.join("/"),
        soft: softMissing.join("/"),
        note: [
          ok ? "" : errors.slice(before).join(" ‖ "),
          bridgeOk ? "" : `桥缺 ${hardMissing.join("/")}`,
          rendered ? "" : `开了视图但一个节点都没画（contentEl ${contentNodes} / containerEl ${hostNodes}）`,
          logGrew > 0 ? `吞掉了 ${logGrew} 条错误日志` : "",
        ].filter(Boolean).join(" ‖ "),
      });
    } catch (e) {
      noteError(id, e);
      results.push({ id, ok: false, nodes: 0, htmlKB: 0, note: String(e && e.message ? e.message : e) });
    }
  }

  // ── 用户报障探针（2026-12-15）：更多菜单 / 功能菜单「点了没反应、模态打不开」──
  // 与命令面板同源执行这些入口，断言模态真挂出来（modal-container 入 DOM）且开合无错。
  // 覆盖用户报障：笔记重构选择模态打不开、添加标签/属性失效、新建编号笔记/编号文件夹是否正常。
  const probeModal = async (label, id) => {
    const before = errors.length;
    const noticesBefore = notices.length;
    const beforeN = window.document.body.querySelectorAll(".modal-container").length;
    const ran = app.commands.executeCommandById(`obsidian-workbench:${id}`);
    await settle(250); // onOpen 可能 async（大纲选择面板要 mount），给足落定时间
    const afterN = window.document.body.querySelectorAll(".modal-container").length;
    const opened = afterN > beforeN;
    // P2-1/P2-2：开出的模态必须带统一语言标记与 dialog 语义
    const modalNode = opened ? window.document.body.querySelector(".wb-modal") : null;
    const langOk = !!modalNode && modalNode.getAttribute("role") === "dialog" && modalNode.getAttribute("aria-modal") === "true";
    const clean = errors.length === before;
    const said = notices.slice(noticesBefore).map((n) => n.message).join("；");
    const status = ran && opened && clean && langOk ? "✅ 已开出" : !ran ? "❌ 命令未执行" : !opened ? `❌ 命令跑了但模态没开${said ? `（提示：${said}）` : ""}` : !langOk ? "❌ 未挂 wb-modal/dialog 语义" : "❌ 开模态抛异常";
    modalProbe.push(`${label}：${status}`);
    if (!(ran && opened && clean && langOk)) failedModal = true;
    // 收掉本次开出的模态，别污染后面的探针
    window.document.body.querySelectorAll(".modal-container").forEach((el) => el.remove());
  };
  await probeModal("批量属性/标签（当前笔记）", "bulk-props-current-file");
  await probeModal("批量属性/标签（当前文件夹）", "bulk-props-current-folder");
  await probeModal("笔记重构 · 按当前位置（选择模态）", "split-merge-note");
  await probeModal("笔记重构 · 大纲选择", "refactor-outline-view");
  await probeModal("新建编号笔记（编号模态）", "new-numbered-note-here");
  await probeModal("新建编号文件夹（编号模态）", "new-numbered-folder-here");
}

main()
  .catch((e) => { noteError("onload", e); })
  // async：M3-74 起 finally 里要真跑一次 onunload（卸载收尾探针），未来还有别的收尾也要 await
  .finally(async () => {
    if (switcherBars < 20) errors.push(`切换条只挂出 ${switcherBars} 条（01/03 的视图都该挂）`);
    const failed = results.filter((r) => !r.ok);
    console.log(`\n[smoke] 编辑器装配：扩展 ${plugin._editorExtensions?.length ?? 0} 组 · 建议 ${plugin._editorSuggests?.length ?? 0} 个 · 状态栏 ${plugin._statusBarItems?.length ?? 0} 个 · 命令 ${plugin._commands?.length ?? 0} 条 · 后处理器 ${plugin._postProcessors?.length ?? 0} 个`);
    console.log(`[smoke] 视图切换条：${switcherBars} 条`);
    console.log(`[smoke] 模态探针：${failedModal ? "❌" : "✅"} ${modalProbe.join(" / ")}`);
    if (failedModal) errors.push("模态探针有失败项（见「[smoke] 模态探针」行）");
    console.log(`\n[smoke] 视图 ${results.length} 个 · 通过 ${results.length - failed.length} · 失败 ${failed.length}`);
    for (const r of results) {
      console.log(`${r.ok ? "  ok  " : "  FAIL"} ${r.id.padEnd(30)} 子节点 ${String(r.nodes).padStart(3)} · DOM ${String(r.htmlKB).padStart(4)}KB ${r.note ? "｜" + r.note : ""}`);
      if (r.text) console.log(`         文字：${r.text.slice(0, 110)}`);
      if (r.soft) console.log(`         软缺（可选，不算失败）：${r.soft}`);
    }
    if (!results.length) {
      console.log("[smoke] 一个视图都没创建：看上面的 onload 错误");
    }
    if (process.env.SMOKE_TRACE) {
      console.log(`[smoke] getFileCache 调用 ${trace.cacheCalls} 次 · 命中文件 ${trace.cachePaths.size} 个 · getActiveFile ${trace.activeCalls} 次（最后 ${trace.lastActive || "-"}）`);
    }
    try {
      fs.mkdirSync(path.join(process.cwd(), "reports"), { recursive: true });
      fs.writeFileSync(path.join(process.cwd(), "reports", "view-timings.json"), JSON.stringify(viewTimings, null, 2));
    } catch { /* 性能辅助输出失败不影响围栏 */ }
    if (process.env.SMOKE_TRACE) {
      for (const t of viewTimings) console.log(`[view-timing] ${t.id}\t${t.openMs}ms\t${t.nodes}节点`);
    }
    if (searchProbe) {
      console.log(
        `[smoke] 高级搜索：${searchProbe.typed ? "已输「台地」" : "没找到输入框"} · 命中卡 ${searchProbe.cards} 张 · 文字：${searchProbe.text}`,
      );
    }
    if (searchConsoleProbe) {
      console.log(
        `[smoke] 检索台：${searchConsoleProbe.typed ? "已输「台地」" : "没找到输入框"} · 命中卡 ${searchConsoleProbe.cards} 张 · 保存配方 ${searchConsoleProbe.saved ? "✅" : "❌"} · 文字：${searchConsoleProbe.text}`,
      );
      if (searchConsoleProbe.typed && searchConsoleProbe.cards === 0) {
        errors.push("检索台输入「台地」后没有命中卡");
      }
      if (searchConsoleProbe.typed && !searchConsoleProbe.saved) {
        errors.push("检索台保存检索式后没有出现配方行");
      }
      if (searchConsoleProbe.typed && !searchConsoleProbe.history) {
        errors.push("检索台检索后没有出现最近检索历史或保存按钮");
      }
      if (searchConsoleProbe.typed && !searchConsoleProbe.clearVisible) {
        errors.push("检索台输入关键词后没有出现清空按钮");
      }
      if (searchConsoleProbe.typed && !searchConsoleProbe.cleared) {
        errors.push("检索台点清空按钮后没有回到引导空态");
      }
      if (searchConsoleProbe.typed && !searchConsoleProbe.incompleteOk) {
        errors.push("检索台点语法速查插入 tag: 后没有显示“继续输入字段值”提示");
      }
    }
    if (docDupProbe) {
      console.log(
        `[smoke] doc-dup 跨文档：${docDupProbe.scope ? "已切范围" : "没找到「跨文档」"} · ${docDupProbe.auto ? "已点自动扫描" : "没找到「自动扫描」"} · 文字：${docDupProbe.text}`,
      );
    }
    if (reverseProbe) {
      console.log(
        `[smoke] 反向创作：收纳 ${reverseProbe.notice || "（无提示）"} · 素材库 ${reverseProbe.blockCount} 条 · ${reverseProbe.metaAfter}${reverseProbe.delUndo ? ` · 删除/撤销 ${reverseProbe.delUndo}` : ""}`,
      );
    }
    if (advancedSearchProbe) {
      console.log(
        `[smoke] 高级搜索中心：全库搜索首页 ${advancedSearchProbe.vaultShown ? "✅" : "❌"} · 灯塔聚焦 ${advancedSearchProbe.lightOk ? "✅" : "❌"} · 切回 ${advancedSearchProbe.backOk ? "✅" : "❌"} · 高级语法 ${advancedSearchProbe.advOk ? "✅" : "❌"}/${advancedSearchProbe.advBackOk ? "✅" : "❌"} · 残留内嵌 ${advancedSearchProbe.panelCount}`,
      );
    }
    if (governanceProbe) {
      console.log(
        `[smoke] 治理中心：体检总览 ${governanceProbe.initial ? "✅" : "❌"} · 链接体检 ${governanceProbe.linksOk ? "✅" : "❌"} · 重复大纲 ${governanceProbe.dupOk ? "✅" : "❌"} · 重复片段 ${governanceProbe.fragOk ? "✅" : "❌"} · 回收站 ${governanceProbe.binOk ? "✅" : "❌"} · 面板实例 ${governanceProbe.panelCount}`,
      );
    }
    if (booksCenterProbe) {
      console.log(
        `[smoke] 书籍中心：首屏 ${booksCenterProbe.booksShown ? "✅" : "❌"} · 作者汇总 ${booksCenterProbe.authorsOk ? "✅" : "❌"} · 短书籍 ${booksCenterProbe.shortOk ? "✅" : "❌"} · 切回 ${booksCenterProbe.backOk ? "✅" : "❌"} · 面板实例 ${booksCenterProbe.panelCount}`,
      );
    }
    if (knowledgeProbe) {
      console.log(
        `[smoke] 02 blocks 加载链：扫出 ${knowledgeProbe.blocks} 块 · 首块：${knowledgeProbe.first}`,
      );
    }
    console.log(`[smoke] 02 导出面板：#hb-export-modal-container ${exportModalProbe ? "已挂出" : "没挂出"}`);
    if (formatAuditProbe) console.log(`[smoke] 02 格式体检：${formatAuditProbe}`);
    if (diagnosticProbe) console.log(`[smoke] 02 诊断弹窗：${diagnosticProbe}`);
    if (selfCheckProbe) console.log(`[smoke] 02 全面自检：${selfCheckProbe}`);
    if (markStartProbe) console.log(`[smoke] 02 多段选择：${markStartProbe}`);
  if (frontlineProbe) console.log(`[smoke] 02 今日战线：${frontlineProbe}`);
  if (topographyProbe) console.log(`[smoke] 02 用户画像：${topographyProbe}`);
  if (inboxProbe) console.log(`[smoke] 02 收件箱：${inboxProbe}`);
  if (streamStrataProbe) console.log(`[smoke] 02 溪流与地层：${streamStrataProbe}`);
  if (viewSwitcherProbe) console.log(`[smoke] 02 主视图切换：${viewSwitcherProbe}`);
  if (dataMaintenanceProbe) console.log(`[smoke] 02 数据维护面板：${dataMaintenanceProbe}`);
  if (tagManagementProbe) console.log(`[smoke] 02 标签治理面板：${tagManagementProbe}`);
  if (usageLogProbe) console.log(`[smoke] 02 使用频次：${usageLogProbe}`);
  if (posDiagProbe) console.log(`[smoke] 02 定位诊断统计：${posDiagProbe}`);
    // 2026-12-19 回归守卫：Flomo 时间筛选不得把图标名当文本渲染；首页筛选要有属性条件与全屏态；大纲收集要有文档选择条与窄屏滚动修复
    try {
      const flomoSrc = fs.readFileSync(path.join(ROOT, "src/modules/knowledge/ports/02/views/FlomoView/FlomoView.tsx"), "utf8");
      if (!/UiIcon name=\{btn\.icon\}/.test(flomoSrc) || />\s*\{btn\.icon\}\s*</.test(flomoSrc)) errors.push("Flomo 时间筛选把图标名当文本渲染（应走 UiIcon）");
      if (!/hb-flomo-filter-btn/.test(flomoSrc)) errors.push("Flomo 时间筛选缺少分组按钮样式类");
      const homeSrc = fs.readFileSync(path.join(ROOT, "src/modules/changelog/ports/01/views/home/home-view.ts"), "utf8");
      if (!/vc-home-filterbar/.test(homeSrc) || !/is-filter-full/.test(homeSrc)) errors.push("首页筛选缺属性条件或全屏态");
      if (!/vc-home-lanechips/.test(homeSrc)) errors.push("首页今日处理台缺全局数字条");
      const ocSrc = fs.readFileSync(path.join(ROOT, "src/modules/knowledge/ports/02/components/writing-desk/outline-collect/OutlineCollectWorkbench.tsx"), "utf8");
      if (!/wb-wd-oc-docbar/.test(ocSrc) || !/followActive/.test(ocSrc)) errors.push("大纲收集缺当前文档选择条或跟随逻辑");
      const wdCss = fs.readFileSync(path.join(ROOT, "src/modules/knowledge/ports/02/WritingDeskShell.css"), "utf8");
      if (/\.wb-wd-oc\[data-layout="narrow"\]\s+\.wb-wd-oc\s*\{/.test(wdCss)) errors.push("大纲收集窄屏自滚动选择器写错（子代自选，会裁底）");
      const lmSrc = fs.readFileSync(path.join(ROOT, "src/modules/knowledge/ports/02/components/writing-desk/longform/LongformMode.tsx"), "utf8");
      if (!/SettingPanel/.test(lmSrc) || !/saveSetting/.test(lmSrc)) errors.push("写作台缺核心设定侧栏（SettingPanel / saveSetting）");
      if (!/renderKindPicker/.test(lmSrc)) errors.push("写作台新建作品缺创作/综述骨架选择");
      if (!/\.wb-wd-lf-setting\s*\{/.test(wdCss) || !/\.wb-wd-lf-setting-view\s*\{/.test(wdCss)) errors.push("写作台核心设定缺样式（.wb-wd-lf-setting）");
    } catch (e) {
      errors.push("2026-12-19 回归守卫读取源码失败：" + String(e?.message || e));
    }
    // M3-74 卸载收尾探针：禁用 / 热重载时必须能完整收尾。
    // 真调 onunload —— 02 原仓的教训正是「cacheManager.shutdown 一抛错，后面样式摘除、监听摘除
    // 全被整段跳过，热重载后旧实例残留」。只断言"方法存在"等于没验，所以这一步真跑并数残留节点。
    let unloadProbe = "未跑";
    const gateNodeIds = [
      "hb-callout-theme-style",
      "highlight-blocks-card-layout",
      "highlight-blocks-card-skins",
    ];
    const nodesBefore = gateNodeIds.filter((id) => document.getElementById(id));
    try {
      await plugin.onunload?.();
      const left = nodesBefore.filter((id) => document.getElementById(id));
      unloadProbe =
        `onunload ok · 收尾前注入节点 ${nodesBefore.length} 个 → 残留 ${left.length} 个` +
        (left.length ? `（${left.join(", ")}）` : "");
      if (left.length) errors.push(`卸载后仍有注入节点未摘：${left.join(", ")}`);
    } catch (e) {
      unloadProbe = `onunload 抛错：${e?.message || String(e)}`;
      errors.push(`卸载收尾抛错（禁用后清理会整段跳过）：${e?.message || String(e)}`);
    }
    console.log(`[smoke] 卸载收尾：${unloadProbe}`);
    console.log(`[smoke] Notice ${notices.length} 条${notices.length ? "：" + notices.slice(0, 3).map((n) => n.message.slice(0, 40)).join(" / ") : ""}`);
    if (exportProbe) {
      console.log(
        `[smoke] 重复大纲导出：${exportProbe.clicked ? "已点" : "没找到按钮"} · 新文件 ${exportProbe.created} 个${exportProbe.notice ? " · 提示：" + exportProbe.notice.slice(0, 60) : ""}`,
      );
      // 导出是"写库"路径：点了没产物 = 写能力没接上，算失败
      if (exportProbe.clicked && exportProbe.created < 1) failedExport = true;
    }
    if (cssWarns.length) {
      console.log(`[smoke] CSS 解析提示 ${cssWarns.length} 条（软提示，真机 Chromium 宽容）：${[...new Set(cssWarns)].join(" / ")}`);
    }
    if (errors.length) {
      console.log(`[smoke] 过程错误 ${errors.length} 条：`);
      for (const e of errors.slice(0, 8)) console.log("   - " + e);
    }
    // errors 是"契约类"失败（命令没注册、样式选择器缺席、桥没装上…）：以前只打印不改退出码，
    // 一键围栏会把红看成绿。M3-60 起一律算失败。
    process.exit(
      failed.length || !results.length || failedExport || failedKnowledge || errors.length ? 1 : 0,
    );
  });
