// 视图切换条（P3）
// 全局唯一一套：左汉堡 = 视图导航弹窗，中间 = 当前视图名 + 所属模块/落点，右 ⋯ = 动作与模态入口。
// 它和「视图头部卡」是两件东西：切换条管"去哪"，头部卡管"这页看什么"。
//
// 装配方式：装配根在 registerView 时套一层装饰器，视图 onOpen 之后往 contentEl 顶部插一条。
// 01/03 的搬迁视图不认自定义基座，所以不能改业务代码去继承 —— 只能从外面挂（业务件零改动）。
// 02 的 React 视图有自己的头部桥，暂不挂，避免 React 重渲染把 DOM 抹掉。

import { Menu, setIcon } from "obsidian";
import type { View } from "obsidian";
import type { ModuleId } from "../modules/contract.ts";

export type SwitcherSide = "main" | "left" | "right";

const SIDE_LABEL: Readonly<Record<SwitcherSide, string>> = {
  main: "主区",
  left: "左侧栏",
  right: "右侧栏",
};

export interface SwitcherBarDeps {
  readonly module: ModuleId;
  readonly label: string;
  readonly side: SwitcherSide;
  readonly openNav: () => void;
  readonly openSettings: () => void;
  readonly clearCache: () => void;
  readonly openLog: () => void;
  readonly runProbe: () => void;
}

/** 已挂过就返回 null（视图重开或 onOpen 被调两次时不叠两条） */
export function mountViewSwitcherBar(view: View, deps: SwitcherBarDeps): HTMLElement | null {
  const host = (view as unknown as { contentEl?: HTMLElement }).contentEl;
  if (!host) return null;
  if (host.querySelector(":scope > .wb-switcher-bar")) return null;

  const bar = host.createDiv({
    cls: "wb-switcher-bar",
    attr: {
      "data-wb-switcher": "true",
      "data-wb-module": deps.module,
      "data-wb-side": deps.side,
    },
  });

  const left = bar.createEl("button", {
    cls: "wb-switcher-bar__btn",
    attr: { type: "button", "aria-label": "视图导航", "data-wb-action": "nav" },
  });
  setIcon(left, "menu");
  left.addEventListener("click", () => deps.openNav());

  const main = bar.createDiv({ cls: "wb-switcher-bar__main" });
  main.createSpan({ cls: "wb-switcher-bar__title", text: deps.label });
  main.createSpan({
    cls: "wb-switcher-bar__meta",
    text: SIDE_LABEL[deps.side],
  });

  const right = bar.createEl("button", {
    cls: "wb-switcher-bar__btn",
    attr: { type: "button", "aria-label": "动作与模态", "data-wb-action": "more" },
  });
  setIcon(right, "more-horizontal");
  right.addEventListener("click", (evt: MouseEvent) => {
    const menu = new Menu();
    menu.addItem((item) => item.setTitle("视图导航 · 全部 51 图").setIcon("menu").onClick(deps.openNav));
    menu.addItem((item) => item.setTitle("工作台设置 · 模块开关").setIcon("settings").onClick(deps.openSettings));
    menu.addSeparator();
    menu.addItem((item) => item.setTitle("清缓存（只清可重建索引）").setIcon("trash").onClick(deps.clearCache));
    menu.addItem((item) => item.setTitle("错误与运行日志").setIcon("scroll-text").onClick(deps.openLog));
    menu.addItem((item) => item.setTitle("布局自检").setIcon("ruler").onClick(deps.runProbe));
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle("关闭本视图")
        .setIcon("x")
        .onClick(() => view.leaf.detach()),
    );
    menu.showAtMouseEvent(evt);
  });

  // 放到最前：视图自己的头部卡留在下面，切换条永远在窗口最上沿
  host.prepend(bar);
  return bar;
}
