import { MarkdownPostProcessorContext } from "obsidian";
import { BookmarkStore, HeadingBookmark } from "./bookmark-store";
import { normalize, cleanTitle, normalizeReadState, normalizeProgress, nextReadState, READ_STATE_ICON, READ_STATE_LABEL, headingTextWithoutBadges } from "./utils";

/**
 * 文档内收藏标记（P2）。
 *
 * 通过 MarkdownPostProcessor 给**阅读视图**渲染出的 h1~h6 挂一个星标按钮：
 * - 已收藏：实心星 ⭐ + 淡色底纹，常驻可见
 * - 未收藏：空心星 ☆，仅悬停时浮现（避免满屏图标）
 *
 * 为什么用 post processor 而不是 CodeMirror ViewPlugin：
 * 本插件 v2.0.50 已把编辑器内高亮引擎废弃并移入 _archive（维护成本高、易与
 * Live Preview 渲染打架）。post processor 是纯 DOM 装饰，与 doc-banner 同一路线，
 * 风险低得多。代价是 Live Preview 下光标所在行不渲染、星标会闪——可接受，
 * 且命令与右键菜单（P0）始终是可靠兜底。
 *
 * 性能：收藏锚点索引常驻内存（Map<filePath, Map<coreTitle, bookmarks>>），
 * 每条标题渲染时 O(1) 查询，绝不遍历整棵收藏树。
 */
export class BookmarkMarker {
    private plugin: any;
    private store: BookmarkStore;
    private unsubscribe: (() => void) | null = null;

    /** filePath -> (coreTitle -> 该处的收藏条目) */
    private index = new Map<string, Map<string, HeadingBookmark[]>>();

    /**
     * 已装饰过的标题元素登记表：元素 -> (文件, coreTitle)。
     *
     * 为什么需要：post processor 只在**阅读视图渲染时**执行一次。若收藏变更后只重建内存索引，
     * 已经渲染出来的 h1~h6 不会重新打类 → 用户看到"提示收藏成功但下划线不出现"，
     * 要等切换视图/重新打开文档重渲染才出现。这里登记元素，收藏变更时就地重刷 class，
     * 无需触发整篇重渲染（也不依赖 Obsidian 内部 rerender API）。
     */
    private decorated = new Map<
        HTMLElement,
        { sourcePath: string; coreTitle: string; line: number }
    >();

    /** 上一次 process 处理的文档路径，用于检测"换了篇文档"并顺手清理登记表 */
    private lastSourcePath: string | null = null;

    constructor(plugin: any) {
        this.plugin = plugin;
        this.store = plugin.bookmarkStore as BookmarkStore;
        this.rebuildIndex();
        // 收藏增删改后同步索引（面板里取消收藏，文档里的星标要立刻变空心）
        this.unsubscribe =
            this.store?.onDidChange(() => {
                this.rebuildIndex();
                this.refreshDecorations();
            }) ?? null;
    }

    destroy(): void {
        this.unsubscribe?.();
        this.unsubscribe = null;
        this.index.clear();
    }

    private rebuildIndex(): void {
        this.index.clear();
        if (!this.store) return;
        for (const bm of this.store.listAllBookmarks()) {
            let byTitle = this.index.get(bm.filePath);
            if (!byTitle) {
                byTitle = new Map();
                this.index.set(bm.filePath, byTitle);
            }
            const arr = byTitle.get(bm.coreTitle);
            if (arr) arr.push(bm);
            else byTitle.set(bm.coreTitle, [bm]);
        }
    }

    private isMarked(filePath: string, coreTitle: string): HeadingBookmark | null {
        const arr = this.index.get(filePath)?.get(coreTitle);
        return arr && arr.length > 0 ? arr[0] : null;
    }

    /** 与 heading-index 保持一致的归一规则，否则查不到索引里的 coreTitle（兜底用） */
    private toCoreTitle(text: string): string {
        const settings = this.plugin?.settings;
        const normalized = normalize(text);
        if (!normalized) return "";
        return settings?.enableAutoClean
            ? cleanTitle(normalized, settings.cleanSeparators)
            : normalized;
    }

    /** MarkdownPostProcessor 入口 */
    process(el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
        const settings = this.plugin?.settings;
        if (!settings?.bookmarksEnabled || !settings?.bookmarkShowMarks) return;
        const sourcePath = ctx.sourcePath;
        if (!sourcePath || !sourcePath.endsWith(".md")) return;

        // 换了一篇文档就清理登记表：decorated 是**强引用** Map，不清理会把切走文件的
        // 标题 DOM 一直攥在手里无法 GC（连续开几十篇文档就会堆积）。
        if (this.lastSourcePath !== sourcePath) {
            this.lastSourcePath = sourcePath;
            this.pruneDecorated();
        }

        // 行号 -> coreTitle，一次建好。
        // 以前是"每个标题都 getFileHeadings().find() 一遍" → O(标题数²)；
        // 长文档（几百个标题）渲染时这是实打实的浪费，现在降为 O(标题数)。
        // 同样用【未过滤】大纲（收藏可到 H6，重复检测的过滤口径会让深层级收藏标记不出来）
        const idxAny: any = this.plugin?.headingIndex;
        const indexHeads: any[] =
            idxAny?.getFileHeadingsUnfiltered?.(sourcePath) ??
            idxAny?.getFileHeadings?.(sourcePath) ??
            [];
        const coreByLine = new Map<number, string>();
        for (const x of indexHeads) {
            const ln = x?.position?.startLine;
            if (typeof ln === "number" && x?.coreTitle) coreByLine.set(ln, x.coreTitle);
        }

        const maxLevel = settings.bookmarkMaxLevel ?? 6;
        const heads = el.querySelectorAll("h1,h2,h3,h4,h5,h6");
        for (let i = 0; i < heads.length; i++) {
            const h = heads[i] as HTMLElement;

            const level = parseInt(h.tagName.substring(1), 10);
            if (!Number.isFinite(level) || level > maxLevel) continue;

            // 行号来自 section 信息；拿不到就无法创建书签，宁可不挂星
            const section = ctx.getSectionInfo(h);
            const line = section ? section.lineStart : -1;
            if (line < 0) continue;

            // 关键修复：coreTitle 必须和收藏端用同一套来源（heading-index），
            // 否则标题里带 **加粗** 等行内格式时，h.textContent 与收藏时归一结果不一致，
            // 导致"已收藏却匹配不到、不显示⭐"。优先用 heading-index 按行取权威 coreTitle，
            // 拿不到再退回标题纯文字兜底。
            // ⚠️ 兜底必须剔除角标（headingTextWithoutBadges）：重复标记的后处理器会先把
            // 「×3」插进标题，直接读 textContent 会把它算进标题 → coreTitle 变 → 收藏角标消失。
            const core = coreByLine.get(line) ?? this.toCoreTitle(headingTextWithoutBadges(h));
            if (!core) continue;

            this.decorate(h, sourcePath, core, line);
        }
    }

    private decorate(
        h: HTMLElement,
        sourcePath: string,
        coreTitle: string,
        line: number
    ): void {
        // 登记元素，便于收藏变更后就地重刷（无需整篇重渲染）
        this.decorated.set(h, { sourcePath, coreTitle, line });
        this.applyClasses(h, sourcePath, coreTitle, line);
    }

    /** 清理已脱离文档（切走/关闭的文件）的登记项，避免强引用堆积 */
    private pruneDecorated(): void {
        for (const [h] of Array.from(this.decorated)) {
            if (!h.isConnected) this.decorated.delete(h);
        }
    }

    /** 浓度档位 → CSS 变量类（见 styles.css 的 .hdbm-mark-*） */
    private strengthClass(): string {
        const v = this.plugin?.settings?.bookmarkMarkStrength;
        return `hdbm-mark-${v === "subtle" || v === "strong" ? v : "normal"}`;
    }

    private applyClasses(
        h: HTMLElement,
        sourcePath: string,
        coreTitle: string,
        line: number
    ): void {
        const bm = this.isMarked(sourcePath, coreTitle);
        const marked = !!bm;
        const hoverMode = this.plugin?.settings?.bookmarkMarkMode === "hover";
        const rawStyle = this.plugin?.settings?.bookmarkMarkStyle;
        const style =
            rawStyle === "classic" ? "classic"
            : rawStyle === "highlight" ? "highlight"
            : rawStyle === "double" ? "double"
            : "refined";
        h.classList.remove("hdbm-mark-subtle", "hdbm-mark-normal", "hdbm-mark-strong");
        h.classList.remove(
            "hdbm-dash-refined",
            "hdbm-dash-classic",
            "hdbm-dash-highlight",
            "hdbm-dash-double"
        );
        h.classList.toggle("hdbm-heading-marked", marked);
        h.classList.toggle("hdbm-heading-marked-hover", marked && hoverMode);
        if (marked) {
            h.classList.add(this.strengthClass());
            h.classList.add(
                style === "highlight" ? "hdbm-dash-highlight"
                : style === "classic" ? "hdbm-dash-classic"
                : style === "double" ? "hdbm-dash-double"
                : "hdbm-dash-refined"
            );
        }
        // 阅读状态角标（v2.0.61）：未读不显示，避免满屏标记变噪音
        this.renderReadBadge(h, bm);
        // 收藏操作角标（v2.0.75）：行首「⋯」，点击弹出与右键同一套的操作菜单
        this.renderActionBadge(h, bm, sourcePath, coreTitle, line);
    }

    /**
     * 阅读视图的收藏操作角标：行首「⋯」按钮，点击弹出操作菜单
     * （移动到文件夹 / 重命名标题 / 别名 / 复制名称 / 取消收藏）。
     * 与编辑器内角标、桌面右键、移动端长按共用 plugin.openBookmarkLineMenu。
     *
     * coreTitle 一并传给菜单：菜单端就不必再按行号去查标题索引（那条路走的是
     * 重复检测口径的**过滤**索引，收藏的 H6 / 短标题会被滤掉 → 菜单静默不弹，
     * 用户 2026-10-16 报「行首 ⋯ 点了没用」）。
     */
    private renderActionBadge(
        h: HTMLElement,
        bm: HeadingBookmark | null,
        sourcePath: string,
        coreTitle: string,
        line: number
    ): void {
        const old = h.querySelector(".hdbm-act-badge");
        if (old) old.remove();
        if (!bm || line < 0) return;
        // hover 档（只在悬停时显示标记）不渲染：别让"减少噪音"被常驻按钮打脸
        if (this.plugin?.settings?.bookmarkMarkMode === "hover") return;
        const el = document.createElement("span");
        el.className = "hdbm-act-badge";
        el.textContent = "⋯";
        el.setAttribute("role", "button");
        el.setAttribute("aria-label", "收藏操作");
        el.title = "收藏操作：移动 / 重命名 / 别名 / 复制名称 / 取消收藏";
        el.addEventListener("click", (e) => {
            e.stopPropagation();
            e.preventDefault();
            const r = el.getBoundingClientRect();
            this.plugin?.openBookmarkLineMenu?.(
                sourcePath,
                line,
                r.left + r.width / 2,
                r.bottom,
                bm.coreTitle || coreTitle
            );
        });
        h.insertBefore(el, h.firstChild);
    }

    /**
     * 在标题里插入/更新阅读状态角标（阅读视图）。
     * 已读/在读才显示，点击循环切换；与面板、编辑器内装饰保持同一套视觉与交互。
     */
    private renderReadBadge(h: HTMLElement, bm: HeadingBookmark | null): void {
        const old = h.querySelector(".hdbm-read-badge");
        if (old) old.remove();
        if (!bm) return;
        const state = normalizeReadState(bm.readState);
        if (!state || state === "unread") return;
        const p = normalizeProgress(bm.progress);
        const el = document.createElement("span");
        el.className = `hdbm-read-badge is-read is-read-${state}`;
        el.textContent =
            p === undefined ? READ_STATE_ICON[state] : `${READ_STATE_ICON[state]}${p}%`;
        el.title = `阅读状态：${READ_STATE_LABEL[state]}${p === undefined ? "" : ` ${p}%`}（点击切换）`;
        el.addEventListener("click", (e) => {
            e.stopPropagation();
            e.preventDefault();
            this.store.setReadState(bm.id, nextReadState(state));
        });
        h.insertBefore(el, h.firstChild);
    }

    /** 设置变更（浓度/显示时机）后就地重刷，无需等文档重新渲染 */
    refresh(): void {
        this.refreshDecorations();
    }

    /**
     * 就地重刷已渲染标题的标记状态。
     * 解决"收藏成功提示已弹出，但阅读视图里的下划线要等重渲染才出现"。
     * 顺带清理已从文档中移除的元素，避免登记表无限增长。
     */
    private refreshDecorations(): void {
        for (const [h, info] of Array.from(this.decorated)) {
            if (!h.isConnected) {
                this.decorated.delete(h);
                continue;
            }
            this.applyClasses(h, info.sourcePath, info.coreTitle, info.line);
        }
    }
}
