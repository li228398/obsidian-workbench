import { fmtWordCount } from '../../../../core/util/word-count'
/**
 * 书籍条目（右侧栏视图，2026-11-08）。
 *
 * 由来：作者汇总里的「只看书籍」把两个维度混在一张表里——作者是聚合键，
 * 书只是标题里的一个特征。用户要的是**按书看**：这本书多少字、什么时候收进来、
 * 哪些其实是收录的文章。于是单开一个视图，作者汇总回到纯作者维度。
 *
 * 与「书籍大纲 → 书籍总览」的区别：
 *   · 书籍总览是**一个文件夹 = 一本书**（folder-books.json，文件级）；
 *   · 这里是**一个大纲条目 = 一条书籍记录**（H1/H2 级，条目级），
 *     所以能按「文档 / 收录日期」分组、能逐条忽略。
 *
 * 识别口径见 book-entry.ts：显式 `短书籍：` 标记优先，书名号只作疑似。
 */
import { applyModalLanguage } from "../../../../core/ui/modal-language.ts";
import { ItemView, Menu, Modal, Notice, TFile, WorkspaceLeaf, setIcon } from "obsidian";
import {
    buildCaptureDateIndex,
    cleanBookTitle,
    classifyBookEntry,
    lookupCaptureDate,
    hasShortBookMark,
    type BookEntryKind,
    type CaptureDateIndex,
} from "./book-entry";
import type { BookEntryIgnoreStore } from "./book-entry-ignores";
import { ConfirmModal } from "./confirm-modal";
import { parseAuthorHeading } from "./author-utils";
import { buildHeaderCard, isHeadCollapsed, setHeadCollapsed } from "./header-card";
import { expandCollapseButtons } from "./expand-collapse";
import { pill } from "./design/kit";
import { mountShell } from "./design/shell";
import {
    enableListArrowNav,
    formatWordCount,
    makeKeyboardActivatable,
} from "./utils";
import { computeSectionCounts } from "./heading-count";
import type { CountMode } from "./heading-count";
import type { HeadingInfo } from "./types";
import { changelogCachePath } from "../../../../core/paths/changelog-cache.ts";

export const BOOK_ENTRY_VIEW_TYPE = "book-entry-view";

/** events.json 与「更好的仓库」同源：只读，读不到就降级。
 *  M3-44 起 01 的缓存根在插件目录 `cache/changelog/`，必须惰性取（顶层常量早于 onload）。 */
const captureEventsPath = () => changelogCachePath("events.json");

type GroupMode = "doc" | "date";
/**
 * 范围三档（2026-11-08 按真实库口径）：
 *   · books     —— 书籍（默认）：已确认 + 无作者竖杠的《》条目
 *   · marked    —— 仅已标记：只认显式「短书籍：」
 *   · everything —— 全部：连「作者 | 《书名》」这类收录文章也列出来（角标「书评/收录」）
 */
type ScopeMode = "books" | "marked" | "everything";

interface BookEntry {
    filePath: string;
    line: number;
    level: number;
    /** 标题原文（与 events.json 的 note 对齐用） */
    rawTitle: string;
    /** 显示用书名（已去掉「短书籍：」标记与书名号） */
    title: string;
    /** 是否带显式 `短书籍：` 标记（= 用户确认过这是书） */
    marked: boolean;
    /** 书籍身份：confirmed=已确认 / plain=无竖杠的《》 / review=带竖杠的收录文章 */
    kind: BookEntryKind;
    authors: string[];
    /** 收录日期 YYYY-MM-DD；undefined = 库里查不到（老条目 / 未收录） */
    date?: string;
}

interface BookGroup {
    key: string;
    label: string;
    /** 组头右侧的副标题（文档模式显示条目数，日期模式显示日期） */
    entries: BookEntry[];
}

export class BookEntryView extends ItemView {
    private plugin: any;
    private searchQuery = "";
    private groupMode: GroupMode = "doc";
    private scopeMode: ScopeMode = "books";
    private groupModeTriedLoad = false;
    private collapsedGroups: Set<string> = new Set();
    private listEl: HTMLElement | null = null;
    private refreshTimer: number | null = null;
    /** filePath → { mtime, mode, byLine }：按标题行号缓存整节字数（与作者汇总同口径） */
    private countCache: Map<
        string,
        { mtime: number; mode: CountMode; byLine: Map<number, number> }
    > = new Map();
    private readingFiles: Set<string> = new Set();
    /** events.json 收录日期索引（懒加载；读不到就是空索引） */
    private dateIndex: CaptureDateIndex | null = null;
    private loadingDates = false;
    private datesTried = false;
    /** 归一化书名 → 同名条目（仅 >1 条时才有意义，2026-11-15 OD-13） */
    private dupIndex: Map<string, BookEntry[]> = new Map();

    constructor(leaf: WorkspaceLeaf, plugin: any) {
        super(leaf);
        this.plugin = plugin;
    }

    getViewType(): string {
        return BOOK_ENTRY_VIEW_TYPE;
    }

    getDisplayText(): string {
        return "短书籍";
    }

    getIcon(): string {
        return "book-open";
    }

    async onOpen(): Promise<void> {
        enableListArrowNav(this.contentEl);
        this.loadViewPrefs();
        this.render();

        this.register(() => {
            if (this.refreshTimer) window.clearTimeout(this.refreshTimer);
        });
        const unsub = this.ignoreStore()?.onDidChange(() => this.renderList());
        if (unsub) this.register(unsub);

        // 自动刷新：标题改了 / 文件动了都要重算（含字数缓存失效）
        const scheduleRefresh = (): void => {
            if (this.refreshTimer) window.clearTimeout(this.refreshTimer);
            this.refreshTimer = window.setTimeout(() => {
                this.refreshTimer = null;
                this.render();
            }, 800);
        };
        const invalidate = (path: string): void => {
            this.countCache.delete(path);
            scheduleRefresh();
        };
        this.registerEvent(this.app.vault.on("modify", (f) => invalidate(f.path)));
        this.registerEvent(this.app.vault.on("create", (f) => invalidate(f.path)));
        this.registerEvent(this.app.vault.on("delete", (f) => this.countCache.delete(f.path)));
        this.registerEvent(
            this.app.vault.on("rename", (f, oldPath) => {
                this.countCache.delete(oldPath);
                invalidate(f.path);
            })
        );
        this.registerEvent(this.app.metadataCache.on("changed", (f) => invalidate(f.path)));

        void this.loadDates();
    }

    async onClose(): Promise<void> {
        if (this.refreshTimer) {
            window.clearTimeout(this.refreshTimer);
            this.refreshTimer = null;
        }
        this.contentEl.empty();
    }

    /** 命令/其它视图调用：重新聚合（保留筛选与折叠态）。 */
    refresh(): void {
        this.render();
    }

    /** 设置里切换字数口径后由 main 调用：缓存按口径区分，作废后重绘。 */
    updateMode(): void {
        this.countCache.clear();
        this.render();
    }

    private ignoreStore(): BookEntryIgnoreStore | null {
        return this.plugin?.bookEntryIgnores ?? null;
    }

    private currentMode(): CountMode {
        return this.plugin?.settings?.wordCountMode === "english" ? "english" : "chinese";
    }

    private basename(p: string): string {
        const name = p.split("/").pop() ?? p;
        return name.replace(/\.md$/i, "");
    }

    /** 文件名里的《中文书名》：用于「首个标题是英文别名」时改正显示名。 */
    private fileBookTitle(filePath: string): string | null {
        const m = /《([^》]+)》/.exec(this.basename(filePath));
        return m ? m[1].trim() : null;
    }

    /**
     * 2026-12-01 更正：短书籍 = 散落在别的笔记里、字数太少没单独成文件、以大纲存在的书。
     * 而「文件名本身就是《书名》」是文件级书籍（书库/书籍大纲），它的首个 H1 常常是
     * 中文文件名的英文原书名别名——这不是短书籍，必须从短书籍视图排除。
     * 只排除「文件自己的书名那一条 H1」，不排除该文件里真正提到的其它短书籍。
     */
    private isFileBookHeading(filePath: string, title: string, level: number): boolean {
        if (level !== 1) return false;
        const fileTitle = this.fileBookTitle(filePath);
        if (!fileTitle) return false;
        if (title === fileTitle) return true;
        const cjk = /[\u4e00-\u9fff]/;
        return cjk.test(fileTitle) && !cjk.test(title);
    }

    // ===== 视图偏好（组内记忆，落 settings.headCollapsed / 本文件自己的字段） =====

    private loadViewPrefs(): void {
        if (this.groupModeTriedLoad) return;
        this.groupModeTriedLoad = true;
        const s = this.plugin?.settings;
        if (!s) return;
        if (s.bookEntryGroupMode === "date") this.groupMode = "date";
        // 旧值容错：老版本只有 "all" / "marked"，"all" 的语义最接近"everything"
        if (s.bookEntryScope === "marked") this.scopeMode = "marked";
        else if (s.bookEntryScope === "everything" || s.bookEntryScope === "all")
            this.scopeMode = "everything";
        // 批次 01：折叠态跨会话记忆（原来只活在实例上，关掉侧栏重开就全展开）
        if (Array.isArray(s.bookEntryCollapsedGroups)) {
            this.collapsedGroups = new Set(s.bookEntryCollapsedGroups);
        }
    }

    /** 批次 01：折叠态落设置。只留最近 30 个组键，避免长期使用后无限增长。 */
    private saveCollapsedGroups(): void {
        const s = this.plugin?.settings;
        if (!s) return;
        s.bookEntryCollapsedGroups = Array.from(this.collapsedGroups).slice(0, 30);
        void this.plugin.saveSettings?.();
    }

    private saveViewPrefs(): void {
        const s = this.plugin?.settings;
        if (!s) return;
        s.bookEntryGroupMode = this.groupMode;
        s.bookEntryScope = this.scopeMode;
        void this.plugin.saveSettings?.();
    }

    // ===== 收录日期（跨插件只读 JOIN） =====

    private async loadDates(): Promise<void> {
        if (this.loadingDates) return;
        this.loadingDates = true;
        try {
            const adapter = this.plugin?.app?.vault?.adapter;
            if (!adapter) return;
            if (!(await adapter.exists(captureEventsPath()))) {
                this.dateIndex = { exact: new Map(), loose: new Map() };
                return;
            }
            const raw = await adapter.read(captureEventsPath());
            this.dateIndex = buildCaptureDateIndex(JSON.parse(raw));
        } catch (e) {
            // 结构不认识 / 文件正在被写 → 降级「无收录日期」，不影响其它功能
            console.warn("[book-entry] 读取 events.json 失败，按日期分组将显示「无收录日期」", e);
            this.dateIndex = { exact: new Map(), loose: new Map() };
        } finally {
            this.loadingDates = false;
            this.datesTried = true;
            this.renderList();
        }
    }

    // ===== 数据 =====

    private buildEntries(): BookEntry[] {
        const headings: HeadingInfo[] = this.plugin?.headingIndex?.getAllHeadings?.() ?? [];
        const store = this.ignoreStore();
        const out: BookEntry[] = [];
        for (const h of headings) {
            const rawTitle = h.original ?? "";
            const kind = classifyBookEntry(rawTitle);
            if (!kind) continue;
            if (this.scopeMode === "marked" && kind !== "confirmed") continue;
            if (this.scopeMode === "books" && kind === "review") continue;
            if (store && store.has(h.filePath, h.position.startLine)) continue;

            const parsed = parseAuthorHeading(rawTitle);
            const title = cleanBookTitle(parsed?.title || rawTitle);
            if (!title) continue;
            if (this.isFileBookHeading(h.filePath, title, h.level)) continue; // 文件级书名 → 不属于短书籍

            out.push({
                filePath: h.filePath,
                line: h.position.startLine,
                level: h.level,
                rawTitle,
                title,
                marked: kind === "confirmed",
                kind,
                authors: parsed?.authors ?? [],
                date: lookupCaptureDate(this.dateIndex, h.filePath, h.level, rawTitle),
            });
        }

        const q = this.searchQuery.trim().toLowerCase();
        const filtered = q
            ? out.filter(
                  (e) =>
                      e.title.toLowerCase().includes(q) ||
                      e.authors.some((a) => a.toLowerCase().includes(q)) ||
                      this.basename(e.filePath).toLowerCase().includes(q)
              )
            : out;
        return filtered;
    }

    private buildGroups(entries: BookEntry[]): BookGroup[] {
        const map = new Map<string, BookEntry[]>();
        for (const e of entries) {
            const key = this.groupMode === "date" ? (e.date ?? "无收录日期") : e.filePath;
            const arr = map.get(key) ?? [];
            arr.push(e);
            map.set(key, arr);
        }

        const groups: BookGroup[] = [];
        for (const key of Array.from(map.keys())) {
            const items = map.get(key) ?? [];
            items.sort((a, b) =>
                a.filePath === b.filePath
                    ? a.line - b.line
                    : a.filePath.localeCompare(b.filePath, "zh")
            );
            groups.push({
                key,
                label: this.groupMode === "date" ? key : this.basename(key),
                entries: items,
            });
        }

        groups.sort((a, b) => {
            if (this.groupMode === "date") {
                const aNone = a.key === "无收录日期";
                const bNone = b.key === "无收录日期";
                if (aNone !== bNone) return aNone ? 1 : -1;
                return b.key.localeCompare(a.key); // 新日期在上
            }
            return a.key.localeCompare(b.key, "zh");
        });
        return groups;
    }

    /** 字数缓存是否可用（口径一致 + mtime 未变）。 */
    private countReady(filePath: string, mode: CountMode): boolean {
        const entry = this.countCache.get(filePath);
        if (!entry || entry.mode !== mode) return false;
        const file = this.app.vault.getAbstractFileByPath(filePath);
        // mtime === 0 = 文件已不存在 / 读失败，已尝试过就不再重试
        if (!(file instanceof TFile)) return entry.mtime === 0;
        return entry.mtime === file.stat.mtime;
    }

    private async ensureCounts(groups: BookGroup[]): Promise<void> {
        const mode = this.currentMode();
        const needed = new Set<string>();
        for (const g of groups) {
            for (const e of g.entries) {
                if (!this.countReady(e.filePath, mode)) needed.add(e.filePath);
            }
        }
        if (needed.size === 0) return;

        let added = 0;
        for (const filePath of Array.from(needed)) {
            if (this.readingFiles.has(filePath)) continue;
            this.readingFiles.add(filePath);
            await this.computeCounts(filePath, mode);
            this.readingFiles.delete(filePath);
            added++;
        }
        if (added === 0) return;

        const top = this.listEl ? this.listEl.scrollTop : 0;
        this.renderList();
        if (this.listEl) this.listEl.scrollTop = top;
    }

    private async computeCounts(filePath: string, mode: CountMode): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(filePath);
        const byLine = new Map<number, number>();
        if (!(file instanceof TFile)) {
            this.countCache.set(filePath, { mtime: 0, mode, byLine });
            return;
        }
        const mtime = file.stat.mtime;
        try {
            const content = await this.app.vault.cachedRead(file);
            const rows = content.split("\n");
            const heads = (this.app.metadataCache.getFileCache(file)?.headings ?? []).map(
                (h) => ({ line: h.position.start.line, level: h.level })
            );
            for (const c of computeSectionCounts(rows, heads, mode)) {
                byLine.set(c.line, c.totalCount);
            }
        } catch (e) {
            console.warn("[book-entry] 读取字数失败：", filePath, e);
        }
        // 用读盘前的 mtime 落缓存：读完前若文件又改，下次 countReady 判定失效会重算
        this.countCache.set(filePath, { mtime, mode, byLine });
    }

    private countOf(e: BookEntry): number | undefined {
        const entry = this.countCache.get(e.filePath);
        if (!entry || entry.mode !== this.currentMode()) return undefined;
        return entry.byLine.get(e.line);
    }

    // ===== 渲染 =====

    private render(): void {
        // 通用骨架（design/shell.ts）：头卡固定不滚，列表进自己的滚动层
        this.contentEl.addClass("hd-bkeview");
        const shell = mountShell(this.contentEl, { mode: "inner" });
        const root = shell.body;
        root.empty();
        shell.head.empty();

        const entries = this.buildEntries();
        const groups = this.buildGroups(entries);

        // 统计：条数 / 已确认 / 总字数（字数异步回填）
        let totalWords = 0;
        let ready = true;
        for (const e of entries) {
            const n = this.countOf(e);
            if (n === undefined) ready = false;
            else totalWords += n;
        }
        const markedCount = entries.filter((e) => e.marked).length;
        const wordsText = ready ? formatWordCount(totalWords) || "0" : "…";
        const summary = `${entries.length} 条 · 已标记 ${markedCount} · 共 ${wordsText}`;

        const head = buildHeaderCard(shell.head, {
            title: "短书籍",
            icon: "book-open",
            card: true,
            summary: {
                text: summary,
                title: "条目级书籍：一个大纲标题算一条（不是一篇文件）。按收录日期分组时取 events.json 的最早收录日。",
            },
            collapsed: isHeadCollapsed(this.plugin, "book-entry"),
            onToggleCollapsed: (c) => setHeadCollapsed(this.plugin, "book-entry", c),
            // 批38：搜索从卡体工具行提升为卡片固定一行，随卡片一起收起
            search: {
                placeholder: "搜索书名 / 作者 / 文档",
                value: this.searchQuery,
                title: "搜索书名 / 作者 / 文档（Esc 清空）",
                onChange: (v) => {
                    this.searchQuery = v;
                    this.renderList();
                },
            },
            // 2026-12-03 定稿：两颗固定语义（向外=展开 / 向内=折叠），不许回退到「⋯」菜单
            buttons: [
                ...expandCollapseButtons({
                    canExpand: this.collapsedGroups.size > 0,
                    canCollapse: groups.length > 0 && this.collapsedGroups.size < groups.length,
                    onExpand: () => {
                        this.collapsedGroups.clear();
                        this.saveCollapsedGroups();
                        this.renderList();
                    },
                    onCollapse: () => {
                        for (const g of groups) this.collapsedGroups.add(g.key);
                        this.saveCollapsedGroups();
                        this.renderList();
                    },
                }),
            ],
            // 批次 01：卡头「⋯」只留视图级开关（范围 / 忽略管理）
            more: [
                {
                    label: "只看已标记（短书籍：）",
                    checked: this.scopeMode === "marked",
                    group: "scope",
                    onClick: () => {
                        this.scopeMode = this.scopeMode === "marked" ? "books" : "marked";
                        this.saveViewPrefs();
                        this.render();
                    },
                },
                {
                    label: "也显示书评/收录条目",
                    checked: this.scopeMode === "everything",
                    group: "scope",
                    onClick: () => {
                        this.scopeMode = this.scopeMode === "everything" ? "books" : "everything";
                        this.saveViewPrefs();
                        this.render();
                    },
                },

                {
                    label: `管理已忽略（${this.ignoreStore()?.size ?? 0}）`,
                    group: "ignore",
                    onClick: () => this.openIgnoreManager(),
                },
            ],
            buildBody: (body) => {
                const row = body.createDiv({ cls: "hd-bke-toolbar" });

                const selRow = row.createDiv({ cls: "hd-bke-selrow" });
                const groupWrap = selRow.createSpan({ cls: "hd-select" });
                const groupSel = groupWrap.createEl("select", {
                    cls: "hd-bke-select",
                    attr: { "aria-label": "分组方式" },
                }) as HTMLSelectElement;
                groupSel.createEl("option", { text: "按文档", value: "doc" });
                groupSel.createEl("option", { text: "按收录日期", value: "date" });
                groupSel.value = this.groupMode;
                groupSel.addEventListener("change", () => {
                    this.groupMode = groupSel.value === "date" ? "date" : "doc";
                    this.saveViewPrefs();
                    this.collapsedGroups.clear();
                    this.saveCollapsedGroups();
                    this.render();
                });

                const scopeWrap = selRow.createSpan({ cls: "hd-select" });
                const scopeSel = scopeWrap.createEl("select", {
                    cls: "hd-bke-select",
                    attr: { "aria-label": "范围" },
                }) as HTMLSelectElement;
                scopeSel.createEl("option", { text: "书籍（默认）", value: "books" });
                scopeSel.createEl("option", { text: "仅已标记", value: "marked" });
                scopeSel.createEl("option", { text: "全部（含书评）", value: "everything" });
                scopeSel.value = this.scopeMode;
                scopeSel.addEventListener("change", () => {
                    const v = scopeSel.value;
                    this.scopeMode =
                        v === "marked" ? "marked" : v === "everything" ? "everything" : "books";
                    this.saveViewPrefs();
                    this.render();
                });
            },
        });

        this.listEl = root.createDiv({ cls: "hd-bke-list" });

        // 收录日期还在读：先渲染列表（日期模式会显示「无收录日期」），读完自动重绘
        if (!this.datesTried && !this.loadingDates) void this.loadDates();

        head.setSummary(summary);
        this.renderList();
        void this.ensureCounts(groups);
    }

    private renderList(): void {
        const list = this.listEl;
        if (!list) return;
        list.empty();

        const entries = this.buildEntries();
        const groups = this.buildGroups(entries);
        // 2026-11-15 OD-13：同名索引 —— 同一本书出现多条（读书笔记导出后文件名与首个 H1 都是书名）
        this.dupIndex = this.buildDupIndex(entries);

        if (groups.length === 0) {
            const empty = list.createDiv({ cls: "hd-bke-empty" });
            empty.createEl("div", {
                text: this.scopeMode === "marked" ? "没有带「短书籍：」标记的条目。" : "没有可收录的短书籍。",
            });
            empty.createEl("div", {
                cls: "hd-bke-empty-tip",
                text:
                    "识别口径：带「短书籍：」= 已确认；无作者竖杠的《书名》= 微信读书导出的短书籍；\n" +
                    "「作者 | 《书名》」= 收录的书评 / 文章，默认不列（可在「⋯」里打开）。\n" +
                    "给真书加显式标记即可被精确识别：\n" +
                    "  ## 作者 | 短书籍：书名\n" +
                    "  ## 《短书籍：书名》\n" +
                    "  ## 短书籍：书名",
            });
            return;
        }

        for (const g of groups) {
            const collapsed = this.collapsedGroups.has(g.key);
            const card = list.createDiv({ cls: "hd-bke-group" });

            const head = card.createDiv({ cls: "hd-bke-grouphead" });
            setIcon(head.createSpan({ cls: "hd-bke-caret" }), collapsed ? "chevron-right" : "chevron-down");
            setIcon(
                head.createSpan({ cls: "hd-group-ico" }),
                this.groupMode === "date" ? "calendar" : "file-text"
            );
            head.createSpan({
                cls: "hd-bke-groupname",
                text: g.label,
            });
            head.createSpan({ cls: "hd-bke-groupcount", text: `${g.entries.length} 条` });
            if (this.groupMode === "doc") {
                head.title = g.key;
            } else if (this.groupMode === "date") {
                // 2026-11-15 OD-13：用户问「收录时间是什么、怎么来的」——
                // 日期模式下组头就是收录日期，这里把口径直接写在悬浮提示里。
                head.title =
                    g.key === "无收录日期"
                        ? "读不到收录日期：更好的仓库（vault-changelog）的 .repo-dashboard/events.json 里没有这条记录。" +
                          "未装 / 未启用该插件、或标题后来改过名，都会落到这里（本插件只读它的数据，不写）。"
                        : `收录日期 ${g.key}：更好的仓库记录这条标题最早出现的那一天（跨插件只读，不占本插件空间）。`;
            }
            head.setAttribute("aria-expanded", String(!collapsed));
            makeKeyboardActivatable(
                head,
                `${collapsed ? "展开" : "折叠"}「${g.label}」`
            );
            head.addEventListener("click", () => {
                if (this.collapsedGroups.has(g.key)) this.collapsedGroups.delete(g.key);
                else this.collapsedGroups.add(g.key);
                this.saveCollapsedGroups();
                this.renderList();
            });

            if (collapsed) continue;

            const rows = card.createDiv({ cls: "hd-bke-rows" });
            for (const e of g.entries) {
                const row = rows.createDiv({ cls: "hd-bke-row" });
                const main = row.createDiv({ cls: "hd-bke-main" });
                const title = main.createSpan({ cls: "hd-bke-title", text: e.title });
                title.title = e.title;
                // 批46：徽标不再占右侧一整列（那会吃掉近半行标题），改成跟在元信息同一行
                const meta = main.createDiv({ cls: "hd-bke-meta" });

                // 副行只说一件事：出处 + 字数（文档模式下组头已是文件名，改说行号）
                const n = this.countOf(e);
                const wordsText = n === undefined ? "…" : formatWordCount(n) || "0";
                const where =
                    this.groupMode === "date"
                        ? this.basename(e.filePath)
                        : `第 ${e.line + 1} 行`;
                const sub = meta.createSpan({
                    cls: "hd-bke-sub",
                    text: `${where} · ${wordsText}`,
                });
                sub.title =
                    n === undefined
                        ? "正在统计字数…"
                        : `整节 ${fmtWordCount(n)} 字（含子章节）`;

                const slot = meta.createSpan({ cls: "hd-bke-slot" });

                // 同一行只留一个胶囊：同名（可点）> 书评/收录 > 未标记 > 已标记
                const same = this.dupIndex.get(BookEntryView.dupKey(e.title)) ?? [];
                if (same.length > 1) {
                    // 同名多条（2026-11-15 OD-13）：读书笔记导出后「文件名」和「首个标题」都是书名，
                    // 同一本书就会重复冒出。点角标由用户指认保留哪条，其余进忽略清单（可撤销）。
                    // 批44：四枚徽标改调 kit.pill()（原来手写 "hd-pill" + data-tone，B10 一直报）
                    const dup = pill(slot, {
                        text: `同名 ${same.length} 条`,
                        tone: "dup",
                        cls: "hd-bke-badge is-dup",
                        title: "同一书名在库里出现多条（常见于导出的读书笔记）——点这里只保留一条，其余忽略",
                        ariaLabel: `处理同名 ${same.length} 条`,
                    });
                    makeKeyboardActivatable(dup, `处理同名 ${same.length} 条`);
                    dup.addEventListener("click", (ev: MouseEvent) => {
                        ev.stopPropagation();
                        this.openDupMenu(dup, e, same);
                    });
                } else if (e.kind === "review") {
                    pill(slot, {
                        text: "书评/收录",
                        cls: "hd-bke-badge is-review",
                        title: "标题带作者竖杠 —— 多半是收录的文章 / 书评，不是书。点右侧「忽略」可移出本视图。",
                    });
                } else if (e.kind === "confirmed") {
                    pill(slot, {
                        text: "已标记",
                        tone: "ok",
                        cls: "hd-bke-badge",
                        title: "带「短书籍：」标记，已确认为书。",
                    });
                } else {
                    pill(slot, {
                        text: "未标记",
                        tone: "faint",
                        cls: "hd-bke-badge",
                        title: "无作者竖杠的书名号条目（多半是微信读书导出的短书籍）。补上「短书籍：」即算已确认。",
                    });
                }

                const ignore = row.createSpan({ cls: "hd-bke-ignore", text: "忽略" });
                ignore.title = "不是书（收录文章 / 书评等）→ 移出本视图，可在「管理已忽略」撤销";
                makeKeyboardActivatable(ignore, `忽略「${e.title}」`);
                ignore.addEventListener("click", (ev: MouseEvent) => {
                    ev.stopPropagation();
                    this.ignoreStore()?.add(e.filePath, e.line, e.title);
                });

                row.title = `${e.filePath} · 第 ${e.line + 1} 行`;
                makeKeyboardActivatable(row, `跳转到「${e.title}」`);
                row.addEventListener("click", () => {
                    void this.plugin.jumpToHeading?.(e.filePath, e.line);
                });
            }
        }
    }

    /** 归一化书名：去空白 + 小写，用于认「同一本书出现多条」 */
    private static dupKey(title: string): string {
        return title.replace(/\s+/g, "").toLowerCase();
    }

    private buildDupIndex(entries: BookEntry[]): Map<string, BookEntry[]> {
        const map = new Map<string, BookEntry[]>();
        for (const e of entries) {
            const k = BookEntryView.dupKey(e.title);
            const arr = map.get(k) ?? [];
            arr.push(e);
            map.set(k, arr);
        }
        return map;
    }

    /**
     * 同名条目的处置菜单（2026-11-15 OD-13）。
     *
     * 不自动挑一条删掉 —— 用户抱怨的正是"误判"，让插件猜哪条是书只会再来一次误判。
     * 这里把 N 条并排列出来（文件名 + 行号），由他指认保留哪条，其余进忽略清单（可撤销）。
     */
    private openDupMenu(anchor: HTMLElement, keep: BookEntry, same: BookEntry[]): void {
        const menu = new Menu();
        // 头部一行说明「点的是哪本书的哪一条」——同名条目菜单里所有项长得一样，
        // 不写清楚用户不知道"保留这条"指的是哪条。
        menu.addItem((i) =>
            i.setTitle(`《${keep.title}》同名 ${same.length} 条，保留：${this.basename(keep.filePath)} · 第 ${keep.line + 1} 行`)
                .setIcon("info")
                .setDisabled(true)
        );
        menu.addSeparator();
        menu.addItem((i) =>
            i.setTitle(`保留这条，忽略其余 ${same.length - 1} 条`)
                .setIcon("check")
                .onClick(() => this.mergeSameTitle(keep, same))
        );
        menu.addSeparator();
        for (const o of same) {
            if (o.filePath === keep.filePath && o.line === keep.line) continue;
            const where =
                o.filePath === keep.filePath
                    ? `同一文件第 ${o.line + 1} 行`
                    : `${this.basename(o.filePath)} · 第 ${o.line + 1} 行`;
            menu.addItem((i) =>
                i.setTitle(`只忽略：${where}`)
                    .setIcon("eye-off")
                    .onClick(() => {
                        this.ignoreStore()?.add(o.filePath, o.line, o.title);
                        new Notice(`已忽略 1 条（可在头部「⋯ → 管理已忽略」撤销）`);
                    })
            );
        }
        const r = anchor.getBoundingClientRect();
        menu.showAtPosition({ x: r.left, y: r.bottom });
    }

    private mergeSameTitle(keep: BookEntry, same: BookEntry[]): void {
        const others = same.filter((o) => !(o.filePath === keep.filePath && o.line === keep.line));
        if (others.length === 0) return;
        new ConfirmModal(
            this.app,
            "合并同名条目",
            `保留「${this.basename(keep.filePath)} · 第 ${keep.line + 1} 行」，` +
                `把另外 ${others.length} 条加入忽略清单（可撤销，不影响笔记原文）。`,
            "保留这条",
            false,
            () => {
                const store = this.ignoreStore();
                if (!store) return;
                for (const o of others) store.add(o.filePath, o.line, o.title);
                new Notice(`已忽略 ${others.length} 条同名条目（可在头部「⋯ → 管理已忽略」撤销）`);
            },
            undefined,
            "这是可撤销的：头部「⋯ → 管理已忽略」里能逐条放回，笔记原文不受影响。"
        ).open();
    }

    private openIgnoreManager(): void {
        const store = this.ignoreStore();
        if (!store) return;
        new BookEntryIgnoreModal(this.app, store, () => this.renderList()).open();
    }
}

/** 管理已忽略的条目（撤销 = 放回视图）。 */
class BookEntryIgnoreModal extends Modal {
    private store: BookEntryIgnoreStore;
    private onChanged: () => void;

    constructor(app: any, store: BookEntryIgnoreStore, onChanged: () => void) {
        super(app);
        this.store = store;
        this.onChanged = onChanged;
    }

    onOpen(): void { applyModalLanguage(this, { size: "md" }); this.renderBody(); }

    private renderBody(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass("hd-bke-ignore-modal");
        contentEl.createEl("h2", { text: "已忽略的短书籍" });
        contentEl.createEl("p", {
            cls: "hd-bke-ignore-hint",
            text: "按「文件 + 行号」记录，撤销后立刻回到短书籍视图。上方插入/删除行会让旧记录失效，重新点一次「忽略」即可。",
        });

        const items = this.store.list();
        if (items.length === 0) {
            contentEl.createDiv({ cls: "hd-bke-empty", text: "还没有忽略任何条目。" });
            return;
        }

        const list = contentEl.createDiv({ cls: "hd-bke-ignore-list" });
        for (const it of items.slice().sort((a, b) => b.ignoredAt - a.ignoredAt)) {
            const row = list.createDiv({ cls: "hd-bke-ignore-row" });
            row.createSpan({ cls: "hd-bke-ignore-title", text: it.title || "(无标题)" });
            row.createSpan({ cls: "hd-bke-ignore-file", text: `${it.filePath} · 第 ${it.line + 1} 行` });
            const btn = row.createEl("button", { cls: "hd-bke-ignore-undo", text: "撤销" });
            btn.addEventListener("click", () => {
                this.store.remove(it.key);
                this.onChanged();
                this.renderBody();
            });
        }
    }

    onClose(): void {
        this.contentEl.empty();
    }
}
