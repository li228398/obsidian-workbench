// 视图导航（M1-3 / P3-2 / 批一反馈四双栏重造）
// 一个 Modal 把"三个模块 → 二级组 → 视图"摊开：已接入的可点开，未接入的标"待接入"并禁用。
// 不做假入口：点不动的就是真没接，不拿空视图糊弄。
//
// 批一反馈四：胶囊页签废止，改双栏 IA——左分类栏（模块色点 + 右对齐计数，无底胶囊）+ 右列表；
// 「全部视图」为默认档，视图为主、一眼总览。皮肤（春/夏/秋/冬/日报）挂在 modalEl 上。
// 搜索即筛、最近 6、图钉 8、↑↓/Enter、Ctrl+K 聚焦搜索、当前已开标记；规则全在 nav-state.ts，这里只画。

import { Modal, Notice, setIcon } from "obsidian";
import type { App } from "obsidian";
import { NAV } from "./nav.ts";
import type { NavView } from "./nav.ts";
import { FUNCTION_CATALOG, FUNCTION_GROUPS } from "./function-menu-catalog.ts";
import type { FunctionEntry } from "./function-menu-catalog.ts";
import { applyModalLanguage } from "../ui/modal-language.ts";
import {
  NAV_MODAL_FAVS_MAX,
  NAV_PINS_MAX,
  NAV_RECENT_MAX,
  NAV_REVIEW_KEY,
  allNavHits,
  functionModalOf,
  markReviewed,
  navHitOf,
  normalizeModalFavIds,
  normalizeViewIds,
  pushRecent,
  reviewQueue,
  searchFunctionModal,
  searchNav,
  toggleModalFav,
  togglePin,
  datelineText,
} from "./nav-state.ts";
import type { NavHit } from "./nav-state.ts";

// 底部 kbd 提示（批一打磨骨架口径）：逐条对齐 onOpen 里 scope.register 的真实按键，
// 不写不存在的快捷键；Esc 是 Obsidian Modal 内建关闭，不需要注册。
const NAV_FOOTER_HINTS: ReadonlyArray<readonly [string, string]> = [
  ["1/2/3", "切换分类"],
  ["↑↓", "选择"],
  ["Enter", "打开"],
  ["Ctrl+K", "搜索"],
  ["Esc", "关闭"],
];

export interface NavModalDeps {
  readonly isRegistered: (id: string) => boolean;
  readonly openView: (id: string) => void;
  /** P2：模块被关掉时，它的视图不是"待接入"而是"已关闭"——两种原因不能混成一句话 */
  readonly isModuleEnabled?: (moduleId: string) => boolean;
  /** P3-2：已开着的视图标一下，用户知道"点它会切过去还是新开" */
  readonly isOpen?: (id: string) => boolean;
  /** P3-2：界面状态读写（state.core.nav-recent / nav-pins / nav-skin）；不给就退化成无最近、无图钉 */
  readonly readState?: (key: string, fallback: unknown) => unknown;
  readonly writeState?: (key: string, value: unknown) => void;
  /** 模态页面：命令是否注册（未注册标「待接入」）、执行命令（与功能菜单同源） */
  readonly isCommandRegistered?: (commandId: string) => boolean;
  readonly runCommand?: (commandId: string) => void | boolean;
}

const SIDE_LABEL: Record<string, string> = { main: "主", left: "左", right: "右" };
/** 落点分类的完整称呼（批一反馈七：视图导航按主区/侧栏细分） */
const SIDE_TITLE: Record<string, string> = { main: "主区视图", left: "左侧栏视图", right: "右侧栏视图" };
const RECENT_KEY = "nav-recent";
const PINS_KEY = "nav-pins";
const MODAL_FAVS_KEY = "nav-modal-favs";

export class ViewNavModal extends Modal {
  private readonly deps: NavModalDeps;
  /** 分类栏选中项："all" = 全部视图（默认），其余为模块 id / 落点 / 模态页面。 */
  private active: string = "all";
  private query = "";
  private recent: string[] = [];
  private pins: string[] = [];
  private modalFavs: string[] = [];
  /** 逐个审查（2026-12-21）：本轮已审视图 id，队列＝全部视图 - 已审 */
  private reviewDone: string[] = [];
  private rows: Array<{ el: HTMLElement; action: () => void }> = [];
  private cursor = -1;

  constructor(app: App, deps: NavModalDeps) {
    super(app);
    this.deps = deps;
  }

  onOpen(): void {
    applyModalLanguage(this);
    this.modalEl.addClass("wb-nav-modal");
    this.titleEl.setText("工作台 · 视图导航");
    this.recent = normalizeViewIds(this.deps.readState?.(RECENT_KEY, [])).slice(0, NAV_RECENT_MAX);
    this.pins = normalizeViewIds(this.deps.readState?.(PINS_KEY, [])).slice(0, NAV_PINS_MAX);
    this.modalFavs = normalizeModalFavIds(this.deps.readState?.(MODAL_FAVS_KEY, [])).slice(0, NAV_MODAL_FAVS_MAX);
    this.reviewDone = normalizeViewIds(this.deps.readState?.(NAV_REVIEW_KEY, []));
    this.render();

    this.scope.register([], "1", (evt) => this.jump(0, evt));
    this.scope.register([], "2", (evt) => this.jump(1, evt));
    this.scope.register([], "3", (evt) => this.jump(2, evt));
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

  private searchEl: HTMLInputElement | null = null;

  /** 渲染日期栏：真实系统日期 + 视图总数（日报语言 v2 报头下方规则线所在行） */
  private renderDateline(total: number): void {
    this.contentEl.createDiv({ cls: "wb-nav__dateline", text: datelineText(total) });
  }

  private jump(index: number, evt: KeyboardEvent): false {
    // 模拟用户实测：搜索框里打 1/2/3 是在输入搜索词，不是切分类——
    // 不守卫会把"3D 地图"这类搜索词劫持成清空输入+跳分类。
    if ((evt.target as HTMLElement | null)?.closest?.("input, textarea")) return false;
    const target = NAV[index];
    if (!target) return false;
    evt.preventDefault();
    this.active = target.id;
    this.query = "";
    this.render();
    return false;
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
    // 快速切换器惯例：没按过 ↓ 时 Enter 直接开第一条（模拟用户实测：输入后回车无响应违反肌肉记忆）
    const row = this.rows[this.cursor] ?? this.rows[0];
    if (!row) return false;
    evt.preventDefault();
    row.action();
    return false;
  }

  private markCursor(): void {
    for (let i = 0; i < this.rows.length; i += 1) {
      this.rows[i]!.el.toggleClass("is-cursor", i === this.cursor);
    }
    const el = this.rows[this.cursor]?.el;
    el?.scrollIntoView?.({ block: "nearest" });
  }

  private openHit(hit: NavHit): void {
    if (!this.deps.isRegistered(hit.view.id)) return;
    this.deps.writeState?.(RECENT_KEY, pushRecent(this.recent, hit.view.id));
    this.deps.openView(hit.view.id);
    this.close();
  }

  private togglePinOf(view: NavView, evt: MouseEvent): void {
    evt.stopPropagation();
    const r = togglePin(this.pins, view.id);
    this.pins = r.list;
    this.deps.writeState?.(PINS_KEY, r.list);
    this.render();
  }

  private openModalEntry(entry: FunctionEntry): void {
    this.close();
    this.deps.runCommand?.(entry.commandId);
  }

  private toggleModalFavOf(entry: FunctionEntry, evt: MouseEvent): void {
    evt.stopPropagation();
    const r = toggleModalFav(this.modalFavs, entry.id);
    this.modalFavs = r.list;
    this.deps.writeState?.(MODAL_FAVS_KEY, r.list);
    this.render();
  }

  private render(): void {
    const { contentEl } = this;
    // 重渲染（跳分类/图钉）会重建搜索框——正在搜索时保住焦点与光标位置
    const keepSearchFocus = document.activeElement === this.searchEl;
    contentEl.empty();
    const totalViews = NAV.reduce((n, m) => n + m.groups.reduce((g, gr) => g + gr.views.length, 0), 0);
    this.renderDateline(totalViews + FUNCTION_CATALOG.length);
    this.rows = [];
    this.cursor = -1;

    const search = contentEl.createDiv({ cls: "wb-nav__search" });
    const iconEl = search.createSpan({ cls: "wb-nav__search-icon" });
    setIcon(iconEl, "search");
    this.searchEl = search.createEl("input", {
      cls: "wb-nav__search-input",
      attr: { type: "text", placeholder: "搜索视图 / 模态页面 / 说明（Ctrl+K）", value: this.query },
    });
    this.searchEl.value = this.query;
    this.searchEl.addEventListener("input", () => {
      this.query = this.searchEl?.value ?? "";
      this.renderBody();
    });

    // 双栏：左分类栏 + 右列表（批一反馈四）。胶囊页签废止。
    const layout = contentEl.createDiv({ cls: "wb-nav__layout" });
    this.renderRail(layout.createDiv({ cls: "wb-nav__rail" }));
    layout.createDiv({
      cls: "wb-nav__pane wb-nav__body",
      attr: { "data-wb-nav-body": "true", "data-wb-module": this.active },
    });
    this.renderBody();

    // 底部 kbd 提示（骨架口径）：只列 scope 里真实注册的键，不写不存在的快捷键；
    // kbd + 说明包成一组（组内 8px），组间 16px，不再均匀散开
    const footer = contentEl.createDiv({ cls: "wb-nav__footer" });
    for (const [key, label] of NAV_FOOTER_HINTS) {
      const hint = footer.createDiv({ cls: "wb-nav__hint" });
      hint.createEl("kbd", { text: key });
      hint.createSpan({ text: label });
    }

    if (keepSearchFocus) {
      this.searchEl?.focus();
      const n = this.searchEl?.value.length ?? 0;
      this.searchEl?.setSelectionRange(n, n);
    }
  }

  private bodyEl(): HTMLElement {
    return this.contentEl.querySelector('[data-wb-nav-body="true"]') as HTMLElement;
  }

  private renderRail(rail: HTMLElement): void {
    const total = NAV.reduce((n, m) => n + m.groups.reduce((g, gr) => g + gr.views.length, 0), 0);
    rail.createDiv({ cls: "wb-nav__rail-title", text: "视图" });
    this.railItem(rail, {
      key: "all",
      label: "全部视图",
      count: total,
      active: this.active === "all",
    });
    // 常用视图（2026-12-21 用户要的快速定位）：来源＝行尾 ☆ 收藏，从「全部视图」内部顶上独立成栏
    this.railItem(rail, {
      key: "pins",
      label: "常用视图",
      count: this.pins.length,
      active: this.active === "pins",
    });
    for (const m of NAV) {
      const on = this.deps.isModuleEnabled ? this.deps.isModuleEnabled(m.id) : true;
      this.railItem(rail, {
        key: m.id,
        label: m.label,
        count: m.groups.reduce((g, gr) => g + gr.views.length, 0),
        active: this.active === m.id,
        moduleId: m.id,
        off: !on,
      });
    }
    // 逐个审查（2026-12-21 用户要的验收走查档）：紧挨知识花园底下，一轮销一个、全销完开新一轮
    rail.createDiv({ cls: "wb-nav__rail-title", text: "审查" });
    this.railItem(rail, {
      key: "review",
      label: "逐个审查",
      count: reviewQueue(this.reviewDone).length,
      active: this.active === "review",
    });
    // 落点细分（批一反馈七）：主区为主战场，侧栏视图单独成节——找侧栏小视图不再混在 51 条里翻。
    rail.createDiv({ cls: "wb-nav__rail-title", text: "落点" });
    for (const side of ["main", "left", "right"] as const) {
      const count = NAV.reduce(
        (n, m) => n + m.groups.reduce((g, gr) => g + gr.views.filter((v) => v.side === side).length, 0),
        0,
      );
      this.railItem(rail, {
        key: `side:${side}`,
        label: SIDE_TITLE[side] ?? side,
        count,
        active: this.active === `side:${side}`,
      });
    }
    // 模态页面（2026-12-19）：功能目录里的命令型页面也收进同一导航面板。
    rail.createDiv({ cls: "wb-nav__rail-title", text: "模态" });
    this.railItem(rail, {
      key: "modals",
      label: "模态页面",
      count: FUNCTION_CATALOG.length,
      active: this.active === "modals",
    });
    this.railItem(rail, {
      key: "modal-favs",
      label: "收藏模态页面",
      count: this.modalFavs.length,
      active: this.active === "modal-favs",
    });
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
      this.active = o.key;
      this.query = "";
      this.render();
    });
  }

  private renderBody(): void {
    const body = this.bodyEl();
    if (!body) return;
    body.empty();
    this.rows = [];
    body.setAttribute("data-wb-module", this.active);

    if (this.query.trim()) {
      const q = this.query.trim();
      const viewHits = searchNav(q);
      const modalHits = searchFunctionModal(q);
      if (!viewHits.length && !modalHits.length) {
        body.createDiv({ cls: "wb-nav__empty", text: `没有匹配「${q}」的视图或模态页面。` });
      } else {
        if (viewHits.length) {
          body.createDiv({ cls: "wb-nav__section-label", text: `视图 · ${viewHits.length}` });
          for (const hit of viewHits) this.renderRow(body, hit);
        }
        if (modalHits.length) {
          body.createDiv({ cls: "wb-nav__section-label", text: `模态页面 · ${modalHits.length}` });
          for (const entry of modalHits) this.renderModalRow(body, entry, true);
        }
      }
      this.markCursor();
      return;
    }

    if (this.active === "review") {
      this.renderReviewBody(body);
      this.markCursor();
      return;
    }

    if (this.active === "modals") {
      body.createDiv({ cls: "wb-nav__section-label", text: `模态页面 · ${FUNCTION_CATALOG.length}` });
      for (const groupName of FUNCTION_GROUPS) {
        const entries = FUNCTION_CATALOG.filter((entry) => entry.group === groupName);
        if (!entries.length) continue;
        const groupEl = body.createDiv({ cls: "wb-nav__group", attr: { "data-wb-module": "modal" } });
        const head = groupEl.createDiv({ cls: "wb-nav__group-head" });
        head.createSpan({ cls: "wb-nav__group-label", text: groupName });
        head.createSpan({ cls: "wb-nav__group-count", text: `${entries.length}` });
        for (const entry of entries) this.renderModalRow(groupEl, entry, false);
      }
      this.markCursor();
      return;
    }

    if (this.active === "modal-favs") {
      if (!this.modalFavs.length) {
        body.createDiv({
          cls: "wb-nav__empty",
          text: "还没有收藏的模态页面——到「模态页面」点行尾 ☆ 收藏，它会常驻这里。",
        });
      } else {
        body.createDiv({ cls: "wb-nav__section-label", text: `收藏模态页面 · ${this.modalFavs.length}` });
        for (const id of this.modalFavs) {
          const entry = functionModalOf(id);
          if (entry) this.renderModalRow(body, entry, true);
        }
      }
      this.markCursor();
      return;
    }

    // 常用视图（2026-12-21 用户要的快速定位）：独立成档，来源＝行尾 ☆ 收藏
    if (this.active === "pins") {
      if (!this.pins.length) {
        body.createDiv({
          cls: "wb-nav__empty",
          text: "还没有收藏的视图——到任意视图行尾点 ☆ 收藏，它会常驻这里。",
        });
      } else {
        body.createDiv({ cls: "wb-nav__section-label", text: `常用视图 · ${this.pins.length}` });
        for (const id of this.pins) {
          const hit = navHitOf(id);
          if (hit) this.renderRow(body, hit);
        }
      }
      this.markCursor();
      return;
    }

    // 「最近打开」仍留在「全部视图」档：选了具体模块就以模块为主，不掺杂。
    if (this.active === "all" && this.recent.length) {
      body.createDiv({ cls: "wb-nav__section-label", text: "最近打开" });
      for (const id of this.recent) {
        const hit = navHitOf(id);
        if (hit) this.renderRow(body, hit);
      }
    }

    // 落点档：跨模块平铺，行内带「模块 · 组」短径（跨模块找视图时不迷路）
    if (this.active.startsWith("side:")) {
      const side = this.active.slice("side:".length);
      const hits = this.collectSideHits(side);
      if (!hits.length) {
        body.createDiv({ cls: "wb-nav__empty", text: `没有落在${SIDE_TITLE[side] ?? side}的视图。` });
      } else {
        body.createDiv({ cls: "wb-nav__section-label", text: `${SIDE_TITLE[side] ?? side} · ${hits.length}` });
        for (const hit of hits) this.renderRow(body, hit, undefined, true);
      }
      this.markCursor();
      return;
    }

    const modules = this.active === "all" ? NAV : [NAV.find((m) => m.id === this.active) ?? NAV[0]!];
    for (const module of modules) {
      const moduleOn = this.deps.isModuleEnabled ? this.deps.isModuleEnabled(module.id) : true;
      if (this.active === "all") {
        const count = module.groups.reduce((g, gr) => g + gr.views.length, 0);
        body.createDiv({ cls: "wb-nav__section-label", text: `${module.label} · ${count}` });
      }
      for (const group of module.groups) {
        const groupEl = body.createDiv({ cls: "wb-nav__group", attr: { "data-wb-module": module.id } });
        const head = groupEl.createDiv({ cls: "wb-nav__group-head" });
        head.createSpan({ cls: "wb-nav__group-label", text: group.label });
        head.createSpan({ cls: "wb-nav__group-count", text: `${group.views.length}` });
        for (const view of group.views) {
          this.renderRow(groupEl, {
            moduleId: module.id,
            moduleLabel: module.label,
            groupLabel: group.label,
            view,
          }, moduleOn);
        }
      }
    }
    this.markCursor();
  }

  /** 落点档的跨模块平铺命中表（按 NAV 顺序，保持组内原有次序）。 */
  private collectSideHits(side: string): NavHit[] {
    const out: NavHit[] = [];
    for (const module of NAV) {
      for (const group of module.groups) {
        for (const view of group.views) {
          if (view.side !== side) continue;
          out.push({ moduleId: module.id, moduleLabel: module.label, groupLabel: group.label, view });
        }
      }
    }
    return out;
  }

  /** 审查档（2026-12-21）：全部视图排一轮队，打开一个（或点 ✓ 手动）销一个；清空即一轮结束。 */
  private renderReviewBody(body: HTMLElement): void {
    const total = allNavHits().length;
    const queue = reviewQueue(this.reviewDone);
    if (!queue.length) {
      const done = body.createDiv({ cls: "wb-nav__review-done" });
      done.createDiv({ cls: "wb-nav__review-done-title", text: `本轮 ${total} 个视图已全部审完` });
      done.createDiv({ cls: "wb-nav__review-done-desc", text: "开新一轮重新排队；进度存在本机，随时可继续。" });
      const reset = done.createEl("button", {
        cls: "wb-nav__review-reset",
        attr: { type: "button" },
      });
      const iconEl = reset.createSpan({ cls: "wb-nav__review-reset-icon" });
      setIcon(iconEl, "refresh-cw");
      reset.createSpan({ text: "开始新一轮" });
      reset.addEventListener("click", () => {
        this.reviewDone = [];
        this.deps.writeState?.(NAV_REVIEW_KEY, []);
        this.render();
      });
      return;
    }
    body.createDiv({ cls: "wb-nav__section-label", text: `待审视图 · 剩余 ${queue.length} / ${total}` });
    for (const hit of queue) {
      this.renderRow(body, hit, undefined, true, {
        onDone: () => {
          this.markReviewOf(hit.view.id);
          this.renderBody();
        },
      });
    }
  }

  /** 销一个已审（打开或手动 ✓ 都走这里）；销空时提示一轮走完。 */
  private markReviewOf(id: string): void {
    const before = reviewQueue(this.reviewDone).length;
    this.reviewDone = markReviewed(this.reviewDone, id);
    this.deps.writeState?.(NAV_REVIEW_KEY, this.reviewDone);
    if (before === 1 && reviewQueue(this.reviewDone).length === 0) {
      new Notice(`视图审查：本轮 ${allNavHits().length} 个视图已全部走完`);
    }
  }

  private renderRow(parent: HTMLElement, hit: NavHit, moduleOnOverride?: boolean, forceCrumb = false, review?: { onDone: () => void }): void {
    const moduleOn =
      moduleOnOverride ??
      (this.deps.isModuleEnabled ? this.deps.isModuleEnabled(hit.moduleId) : true);
    const ready = this.deps.isRegistered(hit.view.id);
    const open = this.deps.isOpen?.(hit.view.id) ?? false;
    const row = parent.createDiv({
      cls: "wb-nav__row",
      attr: {
        "data-wb-state": ready ? "ready" : moduleOn ? "pending" : "off",
        "data-wb-side": hit.view.side,
        "data-wb-open": open ? "true" : "false",
      },
    });
    const iconEl = row.createSpan({ cls: "wb-nav__icon" });
    setIcon(iconEl, hit.view.icon);
    const main = row.createDiv({ cls: "wb-nav__main" });
    main.createDiv({ cls: "wb-nav__label", text: hit.view.label });
    if (hit.view.desc) main.createDiv({ cls: "wb-nav__desc", text: hit.view.desc });
    if (this.query.trim() || forceCrumb) {
      main.createDiv({ cls: "wb-nav__crumb", text: `${hit.moduleLabel} · ${hit.groupLabel}` });
    }
    row.createSpan({ cls: "wb-nav__side", text: SIDE_LABEL[hit.view.side] ?? hit.view.side });
    if (open) row.createSpan({ cls: "wb-nav__badge", text: "已开" });
    if (!ready) row.createSpan({ cls: "wb-nav__pending", text: moduleOn ? "待接入" : "模块已关闭" });

    if (ready) {
      row.addEventListener("click", () => {
        // 审查档：打开即销一个（模态关闭在 openHit 里）；普通档只开不记
        if (review) this.markReviewOf(hit.view.id);
        this.openHit(hit);
      });
      this.rows.push({
        el: row,
        action: () => {
          if (review) this.markReviewOf(hit.view.id);
          this.openHit(hit);
        },
      });
    }

    // 审查档行尾是「✓ 已审」（不打开也能销，覆盖待接入/已在别处看过）；其余档维持 ☆ 收藏
    if (review) {
      const doneBtn = row.createEl("button", {
        cls: "wb-nav__pin",
        attr: {
          type: "button",
          "data-wb-mark": "true",
          "aria-label": "标记已审（不打开）",
          title: "标记已审（不打开）",
        },
      });
      setIcon(doneBtn, "check");
      doneBtn.addEventListener("click", (evt: MouseEvent) => {
        evt.stopPropagation();
        review.onDone();
      });
      return;
    }

    const pinBtn = row.createEl("button", {
      cls: "wb-nav__pin",
      attr: {
        type: "button",
        "data-wb-pinned": this.pins.includes(hit.view.id) ? "true" : "false",
        "aria-label": this.pins.includes(hit.view.id) ? "取消收藏" : "收藏到常用视图",
      },
    });
    setIcon(pinBtn, "star");
    pinBtn.addEventListener("click", (evt: MouseEvent) => this.togglePinOf(hit.view, evt));
  }

  /** 模态页面行：与视图行同一套骨架，点行执行命令、行尾 ☆ 收藏到「收藏模态页面」。 */
  private renderModalRow(parent: HTMLElement, entry: FunctionEntry, forceGroup = false): void {
    const ready = this.deps.isCommandRegistered ? this.deps.isCommandRegistered(entry.commandId) : true;
    const row = parent.createDiv({
      cls: "wb-nav__row",
      attr: {
        "data-wb-state": ready ? "ready" : "pending",
        "data-wb-side": "modal",
        "data-wb-open": "false",
      },
    });
    const iconEl = row.createSpan({ cls: "wb-nav__icon" });
    setIcon(iconEl, entry.icon);
    const main = row.createDiv({ cls: "wb-nav__main" });
    main.createDiv({ cls: "wb-nav__label", text: entry.name });
    if (entry.desc) main.createDiv({ cls: "wb-nav__desc", text: entry.desc });
    if (this.query.trim() || forceGroup) {
      main.createDiv({ cls: "wb-nav__crumb", text: `功能 · ${entry.group}` });
    }
    row.createSpan({ cls: "wb-nav__side", text: "模态" });
    if (!ready) row.createSpan({ cls: "wb-nav__pending", text: "待接入" });

    if (ready) {
      row.addEventListener("click", () => this.openModalEntry(entry));
      this.rows.push({ el: row, action: () => this.openModalEntry(entry) });
    }

    const pinned = this.modalFavs.includes(entry.id);
    const pinBtn = row.createEl("button", {
      cls: "wb-nav__pin",
      attr: {
        type: "button",
        "data-wb-pinned": pinned ? "true" : "false",
        "aria-label": pinned ? "取消收藏模态页面" : "收藏模态页面",
      },
    });
    setIcon(pinBtn, "star");
    pinBtn.addEventListener("click", (evt: MouseEvent) => this.toggleModalFavOf(entry, evt));
  }
}
