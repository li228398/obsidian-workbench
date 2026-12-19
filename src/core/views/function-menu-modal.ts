// 功能菜单 · 导航页（2026-12-14 批一反馈二 / 批一反馈四双栏重造）
// 「功能菜单（全部视图与模态入口）」命令的真实落点：视图（主）+ 功能（次）两段目录。
// 批一反馈四：胶囊页签废止，改双栏 IA——左分类栏（视图/功能两节 + 皮肤切换）+ 右列表；
// 功能行用紧凑档（data-wb-kind="command"）与视图行拉开主次；壳子仍走 wb-nav__* 模态页模板。
// 不做假入口：命令未注册的条目标「待接入」并禁用；模块关闭的视图标「模块已关闭」。

import { MarkdownView, Modal, Notice, setIcon } from "obsidian";
import type { App } from "obsidian";
import { NAV } from "./nav.ts";
import { applyModalLanguage } from "../ui/modal-language.ts";

// 底部 kbd 提示：只列 scope.register 真实注册的键（↑↓/Enter/Ctrl+K）；Esc 为 Modal 内建。
const MENU_FOOTER_HINTS: ReadonlyArray<readonly [string, string]> = [
  ["↑↓", "选择"],
  ["Enter", "打开"],
  ["Ctrl+K", "搜索"],
  ["Esc", "关闭"],
];
import { FUNCTION_CATALOG, FUNCTION_GROUPS, type FunctionEntry, type FunctionGroup } from "./function-menu-catalog.ts";
import { datelineText } from "./nav-state.ts";

export interface FunctionMenuDeps {
  readonly isViewRegistered: (id: string) => boolean;
  readonly openView: (id: string) => void;
  readonly isViewOpen: (id: string) => boolean;
  readonly isModuleEnabled: (moduleId: string) => boolean;
  /** 插件内命令（不带前缀）是否已注册。 */
  readonly isCommandRegistered: (commandId: string) => boolean;
  /** 以命令面板同款方式执行（内部拼 manifest.id 前缀）；返回 false 表示没执行成（原因已 Notice）。 */
  readonly runCommand: (commandId: string) => boolean;
}

interface MenuRow {
  readonly key: string;
  readonly el: HTMLElement;
  readonly run: () => void;
}

const SIDE_LABEL: Record<string, string> = { main: "主", left: "左", right: "右" };

export class FunctionMenuModal extends Modal {
  private readonly deps: FunctionMenuDeps;
  private query = "";
  /** 分类栏选中项：views / views:<模块> / funcs / g:<功能组>。 */
  private sel = "views";
  private rows: MenuRow[] = [];
  private cursor = -1;
  private searchEl: HTMLInputElement | null = null;
  /** 右列表区容器（render() 建壳一次，renderBody 只重画这里——整页重建会让光标跳到输入框末尾）。 */
  private bodyEl: HTMLElement | null = null;

  constructor(app: App, deps: FunctionMenuDeps) {
    super(app);
    this.deps = deps;
  }

  onOpen(): void {
    applyModalLanguage(this);
    this.modalEl.addClass("wb-nav-modal");
    this.titleEl.setText("工作台 · 功能菜单");
    this.render();
    this.scope.register([], "ArrowDown", (evt) => this.move(1, evt));
    this.scope.register([], "ArrowUp", (evt) => this.move(-1, evt));
    this.scope.register([], "Enter", (evt) => this.enter(evt));
    this.scope.register(["Ctrl"], "k", (evt) => {
      evt.preventDefault();
      this.searchEl?.focus();
      return false;
    });
  }

  onClose(): void {
    this.contentEl.empty();
    this.rows = [];
  }

  private move(delta: number, evt: KeyboardEvent): false {
    if (!this.rows.length) return false;
    evt.preventDefault();
    this.cursor = Math.max(0, Math.min(this.rows.length - 1, this.cursor + delta));
    this.markCursor();
    return false;
  }

  private enter(evt: KeyboardEvent): false {
    // 中文输入法组字中按 Enter 是「上屏候选词」，不是提交（R2 IL-07：与输入框 isComposing 同口径）
    if (evt.isComposing || evt.keyCode === 229) return false;
    // 快速切换器惯例：没按过 ↓ 时 Enter 直接开第一条（与视图导航同口径）
    const row = this.rows[this.cursor] ?? this.rows[0];
    if (!row) return false;
    evt.preventDefault();
    row.run();
    return false;
  }

  private markCursor(): void {
    for (let i = 0; i < this.rows.length; i += 1) {
      this.rows[i]!.el.toggleClass("is-cursor", i === this.cursor);
    }
    this.rows[this.cursor]?.el?.scrollIntoView?.({ block: "nearest" });
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    // 日期栏：真实系统日期 + 总条目数（视图 + 功能，与左侧分类栏计数同源）
    const totalViews = NAV.reduce((n, m) => n + m.groups.reduce((g, gr) => g + gr.views.length, 0), 0);
    contentEl.createDiv({
      cls: "wb-nav__dateline",
      text: datelineText(totalViews + FUNCTION_CATALOG.length),
    });
    this.rows = [];
    this.cursor = -1;

    const search = contentEl.createDiv({ cls: "wb-nav__search" });
    const iconEl = search.createSpan({ cls: "wb-nav__search-icon" });
    setIcon(iconEl, "search");
    this.searchEl = search.createEl("input", {
      cls: "wb-nav__search-input",
      attr: { type: "text", placeholder: "搜索功能 / 视图名（Ctrl+K）", value: this.query },
    });
    this.searchEl.value = this.query;
    this.searchEl.addEventListener("input", () => {
      this.query = this.searchEl?.value ?? "";
      // 只重画列表区：整页重建会把输入光标顶到末尾（模拟用户实测抓到），与视图导航同口径
      this.renderBody();
    });

    // 双栏：左分类栏 + 右列表（批一反馈四）。胶囊页签废止。
    const layout = contentEl.createDiv({ cls: "wb-nav__layout" });
    this.renderRail(layout.createDiv({ cls: "wb-nav__rail" }));
    const body = layout.createDiv({ cls: "wb-nav__pane wb-nav__body" });
    this.bodyEl = body;

    // 底部 kbd 提示（批一打磨骨架口径）：只列 scope.register 真实注册的键；
    // kbd + 说明包成一组（组内 8px），组间 16px
    const footer = contentEl.createDiv({ cls: "wb-nav__footer" });
    for (const [key, label] of MENU_FOOTER_HINTS) {
      const hint = footer.createDiv({ cls: "wb-nav__hint" });
      hint.createEl("kbd", { text: key });
      hint.createSpan({ text: label });
    }
    this.renderBody();
  }

  /** 只重画右列表区（搜索输入 / 分类切换共用），壳子（报头/搜索/分类栏/kbd）不动。 */
  private renderBody(): void {
    const body = this.bodyEl;
    if (!body) return;
    body.empty();
    // body 跨渲染复用：上次「模块视图」档留下的 data-wb-module 会把模块色带进搜索结果，先清
    body.removeAttribute("data-wb-module");
    this.rows = [];
    this.cursor = -1;

    const q = this.query.trim();
    if (q) {
      this.renderSearchResults(body, q);
    } else {
      this.renderSelection(body);
    }
    this.markCursor();
  }

  /** 左分类栏：视图为主、功能为次，计数右对齐等宽；底部皮肤切换。 */
  private renderRail(rail: HTMLElement): void {
    const viewCount = NAV.reduce((n, m) => n + m.groups.reduce((g, gr) => g + gr.views.length, 0), 0);
    rail.createDiv({ cls: "wb-nav__rail-title", text: "视图" });
    this.railItem(rail, {
      key: "views",
      label: "全部视图",
      count: viewCount,
      active: this.sel === "views",
    });
    for (const m of NAV) {
      const on = this.deps.isModuleEnabled(m.id);
      this.railItem(rail, {
        key: `views:${m.id}`,
        label: m.label,
        count: m.groups.reduce((g, gr) => g + gr.views.length, 0),
        active: this.sel === `views:${m.id}`,
        moduleId: m.id,
        off: !on,
      });
    }

    rail.createDiv({ cls: "wb-nav__rail-title", text: "功能" });
    this.railItem(rail, {
      key: "funcs",
      label: "全部功能",
      count: FUNCTION_CATALOG.length,
      active: this.sel === "funcs",
    });
    for (const g of FUNCTION_GROUPS) {
      this.railItem(rail, {
        key: `g:${g}`,
        label: g,
        count: FUNCTION_CATALOG.filter((e) => e.group === g).length,
        active: this.sel === `g:${g}`,
      });
    }

    // 皮肤固定为日报风（CSS 层定死），左栏不再放切换入口。
  }

  private railItem(
    rail: HTMLElement,
    o: { key: string; label: string; count: number; active: boolean; moduleId?: string; off?: boolean },
  ): void {
    const attr: Record<string, string> = {
      type: "button",
      "data-wb-active": String(o.active),
      "data-wb-plain": o.moduleId ? "false" : "true",
    };
    if (o.moduleId) attr["data-wb-module"] = o.moduleId;
    if (o.off) attr["data-wb-off"] = "true";
    const item = rail.createEl("button", { cls: "wb-nav__rail-item", attr });
    item.createSpan({ cls: "wb-nav__rail-label", text: o.label });
    item.createSpan({ cls: "wb-nav__rail-count", text: `${o.count}` });
    item.addEventListener("click", () => {
      this.sel = o.key;
      this.query = "";
      this.render();
    });
  }

  /** 右列表：按分类栏选中项渲染。 */
  private renderSelection(body: HTMLElement): void {
    if (this.sel === "views") {
      const hits = this.collectViewHits();
      body.createDiv({ cls: "wb-nav__section-label", text: `视图 · ${hits.length}` });
      for (const hit of hits) {
        this.renderViewRow(body, hit.moduleId, hit.moduleLabel, hit.groupLabel, hit.view);
      }
      return;
    }
    if (this.sel.startsWith("views:")) {
      const mid = this.sel.slice("views:".length);
      const module = NAV.find((m) => m.id === mid) ?? NAV[0]!;
      const moduleOn = this.deps.isModuleEnabled(module.id);
      body.setAttribute("data-wb-module", module.id);
      for (const group of module.groups) {
        const groupEl = body.createDiv({ cls: "wb-nav__group", attr: { "data-wb-module": module.id } });
        const head = groupEl.createDiv({ cls: "wb-nav__group-head" });
        head.createSpan({ cls: "wb-nav__group-label", text: group.label });
        head.createSpan({ cls: "wb-nav__group-count", text: `${group.views.length}` });
        for (const view of group.views) {
          this.renderViewRow(groupEl, module.id, module.label, group.label, view, moduleOn);
        }
      }
      return;
    }
    if (this.sel === "funcs") {
      this.renderFunctions(body);
      return;
    }
    this.renderFunctionGroup(body, this.sel.slice("g:".length) as FunctionGroup);
  }

  /** 搜索态：视图 + 功能混排一张平铺结果表，行内带来源短径；段标带计数（与视图导航一致）。 */
  private renderSearchResults(body: HTMLElement, q: string): void {
    const lower = q.toLowerCase();
    const viewHits = this.collectViewHits().filter((h) => h.searchText.includes(lower));
    const funcHits = FUNCTION_CATALOG.filter((e) =>
      `${e.name} ${e.desc} ${e.group}`.toLowerCase().includes(lower),
    );
    body.createDiv({ cls: "wb-nav__section-label", text: `搜索结果 · ${viewHits.length + funcHits.length}` });
    const group = body.createDiv({ cls: "wb-nav__group" });
    for (const hit of viewHits) {
      this.renderViewRow(group, hit.moduleId, hit.moduleLabel, hit.groupLabel, hit.view);
    }
    for (const entry of funcHits) {
      this.renderFunctionRow(group, entry, `${entry.group}`);
    }
    if (!this.rows.length) {
      body.createDiv({ cls: "wb-nav__empty", text: `没有匹配「${q}」的功能或视图。` });
    }
  }

  private collectViewHits(): Array<{
    moduleId: string;
    moduleLabel: string;
    groupLabel: string;
    view: (typeof NAV)[number]["groups"][number]["views"][number];
    searchText: string;
  }> {
    const out = [];
    for (const module of NAV) {
      for (const group of module.groups) {
        for (const view of group.views) {
          out.push({
            moduleId: module.id,
            moduleLabel: module.label,
            groupLabel: group.label,
            view,
            searchText: `${view.label} ${view.desc ?? ""} ${group.label} ${module.label}`.toLowerCase(),
          });
        }
      }
    }
    return out;
  }

  private renderViewRow(
    parent: HTMLElement,
    moduleId: string,
    moduleLabel: string,
    groupLabel: string,
    view: (typeof NAV)[number]["groups"][number]["views"][number],
    moduleOnOverride?: boolean,
  ): void {
    const moduleOn = moduleOnOverride ?? this.deps.isModuleEnabled(moduleId);
    const ready = this.deps.isViewRegistered(view.id) && moduleOn;
    const open = this.deps.isViewOpen(view.id);
    const row = parent.createDiv({
      cls: "wb-nav__row",
      attr: {
        "data-wb-state": ready ? "ready" : moduleOn ? "pending" : "off",
        "data-wb-side": view.side,
        "data-wb-open": open ? "true" : "false",
      },
    });
    const iconEl = row.createSpan({ cls: "wb-nav__icon" });
    setIcon(iconEl, view.icon);
    const main = row.createDiv({ cls: "wb-nav__main" });
    main.createDiv({ cls: "wb-nav__label", text: view.label });
    if (view.desc) main.createDiv({ cls: "wb-nav__desc", text: view.desc });
    if (this.query.trim()) {
      main.createDiv({ cls: "wb-nav__crumb", text: `视图 · ${moduleLabel} · ${groupLabel}` });
    }
    row.createSpan({ cls: "wb-nav__side", text: SIDE_LABEL[view.side] ?? view.side });
    if (open) row.createSpan({ cls: "wb-nav__badge", text: "已开" });
    if (!ready) row.createSpan({ cls: "wb-nav__pending", text: moduleOn ? "待接入" : "模块已关闭" });
    if (ready) {
      const run = () => {
        this.deps.openView(view.id);
        this.close();
      };
      row.addEventListener("click", run);
      this.rows.push({ key: view.id, el: row, run });
    }
  }

  private renderFunctions(body: HTMLElement): void {
    // 把「可用 / 待接入」直接写进段标——用户不用猜哪条点得动。
    const pending = FUNCTION_CATALOG.filter((e) => !this.deps.isCommandRegistered(e.commandId)).length;
    const label = pending
      ? `功能 · ${FUNCTION_CATALOG.length - pending}/${FUNCTION_CATALOG.length} 可用`
      : `功能 · ${FUNCTION_CATALOG.length} 条`;
    body.createDiv({ cls: "wb-nav__section-label", text: label });
    for (const groupName of FUNCTION_GROUPS) this.renderFunctionGroup(body, groupName);
  }

  private renderFunctionGroup(body: HTMLElement, groupName: FunctionGroup): void {
    const entries = FUNCTION_CATALOG.filter((e) => e.group === groupName);
    if (!entries.length) return;
    const groupEl = body.createDiv({ cls: "wb-nav__group" });
    const head = groupEl.createDiv({ cls: "wb-nav__group-head" });
    head.createSpan({ cls: "wb-nav__group-label", text: groupName });
    head.createSpan({ cls: "wb-nav__group-count", text: `${entries.length}` });
    for (const entry of entries) this.renderFunctionRow(groupEl, entry);
  }

  private renderFunctionRow(parent: HTMLElement, entry: FunctionEntry, crumb?: string): void {
    const ready = this.deps.isCommandRegistered(entry.commandId);
    const row = parent.createDiv({
      cls: "wb-nav__row",
      attr: {
        "data-wb-kind": "command",
        "data-wb-state": ready ? "ready" : "pending",
      },
    });
    const iconEl = row.createSpan({ cls: "wb-nav__icon" });
    setIcon(iconEl, entry.icon);
    const main = row.createDiv({ cls: "wb-nav__main" });
    main.createDiv({ cls: "wb-nav__label", text: entry.name });
    main.createDiv({ cls: "wb-nav__desc", text: entry.desc });
    if (this.query.trim() && crumb) {
      main.createDiv({ cls: "wb-nav__crumb", text: `功能 · ${crumb}` });
    }
    if (!ready) row.createSpan({ cls: "wb-nav__pending", text: "待接入" });
    if (ready) {
      const run = () => {
        if (entry.requiresEditor && !this.app.workspace.getActiveViewOfType(MarkdownView)) {
          new Notice("请先打开一个 Markdown 笔记编辑器");
          return;
        }
        // 没执行成（待接入 / 条件不满足）时不关菜单，原因已经 Notice 出来。
        if (!this.deps.runCommand(entry.commandId)) return;
        this.close();
      };
      row.addEventListener("click", run);
      this.rows.push({ key: entry.id, el: row, run });
    }
  }
}
