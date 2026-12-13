// 视图导航（M1-3）
// 一个 Modal 把"三个模块 → 二级组 → 视图"摊开：已接入的可点开，未接入的标"待接入"并禁用。
// 不做假入口：点不动的就是真没接，不拿空视图糊弄。

import { Modal, setIcon } from "obsidian";
import type { App } from "obsidian";
import { NAV } from "./nav.ts";

export interface NavModalDeps {
  readonly isRegistered: (id: string) => boolean;
  readonly openView: (id: string) => void;
  /** P2：模块被关掉时，它的视图不是"待接入"而是"已关闭"——两种原因不能混成一句话 */
  readonly isModuleEnabled?: (moduleId: string) => boolean;
}

const SIDE_LABEL: Record<string, string> = { main: "主", left: "左", right: "右" };

export class ViewNavModal extends Modal {
  private readonly deps: NavModalDeps;
  private active: string = NAV[0]!.id;

  constructor(app: App, deps: NavModalDeps) {
    super(app);
    this.deps = deps;
  }

  onOpen(): void {
    this.modalEl.addClass("wb-nav-modal");
    this.titleEl.setText("工作台 · 视图导航");
    this.render();

    this.scope.register([], "1", (evt) => this.jump(0, evt));
    this.scope.register([], "2", (evt) => this.jump(1, evt));
    this.scope.register([], "3", (evt) => this.jump(2, evt));
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private jump(index: number, evt: KeyboardEvent): false {
    const target = NAV[index];
    if (!target) return false;
    evt.preventDefault();
    this.active = target.id;
    this.render();
    return false;
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();

    const tabs = contentEl.createDiv({ cls: "wb-nav__tabs" });
    for (const module of NAV) {
      const on = this.deps.isModuleEnabled ? this.deps.isModuleEnabled(module.id) : true;
      const tab = tabs.createEl("button", {
        cls: "wb-nav__tab",
        attr: {
          type: "button",
          "data-wb-active": module.id === this.active ? "true" : "false",
          "data-wb-module": module.id,
          "data-wb-off": on ? "false" : "true",
        },
      });
      tab.setText(module.label);
      tab.addEventListener("click", () => {
        this.active = module.id;
        this.render();
      });
    }

    const module = NAV.find((m) => m.id === this.active) ?? NAV[0]!;
    const moduleOn = this.deps.isModuleEnabled ? this.deps.isModuleEnabled(module.id) : true;
    const body = contentEl.createDiv({ cls: "wb-nav__body", attr: { "data-wb-module": module.id } });

    for (const group of module.groups) {
      const groupEl = body.createDiv({ cls: "wb-nav__group" });
      const head = groupEl.createDiv({ cls: "wb-nav__group-head" });
      head.createSpan({ cls: "wb-nav__group-label", text: group.label });
      head.createSpan({ cls: "wb-nav__group-count", text: `${group.views.length}` });

      for (const view of group.views) {
        const ready = this.deps.isRegistered(view.id);
        const row = groupEl.createDiv({
          cls: "wb-nav__row",
          attr: {
            "data-wb-state": ready ? "ready" : moduleOn ? "pending" : "off",
            "data-wb-side": view.side,
          },
        });
        const iconEl = row.createSpan({ cls: "wb-nav__icon" });
        setIcon(iconEl, view.icon);
        const main = row.createDiv({ cls: "wb-nav__main" });
        main.createDiv({ cls: "wb-nav__label", text: view.label });
        if (view.desc) main.createDiv({ cls: "wb-nav__desc", text: view.desc });
        row.createSpan({ cls: "wb-nav__side", text: SIDE_LABEL[view.side] ?? view.side });
        if (!ready) row.createSpan({ cls: "wb-nav__pending", text: moduleOn ? "待接入" : "模块已关闭" });

        if (ready) {
          row.addEventListener("click", () => {
            this.deps.openView(view.id);
            this.close();
          });
        }
      }
    }

    if (!module.groups.length) {
      body.createDiv({ cls: "wb-nav__empty", text: "这个模块还没有分组。" });
    }
  }
}
