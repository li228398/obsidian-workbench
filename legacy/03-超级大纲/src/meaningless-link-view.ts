/**
 * 无意义链接体检（右侧栏视图）。
 *
 * 为什么单独一个视图而不是塞进「标题链接健康度」：
 * - 两类问题扫描口径、修复动作、撤销需求都不同（一个改锚点、一个去链接语法）；
 * - link-health 已被大量使用且经过验证，混进来任何字段改动都有连带风险。
 * 但入口不新增第二个"体检"概念：本视图头部有一颗按钮跳去「标题链接健康度」。
 *
 * 交互设计（针对用户原话「一个个去弄很麻烦」）：
 * - 死链 / 页码引用**默认全勾**，进来直接点「应用修复」就是批量；
 * - 但应用前弹**预览**（改 N 处 / M 篇 + 前 5 条前后对照），不盲改；
 * - 改前自动整篇备份，底部常驻「撤销上一批」。
 *
 * 复用 link-health 的 `lh-*` 样式类（同一套卡片/分组骨架），只补 `ml-*` 少量差异。
 */
import { applyModalLanguage } from "../../../../core/ui/modal-language.ts";
import { ItemView, WorkspaceLeaf, TFile, MarkdownView, Modal, Notice, Setting, setIcon } from "obsidian";
import { App } from "obsidian";
import { KIND_META, MeaningKind, MlIssue, isHarmlessKind } from "./meaningless-links";
import { MlIgnoreStore, mlIgnoreKey } from "./meaningless-link-ignores";
import {
    MlScanResult,
    BackupIndex,
    applyMeaninglessFixes,
    listBackups,
    scanMeaninglessLinks,
    undoBatch,
} from "./meaningless-links-scan";
import { ConfirmModal } from "./confirm-modal";
import { makeKeyboardActivatable, enableListArrowNav } from "./utils";
import { buildHeaderCard, HeaderCardHandle, HeaderMenuItem, isHeadCollapsed, setHeadCollapsed } from "./header-card";
import { btn, groupBody, groupBox, groupBulk, groupHint, listRow, ListRowHandle, statStrip } from "./design/kit";
import { captureAnchor, restoreAnchor, resolveScroller, ScrollAnchor } from "./design/scroll-keep";
import { basename, fillRenameTitle, fillSource } from "./link-row";

export const MEANINGLESS_LINK_VIEW_TYPE = "meaningless-link-view";

/** 分组顺序：先最能批量清的，再需要人判断的；[[wiki]] 断链放最后（只列不修） */
const ORDER: MeaningKind[] = ["deadlink", "pageref", "suspect", "emptylabel", "wikilink"];

const GROUP_LIMIT = 20;
/** 预览里最多列几条前后对照 */
const PREVIEW_LINES = 5;

/** 分组类型图标（折角箭头旁那枚线性图标） */
const KIND_ICON: Record<MeaningKind, string> = {
    deadlink: "unlink",
    pageref: "hash",
    suspect: "link-2",
    emptylabel: "type",
    wikilink: "circle-help",
};

const keyOf = (i: MlIssue): string => `${i.path}:${i.start}`;

/** 应用前的预览确认：把"改什么、改几处、能不能撤"讲清楚 */
class ApplyPreviewModal extends Modal {
    constructor(
        app: App,
        private items: MlIssue[],
        private fileCount: number,
        private onConfirm: () => void
    ) {
        super(app);
    }

    onOpen(): void {
        applyModalLanguage(this, { size: "md" });
        const { contentEl, titleEl } = this;
        this.modalEl.addClass("hd-modal-root");
        titleEl.setText("应用修复预览");
        contentEl.createEl("p", {
            text: `将改写 ${this.items.length} 处链接，涉及 ${this.fileCount} 篇笔记。`,
        });

        const samples = this.items.slice(0, PREVIEW_LINES);
        const box = contentEl.createDiv({ cls: "so-preview" });
        for (const s of samples) {
            const row = box.createDiv({ cls: "so-preview__row" });
            row.createDiv({ cls: "so-preview__before", text: s.original });
            row.createDiv({ cls: "so-preview__after", text: `→ ${s.suggestion ?? ""}` });
        }
        if (this.items.length > samples.length) {
            box.createDiv({
                cls: "so-preview__more",
                text: `……另有 ${this.items.length - samples.length} 处同类型改动`,
            });
        }

        contentEl.createEl("p", {
            cls: "so-preview__note",
            text: "改前会把每篇笔记原样备份到插件目录，可用底部「撤销上一批」整批还原。",
        });

        new Setting(contentEl)
            .addButton((btn) => {
                btn.setButtonText(`修复 ${this.items.length} 处`);
                btn.buttonEl.addClass("mod-cta");
                btn.onClick(() => {
                    this.close();
                    this.onConfirm();
                });
            })
            .addButton((btn) => {
                btn.setButtonText("取消");
                btn.onClick(() => this.close());
            });
    }

    onClose(): void {
        this.contentEl.empty();
    }
}

export class MeaninglessLinkView extends ItemView {
    private plugin: any;
    private result: MlScanResult | null = null;
    private scanning = false;
    private applying = false;
    private chosen = new Set<string>();
    private collapsed = new Set<MeaningKind>(["suspect", "emptylabel"]);
    private expandedAll = new Set<MeaningKind>();
    private filterText = "";
    /** 重绘前的视口锚点（批61）：记「我看到的是哪一条」，不记 scrollTop 数字 */
    private anchor: ScrollAnchor | null = null;
    /** 筛选/显示选项变了要回顶部，不能沿用旧锚点 */
    private resetScroll = false;
    private applyBtn: HTMLButtonElement | null = null;
    private undoBtn: HTMLButtonElement | null = null;
    private backups: BackupIndex[] = [];
    /** 忽略清单（2026-11-15 OD-11）：用户手工豁免的条目，跨会话保留 */
    private ignores: MlIgnoreStore | null = null;
    /** 是否显示「无害项」（页码引用等，默认不列） */
    private showHarmless = false;
    /** B9-1：合并视图指定的渲染宿主；为空时退回 ItemView 自己的 contentEl */
    private hostEl: HTMLElement | null = null;
    /** bare = 头部卡由外壳（链接体检）统一提供，本视图只画列表与底栏 */
    private bare = false;
    /** 独立视图模式下自己的头部卡（重绘后要把搜索焦点还回去） */
    private headHandle: HeaderCardHandle | null = null;
    private pendingFocus = false;

    constructor(leaf: WorkspaceLeaf, plugin: any) {
        super(leaf);
        this.plugin = plugin;
    }

    getViewType(): string {
        return MEANINGLESS_LINK_VIEW_TYPE;
    }

    getDisplayText(): string {
        return "无意义链接体检";
    }

    getIcon(): string {
        return "unlink";
    }

    async onOpen(): Promise<void> {
        enableListArrowNav(this.contentEl);
        // 忽略清单是用户资产（他手工判断过哪些条目可以不管），先读回来再渲染
        try {
            this.ignores = new MlIgnoreStore(this.app, this.plugin.manifest);
            await this.ignores.load();
        } catch (e) {
            console.error("[meaningless-links] 忽略清单初始化失败:", e);
            this.ignores = null;
        }
        this.render();
        void this.refreshBackups();
        if (!this.result && !this.scanning) void this.scan();
    }

    async onClose(): Promise<void> {
        this.applyBtn = null;
        this.undoBtn = null;
    }

    hasResult(): boolean {
        return !!this.result;
    }

    /** 当前问题总数；未扫描返回 null（供「链接体检」页签角标用） */
    issueCount(): number | null {
        return this.result ? this.result.issues.length : null;
    }

    /** 合并视图用来同步页签角标（扫描完成后回调一次） */
    onUpdated?: () => void;

    /**
     * B9-1：把本视图的渲染挂到外部容器（「链接体检」合并视图复用）。
     * 忽略清单仍从这里读（同一个 store、同一个存储键），所以合并后用户的历史忽略记录不丢。
     */
    async mountInto(el: HTMLElement, opts?: { bare?: boolean }): Promise<void> {
        this.hostEl = el;
        this.bare = opts?.bare === true;
        try {
            this.ignores = new MlIgnoreStore(this.app, this.plugin.manifest);
            await this.ignores.load();
        } catch (e) {
            console.error("[meaningless-links] 忽略清单初始化失败:", e);
            this.ignores = null;
        }
        this.render();
        void this.refreshBackups();
        if (!this.result && !this.scanning) void this.scan();
    }

    // ── 头部卡内容（外壳统一出卡时由外壳调用） ──

    headSummary(): string {
        const res = this.result;
        if (!res) return this.scanning ? "正在扫描…" : "尚未扫描";
        const live = res.issues.filter((i) => !this.isIgnored(i));
        const harmless = live.filter((i) => isHarmlessKind(i.kind)).length;
        const needFix = live.length - harmless;
        const parts = [`扫描 ${res.fileCount} 篇`, `需修 ${needFix}`];
        if (harmless > 0) parts.push(`无害 ${harmless}`);
        parts.push(`用时 ${(res.ms / 1000).toFixed(1)}s`);
        return parts.join(" · ");
    }

    headBody(host: HTMLElement): void {
        this.buildStrip(host);
        host.createDiv({ cls: "lh-desc", text: "检查 [文字](目标) 里目标无效的链接。页码 / 卷次引用多为摘录时复制残留，默认算「无害项」、不计入需修。" });
    }

    /** 数据行：三格态势（合并视图的五行头卡用） */
    headStats(host: HTMLElement): void {
        this.buildStrip(host);
    }

    /** 工具行：本页签没有固定控件（无害项开关在 ⋯ 里） */
    headTools(_host: HTMLElement): void {
        /* 刻意留空：保持与另一个页签同一签名 */
    }

    private buildStrip(host: HTMLElement): void {
        const res = this.result;
        if (!res) return;
        const live = res.issues.filter((i) => !this.isIgnored(i));
        const harmless = live.filter((i) => isHarmlessKind(i.kind)).length;
        // 批60：与标题链接页签共用 `statStrip()`，不再手拼 `.lh-strip / .lh-cell`。
        // 末格补「合计」——盒装指标带是四列栅格，三格会留一个空格子；合计本身也值得看。
        statStrip(host, {
            boxed: true,
            compact: true,
            items: [
                { label: "需修", value: live.length - harmless },
                { label: "无害", value: harmless },
                { label: "已忽略", value: res.issues.length - live.length },
                { label: "合计", value: res.issues.length },
            ],
        });
    }

    headMore(): HeaderMenuItem[] {
        return [
            {
                label: "显示页码等无害项",
                checked: this.showHarmless,
                group: "显示",
                onClick: () => {
                    this.showHarmless = !this.showHarmless;
                    this.render();
                },
            },
            {
                label: `管理已忽略（${this.ignores?.size ?? 0}）`,
                group: "忽略",
                onClick: () => this.openIgnoreManager(),
            },
        ];
    }

    searchPlaceholder(): string {
        return "筛选：笔记名 / 链接文字 / 目标…";
    }

    getFilterText(): string {
        return this.filterText;
    }

    isScanning(): boolean {
        return this.scanning;
    }

    rescanNow(): void {
        void this.scan();
    }

    setFilterText(value: string): void {
        const next = value.trim().toLowerCase();
        if (next === this.filterText) return;
        this.filterText = next;
        this.resetScroll = true;
        this.pendingFocus = !this.bare;
        this.render();
    }

    private get pluginId(): string {
        return this.plugin?.manifest?.id ?? "heading-duplicate-detector";
    }

    async scan(): Promise<void> {
        if (this.scanning) return;
        this.scanning = true;
        this.render();
        await new Promise((r) => setTimeout(r, 0));
        try {
            const res = await scanMeaninglessLinks(this.app);
            this.result = res;
            // 扫描后重设默认勾选：可批量的类型全勾，需要人判断的不勾。
            // 2026-11-15 OD-11：**无害项（页码引用）不默认勾** —— 旧口径把它们也默认勾上，
            // 用户一点「应用修复」就会把摘录里成百上千处 [15](P.159) 全改写。
            this.chosen.clear();
            for (const i of res.issues) {
                if (i.suggestion !== null && !isHarmlessKind(i.kind)) this.chosen.add(keyOf(i));
            }
        } catch (e) {
            console.error("[meaningless-links] 扫描失败:", e);
            new Notice("无意义链接扫描失败，详情见控制台。");
        }
        this.scanning = false;
        this.render();
        void this.refreshBackups();
        this.onUpdated?.();
    }

    private async refreshBackups(): Promise<void> {
        try {
            this.backups = await listBackups(this.app, this.pluginId);
        } catch {
            this.backups = [];
        }
        this.refreshFooter();
    }

    // ============================================================
    // 渲染
    // ============================================================

    private render(): void {
        const root = this.hostEl ?? this.contentEl;
        // 批61：记「我看到的是哪一条」，不再还原 scrollTop 数字（见 design/scroll-keep）
        this.anchor = this.resetScroll ? null : captureAnchor(root);
        root.empty();
        root.addClass("so-root");

        // 合并视图里头部卡在外壳上，这里只出列表；独立视图自己出一张
        if (this.bare) this.headHandle = null;
        else this.renderHeader(root);

        const body = root.createDiv({ cls: "so-body" });

        if (this.scanning && !this.result) {
            body.createDiv({ cls: "so-hint", text: "正在扫描全库链接…" });
            this.endRender(root);
            return;
        }
        if (!this.result) {
            body.createDiv({
                cls: "so-hint",
                text: "点上方「重新扫描」，检查全库 [文字](目标) 里有没有死链（javascript: 等）与页码引用。",
            });
            this.endRender(root);
            return;
        }

        const res = this.result;
        // 2026-11-15 OD-11：口径拆成「需修 / 无害 / 已忽略」三个数。
        // 旧版把所有类型糊成一个「问题 N 个」，摘录里的页码引用会把真实问题淹掉。
        const live = res.issues.filter((i) => !this.isIgnored(i));
        const harmless = live.filter((i) => isHarmlessKind(i.kind)).length;
        const needFix = live.length - harmless;

        const visibleKinds = ORDER.filter((k) => this.showHarmless || !isHarmlessKind(k));
        const hasVisible = visibleKinds.some((k) => this.visibleIssues(k).length > 0);
        if (!hasVisible) {
            const cleanBox = body.createDiv({ cls: "lh-clean" });
            if (needFix === 0) setIcon(cleanBox.createSpan({ cls: "lh-clean-ico" }), "circle-check");
            cleanBox.createSpan({
                text:
                    needFix === 0
                        ? `没有需要修的链接${
                              harmless > 0
                                  ? `（另有 ${harmless} 处页码等无害项，可在「⋯」里打开显示）`
                                  : ""
                          }。`
                        : "当前筛选条件下没有条目。",
            });
            this.renderFooter(root);
            this.endRender(root);
            return;
        }

        for (const kind of visibleKinds) {
            const items = this.visibleIssues(kind);
            if (items.length === 0) continue;
            this.renderGroup(body, kind, items);
        }

        this.endRender(root);
        this.renderFooter(root);
    }

    private endRender(root: HTMLElement): void {
        if (this.resetScroll) {
            const sc = resolveScroller(root);
            if (sc) sc.scrollTop = 0;
            this.resetScroll = false;
        } else {
            restoreAnchor(root, this.anchor);
        }
        this.flushFocus();
    }

    private flushFocus(): void {
        if (!this.pendingFocus) return;
        this.pendingFocus = false;
        const el = this.headHandle?.search;
        if (!el) return;
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
    }

    /** 独立视图的头部卡（合并视图不走这里：外壳只出一张头） */
    private renderHeader(root: HTMLElement): void {
        this.headHandle = buildHeaderCard(root, {
            cls: "so-headcard",
            icon: "unlink",
            title: "无意义链接体检",
            summary: { text: this.headSummary(), title: "死链 / 页码引用 / 空文字链接体检" },
            buttons: [
                {
                    label: this.scanning ? "扫描中…" : "重新扫描",
                    icon: "refresh-cw",
                    disabled: this.scanning,
                    title: "重新扫描全库链接",
                    onClick: () => void this.scan(),
                },
            ],
            more: this.headMore(),
            collapsed: isHeadCollapsed(this.plugin, "meaninglessLink"),
            onToggleCollapsed: (c) => setHeadCollapsed(this.plugin, "meaninglessLink", c),
            bodyCls: "lh-headbody",
            buildBody: (b) => this.headBody(b),
            search: {
                placeholder: this.searchPlaceholder(),
                value: this.filterText,
                title: "按笔记名 / 链接文字 / 目标筛选",
                onChange: (v) => this.setFilterText(v),
            },
        });
    }

    private renderGroup(parent: HTMLElement, kind: MeaningKind, items: MlIssue[]): void {
        const meta = KIND_META[kind];
        const collapsed = this.collapsed.has(kind);
        const box = groupBox(parent, {
            tone: kind,
            title: meta.title,
            // 组头带键：折叠/展开后视口按组头校回（见 design/scroll-keep）
            key: `g:${kind}`,
            hint: meta.hint,
            count: items.length,
            // 组体改「行流」：不包卡，行间一条发丝线
            variant: "rows",
            before: (head) => {
                setIcon(head.createSpan({ cls: "lh-caret" }), collapsed ? "chevron-right" : "chevron-down");
                setIcon(head.createSpan({ cls: "lh-gicon" }), KIND_ICON[kind]);
            },
            action: meta.bulk
                ? (head) => {
                      const allOn = items.every((i) => this.chosen.has(keyOf(i)));
                      groupBulk(head, allOn ? "全不选" : "全选", () => {
                          for (const i of items) {
                              if (allOn) this.chosen.delete(keyOf(i));
                              else if (i.suggestion !== null) this.chosen.add(keyOf(i));
                          }
                          this.render();
                      });
                  }
                : undefined,
        });
        const head = box.head;
        makeKeyboardActivatable(head, `${collapsed ? "展开" : "折叠"}「${meta.title}」`);
        head.addEventListener("click", () => {
            if (collapsed) this.collapsed.delete(kind);
            else this.collapsed.add(kind);
            this.render();
        });

        if (collapsed) return;

        const list = groupBody(box);
        const showAll = this.expandedAll.has(kind);
        const shown = showAll ? items : items.slice(0, GROUP_LIMIT);
        for (const it of shown) this.renderRow(list, it, meta.bulk);

        if (!showAll && items.length > GROUP_LIMIT) {
            const more = list.createEl("button", {
                cls: "so-more",
                text: `显示全部 ${items.length} 条`,
            });
            more.addEventListener("click", () => {
                this.expandedAll.add(kind);
                this.render();
            });
        }
    }

    /**
     * 渲染一行问题（2026-12-10：由「一卡一条」改成「分组卡 + 行」）。
     * 标题 = 现在 → 改成（diff 只亮变化段）；副行 = 来源；右槽 = 勾选修复 / 忽略。
     */
    private renderRow(parent: HTMLElement, issue: MlIssue, bulk: boolean): void {
        const handle = listRow(parent, { tone: issue.kind, title: issue.reason, key: keyOf(issue) });

        fillRenameTitle(handle.title, {
            oldText: issue.original,
            newText: issue.suggestion,
            noneText: issue.kind === "emptylabel" ? "需要人工补文字" : "需要人工判断目标",
        });

        fillSource(handle.sub, {
            path: issue.path,
            line: issue.line,
            cta: issue.kind === "wikilink" ? "打开原文" : undefined,
            onClick: () => void this.jumpToLine(issue.path, issue.line),
        });

        if (issue.suggestion !== null) {
            const label = handle.slot.createEl("label", { cls: "lh-check" });
            const cb = label.createEl("input", { type: "checkbox" }) as HTMLInputElement;
            cb.checked = this.chosen.has(keyOf(issue));
            label.createSpan({ cls: "lh-check-text", text: "修" });
            cb.addEventListener("change", () => {
                if (cb.checked) this.chosen.add(keyOf(issue));
                else this.chosen.delete(keyOf(issue));
                this.refreshFooter();
            });
        } else if (bulk) {
            groupHint(handle.sub, "需人工");
        }

        // 忽略（2026-11-15 OD-11）：批量清不掉的误报、或"这处我认了"的条目，点一下不再出现。
        // 键含原文片段 —— 同一行换了一条链接不会连坐。
        const skip = btn(handle.slot, {
            icon: "eye-off",
            variant: "ghost",
            sm: true,
            cls: "lrow-ignore",
            title: "不再提示这一处（可撤销：头部「⋯ → 管理已忽略」）",
        });
        skip.addEventListener("click", (ev: MouseEvent) => {
            ev.stopPropagation();
            this.ignores?.add(issue.path, issue.line, issue.original);
            this.chosen.delete(keyOf(issue));
            this.render();
        });

        // wiki 断链没有可自动推断的改法，给一句人话说明 + 下一步，别让人对着行猜
        if (issue.kind === "wikilink") {
            handle.detail.addClass("is-open");
            handle.detail.createDiv({
                cls: "ml-wiki-hint",
                text: "Obsidian 解析不到这个目标：若只是示例 / 占位，点「忽略」；若本该指向某篇笔记，请到原文改 [[ ]] 里的名字。",
            });
        }
    }

    /** 忽略清单管理：列出已忽略的条目，逐条撤销（2026-11-15 OD-11） */
    private openIgnoreManager(): void {
        const store = this.ignores;
        if (!store) {
            new Notice("忽略清单尚未就绪，请重新打开本视图");
            return;
        }
        new MlIgnoreManagerModal(this.app, store, () => this.render()).open();
    }

    private renderFooter(root: HTMLElement): void {
        const bar = root.createDiv({ cls: "so-footer" });
        const apply = bar.createEl("button", { cls: "lh-apply mod-cta" });
        this.applyBtn = apply;
        apply.addEventListener("click", () => this.requestApply());

        const undo = bar.createEl("button", { cls: "so-undo", text: "撤销上一批" });
        this.undoBtn = undo;
        undo.addEventListener("click", () => this.requestUndo());

        bar.createSpan({
            cls: "so-footer__hint",
            text: "改前自动备份，撤销不覆盖新编辑",
        });
        this.refreshFooter();
    }

    // ============================================================
    // 数据 / 动作
    // ============================================================

    /** 这条是否已被用户忽略（键 = 文件 + 行号 + 原文片段，见 ML_IGNORE_FILE 注释） */
    private isIgnored(i: MlIssue): boolean {
        if (!this.ignores) return false;
        return this.ignores.has(mlIgnoreKey(i.path, i.line, i.original));
    }

    private visibleIssues(kind: MeaningKind): MlIssue[] {
        if (!this.result) return [];
        const q = this.filterText;
        return this.result.issues.filter((i) => {
            if (this.isIgnored(i)) return false;
            if (i.kind !== kind) return false;
            if (!q) return true;
            return `${i.path}\n${i.text}\n${i.dest}\n${i.original}`.toLowerCase().includes(q);
        });
    }

    private chosenIssues(): MlIssue[] {
        if (!this.result) return [];
        return this.result.issues.filter(
            (i) => i.suggestion !== null && this.chosen.has(keyOf(i))
        );
    }

    private refreshFooter(): void {
        if (this.applyBtn) {
            const n = this.chosenIssues().length;
            this.applyBtn.textContent = this.applying ? "修复中…" : `应用修复 (${n})`;
            this.applyBtn.disabled = n === 0 || this.applying;
        }
        if (this.undoBtn) {
            const available = this.backups.some((b) => !b.undone);
            this.undoBtn.disabled = !available || this.applying;
            this.undoBtn.title = available
                ? `撤销最近一批（${this.backups.find((b) => !b.undone)?.createdAt ?? ""}）`
                : "暂无可撤销的批次";
        }
    }

    private requestApply(): void {
        const items = this.chosenIssues();
        if (items.length === 0) {
            new Notice("没有勾选任何要修复的链接。");
            return;
        }
        const fileCount = new Set(items.map((i) => i.path)).size;
        new ApplyPreviewModal(this.app, items, fileCount, () => void this.doApply(items)).open();
    }

    private async doApply(items: MlIssue[]): Promise<void> {
        if (this.applying) return;
        this.applying = true;
        this.refreshFooter();
        try {
            const res = await applyMeaninglessFixes(this.app, this.pluginId, items);
            if (res.error) {
                new Notice(res.error);
                return;
            }
            if (res.count === 0) {
                new Notice("没有实际改动（可能刚被手工改过），已刷新列表。");
            } else {
                new Notice(`已修复 ${res.count} 处链接，涉及 ${res.files} 篇笔记。可点「撤销上一批」还原。`);
            }
            await this.scan();
        } catch (e) {
            console.error("[meaningless-links] 应用修复失败:", e);
            new Notice("应用修复失败，详情见控制台。");
        } finally {
            this.applying = false;
            this.refreshFooter();
        }
    }

    private requestUndo(): void {
        const last = this.backups.find((b) => !b.undone);
        if (!last) {
            new Notice("暂无可撤销的批次。");
            return;
        }
        new ConfirmModal(
            this.app,
            "撤销本批修复",
            `只把本批改过的链接恢复为 ${last.createdAt} 备份时的原样（共 ${last.total} 处，涉及 ${last.files.length} 篇笔记）。\n你之后新写或改过的其他内容会保留；位置对不上的改动会自动跳过。`,
            "撤销",
            false,
            () => void this.doUndo(last.stamp)
        ).open();
    }

    private async doUndo(stamp: string): Promise<void> {
        try {
            const res = await undoBatch(this.app, this.pluginId, stamp);
            if (res.error) {
                new Notice(res.error);
                return;
            }
            new Notice(
                `已回滚 ${res.reverted ?? 0} 处清理改动（涉及 ${res.files} 篇笔记）` +
                `${res.skipped ? `，另有 ${res.skipped} 处因后续手动修改被保留` : ""}。`
            );
            await this.scan();
        } catch (e) {
            console.error("[meaningless-links] 撤销失败:", e);
            new Notice("撤销失败，详情见控制台。");
        }
    }

    /**
     * 跳到指定行。不能用 getLeaf(false)/getMostRecentLeaf()：焦点在本视图时
     * 它们会返回本叶子，openFile 会把面板自己替换掉（同 link-health 的踩坑记录）。
     */
    private async jumpToLine(filePath: string, line: number): Promise<void> {
        try {
            const file = this.app.vault.getAbstractFileByPath(filePath);
            if (!(file instanceof TFile)) {
                new Notice(`未找到笔记：${filePath}`);
                return;
            }
            let leaf = this.app.workspace
                .getLeavesOfType("markdown")
                .find((l) => (l.view as MarkdownView).file?.path === filePath);
            if (!leaf) {
                leaf = this.app.workspace.getLeaf(true);
                await leaf.openFile(file);
            }
            this.app.workspace.setActiveLeaf(leaf, { focus: true });
            const view = leaf.view as MarkdownView;
            // line === -1 表示"只知道文件、不知道位置"（[[wiki]] 断链）→ 只打开不定位
            if (view?.editor && line >= 0) {
                view.editor.setCursor({ line, ch: 0 });
                view.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
            }
        } catch (e) {
            console.warn("[meaningless-links] 跳转失败:", e);
        }
    }
}

/** 已忽略条目管理（2026-11-15 OD-11）：逐条撤销，撤销后立刻回到体检列表 */
class MlIgnoreManagerModal extends Modal {
    constructor(
        app: App,
        private store: MlIgnoreStore,
        private onChanged: () => void
    ) {
        super(app);
    }

    onOpen(): void {
        applyModalLanguage(this, { size: "md" });
        const { contentEl } = this;
        contentEl.addClass("hd-modal-root ml-ignore-modal");
        contentEl.createEl("h3", { text: "已忽略的无意义链接" });

        const items = this.store.list();
        if (items.length === 0) {
            contentEl.createEl("p", { cls: "so-hint", text: "还没有忽略任何条目。" });
            return;
        }
        contentEl.createEl("p", {
            cls: "so-hint",
            text: "按「文件 + 行号 + 原文」记录，撤销后立刻回到列表。上方插入/删除行会让旧记录失效，重新点一次「忽略」即可。",
        });

        const list = contentEl.createDiv({ cls: "hd-bke-ignore-list" });
        for (const it of items) {
            const row = list.createDiv({ cls: "hd-bke-ignore-row" });
            row.createSpan({
                cls: "hd-bke-ignore-path",
                text: `${basename(it.filePath)}${it.line >= 0 ? ` · 第 ${it.line + 1} 行` : ""}`,
            });
            row.createSpan({ cls: "hd-bke-ignore-title", text: it.text });
            const undo = row.createEl("button", { cls: "hdbm-select-btn", text: "撤销" });
            undo.addEventListener("click", () => {
                this.store.remove(it.key);
                this.onChanged();
                // 就地重绘弹窗，不关不开（避免焦点/滚动位置丢失）
                this.contentEl.empty();
                this.onOpen();
            });
        }
    }

    onClose(): void {
        this.contentEl.empty();
    }
}
