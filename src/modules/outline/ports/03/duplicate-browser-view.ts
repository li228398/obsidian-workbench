import {
    ItemView,
    setIcon,
    WorkspaceLeaf,
    TFile,
    Notice,
    Menu,
} from "obsidian";
import { HeadingIndex } from "./heading-index";
import { HeadingInfo } from "./types";
import { ConfirmModal } from "./confirm-modal";
import {
    countChineseChars,
    escapeHtml,
    makeKeyboardActivatable,
    enableListArrowNav,
    NOTICE_MS,
} from "./utils";
import { GlobalMergePreviewModal } from "./global-merge-preview";
import { buildHeaderCard, isHeadCollapsed, setHeadCollapsed } from "./header-card";
import { expandCollapseButtons } from "./expand-collapse";
import { badge, btn, emptyState, pill, statStrip, type KitTone } from "./design/kit";
import { mountShell } from "./design/shell";
import { swallow } from './swallow'

export const DUP_BROWSER_VIEW_TYPE = "heading-dup-browser";

/**
 * 全库重复大纲浏览器 — 交互式浏览面板
 * 功能：搜索过滤、排序、忽略、导出、统计总览、批量勾选合并
 */
export class DuplicateBrowserView extends ItemView {
    private headingIndex: HeadingIndex;
    private plugin: any;
    private refreshTimer: ReturnType<typeof setTimeout> | null = null;
    private currentFilter: string = "";
    private currentSort: "count" | "name" = "count";
    /** 顶部统计卡片的类型筛选：all / exact / similar / ignored */
    private activeTypeFilter: "all" | "exact" | "similar" | "ignored" = "all";
    private collapsedState: Map<string, boolean> = new Map();
    private defaultCollapsed: boolean = true;
    private allCollapsed: boolean = false;
    private contentLengthCache: Map<string, number> = new Map();  // "filePath::line" -> charCount（跨刷新保留，避免重复读盘）
    /** 字数标签 DOM 注册表：cacheKey -> 元素列表（预加载完成后就地回填，不重渲染整表） */
    private contentLabelEls: Map<string, HTMLElement[]> = new Map();
    /** Section 级别折叠状态：key = "exact" | "similar" */
    private sectionCollapsed: Map<string, boolean> = new Map([["exact", false], ["similar", false]]);

    /** 批量勾选：title -> 勾选的 HeadingInfo 数组（组内单个标题） */
    private checkedMap: Map<string, HeadingInfo[]> = new Map();
    /** 批量勾选的整组（用于整组忽略）："exact::<title>" 或 "similar::<groupKey>" */
    private checkedGroups: Set<string> = new Set();
    /** 多选模式是否开启（由「多选」按钮触发，默认关闭，复选框隐藏） */
    private multiselectOn: boolean = false;
    /** 批量操作标签 DOM 引用（用于动态更新计数） */
    private batchLabelEl: HTMLElement | null = null;
    /** 批量操作行：仅在有勾选项时显示（平时隐藏，避免按钮堆砌） */
    private batchRowEl: HTMLElement | null = null;
    /** 选择辅助行（全选 / 取消全选 / 全选组）：仅在多选模式开启时显示 */
    private selectRowEl: HTMLElement | null = null;
    /** 多选开关按钮引用（供批量操作后同步按钮态） */
    private multiBtnEl: HTMLElement | null = null;
    /** 渲染令牌：防止异步渲染竞态（多次 refresh 时只采用最后一次） */
    private renderToken: number = 0;

    constructor(leaf: WorkspaceLeaf, headingIndex: HeadingIndex, plugin: any) {
        super(leaf);
        this.headingIndex = headingIndex;
        this.plugin = plugin;
    }

    getViewType(): string {
        return DUP_BROWSER_VIEW_TYPE;
    }

    getDisplayText(): string {
        return "重复大纲";
    }

    getIcon(): string {
        return "search";
    }

    async onOpen(): Promise<void> {
        // ↑↓ 在统计卡 / 分区标题 / 组头 / 文件项之间移动焦点
        enableListArrowNav(this.contentEl);
        this.refresh();
    }

    refresh(): void {
        if (this.refreshTimer) clearTimeout(this.refreshTimer);
        this.refreshTimer = setTimeout(() => this.renderAsync(), 50);
    }

    /** 设置默认折叠状态（由插件主入口调用） */
    setDefaultCollapsed(collapsed: boolean): void {
        this.defaultCollapsed = collapsed;
    }

    private async renderAsync(): Promise<void> {
        const myToken = ++this.renderToken;
        // R2 IL-08：整页重渲会重建搜索框——输入防抖触发刷新时先记住焦点与光标，渲染完再还回去
        const activeNow = document.activeElement as HTMLInputElement | null;
        const hadSearchFocus = !!activeNow && activeNow.classList?.contains("hdd-search-input");
        const caretPos = hadSearchFocus ? activeNow!.selectionStart : null;
        // 通用骨架（design/shell.ts）：头卡固定不滚，其余（选择行 / 批量行 / 列表 / 底栏）
        // 全部进 body；列表自己的 .hdd-browser-scroll 仍是唯一滚动层。
        const shell = mountShell(this.contentEl, { mode: "inner" });
        const container = shell.body;
        container.empty();
        shell.head.empty();
        this.contentLabelEls.clear();
        if (this.multiselectOn) container.classList.add("hdd-multiselect");
        // 注意：不清空 contentLengthCache，保留跨刷新缓存，避免刷新后重新显示"计算中"

        // ========== 头部（2026-11-02 头部卡片化）==========
        // 原来这里是「标题 + 搜索 + 工具行 + 统计面板 + 操作栏 + 选择行 + 批量行」七段平铺，
        // 光第一屏就要占掉大半个侧栏，且没有任何边界与收起能力。
        // 现在：卡头 = 标题 + 重复率摘要 + 多选 / 导出 / 刷新 / 收起 / ⋯；
        //       卡体 = 搜索 + 统计面板；
        //       选择行与批量行留在卡体外（勾选后收起头部也必须还能看到批量按钮）。
        // 下面先把卡体内容拼到临时容器，统计算完后再建卡头搬进去。
        const headBodyWrap = document.createElement("div");

        // 搜索框
        const searchRow = headBodyWrap.createDiv({ cls: "hdd-search-row" });
        const searchInput = searchRow.createEl("input", {
            type: "text",
            placeholder: "搜索标题...",
            cls: "hdd-search-input",
        }) as HTMLInputElement;
        searchInput.value = this.currentFilter;

        let searchTimer: ReturnType<typeof setTimeout> | null = null;
        searchInput.addEventListener("input", () => {
            if (searchTimer) clearTimeout(searchTimer);
            searchTimer = setTimeout(() => {
                this.currentFilter = searchInput.value;
                this.refresh();
            }, 300);
        });

        if (this.currentFilter) {
            // 批44：改调 kit.btn()（原来手写 "hd-btn hd-btn--sm hd-btn--ghost"）
            btn(searchRow, {
                label: "清除",
                variant: "ghost",
                sm: true,
                title: "清除搜索",
                onClick: () => {
                    this.currentFilter = "";
                    this.refresh();
                },
            });
        }

        // 刷新 / 排序 / 重建索引：刷新与排序进卡头（排序做成两颗带 on 态按钮，替代自建分段控件），
        // 重建索引是「重操作 + 要二次确认」→ 进卡头 ⋯，不放卡面（见下方 moreItems）。

        // ========== 数据统计 ==========
        const { exactGroups, similarGroups, filteredExactCount, filteredSimilarCount } =
            this.headingIndex.getDisplayGroups({
                filter: this.currentFilter || undefined,
                sortBy: this.currentSort,
            });

        const totalExactDups = Array.from(exactGroups.values()).reduce((s, v) => s + v.length, 0);
        const totalSimilarTitles = similarGroups.reduce((s, g) => s + g.size, 0);
        const totalAllHeadings = this.headingIndex.getAllHeadings().length;
        const ignoredCount = this.headingIndex.getIgnoredCount();

        // 统计：重复率单独一行文本（主），四类计数收成一条无底无边的指标带（辅）。
        // 21.38 口径：统计数字进卡内一行文本，不做成可点胶囊；头部筛选取最高频三项。
        const stats = headBodyWrap.createDiv({ cls: "hdd-browser-stats" });

        // hero 档 = 同一组件的「单值强调」变体，不再手写一套容器
        statStrip(stats, {
            layout: "hero",
            items: [
                {
                    label: "重复率",
                    value:
                        exactGroups.size > 0 && totalAllHeadings > 0
                            ? `${((totalExactDups / totalAllHeadings) * 100).toFixed(1)}%`
                            : "—",
                    caption: `${totalExactDups} / ${totalAllHeadings} 处重复`,
                    ariaLabel: `重复率 ${totalExactDups} / ${totalAllHeadings} 处重复`,
                },
            ],
        });

        // 建节点交给通用件；只读格与可筛格的区别由「有没有 onClick / filterValue」表达
        const statTiles: { num: string; label: string; filter?: "exact" | "similar" | "ignored" }[] = [
            { num: `${exactGroups.size}`, label: "完全重复", filter: "exact" },
            { num: `${similarGroups.length}`, label: "相似标题", filter: "similar" },
            { num: `${totalAllHeadings}`, label: "全库标题" },
            { num: `${ignoredCount}`, label: "已忽略", filter: "ignored" },
        ];
        statStrip(stats, {
            compact: true,
            active: this.activeTypeFilter,
            items: statTiles.map((d) => {
                const filterType = d.filter;
                return {
                    label: d.label,
                    value: d.num,
                    filterValue: filterType,
                    ariaLabel: `${d.label} ${d.num}`,
                    title: filterType ? `只看${d.label}（再点一次取消）` : undefined,
                    onClick: filterType
                        ? () => {
                              this.activeTypeFilter = this.activeTypeFilter === filterType ? "all" : filterType;
                              this.refresh();
                          }
                        : undefined,
                };
            }),
        });

        // ===== 头部卡 =====
        // 摘要刻意压到最短（`3.4% · 2/3 组`）：380 宽侧栏里卡头要同时放下
        // 标题 + 多选 + 导出 + 收起 + ⋯，摘要多两个字就会被挤成省略号。
        // 重复率永远是第一指标（它是"要不要动手清"的唯一判据），组数明细在卡体统计面板里。
        const dupRateShort =
            exactGroups.size > 0 && totalAllHeadings > 0
                ? `${((totalExactDups / totalAllHeadings) * 100).toFixed(1)}%`
                : "—";
        const card = buildHeaderCard(shell.head, {
            cls: "hdd-browser-headcard",
            icon: "list-tree",
            title: "重复大纲浏览器",
            summary: {
                text: `${dupRateShort} · 完全 ${exactGroups.size} / 相似 ${similarGroups.length} 组`,
                title: `重复率 = ${totalExactDups} 处完全重复 / ${totalAllHeadings} 个全库标题；已忽略 ${ignoredCount} 个。展开头部可搜索、按类型筛选、看重复率条`,
            },
            collapsed: isHeadCollapsed(this.plugin, "dupBrowser"),
            onToggleCollapsed: (c) => setHeadCollapsed(this.plugin, "dupBrowser", c),
            bodyCls: "hdd-browser-headbody",
            buildBody: (b) => {
                while (headBodyWrap.firstChild) b.appendChild(headBodyWrap.firstChild);
            },
            buttons: [
                ...expandCollapseButtons({
                    canExpand: this.allCollapsed,
                    canCollapse: !this.allCollapsed,
                    expandTitle: "展开全部重复分组",
                    collapseTitle: "折叠全部重复分组",
                    onExpand: () => this.setAllGroupsCollapsed(false),
                    onCollapse: () => this.setAllGroupsCollapsed(true),
                }),
            ],
            more: [
                { label: "刷新列表", icon: "refresh-cw", group: "常用", onClick: () => this.refresh() },
                {
                    label: this.multiselectOn ? "关闭多选" : "开启多选（批量合并/忽略）",
                    icon: "square-check",
                    group: "常用",
                    checked: this.multiselectOn,
                    onClick: () => {
                        this.multiselectOn = !this.multiselectOn;
                        // 多选开关改状态后整页重渲：选择行/批量行都由它决定显隐，
                        // 只改按钮文案会让两行走私（原实现的坑）。
                        container.classList.toggle("hdd-multiselect", this.multiselectOn);
                        this.refresh();
                    },
                },
                // 排序：原先是自建分段控件（各占一块底色），这里统一成复选项
                {
                    label: "按重复次数排序",
                    icon: "bar-chart-2",
                    group: "排序",
                    checked: this.currentSort === "count",
                    onClick: () => {
                        if (this.currentSort === "count") return;
                        this.currentSort = "count";
                        this.refresh();
                    },
                },
                {
                    label: "按标题名称排序",
                    icon: "arrow-down-a-z",
                    group: "排序",
                    checked: this.currentSort === "name",
                    onClick: () => {
                        if (this.currentSort === "name") return;
                        this.currentSort = "name";
                        this.refresh();
                    },
                },
                {
                    label: "重建标题索引…",
                    icon: "hammer",
                    group: "维护",
                    onClick: () => {
                        // 重操作加二次确认，避免误触触发全库扫描
                        new ConfirmModal(
                            this.app,
                            "重建标题索引",
                            "将重新扫描全库所有 Markdown 文件的标题，可能需要一些时间。",
                            "开始重建",
                            false,
                            async () => {
                                await this.plugin.rebuildIndex();
                                this.refresh();
                            }
                        ).open();
                    },
                },
            ],
        });

        // 导出是卡面唯一实心主 CTA，直给（自建以便拿事件坐标弹菜单）；
        // 多选开关已移进 ⋯（见上），卡头只剩「标题 + 摘要 + 导出 + 收起 + ⋯」。
        const acts = card.head.querySelector(".hd-hcard-acts") as HTMLElement | null;
        const anchorActs = acts ?? card.head;
        const exportBtn = createEl("button", {
            text: "导出",
            cls: "hd-hbtn is-primary",
            attr: { title: "导出重复标题报告（Markdown / HTML）" },
        });
        exportBtn.addEventListener("click", (e) => {
            const menu = new Menu();
            menu.addItem((item) =>
                item
                    .setTitle("Markdown 报告")
                    .setIcon("file-text")
                    .onClick(() => this.plugin.showAllDuplicates())
            );
            menu.addItem((item) =>
                item
                    .setTitle("HTML 报告")
                    .setIcon("globe")
                    .onClick(() => this.plugin.exportHtmlReport())
            );
            menu.showAtMouseEvent(e as MouseEvent);
        });
        anchorActs.insertBefore(exportBtn, anchorActs.firstChild);

        this.allCollapsed = false;

        // ===== 选择辅助行：仅在多选模式开启时显示 =====
        this.checkedMap.clear();
        const selectRow = container.createDiv({ cls: "hdd-browser-btnrow hdd-select-row" });
        this.selectRowEl = selectRow;
        btn(selectRow, { label: "全选", variant: "ghost", sm: true, onClick: () => this.selectAll(container) });
        btn(selectRow, { label: "取消全选", variant: "ghost", sm: true, onClick: () => this.deselectAll(container) });
        btn(selectRow, { label: "全选组", variant: "ghost", sm: true, onClick: () => this.selectAllGroups(container) });

        // ===== 批量操作行：有勾选项时才显示 =====
        const batchRow = container.createDiv({ cls: "hdd-browser-btnrow hdd-batch-row" });
        this.batchRowEl = batchRow;
        this.batchLabelEl = batchRow.createSpan({
            text: "批量勾选：",
            cls: "hdd-batch-label",
        });
        btn(batchRow, {
            label: "一键合并勾选",
            variant: "primary",
            sm: true,
            onClick: () => {
                this.batchMergeChecked().catch((e) => {
                    new Notice("批量合并出错，详情见控制台。");
                    console.error("批量合并错误:", e);
                });
            },
        });
        btn(batchRow, {
            label: "一键忽略勾选",
            variant: "danger",
            sm: true,
            onClick: () => this.batchIgnoreChecked(),
        });

        // 同步多选按钮态与两行按需显隐
        this.updateBatchLabel();

        // 预加载所有标题的内容字数。
        // 改为「先渲染、后回填」：原先在此 await 全量读盘，导致列表区在预加载期间一片空白
        // （且无任何 loading 态），库一大就像卡死。现在首屏立即渲染，字数异步就地回填。
        const allInfos: HeadingInfo[] = [];
        for (const [, infos] of exactGroups) allInfos.push(...infos);
        void (async () => {
            await this.preloadContentLengths(allInfos);
            // 竞态防护：期间若又触发了刷新，注册表已被清空重建，丢弃本次回填
            if (myToken !== this.renderToken) return;
            this.applyContentLabels();
        })();

        // 竞态防护：若期间又触发了刷新，丢弃本次渲染（避免旧回调把内容画到已重建的容器）
        if (myToken !== this.renderToken) return;

        // ========== 空状态 ==========
        if (exactGroups.size === 0 && similarGroups.length === 0) {
            const filtered = !!this.currentFilter;
            const box = emptyState(container, {
                icon: filtered ? "search-x" : "sparkles",
                title: filtered ? `没有找到包含"${this.currentFilter}"的重复标题` : "没有发现重复或相似的标题",
                desc: filtered ? "请尝试其他搜索词或清除搜索。" : "全库标题状态良好，没有重复项。",
                // 空态自己给出口，不用让用户回头去找搜索行的「✕ 清除」；全库干净时给「再扫一遍确认」
                action: filtered
                    ? {
                          label: "清除搜索",
                          icon: "x",
                          onClick: () => {
                              this.currentFilter = "";
                              this.refresh();
                          },
                      }
                    : {
                          label: "重新扫描全库",
                          icon: "refresh-cw",
                          onClick: () => {
                              void this.plugin
                                  .rebuildIndex()
                                  .then(() => this.refresh())
                                  .catch((err: unknown) => new Notice("重新扫描失败：" + String(err)));
                          },
                      },
            });
            if (ignoredCount > 0) {
                box.createEl("p", { text: `（${ignoredCount} 个标题已被忽略）`, cls: "hd-empty-desc" });
            }
            this.renderFooter(container);
            return;
        }

        // ========== 滚动区域 ==========
        const scroll = container.createDiv({ cls: "hdd-browser-scroll" });

        // === 完全重复 ===
        const showExact = this.activeTypeFilter === "all" || this.activeTypeFilter === "exact";
        if (exactGroups.size > 0 && showExact) {
            const sectionTitle = scroll.createDiv({ cls: "hdd-section-title hdd-section-exact" });
            const exactCol = this.sectionCollapsed.get("exact") ?? false;
            const exactToggle = sectionTitle.createSpan({ cls: "hdd-section-toggle" });
            sectionTitle.createSpan({ text: `完全重复 (${exactGroups.size} 组)` });

            if (this.currentFilter) {
                sectionTitle.createSpan({
                    text: ` — 搜索: "${this.currentFilter}"`,
                    cls: "hdd-filter-tag",
                });
            }

            const exactGroupContainer = scroll.createDiv({ cls: "hdd-exact-grid" });
            // 2026-12-08 批2：折叠态原来靠内联 style.display，类名只是个空壳（CSS 里从没有这条规则）。
            // 改成类驱动：状态只有一个来源，CSS 一条 .hdd-section-collapsed{display:none} 管三组。
            exactGroupContainer.toggleClass("hdd-section-collapsed", exactCol);

            // Section 折叠事件
            sectionTitle.addEventListener("click", () => {
                const cur = this.sectionCollapsed.get("exact") ?? false;
                const next = !cur;
                this.sectionCollapsed.set("exact", next);
                this.setCaret(exactToggle, next);
                exactGroupContainer.toggleClass("hdd-section-collapsed", next);
                sectionTitle.setAttribute("aria-expanded", String(!next));
            });
            makeKeyboardActivatable(sectionTitle, "折叠或展开「完全重复」分区");
            sectionTitle.setAttribute("aria-expanded", String(!exactCol));

            for (const [title, infos] of exactGroups) {
                this.renderExactGroup(exactGroupContainer, title, infos);
            }
        }

        // === 相似组 ===
        const showSimilar = this.activeTypeFilter === "all" || this.activeTypeFilter === "similar";
        if (similarGroups.length > 0 && showSimilar) {
            const sectionTitle = scroll.createDiv({ cls: "hdd-section-title hdd-section-similar" });
            const simCol = this.sectionCollapsed.get("similar") ?? false;
            const simToggle = sectionTitle.createSpan({ cls: "hdd-section-toggle" });
            sectionTitle.createSpan({ text: `相似标题组 (${similarGroups.length} 组)` });

            const simGroupContainer = scroll.createDiv({ cls: "" });
            simGroupContainer.toggleClass("hdd-section-collapsed", simCol);

            // Section 折叠事件
            sectionTitle.addEventListener("click", () => {
                const cur = this.sectionCollapsed.get("similar") ?? false;
                const next = !cur;
                this.sectionCollapsed.set("similar", next);
                this.setCaret(simToggle, next);
                simGroupContainer.toggleClass("hdd-section-collapsed", next);
                sectionTitle.setAttribute("aria-expanded", String(!next));
            });
            makeKeyboardActivatable(sectionTitle, "折叠或展开「相似标题」分区");
            sectionTitle.setAttribute("aria-expanded", String(!simCol));

            for (const group of similarGroups) {
                this.renderSimilarGroup(simGroupContainer, group);
            }
        }

        // === 已忽略标题 ===
        if (this.activeTypeFilter === "all" || this.activeTypeFilter === "ignored") {
            const ignoredTitles = this.headingIndex.getIgnoredTitles();
            if (ignoredTitles.length > 0 && (this.activeTypeFilter === "ignored" || this.activeTypeFilter === "all")) {
                const sectionTitle = scroll.createDiv({ cls: "hdd-section-title hdd-section-ignored" });
                const igCol = this.sectionCollapsed.get("ignored") ?? false;
                const igToggle = sectionTitle.createSpan({ cls: "hdd-section-toggle" });
                sectionTitle.createSpan({ text: `已忽略标题 (${ignoredTitles.length})` });
                const igContainer = scroll.createDiv({ cls: "" });
                igContainer.toggleClass("hdd-section-collapsed", igCol);
                sectionTitle.addEventListener("click", () => {
                    const cur = this.sectionCollapsed.get("ignored") ?? false;
                    const next = !cur;
                    this.sectionCollapsed.set("ignored", next);
                    this.setCaret(igToggle, next);
                    igContainer.toggleClass("hdd-section-collapsed", next);
                    sectionTitle.setAttribute("aria-expanded", String(!next));
                });
                makeKeyboardActivatable(sectionTitle, "折叠或展开「已忽略标题」分区");
                sectionTitle.setAttribute("aria-expanded", String(!igCol));
                for (const t of ignoredTitles) {
                    const row = igContainer.createDiv({ cls: "hdd-ignored-row" });
                    row.createSpan({ text: t, cls: "hdd-ignored-title" });
                    btn(row, {
                        label: "恢复",
                        variant: "ghost",
                        sm: true,
                        onClick: async (e) => {
                            e.stopPropagation();
                            await this.plugin.unignoreHeading(t);
                            this.refresh();
                        },
                    });
                }
            }
        }

        this.renderFooter(container);

        // R2 IL-08：还焦点 + 光标（搜索框还在 DOM 里才还，头部收起时不强行聚焦）
        if (hadSearchFocus && myToken === this.renderToken && searchInput.isConnected) {
            searchInput.focus();
            const pos = caretPos ?? searchInput.value.length;
            try {
                searchInput.setSelectionRange(pos, pos);
            } catch {
                /* 非文本输入类型忽略 */
            }
        }
    }

    private renderExactGroup(parent: HTMLElement, title: string, infos: HeadingInfo[]): void {
        const group = parent.createDiv({ cls: "hdd-dup-group hdd-exact-group" });

        // 组头（可折叠）— 仅含标题信息，不含操作按钮
        const groupHeader = group.createDiv({ cls: "hdd-group-header" });
        // 组级复选框：勾选即选中整个重复组，用于整组忽略
        const groupCb = groupHeader.createEl("input", {
            type: "checkbox",
            cls: "hdd-group-checkbox",
        }) as HTMLInputElement;
        // M9 修复：刷新重建 DOM 时从 checkedGroups 恢复组勾选态（数据在，但 UI 不恢复会丢勾选）
        groupCb.checked = this.checkedGroups.has(`exact::${title}`);
        groupCb.addEventListener("click", (e) => e.stopPropagation());
        // Space 键会冒泡到组头进而触发折叠，键盘事件必须一并拦住
        groupCb.addEventListener("keydown", (e) => e.stopPropagation());
        groupCb.addEventListener("change", () => {
            const key = `exact::${title}`;
            if (groupCb.checked) this.checkedGroups.add(key);
            else this.checkedGroups.delete(key);
            this.updateBatchLabel();
        });
        const hasUserToggle = this.collapsedState.has(title);
        const isCol = hasUserToggle ? !!this.collapsedState.get(title) : this.defaultCollapsed;
        if (!hasUserToggle) {
            this.collapsedState.set(title, this.defaultCollapsed);
        }

        // 折叠指示器（与复选框同放最左的引导列，网格列数才稳定）
        const lead = groupHeader.createDiv({ cls: "hdd-group-lead" });
        const toggle = lead.createSpan({ cls: "hdd-toggle" });
        if (groupCb.parentElement !== lead) lead.insertBefore(groupCb, toggle);
        this.setCaret(toggle, isCol);

        // 2026-12-10 三行制：第 1 行标题（主信息）／第 2 行统计（次级灰字）／右列固定宽度
        // 放「重复度 + 判据入口」。右列宽度恒定 → 所有卡片共用一条竖直轴线，
        // 扫读时视线不用在左右之间横跳。
        const main = groupHeader.createDiv({ cls: "hdd-group-main" });
        const titleEl = main.createDiv({
            cls: "hdd-group-title",
            attr: { title: title },
        });
        titleEl.innerHTML = this.highlight(title, this.currentFilter);
        const meta = main.createDiv({ cls: "hdd-group-meta" });

        // 第 2 行只保留三段纯文字（出现次数 · 文件数 · 同文档），不再各发一枚彩色胶囊
        const distinctFiles = new Set(infos.map(i => i.filePath)).size;
        const parts: Array<{ text: string; cls?: string; title?: string }> = [
            { text: `${infos.length} 处出现` },
            { text: `${distinctFiles} 个文件` },
        ];
        if (distinctFiles < infos.length) {
            parts.push({
                text: "含同文档",
                cls: "count-samedoc",
                title: `有 ${infos.length - distinctFiles} 处重复出现在同一文档内，可在文档内直接合并`,
            });
        }
        // v2026.11.03：被「单标题条数上限」裁过的组必须显式提示 ——
        // 否则用户会看到"50 处出现"就以为这个标题已经全查过了（真实库实测漏报 718 处）。
        const truncatedTotal = this.headingIndex.getTruncatedCount(title);
        if (truncatedTotal > 0) {
            parts.push({
                text: `已截断 ${infos.length}/${truncatedTotal}`,
                cls: "count-truncated",
                title:
                    `该标题在库里共有 ${truncatedTotal} 处，索引缓存只保留了前 ${infos.length} 处（单标题条数上限）。` +
                    `要看全部请在设置里调大「单标题缓存条数上限」并重建索引。`,
            });
        }
        this.fillGroupMeta(meta, parts);

        // F4-1：判据块默认收起，由右列「为什么算重复」开关（不再常驻正文）
        const reasonBox = this.renderDuplicateReason(group, infos[0]?.coreTitle ?? title, infos.map(i => i.original));
        this.buildGroupSide(groupHeader, {
            pct: "100%",
            pctTone: "dup",
            pctTitle: "标题完全一致",
            pctCls: "hdd-sim-100",
            reasonBox,
        });

        // 展开体
        const body = group.createDiv({ cls: "hdd-group-body" });
        if (isCol) body.style.display = "none";

        // 同一文档多次出现时，先按文档聚合：文档卡只显示一次并带 ×N，点开再看文档内位置。
        this.renderFileGroups(body, infos, title);

        // 动作带（2026-12-10 收敛）：一卡至多 3 颗直给钮 ——
        // 左下「对比」（次），右下「合并」（唯一实心主操作）+ ⋯「更多」（忽略 / 全局合并）。
        const actionBar = group.createDiv({ cls: "hdd-group-actions-row" });
        const actLeft = actionBar.createDiv({ cls: "hdd-act-left" });
        btn(actLeft, {
            label: "对比",
            variant: "secondary",
            sm: true,
            title: "对比这组重复标题的正文差异",
            onClick: (e) => {
                e.stopPropagation();
                this.openDiffForGroup(title, infos);
            },
        });
        const actRight = actionBar.createDiv({ cls: "hdd-act-right" });
        btn(actRight, {
            label: "合并",
            variant: "primary",
            sm: true,
            title: "智能合并这组重复标题下的内容（保留全部正文）",
            onClick: (e) => {
                e.stopPropagation();
                this.openMergeForGroup(title, infos);
            },
        });
        const moreBtn = actRight.createEl("button", {
            cls: "hd-hbtn hdd-act-more",
            attr: { title: "更多操作：忽略这个标题 / 全局合并", "aria-label": "更多操作" },
        });
        setIcon(moreBtn, "ellipsis");
        moreBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            const menu = new Menu();
            // 忽略是破坏性动作，从直给降级进 ⋯：既守住「至多 3 颗」，
            // 也避免一屏里「合并」旁边紧挨一颗红按钮抢焦点。
            menu.addItem((item) =>
                item
                    .setTitle("忽略这个标题")
                    .setIcon("eye-off")
                    .onClick(() => {
                        this.confirmIgnore(
                            `《${title}》`,
                            `将忽略标题《${title}》的全部 ${infos.length} 处出现，之后不再参与重复检测。可在「设置 → 已忽略标题」中恢复。`,
                            () => void this.ignoreGroup(title, infos)
                        );
                    })
            );
            if (infos.length >= 3) {
                menu.addItem((item) =>
                    item
                        .setTitle("全局合并（并集去重预览）")
                        .setIcon("layers")
                        .onClick(() => {
                            new GlobalMergePreviewModal(
                                this.app,
                                this.headingIndex,
                                [infos[0].coreTitle]
                            ).open();
                        })
                );
            }
            menu.showAtMouseEvent(e);
        });

        // 折叠初态：收起的卡不展示动作行（密度优先，展开一次即可操作）
        if (isCol) actionBar.style.display = "none";

        // 折叠切换
        groupHeader.addEventListener("click", () => {
            const curState = this.collapsedState.get(title);
            const next = !curState;
            this.collapsedState.set(title, next);
            body.style.display = next ? "none" : "block";
            actionBar.style.display = next ? "none" : "flex";
            this.setCaret(toggle, next);
            groupHeader.setAttribute("aria-expanded", String(!next));
        });
        makeKeyboardActivatable(groupHeader, `折叠或展开重复组：${title}`);
    }
    /** 一次设置所有重复分组的折叠态（卡头两颗固定按钮共用；原来是 ⋯ 菜单里的一次性遍历）。 */
    private setAllGroupsCollapsed(collapsed: boolean): void {
        this.allCollapsed = collapsed;
        const root = this.contentEl;
        root.querySelectorAll(".hdd-dup-group").forEach((g) => {
            const header = g.querySelector(".hdd-group-header");
            if (header instanceof HTMLElement) this.setGroupCollapsed(g as HTMLElement, header, collapsed);
        });
    }


    /** caret 用线性图标替代 ▸/▾ 字符（Lucide，可随主题上色） */
    private setCaret(el: HTMLElement, collapsed: boolean): void {
        el.empty();
        setIcon(el, collapsed ? "chevron-right" : "chevron-down");
    }

    /** 程序化折叠/展开一个重复组（供"全部折叠/展开"按钮使用） */
    private setGroupCollapsed(group: HTMLElement, header: HTMLElement, collapsed: boolean): void {
        const body = group.querySelector(".hdd-group-body") as HTMLElement | null;
        const actionBar = group.querySelector(
            ".hdd-group-actions-row"
        ) as HTMLElement | null;
        const toggle = header.querySelector(".hdd-toggle") as HTMLElement | null;
        if (body) body.style.display = collapsed ? "none" : "block";
        if (actionBar) actionBar.style.display = collapsed ? "none" : "flex";
        if (toggle) this.setCaret(toggle, collapsed);
    }


    /**
     * 组头第 2 行：几段统计用「·」串起来，统一一套次级灰字。
     * 原来是每项各发一枚彩色胶囊（粉/橙/红三种底），四五种颜色一起抢注意力。
     */
    private fillGroupMeta(
        meta: HTMLElement,
        parts: Array<{ text: string; cls?: string; title?: string }>
    ): void {
        parts.forEach((p, i) => {
            if (i > 0) meta.createSpan({ cls: "hdd-group-sep", text: "·" });
            const span = meta.createSpan({ cls: `hdd-group-count${p.cls ? " " + p.cls : ""}` });
            // 数字排版分权（2026-12-18）：同一行里「12 处 · 4 个文件」的实数比单位更值得读，
            // 把前导数字交给 .wb-num（等宽对齐）、单位交给 .wb-num-unit（弱一档、字号 0.92em）。
            // 这样一行三段统计不再是一坨同权灰字，扫读时眼睛先抓到数字。
            const m = /^(\d+)\s*(.*)$/.exec(p.text);
            if (m) {
                span.createSpan({ cls: "wb-num", text: m[1] });
                if (m[2]) span.createSpan({ cls: "wb-num-unit", text: m[2] });
            } else {
                span.setText(p.text);
            }
            if (p.title) span.setAttribute("title", p.title);
        });
    }

    /**
     * 组头右列：重复度徽标 + 判据入口，宽度固定（CSS 定 84px）。
     * 所有卡片共用同一条右缘 → 扫读时「多少度 / 为什么」永远在同一竖线上。
     */
    private buildGroupSide(
        header: HTMLElement,
        opts: {
            pct: string;
            pctTone: KitTone;
            pctTitle: string;
            pctCls?: string;
            reasonBox: HTMLDetailsElement | null;
            reasonLabel?: string;
        }
    ): void {
        const side = header.createDiv({ cls: "hdd-group-side" });
        badge(side, {
            text: opts.pct,
            tone: opts.pctTone,
            cls: `hdd-similarity-badge${opts.pctCls ? " " + opts.pctCls : ""}`,
            title: opts.pctTitle,
        });
        if (!opts.reasonBox) return;
        const label = opts.reasonLabel ?? "为什么算重复";
        const entry = side.createEl("button", {
            cls: "hdd-reason-entry",
            attr: {
                title: `${label} · 原始标题对照`,
                "aria-label": `${label}（展开判据与原始标题对照）`,
                "aria-expanded": String(opts.reasonBox.open),
            },
        });
        setIcon(entry.createSpan({ cls: "hdd-reason-entry-ico" }), "help-circle");
        entry.createSpan({ cls: "hdd-reason-entry-text", text: label });
        // 判据块本身是 <details>（summary 已由 CSS 隐藏），入口与它共用同一个开关
        entry.addEventListener("click", (e) => {
            e.stopPropagation();
            const box = opts.reasonBox!;
            box.open = !box.open;
            entry.setAttribute("aria-expanded", String(box.open));
        });
    }

    /** F4-1：把 getDuplicateReason() 已产出的判据接进组卡，并列原始标题方便误报自查。 */
    private renderDuplicateReason(
        parent: HTMLElement,
        coreTitle: string,
        originals: string[],
        isSimilar = false
    ): HTMLDetailsElement | null {
        const reason = this.headingIndex.getDuplicateReason(coreTitle);
        const uniq = Array.from(new Set(originals.filter(Boolean)));
        if (!reason.text && uniq.length < 2) return null;
        const box = parent.createEl("details", { cls: "hdd-dup-reason" });
        box.createEl("summary", {
            text: isSimilar ? "为什么算相似 · 原始标题对照" : "为什么算重复 · 原始标题对照",
        });
        if (reason.text) box.createDiv({ cls: "hdd-dup-reason-text", text: reason.text });
        if (uniq.length >= 2) {
            const list = box.createDiv({ cls: "hdd-dup-reason-originals" });
            list.createDiv({ cls: "hdd-dup-reason-label", text: "原始标题：" });
            for (const t of uniq.slice(0, 6)) {
                list.createDiv({ cls: "hdd-dup-reason-original", text: t });
            }
            if (uniq.length > 6) {
                list.createDiv({ cls: "hdd-dup-reason-label", text: `…另有 ${uniq.length - 6} 个` });
            }
        }
        return box;
    }

    private renderSimilarGroup(parent: HTMLElement, group: Set<string>): void {
        const groupDiv = parent.createDiv({ cls: "hdd-dup-group hdd-similar-group" });
        const titles = Array.from(group);
        const groupKey = titles.join("||");

        // 组头
        const groupHeader = groupDiv.createDiv({ cls: "hdd-group-header" });
        // 组级复选框：勾选即选中整个相似组（含组内所有相似标题），用于整组忽略
        const groupCb = groupHeader.createEl("input", {
            type: "checkbox",
            cls: "hdd-group-checkbox",
        }) as HTMLInputElement;
        // M9 修复：刷新重建 DOM 时从 checkedGroups 恢复组勾选态
        groupCb.checked = this.checkedGroups.has(`similar::${groupKey}`);
        groupCb.addEventListener("click", (e) => e.stopPropagation());
        // Space 键会冒泡到组头进而触发折叠，键盘事件必须一并拦住
        groupCb.addEventListener("keydown", (e) => e.stopPropagation());
        groupCb.addEventListener("change", () => {
            const key = `similar::${groupKey}`;
            if (groupCb.checked) this.checkedGroups.add(key);
            else this.checkedGroups.delete(key);
            this.updateBatchLabel();
        });
        const hasUserToggle = this.collapsedState.has(groupKey);
        const isCol = hasUserToggle ? !!this.collapsedState.get(groupKey) : this.defaultCollapsed;
        if (!hasUserToggle) {
            this.collapsedState.set(groupKey, this.defaultCollapsed);
        }
        const lead = groupHeader.createDiv({ cls: "hdd-group-lead" });
        const toggle = lead.createSpan({ cls: "hdd-toggle" });
        if (groupCb.parentElement !== lead) lead.insertBefore(groupCb, toggle);
        this.setCaret(toggle, isCol);
        const titleStr = titles.slice(0, 3).join(", ");
        // 与完全重复组同一套三行制：标题 / 统计 / 右列（相似度 + 判据入口）
        const main = groupHeader.createDiv({ cls: "hdd-group-main" });
        const titleSpan = main.createDiv({
            cls: "hdd-group-title",
            attr: { title: titles.join(", ") },
        });
        titleSpan.innerHTML = this.highlight(titleStr, this.currentFilter) +
            (titles.length > 3 ? ` +${titles.length - 3} 更多` : "");
        const meta = main.createDiv({ cls: "hdd-group-meta" });
        this.fillGroupMeta(meta, [{ text: `${titles.length} 个相似标题` }]);
        // 相似度百分比徽标（橙色），反映组内标题两两最大相似度
        const simPct = this.groupMaxSimilarity(titles);
        // F4-1：相似组也给判据 + 原始标题对照
        const reasonBox = this.renderDuplicateReason(
            groupDiv,
            this.headingIndex.computeCoreTitle(titles[0]),
            titles,
            true
        );
        this.buildGroupSide(groupHeader, {
            pct: `≈${simPct}%`,
            pctTone: "pending",
            pctTitle: `组内标题最高相似度约 ${simPct}%`,
            pctCls: "hdd-sim-pct",
            reasonBox,
            reasonLabel: "为什么算相似",
        });

        // 展开体
        const body = groupDiv.createDiv({ cls: "hdd-group-body" });
        if (isCol) body.style.display = "none";

        for (const title of titles) {
            const headingInfos = this.headingIndex.getExactDuplicates(title);
            if (headingInfos.length === 0) continue;

            const subGroup = body.createDiv({ cls: "hdd-similar-subgroup" });
            const subTitle = subGroup.createDiv({ cls: "hdd-similar-subtitle" });
            const subMain = subTitle.createDiv({ cls: "hdd-group-main" });
            const subText = subMain.createSpan({
                cls: "hdd-group-title hdd-similar-title-text",
                attr: { title: title },
            });
            subText.innerHTML = this.highlight(title, this.currentFilter);
            const subMeta = subMain.createDiv({ cls: "hdd-group-meta" });
            const subParts: Array<{ text: string; cls?: string; title?: string }> = [
                { text: `${headingInfos.length} 处出现` },
                { text: `${new Set(headingInfos.map((i) => i.filePath)).size} 个文件` },
            ];
            // v2026.11.03：相似组内的标题同样受「单标题条数上限」影响，一并标出
            const subTruncated = this.headingIndex.getTruncatedCount(title);
            if (subTruncated > 0) {
                subParts.push({
                    text: `已截断 ${headingInfos.length}/${subTruncated}`,
                    cls: "count-truncated",
                    title:
                        `该标题在库里共有 ${subTruncated} 处，索引缓存只保留了前 ${headingInfos.length} 处（单标题条数上限）。` +
                        `要看全部请在设置里调大「单标题缓存条数上限」并重建索引。`,
                });
            }
            this.fillGroupMeta(subMeta, subParts);

            // 先按文档聚合；文档卡内再展开本行/同文档其它出现位置。
            this.renderFileGroups(subGroup, headingInfos, title);
            // 子项动作行 — 同样是「左对比 / 右合并 + ⋯」，忽略收进 ⋯
            const subActions = subGroup.createDiv({ cls: "hdd-group-actions-row hdd-sub-actions" });
            const subLeft = subActions.createDiv({ cls: "hdd-act-left" });
            btn(subLeft, {
                label: "对比",
                variant: "secondary",
                sm: true,
                title: "对比这组重复标题的正文差异",
                onClick: (e) => {
                    e.stopPropagation();
                    this.openDiffForGroup(title, headingInfos);
                },
            });
            const subRight = subActions.createDiv({ cls: "hdd-act-right" });
            btn(subRight, {
                label: "合并",
                variant: "primary",
                sm: true,
                title: "智能合并这组重复标题下的内容（保留全部正文）",
                onClick: (e) => {
                    e.stopPropagation();
                    this.openMergeForGroup(title, headingInfos);
                },
            });
            const subMore = subRight.createEl("button", {
                cls: "hd-hbtn hdd-act-more",
                attr: { title: "更多操作：忽略这个标题", "aria-label": "更多操作" },
            });
            setIcon(subMore, "ellipsis");
            subMore.addEventListener("click", (e) => {
                e.stopPropagation();
                const menu = new Menu();
                menu.addItem((item) =>
                    item
                        .setTitle("忽略这个标题")
                        .setIcon("eye-off")
                        .onClick(() => {
                            this.confirmIgnore(
                                `《${title}》`,
                                `将忽略标题《${title}》，之后不再参与重复检测。可在「设置 → 已忽略标题」中恢复。`,
                                () => void this.ignoreSingle(title)
                            );
                        })
                );
                menu.showAtMouseEvent(e);
            });

        }

        // 折叠切换
        groupHeader.addEventListener("click", () => {
            const curState = this.collapsedState.get(groupKey);
            const next = !curState;
            this.collapsedState.set(groupKey, next);
            body.style.display = next ? "none" : "block";
            this.setCaret(toggle, next);
            groupHeader.setAttribute("aria-expanded", String(!next));
        });
        makeKeyboardActivatable(groupHeader, "折叠或展开相似标题组");
    }

    private renderFooter(container: HTMLElement): void {
        const footer = container.createDiv({ cls: "hdd-browser-footer" });
        const totalHeadings = this.headingIndex.getAllHeadings().length;
        const totalFiles = this.app.vault.getMarkdownFiles().length;
        footer.createEl("span", {
            text: `总计: ${totalHeadings} 个标题 / ${totalFiles} 个文件`,
            cls: "hdd-browser-footer-text",
        });

        // 已忽略标题管理入口
        const ignoredCount = this.headingIndex.getIgnoredCount();
        if (ignoredCount > 0) {
            const hintLink = footer.createEl("span", {
                text: `  |  ${ignoredCount} 个标题已忽略 — 点击管理`,
                cls: "hdd-browser-footer-link",
            });
            hintLink.addEventListener("click", () => {
                // 打开设置页并跳转到本插件
                (this.app as any).setting?.open();
                (this.app as any).setting?.openTabById?.("heading-duplicate-detector");
            });
        }
    }

    // ===== 导航 =====

    private navigateToHeading(info: HeadingInfo): void {
        const file = this.app.vault.getAbstractFileByPath(info.filePath);
        if (!(file instanceof TFile)) {
            new Notice(`找不到文件: ${info.filePath}`);
            return;
        }

        this.app.workspace.getLeaf("tab").openFile(file, {
            eState: { rename: "auto" },
        }).then(() => {
            const editor = this.app.workspace.activeEditor?.editor;
            if (editor) {
                editor.setCursor({ line: info.position.startLine, ch: 0 });
                editor.scrollIntoView({
                    from: { line: info.position.startLine, ch: 0 },
                    to: { line: info.position.startLine, ch: 0 },
                }, true);
            }
        });
    }

    private openDiffForGroup(title: string, infos: HeadingInfo[]): void {
        // 直接用渲染时已取到的真实多文件列表（exactGroups / similar 子组），
        // 不再二次走 getAllRelated：避免相似组单文件被判"需要至少 2 处"的误报，
        // 也避免把不相关的相似标题混进来。
        if (!infos || infos.length < 2) {
            new Notice("没有找到可对比的重复标题（需要至少 2 处出现）。");
            return;
        }
        this.plugin.openDirectContentDiff(infos);
    }

    private openMergeForGroup(title: string, infos: HeadingInfo[]): void {
        if (!infos || infos.length < 2) {
            new Notice("没有找到可合并的重复标题（需要至少 2 处出现）。");
            return;
        }
        // 显示预览后合并（不依赖光标位置）
        this.plugin.mergeExporter.previewAndMerge(infos[0], infos);
    }

    /**
     * 两层命中结构：组头显示整体命中次数；展开后先按文档聚合，
     * 同一文档多次出现只出一张文档卡并带 ×N，点开再展开文档内每一处位置。
     */
    private renderFileGroups(parent: HTMLElement, infos: HeadingInfo[], groupTitle?: string): void {
        const byFile = new Map<string, HeadingInfo[]>();
        for (const info of infos) {
            const list = byFile.get(info.filePath);
            if (list) list.push(info);
            else byFile.set(info.filePath, [info]);
        }

        const list = parent.createEl("ul", { cls: "hdd-file-list" });
        for (const [file, items] of byFile) {
            const card = list.createEl("li", { cls: "hdd-file-card" });
            if (items.length > 1) card.classList.add("is-same-doc");

            const head = card.createDiv({ cls: "hdd-file-card-head" });
            let cb: HTMLInputElement | null = null;
            if (groupTitle) {
                cb = head.createEl("input", { type: "checkbox", cls: "hdd-checkbox" });
                const t = groupTitle;
                cb.checked = !!this.checkedMap.get(t)?.some((i) => i.filePath === file);
                cb.addEventListener("click", (e) => e.stopPropagation());
                cb.addEventListener("keydown", (e) => e.stopPropagation());
                cb.addEventListener("change", () => {
                    const current = this.checkedMap.get(t) ?? [];
                    if (cb!.checked) {
                        const rest = current.filter((i) => i.filePath !== file);
                        rest.push(...items);
                        this.checkedMap.set(t, rest);
                    } else {
                        this.checkedMap.set(t, current.filter((i) => i.filePath !== file));
                    }
                    this.updateBatchLabel();
                });
            }

            const ico = head.createSpan({ cls: "hdd-file-ico" });
            setIcon(ico, "file-text");
            const nameCell = head.createDiv({ cls: "hdd-file-namecell" });
            nameCell.createSpan({
                text: file.split("/").pop() ?? file,
                cls: "hdd-file-path",
                attr: { title: file },
            });
            if (items.length > 1) {
                nameCell.createSpan({
                    cls: "hdd-file-x",
                    text: `×${items.length}`,
                    attr: { title: `同一文件内有 ${items.length} 处重复（点击展开 / 收起）` },
                });
            }
            head.createSpan({
                text: `第 ${items[0].position.startLine + 1} 行`,
                cls: "hdd-file-line hdd-file-loc",
            });

            // 同文档多处重复：默认收敛成「文档卡 + ×N」，点卡头才展开各处位置；
            // 单处重复：卡头直接跳转，不再包一层空的展开壳。
            if (items.length === 1) {
                head.setAttribute("role", "button");
                head.setAttribute("tabindex", "0");
                head.setAttribute("aria-label", `跳转到 ${file} 第 ${items[0].position.startLine + 1} 行`);
                const go = (): void => this.navigateToHeading(items[0]);
                head.addEventListener("click", (e) => {
                    if (e.target instanceof HTMLInputElement) return;
                    go();
                });
                head.addEventListener("keydown", (e) => {
                    if (e.key !== "Enter" && e.key !== " ") return;
                    e.preventDefault();
                    go();
                });
                continue;
            }
            const occurrences = card.createEl("ul", { cls: "hdd-file-occurrences" });
            occurrences.style.display = "none";
            for (const info of items) this.renderOccurrenceRow(occurrences, info, groupTitle);

            const toggle = (): void => {
                const willShow = occurrences.style.display === "none";
                occurrences.style.display = willShow ? "block" : "none";
                card.classList.toggle("is-same-doc-open", willShow);
                head.setAttribute("aria-expanded", String(willShow));
            };
            head.setAttribute("role", "button");
            head.setAttribute("tabindex", "0");
            head.setAttribute("aria-expanded", "false");
            head.addEventListener("click", (e) => {
                if (e.target instanceof HTMLInputElement) return;
                toggle();
            });
            head.addEventListener("keydown", (e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                toggle();
            });
        }
    }

    /** 文档卡内的单处位置行：只承担行号、字数与跳转，不重复堆文件名。 */
    private renderOccurrenceRow(parent: HTMLElement, info: HeadingInfo, groupTitle?: string): void {
        const li = parent.createEl("li", { cls: "hdd-file-item hdd-occurrence" });
        badge(li, { text: `H${info.level}`, cls: "hdd-level-badge", title: `大纲等级 H${info.level}`, tone: "faint" });

        const nameCell = li.createDiv({ cls: "hdd-file-namecell" });
        nameCell.createSpan({
            text: `第 ${info.position.startLine + 1} 行`,
            cls: "hdd-file-path hdd-file-line hdd-file-loc",
        });
        this.createContentLabelEl(li, info);

        li.setAttribute("role", "button");
        li.setAttribute("tabindex", "0");
        li.setAttribute("aria-label", `跳转到 ${info.filePath} 第 ${info.position.startLine + 1} 行`);
        const handleActivate = (e?: Event): void => {
            if (e) {
                const target = e.target as HTMLElement;
                if (target.tagName === "INPUT") return;
            }
            this.navigateToHeading(info);
            li.classList.remove("hdd-flash");
            void li.offsetWidth;
            li.classList.add("hdd-flash");
        };
        li.addEventListener("click", handleActivate);
        li.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleActivate(e);
            }
        });
    }

    /** 单条忽略的二次确认：忽略会写入长期忽略列表，误点后需到设置里手动恢复 */
    private confirmIgnore(name: string, message: string, onOk: () => void): void {
        new ConfirmModal(this.app, `忽略标题 ${name}`, message, "确认忽略", true, onOk).open();
    }

    private async ignoreGroup(title: string, infos: HeadingInfo[]): Promise<void> {
        await this.plugin.ignoreHeading(infos[0]);
        this.refresh();
    }

    private async ignoreSingle(title: string): Promise<void> {
        const infos = this.headingIndex.getExactDuplicates(title);
        if (infos.length > 0) {
            await this.plugin.ignoreHeading(infos[0]);
            this.refresh();
        }
    }

    // ===== 内容字数 =====

    private getContentLabel(info: HeadingInfo): string {
        const cacheKey = `${info.filePath}::${info.position.startLine}`;
        const cached = this.contentLengthCache.get(cacheKey);
        if (cached !== undefined) {
            return `${cached} 字`;
        }
        // 未缓存时不显示"计算中"（会误导用户以为仍在加载），用占位符，preload 后由 applyContentLabels 回填
        return "—";
    }

    /** 创建字数标签并登记，供预加载完成后就地回填（避免重渲染整表、丢失滚动位置与勾选态） */
    private createContentLabelEl(parent: HTMLElement, info: HeadingInfo): void {
        const key = `${info.filePath}::${info.position.startLine}`;
        const el = parent.createSpan({ cls: "hdd-file-count" });
        el.textContent = this.getContentLabel(info);
        const list = this.contentLabelEls.get(key);
        if (list) list.push(el);
        else this.contentLabelEls.set(key, [el]);
    }

    /** 把已缓存的字数回填到本次渲染出的所有标签 */
    private applyContentLabels(): void {
        for (const [key, els] of this.contentLabelEls) {
            const v = this.contentLengthCache.get(key);
            if (v === undefined) continue;
            const text = `${v} 字`;
            for (const el of els) el.textContent = text;
        }
    }

    private async preloadContentLengths(infos: HeadingInfo[]): Promise<void> {
        // 按文件分组，减少读取次数；先过滤已缓存项
        const fileGroups = new Map<string, HeadingInfo[]>();
        for (const info of infos) {
            const cacheKey = `${info.filePath}::${info.position.startLine}`;
            if (this.contentLengthCache.has(cacheKey)) continue;
            const list = fileGroups.get(info.filePath);
            if (list) list.push(info);
            else fileGroups.set(info.filePath, [info]);
        }
        if (fileGroups.size === 0) return;

        const app = this.app;
        const jobs: Promise<void>[] = [];
        for (const [filePath, groupInfos] of fileGroups) {
            const file = app.vault.getAbstractFileByPath(filePath);
            if (!(file instanceof TFile)) continue;
            // 并发读取（带超时），避免串行 await 阻塞导致浏览器卡顿
            jobs.push(
                (async () => {
                    let timer: ReturnType<typeof setTimeout> | undefined;
                    const timeout = new Promise<null>((resolve) => {
                        timer = setTimeout(() => resolve(null), 4000);
                    });
                    try {
                        const content = await Promise.race([app.vault.read(file), timeout]);
                        if (content == null) return;
                        const lines = content.split("\n");
                        for (const info of groupInfos) {
                            const cacheKey = `${info.filePath}::${info.position.startLine}`;
                            const startLine = (info.contentRange?.startLine ?? info.position.startLine) + 1;
                            const endLine = info.contentRange?.endLine ?? lines.length - 1;
                            const text = lines.slice(startLine, endLine + 1).join("\n");
                            this.contentLengthCache.set(cacheKey, countChineseChars(text));
                        }
                    } catch (e) {
                      // 文件读取失败时跳过
                      swallow('duplicate-browser-view:silent', e)
                    } finally {
                        if (timer) clearTimeout(timer);
                    }
                })()
            );
        }
        // M9 修复：原 `await Promise.all(jobs)` 会同时发起全部文件的 vault.read，
        // 大库（数百文件）下瞬时并发读盘可能触发资源/速率限制。改为分批并发（上限 8）。
        const CONCURRENCY = 8;
        for (let i = 0; i < jobs.length; i += CONCURRENCY) {
            const batch = jobs.slice(i, i + CONCURRENCY);
            await Promise.all(batch);
        }
    }

    // ===== 批量操作 =====

    private updateBatchLabel(): void {
        // 多选按钮态与两行的按需显隐统一在此同步
        if (this.multiBtnEl) {
            this.multiBtnEl.textContent = "多选";
            // 2026-11-02：多选按钮搬进头部卡后改用组件统一的开启态类（is-on），
            // 旧的 is-active 在本组件里没有对应样式，留着等于"看不出开着"。
            this.multiBtnEl.classList.toggle("is-on", this.multiselectOn);
        }
        if (this.selectRowEl) {
            this.selectRowEl.style.display = this.multiselectOn ? "flex" : "none";
        }
        if (!this.batchLabelEl) return;
        const groupCount = this.checkedGroups.size;
        let itemCount = 0;
        for (const [, infos] of this.checkedMap) {
            itemCount += infos.length;
        }
        const total = groupCount + itemCount;
        // 无勾选项时隐藏整行批量操作，避免按钮常驻堆砌
        if (this.batchRowEl) {
            this.batchRowEl.style.display = total > 0 ? "flex" : "none";
        }
        if (total > 0) {
            const parts: string[] = [];
            if (groupCount > 0) parts.push(`${groupCount} 个组`);
            if (itemCount > 0) parts.push(`${itemCount} 个标题`);
            this.batchLabelEl.textContent = `已勾选 ${parts.join(" + ")}：`;
        } else {
            this.batchLabelEl.textContent = `批量勾选：`;
        }
    }

    private selectAll(container: HTMLElement): void {
        this.multiselectOn = true;
        container.classList.add("hdd-multiselect");
        const checkboxes = container.querySelectorAll<HTMLInputElement>(".hdd-checkbox");
        checkboxes.forEach((cb) => {
            if (!cb.checked) {
                cb.checked = true;
                cb.dispatchEvent(new Event("change"));
            }
        });
        this.updateBatchLabel();
    }

    private selectAllGroups(container: HTMLElement): void {
        this.multiselectOn = true;
        container.classList.add("hdd-multiselect");
        const groupCbs = container.querySelectorAll<HTMLInputElement>(".hdd-group-checkbox");
        groupCbs.forEach((cb) => {
            if (!cb.checked) {
                cb.checked = true;
                cb.dispatchEvent(new Event("change"));
            }
        });
        this.updateBatchLabel();
    }

    private deselectAll(container: HTMLElement): void {
        this.multiselectOn = false;
        container.classList.remove("hdd-multiselect");
        const checkboxes = container.querySelectorAll<HTMLInputElement>(".hdd-checkbox");
        checkboxes.forEach((cb) => {
            if (cb.checked) {
                cb.checked = false;
                cb.dispatchEvent(new Event("change"));
            }
        });
        const groupCbs = container.querySelectorAll<HTMLInputElement>(".hdd-group-checkbox");
        groupCbs.forEach((cb) => {
            if (cb.checked) {
                cb.checked = false;
                cb.dispatchEvent(new Event("change"));
            }
        });
        this.updateBatchLabel();
    }

    /**
     * 一键合并所有勾选项。
     *
     * P0-2 修复：
     *  1) 原先完全没有二次确认 —— 批量合并会把多处正文替换成链接（等于删段），误点代价不可逆；
     *  2) 原先用 Promise.all 并发跑每一组，而每组内部是 read → splice → modify，
     *     多个组落在同一文档时会互相覆盖各自的旧快照 → 静默丢正文。
     * 现在：先弹确认列出将被改动的文档，再严格串行执行，逐组捕获错误不中断整批。
     */
    private async batchMergeChecked(): Promise<void> {
        if (this.checkedMap.size === 0 && this.checkedGroups.size === 0) {
            new Notice("请先勾选要合并的重复组（组头复选框）或标题。");
            return;
        }

        // 收集待合并的组：以 coreTitle 为键去重，避免整组 + 单标题重复合并
        const mergeTargets = new Map<string, HeadingInfo[]>();
        const pushTarget = (key: string, infos: HeadingInfo[]): void => {
            if (!infos || infos.length < 2) return;
            if (!mergeTargets.has(key)) mergeTargets.set(key, infos);
        };

        // 1) 勾选的整组（组头复选框）：完全重复组 / 相似组的全部标题
        for (const key of this.checkedGroups) {
            if (key.startsWith("exact::")) {
                const title = key.slice("exact::".length);
                pushTarget(title, this.headingIndex.getExactDuplicates(title));
            } else if (key.startsWith("similar::")) {
                const groupKey = key.slice("similar::".length);
                for (const title of groupKey.split("||")) {
                    pushTarget(title, this.headingIndex.getExactDuplicates(title));
                }
            }
        }

        // 2) 勾选的组内单个标题（兼容现有逻辑）
        for (const [title, infos] of this.checkedMap) {
            pushTarget(title, infos);
        }

        if (mergeTargets.size === 0) {
            new Notice("没有可合并的组（每组至少需要 2 个文件）。");
            return;
        }

        // 汇总将被改写的文档（每组信息来源的全部文件），用于确认弹窗
        const affectedFiles = new Set<string>();
        for (const infos of mergeTargets.values()) {
            for (const info of infos) affectedFiles.add(info.filePath);
        }
        const landing = this.plugin.settings?.mergeLanding ?? "inplace";
        const preview = Array.from(affectedFiles)
            .slice(0, 8)
            .map(p => p.split("/").pop() ?? p)
            .join("、");
        const tail = affectedFiles.size > 8 ? ` 等 ${affectedFiles.size} 个文档` : "";

        const ok = await new Promise<boolean>((resolve) => {
            new ConfirmModal(
                this.app,
                "批量合并前确认",
                `即将合并 ${mergeTargets.size} 组重复标题，涉及 ${affectedFiles.size} 个文档（${preview}${tail}）。` +
                (landing === "inplace"
                    ? "就地合并会把重复段落替换为指向主文档的链接，原正文段落将被覆盖。"
                    : "将在库中新建合并审核文件。") +
                "改写前会自动备份到库内 .hdd-backups/ 目录，但改写本身不可撤销。",
                `确认合并 ${mergeTargets.size} 组`,
                true,
                () => resolve(true),
                () => resolve(false)
            ).open();
        });
        if (!ok) {
            new Notice("已取消批量合并，未改动任何文档", NOTICE_MS.important);
            return;
        }

        // 严格串行：同文档的多个组必须基于前一组写回后的最新内容继续处理
        const total = mergeTargets.size;
        let done = 0;
        let failed = 0;
        // 进度反馈：串行合并期间给出「第 x/N」，否则大批量时界面毫无变化，容易以为卡死
        const progress = new Notice(`正在合并 1/${total} 组...`, 0);
        const shortTitle = (s: string): string => (s.length > 16 ? `${s.slice(0, 16)}…` : s);
        let idx = 0;
        // 整批共用一个撤销记录：否则每组各自定稿，"撤销上一次合并"只会回退最后一组，
        // 用户却以为撤销了整批 —— 那比不能撤销更危险。
        this.plugin.mergeExporter?.beginBatchUndo?.();
        try {
            for (const [, infos] of mergeTargets) {
                idx++;
                progress.setMessage(
                    `正在合并 ${idx}/${total} 组：${shortTitle(infos[0]?.original ?? "")}`
                );
                try {
                    await this.plugin.mergeExporter.mergeHeading(infos[0], infos);
                    done++;
                } catch (e) {
                    failed++;
                    console.error("批量合并失败:", e);
                }
            }
        } finally {
            this.plugin.mergeExporter?.endBatchUndo?.();
        }
        progress.hide();

        new Notice(
            failed === 0
                ? `已批量合并 ${done} 组重复标题！`
                : `批量合并完成 ${done} 组，失败 ${failed} 组（详见控制台）`,
            6000
        );
        this.checkedGroups.clear();
        this.checkedMap.clear();
        this.updateBatchLabel();
        this.refresh();
    }

    private async batchIgnoreChecked(): Promise<void> {
        const ignorePromises: Promise<void>[] = [];
        const seenCoreTitles = new Set<string>();

        // 同一个 coreTitle 只忽略一次；已忽略的跳过
        const tryIgnore = (infos: HeadingInfo[]): void => {
            const coreTitle = infos[0]?.coreTitle;
            if (!coreTitle || seenCoreTitles.has(coreTitle)) return;
            if (this.headingIndex.isIgnored(coreTitle)) return;
            seenCoreTitles.add(coreTitle);
            ignorePromises.push(this.plugin.ignoreHeading(infos[0]));
        };

        // 1) 勾选的整组：完全重复组（单 title）或 相似组（含多个 title）
        for (const key of this.checkedGroups) {
            if (key.startsWith("exact::")) {
                const title = key.slice("exact::".length);
                const infos = this.headingIndex.getExactDuplicates(title);
                if (infos.length > 0) tryIgnore(infos);
            } else if (key.startsWith("similar::")) {
                const groupKey = key.slice("similar::".length);
                for (const title of groupKey.split("||")) {
                    const infos = this.headingIndex.getExactDuplicates(title);
                    if (infos.length > 0) tryIgnore(infos);
                }
            }
        }

        // 2) 勾选的组内单个标题（兼容现有逻辑）
        for (const [, infos] of this.checkedMap) {
            tryIgnore(infos);
        }

        if (ignorePromises.length === 0) {
            new Notice("请先勾选要忽略的重复组（组头复选框）或标题。");
            return;
        }

        await Promise.all(ignorePromises);
        new Notice(`已批量忽略 ${ignorePromises.length} 个标题组！可在 设置 → 已忽略标题 中管理。`);
        this.checkedGroups.clear();
        this.checkedMap.clear();
        this.updateBatchLabel();
        this.refresh();
    }

    async onClose(): Promise<void> {
        if (this.refreshTimer) {
            clearTimeout(this.refreshTimer);
        }
    }

    /**
     * 把 query 命中片段包 <mark> 高亮（搜索词为空或纯空白时原样返回）。
     * 先对文本做 HTML 转义，避免标题/文件名中的 HTML 被当作标签注入（XSS 防护）。
     */
    private highlight(text: string, query: string): string {
        const safe = escapeHtml(text);
        const q = query.trim();
        if (!q) return safe;
        // 转义正则特殊字符，避免搜索含 . * ( 等时报错
        const esc = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        try {
            const re = new RegExp(`(${esc})`, "gi");
            return safe.replace(re, "<mark>$1</mark>");
        } catch {
            return safe;
        }
    }

    /** 计算相似组里各标题两两之间的最大相似度（百分比，0-100），用于组头提示 */
    private groupMaxSimilarity(titles: string[]): number {
        let max = 0;
        for (let i = 0; i < titles.length; i++) {
            for (let j = i + 1; j < titles.length; j++) {
                const s = this.headingIndex.getSimilarity(titles[i], titles[j]);
                if (s > max) max = s;
            }
        }
        return Math.round(max * 100);
    }
}
