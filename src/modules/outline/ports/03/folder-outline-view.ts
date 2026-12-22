/**
 * 书籍大纲（侧边栏视图）：列出一个文件夹（= 一本书）的全部笔记，并可展开看各自的大纲。
 *
 * 典型场景：一篇笔记太大，拆成 `1《书名》` `2《书名》` `3《书名》` 塞进一个子文件夹；
 * 在任一拆分篇里，这个面板能一眼看到这本书各篇写了什么，点标题直接跳过去。
 *
 * 作用域是**三态**的（顶部书名按钮点开即可切换）：
 * - 跟随当前文件（默认）：切到哪篇就显示哪篇所在文件夹；
 *   若该文件夹恰好是已收藏的书，书名与「含子文件夹」开关都按那本书来。
 * - 锁定某本收藏的书：切文件不再改变作用域，适合"正在读这本"。
 * - 取消收藏回到跟随。
 *
 * 性能设计（为什么不用虚拟化）：
 * - 作用域是**单个文件夹**，通常 < 100 篇，规模天然有界。
 * - 文件标题**展开时才读**（懒加载）：常驻 DOM 只有「文件行」，展开一个文件才渲染它的标题树。
 * - 数据来源是 `app.metadataCache.getFileCache()`——Obsidian 自己解析好的缓存，
 *   天然含 H1~H6、零额外索引成本。⚠️ **不要**改用 `headingIndex.getAllHeadings()` /
 *   `getFileHeadings()`：那是「重复检测口径」（默认 H1~H3、≥5 字、受排除/忽略规则过滤），
 *   拿来做大纲总览会漏掉 H4+ 与短标题。
 */
import {
    ItemView,
    WorkspaceLeaf,
    TFile,
    MarkdownView,
    Notice,
    Menu,
    setIcon,
    type HeadingCache,
} from "obsidian";
import {
    buildFolderTree,
    countGroupFiles,
    computeDepths,
    flattenGroups,
    makeKeyboardActivatable,
    enableListArrowNav,
    countTextWords,
    stripFrontmatter,
    formatWordCount,
    NOTICE_MS,
    type FolderGroup,
} from "./utils";
import { FolderBookManagerModal } from "./folder-book-manager-modal";
import { readCategoryValues, readCollectionValues, UNCOLLECTED_LABEL } from "./book-category";
import { buildHeaderCard, isHeadCollapsed, setHeadCollapsed } from "./header-card";
import { appendExpandCollapseButtons } from "./expand-collapse";
import { btn, row, segmented } from "./design/kit";
import { mountShell } from "./design/shell";
import { withFileWriteLock } from "./file-lock";
import {
    planMoveSection,
    planAdjustSectionLevel,
    type OutlineHeading,
} from "./outline-structure-edit";

export const FOLDER_OUTLINE_VIEW_TYPE = "folder-outline-view";

/** 单个文件最多渲染多少条标题（防御性上限，正常笔记远达不到） */
const MAX_HEADINGS_PER_FILE = 300;
/**
 * 连续总纲一次最多渲染多少条标题（**总**预算，不是每篇）。
 *
 * 连续总纲是"所有篇全部平铺"，与按篇模式（展开才读）不同，没有懒加载兜底；
 * 长书（几十篇 × 每篇上百标题）会一次生成上万 DOM。这里设一个上限，
 * 超出则截断并提示切回按篇模式——宁可少显示，也不能把侧边栏卡死。
 */
const CONTINUOUS_MAX_HEADINGS = 2500;
/** 篇色条颜色数：与 CSS 里 --fov-c1 ~ --fov-c6 一一对应，按篇序取模 */
const PIECE_COLOR_COUNT = 6;
/** 刷新防抖：编辑时 metadataCache.resolved 触发很频繁 */
const REFRESH_DEBOUNCE_MS = 200;
/**
 * 统计字数时的并发上限。一本书可能几十篇、每篇上百万字，
 * 一次性 Promise.all 全读会在打开面板的瞬间把磁盘和主线程打满；分批读既快又不卡。
 */
const WORD_COUNT_CONCURRENCY = 6;

/** 当前作用域：显示哪个文件夹、按什么规则、叫什么名字 */
interface Scope {
    /** 库内文件夹路径；空串 = 还没打开任何笔记 */
    folderPath: string;
    recursive: boolean;
    /** true = 连续总纲（一条流 + 分节头），false = 按篇折叠 */
    continuous: boolean;
    /** 顶部显示的名字（书名，或文件夹路径） */
    label: string;
    /** 命中哪本收藏的书；null = 未收藏 */
    book: {
        id: string;
        name: string;
        folderPath: string;
        recursive: boolean;
        continuous?: boolean;
        lastFilePath?: string;
        lastHeading?: string;
    } | null;
}

export class FolderOutlineView extends ItemView {
    private plugin: any;
    /** 当前展示的文件夹（库根为 "/"） */
    private folderPath: string = "";
    /** 已展开的文件路径 */
    private expanded: Set<string> = new Set();
    /** 已折叠的子文件夹路径（连续总纲里的分组头用；按篇模式已改为下钻，不再折叠） */
    private collapsedFolders: Set<string> = new Set();
    /**
     * 下钻位置（多层级列表，2026-12-10）：`""` = 作用域根，其余为当前所在子文件夹的库内路径。
     * 一次只渲染**这一层**（直属子文件夹 + 直属笔记），不再把子孙目录缩进成树。
     */
    private drillPath = "";
    /** drillPath 属于哪个作用域根：换书 / 跟随的文件换了文件夹时，旧下钻位置作废 */
    private drillRoot = "";
    /** 本次渲染的文件夹树（子文件夹头要按它汇总字数，故留一份引用） */
    private tree: FolderGroup<TFile> | null = null;
    /** 通用骨架唯一的滚动层（切书 / 下钻时要把它滚回顶部） */
    private shellScroll: HTMLElement | null = null;
    private activeFilePath: string = "";
    private debounceTimer: ReturnType<typeof setTimeout> | null = null;
    /** follow = 跟随当前文件；book = 锁定某本收藏的书 */
    private mode: "follow" | "book" = "follow";
    private bookId: string | null = null;
    /** true = 书籍总览模式：全库带「书籍」属性的文件按创建年月归拢（与 follow/book 互斥） */
    private overview = false;
    /**
     * 编辑模式（结构手术台，3.0 序 6）：同一视图内的另一个渲染分支，
     * 打开后每个大纲条目右侧出现「整节上移/下移 · 升级/降级」四颗按钮。
     * 只做同文件结构编辑（第一步），跨文件移动不开放。实例字段——视图是临时工具态，
     * 不新增设置项，切走再回来默认只读（安全优先）。
     */
    private editMode = false;
    /** 书籍总览里各分组的折叠态（键形如 `y:2026` / `m:2026-09` / `c:联邦`） */
    private collapsedOverview: Set<string> = new Set();
    /**
     * 书籍总览的分组维度：date=创建年月（默认）/ category=frontmatter 类别 /
     * collection=frontmatter 合集（2026-10-30：把主题相同、内容重叠的几篇收成一组）
     */
    private overviewGroup: "date" | "category" | "collection" = "date";
    /** 分组头 → 组内文件（字数回填组内合计时用；每次渲染总览列表时重建） */
    private overviewGroups: Map<string, TFile[]> = new Map();
    /** 书籍总览的搜索词（书名 / 类别） */
    private overviewQuery = "";
    /** 书籍总览的组内排序键（默认书名升序） */
    private overviewSort: "name" | "ctime" | "mtime" = "name";
    /**
     * 正文字数缓存：path → { mtime, words }。
     *
     * 为什么不每次重算：refresh 会被「编辑标题」高频触发，而字数要读**全文**。
     * 用 mtime 判失效——文件没改就直接复用，改了才重读。
     */
    private wordCache = new Map<string, { mtime: number; words: number }>();
    /** 字数统计的轮次标记：每轮 fillWordCounts 自增，用来丢弃过期那批的异步结果 */
    private wordToken = 0;
    /**
     * 分节（每个标题）字数缓存：path → { mtime, words[] }，words 与各标题**按文档顺序一一对应**。
     * 与 wordCache 同样按 mtime 失效；只对**当前展开着**的篇计算，避免整本书都读一遍。
     */
    private headingWordCache = new Map<string, { mtime: number; words: number[] }>();
    private headingWordToken = 0;

    constructor(leaf: WorkspaceLeaf, plugin: any) {
        super(leaf);
        this.plugin = plugin;
    }

    getViewType(): string {
        return FOLDER_OUTLINE_VIEW_TYPE;
    }

    getDisplayText(): string {
        return "书籍大纲";
    }

    getIcon(): string {
        return "folder-tree";
    }

    async onOpen(): Promise<void> {
        enableListArrowNav(this.contentEl);
        const schedule = () => {
            if (this.debounceTimer) clearTimeout(this.debounceTimer);
            this.debounceTimer = setTimeout(() => this.refresh(), REFRESH_DEBOUNCE_MS);
        };

        // 切换文件 → 作用域跟着变（file-open 覆盖链接跳转/Quick Switcher；
        // active-leaf-change 覆盖分屏切换，两者都要，缺一个会出现"停在旧文件夹"）
        this.registerEvent(
            this.app.workspace.on("file-open", (file) => {
                const p = file?.path ?? "";
                if (p === this.activeFilePath) return;
                this.activeFilePath = p;
                schedule();
            })
        );
        this.registerEvent(
            this.app.workspace.on("active-leaf-change", () => {
                const p = this.app.workspace.getActiveFile()?.path ?? "";
                if (p === this.activeFilePath) return;
                this.activeFilePath = p;
                schedule();
            })
        );

        // 文件夹内增删/改名 → 重算列表；改名会作废已展开的 path，故清空展开态
        this.registerEvent(this.app.vault.on("create", () => schedule()));
        this.registerEvent(this.app.vault.on("delete", () => schedule()));
        this.registerEvent(
            this.app.vault.on("rename", () => {
                this.expanded.clear();
                this.collapsedFolders.clear();
                schedule();
            })
        );
        // 标题增删改 → 各文件标题数/标题树变化
        this.registerEvent(this.app.metadataCache.on("resolved", () => schedule()));

        // 书库变化（管理弹窗里改名/移除）→ 顶部书名与 ★ 状态要跟着变
        const store = this.plugin?.folderBookStore;
        if (store?.onDidChange) {
            const unsub = store.onDidChange(() => schedule());
            this.register(() => unsub());
        }

        this.activeFilePath = this.app.workspace.getActiveFile()?.path ?? "";
        this.syncOverviewFromSettings(); // 先恢复上次的总览模式/分组/排序，再渲染
        this.refresh();
    }

    async onClose(): Promise<void> {
        if (this.debounceTimer) {
            clearTimeout(this.debounceTimer);
            this.debounceTimer = null;
        }
    }

    // ===== 作用域 =====

    private get store(): any {
        return this.plugin?.folderBookStore ?? null;
    }

    private resolveScope(): Scope {
        // 锁定的书若已被移除（或在管理弹窗里被删），静默回退到跟随，不留残状态
        if (this.mode === "book" && this.bookId) {
            const book = this.store?.findById?.(this.bookId) ?? null;
            if (book) {
                return {
                    folderPath: book.folderPath,
                    recursive: book.recursive,
                    continuous: book.continuous === true,
                    label: book.name,
                    book,
                };
            }
            this.mode = "follow";
            this.bookId = null;
        }

        const active = this.activeFilePath
            ? this.app.vault.getAbstractFileByPath(this.activeFilePath)
            : null;
        if (!(active instanceof TFile)) {
            return { folderPath: "", recursive: false, continuous: false, label: "", book: null };
        }

        const folderPath = active.parent?.path ?? "/";
        // 跟随模式下若当前文件夹已是收藏的书，书名/递归都按书来——
        // 用户看到的仍是"我正在读这本"，而不是一串文件夹路径
        const book = this.store?.bookOfFile?.(this.activeFilePath) ?? null;
        return {
            folderPath,
            recursive: book ? book.recursive : !!this.plugin?.settings?.folderOutlineRecursive,
            continuous: book
                ? book.continuous === true
                : !!this.plugin?.settings?.folderOutlineContinuous,
            label: book ? book.name : folderPath === "/" ? "库根目录" : folderPath,
            book,
        };
    }

    refresh(): void {
        // 通用骨架（design/shell.ts）：滚动只发生在唯一滚动层上，视图根不再自己滚。
        // 头卡留在滚动层内（这本书的卡随内容滚走），sticky 由 .fov-headcard 自己声明。
        const shell = mountShell(this.contentEl, { mode: "scroll", scrollCls: "fov-root" });
        const root = shell.scroll;
        this.shellScroll = root;
        // 重建会清空滚动位置。编辑标题（metadataCache.resolved）会频繁触发 refresh，
        // 不恢复的话每敲几下面板就跳回顶部——长书里这等于没法用。
        const prevScroll = root.scrollTop;
        root.empty();
        this.renderBody(root);
        if (prevScroll > 0) root.scrollTop = Math.min(prevScroll, root.scrollHeight);
    }

    private renderBody(root: HTMLElement): void {
        // 书籍总览模式：脱离单文件夹作用域，走独立的年/月归拢渲染
        if (this.overview) {
            this.tree = null;
            this.renderBookOverview(root);
            return;
        }

        const scope = this.resolveScope();
        if (!scope.folderPath) {
            this.renderNoFileEmptyState(root);
            return;
        }

        this.folderPath = scope.folderPath;
        // 结构按**文件夹树**组织：含子文件夹时每个子目录是一个可折叠分组，
        // 不再把子孙目录的篇和本目录的篇平铺混排（混排后读不出谁属于哪个目录）。
        // 没有子文件夹时这棵树只有一层，行为与旧版一致。
        const tree = this.collectTree(scope.folderPath, scope.recursive);
        this.tree = tree;
        // 换了作用域根，上一层的下钻位置不再指向任何存在的分组
        if (this.drillRoot !== scope.folderPath) {
            this.drillRoot = scope.folderPath;
            this.drillPath = "";
        }
        const files = flattenGroups(tree);
        this.renderToolbar(root, files, scope);

        if (files.length === 0) {
            root.createDiv({
                cls: "fov-empty",
                text: `「${scope.label}」里没有 Markdown 笔记。${
                    scope.recursive ? "" : "若笔记在子文件夹里，试试打开「含子文件夹」。"
                }`,
            });
            return;
        }

        // 「上次读到哪」只有收藏成书后才可能有记录（未收藏就无从记录）
        this.renderResume(root, scope);

        if (scope.continuous) {
            this.renderContinuous(root, tree, scope);
        } else {
            const list = root.createDiv({ cls: "fov-list" });
            // 有子文件夹才需要"分层"：单层级时仍是一列笔记行，不出现多余的分区标题
            if (tree.children.length > 0) this.renderDrill(list, tree, scope);
            else for (const file of tree.files) this.renderFile(list, file, scope);
        }

        // 字数要读全文，是异步的：先把结构渲染出来，字数回来后再回填，
        // 打开面板不会有"等一下才出内容"的空窗期。
        void this.fillWordCounts(files);
        // 每个大纲条目自己的字数（按标题切段），同样异步回填
        void this.fillHeadingWordCounts();
    }

    // ===== 字数 =====

    /**
     * 统计每篇正文的字数并回填到 DOM，同时汇总出整本书的总字数。
     *
     * 回填靠 `data-fov-path` 反查元素（而不是在渲染时存引用）：这期间极可能又发生了一次
     * refresh（编辑标题），存下来的引用就成了脱离文档的旧节点，反而写不进去。
     */
    private async fillWordCounts(files: TFile[]): Promise<void> {
        if (files.length === 0) return;
        // 期间很可能又发生了一次 refresh（编辑标题就会）：那一次会重新统计并回填，
        // 本次结果直接丢弃即可，避免两批数据来回写同一批元素造成闪烁。
        const token = ++this.wordToken;
        const words = new Map<string, number>();

        for (let i = 0; i < files.length; i += WORD_COUNT_CONCURRENCY) {
            const batch = files.slice(i, i + WORD_COUNT_CONCURRENCY);
            await Promise.all(
                batch.map(async (file) => {
                    const cached = this.wordCache.get(file.path);
                    if (cached && cached.mtime === file.stat.mtime) {
                        words.set(file.path, cached.words);
                        return;
                    }
                    try {
                        const text = stripFrontmatter(await this.app.vault.cachedRead(file));
                        const n = countTextWords(text);
                        this.wordCache.set(file.path, { mtime: file.stat.mtime, words: n });
                        words.set(file.path, n);
                    } catch (e) {
                        // 读失败（文件刚被删/移动）就当这篇没有字数，不影响其余篇
                        console.warn("[folder-outline] 统计字数失败:", file.path, e);
                    }
                })
            );
        }

        if (token !== this.wordToken) return;

        for (const el of Array.from(this.contentEl.querySelectorAll<HTMLElement>(".fov-words"))) {
            const p = el.dataset.fovPath;
            if (!p) continue;
            const n = words.get(p);
            if (n === undefined) continue;
            const text = formatWordCount(n);
            if (!text) continue;
            el.setText(text);
            el.addClass("is-ready");
        }

        this.fillFolderWordCounts(words);
        // 书籍总览的分组头也要组内合计（书籍总览走 attachGroupWords 登记 overviewGroups）
        this.fillOverviewGroupCounts(words);

        let total = 0;
        for (const n of words.values()) total += n;
        const totalEl = this.contentEl.querySelector<HTMLElement>(".fov-total-words");
        if (totalEl) {
            const text = formatWordCount(total);
            // 一个字都没统计出来（全读失败）时不留"统计中…"悬挂在那儿，直接给个破折号
            totalEl.setText(text || "—");
            if (text) totalEl.addClass("is-ready");
        }
    }

    /**
     * 按标题切段算出**每一节**的字数：第 i 节 = 第 i 个标题起、到下一个标题之前（末节到文末）。
     * 标题行本身算进本节（"这一节有多少字"包含它的标题更自然）。
     */
    private computeSectionWords(content: string, headings: HeadingCache[]): number[] {
        const lines = content.split("\n");
        const out: number[] = [];
        for (let i = 0; i < headings.length; i++) {
            const start = headings[i].position.start.line;
            const end = i + 1 < headings.length ? headings[i + 1].position.start.line : lines.length;
            out.push(countTextWords(lines.slice(start, Math.max(start, end)).join("\n")));
        }
        return out;
    }

    /**
     * 给每个大纲条目回填本节字数。只对**当前 DOM 里存在**的条目所属篇计算
     * （也就是展开着的那些篇）—— 整本书几十篇全读一遍没必要。
     * 回填同样走 `data-*` 反查：期间发生 refresh 时旧节点已脱离文档，反查自然落空，不会写脏。
     */
    private async fillHeadingWordCounts(): Promise<void> {
        const els = Array.from(
            this.contentEl.querySelectorAll<HTMLElement>(".fov-heading-words[data-fov-path]")
        );
        if (els.length === 0) return;

        const byPath = new Map<string, HTMLElement[]>();
        for (const el of els) {
            const p = el.dataset.fovPath;
            if (!p) continue;
            const arr = byPath.get(p);
            if (arr) arr.push(el);
            else byPath.set(p, [el]);
        }

        const token = ++this.headingWordToken;
        for (const [path, list] of byPath) {
            const file = this.app.vault.getAbstractFileByPath(path);
            if (!(file instanceof TFile)) continue;

            let cached = this.headingWordCache.get(path);
            if (!cached || cached.mtime !== file.stat.mtime) {
                try {
                    const content = await this.app.vault.cachedRead(file);
                    const hs = this.app.metadataCache.getFileCache(file)?.headings ?? [];
                    cached = { mtime: file.stat.mtime, words: this.computeSectionWords(content, hs) };
                    this.headingWordCache.set(path, cached);
                } catch (e) {
                    console.warn("[folder-outline] 统计分节字数失败:", path, e);
                    continue;
                }
            }
            // 期间又渲染过一轮：本次结果作废，交给新一轮
            if (token !== this.headingWordToken) return;

            for (const el of list) {
                const idx = Number(el.dataset.fovIdx);
                const n = cached.words[idx];
                if (n === undefined) continue;
                const text = formatWordCount(n);
                if (!text) continue;
                el.setText(text);
                el.addClass("is-ready");
            }
        }
    }

    /**
     * 给子文件夹分组头回填「含子孙」的总字数——等于"这个子目录当一卷有多厚"。
     *
     * 与篇行同一套反查方式（`data-*` + querySelectorAll）：渲染期间很可能又发生过一次
     * refresh，渲染时存下的元素引用会指向脱离文档的旧节点，写进去也看不见。
     * 读失败的篇按 0 计——宁可偏小，也不虚报一个没有依据的数。
     */
    private fillFolderWordCounts(words: Map<string, number>): void {
        const tree = this.tree;
        if (!tree) return;

        const totals = new Map<string, number>();
        const accumulate = (g: FolderGroup<TFile>): number => {
            let sum = 0;
            for (const f of g.files) sum += words.get(f.path) ?? 0;
            for (const c of g.children) sum += accumulate(c);
            // 根分组只是个容器（name 为空、不渲染分组头），不必算
            if (g.name) totals.set(g.path, sum);
            return sum;
        };
        accumulate(tree);

        for (const el of Array.from(
            this.contentEl.querySelectorAll<HTMLElement>(".fov-words[data-fov-folder]")
        )) {
            const p = el.dataset.fovFolder;
            if (!p) continue;
            const n = totals.get(p) ?? 0;
            if (n <= 0) continue;
            const text = formatWordCount(n);
            if (!text) continue;
            el.setText(text);
            el.addClass("is-ready");
        }
    }

    /** 取作用域内的笔记，并按文件夹树组织（数字感知排序统一在 buildFolderTree 里做） */
    private collectTree(folder: string, recursive: boolean): FolderGroup<TFile> {
        return buildFolderTree(this.app.vault.getMarkdownFiles(), folder, recursive);
    }

    // ===== 工具栏 =====

    /**
     * 「当前书 / 书籍总览」模式切换器（2026-12-09 修复）。
     *
     * 两种模式是**同一容器的互斥状态**（segmented control / exclusive mode switch），
     * 所以切换器必须属于**头卡**（收起后仍在），不能只长在某一个分支里。
     * 之前只有「当前书」分支建头卡，总览分支没有 → 切过去就被困住，切不回来。
     */
    private buildModeSwitch(): HTMLElement {
        // 批47：用户口径 —— 两个模式是「切换」，做成分段控件而不是下拉（下拉把另一侧藏起来了）。
        return segmented(null, {
            ariaLabel: "大纲范围",
            items: [
                { id: "overview", label: "书籍总览" },
                { id: "current", label: "当前书" },
            ],
            value: this.overview ? "overview" : "current",
            onChange: (id) => {
                const wantOverview = id === "overview";
                if (wantOverview === this.overview) return;
                this.overview = wantOverview;
                if (wantOverview) this.collapsedOverview.clear();
                this.persistOverviewState();
                this.refresh();
            },
        });
    }

    private renderToolbar(parent: HTMLElement, files: TFile[], scope: Scope): void {
        // ===== 头部（2026-11-02 头部卡片化）=====
        // 原来这里是五行平铺：分段切换 / 书名+收藏 / 规模统计 / 连续总纲+展开+含子文件夹，
        // 没有标题也没有边界，且收起不了。现在合成一张头卡：
        //   卡头 = 「书籍大纲」+ 书名/篇数/节数摘要 + ★收藏 + 收起；
        //   卡体 = 原来的五行（分段 / 书名菜单 / 规模与字数 / 三个开关）。
        // 三个开关留在卡体而不是塞进 ⋯：它们改变整页的呈现方式（连续总纲 / 全部展开），
        // 藏进菜单等于让人不知道有这个视图形态。
        const bar = document.createElement("div");
        bar.className = "fov-headbody-inner";

        // 顶部始终有「书籍总览 / 当前书」分段切换，两种模式共用一个面板

        // ├ 范围行：书名（点开=书库菜单）。范围换的是"语料"，独占一行，不与模式并排。
        const scopeBox = document.createElement("div");
        scopeBox.className = "fov-scope-row";

        const bookBtn = document.createElement("button");
        bookBtn.type = "button";
        bookBtn.className = "fov-book-btn";
        bookBtn.setAttribute(
            "aria-label",
            this.mode === "book" ? `书库（当前锁定：${scope.label}）` : `书库（当前跟随：${scope.label}）`
        );
        bookBtn.title = this.mode === "book" ? `锁定在「${scope.label}」` : `跟随当前文件：${scope.label}`;
        bookBtn.createSpan({ cls: "fov-book-name", text: scope.label });
        setIcon(bookBtn.createSpan({ cls: "fov-book-caret" }), "chevron-down");
        bookBtn.addEventListener("click", () => this.openBookMenu(bookBtn));
        scopeBox.appendChild(bookBtn);

        const star = document.createElement("button");
        star.type = "button";
        star.className = `fov-star-btn${scope.book ? " is-on" : ""}`;
        star.setAttribute("aria-pressed", String(!!scope.book));
        setIcon(star, "star");
        star.setAttribute("aria-label", scope.book ? "取消收藏这本书" : "把当前文件夹收藏为一本书");
        star.title = scope.book ? `取消收藏「${scope.book.name}」` : "把当前文件夹收藏为一本书";
        star.addEventListener("click", () => {
            void this.toggleStar(scope);
        });

        // ├ 数据行：三格等宽统计卡（篇 / 节 / 字数）。由异步回填补总字数。
        let totalHeadings = 0;
        for (const f of files) {
            totalHeadings += this.app.metadataCache.getFileCache(f)?.headings?.length ?? 0;
        }
        const mkSpan = (cls: string, text: string): HTMLElement => {
            const s = document.createElement("span");
            s.className = cls;
            s.textContent = text;
            return s;
        };
        const stats = document.createElement("div");
        stats.className = "fov-stats hd-statcards";
        const statCard = (label: string, valueEl: HTMLElement): void => {
            const c = document.createElement("div");
            c.className = "hd-statcard";
            const lab = document.createElement("span");
            lab.className = "hd-statcard-label";
            lab.textContent = label;
            c.appendChild(lab);
            c.appendChild(valueEl);
            stats.appendChild(c);
        };
        statCard("笔记", mkSpan("hd-statcard-num", String(files.length)));
        statCard("小节", mkSpan("hd-statcard-num", String(totalHeadings)));
        const wordsEl = mkSpan("hd-statcard-num fov-words fov-total-words", "统计中…");
        statCard("字数", wordsEl);

        // ├ 工具行：连续总纲 + 一键展开/折叠（连续模式下已全展开，按钮无意义故隐藏）
        const toolsBox = document.createElement("div");
        toolsBox.className = "fov-tools-row";

        // 批44：改调 kit.btn()（原来手写 "hd-btn hd-btn--ghost"，是 B10 一直报的那处）
        const contBtn = btn(toolsBox, {
            label: "连续",
            variant: "ghost",
            cls: "fov-continuous-btn",
            on: scope.continuous,
            title: scope.continuous
                ? "当前：所有篇的大纲拼成一条流（点此切回按篇折叠）"
                : "当前：按篇折叠（点此把所有篇的大纲拼成一条流）",
            onClick: () => void this.toggleContinuous(scope),
        });
        contBtn.setAttribute("aria-pressed", String(scope.continuous));

        if (!scope.continuous) {
            // 2026-12-03：原来是**一颗**文字按钮（"全部折叠"/"全部展开"按状态换文案）——
            // 用户实测反馈"点展开也能折叠、不符合图标含义"。改成两颗固定语义的图标按钮。
            const allExpanded = files.length > 0 && files.every((f) => this.expanded.has(f.path));
            // 右边两颗图标钮归到右槽（右侧对齐的固定锚点）
            toolsBox.createSpan({ cls: "fov-act-spacer" });
            appendExpandCollapseButtons(
                toolsBox,
                {
                    canExpand: files.some((f) => !this.expanded.has(f.path)),
                    canCollapse: allExpanded,
                    expandTitle: "展开全部篇",
                    collapseTitle: "折叠全部篇",
                    onExpand: () => {
                        for (const f of files) this.expanded.add(f.path);
                        this.refresh();
                    },
                    onCollapse: () => {
                        this.expanded.clear();
                        this.refresh();
                    },
                },
                "hd-hbtn fov-expand-btn"
            );
        }

        // 批44：同上，改调 kit.btn()
        const recBtn = btn(toolsBox, {
            label: "含子目录",
            variant: "ghost",
            cls: "fov-recursive-btn",
            on: scope.recursive,
            title: scope.book
                ? "这本书是否把子文件夹里的笔记也算进来（按书记忆）"
                : "是否把子文件夹里的笔记也算进来",
            onClick: () => void this.toggleRecursive(scope),
        });
        recBtn.setAttribute("aria-pressed", String(scope.recursive));

        // ── 头部卡（卡体已拼好，这里建卡头并把 collectBtn 收藏星搬上去）──
        const card = buildHeaderCard(parent, {
            cls: "fov-headcard",
            icon: "book-open",
            title: "书籍大纲",
            // 五行（批47，按侧栏头部卡样板）：主行 → 模式行 → 范围行 → 工具行 → 数据行
            modeRow: (row) => {
                row.appendChild(this.buildModeSwitch());
            },
            scopeRow: (row) => {
                while (scopeBox.firstChild) row.appendChild(scopeBox.firstChild);
            },
            toolRow: (row) => {
                while (toolsBox.firstChild) row.appendChild(toolsBox.firstChild);
            },
            collapsed: isHeadCollapsed(this.plugin, "folderOutline"),
            onToggleCollapsed: (c) => setHeadCollapsed(this.plugin, "folderOutline", c),
            bodyCls: "fov-headbody",
            buildBody: (b) => {
                while (bar.firstChild) b.appendChild(bar.firstChild);
            },
        });
        // 收藏星是「这本书的开关」，属于卡头级别（收起后也该能点）：直接搬到 act 区最左
        const acts = card.head.querySelector(".hd-hcard-acts") as HTMLElement | null;
        if (acts) acts.insertBefore(star, acts.firstChild);
        else card.head.appendChild(star);

        // 编辑模式开关（结构手术台）：与收藏星同在卡头，收起后仍可切回只读保命。
        // 放在星标之后；书籍总览模式不支持编辑（总览是跨文件归拢，不做结构编辑），故隐藏。
        if (!this.overview) {
            const editBtn = document.createElement("button");
            editBtn.type = "button";
            editBtn.className = `hd-btn hd-btn--ghost fov-edit-toggle${this.editMode ? " is-on" : ""}`;
            setIcon(editBtn, "pencil"); editBtn.createSpan({ text: this.editMode ? "编辑中" : "编辑" });
            editBtn.setAttribute("aria-pressed", String(this.editMode));
            editBtn.setAttribute(
                "aria-label",
                this.editMode ? "退出编辑模式，恢复只读" : "进入编辑模式：调整本篇标题顺序与层级"
            );
            editBtn.title = this.editMode
                ? "退出编辑模式（改动已写入笔记，退出只切回只读）"
                : "编辑模式：对展开的笔记整节上移/下移、升级/降级标题层级（只改同文件结构，不跨文件）";
            editBtn.addEventListener("click", () => {
                this.editMode = !this.editMode;
                new Notice(
                    this.editMode
                        ? "编辑模式已开启：展开的笔记里每条标题右侧有 ↑ ↓ 升级 降级 四个按钮，改动即时写入笔记。"
                        : "已退出编辑模式（只读）",
                    NOTICE_MS.normal
                );
                this.refresh();
            });
            if (acts) acts.insertBefore(editBtn, star.nextSibling);
            else card.head.appendChild(editBtn);
        }
    }

    /**
     * 结构手术台：对某篇笔记的一个标题执行整节移动 / 升降级。
     * 三重护栏：① 写锁串行（防与编辑器保存互相覆盖）② vault.process 内取当前原文
     * ③ 逐标题复核（数量/文本/层级/行号）——点击后若文件被外部改动，直接拒绝写回。
     */
    private async applyStructureEdit(
        file: TFile,
        headings: HeadingCache[],
        index: number,
        op: "up" | "down" | "promote" | "demote"
    ): Promise<void> {
        const anchor = headings[index];
        if (!anchor) return;
        const outlineHeadings: OutlineHeading[] = headings.map((x) => ({
            heading: x.heading,
            level: x.level,
            startLine: x.position.start.line,
        }));
        const verb = op === "up" ? "上移" : op === "down" ? "下移" : op === "promote" ? "升级" : "降级";
        // 区分三种结果，避免"点了没反应"或"复核拒绝却报成功"：
        //   "done"=已写回 / "boundary"=已是边界或无相邻节 / "stale"=文件被外部改动，拒绝
        // 用 string 而非字面量联合：回调内赋值 TS 控制流看不到，会被收窄成初始字面量
        let outcome: string = "boundary";

        try {
            await withFileWriteLock(file.path, () =>
                this.app.vault.process(file, (data) => {
                    const lines = data.split("\n");
                    const liveHeadings: HeadingCache[] =
                        this.app.metadataCache.getFileCache(file)?.headings ?? [];
                    const stale =
                        liveHeadings.length !== outlineHeadings.length ||
                        outlineHeadings.some((oh, i) => {
                            const lh = liveHeadings[i];
                            return (
                                !lh ||
                                lh.level !== oh.level ||
                                lh.heading !== oh.heading ||
                                lh.position.start.line !== oh.startLine
                            );
                        });
                    if (stale) {
                        outcome = "stale";
                        return data; // 有标题被改/增删/移动 → 拒绝写回
                    }

                    const fresh: OutlineHeading[] = liveHeadings.map((x) => ({
                        heading: x.heading,
                        level: x.level,
                        startLine: x.position.start.line,
                    }));
                    let out: string[] | null = null;
                    if (op === "up") out = planMoveSection(lines, fresh, index, -1);
                    else if (op === "down") out = planMoveSection(lines, fresh, index, 1);
                    else if (op === "promote") out = planAdjustSectionLevel(lines, fresh, index, -1);
                    else if (op === "demote") out = planAdjustSectionLevel(lines, fresh, index, 1);
                    if (!out) {
                        outcome = "boundary";
                        return data;
                    }
                    outcome = "done";
                    return out.join("\n");
                })
            );
            if (outcome === "done") {
                new Notice(`已${verb}「${anchor.heading}」整节`, NOTICE_MS.normal);
            } else if (outcome === "stale") {
                new Notice("这篇笔记刚被改动过，已取消本次结构编辑以免覆盖你的新内容；请重试。", NOTICE_MS.important);
            } else {
                new Notice(
                    `「${anchor.heading}」已经在这一端（或没有同级节可交换），无法继续${verb}。`,
                    NOTICE_MS.normal
                );
            }
        } catch (e) {
            console.error("[结构手术台] 写回失败:", e);
            new Notice("结构编辑写回失败，原笔记未被改动；详情见控制台。", NOTICE_MS.important);
        }
    }


    /**
     * 总览状态写回 settings：是否停在总览 + 分组维度 + 组内排序。
     * 搜索词与各分组折叠态只记本次会话——搜索是临时找书、折叠是临时收拢，跨会话继承反而迷惑。
     */
    private persistOverviewState(): void {
        const s = this.plugin?.settings;
        if (!s) return;
        s.folderOverviewMode = this.overview;
        s.folderOverviewGroup = this.overviewGroup;
        s.folderOverviewSort = this.overviewSort;
        void this.plugin.saveSettings?.();
    }

    /** 打开视图时从 settings 恢复上次的总览状态（脏值一律回落到默认，避免旧数据把视图带坏） */
    private syncOverviewFromSettings(): void {
        const s = this.plugin?.settings;
        if (!s) return;
        if (
            s.folderOverviewGroup === "date" ||
            s.folderOverviewGroup === "category" ||
            s.folderOverviewGroup === "collection"
        ) {
            this.overviewGroup = s.folderOverviewGroup;
        }
        if (
            s.folderOverviewSort === "name" ||
            s.folderOverviewSort === "ctime" ||
            s.folderOverviewSort === "mtime"
        ) {
            this.overviewSort = s.folderOverviewSort;
        }
        this.overview = s.folderOverviewMode === true;
    }

    /** 总览模式的工具行：分组维度 + 排序（固定宽控件，一行两类，不并排塞搜索） */
    private renderOverviewTools(row: HTMLElement): void {
        const dims: Array<["date" | "category" | "collection", string, string]> = [
            ["date", "日期", "按创建时间的 年 → 月 分组"],
            ["category", "类别", `按 frontmatter「${this.categoryProp()}」属性值分组`],
        ];
        const collProp = this.collectionProp();
        if (collProp) {
            dims.push([
                "collection",
                "合集",
                `按 frontmatter「${collProp}」属性值分组：同值的几篇收成一组（没标的归「未归入合集」）`,
            ]);
        }
        row.createSpan({ cls: "fov-overview-grouplabel", text: "分组" });
        const groupWrap = row.createSpan({ cls: "hd-select" });
        const groupSel = groupWrap.createEl("select", {
            cls: "fov-overview-group",
            attr: { "aria-label": "分组方式" },
        }) as HTMLSelectElement;
        for (const [val, label] of dims) groupSel.createEl("option", { text: label, value: val });
        groupSel.value = this.overviewGroup;
        groupSel.title = dims.map((d) => `${d[1]}：${d[2]}`).join("\n");
        groupSel.addEventListener("change", () => {
            const v = groupSel.value;
            const next: "date" | "category" | "collection" =
                v === "category" || v === "collection" ? v : "date";
            if (this.overviewGroup === next) return;
            this.overviewGroup = next;
            this.persistOverviewState();
            this.refresh();
        });

        row.createSpan({ cls: "fov-overview-grouplabel", text: "排序" });
        const sortWrap = row.createSpan({ cls: "hd-select" });
        const sortSel = sortWrap.createEl("select", {
            cls: "fov-overview-sort",
            attr: { "aria-label": "排序方式" },
        }) as HTMLSelectElement;
        const sortOpts: Array<["name" | "ctime" | "mtime", string]> = [
            ["name", "书名"],
            ["ctime", "创建时间"],
            ["mtime", "修改时间"],
        ];
        for (const [v, label] of sortOpts) sortSel.createEl("option", { text: label, value: v });
        sortSel.value = this.overviewSort;
        sortSel.addEventListener("change", () => {
            this.overviewSort = sortSel.value as "name" | "ctime" | "mtime";
            this.persistOverviewState();
            this.refresh();
        });
    }

    /** 总览模式的数据行：两格统计卡（书籍 / 总字数；字数异步回填） */
    private renderOverviewStats(body: HTMLElement, count: number): void {
        const cards = body.createDiv({ cls: "fov-stats hd-statcards is-2" });
        const addCard = (label: string, value: HTMLElement): void => {
            const c = cards.createDiv({ cls: "hd-statcard" });
            c.createSpan({ cls: "hd-statcard-label", text: label });
            c.appendChild(value);
        };
        const books = document.createElement("span");
        books.className = "hd-statcard-num";
        books.textContent = `${count} 本`;
        addCard("书籍", books);
        // 0 本时 fillWordCounts 直接返回，「统计中…」会永远悬挂 → 给破折号
        const words = document.createElement("span");
        words.className = "hd-statcard-num fov-words fov-total-words";
        words.textContent = count > 0 ? "统计中…" : "—";
        addCard("总字数", words);
    }

    /** 书籍类别属性名（设置可改，默认「书籍」） */
    private categoryProp(): string {
        const p = this.plugin?.settings?.bookCategoryProperty;
        return typeof p === "string" && p.trim() ? p.trim() : "书籍";
    }

    /**
     * 合集属性名（设置可改，默认「合集」）。
     * ⚠️ 与类别不同，这里**允许为空**：留空 = 关闭「合集」维度（类别留空会回落默认值）。
     */
    private collectionProp(): string {
        const p = this.plugin?.settings?.bookCollectionProperty;
        return typeof p === "string" ? p.trim() : "合集";
    }

    /**
     * 在分组头挂一个「组内合计字数」占位（2026-10-30 · 用户要"多少本和总字数"）。
     * 字数要读全文 → 先写 `…`，由 `fillOverviewGroupCounts` 异步回填；组内文件也存进
     * `overviewGroups`，供回填时求和（DOM 里只放 key，不塞路径列表）。
     */
    private attachGroupWords(head: HTMLElement, key: string, files: TFile[]): void {
        if (files.length === 0) return;
        this.overviewGroups.set(key, files);
        const el = head.createSpan({ cls: "fov-words fov-group-words", text: "…" });
        el.dataset.fovGroup = key;
    }

    /** 组内重复标题处数：同一 coreTitle 出现在组内 ≥2 篇里才算（口径同「重复检测」） */
    private countGroupDuplicates(files: TFile[]): number {
        const idx = this.plugin?.headingIndex;
        if (!idx?.ready || files.length < 2) return 0;
        const paths = new Set(files.map((f) => f.path));
        const seen = new Map<string, Set<string>>();
        const all: Array<{ filePath: string; coreTitle: string }> = idx.getAllHeadings?.() ?? [];
        for (const h of all) {
            if (!paths.has(h.filePath)) continue;
            const set = seen.get(h.coreTitle) ?? new Set<string>();
            set.add(h.filePath);
            seen.set(h.coreTitle, set);
        }
        let n = 0;
        for (const set of seen.values()) if (set.size >= 2) n++;
        return n;
    }

    /** 组头「重复 N 处」徽标：0 处不显示（没重复就别占位置） */
    private attachGroupDup(head: HTMLElement, files: TFile[]): void {
        const n = this.countGroupDuplicates(files);
        if (n <= 0) return;
        const el = head.createSpan({ cls: "fov-group-dup", text: `重复 ${n} 处` });
        el.title = `组内有 ${n} 个标题在 ≥2 篇笔记里重复出现（判据同「重复检测」，可据此判断这几篇是否真的重叠）`;
    }

    /** 回填各分组头的组内合计字数（在 fillWordCounts 算完各篇之后调用） */
    private fillOverviewGroupCounts(words: Map<string, number>): void {
        if (this.overviewGroups.size === 0) return;
        for (const el of Array.from(
            this.contentEl.querySelectorAll<HTMLElement>(".fov-words[data-fov-group]")
        )) {
            const key = el.dataset.fovGroup;
            if (!key) continue;
            const files = this.overviewGroups.get(key);
            if (!files) continue;
            let sum = 0;
            let known = 0;
            for (const f of files) {
                const n = words.get(f.path);
                if (n !== undefined) {
                    sum += n;
                    known++;
                }
            }
            // 一篇都没算出来时保持「…」，别把"没数据"写成 0
            if (known === 0) continue;
            const text = formatWordCount(sum);
            if (!text) continue;
            el.setText(text);
            el.addClass("is-ready");
        }
    }

    /** 组内排序：书名按中文升序，时间类按新 → 旧 */
    private sortOverviewFiles(files: TFile[]): TFile[] {
        const out = [...files];
        if (this.overviewSort === "name") {
            out.sort((a, b) => a.basename.localeCompare(b.basename, "zh"));
        } else if (this.overviewSort === "ctime") {
            out.sort((a, b) => b.stat.ctime - a.stat.ctime);
        } else {
            out.sort((a, b) => b.stat.mtime - a.stat.mtime);
        }
        return out;
    }

    /** 书籍总览：扫描全库带「书籍」属性的文件，按 年月 / 类别 收敛成可折叠树 */
    private renderBookOverview(parent: HTMLElement): void {
        const all = this.app.vault.getMarkdownFiles();
        const books = all.filter((f) => this.hasBookProp(f));

        // 2026-12-09 修复：总览分支原来**没有头卡**，所以「当前书 / 书籍总览」切换器
        // （只长在 renderToolbar 的头卡上）一并消失 → 用户切到全库来源后被困住。
        // 现在两种模式共用同一张头卡结构：标题右侧始终有切换器，收起后也还在。
        let listEl: HTMLElement | null = null;
        buildHeaderCard(parent, {
            cls: "fov-headcard fov-overview-headcard",
            icon: "book-open",
            title: "书籍大纲",
            // 批47：与「当前书」分支同一张头卡的五行为序 —— 模式 / 工具 / 搜索 / 数据
            modeRow: (row) => {
                row.appendChild(this.buildModeSwitch());
            },
            toolRow: (row) => this.renderOverviewTools(row),
            collapsed: isHeadCollapsed(this.plugin, "folderOutline"),
            onToggleCollapsed: (c) => setHeadCollapsed(this.plugin, "folderOutline", c),
            bodyCls: "fov-headbody",
            buildBody: (body) => this.renderOverviewStats(body, books.length),
            search: {
                placeholder: "搜索书名 / 类别…",
                value: this.overviewQuery,
                title: "按书名 / 类别筛选",
                debounce: 200,
                onChange: (v) => {
                    this.overviewQuery = v;
                    if (listEl) this.renderOverviewList(listEl, books);
                },
            },
        });

        if (books.length === 0) {
            parent.createDiv({
                cls: "fov-empty",
                text: "库里还没有书籍笔记。给笔记的 frontmatter 加上 `来源: 书籍`（或 `书籍: 书名`），这里会按创建时间的 年/月 或类别自动归拢。",
            });
            return;
        }

        listEl = parent.createDiv({ cls: "fov-list fov-overview" });
        this.renderOverviewList(listEl, books);
        void this.fillWordCounts(books);
    }

    /** 总览列表：搜索过滤后按当前维度（日期 / 类别）分组渲染 */
    private renderOverviewList(list: HTMLElement, books: TFile[]): void {
        list.empty();
        // 分组头全部重建 → 旧的「key → 组内文件」映射作废，否则字数会回填到已不存在的组
        this.overviewGroups.clear();
        const q = this.overviewQuery.trim().toLowerCase();
        const shown = q
            ? books.filter(
                  (f) =>
                      f.basename.toLowerCase().includes(q) ||
                      this.bookCategoriesOf(f).some((c) => c.toLowerCase().includes(q))
              )
            : books;

        if (shown.length === 0) {
            list.createDiv({ cls: "fov-empty", text: "没有匹配的书。" });
            return;
        }

        if (this.overviewGroup === "category") {
            this.renderOverviewByCategory(list, shown);
            this.afterOverviewRender(books);
            return;
        }
        if (this.overviewGroup === "collection") {
            this.renderOverviewByCollection(list, shown);
            this.afterOverviewRender(books);
            return;
        }

        // 按 年 → 月 分组（年/月键唯一，月份用 `年-月` 防跨年重名）
        const byYear = new Map<string, Map<string, TFile[]>>();
        for (const f of shown) {
            const d = new Date(f.stat.ctime);
            const y = String(d.getFullYear());
            const m = String(d.getMonth() + 1).padStart(2, "0");
            if (!byYear.has(y)) byYear.set(y, new Map());
            const ym = byYear.get(y)!;
            if (!ym.has(m)) ym.set(m, []);
            ym.get(m)!.push(f);
        }

        const years = Array.from(byYear.keys()).sort((a, b) => Number(b) - Number(a));
        for (const y of years) {
            const yCollapsed = this.collapsedOverview.has(`y:${y}`);
            const yearGroup = list.createDiv({ cls: "fov-year" });
            const yHead = yearGroup.createDiv({
                cls: `fov-year-head${yCollapsed ? " is-collapsed" : ""}`,
            });
            setIcon(yHead.createSpan({ cls: "fov-folder-caret" }), yCollapsed ? "chevron-right" : "chevron-down");
            setIcon(yHead.createSpan({ cls: "hd-group-ico" }), "calendar");
            yHead.createSpan({ cls: "fov-year-name", text: `${y} 年` });
            const yFiles = Array.from(byYear.get(y)!.values()).flat();
            yHead.createSpan({ cls: "fov-folder-count", text: `${yFiles.length} 本` });
            this.attachGroupWords(yHead, `y:${y}`, yFiles);
            yHead.addEventListener("click", () => {
                if (this.collapsedOverview.has(`y:${y}`)) this.collapsedOverview.delete(`y:${y}`);
                else this.collapsedOverview.add(`y:${y}`);
                this.renderOverviewList(list, books);
            });
            // 键盘可达（P0 修复）：原来只有 click，Tab/方向键都到不了分组头
            makeKeyboardActivatable(yHead, `${yCollapsed ? "展开" : "折叠"} ${y} 年`);
            yHead.setAttribute("aria-expanded", String(!yCollapsed));
            if (yCollapsed) continue;

            const yBody = yearGroup.createDiv({ cls: "fov-group-body" });
            const months = Array.from(byYear.get(y)!.keys()).sort((a, b) => Number(b) - Number(a));
            for (const m of months) {
                const key = `m:${y}-${m}`;
                const mCollapsed = this.collapsedOverview.has(key);
                const monthGroup = yBody.createDiv({ cls: "fov-month" });
                const mHead = monthGroup.createDiv({
                    cls: `fov-month-head${mCollapsed ? " is-collapsed" : ""}`,
                });
                setIcon(mHead.createSpan({ cls: "fov-folder-caret" }), mCollapsed ? "chevron-right" : "chevron-down");
                setIcon(mHead.createSpan({ cls: "hd-group-ico" }), "calendar");
                mHead.createSpan({ cls: "fov-month-name", text: `${m} 月` });
                const mFiles = byYear.get(y)!.get(m)!;
                mHead.createSpan({ cls: "fov-folder-count", text: `${mFiles.length} 本` });
                this.attachGroupWords(mHead, `m:${y}-${m}`, mFiles);
                mHead.addEventListener("click", () => {
                    if (this.collapsedOverview.has(key)) this.collapsedOverview.delete(key);
                    else this.collapsedOverview.add(key);
                    this.renderOverviewList(list, books);
                });
                makeKeyboardActivatable(mHead, `${mCollapsed ? "展开" : "折叠"} ${y} 年 ${m} 月`);
                mHead.setAttribute("aria-expanded", String(!mCollapsed));
                if (mCollapsed) continue;

                const mBody = monthGroup.createDiv({ cls: "fov-group-body" });
                for (const f of this.sortOverviewFiles(mFiles)) this.renderDoc(mBody, f);
            }
        }
        this.afterOverviewRender(books);
    }

    /**
     * 列表重建后补回字数与组内合计。
     * 缓存按 mtime 命中时几乎零成本（不改的文件不读盘），换来的好处是：折叠/搜索/切分组之后
     * 组头不会永远停在「…」（这几条路径都不经过 renderBookOverview 的那次 fillWordCounts）。
     */
    private afterOverviewRender(books: TFile[]): void {
        void this.fillWordCounts(books);
    }

    /** 一本书的合集值（多值各归一组；没写该属性 / 值为空 → 未归入合集） */
    private bookCollectionsOf(file: TFile): string[] {
        const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
        const values = readCollectionValues(fm, this.collectionProp());
        return values.length ? values : [UNCOLLECTED_LABEL];
    }

    /**
     * 按合集合组（2026-10-30 · 用户要"把内容重叠的几篇收成一个合集"）。
     *
     * 这是**视图层聚合**：几篇仍是独立文件、正文不动，只是折叠到同一个组里；
     * 真合并会丢版本历史并打断引用，不做。
     * 组头顺带给出两个能判断"这几篇是否真的重叠"的数字：组内字数合计、重复标题处数。
     */
    private renderOverviewByCollection(list: HTMLElement, books: TFile[]): void {
        const byColl = new Map<string, TFile[]>();
        for (const f of books) {
            for (const c of this.bookCollectionsOf(f)) {
                if (!byColl.has(c)) byColl.set(c, []);
                byColl.get(c)!.push(f);
            }
        }

        const keys = Array.from(byColl.keys()).sort((a, b) => {
            // 未归入合集是兜底桶，恒垫底（与「未分类」同一处理）
            if (a === UNCOLLECTED_LABEL) return 1;
            if (b === UNCOLLECTED_LABEL) return -1;
            const byCount = byColl.get(b)!.length - byColl.get(a)!.length;
            if (byCount !== 0) return byCount;
            return a.localeCompare(b, "zh");
        });

        for (const coll of keys) {
            const key = `k:${coll}`;
            const collapsed = this.collapsedOverview.has(key);
            const files = byColl.get(coll)!;
            const group = list.createDiv({ cls: "fov-category fov-collection" });
            const head = group.createDiv({
                cls: `fov-category-head${collapsed ? " is-collapsed" : ""}`,
            });
            setIcon(head.createSpan({ cls: "fov-folder-caret" }), collapsed ? "chevron-right" : "chevron-down");
            setIcon(head.createSpan({ cls: "hd-group-ico" }), "folder");
            head.createSpan({ cls: "fov-category-name", text: coll });
            head.createSpan({ cls: "fov-folder-count", text: `${files.length} 本` });
            this.attachGroupWords(head, key, files);
            this.attachGroupDup(head, files);
            head.addEventListener("click", () => {
                if (this.collapsedOverview.has(key)) this.collapsedOverview.delete(key);
                else this.collapsedOverview.add(key);
                this.renderOverviewList(list, books);
            });
            makeKeyboardActivatable(head, `${collapsed ? "展开" : "折叠"}合集 ${coll}`);
            head.setAttribute("aria-expanded", String(!collapsed));
            if (collapsed) continue;

            const body = group.createDiv({ cls: "fov-group-body" });
            for (const f of this.sortOverviewFiles(files)) this.renderDoc(body, f);
        }
    }

    /** 一本书的类别值（frontmatter 属性，多值取第一个；无值归「未分类」） */
    private bookCategoriesOf(file: TFile): string[] {
        const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
        const { values } = readCategoryValues(fm, this.categoryProp());
        return values.length ? values : ["未分类"];
    }

    /** 按类别分组：单层折叠组（键 `c:类别`），类别按中文排序、「未分类」垫底 */
    private renderOverviewByCategory(list: HTMLElement, books: TFile[]): void {
        const byCat = new Map<string, TFile[]>();
        for (const f of books) {
            for (const c of this.bookCategoriesOf(f)) {
                if (!byCat.has(c)) byCat.set(c, []);
                byCat.get(c)!.push(f);
            }
        }

        const cats = Array.from(byCat.keys()).sort((a, b) => {
            if (a === "未分类") return 1;
            if (b === "未分类") return -1;
            return a.localeCompare(b, "zh");
        });

        for (const cat of cats) {
            const key = `c:${cat}`;
            const collapsed = this.collapsedOverview.has(key);
            const files = byCat.get(cat)!;
            const group = list.createDiv({ cls: "fov-category" });
            const head = group.createDiv({
                cls: `fov-category-head${collapsed ? " is-collapsed" : ""}`,
            });
            setIcon(head.createSpan({ cls: "fov-folder-caret" }), collapsed ? "chevron-right" : "chevron-down");
            setIcon(head.createSpan({ cls: "hd-group-ico" }), "folder");
            head.createSpan({ cls: "fov-category-name", text: cat });
            head.createSpan({ cls: "fov-folder-count", text: `${files.length} 本` });
            this.attachGroupWords(head, key, files);
            this.attachGroupDup(head, files);
            head.addEventListener("click", () => {
                if (this.collapsedOverview.has(key)) this.collapsedOverview.delete(key);
                else this.collapsedOverview.add(key);
                this.renderOverviewList(list, books);
            });
            makeKeyboardActivatable(head, `${collapsed ? "展开" : "折叠"}类别 ${cat}`);
            head.setAttribute("aria-expanded", String(!collapsed));
            if (collapsed) continue;

            const body = group.createDiv({ cls: "fov-group-body" });
            for (const f of this.sortOverviewFiles(files)) this.renderDoc(body, f);
        }
    }

    /** 总览里的单条文档：三行卡片（标题 / 字数·日期·节数 / 路径）
     *  整卡点击跳转打开该书——不展开内部大纲：总览是"每月读了哪些书"的阅读清单，
     *  上百本书若都能展开大纲会一次性渲染海量 DOM 卡死；分卷大纲仍在「当前书」模式里保留。 */
    private renderDoc(parent: HTMLElement, file: TFile): void {
        const headings = this.app.metadataCache.getFileCache(file)?.headings ?? [];
        const doc = parent.createDiv({
            cls: `fov-doc${file.path === this.activeFilePath ? " fov-file-current" : ""}`,
        });
        doc.setAttribute("role", "button");
        doc.title = `打开 ${file.basename}`;

        // 第一行：文档图标 + 标题
        const row1 = doc.createDiv({ cls: "fov-doc-row1" });
        const icon = row1.createSpan({ cls: "fov-file-icon" });
        setIcon(icon, "file-text");
        row1.createSpan({ cls: "fov-file-name", text: file.basename });

        // 第二行：字数（异步回填）· 创建日期 · 节数
        const row2 = doc.createDiv({ cls: "fov-doc-row2" });
        const words = row2.createSpan({ cls: "fov-words" });
        words.dataset.fovPath = file.path;
        const d = new Date(file.stat.ctime);
        const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
            d.getDate()
        ).padStart(2, "0")}`;
        row2.createSpan({ cls: "fov-doc-date", text: dateStr });
        row2.createSpan({ cls: "fov-doc-sep", text: "·" });
        row2.createSpan({ cls: "fov-doc-count", text: `${headings.length} 节` });

        // 第三行：路径（超长省略，tooltip 看全）
        const row3 = doc.createDiv({ cls: "fov-doc-row3", text: file.path });
        row3.title = file.path;

        // 整卡点击跳转打开这本"书"，不展开内部大纲（与分卷大纲视图区分）
        doc.addEventListener("click", () => {
            void this.jumpToHeading(file, 0, undefined, undefined, this.overviewScope());
        });
        // 键盘可达（P0 修复）：原来只有 role=button，没有 tabindex，Tab / 方向键都落不到书目上
        makeKeyboardActivatable(doc, `打开 ${file.basename}`);
    }

    /**
     * 判断文件是否为书籍笔记，两种约定都认：
     * 1. `来源: 书籍`（2026-10-02 起的主约定，与用户既有笔记习惯一致；字符串或列表任一含「书籍」）
     * 2. `书籍: 书名` 非空（原约定，向后兼容；字符串/标签非空、列表非空数组才算）
     */
    private hasBookProp(file: TFile): boolean {
        const fm = this.app.metadataCache.getFileCache(file)?.frontmatter as
            | Record<string, unknown>
            | undefined;
        if (!fm) return false;
        const src = fm["来源"];
        if (src === "书籍") return true;
        if (Array.isArray(src) && src.some((s) => String(s).trim() === "书籍")) return true;
        const v = fm["书籍"];
        if (Array.isArray(v)) return v.length > 0;
        return v !== undefined && v !== null && v !== "";
    }

    /** 总览里没有"当前书"，跳转时不记录上次读到哪 */
    private overviewScope(): Scope {
        return { folderPath: "", recursive: false, continuous: false, label: "", book: null };
    }

    /**
     * 未打开任何笔记时的空状态（2026-11-15 OD-03）。
     *
     * 旧版只有一句纯文字「打开一篇笔记后…也可以点顶部书名…」，而空状态下**根本没有工具栏**，
     * 「顶部书名」压根不存在 —— 用户被卡在这里，还以为收藏的书也看不了。
     * 事实上 book 模式完全不看 activeFile（见 resolveScope），所以这里直接给三条真入口：
     * 书籍总览 / 最近读的 3 本书 / 怎么把文件夹收藏成书。
     */
    private renderNoFileEmptyState(root: HTMLElement): void {
        const card = root.createDiv({ cls: "fov-empty-card" });
        card.createDiv({ cls: "fov-empty-title", text: "没有打开任何笔记" });
        card.createDiv({
            cls: "fov-empty-desc",
            text: "默认跟随当前笔记所在的文件夹。把文件夹收藏成书之后，不打开笔记也能看它的完整大纲。",
        });

        const overviewBtn = card.createEl("button", {
            // mod-cta = 主题强调色主按钮，一眼看出这是唯一的主入口（下面是书单，等权）
            cls: "fov-empty-action mod-cta",
            text: "书籍总览（全部收藏的书）",
        });
        overviewBtn.addEventListener("click", () => {
            this.overview = true;
            this.collapsedOverview.clear();
            this.persistOverviewState();
            this.refresh();
        });

        const books = (this.store?.listByRecent?.() ?? []) as any[];
        if (books.length > 0) {
            card.createDiv({ cls: "fov-empty-sub", text: "最近读的书" });
            for (const b of books.slice(0, 3)) {
                const row = card.createEl("button", { cls: "fov-empty-book" });
                row.createSpan({ cls: "fov-empty-book-name", text: String(b.name ?? "") });
                if (b.folderPath) {
                    row.createSpan({ cls: "fov-empty-book-path", text: String(b.folderPath) });
                }
                row.addEventListener("click", () => {
                    this.mode = "book";
                    this.bookId = b.id;
                    this.store?.touch?.(b.id);
                    this.refresh();
                });
            }
        } else {
            card.createDiv({
                cls: "fov-empty-hint",
                text: "书库还是空的：打开一篇笔记 → 点顶部书名 → 选「收藏当前文件夹为书」。",
            });
        }
    }

    /** 书库菜单：切换作用域 / 收藏 / 管理 */
    private openBookMenu(anchor: HTMLElement): void {
        const menu = new Menu();
        const store = this.store;
        const books = store?.listByRecent?.() ?? [];

        menu.addItem((item) =>
            item
                .setTitle("跟随当前文件")
                .setChecked(this.mode === "follow")
                .onClick(() => {
                    this.mode = "follow";
                    this.bookId = null;
                    this.refresh();
                })
        );

        if (books.length > 0) {
            menu.addSeparator();
            for (const b of books) {
                const isCurrent = this.mode === "book" && this.bookId === b.id;
                menu.addItem((item) =>
                    item
                        .setTitle(b.name)
                        .setChecked(isCurrent)
                        .onClick(() => {
                            this.mode = "book";
                            this.bookId = b.id;
                            store?.touch?.(b.id);
                            this.refresh();
                        })
                );
            }
        } else {
            menu.addSeparator();
            menu.addItem((item) => item.setTitle("（书库还是空的）").setDisabled(true));
        }

        menu.addSeparator();
        const scope = this.resolveScope();
        menu.addItem((item) =>
            item
                .setTitle(scope.book ? `取消收藏「${scope.book.name}」` : "收藏当前文件夹为书")
                .onClick(() => {
                    void this.toggleStar(scope);
                })
        );
        menu.addItem((item) =>
            item.setTitle("管理书库…").onClick(() => {
                if (!store) return;
                new FolderBookManagerModal(this.app, store).open();
            })
        );

        const r = anchor.getBoundingClientRect();
        menu.showAtPosition({ x: r.left, y: r.bottom });
    }

    /** ★ / ☆：收藏或取消收藏当前作用域对应的文件夹 */
    private async toggleStar(scope: Scope): Promise<void> {
        const store = this.store;
        if (!store) return;

        if (scope.book) {
            const name = scope.book.name;
            store.remove(scope.book.id);
            await store.saveNow();
            this.mode = "follow";
            this.bookId = null;
            new Notice(`已取消收藏「${name}」（笔记未受影响）`, NOTICE_MS.normal);
            this.refresh();
            return;
        }

        if (!scope.folderPath) return;
        const book = store.add({
            folderPath: scope.folderPath,
            recursive: scope.recursive,
        });
        await store.saveNow();
        // 收藏后立刻锁定到这本书：否则一切换笔记就跳回跟随，用户会以为没收藏上
        this.mode = "book";
        this.bookId = book.id;
        new Notice(`已收藏为书：${book.name}（可在书库菜单里重命名）`, NOTICE_MS.normal);
        this.refresh();
    }

    /**
     * 切换「连续总纲 / 按篇折叠」。与 recursive 一样按书记忆；未收藏时写全局设置作默认值。
     *
     * 切换后 DOM 结构完全不同，滚动位置必须归零——否则会停在一个毫无意义的偏移量上。
     */
    private async toggleContinuous(scope: Scope): Promise<void> {
        const next = !scope.continuous;
        if (scope.book) {
            this.store?.setContinuous?.(scope.book.id, next);
            await this.store?.saveNow?.();
        } else {
            if (!this.plugin?.settings) return;
            this.plugin.settings.folderOutlineContinuous = next;
            try {
                await this.plugin.saveSettings();
            } catch (e) {
                console.warn("[folder-outline] 保存连续总纲开关失败:", e);
            }
        }
        (this.shellScroll ?? this.contentEl).scrollTop = 0;
        this.refresh();
    }

    private async toggleRecursive(scope: Scope): Promise<void> {
        const next = !scope.recursive;
        if (scope.book) {
            // 书里记着：这本书的范围不该被全局设置或另一本书影响
            this.store?.setRecursive?.(scope.book.id, next);
            await this.store?.saveNow?.();
        } else {
            if (!this.plugin?.settings) return;
            this.plugin.settings.folderOutlineRecursive = next;
            try {
                await this.plugin.saveSettings();
            } catch (e) {
                console.warn("[folder-outline] 保存递归开关失败:", e);
            }
        }
        this.expanded.clear();
        // 切换范围后子文件夹集合完全不同，残留的折叠态会指向不存在的路径
        this.collapsedFolders.clear();
        // 下钻位置同理：这一层在当前范围里可能已经不存在了
        this.drillPath = "";
        this.refresh();
    }

    // ===== 列表 =====

    /**
     * 连续总纲：所有篇的大纲拼成**一条流**。
     *
     * 每篇一个 sticky 分节头（滚到哪都知道在哪一篇），分节头与它下面所有标题
     * 共用同一种篇色（按篇序取模 6 色）——比只看分节头更强的地方在于：
     * 滚到长篇中间、分节头早已吸顶时，靠左侧色条依然能分辨是哪一篇。
     *
     * ⚠️ 这里是唯一没有懒加载兜底的渲染路径（按篇模式是"展开才读"），
     * 所以必须受 CONTINUOUS_MAX_HEADINGS 总预算约束。
     */
    private renderContinuous(parent: HTMLElement, tree: FolderGroup<TFile>, scope: Scope): void {
        const list = parent.createDiv({ cls: "fov-list fov-continuous" });
        const ctx = { shown: 0, piece: 0 };
        this.renderContinuousGroup(list, tree, scope, ctx);

        if (ctx.shown >= CONTINUOUS_MAX_HEADINGS) {
            parent.createDiv({
                cls: "fov-tree-more",
                text: "… 还有标题未显示（这本较大，可切回「按篇」逐篇查看）",
            });
        }
    }

    /**
     * 连续总纲里递归渲染文件夹：**同一层平铺**，子文件夹头带上上一级名字（`卷一 / 精灵族谱`）。
     * 不再逐层缩进成树——连续总纲本来就要"一条流"，缩进只会把长篇的文字挤窄。
     */
    private renderContinuousGroup(
        parent: HTMLElement,
        group: FolderGroup<TFile>,
        scope: Scope,
        ctx: { shown: number; piece: number },
        prefix = ""
    ): void {
        for (const file of group.files) {
            if (ctx.shown >= CONTINUOUS_MAX_HEADINGS) return;
            this.renderContinuousFile(parent, file, scope, ctx);
        }
        for (const child of group.children) {
            const label = prefix ? `${prefix} / ${child.name}` : child.name;
            if (this.renderFolderHead(parent, child, label)) continue;
            this.renderContinuousGroup(parent, child, scope, ctx, label);
        }
    }

    /** 连续总纲里的一篇：sticky 分节头 + 它的标题树（篇色按全局篇序取模） */
    private renderContinuousFile(
        parent: HTMLElement,
        file: TFile,
        scope: Scope,
        ctx: { shown: number; piece: number }
    ): void {
        const headings = this.app.metadataCache.getFileCache(file)?.headings ?? [];
        const piece = `fov-p${(ctx.piece % PIECE_COLOR_COUNT) + 1}`;
        ctx.piece++;
        const isLastReadFile = !!scope.book?.lastFilePath && file.path === scope.book.lastFilePath;

        const head = parent.createDiv({
            cls: `fov-chapter ${piece}${file.path === this.activeFilePath ? " is-current" : ""}${
                isLastReadFile ? " is-last-read" : ""
            }`,
        });
        const headName = head.createSpan({ cls: "fov-chapter-name", text: file.basename });
        makeKeyboardActivatable(headName, `打开 ${file.basename}`);
        headName.addEventListener("click", () => {
            void this.jumpToHeading(file, 0, undefined, undefined, scope);
        });
        // 与按篇模式保持同一套标记：篇名后一个圆点表示"上次读到这里"
        if (isLastReadFile) {
            head.createSpan({
                cls: "fov-last-dot",
                text: "•",
                attr: { title: "上次读到这里", "aria-label": "上次读到这里" },
            });
        }
        head.createSpan({ cls: "fov-chapter-count", text: `${headings.length} 节` });
        const headWords = head.createSpan({ cls: "fov-words" });
        headWords.dataset.fovPath = file.path;

        if (headings.length === 0) {
            parent.createDiv({ cls: "fov-chapter-empty", text: "（这篇没有标题）" });
            return;
        }

        const body = parent.createDiv({ cls: `fov-chapter-body ${piece}` });
        const r = this.renderHeadingTree(body, file, headings, scope, isLastReadFile, "fov-ch-heading", {
            left: CONTINUOUS_MAX_HEADINGS - ctx.shown,
        }, this.editMode);
        ctx.shown += r.shown;
    }

    /**
     * 子文件夹分组头（**只用于连续总纲**）：一条可折叠的分隔条，篇数含其子孙目录。
     * 按篇模式已改为网盘式下钻（见 `renderDrill`），不再折叠子文件夹。
     * @param label 显示名（连续总纲里带上一级名字，层面平铺时仍看得出从属）
     * @returns 当前是否处于折叠态——折叠时调用方跳过内容渲染
     */
    private renderFolderHead(
        parent: HTMLElement,
        group: FolderGroup<TFile>,
        label?: string
    ): boolean {
        const collapsed = this.collapsedFolders.has(group.path);
        const head = parent.createDiv({ cls: `fov-folder${collapsed ? " is-collapsed" : ""}` });
        setIcon(head.createSpan({ cls: "fov-folder-caret" }), collapsed ? "chevron-right" : "chevron-down");
        setIcon(head.createSpan({ cls: "hd-group-ico" }), "folder");
        head.createSpan({ cls: "fov-folder-name", text: label ?? group.name });
        head.createSpan({ cls: "fov-folder-count", text: `${countGroupFiles(group)} 篇` });
        // 字数同样异步回填：分组头等于"这个子目录当一卷有多厚"，与篇行同一套口径
        const words = head.createSpan({ cls: "fov-words" });
        words.dataset.fovFolder = group.path;
        makeKeyboardActivatable(head, `${collapsed ? "展开" : "折叠"}子文件夹 ${group.name}`);
        head.addEventListener("click", () => {
            if (collapsed) this.collapsedFolders.delete(group.path);
            else this.collapsedFolders.add(group.path);
            this.refresh();
        });
        return collapsed;
    }

    /**
     * 多层级列表：网盘式下钻（2026-12-10）。
     *
     * 旧做法把子文件夹递归缩进成树：每深一层多一条竖线，到第四层文字只剩半行宽，
     * 而且一层套一层读不出"我现在在哪"。用户要的是「一次只展示当前层 + 一个子层级」：
     * 本层平铺，子文件夹是一行按钮，点它整块换层。三个问题各有答案：
     * - 怎么回去 → 左上「上一层」+ 可点的面包屑祖先
     * - 直属子节点有谁 → 「子文件夹」分区（名称 · 子夹数 · 篇数 · 字数）
     * - 直属叶子有谁 → 「笔记」分区（沿用按篇行，点开仍可看它的大纲）
     */
    private renderDrill(parent: HTMLElement, tree: FolderGroup<TFile>, scope: Scope): void {
        let chain = this.findDrillChain(tree, this.drillPath);
        if (!chain) {
            // 路径已不存在（文件夹改名 / 换书）：静默退回根层，不留一页空白
            this.drillPath = "";
            chain = [tree];
        }
        const group = chain[chain.length - 1];

        if (chain.length > 1) this.renderDrillNav(parent, chain, scope);

        if (group.children.length > 0) {
            const sec = parent.createDiv({ cls: "fov-drill-sec" });
            sec.createSpan({ cls: "fov-drill-sec-name", text: "子文件夹" });
            sec.createSpan({ cls: "fov-drill-sec-count", text: String(group.children.length) });
            for (const child of group.children) this.renderFolderRow(parent, child);
        }

        if (group.files.length > 0) {
            const sec = parent.createDiv({ cls: "fov-drill-sec" });
            sec.createSpan({ cls: "fov-drill-sec-name", text: "笔记" });
            sec.createSpan({ cls: "fov-drill-sec-count", text: String(group.files.length) });
            for (const file of group.files) this.renderFile(parent, file, scope);
        }

        if (group.children.length === 0 && group.files.length === 0) {
            parent.createDiv({ cls: "fov-empty", text: "这个文件夹下没有直属的笔记，也没有子文件夹。" });
        }
    }

    /** 从根分组到目标路径的分组链（末项即当前层）；路径不存在返回 null */
    private findDrillChain(
        root: FolderGroup<TFile>,
        path: string
    ): FolderGroup<TFile>[] | null {
        if (!path || path === root.path) return [root];
        const walk = (g: FolderGroup<TFile>): FolderGroup<TFile>[] | null => {
            if (g.path === path) return [g];
            for (const c of g.children) {
                const sub = walk(c);
                if (sub) return [g, ...sub];
            }
            return null;
        };
        return walk(root);
    }

    /** 换层：整页重绘并回到顶部（下钻等于翻页，不该继承上一层的滚动位置） */
    private drillTo(path: string): void {
        const rootPath = this.tree?.path ?? "";
        this.drillPath = path === rootPath ? "" : path;
        (this.shellScroll ?? this.contentEl).scrollTop = 0;
        this.refresh();
    }

    /** 下钻导航：左「上一层」+ 面包屑（祖先可点回跳，当前层加粗不可点） */
    private renderDrillNav(
        parent: HTMLElement,
        chain: FolderGroup<TFile>[],
        scope: Scope
    ): void {
        const nav = parent.createDiv({ cls: "fov-drill-nav" });
        const back = nav.createEl("button", {
            cls: "fov-drill-back",
            attr: { "aria-label": "返回上一层文件夹" },
        });
        setIcon(back.createSpan({ cls: "fov-drill-back-ico" }), "arrow-left");
        back.createSpan({ text: "上一层" });
        back.addEventListener("click", () => this.drillTo(chain[chain.length - 2].path));

        const crumb = nav.createDiv({ cls: "fov-crumb" });
        chain.forEach((g, i) => {
            if (i > 0) {
                const sep = crumb.createSpan({ cls: "fov-crumb-sep" });
                setIcon(sep, "chevron-right");
            }
            // 根层显示书名/作用域名（与头卡同一口径），往下才是真实文件夹名
            const label = i === 0 ? scope.label : g.name;
            if (i === chain.length - 1) {
                crumb.createSpan({ cls: "fov-crumb-cur", text: label, attr: { title: g.path } });
                return;
            }
            const a = crumb.createEl("button", {
                cls: "fov-crumb-link",
                text: label,
                attr: { title: g.path },
            });
            a.addEventListener("click", () => this.drillTo(g.path));
        });
    }

    /**
     * 直属子文件夹行：整行是一个"进入"按钮（不是折叠开关）。
     * 行底色比笔记行亮一档——一眼分得出"这是能进去的夹"与"这是篇文章"。
     */
    private renderFolderRow(parent: HTMLElement, group: FolderGroup<TFile>): void {
        const r = row(parent, { cls: "fov-drow", clickable: true, title: group.path });
        r.setAttribute("data-kind", "folder");
        makeKeyboardActivatable(r, `进入文件夹 ${group.name}`);

        setIcon(r.createSpan({ cls: "fov-drow-ico" }), "folder");

        const body = r.createDiv({ cls: "fov-drow-body" });
        body.createDiv({ cls: "fov-drow-name", text: group.name });
        const meta = body.createDiv({ cls: "fov-drow-meta" });
        if (group.children.length > 0) {
            meta.createSpan({ text: `${group.children.length} 个子文件夹` });
            meta.createSpan({ cls: "fov-drow-sep", text: "·" });
        }
        meta.createSpan({ cls: "fov-drow-count", text: `${countGroupFiles(group)} 篇` });
        // 字数异步回填：与篇行同一口径（`data-fov-folder` 由 fillFolderWordCounts 反查）
        const words = meta.createSpan({ cls: "fov-words" });
        words.dataset.fovFolder = group.path;

        setIcon(r.createSpan({ cls: "fov-drow-side" }), "chevron-right");
        r.addEventListener("click", () => this.drillTo(group.path));
    }

    /**
     * 把一篇笔记的标题渲染成**真实嵌套**的树。
     *
     * 为什么用嵌套 DOM，而不是给每行算一个 padding-left：
     * 嵌套能天然带出「每层一条引导竖线」，人眼才会把缩进读成从属关系；
     * 只给 padding 的话左侧全是空白，层级越深越像"没对齐的散字"。
     *
     * 缩进用 `computeDepths` **压缩过的深度**，不是 `level - 最浅 level`：
     * 笔记跳级（H2 的章下面直接挂 H6 的"卡片N"）时，线性换算会一步缩进 5 级，
     * 中间没有任何过渡，看着像随机缩进——这也是"六级标题很怪异"的根因。
     * 深度回退到上层时补一段上边距，让"上一块结束了"看得出来。
     *
     * @param budget 剩余可渲染条数（连续总纲是全书预算，按篇模式是单篇上限）
     */
    private renderHeadingTree(
        container: HTMLElement,
        file: TFile,
        headings: HeadingCache[],
        scope: Scope,
        isLastReadFile: boolean,
        itemClass: string,
        budget: { left: number },
        editable: boolean = false
    ): { shown: number; skipped: number } {
        const depths = computeDepths(headings.map((h) => h.level));
        // 嵌套栈：branchStack[d] = "深度 d 的标题该挂进的容器"，[0] 恒为传入的 container
        const branchStack: HTMLElement[] = [container];
        let shown = 0;
        let prevDepth = 0;

        for (let i = 0; i < headings.length; i++) {
            if (budget.left <= 0) return { shown, skipped: headings.length - shown };
            const h = headings[i];
            const depth = depths[i];

            // 回退：把栈收到目标层（多余的分支容器留在 DOM，只是不再挂新行）
            while (branchStack.length - 1 > depth) branchStack.pop();
            // 前进：逐级开出分支容器，缩进与引导线都交给 CSS
            while (branchStack.length - 1 < depth) {
                branchStack.push(
                    branchStack[branchStack.length - 1].createDiv({ cls: "fov-branch" })
                );
            }

            const line = h.position.start.line;
            const isLast =
                isLastReadFile && !!scope.book?.lastHeading && h.heading === scope.book.lastHeading;
            const item = branchStack[branchStack.length - 1].createDiv({
                cls:
                    `${itemClass} fov-level-${h.level} fov-depth-${Math.min(depth, 3)}` +
                    (isLast ? " is-last-read" : "") +
                    // 从更深处回到本层 = 上一块读完，补上边距做分组；同层连续行不加，否则整列太散
                    (depth < prevDepth ? " is-group-start" : ""),
            });
            // 行已单行截断，悬停要能看全：级别 + 完整标题（长标题常被截掉大半）
            item.title = `H${h.level} · ${h.heading || "(空标题)"}`;
            // 三个 span 必须包进一层：.fov-heading 是 -webkit-box（纵向），
            // 直接塞多个子元素会被竖着堆成好几行。包一层后内部仍是普通文本流，
            // 标题照旧能折到三行并被 clamp 截断。
            const hLine = item.createSpan({ cls: "fov-heading-line" });
            hLine.createSpan({ cls: "fov-heading-level", text: `H${h.level}` });
            hLine.createSpan({ cls: "fov-heading-text", text: h.heading || "(空标题)" });
            // 本节字数：异步回填（回填靠 data 反查，refresh 后不会写到脱离文档的旧节点）
            const hw = hLine.createSpan({ cls: "fov-heading-words" });
            hw.dataset.fovPath = file.path;
            hw.dataset.fovIdx = String(i);

            if (editable) {
                item.addClass("is-editing");
                // 结构手术台的四颗按钮：整节上移/下移、升级/降级。
                // 用按钮而非 HTML5 拖拽：侧边栏窄、移动端无拖拽，按钮才真能用（且可键盘可达）。
                const acts = hLine.createSpan({ cls: "fov-edit-acts" });
                const ops: Array<[string, "up" | "down" | "promote" | "demote"]> = [
                    ["chevron-up", "up"],
                    ["chevron-down", "down"],
                    ["chevron-right", "demote"],
                    ["chevron-right", "promote"],
                ];
                for (const [iconName, op] of ops) {
                    const btn = acts.createEl("button", { cls: "fov-edit-btn" });
                    // 升级 = 层级向左（H3→H2）：同一枚 chevron-right 旋转 180°，不另找图标名
                    if (op === "promote") btn.addClass("is-promote");
                    setIcon(btn, iconName);
                    const opName = op === "up" ? "上移" : op === "down" ? "下移" : op === "promote" ? "升级" : "降级";
                    btn.setAttribute("aria-label", `${opName}整节：${h.heading}`);
                    btn.title = `${opName}整节（含子标题与正文）：${h.heading}`;
                    btn.addEventListener("click", (e) => {
                        e.stopPropagation(); // 别触发条目的「跳转」
                        void this.applyStructureEdit(file, headings, i, op);
                    });
                }
            } else {
                makeKeyboardActivatable(item, `跳转到 ${h.heading}`);
                item.addEventListener("click", () => {
                    void this.jumpToHeading(file, line, h.heading, h.level, scope);
                });
            }

            prevDepth = depth;
            shown++;
            budget.left--;
        }
        return { shown, skipped: headings.length - shown };
    }

    /**
     * 「上次读到哪 + 继续阅读」一行。没有记录、或记录指向的文件已不在，就整行不渲染——
     * 不占侧边栏本就紧张的空间。
     */
    private renderResume(parent: HTMLElement, scope: Scope): void {
        const book = scope.book;
        if (!book?.lastFilePath) return;
        const file = this.app.vault.getAbstractFileByPath(book.lastFilePath);
        if (!(file instanceof TFile)) return;

        const where = book.lastHeading
            ? `${file.basename} · ${book.lastHeading}`
            : file.basename;

        const row = parent.createDiv({ cls: "fov-resume" });
        const text = row.createSpan({ cls: "fov-resume-text" });
        text.appendText("上次读到：");
        text.appendText(where);
        text.title = where;

        const btn = row.createEl("button", { cls: "fov-resume-btn", text: "继续阅读" });
        btn.setAttribute("aria-label", `继续阅读：${where}`);
        btn.addEventListener("click", () => {
            void this.resumeReading(scope);
        });
    }

    private async resumeReading(scope: Scope): Promise<void> {
        const book = scope.book;
        if (!book?.lastFilePath) return;
        const file = this.app.vault.getAbstractFileByPath(book.lastFilePath);
        if (!(file instanceof TFile)) {
            new Notice("上次读到的那篇已经不在了（可能被移动或改名）。", NOTICE_MS.important);
            return;
        }
        let heading = book.lastHeading;
        let line = 0;
        if (heading) {
            const found = this.findHeadingLine(file, heading);
            if (found === null) {
                // 标题被改名/删掉了：退化到篇首，至少把人送到那一篇
                heading = undefined;
            } else {
                line = found;
            }
        }
        await this.openFileAtLine(file, line, heading);
    }

    private findHeadingLine(file: TFile, heading: string): number | null {
        const hs = this.app.metadataCache.getFileCache(file)?.headings ?? [];
        const h = hs.find((x) => x.heading === heading);
        return h ? h.position.start.line : null;
    }

    /**
     * 跳转并记下「读到这儿了」。
     *
     * 只记到篇的粒度还是精确到标题，取决于调用方有没有传 heading：
     * 点篇名 = 只更新到篇（并清掉上一次的标题，否则会拿旧标题去新篇里匹配，定位到张冠李戴的位置）。
     */
    private async jumpToHeading(
        file: TFile,
        line: number,
        heading: string | undefined,
        level: number | undefined,
        scope: Scope
    ): Promise<void> {
        if (scope.book) {
            this.store?.setLastRead?.(scope.book.id, file.path, heading);
        }
        await this.openFileAtLine(file, line, heading, level);
    }

    private renderFile(parent: HTMLElement, file: TFile, scope: Scope): void {
        const isExpanded = this.expanded.has(file.path);
        const headings = this.app.metadataCache.getFileCache(file)?.headings ?? [];
        const isLastRead = !!scope.book?.lastFilePath && file.path === scope.book.lastFilePath;

        const row = parent.createDiv({
            cls: `fov-file${file.path === this.activeFilePath ? " fov-file-current" : ""}${
                isLastRead ? " is-last-read" : ""
            }`,
        });

        // 两行制（2026-10-30 用户拍板）：第一行篇名（独占一行、可换行显示全名），
        // 第二行才是「12 节 · 1945 字」。原来全挤一行，长名被压成两三行、数据还贴在上面，
        // 展开后和大纲行长得几乎一样 —— 用户说"容易被忽视"就是这个原因。
        const head = row.createDiv({ cls: "fov-file-head" });

        const arrow = head.createSpan({ cls: "fov-arrow" }); setIcon(arrow, isExpanded ? "chevron-down" : "chevron-right");
        makeKeyboardActivatable(arrow, `展开或折叠 ${file.basename}`);
        arrow.addEventListener("click", (e) => {
            e.stopPropagation();
            if (this.expanded.has(file.path)) this.expanded.delete(file.path);
            else this.expanded.add(file.path);
            this.refresh();
        });

        // 文档图标：让"文件"一眼区别于内部的纯文字大纲行
        const icon = head.createSpan({ cls: "fov-file-icon" });
        setIcon(icon, "file-text");

        const name = head.createSpan({ cls: "fov-file-name", text: file.basename });
        makeKeyboardActivatable(name, `打开 ${file.basename}`);
        name.addEventListener("click", (e) => {
            e.stopPropagation();
            void this.jumpToHeading(file, 0, undefined, undefined, scope);
        });

        if (isLastRead) {
            head.createSpan({
                cls: "fov-last-dot",
                text: "•",
                attr: { title: "上次读到这里", "aria-label": "上次读到这里" },
            });
        }

        const meta = row.createDiv({ cls: "fov-file-meta" });
        meta.createSpan({ cls: "fov-file-count", text: `${headings.length} 节` });
        meta.createSpan({ cls: "fov-file-sep", text: "·" });
        // 篇行也显示字数：不必展开就能一眼看出哪一卷厚——这正是用户要的"每个分卷的字数"
        const words = meta.createSpan({ cls: "fov-words" });
        words.dataset.fovPath = file.path;

        if (!isExpanded) return;

        const tree = parent.createDiv({ cls: "fov-tree" });
        if (headings.length === 0) {
            tree.createDiv({ cls: "fov-tree-empty", text: "（这篇笔记没有标题）" });
            return;
        }

        const r = this.renderHeadingTree(tree, file, headings, scope, isLastRead, "fov-heading", {
            left: MAX_HEADINGS_PER_FILE,
        }, this.editMode);
        if (r.skipped > 0) {
            tree.createDiv({ cls: "fov-tree-more", text: `… 还有 ${r.skipped} 项未显示` });
        }
    }

    /**
     * 打开某篇笔记并定位到指定行。
     * ⚠️ 不能直接用 `getLeaf(false)` / `getMostRecentLeaf()`：焦点在侧边栏时它可能返回本视图的
     * 叶子，openFile 会把侧边栏面板自己替换掉。故先找「已在显示该文件的 markdown 叶子」，
     * 找不到才新建标签页。
     */
    private async openFileAtLine(
        file: TFile,
        line: number,
        heading?: string,
        level?: number
    ): Promise<void> {
        try {
            let leaf = this.app.workspace
                .getLeavesOfType("markdown")
                .find((l) => (l.view as MarkdownView).file?.path === file.path);

            if (!leaf) {
                leaf = this.app.workspace.getLeaf(true);
                await leaf.openFile(file);
            }
            this.app.workspace.setActiveLeaf(leaf, { focus: true });

            const view = leaf.view as MarkdownView;
            if (view?.editor) {
                view.editor.setCursor({ line, ch: 0 });
                view.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
                return;
            }
            // 阅读模式：滚动到渲染后的对应标题
            if (!heading) return;
            const previewEl = view?.contentEl?.querySelector(".markdown-preview-view");
            if (!previewEl) return;
            const els = Array.from(previewEl.querySelectorAll("h1, h2, h3, h4, h5, h6")) as HTMLElement[];
            const target =
                (level
                    ? els.find((el) => el.tagName === `H${level}` && el.textContent?.trim() === heading)
                    : undefined) ?? els.find((el) => el.textContent?.trim() === heading);
            target?.scrollIntoView({ block: "center" });
        } catch (e) {
            console.error("[folder-outline] 打开文件失败:", e);
            new Notice("打开笔记失败，详情见控制台。");
        }
    }
}
