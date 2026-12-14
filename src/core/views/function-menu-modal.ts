// 功能菜单 · 导航页（2026-12-14 批一反馈二）
// 「功能菜单（全部视图与模态入口）」命令的真实落点：视图 + 功能两段目录，
// 可搜、可键盘走（↑↓/Enter、Ctrl+K 聚焦搜索）、点击即开。信息架构借 legacy
// FunctionMenuModal（按展示位置/主题分区），壳子与排版走模态页模板（wb-nav__* 语言），
// 与视图导航同一套行壳——模态页模板就是这么用的。
// 不做假入口：命令未注册的条目标「待接入」并禁用；模块关闭的视图标「模块已关闭」。

import { MarkdownView, Modal, Notice, setIcon } from "obsidian";
import type { App } from "obsidian";
import { NAV } from "./nav.ts";
import { FUNCTION_CATALOG, FUNCTION_GROUPS, type FunctionEntry, type FunctionGroup } from "./function-menu-catalog.ts";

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
  /** 分类页签（批一反馈三）：全部 / 视图 / 七个功能主题组。 */
  private tab: "all" | "views" | FunctionGroup = "all";
  private rows: MenuRow[] = [];
  private cursor = -1;
  private searchEl: HTMLInputElement | null = null;

  constructor(app: App, deps: FunctionMenuDeps) {
    super(app);
    this.deps = deps;
  }

  onOpen(): void {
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
    const row = this.rows[this.cursor];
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
      this.render();
      this.searchEl?.focus();
    });

    const q = this.query.trim();
    if (!q) this.renderTabs(contentEl);
    const body = contentEl.createDiv({ cls: "wb-nav__body" });
    if (q) {
      this.renderSearchResults(body, q);
    } else if (this.tab === "views") {
      this.renderViews(body);
    } else if (this.tab !== "all") {
      this.renderFunctionGroup(body, this.tab);
    } else {
      this.renderViews(body);
      this.renderFunctions(body);
    }
    this.markCursor();
  }

  /** 分类页签：不配模块圆点（data-wb-plain），避免一排同色假归属；计数直接写进页签。 */
  private renderTabs(host: HTMLElement): void {
    const viewCount = NAV.reduce((n, m) => n + m.groups.reduce((g, gr) => g + gr.views.length, 0), 0);
    const items: Array<{ key: "all" | "views" | FunctionGroup; label: string; count: number }> = [
      { key: "all", label: "全部", count: viewCount + FUNCTION_CATALOG.length },
      { key: "views", label: "视图", count: viewCount },
      ...FUNCTION_GROUPS.map((g) => ({
        key: g,
        label: g,
        count: FUNCTION_CATALOG.filter((e) => e.group === g).length,
      })),
    ];
    const tabs = host.createDiv({ cls: "wb-nav__tabs" });
    for (const t of items) {
      const tab = tabs.createEl("button", {
        cls: "wb-nav__tab",
        text: `${t.label} ${t.count}`,
        attr: {
          type: "button",
          "data-wb-plain": "true",
          "data-wb-active": String(this.tab === t.key),
        },
      });
      tab.addEventListener("click", () => {
        this.tab = t.key;
        this.render();
      });
    }
  }

  /** 搜索态：视图 + 功能混排一张平铺结果表，行内带来源短径。 */
  private renderSearchResults(body: HTMLElement, q: string): void {
    const lower = q.toLowerCase();
    body.createDiv({ cls: "wb-nav__section-label", text: "搜索结果" });
    const group = body.createDiv({ cls: "wb-nav__group" });
    for (const hit of this.collectViewHits()) {
      if (!hit.searchText.includes(lower)) continue;
      this.renderViewRow(group, hit.moduleId, hit.moduleLabel, hit.groupLabel, hit.view);
    }
    for (const entry of FUNCTION_CATALOG) {
      const text = `${entry.name} ${entry.desc} ${entry.group}`.toLowerCase();
      if (!text.includes(lower)) continue;
      this.renderFunctionRow(group, entry, `${entry.group}`);
    }
    if (!this.rows.length) {
      body.createDiv({ cls: "wb-nav__empty", text: `没有匹配「${q}」的功能或视图。` });
    }
  }

  private renderViews(body: HTMLElement): void {
    const hits = this.collectViewHits();
    body.createDiv({ cls: "wb-nav__section-label", text: `视图 · ${hits.length}` });
    for (const hit of hits) {
      this.renderViewRow(body, hit.moduleId, hit.moduleLabel, hit.groupLabel, hit.view);
    }
  }

  private renderFunctions(body: HTMLElement): void {
    // 批一反馈三：把「可用 / 待接入」直接写进段标——用户不用猜哪条点得动。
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
  ): void {
    const moduleOn = this.deps.isModuleEnabled(moduleId);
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

  private renderFunctionRow(parent: HTMLElement, entry: FunctionEntry, crumb?: string): void {
    const ready = this.deps.isCommandRegistered(entry.commandId);
    const row = parent.createDiv({
      cls: "wb-nav__row",
      attr: { "data-wb-state": ready ? "ready" : "pending" },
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
