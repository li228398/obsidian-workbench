import { fmtWordCount } from '../../../../core/util/word-count'
/**
 * 作者汇总（右侧栏视图）。
 *
 * 作用域 = 全库（vault-wide），与「大纲字数」视图的「当前文档」定位不同，故单独成视图。
 * 数据来自标题索引 getAllHeadings()，只收录含「作者 | 标题」格式的标题（天然满足
 * "只展示有作者信息的"）。按作者分组，多作者作品每位作者各自列、并打「合著」标。
 *
 * 所有文本用 createEl({text}) 写入，不用 innerHTML。
 */
import { applyModalLanguage } from "../../../../core/ui/modal-language.ts";
import { ItemView, WorkspaceLeaf, TFile, Modal, setIcon } from "obsidian";
import type { App } from "obsidian";
import { groupByDomain } from "./domain-heading";
import { badge } from "./design/kit";
import { mountShell } from "./design/shell";
import { loadDomainRegistry, domainNameOf, type RegistryMap } from "./domain-registry";
import { AUTHOR_VIEW_TYPE, parseAuthorHeading } from "./author-utils";
import {
    buildHeaderCard,
    isHeadCollapsed,
    setHeadCollapsed,
    type HeaderCardHandle,
    type HeaderMenuItem,
} from "./header-card";
import { expandCollapseButtons } from "./expand-collapse";
import { modeSwitch } from "./design/kit";
export { AUTHOR_VIEW_TYPE } from "./author-utils";
import {
    makeKeyboardActivatable,
    enableListArrowNav,
    formatWordCount,
    stripFrontmatter,
    countChineseChars,
    countEnglishWords,
} from "./utils";
import { computeSectionCounts } from "./heading-count";
import type { CountMode } from "./heading-count";
import type { HeadingInfo } from "./types";

interface AuthorWork {
    title: string;
    filePath: string;
    line: number;
    level: number;
    isMulti: boolean;
    /** S5：切到领域 / 日期分组时仍保留作者名，切回作者模式直接复用 */
    authors: string[];
    /** 该文章的整节字数（含子章节）；undefined = 还没统计出来（视图显示 …） */
    count?: number;
}

interface AuthorGroup {
    author: string;
    works: AuthorWork[];
}

type SortKey = "count" | "name";

/** 头部卡收起态的落盘键（走 head-card 的 headCollapsed 一张表）。 */
const AUTHOR_HEAD_KEY = "author-summary";

/**
 * 自动刷新防抖：索引在文件变更后延迟 300ms 才 flush（DIRTY_QUEUE_DELAY_MS），
 * 这里取 800ms 覆盖索引落盘 + 元数据解析，保证手动改标题后视图能拿到新数据。
 */
const AUTHOR_REFRESH_DEBOUNCE_MS = 800;

export class AuthorSummaryView extends ItemView {
    private plugin: any;
    private searchQuery = "";
    private onlyCoAuthored = false;
    /** 只看已收藏的作者 */
    private onlyFavorites = false;
    private sortBy: SortKey = "count";
    /** S5：分组维度 = 作者 / 领域 / 日期；会话内记忆，不落盘 */
    private groupMode: "author" | "domain" | "date" = "author";
    /** S5：只读词表；读不到就空 Map（按领域分组降级显示 id） */
    private domainRegistry: RegistryMap = new Map();
    private registryTried = false;
    private listEl: HTMLElement | null = null;
    /** 头部卡句柄：列表算完作者/篇数后回填概要。 */
    private headCard: HeaderCardHandle | null = null;
    /** 视图模式：author=按作者（原有）；book=按 frontmatter 属性分组（书籍分类） */
    /**
     * 已折叠的分组（键：作者模式下是作者名，书籍模式下是分类键）；会话内记忆，不落盘。
     * 两种模式的键不会互相干扰（切模式时整表重建，折叠态各自独立更直观），
     * 故这里共用一个集合，由 renderList 按当前模式取用。
     */
    private collapsedAuthors: Set<string> = new Set();
    /** 作者 → 分组卡片元素（渲染期填充）：用于折叠后把该组拉回原视口位置，防跳动 */
    private cardEls: Map<string, HTMLElement> = new Map();
    /** 自动刷新防抖定时器 */
    private refreshTimer: ReturnType<typeof setTimeout> | null = null;
    /**
     * 文章字数缓存：filePath → { mtime, mode, byLine }。
     * 数量级（全库 200+ 篇）决定字数必须读正文才拿得到，逐文件缓存 + mtime 失效，
     * 否则每次重渲染（搜索/折叠/自动刷新）都要把全库正文再读一遍。
     */
    private countCache: Map<
        string,
        { mtime: number; mode: CountMode; byLine: Map<number, number> }
    > = new Map();
    /** 正在异步读取的文件（防止同一文件并发重复读） */
    private readingFiles: Set<string> = new Set();
    /**
     * 书籍模式：整篇字数缓存 filePath → { mtime, mode, words }。
     * 与作者模式的 byLine 缓存分开——作者模式要的是「某标题整节字数」，
     * 书籍模式要的是「整篇字数」，口径不同，混用会算错。
     */
    private bookWordCache: Map<
        string,
        { mtime: number; mode: CountMode; words: number; preview: string }
    > = new Map();

    constructor(leaf: WorkspaceLeaf, plugin: any) {
        super(leaf);
        this.plugin = plugin;
    }

    getViewType(): string {
        return AUTHOR_VIEW_TYPE;
    }

    getDisplayText(): string {
        return "作者汇总";
    }

    getIcon(): string {
        return "users";
    }

    async onOpen(): Promise<void> {
        enableListArrowNav(this.contentEl);
        // 头部卡不在这里建：render() 开头会 empty() 整个 contentEl，早先那张「最小头卡」
        // 因此在每次重绘时被抹掉（视图重开就再也看不到标题）。统一由 render() 重建。
        this.syncFromSettings(); // 先恢复上次的排序/筛选，再渲染
        this.render();

        // 自动刷新：过去本视图没有任何事件监听，手动改标题后必须重新执行
        // 「打开作者汇总」命令才会更新。这里订阅 vault / 元数据变更，防抖后重聚合。
        const scheduleRefresh = (): void => {
            if (this.refreshTimer) clearTimeout(this.refreshTimer);
            this.refreshTimer = setTimeout(() => {
                this.refreshTimer = null;
                this.render();
            }, AUTHOR_REFRESH_DEBOUNCE_MS);
        };
        // 文件变更时连字数缓存一并作废：mtime 变了，缓存里那份字数就不能再用
        const invalidateAndRefresh = (path: string): void => {
            this.countCache.delete(path);
            this.bookWordCache.delete(path);
            scheduleRefresh();
        };
        this.registerEvent(this.app.vault.on("modify", (f) => invalidateAndRefresh(f.path)));
        this.registerEvent(this.app.vault.on("create", (f) => invalidateAndRefresh(f.path)));
        this.registerEvent(this.app.vault.on("delete", (f) => invalidateAndRefresh(f.path)));
        this.registerEvent(
            this.app.vault.on("rename", (f, oldPath) => {
                this.countCache.delete(oldPath);
                invalidateAndRefresh(f.path);
            })
        );
        this.registerEvent(this.app.metadataCache.on("changed", (f) => invalidateAndRefresh(f.path)));
    }

    async onClose(): Promise<void> {
        if (this.refreshTimer) {
            clearTimeout(this.refreshTimer);
            this.refreshTimer = null;
        }
        this.contentEl.empty();
    }

    /** 命令/导航入口在索引更新后调用，重新聚合并保留工具栏状态 */
    refresh(): void {
        this.render();
    }

    /** 字数口径：跟随设置，与「大纲字数」视图同一套 */
    private currentMode(): CountMode {
        return this.plugin?.settings?.wordCountMode === "english" ? "english" : "chinese";
    }

    /** 设置里切换了「字数口径」后由 main 调用：缓存按口径区分，作废后重绘 */
    updateMode(): void {
        this.countCache.clear();
        this.bookWordCache.clear();
        this.render();
    }

    /** 书籍预览行数（设置 2–5，默认 2，越界回退 2）。 */
    private previewLines(): number {
        const n = this.plugin?.settings?.bookPreviewLines;
        return n === 2 || n === 3 || n === 4 || n === 5 ? n : 2;
    }

    private basename(p: string): string {
        const name = p.split("/").pop() ?? p;
        return name.replace(/\.md$/i, "");
    }

    /** S5：词表只读一次；读不到就空 Map，按领域分组降级显示 id，其余功能不受影响。 */
    private ensureRegistry(): void {
        if (this.registryTried) return;
        this.registryTried = true;
        const adapter = this.plugin?.app?.vault?.adapter;
        if (!adapter) return;
        void loadDomainRegistry(adapter).then((reg) => {
            this.domainRegistry = reg;
            if (this.groupMode === "domain") this.renderList();
        });
    }

    /** S5：按日期分组用文件修改日（本插件同步可得，无需跨插件读 events.json）。 */
    private fileDateKey(path: string): string {
        const f = this.plugin?.app?.vault?.getAbstractFileByPath?.(path) as { stat?: { mtime?: number } } | null;
        const ms = f?.stat?.mtime;
        if (!ms) return "无日期";
        const d = new Date(ms);
        const p = (v: number): string => String(v).padStart(2, "0");
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }

    private buildGroups(): AuthorGroup[] {
        const map = new Map<string, AuthorWork[]>();
        const headings: HeadingInfo[] = this.plugin?.headingIndex?.getAllHeadings?.() ?? [];
        const mode = this.currentMode();
        const works: AuthorWork[] = [];
        for (const h of headings) {
            const parsed = parseAuthorHeading(h.original);
            if (!parsed) continue;
            const title = parsed.title || h.original;
            // 缓存里有该文件（且口径一致）才算「已统计」；否则视为待统计（视图显示 …）
            const entry = this.countCache.get(h.filePath);
            const computed = !!entry && entry.mode === mode;
            works.push({
                title,
                filePath: h.filePath,
                line: h.position.startLine,
                level: h.level,
                isMulti: parsed.authors.length > 1,
                authors: parsed.authors,
                count: computed ? (entry!.byLine.get(h.position.startLine) ?? 0) : undefined,
            });
        }

        this.ensureRegistry();
        if (this.groupMode === "author") {
            for (const w of works) {
                for (const a of w.authors) {
                    const arr = map.get(a) ?? [];
                    arr.push(w);
                    map.set(a, arr);
                }
            }
        } else if (this.groupMode === "domain") {
            const ds = this.plugin?.headingIndex?.getAllDomainH1s?.() ?? [];
            for (const [key, ws] of groupByDomain(works, ds,
                (id) => domainNameOf(id, this.domainRegistry))) map.set(key, ws);
        } else {
            for (const w of works) {
                const key = this.fileDateKey(w.filePath);
                const arr = map.get(key) ?? [];
                arr.push(w);
                map.set(key, arr);
            }
        }

        let groups: AuthorGroup[] = [...map.entries()].map(([author, ws]) => ({
            author,
            works: ws,
        }));

        const q = this.searchQuery.trim().toLowerCase();
        if (q) {
            groups = groups.filter(
                (g) =>
                    g.author.toLowerCase().includes(q) ||
                    g.works.some((w) => w.title.toLowerCase().includes(q))
            );
        }
        const favs = this.groupMode === "author" ? this.favorites() : null;
        if (this.groupMode === "author") {
            if (this.onlyCoAuthored) groups = groups.filter((g) => g.works.some((w) => w.isMulti));
            if (this.onlyFavorites) groups = groups.filter((g) => favs?.has(g.author));
        }

        groups.sort((a, b) => {
            // 收藏置顶：任何排序方式下收藏的作者都排在最前，便于快速回到常读作者
            const fa = favs?.has(a.author) ? 1 : 0;
            const fb = favs?.has(b.author) ? 1 : 0;
            if (fa !== fb) return fb - fa;
            if (this.sortBy === "name") return a.author.localeCompare(b.author, "zh");
            if (this.groupMode === "date") return b.author.localeCompare(a.author);
            return b.works.length - a.works.length;
        });
        return groups;

    }

    /** 作者收藏 store（插件未加载时返回 null，视图降级为不可收藏） */
    private favorites(): { has(name: string): boolean; toggle(name: string): boolean } | null {
        return this.plugin?.authorFavorites ?? null;
    }

    /** 该文件的字数缓存是否仍然可用（口径一致 + mtime 未变） */
    private countReady(filePath: string, mode: CountMode): boolean {
        const entry = this.countCache.get(filePath);
        if (!entry || entry.mode !== mode) return false;
        const file = this.app.vault.getAbstractFileByPath(filePath);
        // mtime === 0 是「文件不存在 / 读失败」的标记：已尝试过就不必反复重试
        if (!(file instanceof TFile)) return entry.mtime === 0;
        return entry.mtime === file.stat.mtime;
    }

    /**
     * 为当前可见的文章异步补齐字数。
     *
     * 为什么要异步：字数必须读正文，全库同步读会把主线程卡住。
     * 流程＝先渲染（字数位置显示 …）→ 读完缺的文件 → 重绘一次；
     * 已缓存且未变动的文件直接跳过，所以日常只在「打开视图」和「改动过的文件」上花代价。
     */
    private async ensureCounts(groups: AuthorGroup[]): Promise<void> {
        const mode = this.currentMode();
        const needed = new Map<string, Set<number>>();
        for (const g of groups) {
            for (const w of g.works) {
                if (this.countReady(w.filePath, mode)) continue;
                let lines = needed.get(w.filePath);
                if (!lines) {
                    lines = new Set<number>();
                    needed.set(w.filePath, lines);
                }
                lines.add(w.line);
            }
        }
        if (needed.size === 0) return;

        let added = 0;
        for (const [filePath, lines] of needed) {
            if (this.readingFiles.has(filePath)) continue; // 已在读，等它自己完成
            this.readingFiles.add(filePath);
            await this.computeFileCounts(filePath, mode, lines);
            this.readingFiles.delete(filePath);
            added++;
        }
        if (added === 0) return;

        // 读完重绘一次：保留滚动位置，避免补字数时列表"跳回去"
        const top = this.listEl ? this.listEl.scrollTop : 0;
        this.renderList();
        if (this.listEl) this.listEl.scrollTop = top;
    }

    /**
     * 把一个文件的字数算出来存进缓存。
     * 口径与「大纲字数」视图一致：每个标题的字数 = 到「下一个同级或更高级标题」为止的整节（含子章节）。
     */
    private async computeFileCounts(
        filePath: string,
        mode: CountMode,
        lines: Set<number>
    ): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(filePath);
        const byLine = new Map<number, number>();
        if (!(file instanceof TFile)) {
            // 文件已不存在：记 mtime 0 表示「已处理」，避免每次重绘都白跑一遍
            this.countCache.set(filePath, { mtime: 0, mode, byLine });
            return;
        }
        const mtime = file.stat.mtime;
        try {
            const content = await this.app.vault.cachedRead(file);
            const rows = content.split("\n");
            const heads = (this.app.metadataCache.getFileCache(file)?.headings ?? []).map((h) => ({
                line: h.position.start.line,
                level: h.level,
            }));
            for (const c of computeSectionCounts(rows, heads, mode)) {
                byLine.set(c.line, c.totalCount);
            }
            // 兜底：没有对应正文标题行的「作品」（如 frontmatter title 形式的标题）按整篇算
            let body: string | null = null;
            for (const line of lines) {
                if (byLine.has(line)) continue;
                if (body === null) body = stripFrontmatter(content);
                byLine.set(line, mode === "english" ? countEnglishWords(body) : countChineseChars(body));
            }
        } catch (err) {
            console.warn("[author-summary] 读取字数失败：", filePath, err);
        }
        // ⚠️ 用读盘前的 mtime 落缓存：若读完前文件又被改动（mtime 已变），
        // 下一次 countReady 会判定失效并自动重算，不会把旧字数当成新字数。
        this.countCache.set(filePath, { mtime, mode, byLine });
    }

    private render(): void {
        // 通用骨架（design/shell.ts）：头卡固定不滚，列表进自己的滚动层
        this.contentEl.addClass("hd-author-view");
        const shell = mountShell(this.contentEl, { mode: "inner" });
        const root = shell.body;
        root.empty();
        shell.head.empty();

        const keys = this.visibleGroupKeys();

        // 批46 · 双生视图：一颗「按作者 ⌄」模式钮，挨着标题放（批44 的三段常显把标题挤成了「作」）。
        // 点开菜单选口径，当前项打勾；切完整体重渲染，钮上的文字才会跟着变。
        const modeEl = modeSwitch({
            ariaLabel: "分组口径",
            items: [
                { id: "author", label: "按作者" },
                { id: "domain", label: "按领域" },
                { id: "date", label: "按日期" },
            ],
            value: this.groupMode,
            onChange: (id) => {
                this.groupMode = id as "author" | "domain" | "date";
                this.persistFilters();
                this.render();
            },
        });

        // T3b（2026-12-06）：头部卡统一走 buildHeaderCard。
        // 原来 onOpen 里手搭的「最小头卡」会被本方法开头的 empty() 抹掉（重开视图就没了标题），
        // 这里每次渲染重建：概要回填「N 位作者 · M 篇」，搜索行放进可收起的卡片体，
        // 「全部折叠 / 识别口径」提到卡头明面，筛选与排序收进「⋯」。
        this.headCard = buildHeaderCard(shell.head, {
            title: "作者汇总",
            icon: "users",
            summary: { text: "…", title: "作者数 · 作品数（合著只计一次）" },
            cls: "as-headcard",
            titleExtra: modeEl,
            collapsed: isHeadCollapsed(this.plugin, AUTHOR_HEAD_KEY),
            onToggleCollapsed: (c) => setHeadCollapsed(this.plugin, AUTHOR_HEAD_KEY, c),
            // 卡头只留两颗：折叠全部（文字，不用「双箭头」——14px 下它会读成一个 ✕，
            // 且与右侧「收起」图标语义撞车）+「⋯」；识别口径是只读说明，放进 ⋯ 不占卡头。
            buttons: [
                // 两颗固定语义图标（向外=展开 / 向内=折叠），与短书籍、书籍大纲同一出口
                ...expandCollapseButtons({
                    canExpand: keys.length > 0 && this.collapsedAuthors.size >= keys.length,
                    canCollapse: keys.some((k) => !this.collapsedAuthors.has(k)),
                    onExpand: () => this.setAllCollapsed(false),
                    onCollapse: () => this.setAllCollapsed(true),
                    expandTitle: "展开全部作者分组",
                    collapseTitle: "折叠全部作者分组",
                }),
            ],
            more: this.headerMoreItems(),
            moreTitle: "更多：筛选 / 排序 / 分组维度",
            // 批38：搜索从「卡体里的工具行」提升为卡片的固定一行 —— 它随卡片一起收起，
            // 收起后整张卡只剩一行，作者标题全部让给列表。
            search: {
                placeholder: "搜索作者 / 标题",
                value: this.searchQuery,
                title: "搜索作者名或标题（Esc 清空）",
                onChange: (v) => {
                    this.searchQuery = v;
                    this.renderList();
                },
            },
        });

        this.listEl = root.createDiv({ cls: "hd-author-list" });
        this.renderList();
    }

    /** 「⋯」：两个筛选 + 两种排序 + 三种分组维度，全部带勾选态。 */
    private headerMoreItems(): HeaderMenuItem[] {
        const items: HeaderMenuItem[] = [
            {
                label: "只看合著",
                checked: this.onlyCoAuthored,
                group: "filter",
                onClick: () => {
                    this.onlyCoAuthored = !this.onlyCoAuthored;
                    this.persistFilters();
                    this.renderList();
                },
            },
            {
                label: "只看收藏",
                checked: this.onlyFavorites,
                group: "filter",
                onClick: () => {
                    this.onlyFavorites = !this.onlyFavorites;
                    this.persistFilters();
                    this.renderList();
                },
            },
        ];

        const sorts: Array<[SortKey, string]> = [
            ["count", "按作品数排序"],
            ["name", "按作者名排序"],
        ];
        for (const [key, label] of sorts) {
            items.push({
                label,
                checked: this.sortBy === key,
                group: "sort",
                onClick: () => {
                    this.sortBy = key;
                    this.persistFilters();
                    this.renderList();
                },
            });
        }

        // 批44：三种分组维度已从 ⋯ 提到卡头分段控件（.hd-seg），这里不再重复登记，
        // 否则同一语义两处入口——用户在菜单里点完，卡头上那颗不会跟着变。
        items.push({
            label: "作者识别口径…",
            group: "help",
            onClick: () => new AuthorRecognizeHelpModal(this.app).open(),
        });
        return items;
    }

    /**
     * 折叠/展开某个作者，并在重渲染后**把它拉回原来的视口位置**。
     *
     * 为什么必须这样：renderList 会整表重建 DOM，浏览器滚动位置是按 scrollTop 记的，
     * 上方分组一展开/收起，被点击的那组就会整体上下位移——点一下就"跳走"、
     * 用户不知道刚才看到哪了。这里记录点击前该卡片相对视口的偏移，渲染后按同一偏移还原。
     */
    private toggleGroup(key: string): void {
        const list = this.listEl;
        const before = this.cardEls.get(key);
        const offsetInView = list && before ? before.offsetTop - list.scrollTop : 0;
        if (this.collapsedAuthors.has(key)) this.collapsedAuthors.delete(key);
        else this.collapsedAuthors.add(key);
        this.renderList();
        const listAfter = this.listEl;
        const after = this.cardEls.get(key);
        if (listAfter && after) listAfter.scrollTop = after.offsetTop - offsetInView;
    }

    /** 所有分组的键（供「全部折叠/展开」判断全态）。 */
    private visibleGroupKeys(): string[] {
        return this.buildGroups().map((g) => g.author);
    }

    /** 全部折叠 / 全部展开（从「⋯」菜单触发） */
    /**
     * 全局折叠/展开（批42）：从「一颗随状态变脸的文字按钮」改成**两颗固定图标**
     * ——向外 `chevrons-up-down` 恒为展开、向内 `chevrons-down-up` 恒为折叠，
     * 与短书籍、书籍大纲共用 `expand-collapse.ts` 同一出口。
     * 原来用户看到的差异就是这里：这两个视图是图标，作者汇总是文字。
     */
    private setAllCollapsed(collapsed: boolean): void {
        const scrollBefore = this.listEl ? this.listEl.scrollTop : 0;
        const keys = this.visibleGroupKeys();
        if (collapsed) {
            for (const k of keys) this.collapsedAuthors.add(k);
        } else {
            this.collapsedAuthors.clear();
        }
        this.renderList();
        // 全折叠后内容变短，滚动位置要收敛到新的可滚动范围内，避免停在空白区
        const list = this.listEl;
        if (list) {
            list.scrollTop = Math.min(
                scrollBefore,
                Math.max(0, list.scrollHeight - list.clientHeight)
            );
        }
    }

    /** 排序/筛选写回 settings（搜索词与折叠态只记本次会话，故不落盘） */
    private persistFilters(): void {
        const s = this.plugin?.settings;
        if (!s) return;
        s.authorSummarySort = this.sortBy;
        s.authorSummaryOnlyCo = this.onlyCoAuthored;
        s.authorSummaryOnlyFav = this.onlyFavorites;
        s.authorSummaryGroup = this.groupMode; // OD-12：分组维度也落盘（原来重开就回到「按作者」）
        void this.plugin.saveSettings?.();
    }

    /** 打开视图时从 settings 恢复上次的排序与筛选 */
    private syncFromSettings(): void {
        const s = this.plugin?.settings;
        if (!s) return;
        if (s.authorSummarySort === "name" || s.authorSummarySort === "count") {
            this.sortBy = s.authorSummarySort;
        }
        this.onlyCoAuthored = s.authorSummaryOnlyCo === true;
        this.onlyFavorites = s.authorSummaryOnlyFav === true;
        // OD-12：恢复上次的分组维度（老数据里没有这个键 → 保持默认「按作者」）
        if (
            s.authorSummaryGroup === "author" ||
            s.authorSummaryGroup === "domain" ||
            s.authorSummaryGroup === "date"
        ) {
            this.groupMode = s.authorSummaryGroup;
        }
    }

    private renderList(): void {
        const list = this.listEl;
        if (!list) return;
        list.empty();
        this.cardEls.clear();

        const groups = this.buildGroups();

        // 顶部三张数据卡：作者数 / 文章数 / 总字数。
        // 「文章」按 文件+行号 去重——合著作品会同时挂在多位作者名下，逐作者累加会重复计数。
        const uniqueWorks = new Set<string>();
        let totalWords = 0;
        let wordsReady = true;
        for (const g of groups) {
            for (const w of g.works) {
                const key = `${w.filePath}::${w.line}`;
                if (uniqueWorks.has(key)) continue;
                uniqueWorks.add(key);
                if (w.count === undefined) wordsReady = false;
                else totalWords += w.count;
            }
        }
        // 一行细字，不再占三张卡：这三件事都是「打开就知道」的背景信息，
        // 三张 60px 高的卡把真正的作者列表往下压，侧栏尤其亏。
        const stats = list.createDiv({ cls: "hd-author-stats" });
        const sep = (): void => {
            stats.createSpan({ cls: "hd-author-stats-sep", text: "·" });
        };
        // 头部卡概要同步（列表每重绘一次就更新，与下面这行细字同口径）\n        this.headCard?.setSummary(`${groups.length} 作者 · ${uniqueWorks.size} 篇`);\n        stats.createSpan({ text: `${groups.length} 位作者` });
        sep();
        stats.createSpan({ text: `${uniqueWorks.size} 篇` });
        sep();
        const wordsText = wordsReady ? formatWordCount(totalWords) || "0" : "…";
        const wordsEl = stats.createSpan({ text: `共 ${wordsText} 字` });
        wordsEl.title = wordsReady
            ? `全部作品整节字数合计 ${fmtWordCount(totalWords)} 字（含子章节，合著只计一次）`
            : "正在统计字数…";

        // 字数要读正文，异步补齐：先渲染占位（…），读完缺的文件后自动重绘一次
        void this.ensureCounts(groups);

        if (groups.length === 0) {
            list.createDiv({
                cls: "hd-author-empty",
                text: "没有带「作者 | 标题」格式的标题。把标题写成「作者 | 标题」（多作者用「、」分隔）即可被收录。",
            });
            return;
        }

        for (const g of groups) {
            const isCollapsed = this.collapsedAuthors.has(g.author);
            const isFav = this.favorites()?.has(g.author) ?? false;
            const card = list.createDiv({ cls: "hd-author-group" });
            // 供 toggleAuthor 在重渲染后按作者名找回这张卡片（用于还原视口位置）
            this.cardEls.set(g.author, card);
            if (isFav) card.addClass("is-fav");

            // 分组头做成「文件夹」观感：三角 + 文件夹图标 + 作者名 + 篇数 + 收藏星
            const head = card.createDiv({ cls: "hd-author-grouphead" });
            setIcon(head.createSpan({ cls: "hd-author-caret" }), isCollapsed ? "chevron-right" : "chevron-down");
            const folderIcon = head.createSpan({ cls: "hd-author-folder-icon" });
            setIcon(folderIcon, "folder");
            head.createSpan({ text: g.author, cls: "hd-author-name" });
            head.createSpan({ text: `${g.works.length} 篇`, cls: "hd-author-count" });

            const star = head.createSpan({ cls: `hd-author-star${isFav ? " is-fav" : ""}` });
            setIcon(star, "star");
            star.title = isFav ? "取消收藏该作者" : "收藏该作者（收藏后在列表中置顶）";
            makeKeyboardActivatable(star, star.title);
            star.addEventListener("click", (ev: MouseEvent) => {
                ev.stopPropagation(); // 点星标只切换收藏，不折叠分组
                const favs = this.favorites();
                if (!favs) return;
                favs.toggle(g.author);
                this.renderList();
            });

            // 点击分组头 = 折叠/展开该作者（键盘可达，与字数视图折叠交互一致）
            makeKeyboardActivatable(
                head,
                `${isCollapsed ? "展开" : "折叠"}「${g.author}」的作品列表`
            );
            head.addEventListener("click", () => this.toggleGroup(g.author));
            head.setAttribute("aria-expanded", String(!isCollapsed));

            if (isCollapsed) continue; // 折叠时不渲染作品列表

            const works = card.createDiv({ cls: "hd-author-works" });
            for (const w of g.works) {
                const row = works.createDiv({ cls: "hd-author-work" });
                row.createSpan({ text: w.title, cls: "hd-author-worktitle" });
                if (w.isMulti) {
                    badge(row, { text: "合著", cls: "hd-author-co-badge", tone: "neutral" });
                }
                row.createSpan({
                    text: this.basename(w.filePath),
                    cls: "hd-author-file",
                });
                // 文章字数：整节（含子章节），与「大纲字数」视图同口径；未统计出来显示 …
                const wordsEl = row.createSpan({
                    cls: "hd-author-workwords",
                    text: w.count === undefined ? "…" : formatWordCount(w.count) || "0",
                });
                wordsEl.title =
                    w.count === undefined
                        ? "正在统计字数…"
                        : `整节 ${fmtWordCount(w.count)} 字（含子章节）`;
                row.title = `${w.filePath} · 第 ${w.line + 1} 行`;
                makeKeyboardActivatable(
                    row,
                    `跳转到 ${this.basename(w.filePath)} 第 ${w.line + 1} 行`
                );
                row.addEventListener("click", () => {
                    void this.plugin.jumpToHeading(w.filePath, w.line);
                });
            }
        }
    }
}

/**
 * 「作者是怎么认出来的」说明弹窗（2026-11-15 OD-12）。
 *
 * 用户原话「我不记得是如何识别作者的了」—— 规则只写在 `parseAuthorHeading` 里，
 * 界面上一个字都看不到；另外「按领域分组」常被误以为是本视图维护的缓存，
 * 这里把两条口径一次说清，省得再猜。
 */
class AuthorRecognizeHelpModal extends Modal {
    constructor(app: App) {
        super(app);
    }

    onOpen(): void {
        applyModalLanguage(this, { size: "md" });
        const { contentEl } = this;
        contentEl.addClass("hd-author-help-modal");
        contentEl.createEl("h3", { text: "作者是怎么认出来的" });
        contentEl.createEl("p", {
            text: "只看标题文本，不看文件名、也不看 frontmatter。按下面顺序试：",
        });
        const list = contentEl.createEl("ul");
        list.createEl("li", {
            text: "①「作者 | 《书名》」→ 取竖杠左边那位作者；右边若是栏目标签（如「全球汇」）会被排除",
        });
        list.createEl("li", {
            text: "② 没有竖杠时，再试「张三 × 李四 × 《书名》」这种用 × 连接的多作者写法",
        });
        list.createEl("li", { text: "③ 都判不出来 → 这条不会出现在本视图" });
        contentEl.createEl("p", {
            cls: "hd-author-help-tip",
            text: "所以想让某条作品进来，把标题写成「作者 | 标题」即可；多作者用 × 分隔。",
        });

        contentEl.createEl("h3", { text: "「按领域分组」的领域是哪来的" });
        contentEl.createEl("p", {
            text: "来自笔记里的 H1 领域标题（由标题索引派生），中文名读「更好的仓库」写入的 .repo-dashboard/domains.json。",
        });
        contentEl.createEl("p", {
            cls: "hd-author-help-tip",
            text: "本视图不维护、也不缓存领域：想改分组就去改笔记里的 H1 领域标题。",
        });
    }

    onClose(): void {
        this.contentEl.empty();
    }
}