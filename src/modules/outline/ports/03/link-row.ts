/**
 * 链接体检两视图共用的行内容（2026-12-10）
 * ==========================================
 *
 * 为什么单独一页：标题链接健康度与无意义链接体检渲染的是同一种条目 ——
 * 「旧文字 → 改成什么」+「来自哪篇笔记第几行」。此前两份代码各写一遍
 * `diffSegments` / `basename` / 源位置行，连 diff 的截断规则都靠复制粘贴保持一致。
 *
 * 这里只放**纯内容填充**，骨架与几何仍归 `design/kit.ts` 的 `listRow()`
 * （行槽只许一套 active 实现的规矩见 design/slots.ts）。
 */
import { setIcon } from "obsidian";
import { makeKeyboardActivatable } from "./utils";

/** 去掉目录与 .md 后缀，只留可读的文件名 */
export function basename(p: string): string {
    const name = p.split("/").pop() ?? p;
    return name.replace(/\.md$/i, "");
}

export interface DiffSegments {
    oldSame: string;
    oldChanged: string;
    newSame: string;
    newChanged: string;
    tail: string;
}

/**
 * 行内 diff —— 只标真正不同的那一段，未变部分降到低对比。
 * 一眼看出「改了什么」，不再读两遍整句（261201）。
 */
export function diffSegments(oldText: string, newText: string): DiffSegments {
    const a = Array.from(oldText ?? "");
    const b = Array.from(newText ?? "");
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let endA = a.length;
    let endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
        endA--;
        endB--;
    }
    return {
        oldSame: a.slice(0, start).join(""),
        oldChanged: a.slice(start, endA).join(""),
        newSame: b.slice(0, start).join(""),
        newChanged: b.slice(start, endB).join(""),
        tail: a.slice(endA).join(""),
    };
}

function paint(host: HTMLElement, same: string, changed: string, tail: string): void {
    if (same) host.createSpan({ cls: "lh-diff-same", text: same });
    if (changed) host.createSpan({ cls: "lh-diff-hit", text: changed });
    if (tail) host.createSpan({ cls: "lh-diff-same", text: tail });
}

export interface RenameTitleSpec {
    /** 原文（旧锚点 / 现在的写法） */
    oldText: string;
    /** 改动后的文字；null = 没有可自动推断的改法 */
    newText: string | null;
    /** newText 为 null 时的占位话（「需要人工补文字」） */
    noneText: string;
    /** 点新文字要跳到哪里（不给则不可点） */
    onJump?: () => void;
    jumpTitle?: string;
}

/**
 * 填充行标题：「旧文字 →（图标箭头）新文字」，只给变化段上色。
 * 用 Lucide `arrow-right` 而不是文字箭头：图标是通用件的一致做法，且不会在
 * 字体切换时变成别的字形（用户明确要求不用 emoji / 文字符号当图标）。
 */
export function fillRenameTitle(host: HTMLElement, spec: RenameTitleSpec): void {
    const seg = diffSegments(spec.oldText, spec.newText ?? "");
    const oldEl = host.createSpan({ cls: "lrow-old" });
    paint(oldEl, seg.oldSame, seg.oldChanged, seg.tail);
    oldEl.title = spec.oldText;

    const arrow = host.createSpan({ cls: "lrow-arrow" });
    setIcon(arrow, "arrow-right");

    if (spec.newText === null) {
        host.createSpan({ cls: "lrow-new is-none", text: spec.noneText });
        return;
    }
    const newEl = host.createSpan({ cls: "lrow-new" });
    paint(newEl, seg.newSame, seg.newChanged, seg.tail);
    if (spec.onJump) {
        newEl.addClass("is-link");
        makeKeyboardActivatable(newEl, spec.jumpTitle ?? `跳转到 ${spec.newText}`);
        if (spec.jumpTitle) newEl.title = spec.jumpTitle;
        newEl.addEventListener("click", (ev: MouseEvent) => {
            ev.stopPropagation();
            spec.onJump?.();
        });
    }
}

export interface SourceSpec {
    path: string;
    /** 行号（0 基）；-1 = 只知道文件、不知道位置 */
    line: number;
    /** 行尾追加的小字（「打开原文」） */
    cta?: string;
    onClick?: () => void;
}

/**
 * 副行的来源段：「笔记名 · 第 N 行」。整段可点跳转（键盘也可达），
 * 不用 `<button>`：主题的灰条底会让它看起来像一颗动作按钮。
 */
export function fillSource(host: HTMLElement, spec: SourceSpec): HTMLElement {
    const loc = host.createSpan({ cls: "lrow-src" });
    const hasLine = spec.line >= 0;
    loc.title = hasLine
        ? `打开源笔记并定位到第 ${spec.line + 1} 行：${spec.path}`
        : `打开源笔记：${spec.path}`;
    const ico = loc.createSpan({ cls: "lrow-src-ico" });
    setIcon(ico, "file-text");
    loc.createSpan({ cls: "lrow-src-name", text: basename(spec.path) });
    if (hasLine) loc.createSpan({ cls: "lrow-src-line", text: `· 第 ${spec.line + 1} 行` });
    if (spec.cta) loc.createSpan({ cls: "lrow-src-cta", text: `· ${spec.cta}` });
    if (spec.onClick) {
        makeKeyboardActivatable(loc, hasLine ? `打开 ${basename(spec.path)} 第 ${spec.line + 1} 行` : `打开 ${basename(spec.path)}`);
        loc.addEventListener("click", (ev: MouseEvent) => {
            ev.stopPropagation();
            spec.onClick?.();
        });
    }
    return loc;
}
