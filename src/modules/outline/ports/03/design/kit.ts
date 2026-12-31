import { Menu, setIcon } from "obsidian";

/**
 * 03 超级大纲 · 可直接调用的通用件（design/kit）
 * ================================================
 *
 * 为什么要有这个文件
 * ----------------
 * `design/catalog.ts` 是一张**地图**（哪些类名属于通用层），但地图不会替人盖房子：
 * 实测 03 的视图里仍然手写 `cls: "hd-pill"` 二十余处、`cls: "hd-empty"` 二十余处，
 * 每一处都要自己记住 `data-tone` 的取值、图标挂哪一层、虚线/行内两种版式。
 * 记不住就会各写各的 —— 这正是「有些视图好看、有些发灰」的机制。
 *
 * 所以这一层把通用件做成**函数**：视图只填内容与状态，结构由这里出。
 * 约定：组件只换 `data-*` 变体，不新增类名；视图私有钩子走 `cls` 追加。
 *
 * 与 catalog.ts 的关系：catalog 负责"登记 + 机器校验"，kit 负责"调用入口"。
 * 新增通用件时两边一起改。
 */

/** 胶囊的状态色，一律映射到 `.hd-pill[data-tone]`（见 styles.css） */
export type KitTone = "neutral" | "pending" | "ok" | "danger" | "dup" | "faint";

export interface PillSpec {
    /** 文字。只有图标时留空 */
    text?: string;
    /** 状态色。省略 = 默认（中性描边） */
    tone?: KitTone;
    /** 图标名（Lucide）。给了图标又给了文字时，图标单独一层，避免 setIcon 清掉文字 */
    icon?: string;
    /** 图标那层 span 的类（个别视图要给图标单独定位时才用；默认 hd-pill__ico） */
    iconCls?: string;
    /** 悬停提示 */
    title?: string;
    /** 无障碍标签（图标胶囊没有文字时必须有） */
    ariaLabel?: string;
    /** 视图私有钩子类（如 hdbm-badge），只追加不改结构 */
    cls?: string;
}

function joinCls(base: string, extra?: string): string {
    const e = (extra ?? "").trim();
    return e ? `${base} ${e}` : base;
}

/**
 * 建一枚胶囊。
 *
 * ```ts
 * pill(row, "命中 387 次");
 * pill(row, { text: "待处理", tone: "pending" });
 * pill(row, { icon: "alert-triangle", tone: "danger", cls: "hdbm-badge" });
 * ```
 */
function chip(parent: HTMLElement, base: string, s: PillSpec): HTMLElement {
    const el = parent.createSpan({ cls: joinCls(base, s.cls) });
    if (s.tone) el.setAttribute("data-tone", s.tone);
    if (s.title) el.setAttribute("title", s.title);
    if (s.ariaLabel) el.setAttribute("aria-label", s.ariaLabel);
    if (s.icon) {
        if (s.text) {
            // 有文字：图标单独占一层（setIcon 会清空容器，混在一层会把文字冲掉）
            const ico = el.createSpan({ cls: s.iconCls ?? `${base}__ico` });
            setIcon(ico, s.icon);
            el.createSpan({ text: s.text });
        } else if (s.iconCls) {
            setIcon(el.createSpan({ cls: s.iconCls }), s.icon);
        } else {
            // 纯图标：svg 直接挂进容器，与旧代码 DOM 一致（`.hd-pill > svg` 有尺寸规则）
            setIcon(el, s.icon);
        }
    } else if (s.text) {
        el.setText(s.text);
    }
    return el;
}

/* ─────────── 四格指标带（批 30：从此只有这一处实现） ───────────
   以前三个视图各写一遍「四个数字 + 竖线」：类名两套（.hdd-stat / .hd-task-stats-item）、
   竖线两套（2px 留白 / 1px 通栏）、数字两个字号 —— 改一处永远改不全。
   现在建节点只在这里，视图只递数据与语义色调；几何、竖线、选中态、紧凑档
   全在 `.hdd-stat` 一族里定义，暗色与移动端也自动跟着走。 */
export interface StatTile {
    label: string;
    value: string | number;
    /** 语义色调 → 给数字着色（不是色条） */
    tone?: "neutral" | "blue" | "green" | "orange";
    /** 标签右侧小标记，如 ★5–6 */
    tag?: string;
    /** 数字下方一行注释 */
    caption?: string;
    ariaLabel?: string;
    title?: string;
    /** 该格代表的筛选值；与 spec.active 相等即 aria-pressed=true */
    filterValue?: string;
    onClick?: () => void;
}

export interface StatStripSpec {
    items: StatTile[];
    /** 整条当一块面板用（发丝 + 圆角 + 纸底） */
    boxed?: boolean;
    /** 盒装再抬一层阴影；只在需要和下方内容分层时用 */
    elevated?: boolean;
    /** 紧凑档：380 侧栏里横排，标签与数字同基线 */
    compact?: boolean;
    /** hero 档：单值强调（大数字 + 标签 + 右侧说明）。仍是指标带，只是换阅读顺序 */
    layout?: "hero";
    /** 当前选中的 filterValue */
    active?: string;
    /** 统一点击回调（单格没写 onClick 时用这个） */
    onPick?: (tile: StatTile) => void;
    /** 视图私有钩子类 */
    cls?: string;
}

/**
 * 数字 + 单位拆两段（2026-12-18 数字分权，豆包工作）。
 *
 * 指标带的 value 常见两种写法：纯数字（'12'）与数字带单位（'1.2k'、'38 篇'、'4.6w 字'）。
 * 原来整串塞进 .hdd-stat-num 一个 span 里，数字与单位同字号同色，几个指标并排时
 * 眼睛要先把单位从数字里剥出来。这里拆成 .wb-num（tabular 等宽）+ .wb-num-unit（0.92em），
 * 单位同时降一档墨色。没有单位时只输出数字段，DOM 与原来等价。
 */
function fillStatNum(el: HTMLElement, value: string | number): void {
    const text = String(value).trim();
    const m = /^([+-]?[\d.,]+[kKwW万千百]?)(.*)$/.exec(text);
    if (!m) {
        el.textContent = text;
        return;
    }
    el.createSpan({ cls: "wb-num", text: m[1] });
    const unit = m[2].trim();
    if (unit) el.createSpan({ cls: "wb-num-unit", text: unit });
}

export function statStrip(parent: HTMLElement, spec: StatStripSpec): HTMLElement {
    const wrap = parent.createDiv({ cls: joinCls("hdd-stat-strip", spec.cls) });
    if (spec.boxed) wrap.setAttribute("data-boxed", "");
    if (spec.elevated) wrap.setAttribute("data-elevated", "");
    if (spec.layout === "hero") wrap.setAttribute("data-layout", "hero");
    for (const t of spec.items) {
        const tile = wrap.createDiv({
            cls: joinCls("hdd-stat", t.tone && t.tone !== "neutral" ? `is-${t.tone}` : ""),
        });
        if (spec.compact) tile.setAttribute("data-size", "sm");
        // hero 的阅读顺序是「大数字 → 标签 → 右侧说明」，与四格档相反，分两路输出
        if (spec.layout === "hero") {
            fillStatNum(tile.createDiv({ cls: "hdd-stat-num" }), t.value);
            const heroTop = tile.createDiv({ cls: "hdd-stat-top" });
            heroTop.createSpan({ cls: "hdd-stat-label", text: t.label });
            if (t.tag) heroTop.createSpan({ cls: "hdd-stat-tag", text: t.tag });
            if (t.caption) tile.createDiv({ cls: "hdd-stat-cap", text: t.caption });
        } else {
            const top = tile.createDiv({ cls: "hdd-stat-top" });
            top.createSpan({ cls: "hdd-stat-label", text: t.label });
            if (t.tag) top.createSpan({ cls: "hdd-stat-tag", text: t.tag });
            fillStatNum(tile.createDiv({ cls: "hdd-stat-num" }), t.value);
            if (t.caption) tile.createDiv({ cls: "hdd-stat-cap", text: t.caption });
        }
        const pick = t.onClick ?? (spec.onPick ? () => spec.onPick?.(t) : undefined);
        if (pick) {
            tile.setAttribute("role", "button");
            tile.setAttribute("tabindex", "0");
            tile.addEventListener("click", () => pick());
            tile.addEventListener("keydown", (ev: KeyboardEvent) => {
                if (ev.key === "Enter" || ev.key === " ") {
                    ev.preventDefault();
                    pick();
                }
            });
        } else {
            tile.setAttribute("data-static", "true");
        }
        if (t.filterValue !== undefined && spec.active !== undefined) {
            tile.setAttribute("aria-pressed", String(spec.active === t.filterValue));
        }
        if (t.ariaLabel) tile.setAttribute("aria-label", t.ariaLabel);
        if (t.title) tile.setAttribute("title", t.title);
    }
    return wrap;
}

export function pill(parent: HTMLElement, spec: string | PillSpec): HTMLElement {
    return chip(parent, "hd-pill", typeof spec === "string" ? { text: spec } : spec);
}

/**
 * 建一枚徽标（胶囊的紧凑档：17px 高 / 4px 圆角 / fs-meta）。
 *
 * 与胶囊共用同一套 tone 语义，区别只在几何 —— 所以视图挑「胶囊还是徽标」是排版决定，
 * 不是配色决定：同一件事在两种尺寸上颜色一致。
 *
 * ```ts
 * badge(row, "H2");
 * badge(row, { text: "★5", tone: "neutral" });
 * badge(head, { icon: "alert-triangle", tone: "danger", cls: "lh-backup-badge" });
 * ```
 */
export function badge(parent: HTMLElement, spec: string | PillSpec): HTMLElement {
    return chip(parent, "hd-badge", typeof spec === "string" ? { text: spec } : spec);
}

export interface EmptyAction {
    label: string;
    onClick: () => void;
    title?: string;
    /** 按钮上的 Lucide 图标（可选）。给了图标，按钮内就是「图标 + 文字」 */
    icon?: string;
    /** 变体；多动作时缺省第一个为 primary、其余为 ghost（2026-12-31 空态三件套） */
    variant?: "primary" | "secondary" | "ghost";
}

export interface EmptySpec {
    /**
     * dashed：整屏空态（图标 + 标题 + 说明 + 一个出口）
     * inline：行内占位（一句话，撑一行高）
     */
    layout?: "dashed" | "inline";
    icon?: string;
    title: string;
    desc?: string;
    /** 出口动作。空态必须有出口，否则用户只能退出去 */
    action?: EmptyAction;
    /**
     * 多个出口（2026-12-31 空态三件套扩展）：主出口 + 次出口并成一排。
     * 与 action 同时给时以 actions 为准；收多排按钮前先给一个主动作。
     */
    actions?: EmptyAction[];
    cls?: string;
}

/**
 * 建一个空态。虚线版带出口按钮，行内版只占一行。
 *
 * ```ts
 * emptyState(listEl, {
 *   icon: "bookmark",
 *   title: "还没有收藏",
 *   desc: "把光标放到标题行 → 右键「收藏此大纲」",
 *   action: { label: "收藏当前光标处", onClick: () => this.addCurrent() },
 * });
 * emptyState(body, { layout: "inline", title: "没有识别到领域容器 H1。" });
 * ```
 */
export function emptyState(parent: HTMLElement, spec: EmptySpec): HTMLElement {
    const layout = spec.layout ?? "dashed";
    const box = parent.createDiv({ cls: joinCls("hd-empty", spec.cls), attr: { "data-layout": layout } });
    if (layout === "inline") {
        if (spec.icon) {
            const ico = box.createSpan({ cls: "hd-empty-ico" });
            setIcon(ico, spec.icon);
        }
        box.createSpan({ text: spec.title });
        return box;
    }
    if (spec.icon) setIcon(box.createDiv({ cls: "hd-empty-ico" }), spec.icon);
    box.createDiv({ cls: "hd-empty-title", text: spec.title });
    if (spec.desc) box.createDiv({ cls: "hd-empty-desc", text: spec.desc });
    const acts = spec.actions && spec.actions.length > 0 ? spec.actions : spec.action ? [spec.action] : [];
    if (acts.length > 0) {
        // 出口统一走 kit.btn：一屏只允许一颗 primary，其余是 ghost 次按钮
        const row = box.createDiv({ cls: "hd-empty-actions" });
        acts.forEach((a, idx) => {
            btn(row, {
                label: a.label,
                icon: a.icon,
                title: a.title,
                variant: a.variant ?? (idx === 0 ? "primary" : "ghost"),
                sm: true,
                onClick: (ev) => {
                    ev.stopPropagation();
                    a.onClick();
                },
            });
        });
    }
    return box;
}

export interface CardSpec {
    /** 视图私有钩子类 */
    cls?: string;
    /** content = 浮在底纸上的内容卡；sunken = 嵌在卡里的凹面块 */
    variant?: "content" | "sunken";
    /** 内距档：regular（默认 12）/ tight（8·12，密排的检测条目） */
    density?: "regular" | "tight";
    /** 排布：默认块级；stacked = 纵向流 + 4px 间距（卡内自带头/体两段时用） */
    layout?: "stacked";
    /** 整卡可点：给悬停反馈与手型，不改变材质 */
    interactive?: boolean;
}

/**
 * 建一张内容卡。材质（底/发丝/阴影）由 `.hd-card` + 令牌决定，视图不写颜色。
 *
 * 注意：卡只用于**异质**条目（统计块、说明块、可折叠卡）；
 * 连续同质的条目请直接用行骨架（`.hd-row` / `listRow()`），不要包卡。
 */
export function card(parent: HTMLElement, spec: CardSpec = {}): HTMLElement {
    const el = parent.createDiv({ cls: joinCls("hd-card", spec.cls) });
    if (spec.variant === "sunken") el.setAttribute("data-variant", "sunken");
    if (spec.density === "tight") el.setAttribute("data-density", "tight");
    if (spec.layout === "stacked") el.setAttribute("data-layout", "stacked");
    if (spec.interactive) el.setAttribute("data-interactive", "true");
    return el;
}

export interface GroupBoxSpec {
    /** 状态色调 → `data-tone`（renamed / ambiguous / lost / deadlink / …，CSS 按 tone 上色） */
    tone?: string;
    title: string;
    hint?: string;
    count?: number | string;
    /** 标题前的前置件（折叠箭头、类型图标） */
    before?: (head: HTMLElement) => void;
    /** 组头右侧动作（全选修复等） */
    action?: (head: HTMLElement) => void;
    /**
     * 组体排布变体（`data-variant`）：
     * · rows —— 组体收成满宽行流：内距清零、行间一条发丝线（网盘/目录式列表）；
     *   不给则沿用「卡片列表」档（组体内距 10·12、条目之间 6px 间隙）。
     */
    variant?: "rows";
    /** 语义键 → `data-key`（重绘后按它找回同一个分组，见 design/scroll-keep） */
    key?: string;
    cls?: string;
}

export interface GroupBoxHandle {
    el: HTMLElement;
    head: HTMLElement;
}

/**
 * 建一个分组（组头 + 组体）。批35：原先链接健康度与无意义链接各自手拼
 * `so-group` / `so-group__head` / `so-group__title` / `__hint` / `__count` 五处类名，
 * 现在建节点只在这里；状态色从 `is-*` 类改为 `data-tone`，视图只递语义值。
 */
export function groupBox(parent: HTMLElement, spec: GroupBoxSpec): GroupBoxHandle {
    const el = parent.createDiv({ cls: joinCls("so-group", spec.cls) });
    if (spec.tone) el.setAttribute("data-tone", spec.tone);
    if (spec.variant) el.setAttribute("data-variant", spec.variant);
    if (spec.key) el.setAttribute("data-key", spec.key);
    const head = el.createDiv({ cls: "so-group__head" });
    spec.before?.(head);
    head.createSpan({ cls: "so-group__title", text: spec.title });
    // 计数紧跟标题（「马戎 6 篇」），说明文字负责占满剩余宽度并省略 ——
    // 计数放到说明后面会被挤到最右、和批量动作叠在一起，读起来像动作的附属。
    if (spec.count !== undefined) head.createSpan({ cls: "so-group__count", text: String(spec.count) });
    if (spec.hint) head.createSpan({ cls: "so-group__hint", text: spec.hint });
    spec.action?.(head);
    return { el, head };
}

/** 组体（条目挂这里）。 */
export function groupBody(box: GroupBoxHandle): HTMLElement {
    return box.el.createDiv({ cls: "so-group__body" });
}

/** 组头里的提示文字（也用于卡片头部的「需人工」这类小字）。 */
export function groupHint(parent: HTMLElement, text: string): HTMLElement {
    return parent.createSpan({ cls: "so-group__hint", text });
}

/** 组头右侧的批量动作按钮（全选 / 全不选）。 */
export function groupBulk(head: HTMLElement, label: string, onClick: () => void): HTMLButtonElement {
    const btn = head.createEl("button", { cls: "so-group__bulk", text: label });
    btn.addEventListener("click", (e) => {
        e.stopPropagation();
        onClick();
    });
    return btn;
}

/**
 * 建一行列表骨架。行高 / 内距 / 圆角全部来自 `--hd-row-*` 令牌，
 * 触屏档（44px）由 `body.is-mobile` 自动切换，视图不用管。
 */
export function row(parent: HTMLElement, spec: { cls?: string; clickable?: boolean; title?: string; key?: string } = {}): HTMLElement {
    const el = parent.createDiv({ cls: joinCls("hd-row", spec.cls) });
    if (spec.title) el.setAttribute("title", spec.title);
    // `data-key`：语义键，供 design/scroll-keep 在整表重绘后把视口钉回同一条
    if (spec.key) el.setAttribute("data-key", spec.key);
    if (spec.clickable) {
        el.setAttribute("tabindex", "0");
        el.setAttribute("role", "button");
    }
    return el;
}

/* ─────────── 列表行骨架（单层级「标题 + 副行 + 右槽」） ───────────
   2026-12-10：链接体检的两个视图此前每条问题包一张 `.hd-card`（头段 + 两行对照 + 判据
   四行），一屏放不下 8 条，且卡与卡之间 6px 间隙把列表读成了「一叠卡片」。
   参考「分组卡 + 行」的目录式列表后收敛成这个骨架：

     ┌ 组头（折叠钮 · 类型图标 · 名称 · 计数）──────────────┐
     │ 标题（双行截断，可放 diff 片段）          [右槽控件] │
     │ 副行（来源 · 行号 · 判据入口）                       │
     │ 详情行（默认隐藏，点判据才展开）                      │
     └──────────────────────────────────────────────────┘

   行间只有一条发丝线、不包卡：连续同质条目就该是行，卡片留给异质内容块。
   骨架只出槽位，标题里的 diff / 图标由调用方填（见 link-row.ts）。
*/
export interface ListRowSpec {
    /** 语义色调 → `data-tone`（CSS 按状态给标题/标记上色） */
    tone?: string;
    /** 视图私有钩子类 */
    cls?: string;
    title?: string;
    /** 语义键 → `data-key`（重绘后按它找回同一条，见 design/scroll-keep） */
    key?: string;
}

export interface ListRowHandle {
    row: HTMLElement;
    main: HTMLElement;
    title: HTMLElement;
    sub: HTMLElement;
    slot: HTMLElement;
    /** 详情行（默认隐藏；`.is-open` 才显示） */
    detail: HTMLElement;
}

export function listRow(parent: HTMLElement, spec: ListRowSpec = {}): ListRowHandle {
    const el = row(parent, { cls: joinCls("lrow", spec.cls), title: spec.title, key: spec.key });
    if (spec.tone) el.setAttribute("data-tone", spec.tone);
    const main = el.createDiv({ cls: "hd-row-main" });
    const title = main.createDiv({ cls: "hd-row-title hd-row-title--clamp" });
    const sub = main.createDiv({ cls: "hd-row-sub" });
    const detail = main.createDiv({ cls: "lrow-detail" });
    const slot = el.createDiv({ cls: "hd-slot" });
    return { row: el, main, title, sub, slot, detail };
}

/**
 * 给**已由别处建好的节点**盖上行内标记档（`.hd-badge` + `data-size="inline"` + `data-tone`）。
 *
 * 为什么需要它：CodeMirror 的 WidgetType 与 MarkdownPostProcessor 只交出「一个现成元素」，
 * 没有父容器可传，`badge()` 那种"父节点 + 规格"的签名用不上。这里只盖章，不建节点。
 *
 * 行内档的几何（高度交还行高、字号 .72em 跟标题缩放）在 styles.css 里，
 * 视图侧仍然不许自己写尺寸。
 */
export function markInline(el: HTMLElement, tone: KitTone = "dup"): HTMLElement {
    el.classList.add("hd-badge");
    el.setAttribute("data-size", "inline");
    el.setAttribute("data-tone", tone);
    return el;
}

/**
 * 通用按钮（批44）：`.hd-btn` 此前是**半通用件** —— 槽里登记了、图上有，却没有构造函数，
 * 于是 folder-outline 2 处、duplicate-browser 12 处各写一遍类名，
 * 4 种变体 × 2 个尺寸散在调用点里。B10 每次都把它们报成 flag，最后变成噪音。
 *
 * 约定：
 * · 变体走 `variant`，不在调用点拼 `hd-btn--xxx`；
 * · 一屏只允许一颗 `primary`；
 * · 有 `title` 就以它为 aria-label（图标按钮必须有），只有 label 时用 label 兜底。
 */
export interface BtnSpec {
    /** 按钮文字。只有图标时留空 */
    label?: string;
    /** Lucide 图标名 */
    icon?: string;
    /** 悬停提示，同时作为 aria-label */
    title?: string;
    variant?: "primary" | "secondary" | "ghost" | "danger";
    /** 小一号（22px） */
    sm?: boolean;
    /** 开关态 */
    on?: boolean;
    disabled?: boolean;
    cls?: string;
    onClick?: (ev: MouseEvent) => void;
}

export function btn(parent: HTMLElement, spec: BtnSpec | string): HTMLButtonElement {
    const s: BtnSpec = typeof spec === "string" ? { label: spec } : spec;
    const cls = [
        "hd-btn",
        s.variant ? `hd-btn--${s.variant}` : "",
        s.sm ? "hd-btn--sm" : "",
        s.on ? "is-on" : "",
        s.cls ?? "",
    ]
        .filter(Boolean)
        .join(" ");
    const el = parent.createEl("button", { cls });
    const aria = s.title ?? s.label;
    if (aria) el.setAttribute("aria-label", aria);
    if (s.title) el.title = s.title;
    if (s.disabled) el.disabled = true;
    if (s.icon) {
        const ico = el.createSpan({ cls: "hd-btn-ico" });
        setIcon(ico, s.icon);
    }
    if (s.label) el.createSpan({ cls: "hd-btn-label", text: s.label });
    if (s.onClick) el.addEventListener("click", (ev: MouseEvent) => s.onClick?.(ev));
    return el;
}

/**
 * 双生视图 · 模式钮（批46，替掉批44 的三段常显分段）
 * ==================================================
 * 用户对批44 的实测反馈：「不是收敛为一个大按钮，而是一次只显示作者/领域/日期」，
 * 并且「目前的分段控件并不特殊，也许可以加下划线」。
 *
 * 所以形态从「三段并排的格子」改成**一颗**：
 * · 只显示当前值的文字（「按作者」），右侧贴一枚 9px 折角，表示可换；
 * · 下划线就是「当前口径」的语法（页签语法），不是动作按钮的语法；
 * · 点开用 Menu 列出其余模式，当前项打勾 —— 一屏永远只有一颗、约 64px 宽，
 *   不再吃掉卡头里标题的位置（批44 三段占 132px，把「作者汇总」挤成了「作」）。
 */
export interface ModeItem {
    id: string;
    label: string;
    hint?: string;
    /** 该项的计数（双生视图的两个页签各算各的，绝不合并成一个总数） */
    count?: number;
}

export interface ModeSwitchSpec {
    /** 整组语义，如「分组口径」「大纲范围」 */
    ariaLabel: string;
    items: ModeItem[];
    value: string;
    onChange: (id: string) => void;
}

export function modeSwitch(spec: ModeSwitchSpec): HTMLButtonElement {
    const current = spec.items.find((i) => i.id === spec.value) ?? spec.items[0];
    const el = document.createElement("button");
    el.className = "hd-mode";
    el.type = "button";
    el.setAttribute("aria-haspopup", "menu");
    el.setAttribute("aria-label", `${spec.ariaLabel}：${current?.label ?? ""}（点击切换）`);
    el.title = `${spec.ariaLabel}：${current?.label ?? ""}（点击切换）`;
    const label = document.createElement("span");
    label.className = "hd-mode-label";
    label.textContent = current?.label ?? "";
    el.appendChild(label);
    if (current && current.count !== undefined) {
        const n = document.createElement("span");
        n.className = "hd-mode-count";
        n.textContent = String(current.count);
        el.appendChild(n);
    }
    const cg = document.createElement("span");
    cg.className = "hd-mode-cg";
    setIcon(cg, "chevron-down");
    el.appendChild(cg);

    el.addEventListener("click", (ev: MouseEvent) => {
        ev.stopPropagation();
        const menu = new Menu();
        for (const item of spec.items) {
            menu.addItem((mi) => {
                mi.setTitle(
                    item.count !== undefined ? `${item.label}（${item.count}）` : item.label
                )
                    .setChecked(item.id === spec.value)
                    .onClick(() => {
                        if (item.id === spec.value) return;
                        spec.onChange(item.id);
                    });
            });
        }
        menu.showAtMouseEvent(ev);
    });
    return el;
}

/* ── 分段控件（2026-12-10 批47）──
   用户口径：双模式 / 页签这类**互斥模式**要做成「切换」（分段），
   不是一颗写着当前值的下拉按钮 —— 下拉把「另一侧长什么样」藏起来了。 */
export interface SegmentedSpec {
    items: { id: string; label: string; count?: number; title?: string }[];
    value: string;
    onChange: (id: string) => void;
    ariaLabel?: string;
    cls?: string;
}

export function segmented(parent: HTMLElement | null, spec: SegmentedSpec): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = joinCls("hd-seg hd-seg--inline", spec.cls);
    if (parent) parent.appendChild(wrap);
    wrap.setAttribute("role", "tablist");
    if (spec.ariaLabel) wrap.setAttribute("aria-label", spec.ariaLabel);
    for (const it of spec.items) {
        const on = it.id === spec.value;
        const b = wrap.createEl("button", {
            cls: "hd-seg-btn" + (on ? " is-active" : ""),
        });
        b.type = "button";
        b.setAttribute("role", "tab");
        b.setAttribute("aria-selected", String(on));
        b.setAttribute("aria-pressed", String(on));
        b.createSpan({ cls: "hd-seg-label", text: it.label });
        if (it.count !== undefined) b.createSpan({ cls: "hd-seg-count", text: String(it.count) });
        if (it.title) b.title = it.title;
        b.addEventListener("click", (e) => {
            e.stopPropagation();
            if (!on) spec.onChange(it.id);
        });
    }
    return wrap;
}
