/**
 * 重绘后把视口钉在「用户正在看的那一条」上（design/scroll-keep）
 * ================================================================
 *
 * 现象（2026-12-11 用户反馈，并明确说「这个在别的视图也很容易出现」）：
 * 列表整块重绘（展开分组 / 显示全部 / 指认 / 筛选）之后，上方内容高度变了，
 * 但视图只还原 `scrollTop` 这个**数字** —— 数字没变、画面全变了，
 * 用户「刚才看到的那一条」被挤到别处，得重新找。高度越不齐的列表越明显。
 *
 * 已有正解在 `author-summary-view.toggleGroup()`：记点击那张卡相对视口的偏移，
 * 重绘后按同一偏移还原。本模块把那套做法抽成公共件，避免每个视图再写一遍
 * （也避免写歪成「记住元素引用」——重绘会销毁节点，引用必失效）。
 *
 * 为什么用 `data-key` 而不是元素引用：只有**语义键**能跨重绘对上同一条。
 * 键由视图给（`listRow({ key })` / `groupBox({ key })`），本模块只认属性、不认结构。
 *
 * 用法：
 * ```ts
 * const anchor = captureAnchor(root);      // 重绘前
 * root.empty(); rebuild();                 // 随便重建
 * restoreAnchor(root, anchor);             // 重绘后
 * // 或一行：
 * keepAnchor(root, () => this.render());
 * ```
 */

export interface ScrollAnchor {
    /** 锚点节点的 `data-key` */
    key: string;
    /** 锚点节点顶边相对滚动容器视口顶的偏移（像素，可为负 = 被裁掉一截） */
    offset: number;
    /**
     * 记下时的滚动容器本身。
     *
     * 为什么不重绘后再找一次：折叠之后内容变短，`scrollHeight > clientHeight` 可能不再成立，
     * 再解析会返回 null → 不还原 → 画面照样跳。滚动器是渲染根的**祖先**，跨重绘存活，
     * 直接留着引用最稳（失效时再退回重解析）。
     */
    scroller: HTMLElement | null;
}

const KEY_ATTR = "data-key";

/**
 * 从某个节点往上找**真正在滚**的容器。
 *
 * 为什么不能假定就是传进来的那个：合并视图里 `root` 是外壳给的内层，
 * 滚动发生在 `.vc-shell-scroll` 或平台 `.view-content` 上；假定错了，
 * `scrollTop` 永远是 0，还原就成了空操作（旧代码就是这个坑）。
 */
export function resolveScroller(from: HTMLElement | null): HTMLElement | null {
    let el: HTMLElement | null = from;
    while (el) {
        const oy = getComputedStyle(el).overflowY;
        const scrollable = oy === "auto" || oy === "scroll" || oy === "overlay";
        if (scrollable && el.scrollHeight > el.clientHeight + 1) return el;
        el = el.parentElement;
    }
    return null;
}

/**
 * 在候选几何里挑「第一条与视口相交的」。
 * 抽成纯函数是为了能在无布局环境（测试）里验算，不依赖真实 DOM 尺寸。
 */
export function pickFirstVisible(
    boxes: Array<{ top: number; bottom: number; height: number }>,
    viewportTop: number
): number {
    for (let i = 0; i < boxes.length; i++) {
        const b = boxes[i];
        if (b.height <= 0) continue;
        if (b.bottom > viewportTop + 1) return i;
    }
    return -1;
}

/** 记下当前视口顶部第一条带键的节点。 */
export function captureAnchor(from: HTMLElement | null, keyAttr = KEY_ATTR): ScrollAnchor | null {
    const sc = resolveScroller(from);
    if (!sc) return null;
    const nodes = Array.from(sc.querySelectorAll<HTMLElement>(`[${keyAttr}]`)).filter(
        (n) => !!n.getAttribute(keyAttr)
    );
    if (nodes.length === 0) return null;
    const viewportTop = sc.getBoundingClientRect().top;
    const boxes = nodes.map((n) => {
        const r = n.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, height: r.height };
    });
    const idx = pickFirstVisible(boxes, viewportTop);
    if (idx < 0) return null;
    const key = nodes[idx].getAttribute(keyAttr);
    if (!key) return null;
    return { key, offset: boxes[idx].top - viewportTop, scroller: sc };
}

/** 重绘后按同一键、同一偏移把视口校回去。找不到该键就什么都不做（别乱滚）。 */
export function restoreAnchor(from: HTMLElement | null, anchor: ScrollAnchor | null, keyAttr = KEY_ATTR): void {
    if (!anchor) return;
    const remembered = anchor.scroller;
    const sc = remembered && remembered.isConnected ? remembered : resolveScroller(from);
    if (!sc) return;
    let target: HTMLElement | null = null;
    for (const node of Array.from(sc.querySelectorAll<HTMLElement>(`[${keyAttr}]`))) {
        if (node.getAttribute(keyAttr) === anchor.key) {
            target = node;
            break;
        }
    }
    if (!target) return;
    const delta = target.getBoundingClientRect().top - sc.getBoundingClientRect().top - anchor.offset;
    if (Math.abs(delta) < 0.5) return;
    sc.scrollTop += delta;
}

/** 记 → 重建 → 还原，一次包好。 */
export function keepAnchor<T>(from: HTMLElement | null, run: () => T, keyAttr = KEY_ATTR): T {
    const anchor = captureAnchor(from, keyAttr);
    const out = run();
    restoreAnchor(from, anchor, keyAttr);
    return out;
}
