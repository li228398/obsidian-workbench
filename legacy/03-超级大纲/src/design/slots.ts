/**
 * 03 超级大纲 · 语义槽账本（同一个「槽」只许一套活实现）
 * ==========================================================
 *
 * 为什么要有这一页
 * ----------------
 * 2026-12-09 实测，用户说的「第一个视图通用化，第二个视图又开始各弄各的」是可数的：
 *   · 13 个 `*-view.ts` 里，只有 7 个 import 了 `design/kit`，另外 6 个一件没用；
 *   · 同一个「卡片」槽有两套都活着的实现：`.hd-card`（17746 行）与 `.so-card`（15184 行）；
 *   · 同一个「行」槽也是两套：`.hd-row`（15999）与 `.so-row`（7223）；
 *   · 变体先造备用：`hd-btn--lg` 全仓 0 引用（批34 已删）；`--ds-sp-lg` 是文档里的幽灵令牌（CSS 从未定义）；
 *     `--ds-sp-5/6` 实测被 `.hd-empty` 使用，是活令牌 —— 上一版把它们记成死件是错的。
 *
 * 症结不在「有没有地图」（catalog.ts 有），而在**地图只登记类名、不登记槽位**：
 * `.hd-card` 和 `.so-card` 都是合法登记项，于是两套都能长，谁也不报错。
 * 所以这里补的是「槽」这一层：一个语义位置只允许一套 active 实现，
 * 第二套出现时，必须当批收编（改成 `data-*` 变体）或明确标 retire。
 *
 * 规矩
 * ----
 * 1. 新视图开工先查本表：需要的槽有 active 实现就直接调，不许新拼一套。
 * 2. 要加变体 → 走 `variants` 声明（`data-*` 值），不新开族名。
 * 3. 一个槽出现两套 active → 闸门红，收编信息写进 30 号台账。
 * 4. `reserved` 必须能回答「什么时候用」，答不上来就不许登记（先造备用 = 未来的死编码）。
 */

export interface SlotImpl {
    /** 类名根（不带 `--` 变体与 `__` 槽位） */
    cls: string;
    /** 由 kit 里哪个构造函数产出；视图手拼则为空 */
    /** 构造函数所在模块（默认 design/kit；头部这类跨模块件要写明） */
    module?: string;
    builtBy?: string;
    /** active = 当前在用；reserved = 预留待接；retire = 待删 */
    status: "active" | "reserved" | "retire";
    /** 一句话说明，便于判定该不该收编 */
    note?: string;
}

export interface Slot {
    id: string;
    label: string;
    impls: SlotImpl[];
    /** 该槽允许的变体（声明式，值统一是 data-*） */
    variants?: string[];
}

export const SLOTS: Slot[] = [
    {
        id: "header",
        label: "视图头部卡（标题 + 摘要 + 操作）",
        impls: [
            {
                cls: "hd-hcard",
                builtBy: "buildHeaderCard",
                module: "header-card",
                status: "active",
                note:
                    "批36：原先大纲看板 / 体检中心各手拼一套同构头部，任务视图却是单行旧版式。" +
                    "现在一个组件两档：layout=hero 只给 view-catalog 里 side=main 的主视图（44px 图标块 + 两行标题 + 右侧操作 + 可选底栏），" +
                    "右侧栏视图一律默认单行档（窄栏放不下大图标）",
            },
        ],
        variants: ["data-layout=hero"],
    },
    {
        id: "metric-strip",
        label: "指标带（几个数字并排）",
        impls: [
            { cls: "hdd-stat-strip", builtBy: "statStrip", status: "active", note: "四格档 / hero 档都走它" },
        ],
        variants: ["data-boxed", "data-elevated", "data-size=sm", "data-layout=hero", "is-blue", "is-green", "is-orange"],
    },
    {
        id: "card",
        label: "卡片容器",
        impls: [
            {
                cls: "hd-card",
                builtBy: "card",
                status: "active",
                note: "批33：.so-card 已并入（head/body 成 hd-card__head/__body 槽位，density=tight 承接 8·12 内距）",
            },
        ],
        variants: ["data-variant=sunken", "data-density=tight", "data-layout=stacked", "data-interactive=true"],
    },
    {
        id: "row",
        label: "列表行（标题 + 副标题）",
        impls: [
            { cls: "hd-row", builtBy: "row", status: "active", note: "含三档截断变体；带行高、悬停与发丝分隔" },
        ],
    },
    {
        id: "pill",
        label: "文字状态胶囊",
        impls: [{ cls: "hd-pill", builtBy: "pill", status: "active", note: "批33：.so-tag 已并入（tone=neutral）" }],
        variants: ["data-tone=neutral", "data-tone=ok", "data-tone=pending", "data-tone=danger", "data-tone=dup", "data-tone=faint"],
    },
    {
        id: "badge",
        label: "计数徽标",
        impls: [{ cls: "hd-badge", builtBy: "badge", status: "active", note: "与 pill 是两种语义：pill 表状态，badge 表数量" }],
        variants: ["data-tone=neutral", "data-tone=ok", "data-tone=pending", "data-tone=danger", "data-tone=dup", "data-tone=faint", "data-size=inline"],
    },
    {
        id: "empty",
        label: "空态（一句话 + 可选动作）",
        impls: [{ cls: "hd-empty", builtBy: "emptyState", status: "active" }],
    },
    {
        id: "button",
        label: "按钮",
        impls: [
            {
                cls: "hd-btn",
                builtBy: "btn",
                status: "active",
                note: "批44 补上构造函数 kit.btn()：此前只有槽没有出口，14 处调用点各拼一遍 hd-btn--xxx",
            },
        ],
        variants: ["data-size=sm", "data-variant=primary", "data-variant=secondary", "data-variant=danger", "data-variant=ghost"],
    },
    {
        id: "mode-switch",
        label: "双生视图切换（模式钮）",
        impls: [
            {
                cls: "hd-mode",
                builtBy: "modeSwitch",
                status: "active",
                note: "批46：同一视图内的模式切换，一颗只显示当前值（下划线 + 折角），点开菜单换；不是一个动作按钮，不许与 .hd-btn 混用",
            },
        ],
        variants: ["按作者 / 按领域 / 按日期（作者汇总）", "书籍总览 / 当前书（书籍大纲）"],
    },
    {
        id: "group",
        label: "分组（组头 + 组体）",
        impls: [
            {
                cls: "so-group",
                builtBy: "groupBox",
                status: "active",
                note: "批35 上提 groupBox/groupBody/groupHint/groupBulk；状态色由 is-* 类改为 data-tone",
            },
        ],
        variants: ["data-tone=renamed", "data-tone=ambiguous", "data-tone=lost", "data-tone=deadlink", "data-tone=pageref", "data-tone=suspect", "data-tone=emptylabel"],
    },
];

/** 同一槽出现 ≥2 套 active 实现 = 冲突，闸门会盯这个数 */
export function slotConflicts(list: Slot[] = SLOTS): Array<{ id: string; cls: string[] }> {
    return list
        .filter((s) => s.impls.filter((i) => i.status === "active").length > 1)
        .map((s) => ({ id: s.id, cls: s.impls.filter((i) => i.status === "active").map((i) => i.cls) }));
}
