/**
 * 分段控件（双生视图切换）· 与框架无关的参考实现
 * ------------------------------------------------------------
 * 真源：超级大纲 `src/design/kit.ts` 的 `segment()` / `setSegmentValue()`（批 44）。
 * 这里只用原生 DOM，React / 原生 / Obsidian 三处都能直接抄。
 * 配套样式：`snippets/40-segmented-control.css`。判定与禁忌见 `01-经验` 第七章。
 */

export interface SegItem {
    id: string;
    label: string;
    title?: string;
}

export interface SegSpec {
    ariaLabel: string;
    items: SegItem[];
    value: string;
    /** true = 卡头紧凑档（.hd-seg--inline）；false = 铺满工具条 */
    inline?: boolean;
    cls?: string;
    onChange: (id: string) => void;
}

export function segment(spec: SegSpec): HTMLElement {
    const group = document.createElement("div");
    group.className = ["hd-seg", spec.inline === false ? "" : "hd-seg--inline", spec.cls ?? ""]
        .filter(Boolean)
        .join(" ");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", spec.ariaLabel);

    for (const item of spec.items) {
        const b = document.createElement("button");
        b.className = "hd-seg-btn";
        b.type = "button";
        b.dataset.segId = item.id;
        b.textContent = item.label;
        if (item.title) b.title = item.title;
        const on = item.id === spec.value;
        b.setAttribute("aria-pressed", String(on));
        if (on) b.classList.add("is-active");
        b.addEventListener("click", () => spec.onChange(item.id));
        group.appendChild(b);
    }
    return group;
}

/** 只换值不重建 DOM（保住键盘焦点）；列表重排后调它刷新反白段 */
export function setSegmentValue(group: HTMLElement, value: string): void {
    for (const b of Array.from(group.querySelectorAll<HTMLButtonElement>(".hd-seg-btn"))) {
        const on = b.dataset.segId === value;
        b.setAttribute("aria-pressed", String(on));
        b.classList.toggle("is-active", on);
    }
}
