/**
 * 标题链接健康度（右侧栏视图）。
 *
 * 为什么是「视图」而不是「模态」：用户在处理过程中要反复点条目跳到源笔记核对，
 * 模态一关就没了，回来还得重新扫描、重新翻到上次处理的位置。侧边栏视图常驻，
 * 扫描结果、勾选状态、滚动位置都在，跳转回来接着处理即可。
 *
 * 布局重点（此前模态的最大问题：抓不住重点）：
 *   1. 每条卡片的主体是「旧锚点 → 新标题」，新标题是**要改成什么**，用强调色突出；
 *   2. 源笔记/行号是次要信息（可点，跳过去核对），字号略小、弱化；
 *   3. 状态用彩色徽章分组，先看「可修复 / 需选择 / 未找到」三类；
 *   4. 顶部「状态」下拉可一键筛选（带各类计数），「未找到」项也给出目标笔记标题下拉，避免死胡同。
 *
 * 所有文本用 createEl({text}) 写入，不用 innerHTML。
 */
import { ItemView, WorkspaceLeaf, TFile, MarkdownView, Notice, setIcon } from "obsidian";
import { flashHighlight } from "./flash-highlight";
import { HeadingLite } from "./link-health";
import { LinkIssue, ScanResult, scanHeadingLinks, applyLinkFixes } from "./link-health-scan";
import { ConfirmModal } from "./confirm-modal";
import { makeKeyboardActivatable, enableListArrowNav } from "./utils";
import { buildHeaderCard, HeaderCardHandle, HeaderMenuItem, isHeadCollapsed, setHeadCollapsed } from "./header-card";
import { btn, groupBody, groupBox, groupBulk, listRow, ListRowHandle, pill, statStrip } from "./design/kit";
import { captureAnchor, restoreAnchor, resolveScroller, ScrollAnchor } from "./design/scroll-keep";
import { basename, fillRenameTitle, fillSource } from "./link-row";

export const LINK_HEALTH_VIEW_TYPE = "link-health-view";

type StatusKey = LinkIssue["status"];
type StatusFilter = StatusKey | "all";

interface GroupDef {
    status: StatusKey;
    title: string;
    hint: string;
    /** 能否整组批量勾选（只有「疑似改名」默认可自动修） */
    bulkSelectable: boolean;
}

const GROUPS: GroupDef[] = [
    { status: "renamed", title: "疑似改名", hint: "标题变了，可一键修复", bulkSelectable: true },
    { status: "ambiguous", title: "多个候选", hint: "有多个相似，请选一个", bulkSelectable: false },
    { status: "lost", title: "未找到候选", hint: "目标笔记里没有相近标题", bulkSelectable: false },
];

/** 「未找到候选」手动指认时最多列出的目标标题数（目标笔记可能很大） */
const MAX_MANUAL_OPTIONS = 300;

/** 分组类型图标：折角箭头旁的那枚线性图标（不再用彩色圆点，状态色只留在组标题） */
const GROUP_ICON: Record<StatusKey, string> = {
    renamed: "pencil",
    ambiguous: "help-circle",
    lost: "search-x",
};

interface ManualOption {
    value: string;
    label: string;
    heading: string;
}

export class LinkHealthView extends ItemView {
    private plugin: any;
    private result: ScanResult | null = null;
    private scanning = false;
    private filterText = "";
    private statusFilter: StatusFilter = "all";
    /** 用户折叠状态；默认折叠 ambiguous / lost（先露出最有价值的"疑似改名"），筛选态强制展开 */
    private collapsed = new Set<StatusKey>(["ambiguous", "lost"]);
    /** B: 点了"显示全部 N 条"的组（渲染全部，不再截断到 LIMIT） */
    private expandedAll = new Set<StatusKey>();
    /** A: lost 卡点开"手动指认"的条目，按 源文件:行:锚点 唯一 */
    private expandedManual = new Set<string>();
    private applyBtn: HTMLButtonElement | null = null;
    /** 底栏说明（随「有没有勾选」换说法：置灰时给原因，见 refreshApplyLabel） */
    private hintEl: HTMLSpanElement | null = null;
    /**
     * 重绘前的视口锚点（批61）。
     *
     * 以前这里存的是 `scrollTop` 数字，重绘后原样写回 —— 数字没变、画面全变了：
     * 展开分组 / 显示全部 / 指认之后上方高度变化，用户看到的那一条被挤走。
     * 现在改记「视口顶部第一条带 data-key 的节点 + 它的偏移」，重建后按同一键校回。
     */
    private anchor: ScrollAnchor | null = null;
    /** 筛选/搜索变了要回顶部，不能沿用旧锚点（旧锚点可能已不在筛选结果里） */
    private resetScroll = false;
    /** B9-1：合并视图指定的渲染宿主；为空时退回 ItemView 自己的 contentEl */
    private hostEl: HTMLElement | null = null;
    /** bare = 头部卡由外壳（链接体检）统一提供，本视图只画列表与底栏 */
    private bare = false;
    /** 独立视图模式下自己的头部卡（重绘后要把它建的搜索框焦点还回去） */
    private headHandle: HeaderCardHandle | null = null;
    /** 重绘后是否把焦点还给搜索框 */
    private pendingFocus = false;

    constructor(leaf: WorkspaceLeaf, plugin: any) {
        super(leaf);
        this.plugin = plugin;
    }

    getViewType(): string {
        return LINK_HEALTH_VIEW_TYPE;
    }

    getDisplayText(): string {
        return "标题链接健康度";
    }

    getIcon(): string {
        return "link-2";
    }

    async onOpen(): Promise<void> {
        enableListArrowNav(this.contentEl);
        this.render();
        this.ensureScanned();
    }

    async onClose(): Promise<void> {
        this.applyBtn = null;
    }

    /** 已有扫描结果 → 外部（视图开关）再次打开时不重复扫描，保留勾选与位置 */
    hasResult(): boolean {
        return !!this.result;
    }

    /** 当前问题总数；未扫描返回 null（供「链接体检」页签角标用） */
    issueCount(): number | null {
        return this.result ? this.result.issues.length : null;
    }

    /**
     * B9-1：把本视图的渲染挂到外部容器（「链接体检」合并视图复用），不再依赖 ItemView 的 contentEl。
     * 只接管渲染宿主；扫描器、勾选、批量修复全部沿用原实现。
     *
     * `bare: true` —— 头部卡由外壳统一出（外壳只有一个头，两个页签不再各挂一张），
     * 本视图只画列表与底栏。
     */
    mountInto(el: HTMLElement, opts?: { bare?: boolean }): void {
        this.hostEl = el;
        this.bare = opts?.bare === true;
        this.render();
        this.ensureScanned();
    }

    /** 合并视图用来同步页签角标（扫描完成后回调一次） */
    onUpdated?: () => void;

    // ── 头部卡内容（外壳统一出卡时由外壳调用，独立视图时自己调用） ──

    /** 卡头摘要：一句话说清当前态势 */
    headSummary(): string {
        const res = this.result;
        if (!res) return this.scanning ? "正在扫描…" : "尚未扫描";
        if (res.issues.length === 0) return `扫描 ${res.fileCount} 篇 · 无问题`;
        return `${this.fixableCount()}/${res.issues.length} 已纳入 · 影响 ${new Set(
            res.issues.map((i) => i.sourcePath)
        ).size} 篇 · 自动可修 ${res.issues.filter((i) => i.status === "renamed").length}`;
    }

    /** 卡体：四格态势 + 状态筛选 + 用途说明（独立视图自己出卡时用） */
    headBody(host: HTMLElement): void {
        this.buildStats(host);
        this.buildExplain(host);
        this.buildStatusFilter(host);
    }

    /** 数据行：只出四格态势（合并视图的五行头卡用，说明与筛选各归其位） */
    headStats(host: HTMLElement): void {
        this.buildStats(host);
    }

    /** 工具行：状态筛选（固定宽度控件，不吃整行留白） */
    headTools(host: HTMLElement): void {
        this.buildStatusFilter(host);
    }

    /** ⋯ 菜单：本页签自己的动作（外壳合并时按当前页签取这一份） */
    headMore(): HeaderMenuItem[] {
        return [
            {
                label: "这个视图在做什么",
                icon: "help-circle",
                group: "说明",
                onClick: () => {
                    new Notice(
                        "查全库 [[笔记#标题]] 的标题锚点还能不能对上目标笔记的真实标题。只读，不改任何笔记。",
                        8000
                    );
                },
            },
        ];
    }

    searchPlaceholder(): string {
        return "筛选：笔记名 / 锚点 / 新标题…";
    }

    getFilterText(): string {
        return this.filterText;
    }

    isScanning(): boolean {
        return this.scanning;
    }

    /** 外壳的「重新扫描」按当前页签触发 */
    rescanNow(): void {
        void this.scan();
    }

    private ensureScanned(): void {
        if (!this.result && !this.scanning) void this.scan();
    }

    /** 重新扫描全库（命令入口每次都会触发，保证数据最新） */
    async scan(): Promise<void> {
        if (this.scanning) return;
        this.scanning = true;
        this.render();
        // 先让「正在扫描…」绘制出来，再跑同步扫描，避免大库瞬间看起来卡死
        await new Promise((r) => setTimeout(r, 0));
        try {
            this.result = scanHeadingLinks(this.app, this.plugin?.settings?.similarityThreshold);
        } catch (e) {
            console.error("[link-health] 扫描失败:", e);
            new Notice("标题链接健康度扫描失败，详情见控制台。");
        }
        this.scanning = false;
        this.render();
        this.onUpdated?.();
    }

    // ============================================================
    // 渲染
    // ============================================================

    private render(): void {
        const root = this.hostEl ?? this.contentEl;
        // 重绘前记「我看到的是哪一条」，不是记 scrollTop 那个数字（批61，见 design/scroll-keep）
        this.anchor = this.resetScroll ? null : captureAnchor(root);

        root.empty();
        root.addClass("so-root");

        // 合并视图里头部卡在外壳上，这里只出列表；独立视图自己出一张
        if (this.bare) {
            this.headHandle = null;
        } else {
            this.renderToolbar(root);
        }

        const body = root.createDiv({ cls: "so-body" });

        if (this.scanning && !this.result) {
            body.createDiv({ cls: "so-hint", text: "正在扫描全库标题链接…" });
            this.endRender(root);
            return;
        }
        if (!this.result) {
            body.createDiv({
                cls: "so-hint",
                text: "尚未扫描。点上方「重新扫描」，检测全库 [[笔记#标题]] 链接是否还能对上目标标题。",
            });
            this.endRender(root);
            return;
        }

        if (this.result.issues.length === 0) {
            const cleanBox = body.createDiv({ cls: "lh-clean" });
            setIcon(cleanBox.createSpan({ cls: "lh-clean-ico" }), "circle-check");
            const cleanText = cleanBox.createSpan({ cls: "lh-clean-text" });
            cleanText.textContent = "所有带标题的链接都能对上目标笔记的标题。";
            this.renderFooter(root);
            this.endRender(root);
            return;
        }

        const issues = this.visibleIssues();
        if (issues.length === 0) {
            body.createDiv({ cls: "so-hint", text: "没有符合当前筛选的问题项。" });
            this.renderFooter(root);
            this.resetScroll = true;
            this.endRender(root);
            return;
        }

        for (const g of GROUPS) {
            const items = issues.filter((i) => i.status === g.status);
            if (items.length === 0) continue;
            this.renderGroup(body, g, items);
        }

        this.endRender(root);
        this.renderFooter(root);
    }

    /** 还原视口（按锚点键，不是按 scrollTop）+ 把搜索焦点还回去（重绘会重建搜索框） */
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

    /**
     * 头部一句话说明（2026-12-10 收紧）。
     *
     * 用户诉求只到「打开知道这是什么」为止：原先还压了三条判定规则 chip，
     * 380 侧栏里它们自己就占两行、把状态筛选与列表挤下去。现在只留一句，
     * 超长由卡体 CSS 单行截断（完整句子在 title 里）；每条到底凭什么判定，
     * 展开行尾的 ⓘ 就能看到 `issue.reason` —— 不再在头部重复一遍。
     */
    private buildExplain(parent: HTMLElement): void {
        const text = "查全库 [[笔记#标题]] 的标题锚点还能不能对上目标笔记的真实标题。只读，不改任何笔记。";
        const desc = parent.createDiv({ cls: "lh-desc" });
        desc.createSpan({ text });
        desc.title = text;
    }

    /** 四格态势：总数与三类各有多少，先给影响面再谈规则（数字全部就地统计） */
    private buildStats(host: HTMLElement): void {
        const res = this.result;
        if (!res || res.issues.length === 0) return;
        const issues = res.issues;
        // 批60：本视图原先手拼 `.lh-strip / .lh-cell` 第二套指标带（自带边框 + 黄/强调色数字），
        // 与 `.hdd-stat-strip` 是同一个槽的两套实现。改为唯一实现 `statStrip()`：
        // 四格不各染一色——一屏只允许一支彩色说话，类别色留给分组头（组图标 + 标题）。
        statStrip(host, {
            boxed: true,
            compact: true,
            items: [
                { label: "待处理", value: issues.length },
                { label: "疑似改名", value: issues.filter((i) => i.status === "renamed").length },
                { label: "多个候选", value: issues.filter((i) => i.status === "ambiguous").length },
                { label: "未找到", value: issues.filter((i) => i.status === "lost").length },
            ],
        });
    }

    /**
     * 状态筛选（v2.0.76）：原先是 4 个带计数的胶囊，手机上必折成两行、还占掉半屏。
     * 收成一个下拉后一行放得下，计数仍写在选项里（「疑似改名（3）」），信息不丢。
     */
    private buildStatusFilter(host: HTMLElement): void {
        const res = this.result;
        if (!res || res.issues.length === 0) return;
        const statusRow = host.createDiv({ cls: "lh-status-row" });
        statusRow.createEl("label", { cls: "lh-status-label", text: "状态" });
        // 批60：原生 select 的 chrome 与箭头交给通用件 `hd-select`（批23 已建），
        // 不再靠 `.dropdown` 的背景图（暗色主题下曾退化成一段纯文字）。
        const selWrap = statusRow.createDiv({ cls: "hd-select lh-status-select" });
        const statusSel = selWrap.createEl("select", {
            attr: { "aria-label": "按状态筛选" },
        }) as HTMLSelectElement;
        const entries: Array<[StatusFilter, string, number]> = [["all", "全部", res.issues.length]];
        for (const g of GROUPS) {
            entries.push([g.status, g.title, res.issues.filter((i) => i.status === g.status).length]);
        }
        for (const [value, label, n] of entries) {
            statusSel.createEl("option", { text: `${label}（${n}）`, value });
        }
        statusSel.value = this.statusFilter;
        statusSel.addEventListener("change", () => {
            this.statusFilter = statusSel.value as StatusFilter;
            this.resetScroll = true;
            this.render();
        });
    }

    /** 搜索：合并视图里由外壳的搜索行驱动，独立视图由自己的头部卡驱动 */
    setFilterText(value: string): void {
        const next = value.trim().toLowerCase();
        if (next === this.filterText) return;
        this.filterText = next;
        this.resetScroll = true;
        this.pendingFocus = !this.bare;
        this.render();
    }

    /** 独立视图的头部卡（合并视图不走这里：外壳只出一张头） */
    private renderToolbar(root: HTMLElement): void {
        this.headHandle = buildHeaderCard(root, {
            cls: "so-headcard",
            icon: "link-2",
            title: "标题链接健康度",
            summary: {
                text: this.headSummary(),
                title: "检查全库 [[笔记#标题]] 链接是否还能对上目标笔记的真实标题",
            },
            buttons: [
                {
                    label: this.scanning ? "扫描中…" : "重新扫描",
                    icon: "refresh-cw",
                    disabled: this.scanning,
                    title: "重新扫描全库锚点链接",
                    onClick: () => void this.scan(),
                },
            ],
            collapsed: isHeadCollapsed(this.plugin, "linkHealth"),
            onToggleCollapsed: (c) => setHeadCollapsed(this.plugin, "linkHealth", c),
            bodyCls: "lh-headbody",
            buildBody: (b) => this.headBody(b),
            search: {
                placeholder: this.searchPlaceholder(),
                value: this.filterText,
                title: "按笔记名 / 锚点 / 新标题筛选",
                onChange: (v) => this.setFilterText(v),
            },
        });
    }

    /** 每组默认最多先渲染这么多条，超出给"显示全部 N 条"按钮（规范：长列表要节流） */
    private static readonly GROUP_LIMIT = 20;

    private renderGroup(parent: HTMLElement, g: GroupDef, items: LinkIssue[]): void {
        // 筛选态下强制展开：否则点了某状态 chip 却看不到对应组，反直觉
        const forcedOpen = this.statusFilter !== "all";
        const collapsed = this.collapsed.has(g.status);
        const isCollapsed = collapsed && !forcedOpen;
        const sec = groupBox(parent, {
            tone: g.status,
            title: g.title,
            // 组头带键：折叠/展开后视口按组头校回（锚点优先落在这类稳定节点上）
            key: `g:${g.status}`,
            hint: g.hint,
            count: items.length,
            // 组体改「行流」：不包卡，行间一条发丝线（见 kit.listRow 的注释）
            variant: "rows",
            before: (head) => {
                setIcon(head.createSpan({ cls: "lh-caret" }), isCollapsed ? "chevron-right" : "chevron-down");
                // 类型图标代替彩色圆点：图标说明「这是哪一类」，颜色交给组标题一处
                setIcon(head.createSpan({ cls: "lh-gicon" }), GROUP_ICON[g.status]);
            },
            action: g.bulkSelectable
                ? (head) => {
                      const allOn = items.every((i) => !!i.chosen);
                      groupBulk(head, allOn ? "全不选" : "全选修复", () => {
                          for (const i of items) {
                              i.chosen = allOn ? null : (i.candidates[0]?.heading ?? null);
                          }
                          this.render();
                      });
                  }
                : undefined,
        });
        const head = sec.head;
        makeKeyboardActivatable(head, `${isCollapsed ? "展开" : "折叠"}「${g.title}」`);
        head.addEventListener("click", () => {
            if (forcedOpen) return;
            if (collapsed) this.collapsed.delete(g.status);
            else this.collapsed.add(g.status);
            this.render();
        });

        if (isCollapsed) return;

        const list = groupBody(sec);
        const showAll = this.expandedAll.has(g.status) || forcedOpen;
        const shown = showAll ? items : items.slice(0, LinkHealthView.GROUP_LIMIT);
        for (const it of shown) this.renderRow(list, it);

        if (!showAll && items.length > LinkHealthView.GROUP_LIMIT) {
            const more = list.createEl("button", {
                cls: "so-more",
                text: `显示全部 ${items.length} 条`,
            });
            more.addEventListener("click", () => {
                this.expandedAll.add(g.status);
                this.render();
            });
        }
    }

    /**
     * 渲染一行问题（2026-12-10 由「一卡一条」改成「分组卡 + 行」）。
     *
     * 为什么改：原先每条包一张卡（头段 + 旧/新两行 + 判据行），一屏最多 6 条，
     * 卡与卡之间 6px 间隙把列表读成「一叠卡片」。目录式列表只需要三段：
     * 标题（旧锚点 → 新标题，双行截断）· 副行（来源 + 判据入口）· 右槽（勾选 / 指认）。
     * 状态色只留在分组头一处，行内只留「新标题」一个强调色。
     */
    private renderRow(parent: HTMLElement, issue: LinkIssue): void {
        const handle = listRow(parent, { tone: issue.status, title: issue.original, key: this.rowKey(issue) });
        const cand = issue.candidates[0];

        fillRenameTitle(handle.title, {
            oldText: issue.anchor,
            newText: issue.status === "lost" ? null : (cand?.heading ?? null),
            noneText: "未找到相近标题",
            onJump: cand ? () => void this.jumpToLine(issue.targetPath, cand.line) : undefined,
            jumpTitle: cand ? `点击跳转到目标笔记的该标题（${basename(issue.targetPath)}）` : undefined,
        });

        fillSource(handle.sub, {
            path: issue.sourcePath,
            line: issue.line,
            onClick: () => void this.jumpToLine(issue.sourcePath, issue.line),
        });

        // 判据：默认收进详情行，点 ⓘ 才展开（每条判据文字高度相似，平铺会把差异淹没）
        const whyBtn = btn(handle.sub, {
            icon: "info",
            variant: "ghost",
            sm: true,
            cls: "lrow-why",
            title: "看这条判定的依据",
        });
        whyBtn.addEventListener("click", (ev: MouseEvent) => {
            ev.stopPropagation();
            handle.detail.toggleClass("is-open", !handle.detail.classList.contains("is-open"));
        });
        handle.detail.createSpan({
            cls: "lrow-detail-text",
            text: issue.reason || "（旧缓存，重新扫描后可见判据）",
        });
        // 防御性兜底：扫描已跳过收藏备份文件，正常走不到这里；
        // 万一未来扫描口径放开（如允许扫备份），这条标记仍能把备份断链和普通断链区分开。
        if (issue.sourcePath === this.plugin?.settings?.bookmarkBackupPath) {
            pill(handle.detail, { text: "来自收藏备份", tone: "faint" });
        }

        this.renderControl(handle, issue, cand);
    }

    /**
     * 一条问题的稳定键：源文件 + 行号 + 原锚点。
     * 同时用于「手动指认」的展开态与 `data-key`（重绘后按它把视口钉回这一条）。
     */
    private rowKey(issue: LinkIssue): string {
        return `${issue.sourcePath}:${issue.line}:${issue.anchor}`;
    }

    /** 一行的操作控件：
     *  - 疑似改名：右槽勾选框（默认已勾）；
     *  - 多个候选：主区下拉选新标题；
     *  - 未找到：右槽「指认」，展开后才给下拉（上百个下拉同时铺开会刷屏）。 */
    private renderControl(
        handle: ListRowHandle,
        issue: LinkIssue,
        cand?: { heading: string; line: number }
    ): void {
        if (issue.status === "renamed") {
            const label = handle.slot.createEl("label", { cls: "lh-check" });
            const cb = label.createEl("input", { type: "checkbox" }) as HTMLInputElement;
            cb.checked = !!issue.chosen;
            label.createSpan({ cls: "lh-check-text", text: "修" });
            cb.addEventListener("change", () => {
                issue.chosen = cb.checked ? (cand?.heading ?? null) : null;
                this.refreshApplyLabel();
            });
            return;
        }

        const key = this.rowKey(issue);
        if (issue.status === "lost" && !this.expandedManual.has(key)) {
            btn(handle.slot, {
                icon: "crosshair",
                variant: "ghost",
                sm: true,
                label: "指认",
                title: "手动指认目标笔记里的某个标题",
                cls: "lh-manual",
                onClick: () => {
                    this.expandedManual.add(key);
                    this.render();
                },
            });
            return;
        }

        const opts = this.optionsFor(issue);
        const pick = handle.main.createDiv({ cls: "lrow-pick" });
        // 批60：行内候选下拉同样交给 hd-select（与状态筛选、任务视图同一套箭头与高度）
        const selWrap = pick.createDiv({ cls: "hd-select lrow-select" });
        const select = selWrap.createEl("select") as HTMLSelectElement;
        select.createEl("option", { value: "", text: "不修复（保持原样）" });
        for (const o of opts) {
            select.createEl("option", { value: o.value, text: o.label });
        }
        select.value = "";
        select.setAttribute("aria-label", "选择一个新标题");
        select.addEventListener("change", () => {
            const idx = select.value;
            issue.chosen = idx === "" ? null : (opts[Number(idx)]?.heading ?? null);
            this.refreshApplyLabel();
        });
    }

    private optionsFor(issue: LinkIssue): ManualOption[] {
        if (issue.status === "ambiguous") {
            return issue.candidates.map((c, idx) => ({
                value: String(idx),
                label: `${"#".repeat(Math.min(c.level, 6))} ${c.heading}`,
                heading: c.heading,
            }));
        }
        // lost：目标笔记里一个相近的都没有 → 列出它的全部标题供手动指认
        return this.targetHeadings(issue.targetPath)
            .slice(0, MAX_MANUAL_OPTIONS)
            .map((h, idx) => ({
                value: String(idx),
                label: `${"#".repeat(Math.min(h.level, 6))} ${h.heading}`,
                heading: h.heading,
            }));
    }

    private targetHeadings(path: string): HeadingLite[] {
        const f = this.app.vault.getAbstractFileByPath(path);
        if (!(f instanceof TFile)) return [];
        return (this.app.metadataCache.getFileCache(f)?.headings ?? []).map((h) => ({
            heading: h.heading,
            level: h.level,
            line: h.position.start.line,
        }));
    }

    private renderFooter(root: HTMLElement): void {
        if (!this.result) return;
        const bar = root.createDiv({ cls: "so-footer" });
        const btn = bar.createEl("button", { cls: "lh-apply mod-cta" });
        this.applyBtn = btn;
        btn.addEventListener("click", () => this.requestApply());
        // 批62：底栏说明改成「随状态说话」——置灰时给原因，可点时讲影响面（N5 防错）
        this.hintEl = bar.createSpan({ cls: "so-footer__hint", text: "" });
        this.refreshApplyLabel();
    }

    // ============================================================
    // 数据 / 动作
    // ============================================================

    private visibleIssues(): LinkIssue[] {
        if (!this.result) return [];
        const q = this.filterText;
        return this.result.issues.filter((i) => {
            if (this.statusFilter !== "all" && i.status !== this.statusFilter) return false;
            if (!q) return true;
            const hay = `${i.sourcePath}\n${i.anchor}\n${i.targetPath}\n${i.candidates
                .map((c) => c.heading)
                .join("\n")}`.toLowerCase();
            return hay.includes(q);
        });
    }

    private fixableCount(): number {
        return this.result ? this.result.issues.filter((i) => !!i.chosen).length : 0;
    }

    private refreshApplyLabel(): void {
        if (!this.applyBtn) return;
        const n = this.fixableCount();
        this.applyBtn.textContent = `修复选中项 (${n})`;
        this.applyBtn.disabled = n === 0;
        // N5 防错：置灰必须配一行原因，不能让用户对着灰按钮猜为什么点不了
        this.applyBtn.title =
            n === 0 ? "先在列表里勾选要修的条目（右侧勾选框，组头「全选修复」可整组勾）" : "应用选中条目的标题替换";
        if (this.hintEl) {
            this.hintEl.textContent =
                n === 0
                    ? "还没有勾选：点条目右侧的勾，或点分组头「全选修复」。"
                    : "只改标题文字，路径和别名不受影响";
        }
    }

    private requestApply(): void {
        const n = this.fixableCount();
        if (n === 0) {
            new Notice("没有勾选任何要修复的链接。");
            return;
        }
        new ConfirmModal(
            this.app,
            "应用链接修复",
            `将修改笔记正文，把 ${n} 条链接的标题锚点替换为新的标题文字。\n` +
                "只替换 `#` 后面的标题部分，不会改动文件路径、别名和嵌入标记。",
            `修复 ${n} 条`,
            false,
            () => void this.doApply()
        ).open();
    }

    private async doApply(): Promise<void> {
        try {
            const { files, count } = await applyLinkFixes(this.app, this.result?.issues ?? []);
            new Notice(`已修复 ${count} 处链接，涉及 ${files} 篇笔记。`);
            // 修复后立即重扫，问题项随之消失，避免"改完了列表还留着"
            await this.scan();
        } catch (e) {
            console.error("[link-health] 应用修复失败:", e);
            new Notice("应用链接修复失败，详情见控制台。");
        }
    }

    /**
     * 跳到某篇笔记的指定行。
     * ⚠️ 不能用 `getLeaf(false)` / `getMostRecentLeaf()`：焦点在侧边栏时它会返回本视图叶子，
     * openFile 会把面板自己替换掉。先找「已在显示该文件的 markdown 叶子」，找不到才新建标签页。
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
            if (view?.editor) {
                view.editor.setCursor({ line, ch: 0 });
                view.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
                // 跳过去后短促高亮目标整行，避免长文里找不到刚定位到的标题 / 断链位置
                flashHighlight(view.editor, line, line);
            }
        } catch (e) {
            console.warn("[link-health] 跳转失败:", e);
        }
    }
}
