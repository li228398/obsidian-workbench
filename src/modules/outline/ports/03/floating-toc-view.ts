/**
 * 悬浮大纲（Floating TOC）—— 贴在编辑器旁的浮层大纲。
 *
 * 形态与机制参照 `参考插件合集/floating-toc` 与 `参考插件合集/next-toc`，
 * 但**不抄它们各自的半成品**（逐条对照见方案文档第 7.2 节）。要点：
 *
 * - 宿主是 `MarkdownView.contentEl`（两家都这么做），不用 portal。
 *   ⚠️ 必须在自己的容器上显式写 `position: relative` —— next-toc 漏了这条，
 *   包含块会回退到 `.view-content`，多视图/分屏时定位漂移。
 * - 窄条 ↔ 展开**纯 CSS**（`ftoc:not(.is-pinned):hover` 才展宽），零 JS 测宽度。
 * - 指示条按层级递减，宽度阶梯在 `floating-toc.ts` 的 `indicatorWidth()`。
 * - **增量 DOM 更新**：结构没变只改 `data-line`，不重建列表（抄 floating-toc 的关键优化）。
 * - **防抢夺滚动**：两个参考插件都没有 → 自己加 `userScrollUntil` 时间窗。
 * - 当前项：编辑模式用光标行（零成本），阅读模式用标题元素 rect
 *   （**不抄** next-toc 那套拿像素 getScroll() 和行号二分的近似做法）。
 * - z-index 用 `var(--layer-popover)`，不写 9999。
 * - 移动端另做一套（顶条 + 全屏抽屉）：两家在移动端都是半成品，靠不住。
 */
import { copyToClipboard } from "../../../../core/ui/clipboard.ts";
import { App, Component, MarkdownView, Menu, Notice, Platform, TFile, setIcon } from "obsidian";
import { escapeHeadingAnchorForWikilink } from "./link-escape";
import { scrollToEdge } from "./floating-toc-scroll";
import type { HeadingDuplicateSettings } from "./settings";
import type { HeadingIndex } from "./heading-index";
import type { BookmarkStore } from "./bookmark-store";
import { BookmarkAddModal } from "./bookmark-folder-picker";
import { HeadingTimeTagService } from "./heading-time-tag";
import { flashHighlight, flashReadViewHeading } from "./flash-highlight";
import { analyzeOutlineHealth, type HealthIssue } from "./outline-health";
import { computeSectionCounts, scanHeadings } from "./heading-count";
import {
    computeDocScore,
    scoreSections,
    sectionTitleNthMap,
    suggestScore,
    type DocScoreResult,
    type SectionGrade,
} from "./section-score";
import { parseScoreMark } from "./section-score-markup";
import { normalize, NOTICE_MS } from "./utils";
import {
    buildTocTree,
    barThickness,
    computeThicknessContext,
    countDescendants,
    type ThicknessContext,
    collapseKey,
    indicatorWidth,
    autoWidthRem,
    FTOC_MIN_W as MIN_W,
    FTOC_MAX_W as MAX_W,
    computeProgress,
    pickActiveIndexByLine,
    pickActiveIndexByTops,
    fuzzyMatch,
    computeFollowScrollTop,
    sectionEndLine,
    buildSectionText,
    scrollProbeOffset,
    barGap,
    buildTocSignature,
    TIME_TAG_EXCLUSION,
    type FtocNode,
    type TimeTagInfo,
} from "./floating-toc";
import { swallow } from './swallow'

/** 宿主插件的最小接口（避免与 main.ts 循环依赖）
 *
 * 下面几个成员都是**可选**的：浮层只做「有就用、没有就降级」，
 * 不因为主插件没提供某个方法就整个功能不可用（例如阅读视图下没有 editor）。
 */
export interface FloatingTocHost {
    app: App;
    settings: HeadingDuplicateSettings;
    headingIndex: HeadingIndex;
    bookmarkStore: BookmarkStore;
    timeTags: HeadingTimeTagService;
    saveSettings(): Promise<void>;
    /** 收藏/取消收藏（按行号） */
    toggleBookmarkAt?(filePath: string, line: number): Promise<void>;
    /**
     * 收藏到指定分组（OD-15 ②）：`groupId` 不传 = 顶层；返回结果供浮层给出人话反馈。
     * 复用主插件 `addBookmarkForHeading` 那套软锚点装配，不在这里重造。
     */
    addBookmarkAtGroup?(
        filePath: string,
        line: number,
        groupId?: string
    ): Promise<"added" | "duplicate" | "skipped">;
    /** 打开「大纲字数」视图（无对应命令，只能走主插件方法） */
    openWordCountView?(): void;
    /** 标题规范化（会同步修复入链），基于光标行 */
    runNormalizeHeadings?(view: MarkdownView): Promise<void>;
    /** 导出当前章节为 Markdown，基于光标行 */
    runExportSection?(editor: unknown, view: MarkdownView): Promise<void>;
    /** 弹窗询问时间并写入标记（命令入口与浮层菜单共用同一套 UI） */
    promptHeadingTime?(target: { line: number; text: string }): Promise<void>;
    /**
     * 章节评分（面板侧）：读写人工 1–6 分与「不相关」。
     * 键由主插件构造（文件路径 + 归一化标题 + 出现序号），浮层只传原始标题。
     * 未提供时降级为「只显示自动建议分」。
     */
    sectionReview?: {
        /** 写入 / 替换 / 删除章节评分：改标题行尾「（★N）」，返回文件是否真的改动 */
        setScore(
            filePath: string,
            line: number,
            title: string,
            score: number | "exclude" | null
        ): Promise<boolean>;
        isIrrelevant(filePath: string, title: string, nth: number): boolean;
        toggleIrrelevant(filePath: string, title: string, nth: number): void;
    };
}

/** 一条标题在本篇里的"治理标记"快照 */
interface Flags {
    /** 本文档内存在同名标题（重复检测口径） */
    dup: boolean;
    /** 已被全库收录过 */
    collected: boolean;
    /** 已收藏 */
    starred: boolean;
    /** 阅读状态：未设 / 在读 / 已读 */
    readState?: "reading" | "done";
    /** 自身正文过长（章节健康度） */
    tooLong: boolean;
    /** 该节自身字数（仅超限时才算，避免全量计算） */
    words?: number;
}

/** 长文档分片渲染的每批条数与触发阈值 */
const CHUNK = 60;
/** 用户手动滚动目录后，暂停自动跟随的毫秒数 */
const FOLLOW_QUIET_MS = 1500;
/** 跟随缓动时长 */
const FOLLOW_MS = 280;
/** 宽度夹紧（rem）——与 floating-toc.ts 的 FTOC_MIN_W/MAX_W 同源（见上面的别名导入） */
/** 宽度自适应时的**上限**：比 MAX_W 更紧。
 *  跟着最长标题一路涨到 30rem（480px）会在宽屏上铺成一大片、压掉半屏正文
 *  （用户实测"展开后还是很糟糕"）。22rem 足够放下常见长标题，超出的走省略号。 */
const AUTO_W_CAP = 26;
/** 占比提示的**默认**阈值（用户 2026-11-01 指定 20%），真实值读设置项，0 = 关闭。
 *  用整数百分比判定：显示多少就按多少判，避免"超过 20%"却标着「（20%）」的自相矛盾。 */
const SHARE_ALERT_DEFAULT = 20;
/** 占比提示的最小正文量（字符，含子节）：短文档里三行就占 25%，标出来只会变噪音。 */
const SHARE_MIN_CHARS = 200;

// @codemirror/view 与 obsidian 的类型里 `view.on("mode-change")` 不存在，
// 模式切换统一走 workspace 的 layout-change（main.ts 也用同一个事件驱动横幅重挂）。
/** 缓存的 nodes → RawHeading 映射，避免每次滚动都重建数组 */
type RawHeadings = Array<{ heading: string; level: number; line: number }>;

export class FloatingToc extends Component {
    private root: HTMLElement | null = null;
    private railEl: HTMLElement | null = null;
    private ringEl: SVGSVGElement | null = null;
    private ringPath: SVGCircleElement | null = null;
    private ringText: SVGTextElement | null = null;
    private ringNum: SVGTSpanElement | null = null;
    private panelEl: HTMLElement | null = null;
    private listEl: HTMLElement | null = null;
    private barColEl: HTMLElement | null = null;
    private searchWrap: HTMLElement | null = null;
    private searchInput: HTMLInputElement | null = null;
    private progressFill: HTMLElement | null = null;
    private mobileBar: HTMLElement | null = null;
    private drawer: HTMLElement | null = null;
    private drawerList: HTMLElement | null = null;
    private drawerTitle: HTMLElement | null = null;
    /**
     * 移动端**顶条**左上角的标题（应显示当前章节名）。
     *
     * ⚠️ 2026-10-05 修：原先 buildMobile 把顶条标题塞进了 drawerTitle，紧接着又被抽屉标题覆盖
     * （drawerTitle 实际指向抽屉那一个），于是 syncTitle() 只更新抽屉标题 ——
     * 顶条永远停在占位文案「大纲」，用户看到一条写着"大纲"的细横条，根本认不出它就是悬浮大纲
     * （用户报「移动端还是没有悬浮大纲」，其实是**没认出来**）。顶条标题必须有自己的引用。
     */
    private mobileTitle: HTMLElement | null = null;
    /** 移动端形态的进度环 / 进度条引用：与桌面那套分开存，
     *  否则两套 DOM 都构建时会被后建的那套覆盖，导致「看不见的那套在更新」。 */
    private mRingPath: SVGCircleElement | null = null;
    private mRingText: SVGTextElement | null = null;
    /** 环里的数字 tspan（%是另一个小字号 tspan，更新时只改数字） */
    private mRingNum: SVGTSpanElement | null = null;
    private mProgressFill: HTMLElement | null = null;
    private resizeGrip: HTMLElement | null = null;
    /** 当前生效的形态（由 applyResponsiveMode 决定） */
    private mode: "desktop" | "mobile" = "desktop";

    private nodes: FtocNode[] = [];

    /** 章节评分（面板侧）：line → 建议档位 / line → 同名序号 / 文档加权分 */
    private secGrades = new Map<number, SectionGrade>();
    private secNth = new Map<number, number>();
    private secDoc: DocScoreResult | null = null;
    /** 顶部文档分元素（桌面面板 + 移动抽屉各一份，重建时过滤失效引用） */
    private scoreEls: HTMLElement[] = [];
    /** 与 nodes 同序的原始标题映射，供 pickActiveIndexByLine 复用（避免每次滚动重建数组） */
    private rawCache: RawHeadings = [];
    /** 当前文档总行数（"按篇幅定疏密"要用；只在结构变化时随 content 一起更新） */
    private totalLines = 0;
    /** 上次量到的「顶部避让高度」（横幅 / 编辑工具栏 / 查找替换栏，-1 = 还没量过） */
    private lastTopAvoid = -1;
    /** 上次测量避让的时间戳（节流用：getBoundingClientRect 会强制布局） */
    private lastTopProbe = 0;
    /** 查找替换栏开合状态：开着时进度胶囊直接隐藏，绝不抢它的 ✕ 点击。 */
    private lastSearchOpen = false;
    /** 数字胶囊 / 细竖条的引用（ring 模式用 ringEl 那套） */
    private percentEl: HTMLElement | null = null;
    private barFill: HTMLElement | null = null;
    /** 移动端数字胶囊 */
    private mPercentEl: HTMLElement | null = null;
    /** "滚动中"状态的淡出计时器 */
    private scrollShowTimer: ReturnType<typeof setTimeout> | null = null;
    private itemEls: HTMLElement[] = [];
    private flags = new Map<number, Flags>();
    private times = new Map<number, TimeTagInfo>();
    private collapsed = new Set<string>();
    private activeIndex = -1;
    private rendered = 0;
    private lastSignature = "";
    private rafId: number | null = null;
    private scrollTimer: ReturnType<typeof setTimeout> | null = null;
    private followRaf: number | null = null;
    private userScrollUntil = 0;
    private searchQuery = "";
    /** 「只看空小节」过滤开关（工具条按钮；与搜索可叠加） */
    private onlyEmpty = false;
    /** 当前过滤条件的可见行（chip）；无过滤时整行隐藏 */
    private filterBar: HTMLElement | null = null;
    /** 「只看重复标题」过滤开关（2026-12-17，与只看空、搜索可叠加） */
    private onlyDup = false;
    /** 本文档内重复标题：行号 → 同名出现次数（≥2 才算重复） */
    private dupCounts = new Map<number, number>();
    /** 各节自身字数（不含子节、不含标题行）：行号 → 字数 */
    private rowWords = new Map<number, number>();
    /** 标题文字本身为空的标题行号（如「## 」） */
    private titleEmpty = new Set<number>();
    /** 虚拟大纲编号（2026-12-17）：行号 → 编号标签（三级内 1.2.3；更深显示 1.H6） */
    private numbers = new Map<number, string>();
    private emptyBtn: HTMLElement | null = null;
    private destroyed = false;
    /** 当前是否处于阅读视图（决定用 rect 还是光标判当前项） */
    private preview = false;

    constructor(
        private host: FloatingTocHost,
        private view: MarkdownView
    ) {
        super();
    }

    // ===== 生命周期 =====

    destroy(): void {
        this.destroyed = true;
        if (this.rafId != null) cancelAnimationFrame(this.rafId);
        if (this.followRaf != null) cancelAnimationFrame(this.followRaf);
        if (this.scrollTimer) clearTimeout(this.scrollTimer);
        this.unbindScroll();
        this.viewListeners?.unload();
        this.viewListeners = null;
        this.root?.remove();
        this.mobileBar?.remove();
        this.drawer?.remove();
        this.root = this.mobileBar = this.drawer = null;
        // Obsidian 的 Component 没有 destroy()，卸载入口是 unload()
        super.unload();
    }

    /** 首次挂载（幂等）。
     *
     *  ⚠️ 关键：桌面与移动**两套 DOM 都构建**，由 CSS 媒体查询决定显示哪一套。
     *  早先只按 `Platform.isMobile` 二选一，结果在窄窗口 / 平板竖屏下
     *  （Platform 仍报 desktop）桌面浮层照样渲染，直接盖住整篇正文 —— 用户实测踩到。
     *  两套都建的成本很低（一个空壳 + 一堆进度环），换来 resize 时自动切换。
     */
    /**
     * 抽屉形态当前是否**可见**（窄窗/移动 **且** 设置里选了「顶部横条 + 全屏抽屉」）。
     *
     * 为什么需要它（2026-10-05 交互审计）：
     *  · `listHost` 由 `mode` 决定，而 `mode` 原先只在窗口跨 620px 时才更新 →
     *    手机首挂恒为 "desktop"，抽屉形态的列表被灌进**已被 CSS 隐藏**的桌面 listEl，抽屉里永远一条目录都没有；
     *  · 点条目后是否关抽屉原先用 `Platform.isMobile` 判断 → 桌面窄窗（<620px，走抽屉 UI）点完不关，抽屉盖在正文上。
     * 统一成这一个判据，两处就不会再各说各话。
     */
    private drawerVisible(): boolean {
        return (Platform.isMobile || window.innerWidth < 620) && !this.isDesktopStyle();
    }

    /** 是否走「与桌面一致」形态（移动端 / 窄窗也用桌面浮层）。默认 desktop。 */
    private isDesktopStyle(): boolean {
        return (this.host.settings.floatingTocMobileStyle ?? "desktop") === "desktop";
    }

    /**
     * 把形态标记打在**视图容器**（.view-content）上，CSS 据此在移动端/窄窗也显示桌面浮层。
     * 打容器而不是 body：同一时刻可能有多个笔记视图，各视图应各自决定（也更便于单测/出图核验）。
     */
    private syncDesktopModeClass(): void {
        this.view?.contentEl.toggleClass("ftoc-desktop-mode", this.isDesktopStyle());
    }

    mount(): void {
        if (this.root || this.destroyed) return;
        if (!this.host.settings.floatingTocEnabled) return;
        this.syncDesktopModeClass();
        this.buildMobile();
        this.buildDesktop();
        // 监听与形态**无关**（滚动跟踪 / 进度 / 当前项在两套形态下都要工作）。
        // 早先它被塞在 buildDesktop 里 → 移动端形态下从来不绑定，
        // 进度环永远停在 0%（用户实测图3 就是这个现象）。
        this.registerViewListeners();
        this.registerResponsiveSwitch();
    }

    /**
     * 窄窗口时把已构建的浮层整体重挂一次。
     * 不用 CSS 隐藏就完事 —— 因为形态不同（横条+抽屉 vs 竖排浮层），
     * 必须让 FloatingToc 自己知道当前该用哪套，否则滚动/进度跟踪会绑错容器。
     */
    private registerResponsiveSwitch(): void {
        if (typeof window === "undefined") return;
        let last = this.isNarrow();
        const onResize = (): void => {
            const now = this.isNarrow();
            if (now === last) return;
            last = now;
            this.applyResponsiveMode();
        };
        window.addEventListener("resize", onResize);
        this.register(() => window.removeEventListener("resize", onResize));
    }

    private isNarrow(): boolean {
        return Platform.isMobile || window.innerWidth < 620;
    }

    private applyResponsiveMode(): void {
        const mobile = this.isNarrow();
        this.mode = mobile ? "mobile" : "desktop";
        // 先摘掉当前形态的监听与容器，再挂另一套
        this.unbindScroll();
        this.root?.remove();
        this.mobileBar?.remove();
        this.drawer?.remove();
        this.root = this.mobileBar = this.drawer = null;
        this.railEl = this.panelEl = this.listEl = this.barColEl = null;
        this.itemEls = [];
        this.nodes = [];
        this.scoreEls = [];
        this.lastSignature = "";
        if (mobile) this.buildMobile();
        else this.buildDesktop();
        void this.reload();
    }

    /** 数据或设置变化后重建（保留展开态与滚动位置） */
    refresh(): void {
        if (this.destroyed) return;
        this.syncDesktopModeClass();
        if (!this.host.settings.floatingTocEnabled) {
            this.unmountAll();
            return;
        }
        if (!this.root && !this.mobileBar) this.mount();
        // 停靠位置 / 顶部偏移等设置改了要立刻生效，不必等下次切文件重建
        if (this.root) {
            this.root.toggleClass("is-left", this.host.settings.floatingTocSide === "left");
            this.root.toggleClass("is-right", this.host.settings.floatingTocSide !== "left");
            this.applyOffsetVars(this.root);
            this.root.style.setProperty("--ftoc-width", `${this.host.settings.floatingTocWidth || 20}rem`);
        }
        void this.reload();
    }

    private unmountAll(): void {
        this.unbindScroll();
        this.root?.remove();
        this.mobileBar?.remove();
        this.drawer?.remove();
        this.root = this.mobileBar = this.drawer = null;
        this.railEl = this.panelEl = this.listEl = this.barColEl = null;
        this.resizeGrip = this.searchWrap = this.searchInput = null;
        this.progressFill = this.ringEl = this.ringPath = this.ringText = null;
        this.drawerList = this.drawerTitle = this.mobileTitle = null;
        this.view?.contentEl.removeClass("ftoc-desktop-mode");
        this.itemEls = [];
        this.nodes = [];
    }

    // ===== 桌面端骨架 =====

    private buildDesktop(): void {
        const { app } = this.host;
        const s = this.host.settings;
        const root = this.view.contentEl.createDiv({ cls: "ftoc-root" });
        root.addClass(s.floatingTocSide === "left" ? "is-left" : "is-right");
        // ⚠️ 自己的容器必须显式 position: relative（见文件头注释）
        // 右侧留出原生滚动条的宽度：否则浮层会盖住 Obsidian 的滚动条，
        // 用户没法拖它（实测反馈）。
        root.style.setProperty("--ftoc-side", s.floatingTocSide === "left" ? "0px" : "auto");
        root.style.setProperty("--ftoc-opposite", s.floatingTocSide === "left" ? "auto" : "0px");
        root.style.setProperty("--ftoc-width", `${s.floatingTocWidth || 20}rem`);
        this.applyOffsetVars(root);
        // ⚠️ 2026-10-05 撤回「移动端首次强制展开」：用户实测后明确要求**像桌面一样先显示横条**，
        // 需要时点一下再展开（此前强制展开会让整块面板常驻压住正文）。
        // 想常驻展开的用户可在设置里打开「默认常驻展开」。
        if (s.floatingTocPinned) root.addClass("is-pinned");
        this.root = root;
        // 第三方工具条（Editing Toolbar 等）常在编辑器就绪之后才插入 DOM ——
        // 挂载瞬间量不到高度，350ms 后补测一次（后续滚动 / 设置改动还会再校准）。
        window.setTimeout(() => {
            if (!this.destroyed && this.root) this.applyOffsetVars(this.root);
        }, 350);

        // --- 顶部：进度环（收起态的全部）---
        // 44px：太小则环里的百分比看不清（旧版 34px 用户反馈偏小）。
        // 外面包一层毛玻璃圆盘（.ftoc-ring-plate）保证数字可读又不糊成白块。
        const head = root.createDiv({ cls: "ftoc-head" });
        // 进度指示：四种形态（见 floatingTocProgressMode 的注释）。
        // 平时淡到几乎看不见，滚动/悬停才清晰浮出 —— 这样"想知道进度时能看到"，
        // 又不会常驻在正文上压字。
        const mode = this.progressMode();
        if (mode !== "off") {
            const plate = head.createDiv({ cls: `ftoc-progress ftoc-progress-${mode}` });
            if (mode === "ring") {
                this.ringEl = this.createRing(plate, 32, "desktop");
            } else if (mode === "text") {
                this.percentEl = plate.createDiv({ cls: "ftoc-pct", text: "0%" });
            } else {
                this.barFill = plate.createDiv({ cls: "ftoc-vbar" }).createDiv({
                    cls: "ftoc-vbar-fill",
                });
            }
            // 收起态没有工具栏，点它 = 固定/收起展开（唯一的常驻操作入口）
            plate.setAttribute("role", "button");
            plate.setAttribute("tabindex", "0");
            plate.setAttribute("aria-label", "阅读进度（点击固定/收起悬浮大纲）");
            plate.addEventListener("click", () => this.togglePinned());
        } else {
            head.addClass("ftoc-head-hidden");
        }

        // --- 主体：左=导轨列（窄条态就是它），右=列表（展开态才显示）---
        const body = root.createDiv({ cls: "ftoc-body" });
        const rail = body.createDiv({ cls: "ftoc-rail" });
        this.barColEl = rail.createDiv({ cls: "ftoc-bars" });
        this.railEl = rail;

        // ⚠️ 窄条态下导轨条是压在正文上的一层，滚轮落上去会被它吃掉 ——
        // 用户的直接感受就是"页面滚不动了"。这里把滚轮转发给正文（并阻止默认滚动），
        // 保留 hover 展开的能力，同时不夺走滚动权。
        rail.addEventListener(
            "wheel",
            (e) => {
                const sc = this.scroller();
                if (!sc) return;
                sc.scrollTop += e.deltaY;
                e.preventDefault();
            },
            { passive: false }
        );

        // 关掉进度环后，收起态就没有"固定展开"的入口了 ——
        // 让导轨条的空白处承担这个职责（横条自身的点击已 stopPropagation，不会冲突）。
        // 进度形态设为 off 时 head 里没有可点元素 → 导轨条必须接管"展开/收起"入口，
        // 否则收起态彻底没有入口（2026-10-05 交互审计）
        if (mode === "off" || !s.floatingTocShowRing) {
            rail.addEventListener("click", () => this.togglePinned());
            rail.setAttribute("title", "点击固定/收起");
            rail.setAttribute("aria-label", "固定/收起悬浮大纲");
        }

        const panel = body.createDiv({ cls: "ftoc-panel" });
        // 工具栏放卡片顶部**横排**：竖排会被读成"一列奇怪的东西"（用户两次反馈难受），
        // 横排贴着卡片顶边则符合"工具条"的直觉，也不额外占宽度。
        const panelHead = panel.createDiv({ cls: "ftoc-panel-head" });
        this.buildTools(panelHead);
        // 章节评分：文档加权分（只算当前文档、不做全库排名）
        this.scoreEls = this.scoreEls.filter((el) => el.isConnected);
        if (this.host.settings.sectionScorePanel !== false) {
            // 261201：评分条与工具按钮放同一行；空间不够时由 CSS flex-wrap 折行，
            // 不再独占一整行造成顶部冗余。
            const score = document.createElement("div");
            score.className = "ftoc-scorebar";
            score.setAttribute("role", "note");
            panelHead.prepend(score);
            this.scoreEls.push(score);
        }
        this.progressFill = panel.createDiv({ cls: "ftoc-progressbar" }).createDiv({
            cls: "ftoc-progressbar-fill",
        });
        this.buildSearch(panel);
        // 过滤态可见化（2026-12-18）：只看空小节 / 只看重复 / 关键词以前只在 ⋯ 按钮上"亮一下"，
        // 用户看不出当前到底筛了什么、也不知道怎么取消。这里给一行可点的 chip。
        this.filterBar = panel.createDiv({ cls: "ftoc-filterbar" });
        this.renderFilterChips();
        const listWrap = panel.createDiv({ cls: "ftoc-listwrap" });
        this.listEl = listWrap.createDiv({ cls: "ftoc-list" });
        this.buildEmptyState(listWrap);
        this.panelEl = panel;

        // --- 拖右边缘调宽 ---
        if (s.floatingTocResizable) {
            const grip = root.createDiv({ cls: "ftoc-grip", attr: { "aria-hidden": "true" } });
            this.bindResize(grip);
            this.resizeGrip = grip;
        }
    }

    /**
     * 写入浮层的纵向偏移与顶部起点。
     *
     * 两处**实测踩到的避让需求**：
     *  1. 顶部：Obsidian 的「阅读/编辑模式切换」等浮动按钮就悬在 contentEl 右上角，
     *     浮层从 top:0 起会把进度环直接压在它上面（用户截图里百分比和书本图标重叠）。
     *  2. 纵向：本仓库还装着「仓库监管」插件，它的「变更总览条」也在右侧，
     *     两者会撞在一起。给一个可调的纵向偏移让用户错开。
     *
     * 另外还要**自动避开本插件自己的文档内重复提醒横幅**（`.hd-doc-banner`）：
     * 它挂在 `view.contentEl` 之前、位于编辑区顶部，横幅上的「展开 / ✕」按钮
     * 正好落在浮层起点附近 —— 实测进度环直接压住了它（用户截图反馈）。
     * 这是同一个插件里的两个模块，DOM 查询可靠（不像跨插件那样脆弱），
     * 所以直接量它的高度累加进起点，并在它展开/折叠后自动重算。
     */
    private applyOffsetVars(el: HTMLElement): void {
        const s = this.host.settings;
        // 原生查找替换栏打开时，进度胶囊一律藏起来：无论怎么量偏移，都可能压住它的 ✕。
        const searchOpen = this.isSearchBarOpen();
        this.lastSearchOpen = searchOpen;
        el.classList.toggle("ftoc-search-open", searchOpen);
        const base = Number.isFinite(s.floatingTocOffsetTop) ? s.floatingTocOffsetTop : 48;
        const bannerH = this.measureDocBanner();
        const toolbarH = this.measureEditorToolbar();
        // 移动端 Obsidian 的标题栏是 **overlay 式**（浮在内容上方）—— view-content 顶部
        // 会被它盖住一段，面板从 --ftoc-top 起画就会与页首按钮重叠（2026-10-06 用户截图）。
        // 不猜平台常量，直接量 header 与 content 的重叠高度：桌面是流式布局，重叠恒为 0，自动退化。
        let overlayH = 0;
        const contentEl = this.view.contentEl;
        const headerEl = this.view.containerEl?.querySelector<HTMLElement>(
            ":scope > .view-header",
        );
        if (contentEl && headerEl) {
            const overlap =
                headerEl.getBoundingClientRect().bottom -
                contentEl.getBoundingClientRect().top;
            if (Number.isFinite(overlap) && overlap > 0) overlayH = overlap;
        }
        // 2026-11-01：编辑工具栏 / 查找替换栏压在正文第一行上方，浮层原来的 48px 起点
        // 正好落在它们身上（用户截图：工具行与搜索栏的 ✕ 都被压住）。
        // ⚠️ 它是**从 contentEl 顶部量起的绝对底边**（已包含横幅把编辑器推下去的那段），
        // 所以与「base + 横幅」取 **max**，不能再相加 —— 否则两条避让同时存在会多让出一整段空白。
        const toastH = contentEl ? this.measureTopOverlays(contentEl) : 0;
        const bannerDelta = bannerH > 0 ? bannerH + 6 : 0;
        const top = overlayH + Math.max(base + bannerDelta + toolbarH, toastH);
        el.style.setProperty("--ftoc-top", `${Math.max(0, top)}px`);
        // 桌面要给原生滚动条让 16px 通道；移动端是 overlay 滚动条（不占宽），
        // 留着 16px 只会把整列横条/胶囊推离屏幕右缘、右侧凭空多出空白（用户实测反馈）。
        // 收窄到 2px 仅作与屏边的微距，再靠 CSS 里的 safe-area 吃刘海/圆角安全区。
        const scrollbarGap =
            s.floatingTocSide === "left" ? "0px" : Platform.isMobile ? "2px" : "16px";
        el.style.setProperty("--ftoc-scrollbar-gap", scrollbarGap);
    }

    /** 切换「固定展开」（收起态点进度环 / 点导轨条都走这里） */
    private togglePinned(): void {
        this.host.settings.floatingTocPinned = !this.host.settings.floatingTocPinned;
        void this.host.saveSettings();
        this.root?.classList.toggle("is-pinned", this.host.settings.floatingTocPinned);
    }

    /** 量「文档内重复提醒横幅」的高度；不存在/已隐藏时返回 0 */
    private measureDocBanner(): number {
        const banner = this.view.containerEl?.querySelector<HTMLElement>(".hd-doc-banner");
        if (!banner || banner.offsetParent === null) return 0;
        const h = banner.getBoundingClientRect().height;
        return Number.isFinite(h) && h > 0 ? h : 0;
    }

    /**
     * 笔记内查找替换栏是否打开。
     * 2026-11-29 收窄：只用**精确容器**类名。
     * 11-21 曾加入 `.cm-search` / `.search-container`——前者是 CM6 里满地都是的输入框，
     * 后者是 Obsidian 通用搜索框（设置/命令面板/其它侧栏都有），
     * 结果胶囊被误判成「查找栏一直开着」而长期隐藏。
     * 这两个宽泛类不得再加回来（test: ftoc-overlay-selectors.test.ts 守卫）。
     */
    private isSearchBarOpen(): boolean {
        const content = this.view.contentEl;
        if (!content) return false;
        return !!content.querySelector<HTMLElement>(
            ".document-search-container, .cm-searchPanel"
        );
    }

    /** 量本插件编辑工具栏的高度：有它就让悬浮大纲整体下移，不再往工具条里塞第二个进度胶囊。 */
    private measureEditorToolbar(): number {
        if (!this.host.settings.editorToolbarShowProgress) return 0;
        const bar = this.view.containerEl?.querySelector<HTMLElement>(".hdd-editor-toolbar");
        if (!bar || bar.offsetParent === null) return 0;
        const h = bar.getBoundingClientRect().height;
        return Number.isFinite(h) && h > 0 ? h : 0;
    }

    /**
     * 量 contentEl 顶部「压在正文第一行上方」的浮条底边（相对 contentEl 顶部的距离）。
     *
     * 来源是用户 2026-11-01 的两张实测截图：
     *   ① Editing Toolbar 社区插件的格式工具行 —— 实测其 DOM 是 `#editingToolbarModalBar`
     *      （`data-toolbar-style="fixed/top/following"` 三种停靠方式都挂在它上面）；
     *   ② Obsidian 原生查找替换栏 `.document-search-container`，右上角的 ✕ 被浮层压住点不到。
     * 两者都不属于本插件，所以**不写死高度**，只量它们当下真实占的位置：
     * 没装 / 没展开时自然为 0，不会让没有这些控件的用户平白多出一段空白。
     */
    private measureTopOverlays(contentEl: HTMLElement): number {
        const top = contentEl.getBoundingClientRect().top;
        let bottom = 0;
        // 2026-11-29 修回归：11-21 把 `.cm-search` / `.cm-searchPanel` / `.search-container`
        // 加进这里并允许 document 全局兜底——页面上任意角落一个搜索框都会被算进
        // 「顶部避让高度」，--ftoc-top 暴涨，浮层被推出编辑区、滚动时随其它元素进出而变位
        // （用户实测：顶部胶囊压住原生按钮、右侧浮层盖住正文）。
        // 现在只量**精确的顶部浮条容器**；查找栏显隐交给 isSearchBarOpen()（局部查询，不参与高度）。
        for (const sel of [".document-search-container", "#editingToolbarModalBar", ".editingToolbar"]) {
            // Editing Toolbar 在 fixed 停靠时挂在 body 上，只有它这个**精确 id/class** 允许 document 兜底。
            const el =
                contentEl.querySelector<HTMLElement>(sel) ??
                this.view.containerEl?.querySelector<HTMLElement>(sel) ??
                (sel === "#editingToolbarModalBar" || sel === ".editingToolbar"
                    ? document.querySelector<HTMLElement>(sel)
                    : null) ??
                null;
            if (!el || !el.isConnected) continue;
            const r = el.getBoundingClientRect();
            // 只认「贴着编辑区顶部」的那一段：正文中间万一有同类元素，不参与避让
            if (r.height <= 0 || r.top - top > 320) continue;
            bottom = Math.max(bottom, r.bottom - top);
        }
        return bottom > 0 ? bottom + 6 : 0;
    }

    private buildEmptyState(parent: HTMLElement): void {
        parent.createDiv({
            cls: "ftoc-empty",
            text: "本文档还没有标题。写一个 # 标题后这里就会出现大纲。",
        });
    }

    /** 手写 SVG 进度环（抄 next-toc 的 dasharray/dashoffset 做法，不引第三方库）。
     *  额外加了一圈渐变描边 —— 纯色进度环在深色主题下太素。
     *  @param sink 引用落到哪一套（桌面 / 移动），两套 DOM 同时存在时不能串 */
    private createRing(
        parent: HTMLElement,
        size: number,
        sink: "desktop" | "mobile"
    ): SVGSVGElement {
        const svg = parent.createSvg("svg", {
            cls: "ftoc-ring",
            attr: { viewBox: "0 0 100 100", width: String(size), height: String(size) },
        });
        const NS = "http://www.w3.org/2000/svg";
        const stroke = 9;
        const r = 50 - stroke / 2;
        const circ = 2 * Math.PI * r;
        svg.style.setProperty("--ftoc-ring-c", String(circ));

        // 渐变定义（主题色 → 强调色，跟随 Obsidian 主题变量）
        const defs = document.createElementNS(NS, "defs");
        const gid = `ftoc-grad-${Math.random().toString(36).slice(2, 8)}`;
        const grad = document.createElementNS(NS, "linearGradient");
        grad.setAttribute("id", gid);
        grad.setAttribute("x1", "0");
        grad.setAttribute("y1", "0");
        grad.setAttribute("x2", "1");
        grad.setAttribute("y2", "1");
        for (const [off, varName] of [["0%", "--interactive-accent"], ["100%", "--color-accent-2"]] as const) {
            const st = document.createElementNS(NS, "stop");
            st.setAttribute("offset", off);
            st.setAttribute("stop-color", `var(${varName})`);
            grad.appendChild(st);
        }
        defs.appendChild(grad);
        svg.appendChild(defs);

        const mk = (cls: string): SVGCircleElement => {
            const c = document.createElementNS(NS, "circle");
            c.setAttribute("class", cls);
            c.setAttribute("cx", "50");
            c.setAttribute("cy", "50");
            c.setAttribute("r", String(r));
            c.setAttribute("fill", "none");
            c.setAttribute("stroke-width", String(stroke));
            c.setAttribute("stroke-dasharray", `${circ} ${circ}`);
            c.setAttribute("stroke-dashoffset", String(circ));
            if (cls === "ftoc-ring-path") c.setAttribute("stroke", `url(#${gid})`);
            svg.appendChild(c);
            return c;
        };
        mk("ftoc-ring-trail");
        const path = mk("ftoc-ring-path");

        // ⚠️ 字号陷阱：SVG viewBox 是 100，实际渲染只有 44px（缩放比 0.44）。
        //  早先直接写 font-size 19，以为是 19px，实际渲染只有 ~8px ——
        //  用户实测"百分比里边的字体看不清"。
        //  另外 "100%" 四个字符在环内径（约 26px）里放不下，
        //  所以拆成「大数字 + 小百分号」两个 tspan：100≈22px、%≈8px，刚好放得下。
        const text = document.createElementNS(NS, "text");
        text.setAttribute("class", "ftoc-ring-text");
        text.setAttribute("x", "50");
        text.setAttribute("y", "50");
        const num = document.createElementNS(NS, "tspan");
        num.setAttribute("class", "ftoc-ring-num");
        num.textContent = "0";
        const pct = document.createElementNS(NS, "tspan");
        pct.setAttribute("class", "ftoc-ring-pct");
        pct.textContent = "%";
        text.appendChild(num);
        text.appendChild(pct);
        svg.appendChild(text);

        if (sink === "mobile") {
            this.mRingPath = path;
            this.mRingText = text;
            this.mRingNum = num;
        } else {
            this.ringPath = path;
            this.ringText = text;
            this.ringNum = num;
        }
        return svg;
    }

    /**
     * 面板工具条（2026-11-15 OD-15）。
     *
     * 用户原话：「这个视图交互起来很方便和即时，可以把一些功能接入这里的大纲面板的更多菜单」。
     * 做法：把低频动作（固定 / 回顶 / 回底 / 复制整篇大纲 / 只看空小节）收进「⋯」，
     * 常显位让给两颗**真高频**的新入口（重复浏览器 / 大纲字数）—— 按钮从 7 颗回到 5 颗，
     * 能力一个不少（全部在 ⋯ 里，带勾显示当前态）。
     */
    private buildTools(head: HTMLElement): void {
        const tools = head.createDiv({ cls: "ftoc-tools" });
        const mk = (icon: string, label: string, fn: () => void, cls = ""): HTMLElement => {
            const b = tools.createEl("button", {
                cls: `ftoc-btn clickable-icon ${cls}`.trim(),
                attr: { "aria-label": label, type: "button" },
            });
            setIcon(b, icon);
            b.addEventListener("click", (e) => {
                e.stopPropagation();
                fn();
            });
            return b;
        };
        const s = this.host.settings;
        if (s.floatingTocShowSearch) {
            mk("search", "搜索标题（过滤）", () => this.toggleSearch());
        }
        // 2026-12-18 用户口径：单卡/单条的「收起 ↔ 放下」才合成一颗状态按钮；
        // 「全部展开 / 全部折叠」是列表子层级的批量动作，必须是两颗语义固定的纯图标钮
        // （一颗会随状态翻转文案/含义的按钮，用户永远猜不到下次点会发生什么）。
        // lucide 语义：chevrons-up-down = 两个箭头朝外（展开）；chevrons-down-up = 朝内（折叠）。
        mk("chevrons-up-down", "全部展开 · 所有层级", () => this.expandAll(), "ftoc-expand-all");
        mk("chevrons-down-up", "全部折叠 · 所有层级", () => this.collapseAll(), "ftoc-collapse-all");
        mk("files", "在重复大纲浏览器中查看本篇", () => this.openDupBrowser());
        if (typeof this.host.openWordCountView === "function") {
            mk("hash", "在大纲看板查看全库字数概览", () => this.openWordCountView());
        }
        const more = mk("more-horizontal", "更多操作…", () => this.openToolsMenu(more), "ftoc-btn-more");
        // 「只看空小节」现在是 ⋯ 里的一项，但过滤开启时仍要有个可见提示 →
        // 让 ⋯ 按钮自己亮起 is-on（toggleOnlyEmpty 会切它）。
        this.emptyBtn = more;
    }

    /** ⋯ 菜单：把原来占着工具条的低频动作收进来（每项都遵守各自的老设置开关） */
    private openToolsMenu(anchor: HTMLElement): void {
        const s = this.host.settings;
        const menu = new Menu();
        if (s.floatingTocShowPin) {
            menu.addItem((i) =>
                i.setTitle(s.floatingTocPinned ? "取消固定（改为悬停展开）" : "固定展开")
                    .setIcon("pin")
                    .setChecked(!!s.floatingTocPinned)
                    .onClick(() => this.togglePin())
            );
        }
        if (s.floatingTocShowTop) {
            menu.addItem((i) =>
                i.setTitle("回到顶部").setIcon("arrow-up-to-line").onClick(() => void this.scrollToEdge("top"))
            );
        }
        if (s.floatingTocShowBottom) {
            menu.addItem((i) =>
                i.setTitle("回到底部")
                    .setIcon("arrow-down-to-line")
                    .onClick(() => void this.scrollToEdge("bottom"))
            );
        }
        if (s.floatingTocShowCopy) {
            menu.addItem((i) =>
                i.setTitle("复制整篇大纲").setIcon("copy").onClick(() => void this.copyToc())
            );
        }
        menu.addSeparator();
        menu.addItem((i) =>
            i.setTitle(this.onlyEmpty ? "取消「只看空小节」" : "只看没有正文的空小节")
                .setIcon("list-x")
                .setChecked(this.onlyEmpty)
                .onClick(() => this.toggleOnlyEmpty())
        );
        menu.addItem((i) =>
            i.setTitle(this.onlyDup ? "取消「只看重复标题」" : "只看本篇重复的标题")
                .setIcon("copy")
                .setChecked(this.onlyDup)
                .onClick(() => this.toggleOnlyDup())
        );
        const r = anchor.getBoundingClientRect();
        // 面板贴右边缘：菜单往左收，避免开在屏幕外
        const width = 220;
        const x = Math.max(8, Math.min(r.left, window.innerWidth - width));
        menu.showAtPosition({ x, y: r.bottom + 4 });
    }

    private togglePin(): void {
        this.host.settings.floatingTocPinned = !this.host.settings.floatingTocPinned;
        void this.host.saveSettings();
        this.root?.classList.toggle("is-pinned", this.host.settings.floatingTocPinned);
    }

    /** 打开重复大纲浏览器（复用现成命令，行为与命令面板一致） */
    private openDupBrowser(): void {
        try {
            (
                this.host.app as unknown as { commands: { executeCommandById: (id: string) => void } }
            ).commands.executeCommandById("heading-duplicate-detector:open-duplicate-browser");
        } catch (e) {
            console.error("[HDD] 打开重复大纲浏览器失败:", e);
            new Notice("打开重复大纲浏览器失败，详情见控制台。", NOTICE_MS.important);
        }
    }

    /** 打开「大纲字数」视图（没有对应命令，走主插件方法） */
    private openWordCountView(): void {
        const fn = this.host.openWordCountView;
        if (typeof fn !== "function") {
            new Notice("当前不可用", NOTICE_MS.normal);
            return;
        }
        fn();
    }

    /** 「只看空小节」：把过滤落到现有的 is-filtered 通道，不重建 DOM（避免面板收回） */
    private toggleOnlyEmpty(): void {
        this.onlyEmpty = !this.onlyEmpty;
        this.syncFilterBtn();
        // 先按折叠状态复位隐藏，再叠加过滤条件（两套 is-hidden 语义不同，不能混序）
        this.syncActiveClasses();
        this.applyFilter();
        if (this.onlyEmpty) {
            // 命中的空条若被祖先折叠藏住，等于"筛出来了却看不见"
            for (const n of this.nodes) {
                if (this.matches(n)) this.itemEls[n.index]?.removeClass("is-collapsed-hidden");
            }
            if (this.emptyLeaves.size === 0 && this.titleEmpty.size === 0) new Notice("本篇没有空小节", NOTICE_MS.normal);
        }
    }

    /** 「只看重复标题」（2026-12-17）：同 toggleOnlyEmpty 同一套过滤通道 */
    private toggleOnlyDup(): void {
        this.onlyDup = !this.onlyDup;
        this.syncFilterBtn();
        this.syncActiveClasses();
        this.applyFilter();
        if (this.onlyDup) {
            for (const n of this.nodes) {
                if (this.matches(n)) this.itemEls[n.index]?.removeClass("is-collapsed-hidden");
            }
            if (this.dupCounts.size === 0) new Notice("本篇没有重复标题", NOTICE_MS.normal);
        }
    }

    /** 任一筛选开启时「⋯」按钮亮起 is-on，并更新无障碍文案 */
    private syncFilterBtn(): void {
        const on = this.onlyEmpty || this.onlyDup;
        this.emptyBtn?.toggleClass("is-on", on);
        this.emptyBtn?.setAttribute("aria-label", on ? "筛选中（只看空 / 只看重复）：点开可取消" : "更多操作…");
    }

    private buildSearch(panel: HTMLElement): void {
        const wrap = panel.createDiv({ cls: "ftoc-search" });
        const input = wrap.createEl("input", {
            type: "search",
            cls: "ftoc-search-input",
            attr: { placeholder: "过滤标题…", "aria-label": "过滤标题" },
        }) as HTMLInputElement;
        let timer: ReturnType<typeof setTimeout> | null = null;
        input.addEventListener("input", () => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => {
                this.searchQuery = input.value ?? "";
                this.applyFilter();
            }, 140);
        });
        input.addEventListener("keydown", (e) => {
            if (e.isComposing || e.keyCode === 229) return;
            if (e.key === "Escape") {
                e.stopPropagation();
                input.value = "";
                this.searchQuery = "";
                this.applyFilter();
                this.host.app.workspace.trigger("ftoc-focus");
            } else if (e.key === "Enter") {
                e.stopPropagation();
                const first = this.nodes.find((n) => this.matches(n));
                if (first) void this.jumpTo(first);
            } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.stopPropagation();
            }
        });
        this.searchWrap = wrap;
        this.searchInput = input;
    }

    private toggleSearch(): void {
        const on = this.searchWrap?.hasClass("is-open") ?? false;
        this.searchWrap?.toggleClass("is-open", !on);
        if (!on) this.searchInput?.focus();
    }

    // ===== 移动端骨架 =====

    private buildMobile(): void {
        const host = this.view.contentEl;
        // 顶部细横条：左=当前章节，右=进度环 + 箭头。
        // ⚠️ 横条用**不透明**底色 + 底部描边：它是压在正文上的浮层，
        // 半透明会让下面的正文文字透出来与标题叠在一起（图1 的问题）。
        const bar = host.createDiv({ cls: "ftoc-mbar" });
        this.mobileTitle = bar.createDiv({ cls: "ftoc-mbar-title", text: "大纲" });
        const right = bar.createDiv({ cls: "ftoc-mbar-right" });
        // 移动端横条空间小：ring 模式才画环，其余统一用数字胶囊（最省地方）
        const mode = this.progressMode();
        if (mode === "ring") {
            this.ringEl = this.createRing(right, 26, "mobile");
        } else if (mode === "text" || mode === "bar") {
            this.mPercentEl = right.createDiv({ cls: "ftoc-pct", text: "0%" });
        }
        const arrow = right.createDiv({
            cls: "ftoc-mbar-arrow",
            attr: { "aria-label": "展开大纲" },
        });
        setIcon(arrow, "chevron-down");
        // 移动端顶部可能被系统状态栏压住（见 doc-banner.ts 的几何判断），贴顶时补安全区
        if (Platform.isMobile) {
            const rect = bar.getBoundingClientRect();
            const titleBar = this.view.containerEl.querySelector<HTMLElement>(".view-header");
            const tb = titleBar?.getBoundingClientRect();
            const headerVisible = !!tb && tb.height > 0 && tb.bottom > 1;
            if (!headerVisible || (rect.height > 0 && rect.top <= 1)) bar.addClass("ftoc-mbar-top");
        }
        this.mobileBar = bar;

        const drawer = host.createDiv({ cls: "ftoc-drawer" });
        const head = drawer.createDiv({ cls: "ftoc-drawer-head" });
        this.drawerTitle = head.createDiv({ cls: "ftoc-drawer-title", text: "大纲" });
        const close = head.createEl("button", {
            cls: "ftoc-btn clickable-icon",
            attr: { "aria-label": "关闭大纲", type: "button" },
        });
        setIcon(close, "x");
        close.addEventListener("click", (e) => {
            e.stopPropagation();
            this.closeDrawer();
        });
        this.scoreEls = this.scoreEls.filter((el) => el.isConnected);
        if (this.host.settings.sectionScorePanel !== false) {
            this.scoreEls.push(drawer.createDiv({ cls: "ftoc-scorebar", attr: { role: "note" } }));
        }
        this.mProgressFill = drawer.createDiv({ cls: "ftoc-progressbar" }).createDiv({
            cls: "ftoc-progressbar-fill",
        });
        this.drawerList = drawer.createDiv({ cls: "ftoc-list" });
        this.drawer = drawer;

        const open = () => {
            this.drawer?.addClass("is-open");
            this.markUserScrolled();
            void this.reload();
        };
        bar.addEventListener("click", open);
        arrow.addEventListener("click", (e) => {
            e.stopPropagation();
            open();
        });
        // 点抽屉外部关闭（两家的移动端都没做，必须自己来）
        this.registerDomEvent(
            this.host.app.workspace.containerEl,
            "mousedown",
            (e) => {
                if (!this.drawer?.hasClass("is-open")) return;
                const t = e.target as Node;
                if (this.drawer.contains(t) || this.mobileBar?.contains(t)) return;
                this.closeDrawer();
            }
        );
        this.registerDomEvent(document, "keydown", (e) => {
            if (e.key === "Escape") this.closeDrawer();
        });
    }

    private closeDrawer(): void {
        this.drawer?.removeClass("is-open");
    }

    private get listHost(): HTMLElement | null {
        return this.mode === "mobile" ? this.drawerList : this.listEl;
    }

    // ===== 数据 =====

    /**
     * @param force 强制重算时间标记与治理角标。
     *   收藏、删时间标记这类操作**不改变标题结构**（签名不变），
     *   但角标必须跟着变 —— 不传 true 的话重算会被跳过，界面上角标不动。
     */
    private async reload(force = false): Promise<void> {
        if (this.destroyed) return;
        const file = this.view.file;
        const list = this.listHost;
        if (!file || !list) {
            this.setEmpty(true);
            return;
        }
        const cache = this.host.app.metadataCache.getFileCache(file);
        // ⚠️ 数据源必须是 metadataCache 的 headings（天然含 H1~H6、零额外成本）
        const raw = cache?.headings ?? [];
        this.rawCache = raw.map((h) => ({
            heading: h.heading,
            level: h.level,
            line: h.position.start.line,
        }));
        // ⚠️ **必须把折叠集合传进去**（2026-10-05 血案，用户报了两轮"折叠点了没反应"）：
        // `buildTocTree` 的第三个参数才是折叠状态 —— 不传时它把每个节点的 `collapsedHidden` 全算成 false，
        // 于是**每次重建都把用户的折叠撤销**（表现为：折叠箭头图标变了、下面的行却原样回来）。
        // 这也正是"bumpEpoch 强制重建"那条老注释修不好的原因 —— 重建本身不知道折叠状态。
        this.restoreCollapsed();
        // 2026-12-17：悬浮大纲只看当前文档，必须展示真实结构（H1~H6 全量），不再受 maxLevel 截断。
        this.nodes = buildTocTree(this.rawCache, 6, this.collapsed);
        this.childCounts = countDescendants(this.nodes);
        this.computeNumbers();

        // ⚠️ 只在**结构真的变了**时才重算时间标记与治理角标。
        // metadataCache 的 changed 事件每次敲字都会来，若无条件重算，等于每敲一下
        // 就整篇读一遍 + 跑一次章节健康度全文分析，长文档会直接卡住。
        // 结构没变时 renderList 内部会走「只同步行号与角标」的轻量分支。
        const sig = this.signature();
        if (force || sig !== this.lastSignature) {
            // 全文读一次即可：总行数（疏密间距用）+ 时间标记 + 治理角标，
            // 避免 computeFlags 里再读一遍。
            const content = await this.host.app.vault.cachedRead(file);
            this.totalLines = content.split("\n").length;
            // 每节字数用**前缀和**统计：一次 O(行数) 预算，之后任意区间 O(1) 查询。
            // 为什么不额外扫一遍全文：这里读盘本来就是唯一瓶颈，复用它即可（约束：升级不臃肿）。
            this.buildLinePrefix(content, file.path);
            // 占比与空小节都靠前缀和，必须紧跟 buildLinePrefix（childCounts 已在上方算好）
            this.computeSharesAndEmpties();
            // 每行字数 + 重复标题 + 空标题（2026-12-17，与上面同一份 content，不二次读盘）
            this.computeRowMeta(content);
            this.times = await this.host.timeTags.readAll(file);
            await this.computeFlags(file, content);
            // 章节评分与治理角标同源（都用这份 content），不再二次读盘
            this.computeSectionScores(file, content);
        }

        if (this.nodes.length === 0) {
            this.setEmpty(true);
            this.renderBars();
            this.updateRing(0);
            return;
        }
        this.setEmpty(false);
        this.syncTitle();
        this.thicknessCtx = computeThicknessContext(
            this.allSectionChars(),
            this.host.settings.floatingTocBarThickness ?? "distinct",
            {
                shortLimit: this.host.settings.floatingTocShortChars,
                longLimit: this.host.settings.sectionWordLimit,
            }
        );
        this.renderBars();
        // 2026-12-17：编号徽标取代 H 等级徽标；扁平文档的编号（1 2 3…）本身有信息量，CSS 侧已不再隐藏徽标
        const flat = this.detectFlatLevel();
        this.root?.toggleClass("is-flat", flat);
        this.drawer?.toggleClass("is-flat", flat);
        this.renderList();
        this.applyAutoWidth();
        this.scheduleUpdate();
    }

    /**
     * 全篇各节字数（供厚度分档）。
     * 分节边界与 renderBars 保持同一算法：**该标题到下一个标题之间**（最后一个到文末，用 -1 表示）。
     */
    private allSectionChars(): number[] {
        return this.nodes.map((n) => {
            const next = this.nodes[n.index + 1];
            return this.sectionChars(n.line, next ? next.line : -1);
        });
    }

    private setEmpty(empty: boolean): void {
        this.root?.toggleClass("is-empty", empty);
        this.drawer?.toggleClass("is-empty", empty);
    }

    /** 治理标记：重复 / 收藏 / 已读 / 过长。都是现成数据源，不额外建索引。 */
    /** @param content 已读好的全文（由 reload 传入，避免重复读盘） */
    private async computeFlags(file: TFile, content?: string): Promise<void> {
        this.flags.clear();
        const s = this.host.settings;
        if (!s.floatingTocShowFlags) return;

        // ① 重复：本文档内同名 + 全库已收录
        if (s.floatingTocMarkDup && this.host.headingIndex?.isReady?.()) {
            const counts = new Map<string, number>();
            for (const n of this.nodes) {
                const core = normalize(n.raw);
                counts.set(core, (counts.get(core) ?? 0) + 1);
            }
            for (const n of this.nodes) {
                const core = normalize(n.raw);
                if ((counts.get(core) ?? 0) >= 2) this.setFlag(n.line, "dup", true);
                if (this.host.headingIndex.isIgnored(core)) continue;
                if (this.host.headingIndex.getAllRelated?.(core)?.length) {
                    this.setFlag(n.line, "collected", true);
                }
            }
        }

        // ② 收藏 + 已读
        if (s.floatingTocMarkBookmark && this.host.bookmarkStore) {
            for (const n of this.nodes) {
                const bm = this.host.bookmarkStore.findByLocation(file.path, normalize(n.raw), n.line);
                if (!bm) continue;
                this.setFlag(n.line, "starred", true);
                if (bm.readState && bm.readState !== "unread") {
                    this.setFlag(n.line, "readState", bm.readState);
                }
            }
        }

        // ③ 过长：一次 analyzeOutlineHealth 拿到所有 too-long 行，不额外扫全文
        if (s.floatingTocMarkLongSection && s.sectionWordLimit > 0) {
            const lines = (content ?? (await this.host.app.vault.cachedRead(file))).split("\n");
            const report = analyzeOutlineHealth(
                this.nodes.map((n) => ({ heading: n.raw, level: n.level, startLine: n.line })),
                lines,
                { mode: this.host.settings.wordCountMode, sectionWordLimit: s.sectionWordLimit }
            );
            for (const it of report.issues as HealthIssue[]) {
                if (it.kind !== "too-long") continue;
                this.setFlag(it.line, "tooLong", true);
                this.flags.get(it.line)!.words = it.words;
            }
        }
    }

    private setFlag(line: number, key: keyof Flags, value: unknown): void {
        const f = this.flags.get(line) ?? { dup: false, collected: false, starred: false, tooLong: false };
        (f as unknown as Record<string, unknown>)[key] = value;
        this.flags.set(line, f);
    }

    // ===== 章节评分（面板侧，2026-11-10）=====

    /** 超过这个字符数不做章节评分（与编辑器内徽标同阈值，防超大文档卡顿） */
    private static readonly MAX_SEC_DOC_CHARS = 400_000;

    /**
     * 章节评分：只算当前文档，一次算完供列表角标 + 顶部文档分用。
     * 复用 reload 已读好的 content，不额外读盘；纯函数口径与编辑器内徽标一致。
     */
    private computeSectionScores(file: TFile, content: string): void {
        this.secGrades.clear();
        this.secNth.clear();
        this.secDoc = null;
        const s = this.host.settings;
        if (s.sectionScorePanel === false || content.length > FloatingToc.MAX_SEC_DOC_CHARS) {
            this.renderDocScore();
            return;
        }
        const lines = content.split("\n");
        const headings = scanHeadings(lines);
        if (headings.length === 0) {
            this.renderDocScore();
            return;
        }
        const mode = s.wordCountMode === "english" ? "english" : "chinese";
        const counts = computeSectionCounts(lines, headings, mode);
        this.secGrades = scoreSections(lines, headings, counts);
        this.secNth = sectionTitleNthMap(lines, headings);
        this.refreshDocScore(file.path);
    }

    /** 按「人工分优先、自动建议分兜底」算文档加权分，并刷新顶部显示 */
    private refreshDocScore(path: string): void {
        const byLine = new Map<number, FtocNode>();
        for (const n of this.nodes) byLine.set(n.line, n);
        const items: Array<{ score: number; irrelevant?: boolean }> = [];
        for (const [line, g] of this.secGrades) {
            const node = byLine.get(line);
            if (!node) continue;
            const nth = this.secNth.get(line) ?? 1;
            items.push({
                // 评分只存在标题里，读取时解析；未评分才落到自动建议分
                score: parseScoreMark(node.raw) ?? suggestScore(g),
                irrelevant: this.host.sectionReview?.isIrrelevant(path, node.raw, nth) ?? false,
            });
        }
        this.secDoc = computeDocScore(items);
        this.renderDocScore();
    }

    /** 顶部文档分：数字 + 「已评 n 节 · m 节优秀」；无数据时整条隐藏 */
    private renderDocScore(): void {
        this.scoreEls = this.scoreEls.filter((el) => el.isConnected);
        const d = this.secDoc;
        for (const el of this.scoreEls) {
            el.empty();
            el.toggleClass("is-empty", !d);
            if (!d) continue;
            el.createSpan({ cls: "ftoc-scorebar-label", text: "文档评分" });
            el.createSpan({ cls: "ftoc-scorebar-num", text: d.score.toFixed(1) });
            el.createSpan({
                cls: "ftoc-scorebar-note",
                text:
                    d.peakCount > 0
                        ? `已评 ${d.ratedCount} 节 · ${d.peakCount} 节优秀`
                        : `已评 ${d.ratedCount} 节`,
            });
            el.setAttribute(
                "aria-label",
                `文档加权分 ${d.score}（1–6）：加权均值 ${d.weighted}，尖峰 ${d.peak}；` +
                    "只算当前文档，不做全库排名"
            );
        }
    }

    /** 每个条目右侧的章节分角标：人工分实心、自动建议分弱化、不相关划线灰字 */
    private paintScore(n: FtocNode, flagSlot: HTMLElement): void {
        const path = this.view.file?.path;
        const g = this.secGrades.get(n.line);
        if (!path || !g) return;
        const nth = this.secNth.get(n.line) ?? 1;
        if (this.host.sectionReview?.isIrrelevant(path, n.raw, nth)) {
            flagSlot.createSpan({
                cls: "ftoc-score ftoc-score--off",
                text: "不相关",
                attr: { "aria-label": "该章节不计入文档评分（「⋯」菜单可取消）" },
            });
            return;
        }
        const manual = parseScoreMark(n.raw);
        const score = manual ?? suggestScore(g);
        flagSlot.createSpan({
            cls: "ftoc-score" + (manual === null ? " is-auto" : ""),
            text: String(score),
            attr: {
                "aria-label":
                    manual === null
                        ? `章节评分 ${score} 分（自动建议，「⋯」菜单可改）`
                        : `章节评分 ${score} 分（人工）`,
            },
        });
    }

    /** 打分 / 不相关切换后就地刷新：只重画角标与文档分，不重建整个列表（避免闪烁） */
    private afterScoreChange(path: string): void {
        this.refreshDocScore(path);
        this.syncRowStates();
    }

    // ===== 渲染：指示条列（窄条态）=====

    private renderBars(): void {
        const col = this.barColEl;
        if (!col) return;
        col.empty();
        const density = this.host.settings.floatingTocDensitySpacing;
        // 密度模式下间距由每条横条的 margin-bottom 单独决定，
        // 容器的 gap 必须归零，否则两者会叠加成大得离谱的间隙。
        this.railEl?.toggleClass("is-density", density);
        for (const n of this.nodes) {
            const bar = col.createDiv({ cls: "ftoc-bar" });
            bar.style.width = `${indicatorWidth(n.depth)}px`;
            const end = sectionEndLine(n.line, n.level, this.nodes);
            // 厚度 = 篇幅（三档映射见 THICKNESS_TIERS / barThickness）：宽=层级、厚=篇幅，两个维度各有含义。
            // ⚠️ 不再只在「密度间距」开启时才生效 —— 厚薄是独立维度，跟着设置项 floatingTocBarThickness 走。
            bar.style.height = `${barThickness(this.sectionChars(n.line, end), this.thicknessCtx)}px`;
            // 「按篇幅决定疏密」：本节越长，它下面的间距越大（见 barGap 注释）。
            // 关掉这个设置就回退到 CSS 里的统一间距。
            if (density) {
                const lines = end < 0 ? Math.max(0, this.totalLines - n.line) : end - n.line;
                // 用 margin-bottom 而不是改容器的 gap：这样"疏密"只对导轨生效，
                // 列表里的行距不受影响（列表需要固定行高才好扫读）。
                bar.style.marginBottom = `${barGap(lines)}px`;
            }
            bar.setAttribute("data-line", String(n.line));
            bar.setAttribute("role", "button");
            bar.setAttribute("tabindex", "-1");
            // 2026-12-17：异常状态直接标在导轨条上（不加宽，圆点/环画在条身内）：
            // 空标题 = 红点（实心），重复标题 = 琥珀环（空心）；两者同时命中以红点为主。
            const isEmptyTitle = this.emptyLeaves.has(n.line) || this.titleEmpty.has(n.line);
            const dupN = this.dupCounts.get(n.line) ?? 0;
            bar.toggleClass("is-empty-title", isEmptyTitle);
            bar.toggleClass("is-dup-title", dupN >= 2);
            // 同上：不用 title，避免原生 tooltip 压住正文
            const flagNote = isEmptyTitle
                ? "（空标题：标题下没有正文）"
                : dupN >= 2
                  ? `（重复标题：本篇同名 ${dupN} 处）`
                  : "";
            bar.setAttribute("aria-label", `${n.text}${flagNote}`);
            // ⚠️ 导轨条**不随折叠隐藏**：它是全篇结构导航，折叠只影响列表（2026-10-19）。

            // 窄条态下"只有横条能点"，所以横条必须自己可点、可识别：
            // 悬停时高亮列表里对应的那一行（双向联动），点击直接跳过去。
            bar.addEventListener("mouseenter", () => {
                this.itemEls[n.index]?.addClass("is-linked");
            });
            bar.addEventListener("mouseleave", () => {
                this.itemEls[n.index]?.removeClass("is-linked");
            });
            bar.addEventListener("click", (e) => {
                e.stopPropagation();
                this.markUserScrolled();
                void this.jumpTo(n);
                if (this.drawerVisible()) this.closeDrawer();
            });
        }
        this.syncActiveClasses();
    }

    // ===== 渲染：列表（增量更新）=====

    /**
     * 结构签名：只有它变了才重建 DOM，否则只更新行号与状态。
     * 2026-11-28 BUG-01：纳入标题行号与文件字节数——只改正文、标题不变时也能触发重算。
     * file.stat.size 来自 metadataCache，零额外 IO。
     */
    private signature(): string {
        return buildTocSignature(this.nodes, this.view.file?.stat?.size ?? 0);
    }

    /**
     * 「强制重建」版本号。
     *
     * ⚠️ 折叠/展开子级**不会改变 signature** —— 签名反映结构（含行号与文件字节数），
     * 而折叠状态存在另一个 Set 里，只影响节点的 `collapsedHidden`。
     * 结果就是：点了折叠箭头，签名相同 → renderList 走"只同步状态"的分支 → 界面毫无反应。
     * （用户实测："交互后的那个面板的展开和折叠无效，我点击了没反应"）
     *
     * 凡是需要强制重建 DOM 的操作（折叠、全部折叠/展开、切换密度等），++ 即可。
     */
    /** 逐行累计字数（前缀和）：sectionChars 用 O(1) 查询某节字数。 */
    private linePrefix: number[] | null = null;
    private linePrefixPath = "";
    /** 厚度分档上下文（各节字数的分位阈值）：每次重建算一次，renderBars 里 O(1) 取档。 */
    private thicknessCtx: ThicknessContext = {
        mode: "distinct",
        cuts: [0, 0, 0, 0],
        uniform: true,
        max: 0,
        shortLimit: 500,
        longLimit: 7000,
        normalCuts: [0, 0],
    };
    /** 每个节点的子级计数（直接子级 / 全部后代），供条目上的 (1/2) 徽标使用。 */
    private childCounts: { direct: number; total: number }[] = [];
    /** 折叠状态**按文件**记忆：不同笔记的同名标题互不影响。 */
    private collapsePath = "";
    /** 每节占全文的**整数百分比**（line → 20~100，含子节）：只有达到阈值且在最小覆盖层上的节点才有条目。 */
    private shares = new Map<number, number>();
    /** 空小节（叶子节点且标题下没有任何可见字符）的行号。 */
    private emptyLeaves = new Set<number>();
    /** 逐行累计「可见字符数」（trim 后长度），用于判断某节是否真的空。 */
    private lineVisPrefix: number[] | null = null;

    /**
     * 预计算逐行累计字数。行索引 0 起，prefix[i] = 前 i 行的字数合计。
     * 传入的行数可能与 prefix 长度不一致（文件刚改过）→ 长度不符时视为无效，退回按行数估算。
     */
    private buildLinePrefix(content: string, filePath: string): void {
        const lines = content.split("\n");
        const prefix = new Array<number>(lines.length + 1);
        // 可见字符前缀：判断「空小节」不能只看字符数 —— 只有空行/空格的节字符数也不为 0
        const vis = new Array<number>(lines.length + 1);
        prefix[0] = 0;
        vis[0] = 0;
        for (let i = 0; i < lines.length; i++) {
            prefix[i + 1] = prefix[i] + lines[i].length;
            vis[i + 1] = vis[i] + lines[i].trim().length;
        }
        this.linePrefix = prefix;
        this.lineVisPrefix = vis;
        this.linePrefixPath = filePath;
    }

    /**
     * 计算「本节占比」与「空小节」（2026-11-01 用户新增需求）。
     *
     * ① 占比口径是**含子节**：用户要看的是「这一大块占全篇多重」，
     *    只算自身正文时父级永远很小，看不出美国联邦制这种大章。
     *    但父子会天然重复超标（父级的数字本来就包含子级）→ 只标**没有超标祖先**的那一层，
     *    同一片大块只出现一个百分比，不会满屏数字。
     * ② 空小节只判**叶子节点**：父级通常只有一句引言、下面直接挂子标题，
     *    把它们一并标绿就变成满屏绿色，反而看不出真正的空条。
     *
     * 口径用字符数（与导轨条厚度同源），不再跑一遍分词；代价是中英混排时会略微偏重英文。
     */
    private computeSharesAndEmpties(): void {
        this.shares.clear();
        this.emptyLeaves.clear();
        if (!this.linePrefix || this.linePrefixPath !== this.view.file?.path) return;
        const total = this.sectionChars(0, -1);
        if (total <= 0) return;

        // ---- ① 占比（最小覆盖：超标祖先下面的子级不再重复标） ----
        // 0 = 用户关闭该提示（设置项），但空小节判定照旧
        const raw = Number(this.host.settings.floatingTocShareThreshold ?? SHARE_ALERT_DEFAULT);
        const threshold = Number.isFinite(raw) ? Math.min(100, Math.max(0, Math.floor(raw))) : SHARE_ALERT_DEFAULT;
        if (threshold > 0) {
            const overStack: number[] = [];
            for (const n of this.nodes) {
                while (overStack.length > 0 && this.nodes[overStack[overStack.length - 1]].level >= n.level) {
                    overStack.pop();
                }
                const hasOverAncestor = overStack.length > 0;
                const chars = this.sectionChars(n.line, sectionEndLine(n.line, n.level, this.nodes));
                const pct = Math.round((chars / total) * 100);
                if (!hasOverAncestor && chars >= SHARE_MIN_CHARS && pct >= threshold) {
                    this.shares.set(n.line, pct);
                    overStack.push(n.index);
                }
            }
        }

        // ---- ② 空小节（叶子 + 标题下一行起到下一个标题之间无可见字符） ----
        for (const n of this.nodes) {
            if ((this.childCounts[n.index]?.total ?? 0) > 0) continue;
            const end = sectionEndLine(n.line, n.level, this.nodes);
            const to = end < 0 ? this.totalLines : end;
            if (this.visibleChars(n.line + 1, to) > 0) continue;
            this.emptyLeaves.add(n.line);
        }
    }

    /**
     * 每行字数、重复标题、空标题（2026-12-17）。
     * - 字数复用 computeSectionCounts（与旧「大纲与字数统计」同口径：标题行不计、父子不重复计）；
     * - 重复只判本文档内同名（normalize 归一化后出现次数 ≥2），不依赖全库索引是否就绪；
     * - 空标题 = 标题行去掉 # 后为空；空小节仍由 computeSharesAndEmpties 判。
     * 超大文档（> MAX_SEC_DOC_CHARS）跳过字数，避免卡顿。
     */
    private computeRowMeta(content: string): void {
        this.dupCounts.clear();
        this.rowWords.clear();
        this.titleEmpty.clear();
        for (const n of this.nodes) {
            if (!n.raw.replace(/^#+/, "").trim()) this.titleEmpty.add(n.line);
        }
        const counts = new Map<string, number>();
        for (const n of this.nodes) {
            const core = normalize(n.raw);
            counts.set(core, (counts.get(core) ?? 0) + 1);
        }
        for (const n of this.nodes) {
            const c = counts.get(normalize(n.raw)) ?? 0;
            if (c >= 2) this.dupCounts.set(n.line, c);
        }
        if (content.length > FloatingToc.MAX_SEC_DOC_CHARS) return;
        try {
            const lines = content.split("\n");
            const mode = this.host.settings.wordCountMode === "english" ? "english" : "chinese";
            const sectionCounts = computeSectionCounts(lines, scanHeadings(lines), mode);
            for (const it of sectionCounts) this.rowWords.set(it.line, it.selfCount);
        } catch {
            /* 字数算不出就不显示字数，不影响大纲本身 */
        }
    }

    /** 虚拟大纲编号：按标题出现顺序给每行分配编号（2026-12-17）。
     *  - 以本篇最浅层级为第 1 级（depth 0），同级递增、下级归零；
     *  - depth 0~2（前三层）显示完整路径：1 / 1.2 / 1.2.3；
     *  - depth ≥ 3（H4~H6）避免过长，显示「一级序号.H实际等级」如 1.H6。 */
    private computeNumbers(): void {
        this.numbers.clear();
        const counters = [0, 0, 0, 0, 0, 0];
        for (const n of this.nodes) {
            const d = Math.max(0, Math.min(5, n.depth));
            counters[d] += 1;
            for (let k = d + 1; k < 6; k++) counters[k] = 0;
            if (d <= 2) {
                this.numbers.set(n.line, counters.slice(0, d + 1).join("."));
            } else {
                const top = Math.max(1, counters[0]);
                this.numbers.set(n.line, `${top}.H${n.level}`);
            }
        }
    }

    /** 某段区间的可见字符数（trim 后），区间为 [startLine, endLine) */
    private visibleChars(startLine: number, endLine: number): number {
        const pre = this.lineVisPrefix;
        if (!pre || this.linePrefixPath !== this.view.file?.path) return 0;
        const a = Math.max(0, Math.min(startLine, pre.length - 1));
        const b = Math.max(a, Math.min(endLine, pre.length - 1));
        return pre[b] - pre[a];
    }

    /** 某节字数：优先前缀和精确取；不可用时退回"行数 × 40"的粗略估算（只为厚度，不必精确）。 */
    private sectionChars(startLine: number, endLine: number): number {
        const end = endLine < 0 ? this.totalLines : endLine;
        if (this.linePrefix && this.linePrefixPath === this.view.file?.path) {
            const a = Math.max(0, Math.min(startLine, this.linePrefix.length - 1));
            const b = Math.max(a, Math.min(end, this.linePrefix.length - 1));
            return this.linePrefix[b] - this.linePrefix[a];
        }
        return Math.max(0, end - startLine) * 40;
    }

    private structureEpoch = 0;
    private lastEpoch = -1;

    private bumpEpoch(): void {
        this.structureEpoch++;
    }

    private renderList(): void {
        // 渲染目标必须跟随"当前可见的那一套"：窄/移动 + 抽屉形态才用 drawerList
        this.mode = this.drawerVisible() ? "mobile" : "desktop";
        const list = this.listHost;
        if (!list) return;
        const sig = this.signature();
        // 签名变化 **或** 强制重建版本号变化才清空重建
        // （折叠状态不影响签名，必须靠 epoch，见 bumpEpoch 注释）
        if (sig !== this.lastSignature || this.structureEpoch !== this.lastEpoch) {
            this.lastSignature = sig;
            this.lastEpoch = this.structureEpoch;
            this.rendered = 0;
            this.itemEls = [];
            list.empty();
        }
        if (this.rendered >= this.nodes.length) {
            this.syncRowStates();
            this.replayFilterAfterRebuild();
            return;
        }
        // 长文档分片渲染：每批 60 条，避免一次性建几百个 DOM 卡住
        const batch = this.nodes.slice(this.rendered, this.rendered + CHUNK);
        for (const n of batch) list.appendChild(this.createItem(n));
        this.rendered += batch.length;
        if (this.rendered < this.nodes.length) {
            const tip = list.createDiv({ cls: "ftoc-loading", text: `加载中… ${this.rendered}/${this.nodes.length}` });
            setTimeout(() => {
                tip.remove();
                this.renderList();
            }, 16);
        } else {
            this.syncRowStates();
            this.replayFilterAfterRebuild();
        }
    }

    /**
     * 重建后重放搜索过滤（2026-10-05 交互审计）。
     * `applyFilter` 只在输入/Esc 时调用，而重建 item 时不会打 `is-filtered` ——
     * 结果「搜索框里还写着关键词、被过滤掉的行却全回来了」，界面自相矛盾。
     * 同时：命中的项若被**祖先折叠**藏住，等于"搜到了却看不见" → 过滤态下临时摘掉那层隐藏。
     */
    private replayFilterAfterRebuild(): void {
        if (!this.searchQuery && !this.onlyEmpty && !this.onlyDup) return;
        this.applyFilter();
        for (const n of this.nodes) {
            if (this.matches(n)) this.itemEls[n.index]?.removeClass("is-collapsed-hidden");
        }
    }

    private createItem(n: FtocNode): HTMLElement {
        const row = this.listHost!.createDiv({ cls: "ftoc-item" });
        row.setAttribute("data-line", String(n.line));
        row.setAttribute("data-index", String(n.index));
        row.setAttribute("data-depth", String(n.depth));
        row.setAttribute("role", "button");
        row.setAttribute("tabindex", "0");

        // 虚拟编号徽标放到**名称之前**（2026-12-17：取代 H1/H2 等级徽标）。
        // 方案：前三级显示完整路径 1 / 1.2 / 1.2.3；超过三级（H4~H6）只显示「一级序号.H级」如 1.H6，
        // 避免 1.2.3.4.5.6 这种长编号把标题挤没；真实 H 等级仍写进 aria-label。
        const numberLabel = this.numbers.get(n.line) ?? `H${n.level}`;
        const hBadge = row.createDiv({ cls: "ftoc-h ftoc-num", text: numberLabel });
        hBadge.setAttribute("aria-label", `编号 ${numberLabel} · H${n.level}`);

        // 名称与「（31%）」放在**同一个文本块**里：百分比必须紧贴名称、长标题换行时也跟着走；
        // 若做成同级 flex 兄弟，.ftoc-text 的 flex:1 会把它一路推到行尾。
        const isEmpty = this.emptyLeaves.has(n.line) || this.titleEmpty.has(n.line);
        const text = row.createDiv({ cls: "ftoc-text" });
        text.createSpan({ cls: "ftoc-text-label", text: n.text });
        // 「空」角标：只改字色在实机上太容易被当成"绿色主题"，补一个 9px 小标签
        // （用户 2026-11-01：「都同意你的意见」→ 采纳"加一个极轻的空字角标"）
        if (isEmpty) {
            text.createSpan({
                cls: "ftoc-empty-tag",
                text: "空",
                attr: { "aria-label": "空小节：标题下还没有正文" },
            });
        }
        const share = this.shares.get(n.line);
        if (share !== undefined) {
            text.createSpan({
                cls: "ftoc-share",
                text: `（${share}%）`,
                attr: { "aria-label": `本节（含子节）占全文 ${share}%` },
            });
        }
        // ⚠️ 不设 title：原生 tooltip 会弹出一块浮窗压在正文上（用户实测截图里的遮挡）。
        // 无障碍信息改用 aria-label（不产生视觉浮层）。
        text.setAttribute("aria-label", n.text);

        // 本节字数（2026-12-17 并入，原「大纲与字数统计」视图能力）：只显示字数，不显示行数
        const words = this.rowWords.get(n.line);
        if (words !== undefined) {
            row.createDiv({
                cls: "ftoc-words",
                text: words.toLocaleString(),
                attr: { "aria-label": `本节 ${words.toLocaleString()} 字` },
            });
        }

        // 空小节：没有子节、自身正文也没有一个字 → 字色 + 「空」角标（不加底色）。
        if (isEmpty) {
            row.addClass("is-empty-section");
            hBadge.setAttribute("aria-label", `编号 ${numberLabel} · H${n.level}（空小节）`);
        }

        if (n.hasChildren) {
            // 子级计数徽标 (直接子级/全部后代)：折叠前就知道这一节能收多少
            const cnt = this.childCounts[n.index];
            if (cnt && cnt.total > 0) {
                row.createSpan({ cls: "ftoc-count", text: `(${cnt.direct}/${cnt.total})` });
            }
            const k = collapseKey(n);
            const isCollapsed = this.collapsed.has(k);
            const fold = row.createEl("button", {
                cls: "ftoc-fold clickable-icon",
                attr: { "aria-label": "展开/折叠子级", type: "button" },
            });
            // 图标方向必须反映真实状态：折叠 ▶ / 展开 ▼（原来固定 chevron-right，
            // 折叠后看不出变化，加重了"点了没反应"的错觉）
            setIcon(fold, isCollapsed ? "chevron-right" : "chevron-down");
            fold.addEventListener("click", (e) => {
                e.stopPropagation();
                const nowCollapsed = !this.collapsed.has(k);
                if (nowCollapsed) this.collapsed.add(k);
                else this.collapsed.delete(k);
                // **只就地更新，绝不重建**（2026-10-19 移动端两处实测反馈）：
                //  ① 折叠不改变结构签名 / 字数 / 角标 → reload() 没有任何新信息可算；
                //  ② reload() 会 `list.empty()` 重建整列条目，手指下那颗按钮被移除 → 触摸端
                //     `:hover` 随之消失，桌面浮层命中 `:not(.is-pinned):not(:hover)` 立刻 display:none，
                //     表现就是「点折叠，面板收回，要再点一次打开」；
                //  ③ reload() 还会 `renderBars()` 把整列横条清空重排 → 视觉上「横条刷新」，
                //     且被折叠的条被压细后看着像「只剩几个横条」。折叠只该影响列表。
                this.applyCollapseNow();
                this.persistCollapsed();
                this.replayFilterAfterRebuild();
            });
            if (isCollapsed) fold.addClass("is-collapsed");
        }

        const timeSlot = row.createDiv({ cls: "ftoc-slot-time" });
        const flagSlot = row.createDiv({ cls: "ftoc-slot-flag" });

        // 「更多」按钮：hover / 键盘聚焦时才出现（用 opacity 占位，避免宽度跳动）
        const more = row.createDiv({
            cls: "ftoc-more",
            attr: { "aria-label": `「${n.text}」的更多操作`, role: "button", tabindex: "0" },
        });
        setIcon(more, "more-horizontal");
        const openMenu = (e: Event): void => {
            // 必须阻止冒泡：否则会同时触发整行的「跳转到这一节」
            e.stopPropagation();
            e.preventDefault();
            this.openItemMenu(n, more);
        };
        more.addEventListener("click", openMenu);
        more.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") openMenu(e);
        });

        row.addEventListener("click", (e) => {
            this.markUserScrolled();
            void this.jumpTo(n, e.ctrlKey || e.metaKey);
        });
        row.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                void this.jumpTo(n);
            }
        });
        // 移动端点按即关闭抽屉；桌面不关
        row.addEventListener("click", () => {
            if (this.drawerVisible()) this.closeDrawer();
        });

        this.itemEls.push(row);
        this.paintRow(n, row, timeSlot, flagSlot);
        return row;
    }

    /** 画一个条目的时间徽标与治理角标 */
    private paintRow(
        n: FtocNode,
        row: HTMLElement,
        timeSlot: HTMLElement,
        flagSlot: HTMLElement
    ): void {
        timeSlot.empty();
        flagSlot.empty();
        const info = this.times.get(n.line);
        if (info) {
            const chip = timeSlot.createEl("span", { cls: "ftoc-time" });
            const label = info.label ? `${info.head} ${info.label}` : info.head;
            chip.textContent = label;
            chip.setAttribute("aria-label", `时间：${label}（点击编辑）`);
            chip.addEventListener("click", (e) => {
                e.stopPropagation();
                this.editTime(n, chip);
            });
            // 只做色点不做整行底色，避免和"当前项高亮"打架
            if (info.precision === "year" || info.precision === "month" || info.precision === "day") {
                chip.addClass("ftoc-time-dated");
            } else {
                chip.addClass("ftoc-time-period");
            }
        }
        // 章节分角标：不依赖治理角标开关，flags 为空时也要显示
        this.paintScore(n, flagSlot);
        // 重复标题角标（2026-12-17）：不依赖治理角标开关 —— 本篇同名 ≥2 就标琥珀色「×N」
        const dupN = this.dupCounts.get(n.line) ?? 0;
        if (dupN >= 2) {
            this.itemEls[n.index]?.addClass("is-dup");
            flagSlot.createSpan({
                cls: "ftoc-dup-count",
                text: `×${dupN}`,
                attr: { "aria-label": `重复标题：本篇同名 ${dupN} 处` },
            });
        }
        const f = this.flags.get(n.line);
        if (!f) return;
        // 文本级标记（用户 2026-10-05：重复大纲光靠 emoji 角标不够醒目）：
        // · 本文档内同名 = **红色实线下划线**（真需要处理，最该被看见）
        // · 全库已收录 = **点状下划线**（有参考价值但不必天天处理，故意做轻，避免"满屏噪音"）
        // 为什么用下划线而不是高亮：底色这个语义槽已被"当前项(is-active)"和 hover 占用，
        // 再叠一层高亮就分不清三者的区别了；下划线是就地标记，不抢底色语义。
        this.itemEls[n.index]?.toggleClass("is-collected", !!f.collected);
        // 角标一律用 aria-label 而不是 title：原生 tooltip 会弹一块浮窗压住正文
        // 2026-12-05：旗帜全部改走 setIcon（★ 之前被 emoji 正则误判成彩色字符）
        const flag = (cls: string, iconName: string, label: string): void => {
            const el = flagSlot.createSpan({ cls: `ftoc-flag ${cls}`, attr: { "aria-label": label } });
            setIcon(el, iconName);
        };
        if (f.dup && dupN < 2) flag("ftoc-flag-dup", "copy", "本文档内存在同名标题");
        if (f.collected) flag("ftoc-flag-got", "book-marked", "全库已收录过");
        if (f.starred) flag("ftoc-flag-star", "star", "已收藏");
        if (f.readState === "done") flag("ftoc-flag-done", "circle-check", "已读");
        else if (f.readState === "reading") flag("ftoc-flag-reading", "circle-dot", "在读");
        if (f.tooLong) flag("ftoc-flag-long", "alert-triangle", `本节自身正文 ${f.words ?? 0} 字，建议拆分`);
    }

    // ===== 每条大纲的「更多」菜单 =====

    /**
     * 跳到本节 → 调主插件的「对比大纲内容（Diff）」。
     *
     * 为什么先跳再执行：那条命令是 editorCallback，按**光标所在标题**去找同名标题对比 ——
     * 所以必须先让光标落到这一节（jumpTo 正是干这个的），否则会去对比光标碰巧停着的那个标题。
     * 复用现成命令而不是重写 diff：既省代码，也保证与命令面板入口行为一致。
     */
    private async compareWithDuplicate(n: FtocNode): Promise<void> {
        await this.jumpTo(n);
        // ⚠️ `app.commands` 未进本仓 obsidian.d.ts 的 App 类型（与 main.ts 既有写法一致）→ 断言绕过
        (this.host.app as unknown as { commands: { executeCommandById: (id: string) => void } }).commands.executeCommandById(
            "heading-duplicate-detector:compare-heading-content"
        );
    }

    /**
     * 打开单条大纲的更多操作菜单。
     *
     * 所有条目都收敛进这一个菜单，避免每行常驻一排图标把浮层挤成图标墙；
     * 也避免"点了菜单项就顺手跳走"——菜单里除跳转类外都是**原地操作**。
     */
    private openItemMenu(n: FtocNode, anchor: HTMLElement): void {
        const file = this.view.file;
        if (!file) return;
        const menu = new Menu();

        // ---- 章节评分（人工 1–6 分，放顶部：本菜单最高频的新动作）----
        if (this.host.settings.sectionScorePanel !== false) {
            const secGrade = this.secGrades.get(n.line);
            const secNth = this.secNth.get(n.line) ?? 1;
            if (secGrade) {
                const manual = parseScoreMark(n.raw);
                const auto = suggestScore(secGrade);
                const irrelevant =
                    this.host.sectionReview?.isIrrelevant(file.path, n.raw, secNth) ?? false;
                menu.addItem((i) =>
                    i.setTitle(
                        manual === null
                            ? `章节评分：${auto} 分（自动建议 · ${secGrade.tier}）`
                            : `章节评分：${manual} 分（已写进标题）`
                    )
                        .setIcon("gauge")
                        .setDisabled(true)
                );
                for (let s = 1; s <= 6; s++) {
                    menu.addItem((i) =>
                        i.setTitle(`${s} 分${manual === s ? "  ✓" : ""}`)
                            .setIcon(manual === s ? "check" : "dot")
                            .onClick(() => {
                                void this.host
                                    .sectionReview?.setScore(file.path, n.line, n.raw, s)
                                    .then((ok) => {
                                        if (ok) this.afterScoreChange(file.path);
                                    });
                            })
                    );
                }
                if (manual !== null) {
                    menu.addItem((i) =>
                        i.setTitle("清除人工评分（删掉标题里的（★N））")
                            .setIcon("eraser")
                            .onClick(() => {
                                void this.host
                                    .sectionReview?.setScore(file.path, n.line, n.raw, null)
                                    .then((ok) => {
                                        if (ok) this.afterScoreChange(file.path);
                                    });
                            })
                    );
                }
                menu.addItem((i) =>
                    i.setTitle(irrelevant ? "取消「不相关」" : "标为不相关（不计入文档分）")
                        .setIcon(irrelevant ? "eye" : "eye-off")
                        .onClick(() => {
                            this.host.sectionReview?.toggleIrrelevant(file.path, n.raw, secNth);
                            this.afterScoreChange(file.path);
                        })
                );
                menu.addSeparator();
            }
        }

        // ---- 这一节多大（OD-15 ①：字数口径与「大纲字数」视图同源，就地给一行结论）----
        menu.addItem((i) =>
            i.setTitle("这一节多少字")
                .setIcon("hash")
                .onClick(() => void this.showSectionWordCount(n))
        );
        menu.addSeparator();

        // ---- 复制类 ----
        menu.addItem((i) =>
            i.setTitle("复制本节全文（含子标题）")
                .setIcon("copy")
                .onClick(() => void this.copySection(n))
        );
        menu.addItem((i) =>
            i.setTitle("复制本节（标题 + 自身正文，不含子章节）")
                .setIcon("clipboard-list")
                .onClick(() => void this.copySectionWithHeading(n))
        );
        menu.addItem((i) =>
            i.setTitle("复制大纲名称")
                .setIcon("type")
                .onClick(() => void this.copyName(n))
        );
        menu.addItem((i) =>
            i.setTitle("复制 Obsidian 链接")
                .setIcon("link")
                .onClick(() => void this.copyLink(n))
        );
        menu.addSeparator();

        // ---- 跳转 / 定位类 ----
        menu.addItem((i) =>
            i.setTitle("跳到这一节")
                .setIcon("arrow-right")
                .onClick(() => {
                    void this.jumpTo(n);
                    if (this.drawerVisible()) this.closeDrawer();
                })
        );
        menu.addItem((i) =>
            i.setTitle("折叠/展开这一节的正文")
                .setIcon("fold-vertical")
                .onClick(() => this.toggleFoldAt(n.line))
        );

        // ---- 重复相关（**只在确实是重复标题时才出现**，普通条目看不到这两项）----
        // 判据：本文档内同名（用 normalize 现算，不依赖"治理角标"开关是否打开）或已标记为重复/已收录。
        const selfDup = this.nodes.some(
            (o) => o.index !== n.index && normalize(o.raw) === normalize(n.raw)
        );
        if (selfDup || this.flags.get(n.line)?.dup || this.flags.get(n.line)?.collected) {
            menu.addSeparator();
            menu.addItem((i) =>
                i.setTitle("在重复大纲浏览器中查看")
                    .setIcon("search")
                    .onClick(() => {
                        // 同上：app.commands 不在本仓 App 类型里
                        (
                            this.host.app as unknown as {
                                commands: { executeCommandById: (id: string) => void };
                            }
                        ).commands.executeCommandById("heading-duplicate-detector:open-duplicate-browser");
                        new Notice(`已打开重复大纲浏览器 —— 在它的搜索框里输入「${n.text}」即可定位`);
                    })
            );
            if (selfDup) {
                menu.addItem((i) =>
                    i.setTitle("与同名标题对比（Diff）")
                        .setIcon("git-compare")
                        .onClick(() => void this.compareWithDuplicate(n))
                );
            }
        }

        // ---- 治理类（复用主插件既有能力，不重复实现）----
        const starred = !!this.flags.get(n.line)?.starred;
        menu.addItem((i) =>
            i.setTitle(starred ? "取消收藏这一节" : "收藏这一节")
                .setIcon(starred ? "bookmark-x" : "bookmark")
                .onClick(() => void this.toggleBookmark(n))
        );
        if (!starred && typeof this.host.addBookmarkAtGroup === "function") {
            // OD-15 ②：平时一键收藏到默认位置；这里补一条「自己挑/新建分组」的路
            menu.addItem((i) =>
                i.setTitle("收藏到指定分组…（可新建）")
                    .setIcon("folder-plus")
                    .onClick(() => void this.bookmarkIntoGroup(n))
            );
        }
        const timed = this.times.has(n.line);
        menu.addItem((i) =>
            i.setTitle(timed ? "修改时间标记" : "给这一节打时间标记")
                .setIcon("clock")
                .onClick(() => void this.editTimeByMenu(n))
        );
        if (timed) {
            menu.addItem((i) =>
                i.setTitle("删除时间标记")
                    .setIcon("clock-x")
                    .onClick(() => void this.clearTime(n))
            );
        }
        // 宿主注入规范化执行面才给入口，不留点了降级提示的死按钮
        const normRun = (this.host as unknown as { runNormalizeHeadings?: unknown }).runNormalizeHeadings;
        if (typeof normRun === "function") {
            menu.addItem((i) =>
                i.setTitle("规范化这一节的标题")
                    .setIcon("wand-sparkles")
                    .onClick(() => void this.normalizeHeading(n))
            );
        }
        // P4-4：宿主注入了导出执行面才给入口，不留点了降级提示的死按钮
        const exportRun = (this.host as unknown as { runExportSection?: unknown }).runExportSection;
        if (typeof exportRun === "function") {
            menu.addItem((i) =>
                i.setTitle("导出这一节为 Markdown")
                    .setIcon("file-down")
                    .onClick(() => void this.exportSection(n))
            );
        }

        // 用按钮的屏幕位置而不是鼠标事件定位：键盘触发（Enter/空格）时没有
        // clientX，用 showAtMouseEvent 会把菜单开到 (0,0)。
        const rect = anchor.getBoundingClientRect();
        menu.showAtPosition({ x: Math.max(8, rect.left), y: rect.bottom + 4 });
    }

    private async writeClipboard(text: string, label: string): Promise<void> {
        if (!text.trim()) {
            new Notice("这一节没有可复制的内容", NOTICE_MS.normal);
            return;
        }
        try {
            await copyToClipboard(text);
            new Notice(`已复制${label}`, NOTICE_MS.normal);
        } catch (e) {
            console.error("[HDD] 复制失败:", e);
            new Notice("复制失败，详情见控制台。", NOTICE_MS.important);
        }
    }

    /** 复制整节：从本标题行到下一个同级/更高级标题之前（不含） */
    private async copySection(n: FtocNode): Promise<void> {
        const file = this.view.file;
        if (!file) return;
        const content = await this.host.app.vault.cachedRead(file);
        const end = sectionEndLine(n.line, n.level, this.nodes);
        const text = buildSectionText(content, n.line, end);
        const kb = Math.round(text.length / 100) / 10;
        await this.writeClipboard(text, `本节全文（约 ${kb}k 字）`);
    }

    /** 复制大纲名称（剥掉行内 markdown 语法，拿到的就是干净标题） */
    private async copyName(n: FtocNode): Promise<void> {
        await this.writeClipboard(n.text, `大纲名称：${n.text}`);
    }

    /**
     * 复制「标题 + 本节自身正文」，**到第一个子标题为止**（OD-15 ③）。
     *
     * 与「复制本节全文（含子标题）」是两件事：这里要的是能直接贴进别处的
     * 一小节，不要把整棵子树拖过去。
     */
    private async copySectionWithHeading(n: FtocNode): Promise<void> {
        const file = this.view.file;
        if (!file) return;
        const content = await this.host.app.vault.cachedRead(file);
        const lines = content.split("\n");
        let selfEnd = lines.length;
        for (let i = n.line + 1; i < lines.length; i++) {
            if (/^\s{0,3}#{1,6}\s/.test(lines[i])) {
                selfEnd = i;
                break;
            }
        }
        const text = buildSectionText(content, n.line, selfEnd);
        const kb = Math.round(text.length / 100) / 10;
        await this.writeClipboard(text, `本节（标题 + 自身正文，约 ${kb}k 字）`);
    }

    /**
     * 「这一节多少字」（OD-15 ①）：就地弹一行结论，不跳视图。
     *
     * 口径必须与「大纲字数」视图一致 —— 所以直接调同一个 `computeSectionCounts`，
     * 不自己数行数（面板里那套已经把标题行排除、父子不重复计）。
     */
    private async showSectionWordCount(n: FtocNode): Promise<void> {
        const file = this.view.file;
        if (!file) return;
        try {
            const content = await this.host.app.vault.cachedRead(file);
            const lines = content.split("\n");
            const mode = this.host.settings.wordCountMode === "english" ? "english" : "chinese";
            const counts = computeSectionCounts(lines, scanHeadings(lines), mode);
            const hit = counts.find((c) => c.line === n.line);
            if (!hit) {
                new Notice("没算到这一节的字数（标题可能刚改过，稍等再试）。", NOTICE_MS.normal);
                return;
            }
            const unit = mode === "english" ? "词" : "字";
            new Notice(
                `${n.text}：本节 ${hit.selfCount.toLocaleString()} ${unit} · 含子章节 ${hit.totalCount.toLocaleString()} ${unit}`,
                NOTICE_MS.important
            );
        } catch (e) {
            console.error("[HDD] 章节字数统计失败:", e);
            new Notice("字数统计失败，详情见控制台。", NOTICE_MS.important);
        }
    }

    /**
     * 收藏到指定分组（OD-15 ②）：弹既有的「添加书签」框（能在里面直接新建文件夹），
     * 确认后走主插件 `addBookmarkAtGroup` 装配软锚点 —— 与命令入口同一套逻辑。
     */
    private async bookmarkIntoGroup(n: FtocNode): Promise<void> {
        const file = this.view.file;
        const store = this.host.bookmarkStore;
        const add = this.host.addBookmarkAtGroup;
        if (!file || !store || typeof add !== "function") {
            new Notice("当前不可用", NOTICE_MS.normal);
            return;
        }
        const choice = await BookmarkAddModal.choose(this.host.app, store, file.path, n.raw, null);
        if (!choice) return; // 取消 = 放弃本次收藏
        const res = await add.call(this.host, file.path, n.line, choice.folderId ?? undefined);
        if (res === "added") {
            new Notice(
                choice.folderId ? `已收藏到「${choice.title || n.text}」所在分组` : "已收藏到顶层",
                NOTICE_MS.normal
            );
            await this.reload(true);
        } else if (res === "duplicate") {
            new Notice("这一节已经收藏过了", NOTICE_MS.normal);
        } else {
            new Notice("没能收藏：收藏功能未启用，或这一节的层级超过「收藏最大层级」。", NOTICE_MS.important);
        }
    }

    private async copyLink(n: FtocNode): Promise<void> {
        const file = this.view.file;
        if (!file) return;
        await this.writeClipboard(`[[${file.basename}#${escapeHeadingAnchorForWikilink(n.raw)}|${n.text}]]`, "Obsidian 链接");
    }

    /** 收藏/取消收藏：走主插件既有的按行号接口，行为与命令/右键菜单完全一致 */
    private async toggleBookmark(n: FtocNode): Promise<void> {
        const file = this.view.file;
        const toggle = this.host.toggleBookmarkAt;
        if (!file || typeof toggle !== "function") {
            new Notice("当前不可用", NOTICE_MS.normal);
            return;
        }
        try {
            await toggle.call(this.host, file.path, n.line);
            await this.reload(true);
        } catch (e) {
            console.error("[HDD] 收藏失败:", e);
            new Notice("操作失败，详情见控制台。", NOTICE_MS.important);
        }
    }

    private async clearTime(n: FtocNode): Promise<void> {
        const file = this.view.file;
        if (!file || !this.host.timeTags) return;
        try {
            await this.host.timeTags.clear(file, n.line);
            new Notice("已删除时间标记", NOTICE_MS.normal);
            await this.reload(true);
        } catch (e) {
            console.error("[HDD] 删除时间标记失败:", e);
            new Notice("删除失败，详情见控制台。", NOTICE_MS.important);
        }
    }

    /** 菜单触发的打标记：复用主插件的 promptText 弹窗，与命令入口同一套 UI */
    private async editTimeByMenu(n: FtocNode): Promise<void> {
        const anyHost = this.host as unknown as {
            timeTags?: { read(f: TFile, l: number): Promise<string | null>; write(f: TFile, l: number, t: string): Promise<boolean> };
            promptHeadingTime?: (n: { line: number; text: string }) => Promise<void>;
        };
        if (anyHost.promptHeadingTime) {
            await anyHost.promptHeadingTime(n);
            await this.reload(true);
            return;
        }
        // 兜底：主插件没提供入口时，直接就地编辑
        const row = this.itemEls[n.index];
        const chip = row?.querySelector<HTMLElement>(".ftoc-time");
        if (chip) this.editTime(n, chip);
    }

    /**
     * 规范化这一节的标题。
     * 复用主插件的 runNormalizeHeadings（它基于**光标行**），所以先把光标挪过去、
     * 跑完再挪回原位 —— 不重复实现标题改写与「同步修复入链」这套逻辑。
     */
    private async normalizeHeading(n: FtocNode): Promise<void> {
        const editor = this.view.editor;
        const run = (this.host as unknown as { runNormalizeHeadings?: (v: MarkdownView) => Promise<void> })
            .runNormalizeHeadings;
        if (!editor || typeof run !== "function") {
            new Notice("当前视图不支持该操作", NOTICE_MS.normal);
            return;
        }
        const prev = editor.getCursor();
        editor.setCursor({ line: n.line, ch: 0 });
        try {
            await run.call(this.host, this.view);
        } finally {
            // 光标复位：不能让"点了菜单"就跳走光标
            if (this.view.editor) this.view.editor.setCursor(prev);
            // 标题文本被规范化了 → 属于结构变化，重建即可（不加 force 也行，
            // 但标题文案变短/变长会让签名变化，这里保险起见强制重算）
            await this.reload(true);
        }
    }

    /** 导出这一节为 Markdown：同样复用主插件的 runExportSection（基于光标行） */
    private async exportSection(n: FtocNode): Promise<void> {
        const editor = this.view.editor;
        const run = (this.host as unknown as { runExportSection?: (e: unknown, v: MarkdownView) => Promise<void> })
            .runExportSection;
        if (!editor || typeof run !== "function") {
            new Notice("当前为阅读视图，无法导出章节", NOTICE_MS.normal);
            return;
        }
        const prev = editor.getCursor();
        editor.setCursor({ line: n.line, ch: 0 });
        try {
            await run.call(this.host, editor, this.view);
        } finally {
            if (this.view.editor) this.view.editor.setCursor(prev);
        }
    }

    private matches(n: FtocNode): boolean {
        if (this.onlyEmpty && !this.emptyLeaves.has(n.line) && !this.titleEmpty.has(n.line)) return false;
        if (this.onlyDup && (this.dupCounts.get(n.line) ?? 0) < 2) return false;
        if (!this.searchQuery) return true;
        return fuzzyMatch(this.searchQuery, n.text);
    }
    private applyFilter(): void {
        let visible = 0;
        for (const n of this.nodes) {
            const ok = this.matches(n);
            if (ok) visible++;
            this.itemEls[n.index]?.toggleClass("is-filtered", !ok);
        }
        this.listHost?.toggleClass(
            "has-filter",
            visible === 0 && (this.searchQuery.length > 0 || this.onlyEmpty || this.onlyDup)
        );
        this.renderFilterChips(visible);
    }

    /**
     * 把当前生效的过滤条件渲染成一行 chip（空条件时整行隐藏）。
     * chip 只做两件事：说清「现在筛的是什么」+ 点 × 就取消它。
     */
    private renderFilterChips(visible?: number): void {
        const bar = this.filterBar;
        if (!bar) return;
        bar.empty();
        const chips: Array<{ text: string; clear: () => void }> = [];
        if (this.onlyEmpty) chips.push({ text: "只看空小节", clear: () => this.toggleOnlyEmpty() });
        if (this.onlyDup) chips.push({ text: "只看重复标题", clear: () => this.toggleOnlyDup() });
        if (this.searchQuery.trim()) {
            chips.push({ text: `关键词：${this.searchQuery.trim()}`, clear: () => this.clearSearch() });
        }
        if (chips.length === 0) {
            bar.toggleClass("is-empty", true);
            return;
        }
        bar.toggleClass("is-empty", false);
        for (const c of chips) {
            const chip = bar.createEl("button", {
                cls: "ftoc-filterchip",
                attr: { type: "button", title: `${c.text} · 点击取消`, "aria-label": `${c.text}，点击取消该过滤` },
            });
            chip.createSpan({ text: c.text });
            const x = chip.createSpan({ cls: "ftoc-filterchip-x", text: "×" });
            x.setAttribute("aria-hidden", "true");
            chip.addEventListener("click", (e) => {
                e.stopPropagation();
                c.clear();
            });
        }
        if (typeof visible === "number" && visible === 0) {
            bar.createSpan({ cls: "ftoc-filterchip-none", text: "没有命中的标题" });
        }
    }

    /** 清空关键词（chip 取消用）：同步输入框显示，避免"chip 没了但框里还有字"。 */
    private clearSearch(): void {
        this.searchQuery = "";
        const input = this.panelEl?.querySelector<HTMLInputElement>(".ftoc-search-input");
        if (input) input.value = "";
        this.applyFilter();
    }

    /**
     * 就地应用折叠结果（O(n)，**不重建 DOM**）。
     *
     * 为什么不能靠重建：折叠状态存在 Set 里、不影响结构签名，重建路径一旦走「只同步状态」
     * 分支就静默无效（历史上踩过两次）。而强行 bumpEpoch 重建又会把整列条目与横条清空重排 ——
     * 触摸端表现为「面板收回」（hover 目标被移除）与「横条闪一下只剩几条」（2026-10-19 用户实测）。
     *
     * ⚠️ 必须同步写 `collapsedHidden`：`syncActiveClasses()` 每次滚动都会按该字段重设行隐藏，
     * 不更新的话下一次滚动就把刚折叠的行又放出来（"折叠被撤销"的老症状）。
     *
     * ⚠️ 导轨条**不随折叠变化**：它是全篇结构导航（可点任意节），折叠只是列表的阅读便利。
     */
    private applyCollapseNow(): void {
        let hideFromDepth = Infinity;
        for (const n of this.nodes) {
            // 遇到同级/更高级 → 已离开被折叠的子树，解除隐藏
            if (n.depth < hideFromDepth) hideFromDepth = Infinity;
            const hidden = hideFromDepth !== Infinity;
            n.collapsedHidden = hidden;
            this.itemEls[n.index]?.toggleClass("is-collapsed-hidden", hidden);
            if (hidden || !n.hasChildren) continue;
            const isCollapsed = this.collapsed.has(collapseKey(n));
            this.itemEls[n.index]?.toggleClass("is-collapsed", isCollapsed);
            const fold = this.itemEls[n.index]?.querySelector<HTMLElement>(".ftoc-fold");
            if (fold) {
                setIcon(fold, isCollapsed ? "chevron-right" : "chevron-down");
                fold.toggleClass("is-collapsed", isCollapsed);
            }
            if (isCollapsed) hideFromDepth = n.depth + 1;
        }
    }

    private toggleAll(): void {
        if (this.collapsed.size > 0) this.collapsed.clear();
        else for (const n of this.nodes) if (n.hasChildren) this.collapsed.add(collapseKey(n));
        this.persistCollapsed();
        // 与单条折叠同路：就地更新，不重建（理由见 applyCollapseNow 注释）
        this.applyCollapseNow();
        this.replayFilterAfterRebuild();
    }

    /** 全部展开（幂等：已经全展开时不做无用工，也不闪一下）。 */
    private expandAll(): void {
        if (this.collapsed.size === 0) return;
        this.collapsed.clear();
        this.persistCollapsed();
        this.applyCollapseNow();
        this.replayFilterAfterRebuild();
    }

    /** 全部折叠（幂等：已经全折叠时不重复写状态）。 */
    private collapseAll(): void {
        const next = new Set<string>();
        for (const n of this.nodes) if (n.hasChildren) next.add(collapseKey(n));
        if (next.size === 0) return;
        this.collapsed = next;
        this.persistCollapsed();
        this.applyCollapseNow();
        this.replayFilterAfterRebuild();
    }

    /**
     * 折叠状态**按文件**持久化（用户 2026-10-05：希望收起后一直保持）。
     * 为什么按文件而非全局：折叠键是 `level::text`，全局存会让"A 笔记里收起的同名标题"
     * 在 B 笔记里也莫名其妙收起 —— 那是串味，不是记忆。
     */
    private persistCollapsed(): void {
        const p = this.view.file?.path;
        if (!p) return;
        const s = this.host.settings;
        const map = { ...(s.floatingTocCollapsedByFile ?? {}) };
        if (this.collapsed.size === 0) delete map[p];
        else map[p] = [...this.collapsed].slice(-300);
        s.floatingTocCollapsedByFile = map;
        void this.host.saveSettings();
    }

    /** 切文件时把该文件的折叠状态取回来（同一视图内切换笔记也生效）。 */
    private restoreCollapsed(): void {
        const p = this.view.file?.path ?? "";
        if (p === this.collapsePath) return;
        this.collapsePath = p;
        this.collapsed = new Set(this.host.settings.floatingTocCollapsedByFile?.[p] ?? []);
    }

    // ===== 时间徽标就地编辑 =====

    private editTime(n: FtocNode, chip: HTMLElement): void {
        const file = this.view.file;
        if (!file) return;
        const input = chip.parentElement?.createEl("input", {
            cls: "ftoc-time-input",
            attr: { type: "text", "aria-label": "编辑时间" },
        }) as HTMLInputElement;
        if (!input) return;
        const cur = this.times.get(n.line);
        input.value = cur ? (cur.label ? `${cur.head} ${cur.label}` : cur.head) : "";
        input.focus();
        input.select();
        chip.addClass("is-hidden");
        const finish = async (save: boolean): Promise<void> => {
            input.remove();
            chip.removeClass("is-hidden");
            if (!save) return;
            try {
                await this.host.timeTags.write(file, n.line, input.value);
                await this.reload(true);
                new Notice(input.value.trim() ? "已保存时间标记" : "已删除时间标记", NOTICE_MS.normal);
            } catch (e) {
                console.error("[HDD] 写入时间标记失败:", e);
                new Notice("写入时间标记失败，详情见控制台。", NOTICE_MS.important);
            }
        };
        input.addEventListener("keydown", (e) => {
            e.stopPropagation();
            if (e.isComposing || e.keyCode === 229) return;
            if (e.key === "Enter") void finish(true);
            else if (e.key === "Escape") void finish(false);
        });
        input.addEventListener("blur", () => void finish(true));
    }

    // ===== 跳转 =====

    private async jumpTo(n: FtocNode, fold = false): Promise<void> {
        const file = this.view.file;
        if (!file) return;
        if (fold) {
            this.toggleFoldAt(n.line);
            return;
        }
        const editor = this.view.editor;
        if (editor) {
            editor.setCursor({ line: n.line, ch: 0 });
            editor.scrollIntoView({ from: { line: n.line, ch: 0 }, to: { line: n.line, ch: 0 } }, true);
            // 闪整段小节而不是只闪标题行：跳过去一眼能看清落到哪一节
            let to = n.line;
            const next = this.nodes.find((m) => m.line > n.line && m.level <= n.level);
            to = next ? next.line - 1 : Math.max(n.line, editor.lineCount() - 1);
            flashHighlight(editor, n.line, to);
        } else {
            const pv = this.view.contentEl.querySelector(".markdown-preview-view");
            const els = Array.from(pv?.querySelectorAll("h1,h2,h3,h4,h5,h6") ?? []) as HTMLElement[];
            let target = els[n.index];
            if (!target || target.tagName !== `H${n.level}` || target.textContent?.trim() !== n.text) {
                target = els.find((el) => el.tagName === `H${n.level}` && el.textContent?.trim() === n.text) ?? target;
            }
            if (target) {
                target.scrollIntoView({ block: "center" });
                flashReadViewHeading(target);
            }
        }
        this.scheduleUpdate();
    }

    /** Ctrl+点击：折叠/展开该节正文（抄 floating-toc 的 applyFoldInfo 交互） */
    private toggleFoldAt(line: number): void {
        try {
            const info: any = (this.view as any).currentMode;
            if (!info || typeof info.getFoldInfo !== "function") return;
            const folds = info.getFoldInfo()?.folds ?? [];
            const at = folds.findIndex((f: any) => f.from === line);
            if (at >= 0) folds.splice(at, 1);
            else folds.push({ from: line, to: line + 1 });
            info.applyFoldInfo({ folds, lines: this.view.editor.lineCount() });
        } catch (e) {
            console.error("[HDD] 折叠正文失败:", e);
        }
    }

    private async scrollToEdge(edge: "top" | "bottom"): Promise<void> {
        // 滚动逻辑抽到 floating-toc-scroll.ts（无重依赖纯函数），便于离线集成测试（npm run sim）。
        scrollToEdge(this.view as any, edge);
    }

    private async copyToc(): Promise<void> {
        const lines = this.nodes.map(
            (n) => `${"    ".repeat(Math.max(0, n.depth))}- [[#${escapeHeadingAnchorForWikilink(n.raw)}]]`
        );
        await copyToClipboard(lines.join("\n"));
        new Notice(`已复制 ${lines.length} 条大纲`, NOTICE_MS.normal);
    }

    // ===== 滚动 / 光标跟踪 =====

    private viewListeners: Component | null = null;

    private registerViewListeners(): void {
        // 形态切换会重复调用本方法：先卸掉上一批，否则每次拖窗口边缘都会
        // 往 workspace 上再挂 2 个监听、往 DOM 上再挂 3 个（用完就丢）。
        this.viewListeners?.unload();
        const bag = new Component();
        bag.load();
        this.viewListeners = bag;
        this.register(() => bag.unload());

        this.preview = this.view.getMode() === "preview";
        this.bindScroll();
        // 模式切换（编辑 ↔ 阅读）后滚动容器会换对象，必须重新绑定。
        // `view.on("mode-change")` 在 Obsidian 类型里并不存在，layout-change 才是正解。
        bag.registerEvent(
            this.host.app.workspace.on("layout-change", () => {
                const wasPreview = this.preview;
                this.preview = this.view.getMode() === "preview";
                if (wasPreview !== this.preview) this.bindScroll();
                this.scheduleUpdate();
            })
        );
        bag.registerEvent(
            this.host.app.workspace.on("editor-change", () => this.scheduleUpdate())
        );
        // 用户在目录里滚轮/拖动 → 挂起自动跟随
        const root = this.root ?? this.mobileBar ?? this.drawer;
        if (!root) return;
        bag.registerDomEvent(root, "wheel", () => this.markUserScrolled(), { passive: true });
        bag.registerDomEvent(root, "touchmove", () => this.markUserScrolled(), { passive: true });
        bag.registerDomEvent(root, "pointerdown", () => this.markUserScrolled());
    }

    private boundScrollEl: HTMLElement | null = null;
    private boundScrollFn: (() => void) | null = null;

    private bindScroll(): void {
        this.unbindScroll();
        const el = this.scroller();
        if (!el) return;
        const fn = () => {
            if (this.scrollTimer) clearTimeout(this.scrollTimer);
            // 16ms 尾沿节流 + passive（抄 next-toc）
            this.scrollTimer = setTimeout(() => this.scheduleUpdate(), 16);
        };
        el.addEventListener("scroll", fn, { passive: true });
        this.boundScrollEl = el;
        this.boundScrollFn = fn;
    }

    private unbindScroll(): void {
        if (this.boundScrollEl && this.boundScrollFn) {
            this.boundScrollEl.removeEventListener("scroll", this.boundScrollFn);
        }
        this.boundScrollEl = null;
        this.boundScrollFn = null;
    }

    private scroller(): HTMLElement | null {
        if (this.preview) return this.view.contentEl.querySelector<HTMLElement>(".markdown-preview-view");
        // `Editor.cm` 不在 obsidian 的公开类型里，但全插件都在用（flash-highlight 同款）
        const cm = (this.view.editor as unknown as { cm?: { dom?: HTMLElement } })?.cm;
        return (
            this.view.contentEl.querySelector<HTMLElement>(".cm-scroller") ??
            cm?.dom?.querySelector<HTMLElement>(".cm-scroller") ??
            null
        );
    }

    /** 用户手动操作目录 → 暂停自动跟随 */
    private markUserScrolled(): void {
        this.userScrollUntil = Date.now() + FOLLOW_QUIET_MS;
    }

    private scheduleUpdate(): void {
        if (this.destroyed || this.rafId != null) return;
        this.rafId = requestAnimationFrame(() => {
            this.rafId = null;
            this.update();
        });
    }

    private update(): void {
        if (this.destroyed) return;
        // 提醒横幅展开/折叠、编辑工具栏或查找替换栏开合都会改变起点 → 跟着挪。
        // 只在真的变化时才写样式；测量本身也节流到 260ms（getBoundingClientRect 会强制布局，
        // 每帧都量会在滚动时抖）。
        if (Date.now() - this.lastTopProbe > 260) {
            this.lastTopProbe = Date.now();
            // 查找栏开合不一定改变避让高度，但必须立刻切胶囊显隐，所以单独比对。
            if (this.isSearchBarOpen() !== this.lastSearchOpen && this.root) {
                this.applyOffsetVars(this.root);
            }
            const bh = this.measureDocBanner();
            const oh = this.view.contentEl ? this.measureTopOverlays(this.view.contentEl) : 0;
            const th = this.measureEditorToolbar();
            const avoid = Math.max((bh > 0 ? bh + 6 : 0) + th, oh);
            // （这里只做"是否变了"的检测，真实起点由 applyOffsetVars 按 max 规则合成）
            if (Math.abs(avoid - this.lastTopAvoid) > 2) {
                this.lastTopAvoid = avoid;
                if (this.root) this.applyOffsetVars(this.root);
            }
        }
        // 有进度更新 = 用户正在滚动/编辑 → 让进度指示浮出来
        this.markScrolling();
        const pct = this.readProgress();
        this.updateRing(pct);
        const bar = this.mode === "mobile" ? this.mProgressFill : this.progressFill;
        if (bar) bar.style.setProperty("--ftoc-progress", `${pct}%`);
        const idx = this.readActiveIndex();
        if (idx !== this.activeIndex) {
            this.activeIndex = idx;
            this.syncActiveClasses();
            this.syncTitle();
            this.followActive();
        }
    }

    private readProgress(): number {
        const el = this.scroller();
        if (!el) return 0;
        return computeProgress(el.scrollTop, el.scrollHeight, el.clientHeight);
    }

    private readActiveIndex(): number {
        if (this.preview) {
            // ⚠️ 阅读视图里 Obsidian **不会**给标题元素加 data-line 属性，
            // 按属性查会永远拿到 null → 整条目录没有高亮。必须按渲染顺序取 h1~h6
            // （与 word-count-view 的阅读视图兜底思路一致）。
            const pv = this.view.contentEl.querySelector(".markdown-preview-view");
            const els = pv ? (Array.from(pv.querySelectorAll("h1,h2,h3,h4,h5,h6")) as HTMLElement[]) : [];
            if (els.length === 0) return -1;
            const tops: Array<number | null> = this.nodes.map((n) => {
                const el = els[n.index];
                // 层级对不上说明渲染顺序与缓存不一致，宁可判未知也不给错高亮
                if (!el || el.tagName !== `H${n.level}`) return null;
                return el.getBoundingClientRect().top;
            });
            return pickActiveIndexByTops(tops, window.innerHeight * 0.15);
        }
        // ⚠️ 编辑模式必须按**滚动位置**判定，不能用光标行。
        //  用户实测指出的正是这一点："滚动并不意味着光标移动" ——
        //  用 getCursor().line 时，滚轮滚动而光标没动，高亮就永远停在原地，
        //  表现为"侧边横条不会跟着滚动高亮"。
        //  CodeMirror 是虚拟渲染，只有视口附近的行有 DOM，所以用
        //  `lineBlockAtHeight(滚动探测点)` 把像素位置换算成行号（O(log n)）。
        const cm = (this.view.editor as unknown as {
            cm?: {
                scrollDOM?: HTMLElement;
                state?: { doc?: { lineAt(pos: number): { number: number } } };
                lineBlockAtHeight?: (h: number) => { from: number };
            };
        })?.cm;
        if (cm?.scrollDOM && cm.state?.doc && typeof cm.lineBlockAtHeight === "function") {
            const sc = cm.scrollDOM;
            try {
                const block = cm.lineBlockAtHeight(sc.scrollTop + scrollProbeOffset(sc.clientHeight));
                const line = cm.state.doc.lineAt(block.from).number - 1;
                return pickActiveIndexByLine(this.rawCache, line);
            } catch (e) {
              /* 编辑器正在销毁/布局未就绪时忽略，走下面的兜底 */
              swallow('floating-toc-view:silent', e)
            }
        }
        // 兜底：滚动位置取不到时退回光标行
        const line = this.view.editor?.getCursor().line ?? -1;
        return pickActiveIndexByLine(this.rawCache, line);
    }

    private syncActiveClasses(): void {
        for (const n of this.nodes) {
            const on = n.index === this.activeIndex;
            this.itemEls[n.index]?.toggleClass("is-active", on);
            this.itemEls[n.index]?.toggleClass("is-collapsed-hidden", n.collapsedHidden);
            const bar = this.barColEl?.querySelector<HTMLElement>(`[data-line="${n.line}"]`);
            bar?.toggleClass("is-active", on);
            // 折叠不影响导轨条（见 applyCollapseNow 注释）
        }
    }

    private syncRowStates(): void {
        this.syncActiveClasses();
        for (const n of this.nodes) {
            const row = this.itemEls[n.index];
            if (!row) continue;
            const ts = row.querySelector<HTMLElement>(".ftoc-slot-time");
            const fs = row.querySelector<HTMLElement>(".ftoc-slot-flag");
            if (ts && fs) this.paintRow(n, row, ts, fs);
        }
    }

    /**
     * 同步「当前章节名」到两处标题：移动端顶条 + 抽屉头部。
     * ⚠️ 两处都要写：顶条是移动端唯一常驻的可见元素（抽屉默认收起），
     * 只更新抽屉 = 顶条永远显示占位「大纲」，功能等于没被发现（2026-10-05 血案）。
     */
    private syncTitle(): void {
        const cur = this.activeIndex >= 0 ? this.nodes[this.activeIndex] : null;
        const text = cur ? cur.text : "大纲";
        if (this.drawerTitle) this.drawerTitle.textContent = text;
        if (this.mobileTitle) this.mobileTitle.textContent = text;
    }

    /**
     * 让目录列表滚到当前项（带防抢夺）。
     *
     * ⚠️ 滚的是**目录列表**（`.ftoc-list`），不是正文！
     * 早期版本这里误用了 `this.scroller()`（正文的滚动容器），结果每次滚动正文
     * 都会触发「把正文滚回原处」——表现为正文自己往回弹、原生滚动条几乎拖不动。
     * 同时把导轨条列按相同比例滚动，让高亮横条与列表里的当前项**始终对齐**。
     */
    private followActive(): void {
        if (this.activeIndex < 0) return;
        if (Date.now() < this.userScrollUntil) return;
        const list = this.listHost;
        const row = this.itemEls[this.activeIndex];
        if (!list || !row || row.offsetParent === null) return;
        if (this.followRaf != null) cancelAnimationFrame(this.followRaf);

        const from = list.scrollTop;
        const to = computeFollowScrollTop(from, list.clientHeight, row.offsetTop, row.offsetHeight);
        const barFrom = this.barColEl?.scrollTop ?? 0;
        const listRange = Math.max(1, list.scrollHeight - list.clientHeight);
        const barRange = Math.max(0, (this.barColEl?.scrollHeight ?? 0) - (this.barColEl?.clientHeight ?? 0));
        const barTo = (to / listRange) * barRange;

        if (Math.abs(to - from) < 1 && Math.abs(barTo - barFrom) < 1) return;
        const t0 = performance.now();
        const step = (): void => {
            const k = Math.min(1, (performance.now() - t0) / FOLLOW_MS);
            const eased = 1 - Math.pow(1 - k, 3);
            list.scrollTop = from + (to - from) * eased;
            if (this.barColEl && barRange > 0) {
                this.barColEl.scrollTop = barFrom + (barTo - barFrom) * eased;
            }
            this.followRaf = k < 1 ? requestAnimationFrame(step) : null;
        };
        this.followRaf = requestAnimationFrame(step);
    }

    /** 当前进度形态（非法值回落 text） */
    private progressMode(): "text" | "ring" | "bar" | "off" {
        const m = this.host.settings.floatingTocProgressMode;
        return m === "ring" || m === "bar" || m === "off" ? m : "text";
    }

    private updateRing(pct: number): void {
        const p = Math.round(pct);
        const mobile = this.mode === "mobile";
        const num = mobile ? this.mRingNum : this.ringNum;
        const path = mobile ? this.mRingPath : this.ringPath;
        // 只更新数字 tspan；% 是另一个小字号 tspan，别动它
        if (num) num.textContent = String(p);
        if (path) {
            const c = 2 * Math.PI * (50 - 9 / 2);
            path.setAttribute("stroke-dashoffset", String((c * (1 - p / 100)).toFixed(2)));
        }
        // 数字胶囊形态
        const label = mobile ? this.mPercentEl : this.percentEl;
        if (label) label.textContent = `${p}%`;
        // 细竖条形态：从上往下填充
        if (this.barFill) this.barFill.style.setProperty("--ftoc-vfill", `${p}%`);
    }

    /**
     * 「滚动时才浮现」：静止时进度指示淡到几乎看不见（不压正文），
     * 滚动时清晰浮出。用户的核心诉求是"停留在超长大纲内部时想知道进度"——
     * 那时正在滚动，所以看得见；停下来它就让位。
     */
    private markScrolling(): void {
        this.root?.addClass("is-scrolling");
        if (this.scrollShowTimer) clearTimeout(this.scrollShowTimer);
        this.scrollShowTimer = setTimeout(() => {
            this.scrollShowTimer = null;
            this.root?.removeClass("is-scrolling");
        }, 1000);
    }

    /**
     * 「整篇只有单一层级」检测。
     *
     * 用户实测的问题：整篇笔记全用 H1（章节级大纲很常见），于是每一行都挂一个
     * "H1" 标签、缩进也全为 0 —— 纯噪音，一眼看去全是重复的 H1。
     * 这种情况下直接隐藏 H 标签、缩进归零。
     */
    private detectFlatLevel(): boolean {
        if (this.nodes.length < 3) return false;
        const counts = new Map<number, number>();
        for (const n of this.nodes) counts.set(n.level, (counts.get(n.level) ?? 0) + 1);
        let top = 0;
        let topN = 0;
        for (const [lv, c] of counts) {
            if (c > topN) {
                topN = c;
                top = lv;
            }
        }
        // 90% 以上同层级才算"扁平"，否则正常的 H1/H2/H3 混排会被误判
        return topN / this.nodes.length >= 0.9;
    }

    // ===== 宽度拖拽 =====

    private bindResize(grip: HTMLElement): void {
        let startX = 0;
        let startW = 0;
        let active = false;
        const onMove = (e: MouseEvent): void => {
            if (!active || !this.panelEl) return;
            const panel = this.panelEl;
            const w = startW + (startX - e.clientX) * (this.host.settings.floatingTocSide === "left" ? -1 : 1);
            // JS 里显式夹紧（next-toc 没有，靠 CSS max-width 压过 inline width）
            const rem = Math.min(MAX_W, Math.max(MIN_W, w / 14));
            panel.style.setProperty("--ftoc-list-w", `${rem}rem`);
        };
        const onUp = (): void => {
            if (!active) return;
            active = false;
            document.removeEventListener("mousemove", onMove);
            document.removeEventListener("mouseup", onUp);
            const rem = this.panelEl?.style.getPropertyValue("--ftoc-list-w");
            if (rem) {
                this.host.settings.floatingTocWidth = parseFloat(rem) || 20;
                void this.host.saveSettings();
            }
        };
        grip.addEventListener("mousedown", (e) => {
            e.preventDefault();
            active = true;
            startX = e.clientX;
            startW = this.panelEl?.offsetWidth ?? 240;
            document.addEventListener("mousemove", onMove);
            document.addEventListener("mouseup", onUp);
        });
    }

    /** 宽度自适应：按最长标题估算（+行内固定占位、夹在上下限内），避免窄条展开后文字被截断/竖排 */
    applyAutoWidth(): void {
        if (!this.host.settings.floatingTocAutoWidth) return;
        const w = autoWidthRem(this.nodes.map((n) => n.text), AUTO_W_CAP);
        this.root?.style.setProperty("--ftoc-width", `${w}rem`);
    }

    /** 供外部（如替换保护项按钮）复用 */
    static get timeTagExclusion(): string {
        return TIME_TAG_EXCLUSION;
    }
}

/** 管理所有 MarkdownView 上的浮层实例 */
export class FloatingTocManager {
    /** 直接用 view 对象做键：分屏/多标签下同一文件会有多个 view，按路径做键会互相覆盖 */
    private map = new Map<MarkdownView, FloatingToc>();

    constructor(private host: FloatingTocHost) {}

    attach(view: MarkdownView | null): void {
        if (!view || view.file?.extension !== "md") return;
        const existing = this.map.get(view);
        // ⚠️ 关键：同一个 leaf 换文件时 view 对象不变，只是 file 变了。
        // 早期这里直接 return，于是**切换文件后浮层一直显示上一个文件的大纲**
        // （用户的直接感受："不论切到哪个文件都有那个列表，像是某个固定文件的大纲"）。
        // 有实例时必须刷新，而不是跳过。
        if (existing) {
            existing.refresh();
            return;
        }
        const inst = new FloatingToc(this.host, view);
        this.map.set(view, inst);
        inst.mount();
    }

    /** 关掉已经不在工作区里的视图上的浮层 */
    sweep(): void {
        const live = new Set(this.host.app.workspace.getLeavesOfType("markdown").map((l) => l.view));
        for (const [view, inst] of [...this.map.entries()]) {
            if (live.has(view)) continue;
            inst.destroy();
            this.map.delete(view);
        }
    }

    refreshAll(): void {
        for (const inst of this.map.values()) inst.refresh();
    }

    destroyAll(): void {
        for (const inst of this.map.values()) inst.destroy();
        this.map.clear();
    }
}
