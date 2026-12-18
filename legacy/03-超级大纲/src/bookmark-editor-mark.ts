import { Extension, RangeSetBuilder, StateEffect } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import { MarkdownView, editorInfoField, setIcon } from "obsidian";
import { BookmarkStore, buildAncestorChain, buildContentFingerprint } from "./bookmark-store";
import { HeadingInfo } from "./types";
import { normalizeReadState, normalizeProgress, nextReadState, READ_STATE_ICON, READ_STATE_LABEL } from "./utils";
import type { ReadState } from "./utils";
import { swallow } from './swallow'

/** 供祖先链计算的轻量标题（只带递归需要的字段，避免把整个 HeadingInfo 传进去） */
type LiteHeading = {
    level: number;
    original: string;
    coreTitle: string;
    position: { startLine: number };
};

/** 收藏变更后强制重建装饰（store 变化本身不会触发 CodeMirror update） */
const refreshMarks = StateEffect.define<number>();

/**
 * 当前行是几级标题（1~6，非标题返回 0）。
 * 双实线档要按层级降级：H1/H2 才画真双线（见 styles.css 的 .hdbm-dash-double 注释）。
 * 直接从行文本数 `#`，比反查索引可靠 —— 收藏是软锚定的，索引行号可能还没跟上。
 */
function headingLevelOf(text: string): number {
    const m = /^\s{0,3}(#{1,6})(?:\s|$)/.exec(text);
    return m ? m[1].length : 0;
}

/**
 * 实时预览 / 源码视图的收藏标记（P2 增强）。
 *
 * 为什么必须走 CodeMirror 而不是只靠 MarkdownPostProcessor：
 * post processor 靠 `ctx.getSectionInfo()` 拿行号，而它在 Live Preview 下经常返回
 * null（取不到就直接跳过）→ 用户在默认模式下完全看不到标记。CodeMirror 行装饰直接按文档行着色，
 * 不依赖 section 信息，**编辑模式下（源码、实时预览、光标正在编辑的那一行）也照常显示**。
 *
 * 标记只保留下滑虚线（无星标）：在 `.cm-line` 上加 class，随内容换行正常显示，最稳。
 *
 * 关键设计——按"软锚点"匹配，不按标题原文、也不只按行号：
 * 收藏以 (filePath, coreTitle) 标识，但标题会被改名、行号会因插入/删除整体偏移。
 * 显示时用与 resolver 一致的软锚点逻辑（精确 coreTitle → 祖先链 → 行号±5）反查出它
 * "现在"落在文档哪一行，再给那一行加虚线。因此：
 *   - 改标题文字（原地 rename）：行号/祖先链没变 → 仍是同一行 → 虚线跟着走，不再闪"失效"；
 *   - 在上方插入/删除内容（行号偏移）：靠祖先链重新认回 → 正确跟随，不错标别行；
 *   - resolver 在防抖后把 coreTitle 回写，下次解析 status 自然归位 "ok"。
 *
 * 重建可靠性（修复"新收藏不立即显示"）：
 *   store 变更 → refresh() 把 revision+1，并向"当前活动视图 + 所有 markdown leaf"派发 refreshMarks。
 *   即便某次派发没送到某个 leaf（如编辑器尚未就绪），该 leaf 下一次任意 update 时
 *   `self.revision !== lastRev` 也会兜底重建，保证新收藏迟早一定出现。
 *
 * 性能（每次 docChanged 都会重建，所以热路径上不能有任何全库扫描）：
 *   1. 只取**当前文件**的收藏，且走 store 的按文件索引 O(1)，不 DFS 全库；
 *   2. 只遍历**可视区**行（view.visibleRanges），不是整个文档；
 *   3. 整文件标题只取一次，按 coreTitle/level 建索引，命中 O(1)；
 *   4. 祖先链数据惰性构建（只有标题被改名、精确匹配落空时才需要）。
 */
export class BookmarkEditorMark {
    private plugin: any;
    private store: BookmarkStore;
    private unsubscribe: (() => void) | null = null;
    private revision = 0;
    /**
     * 上次 build 时该文件的标题索引是否有数据（2026-11-02）。
     * 索引重建**中途**会把文件条目清空再逐个补回，此刻 build 会读到空标题集；
     * 若这时把索引版本号消费掉，完成态就再也不会重画，表现为「标记显示几秒后整片消失」。
     * 拿到空标题集时不消费版本号，下一次 update（滚动/敲字/索引就绪）会重试。
     */
    private lastBuildHadHeadings = false;
    /** 索引版本轮询：索引全量重建/就绪后主动刷新，不依赖用户碰一下编辑器 */
    private pollTimer: ReturnType<typeof setInterval> | null = null;
    private lastPollVersion = -1;
    private sawBuilding = false;

    constructor(plugin: any) {
        this.plugin = plugin;
        this.store = plugin.bookmarkStore as BookmarkStore;
        // 收藏增删改后立刻刷新（面板里取消收藏，文档里的虚线也要马上消失）
        this.unsubscribe = this.store?.onDidChange(() => this.refresh()) ?? null;
        this.startIndexPoll();
    }

    private startIndexPoll(): void {
        if (this.pollTimer !== null) return;
        this.pollTimer = setInterval(() => {
            const idx: any = this.plugin?.headingIndex;
            if (!idx?.getIndexVersion) return;
            const v = idx.getIndexVersion();
            const building = typeof idx.isBuilding === "function" ? Boolean(idx.isBuilding()) : false;
            if (building) {
                this.sawBuilding = true;
                return;
            }
            if (v !== this.lastPollVersion || this.sawBuilding) {
                this.lastPollVersion = v;
                this.sawBuilding = false;
                this.refresh();
            }
        }, 900);
    }

    destroy(): void {
        this.unsubscribe?.();
        this.unsubscribe = null;
        if (this.pollTimer !== null) {
            clearInterval(this.pollTimer);
            this.pollTimer = null;
        }
    }

    createExtension(): Extension {
        const self = this;
        return ViewPlugin.fromClass(
            class {
                decorations: DecorationSet;
                private lastRev = -1;
                /**
                 * 索引版本边沿（2026-11-02 修复「收藏下划线有时候消失」）：
                 * 打开文档时首次 build 常早于该文件的标题索引就绪 → fileHeadings 为空 →
                 * Decoration.none。等索引补上后，编辑器**没有任何 update 事件**
                 * （不敲字、不滚动、焦点也没变）→ 标记就一直不出现，直到用户碰一下文档。
                 * duplicate-heading-mark 早有这个边沿，这里补齐。
                 */
                private lastIndexVersion = -1;

                constructor(view: EditorView) {
                    this.lastRev = self.revision;
                    this.lastIndexVersion = self.plugin?.headingIndex?.getIndexVersion?.() ?? -1;
                    this.decorations = self.build(view);
                }

                update(update: ViewUpdate): void {
                    // 索引全量重建中先保住现有装饰（文档变更做位置映射），避免被半成品索引清空；
                    // 重建结束由轮询派发 refresh 重建。
                    const building =
                        typeof self.plugin?.headingIndex?.isBuilding === "function"
                            ? Boolean(self.plugin.headingIndex.isBuilding())
                            : false;
                    if (building) {
                        if (update.docChanged) {
                            try {
                                this.decorations = this.decorations.map(update.changes);
                            } catch (e) {
                                /* 映射失败就保持旧装饰 */
                                swallow('bookmark-editor-mark:silent', e)
                            }
                        }
                        return;
                    }
                    const byEffect = update.transactions.some((tr) =>
                        tr.effects.some((e) => e.is(refreshMarks))
                    );
                    // 必须监听 focusChanged：打开文档 / 点击进入编辑器时，首次 build 可能
                    // 早于该文件 metadataCache 就绪（fileHeadings 为空 → Decoration.none）。
                    // 若不借"获得焦点"这一次机会重建，装饰要等到用户敲字（docChanged）或
                    // 滚动（viewportChanged）才出现 —— 表现为"编辑模式下看不到下划线"。
                    const iv = self.plugin?.headingIndex?.getIndexVersion?.() ?? -1;
                    const indexChanged = iv !== this.lastIndexVersion;
                    if (
                        update.docChanged ||
                        update.viewportChanged ||
                        update.focusChanged ||
                        byEffect ||
                        self.revision !== this.lastRev ||
                        indexChanged
                    ) {
                        this.lastRev = self.revision;
                        this.decorations = self.build(update.view);
                        // 只在"确实读到了标题数据"时消费版本号，空索引期间保留旧值 → 下次重试
                        if (self.lastBuildHadHeadings) this.lastIndexVersion = iv;
                    }
                }
            },
            {
                decorations: (v) => v.decorations,
                // 移动端没有右键：长按已收藏的标题行弹出操作菜单（与桌面右键同一套）。
                // 一律返回 false 表示"未消费事件"，绝不拦截滚动与光标定位。
                eventHandlers: {
                    touchstart(event, view) {
                        const el = self.markedLineAt(view, event.target);
                        if (!el) return false;
                        const t = (event as TouchEvent).changedTouches?.[0];
                        if (!t) return false;
                        const sx = t.clientX;
                        const sy = t.clientY;
                        self.clearLongPress();
                        self.longPressStart = { x: sx, y: sy };
                        self.longPressTimer = setTimeout(() => {
                            self.longPressTimer = null;
                            const line = self.lineNoOfDom(view, el);
                            if (line < 0) return;
                            const path = self.resolvePath(view);
                            if (!path) return;
                            // 震动反馈（部分设备支持），让用户知道长按已触发
                            try { (navigator as any)?.vibrate?.(30); } catch (e) {
                              /* 忽略 */
                              swallow('bookmark-editor-mark:silent', e)
                            }
                            self.plugin?.openBookmarkLineMenu?.(path, line, sx, sy);
                        }, 500);
                        return false;
                    },
                    touchmove(event) {
                        const t = (event as TouchEvent).changedTouches?.[0];
                        if (t && self.longPressStart && self.movedTooFar(t)) self.clearLongPress();
                        return false;
                    },
                    touchend() { self.clearLongPress(); return false; },
                    touchcancel() { self.clearLongPress(); return false; },
                },
            }
        );
    }

    /** 长按计时器与起点（移动端） */
    private longPressTimer: ReturnType<typeof setTimeout> | null = null;
    private longPressStart: { x: number; y: number } | null = null;

    private clearLongPress(): void {
        if (this.longPressTimer) {
            clearTimeout(this.longPressTimer);
            this.longPressTimer = null;
        }
        this.longPressStart = null;
    }

    /** 触摸移动超过 10px 视为滚动，取消长按 */
    private movedTooFar(t: Touch): boolean {
        const s = this.longPressStart;
        if (!s) return false;
        return Math.abs(t.clientX - s.x) > 10 || Math.abs(t.clientY - s.y) > 10;
    }

    /** 事件目标是否落在已收藏的标题行上 */
    private markedLineAt(view: EditorView, target: EventTarget | null): HTMLElement | null {
        try {
            const el = (target as HTMLElement)?.closest?.(".hdbm-cm-marked");
            return (el as HTMLElement) ?? null;
        } catch {
            return null;
        }
    }

    /** DOM 元素 → 0-based 行号 */
    private lineNoOfDom(view: EditorView, el: HTMLElement): number {
        try {
            const pos = view.posAtDOM(el, 0);
            return view.state.doc.lineAt(pos).number - 1;
        } catch {
            return -1;
        }
    }

    /** 当前编辑器属于哪个文件：优先 editorInfoField，回退叶子节点，最后用活动文件 */
    private resolvePath(view: EditorView): string {
        try {
            const info = view.state.field(editorInfoField, false) as any;
            const p = info?.file?.path;
            if (p) return p;
        } catch (e) {
          /* 继续回退 */
          swallow('bookmark-editor-mark:silent', e)
        }
        try {
            const leafEl = (view.dom as HTMLElement).closest(".workspace-leaf") as any;
            const f = leafEl?.view?.file;
            if (f?.path) return f.path;
        } catch (e) {
          /* 继续回退 */
          swallow('bookmark-editor-mark:silent', e)
        }
        return this.plugin?.app?.workspace?.getActiveFile?.()?.path ?? "";
    }

    /**
     * 构建装饰的安全壳（2026-11-02）。
     *
     * CodeMirror 的 ViewPlugin 一旦在 update 里抛异常，会把这一整批装饰判废并保持空白；
     * 收藏这边原来没有 try/catch（重复标记那边有），一次意外（行号越界、读文件切换瞬间）
     * 就会让整篇的收藏标记**永久消失**，看起来像"渲染样式几秒后全没了"。
     */
    private build(view: EditorView): DecorationSet {
        try {
            return this.buildInner(view);
        } catch (e) {
            console.warn("[大纲收藏] 标记构建失败，本次跳过（不影响编辑器）", e);
            return Decoration.none;
        }
    }

    private buildInner(view: EditorView): DecorationSet {
        const settings = this.plugin?.settings;
        if (!settings?.bookmarksEnabled || !settings?.bookmarkShowMarks) return Decoration.none;
        // hover 模式：只在悬停到该行时才显示下划线，收藏很多时减轻"满屏虚线"
        const hoverMode = settings?.bookmarkMarkMode === "hover";
        const strength =
            settings?.bookmarkMarkStrength === "subtle" ||
            settings?.bookmarkMarkStrength === "strong"
                ? settings.bookmarkMarkStrength
                : "normal";
        // 三档样式：classic 由 line 装饰画原生虚线；refined / highlight 的笔画都交给
        // 内层 mark 装饰（line 装饰绝不能带自绘 background-image —— 它没设
        // background-position（默认 top），会在标题行顶部画出一条通栏线，位置错误）。
        const rawStyle = settings?.bookmarkMarkStyle;
        const style =
            rawStyle === "classic" ? "classic"
            : rawStyle === "highlight" ? "highlight"
            : rawStyle === "double" ? "double"
            : "refined";
        const innerStroked = style !== "classic";
        const lineClass =
            `hdbm-cm-marked hdbm-mark-${strength}` +
            (innerStroked ? " hdbm-cm-line-plain" : "") +
            // highlight 档：淡底色铺在整行（与阅读视图标题的底色观感一致），
            // 实线下划线由内层 inline mark 画，只到文字宽度。
            (style === "highlight" ? " hdbm-cm-line-band" : "") +
            (hoverMode ? " hdbm-cm-marked-hover" : "");
        const dashClass = `hdbm-cm-dash ${
            style === "highlight"
                ? "hdbm-dash-highlight"
                : style === "double"
                    ? "hdbm-dash-double"
                    : "hdbm-dash-refined"
        } hdbm-mark-${strength}`;

        const path = this.resolvePath(view);
        if (!path || !this.store) return Decoration.none;

        // O(1)：走 store 的按文件索引。以前是 listAllBookmarks().filter()，
        // 等于每次重建都深度优先遍历整棵收藏树再分配一个全量数组。
        const bookmarks: any[] = this.store.getBookmarksOfFile(path);
        if (bookmarks.length === 0) return Decoration.none;

        // 必须用【未过滤】的大纲：收藏可到 H6（bookmarkMaxLevel），而 getFileHeadings 只含
        // 重复检测口径的标题（H1~H3、且过最短长度/忽略规则），否则深层级收藏在编辑器里没有标记。
        const idx: any = this.plugin?.headingIndex;
        const fileHeadings: HeadingInfo[] = (
            (idx?.getFileHeadingsUnfiltered?.(path) ?? idx?.getFileHeadings?.(path)) || []
        ) as HeadingInfo[];
        this.lastBuildHadHeadings = fileHeadings.length > 0;
        if (fileHeadings.length === 0) return Decoration.none;

        // 整文件标题只取一次，按 coreTitle / level 建索引，避免每条收藏都全表扫描
        const byCore = new Map<string, HeadingInfo[]>();
        const byLevel = new Map<number, HeadingInfo[]>();
        // 祖先链只在"标题被改名、精确匹配落空"时才会用到，绝大多数收藏一条都用不上。
        // 因此惰性构建：避免每次敲键都为整文件标题重新分配一次数组。
        let liteCache: LiteHeading[] | null = null;
        const getLite = (): LiteHeading[] => {
            if (!liteCache) {
                liteCache = fileHeadings.map((h) => ({
                    level: h.level,
                    original: h.original,
                    coreTitle: h.coreTitle,
                    position: { startLine: h.position.startLine },
                }));
            }
            return liteCache;
        };
        // 正文行只在"多候选需要指纹消歧"时才会用到，因此惰性 materialize：
        // 避免每次敲键都为整篇文档做一次 toString().split()（对长文档是实打实的开销）。
        let docLinesCache: string[] | null = null;
        const getLines = (): string[] => {
            if (!docLinesCache) docLinesCache = view.state.doc.toString().split("\n");
            return docLinesCache;
        };
        for (const h of fileHeadings) {
            let c = byCore.get(h.coreTitle);
            if (!c) { c = []; byCore.set(h.coreTitle, c); }
            c.push(h);
            let lv = byLevel.get(h.level);
            if (!lv) { lv = []; byLevel.set(h.level, lv); }
            lv.push(h);
        }

        // 每个收藏 → 它现在应该落在哪一行（软锚点），并记录书签本身以便渲染阅读状态
        const markedLines = new Map<number, any>();
        for (const bm of bookmarks) {
            const line = this.softMatchLine(bm, byCore, byLevel, getLite, getLines);
            if (line >= 0) markedLines.set(line, bm);
        }
        if (markedLines.size === 0) return Decoration.none;

        const builder = new RangeSetBuilder<Decoration>();
        const doc = view.state.doc;
        let added = false;

        for (const { from, to } of view.visibleRanges) {
            let pos = from;
            while (pos <= to) {
                const line = doc.lineAt(pos);
                // line.number 是 1-based，headingIndex 的 startLine 是 0-based
                if (markedLines.has(line.number - 1)) {
                    const bm = markedLines.get(line.number - 1);
                    builder.add(
                        line.from,
                        line.from,
                        Decoration.line({ class: lineClass })
                    );
                    // 阅读状态角标（v2.0.61）：未读不显示；点击循环切换，与面板一致。
                    // ⚠️ 必须放在 mark 装饰之前：RangeSetBuilder 要求同一 from 的装饰按
                    // startSide 升序添加（line 装饰 startSide≈-2e9，widget side:-1，mark 默认 0），
                    // 顺序错会在运行时抛 "Ranges must be added sorted by from position and startSide"。
                    const rs = normalizeReadState(bm.readState);
                    if (rs && rs !== "unread") {
                        builder.add(
                            line.from,
                            line.from,
                            Decoration.widget({
                                widget: new ReadStateWidget(rs, normalizeProgress(bm.progress), () => {
                                    this.store.setReadState(bm.id, nextReadState(rs));
                                    this.refresh();
                                }),
                                side: -1,
                            })
                        );
                    }
                    // mark 装饰包住标题文字：笔画只覆盖文字，不会拖到行尾空白
                    if (innerStroked && line.to > line.from) {
                        // 双线档按层级降级（H1/H2 双线、H3 以下单线）——
                        // 层级只能从行文本里读，这里顺手算，非双线档 CSS 不看这个 class
                        const lv = style === "double" ? headingLevelOf(line.text) : 0;
                        builder.add(
                            line.from,
                            line.to,
                            Decoration.mark({
                                class: lv > 0 ? `${dashClass} hdbm-lv${lv}` : dashClass,
                            })
                        );
                    }
                    // 收藏操作角标（v2.0.75）：行尾「⋯」，点击/点按弹出与右键**同一套**的
                    // 操作菜单（移动到文件夹 / 重命名标题 / 别名 / 复制名称 / 取消收藏）。
                    // 桌面端原先只有右键、移动端只有长按能触发，普通用户根本发现不了
                    // （用户 2026-10-14 反馈「文档内不能直接交互」）。
                    // hover 档（只在悬停时显示标记）不渲染它：避免"减少噪音"的设置被一个
                    // 常驻按钮打脸，那档仍可用右键 / 长按。
                    if (!hoverMode) {
                        builder.add(
                            line.to,
                            line.to,
                            Decoration.widget({
                                widget: new BookmarkActionWidget(
                                    (x, y) => {
                                        const p = this.resolvePath(view);
                                        if (!p) return;
                                        // 第 5 个参数 = 已知的 coreTitle：菜单端不必再按行号反查标题
                                        // （反查走的是重复检测口径的过滤索引，收藏的 H6 / 短标题会被
                                        //  滤掉 → 查不到 → 菜单静默不弹，用户以为按钮坏了）
                                        this.plugin?.openBookmarkLineMenu?.(
                                            p,
                                            line.number - 1,
                                            x,
                                            y,
                                            bm.coreTitle
                                        );
                                    },
                                    `${bm.coreTitle}@${line.number - 1}`
                                ),
                                side: 1,
                            })
                        );
                    }
                    added = true;
                }
                if (line.to >= to) break;
                pos = line.to + 1;
            }
        }

        return added ? builder.finish() : Decoration.none;
    }

    /**
     * 返回该收藏当前命中的标题行（0-based），找不到/有歧义返回 -1。
     * 与 bookmark-resolver 的判定一致：先精确标题，再祖先链，再行号容差。
     */
    private softMatchLine(
        bm: any,
        byCore: Map<string, HeadingInfo[]>,
        byLevel: Map<number, HeadingInfo[]>,
        getLite: () => LiteHeading[],
        getLines: () => string[]
    ): number {
        const ancestors: string[] = bm.ancestorTitles ?? [];

        // 1) 标题没改：精确 coreTitle 命中
        const exact = byCore.get(bm.coreTitle) ?? [];
        if (exact.length === 1) return exact[0].position.startLine;
        if (exact.length > 1) {
            const near = exact.filter((h) => Math.abs(h.position.startLine - bm.line) <= 5);
            if (near.length === 1) return near[0].position.startLine;
            // 与 resolver 一致：多候选时用正文指纹消歧，恰好 1 个命中才自动绑定
            const pick = this.pickByFingerprintSync(exact, bm, getLines);
            if (pick) return pick.position.startLine;
            // 2026-11-02：内容**完全相同**的同名副本（用户复制一份来测重复检测）会让指纹
            // 同时命中多个 → 上面返回 null → 整条标记凭空消失，看起来像"渲染坏了"。
            // 两行内容一字不差时标哪一份都不算错，取离收藏时行号最近的那份，保证标记在。
            const twin = this.pickTwinByOffset(exact, bm, getLines);
            if (twin >= 0) return twin;
        }

        // 2) 标题被改了（原地 rename）：用软锚点认回来
        const sameLevel = byLevel.get(bm.level) ?? [];
        // 2a 祖先链完全一致
        const ancMatches = sameLevel.filter((h) =>
            sameChain(buildAncestorChain(getLite(), h.position.startLine), ancestors)
        );
        if (ancMatches.length === 1) return ancMatches[0].position.startLine;
        if (ancMatches.length > 1) {
            const pick = this.pickByFingerprintSync(ancMatches, bm, getLines);
            if (pick) return pick.position.startLine;
        }
        // 2b 行号容差（只改了字，位置没动）
        const near = sameLevel.filter((h) => Math.abs(h.position.startLine - bm.line) <= 5);
        if (near.length === 1) return near[0].position.startLine;
        if (near.length > 1) {
            const pick = this.pickByFingerprintSync(near, bm, getLines);
            if (pick) return pick.position.startLine;
        }

        return -1; // ambiguous / lost：交给面板处理，编辑器里不标（避免误标）
    }

    /**
     * 多候选消歧：用**编辑器当前文档**同步算出每个候选的 contentFingerprint，
     * 与收藏时记录的比对，恰好 1 个命中才返回它（命中 0 或多个 → null，交面板人工处理）。
     *
     * 与 `bookmark-resolver.pickByContentFingerprint` 语义完全一致，唯一区别是正文来源：
     * 解析器异步读盘，这里是直接取 EditorView 的文档（CM 热路径无法 async，但文档就在手边），
     * 因此能做到"完全对齐"而不引入任何 IO。
     */
    private pickByFingerprintSync(
        cands: HeadingInfo[],
        bm: any,
        getLines: () => string[]
    ): HeadingInfo | null {
        if (!bm.contentFingerprint || cands.length <= 1) return null;
        let lines: string[];
        try {
            lines = getLines();
        } catch {
            return null;
        }
        let matched: HeadingInfo | null = null;
        let matchCount = 0;
        for (const h of cands) {
            const start = h.position.startLine;
            if (start < 0 || start >= lines.length) continue;
            const fp = fingerprintAt(lines, start, h.level);
            if (fp && fp === bm.contentFingerprint) {
                matched = h;
                matchCount++;
            }
        }
        return matchCount === 1 ? matched : null;
    }

    /**
     * 「内容完全相同的同名副本」消歧：指纹命中多个时，返回**离收藏时行号最近**的那一行（0-based，
     * 无命中返回 -1）。距离并列时取文档中靠前的那份 —— 目的只是"别让标记凭空消失"。
     *
     * 只在指纹**确实命中多个**时使用：内容不同的同名标题仍然返回 -1（宁可没标记，也不标错行）。
     */
    private pickTwinByOffset(
        cands: HeadingInfo[],
        bm: any,
        getLines: () => string[]
    ): number {
        if (!bm.contentFingerprint || cands.length <= 1) return -1;
        let lines: string[];
        try {
            lines = getLines();
        } catch {
            return -1;
        }
        let hits = 0;
        let best = -1;
        let bestDist = Number.POSITIVE_INFINITY;
        for (const h of cands) {
            const start = h.position.startLine;
            if (start < 0 || start >= lines.length) continue;
            const fp = fingerprintAt(lines, start, h.level);
            if (!fp || fp !== bm.contentFingerprint) continue;
            hits++;
            const d = Math.abs(start - bm.line);
            if (d < bestDist) {
                bestDist = d;
                best = start;
            }
        }
        return hits > 1 ? best : -1;
    }

    /** 重建装饰。收藏变更、设置变更（浓度/显示时机）后都要调用 */
    refresh(): void {
        this.revision++;
        const dispatch = (cm: any) => {
            if (cm && cm.dispatch) {
                try { cm.dispatch({ effects: refreshMarks.of(this.revision) }); } catch (e) {
                  /* 忽略单个 leaf 失败 */
                  swallow('bookmark-editor-mark:silent', e)
                }
            }
        };
        // 1) 当前活动视图（最可靠，覆盖"就在眼前编辑的那一个"）
        try {
            const active = this.plugin?.app?.workspace?.getActiveViewOfType?.(MarkdownView) as any;
            dispatch(active?.editor?.cm);
        } catch (e) {
          /* 忽略 */
          swallow('bookmark-editor-mark:silent', e)
        }
        // 2) 所有 markdown leaf（含分屏）
        try {
            const leaves = this.plugin?.app?.workspace?.getLeavesOfType?.("markdown") ?? [];
            for (const leaf of leaves) dispatch((leaf as any)?.view?.editor?.cm);
        } catch (e) {
          /* 忽略 */
          swallow('bookmark-editor-mark:silent', e)
        }
    }
}

function sameChain(a: string[], b: string[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}

/**
 * 编辑器内（CM）阅读状态角标：一个可点击的小部件，点击循环切换 未读→在读→已读。
 * 放到行首（side: -1），不占正文宽度；未读不创建（避免满屏噪音）。
 * 与面板、阅读视图的视觉/交互保持一致。
 */
class ReadStateWidget extends WidgetType {
    constructor(
        private state: ReadState,
        private progress: number | undefined,
        private onClick: () => void
    ) {
        super();
    }

    eq(other: WidgetType): boolean {
        const o = other as ReadStateWidget;
        return o.state === this.state && o.progress === this.progress;
    }

    toDOM(): HTMLElement {
        const el = document.createElement("span");
        el.className = `hdbm-cm-read-badge is-read is-read-${this.state}`;
        const p = this.progress;
        el.textContent =
            p === undefined ? READ_STATE_ICON[this.state] : `${READ_STATE_ICON[this.state]}${p}%`;
        el.title = `阅读状态：${READ_STATE_LABEL[this.state]}${p === undefined ? "" : ` ${p}%`}（点击切换）`;
        el.addEventListener("mousedown", (e: MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();
            this.onClick();
        });
        return el;
    }
}

/**
 * 编辑器内（CM）收藏操作角标：行尾「⋯」按钮，点击 / 点按弹出操作菜单
 * （移动到文件夹 / 重命名标题 / 别名 / 复制名称 / 取消收藏）。
 * 与桌面右键菜单、移动端长按菜单是**同一套实现**（plugin.openBookmarkLineMenu），
 * 不另写一份逻辑，避免两处行为漂移。
 */
class BookmarkActionWidget extends WidgetType {
    constructor(
        private onOpen: (x: number, y: number) => void,
        /** 身份键（coreTitle@行号）：标题改名 / 行号漂移时必须换新 DOM，
         *  否则 eq() 判等成功、CM 复用旧节点，点击回调里还攥着过期的行号与标题 */
        private key: string = ""
    ) {
        super();
    }

    eq(other: WidgetType): boolean {
        return (other as BookmarkActionWidget).key === this.key;
    }

    toDOM(): HTMLElement {
        const el = document.createElement("span");
        el.className = "hdbm-cm-act-badge is-bookmark";
        // 2026-11-01 用户反馈：行尾「⋯」认不出是收藏相关操作 → 换成**书签图标**，
        // 并提到 0.72 不透明度常显（它就在已收藏的标题行尾，语义明确）。
        setIcon(el, "bookmark");
        el.setAttribute("role", "button");
        el.setAttribute("aria-label", "收藏操作");
        el.title = "收藏操作：移动 / 重命名 / 别名 / 复制名称 / 取消收藏";
        const open = (e: MouseEvent): void => {
            // 与 ReadStateWidget 一致：preventDefault 保住编辑器焦点，别点一下就闪退光标
            e.preventDefault();
            e.stopPropagation();
            const r = el.getBoundingClientRect();
            this.onOpen(e.clientX || r.left + r.width / 2, e.clientY || r.bottom);
        };
        // ⚠️ click 而非 mousedown / touchstart：Menu 弹出时注册的"点外关闭"会把同一次
        // 按压的收尾（mouseup / 合成 click）当成点在外面 → 菜单一闪就没（用户 2026-10-16
        // 报「按住才显示、松手就消失」）。详见 duplicate-heading-mark.ts 的同款注释。
        el.addEventListener("click", open);
        return el;
    }
}

/**
 * 同步版正文指纹，严格镜像 `BookmarkStore.collectFingerprintInput` 的算法
 * （只取直接子标题名 + 正文前段），再走同一个 `buildContentFingerprint`，
 * 保证与收藏时写入的 contentFingerprint 使用同一套口径、可直接比对。
 * 供编辑器热路径在不读盘的前提下完成多候选消歧。
 */
function fingerprintAt(lines: string[], startLine: number, level: number): string {
    const subHeadings: string[] = [];
    const body: string[] = [];
    let collectingBody = true;
    for (let i = startLine + 1; i < lines.length; i++) {
        const m = /^(#{1,6})\s+(.*)$/.exec(lines[i]);
        if (m) {
            if (m[1].length <= level) break;
            if (m[1].length === level + 1) subHeadings.push(m[2].trim());
            collectingBody = false;
            continue;
        }
        if (collectingBody) body.push(lines[i]);
    }
    return buildContentFingerprint(subHeadings, body.join("\n").trim());
}
