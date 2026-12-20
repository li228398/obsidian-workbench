import { ItemView, WorkspaceLeaf } from "obsidian";
import { LinkHealthView } from "./link-health-view";
import { MeaninglessLinkView } from "./meaningless-link-view";
import { enableListArrowNav } from "./utils";
import { buildHeaderCard, HeaderCardHandle, isHeadCollapsed, setHeadCollapsed } from "./header-card";
import { segmented } from "./design/kit";
import { mountShell } from "./design/shell";

/**
 * B9-1 · 「链接体检」合并视图（档位 B：并入口 + 并列表，扫描器不动）。
 *
 * 为什么是「外壳」而不是重写：
 * 两个体检视图本来就同构 —— 一次全库扫描 → 一张问题清单 → 单条处置（修 / 忽略）。
 * 所以这里只做**入口与容器的合并**：一个视图、两个页签，每个页签把原视图的渲染
 * 挂进自己的面板（`mountInto`），扫描器、忽略清单、批量修复全部沿用原实现，
 * 数据口径零风险。
 *
 * 2026-12-10 改版（用户实测反馈）：原先外壳顶上是一排独立的页签条，每个面板里
 * 又各挂一张自己的头部卡 —— 一屏同时出现「页签条 + 头卡 + 卡体 + 分组」四层，
 * 换页签时整块顶部还会跳。现在**一屏只有一张头卡**：
 *
 *   ┌ 链接体检            [标题链接 3 ▾]   [重新扫描] [收起] [⋯] ┐
 *   │ 状态摘要一句话（随页签变）                                  │
 *   │ 统计带 + 状态筛选（随页签变）                                │
 *   │ [搜索]（随页签变，占位词不同）                               │
 *   ├──────────────────────────────────────────────────────────┤
 *   │ 分组卡 → 行流（当前页签的列表，独立滚动）                    │
 *   └──────────────────────────────────────────────────────────┘
 *
 * 三条纪律不变：
 * 1. **页签切到哪个才扫哪个** —— 进来就同时跑两次全库扫描会卡，且两个扫描器上限不同。
 * 2. **两个角标独立**，绝不合成一个总数（用户要能分清该修哪一类）。
 * 3. 旧视图类型仍然注册在案（保留一版回退路径），命令入口改走这里并预选页签。
 */
export const LINK_CHECKUP_VIEW_TYPE = "link-checkup-view";

export type LinkCheckupTab = "title" | "meaningless";

const TABS: { key: LinkCheckupTab; label: string; hint: string }[] = [
    {
        key: "title",
        label: "标题链接",
        hint: "写了 [[笔记#标题]]，但目标笔记里没有这个标题（可一键重链接）",
    },
    {
        key: "meaningless",
        label: "无意义链接",
        hint: "死链 / 页码引用 / 空文字链接（可批量修、可忽略）",
    },
];

/** 内嵌的两个体检视图（头部四件套的签名两边一致，这里直接用联合类型校验） */
type Inner = LinkHealthView | MeaninglessLinkView;

export class LinkCheckupView extends ItemView {
    private plugin: any;
    private active: LinkCheckupTab = "title";
    private headEl: HTMLElement | null = null;
    private bodyEl: HTMLElement | null = null;
    private head: HeaderCardHandle | null = null;
    private panels = new Map<LinkCheckupTab, HTMLElement>();
    private inner = new Map<LinkCheckupTab, Inner>();

    constructor(leaf: WorkspaceLeaf, plugin: any) {
        super(leaf);
        this.plugin = plugin;
    }

    getViewType(): string {
        return LINK_CHECKUP_VIEW_TYPE;
    }

    getDisplayText(): string {
        return "链接体检";
    }

    getIcon(): string {
        return "link-2";
    }

    async onOpen(): Promise<void> {
        const root = this.contentEl;
        root.empty();
        // 通用骨架（唯一实现见 design/shell.ts）：头卡固定不滚，面板自己滚。
        // 不再让视图根自己滚动 —— 侧栏里根高度链算不出来时，列表会被裁成一条。
        const shell = mountShell(root, { mode: "inner", headCls: "lk-head" });
        this.headEl = shell.head;
        this.bodyEl = shell.body;
        await this.selectTab(this.active);
    }

    async onClose(): Promise<void> {
        this.headEl = null;
        this.bodyEl = null;
        this.head = null;
        this.panels.clear();
        this.inner.clear();
    }

    /** 命令入口用：打开后直接落在某个页签（已有结果不重扫，保留勾选与滚动位置） */
    async selectTab(key: LinkCheckupTab, opts?: { rescan?: boolean }): Promise<void> {
        this.active = key;
        for (const [k, panel] of this.panels) panel.toggleClass("is-active", k === key);
        await this.ensureMounted(key);
        const view = this.inner.get(key);
        if (view && (opts?.rescan || !view.hasResult())) void view.scan();
        this.renderHeader();
    }

    /** 当前激活页签（外部只读，便于命令/测试核对） */
    activeTab(): LinkCheckupTab {
        return this.active;
    }

    /** 某个页签的问题数；未扫描返回 null（角标不显示，避免"0 条"误导） */
    issueCount(key: LinkCheckupTab): number | null {
        const view = this.inner.get(key);
        return view ? view.issueCount() : null;
    }

    hasResult(): boolean {
        for (const view of this.inner.values()) {
            if (view.hasResult()) return true;
        }
        return false;
    }

    /** 立即重扫当前页签（命令入口要最新数据时用） */
    rescanActive(): void {
        const view = this.inner.get(this.active);
        if (view) view.rescanNow();
    }

    async scan(): Promise<void> {
        await this.selectTab(this.active, { rescan: true });
    }

    /** 治理中心切回本页签时刷新：扫描中只重绘头部，否则重扫激活页签拿最新结果。 */
    refreshOnActivate(): void {
        const view = this.inner.get(this.active);
        if (view?.isScanning()) {
            this.renderHeader();
            return;
        }
        void this.selectTab(this.active, { rescan: true });
    }

    /**
     * 唯一那张头卡：模式钮显示当前页签（带各自计数），摘要 / 统计 / 筛选 / 搜索
     * 全部取自当前页签的内嵌视图。换页签只重建这一张卡，列表与滚动位置不动。
     */
    private renderHeader(): void {
        const host = this.headEl;
        if (!host) return;
        const view = this.inner.get(this.active);
        host.empty();
        this.head = null;
        if (!view) return;

        const current = TABS.find((t) => t.key === this.active) ?? TABS[0];
        this.head = buildHeaderCard(host, {
            cls: "so-headcard lk-headcard",
            icon: "link-2",
            title: "链接体检",
            buttons: [
                {
                    label: view.isScanning() ? "扫描中…" : "重新扫描",
                    icon: "refresh-cw",
                    disabled: view.isScanning(),
                    title: `重新扫描全库（${current.label}）`,
                    onClick: () => view.rescanNow(),
                },
            ],
            more: view.headMore(),
            collapsed: isHeadCollapsed(this.plugin, "linkCheckup"),
            onToggleCollapsed: (c) => setHeadCollapsed(this.plugin, "linkCheckup", c),
            // 五行：主行 → 模式行（页签）→ 工具行（状态）→ 搜索行 → 数据行（四格）
            modeRow: (row) => {
                segmented(row, {
                    ariaLabel: "检查类型",
                    value: this.active,
                    items: TABS.map((t) => {
                        const n = this.issueCount(t.key);
                        return {
                            id: t.key,
                            label: t.label,
                            title: t.hint,
                            count: n === null ? undefined : n,
                        };
                    }),
                    onChange: (id) => void this.selectTab(id as LinkCheckupTab),
                });
            },
            toolRow: (row) => view.headTools(row),
            bodyCls: "lh-headbody",
            buildBody: (b) => view.headStats(b),
            search: {
                placeholder: view.searchPlaceholder(),
                value: view.getFilterText(),
                title: "按笔记名 / 链接内容筛选",
                onChange: (v) => view.setFilterText(v),
            },
        });
    }

    private async ensureMounted(key: LinkCheckupTab): Promise<void> {
        if (this.inner.has(key)) return;
        const body = this.bodyEl;
        if (!body) return;

        const panel = body.createDiv({ cls: "lk-panel" });
        panel.setAttribute("role", "tabpanel");
        panel.toggleClass("is-active", key === this.active);
        this.panels.set(key, panel);

        try {
            const view: Inner =
                key === "title"
                    ? new LinkHealthView(this.leaf, this.plugin)
                    : new MeaninglessLinkView(this.leaf, this.plugin);
            this.inner.set(key, view);
            view.onUpdated = () => this.renderHeader();
            // bare：头部由外壳统一出，内嵌视图只画列表与底栏
            await view.mountInto(panel, { bare: true });
            enableListArrowNav(panel);
        } catch (e) {
            // 合并视图只是外壳：挂载失败不该把整个视图弄成空白，退回「打开原视图」一条路
            console.error("[link-checkup] 面板挂载失败:", e);
            this.inner.delete(key);
            panel.empty();
            panel.createDiv({
                cls: "lh-hint",
                text: "这个页签没能加载。可以用原来的独立视图查看，数据是同一份。",
            });
        }
    }
}
