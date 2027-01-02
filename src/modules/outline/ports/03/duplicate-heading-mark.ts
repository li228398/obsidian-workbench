/**
 * 「文档内重复大纲」的行内装饰（v2.0.75）。
 *
 * 形态（与**收藏**的样式刻意区分，用户 2026-10-14 拍板）：
 *   · 收藏 = 标题文字下**直线虚线** + 行尾「⋯」按钮 → 语义"我标记过它"；
 *   · 重复 = 标题文字下**琥珀色双实线下划线** + 紧跟标题的「×N」角标
 *           （N = 该标题在**全库**的出现总次数，含本文档；N>=2 才显示）
 *           → 语义"这个名字有冲突"。双实线与虚线形态完全不同，
 *           一个标题既被收藏又重复时两层线叠加不会糊；
 *           不用红色（红色在 Obsidian 语义里归拼写错误，且大库满屏红会过载）。
 *   · 已忽略 / 已处理的重复：保留**极淡**痕记，不消失（留痕）。
 *
 * 交互：点「×N」角标 → 弹出动作面板（与收藏的 openBookmarkLineMenu 同一套菜单设施）：
 *   本文档其它出现处（逐行跳转 + 临时高亮）、其它文件（跨文件跳转）、
 *   复制链接、忽略/取消忽略、收藏此标题、在重复浏览器中查看。
 *
 * 为什么走 CodeMirror 而不是只靠 post processor：post processor 靠
 * `ctx.getSectionInfo()` 拿行号，而它在 Live Preview 下经常返回 null
 * （取不到就直接跳过）→ 默认模式下完全看不到标记。行装饰按文档行着色，
 * 编辑模式（源码、实时预览、光标正在编辑的那一行）也照常显示。
 *
 * 性能（热路径每次 docChanged 都会重建，必须克制）：
 *   1. 只算**当前文档**：标题用 heading-count 的 scanHeadings（已处理围栏/frontmatter），
 *      全库次数走 headingIndex.exactMap 的 O(1) Map 查询，不遍历整库；
 *   2. 只给**可视区**内的标题行挂装饰（view.visibleRanges）；
 *   3. 文档超长（> MAX_DOC_CHARS）直接放弃，宁可没有标记也不让编辑器卡住；
 *   4. 全程 try/catch 兜底：装饰失败最多是"看不到双实线"，绝不允许把编辑器搞崩。
 */
import { Extension, RangeSetBuilder, StateEffect } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import { MarkdownPostProcessorContext, editorInfoField, setIcon } from "obsidian";
import {
    collectDupMarks,
    dupBadgeLabel,
    dupTier,
    findRenameSuspects,
    stripHeadingMarks,
    type DupMarkEntry,
    type DupMarkTier,
    type RenameSuspect,
} from "./duplicate-heading-mark-core";
import { scanHeadings } from "./heading-count";
import { headingTextWithoutBadges } from "./utils";
import { swallow } from './swallow'
import { markInline } from "./design/kit";

/** 超过这个字符数就不做行内标记（防止超大文档每次敲键都全量扫描） */
const MAX_DOC_CHARS = 400_000;

/** 换开关 / 换口径 / 索引重建后，用它通知所有已打开的编辑器立刻重建 */
export const refreshDuplicateMarks = StateEffect.define<null>();

function docSafeLine(view: EditorView, lineIdx: number) {
    const doc = view.state.doc;
    return doc.line(Math.min(Math.max(lineIdx + 1, 1), doc.lines));
}

/** 标题文字前缀长度（`## 标题` → 3），双实线从标题文字开始、不盖 `#`。 */
function headingPrefixLength(text: string): number {
    let p = 0;
    while (p < text.length && text[p] === "#") p++;
    if (p < text.length && text[p] === " ") p++;
    return p;
}

/**
 * 「×N」角标：紧跟标题文字之后（行尾，side:1）。
 * 点击 / 点按弹出动作面板；mousedown 里 preventDefault 保住编辑器焦点，
 * 别点一下就闪退光标（与收藏的 ReadStateWidget 同一范式）。
 */
class DupCountWidget extends WidgetType {
    constructor(
        private readonly label: string,
        private readonly total: number,
        private readonly sameFile: number,
        private readonly tier: DupMarkTier,
        private readonly onOpen: (x: number, y: number) => void
    ) {
        super();
    }

    eq(other: DupCountWidget): boolean {
        return (
            other.label === this.label &&
            other.total === this.total &&
            other.sameFile === this.sameFile &&
            other.tier === this.tier
        );
    }

    toDOM(): HTMLElement {
        const el = document.createElement("span");
        el.className = "hdd-dup-badge";
        markInline(el, this.tier === "faint" ? "faint" : "dup");
        el.textContent = this.label;
        el.setAttribute("role", "button");
        el.setAttribute("aria-label", `重复标题，全文库 ${this.total} 处，点击查看与处理`);
        el.title =
            `重复标题：全文库 ${this.total} 处（本文档 ${this.sameFile} 处）` +
            (this.tier === "faint" ? "（已忽略/已处理）" : "") +
            " · 点击查看与处理";
        const open = (e: MouseEvent): void => {
            e.preventDefault();
            e.stopPropagation();
            const r = el.getBoundingClientRect();
            this.onOpen(e.clientX || r.left + r.width / 2, e.clientY || r.bottom);
        };
        // ⚠️ 必须用 click，**不能**用 mousedown / touchstart（2026-10-16 用户实测电脑端：
        // 「按住 ×N 才显示菜单，一松手菜单就消失」）。原因：Menu 弹出时会注册"点外关闭"，
        // 同一次按压随后到来的 mouseup / 合成 click 会被它当成"点在外面"→ 刚弹出就关掉，
        // 于是只有一直按住才看得见。阅读视图的角标（createReadBadge）一直用 click，
        // 从未出现过这个问题 —— 两边现在一致。
        el.addEventListener("click", open);
        return el;
    }
}

/**
 * 「疑似更名」角标（2026-12-18 标题体检补口）。
 * 与「×N」角标刻意不同形：更名是**提醒你去看一眼**，不是「重复了 N 处」的计数坏味道，
 * 所以用提示语气 + 点击跳到对照标题，而不是弹处理菜单。
 */
class RenameChipWidget extends WidgetType {
    constructor(
        private readonly counterpart: string,
        private readonly counterpartLine: number,
        private readonly onJump: (line: number) => void
    ) {
        super();
    }

    eq(other: RenameChipWidget): boolean {
        return other.counterpart === this.counterpart && other.counterpartLine === this.counterpartLine;
    }

    toDOM(): HTMLElement {
        const el = document.createElement("span");
        el.className = "hdd-rename-chip";
        el.textContent = "疑似更名";
        el.setAttribute("role", "button");
        el.title =
            `疑似更名：本文档里还有「${this.counterpart}」（第 ${this.counterpartLine + 1} 行），` +
            "标题只差一点 —— 点这里跳过去对照，确认是不是改稿留下的旧标题";
        el.setAttribute("aria-label", el.title);
        el.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.onJump(this.counterpartLine);
        });
        return el;
    }
}

/** 阅读视图的行首「×N」角标（与编辑器内同一套菜单，纯 DOM 无 CM 依赖）。 */
function createReadBadge(entry: DupMarkEntry, onOpen: (x: number, y: number) => void): HTMLElement {
    const el = document.createElement("span");
    const faint = entry.ignored || entry.handled;
    el.className = "hdd-dup-badge-read";
    markInline(el, faint ? "faint" : "dup");
    el.textContent = dupBadgeLabel(entry.total);
    el.setAttribute("role", "button");
    el.setAttribute("aria-label", `重复标题，全文库 ${entry.total} 处，点击查看与处理`);
    el.title =
        `重复标题：全文库 ${entry.total} 处（本文档 ${entry.sameFile} 处）` +
        (faint ? "（已忽略/已处理）" : "") +
        " · 点击查看与处理";
    el.addEventListener("click", (e) => {
        e.stopPropagation();
        e.preventDefault();
        const r = el.getBoundingClientRect();
        onOpen(r.left + r.width / 2, r.bottom);
    });
    return el;
}

export class DuplicateHeadingMark {
    private plugin: any;
    private revision = 0;
    /**
     * 上次 build 时该文件在索引里是否有标题（2026-11-02）。
     * 索引重建/增量更新是"先清空再补回"，中途读到空标题集时若消费掉版本号，
     * 完成态就不会再重画 —— 表现为「双实线和 ×N 显示几秒后整片消失」。
     */
    private lastBuildHadHeadings = false;
    /** 关闭过的横幅路径 → 关闭时的重复签名（重复集合变了会重新提醒） */
    private dismissedBannerPaths = new Map<string, string>();
    /** 横幅内联展开状态（按文件；不落盘，仅本次会话） */
    private bannerExpanded = new Set<string>();
    /** 索引版本轮询：索引在后台重建/就绪时主动派发刷新，不依赖用户碰一下编辑器 */
    private pollTimer: ReturnType<typeof setInterval> | null = null;
    /** 从 -2 起步：首轮轮询必定 refresh 一次，兜住「编辑器打开时索引还没就绪」的情况 */
    private lastPollVersion = -2;
    private sawBuilding = false;

    constructor(plugin: any) {
        this.plugin = plugin;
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
        if (this.pollTimer !== null) {
            clearInterval(this.pollTimer);
            this.pollTimer = null;
        }
    }

    /** 恢复被 × 隐藏的重复提醒横幅并重新渲染（旧命令 show-doc-banner 迁回） */
    resetBannerDismiss(): void {
        this.dismissedBannerPaths.clear();
        this.refresh();
    }

    /** 设置变更 / 索引重建 / 忽略状态变化后调用：通知所有已打开的编辑器重建装饰 */
    refresh(): void {
        this.revision++;
        try {
            const workspace = this.plugin?.app?.workspace;
            if (!workspace?.iterateAllLeaves) return;
            workspace.iterateAllLeaves((leaf: any) => {
                const cm = leaf?.view?.editor?.cm as EditorView | undefined;
                if (!cm) return;
                try {
                    cm.dispatch({ effects: refreshDuplicateMarks.of(null) });
                } catch (e) {
                  /* 编辑器可能正在销毁，忽略 */
                  swallow('duplicate-heading-mark:silent', e)
                }
                // 双保险：dispatch 若未触达 ViewPlugin（部分 Obsidian 版本的
                // editor.cm 不是活动 EditorView 或叶子正被重建），直接同步一次横幅。
                // 横幅只是 DOM 级刷新，幂等且只在索引版本变化时跑，开销可忽略。
                try {
                    this.syncBannerFor(cm);
                } catch (e) {
                  swallow('duplicate-heading-mark:silent', e)
                }
            });
        } catch (e) {
          /* 遍历失败不影响主流程 */
          swallow('duplicate-heading-mark:silent', e)
        }
    }

    createExtension(): Extension {
        const self = this;
        return ViewPlugin.fromClass(
            class {
                decorations: DecorationSet;
                private lastRev = -1;
                /** 索引版本边沿：外部改文件 / 重建索引后，编辑器要能自己重画 */
                private lastIndexVersion = -1;
                private bannerEl: HTMLElement | null = null;

                constructor(view: EditorView) {
                    this.lastRev = self.revision;
                    this.lastIndexVersion = self.plugin?.headingIndex?.getIndexVersion?.() ?? -1;
                    this.decorations = self.buildDecorations(view);
                    this.syncBanner(view);
                }

                syncBanner(view: EditorView): void {
                    this.bannerEl = self.syncBannerFor(view);
                }

                update(update: ViewUpdate): void {
                    // 索引全量重建期间会先清空再分批补回：此时重建装饰会把整片标记抹掉。
                    // 先保住现有装饰（文档变更则做位置映射），等索引重建结束由轮询主动 refresh。
                    const building =
                        typeof self.plugin?.headingIndex?.isBuilding === "function"
                            ? Boolean(self.plugin.headingIndex.isBuilding())
                            : false;
                    if (building) {
                        if (update.docChanged) {
                            try {
                                this.decorations = this.decorations.map(update.changes);
                            } catch {
                                /* 映射失败就保持旧装饰 */
                            }
                        }
                        return;
                    }
                    const byEffect = update.transactions.some((tr) =>
                        tr.effects.some((e) => e.is(refreshDuplicateMarks))
                    );
                    // 索引版本边沿（headingIndex.getIndexVersion 专为此预留）：
                    // 用户在别的窗口改了标题 / 触发全库重建时，本编辑器要跟上。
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
                        this.decorations = self.buildDecorations(update.view);
                        this.syncBanner(update.view);
                        // 只在"确实读到了标题数据"时消费版本号，空索引期间保留旧值 → 下次重试
                        if (self.lastBuildHadHeadings) this.lastIndexVersion = iv;
                    }
                }

                destroy(): void {
                    this.bannerEl?.remove();
                    this.bannerEl = null;
                }
            },
            { decorations: (v) => v.decorations }
        );
    }

    /**
     * 文档内重复横幅的 DOM 同步（独立于 CM ViewPlugin，索引轮询也能直接调用）。
     * 返回当前横幅元素；无重复 / 已关闭时返回 null。
     */
    syncBannerFor(view: EditorView): HTMLElement | null {
        try {
            const marks = this.collectFor(view);
            const host =
                (view.dom as HTMLElement).closest(".markdown-source-view") ??
                view.dom.parentElement;
            if (!host) return null;

            const existing = host.querySelector<HTMLElement>(":scope > .hd-doc-banner");
            const path = this.resolvePath(view);
            if (marks.length === 0) {
                existing?.remove();
                return null;
            }

            const sameFile = new Map<string, number>();
            const cross = new Set<string>();
            for (const mark of marks) {
                if (mark.sameFile >= 2) sameFile.set(mark.coreTitle, (sameFile.get(mark.coreTitle) ?? 0) + 1);
                else cross.add(mark.coreTitle);
            }
            const sig = marks
                .map((m) => `${m.coreTitle}:${m.total}:${m.sameFile}`)
                .sort()
                .join("|");
            if (path && this.dismissedBannerPaths.get(path) === sig) {
                existing?.remove();
                return null;
            }

            const banner = existing ?? host.createEl("div", { cls: "hd-doc-banner" });
            if (!existing) host.prepend(banner);
            banner.empty();
            const row = banner.createDiv({ cls: "hd-doc-banner-row" });
            const icon = row.createSpan({ cls: "hd-doc-banner-ico" });
            setIcon(icon, "alert-triangle");
            const msg = row.createDiv({ cls: "hd-doc-banner-msg" });
            const parts: string[] = [];
            if (sameFile.size > 0) {
                const occurrences = [...sameFile.values()].reduce((sum, n) => sum + n, 0);
                parts.push(`本文档有 ${sameFile.size} 个重复标题，共 ${occurrences} 处`);
            }
            if (cross.size > 0) parts.push(`${cross.size} 个标题与其它笔记重复`);
            msg.textContent = parts.join("；");

            const actions = row.createDiv({ cls: "hd-doc-banner-actions" });
            const sameGroups = new Map<string, DupMarkEntry[]>();
            for (const m of marks) {
                if (m.sameFile < 2) continue;
                const arr = sameGroups.get(m.coreTitle) ?? [];
                arr.push(m);
                sameGroups.set(m.coreTitle, arr);
            }
            const key = path || "__active__";
            const expanded = sameGroups.size > 0 && this.bannerExpanded.has(key);
            if (sameGroups.size > 0) {
                const toggle = actions.createEl("button", {
                    cls: "hd-doc-banner-btn",
                    text: expanded ? "收起" : "展开处理",
                    attr: { "aria-expanded": String(expanded), title: "就在本文档内展开重复标题并逐条跳转/处理" },
                });
                toggle.addEventListener("click", (ev) => {
                    ev.stopPropagation();
                    if (this.bannerExpanded.has(key)) this.bannerExpanded.delete(key);
                    else this.bannerExpanded.add(key);
                    this.syncBannerFor(view);
                });
            }
            const jumpFirst = actions.createEl("button", {
                cls: "hd-doc-banner-btn",
                text: "跳到首处",
                attr: { title: "光标跳到本文档第一处重复标题" },
            });
            jumpFirst.addEventListener("click", () => {
                const first = marks.find((m) => m.sameFile >= 2) ?? marks[0];
                if (!first) return;
                try {
                    const ln = docSafeLine(view, first.line);
                    view.dispatch({ selection: { anchor: ln.from }, effects: EditorView.scrollIntoView(ln.from, { y: "center" }) });
                    view.focus();
                } catch { /* 跳转失败不打扰 */ }
            });
            const close = actions.createEl("button", {
                cls: "hd-doc-banner-btn hd-doc-banner-close",
                text: "关闭",
            });
            close.addEventListener("click", () => {
                if (path) this.dismissedBannerPaths.set(path, sig);
                banner.remove();
            });

            // 内联展开：逐组列出本文档重复标题 + 行号，点行直接跳转，点 ⋯ 就地打开动作面板
            if (expanded) {
                const list = banner.createDiv({ cls: "hd-doc-banner-list" });
                for (const [title, group] of sameGroups) {
                    const g = list.createDiv({ cls: "hd-doc-banner-group" });
                    const gh = g.createDiv({ cls: "hd-doc-banner-ghead" });
                    gh.createSpan({ cls: "hd-doc-banner-gtitle", text: `「${title}」× ${group.length}` });
                    for (const m of group) {
                        const rowEl = g.createDiv({ cls: "hd-doc-banner-item" });
                        rowEl.setAttribute("role", "button");
                        rowEl.setAttribute("tabindex", "0");
                        rowEl.createSpan({ cls: "hd-doc-banner-line", text: `第 ${m.line + 1} 行` });
                        rowEl.createSpan({
                            cls: "hd-doc-banner-snippet",
                            text: (m.original || m.coreTitle).slice(0, 40),
                        });
                        if (m.ignored || m.handled) rowEl.createSpan({ cls: "hd-doc-banner-tag", text: m.ignored ? "已忽略" : "已处理" });
                        const jump = (): void => {
                            try {
                                const ln = docSafeLine(view, m.line);
                                view.dispatch({ selection: { anchor: ln.from }, effects: EditorView.scrollIntoView(ln.from, { y: "center" }) });
                                view.focus();
                            } catch { /* ignore */ }
                        };
                        rowEl.addEventListener("click", jump);
                        rowEl.addEventListener("keydown", (ev) => {
                            if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); jump(); }
                        });
                        const more = rowEl.createEl("button", {
                            cls: "hd-doc-banner-more",
                            text: "处理",
                            attr: { title: "打开动作面板：忽略 / 收藏 / 跨文件跳转" },
                        });
                        more.addEventListener("click", (ev) => {
                            ev.stopPropagation();
                            if (!path) return;
                            const r = more.getBoundingClientRect();
                            this.plugin?.openDuplicateLineMenu?.(path, m.line, r.left, r.bottom);
                            this.syncBannerFor(view);
                        });
                    }
                }
            }
            return banner;
        } catch (e) {
            swallow('duplicate-heading-mark:silent', e);
            return null;
        }
    }

    /** 当前文档的重复标题标记（编辑器用：直接读 EditorView 的文档）。 */
    collectFor(view: EditorView): DupMarkEntry[] {
        const doc = view.state.doc;
        if (doc.length > MAX_DOC_CHARS) return [];
        return this.collectFromLines(doc.toString().split("\n"), this.resolvePath(view));
    }

    /**
     * 从文档行算标记（编辑器与阅读视图共用同一份计算）。
     * 所有索引能力都走 plugin.headingIndex / taskManager，读失败按"没有"处理。
     *
     * 2026-12-19：复制文章片段 / 外部导入多篇摘录时，索引往往还没保存刷新；
     * 只信 index 会让新粘贴进当前文档的重复标题要等一轮索引才亮。
     * 因此把「当前文档实时标题」与索引合并：索引里去掉本文件旧快照，再补入
     * 当前文档实时出现次数 → 同一篇内重复、与库里其它笔记重复都能当场发现。
     */
    collectFromLines(lines: string[], livePath?: string): DupMarkEntry[] {
        const idx = this.plugin?.headingIndex;
        const settings = this.plugin?.settings;
        if (!idx || !settings?.duplicateShowMarks) return [];
        if (lines.join("\n").length > MAX_DOC_CHARS) return [];
        // 已处理集合一次算好：getTasks() 返回拷贝，逐标题调用会 O(标题×任务)
        const handled = new Set<string>();
        try {
            for (const t of this.plugin?.taskManager?.getTasks?.() ?? []) {
                if (t && t.status && t.status !== "pending" && t.coreTitle) handled.add(t.coreTitle);
            }
        } catch (e) {
          /* 任务清单没就绪就当没有已处理 */
          swallow('duplicate-heading-mark:silent', e)
        }
        const liveCounts = new Map<string, number>();
        if (livePath) {
            try {
                for (const h of scanHeadings(lines)) {
                    const core = idx.computeCoreTitle(stripHeadingMarks(lines[h.line] ?? ""));
                    if (core) liveCounts.set(core, (liveCounts.get(core) ?? 0) + 1);
                }
            } catch {
                /* 实时计数失败时退回纯索引口径 */
            }
        }
        return collectDupMarks(lines, {
            coreTitleOf: (text: string) => idx.computeCoreTitle(text),
            totalOf: (core: string) => {
                try {
                    const infos: Array<{ filePath?: string }> = idx.getExactDuplicates(core) ?? [];
                    if (!livePath) return infos.length;
                    const idxSameFile = infos.filter((x) => x?.filePath === livePath).length;
                    return infos.length - idxSameFile + (liveCounts.get(core) ?? 0);
                } catch {
                    return liveCounts.get(core) ?? 0;
                }
            },
            ignoredOf: (core: string) => idx.isIgnored(core),
            handled,
            maxLevel: settings.duplicateMarkMaxLevel,
        });
    }

    /**
     * 收集本文件的「疑似更名」标题对（2026-12-18 标题体检补口）。
     *
     * 为什么用索引里的标题而不是重扫文档：索引已经有 original / level / startLine，
     * 每次可见范围变化都扫描整篇文档是纯浪费；索引没建好时返回空，编辑模式自然不标，
     * 与重复标记同一降级策略（不假装知道）。
     */
    private collectRenames(path: string, settings: any): RenameSuspect[] {
        try {
            const heads =
                this.plugin?.headingIndex?.getFileHeadingsUnfiltered?.(path) ??
                this.plugin?.headingIndex?.getFileHeadings?.(path) ??
                [];
            if (!Array.isArray(heads) || heads.length < 2) return [];
            const items = heads
                .filter((h: any) => h?.from !== "frontmatter")
                .map((h: any) => ({
                    line: h?.position?.startLine ?? h?.startLine ?? 0,
                    text: String(h?.original ?? ""),
                    level: Number(h?.level ?? 1),
                }))
                .filter((it: { text: string }) => it.text.trim().length > 0);
            return findRenameSuspects(items, { maxLevel: settings?.duplicateMarkMaxLevel });
        } catch {
            return [];
        }
    }

    private buildDecorations(view: EditorView): DecorationSet {
        try {
            const settings = this.plugin?.settings;
            if (!settings?.duplicateShowMarks) return Decoration.none;
            const path = this.resolvePath(view);
            if (!path) return Decoration.none;

            // 记录本文件此刻在索引里有没有标题：索引重建中途会短暂为空，
            // 调用方据此判断要不要消费索引版本号（详见 lastBuildHadHeadings 注释）
            const heads =
                this.plugin?.headingIndex?.getFileHeadingsUnfiltered?.(path) ??
                this.plugin?.headingIndex?.getFileHeadings?.(path) ??
                [];
            this.lastBuildHadHeadings = Array.isArray(heads) && heads.length > 0;

            const marks = this.collectFor(view);
            // 疑似更名：即使这一行/这篇文档没有「重复」，也要画 ——
            // 改稿留下的旧标题往往全库只出现一次，正好落在重复检测的盲区里。
            const renames = this.collectRenames(path, settings);
            if (marks.length === 0 && renames.length === 0) return Decoration.none;

            const hoverMode = settings.duplicateMarkMode === "hover";
            const strength =
                settings.duplicateMarkStrength === "subtle" ||
                settings.duplicateMarkStrength === "strong"
                    ? settings.duplicateMarkStrength
                    : "normal";
            const byLine = new Map<number, DupMarkEntry>();
            for (const m of marks) byLine.set(m.line, m);
            const renameByLine = new Map<number, RenameSuspect>();
            for (const r of renames) renameByLine.set(r.line, r);

            const builder = new RangeSetBuilder<Decoration>();
            const doc = view.state.doc;
            let added = false;

            for (const { from, to } of view.visibleRanges) {
                let pos = from;
                while (pos <= to) {
                    const line = doc.lineAt(pos);
                    const entry = byLine.get(line.number - 1);
                    if (entry) {
                        const tier = dupTier(entry.ignored, entry.handled);
                        // ① 行装饰只当 hover 钩子用（class 落在 .cm-line 上，不画任何背景）
                        builder.add(
                            line.from,
                            line.from,
                            Decoration.line({
                                class:
                                    `hdd-dup-line hdd-dup-${strength}` + (hoverMode ? " is-hover" : ""),
                            })
                        );
                        // ② 双实线只盖标题文字（mark 装饰）：从「# 」之后到行尾，
                        //    不盖 `#`、也不拖到行尾空白。与收藏的虚线是不同 mark，可叠加。
                        //    跨文档（本文档只 1 处）改用单实线，见下方 is-cross（2026-12-06 H-1b）。
                        const prefixLen = headingPrefixLength(line.text);
                        if (line.to > line.from + prefixLen) {
                            builder.add(
                                line.from + prefixLen,
                                line.to,
                                Decoration.mark({
                                    class:
                                        `hdd-dup-wave hdd-dup-${strength}` +
                                        (entry.sameFile < 2 ? " is-cross" : "") +
                                        (tier === "faint" ? " is-faint" : ""),
                                })
                            );
                        }
                        // ③ 「×N」角标：行尾（side:1）。RangeSetBuilder 要求同 from 的装饰
                        //    按 startSide 升序（line≈-2e9 → mark 0 → widget 1），顺序不能乱。
                        builder.add(
                            line.to,
                            line.to,
                            Decoration.widget({
                                widget: new DupCountWidget(
                                    dupBadgeLabel(entry.total),
                                    entry.total,
                                    entry.sameFile,
                                    tier,
                                    (x, y) => {
                                        const p = this.resolvePath(view);
                                        if (!p) return;
                                        this.plugin?.openDuplicateLineMenu?.(p, line.number - 1, x, y);
                                    }
                                ),
                                side: 1,
                            })
                        );
                        added = true;
                    } else {
                        // ④ 疑似更名（与「×N」互斥：同一行既有重复又有更名时，重复的标记更硬，只画它）
                        const ren = renameByLine.get(line.number - 1);
                        if (ren) {
                            const prefixLen2 = headingPrefixLength(line.text);
                            if (line.to > line.from + prefixLen2) {
                                builder.add(
                                    line.from + prefixLen2,
                                    line.to,
                                    Decoration.mark({ class: `hdd-rename-mark hdd-rename-${ren.relation}` })
                                );
                            }
                            builder.add(
                                line.to,
                                line.to,
                                Decoration.widget({
                                    widget: new RenameChipWidget(ren.counterpart, ren.counterpartLine, (target) => {
                                        try {
                                            // 同一编辑器里跳行：把光标放到对照标题上，不打断当前文档上下文
                                            const targetLine = doc.line(Math.min(target + 1, doc.lines));
                                            view.dispatch({
                                                selection: { anchor: targetLine.from },
                                                scrollIntoView: true,
                                            });
                                            view.focus();
                                        } catch {
                                            /* 跳不动就算了，标题文字本身已经标出来了 */
                                        }
                                    }),
                                    side: 1,
                                })
                            );
                            added = true;
                        }
                    }
                    if (line.to >= to) break;
                    pos = line.to + 1;
                }
            }
            return added ? builder.finish() : Decoration.none;
        } catch {
            // 任何意外（含 RangeSetBuilder 顺序问题）都退化为"不显示"，绝不抛出到编辑器
            return Decoration.none;
        }
    }

    // ── 阅读视图（MarkdownPostProcessor）──

    /**
     * 给渲染出来的 h1~h6 挂重复角标。
     * 阅读视图拿不到整篇文档行，标题文字直接从 DOM 拿、行号靠 ctx.getSectionInfo
     * （拿不到就不标，与收藏后处理器同取舍；编辑模式由 CM 装饰兜底）。
     */
    processReading(el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
        try {
            const settings = this.plugin?.settings;
            if (!settings?.duplicateShowMarks) return;
            const sourcePath = ctx.sourcePath;
            if (!sourcePath || !sourcePath.endsWith(".md")) return;
            const idx = this.plugin?.headingIndex;
            if (!idx) return;
            const heads = el.querySelectorAll("h1,h2,h3,h4,h5,h6");
            for (let i = 0; i < heads.length; i++) {
                const h = heads[i] as HTMLElement;
                const old = h.querySelector(".hdd-dup-badge-read");
                if (old) old.remove();
                const level = parseInt(h.tagName.substring(1), 10);
                if (!Number.isFinite(level)) continue;
                const maxLevel = settings.duplicateMarkMaxLevel;
                if (maxLevel && level > maxLevel) continue;
                const section = ctx.getSectionInfo(h);
                if (!section || section.lineStart < 0) continue;
                // ⚠️ 必须剔除角标：收藏的后处理器会先把「⋯ / 阅读状态」插进标题，
                // 直接读 textContent 会把它算进标题 → coreTitle 变 → 重复角标消失。
                const text = headingTextWithoutBadges(h);
                const core = idx.computeCoreTitle(text);
                if (!core) continue;
                const total = idx.getExactDuplicates(core).length;
                if (total < 2) continue;
                // 本文档同名数：阅读视图只有 DOM，用索引里同文件的出现数近似
                const sameFileInfos: Array<{ filePath: string }> = idx.getExactDuplicates(core);
                const sameFile = sameFileInfos.filter((x) => x.filePath === sourcePath).length;
                const ignored = idx.isIgnored(core);
                let handledFlag = false;
                try {
                    handledFlag = (this.plugin?.taskManager?.getTasks?.() ?? []).some(
                        (t: any) => t.coreTitle === core && t.status !== "pending"
                    );
                } catch (e) {
                  /* 任务清单没就绪 */
                  swallow('duplicate-heading-mark:silent', e)
                }
                const entry: DupMarkEntry = {
                    line: section.lineStart,
                    original: text,
                    coreTitle: core,
                    total,
                    sameFile: Math.max(1, sameFile),
                    level,
                    ignored,
                    handled: handledFlag,
                };
                h.insertBefore(createReadBadge(entry, (x, y) => {
                    this.plugin?.openDuplicateLineMenu?.(sourcePath, entry.line, x, y);
                }), h.firstChild);
            }
        } catch (e) {
          /* 阅读视图装饰失败静默：不影响阅读 */
          swallow('duplicate-heading-mark:silent', e)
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
          swallow('duplicate-heading-mark:silent', e)
        }
        try {
            const leafEl = (view.dom as HTMLElement).closest(".workspace-leaf") as any;
            const f = leafEl?.view?.file;
            if (f?.path) return f.path;
        } catch (e) {
          /* 继续回退 */
          swallow('duplicate-heading-mark:silent', e)
        }
        return this.plugin?.app?.workspace?.getActiveFile?.()?.path ?? "";
    }
}
