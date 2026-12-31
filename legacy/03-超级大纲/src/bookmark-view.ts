import { applyModalLanguage } from "../../../../core/ui/modal-language.ts";
import { App, ItemView, WorkspaceLeaf, TFile, MarkdownView, Modal, Notice, Menu, setIcon } from "obsidian";
import { escapeHeadingAnchorForWikilink } from "./link-escape";
import { BookmarkStore, HeadingBookmark, BookmarkGroup, BookmarkNode, isGroup } from "./bookmark-store";
import { ConfirmModal } from "./confirm-modal";
import {
    makeKeyboardActivatable,
    normalizeProgress,
    normalizeReadState,
    nextReadState,
    READ_STATE_ICON,
    READ_STATE_LABEL,
    READ_STATES,
} from "./utils";
import { replaceHeadingTextInLine } from "./heading-normalize";
import { buildHeaderCard, isHeadCollapsed, setHeadCollapsed } from "./header-card";
import { expandCollapseButtons } from "./expand-collapse";
import type { ReadState } from "./utils";
import {
    scanWaypoints,
    sortByTimeDesc,
    groupByFile,
    buildWaypointLine,
    replaceLine,
    removeLine,
    stampShort,
    type Waypoint,
    type WaypointLineMode,
} from "./reading-waypoint";
import { swallow } from './swallow'
import { sortBookmarkNodes, filterBookmarkNodes } from "./bookmark-sort";
import { emptyState, pill } from "./design/kit";
import { mountShell } from "./design/shell";

export const BOOKMARK_VIEW_TYPE = "heading-bookmarks-view";

type SortKey = "time" | "title" | "words";

/** 拖放落点：插入到某个父容器的第 index 个位置 */
interface DropTarget {
    parentId: string | null;
    index: number;
}

/**
 * 大纲收藏右侧栏面板（P1）。
 *
 * 对齐 Obsidian 原生书签的交互：文件夹树、拖放移动、右键菜单、搜索、折叠持久化。
 * 渲染遵循本插件既有约定：纯 DOM 手搓（不引第三方库），所有文本用 createEl({text})
 * 或 textContent 写入，不使用 innerHTML，天然免疫 XSS。
 */
export class BookmarkView extends ItemView {
    private plugin: any;
    private store: BookmarkStore;

    private filter = "";
    /** 搜索框原文（未归一化）。渲染回写输入框要用它，否则用户打的大写会被 filter 的小写顶掉 */
    private filterRaw = "";
    /** 搜索框是否持有焦点：重渲染会重建输入框，必须把焦点与光标还回去 */
    private searchFocused = false;
    /** 2026-12-30 审查批四：搜索框重建前的光标位置 —— 用户在词中间改字时不能跳回末尾 */
    private searchCaret: number | null = null;
    private sortBy: SortKey = "time";
    /** 排序方向：再次点击当前排序键即切换（默认：时间/字数降序、标题升序） */
    private sortDir: "asc" | "desc" = "desc";
    /**
     * 「需要关注」区折叠态。
     *
     * 2026-11-16 改为**默认收起**：用户截图指出这块红卡会一直挡在列表上方，
     * 手机上单是它就能吃掉小半屏。收起后只剩一行「⚠ 需要关注 N」，数字仍在，
     * 要看细节再点开——信息不丢，默认不再抢空间。
     */
    private problemsCollapsed = true;
    /** 「需要关注」区默认只列前 5 条，点「还有 N 条」才全展开 */
    private problemsShowAll = false;
    /** 本轮渲染出的可见书签（按列表顺序），供搜索框回车"直接打开第一条"使用 */
    private flatVisible: HeadingBookmark[] = [];

    /**
     * 批量整理（2026-11-15 OD-09）：多选态 + 已选 id 集合。
     * 只对「收藏条目（bookmark）」生效 —— 文件夹行仍走「⋯ → 移动到」或拖动，
     * 避免「批量删文件夹」把整棵子树连带删掉这种不可预期后果。
     */
    private selectMode = false;
    private selectedIds: Set<string> = new Set();
    /** 备注展开态（点击 💬 切换，未展开时靠 title 属性悬停查看） */
    private expandedNotes = new Set<string>();
    /** 当前正在行内编辑备注的书签 id */
    private editingNoteId: string | null = null;
    /** 面板模式：收藏（原）/ 阅读路标 */
    private viewMode: "bookmarks" | "waypoints" = "bookmarks";
    /** 阅读路标页的组织方式：false=时间流（默认），true=按文件分组 */
    private waypointGroupByFile = false;
    /** 路标页搜索词（搜"自己的话"或文件名） */
    private waypointQuery = "";
    /** 路标搜索框是否持有焦点：重渲染会重建输入框，必须把焦点还回去 */
    private waypointSearchFocused = false;
    /** 同 searchCaret：路标搜索框重建前光标位置 */
    private waypointCaret: number | null = null;
    /** 2026-12-30 审查修复：上次渲染的条件键，条件未变的重绘恢复滚动容器滚动位置 */
    private lastRenderKey = "";
    /**
     * 路标索引 path → { mtime, wps }。
     *
     * 权威源始终是**正文里的标记行**（跟着笔记走，移动/重命名/Sync 都不丢、坏了能自愈），
     * 这里只是内存里的索引：首次构建需要扫一遍全库，之后由 vault 事件**增量维护**
     * —— 只重扫变动的那一个文件，不再每次重渲染都全库读盘。
     */
    private waypointIndex = new Map<string, { mtime: number; wps: Waypoint[] }>();
    /** 索引是否已构建（未构建时事件先不处理，交给首次全量构建） */
    private waypointIndexReady = false;
    /** 增量更新后的重绘防抖（文件一改动就整页重绘会抖） */
    private wpRenderTimer: ReturnType<typeof setTimeout> | null = null;
    /** 拖放状态 */
    private dragId: string | null = null;
    private dropIndicator: HTMLElement | null = null;
    private refreshTimer: ReturnType<typeof setTimeout> | null = null;
    /** store 变更订阅的退订函数 */
    private unsubscribe: (() => void) | null = null;

    constructor(leaf: WorkspaceLeaf, plugin: any) {
        super(leaf);
        this.plugin = plugin;
        this.store = plugin.bookmarkStore as BookmarkStore;
    }

    getViewType(): string {
        return BOOKMARK_VIEW_TYPE;
    }

    getDisplayText(): string {
        return "大纲收藏";
    }

    getIcon(): string {
        return "bookmark";
    }

    async onOpen(): Promise<void> {
        // 监听数据变更（收藏/取消/移动/重命名）自动刷新；关闭面板时务必退订，
        // 否则每次开关面板都会往 store 里多塞一个监听器。
        this.unsubscribe = this.store?.onDidChange(() => this.refresh()) ?? null;

        // 路标索引**增量维护**：只重扫变动的那一个文件，不每次全库扫。
        // 索引本身是派生的（权威源＝正文标记行），故不需要落盘、也不参与多端合并。
        this.registerEvent(
            this.app.vault.on("modify", (f) => {
                if (f instanceof TFile) void this.indexWaypointFile(f.path, true);
            })
        );
        this.registerEvent(
            this.app.vault.on("create", (f) => {
                if (f instanceof TFile) void this.indexWaypointFile(f.path, true);
            })
        );
        this.registerEvent(
            this.app.vault.on("delete", (f) => {
                this.waypointIndex.delete(f.path);
                this.scheduleWaypointRender();
            })
        );
        this.registerEvent(
            this.app.vault.on("rename", (f, oldPath) => {
                this.waypointIndex.delete(oldPath);
                if (f instanceof TFile) void this.indexWaypointFile(f.path, true);
            })
        );

        this.render();
    }

    async onClose(): Promise<void> {
        if (this.refreshTimer) clearTimeout(this.refreshTimer);
        if (this.wpRenderTimer) clearTimeout(this.wpRenderTimer);
        this.wpRenderTimer = null;
        this.unsubscribe?.();
        this.unsubscribe = null;
        this.removeDropIndicator();
    }

    refresh(): void {
        if (this.refreshTimer) clearTimeout(this.refreshTimer);
        this.refreshTimer = setTimeout(() => this.render(), 50);
    }

    // ============================================================
    // 渲染
    // ============================================================

    private render(): void {
        // 通用骨架（design/shell.ts）：头卡固定不滚，选择行 / 列表进各自滚动层。
        // 仍用官方 contentEl：通用导航卡插在 .view-content 之前，containerEl.children[1] 会错位。
        this.contentEl.addClass("hdbm-root");
        const shell = mountShell(this.contentEl, { mode: "inner" });
        const container = shell.body;
        // 2026-12-30 审查修复：container 是 scroll 容器，container.empty() 重建内容时滚动位置会丢 ——
        // 展开/收起分组、全展全折、收藏增删、刷新都会把长列表打回顶部。条件（模式/排序/搜索词/多选）
        // 未变的重绘恢复滚动位置；换条件回顶部看新结果。
        const renderKey =
            this.viewMode === "waypoints"
                ? `wp|${this.waypointQuery.trim().toLowerCase()}|${this.waypointGroupByFile}`
                : `bm|${this.sortBy}|${this.sortDir}|${this.filter}|${this.selectMode}`;
        const keepScroll = this.lastRenderKey === renderKey ? container.scrollTop : 0;
        this.lastRenderKey = renderKey;
        container.empty();
        shell.head.empty();

        // ===== 头部（2026-11-02 头部卡片化）=====
        // 原来是「标题行 / 模式分段 / 工具行 4 图标 / 搜索框」四段平铺，没边界、收不起来。
        // 现在：卡头 = 标题 + 收藏数摘要 + 收藏/路标切换 + 收起 + ⋯（体检 / 新建 / 收藏当前 / 全展全折）；
        //       卡体 = 搜索 + 排序 + 命中提示。
        // 模式切换留在卡头而不是卡体：收起后若看不到它，就没法从「阅读路标」切回「收藏」了。
        if (this.viewMode === "waypoints") {
            this.buildHeader(shell.head);
            // 路标页有自己的容器：搜索/切组织方式时只重绘这一块，卡头不受影响
            void this.renderWaypoints(container.createDiv({ cls: "hdbm-wp-host" }), keepScroll);
            return;
        }

        if (!this.store) {
            this.buildHeader(shell.head);
            container.createDiv({ cls: "hdbm-empty", text: "收藏功能未启用" });
            return;
        }

        // 兜底：单条坏数据（缺字段/异常）绝不能让整个面板半途中断。
        // 旧行为：renderBookmark 一旦在"绑定点击/右键"之前抛错，列表看似正常却毫无交互
        // （用户看到的就是"能显示收藏大纲但没有操作窗口"）。
        try {
            const visible = this.filterNodes(this.store.getRoot().children);
            const sorted = this.sortNodes(visible);
            // 展平后按列表顺序缓存：搜索框回车要打开"第一条"，而列表还没渲染
            this.flatVisible = flattenBookmarks(sorted);

            // 「需要关注」并进头部卡的卡体（2026-12-03）：不再作为列表顶部的一条独立横条 ——
            // 那种贴顶横条会和导航卡抢位置，收起头部卡时也收不掉。放进卡体后随卡一起收起。
            this.buildHeader(shell.head, (body) => {
                this.buildHeaderBody(body);
                this.renderProblems(body);
            });
            if (this.selectMode) this.renderSelectBar(container);

            const listEl = container.createDiv({ cls: "hdbm-list" });
            this.bindListKeyboard(listEl);

            // 「需要关注」已并进头部卡的卡体（见上面的 buildHeader）：既不钉在屏幕顶部、
            // 也不会单独占掉导航卡那一行；列表本身从第一条收藏开始。

            if (sorted.length === 0) {
                this.renderEmptyState(listEl);
                return;
            }

            this.prevRowKind = null; // 每轮渲染重置分隔线状态
            for (const node of sorted) {
                try {
                    this.renderNode(node, listEl, 0, this.store.getRoot());
                } catch (e) {
                    console.error("[BookmarkView] 渲染单条收藏失败，已跳过该条:", e);
                }
            }
        } catch (e) {
            console.error("[BookmarkView] 渲染收藏面板失败:", e);
            container.createDiv({ cls: "hdbm-empty", text: "收藏面板渲染出错，详见控制台。" });
        }
        if (keepScroll > 0) container.scrollTop = keepScroll;
    }

    /** 头部图标按钮：统一走 Lucide，避免 emoji 在不同主题/字体下大小不一 */
    private iconButton(
        parent: HTMLElement,
        icon: string,
        label: string,
        onClick: () => void
    ): HTMLButtonElement {
        const btn = parent.createEl("button", { cls: "hdbm-icon-btn" });
        setIcon(btn, icon);
        btn.setAttribute("aria-label", label);
        btn.title = label;
        btn.addEventListener("click", onClick);
        return btn;
    }

    // ============================================================
    // 阅读路标（Reading Waypoint）
    // ============================================================

    // renderModeSwitch / renderBoardTitle 已删除（2026-11-02 头部卡片化）：
    // 模式切换变成卡头两颗带 on 态的按钮，标题 + 收藏数变成卡头标题与摘要，
    // 不再需要「title-wrap + sort-row」自建的一套外观。

    /** 汇总索引里的全部路标（纯内存，不读盘）。 */
    private collectWaypoints(): Waypoint[] {
        const out: Waypoint[] = [];
        for (const entry of this.waypointIndex.values()) out.push(...entry.wps);
        return out;
    }

    /**
     * 取全部路标。**只有首次**需要扫一遍全库（冷启动），之后直接汇总索引；
     * 索引由 vault 事件增量维护（见 onOpen），故重渲染不再读盘。
     */
    private async ensureWaypointIndex(): Promise<Waypoint[]> {
        if (this.waypointIndexReady) return this.collectWaypoints();
        const year = new Date().getFullYear();
        for (const f of this.app.vault.getMarkdownFiles()) {
            const cached = this.waypointIndex.get(f.path);
            if (cached && cached.mtime === f.stat.mtime) continue;
            try {
                const content = await this.app.vault.cachedRead(f);
                this.waypointIndex.set(f.path, {
                    mtime: f.stat.mtime,
                    wps: scanWaypoints(content.split("\n"), f.path, year),
                });
            } catch (e) {
              /* 单个文件读不了就跳过，不让整页挂掉 */
              swallow('bookmark-view:silent', e)
            }
        }
        this.waypointIndexReady = true;
        return this.collectWaypoints();
    }

    /** 增量维护单个文件：重扫它一个（文件没了就移除该条）。 */
    private async indexWaypointFile(path: string, rerender = false): Promise<void> {
        if (!this.waypointIndexReady) return; // 还没建索引，交给首次全量构建
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile) || file.extension !== "md") {
            this.waypointIndex.delete(path);
        } else {
            try {
                const content = await this.app.vault.cachedRead(file);
                this.waypointIndex.set(path, {
                    mtime: file.stat.mtime,
                    wps: scanWaypoints(content.split("\n"), path, new Date().getFullYear()),
                });
            } catch (e) {
              /* 读不了就保留旧值 */
              swallow('bookmark-view:silent', e)
            }
        }
        if (rerender) this.scheduleWaypointRender();
    }

    /** 索引变动后的重绘：只在路标页生效，且做防抖（连续编辑时不要抖）。 */
    private scheduleWaypointRender(): void {
        if (this.viewMode !== "waypoints") return;
        if (this.wpRenderTimer) clearTimeout(this.wpRenderTimer);
        this.wpRenderTimer = setTimeout(() => {
            this.wpRenderTimer = null;
            this.render();
        }, 150);
    }

    private async renderWaypoints(host: HTMLElement, keepScroll = 0): Promise<void> {
        host.empty();
        const all = await this.ensureWaypointIndex();
        const q = this.waypointQuery.trim().toLowerCase();
        const filtered = q
            ? all.filter(
                  (w) =>
                      w.text.toLowerCase().includes(q) || w.filePath.toLowerCase().includes(q)
              )
            : all;
        const sorted = sortByTimeDesc(filtered);

        const header = host.createDiv({ cls: "hdbm-header" });
        const titleRow = header.createDiv({ cls: "hdbm-title-row" });
        const titleWrap = titleRow.createDiv({ cls: "hdbm-title-wrap" });
        const titleIcon = titleWrap.createSpan({ cls: "hdbm-title-icon" });
        setIcon(titleIcon, "map-pin");
        titleWrap.createEl("h4", { text: "阅读路标", cls: "hdbm-title" });
        if (sorted.length > 0) {
            pill(titleWrap, {
                text: String(sorted.length),
                tone: "neutral",
                cls: "hdbm-title-count",
                title: `共 ${sorted.length} 条路标`,
            });
        }
        // 移动端没有命令面板，这里给一个可见的插入入口
        this.iconButton(titleRow, "plus", "在当前光标处插入阅读路标", () => {
            const view = this.app.workspace.getActiveViewOfType(MarkdownView);
            if (!view?.file) {
                new Notice("请先把光标放到笔记里要打路标的位置");
                return;
            }
            void (this.plugin as any)?.insertReadingWaypoint?.(view.editor, view);
        });

        // 组织方式：时间流 / 按文件
        const seg = header.createDiv({ cls: "hdbm-sort-row" });
        const orgOpts: Array<[boolean, string, string]> = [
            [false, "时间流", "按时间倒序：像一本阅读日志"],
            [true, "按文件", "按文件聚合：看某篇笔记打了几个路标"],
        ];
        for (const [byFile, label, tip] of orgOpts) {
            const b = seg.createEl("button", {
                cls: `hdbm-sort-btn${this.waypointGroupByFile === byFile ? " is-active" : ""}`,
            });
            b.createSpan({ cls: "hdbm-sort-label", text: label });
            b.title = tip;
            b.addEventListener("click", () => {
                if (this.waypointGroupByFile === byFile) return;
                this.waypointGroupByFile = byFile;
                void this.renderWaypoints(host);
            });
        }

        const search = header.createEl("input", {
            cls: "hdbm-search",
            type: "search",
        }) as HTMLInputElement;
        search.placeholder = "搜索路标文字 / 文件名";
        search.value = this.waypointQuery;
        search.addEventListener("focus", () => {
            this.waypointSearchFocused = true;
        });
        search.addEventListener("blur", () => {
            this.waypointSearchFocused = false;
        });
        // 2026-12-30 审查修复：组字期不重绘（重绘会把正在组字的输入框换掉、打断拼音），结束再筛
        let wpComposing = false;
        search.addEventListener("compositionstart", () => {
            wpComposing = true;
        });
        search.addEventListener("compositionend", () => {
            wpComposing = false;
            this.waypointQuery = search.value;
            this.waypointCaret = search.selectionStart;
            void this.renderWaypoints(host);
        });
        search.addEventListener("input", (ev) => {
            this.waypointQuery = search.value;
            this.waypointCaret = search.selectionStart;
            if (wpComposing || (ev as InputEvent).isComposing) return;
            void this.renderWaypoints(host);
        });
        // 重渲染会重建输入框：把焦点与光标还回原位置（批四：原实现固定跳末尾，词中间改字会跳走）；
        // 放在空结果分支之前，搜到 0 条时输入框也照样保持焦点。
        if (this.waypointSearchFocused) {
            search.focus();
            const pos = Math.min(this.waypointCaret ?? search.value.length, search.value.length);
            try {
                search.setSelectionRange(pos, pos);
            } catch (e) {
              /* 某些输入类型不支持，忽略 */
              swallow('bookmark-view:silent', e)
            }
        }

        const listEl = host.createDiv({ cls: "hdbm-list" });

        if (sorted.length === 0) {
            listEl.createDiv({
                cls: "hdbm-empty",
                text:
                    all.length === 0
                        ? "还没有阅读路标：把光标放到受触动的那一行，执行命令「插入阅读路标（时间戳 + 一句话）」，就会在该行下面插入一行「时间 + 你的话」。"
                        : `没有匹配的路标（共 ${all.length} 条）`,
            });
        } else if (this.waypointGroupByFile) {
            for (const g of groupByFile(sorted)) {
                const gRow = listEl.createDiv({ cls: "hdwp-file" });
                const fileIcon = gRow.createSpan({ cls: "hdwp-file-icon" });
                setIcon(fileIcon, "file-text");
                gRow.createSpan({ cls: "hdwp-file-name", text: this.basenameOf(g.filePath) });
                gRow.createSpan({ cls: "hdwp-file-count", text: `${g.items.length} 个` });
                gRow.title = g.filePath;
                for (const w of g.items) this.renderWaypointRow(listEl, w, false);
            }
        } else {
            for (const w of sorted) this.renderWaypointRow(listEl, w, true);
        }

        // 条件未变的重绘（文件变动刷新 / 展开折叠）恢复外层滚动容器的滚动位置（空结果路径也走这里）
        if (keepScroll > 0 && host.parentElement) host.parentElement.scrollTop = keepScroll;
    }

    private basenameOf(p: string): string {
        return (p.split("/").pop() ?? p).replace(/\.md$/i, "");
    }

    /** 一条路标：上行＝时间戳 + 自己的话；时间流模式下补一行文件名。 */
    private renderWaypointRow(parent: HTMLElement, w: Waypoint, showFile: boolean): void {
        const row = parent.createDiv({ cls: "hdbm-row hdwp-row" });
        const top = row.createDiv({ cls: "hdwp-top" });
        top.createSpan({
            cls: "hdwp-stamp",
            text: w.ts === null ? "--" : stampShort(w.ts),
        });
        top.createSpan({ cls: "hdwp-text", text: w.text || "（无文字）" });
        if (showFile) {
            row.createDiv({
                cls: "hdwp-file-line",
                text: `${this.basenameOf(w.filePath)} · 第 ${w.line + 1} 行`,
            });
        }
        row.title = `${w.filePath} · 第 ${w.line + 1} 行（点击跳转）`;
        makeKeyboardActivatable(row, `跳转到 ${this.basenameOf(w.filePath)} 第 ${w.line + 1} 行`);
        row.addEventListener("click", () => void this.openWaypoint(w));

        // 改写 / 删除：阻止冒泡，否则会顺带触发跳转
        const actions = row.createDiv({ cls: "hdwp-actions" });
        const editBtn = actions.createEl("button", { cls: "hdbm-icon-btn" });
        setIcon(editBtn, "pencil");
        editBtn.title = "改写这句话";
        editBtn.setAttribute("aria-label", "改写这句话");
        editBtn.addEventListener("click", (e: MouseEvent) => {
            e.stopPropagation();
            void this.editWaypoint(w);
        });
        const delBtn = actions.createEl("button", { cls: "hdbm-icon-btn" });
        setIcon(delBtn, "trash");
        delBtn.title = "删除该路标";
        delBtn.setAttribute("aria-label", "删除该路标");
        delBtn.addEventListener("click", (e: MouseEvent) => {
            e.stopPropagation();
            void this.deleteWaypoint(w);
        });
    }

    private async openWaypoint(w: Waypoint): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(w.filePath);
        if (!(file instanceof TFile)) {
            new Notice(`文件已不存在：${w.filePath}`);
            return;
        }
        const leaf = this.app.workspace.getMostRecentLeaf() ?? this.app.workspace.getLeaf(false);
        await leaf.openFile(file);
        const view = leaf.view;
        if (view instanceof MarkdownView) {
            const line = Math.max(0, Math.min(w.line, view.editor.lineCount() - 1));
            view.editor.setCursor({ line, ch: 0 });
            view.editor.scrollIntoView(
                { from: { line, ch: 0 }, to: { line, ch: 0 } },
                true
            );
        }
    }

    /** 改写"自己的话"：保留时间戳，按原形态（可见 / 隐藏）重写整行。 */
    private async editWaypoint(w: Waypoint): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(w.filePath);
        if (!(file instanceof TFile)) return;
        const next = await promptText(this.app, "改写路标", "写一句当时的感受…", w.text);
        if (next === null) return;
        const mode: WaypointLineMode = w.raw.trim().startsWith("%%hw:") ? "hidden" : "visible";
        const content = await this.app.vault.cachedRead(file);
        const out = replaceLine(
            content.split("\n"),
            w.line,
            w.raw,
            buildWaypointLine(w.ts ?? Date.now(), next, mode)
        );
        if (!out) {
            new Notice("该路标所在行已变化，已刷新，请重试");
            void this.indexWaypointFile(w.filePath, true);
            return;
        }
        await this.app.vault.modify(file, out.join("\n"));
        void this.indexWaypointFile(w.filePath, true);
    }

    /** 删除路标（删掉正文里那一行）；删行会让其下方收藏行号 -1，需补偿。 */
    private async deleteWaypoint(w: Waypoint): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(w.filePath);
        if (!(file instanceof TFile)) return;
        new ConfirmModal(
            this.app,
            "删除阅读路标",
            `将删除 ${this.basenameOf(w.filePath)} 第 ${w.line + 1} 行的路标「${w.text || "（无文字）"}」。`,
            "删除",
            true,
            () => {
                void (async () => {
                    const content = await this.app.vault.cachedRead(file);
                    const out = removeLine(content.split("\n"), w.line, w.raw);
                    if (!out) {
                        new Notice("该路标所在行已变化，已刷新，请重试");
                        void this.indexWaypointFile(w.filePath, true);
                        return;
                    }
                    await this.app.vault.modify(file, out.join("\n"));
                    // 删掉一行 → 其下方收藏行号整体 -1，必须补偿（沿用 %%ht:%% 范式）
                    this.store?.shiftLines(w.filePath, w.line, -1);
                    void this.indexWaypointFile(w.filePath, true);
                    new Notice("已删除阅读路标");
                })();
            }
        ).open();
    }

    /**
     * 头部卡（卡头恒在；收藏页额外挂卡体 = 搜索 + 排序）。
     * 4 个图标操作（体检/新建文件夹/收藏当前/全展全折）收进「⋯」：
     * 它们都是低频整理动作，挤在卡面上会把收藏数摘要挤没。
     */
    private buildHeader(container: HTMLElement, buildBody?: (body: HTMLElement) => void): void {
        const store = this.store;
        const total = store ? store.countAll() : 0;
        const hitText =
            this.viewMode === "bookmarks" && this.filter
                ? ` · 命中 ${this.flatVisible.length}`
                : "";
        const root = store?.getRoot();
        const anyExpanded = !!root && this.hasExpandedGroup(root);

        buildHeaderCard(container, {
            cls: "hdbm-headcard",
            icon: "bookmark",
            title: "大纲收藏",
            summary: total > 0 ? { text: `${total} 条收藏${hitText}`, title: `共 ${total} 条收藏` } : null,
            buttons: [
                // 2026-12-03：全局展开/折叠从 ⋯ 搬到卡头，两颗固定语义；收藏的组是文件夹树，逐层递归。
                ...(this.viewMode === "bookmarks"
                    ? expandCollapseButtons({
                          canExpand: this.hasCollapsedGroup(this.store?.getRoot()),
                          canCollapse: this.hasExpandedGroupIn(this.store?.getRoot()),
                          onExpand: () => this.setAllGroupsCollapsed(false),
                          onCollapse: () => this.setAllGroupsCollapsed(true),
                      })
                    : []),
                {
                    icon: "bookmark",
                    label: "收藏",
                    on: this.viewMode === "bookmarks",
                    title: "大纲收藏（节点树）",
                    onClick: () => {
                        if (this.viewMode === "bookmarks") return;
                        this.viewMode = "bookmarks";
                        this.render();
                    },
                },
                {
                    icon: "map-pin",
                    label: "路标",
                    on: this.viewMode === "waypoints",
                    title: "阅读路标：正文里插入的「时间戳 + 自己的话」标记行",
                    onClick: () => {
                        if (this.viewMode === "waypoints") return;
                        this.viewMode = "waypoints";
                        this.render();
                    },
                },
                // 2026-12-03：失效/歧义收藏原先在列表顶部单独拉一条红卡。
                // 用户实测反馈："多出来的需要关注似乎占据了原先切换视图的通用卡片位置" ——
                // 任何贴在视图最顶部的独立横条都会和导航卡抢位置。改成卡头一枚带数字的角标，
                // 点它展开头部卡并展开明细（明细在卡体里，不再占列表顶部）。
                ...(this.viewMode === "bookmarks" && this.problemCount() > 0
                    ? [
                          {
                              icon: "alert-triangle",
                              label: String(this.problemCount()),
                              title: `有 ${this.problemCount()} 条收藏失效或有歧义：点开看明细（可重新链接 / 删除）`,
                              onClick: () => {
                                  this.problemsCollapsed = false;
                                  setHeadCollapsed(this.plugin, "bookmark", false);
                                  this.render();
                              },
                          },
                      ]
                    : []),
            ],
            more: [
                ...((this.plugin as any)?.openBookmarkImportJson
                    ? [
                          {
                              label: "从 JSON 备份回导…",
                              icon: "upload",
                              group: "维护",
                              onClick: () => {
                                  (this.plugin as any)?.openBookmarkImportJson?.();
                              },
                          },
                      ]
                    : []),
                {
                    label: "收藏体检（重新定位失效 / 改名）",
                    icon: "stethoscope",
                    group: "维护",
                    onClick: () => {
                        void this.plugin?.bookmarkResolver?.checkup()?.then(() => this.render());
                    },
                },
                {
                    label: "新建文件夹",
                    icon: "folder-plus",
                    group: "整理",
                    onClick: () => {
                        void this.promptCreateFolder(null);
                    },
                },
                {
                    label: "收藏当前光标所在大纲",
                    icon: "bookmark-plus",
                    group: "整理",
                    onClick: () => {
                        // 移动端没有右键菜单，这里给一个可见入口
                        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
                        if (!view?.file) {
                            new Notice("请先把光标放到任意大纲标题行或其正文内");
                            return;
                        }
                        void (this.plugin as any)?.toggleHeadingBookmark?.(view.editor, view);
                    },
                },
                {
                    label: this.selectMode ? "退出批量选择" : "批量选择（多选整理）",
                    icon: this.selectMode ? "x" : "list-checks",
                    group: "整理",
                    onClick: () => {
                        if (this.selectMode) {
                            this.exitSelectMode();
                        } else {
                            this.selectMode = true;
                            this.selectedIds.clear();
                            this.render();
                        }
                    },
                },

            ],
            collapsed: isHeadCollapsed(this.plugin, "bookmark"),
            onToggleCollapsed: (c) => setHeadCollapsed(this.plugin, "bookmark", c),
            bodyCls: "hdbm-headbody",
            buildBody,
        });
    }

    /** 卡体：搜索框（前置放大镜 + 后置清除，Esc 清空、Enter 打开第一条）+ 排序 + 命中提示 */
    private buildHeaderBody(header: HTMLElement): void {
        // ---- 搜索框：前置放大镜 + 后置清除，Esc 清空、Enter 打开第一条 ----
        const searchWrap = header.createDiv({ cls: "hdbm-search" });
        const leadIcon = searchWrap.createSpan({ cls: "hdbm-search-icon" });
        setIcon(leadIcon, "search");

        const searchInput = searchWrap.createEl("input", {
            type: "search",
            placeholder: "搜索标题 / 备注 / 路径",
            cls: "hdbm-search-input",
        }) as HTMLInputElement;
        searchInput.value = this.filterRaw;

        const clearBtn = searchWrap.createEl("button", { cls: "hdbm-search-clear" });
        setIcon(clearBtn, "x");
        clearBtn.setAttribute("aria-label", "清空搜索");
        clearBtn.title = "清空搜索（Esc）";
        clearBtn.style.display = this.filterRaw ? "flex" : "none";

        let timer: ReturnType<typeof setTimeout> | null = null;
        // 2026-12-30 审查修复：中文拼音组字期不触发 200ms 延迟筛选渲染 —— 否则 pause 超过 200ms
        // 就会整页重建把正在组字的输入框换掉，拼音被打断。等 compositionend 再落筛选。
        let composing = false;
        searchInput.addEventListener("compositionstart", () => {
            composing = true;
            if (timer) { clearTimeout(timer); timer = null; }
        });
        // 2026-12-30 审查批四：记录光标位置（输入 / 方向键 / 点击改光标都记），重绘后回原位不跳末尾
        const syncCaret = (): void => {
            this.searchCaret = searchInput.selectionStart;
        };
        searchInput.addEventListener("input", syncCaret);
        searchInput.addEventListener("keyup", syncCaret);
        searchInput.addEventListener("click", syncCaret);
        searchInput.addEventListener("compositionend", () => {
            composing = false;
            clearBtn.style.display = searchInput.value ? "flex" : "none";
            syncCaret();
            this.applyFilter(searchInput.value);
        });
        searchInput.addEventListener("input", (ev) => {
            clearBtn.style.display = searchInput.value ? "flex" : "none";
            if (composing || (ev as InputEvent).isComposing) return;
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => this.applyFilter(searchInput.value), 200);
        });
        searchInput.addEventListener("focus", () => { this.searchFocused = true; });
        searchInput.addEventListener("blur", () => { this.searchFocused = false; });
        searchInput.addEventListener("keydown", (e: KeyboardEvent) => {
            if (e.isComposing) return;
            if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                if (!this.filterRaw) return;
                this.applyFilter("");
            } else if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                const first = this.flatVisible[0];
                if (first) void this.openBookmark(first);
                else new Notice("没有匹配的收藏");
            }
        });
        clearBtn.addEventListener("click", () => this.applyFilter(""));

        // 重渲染会重建整个搜索框（render 里 container.empty()），若用户正在输入，
        // 必须把焦点和光标还回去——否则每敲一个字就被丢焦点、大写还被 filter 小写顶掉。
        if (this.searchFocused) {
            requestAnimationFrame(() => {
                if (searchInput.isConnected) {
                    searchInput.focus();
                    const pos = Math.min(this.searchCaret ?? searchInput.value.length, searchInput.value.length);
                    try {
                        searchInput.setSelectionRange(pos, pos);
                    } catch (e) {
                        swallow('bookmark-view:silent', e)
                    }
                }
            });
        }

        // ---- 排序：下拉（时间/标题/字数）+ 独立方向按钮 ----
        // 三者本质是同一个维度，三个胶囊独占一行太浪费；收成「下拉 + ↑↓」一行。
        const sortWrap = header.createDiv({ cls: "hdbm-sort" });
        const sortOpts: Array<{ key: SortKey; label: string }> = [
            { key: "time", label: "时间" },
            { key: "title", label: "标题" },
            { key: "words", label: "字数" },
        ];
        const sortSel = sortWrap.createEl("select", {
            // 必须带 `dropdown`：箭头图标来自 app.css 的 .dropdown 背景图
            cls: "dropdown hdbm-sort-select",
            attr: { "aria-label": "排序方式" },
        }) as HTMLSelectElement;
        for (const o of sortOpts) {
            sortSel.createEl("option", { text: o.label, value: o.key });
        }
        sortSel.value = this.sortBy;
        sortSel.addEventListener("change", () => {
            const key = sortSel.value as SortKey;
            if (key === this.sortBy) return;
            this.sortBy = key;
            // 标题按拼音升序更符合直觉，时间与字数默认从大到小
            this.sortDir = key === "title" ? "asc" : "desc";
            this.render();
        });

        const dirLabel = this.sortDir === "asc" ? "升序" : "降序";
        const dirBtn = sortWrap.createEl("button", {
            cls: "hdbm-icon-btn",
            
        });
        dirBtn.setAttribute("aria-label", `当前${dirLabel}，点击切换`); setIcon(dirBtn, this.sortDir === "asc" ? "arrow-up" : "arrow-down");
        dirBtn.title = `当前${dirLabel}，点击切换`;
        dirBtn.addEventListener("click", () => {
            this.sortDir = this.sortDir === "asc" ? "desc" : "asc";
            this.render();
        });

        if (this.filter) {
            header.createDiv({
                cls: "hdbm-filter-meta",
                text: `命中 ${this.flatVisible.length} 条 · Esc 清空`,
            });
        }
    }

    /** 应用搜索：原文与归一化值分开存，输入框回写用原文，匹配用归一化值 */
    private applyFilter(raw: string): void {
        this.filterRaw = raw;
        this.filter = raw.trim().toLowerCase();
        this.render();
    }

    /** 递归判断有没有**折叠着**的组（决定「展开全部」是否可用）。 */
    private hasCollapsedGroup(group?: BookmarkGroup | null): boolean {
        if (!group) return false;
        for (const c of group.children) {
            if (!isGroup(c)) continue;
            if (c.collapsed) return true;
            if (this.hasCollapsedGroup(c)) return true;
        }
        return false;
    }

    /** 递归判断有没有**展开着**的组（决定「折叠全部」是否可用）。 */
    private hasExpandedGroupIn(group?: BookmarkGroup | null): boolean {
        return group ? this.hasExpandedGroup(group) : false;
    }

    /** 一次设置所有分组的折叠态（两颗固定按钮共用）。 */
    private setAllGroupsCollapsed(collapsed: boolean): void {
        const r = this.store?.getRoot();
        if (!r) return;
        for (const c of r.children) {
            if (isGroup(c)) this.toggleCollapseRecursive(c, !collapsed);
        }
        this.render();
    }

    /** 是否还有处于展开态的文件夹（决定"全部折叠 / 全部展开"按钮显示哪一个） */
    private hasExpandedGroup(group: BookmarkGroup): boolean {
        for (const c of group.children) {
            if (!isGroup(c)) continue;
            if (!c.collapsed) return true;
            if (this.hasExpandedGroup(c)) return true;
        }
        return false;
    }

    /** 空状态：给一个图标 + 主副两行说明，而不是一句干巴巴的文本 */
    private renderEmptyState(listEl: HTMLElement): void {
        const total = this.store.countAll();
        if (total === 0) {
            // 2026-12-31 空态三件套（审查 P1）：总数 + 为什么是 0 + 一键下一步。
            // 旧版只有一段「把光标放到标题行 → 右键收藏」的教学，没有可点的出口。
            emptyState(listEl, {
                icon: "bookmark",
                title: "还没有收藏 · 0 条",
                desc: "把光标放到任意笔记的标题行或其正文内，点下面的按钮就能收进这里；之后可以排序、分组、一键跳回原行。",
                action: {
                    label: "收藏当前标题",
                    icon: "bookmark-plus",
                    title: "把当前笔记光标所在的标题收进大纲收藏（需先打开一篇笔记并把光标放在标题上）",
                    onClick: () => this.toggleBookmarkAtCursor(),
                },
            });
            return;
        }
        // 有收藏但被搜索挡住了：给总数 + 一键清空，别让用户自己找搜索框
        emptyState(listEl, {
            icon: "search-x",
            title: "没有匹配的收藏",
            desc: `共 ${total} 条收藏，只是被搜索「${this.filterRaw.trim() || this.filter}」挡住了。`,
            action: {
                label: "清空搜索",
                icon: "x",
                title: "清空搜索词，重新显示全部收藏",
                onClick: () => this.applyFilter(""),
            },
        });
    }

    /**
     * 空态里的「收藏当前标题」出口：优先走装配根的 runCommandById（与命令面板同源，
     * 条件不满足会自己 Notice 原因）；宿主没注入时退回 Obsidian 命令表直调。
     */
    private toggleBookmarkAtCursor(): void {
        if (typeof this.plugin?.runCommandById === "function") {
            this.plugin.runCommandById("toggle-heading-bookmark");
            return;
        }
        const registry = (this.app as unknown as {
            commands?: { executeCommandById?: (id: string) => boolean };
        }).commands;
        const ran = registry?.executeCommandById?.("obsidian-workbench:toggle-heading-bookmark") === true;
        if (!ran) {
            new Notice("请先打开一篇 Markdown 笔记，把光标放到标题行，再点一次「收藏当前标题」");
        }
    }

    /**
     * 列表键盘导航：↑↓ 在行间移动焦点（不进入角标，避免在行内小图标之间乱跳）；
     * 焦点在文件夹行时 ← 折叠、→ 展开。输入法组合期间一律放行（↑↓ 是中文选词键）。
     */
    private bindListKeyboard(listEl: HTMLElement): void {
        listEl.addEventListener("keydown", (e: KeyboardEvent) => {
            if (e.isComposing) return;
            const active = document.activeElement as HTMLElement | null;
            if (active) {
                const tag = active.tagName;
                if (tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT") return;
            }
            const rows = Array.from(listEl.querySelectorAll<HTMLElement>(".hdbm-node"));
            if (rows.length === 0) return;
            const cur = active ? rows.indexOf(active) : -1;

            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const next =
                    cur === -1
                        ? 0
                        : Math.max(
                              0,
                              Math.min(rows.length - 1, cur + (e.key === "ArrowDown" ? 1 : -1))
                          );
                rows[next].focus();
                return;
            }
            if (cur === -1) return;
            const row = rows[cur];
            if (!row.classList.contains("hdbm-group")) return;
            const collapsed = row.dataset.collapsed === "1";
            if ((e.key === "ArrowRight" && collapsed) || (e.key === "ArrowLeft" && !collapsed)) {
                e.preventDefault();
                row.click();
            }
        });
    }

    /**
     * 「需要关注」区：失效（lost）与歧义（ambiguous）的收藏。
     * 它们可能埋在很深的文件夹里，靠树里的角标不容易找到，所以单独列出来并给操作入口。
     * 注意：**不自动删除**，误删不可逆；只提供「重新链接」与「删除」。
     */
    /** 失效 + 歧义收藏的条数（卡头角标与「要不要渲染这块」共用同一口径）。 */
    private problemCount(): number {
        return this.plugin?.bookmarkResolver?.getProblematic?.()?.length ?? 0;
    }

    private renderProblems(container: HTMLElement): void {
        const problems = this.plugin?.bookmarkResolver?.getProblematic?.() ?? [];
        if (problems.length === 0) return;

        const box = container.createDiv({
            cls: `hdbm-problems${this.problemsCollapsed ? " is-collapsed" : ""}`,
        });
        const head = box.createDiv({ cls: "hdbm-problems-head" });

        // 折叠开关：问题多时这块会顶掉半屏列表，得让用户收得起
        const toggle = head.createEl("button", { cls: "hdbm-problems-toggle" });
        setIcon(toggle, this.problemsCollapsed ? "chevron-right" : "chevron-down");
        toggle.setAttribute("aria-label", this.problemsCollapsed ? "展开需要关注" : "收起需要关注");
        toggle.addEventListener("click", () => {
            this.problemsCollapsed = !this.problemsCollapsed;
            this.render();
        });

        const warnIcon = head.createSpan({ cls: "hdbm-problems-icon" });
        setIcon(warnIcon, "alert-triangle");
        head.createSpan({ cls: "hdbm-problems-title", text: `需要关注 ${problems.length}` });

        const clearBtn = head.createEl("button", { cls: "hdbm-mini-btn is-danger", text: "清理失效" });
        clearBtn.addEventListener("click", () => {
            const lost = problems.filter((b: HeadingBookmark) => b.status === "lost");
            if (lost.length === 0) {
                new Notice("没有失效的收藏");
                return;
            }
            new ConfirmModal(
                this.app,
                "清理失效收藏",
                `将删除 ${lost.length} 条失效收藏（歧义条目不会删除）。`,
                "删除",
                true,
                () => {
                    for (const b of lost) this.store.removeNode(b.id);
                    new Notice(`已清理 ${lost.length} 条失效收藏`);
                }
            ).open();
        });

        if (this.problemsCollapsed) return;

        // 只列前 5 条：失效收藏集中爆发时（例如整篇重构）一次列几十条会把列表顶没
        const MAX_SHOWN = 5;
        const shown = this.problemsShowAll ? problems : (problems as HeadingBookmark[]).slice(0, MAX_SHOWN);
        for (const bm of shown as HeadingBookmark[]) {
            const row = box.createDiv({ cls: "hdbm-problem-item" });
            const label = bm.displayName || bm.title;
            row.createDiv({ cls: "hdbm-problem-title", text: label });
            row.createDiv({
                cls: "hdbm-problem-meta",
                text: `${bm.status === "lost" ? "已失效" : "有多处候选，需人工确认"} · ${bm.filePath} › 第 ${bm.line + 1} 行`,
            });
            const acts = row.createDiv({ cls: "hdbm-problem-acts" });

            const relink = acts.createEl("button", { cls: "hdbm-mini-btn", text: "重新链接" });
            relink.addEventListener("click", () => {
                void this.plugin?.bookmarkResolver?.openRelink(bm);
            });
            const del = acts.createEl("button", { cls: "hdbm-mini-btn is-danger", text: "删除" });
            del.addEventListener("click", () => {
                new ConfirmModal(
                    this.app,
                    "删除收藏",
                    `将删除「${label}」${bm.status === "ambiguous" ? "（歧义条目，需人工确认）" : "（已失效）"}。`,
                    "删除",
                    true,
                    () => {
                        this.store.removeNode(bm.id);
                        new Notice(`已删除：${label}`);
                    }
                ).open();
            });
        }

        if (!this.problemsShowAll && problems.length > MAX_SHOWN) {
            const more = box.createEl("button", {
                cls: "hdbm-problems-more",
                text: `还有 ${problems.length - MAX_SHOWN} 条…`,
            });
            more.addEventListener("click", () => {
                this.problemsShowAll = true;
                this.render();
            });
        }
    }

    /** 上一行的类型，用于决定是否画分隔线（每次 render 重置） */
    private prevRowKind: "group" | "item" | null = null;

    /**
     * 相邻条目的分隔线规则：
     * - **不同文件夹之间**：每个文件夹行前画一条（第一行除外）；
     * - **不同大纲之间**：两个大纲紧挨着时画一条；
     * - **文件夹与其下的条目之间不画**（避免看起来像"文件夹把内容框起来"）。
     */
    private markRowSeparator(row: HTMLElement, kind: "group" | "item"): void {
        const needSep = kind === "group"
            ? this.prevRowKind !== null
            : this.prevRowKind === "item";
        if (needSep) row.addClass("hdbm-sep");
        this.prevRowKind = kind;
    }

    private renderNode(node: BookmarkNode, parentEl: HTMLElement, depth: number, parent: BookmarkGroup): void {
        if (isGroup(node)) {
            this.renderGroup(node, parentEl, depth, parent);
        } else {
            this.renderBookmark(node, parentEl, depth);
        }
    }

    private renderGroup(group: BookmarkGroup, parentEl: HTMLElement, depth: number, parent: BookmarkGroup): void {
        const row = parentEl.createDiv({ cls: "hdbm-node hdbm-group" });
        this.markRowSeparator(row, "group");
        row.style.paddingLeft = `${6 + depth * 14}px`;
        row.style.setProperty("--depth", String(depth)); // 供 CSS 画层级引导线
        row.dataset.id = group.id;
        row.dataset.depth = String(depth);
        row.dataset.collapsed = group.collapsed ? "1" : "0";
        row.draggable = true;
        makeKeyboardActivatable(row, `收藏分组：${group.title}`);

        // 箭头与文件夹都走 Lucide：展开时箭头旋转 90°（CSS transition），
        // 文件夹同步切成"打开"造型，折叠状态一眼可辨。
        const arrow = row.createSpan({
            cls: `hdbm-arrow${group.collapsed ? "" : " is-open"}`,
        });
        setIcon(arrow, "chevron-right");
        arrow.addEventListener("click", (e) => {
            e.stopPropagation();
            this.store.setCollapsed(group.id, !group.collapsed);
            this.render();
        });
        const folderIcon = row.createSpan({ cls: "hdbm-group-icon" });
        setIcon(folderIcon, group.collapsed ? "folder" : "folder-open");

        const titleEl = row.createSpan({ cls: "hdbm-group-title" });
        this.fillHighlighted(titleEl, group.title);
        if (this.filter) titleEl.title = group.title;

        const count = this.countBookmarks(group);
        row.createSpan({
            cls: "hdbm-count",
            text: String(count),
            title: `${count} 条收藏`,
        });

        row.addEventListener("click", () => {
            this.store.setCollapsed(group.id, !group.collapsed);
            this.render();
        });
        this.bindDrag(row, group.id);
        this.bindContextMenu(row, group, parent);
        this.addMoreButton(row, group);

        if (!group.collapsed) {
            const kids = this.sortNodes(this.filterNodes(group.children));
            for (const child of kids) {
                this.renderNode(child, parentEl, depth + 1, group);
            }
            // BUG-07：筛选状态下文件夹标题命中、但子项无一命中时，
            // 显示明确提示，避免用户以为整组都被筛掉了。
            if (this.filter && group.children.length > 0 && kids.length === 0) {
                parentEl.createDiv({ cls: "hd-empty-desc", text: "无匹配子项" });
            }
        }
    }

    private renderBookmark(bm: HeadingBookmark, parentEl: HTMLElement, depth: number): void {
        const row = parentEl.createDiv({ cls: "hdbm-node hdbm-item" });
        this.markRowSeparator(row, "item");
        row.style.paddingLeft = `${6 + depth * 14}px`;
        row.style.setProperty("--depth", String(depth)); // 供 CSS 画层级引导线
        row.dataset.id = bm.id;
        row.dataset.depth = String(depth);
        // 多选态禁用拖拽：拖一下就把勾选的行带走，比不拖更让人意外
        row.draggable = !this.selectMode;
        if (this.selectMode && this.selectedIds.has(bm.id)) row.addClass("is-selected");
        makeKeyboardActivatable(
            row,
            this.selectMode
                ? `${this.selectedIds.has(bm.id) ? "取消选择" : "选择"}：${bm.title}`
                : `打开收藏：${bm.title}`
        );

        // 左侧状态色条：只在"有话要说"时出现（失效 > 歧义 > 已读 > 在读），
        // 未读/正常一律不画——每行都挂一条彩色竖线只会变成噪音。
        const readState = normalizeReadState(bm.readState);
        const rail =
            bm.status === "lost" ? "lost"
                : bm.status === "ambiguous" ? "ambiguous"
                    : readState === "done" ? "done"
                        : readState === "reading" ? "reading"
                            : null;
        if (rail) row.addClass(`hdbm-rail-${rail}`);

        // ---- 主行：显示名（优先）> 当前标题（可按设置加文档名前缀）----
        const mainRow = row.createDiv({ cls: "hdbm-item-main" });
        // 多选态复选框（放在主行内，跟随行内横排；不用 <input> 是为了整行可点、且不抢键盘焦点）
        if (this.selectMode) {
            const checked = this.selectedIds.has(bm.id);
            const box = mainRow.createSpan({ cls: `hdbm-select-box${checked ? " is-checked" : ""}` });
            box.empty(); if (checked) setIcon(box, "check");
            box.setAttribute("aria-hidden", "true");
        }
        let label = bm.displayName || bm.title;
        if (this.plugin?.settings?.bookmarkTitleFormat === "doc-heading") {
            const fn = bm.filePath.split("/").pop()?.replace(/\.md$/i, "") ?? bm.filePath;
            label = `${fn} › ${label}`;
        }
        const titleEl = mainRow.createSpan({ cls: "hdbm-item-title" });
        this.fillHighlighted(titleEl, label);

        const badges = mainRow.createDiv({ cls: "hdbm-badges" });
        // 信息角标（状态/重复/别名）点击不触发"打开文件"导航；只有主区域点击才跳转
        badges.addEventListener("click", (e) => e.stopPropagation());

        // 章节过长：自身正文超 sectionWordLimit（与健康报告 too-long 同口径、同阈值）。
        // 用警示色而非红色——"这节太长、可能该拆"是提醒不是错误。
        const tooLongLimit = this.plugin?.settings?.sectionWordLimit ?? 0;
        const tooLong =
            tooLongLimit > 0 &&
            typeof bm.ownCountNow === "number" &&
            bm.ownCountNow > tooLongLimit;
        // 角标一律可点：之前只显示不响应，用户会以为"没交互"
        if (bm.status === "lost") {
            const b = pill(badges, { icon: "alert-triangle", tone: "danger", cls: "hdbm-badge is-clickable" });
            b.title = "已失效：原位置找不到了，点击重新链接";
            b.addEventListener("click", (e) => {
                e.stopPropagation();
                void this.plugin?.bookmarkResolver?.openRelink?.(bm);
            });
        }
        if (bm.status === "moved") pill(badges, { icon: "globe", tone: "neutral", cls: "hdbm-badge" });
        if (bm.status === "ambiguous") {
            const b = pill(badges, { icon: "help-circle", tone: "pending", cls: "hdbm-badge is-clickable" });
            b.title = "有多处候选位置，点击人工确认";
            b.addEventListener("click", (e) => {
                e.stopPropagation();
                void this.plugin?.bookmarkResolver?.openRelink?.(bm);
            });
        }
        const dupCount = this.getDuplicateCount(bm);
        if (dupCount > 0) {
            const b = pill(badges, { icon: "alert-triangle", iconCls: "hdbm-badge-ico", text: String(dupCount), tone: "pending", cls: "hdbm-badge is-clickable" });
            b.title = `大纲重复提醒：库里还有 ${dupCount} 处同标题，点击选择跳转位置`;
            b.addEventListener("click", (e) => {
                e.stopPropagation();
                this.openDuplicateMenu(bm, e as MouseEvent);
            });
        }
        // 阅读状态（v2.0.61）：未设置 = 未读 → **不显示角标**，否则每行都挂一个标记反而变噪音
        if (readState && readState !== "unread") {
            const p = normalizeProgress(bm.progress);
            const b = pill(badges, {
                cls: "hdbm-badge is-read is-clickable",
                tone: readState === "done" ? "ok" : "pending",
                ariaLabel: READ_STATE_LABEL[readState],
                icon: readState === "reading" ? "circle-dot" : "check",
                iconCls: "hdbm-badge-ico",
                text: p === undefined ? undefined : `${p}%`,
                title: `阅读状态：${READ_STATE_LABEL[readState]}${p === undefined ? "" : ` ${p}%`}（点击切换）`,
            });
            makeKeyboardActivatable(b, `切换阅读状态，当前${READ_STATE_LABEL[readState]}`);
            b.addEventListener("click", (e) => {
                e.stopPropagation();
                this.store.setReadState(bm.id, nextReadState(readState));
                this.render();
            });
        }
        if (bm.note) {
            const noteBtn = pill(badges, { icon: "message-square", tone: "neutral", cls: "hdbm-badge is-clickable" });
            noteBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                if (this.expandedNotes.has(bm.id)) this.expandedNotes.delete(bm.id);
                else this.expandedNotes.add(bm.id);
                this.render();
            });
        }
        if (bm.displayName) {
            pill(badges, { icon: "tag", tone: "neutral", cls: "hdbm-badge" });
        }
        if (tooLong) {
            const b = pill(badges, { icon: "alert-triangle", iconCls: "hdbm-badge-ico", text: "长", tone: "pending", cls: "hdbm-badge" });
            b.title = `章节过长：自身正文 ${bm.ownCountNow!.toLocaleString()} 字，超过上限 ${tooLongLimit.toLocaleString()}（与健康报告「章节过长」同口径）`;
        }

        // 移动端没有右键，「⋯」是打开同一个菜单的可见入口
        this.addMoreButton(mainRow, bm);

        // ---- 副行：文件名 · 字数 · 时间（已精简：去掉父标题与第 N 行，避免信息过载）----
        const sub = row.createDiv({ cls: "hdbm-item-sub" });
        const fileName = (bm.filePath.split("/").pop() ?? bm.filePath).replace(/\.md$/i, "");
        const locEl = sub.createSpan({ cls: "hdbm-sub-loc" });
        this.fillHighlighted(locEl, fileName);
        if (this.filter) locEl.title = bm.filePath;
        sub.createSpan({ cls: "hdbm-sub-dot", text: "·" });
        sub.createSpan({
            cls: `hdbm-sub-words${tooLong ? " is-too-long" : ""}`,
            text: `${bm.wordCount.toLocaleString()} 字`,
        });
        // 字数变化（P4）：收藏时 vs 当前的差值。仅在本轮解析算出了当前字数、且确有变化时才显示
        if (bm.wordCountNow !== undefined && bm.wordCountNow !== bm.wordCount) {
            const delta = bm.wordCountNow - bm.wordCount;
            const up = delta > 0;
            sub.createSpan({ cls: "hdbm-sub-dot", text: "·" });
            sub.createSpan({
                cls: `hdbm-sub-delta ${up ? "is-up" : "is-down"}`,
                text: `${up ? "+" : "−"}${Math.abs(delta).toLocaleString()}`,
            });
        }
        sub.createSpan({ cls: "hdbm-sub-dot", text: "·" });
        sub.createSpan({ cls: "hdbm-sub-time", text: formatRelative(bm.createdAt) });

        // ---- 悬停提示：原名 / 绝对路径 / 绝对时间 ----
        row.setAttribute(
            "title",
            [
                bm.displayName ? `显示名：${bm.displayName}\n原标题：${bm.title}` : bm.title,
                bm.originalTitle !== bm.title ? `收藏时原名：${bm.originalTitle}` : "",
                `路径：${bm.filePath}（第 ${bm.line + 1} 行）`,
                `收藏于：${new Date(bm.createdAt).toLocaleString("zh-CN")}`,
                bm.note ? `备注：${bm.note}` : "",
            ].filter(Boolean).join("\n")
        );

        // 普通点击复用已有标签页；Ctrl/Cmd/Shift + 点击与中键 → 新开标签（不抢当前视图）
        row.addEventListener("click", (e) => {
            // 多选态：整行只负责勾选，绝不跳转（否则一选就跳走，没法连续勾）
            if (this.selectMode) {
                e.preventDefault();
                this.toggleSelect(bm.id);
                return;
            }
            const me = e as MouseEvent;
            void this.openBookmark(bm, { newLeaf: me.ctrlKey || me.metaKey || me.shiftKey });
        });
        row.addEventListener("auxclick", (e) => {
            if (this.selectMode) return;
            const me = e as MouseEvent;
            if (me.button !== 1) return;
            e.preventDefault();
            e.stopPropagation();
            void this.openBookmark(bm, { newLeaf: true });
        });
        this.bindDrag(row, bm.id);
        this.bindContextMenu(row, bm, null);

        // ---- 备注区（按设置的展示密度）----
        if (bm.note) {
            const noteEl = this.renderNote(row, bm);
            // 备注就在眼前却要点开菜单才能改太绕，双击直接进入行内编辑
            if (noteEl) {
                noteEl.addEventListener("dblclick", (e) => {
                    e.stopPropagation();
                    this.editingNoteId = bm.id;
                    this.expandedNotes.add(bm.id);
                    this.render();
                });
            }
        }
    }

    /** @returns 备注展示元素（编辑态 / 隐藏时返回 null，调用方据此决定是否绑定双击） */
    private renderNote(row: HTMLElement, bm: HeadingBookmark): HTMLElement | null {
        const mode = this.plugin?.settings?.bookmarkNoteDisplay ?? "icon";
        if (mode === "hidden") return null;
        if (mode === "icon" && !this.expandedNotes.has(bm.id)) return null;

        if (this.editingNoteId === bm.id) {
            const ta = row.createEl("textarea", { cls: "hdbm-note-editor" }) as HTMLTextAreaElement;
            ta.value = bm.note;
            ta.rows = 3;
            const commit = (save: boolean) => {
                if (save) this.store.setNote(bm.id, ta.value);
                this.editingNoteId = null;
                this.render();
            };
            ta.addEventListener("keydown", (e) => {
                e.stopPropagation();
                if (e.key === "Enter" && !e.isComposing && (e.ctrlKey || e.metaKey)) { e.preventDefault(); commit(true); }
                else if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); commit(false); }
            });
            ta.addEventListener("blur", () => commit(true));

            // 半自动：点按钮即可生成，无需手打注释符号或文字
            const actions = row.createDiv({ cls: "hdbm-note-actions" });
            const summaryBtn = actions.createEl("button", { cls: "hdbm-mini-btn", text: "摘要" });
            summaryBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                void this.appendNoteSummary(bm, ta);
            });
            const linkBtn = actions.createEl("button", { cls: "hdbm-mini-btn", text: "来源" });
            linkBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                const token = `[[${bm.filePath.replace(/\.md$/i, "")}#${escapeHeadingAnchorForWikilink(bm.title)}]]`;
                ta.value = ta.value ? `${ta.value}\n${token}` : token;
                ta.focus();
            });
            const saveBtn = actions.createEl("button", { cls: "hdbm-mini-btn mod-cta", text: "保存" });
            saveBtn.addEventListener("click", (e) => { e.stopPropagation(); commit(true); });
            const cancelBtn = actions.createEl("button", { cls: "hdbm-mini-btn", text: "取消" });
            cancelBtn.addEventListener("click", (e) => { e.stopPropagation(); commit(false); });

            setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 0);
            return null;
        }

        const noteEl = row.createDiv({ cls: "hdbm-note" });
        const text = mode === "first-line" ? bm.note.split("\n")[0] : bm.note;
        noteEl.textContent = text;
        if (mode === "first-line" && bm.note.includes("\n")) {
            noteEl.addClass("is-clamped");
        }
        noteEl.title = "双击编辑备注";
        return noteEl;
    }

    // ============================================================
    // 过滤 / 排序 / 统计
    // ============================================================

    /** 过滤时保留"后代命中"的父节点，否则搜索会只剩孤零零一条，看不出它在哪个文件夹 */
    private filterNodes(nodes: BookmarkNode[]): BookmarkNode[] {
        return filterBookmarkNodes(nodes, this.filter);
    }

    private matches(text: string): boolean {
        return text.toLowerCase().includes(this.filter);
    }

    private matchesBookmark(bm: HeadingBookmark): boolean {
        return (
            this.matches(bm.title) ||
            this.matches(bm.displayName ?? "") ||
            this.matches(bm.note) ||
            this.matches(bm.filePath) ||
            this.matches(bm.originalTitle)
        );
    }

    /** 文件夹永远排在前面，组内按当前排序键 + 方向 */
    private sortNodes(nodes: BookmarkNode[]): BookmarkNode[] {
        return sortBookmarkNodes(nodes, this.sortBy, this.sortDir);
    }

    private countBookmarks(group: BookmarkGroup): number {
        let n = 0;
        const walk = (nodes: BookmarkNode[]) => {
            for (const c of nodes) {
                if (isGroup(c)) walk(c.children);
                else n++;
            }
        };
        walk(group.children);
        return n;
    }

    /** 库里还有几处重复（排除书签指向的那一处） */
    private getDuplicateCount(bm: HeadingBookmark): number {
        const idx = this.plugin?.headingIndex;
        if (!idx || typeof idx.getExactDuplicates !== "function") return 0;
        try {
            const hits = idx.getExactDuplicates(bm.coreTitle) ?? [];
            const others = hits.filter((h: any) => !(h.filePath === bm.filePath && h.position?.startLine === bm.line));
            return others.length;
        } catch {
            return 0;
        }
    }

    // ============================================================
    // 交互：打开 / 右键菜单 / 拖放
    // ============================================================

    /**
     * 把文本写进元素，并把命中的搜索片段标成高亮块。
     *
     * 全程 createSpan({text})，**绝不拼 innerHTML**——标题/路径都来自用户笔记，
     * 直接进 HTML 就是一个 XSS 口子。
     */
    private fillHighlighted(parent: HTMLElement, text: string): void {
        const q = this.filter;
        if (!q) {
            parent.textContent = text;
            return;
        }
        const lower = text.toLowerCase();
        let from = 0;
        let idx = lower.indexOf(q);
        while (idx >= 0) {
            if (idx > from) parent.createSpan({ text: text.slice(from, idx) });
            parent.createSpan({ cls: "hdbm-hl", text: text.slice(idx, idx + q.length) });
            from = idx + q.length;
            idx = lower.indexOf(q, from);
        }
        if (from < text.length) parent.createSpan({ text: text.slice(from) });
    }

    /**
     * @param opts.newLeaf 为 true 时强制新开标签页（Ctrl/Cmd/Shift + 点击、中键）。
     *                     默认复用已打开该文件的标签——每次点击都新开一个会迅速堆满标签栏。
     */
    private async openBookmark(bm: HeadingBookmark, opts?: { newLeaf?: boolean }): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(bm.filePath);
        if (!(file instanceof TFile)) {
            new Notice(`文件已不存在：${bm.filePath}`);
            return;
        }
        // 优先复用已打开该文件的标签页，避免每次点击都新开一个标签
        let leaf = opts?.newLeaf ? null : this.findLeafForFile(file.path);
        if (leaf) {
            this.app.workspace.revealLeaf(leaf);
        } else {
            leaf = this.app.workspace.getLeaf(true);
            await leaf.openFile(file);
        }
        const view = leaf.view;
        if (view instanceof MarkdownView) {
            const line = Math.min(bm.line, view.editor.lineCount() - 1);
            view.editor.setCursor({ line: Math.max(0, line), ch: 0 });
            view.editor.scrollIntoView(
                { from: { line: Math.max(0, line), ch: 0 }, to: { line: Math.max(0, line), ch: 0 } },
                true
            );
        }
    }

    /** 在已打开的标签页里找正在显示该文件的那个（MarkdownView） */
    private findLeafForFile(path: string): any | null {
        for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
            const v = (leaf as any).view;
            if (v instanceof MarkdownView && v.file && v.file.path === path) return leaf;
        }
        return null;
    }

    private bindContextMenu(el: HTMLElement, node: BookmarkNode, parent: BookmarkGroup | null): void {
        el.addEventListener("contextmenu", (e) => {
            e.preventDefault();
            e.stopPropagation();
            const menu = new Menu();
            if (isGroup(node)) this.buildGroupMenu(menu, node);
            else this.buildBookmarkMenu(menu, node);
            menu.showAtMouseEvent(e as MouseEvent);
        });
        void parent;
    }

    /**
     * 移动端没有右键，必须给一个可见入口打开同一个菜单。
     * 桌面端由 CSS 控制成"悬停才浮现"，移动端常驻显示。
     */
    private addMoreButton(row: HTMLElement, node: BookmarkNode): void {
        // 2026-11-01 用户反馈：收藏条目上那颗「⋯」不像"收藏相关操作"，认不出、也不够显眼。
        // 改为**书签图标**并常显半透明（文件夹行仍用「⋯」—— 那不是一条收藏）。
        const isItem = !isGroup(node);
        const btn = row.createEl("button", { cls: `hdbm-more-btn${isItem ? " is-item" : ""}` });
        setIcon(btn, isItem ? "bookmark" : "more-horizontal");
        btn.setAttribute("aria-label", isItem ? "收藏操作" : "更多操作");
        btn.title = isItem
            ? "收藏操作：改名 / 进度 / 移动 / 删除（桌面端右键同样可以）"
            : "更多操作（桌面端右键同样可以）";
        btn.addEventListener("click", (e) => {
            e.stopPropagation();
            const menu = new Menu();
            if (isGroup(node)) this.buildGroupMenu(menu, node);
            else this.buildBookmarkMenu(menu, node);
            menu.showAtMouseEvent(e as MouseEvent);
        });
    }

    /** 点 ⚠N 角标：列出该大纲的所有重复位置，可跳转（与文档内重复提醒横幅同一套菜单） */
    private openDuplicateMenu(bm: HeadingBookmark, evt: MouseEvent): void {
        const fn = (this.plugin as any)?.openDuplicateLocationMenu;
        if (typeof fn !== "function") {
            new Notice("当前没有可跳转的重复位置");
            return;
        }
        // openDuplicateLocationMenu 收 1-based 行号，bm.line 是 0-based
        fn.call(this.plugin, bm.coreTitle, bm.filePath, bm.line + 1, evt);
    }

    private buildGroupMenu(menu: Menu, group: BookmarkGroup): void {
        menu.addItem((i) =>
            i.setTitle("新建子文件夹").setIcon("folder-plus").onClick(() => {
                void this.promptCreateFolder(group.id);
            })
        );
        menu.addItem((i) =>
            i.setTitle("重命名").setIcon("pencil").onClick(() => {
                void this.promptRenameGroup(group);
            })
        );
        menu.addSeparator();
        menu.addItem((i) =>
            i.setTitle("展开 / 折叠此文件夹全部").setIcon("chevrons-up-down").onClick(() => {
                this.toggleCollapseRecursive(group, !group.collapsed);
                this.render();
            })
        );
        menu.addSeparator();
        menu.addItem((i) =>
            i.setTitle("删除文件夹").setIcon("trash").onClick(() => {
                const n = this.countBookmarks(group);
                new ConfirmModal(
                    this.app,
                    "删除文件夹",
                    `将删除「${group.title}」${n > 0 ? `及其中的 ${n} 个收藏` : ""}。`,
                    "删除",
                    true,
                    () => {
                        this.store.removeNode(group.id);
                        new Notice("已删除文件夹");
                    }
                ).open();
            })
        );
    }

    // ============================================================
    // 批量整理（2026-11-15 OD-09）
    // ============================================================

    private toggleSelect(id: string): void {
        if (this.selectedIds.has(id)) this.selectedIds.delete(id);
        else this.selectedIds.add(id);
        this.render();
    }

    private exitSelectMode(): void {
        this.selectMode = false;
        this.selectedIds.clear();
        this.render();
    }

    /**
     * 多选操作条：已选计数 + 全选/全不选 + 删除 + 移动到… + 完成。
     *
     * 放在头部卡与列表之间（而不是浮在底部）—— 手机上底部会被原生工具栏压住，
     * 而且这条只在多选态出现，占一行不影响平时浏览。
     */
    private renderSelectBar(container: HTMLElement): void {
        // 被删除 / 被搜索过滤掉的条目要从选中集里剔掉，否则会留一个点不出来的幽灵计数
        const visibleIds = new Set(this.flatVisible.map((b) => b.id));
        for (const id of Array.from(this.selectedIds)) {
            if (!visibleIds.has(id)) this.selectedIds.delete(id);
        }
        const n = this.selectedIds.size;
        const all = visibleIds.size > 0 && n === visibleIds.size;

        const bar = container.createDiv({ cls: "hdbm-select-bar" });
        bar.createSpan({ cls: "hdbm-select-count", text: n > 0 ? `已选 ${n} 条` : "点条目勾选" });

        const allBtn = bar.createEl("button", { cls: "hdbm-select-btn", text: all ? "全不选" : "全选" });
        allBtn.addEventListener("click", () => {
            if (all) this.selectedIds.clear();
            else for (const id of visibleIds) this.selectedIds.add(id);
            this.render();
        });

        const del = bar.createEl("button", { cls: "hdbm-select-btn is-danger", text: "删除" });
        del.disabled = n === 0;
        del.addEventListener("click", () => this.deleteSelected());

        const move = bar.createEl("button", { cls: "hdbm-select-btn", text: "移动到…" });
        move.disabled = n === 0;
        move.addEventListener("click", () => this.openBatchMoveMenu(move));

        const done = bar.createEl("button", { cls: "hdbm-select-btn", text: "完成" });
        done.addEventListener("click", () => this.exitSelectMode());
    }

    /** 批量删除：只移除「收藏记录」，不动笔记原文 —— 确认文案必须说清这一点 */
    private deleteSelected(): void {
        const ids = Array.from(this.selectedIds);
        if (ids.length === 0) return;
        new ConfirmModal(
            this.app,
            "删除收藏",
            `将删除选中的 ${ids.length} 条收藏记录（只取消收藏，笔记原文不受影响；必要时可重新收藏）。`,
            `删除 ${ids.length} 条`,
            true,
            () => {
                const removed = this.store.removeMany(ids);
                this.selectedIds.clear();
                this.selectMode = false;
                new Notice(`已删除 ${removed} 条收藏`);
                this.render();
            }
        ).open();
    }

    /** 批量移动：分组选择用缩进表达层级，与单条「移动到…」一致 */
    private openBatchMoveMenu(anchor: HTMLElement): void {
        const ids = Array.from(this.selectedIds);
        if (ids.length === 0) return;
        const root = this.store.getRoot();
        const menu = new Menu();

        menu.addItem((i) =>
            i.setTitle("（顶层）").setIcon("arrow-up-to-line").onClick(() => {
                this.afterBatchMove(this.store.moveMany(ids, null), "顶层");
            })
        );

        let hasGroup = false;
        const addGroups = (g: BookmarkGroup, depth: number): void => {
            for (const c of g.children) {
                if (!isGroup(c)) continue;
                hasGroup = true;
                menu.addItem((i) =>
                    i.setTitle(`${"　".repeat(depth)}${c.title}`).onClick(() => {
                        this.afterBatchMove(this.store.moveMany(ids, c.id), c.title);
                    })
                );
                addGroups(c, depth + 1);
            }
        };
        addGroups(root, 0);
        if (!hasGroup) {
            menu.addSeparator();
            menu.addItem((i) => i.setTitle("还没有文件夹，先用「新建文件夹」建一个").setDisabled(true));
        }

        const r = anchor.getBoundingClientRect();
        menu.showAtPosition({ x: r.left, y: r.bottom });
    }

    private afterBatchMove(moved: number, target: string): void {
        new Notice(moved > 0 ? `已移动 ${moved} 条到「${target}」` : "这些条目本来就在该分组里");
        this.selectedIds.clear();
        this.selectMode = false;
        this.render();
    }

    private buildBookmarkMenu(menu: Menu, bm: HeadingBookmark): void {
        menu.addItem((i) => i.setTitle("打开并跳转").setIcon("arrow-right").onClick(() => { void this.openBookmark(bm); }));
        menu.addItem((i) =>
            i.setTitle(bm.displayName ? "编辑显示名" : "设置显示名（简称）").setIcon("pencil").onClick(() => {
                void this.promptSetDisplayName(bm);
            })
        );
        // 半自动：索引里桥接的别名短称，点一下即采用，零手打
        const aliasSugs = this.getIndexAliasSuggestions(bm);
        if (aliasSugs.length > 0) {
            menu.addItem((i) => {
                i.setTitle("一键采用索引别名").setIcon("tag");
                const sub = (i as any).setSubmenu ? (i as any).setSubmenu() : null;
                if (!sub) {
                    i.onClick(() => { this.store.setDisplayName(bm.id, aliasSugs[0]); this.render(); });
                    return;
                }
                for (const a of aliasSugs) {
                    sub.addItem((s: any) =>
                        s.setTitle(a).onClick(() => {
                            this.store.setDisplayName(bm.id, a);
                            this.render();
                        })
                    );
                }
            });
        }

        // 重命名大纲：在面板里直接改标题文字，并同步软锚点——
        // 比在文档里改更安全：书签不会进入「失效/歧义」待处理，插件也立刻知道这次改名。
        menu.addItem((i) =>
            i.setTitle("重命名大纲").setIcon("pencil-line").onClick(() => {
                void this.promptRenameBookmark(bm);
            })
        );

        menu.addItem((i) =>
            i.setTitle("编辑备注").setIcon("message-square").onClick(() => {
                this.editingNoteId = bm.id;
                this.expandedNotes.add(bm.id);
                this.render();
            })
        );
        // 半自动：从正文首段生成备注，零手打
        menu.addItem((i) =>
            i.setTitle("用正文摘要作备注").setIcon("sparkles").onClick(() => {
                void this.setNoteFromSummary(bm);
            })
        );
        // 阅读状态（v2.0.61）：与"重锚定状态"是两回事，这里管的是"读到哪了"
        menu.addItem((i) => {
            i.setTitle("阅读状态").setIcon("book-open-check");
            const sub = (i as any).setSubmenu ? (i as any).setSubmenu() : null;
            if (!sub) {
                // 老版本没有子菜单能力 → 退化为"点一下切到下一档"
                i.onClick(() => {
                    this.store.setReadState(bm.id, nextReadState(normalizeReadState(bm.readState)));
                    this.render();
                });
                return;
            }
            // 2026-11-15 OD-08：把当前状态打勾 —— 用户问「阅读状态是什么」，
            // 打开菜单看到「未读 / 在读 / 已读」三选一 + 当前项有勾，比任何文案都直接。
            const cur = normalizeReadState(bm.readState);
            for (const s of READ_STATES) {
                sub.addItem((x: any) =>
                    x.setTitle(READ_STATE_LABEL[s])
                        .setChecked(cur === s)
                        .onClick(() => {
                            this.store.setReadState(bm.id, s as ReadState);
                            this.render();
                        })
                );
            }
            sub.addSeparator();
            sub.addItem((x: any) =>
                x.setTitle("设置进度…").onClick(() => { void this.promptSetProgress(bm); })
            );
        });
        menu.addSeparator();

        const root = this.store.getRoot();
        if (root.children.length > 0) {
            menu.addItem((i) => {
                i.setTitle("移动到…").setIcon("folder-input");
                const sub = (i as any).setSubmenu ? (i as any).setSubmenu() : null;
                if (!sub) return;
                sub.addItem((s: any) =>
                    s.setTitle("（顶层）").onClick(() => {
                        this.store.moveNode(bm.id, null, root.children.length);
                    })
                );
                this.addFolderOptions(sub, root, bm.id);
                sub.addSeparator();
                sub.addItem((s: any) =>
                    s.setTitle("（新建文件夹）").onClick(() => {
                        void this.promptCreateAndMoveTo(bm);
                    })
                );
            });
        }

        menu.addSeparator();
        menu.addItem((i) =>
            i.setTitle("复制 Obsidian 链接").setIcon("link").onClick(() => {
                const file = bm.filePath.replace(/\.md$/, "");
                void navigator.clipboard?.writeText(`[[${file}#${escapeHeadingAnchorForWikilink(bm.title)}]]`);
                new Notice("已复制链接");
            })
        );
        menu.addItem((i) =>
            i.setTitle("取消收藏").setIcon("bookmark-x").onClick(() => {
                this.store.removeNode(bm.id);
                new Notice(`已取消收藏：${bm.displayName || bm.title}`);
            })
        );
    }

    /** 递归把所有文件夹填进"移动到…"子菜单 */
    private addFolderOptions(menu: any, group: BookmarkGroup, movingId: string): void {
        for (const child of group.children) {
            if (!isGroup(child)) continue;
            if (child.id === movingId) continue;
            menu.addItem((s: any) =>
                s.setTitle(child.title).onClick(() => {
                    this.store.moveNode(movingId, child.id, child.children.length);
                })
            );
            this.addFolderOptions(menu, child, movingId);
        }
    }

    /**
     * 设置阅读进度（0~100）。留空 = 清除进度。
     * 非法输入直接提示，不写入 —— 宁可什么都不改，也不要存一个 300% 进去。
     */
    private async promptSetProgress(bm: HeadingBookmark): Promise<void> {
        const cur = normalizeProgress(bm.progress);
        const raw = await promptText(
            this.app,
            "阅读进度",
            "0~100 的整数（留空清除进度）",
            cur === undefined ? "" : String(cur)
        );
        if (raw === null) return; // 取消
        const t = raw.trim();
        if (!t) {
            this.store.setProgress(bm.id, undefined);
            this.render();
            return;
        }
        const p = normalizeProgress(t);
        if (p === undefined) {
            new Notice("请输入 0~100 的数字。");
            return;
        }
        this.store.setProgress(bm.id, p);
        this.render();
    }

    private async promptCreateFolder(parentId: string | null): Promise<void> {
        const name = await promptText(this.app, "新建文件夹", "文件夹名称", "");
        if (!name) return;
        const g = this.store.createGroup(name, parentId ?? undefined);
        if (g) new Notice(`已创建文件夹：${name}`);
        this.render();
    }

    private async promptRenameGroup(group: BookmarkGroup): Promise<void> {
        const name = await promptText(this.app, "重命名文件夹", "文件夹名称", group.title);
        if (!name) return;
        this.store.renameGroup(group.id, name);
        this.render();
    }

    /** 递归展开/折叠整个子树（含自身），setCollapsed 仅改字段并防抖保存，最后统一刷新 */
    private toggleCollapseRecursive(group: BookmarkGroup, collapsed: boolean): void {
        this.store.setCollapsed(group.id, collapsed);
        for (const c of group.children) {
            if (isGroup(c)) this.toggleCollapseRecursive(c, collapsed);
        }
    }

    /** 新建一个顶层文件夹，并立即把该书签移入其中 */
    private async promptCreateAndMoveTo(bm: HeadingBookmark): Promise<void> {
        const name = await promptText(this.app, "新建文件夹", "文件夹名称", "");
        if (!name) return;
        const g = this.store.createGroup(name, undefined);
        if (!g) return;
        this.store.moveNode(bm.id, g.id, g.children.length);
        this.render();
    }

    private async promptSetDisplayName(bm: HeadingBookmark): Promise<void> {
        const suggestions = this.buildAliasSuggestions(bm);
        const name = await promptText(
            this.app,
            "显示名（简称）",
            "只影响显示与搜索，不会改变收藏指向的位置；留空则恢复原标题",
            bm.displayName ?? bm.title,
            suggestions
        );
        if (name === null) return;
        this.store.setDisplayName(bm.id, name);
        this.render();
    }

    /**
     * 在面板里直接重命名大纲标题：改写文档里的标题行（保留层级 / 缩进 / 闭合 #），
     * 并把书签的软锚点（title / coreTitle）同步到新标题。
     *
     * 价值：① 书签立刻跟随新标题，不会掉进「失效 / 歧义」等人工处理；
     * ② 插件明确知道这次改名，免去后续重新锚定的猜测窗口——比在文档里随手改更稳。
     *
     * 注意：仅改标题文字与书签，不自动改写指向旧标题的 [[笔记#旧标题]] 链接
     * （那种散落他处的链接可用「标题链接健康度 / 标题规范化」统一修复）。
     */
    private async promptRenameBookmark(bm: HeadingBookmark): Promise<void> {
        const current = bm.title;
        const newTitle = await promptText(
            this.app,
            "重命名大纲",
            "输入新的标题文字（保留软锚点，收藏不会丢失）",
            current
        );
        if (newTitle === null) return;
        const title = newTitle.trim();
        if (!title) {
            new Notice("标题不能为空");
            return;
        }
        if (title === current) return;

        // 解析出书签当前指向的标题行（改名后软锚点已漂，按原始位置找当前标题行）
        const outcome = await this.plugin?.bookmarkResolver?.resolveOne?.(bm);
        const targetLine = outcome?.target ? outcome.target.position.startLine : bm.line;

        const file = this.app.vault.getAbstractFileByPath(bm.filePath);
        if (!(file instanceof TFile)) {
            new Notice(`文件已不存在：${bm.filePath}`);
            return;
        }

        let content: string;
        try {
            content = await this.app.vault.cachedRead(file);
        } catch {
            new Notice("读取文件失败，重命名未完成");
            return;
        }

        const lines = content.split("\n");
        const oldLine = lines[targetLine] ?? "";
        const newLine = replaceHeadingTextInLine(oldLine, title);
        if (!newLine) {
            new Notice("在记录的位置找不到可重命名的标题，请先「重新链接」再试");
            return;
        }
        lines[targetLine] = newLine;
        await this.app.vault.modify(file, lines.join("\n"));

        // 同步书签：标题原样更新为新的标题文字，状态归位 ok（软锚点不依赖原文）
        bm.title = title;
        bm.coreTitle = this.plugin?.headingIndex?.computeCoreTitle?.(title) ?? title;
        bm.line = targetLine;
        bm.status = "ok";
        bm.updatedAt = Date.now();
        bm.lastResolvedAt = Date.now();
        this.store.notifyChange();

        new Notice(
            `已重命名为「${title}」，收藏已同步。指向旧标题的 [[链接]] 可在「标题链接健康度」中修复`
        );
        this.render();
    }

    /** 半自动收集"显示名"候选：索引别名短称 + 父标题 + 文件名，免去手打 */
    private buildAliasSuggestions(bm: HeadingBookmark): string[] {
        const out: string[] = [];
        // 1) 索引里桥接的别名短称（如 "人民网评：xxx" → "xxx"）
        try {
            const aliases = this.plugin?.headingIndex?.getAliasCandidates(bm.coreTitle) ?? [];
            for (const a of aliases) out.push(a);
        } catch (e) {
          /* 索引不可用时不阻塞 */
          swallow('bookmark-view:silent', e)
        }
        // 2) 父标题链的最后一级（更短且语义明确）
        if (bm.ancestorTitles && bm.ancestorTitles.length > 0) {
            out.push(bm.ancestorTitles[bm.ancestorTitles.length - 1]);
        }
        // 3) 文件名（不含扩展名）
        const base = bm.filePath.split("/").pop() ?? "";
        const noExt = base.replace(/\.md$/i, "");
        if (noExt) out.push(noExt);
        return out;
    }

    /** 仅取"索引别名短称"候选（供右键"一键采用索引别名"使用） */
    private getIndexAliasSuggestions(bm: HeadingBookmark): string[] {
        try {
            return this.plugin?.headingIndex?.getAliasCandidates(bm.coreTitle) ?? [];
        } catch {
            return [];
        }
    }

    /** 半自动：从正文首段提取摘要写入备注（零手打）。现有备注会整体替换。 */
    private async setNoteFromSummary(bm: HeadingBookmark): Promise<void> {
        const summary = await this.extractBodySummary(bm);
        if (summary === null) {
            new Notice("该大纲下没有可摘要的正文");
            return;
        }
        this.store.setNote(bm.id, summary);
        this.expandedNotes.add(bm.id);
        this.render();
        new Notice("已用正文摘要生成备注");
    }

    /** 半自动：在行内编辑框追加正文摘要（已有内容则换行追加） */
    private async appendNoteSummary(bm: HeadingBookmark, ta: HTMLTextAreaElement): Promise<void> {
        const summary = await this.extractBodySummary(bm);
        if (summary === null) {
            new Notice("该大纲下没有可摘要的正文");
            return;
        }
        ta.value = ta.value.trim() ? `${ta.value.trim()}\n${summary}` : summary;
        ta.focus();
    }

    /** 读取文件正文，取该书签标题下的第一个非空段落（≤80 字）作为摘要 */
    private async extractBodySummary(bm: HeadingBookmark): Promise<string | null> {
        try {
            const file = this.app.vault.getAbstractFileByPath(bm.filePath);
            if (!(file instanceof TFile)) return null;
            const content = await this.app.vault.cachedRead(file);
            const lines = content.split("\n");
            const para: string[] = [];
            for (let i = bm.line + 1; i < lines.length; i++) {
                const ln = lines[i];
                if (/^#{1,6}\s/.test(ln)) break; // 遇到下一个标题就停
                if (ln.trim() === "") {
                    if (para.length > 0) break; // 第一个段落结束
                    continue;
                }
                para.push(ln.trim());
            }
            let summary = para.join(" ").replace(/\s+/g, " ").trim();
            if (!summary) return null;
            if (summary.length > 80) summary = summary.slice(0, 80) + "…";
            return summary;
        } catch {
            return null;
        }
    }

    // ============================================================
    // 拖放
    // ============================================================

    private bindDrag(el: HTMLElement, id: string): void {
        el.addEventListener("dragstart", (e) => {
            this.dragId = id;
            el.addClass("is-dragging");
            if (e.dataTransfer) {
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", id);
            }
        });
        el.addEventListener("dragend", () => {
            this.dragId = null;
            el.removeClass("is-dragging");
            this.removeDropIndicator();
            this.clearDropStyles();
        });
        el.addEventListener("dragover", (e) => {
            if (!this.dragId || this.dragId === id) return;
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
            const target = this.computeDropTarget(el, e);
            this.clearDropStyles();
            if (!target) return;
            el.addClass(target.inside ? "drop-inside" : "drop-before");
            this.showDropIndicator(el, target.inside ? "inside" : "before");
        });
        el.addEventListener("drop", (e) => {
            if (!this.dragId) return;
            e.preventDefault();
            e.stopPropagation();
            const target = this.computeDropTarget(el, e);
            this.removeDropIndicator();
            this.clearDropStyles();
            if (!target) return;
            const ok = this.store.moveNode(this.dragId, target.parentId, target.index);
            if (!ok) new Notice("不能把文件夹移动到它自己里面");
            this.dragId = null;
            this.render();
        });
    }

    /**
     * 按指针在节点内的纵向位置三分判定：
     * 上 1/3 → 插到该节点之前；下 1/3 → 插到该节点之后（同为兄弟）；
     * 中间 1/3 → 若是文件夹则放进其内部，否则按"之前"处理。
     */
    private computeDropTarget(el: HTMLElement, e: DragEvent): (DropTarget & { inside: boolean }) | null {
        const id = el.dataset.id;
        if (!id) return null;
        const rect = el.getBoundingClientRect();
        const ratio = (e.clientY - rect.top) / Math.max(1, rect.height);
        const found = this.store.findNode(id);
        if (!found) return null;

        const node = found.node;
        if (ratio < 1 / 3) {
            return { parentId: found.parent.id === "root" ? null : found.parent.id, index: found.index, inside: false };
        }
        if (ratio > 2 / 3) {
            // 之后：若下一个是展开的文件夹则落到它之前即可，统一用 index+1
            return { parentId: found.parent.id === "root" ? null : found.parent.id, index: found.index + 1, inside: false };
        }
        if (isGroup(node)) {
            return { parentId: node.id, index: node.children.length, inside: true };
        }
        return { parentId: found.parent.id === "root" ? null : found.parent.id, index: found.index, inside: false };
    }

    private showDropIndicator(el: HTMLElement, mode: "inside" | "before"): void {
        this.removeDropIndicator();
        const ind = el.createDiv({ cls: `hdbm-drop-indicator ${mode}` });
        this.dropIndicator = ind;
    }

    private removeDropIndicator(): void {
        this.dropIndicator?.remove();
        this.dropIndicator = null;
    }

    private clearDropStyles(): void {
        const container = this.contentEl;
        container.querySelectorAll(".drop-inside").forEach((n) => n.classList.remove("drop-inside"));
        container.querySelectorAll(".drop-before").forEach((n) => n.classList.remove("drop-before"));
    }
}

// ============================================================
// 工具
// ============================================================

/**
 * 按"用户在列表里看到的顺序"把节点展平成书签数组。
 * 文件夹在前、其子在后的顺序与 sortNodes 一致；折叠的文件夹内容不展开——
 * 用户看不见的条目不该被"回车打开第一条"选中。
 */
function flattenBookmarks(nodes: BookmarkNode[]): HeadingBookmark[] {
    const out: HeadingBookmark[] = [];
    for (const n of nodes) {
        if (isGroup(n)) {
            if (!n.collapsed) out.push(...flattenBookmarks(n.children));
        } else {
            out.push(n);
        }
    }
    return out;
}

function formatRelative(ts: number): string {
    const diff = Date.now() - ts;
    const min = 60 * 1000;
    const hour = 60 * min;
    const day = 24 * hour;
    if (diff < min) return "刚刚";
    if (diff < hour) return `${Math.floor(diff / min)} 分钟前`;
    if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
    if (diff < 30 * day) return `${Math.floor(diff / day)} 天前`;
    return new Date(ts).toLocaleDateString("zh-CN");
}

/**
 * 极简文本输入弹窗。
 * 只需要一个输入框 + 确定/取消，手写 DOM 比 Modal+Setting 更轻，且能以 Promise 形式取回结果。
 * @returns 输入的文本；用户取消或留空时返回 null
 */
export class TextPromptModal extends Modal {
    private resolveFn: (v: string | null) => void;
    private title: string;
    private placeholder: string;
    private initial: string;
    /** 候选建议（半自动）：点选即填入输入框，减少手打 */
    private suggestions: string[];
    /** 用户已做出选择（点按钮/回车/Esc），避免 onClose 重复 resolve */
    private settled = false;

    constructor(
        app: App,
        title: string,
        placeholder: string,
        initial: string,
        resolveFn: (v: string | null) => void,
        suggestions: string[] = []
    ) {
        super(app);
        this.title = title;
        this.placeholder = placeholder;
        this.initial = initial;
        this.resolveFn = resolveFn;
        this.suggestions = suggestions;
    }

    onOpen(): void {
        applyModalLanguage(this, { size: "sm" });
        const { contentEl, titleEl } = this;
        this.modalEl.addClass("hd-modal-root");
        titleEl.setText(this.title);

        // 候选建议：可点选的短语，点击即填入，免去手打
        const cleanSugs = Array.from(new Set(this.suggestions.map((s) => s.trim()).filter(Boolean)));
        if (cleanSugs.length > 0) {
            const chipWrap = contentEl.createDiv({ cls: "hdbm-chips" });
            chipWrap.createEl("span", { cls: "hdbm-chips-label", text: "建议（点选）" });
            for (const s of cleanSugs) {
                const chip = chipWrap.createEl("button", { cls: "hdbm-chip", text: s });
                chip.addEventListener("click", () => {
                    input.value = s;
                    input.focus();
                    input.select();
                });
            }
        }

        const input = contentEl.createEl("input", {
            type: "text",
            cls: "hdbm-prompt-input",
        }) as HTMLInputElement;
        input.placeholder = this.placeholder;
        input.value = this.initial;
        input.style.width = "100%";
        setTimeout(() => { input.focus(); input.select(); }, 0);
        input.addEventListener("keydown", (e: KeyboardEvent) => {
            e.stopPropagation();
            if (e.isComposing || e.keyCode === 229) return;
            if (e.key === "Enter") {
                e.preventDefault();
                this.settle(input.value.trim() || null);
            } else if (e.key === "Escape") {
                e.preventDefault();
                this.settle(null);
            }
        });

        const btnRow = contentEl.createDiv({ cls: "hdbm-prompt-row" });
        const ok = btnRow.createEl("button", { text: "确定", cls: "mod-cta" });
        ok.addEventListener("click", () => this.settle(input.value.trim() || null));
        const cancel = btnRow.createEl("button", { text: "取消" });
        cancel.addEventListener("click", () => this.settle(null));
    }

    private settle(v: string | null): void {
        if (this.settled) return;
        this.settled = true;
        this.close();
        this.resolveFn(v);
    }

    onClose(): void {
        this.contentEl.empty();
        if (!this.settled) {
            this.settled = true;
            this.resolveFn(null);
        }
    }
}

export function promptText(
    app: App,
    title: string,
    placeholder: string,
    initial: string,
    suggestions: string[] = []
): Promise<string | null> {
    return new Promise<string | null>((resolve) => {
        new TextPromptModal(app, title, placeholder, initial, resolve, suggestions).open();
    });
}
