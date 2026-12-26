// 大纲看板 · 大纲属性（类型 / 主题 / 状态）交互区（2026-12-26 从 outline-board-view.ts 拆出）
// 只搬代码不改行为：右键菜单、属性徽标、筛选菜单与标签文案独立成模块，视图只负责传状态与重绘。

import { Menu, type App } from "obsidian";
import type { BoardHeading } from "./outline-board-data";
import { readOutlineAttr } from "./outline-attr-model";
import {
    getOutlineAttr,
    OUTLINE_ATTR_KINDS,
    OUTLINE_ATTR_STATUSES,
    type OutlineAttrFilter,
} from "./outline-attrs";
import type { OutlineAttrsStore } from "./outline-attrs-store";
import { promptText } from "./bookmark-view";
import { badge } from "./design/kit";

export type OutlineHeadingAttrAction = "toggle-irrelevant" | number | null;
export type OutlineHeadingAttrPatch = { kind?: string; topic?: string; status?: string };

export interface OutlineAttrMenuHost {
    app: App;
    store: OutlineAttrsStore | null;
    nthOfHeading(h: BoardHeading): number;
    setAttr(h: BoardHeading, patch: OutlineHeadingAttrPatch): void;
    mutate(h: BoardHeading, action: OutlineHeadingAttrAction): void;
}

/** 筛选按钮文案：未筛选显示「属性筛选」，已筛选显示当前条件或「已标」。 */
export function outlineAttrFilterText(f: OutlineAttrFilter): string {
    const active = !!(f.kind || f.topic || f.status || f.any);
    if (!active) return "属性筛选";
    return `属性：${[f.kind, f.topic, f.status].filter(Boolean).join("/") || "已标"}`;
}

/** 顶部筛选条的「属性筛选」右键/点击菜单。 */
export function openOutlineAttrFilterMenu(
    app: App,
    ev: MouseEvent,
    f: OutlineAttrFilter,
    onApply: (next: OutlineAttrFilter) => void,
): void {
    const menu = new Menu();
    for (const k of OUTLINE_ATTR_KINDS) {
        menu.addItem((i) =>
            i.setTitle(`类型：${k}${f.kind === k ? "  ✓" : ""}`).onClick(() => {
                const next: OutlineAttrFilter = { ...f };
                if (f.kind === k) delete next.kind;
                else next.kind = k;
                delete next.any;
                onApply(next);
            })
        );
    }
    menu.addSeparator();
    for (const s of OUTLINE_ATTR_STATUSES) {
        menu.addItem((i) =>
            i.setTitle(`状态：${s}${f.status === s ? "  ✓" : ""}`).onClick(() => {
                const next: OutlineAttrFilter = { ...f };
                if (f.status === s) delete next.status;
                else next.status = s;
                delete next.any;
                onApply(next);
            })
        );
    }
    menu.addSeparator();
    menu.addItem((i) =>
        i.setTitle(`主题：${f.topic ? `${f.topic}（点击输入新主题）` : "输入关键词筛选"}`)
            .setIcon("search")
            .onClick(() => {
                void promptText(app, "按主题筛选", "输入主题关键词（留空清除）", f.topic || "").then((v) => {
                    if (v === null) return;
                    const t = v.trim();
                    const next: OutlineAttrFilter = { ...f };
                    if (t) next.topic = t;
                    else delete next.topic;
                    delete next.any;
                    onApply(next);
                });
            })
    );
    menu.addItem((i) =>
        i.setTitle(`只看已标属性${f.any ? "  ✓" : ""}`).setIcon("tag").onClick(() => {
            onApply(f.any ? {} : { any: true });
        })
    );
    menu.addItem((i) =>
        i.setTitle("清除属性筛选").setIcon("eraser").onClick(() => {
            onApply({});
        })
    );
    menu.showAtMouseEvent(ev);
}

/** 单条大纲右键菜单：评分 / 不相关（改标题行尾）+ 类型 / 主题 / 状态（sidecar 属性，不写标题）。 */
export function openOutlineHeadingAttrMenu(host: OutlineAttrMenuHost, ev: MouseEvent, h: BoardHeading): void {
    ev.preventDefault();
    ev.stopPropagation();
    const attr = readOutlineAttr(h.title);
    const menu = new Menu();
    menu.addItem((i) =>
        i.setTitle(attr.irrelevant ? "取消「不相关」" : "标为不相关（不计入文档分）")
            .setIcon(attr.irrelevant ? "eye" : "eye-off")
            .onClick(() => host.mutate(h, "toggle-irrelevant"))
    );
    menu.addSeparator();
    for (let s = 1; s <= 6; s++) {
        menu.addItem((i) =>
            i.setTitle(`${s} 分${attr.score === s ? "  ✓" : ""}`)
                .setIcon(attr.score === s ? "check" : "dot")
                .onClick(() => host.mutate(h, s))
        );
    }
    if (attr.score !== null) {
        menu.addItem((i) =>
            i.setTitle("清除人工评分").setIcon("eraser").onClick(() => host.mutate(h, null))
        );
    }
    // P1：类型 / 主题 / 状态（sidecar 属性，不写标题）
    menu.addSeparator();
    const store = host.store;
    if (!store) {
        // 属性表尚未加载完：禁用属性段，避免误以为已写入
        menu.addItem((i) => i.setTitle("属性表加载中…").setIcon("loader").setDisabled(true));
    }
    const nth = host.nthOfHeading(h);
    const rec = store ? getOutlineAttr(store.getData(), h.filePath, h.title, nth) : undefined;
    for (const k of OUTLINE_ATTR_KINDS) {
        menu.addItem((i) =>
            i.setTitle(`类型：${k}${rec?.kind === k ? "  ✓" : ""}`).onClick(() =>
                host.setAttr(h, { kind: rec?.kind === k ? "" : k })
            )
        );
    }
    menu.addItem((i) =>
        i.setTitle(`主题：${rec?.topic ?? "未设置"}（点击编辑）`).setIcon("pencil").onClick(() => {
            void promptText(host.app, "设置大纲主题", "输入主题（留空清除）", rec?.topic || "").then((v) => {
                if (v === null) return;
                host.setAttr(h, { topic: v.trim() });
            });
        })
    );
    for (const s of OUTLINE_ATTR_STATUSES) {
        menu.addItem((i) =>
            i.setTitle(`状态：${s}${rec?.status === s ? "  ✓" : ""}`).onClick(() =>
                host.setAttr(h, { status: rec?.status === s ? "" : s })
            )
        );
    }
    if (rec && (rec.kind || rec.topic || rec.status)) {
        menu.addItem((i) =>
            i.setTitle("清除全部属性").setIcon("eraser").onClick(() =>
                host.setAttr(h, { kind: "", topic: "", status: "" })
            )
        );
    }
    menu.showAtMouseEvent(ev);
}

/** P1 属性徽标：把 sidecar 的类型 / 主题 / 状态直接标在看板行内（有才显示，不制造空徽标）。 */
export function appendOutlineAttrBadges(
    row: HTMLElement,
    store: OutlineAttrsStore | null,
    h: BoardHeading,
    nth: number,
): void {
    // 上手成本：右键菜单是隐藏入口，行悬停给一句可发现提示
    if (!row.getAttribute("title")) {
        row.setAttribute("title", "右键设置评分 / 不相关 / 类型 / 主题 / 状态");
    }
    if (!store) return;
    const rec = getOutlineAttr(store.getData(), h.filePath, h.title, nth);
    if (!rec) return;
    if (rec.kind) badge(row, { text: rec.kind, tone: "neutral", title: "大纲类型" });
    if (rec.topic) badge(row, { text: `#${rec.topic}`, tone: "neutral", title: "大纲主题" });
    if (rec.status) {
        const tone = rec.status === "已完成" ? "ok" : rec.status === "待办" || rec.status === "进行中" ? "pending" : "neutral";
        badge(row, { text: rec.status, tone, title: "大纲状态" });
    }
}