// 视图导航（M1-3 / P3-2 / 批一反馈四双栏重造）
// 一个 Modal 把"三个模块 → 二级组 → 视图"摊开：已接入的可点开，未接入的标"待接入"并禁用。
// 不做假入口：点不动的就是真没接，不拿空视图糊弄。
//
// 批一反馈四：胶囊页签废止，改双栏 IA——左分类栏（模块色点 + 右对齐计数，无底胶囊）+ 右列表；
// 「全部视图」为默认档，视图为主、一眼总览。皮肤（春/夏/秋/冬/日报）挂在 modalEl 上。
// 搜索即筛、最近 6、图钉 8、↑↓/Enter、Ctrl+K 聚焦搜索、当前已开标记；规则全在 nav-state.ts，这里只画。

import { Modal, setIcon } from "obsidian";
import type { App } from "obsidian";
import { NAV } from "./nav.ts";
import type { NavView } from "./nav.ts";
import {
  NAV_PINS_MAX,
  NAV_RECENT_MAX,
  navHitOf,
  normalizeViewIds,
  pushRecent,
  searchNav,
  togglePin,
} from "./nav-state.ts";
import type { NavHit } from "./nav-state.ts";
import {
  NAV_SKINS,
  NAV_SKIN_DEFAULT,
  applyNavSkin,
  nextNavSkin,
  normalizeNavSkin,
} from "./nav-skin.ts";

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
}

const SIDE_LABEL: Record<string, string> = { main: "主", left: "左", right: "右" };
const RECENT_KEY = "nav-recent";
const PINS_KEY = "nav-pins";
const SKIN_KEY = "nav-skin";

export class ViewNavModal extends Modal {
  private readonly deps: NavModalDeps;
  /** 分类栏选中项："all" = 全部视图（默认），其余为模块 id。 */
  private active: string = "all";
  private query = "";
  private recent: string[] = [];
  private pins: string[] = [];
  private rows: Array<{ hit: NavHit; el: HTMLElement }> = [];
  private cursor = -1;
  private skin: string = NAV_SKIN_DEFAULT;

  constructor(app: App, deps: NavModalDeps) {
    super(app);
    this.deps = deps;
  }

  onOpen(): void {
    this.modalEl.addClass("wb-nav-modal");
    this.titleEl.setText("工作台 · 视图导航");
    this.skin = normalizeNavSkin(this.deps.readState?.(SKIN_KEY, NAV_SKIN_DEFAULT));
    applyNavSkin(this.modalEl, this.skin);
    this.recent = normalizeViewIds(this.deps.readState?.(RECENT_KEY, [])).slice(0, NAV_RECENT_MAX);
    this.pins = normalizeViewIds(this.deps.readState?.(PINS_KEY, [])).slice(0, NAV_PINS_MAX);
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

  private jump(index: number, evt: KeyboardEvent): false {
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
    const row = this.rows[this.cursor];
    if (!row) return false;
    evt.preventDefault();
    this.openHit(row.hit);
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

  private cycleSkin(): void {
    this.skin = nextNavSkin(this.skin);
    this.deps.writeState?.(SKIN_KEY, this.skin);
    applyNavSkin(this.modalEl, this.skin);
    this.render();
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
      attr: { type: "text", placeholder: "搜索视图名 / 说明 / 分组（Ctrl+K）", value: this.query },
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
    // 皮肤切换（批一反馈四）：春/夏/秋/冬/日报；写在界面状态 nav-skin 里，双模态共用。
    rail.createDiv({ cls: "wb-nav__rail-title", text: "外观" });
    const skinBtn = rail.createEl("button", {
      cls: "wb-nav__rail-item wb-nav__rail-skin",
      attr: { type: "button", "data-wb-plain": "true", "aria-label": "切换模态皮肤（春/夏/秋/冬/日报）" },
    });
    skinBtn.createSpan({
      cls: "wb-nav__rail-label",
      text: `皮肤 · ${NAV_SKINS.find((s) => s.id === this.skin)?.label ?? "春"}`,
    });
    skinBtn.createSpan({ cls: "wb-nav__rail-count", text: "›" });
    skinBtn.addEventListener("click", () => this.cycleSkin());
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
      const hits = searchNav(this.query);
      if (!hits.length) {
        body.createDiv({ cls: "wb-nav__empty", text: `没有匹配「${this.query.trim()}」的视图。` });
      } else {
        body.createDiv({ cls: "wb-nav__section-label", text: `搜索结果 · ${hits.length}` });
        for (const hit of hits) this.renderRow(body, hit);
      }
      this.markCursor();
      return;
    }

    // 图钉 / 最近只在「全部视图」档出现：选了具体模块就以模块为主，不掺杂。
    if (this.active === "all") {
      if (this.pins.length) {
        body.createDiv({ cls: "wb-nav__section-label", text: "图钉" });
        for (const id of this.pins) {
          const hit = navHitOf(id);
          if (hit) this.renderRow(body, hit);
        }
      }
      if (this.recent.length) {
        body.createDiv({ cls: "wb-nav__section-label", text: "最近打开" });
        for (const id of this.recent) {
          const hit = navHitOf(id);
          if (hit) this.renderRow(body, hit);
        }
      }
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

  private renderRow(parent: HTMLElement, hit: NavHit, moduleOnOverride?: boolean): void {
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
    if (this.query.trim()) {
      main.createDiv({ cls: "wb-nav__crumb", text: `${hit.moduleLabel} · ${hit.groupLabel}` });
    }
    row.createSpan({ cls: "wb-nav__side", text: SIDE_LABEL[hit.view.side] ?? hit.view.side });
    if (open) row.createSpan({ cls: "wb-nav__badge", text: "已开" });
    if (!ready) row.createSpan({ cls: "wb-nav__pending", text: moduleOn ? "待接入" : "模块已关闭" });

    if (ready) {
      row.addEventListener("click", () => this.openHit(hit));
      this.rows.push({ hit, el: row });
    }

    const pinBtn = row.createEl("button", {
      cls: "wb-nav__pin",
      attr: {
        type: "button",
        "data-wb-pinned": this.pins.includes(hit.view.id) ? "true" : "false",
        "aria-label": this.pins.includes(hit.view.id) ? "取消图钉" : "钉到顶部",
      },
    });
    setIcon(pinBtn, "star");
    pinBtn.addEventListener("click", (evt: MouseEvent) => this.togglePinOf(hit.view, evt));
  }
}
