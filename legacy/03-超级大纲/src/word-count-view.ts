import { ItemView, WorkspaceLeaf, TFile, Notice, MarkdownView, Menu, setIcon } from "obsidian";
import { buildHeaderCard, isHeadCollapsed, setHeadCollapsed } from "./header-card";
import { appendExpandCollapseButtons } from "./expand-collapse";
import { WordCountItem } from "./types";
import {
    countChineseChars,
    countEnglishWords,
    makeKeyboardActivatable,
    enableListArrowNav,
    NOTICE_MS,
} from "./utils";
import { normalizeWordCountLevelFontSizes } from "./settings";
import { flashHighlight, flashReadViewHeading } from "./flash-highlight";
import { DocReplaceModal } from "./doc-replace-modal";
import type { HeadingIndex } from "./heading-index";
import { badge, pill, row as rowSkeleton } from "./design/kit";
import { mountShell } from "./design/shell";

export const WORD_COUNT_VIEW_TYPE = "heading-word-count";

/** 千分位数字（参考稿总计卡与行尾都按 2,345 这种写法，四位数不读串） */
function formatNumber(n: number): string {
    return (n ?? 0).toLocaleString("en-US");
}

export class WordCountView extends ItemView {
    private plugin: any;
    private headingIndex: HeadingIndex;
    private wordCountMode: "chinese" | "english" = "chinese";
    /** 折叠状态：记录被收起的标题 startLine（同文档内唯一），refresh() 重建时不丢失 */
    private collapsed: Set<number> = new Set();
    private debounceTimer: ReturnType<typeof setTimeout> | null = null;
    /** M10 修复：搜索输入防抖定时器（与 refresh 的 debounceTimer 分开，避免互相覆盖） */
    private searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    /** 当前活跃的文件路径（用于过滤无关 modify 事件） */
    private activeFilePath: string = "";
    /** 搜索关键词（空=不过滤） */
    private searchQuery: string = "";
    /** 文档内容搜索结果行号列表（用于"搜索文档内容"模式） */
    private contentSearchHits: { line: number; text: string }[] = [];
    /** 内容命中是否展开全部（超过阈值时默认折叠，避免长文档渲染卡顿） */
    private contentHitsExpanded: boolean = false;
    /** 「显示全部 N 处」是否已点过（超过上限时先只渲染 50 条） */
    private contentHitsShowAll: boolean = false;
    /** 标题命中区是否被手动收起（换搜索词 / 换文件时复位为展开） */
    private titleHitsCollapsed: boolean = false;
    /** 搜索态下单独的折叠集合：与浏览态 collapsed 分开，
     *  否则浏览时收起的章节会让搜索"漏掉"里面的命中项。 */
    private searchCollapsed: Set<number> = new Set();
    /** 每个标题在**整棵树里的真实编号**（如 "2.3.1"），按 startLine 索引。
     *  搜索过滤后不能再用「结果序号 1,2,3」当编号，否则与正文对不上。 */
    private headingNumbers: Map<number, string> = new Map();
    /** 重复命中缓存（按 startLine）：一次 refresh 内 refresh 计数与渲染各查一遍，
     *  搜索时每次重绘还会把所有可见标题再查一遍 —— 缓存后一次 refresh 只算一次。 */
    private dupHitsCache: Map<number, any[]> = new Map();
    /** 增量更新用：startLine → 该行字数文本元素（结构没变时原地改文本，不重建 DOM） */
    private countEls: Map<number, HTMLElement> = new Map();
    /** 增量更新用：总计行字数元素 */
    private totalValueEl: HTMLElement | null = null;
    /** 增量更新用：上次渲染时的标题结构指纹（层级+行号+标题），变了才整树重建 */
    private headingSignature: string = "";
    /** 增量更新用：上次渲染时的设置指纹（字号/模式/阈值等），设置一变必须整树重建 */
    private settingsSig: string = "";
    /** 正文命中「所属章节」查询表（按 startLine 升序） */
    private sectionLookup: { startLine: number; heading: string }[] = [];
    /** 内容命中默认显示条数上限 */
    private readonly CONTENT_HITS_LIMIT = 50;
    /** 列表容器（仅搜索/折叠时重建，工具栏常驻，避免搜索框被销毁导致输入中断） */
    private listContainer: HTMLElement | null = null;
    /** 列表正文容器：标题树 / 搜索结果都渲染到这里，renderListContent 自行清空，避免叠加 */
    private bodyContainer: HTMLElement | null = null;
    /** 折叠/展开全部按钮引用：切换后原地更新文案，无需重建工具栏 */

    /** 搜索范围：title=大纲标题 / content=全文内容 / all=两者 */
    private searchScope: "title" | "content" | "all" = "all";
    /** 当前文档的标题树（供 applyFilter 复用，避免搜索时重新读文件） */
    private currentItems: WordCountItem[] = [];
    private currentLines: string[] = [];
    /** 当前活跃文件路径（用于判断是否需要重建工具栏） */
    private currentFilePath: string = "";
    private dupBadgeEl: HTMLElement | null = null;
    /** 卡头两颗固定语义的展开 / 折叠（[0]=展开，[1]=折叠），禁用态每次渲染跟手更新 */
    private collapseBtns: HTMLButtonElement[] | null = null;
    /** 头部卡概要（当前文件 · 标题数），refresh 时回填 */
    private headSumEl: HTMLElement | null = null;
    /** 列表滚动容器：头部卡在它外面，refresh 的 empty() 再也冲不掉卡头 */
    private scrollEl: HTMLElement | null = null;
    /** 卡片体：工具栏渲染进这里（不重建时保持原样、不打断搜索输入） */
    private toolbarHost: HTMLElement | null = null;
    /** 卡内总计的宿主：工具栏重建时一起建，普通刷新只重填它 */
    private totalHost: HTMLElement | null = null;
    private searchInputEl: HTMLInputElement | null = null;
    /** v2.0.51：渲染令牌，丢弃过期的异步渲染，防止编辑高频触发时旧渲染覆盖新内容（闪烁根因） */
    private renderToken: number = 0;
    /** 上次用于构建工具栏的文件路径，仅在切换文件时才重建工具栏（编辑时不整块重绘） */
    private toolbarFilePath: string = "";

    constructor(leaf: WorkspaceLeaf, plugin: any, headingIndex: HeadingIndex) {
        super(leaf);
        this.plugin = plugin;
        this.headingIndex = headingIndex;
    }

    getViewType(): string {
        return WORD_COUNT_VIEW_TYPE;
    }

    getDisplayText(): string {
        return "大纲字数";
    }

    getIcon(): string {
        return "hash";
    }

    updateMode(mode: "chinese" | "english") {
        this.wordCountMode = mode;
        this.refresh();
    }

    /**
     * 工具栏单位胶囊（字符 / 词）。批次 01：从卡头搬进工具栏，与搜索并成一条。
     * 只切换「总计」按哪套口径计数并写回设置；行尾本身是双值并列，不做信息裁剪。
     */
    private renderUnitTabs(container: HTMLElement): void {
        // 2026-12-07：改成设计系统 v1.1 的分段切换（.ds-seg--dual）。
        // 这是「二选一且必须看得见此刻选了谁」的标准形态，双生视图切换、
        // 比例切换都复用它 —— 页面只换图标与文案，壳只有一套。
        const tabs = container.createDiv({
            cls: "ds-seg ds-seg--dual wc-unit-tabs",
            attr: { role: "group", "aria-label": "统计单位" },
        });
        const makeTab = (mode: "chinese" | "english", label: string, icon: string) => {
            const active = this.wordCountMode === mode;
            const tab = tabs.createEl("button", {
                cls: `ds-seg__item${active ? " is-on" : ""}`,
                attr: { "aria-pressed": String(active), title: `总计按「${label}」统计` },
            });
            const ic = tab.createSpan({ cls: "wc-unit-icon" });
            setIcon(ic, icon);
            tab.createSpan({ text: label });
            tab.addEventListener("click", (e) => {
                e.stopPropagation();
                if (this.wordCountMode === mode) return;
                this.wordCountMode = mode;
                try {
                    if (this.plugin?.settings) {
                        this.plugin.settings.wordCountMode = mode;
                        void this.plugin.saveSettings?.();
                    }
                } catch (err) {
                    console.warn("[HDD] 保存统计单位失败", err);
                }
                this.refresh();
            });
        };
        makeTab("chinese", "字符", "type");
        makeTab("english", "词", "languages");
    }

    async onOpen(): Promise<void> {
        // 统计单位初值与设置对齐（设置变更时 main.ts 会再调 updateMode）
        this.wordCountMode =
            this.plugin?.settings?.wordCountMode === "english" ? "english" : "chinese";
        // 搜索范围跟随设置记忆（常年固定用某一个范围时，不必每次重开都切）
        this.searchScope = this.loadSearchScope();
        // ↑↓ 在标题行 / 正文命中之间移动焦点（原先只能反复 Tab）
        enableListArrowNav(this.contentEl);
        // T3c（2026-12-06）：头部卡改走 buildHeaderCard，并放到 refresh 的 empty() 之外。
        // 旧写法在 onOpen 里手搭卡、而 refresh() 第一件事就是 contentEl.empty() ——
        // 首次刷新就把卡头与单位胶囊一起抹掉，切文件后视图顶部只剩搜索栏。
        this.contentEl.addClass("hd-wc");
        // 通用骨架（design/shell.ts）：卡头进 head，列表进自己的滚动层
        const shell = mountShell(this.contentEl, { mode: "inner" });
        const headCard = buildHeaderCard(shell.head, {
            title: "大纲与字数统计",
            // 批44：原来靠手写 "hd-card" 类名冒充卡片材质，改成组件的 card 开关（B10 手写通用件）
            card: true,
            cls: "wc-headcard",
            summary: { text: "…", title: "当前文件 · 标题数" },
            collapsed: isHeadCollapsed(this.plugin, "wordCount"),
            onToggleCollapsed: (c) => setHeadCollapsed(this.plugin, "wordCount", c),
            // 批次 01：重建 / 替换 收进「⋯」；展开 / 折叠仍是两颗固定图标（2026-12-03 定稿，
            // 不许回退到菜单里 —— 图标语义固定、点下去必须有反应）。
            more: [
                {
                    label: "重建索引",
                    icon: "refresh-cw",
                    group: "index",
                    onClick: () => {
                        void this.plugin
                            .rebuildIndex("manual")
                            .then(() => {
                                this.toolbarFilePath = "";
                                this.refresh();
                            })
                            .catch((err: unknown) => {
                                console.warn("rebuild index error:", err);
                            });
                    },
                },
                {
                    label: "文档内替换…",
                    icon: "replace",
                    group: "edit",
                    onClick: () => {
                        new DocReplaceModal(
                            this.app,
                            this.activeFilePath,
                            this.plugin.settings.replaceExclusions
                        ).open();
                    },
                },
            ],
            buildBody: (body) => {
                this.toolbarHost = body;
            },
        });
        this.headSumEl = headCard.head.querySelector(".hd-hcard-sum") as HTMLElement | null;
        // 重复计数从工具栏搬进卡头，跟着标题数一起当状态看；显隐与文案由 updateDupBadge 维护
        const headActs = headCard.head.querySelector(".hd-hcard-acts") as HTMLElement | null;
        const dupBadge = badge(headCard.head, { text: "0 处重复", tone: "dup", cls: "word-count-dup-warn-badge" });
        dupBadge.title = "本文档存在跨库重复的大纲标题";
        if (headActs) headCard.head.insertBefore(dupBadge, headActs);
        makeKeyboardActivatable(dupBadge, "清空搜索，查看本文全部重复标题");
        dupBadge.addEventListener("click", () => {
            // 清空搜索让用户看到全部重复项高亮。
            // 注意也要清空输入框本身：只改 this.searchQuery 会出现"框里还有词、列表却不过滤"
            this.searchQuery = "";
            if (this.searchInputEl) this.searchInputEl.value = "";
            this.resetSearchViewState();
            this.applyFilter();
        });
        this.dupBadgeEl = dupBadge;

        // 两颗固定语义的展开 / 折叠：插在「⋯」之前。头卡只建一次，所以按钮引用留在字段里，
        // 由 renderListContent 每次跟手刷新禁用态（没有可展开项时「展开全部」必须置灰）。
        if (headActs) {
            const collapseHost = headCard.head.createDiv({ cls: "wc-head-collapse" });
            headCard.head.insertBefore(collapseHost, headActs);
            this.collapseBtns = appendExpandCollapseButtons(
                collapseHost,
                {
                    canExpand: this.activeCollapseSet().size > 0,
                    canCollapse: true,
                    expandTitle: "展开全部（搜索态=展开搜索结果；浏览态=展开整篇大纲）",
                    collapseTitle: "折叠全部（只折叠有子项的标题）",
                    onExpand: () => {
                        this.activeCollapseSet().clear();
                        this.renderListContent();
                    },
                    onCollapse: () => {
                        const set = this.activeCollapseSet();
                        set.clear();
                        this.collapseAll(set, this.currentItems);
                        this.renderListContent();
                    },
                },
                // 固定语义的图标按钮走 v1.1 的 .ds-btn--icon：正方形 26 命中区，
                // 不再用 48 宽的 ghost（390 窄栏里省下 44px 给标题）
                "ds-btn ds-btn--icon ds-btn--ghost wc-head-collapse-btn"
            );
        }
        // 列表放进独立滚动层；卡头/卡体在它外面，refresh 只清这一层
        this.scrollEl = shell.body.createDiv({ cls: "word-count-scroll" });
        const debouncedRefresh = () => {
            if (this.debounceTimer) clearTimeout(this.debounceTimer);
            this.debounceTimer = setTimeout(() => this.refresh(), 250);
        };

        this.registerEvent(
            this.app.workspace.on("active-leaf-change", () => {
                const newPath = this.app.workspace.getActiveFile()?.path ?? "";
                // M10 修复：仅当实际文件切换时才重置搜索/折叠态。
                // 否则点击大纲跳转会把焦点切到正文视图，误触发重置导致"搜索结果一点击就消失"。
                if (newPath === this.activeFilePath) return;
                this.activeFilePath = newPath;
                this.toolbarFilePath = ""; // 切换文件强制重建工具栏
                this.searchQuery = "";    // 切换文件清空搜索词，避免新文档带旧词显示"无匹配"
                this.searchScope = this.loadSearchScope();
                this.contentHitsExpanded = false;
                this.resetCrossDocumentState(); // M10：清空折叠态/正文命中，避免泄露到新文档
                debouncedRefresh();
            })
        );

        // 仅监听 vault.modify：编辑时 metadataCache.changed 也会触发，
        // 双监听会造成同一编辑两次刷新（闪烁根因之一）。modify 已覆盖内容变更。
        this.registerEvent(
            this.app.vault.on("modify", (file) => {
                // 仅当修改的文件是当前活跃文件时才刷新
                if (file instanceof TFile && file.path === this.activeFilePath) {
                    debouncedRefresh();
                }
            })
        );

        // H4 修复：同面板内通过内部链接 / 前进后退 / Quick Switcher 切换文件时，
        // active-leaf-change 不触发，导致本视图停留在旧文档、重复角标算错。
        this.registerEvent(
            this.app.workspace.on("file-open", (file) => {
                // 仅当文件真的变化时才重置（同文件不重置，保护搜索/折叠态）
                if (file?.path === this.activeFilePath) return;
                this.activeFilePath = file?.path ?? "";
                this.toolbarFilePath = "";
                this.searchQuery = "";
                this.searchScope = this.loadSearchScope();
                this.contentHitsExpanded = false;
                this.resetCrossDocumentState(); // M10：清空折叠态/正文命中，避免泄露到新文档
                debouncedRefresh();
            })
        );

        this.activeFilePath = this.app.workspace.getActiveFile()?.path ?? "";
        this.refresh();
    }

    /**
     * T3f：空态时把头卡概要与工具栏一起复位。
     * 旧写法在这两个分支里只清列表，卡头概要和「范围 / 搜索 / 更多」还留着上一份文档的，
     * 用户看到「421 个标题」配一句「未打开文件」，且那些按钮仍可点。
     */
    private resetHeadForEmpty(message: string): void {
        this.headSumEl?.setText("—");
        if (this.headSumEl) this.headSumEl.title = message;
        this.toolbarHost?.empty();
        this.totalHost = null;
        this.dupBadgeEl = null;
        this.searchInputEl = null;
    }

    /** M10 修复：切换文档时清空"仅当前文档有效"的视图状态，防止泄露到下一文档 */
    private resetCrossDocumentState(): void {
        this.collapsed.clear();
        this.searchCollapsed.clear();
        this.contentSearchHits = [];
        this.contentHitsExpanded = false;
        this.contentHitsShowAll = false;
        this.titleHitsCollapsed = false;
        this.headingNumbers.clear();
        this.dupHitsCache.clear();
        this.countEls.clear();
        this.totalValueEl = null;
        this.headingSignature = "";
        this.settingsSig = "";
        this.sectionLookup = [];
        this.currentItems = [];
        this.currentLines = [];
    }

    refresh(): void {
        // 2026-12-03 修：不能用 containerEl.children[1] 假定 view-content 的位置 ——
        // 通用导航卡（.hd-nav-card）会被插到 .view-content 之前，children[1] 就变成了那张横条，
        // 工具栏被塞进导航条里（字数视图「范围 / 更多」挤成窄条、搜索框消失就是这么来的）。
        const container = this.scrollEl ?? this.contentEl;
        const scrollTop = container.scrollTop;
        // 每次刷新递增令牌；异步读取完成后比对，过期渲染直接丢弃（防闪烁核心）
        const myToken = ++this.renderToken;

        const activeFile = this.app.workspace.getActiveFile();
        if (!activeFile) {
            container.empty();
            this.listContainer = null;
            this.toolbarFilePath = "";
            // M10 修复：清空 stale 数据，避免后续 applyFilter 渲染旧文档内容
            this.resetCrossDocumentState();
            container.createEl("p", { text: "未打开文件", cls: "word-count-empty" });
            this.resetHeadForEmpty("未打开文件");
            return;
        }

        const cache = this.app.metadataCache.getFileCache(activeFile);
        if (!cache?.headings?.length) {
            container.empty();
            this.listContainer = null;
            this.toolbarFilePath = "";
            // M10 修复：清空 stale 数据，避免后续 applyFilter 渲染旧文档内容
            this.resetCrossDocumentState();
            container.createEl("p", { text: "此文档没有大纲标题", cls: "word-count-empty" });
            this.resetHeadForEmpty("此文档没有大纲标题");
            return;
        }

        this.app.vault.read(activeFile).then(content => {
            // 过期令牌：编辑高频触发时，旧异步结果丢弃，避免覆盖新内容造成的闪烁
            if (myToken !== this.renderToken) return;

            const lines = content.split("\n");
            const items = this.buildWordCountTree(cache.headings!, lines);
            const signature = this.headingsSignature(cache.headings!);
            const settingsSig = this.settingsSignature();
            this.currentItems = items;
            this.currentLines = lines;
            // 头部概要：只放标题数（文件名太长会挤掉右侧胶囊）；文件名进 title
            this.headSumEl?.setText(`当前文件 · ${cache.headings?.length ?? 0} 个标题`);
            if (this.headSumEl) this.headSumEl.title = `${activeFile.basename} · ${cache.headings?.length ?? 0} 个标题`;
            this.currentFilePath = activeFile.path;
            // 一次 refresh 内「重复判定」只算一次（计数与渲染共用；搜索重绘不再整批重算）
            this.dupHitsCache.clear();
            // 记下每个标题在整棵树里的真实编号（搜索过滤后仍显示 "2.3.1" 而不是 "1"）
            this.headingNumbers.clear();
            this.assignHeadingNumbers(items);
            // 正文命中「所属章节」查询表（按文档顺序，行号升序）
            this.sectionLookup = this.flattenItems(items).map((it) => ({
                startLine: it.startLine,
                heading: it.heading,
            }));

            // 结构没变（只是正文改了字数）→ 原地更新文本，不重建 DOM。
            // 编辑时原来每 250ms 就把整棵树重造一遍，长文档输入会抖、滚动位置也会跳。
            const canPatchInPlace =
                !this.searchQuery.trim() &&
                this.headingSignature === signature &&
                this.settingsSig === settingsSig &&
                this.toolbarFilePath === activeFile.path &&
                !!this.bodyContainer?.isConnected;
            if (canPatchInPlace) {
                this.updateCountsInPlace(items);
                requestAnimationFrame(() => {
                    container.scrollTop = scrollTop;
                });
                return;
            }

            // 统计当前文档内重复标题数（含同文档重复）
            let dupCountInDoc = 0;
            if (this.headingIndex.isReady()) {
                for (const item of this.flattenItems(items)) {
                    if (this.getDuplicateHits(item.heading, item.startLine).length > 0) {
                        dupCountInDoc++;
                    }
                }
            }

            // 仅当"切换文件"或首次时重建工具栏（编辑时不整块重绘，消除闪烁）。
            // toolbarFilePath 在 onOpen 的 active-leaf-change 中清空以强制切换。
            if (this.toolbarFilePath !== activeFile.path || !this.listContainer || !this.listContainer.isConnected) {
                container.empty();
                this.toolbarHost?.empty();
                this.dupBadgeEl = null;
                this.searchInputEl = null;
                this.renderToolbar(this.toolbarHost ?? container);
                this.toolbarFilePath = activeFile.path;
            } else {
                // 工具栏没重建：重复数仍要跟手更新（编辑一处标题就可能从 0 变 1）
                this.updateDupBadge(dupCountInDoc);
            }

            // 列表容器：仅在此处重建（搜索/折叠/编辑只动这里）
            if (!this.listContainer || !this.listContainer.isConnected) {
                this.listContainer = container.createDiv({ cls: "word-count-list" });
            } else {
                this.listContainer.empty();
            }

            // 总计在卡内：工具栏不重建时也要跟手更新（编辑正文会改总字数）
            if (this.totalHost?.isConnected) {
                this.totalHost.empty();
                this.renderTotalRow(this.totalHost, items, activeFile.basename);
            }
            // 正文容器独立，renderListContent 自行清空，避免多次渲染叠加
            this.bodyContainer = this.listContainer.createDiv({ cls: "word-count-body" });
            this.headingSignature = signature;
            this.settingsSig = settingsSig;
            this.renderListContent();

            requestAnimationFrame(() => { container.scrollTop = scrollTop; });
        });
    }

    /** 仅重建列表（搜索/折叠用），保留工具栏与搜索框焦点 */
    private applyFilter(): void {
        this.renderListContent();
    }

    /** M10 修复：搜索输入防抖（200ms），避免每次按键都全文扫描 + 整树重建 */
    private scheduleApplyFilter(): void {
        if (this.searchDebounceTimer) clearTimeout(this.searchDebounceTimer);
        this.searchDebounceTimer = setTimeout(() => {
            this.searchDebounceTimer = null;
            this.applyFilter();
            // 搜索时把结果滚动到顶部，避免内容命中区沉在底部不易查看
            if (this.searchQuery.trim()) {
                const c = this.contentEl;
                if (c) c.scrollTop = 0;
            }
        }, 200);
    }

    /** 统计「真正命中关键词」的标题数（不含为提供上下文而保留的子项），用于结果计数展示 */
    private countMatchedItems(items: WordCountItem[], query: string): number {
        const q = query.toLowerCase();
        let n = 0;
        for (const it of items) {
            if (it.heading.toLowerCase().includes(q)) n += 1;
            if (it.children.length > 0) n += this.countMatchedItems(it.children, q);
        }
        return n;
    }

    /** 根据当前搜索词渲染列表内容（不触碰工具栏/搜索框）。正文容器自行清空，避免叠加。 */
    /** 「展开全部」的禁用态跟随当前折叠集合（两个集合分开记账，不能闭包快照） */
    private syncCollapseButtons(): void {
        const btns = this.collapseBtns;
        if (!btns || btns.length < 2) return;
        const canExpand = this.activeCollapseSet().size > 0;
        btns[0].disabled = !canExpand;
        btns[0].classList.toggle("is-disabled", !canExpand);
        btns[1].disabled = false;
        btns[1].classList.remove("is-disabled");
    }

    private renderListContent(): void {
        if (!this.bodyContainer) return;
        this.syncCollapseButtons();
        const body = this.bodyContainer;
        body.empty();
        // 旧行元素已随 empty() 销毁，增量更新索引必须同步清空
        this.countEls.clear();
        // v2.0.58：把「各层级字号」写进 CSS 变量，标题字号随层级递减（用户可自行分配）
        this.applyLevelFontVars(body);
        const items = this.currentItems;
        const lines = this.currentLines;

        const wantTitle = this.searchScope === "title" || this.searchScope === "all";
        const wantContent = this.searchScope === "content" || this.searchScope === "all";

        if (!this.searchQuery.trim()) {
            this.contentSearchHits = [];
            this.renderTree(body, items);
            return;
        }

        const q = this.searchQuery.trim();
        // 命中标题树的子项是「上下文」而非命中项，计数只算真正命中的标题
        const filtered = wantTitle ? this.filterItems(items, q) : [];
        const titleCount = wantTitle ? this.countMatchedItems(filtered, q) : 0;
        // 范围不含「全文」时清掉上次命中，避免切换范围后残留旧结果/旧计数
        this.contentSearchHits = wantContent ? this.searchContent(lines, q) : [];
        const contentCount = this.contentSearchHits.length;

        if (titleCount === 0 && contentCount === 0) {
            body.createEl("p", { text: `无匹配「${q}」的结果`, cls: "word-count-empty" });
            return;
        }

        // 两个结果区各自成块并带区头，先渲染出来，再由顶部概览条按它们做跳转锚点
        const titleSection = titleCount > 0 ? body.createDiv({ cls: "word-count-title-hits" }) : null;
        const contentSection = contentCount > 0 ? body.createDiv({ cls: "word-count-content-hits" }) : null;

        if (titleSection) {
            const collapsed = this.titleHitsCollapsed;
            const head = titleSection.createDiv({ cls: "word-count-hits-header" });
            // 折叠标记用 Lucide：字符 ▸/▾ 的字形与基线随系统字体漂移，和旁边的 12px 标题对不齐
            setIcon(
                head.createSpan({ cls: "word-count-hits-caret" }),
                collapsed ? "chevron-right" : "chevron-down"
            );
            head.createSpan({
                cls: "word-count-hits-title",
                text: `标题匹配 ${titleCount} 个`,
            });
            makeKeyboardActivatable(head, `标题匹配 ${titleCount} 个，${collapsed ? "展开" : "收起"}`);
            head.addEventListener("click", () => {
                this.titleHitsCollapsed = !this.titleHitsCollapsed;
                this.renderListContent();
            });
            // 收起时只留区头（顶部概览条仍显示命中数）
            if (!collapsed) this.renderTree(titleSection, filtered);
        }
        if (contentSection) this.renderContentHits(contentSection);

        this.renderSearchSummary(body, {
            title: wantTitle ? titleCount : null,
            content: wantContent ? contentCount : null,
            titleSection,
            contentSection,
        });
    }

    /**
     * 渲染搜索结果概览条（吸顶在列表最上方）。
     * 背景：范围=全部时正文命中区排在大纲命中区下面，大纲一长（命中标题会把子项一并展开）
     * 就把正文结果挤出视野，用户以为"全文根本没搜"。现在两组数量常驻顶部，且可一键跳到对应结果区。
     */
    private renderSearchSummary(
        body: HTMLElement,
        info: {
            /** null = 本次搜索范围不含标题 */
            title: number | null;
            /** null = 本次搜索范围不含全文 */
            content: number | null;
            titleSection: HTMLElement | null;
            contentSection: HTMLElement | null;
        }
    ): void {
        const bar = body.createDiv({ cls: "word-count-search-summary" });
        // 结果区已先渲染，这里把概览条移到最前面
        body.insertBefore(bar, body.firstChild);
        bar.createSpan({ cls: "word-count-search-summary-label", text: "找到" });

        const addChip = (
            text: string,
            count: number,
            target: HTMLElement | null,
            kind: "title" | "content"
        ): void => {
            const chip = bar.createSpan({ cls: `word-count-search-chip is-${kind}` });
            chip.setText(text);
            if (count <= 0 || !target) {
                chip.addClass("is-empty");
                chip.setAttribute("aria-disabled", "true");
                return;
            }
            chip.setAttribute("title", "点击跳到该结果区");
            makeKeyboardActivatable(chip, `${text}，跳到该结果区`);
            chip.addEventListener("click", () => {
                // 该组被收起时先展开（否则跳过去只看到一个折叠区头），重渲染后旧节点失效，按类名重找
                const collapsed =
                    (kind === "content" && !this.contentHitsExpanded) ||
                    (kind === "title" && this.titleHitsCollapsed);
                if (collapsed) {
                    if (kind === "content") this.contentHitsExpanded = true;
                    else this.titleHitsCollapsed = false;
                    this.renderListContent();
                    const sel = kind === "title" ? ".word-count-title-hits" : ".word-count-content-hits";
                    requestAnimationFrame(() => {
                        body.querySelector(sel)?.scrollIntoView({ block: "start", behavior: "smooth" });
                    });
                    return;
                }
                target.scrollIntoView({ block: "start", behavior: "smooth" });
            });
        };

        if (info.title !== null) addChip(`标题 ${info.title} 个`, info.title, info.titleSection, "title");
        if (info.content !== null) addChip(`正文 ${info.content} 处`, info.content, info.contentSection, "content");
    }

    /** 扁平化所有标题项（用于统计） */
    private flattenItems(items: WordCountItem[]): WordCountItem[] {
        const result: WordCountItem[] = [];
        for (const item of items) {
            result.push(item);
            result.push(...this.flattenItems(item.children));
        }
        return result;
    }

    /** 按整棵树的层级顺序写入真实编号（"1" / "1.2" / "1.2.3"），供搜索结果沿用 */
    private assignHeadingNumbers(items: WordCountItem[], prefix: number[] = []): void {
        for (let i = 0; i < items.length; i++) {
            const nums = [...prefix, i + 1];
            this.headingNumbers.set(items[i].startLine, nums.join("."));
            if (items[i].children.length > 0) this.assignHeadingNumbers(items[i].children, nums);
        }
    }

    /** 当前生效的折叠集合：搜索态与浏览态分开，互不污染 */
    private activeCollapseSet(): Set<number> {
        return this.searchQuery.trim() ? this.searchCollapsed : this.collapsed;
    }

    /** 标题结构指纹：只在"标题增删改 / 行号位移"时变化，用于决定要不要整树重建 */
    private headingsSignature(headings: any[]): string {
        let sig = "";
        for (const h of headings) {
            sig += `${h.level}:${h.position.start.line}:${h.heading}\u0001`;
        }
        return sig;
    }

    /** 设置指纹：字号、中英模式、相似阈值等任何设置变更都要求整树重建（增量更新不覆盖这些） */
    private settingsSignature(): string {
        try {
            return JSON.stringify(this.plugin?.settings ?? {});
        } catch {
            return "";
        }
    }

    /**
     * 行尾字数文本：参考稿 R2 口径 —— 同时给出「字符 / 词」两个数，
     * 不再按设置二选一。两个口径并列，扫读时不用来回切设置。
     */
    private countTextFor(item: WordCountItem): string {
        return `${formatNumber(item.charCount)} / ${formatNumber(item.wordCount)}`;
    }

    /** 行尾字数的悬停说明：补回原先「自身 / 含子章节」这层信息（正文只放两个数字） */
    private countTitleFor(item: WordCountItem): string {
        const totalChars = item.totalCharCount ?? item.charCount;
        const totalWords = item.totalWordCount ?? item.wordCount;
        return [
            `第 ${item.startLine + 1} 行`,
            `字符 ${formatNumber(item.charCount)}（含子章节 ${formatNumber(totalChars)}）`,
            `词 ${formatNumber(item.wordCount)}（含子章节 ${formatNumber(totalWords)}）`,
        ].join(" · ");
    }

    /**
     * 结构没变时原地更新字数，不重建 DOM。
     * 背景：编辑时每 250ms 就把整棵树（几百个标题）重造一遍，长文档输入明显抖动、滚动位置也跳。
     * 只改文本后滚动位置与折叠态都天然保持。
     */
    private updateCountsInPlace(items: WordCountItem[]): void {
        for (const item of this.flattenItems(items)) {
            const el = this.countEls.get(item.startLine);
            if (el) {
                el.setText(this.countTextFor(item));
                el.setAttribute("title", this.countTitleFor(item));
            }
        }
        if (this.totalValueEl) {
            // 总计卡里数字单独占位，单位在上一行 label 里说明，这里只写数字（带千分位）
            this.totalValueEl.setText(formatNumber(this.documentTotalCount(items)));
        }
    }

    /** frontmatter（笔记属性）结束后的第一行；无属性块返回 0 */
    private bodyStartLine(lines: string[]): number {
        if (lines.length === 0 || lines[0].trim() !== "---") return 0;
        const scanEnd = Math.min(lines.length, 200);
        for (let i = 1; i < scanEnd; i++) {
            const t = lines[i].trim();
            if (t === "---" || t === "...") return i + 1;
        }
        return 0;
    }

    /** 全文总字数：各标题小节之和 + 首个标题之前的正文（原来完全没计入） */
    private documentTotalCount(items: WordCountItem[]): number {
        const chinese = this.wordCountMode === "chinese";
        let sum = items.reduce(
            (s, it) => s + (chinese ? (it.totalCharCount ?? it.charCount) : (it.totalWordCount ?? it.wordCount)),
            0
        );
        const firstHeading = items.length > 0 ? items[0].startLine : this.currentLines.length;
        const start = this.bodyStartLine(this.currentLines);
        if (firstHeading > start) {
            const prefix = this.currentLines.slice(start, firstHeading).join("\n");
            sum += chinese ? countChineseChars(prefix) : countEnglishWords(prefix);
        }
        return sum;
    }

    /** 某一行所属的最近上级标题（sectionLookup 按行号升序，二分查找） */
    private sectionHeadingForLine(line: number): { startLine: number; heading: string } | null {
        const arr = this.sectionLookup;
        let lo = 0;
        let hi = arr.length - 1;
        let ans = -1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (arr[mid].startLine <= line) {
                ans = mid;
                lo = mid + 1;
            } else {
                hi = mid - 1;
            }
        }
        return ans >= 0 ? arr[ans] : null;
    }

    /** 搜索范围持久化：读取（非法值回落"全部"） */
    private loadSearchScope(): "all" | "title" | "content" {
        const saved = this.plugin?.settings?.wordCountSearchScope;
        return saved === "title" || saved === "content" ? saved : "all";
    }

    /** 搜索范围持久化：写回设置（失败不影响界面） */
    private persistSearchScope(): void {
        try {
            if (!this.plugin?.settings) return;
            this.plugin.settings.wordCountSearchScope = this.searchScope;
            void this.plugin.saveSettings?.();
        } catch (e) {
            console.warn("[HDD] 保存搜索范围失败", e);
        }
    }

    /** 换搜索词 / 切范围 / 清空搜索时，复位"只对当前这批结果有效"的临时状态 */
    private resetSearchViewState(): void {
        this.titleHitsCollapsed = false;
        this.searchCollapsed.clear();
        this.contentHitsShowAll = false;
        this.contentSearchHits = [];
    }

    /**
     * v2.0.51：获取某标题的重复命中（合并跨文档 + 同文档）。
     * - 跨文档：findCollectedElsewhere 排除自身文件，命中其它文件同名标题。
     * - 同文档：开启 detectSameFileDuplicates 时，sameFileDuplicates 命中本文件内其它同名位置。
     * 返回合并后的 HeadingInfo[]（去重）。
     */
    private getDuplicateHits(heading: string, startLine: number): any[] {
        const cached = this.dupHitsCache.get(startLine);
        if (cached) return cached;
        const cross = this.headingIndex.findCollectedElsewhere(this.activeFilePath, heading);
        const hits: any[] = [...cross];
        if (this.headingIndex.detectSameFileDuplicatesEnabled()) {
            const core = this.headingIndex.computeCoreTitle(heading);
            if (core) {
                const sameFile = this.headingIndex.sameFileDuplicates(this.activeFilePath, core, startLine);
                for (const h of sameFile) {
                    if (!hits.some((x) => x.filePath === h.filePath && x.position.startLine === h.position.startLine)) {
                        hits.push(h);
                    }
                }
            }
        }
        this.dupHitsCache.set(startLine, hits);
        return hits;
    }

    /** 按搜索关键词过滤标题树 */
    private filterItems(items: WordCountItem[], query: string): WordCountItem[] {
        const q = query.toLowerCase();
        const result: WordCountItem[] = [];
        for (const item of items) {
            if (item.heading.toLowerCase().includes(q)) {
                // 命中：只保留「同样命中」的后代（祖先链仍保留，用来表达层级）。
                // 原实现把命中项的全部子项原样带进来当上下文：一个大章节命中就铺满整屏，
                // 把下面的正文命中区顶出视野（用户误以为"全文没搜到"的根因）。
                const matchedChildren = item.children.length > 0 ? this.filterItems(item.children, query) : [];
                result.push({ ...item, children: matchedChildren });
            } else if (item.children.length > 0) {
                // 未命中但子项可能命中：递归过滤子项
                const filteredChildren = this.filterItems(item.children, query);
                if (filteredChildren.length > 0) {
                    result.push({ ...item, children: filteredChildren });
                }
            }
        }
        return result;
    }

    /** 在文档内容中搜索关键词（非标题行），返回命中行列表 */
    private searchContent(lines: string[], query: string): { line: number; text: string }[] {
        const q = query.toLowerCase();
        const hits: { line: number; text: string }[] = [];
        // frontmatter（笔记属性）不是正文：搜属性值不该被算成"正文命中"（否则点了跳到属性区）
        const bodyStart = this.bodyStartLine(lines);
        for (let i = bodyStart; i < lines.length; i++) {
            const trimmed = lines[i].trimStart();
            // 跳过标题行（已有标题搜索覆盖）
            if (/^#{1,6}\s/.test(trimmed)) continue;
            const lower = trimmed.toLowerCase();
            if (lower.includes(q)) {
                // 以首个命中词为中心取窗口，保证关键词落在可见片段内、便于辨认
                const at = lower.indexOf(q);
                const winStart = Math.max(0, at - 24);
                const winEnd = Math.min(trimmed.length, winStart + 100);
                const snippet = trimmed.slice(winStart, winEnd);
                const text = (winStart > 0 ? "…" : "") + snippet + (winEnd < trimmed.length ? "…" : "");
                hits.push({ line: i, text });
            }
        }
        return hits;
    }

    /** 渲染顶部工具栏 */
    private renderToolbar(container: HTMLElement): void {
        const toolbar = container.createDiv({ cls: "word-count-toolbar" });

        // 第一行：搜索栏独占一行（不再与胶囊挤在一行）
        const searchRow = toolbar.createDiv({ cls: "word-count-search-row" });
        const searchWrap = searchRow.createDiv({ cls: "word-count-search-wrap" });
        // 用 Obsidian 图标而非 🔍 emoji：emoji 的基线与字号随系统字体漂移，
        // 在输入框里既不对齐也显突兀；图标可跟随 --text-* 变量着色。
        const searchIcon = searchWrap.createSpan({ cls: "word-count-search-icon" });
        setIcon(searchIcon, "search");
        const input = searchWrap.createEl("input", {
            type: "text",
            placeholder: "搜索标题或文档内容…",
            cls: "word-count-search-input",
            value: this.searchQuery,
        });
        this.searchInputEl = input;
        input.addEventListener("input", () => {
            this.searchQuery = input.value;
            // 换了搜索词就把两组结果重新展开（手动收起只对当前这个词有效，换词要能立刻看到结果）
            this.resetSearchViewState();
            if (this.searchQuery.trim() && this.searchScope !== "title") {
                this.contentHitsExpanded = true;
            }
            // M10 修复：原来每次按键都整树重建 + 全文扫描，10k 行文档明显卡顿。改为防抖。
            this.scheduleApplyFilter();
        });
        input.addEventListener("keydown", (e) => {
            if (e.key === "Escape") {
                this.searchQuery = "";
                input.value = "";
                this.resetSearchViewState();
                this.applyFilter();
            }
            // Enter 时跳到首个搜索结果
            if (e.key === "Enter" && this.searchQuery.trim()) {
                this.jumpToFirstSearchResult();
            }
        });

        // 单排工具栏：搜索 → 单位胶囊（字符 / 词）→ 范围。
        // 单位胶囊原在卡头，和搜索分成两处；批次 01 合并成一条，卡头只留标题与整体动作。
        this.renderUnitTabs(toolbar);

        // 搜索范围：收敛为**单个**按钮，点击弹出菜单切换（原来「标题 / 全部 / 全文」三个
        // 并排按钮占位太宽，用户反馈要收敛）。当前范围直接显示在按钮上。
        const scopeWrap = toolbar.createDiv({ cls: "word-count-scope" });
        const scopeLabelOf = (): string => {
            const t =
                this.searchScope === "title" ? "标题"
                : this.searchScope === "content" ? "全文"
                : "全部";
            return `范围：${t}`;
        };
        const scopeBtn = scopeWrap.createEl("button", {
            cls: "word-count-scope-btn is-scope-toggle",
        });
        // 文案单独放一层：直接 scopeBtn.setText 会连右侧 chevron 一起清掉
        const scopeLabelEl = scopeBtn.createSpan({ cls: "word-count-scope-label", text: scopeLabelOf() });
        setIcon(scopeBtn.createSpan({ cls: "word-count-btn-caret" }), "chevron-down");
        scopeBtn.title = "搜索范围：标题 / 全部 / 全文";
        scopeBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            const menu = new Menu();
            const modes = [
                { mode: "title" as const, label: "标题" },
                { mode: "all" as const, label: "全部" },
                { mode: "content" as const, label: "全文" },
            ];
            for (const { mode, label } of modes) {
                menu.addItem((item) =>
                    item
                        .setTitle(label)
                        .setChecked(this.searchScope === mode)
                        .onClick(() => {
                            this.searchScope = mode;
                            scopeLabelEl.setText(scopeLabelOf());
                            this.persistSearchScope();
                            this.resetSearchViewState();
                            if (this.searchScope !== "title") this.contentHitsExpanded = true;
                            if (this.searchQuery.trim()) this.scheduleApplyFilter();
                        })
                );
            }
            menu.showAtMouseEvent(e);
        });

        // 总计在卡内（同一张 hd-card 的下半区），每次 refresh 只重填这个宿主，不重建工具栏
        this.totalHost = container.createDiv({ cls: "word-count-total-host" });
    }

    /** 原地更新「⚠️ N 处重复」角标（工具栏常驻不重建，编辑后数字必须跟手变） */
    private updateDupBadge(count: number): void {
        const badge = this.dupBadgeEl;
        if (!badge) return;
        if (count > 0) {
            badge.setText(`${count} 处重复`);
            badge.setAttribute("aria-label", `文档内有 ${count} 处重复标题，点击清空搜索查看全部`);
            badge.style.removeProperty("display");
        } else {
            badge.style.setProperty("display", "none");
        }
    }

    /** 折叠所有有子项的节点（写入指定集合：浏览态 / 搜索态各一份） */
    private collapseAll(target: Set<number>, items: WordCountItem[]): void {
        for (const item of items) {
            if (item.children.length > 0) {
                target.add(item.startLine);
                this.collapseAll(target, item.children);
            }
        }
    }

    /** 渲染文档内容搜索结果（P3-3：整体可折叠分区，与标题命中区清晰分离） */
    private renderContentHits(section: HTMLElement): void {
        const hits = this.contentSearchHits;
        // 区头：可点击折叠/展开整块正文命中区。
        // 折叠态由 contentHitsExpanded 唯一决定 —— 原来这里额外 `|| forceOpen`（搜索中恒为 true），
        // 导致点击区头永远收不起来（用户反馈"只能展开、无法收起"）。
        const header = section.createDiv({ cls: "word-count-content-hits-header" });
        const isOpen = this.contentHitsExpanded;
        makeKeyboardActivatable(header, `文档内容匹配 ${hits.length} 处，${isOpen ? "收起" : "展开"}`);
        setIcon(
            header.createSpan({ cls: "word-count-content-hits-caret" }),
            isOpen ? "chevron-down" : "chevron-right"
        );
        header.createSpan({
            text: `文档内容匹配 ${hits.length} 处`,
            cls: "word-count-content-hits-title",
        });
        header.addEventListener("click", () => {
            this.contentHitsExpanded = !this.contentHitsExpanded;
            this.renderListContent();
        });
        // 折叠时不渲染命中列表，仅显示区头
        if (isOpen) {
            const ul = section.createEl("ul", { cls: "word-count-content-hits-list" });
            // 原来只按条数判断，点「显示全部」后条数没变 → 仍然是 50 条 + 同一个按钮（点了等于没点）
            const showAll = hits.length <= this.CONTENT_HITS_LIMIT || this.contentHitsShowAll;
            const visible = showAll ? hits : hits.slice(0, this.CONTENT_HITS_LIMIT);
            // 所属章节分组：只有换章节时才插一行标题，长文档里才知道每条命中在哪一章（不逐条重复）
            let lastSectionLine = -2;
            for (const hit of visible) {
                const section = this.sectionHeadingForLine(hit.line);
                if (section && section.startLine !== lastSectionLine) {
                    ul.createEl("li", {
                        cls: "word-count-content-hit-section",
                        text: `§ ${section.heading}`,
                    });
                    lastSectionLine = section.startLine;
                }
                const li = ul.createEl("li", { cls: "word-count-content-hit-item" });
                li.createSpan({ text: `第 ${hit.line + 1} 行`, cls: "word-count-content-hit-line" });
                this.renderHitText(li, hit.text, this.searchQuery);
                makeKeyboardActivatable(li, `跳转到第 ${hit.line + 1} 行`);
                li.addEventListener("click", () => {
                    // 传片段：阅读模式下没有行号可言，靠这段文字反查渲染后的段落
                    this.navigateToHeading(hit.line, hit.line, "", 0, hit.text);
                });
            }
            // 超过阈值时提供"显示全部"按钮（避免长文档一次性渲染卡顿）
            if (!showAll) {
                const moreBtn = section.createEl("button", {
                    cls: "word-count-content-hit-more",
                    text: `显示全部 ${hits.length} 处`,
                });
                moreBtn.addEventListener("click", (ev: MouseEvent) => {
                    ev.stopPropagation();
                    this.contentHitsExpanded = true;
                    this.contentHitsShowAll = true;
                    this.renderListContent();
                });
            }
        }
    }

    /** 渲染命中文本：把搜索词高亮成 <mark> 片段，便于一眼辨识（全部走 textContent，不用 innerHTML） */
    private renderHitText(parent: HTMLElement, text: string, query: string): void {
        const wrap = parent.createSpan({ cls: "word-count-content-hit-text" });
        const q = query.trim();
        if (!q) {
            wrap.setText(text);
            return;
        }
        const lower = text.toLowerCase();
        const needle = q.toLowerCase();
        let cursor = 0;
        let at = lower.indexOf(needle, cursor);
        if (at < 0) {
            wrap.setText(text);
            return;
        }
        while (at >= 0) {
            if (at > cursor) wrap.createSpan({ text: text.slice(cursor, at) });
            wrap.createSpan({ text: text.slice(at, at + needle.length), cls: "word-count-hit-mark" });
            cursor = at + needle.length;
            at = lower.indexOf(needle, cursor);
        }
        if (cursor < text.length) wrap.createSpan({ text: text.slice(cursor) });
    }

    /** 跳转到首个搜索结果（**遵守当前搜索范围**：标题 / 全文 / 全部） */
    private jumpToFirstSearchResult(): void {
        const q = this.searchQuery.trim();
        if (!q) return;
        const activeFile = this.app.workspace.getActiveFile();
        if (!activeFile) return;

        // 标题优先；范围限定「全文」时不看标题，否则会跳到"结果列表里根本没有的标题"
        if (this.searchScope !== "content") {
            const heads = this.app.metadataCache.getFileCache(activeFile)?.headings ?? [];
            const idx = heads.findIndex((h) => h.heading.toLowerCase().includes(q.toLowerCase()));
            if (idx >= 0) {
                const h = heads[idx];
                // 传真实序号：阅读模式是按序号找第 N 个标题元素，不能拿行号顶替
                this.navigateToHeading(h.position.start.line, idx, h.heading, h.level);
                return;
            }
        }
        if (this.searchScope === "title") return;

        // 正文命中：复用已读进内存的行，避免再读一次盘
        if (this.currentLines.length > 0 && this.currentFilePath === activeFile.path) {
            const hits = this.searchContent(this.currentLines, q);
            if (hits.length > 0) this.navigateToHeading(hits[0].line, hits[0].line, "", 0, hits[0].text);
            return;
        }
        this.app.vault.read(activeFile).then((content) => {
            const hits = this.searchContent(content.split("\n"), q);
            if (hits.length > 0) this.navigateToHeading(hits[0].line, hits[0].line, "", 0, hits[0].text);
        });
    }

    /**
     * 底部总计卡：参考稿 R2 口径 —— 左「总计」标签 + 两列指标（总字数 / 标题数）。
     * 文件名不再占主位（页签与头部卡里已有），只作为整张卡的 tooltip 说明统计范围。
     */
    private renderTotalRow(container: HTMLElement, items: WordCountItem[], fileName: string): void {
        const unit = this.wordCountMode === "chinese" ? "字符" : "词";
        // 口径：各小节之和 + 首个标题之前的正文（笔记属性不计）
        const totalCount = this.documentTotalCount(items);
        const headingCount = this.flattenItems(items).length;

        // 批次 01：总计是同一张卡的下半区（发丝线分区），不再是第二张卡
        const totalRow = container.createDiv({ cls: "hd-total" });
        totalRow.setAttribute(
            "title",
            `统计范围：${fileName}（含各小节与首个标题前的正文，不含笔记属性）`
        );

        const lead = totalRow.createDiv({ cls: "hd-total-lead" });
        lead.createDiv({ cls: "hd-total-k", text: "总计" });
        lead.createSpan({
            cls: "hd-total-note",
            text: "含各小节与首个标题前的正文，不含笔记属性",
        });

        const totalMetric = totalRow.createDiv({ cls: "hd-metric" });
        // 2026-12-07：指标名前面加一枚 13px 线性图标。底与卡都是中性色，
        // 这两枚小图标是"仅有的彩色点缀"，比给整块背景上色更克制、更精致。
        const totalLabel = totalMetric.createSpan({ cls: "hd-metric-label" });
        setIcon(totalLabel.createSpan({ cls: "hd-metric-ico" }), "hash");
        totalLabel.appendText(`总字数（${unit}）`);
        this.totalValueEl = totalMetric.createSpan({
            text: formatNumber(totalCount),
            cls: "hd-metric-value",
        });

        const headingMetric = totalRow.createDiv({ cls: "hd-metric" });
        const headingLabel = headingMetric.createSpan({ cls: "hd-metric-label" });
        setIcon(headingLabel.createSpan({ cls: "hd-metric-ico" }), "list");
        headingLabel.appendText("标题数");
        headingMetric.createSpan({
            text: formatNumber(headingCount),
            cls: "hd-metric-value",
        });
    }

    private buildWordCountTree(
        headings: any[],
        lines: string[]
    ): WordCountItem[] {
        const items: WordCountItem[] = [];
        const stack: { item: WordCountItem; level: number }[] = [];

        // P1 修复：原先对每个标题都向后全扫一遍求 endLine → O(n²)，
        // 大文档（几百个标题）每次刷新都要做十万级比较，明显卡顿。
        // 改为倒序单调栈，一次遍历求出每个标题右侧第一个"同级或更高级"标题：
        //   倒序处理时，栈顶就是最近的候选；凡是比当前标题层级更低（更深）的全部弹出，
        //   因为它们既不是当前标题的答案，也不会是更靠左标题的答案。
        const nextSameOrHigher = new Array<number>(headings.length).fill(-1);
        const monoStack: number[] = [];
        for (let i = headings.length - 1; i >= 0; i--) {
            while (monoStack.length > 0 && headings[monoStack[monoStack.length - 1]].level > headings[i].level) {
                monoStack.pop();
            }
            nextSameOrHigher[i] = monoStack.length > 0 ? monoStack[monoStack.length - 1] : -1;
            monoStack.push(i);
        }

        for (let i = 0; i < headings.length; i++) {
            const h = headings[i];
            const heading = h.heading;
            const level = h.level;
            const startLine = h.position.start.line;

            const next = nextSameOrHigher[i];
            const endLine = next >= 0 ? headings[next].position.start.line - 1 : lines.length - 1;

            // ⚠️ charCount / wordCount 是「自身正文」，必须止于第一个子标题。
            // 旧实现直接按整节（endLine）统计，已把子章节内容算进来，而 computeTotals()
            // 又会把子章节再加一遍 → 父章节的「自身字数」和「含子章节总数」双双虚高。
            // 修正后：自身 = 到第一个子标题为止；整节（含子章节）由 computeTotals() 负责累加。
            const hasChildren = i + 1 < headings.length && headings[i + 1].level > level;
            const ownEnd = hasChildren
                ? Math.min(endLine, headings[i + 1].position.start.line - 1)
                : endLine;

            const contentLines = lines.slice(startLine + 1, Math.max(startLine + 1, ownEnd + 1));
            const content = contentLines.join("\n");

            const charCount = countChineseChars(content);
            const wordCount = countEnglishWords(content);

            const item: WordCountItem = {
                heading,
                level,
                startLine,
                charCount,
                wordCount,
                children: [],
                index: i,
            };

            while (stack.length > 0 && stack[stack.length - 1].level >= level) {
                stack.pop();
            }

            if (stack.length === 0) {
                items.push(item);
            } else {
                stack[stack.length - 1].item.children.push(item);
            }

            stack.push({ item, level });
        }

        this.computeTotals(items);

        return items;
    }

    private computeTotals(items: WordCountItem[]): void {
        for (const item of items) {
            this.computeTotals(item.children);
            item.totalCharCount = item.charCount + item.children.reduce((s, c) => s + (c.totalCharCount ?? 0), 0);
            item.totalWordCount = item.wordCount + item.children.reduce((s, c) => s + (c.totalWordCount ?? 0), 0);
        }
    }

    /**
     * v2.0.58：把「各标题层级的字号」写成 CSS 变量（--wclv-1..6）挂到列表容器上，
     * 由 styles.css 里的 `.word-count-item.level-N` 消费。
     * 走变量而非内联样式，是为了让"层级字号"只有一个决定入口，视图与设置页预览共用同一套 CSS。
     */
    private applyLevelFontVars(container: HTMLElement): void {
        const sizes = normalizeWordCountLevelFontSizes(
            this.plugin?.settings?.wordCountLevelFontSizes
        );
        for (let i = 0; i < sizes.length; i++) {
            container.style.setProperty(`--wclv-${i + 1}`, `${sizes[i]}px`);
        }
    }

    private renderTree(container: HTMLElement, items: WordCountItem[]): void {
        if (items.length === 0) {
            container.createEl("p", {
                text: "此文档没有大纲标题",
                cls: "word-count-empty",
            });
            return;
        }

        const ul = container.createEl("ul", { cls: "heading-word-count-tree" });
        // 2026-11-15 OD-05：搜索态标记 —— 只有筛选后的结果需要「相邻条目分割线」，
        // 完整大纲树本来就靠层级缩进 + 章节留白区分，加线反而更乱。
        const filtered = !!this.searchQuery.trim();
        if (filtered) ul.addClass("is-filtered");
        // 批次 01-D（2026-12-07）：一级标题起一张「章卡」，子项在卡内呼吸。
        // 搜索态不卡片化 —— 结果是扁平命中，套卡片会被读成"这些命中共属一章"。
        for (let i = 0; i < items.length; i++) {
            this.renderItem(ul, items[i], String(i + 1));
        }
    }

    /** @param fallbackNum 找不到真实编号时的兜底（如搜索结果只含命中项时，父链编号仍可推出） */
    private renderItem(parent: HTMLElement, item: WordCountItem, fallbackNum: string): void {
        const li = parent.createEl("li", {
            cls: `word-count-item level-${item.level}`,
        });
        // 2026-12-07 批次 01-D 修正：章卡必须是「一级 li 自己」，
        // 不能在 li 里再套 li —— HTML 解析器会把内层 li 提到父级外面，
        // 卡片只剩一个空壳（实测会渲染成一条白条）。
        if (item.level === 1 && !this.searchQuery.trim()) li.addClass("hd-chap");
        // 行容器改 hd-row：左主体（标题）→ 中间留白 → 右槽（胶囊 + 数值）。
        // 子树 ul 放在 li 下作为普通 block 流，避免子级被挤到右侧
        const row = rowSkeleton(li);   // 批 30：行骨架走通用件，不再手写 .hd-row
        // 2026-12-07 层级树 v3：节点不再建 DOM（旧做法见下）。
        // 曾用 `row.createSpan({cls:"hd-node"})` 在行内插一个真实圆点元素，
        // 但 CSS 侧后来又用伪元素画了点与枝 —— 同一位置两套图形，渲染出"双点"，
        // 且 .hd-node 在不同层级的 left 各自漂移，怎么调都"不协调"。
        // 现在点/枝/线全部由 .hd-row 的伪元素绘制，几何只依赖三个 CSS 变量，
        // DOM 里不再有第二个来源。

        // 重复判定：该标题在库内其它文件是否也出现（exact / 别名桥接），
        // v2.0.51：同时检测"同一文档内"的重复（复制同文档多个相同标题时标记），受设置开关控制
        const dupHits = this.headingIndex.isReady()
            ? this.getDuplicateHits(item.heading, item.startLine)
            : [];
        const isDup = dupHits.length > 0;
        if (isDup) {
            li.addClass("word-count-item-duplicate");
        }
        // 区分跨文档 / 同文档计数，用于角标分级显示
        let dupCross = 0;
        let dupSame = 0;
        if (isDup) {
            const crossSet = new Set<string>();
            for (const h of dupHits) {
                if (h.filePath === this.activeFilePath) dupSame++;
                else crossSet.add(h.filePath);
            }
            dupCross = crossSet.size;
        }

        // 折叠小三角：固定左槽；叶子用等宽占位，保证所有标题左缘对齐
        if (item.children.length > 0) {
            const collapseSet = this.activeCollapseSet();
            const isCollapsed = collapseSet.has(item.startLine);
            const caret = row.createSpan({ cls: "word-count-caret" });
            // chevron-down + 收起态 rotate(-90deg)：与原来的 ▾/▸ 同一套视觉，但字形不再依赖系统字体
            setIcon(caret, "chevron-down");
            if (isCollapsed) caret.addClass("collapsed");
            // 键盘可达：原先只有 click，键盘用户无法折叠任何章节（本视图的折叠是纯鼠标专属）
            makeKeyboardActivatable(
                caret,
                `${isCollapsed ? "展开" : "折叠"}「${item.heading}」的子标题`
            );
            caret.setAttribute("aria-expanded", String(!isCollapsed));
            // ⚠️ 必须拦住冒泡：三角嵌在整行 row（本身也已键盘可达）里，
            // 不拦的话一次 Enter 会「先折叠、再冒泡到 row 触发跳转」，直接把视图切到正文。
            caret.addEventListener("keydown", (e: KeyboardEvent) => {
                if (e.key === "Enter" || e.key === " ") e.stopPropagation();
            });
            caret.addEventListener("click", (ev: MouseEvent) => {
                ev.stopPropagation();
                const set = this.activeCollapseSet();
                if (set.has(item.startLine)) set.delete(item.startLine);
                else set.add(item.startLine);
                this.renderListContent();
            });
        } else {
            row.createSpan({ cls: "word-count-caret-spacer" });
        }

        // 2026-12-07 批次 01-H：等级徽标 H1/H2…
        // 用户反馈"分不清大纲层级"——编号 1.1 / 2.1.1 要靠数点，徽标一眼可见。
        // 徽标与编号并存：桌面看得见两级信息，窄栏隐藏编号只留徽标（省宽度）。
        row.createSpan({
            text: `H${Math.min(item.level, 6)}`,
            cls: "hd-lv-badge",
        });

        // 编号：11/500 faint，固定宽右对齐 —— 与右端数值列一起形成两条竖轴
        const numLabel = this.headingNumbers.get(item.startLine) ?? fallbackNum;
        row.createSpan({
            text: numLabel,
            cls: "word-count-number",
        });

        // 左主体：标题单列（层级靠字号 + 缩进，行内不再塞角标 / 按钮）
        const main = row.createDiv({ cls: "hd-row-main" });
        const headingEl = main.createSpan({ text: item.heading, cls: "word-count-heading" });
        // 长标题折两行后可能被裁：全文进 tooltip，鼠标/读屏都拿得到
        headingEl.title = item.heading;

        // 右槽：状态胶囊 + 固定宽数值列（数值右缘始终对齐）
        const slot = row.createDiv({ cls: "hd-slot" });

        // 重复角标：区分跨文档（库内已收录）与同文档（本文件重复），一眼可辨"是否已收录"
        if (isDup) {
            const dupChip = badge(slot, { cls: "word-count-dup-badge", tone: "dup" });
            if (dupCross > 0 && dupSame > 0) {
                dupChip.textContent = `库内 ${dupCross} ｜ 本文件 ${dupSame}`;
                dupChip.addClass("word-count-dup-mixed");
            } else if (dupCross > 0) {
                dupChip.textContent = `库内 ${dupCross} 处`;
                dupChip.addClass("word-count-dup-cross");
            } else {
                dupChip.textContent = `本文件重复 ${dupSame}`;
                dupChip.addClass("word-count-dup-same");
            }
            // 判定依据 tooltip：让用户看懂为什么标红（完全重复 / 相似度多少 / 阈值）
            const dupReason = this.headingIndex
                .getDuplicateReason(this.headingIndex.computeCoreTitle(item.heading))
                .text;
            if (dupReason) dupChip.setAttribute("title", dupReason);
            // 键盘可达：原角标只有 click，键盘用户打不开「重复位置」菜单。
            // aria-label 在角标文案确定之后再取，读屏能念出具体重复数。
            makeKeyboardActivatable(dupChip, `${dupChip.textContent ?? ""}，查看重复位置`);
            // 与折叠三角同理：拦住冒泡，避免父级 row 的 keydown 再触发一次跳转
            dupChip.addEventListener("keydown", (e: KeyboardEvent) => {
                if (e.key === "Enter" || e.key === " ") e.stopPropagation();
            });
            dupChip.addEventListener("click", (ev: MouseEvent) => {
                ev.stopPropagation();
                this.showDupMenu(ev, dupHits, dupChip, item.startLine);
            });
        }

        // 字数统计：参考稿 R2 里数字贴行尾右对齐，不跟标题文本一起折行。
        // 双值并列保留（字符 / 词），数值列固定宽，右缘成一条竖轴。
        const valueEl = slot.createSpan({
            text: this.countTextFor(item),
            cls: "word-count-value",
        });
        valueEl.setAttribute("title", this.countTitleFor(item));
        this.countEls.set(item.startLine, valueEl);

        // 点击行容器跳转到对应位置（子树 ul 不触发跳转）
        makeKeyboardActivatable(row, `跳转到：${item.heading}`);
        row.addEventListener("click", (event: MouseEvent) => {
            event.stopPropagation();
            this.navigateToHeading(item.startLine, item.index, item.heading, item.level);
        });

        if (item.children.length > 0 && !this.activeCollapseSet().has(item.startLine)) {
            const childUl = li.createEl("ul", { cls: "heading-word-count-subtree" });
            for (let i = 0; i < item.children.length; i++) {
                this.renderItem(childUl, item.children[i], `${numLabel}.${i + 1}`);
            }
        }
    }

    /** 角标点击：弹出菜单列出库内其它出现位置，点击直接跳转对应文件。
     *  `anchor` 为角标元素本身：键盘触发时 `el.click()` 造出的是坐标 (0,0) 的合成
     *  事件，直接 `showAtMouseEvent` 会把菜单丢到屏幕左上角，所以有锚点时按元素位置弹出。 */
    private showDupMenu(
        ev: MouseEvent,
        hits: { filePath: string; position: { startLine: number } }[],
        anchor?: HTMLElement,
        startLine?: number
    ): void {
        const menu = new Menu();
        menu.setNoIcon();
        // 「对比」从行内按钮收进这里：少一颗常驻按钮，能力不变
        if (startLine !== undefined && this.plugin?.openHeadingDiffFromView) {
            menu.addItem((item) =>
                item
                    .setTitle("与首处对比正文（Diff）")
                    .setSection("对比")
                    .onClick(() => {
                        this.plugin.openHeadingDiffFromView(
                            this.activeFilePath,
                            startLine,
                            hits
                        );
                    })
            );
        }
        // 按文件去重，列出「文件名 + 行号」
        const seen = new Set<string>();
        for (const h of hits) {
            const line = h.position.startLine;
            const key = `${h.filePath}::${line}`;
            if (seen.has(key)) continue;
            seen.add(key);
            const name = h.filePath.split("/").pop() ?? h.filePath;
            menu.addItem((item) =>
                item
                    .setTitle(`《${name}》 第 ${line + 1} 行`)
                    .setSection("库内重复位置")
                    .onClick(() => {
                        const tf = this.app.vault.getAbstractFileByPath(h.filePath);
                        if (tf instanceof TFile) {
                            this.app.workspace.getLeaf(false).openFile(tf).then(() => {
                                const view = this.app.workspace.getActiveViewOfType(MarkdownView);
                                view?.editor?.setCursor({ line, ch: 0 });
                                view?.editor?.scrollIntoView(
                                    { from: { line, ch: 0 }, to: { line, ch: 0 } },
                                    true
                                );
                            });
                        }
                    })
            );
        }
        if ((menu as any).items.length === 0) {
            menu.addItem((item) => item.setTitle("（无其它位置）").setDisabled(true));
        }
        // 键盘触发（合成事件坐标为 0,0）时按角标位置弹出，鼠标触发时仍跟随指针
        if (anchor && ev.clientX === 0 && ev.clientY === 0) {
            const r = anchor.getBoundingClientRect();
            menu.showAtPosition({ x: r.left, y: r.bottom + 4 });
        } else {
            menu.showAtMouseEvent(ev);
        }
    }

    /** 跳转到当前文件指定标题（兼容源码模式与阅读/预览模式）。
     *  @param hitText 正文命中的片段：阅读模式没有行号可用，靠它反查渲染后的段落 */
    private navigateToHeading(
        line: number,
        index: number,
        heading: string,
        level: number,
        hitText?: string
    ): void {
        const activeFile = this.app.workspace.getActiveFile();
        if (!activeFile) return;

        // 关键：点击发生在侧边栏（本视图）时，activeLeaf 会变成侧边栏叶子，
        // 此时 getActiveViewOfType(MarkdownView) 返回 null，导致跳转失效。
        // 因此改为遍历所有 markdown 叶子，找到正在显示「当前文件」的那个，
        // 兼容各种分屏、以及点击侧边栏后焦点落在侧边栏的情况。
        const leaf =
            this.app.workspace.getLeavesOfType("markdown")
                .find((l) => (l.view as MarkdownView).file?.path === activeFile.path) ??
            this.app.workspace.getActiveViewOfType(MarkdownView)?.leaf;
        if (!leaf) {
            new Notice("未找到正在显示该文件的正文视图，无法跳转");
            return;
        }

        const view = leaf.view as MarkdownView;
        // 切到该叶子并聚焦，使跳转可见（已是活动文件时不会造成额外切换）
        this.app.workspace.setActiveLeaf(leaf, { focus: true });

        const editor = view.editor;
        if (editor) {
            // 源码（编辑）模式：直接定位光标并滚动到对应行
            editor.setCursor({ line, ch: 0 });
            editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
            // 临时高亮对应内容（整段小节 / 单行），约 1.8s 后自动消退，方便观察
            let flashTo = line;
            if (level > 0) {
                const heads = this.app.metadataCache.getFileCache(activeFile)?.headings ?? [];
                const cur = heads.find((h) => h.position.start.line === line);
                if (cur) {
                    const next = heads.find(
                        (h) => h.position.start.line > line && h.level <= cur.level
                    );
                    flashTo = next ? next.position.start.line - 1 : this.currentLines.length - 1;
                }
            }
            flashHighlight(editor, line, Math.max(line, flashTo));
        } else {
            // 阅读（预览）模式：滚动到渲染后的对应层级标题元素。
            const previewEl = view.contentEl.querySelector(".markdown-preview-view");
            if (previewEl) {
                // 正文命中（level = 0）：阅读视图没有行号，用片段反查渲染后的段落/列表项
                if (level === 0 && hitText) {
                    // 片段是「…前后各 24 字…」的窗口，去掉省略号与空白后再取前 16 字做定位键
                    const key = hitText
                        .replace(/^…/, "")
                        .replace(/…$/, "")
                        .replace(/\s+/g, "")
                        .slice(0, 16);
                    if (key.length >= 4) {
                        const blocks = Array.from(
                            previewEl.querySelectorAll("p, li, td, th, blockquote")
                        ) as HTMLElement[];
                        const hit = blocks.find((el) =>
                            (el.textContent ?? "").replace(/\s+/g, "").includes(key)
                        );
                        if (hit) {
                            hit.scrollIntoView({ block: "center" });
                            flashReadViewHeading(hit);
                        }
                    }
                    return;
                }
                const els = Array.from(
                    previewEl.querySelectorAll("h1, h2, h3, h4, h5, h6")
                ) as HTMLElement[];
                // 优先用全局序号定位；若渲染顺序有出入，则按「层级 + 文本」兜底精确匹配
                let target: HTMLElement | undefined = els[index];
                if (!target || target.tagName !== `H${level}` || target.textContent?.trim() !== heading) {
                    target = els.find(
                        (el) => el.tagName === `H${level}` && el.textContent?.trim() === heading
                    );
                }
                if (target) {
                    target.scrollIntoView({ block: "center" });
                    flashReadViewHeading(target);
                }
            }
        }
    }

    async onClose(): Promise<void> {
        if (this.debounceTimer) {
            clearTimeout(this.debounceTimer);
            this.debounceTimer = null;
        }
        // P1 修复：searchDebounceTimer 过去没有清理 —— 关闭面板 200ms 后回调仍会执行
        // applyFilter()，对已 detach 的 DOM 做整棵树重建（白跑一次全量渲染）。
        if (this.searchDebounceTimer) {
            clearTimeout(this.searchDebounceTimer);
            this.searchDebounceTimer = null;
        }
    }
}
