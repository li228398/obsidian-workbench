/**
 * ds.ts · 设计系统唯一入口（2026-12-08 建立）
 *
 * 为什么要有这个文件：
 *   00-ds.css 只是规则，光有规则没人用 —— 之前 ds-group 在 TS 里引用 0 次，
 *   就是因为「用不用」全靠人记得手写类名。这里把组件做成函数，
 *   让「拼接」变成调函数，而不是靠记忆。
 *
 * 纪律：
 *   1. 视图里不许再手写 ds-* 类名、不许写内联 font-size / border-radius / background。
 *   2. 想要新外观 → 加变体（data-*）或加令牌，不许在视图里覆盖。
 *   3. shim 类（OBD_SHIM_*）是迁移期临时胶水，迁移完必须删，见每处注释的退出条件。
 */

import { setIcon } from "obsidian";

/* ---------------- 枚举：唯一合法的取值集合 ---------------- */

export type GroupShape = "card" | "flat" | "rail";
export type GroupState = "default" | "collapsed";
export type BtnIntent = "primary" | "ghost" | "icon" | "default";
export type BtnSize = "sm" | "md";
export type ItemLevel = 1 | 2 | 3;
export type TimelineDensity = "roomy" | "compact";

/* 迁移期 shim：旧类名挂在同一个元素上，让旧 CSS 仍能命中。
   退出条件（完成即删）：
     1) obd.css 里对应的 .vc-obd-group / .vc-obd-tl-src 卡片规则全部删除；
     2) 实机验收一轮视觉无差；
     3) 全库 grep 该 shim 常量为 0。 */
export const OBD_SHIM_GROUP = "vc-obd-group";
export const OBD_SHIM_TL_SRC = "vc-obd-tl-src";

/* ---------------- 工厂 ---------------- */

export interface GroupOptions {
    /** 形态：一组一张卡 / 无卡发丝线 / 竖轨贯穿 */
    shape?: GroupShape;
    state?: GroupState;
    /** 迁移期：传旧类名，让旧 CSS 命中；迁移完不传 */
    shim?: string;
    /** 额外类名（只用于视图定位，不用于外观） */
    cls?: string;
}

/** 分组卡根节点 */
export function dsGroup(parent: HTMLElement, opts: GroupOptions = {}): HTMLElement {
    const cls = ["ds-group", opts.shim, opts.cls].filter(Boolean).join(" ");
    const el = parent.createDiv({
        cls,
        attr: {
            "data-shape": opts.shape ?? "card",
            "data-state": opts.state ?? "default",
        },
    });
    return el;
}

export function dsGroupHead(group: HTMLElement): HTMLElement {
    return group.createDiv({ cls: "ds-group__head" });
}

export function dsGroupTitle(parent: HTMLElement, text: string): HTMLElement {
    const el = parent.createSpan({ cls: "ds-group__title" });
    el.setText(text);
    return el;
}

export function dsGroupMeta(parent: HTMLElement, text: string): HTMLElement {
    const el = parent.createSpan({ cls: "ds-group__meta" });
    el.setText(text);
    return el;
}

export function dsGroupBody(group: HTMLElement): HTMLElement {
    return group.createDiv({ cls: "ds-group__body" });
}

export interface BtnOptions {
    intent?: BtnIntent;
    size?: BtnSize;
    /** lucide 图标名；传了就用图标当内容 */
    icon?: string;
    /** 纯文本标签；与 icon 同时传 = 图标+文字 */
    label?: string;
    title?: string;
    onClick?: (ev: MouseEvent) => void;
}

/** 按钮：1 个基类 + intent/size 两维，替代此前 107 个各写一套的按钮类 */
export function dsBtn(parent: HTMLElement, opts: BtnOptions = {}): HTMLElement {
    const el = parent.createEl("button", {
        cls: "ds-btn",
        attr: {
            "data-intent": opts.intent ?? "default",
            "data-size": opts.size ?? "md",
        },
    });
    if (opts.title) {
        el.setAttribute("aria-label", opts.title);
        el.setAttribute("title", opts.title);
    }
    if (opts.icon) {
        const i = el.createSpan({ cls: "ds-btn__icon" });
        setIcon(i, opts.icon);
    }
    if (opts.label) {
        const s = el.createSpan({ cls: "ds-btn__label" });
        s.setText(opts.label);
    }
    if (opts.onClick) el.addEventListener("click", opts.onClick);
    return el;
}

export function dsInput(parent: HTMLElement, placeholder: string): HTMLInputElement {
    const el = parent.createEl("input", { cls: "ds-input", attr: { type: "text" } });
    el.placeholder = placeholder;
    return el;
}

/** 条目：level 走 data 属性，不靠 H1-H3 标签自带字号 */
export function dsItem(parent: HTMLElement, level: ItemLevel = 1, cls?: string): HTMLElement {
    return parent.createDiv({
        cls: ["ds-item", cls].filter(Boolean).join(" "),
        attr: { "data-level": String(level) },
    });
}

/** 时间簇：时间 + 统计 + 换行体 */
export function dsTimeline(parent: HTMLElement, density: TimelineDensity = "roomy"): {
    root: HTMLElement;
    time: HTMLElement;
    count: HTMLElement;
    body: HTMLElement;
} {
    const root = parent.createDiv({
        cls: "ds-timeline",
        attr: { "data-density": density },
    });
    const time = root.createSpan({ cls: "ds-timeline__time" });
    const count = root.createSpan({ cls: "ds-timeline__count" });
    const body = root.createDiv({ cls: "ds-timeline__body" });
    return { root, time, count, body };
}
