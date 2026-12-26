// 视图切换条（P3）
// 全局唯一一套：左汉堡 = 视图导航弹窗，中间 = 当前视图名 + 所属模块/落点，右 ⋯ = 动作与模态入口。
// 它和「视图头部卡」是两件东西：切换条管"去哪"，头部卡管"这页看什么"。
//
// 02 的 React 视图根只接管自己那个容器 div，但它会在 onOpen 里 `contentEl.empty()` 一次；
// P3-3 起挂「韧性模式」：插入后盯 contentEl 的 childList，被 React 重渲染抹掉就补回去。

import { Menu, setIcon } from "obsidian";
import type { View } from "obsidian";
import type { ModuleId } from "../modules/contract.ts";
import { toggleReviewMarker } from "../review/review-marker.ts";
import { stepAutoHide, type BarVisState } from "./scroll-autohide.ts";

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
  readonly openFunctionMenu: () => void;
  readonly openSettings: () => void;
  readonly clearCache: () => void;
  readonly openLog: () => void;
  readonly runProbe: () => void;
}

export interface MountOptions {
  /** 02 的 React 视图用：DOM 被视图自己清掉/重渲染后自动补回 */
  readonly resilient?: boolean;
  /** 是否注入通用「专注列表」按钮；画布/游戏化/仪表盘类视图传 false */
  readonly listFocus?: boolean;
}

/** 已挂过就返回 null（视图重开或 onOpen 被调两次时不叠两条） */
export function mountViewSwitcherBar(
  view: View,
  deps: SwitcherBarDeps,
  options: MountOptions = {},
): HTMLElement | null {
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
  // 血案（21.58 同源坑）：setIcon 只 append 不 empty——对同一容器重复 setIcon 会叠出多个图标。
  // 换图标 / 重绘前先 empty()；本 bar 靠上面的 querySelector 去重保证整条只挂一次。
  setIcon(left, "menu");
  left.addEventListener("click", () => deps.openNav());

  const main = bar.createDiv({ cls: "wb-switcher-bar__main" });
  main.createSpan({
    cls: "wb-switcher-bar__title",
    text: deps.label,
    attr: { title: deps.label },
  });
  main.createSpan({
    cls: "wb-switcher-bar__meta",
    text: SIDE_LABEL[deps.side],
  });

  const right = bar.createEl("button", {
    cls: "wb-switcher-bar__btn",
    attr: { type: "button", "aria-label": "动作与模态", "data-wb-action": "more" },
  });
  // 同上：setIcon 只 append 不 empty，重复调用叠图标。
  setIcon(right, "more-horizontal");
  right.addEventListener("click", (evt: MouseEvent) => {
    const menu = new Menu();
    menu.addItem((item) => item.setTitle("视图导航 · 全部 51 图").setIcon("menu").onClick(deps.openNav));
    // 批一反馈三：⋯ 里要能直达所有模态页面——功能菜单就是那扇门（视图 + 功能两段目录）。
    menu.addItem((item) =>
      item.setTitle("功能菜单 · 全部模态与功能").setIcon("layout-grid").onClick(deps.openFunctionMenu),
    );
    menu.addItem((item) => item.setTitle("工作台设置 · 模块开关").setIcon("settings").onClick(deps.openSettings));
    menu.addSeparator();
    menu.addItem((item) => item.setTitle("清缓存（只清可重建索引）").setIcon("trash").onClick(deps.clearCache));
    menu.addItem((item) => item.setTitle("错误与运行日志").setIcon("scroll-text").onClick(deps.openLog));
    menu.addItem((item) => item.setTitle("布局自检").setIcon("ruler").onClick(deps.runProbe));
    menu.addItem((item) => item.setTitle("验收标记（点击元素记录问题）").setIcon("flag").onClick(() => toggleReviewMarker()));
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle("关闭本视图")
        .setIcon("x")
        .onClick(() => view.leaf.detach()),
    );
    menu.showAtMouseEvent(evt);
  });

  // 2026-12-23：通用「专注列表」——所有工作台视图共用。
  // 按钮不再占切换条，而是注入到列表区上沿工具条（.vc-listbar-actions）的展开/折叠图标旁边，
  // 随列表每一屏常驻；点击收起列表条之前的头部卡/说明/图例/看板下一步卡等非列表区。
  let focusOn = false;
  const syncFocusBtn = (btn: HTMLButtonElement): void => {
    btn.dataset.wbFocusState = String(focusOn);
    btn.setAttribute("aria-pressed", String(focusOn));
    btn.empty();
    setIcon(btn, focusOn ? "minimize-2" : "maximize-2");
    const label = focusOn ? "展开非列表区" : "收起非列表区（专注列表）";
    btn.setAttribute("aria-label", label);
    btn.title = label;
  };
  const applyFocus = (on: boolean): void => {
    const root = Array.from(host.children).find(
      (el): el is HTMLElement => el instanceof HTMLElement && !el.classList.contains("wb-switcher-bar"),
    );
    if (!root) return;
    root.querySelectorAll<HTMLElement>('[data-wb-focus-hidden="true"]').forEach((el) => el.removeAttribute("data-wb-focus-hidden"));
    if (!on) return;
    const hidden = new Set<HTMLElement>();
    const anchor = root.querySelector<HTMLElement>(
      ".vc-listbar, .vc-rc-listbar, .vc-bs-listbar, .vc-cw-listbar, .hdd-board-listbar",
    );
    if (anchor) {
      let sib = anchor.previousElementSibling as HTMLElement | null;
      while (sib) {
        hidden.add(sib);
        sib = sib.previousElementSibling as HTMLElement | null;
      }
    }
    root.querySelectorAll<HTMLElement>(".vc-hcard, .hd-hcard").forEach((el) => hidden.add(el));
    if (!anchor) {
      const kids = Array.from(root.children) as HTMLElement[];
      kids.slice(0, -1).forEach((k) => hidden.add(k));
    }
    hidden.forEach((el) => {
      if (!anchor || !el.contains(anchor)) el.setAttribute("data-wb-focus-hidden", "true");
    });
  };
  const ensureFocusBtn = (): void => {
    const root = Array.from(host.children).find(
      (el): el is HTMLElement => el instanceof HTMLElement && !el.classList.contains("wb-switcher-bar"),
    );
    if (!root) return;
    // 优先注入已有工具条：列表工具条 → 增量导出/暂存区列表卡头 → 其他视图自建轻量条
    let holder = host.querySelector<HTMLElement>(
      ".vc-listbar-actions, .vc-staging-listhead",
    );
    if (!holder) {
      let autoBar = host.querySelector<HTMLElement>('[data-wb-list-focus-bar="true"]');
      if (!autoBar) {
        const last = root.lastElementChild as HTMLElement | null;
        if (!last) return;
        autoBar = document.createElement("div");
        autoBar.className = "vc-listbar";
        autoBar.setAttribute("data-wb-list-focus-bar", "true");
        autoBar.createDiv({ cls: "vc-listbar-label", text: "列表" });
        autoBar.createDiv({ cls: "vc-listbar-fill" });
        last.parentElement?.insertBefore(autoBar, last);
      }
      holder = autoBar.createDiv({ cls: "vc-listbar-actions" });
      holder.setAttribute("data-wb-list-focus-holder", "true");
    }
    let btn = holder.querySelector<HTMLButtonElement>('button[data-wb-list-focus="true"]');
    if (!btn) {
      btn = holder.createEl("button", {
        cls: "vc-listbar-iconbtn",
        attr: { type: "button", "data-wb-list-focus": "true" },
      });
      btn.addEventListener("click", () => {
        focusOn = !focusOn;
        applyFocus(focusOn);
        const cur = host.querySelector<HTMLButtonElement>('button[data-wb-list-focus="true"]');
        if (cur) syncFocusBtn(cur);
      });
      syncFocusBtn(btn);
    } else {
      if (btn.dataset.wbFocusState === String(focusOn)) return;
      syncFocusBtn(btn);
    }
  };
  const listFocusEnabled = options.listFocus !== false;
  if (listFocusEnabled) ensureFocusBtn();

  // 放到最前：视图自己的头部卡留在下面，切换条永远在窗口最上沿
  host.prepend(bar);

  // 2026-12-26（豆包工作）：恢复「向下滚动收起、向上滚动/回顶出现」。
  // 宿主自身滚动（.wb-view）用 sticky 隐藏，不占额外高度；内层滚动容器（频道流 / 02 壳）
  // 用 flow 模式，隐藏时用负 margin 把内容拉上来，避免顶部留一条空白带。
  bar.dataset.wbBarState = "shown";
  bar.dataset.wbHideMode = "sticky";
  const lastYByScroller = new WeakMap<HTMLElement, number>();
  lastYByScroller.set(host, host.scrollTop);
  let autoState: BarVisState = "shown";
  const applyAutoState = (mode: "sticky" | "flow"): void => {
    bar.dataset.wbHideMode = mode;
    if (autoState === "hidden") {
      if (mode === "flow") {
        const mt = Number.parseFloat(getComputedStyle(bar).marginTop) || 0;
        bar.style.setProperty("--wb-bar-pull", `${Math.ceil(bar.offsetHeight + mt)}px`);
      }
      bar.dataset.wbBarState = "hidden";
      bar.setAttribute("aria-hidden", "true");
      (bar as HTMLElement & { inert?: boolean }).inert = true;
    } else {
      bar.dataset.wbBarState = "shown";
      bar.removeAttribute("aria-hidden");
      (bar as HTMLElement & { inert?: boolean }).inert = false;
    }
  };
  const onAnyScroll = (evt: Event): void => {
    const t = evt.target;
    if (!(t instanceof HTMLElement)) return;
    const insideHost = t === host || host.contains(t);
    const aboveHost = t.contains(host);
    if (!insideHost && !aboveHost) return;
    const y = t.scrollTop;
    const prevY = lastYByScroller.get(t);
    if (prevY === undefined) {
      lastYByScroller.set(t, y);
      return;
    }
    const step = stepAutoHide(autoState, prevY, y);
    lastYByScroller.set(t, step.lastY);
    const mode: "sticky" | "flow" = t === host || aboveHost ? "sticky" : "flow";
    if (step.state !== autoState) {
      autoState = step.state;
      applyAutoState(mode);
    } else if (bar.dataset.wbHideMode !== mode) {
      bar.dataset.wbHideMode = mode;
    }
  };
  document.addEventListener("scroll", onAnyScroll, { capture: true, passive: true });
  const stopAutoHide = (): void => document.removeEventListener("scroll", onAnyScroll, { capture: true });

  let observer: MutationObserver | null = null;
  if (options.resilient) {
    observer = new MutationObserver(() => {
      if (!host.contains(bar)) {
        host.prepend(bar);
        if (autoState === "hidden") applyAutoState("flow");
      }
      if (listFocusEnabled) {
        ensureFocusBtn();
        if (focusOn) applyFocus(true);
      }
    });
    observer.observe(host, { childList: true, subtree: true });
  }
  const target = view as unknown as { onClose?: (...args: unknown[]) => unknown };
  const originalClose = target.onClose;
  target.onClose = async function patchedClose(this: unknown, ...args: unknown[]) {
    observer?.disconnect();
    stopAutoHide();
    return originalClose?.apply(this, args);
  };

  return bar;
}
