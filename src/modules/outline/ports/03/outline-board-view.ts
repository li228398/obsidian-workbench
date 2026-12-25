import { fmtWordCount } from '../../../../core/util/word-count'
/**
 * 全库大纲看板（标签页视图）。
 *
 * 定位：第一个「全库质量总览」视图。已有视图分别盯当前文档 / 当前文件夹 /
 * 重复项 / 链接 / 作者 / 书籍条目，没有一处回答「全库大纲整体怎么样」。
 *
 * 数据：`metadataCache` 的 headings（原始 H1–H6，零额外读盘）+
 * `headingIndex.getAllDomainH1s()`（领域容器，缓存里已有，不必再读文件）。
 * 评分直接从标题原文的「（★N）」解析，不依赖任何评分存储。
 *
 * 布局（2026-11-11 用户要求）：**模块卡一律竖排，一行一张**，不做两列并排；
 * 顶部四张是「数据卡 / 统计格」，单行不换行、窄了横向滚动 —— 与模块卡不是一回事。
 * 数字独占一行、★5–6 档位单独做角标，避免「★5–6 0」被扫成「6 0」。
 * 字数分布 / 年代分布**不做**（要读正文或新开缓存，与本视图「零额外 IO」的前提冲突）。
 * 结构体检也只报「光看大纲结构就能确定」的四类问题，不做单篇深度体检（那个要读正文）。
 *
 * 已知取舍：领域名依赖 `.repo-dashboard/domains.json`，读不到时按 id 显示，
 * 绝不把「未归领域」误标成已停用（与 author-summary-view 一致）。
 */
import { ItemView, Menu, Notice, WorkspaceLeaf, TFile, setIcon } from "obsidian";
import { domainNameOf, loadDomainRegistry, type RegistryMap } from "./domain-registry";
import { changelogCachePath } from "../../../../core/paths/changelog-cache.ts";
import type { WordIndexSnapshot } from "../../../../core/data/word-index.ts";
import { longestHeadings } from "../../../../core/data/headings.ts";
import {
    STRUCTURE_LABELS,
    buildBoardStats,
    buildDocHighlights,
    buildStructureStats,
    fileLabel,
    rankLinkIssues,
    scoreCoveragePct,
    searchHeadings,
    summarizeLinkIssues,
    type BoardHeading,
    type BoardStats,
    type DocHighlight,
    type DomainBreakdown,
    type LinkHealthSummary,
    type StructureIssue,
    type StructureStats,
} from "./outline-board-data";
import { buildHeaderCard, isHeadCollapsed, setHeadCollapsed } from "./header-card";
import { HEALTH_CENTER_VIEW_TYPE } from "./health-center-view";
import { LINK_CHECKUP_VIEW_TYPE } from "./link-checkup-view";
import { scanHeadingLinks, type LinkIssue } from "./link-health-scan";
import { isExcludedMark, parseScoreMark, stripScoreMark } from "./section-score-markup";
import { readOutlineAttr } from "./outline-attr-model";
import { setHeadingScore, toggleHeadingIrrelevant } from "./outline-attr-writer";
import { getOutlineAttrsStore, type OutlineAttrsStore } from "./outline-attrs-store";
import {
    getOutlineAttr,
    matchesOutlineAttr,
    OUTLINE_ATTR_KINDS,
    OUTLINE_ATTR_STATUSES,
    type OutlineAttrFilter,
} from "./outline-attrs";
import { promptText } from "./bookmark-view";
import { badge, card, emptyState, statStrip } from "./design/kit";
import { swallow } from './swallow'

export const OUTLINE_BOARD_VIEW_TYPE = "outline-board-view";

/** 索引落盘 + 元数据解析有延迟，防抖覆盖它，避免每敲一字重算 */
const REFRESH_DEBOUNCE_MS = 800;
const LEVEL_OPTIONS: Array<{ level: number; label: string }> = [
    { level: 1, label: "H1" },
    { level: 2, label: "H2" },
    { level: 3, label: "H3" },
    { level: 4, label: "H4+" },
];
/** 卡片里最多列这么多条，避免一次渲染几千个 DOM */
const LIST_LIMIT = 40;
/** 高分文档最多列几篇（只展示高分，不刷屏） */
const DOC_LIMIT = 12;
/** 增量图看最近多少天 */
const CADENCE_DAYS = 15;
/** events.json 里一条「大纲收录」事件（只读更好的仓库写的文件） */
type CadenceEntry = { date: string; title: string; path: string };

/**
 * 模块卡注册表（2026-11-15 OD-14 增强）。
 *
 * 为什么要一张表：卡片有了「折叠记忆 + 顺序可调 + 空卡不渲染」三件事之后，
 * 顺序、默认折叠态、能否折叠都变成数据，散在各处必然漂移。
 * `key` 同时是 DOM 上的 `data-board-key`（数据卡跳转用）和落盘键（`board:<key>`）。
 */
/**
 * 261202 BI 打磨（信息优先 / 结构清晰）：
 * 主线数据排最前——① 最近增量（竖柱）② 下钻结果（紧贴触发它的图，不再排到倒数第二）
 * ③ 评分分布 ④ 高分文档。诊断类（结构 / 链接）与长尾榜单一律默认折叠，
 * 避免一进看板就是十几条横条（信息过载）。
 */
const BOARD_CARDS: Array<{ key: string; defaultCollapsed: boolean; collapsible: boolean }> = [
    { key: "cadence", defaultCollapsed: false, collapsible: true },
    // 下钻结果卡：紧跟主线图表，点柱子后结果就在眼前，不用滚到看板底部
    { key: "drill", defaultCollapsed: false, collapsible: true },
    { key: "score", defaultCollapsed: false, collapsible: true },
    { key: "docs", defaultCollapsed: false, collapsible: true },
    // 2026-12-17：全库字数概览（原独立「大纲字数统计」视图并入，默认折叠，不抢主线）
    { key: "wordcount", defaultCollapsed: true, collapsible: true },
    { key: "levels", defaultCollapsed: true, collapsible: true },
    { key: "domain", defaultCollapsed: true, collapsible: true },
    { key: "domain-rank", defaultCollapsed: true, collapsible: true },
    { key: "high", defaultCollapsed: true, collapsible: true },
    { key: "low", defaultCollapsed: true, collapsible: true },
    { key: "structure", defaultCollapsed: true, collapsible: true },
    { key: "links", defaultCollapsed: true, collapsible: true },
    { key: "unscored", defaultCollapsed: true, collapsible: true },
    // 检索是工具不是数据：永远展开、不可折叠，也排在最后
    { key: "search", defaultCollapsed: false, collapsible: false },
];

/** 261202 顺序迁移：老配置若仍是旧默认顺序，静默换成新主线顺序（用户自定义过的保留）。 */
const LEGACY_CARD_ORDER = [
    "score", "docs", "cadence", "high", "low", "structure", "links", "levels",
    "domain", "domain-rank", "drill", "unscored", "search",
];

/** 条形下钻的目标（2026-11-15 OD-14 ②）：点一下就看到那批章节，不用自己去筛 */
type BoardDrill =
    | { kind: "score"; score: number }
    | { kind: "unscored" }
    | { kind: "excluded" }
    | { kind: "level"; level: number }
    | { kind: "date"; date: string };

export class OutlineBoardView extends ItemView {
    private plugin: any;
    /** H4+ 用一个哨兵值 4 表示「≥4」 */
    private levels = new Set<number>([1, 2, 3]);
    /** 列表聚焦（2026-12-22）：收起头部卡/下一步/字数概览等，只留看板卡片与上沿轻量条。 */
    private listFocus = false;
    private timer: number | null = null;
    private registry: RegistryMap = new Map();
    private registryTried = false;
    /** 检索框内容：放在视图字段里，元数据刷新重绘后不至于丢 */
    private query = "";
    /** 结构明细是否展开（重绘后保留） */
    private structureOpen = false;
    /** 标题链接明细是否展开 */
    private linkOpen = false;
    /** 领域评分榜的排序口径 */
    private domainRank: "avg" | "unscored" = "avg";
    /** 标题链接扫描结果：只在元数据变化时重算，切等级筛选不重复全库扫 */
    private linkScan: { issues: LinkIssue[]; anchorLinkCount: number; fileCount: number } | null = null;
    /** 只刷新检索结果容器，避免整页重绘导致输入框失焦 */
    private searchListEl: HTMLElement | null = null;
    /** 本次重绘用的大纲快照（检索结果的局部刷新要用） */
    private currentHeadings: BoardHeading[] = [];
    /** 大纲属性 P1（2026-12-24）：sidecar 属性存储（类型/主题/状态）与筛选条件 */
    private attrStore: OutlineAttrsStore | null = null;
    private attrFilter: OutlineAttrFilter = {};
    /** 条形下钻（OD-14 ②）：点评分/等级条形 → 就地列出那批章节；null = 未下钻 */
    private drill: BoardDrill | null = null;
    /** 近 15 天大纲增量（来自 .repo-dashboard/events.json，读不到就空） */
    private cadence: CadenceEntry[] = [];
    /** 全库字数快照（原「大纲字数统计」视图的数据，按需懒取） */
    private wordSnap: WordIndexSnapshot | null = null;
    private wordLoading = false;
    private wordFailed = false;

    constructor(leaf: WorkspaceLeaf, plugin: any) {
        super(leaf);
        this.plugin = plugin;
    }

    getViewType(): string {
        return OUTLINE_BOARD_VIEW_TYPE;
    }

    getDisplayText(): string {
        return "大纲看板";
    }

    getIcon(): string {
        return "layout-dashboard";
    }

    async onOpen(): Promise<void> {
        void this.loadRegistry();
        void this.loadCadence();
        // P1：懒加载 sidecar 属性表，加载完成再重绘一次（首屏不等 IO）
        void this.ensureAttrStore().then(() => {
            // 视图可能已被关闭/切换：只在仍挂载时重绘，避免对脱离 DOM 的视图白跑
            if (this.attrStore && this.contentEl.isConnected) this.render();
        });
        this.render();
        // N3：旧头部卡已废（它在 render() 之后 append，会掉到页面最底部），标题改由新头卡承担。
        // 任一文件元数据变化 → 防抖重算（评分写了标题也会走到这里）
        this.registerEvent(this.app.metadataCache.on("changed", () => this.schedule()));
        this.registerEvent(this.app.vault.on("delete", () => this.schedule()));
        this.registerEvent(this.app.vault.on("rename", () => this.schedule()));
    }

    async onClose(): Promise<void> {
        if (this.timer !== null) window.clearTimeout(this.timer);
        this.timer = null;
        this.linkScan = null;
        this.searchListEl = null;
    }

    /** 只读更好的仓库的 events.json；失败降级「没有增量图」，不影响其它模块。 */
    private async loadCadence(): Promise<void> {
        try {
            const adapter = this.plugin?.app?.vault?.adapter;
            // M3-44：01 的缓存根已搬进插件目录 `cache/changelog/`，惰性取（顶层常量早于 onload）
            const p = changelogCachePath("events.json");
            if (!adapter || !(await adapter.exists(p))) return;
            const parsed = JSON.parse(await adapter.read(p));
            const rows = Array.isArray(parsed) ? parsed : (parsed?.events ?? []);
            this.cadence = (Array.isArray(rows) ? rows : [])
                .filter(
                    (e: any) =>
                        e &&
                        typeof e.date === "string" &&
                        /^\d{4}-\d{2}-\d{2}/.test(e.date) &&
                        typeof e.note === "string" &&
                        e.note.trim() &&
                        e.status !== "ignored",
                )
                .map((e: any) => ({
                    date: String(e.date).slice(0, 10),
                    title: String(e.note).trim(),
                    path: Array.isArray(e.paths) ? String(e.paths[0] ?? "") : "",
                }));
        } catch {
            this.cadence = [];
        }
        this.render();
    }

    private async loadRegistry(): Promise<void> {
        if (this.registryTried) return;
        this.registryTried = true;
        try {
            this.registry = await loadDomainRegistry(this.app.vault.adapter);
            this.render();
        } catch (e) {
          /* 读不到词表就按 id 显示，不影响其余卡片 */
          swallow('outline-board-view:silent', e)
        }
    }

    private schedule(): void {
        if (this.timer !== null) window.clearTimeout(this.timer);
        this.timer = window.setTimeout(() => {
            this.timer = null;
            // 元数据变了，标题链接结果必须重算；切等级筛选则复用（链接与等级无关）
            this.linkScan = null;
            this.render();
        }, REFRESH_DEBOUNCE_MS);
    }

    /** 遍历 metadataCache，拿到原始 H1–H6（含 H4+ 与短标题） */
    private collect(): BoardHeading[] {
        const out: BoardHeading[] = [];
        for (const f of this.app.vault.getMarkdownFiles()) {
            const cache = this.app.metadataCache.getFileCache(f);
            for (const h of cache?.headings ?? []) {
                out.push({
                    filePath: f.path,
                    line: h.position.start.line,
                    level: h.level,
                    title: h.heading,
                });
            }
        }
        return out;
    }

    /** 合成口径：H4+ 那一档要匹配 4/5/6 */
    private filterLevels(headings: BoardHeading[]): BoardHeading[] {
        if (this.levels.size === 0) return headings;
        return headings.filter((h) =>
            this.levels.has(4) && h.level >= 4 ? true : this.levels.has(h.level)
        );
    }

    private async ensureAttrStore(): Promise<OutlineAttrsStore | null> {
        const manifest = this.plugin?.manifest;
        if (!manifest) return null;
        if (!this.attrStore) {
            this.attrStore = getOutlineAttrsStore(this.app, manifest);
            await this.attrStore.load();
        }
        return this.attrStore;
    }

    /** 本轮渲染预计算的标题出现序号（文件+行号 → nth），避免每行重复 collect 与他对象比较失效 */
    private nthByHeading = new Map<string, number>();

    private headingKey(h: BoardHeading): string {
        return `${h.filePath}\u0000${h.line}`;
    }

    private rebuildNthCache(all: BoardHeading[]): void {
        const counts = new Map<string, number>();
        this.nthByHeading.clear();
        for (const x of all) {
            const k = `${x.filePath}\u0000${stripScoreMark(x.title)}`;
            const n = (counts.get(k) ?? 0) + 1;
            counts.set(k, n);
            this.nthByHeading.set(this.headingKey(x), n);
        }
    }

    /** 标题在当前快照里的出现序号（1 基，与 P1 键同源；命中本轮缓存则 O(1)） */
    private nthOfHeading(h: BoardHeading, all?: BoardHeading[]): number {
        const cached = this.nthByHeading.get(this.headingKey(h));
        if (cached) return cached;
        let n = 0;
        const list = all ?? this.currentHeadings;
        for (const x of list) {
            if (x.filePath === h.filePath && stripScoreMark(x.title) === stripScoreMark(h.title)) {
                n++;
                if (x.line === h.line) return n;
            }
        }
        return 1;
    }

    /** 属性筛选是否生效 */
    private attrFilterActive(): boolean {
        return !!(this.attrFilter.kind || this.attrFilter.topic || this.attrFilter.status || this.attrFilter.any);
    }

    /** 应用 P1 属性筛选（保持等级筛选后的顺序） */
    private applyAttrFilter(headings: BoardHeading[]): BoardHeading[] {
        if (!this.attrFilterActive()) return headings;
        const store = this.attrStore;
        if (!store) return headings;
        const data = store.getData();
        return headings.filter((h) => {
            const rec = getOutlineAttr(data, h.filePath, h.title, this.nthOfHeading(h));
            return matchesOutlineAttr(rec, this.attrFilter);
        });
    }

    private render(): void {
        const root = this.contentEl;
        // 元数据刷新/筛选切换会整页重绘；保留原滚动位置，避免长列表被拉回顶部
        const keepScrollTop = root.scrollTop;
        // 元数据刷新会整页重绘；若用户正在检索框里打字，重建后把焦点还回去
        const searchHadFocus = root.querySelector(".hdd-board-search-input") === document.activeElement;
        root.empty();
        root.addClass("hdd-board");
        root.toggleClass("is-list-focus", this.listFocus);

        // 批36：原本这里手拼一套 hdd-board-head/mark/id/title/sub，
        // 和体检中心各写一份同构 DOM。现在统一走 buildHeaderCard 的 hero 档。
        const headCard = buildHeaderCard(root, {
            layout: "hero",
            icon: "layout-dashboard",
            title: "大纲看板",
            summary: { text: "" },
            // 2026-12-22 P1：头卡可收起（261222 问题六：看板头部占位大、列表区小）
            collapsed: isHeadCollapsed(this.plugin, "outlineBoard"),
            onToggleCollapsed: (c) => setHeadCollapsed(this.plugin, "outlineBoard", c),
            buildActions: (acts) => {
                const filters = acts.createDiv({ cls: "hdd-board-filters" });
                for (const opt of LEVEL_OPTIONS) {
                    const on = this.levels.has(opt.level);
                    const chip = filters.createEl("button", {
                        text: opt.label,
                        cls: "hdd-board-chip" + (on ? " is-on" : ""),
                        attr: { "aria-pressed": on ? "true" : "false" },
                    });
                    chip.addEventListener("click", () => {
                        if (this.levels.has(opt.level)) this.levels.delete(opt.level);
                        else this.levels.add(opt.level);
                        this.render();
                    });
                }
                // 2026-12-23 增强：等级被改窄后一键回到默认 H1–H3，避免逐个勾回。
                const isDefaultLevels =
                    this.levels.size === 3 && [1, 2, 3].every((lv) => this.levels.has(lv));
                if (!isDefaultLevels) {
                    const reset = filters.createEl("button", {
                        text: "重置等级",
                        cls: "hdd-board-chip hdd-board-chip-reset",
                        attr: { "aria-label": "恢复默认等级筛选 H1 至 H3" },
                    });
                    reset.addEventListener("click", () => {
                        this.levels = new Set([1, 2, 3]);
                        this.render();
                    });
                }
                // 2026-12-23 增强：一次展开全部卡片，长列表不用逐个点。
                const expandAll = filters.createEl("button", {
                    text: "展开全部",
                    cls: "hdd-board-chip",
                    attr: { "aria-label": "展开全部大纲卡片" },
                });
                expandAll.addEventListener("click", () => {
                    const toggles = Array.from(root.querySelectorAll<HTMLElement>(".hdd-board-card-toggle"));
                    const anyCollapsed = toggles.some((btn) => btn.getAttribute("aria-expanded") !== "true");
                    toggles.forEach((btn) => {
                        const open = btn.getAttribute("aria-expanded") === "true";
                        if (anyCollapsed ? !open : open) btn.click();
                    });
                    expandAll.textContent = anyCollapsed ? "收起全部" : "展开全部";
                    expandAll.setAttribute("aria-label", anyCollapsed ? "收起全部大纲卡片" : "展开全部大纲卡片");
                });
                // 2026-12-23 便捷：一键复制当前筛选下的大纲清单（Markdown），方便贴到周报/复盘。
                const copyList = filters.createEl("button", {
                    text: "复制清单",
                    cls: "hdd-board-chip",
                    attr: { "aria-label": "复制当前筛选下的大纲清单" },
                });
                copyList.addEventListener("click", () => {
                    const lines: string[] = [];
                    for (const h of this.currentHeadings) {
                        lines.push(`${"  ".repeat(Math.max(0, h.level - 1))}- ${h.title}（${h.filePath}:${h.line}）`);
                    }
                    void navigator.clipboard.writeText(lines.join("\n")).then(() => {
                        copyList.textContent = "已复制";
                        window.setTimeout(() => { if (copyList.isConnected) copyList.textContent = "复制清单"; }, 1500);
                    }).catch(() => {
                        copyList.textContent = "复制失败";
                        window.setTimeout(() => { if (copyList.isConnected) copyList.textContent = "复制清单"; }, 1500);
                    });
                });
                // P1：按类型 / 主题 / 状态筛选（右键大纲行设置属性）
                const attrActive = this.attrFilterActive();
                const attrChip = filters.createEl("button", {
                    text: attrActive
                        ? `属性：${[this.attrFilter.kind, this.attrFilter.topic, this.attrFilter.status].filter(Boolean).join("/") || "已标"}`
                        : "属性筛选",
                    cls: "hdd-board-chip" + (attrActive ? " is-on" : ""),
                    attr: { "aria-label": "按大纲属性筛选" },
                });
                attrChip.addEventListener("click", (ev: MouseEvent) => {
                    const menu = new Menu();
                    const f = this.attrFilter;
                    for (const k of OUTLINE_ATTR_KINDS) {
                        menu.addItem((i) =>
                            i.setTitle(`类型：${k}${f.kind === k ? "  ✓" : ""}`).onClick(() => {
                                const next: OutlineAttrFilter = { ...f };
                                if (f.kind === k) delete next.kind;
                                else next.kind = k;
                                delete next.any;
                                this.attrFilter = next;
                                this.render();
                            })
                        );
                    }
                    menu.addSeparator();
                    for (const s of OUTLINE_ATTR_STATUSES) {
                        menu.addItem((i) =>
                            i.setTitle(`状态：${s}${f.status === s ? "  ✓" : ""}`).onClick(() => {
                                const next: OutlineAttrFilter = { ...f };
                                if (f.status === s) delete next.status;
                                else next.status = s;
                                delete next.any;
                                this.attrFilter = next;
                                this.render();
                            })
                        );
                    }
                    menu.addSeparator();
                    menu.addItem((i) =>
                        i.setTitle(`主题：${f.topic ? `${f.topic}（点击输入新主题）` : "输入关键词筛选"}`)
                            .setIcon("search")
                            .onClick(() => {
                                void promptText(this.app, "按主题筛选", "输入主题关键词（留空清除）", f.topic || "").then((v) => {
                                    if (v === null) return;
                                    const t = v.trim();
                                    const next: OutlineAttrFilter = { ...f };
                                    if (t) next.topic = t;
                                    else delete next.topic;
                                    delete next.any;
                                    this.attrFilter = next;
                                    this.render();
                                });
                            })
                    );
                    menu.addItem((i) =>
                        i.setTitle(`只看已标属性${f.any ? "  ✓" : ""}`).setIcon("tag").onClick(() => {
                            this.attrFilter = f.any ? {} : { any: true };
                            this.render();
                        })
                    );
                    menu.addItem((i) =>
                        i.setTitle("清除属性筛选").setIcon("eraser").onClick(() => {
                            this.attrFilter = {};
                            this.render();
                        })
                    );
                    menu.showAtMouseEvent(ev);
                });
            },
        });

        const idx = this.plugin?.headingIndex;
        let headings: BoardHeading[];
        let stats: BoardStats;
        try {
            const all = this.collect();
            this.rebuildNthCache(all);
            headings = this.filterLevels(all);
            if (this.attrFilterActive()) {
                const f = this.attrFilter;
                const tag = [f.kind, f.topic, f.status].filter(Boolean).join(" · ") || "已标属性";
                if (this.attrStore) {
                    headings = this.applyAttrFilter(headings);
                }
                // 属性筛选无命中时提示一条明确空态，避免误以为大纲丢失
                if (headings.length === 0) {
                    this.currentHeadings = [];
                    emptyState(root, {
                        icon: "filter",
                        title: `没有符合属性筛选的大纲（${tag}）`,
                        desc: "在大纲行右键设置类型 / 主题 / 状态，或清除属性筛选查看全部。",
                        action: { label: "清除属性筛选", onClick: () => { this.attrFilter = {}; this.render(); } },
                    });
                    return;
                }
            }
            this.currentHeadings = headings;
            stats = buildBoardStats(headings, {
                // 已经按 H4+ 合成过一遍，这里直接放开等级集合
                levels: [],
                domainH1s: idx?.getAllDomainH1s?.() ?? [],
                domainName: (id: string) => domainNameOf(id, this.registry),
            });
        } catch {
            emptyState(root, { layout: "inline", title: "索引尚未就绪，稍后自动刷新" });
            return;
        }

        if (stats.total === 0) {
            emptyState(root, {
                icon: "layout-dashboard",
                title: "当前等级筛选下没有大纲",
                desc: "当前勾选的标题等级里没有内容，放宽等级或回到默认 H1–H3。",
                action: { label: "重置等级", onClick: () => { this.levels = new Set([1, 2, 3]); this.render(); } },
            });
            return;
        }

        const structure = buildStructureStats(headings);
        const linkSum = this.ensureLinkSum();
        headCard.setSummary(
            `全库 ${structure.docCount} 篇 · ${stats.total.toLocaleString()} 条大纲 · 评分覆盖 ${stats.scored} 条（${scoreCoveragePct(stats)}%）` +
            ` · 结构问题 ${structure.total} 处` +
            (linkSum ? ` · 链接问题 ${linkSum.issueCount} 处` : "")
        );

        // B1（2026-11-21）：首屏先回答「现在该做什么」——与高亮块田野同一套规则：
        // 只给唯一主 CTA；三条都不适用时整卡不渲染，不硬凑一句废话。
        const nextStep = structure.total > 0
            ? {
                icon: "stethoscope",
                title: `${structure.total} 处结构问题等你收拾`,
                body: "空章节 / 标题跳级 / 层级过深会让大纲读起来断层，先看最要紧的那几篇。",
                cta: "去体检报告",
                view: HEALTH_CENTER_VIEW_TYPE,
            }
            : linkSum && linkSum.issueCount > 0
                ? {
                    icon: "link-2",
                    title: `${linkSum.issueCount} 处链接问题`,
                    body: "断链或可疑锚点会让笔记之间的联系失效，先扫一遍。",
                    cta: "去链接体检",
                    view: LINK_CHECKUP_VIEW_TYPE,
                }
                : stats.high.length > 0
                    ? {
                        icon: "star",
                        title: `有 ${stats.high.length} 个 ★5–6 重点章节`,
                        body: "结构评分最高的章节，先读这些能最快抓住全库脉络。",
                        cta: "看重点章节",
                        view: null,
                    }
                    : null
        if (nextStep) {
            const card = root.createDiv({ cls: "hdd-board-next" });
            const main = card.createDiv({ cls: "hdd-board-next-main" });
            const nt = main.createEl("div", { cls: "hdd-board-next-title" });
            setIcon(nt.createSpan({ cls: "hdd-board-next-ico" }), nextStep.icon);
            nt.createSpan({ text: nextStep.title });
            main.createEl("div", { cls: "hdd-board-next-body", text: nextStep.body });
            const btn = card.createEl("button", { cls: "hdd-board-next-cta", text: nextStep.cta });
            btn.addEventListener("click", () => {
                if (nextStep.view) void this.plugin?.activateViewByType?.(nextStep.view);
                else {
                    // 2026-12-08 批2 修 bug：原选择器 `.hdd-board-card--high` 从未被创建过
                    // （卡片只带 data-board-key），querySelector 恒为 null，这个按钮点了没反应。
                    // 改用 data-board-key 定位；折叠时先点 toggle 走原有折叠逻辑
                    // （图标 / is-collapsed / 落盘一起走，不手改 class 免得状态不一致），再滚动。
                    const target = root.querySelector('[data-board-key="high"]') as HTMLElement | null;
                    if (target) {
                        if (target.classList.contains("is-collapsed")) {
                            (target.querySelector(".hdd-board-card-toggle") as HTMLElement | null)?.click();
                        }
                        target.scrollIntoView({ behavior: "smooth", block: "center" });
                    }
                }
            });
        }

        // 顶部数据卡：数字独占一行、档位标签独立成一小枚角标，
        // 杜绝「★5–6 0」被扫成「6 0」那种误读（2026-11-11 用户反馈）。
        this.renderStatTiles(root, stats, structure);
        this.renderStructureRisks(root, structure);
        this.renderRiskDocs(root, structure);

        // 批次14：5 个同款模块卡连续竖排时，人分不清哪张更重要（也看不出它们是同一份体检）。
        // 改成一张「体检单」：外层一层卡材质，内部模块只靠 1px 发丝分隔 —— 卡片只给异质条目。
        // 2026-12-22：列表区上沿常驻聚焦条（收头卡/下一步/字数概览，原位展开）
        const listbar = root.createDiv({ cls: "vc-listbar hdd-board-listbar" });
        listbar.createDiv({ cls: "vc-listbar-label", text: "看板卡片" });
        listbar.createDiv({ cls: "vc-listbar-fill" });
        const listbarActions = listbar.createDiv({ cls: "vc-listbar-actions" });
        const focusBtn = listbarActions.createEl("button", {
            cls: "vc-listbar-textbtn",
            text: this.listFocus ? "展开非列表区" : "聚焦列表",
            attr: {
                type: "button",
                "aria-expanded": String(!this.listFocus),
                title: this.listFocus ? "展开头部与非列表区" : "只看列表：收起头部与非列表区",
            },
        });
        focusBtn.addEventListener("click", () => {
            this.listFocus = !this.listFocus;
            this.render();
        });
        const sheet = card(root, { cls: "hdd-board-sheet" });
        const grid = sheet.createDiv({ cls: "hdd-board-grid" });
        const docs = buildDocHighlights(headings, { limit: DOC_LIMIT });

        // 每张卡「有没有内容」—— 空数据卡整张不渲染（OD-14 ④）。
        // 以前是渲染出来再写一句「还没有…」，十张卡里五张空条，一屏全是灰字。
        const has: Record<string, boolean> = {
            score: true,
            cadence: this.cadence.length > 0,
            docs: docs.length > 0,
            high: stats.high.length > 0,
            low: stats.low.length > 0,
            structure: structure.total > 0,
            links: linkSum === null || linkSum.issueCount > 0,
            levels: stats.levels.length > 0,
            domain: stats.domains.length > 0,
            "domain-rank": stats.domainDetails.length > 0,
            drill: this.drill !== null,
            unscored: stats.unscored > 0,
            wordcount: true,
            search: true,
        };
        const painters: Record<string, () => void> = {
            score: () => this.renderScoreCard(grid, stats),
            cadence: () => this.renderCadenceCard(grid, stats),
            docs: () => this.renderDocCard(grid, docs),
            high: () =>
                this.renderListCard(
                    grid,
                    "高分章节（★5–6）",
                    stats.high,
                    `${stats.high.length} 条 · 点一条看正文`,
                    "",
                    "high"
                ),
            low: () =>
                this.renderListCard(
                    grid,
                    "待整章节（★1–2）",
                    stats.low,
                    `${stats.low.length} 条 · 点一条看正文`,
                    "",
                    "low"
                ),
            structure: () => this.renderStructureCard(grid, structure),
            links: () => this.renderLinkCard(grid, linkSum),
            levels: () => this.renderLevelCard(grid, stats),
            domain: () => this.renderDomainCard(grid, stats),
            "domain-rank": () => this.renderDomainRankCard(grid, stats),
            drill: () => this.renderDrillCard(grid, headings),
            unscored: () => this.renderUnscoredCard(grid, stats),
            wordcount: () => this.renderWordCountCard(grid),
            search: () => this.renderSearchCard(grid, headings),
        };

        // 顺序按用户调整过的那份（OD-14 ③），没调过就是注册表默认顺序
        for (const key of this.cardOrder()) {
            if (!has[key]) continue;
            painters[key]?.();
        }

        if (keepScrollTop > 0) root.scrollTop = keepScrollTop;
        if (searchHadFocus) {
            const input = root.querySelector<HTMLInputElement>(".hdd-board-search-input");
            if (input) {
                input.focus();
                input.setSelectionRange(input.value.length, input.value.length);
            }
        }
    }

    /** 2026-12-23：重点文档排行——按结构问题数量排出最该整理的 5 篇，点行直接打开。 */
    private renderRiskDocs(parent: HTMLElement, st: StructureStats): void {
        if (st.issues.length === 0) return;
        const byFile = new Map<string, number>();
        for (const issue of st.issues) {
            byFile.set(issue.filePath, (byFile.get(issue.filePath) ?? 0) + 1);
        }
        const top = Array.from(byFile.entries()).sort((a, b) => b[1] - a[1]).slice(0, 5);
        if (top.length === 0) return;
        const max = top[0][1];
        const card = parent.createDiv({ cls: "hdd-board-toprisks" });
        const head = card.createDiv({ cls: "hdd-board-toprisks-head" });
        head.createSpan({ cls: "hdd-board-toprisks-title", text: "重点整理文档" });
        head.createSpan({ cls: "hdd-board-toprisks-sub", text: "按结构问题数量排序 · 前 5 篇" });
        for (const [filePath, count] of top) {
            const row = card.createDiv({ cls: "hdd-board-toprisk-row" });
            const name = filePath.split("/").pop()?.replace(/\.md$/i, "") ?? filePath;
            const label = row.createDiv({ cls: "hdd-board-toprisk-name", text: name });
            label.title = filePath;
            const track = row.createDiv({ cls: "hdd-board-toprisk-track" });
            const fill = track.createDiv({ cls: "hdd-board-toprisk-fill" });
            fill.style.width = `${Math.max(8, Math.round((count / max) * 100))}%`;
            row.createDiv({ cls: "hdd-board-toprisk-count", text: `${count} 处` });
            row.addEventListener("click", () => {
                const file = this.app.vault.getAbstractFileByPath(filePath);
                if (file instanceof TFile) {
                    // 2026-12-23：直接落在该文档第一个结构问题的行上，少一次自己找位置。
                    const first = st.issues.find((it) => it.filePath === filePath);
                    void this.app.workspace.getLeaf(false).openFile(file, {
                        active: true,
                        eState: { line: Math.max(0, (first?.line ?? 1) - 1) },
                    });
                }
            });
        }
    }

    /** 2026-12-23：结构风险概览条——把四类大纲结构问题拆开摆在顶部，别只给一个总数。 */
    private renderStructureRisks(parent: HTMLElement, st: StructureStats): void {
        const box = parent.createDiv({ cls: "hdd-board-risks" });
        const head = box.createDiv({ cls: "hdd-board-risks-head" });
        head.createSpan({ cls: "hdd-board-risks-title", text: "结构风险概览" });
        head.createSpan({
            cls: "hdd-board-risks-sub",
            text: st.total > 0 ? `共 ${st.total} 处，建议到体检报告逐项处理` : "结构整洁，没有发现风险",
        });
        const row = box.createDiv({ cls: "hdd-board-risks-row" });
        const items: Array<[string, number, string]> = [
            ["层级跳级", st.levelSkip, "H2 直接跳到 H4 一类"],
            ["紧邻空节", st.adjacentEmpty, "标题后紧接更深标题"],
            ["同名子标题", st.duplicateSibling, "同一个父标题下重名"],
            ["嵌套过深", st.tooDeep, "超过建议层级"],
        ];
        for (const [label, value, tip] of items) {
            const it = row.createDiv({
                cls: "hdd-board-risk" + (value > 0 ? " has-risk" : ""),
                attr: {
                    title: `${label}：${tip}${value > 0 ? "；点一下去体检中心处理" : ""}`,
                    role: value > 0 ? "button" : undefined,
                    tabindex: value > 0 ? "0" : undefined,
                } as any,
            });
            it.createDiv({ cls: "hdd-board-risk-val", text: String(value) });
            it.createDiv({ cls: "hdd-board-risk-lbl", text: label });
            if (value > 0) {
                it.addClass("is-link");
                it.addEventListener("click", () => void this.plugin?.activateViewByType?.(HEALTH_CENTER_VIEW_TYPE));
            }
        }
    }

    /** 统计格是「一行四张、永不换行」的数据卡；下面的模块卡仍严格一行一张竖排 */
    private renderStatTiles(parent: HTMLElement, stats: BoardStats, st: StructureStats): void {
        const pct = scoreCoveragePct(stats);
        const tiles: Array<{
            label: string;
            tag?: string;
            value: number;
            caption: string;
            target: string;
            tone: "neutral" | "blue" | "green" | "orange";
        }> = [
            { label: "大纲总数", value: stats.total, caption: `覆盖 ${st.docCount} 篇文档`, target: "score", tone: "neutral" },
            { label: "已评分", value: stats.scored, caption: `覆盖率 ${pct}%`, target: "score", tone: "blue" },
            {
                label: "高分章节",
                tag: "★5–6",
                value: stats.high.length,
                caption: stats.scored > 0 ? `占已评 ${Math.round((stats.high.length / stats.scored) * 100)}%` : "占已评 0%",
                target: "high",
                tone: "green",
            },
            {
                label: "待整章节",
                tag: "★1–2",
                value: stats.low.length,
                caption: stats.scored > 0 ? `占已评 ${Math.round((stats.low.length / stats.scored) * 100)}%` : "占已评 0%",
                target: "low",
                tone: "orange",
            },
        ];
        // 建节点交给通用件；这里只说数据、色调、点哪跳哪
        statStrip(parent, {
            boxed: true,
            elevated: true,
            items: tiles.map((t) => ({
                label: t.label,
                tag: t.tag,
                value: t.value,
                caption: t.caption,
                tone: t.tone,
                ariaLabel: `${t.label} ${t.value}，${t.caption}；点一下跳到对应模块`,
                title: "点一下跳到对应模块",
                onClick: () => this.jumpTo(t.target),
            })),
        });
    }

    /**
     * 全库字数概览卡（2026-12-17）：原独立「大纲字数统计」视图（heading-word-count）
     * 并入看板，数据仍复用装配根那一份 WordIndex（按文件 mtime 缓存），不另建索引。
     * 内容与原视图一致：四指标 + 按级别表 + 最长十标题。
     */
    private renderWordCountCard(parent: HTMLElement): void {
        const snap = this.wordSnap;
        const body = this.card(
            parent,
            "全库字数概览",
            snap
                ? `${snap.summary.files} 篇 · ${fmtWordCount(snap.summary.words)} 字 · 只读`
                : "全库按标题切段统计 · 只读",
            "wordcount"
        );
        if (!snap) {
            if (this.wordFailed) {
                body.createDiv({ cls: "hdd-board-wc-empty", text: "字数索引暂不可用，稍后自动刷新。" });
                return;
            }
            body.createDiv({ cls: "hdd-board-wc-empty", text: "正在统计全库字数…" });
            void this.loadWordSnap();
            return;
        }
        const { summary, rows, reads } = snap;
        if (!rows.length) {
            body.createDiv({ cls: "hdd-board-wc-empty", text: "这个库里还没有可统计的标题。" });
            return;
        }
        const statsEl = body.createDiv({ cls: "hdd-board-wc-stats" });
        const cells: ReadonlyArray<{ label: string; value: string; hint?: string }> = [
            { label: "文档", value: String(summary.files) },
            { label: "标题", value: String(summary.headings) },
            { label: "正文字数", value: fmtWordCount(summary.words) },
            {
                label: "平均每标题",
                value: `${Math.round(summary.words / Math.max(1, summary.headings))} 字`,
                hint: reads ? `本次读盘 ${reads} 个文件` : "全部命中缓存",
            },
        ];
        for (const c of cells) {
            const cell = statsEl.createDiv({ cls: "hdd-board-wc-cell" });
            // 数字分权（2026-12-18）：「文档 128 / 标题 940 / 12.4w 字」里数字先被眼睛抓到，
            // 「字」这类单位退半档；tabular-nums 让四格数字上下对齐。
            this.fillNum(cell.createDiv({ cls: "hdd-board-wc-value" }), c.value);
            cell.createDiv({ cls: "hdd-board-wc-label", text: c.label });
            if (c.hint) cell.createDiv({ cls: "hdd-board-wc-hint", text: c.hint });
        }
        body.createDiv({ cls: "hdd-board-wc-title", text: "按级别" });
        const table = body.createEl("table", { cls: "hdd-board-wc-table" });
        const thead = table.createEl("thead").createEl("tr");
        for (const label of ["级别", "标题数", "合计字数", "平均字数"]) thead.createEl("th", { text: label });
        const tbody = table.createEl("tbody");
        for (const row of summary.byLevel) {
            const tr = tbody.createEl("tr");
            tr.createEl("td", { text: `H${row.level}` });
            // 三列实数统一等宽数字，扫读时个位对齐
            tr.createEl("td", { cls: "wb-num", text: row.count.toLocaleString() });
            tr.createEl("td", { cls: "wb-num", text: row.words.toLocaleString() });
            tr.createEl("td", { cls: "wb-num", text: row.avg.toLocaleString() });
        }
        body.createDiv({ cls: "hdd-board-wc-title", text: "字数最多的十个标题" });
        const list = body.createEl("ol", { cls: "hdd-board-wc-list" });
        for (const row of longestHeadings(rows, 10)) {
            const li = list.createEl("li", { cls: "hdd-board-wc-item" });
            li.createSpan({ cls: "hdd-board-wc-main", text: row.text });
            li.createSpan({ cls: "hdd-board-wc-meta", text: `${row.words} 字 · H${row.level} · ${row.file}` });
        }
    }

    /**
     * 把「12.4w 字」「128」这类文本拆成数字 + 单位两段：
     * 数字走 .wb-num（等宽），单位走 .wb-num-unit（弱一档）。拆不出来就原样写。
     */
    private fillNum(el: HTMLElement, text: string): void {
        const m = /^([\d.,]+)\s*(.*)$/.exec(text);
        if (!m) {
            el.setText(text);
            return;
        }
        el.createSpan({ cls: "wb-num", text: m[1] });
        if (m[2]) el.createSpan({ cls: "wb-num-unit", text: m[2] });
    }

    /** 懒取全库字数快照；拿到后只重绘这一张卡（不整页重建） */
    private async loadWordSnap(): Promise<void> {
        if (this.wordLoading || this.wordSnap) return;
        const wi = this.plugin?.wordIndex as { get?: () => Promise<WordIndexSnapshot> } | undefined;
        if (!wi || typeof wi.get !== "function") {
            this.wordFailed = true;
            this.refreshWordCard();
            return;
        }
        this.wordLoading = true;
        try {
            this.wordSnap = await wi.get();
            this.wordFailed = false;
        } catch {
            this.wordFailed = true;
        } finally {
            this.wordLoading = false;
            this.refreshWordCard();
        }
    }

    private refreshWordCard(): void {
        const grid = this.contentEl.querySelector<HTMLElement>(".hdd-board-grid");
        const old = grid?.querySelector<HTMLElement>('[data-board-key="wordcount"]');
        if (!grid || !old) return;
        // 在离屏容器里用同一套 card() 骨架画一张新卡，再原地替换，卡片顺序不跳
        const tmp = document.createElement("div");
        this.renderWordCountCard(tmp);
        const fresh = tmp.firstElementChild as HTMLElement | null;
        if (fresh) old.replaceWith(fresh);
        else old.remove();
    }

    /** 点数据卡 → 滚到对应模块卡并短暂高亮（不切筛选、不改数据，纯导航） */
    private jumpTo(key: string): void {
        const el = this.contentEl.querySelector<HTMLElement>(`[data-board-key="${key}"]`);
        if (!el) return;
        el.scrollIntoView({ block: "start", behavior: "smooth" });
        el.addClass("is-flash");
        window.setTimeout(() => el.removeClass("is-flash"), 1400);
    }

    /**
     * 模块卡骨架。
     *
     * 2026-11-15 OD-14：`key` 现在同时决定三件事 ——
     *   ① 能不能折叠（检索卡不可折叠）；② 默认折叠态（只有评分分布 / 高分文档默认展开）；
     *   ③ 折叠态落盘键（`settings.headCollapsed["board:<key>"]`，与各视图头部卡共用一张表）。
     * 卡片头右端另有 `⇅` 调整位置（顺序落 `settings.boardCardOrder`）。
     */
    private card(parent: HTMLElement, title: string, hint?: string, key?: string): HTMLElement {
        const card = parent.createDiv({ cls: "hdd-board-card" });
        if (key) card.setAttr("data-board-key", key);
        const head = card.createDiv({ cls: "hdd-board-card-head" });
        head.createDiv({ cls: "hdd-board-card-title", text: title });
        // hint 既是说明也是**收起后的摘要**（所以收起时不移除它，避免收起后什么都不知道）
// 批次23：hint 压成一行省略号、全文进 title —— 头部不再因说明换行而忽高忽低
        if (hint) {
            const hintEl = head.createDiv({ cls: "hdd-board-card-hint", text: hint });
            hintEl.setAttribute("title", hint);
        }
        const body = card.createDiv({ cls: "hdd-board-card-body" });

        const def = key ? BOARD_CARDS.find((c) => c.key === key) : undefined;
        if (!key || !def?.collapsible) return body;

        const move = head.createEl("button", {
            cls: "hdd-board-card-move",
            attr: { "aria-label": `调整「${title}」的位置`, title: "调整这张卡的位置" },
        });
        setIcon(move, "arrow-up-down");
        move.addEventListener("click", (ev) => {
            ev.stopPropagation();
            this.openCardMoveMenu(move, key);
        });

        const toggle = head.createEl("button", {
            cls: "hdd-board-card-toggle",
            attr: { "aria-label": `收起或展开「${title}」`, title: "收起 / 展开" },
        });
        const apply = (collapsed: boolean): void => {
            card.toggleClass("is-collapsed", collapsed);
            body.toggleClass("is-hidden", collapsed);
            setIcon(toggle, collapsed ? "chevron-right" : "chevron-down");
            toggle.setAttribute("aria-expanded", String(!collapsed));
        };
        apply(this.isCardCollapsed(key, def.defaultCollapsed));
        toggle.addEventListener("click", (ev) => {
            ev.stopPropagation();
            const next = !card.classList.contains("is-collapsed");
            // 折叠/展开会改变上方卡片高度：以被点卡片标题为锚点补偿滚动，
            // 保持它在视口原位，避免列表跳走、丢失当前位置。
            const anchorBefore = toggle.getBoundingClientRect().top;
            const scrollBefore = this.contentEl.scrollTop;
            this.setCardCollapsed(key, next);
            apply(next);
            const delta = toggle.getBoundingClientRect().top - anchorBefore;
            if (Math.abs(delta) > 1) this.contentEl.scrollTop = scrollBefore + delta;
        });
        return body;
    }

    // ── 折叠记忆 / 顺序（OD-14 ①③）──

    private isCardCollapsed(key: string, dflt: boolean): boolean {
        try {
            const v = this.plugin?.settings?.headCollapsed?.[`board:${key}`];
            return typeof v === "boolean" ? v : dflt;
        } catch {
            return dflt;
        }
    }

    private setCardCollapsed(key: string, collapsed: boolean): void {
        setHeadCollapsed(this.plugin, `board:${key}`, collapsed);
    }

    /** 落盘顺序 + 补齐注册表里新增（或历史配置里缺失）的卡 */
    private cardOrder(): string[] {
        const all = BOARD_CARDS.map((c) => c.key);
        let saved: unknown;
        try {
            saved = this.plugin?.settings?.boardCardOrder;
        } catch {
            saved = undefined;
        }
        const order = Array.isArray(saved) ? saved.filter((k): k is string => all.includes(k)) : [];
        // 261202：老用户没手动调过顺序 → 落盘的是旧默认序列，静默迁移到「主线优先」新顺序。
        // 一旦用户自己调过（序列与旧默认不同）就完全尊重，不覆盖。
        if (
            order.length === LEGACY_CARD_ORDER.length &&
            order.every((k, i) => k === LEGACY_CARD_ORDER[i])
        ) {
            this.saveCardOrder(all.slice());
            return all.slice();
        }
        for (const k of all) if (!order.includes(k)) order.push(k);
        return order;
    }

    private saveCardOrder(order: string[]): void {
        const s = this.plugin?.settings;
        if (!s) return;
        s.boardCardOrder = order;
        void this.plugin?.saveSettings?.();
    }

    private openCardMoveMenu(anchor: HTMLElement, key: string): void {
        const order = this.cardOrder();
        const i = order.indexOf(key);
        const move = (to: number): void => {
            const next = order.slice();
            next.splice(i, 1);
            next.splice(Math.max(0, Math.min(next.length, to)), 0, key);
            this.saveCardOrder(next);
            this.render();
        };
        const menu = new Menu();
        menu.addItem((it) =>
            it.setTitle("上移一位").setIcon("arrow-up").setDisabled(i <= 0).onClick(() => move(i - 1))
        );
        menu.addItem((it) =>
            it.setTitle("下移一位")
                .setIcon("arrow-down")
                .setDisabled(i >= order.length - 1)
                .onClick(() => move(i + 1))
        );
        menu.addSeparator();
        menu.addItem((it) =>
            it.setTitle("移到最前").setIcon("arrow-up-to-line").setDisabled(i <= 0).onClick(() => move(0))
        );
        menu.addItem((it) =>
            it.setTitle("移到最后")
                .setIcon("arrow-down-to-line")
                .setDisabled(i >= order.length - 1)
                .onClick(() => move(order.length - 1))
        );
        // 与单条大纲菜单同理：键盘触发时没有鼠标坐标，用按钮矩形定位
        const r = anchor.getBoundingClientRect();
        menu.showAtPosition({ x: Math.max(8, r.left), y: r.bottom + 2 });
    }

    /** 标题链接扫描只跑一次（元数据变化才会被置空），这里只负责把结果收敛成摘要 */
    private ensureLinkSum(): LinkHealthSummary | null {
        if (!this.linkScan) {
            try {
                const scan = scanHeadingLinks(this.app, this.plugin?.settings?.similarityThreshold);
                this.linkScan = {
                    issues: scan.issues,
                    anchorLinkCount: scan.anchorLinkCount,
                    fileCount: scan.fileCount,
                };
            } catch {
                return null;
            }
        }
        const { issues, anchorLinkCount, fileCount } = this.linkScan;
        return summarizeLinkIssues(issues, anchorLinkCount, fileCount);
    }

    /** 近 15 天条目增量：日期竖排一列 + 淡色横条（用户参考图样式），点一行下钻当天条目。 */
    private renderCadenceCard(parent: HTMLElement, _stats: BoardStats): void {
        const body = this.card(
            parent,
            "最近大纲条目增量",
            `近 ${CADENCE_DAYS} 天 · 点一行看当天新增了哪些条目`,
            "cadence"
        );
        const today = new Date();
        const days: Array<{ key: string; label: string; n: number }> = [];
        for (let i = CADENCE_DAYS - 1; i >= 0; i--) {
            const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
            const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
            days.push({ key, label: `${d.getMonth() + 1}/${d.getDate()}`, n: 0 });
        }
        const by = new Map<string, number>();
        for (const e of this.cadence) by.set(e.date, (by.get(e.date) ?? 0) + 1);
        let total = 0;
        for (const d of days) {
            d.n = by.get(d.key) ?? 0;
            total += d.n;
        }
        const max = Math.max(1, ...days.map((d) => d.n));
        body.createDiv({
            cls: "hdd-board-cadence-sum",
            text: `共 ${total} 条 · 日均 ${(total / CADENCE_DAYS).toFixed(1)} 条 · 峰值 ${max} 条/天`,
        });
        // 用户参考图：日期竖排一列、条向右延伸（不是 X 轴竖柱），15 天也能一排排看清。
        const chart = body.createDiv({ cls: "hdd-board-hbars" });
        const drawDay = (d: { key: string; label: string; n: number }): void => {
            const active = this.drill?.kind === "date" && this.drill.date === d.key;
            const row = chart.createDiv({
                cls: "hdd-board-hbar-row is-clickable" + (active ? " is-active" : ""),
            });
            row.createDiv({ cls: "hdd-board-hbar-date", text: d.label });
            const track = row.createDiv({ cls: "hdd-board-hbar-track" });
            const fill = track.createDiv({ cls: "hdd-board-hbar-fill" });
            // 峰值只占 88%，右侧留白给数值；0 值条宽 0、数字落回行首
            fill.style.width = `${d.n ? Math.max(2, Math.round((d.n / max) * 88)) : 0}%`;
            track.createDiv({ cls: "hdd-board-hbar-num" + (d.n ? "" : " is-zero"), text: String(d.n) });
            row.setAttribute("title", `${d.key} · 新增 ${d.n} 条`);
            row.setAttribute("aria-label", `${d.label} 新增 ${d.n} 条，点开看明细`);
            this.clickable(row, () => this.drillTo({ kind: "date", date: d.key }));
        };
        // 批次21（看板实机验收）：连续 ≥3 天 0 新增折叠成一行摘要。
        // 15 天里 14 天是 0 时，原来那 14 行空轨道把唯一有数据的一天淹成背景噪音。
        for (let i = 0; i < days.length; ) {
            if (days[i].n === 0) {
                let j = i;
                while (j + 1 < days.length && days[j + 1].n === 0) j++;
                const span = j - i + 1;
                if (span >= 3) {
                    const gap = chart.createDiv({ cls: "hdd-board-hbar-gap" });
                    gap.createSpan({
                        cls: "hdd-board-hbar-gap-range",
                        text: `${days[i].label} – ${days[j].label}`,
                    });
                    gap.createSpan({ cls: "hdd-board-hbar-gap-text", text: `${span} 天无新增` });
                    gap.setAttribute(
                        "title",
                        `${days[i].key} ~ ${days[j].key} 共 ${span} 天没有新增条目`
                    );
                    i = j + 1;
                    continue;
                }
            }
            drawDay(days[i]);
            i++;
        }
        body.createDiv({ cls: "hdd-board-hbar-caption", text: "日期竖排 · 条长 = 当天新增条目数 · 点一行看明细" });
    }

    private renderScoreCard(parent: HTMLElement, stats: BoardStats): void {
        const body = this.card(
            parent,
            "评分分布",
            `覆盖 ${scoreCoveragePct(stats)}% · 已评 ${stats.scored} / ${stats.total} · 点条形看章节`,
            "score"
        );
        // 批次21：一章都没评分时六档全 0 —— 六粒碎石 + 一根 2990 灰柱毫无对比可言，只剩噪点。
        if (stats.scored === 0) {
            emptyState(body, {
                layout: "inline",
                title: `${stats.unscored} 章都还没有评分。`,
                desc: "先给任意章节打一个 ★1–★6，这里才会长出分布；现在画六根空槽只会多出六粒噪点。",
            });
            return;
        }
        // 261202：分布类改竖柱（与原横条的「进度」语义不符），高分段=绿、低分=暖、未评=灰
        const items: Array<{
            label: string; value: number; note?: string; tone?: "accent" | "good" | "warn" | "muted";
            active?: boolean; onClick?: () => void;
        }> = [];
        for (let i = 0; i < 6; i++) {
            const score = i + 1;
            const n = stats.scoreDist[i];
            items.push({
                label: `★${score}`,
                value: n,
                tone: score >= 5 ? "good" : score <= 2 ? "warn" : "accent",
                active: this.drill?.kind === "score" && this.drill.score === score,
                note: stats.scored > 0 ? `${Math.round((n / stats.scored) * 100)}%` : undefined,
                onClick: n > 0 ? () => this.drillTo({ kind: "score", score }) : undefined,
            });
        }
        items.push({
            label: "未评分",
            value: stats.unscored,
            tone: "muted",
            active: this.drill?.kind === "unscored",
            onClick: stats.unscored > 0 ? () => this.drillTo({ kind: "unscored" }) : undefined,
        });
        if (stats.excluded > 0) {
            items.push({
                label: "不相关",
                value: stats.excluded,
                tone: "muted",
                active: this.drill?.kind === "excluded",
                onClick: () => this.drillTo({ kind: "excluded" }),
            });
        }
        this.columns(body, items, "每根柱 = 该评分档的章节数 · 绿=高分 / 暖=待整 / 灰=未评");
    }

    private renderLevelCard(parent: HTMLElement, stats: BoardStats): void {
        const body = this.card(parent, "各等级数量", "已评均分只算打过分的章节 · 点柱子看章节", "levels");
        // 261202：截图里那排蓝色横条就是这里 → 改竖柱；注释直接写柱下，不再挤在行尾。
        this.columns(
            body,
            stats.levels.map((lv) => ({
                label: `H${lv.level}`,
                value: lv.total,
                note: lv.avg === null ? `未评分 ${lv.scored}/${lv.total}` : `均分 ${lv.avg} · 已评 ${lv.scored}`,
                active: this.drill?.kind === "level" && this.drill.level === lv.level,
                onClick: lv.total > 0 ? () => this.drillTo({ kind: "level", level: lv.level }) : undefined,
            })),
            "每根柱 = 该等级的章节数 · 悬停看均分"
        );
    }

    private renderDomainCard(parent: HTMLElement, stats: BoardStats): void {
        const body = this.card(
            parent,
            "领域分布",
            "按「向上最近的领域 H1」归属 · 容器 H1 不计入",
            "domain"
        );
        if (stats.domains.length === 0) {
            emptyState(body, { layout: "inline", title: "没有识别到领域容器 H1（标题下一行的 %%hd-domain:xxx%% 标记）。" });
            return;
        }
        // 批次07：卡进两栏后宽度约 330px，12 条横条挤成一条糊带 → 收到 8 条（余量走"还有 N 个"）
        const top = stats.domains.slice(0, 8);
        const max = Math.max(1, ...top.map((d) => d.total));
        for (const d of top) {
            this.bar(
                body,
                d.domain,
                d.total,
                max,
                "is-domain",
                d.avg === null ? "未评分" : `均分 ${d.avg}`
            );
        }
        if (stats.domains.length > top.length) {
            emptyState(body, { layout: "inline", title: `还有 ${stats.domains.length - top.length} 个领域未显示（按章节数排序）。` });
        }
    }

    /**
     * 高分文档：文档分＝章节加权 + 尖峰提成（与悬浮大纲顶部同一个数字），
     * 只列「文档分 ≥5.0 且至少一章 ★5/★6」的，
     * 点一行就地展开它的 ★5–★6 章节 → 再点章节看正文。
     */
    private renderDocCard(parent: HTMLElement, docs: DocHighlight[]): void {
        const body = this.card(
            parent,
            "高分文档（文档评分）",
            docs.length > 0
                ? `${docs.length} 篇 · 点一篇看 ★5–★6 章节`
                : "文档分 ≥ 5.0 且至少一章 ★5/★6",
            "docs"
        );
        if (docs.length === 0) {
            emptyState(body, {
                layout: "inline",
                title:
                    "还没有特殊文档：4 分是正常档，不算高分。要上榜得同时满足「文档分 ≥ 5.0」和「至少一章 ★5 或 ★6」。" +
                    "文档评分不是属性、也不落盘，它由标题行尾的「（★N）」实时加权算出（与悬浮大纲顶部是同一个数字）。",
            });
            return;
        }
        const list = body.createDiv({ cls: "hdd-board-list" });
        for (const d of docs) {
            const row = list.createDiv({ cls: "hdd-board-list-item hdd-board-doc-row" });
            this.clickable(row, () => this.toggleDocSections(row, d));
            badge(row, { text: d.score.toFixed(1), tone: "neutral" });
            row.createSpan({ cls: "hdd-board-list-title", text: fileLabel(d.filePath) });
            // ratedCount 是「全部已评章节」，peakCount 是「其中 ★5–★6 的章数」——
            // 别把两者写成同一个数，也别在「已评 1 章」后面又跟一句「仅 1 章」
            const note = `已评 ${d.ratedCount} 章 · ${d.peakCount} 章 ★5–★6`;
            row.createSpan({
                cls: "hdd-board-list-file",
                text: d.ratedCount < 2 ? `${note}（样本少 · 参考）` : note,
            });
            row.setAttribute("title", d.filePath);
            const open = row.createEl("button", {
                cls: "hdd-board-open",
                attr: { "aria-label": `打开 ${d.filePath}` },
            });
            setIcon(open, "arrow-up-right");
            open.addEventListener("click", (ev) => {
                ev.stopPropagation();
                void this.app.workspace.openLinkText(d.filePath, d.filePath, false);
            });
        }
    }

    /** 展开某篇文档的已评分章节（点章节看正文，点「打开」跳章节） */
    private toggleDocSections(row: HTMLElement, d: DocHighlight): void {
        const existed = row.nextElementSibling;
        if (existed && existed.classList.contains("hdd-board-sublist")) {
            existed.remove();
            return;
        }
        const sub = document.createElement("div");
        sub.className = "hdd-board-sublist";
        for (const s of d.sections) {
            const item: BoardHeading & { score: number } = {
                filePath: d.filePath,
                line: s.line,
                level: s.level,
                title: s.title,
                score: s.score,
            };
            const itemRow = sub.createDiv({ cls: "hdd-board-list-item" });
            this.clickable(itemRow, () => void this.togglePreview(itemRow, item));
            badge(itemRow, { text: `★${s.score}`, tone: "neutral" });
            itemRow.createSpan({ cls: "hdd-board-list-title", text: stripScoreMark(s.title) });
            itemRow.createSpan({ cls: "hdd-board-list-file", text: `H${s.level}` });
        }
        row.insertAdjacentElement("afterend", sub);
    }

    /**
     * 261202 通用竖柱图：分布/计数类数据只用这一种图形语言（BI「图表类型匹配」）。
     * 之前评分分布 / 各等级数量用带灰色轨道的横条 → 看起来像「完成进度」，语义错了，
     * 而且一屏十几条蓝条 = 信息过载。竖柱 + 顶上数值 + 底部标签，一眼能比高低。
     * `onClick` 传了整柱可点 + 键盘可达；active 与下钻联动高亮。
     */
    private columns(
        parent: HTMLElement,
        items: Array<{
            label: string;
            value: number;
            note?: string;
            tone?: "accent" | "good" | "warn" | "muted";
            active?: boolean;
            onClick?: () => void;
        }>,
        caption?: string
    ): void {
        const max = Math.max(1, ...items.map((i) => i.value));
        const chart = parent.createDiv({ cls: "hdd-board-cols" });
        for (const it of items) {
            const col = chart.createDiv({
                cls:
                    "hdd-board-col" +
                    (it.active ? " is-active" : "") +
                    (it.onClick ? " is-clickable" : ""),
            });
            col.createDiv({ cls: "hdd-board-col-num" + (it.value ? "" : " is-zero"), text: it.value ? String(it.value) : "–" });
            const bar = col.createDiv({
                cls:
                    "hdd-board-col-bar tone-" +
                    (it.tone ?? "accent") +
                    (it.value ? "" : " is-empty"),
            });
            // 批次21：空值不是「一根很小的柱子」（12px 空槽会被读成一个数值），改成贴基线的 2px 短横
            bar.style.height = `${it.value ? Math.max(6, Math.round((it.value / max) * 72)) : 2}px`;
            col.createDiv({ cls: "hdd-board-col-label", text: it.label });
            if (it.note) col.setAttribute("title", `${it.label} ${it.value} 条 · ${it.note}`);
            if (it.onClick) {
                col.setAttribute("aria-label", `${it.label} ${it.value} 条，点开看明细`);
                this.clickable(col, it.onClick);
            }
        }
        if (caption) parent.createDiv({ cls: "hdd-board-col-caption", text: caption });
    }

    /**
     * 条列行（领域分布 / 诊断卡专用）：长名称（领域中文名）用横条比竖柱更易读，
     * 但去掉「灰色轨道 + 饱和蓝填充」的进度条观感 —— 那是完成度语义，不是分布。
     * 改成淡底 + 单色条 + 数值/注释，颜色只用主色一族。
     */
    private bar(
        parent: HTMLElement,
        label: string,
        value: number,
        max: number,
        cls: string,
        note?: string,
        onClick?: () => void
    ): void {
        const row = parent.createDiv({ cls: "hdd-board-row" });
        row.createDiv({ cls: "hdd-board-row-label", text: label });
        const track = row.createDiv({ cls: "hdd-board-row-track" });
        const fill = track.createDiv({ cls: "hdd-board-row-fill " + cls });
// 批次23：0 不再画 2% 的桩 —— 那截小头会被读成「有一点」
            fill.style.width = value ? `${Math.max(2, Math.round((value / max) * 100))}%` : "0";
            row.createDiv({
                cls: "hdd-board-row-value" + (value ? "" : " is-zero"),
                text: String(value),
            });
        if (note) row.createDiv({ cls: "hdd-board-row-note", text: note });
        if (!onClick) return;
        row.addClass("is-clickable");
        row.setAttribute("title", `${label} ${value} 条 · 点一下列出这些章节`);
        this.clickable(row, onClick);
        row.createSpan({ cls: "hdd-board-row-go", text: "›" });
    }

    /** 下钻：记下筛选条件并滚到结果卡（同条件再点一次 = 收起，避免"点不掉"） */
    private drillTo(next: BoardDrill): void {
        const same = JSON.stringify(this.drill) === JSON.stringify(next);
        this.drill = same ? null : next;
        this.render();
        if (this.drill) this.jumpTo("drill");
    }

    /** 让一行可点也能被键盘触发（看板里所有"点一条"都走这里） */
    private clickable(el: HTMLElement, fn: () => void): void {
        el.setAttribute("tabindex", "0");
        el.setAttribute("role", "button");
        el.addEventListener("click", fn);
        el.addEventListener("keydown", (ev: KeyboardEvent) => {
            if (ev.key === "Enter" || ev.key === " ") {
                ev.preventDefault();
                fn();
            }
        });
    }

    private renderListCard(
        parent: HTMLElement,
        title: string,
        items: Array<BoardHeading & { score: number }>,
        hint: string,
        emptyText: string,
        key?: string
    ): void {
        const body = this.card(parent, title, hint, key);
        if (items.length === 0) {
            emptyState(body, { layout: "inline", title: emptyText });
            return;
        }
        const list = body.createDiv({ cls: "hdd-board-list" });
        for (const h of items.slice(0, LIST_LIMIT)) {
            const row = list.createDiv({ cls: "hdd-board-list-item" });
            this.clickable(row, () => void this.togglePreview(row, h));
            row.addEventListener("contextmenu", (ev) => this.openHeadingAttrMenu(ev, h));
            this.appendAttrBadges(row, h);
            badge(row, { text: `★${h.score}`, tone: "neutral" });
            const titleText = stripScoreMark(h.title);
            const fileText = fileLabel(h.filePath);
            row.createSpan({ cls: "hdd-board-list-title", text: titleText });
            // 批次21：标题与文件名同名时（闪念-05 / 闪念-05）右侧再写一遍是纯噪音；全路径仍在 title 里
            if (fileText !== titleText) row.createSpan({ cls: "hdd-board-list-file", text: fileText });
            row.setAttribute("title", `${h.filePath}\n点一下看正文`);
            const open = row.createEl("button", {
                cls: "hdd-board-open",
                attr: { "aria-label": `打开 ${h.filePath} 的「${stripScoreMark(h.title)}」` },
            });
            setIcon(open, "arrow-up-right");
            open.addEventListener("click", (ev) => {
                ev.stopPropagation();
                this.openSection(h);
            });
        }
        if (items.length > LIST_LIMIT) {
            emptyState(body, { layout: "inline", title: `还有 ${items.length - LIST_LIMIT} 条未显示（按分数排序）。` });
        }
    }

    /** 单条大纲右键菜单：统一入口设置评分 / 不相关（只改标题行尾标记） */
    private openHeadingAttrMenu(ev: MouseEvent, h: BoardHeading): void {
        ev.preventDefault();
        ev.stopPropagation();
        const attr = readOutlineAttr(h.title);
        const menu = new Menu();
        menu.addItem((i) =>
            i.setTitle(attr.irrelevant ? "取消「不相关」" : "标为不相关（不计入文档分）")
                .setIcon(attr.irrelevant ? "eye" : "eye-off")
                .onClick(() => void this.mutateHeadingAttr(h, "toggle-irrelevant"))
        );
        menu.addSeparator();
        for (let s = 1; s <= 6; s++) {
            menu.addItem((i) =>
                i.setTitle(`${s} 分${attr.score === s ? "  ✓" : ""}`)
                    .setIcon(attr.score === s ? "check" : "dot")
                    .onClick(() => void this.mutateHeadingAttr(h, s))
            );
        }
        if (attr.score !== null) {
            menu.addItem((i) =>
                i.setTitle("清除人工评分").setIcon("eraser").onClick(() => void this.mutateHeadingAttr(h, null))
            );
        }
        // P1：类型 / 主题 / 状态（sidecar 属性，不写标题）
        menu.addSeparator();
        const store = this.attrStore;
        if (!store) {
            // 属性表尚未加载完：禁用属性段，避免误以为已写入
            menu.addItem((i) => i.setTitle("属性表加载中…").setIcon("loader").setDisabled(true));
        }
        const nth = this.nthOfHeading(h);
        const rec = store ? getOutlineAttr(store.getData(), h.filePath, h.title, nth) : undefined;
        for (const k of OUTLINE_ATTR_KINDS) {
            menu.addItem((i) =>
                i.setTitle(`类型：${k}${rec?.kind === k ? "  ✓" : ""}`).onClick(() =>
                    void this.setHeadingAttr(h, { kind: rec?.kind === k ? "" : k })
                )
            );
        }
        menu.addItem((i) =>
            i.setTitle(`主题：${rec?.topic ?? "未设置"}（点击编辑）`).setIcon("pencil").onClick(() => {
                void promptText(this.app, "设置大纲主题", "输入主题（留空清除）", rec?.topic || "").then((v) => {
                    if (v === null) return;
                    void this.setHeadingAttr(h, { topic: v.trim() });
                });
            })
        );
        for (const s of OUTLINE_ATTR_STATUSES) {
            menu.addItem((i) =>
                i.setTitle(`状态：${s}${rec?.status === s ? "  ✓" : ""}`).onClick(() =>
                    void this.setHeadingAttr(h, { status: rec?.status === s ? "" : s })
                )
            );
        }
        if (rec && (rec.kind || rec.topic || rec.status)) {
            menu.addItem((i) =>
                i.setTitle("清除全部属性").setIcon("eraser").onClick(() =>
                    void this.setHeadingAttr(h, { kind: "", topic: "", status: "" })
                )
            );
        }
        menu.showAtMouseEvent(ev);
    }

    /** P1 属性徽标：把 sidecar 的类型 / 主题 / 状态直接标在看板行内（有才显示，不制造空徽标） */
    private appendAttrBadges(row: HTMLElement, h: BoardHeading): void {
        // 上手成本：右键菜单是隐藏入口，行悬停给一句可发现提示
        if (!row.getAttribute("title")) {
            row.setAttribute("title", "右键设置评分 / 不相关 / 类型 / 主题 / 状态");
        }
        const store = this.attrStore;
        if (!store) return;
        const rec = getOutlineAttr(store.getData(), h.filePath, h.title, this.nthOfHeading(h));
        if (!rec) return;
        if (rec.kind) badge(row, { text: rec.kind, tone: "neutral", title: "大纲类型" });
        if (rec.topic) badge(row, { text: `#${rec.topic}`, tone: "neutral", title: "大纲主题" });
        if (rec.status) {
            const tone = rec.status === "已完成" ? "ok" : rec.status === "待办" || rec.status === "进行中" ? "pending" : "neutral";
            badge(row, { text: rec.status, tone, title: "大纲状态" });
        }
    }

    /** 写一条 sidecar 属性并落盘，随后重绘（属性筛选即时生效） */
    private async setHeadingAttr(h: BoardHeading, patch: { kind?: string; topic?: string; status?: string }): Promise<void> {
        const store = await this.ensureAttrStore();
        if (!store) {
            new Notice("当前视图缺少插件清单，无法保存大纲属性");
            return;
        }
        // 用真实出现序号写键，避免同名标题互相覆盖
        const nth = this.nthOfHeading(h);
        store.set({ filePath: h.filePath, title: h.title, nth, ...patch });
        try {
            await store.flush();
        } catch {
            new Notice("大纲属性已暂存，但写入缓存文件失败（稍后重试）");
        }
        this.render();
    }

    private async mutateHeadingAttr(h: BoardHeading, action: "toggle-irrelevant" | number | null): Promise<void> {
        const title = stripScoreMark(h.title);
        const res =
            action === "toggle-irrelevant"
                ? await toggleHeadingIrrelevant(this.app, h.filePath, h.line, title)
                : await setHeadingScore(this.app, h.filePath, h.line, action, title);
        if (!res.ok) {
            new Notice(res.reason === "file-missing" ? `未找到笔记：${h.filePath}` : "未改动标题（行内容已变化或写回失败）");
            return;
        }
        this.render();
    }

    private openSection(h: BoardHeading): void {
        void this.app.workspace.openLinkText(`${h.filePath}#${h.title}`, h.filePath, false);
    }

    /** 就地展开 / 收起某章节正文（只读一篇，按需加载，不做全库预读） */
    private async togglePreview(row: HTMLElement, h: BoardHeading): Promise<void> {
        const existed = row.parentElement?.querySelector(".hdd-board-preview");
        if (existed) {
            existed.remove();
            return;
        }
        const box = document.createElement("div");
        box.className = "hdd-board-preview";
        box.textContent = "读取中…";
        row.insertAdjacentElement("afterend", box);

        const file = this.app.vault.getAbstractFileByPath(h.filePath);
        if (!(file instanceof TFile)) {
            box.textContent = "文件已不存在";
            return;
        }
        let lines: string[];
        try {
            lines = (await this.app.vault.cachedRead(file)).split("\n");
        } catch {
            box.textContent = "读取失败";
            return;
        }
        // 本节范围：到下一个同级或更高级标题之前
        let end = lines.length;
        for (let i = h.line + 1; i < lines.length; i++) {
            const m = /^(#{1,6})\s/.exec(lines[i]);
            if (m && m[1].length <= h.level) {
                end = i;
                break;
            }
        }
        const preview = lines.slice(h.line + 1, Math.min(end, h.line + 20)).join("\n").trim();
        box.empty();
        box.createDiv({
            cls: "hdd-board-preview-text",
            text: preview || "（本节没有正文）",
        });
        const foot = box.createDiv({ cls: "hdd-board-preview-foot" });
        const open = foot.createEl("button", { text: "打开章节", cls: "hdd-board-preview-btn" });
        open.addEventListener("click", () => this.openSection(h));
        foot.createSpan({
            cls: "hdd-board-preview-meta",
            text: end - h.line - 1 > 20 ? `本节共 ${end - h.line - 1} 行（只显示前 20 行）` : `本节 ${end - h.line - 1} 行`,
        });
    }

    /**
     * 结构体检（零额外读盘）：只报「光看大纲层级/行号就能确定」的四类问题。
     * 单篇深度体检（字数、占比、过长）在「章节健康度」功能里，那个必须读正文，
     * 放进全库看板会变成读 1735 个文件 —— 不做。
     */
    private renderStructureCard(parent: HTMLElement, st: StructureStats): void {
        const body = this.card(
            parent,
            "结构体检",
            `只看大纲结构 · 覆盖 ${st.docCount} 篇 · 共 ${st.total} 处 · 零额外读盘`,
            "structure"
        );
// 批次23：四行是同一份体检里的同类计数，深浅不该替数据表达严重度
        // （原来 is-level / is-muted / is-domain / is-score 四支色，读起来像四种不同性质）。
        const rows: Array<[string, number]> = [
            ["层级跳级", st.levelSkip],
            ["紧邻空节", st.adjacentEmpty],
            ["同名子标题", st.duplicateSibling],
            ["嵌套过深", st.tooDeep],
        ];
        const max = Math.max(1, ...rows.map((r) => r[1]));
        for (const [label, n] of rows) this.bar(body, label, n, max, "");

        const toggle = body.createEl("button", {
            cls: "hdd-board-more",
            text: "",
        });
        const box = body.createDiv({ cls: "hdd-board-issues" });
        const draw = (): void => {
            box.empty();
            toggle.textContent = this.structureOpen
                ? `收起明细（共 ${st.total} 处）`
                : `查看明细（共 ${st.total} 处，可点击跳转到具体章节）`;
            if (!this.structureOpen) return;
            if (st.total === 0) {
                emptyState(box, { layout: "inline", title: "这四类结构问题一处都没有。" });
                return;
            }
            const list = box.createDiv({ cls: "hdd-board-list" });
            for (const it of st.issues.slice(0, LIST_LIMIT)) this.structureRow(list, it);
            if (st.total > LIST_LIMIT) {
                emptyState(box, { layout: "inline", title: `还有 ${st.total - LIST_LIMIT} 处未显示（先列靠前的文档）。` });
            }
        };
        toggle.addEventListener("click", () => {
            this.structureOpen = !this.structureOpen;
            draw();
        });
        draw();
    }

    private structureRow(parent: HTMLElement, it: StructureIssue): void {
        const row = parent.createDiv({ cls: "hdd-board-list-item" });
        this.clickable(row, () => this.openSection(it));
        badge(row, { text: STRUCTURE_LABELS[it.kind], tone: "danger" });
        row.createSpan({ cls: "hdd-board-list-title", text: stripScoreMark(it.title) });
        row.createSpan({ cls: "hdd-board-list-file", text: `H${it.level} · ${fileLabel(it.filePath)}` });
        row.setAttribute("title", `${it.filePath}\n${it.detail}`);
    }

    /**
     * 标题链接健康：复用 `scanHeadingLinks`（现成、只读 metadataCache 的 links/embeds/headings，
     * 不读任何正文）。看板**只列不修** —— 批量改写有专门的「标题链接健康度」视图，
     * 那里带备份与二次确认，不该塞进总览卡里。
     */
    private renderLinkCard(parent: HTMLElement, sum: LinkHealthSummary | null): void {
        if (!sum || !this.linkScan) {
            const body = this.card(parent, "标题链接健康", "索引读取失败", "links");
            emptyState(body, { layout: "inline", title: "读取链接索引失败，其余卡片不受影响；稍后会自动重算。" });
            return;
        }
        const { issues } = this.linkScan;
        const body = this.card(
            parent,
            "标题链接健康",
            `全库 ${sum.anchorLinkCount} 个标题锚点 · 需修 ${sum.issueCount} · 只读索引不读正文`,
            "links"
        );
// 批次23：同结构体检 —— 四类链接问题的条一律同一支石蓝，深浅不替数据说话。
        const rows: Array<[string, number]> = [
            ["对不上目标", sum.issueCount],
            ["疑似改名", sum.renamed],
            ["多个候选", sum.ambiguous],
            ["完全丢失", sum.lost],
        ];
        const max = Math.max(1, sum.issueCount);
        for (const [label, n] of rows) this.bar(body, label, n, max, "");

        const toggle = body.createEl("button", { cls: "hdd-board-more", text: "" });
        const box = body.createDiv({ cls: "hdd-board-issues" });
        const draw = (): void => {
            box.empty();
            toggle.textContent = this.linkOpen
                ? `收起明细（共 ${sum.issueCount} 处）`
                : `查看明细（共 ${sum.issueCount} 处 · 点开所在笔记）`;
            if (!this.linkOpen) return;
            if (issues.length === 0) {
                emptyState(box, { layout: "inline", title: "全库 [[笔记#标题]] 锚点都对得上目标标题。" });
                return;
            }
            const list = box.createDiv({ cls: "hdd-board-list" });
            for (const it of rankLinkIssues(issues).slice(0, LIST_LIMIT)) {
                const row = list.createDiv({ cls: "hdd-board-list-item" });
                this.clickable(row, () => this.openNote(it.sourcePath));
                const label =
                    it.status === "renamed" ? "疑似改名" : it.status === "ambiguous" ? "多个候选" : "完全丢失";
                badge(row, { text: label, tone: "danger" });
                row.createSpan({ cls: "hdd-board-list-title", text: it.anchor });
                row.createSpan({ cls: "hdd-board-list-file", text: fileLabel(it.sourcePath) });
                row.setAttribute(
                    "title",
                    `源：${it.sourcePath}（第 ${it.line + 1} 行）\n目标：${it.targetPath}\n原文：${it.original}`
                );
                const go = row.createEl("button", {
                    cls: "hdd-board-open",
                    attr: { "aria-label": `打开目标笔记 ${it.targetPath}` },
                });
                setIcon(go, "arrow-up-right");
                go.addEventListener("click", (ev) => {
                    ev.stopPropagation();
                    this.openNote(it.targetPath);
                });
            }
            if (sum.issueCount > LIST_LIMIT) {
                emptyState(box, { layout: "inline", title: `还有 ${sum.issueCount - LIST_LIMIT} 处未显示；要批量修复请用「标题链接健康度」视图。` });
            }
        };
        toggle.addEventListener("click", () => {
            this.linkOpen = !this.linkOpen;
            draw();
        });
        draw();
    }

    private openNote(path: string): void {
        void this.app.workspace.openLinkText(path, path, false);
    }

    /** 领域评分榜 + 按领域下钻未评分：两份口径共用 stats.domainDetails，不会互相打架 */
    private renderDomainRankCard(parent: HTMLElement, stats: BoardStats): void {
        const details = stats.domainDetails;
        const body = this.card(
            parent,
            "领域评分榜 · 未评分下钻",
            "点一行展开该领域的未评分章节",
            "domain-rank"
        );
        if (details.length === 0) {
            emptyState(body, { layout: "inline", title: "没有识别到领域容器 H1（标题下一行的 %%hd-domain:xxx%% 标记），评分榜与下钻都依赖它。" });
            return;
        }
        const seg = body.createDiv({ cls: "hdd-board-seg hd-seg" });
        const byAvg = seg.createEl("button", { cls: "hd-seg-btn", text: "按均分" });
        const byUnscored = seg.createEl("button", { cls: "hd-seg-btn", text: "按未评数" });
        const box = body.createDiv({ cls: "hdd-board-domain-rank" });

        const draw = (): void => {
            box.empty();
            // A4：同时挂 is-on（实心样式）与 is-active（指示条样式），消除两套口径只命中一套的问题
            byAvg.classList.toggle("is-on", this.domainRank === "avg");
            byAvg.classList.toggle("is-active", this.domainRank === "avg");
            byUnscored.classList.toggle("is-on", this.domainRank === "unscored");
            byUnscored.classList.toggle("is-active", this.domainRank === "unscored");
            byAvg.setAttribute("aria-pressed", this.domainRank === "avg" ? "true" : "false");
            byUnscored.setAttribute("aria-pressed", this.domainRank === "unscored" ? "true" : "false");

            const pool = details.filter((d) =>
                this.domainRank === "avg" ? d.avg !== null : d.unscored > 0
            );
            const sorted = pool.slice().sort((a, b) =>
                this.domainRank === "avg"
                    ? (b.avg ?? 0) - (a.avg ?? 0) || b.scored - a.scored || a.domain.localeCompare(b.domain)
                    : b.unscored - a.unscored || b.total - a.total || a.domain.localeCompare(b.domain)
            );
            const top = sorted.slice(0, 12);
            if (top.length === 0) {
                emptyState(box, { layout: "inline", title: this.domainRank === "avg" ? "还没有任何一个领域打过分。" : "所有领域都已评完。" });
                return;
            }
            for (const d of top) {
                const row = box.createDiv({ cls: "hdd-board-list-item hdd-board-domain-row" });
                this.clickable(row, () => this.toggleDomainItems(box, row, d));
                badge(row, {
                    text: this.domainRank === "avg" ? (d.avg ?? 0).toFixed(1) : String(d.unscored),
                    tone: this.domainRank === "avg" ? "neutral" : "faint",
                });
                row.createSpan({ cls: "hdd-board-list-title", text: d.domain });
                row.createSpan({
                    cls: "hdd-board-list-file",
                    text: `已评 ${d.scored} · ★5–6 ${d.high} · 未评 ${d.unscored}`,
                });
                row.setAttribute("title", `${d.domain}：共 ${d.total} 章，点一下展开未评分章节`);
            }
            if (sorted.length > top.length) {
                emptyState(box, { layout: "inline", title: `还有 ${sorted.length - top.length} 个领域未显示。` });
            }
        };
        byAvg.addEventListener("click", () => {
            this.domainRank = "avg";
            draw();
        });
        byUnscored.addEventListener("click", () => {
            this.domainRank = "unscored";
            draw();
        });
        draw();
    }

    /** 手风琴：同一张卡里只展开一个领域，避免一口气铺几十行 */
    private toggleDomainItems(box: HTMLElement, row: HTMLElement, d: DomainBreakdown): void {
        const opened = box.querySelectorAll(".hdd-board-sublist");
        const next = row.nextElementSibling;
        const wasOpen = next && next.classList.contains("hdd-board-sublist");
        opened.forEach((el) => el.remove());
        if (wasOpen) return;
        if (d.unscoredItems.length === 0) {
            const empty = document.createElement("div");
            empty.className = "hdd-board-sublist hd-empty";
            empty.dataset.layout = "inline";
            empty.textContent = "这个领域没有未评分章节。";
            row.insertAdjacentElement("afterend", empty);
            return;
        }
        const sub = document.createElement("div");
        sub.className = "hdd-board-sublist";
        for (const h of d.unscoredItems) {
            const item = sub.createDiv({ cls: "hdd-board-list-item" });
            this.clickable(item, () => this.openSection(h));
            badge(item, { text: `H${h.level}`, tone: "faint" });
            item.createSpan({ cls: "hdd-board-list-title", text: stripScoreMark(h.title) });
            item.createSpan({ cls: "hdd-board-list-file", text: fileLabel(h.filePath) });
            item.setAttribute("title", h.filePath);
        }
        row.insertAdjacentElement("afterend", sub);
    }

    /** 全库大纲检索：本地内存过滤，输入时只重绘结果容器，输入框不会失焦 */
    private renderSearchCard(parent: HTMLElement, headings: BoardHeading[]): void {
        const body = this.card(parent, "全库大纲检索", "按当前等级筛选 · 空格可分多词 · 点结果跳转", "search");
        const bar = body.createDiv({ cls: "hdd-board-search" });
        const input = bar.createEl("input", {
            cls: "hdd-board-search-input",
            attr: {
                type: "text",
                placeholder: "输入标题或文件名，例如「方法 笔记」",
                value: this.query,
                "aria-label": "全库大纲检索",
            },
        });
        input.addEventListener("input", () => {
            this.query = input.value;
            this.refreshSearchResults(headings);
        });
        // 2026-12-23 便捷操作：Esc 清空关键词并保持焦点；Enter 直接打开第一条结果。
        input.addEventListener("keydown", (ev) => {
            if (ev.key === "Escape" && input.value) {
                ev.preventDefault();
                ev.stopPropagation();
                this.query = "";
                input.value = "";
                this.refreshSearchResults(headings);
            } else if (ev.key === "Enter") {
                const first = this.searchListEl?.querySelector<HTMLElement>(".hdd-board-list-item");
                if (first) {
                    ev.preventDefault();
                    first.click();
                }
            }
        });
        const clear = bar.createEl("button", { cls: "hdd-board-more", text: "清空" });
        clear.addEventListener("click", () => {
            this.query = "";
            input.value = "";
            input.focus();
            this.refreshSearchResults(headings);
        });
        this.searchListEl = body.createDiv({ cls: "hdd-board-search-results" });
        this.refreshSearchResults(headings);
    }

    private refreshSearchResults(headings: BoardHeading[]): void {
        const box = this.searchListEl;
        if (!box) return;
        box.empty();
        if (!this.query.trim()) {
            emptyState(box, { layout: "inline", title: "输入关键词开始检索全库大纲（不读正文，只搜标题与路径）。" });
            return;
        }
        const r = searchHeadings(headings, this.query, LIST_LIMIT);
        if (r.total === 0) {
            emptyState(box, { layout: "inline", title: "没有匹配的标题。换个词，或放宽顶部等级筛选。" });
            return;
        }
        const list = box.createDiv({ cls: "hdd-board-list" });
        for (const h of r.items) {
            const row = list.createDiv({ cls: "hdd-board-list-item" });
            this.clickable(row, () => this.openSection(h));
            const score = parseScoreMark(h.title);
            badge(row, {
                text: score === null ? `H${h.level}` : `★${score}`,
                tone: score !== null && score >= 5 ? "neutral" : "faint",
            });
            row.createSpan({ cls: "hdd-board-list-title", text: stripScoreMark(h.title) });
            row.createSpan({ cls: "hdd-board-list-file", text: `H${h.level} · ${fileLabel(h.filePath)}` });
            row.setAttribute("title", `${h.filePath}\n点一下打开这一节`);
        }
        emptyState(box, { layout: "inline", title: r.total > LIST_LIMIT ? `共 ${r.total} 条，显示前 ${LIST_LIMIT} 条` : `共 ${r.total} 条` });
    }

    /** 按当前下钻条件取章节（等级档沿用 H4+ 的合成口径） */
    private drillItems(headings: BoardHeading[]): BoardHeading[] {
        const d = this.drill;
        if (!d) return [];
        if (d.kind === "level") {
            return headings.filter((h) => (d.level >= 4 ? h.level >= 4 : h.level === d.level));
        }
        return headings.filter((h) => {
            const s = parseScoreMark(h.title);
            if (d.kind === "score") return s === d.score;
            if (d.kind === "unscored") return s === null && !isExcludedMark(h.title);
            return s === null && isExcludedMark(h.title);
        });
    }

    /**
     * 条形下钻的结果卡（OD-14 ②）：点「★5」那根条 → 这里列出全部 ★5 章节。
     * 不做「切筛选跳别处」——看板里就地看，看完再点同一根条收起。
     */
    private renderDrillCard(parent: HTMLElement, headings: BoardHeading[]): void {
        const d = this.drill;
        if (!d) return;
        if (d.kind === "date") {
            const list = this.cadence.filter((e) => e.date === d.date);
            const body = this.card(parent, `${d.date} 新增条目`, `${list.length} 条 · 点一条打开原文`, "drill");
            if (!list.length) {
                emptyState(body, { layout: "inline", title: "这天没有可定位的条目。" });
            } else {
                const rows = body.createDiv({ cls: "hdd-board-list" });
                for (const e of list.slice(0, LIST_LIMIT)) {
                    const row = rows.createDiv({ cls: "hdd-board-list-item" });
                    row.createSpan({ cls: "hdd-board-list-title", text: e.title });
                    row.createSpan({ cls: "hdd-board-list-file", text: fileLabel(e.path) });
                    row.setAttribute("title", `${e.path}\n点一下打开原文`);
                    this.clickable(row, () => this.openNote(e.path));
                }
                if (list.length > LIST_LIMIT) {
                    emptyState(body, { layout: "inline", title: `还有 ${list.length - LIST_LIMIT} 条未显示（共 ${list.length} 条）。` });
                }
            }
            const clear = body.createEl("button", { cls: "hdd-board-more", text: "清除筛选" });
            clear.addEventListener("click", () => {
                this.drill = null;
                this.render();
            });
            return;
        }
        const items = this.drillItems(headings);
        const label =
            d.kind === "score"
                ? `★${d.score} 的章节`
                : d.kind === "unscored"
                  ? "未评分章节"
                  : d.kind === "excluded"
                    ? "标为不相关的章节"
                    : `H${d.level}${d.level >= 4 ? "+" : ""} 的章节`;
        const body = this.card(
            parent,
            `筛选结果：${label}`,
            `${items.length} 条 · 点一条看正文 · 再点同一根条形可收起`,
            "drill"
        );
        if (items.length === 0) {
            emptyState(body, { layout: "inline", title: "这个筛选下没有章节（数据可能刚变，稍后会自动刷新）。" });
            const clear = body.createEl("button", { cls: "hdd-board-more", text: "清除筛选" });
            clear.addEventListener("click", () => {
                this.drill = null;
                this.render();
            });
            return;
        }
        const list = body.createDiv({ cls: "hdd-board-list" });
        for (const h of items.slice(0, LIST_LIMIT)) {
            const row = list.createDiv({ cls: "hdd-board-list-item" });
            this.clickable(row, () => void this.togglePreview(row, h));
            row.addEventListener("contextmenu", (ev) => this.openHeadingAttrMenu(ev, h));
            this.appendAttrBadges(row, h);
            const s = parseScoreMark(h.title);
            badge(row, {
                text: s === null ? (isExcludedMark(h.title) ? "×" : "—") : `★${s}`,
                tone: s === null ? "faint" : "neutral",
            });
            row.createSpan({ cls: "hdd-board-list-title", text: stripScoreMark(h.title) });
            row.createSpan({ cls: "hdd-board-list-file", text: `H${h.level} · ${fileLabel(h.filePath)}` });
            row.setAttribute("title", `${h.filePath}\n点一下看正文`);
            const open = row.createEl("button", {
                cls: "hdd-board-open",
                attr: { "aria-label": `打开 ${h.filePath} 的「${stripScoreMark(h.title)}」` },
            });
            setIcon(open, "arrow-up-right");
            open.addEventListener("click", (ev) => {
                ev.stopPropagation();
                this.openSection(h);
            });
        }
        if (items.length > LIST_LIMIT) {
            emptyState(body, { layout: "inline", title: `还有 ${items.length - LIST_LIMIT} 条未显示（共 ${items.length} 条）。` });
        }
        const clear = body.createEl("button", { cls: "hdd-board-more", text: "清除筛选" });
        clear.addEventListener("click", () => {
            this.drill = null;
            this.render();
        });
    }

    private renderUnscoredCard(parent: HTMLElement, stats: BoardStats): void {
        const body = this.card(
            parent,
            "未评分章节",
            `共 ${stats.unscored} 条，展示前 ${Math.min(stats.unscored, LIST_LIMIT)} 条`,
            "unscored"
        );
        if (stats.unscoredList.length === 0) {
            emptyState(body, { layout: "inline", title: "所有章节都已评分。" });
            return;
        }
        const list = body.createDiv({ cls: "hdd-board-list" });
        for (const h of stats.unscoredList.slice(0, LIST_LIMIT)) {
            const row = list.createDiv({ cls: "hdd-board-list-item" });
            this.clickable(row, () => this.openSection(h));
            row.addEventListener("contextmenu", (ev) => this.openHeadingAttrMenu(ev, h));
            this.appendAttrBadges(row, h);
            badge(row, { text: `H${h.level}`, tone: "faint" });
            const titleText = stripScoreMark(h.title);
            const fileText = fileLabel(h.filePath);
            row.createSpan({ cls: "hdd-board-list-title", text: titleText });
            // 批次21：标题与文件名同名时（闪念-05 / 闪念-05）右侧重复一遍是噪音，全路径仍在 title 里
            if (fileText !== titleText) row.createSpan({ cls: "hdd-board-list-file", text: fileText });
            row.setAttribute("title", h.filePath);
        }
    }
}
