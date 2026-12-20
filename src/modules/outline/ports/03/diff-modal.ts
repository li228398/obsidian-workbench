import { applyModalLanguage } from "../../../../core/ui/modal-language.ts";
import { DEFAULT_SIMILARITY_THRESHOLD, SIM_HIGH_THRESHOLD, SIM_MEDIUM_THRESHOLD, formatPct, similarityClass, similarityLegendText, similarityThresholdText } from "./similarity-metrics";
import { App, Modal, Setting, TFile, MarkdownView, Notice, Platform, Menu, ButtonComponent, setIcon } from "obsidian";
import { diffChars } from "diff";
import { DiffResult, DiffLine, DiffEngine, DiffSummary, DiffRow, DiffChunk, normalizeTextForCompare } from "./diff-engine";
import { buildDiffCacheKey, getCachedDiff, putCachedDiff } from "./diff-cache";
import { countChineseChars } from "./utils";
import { HeadingInfo } from "./types";
import { MergeSummary } from "./merge-engine";
import { swallow } from './swallow'

/** P3-5：vault.read 短 TTL 缓存，避免 Diff 多次读同一文件造成的重复读盘。
 *  以 path+mtime 为键，文件变更即失效；同时保留 10s TTL 兜底清理。 */
const diffReadCache = new Map<string, { mtime: number; content: string; ts: number }>();
const DIFF_READ_TTL = 10_000;
async function readFileCached(app: App, file: TFile): Promise<string> {
    const stat = file.stat;
    const key = file.path;
    const hit = diffReadCache.get(key);
    const now = Date.now();
    if (hit && hit.mtime === stat.mtime && now - hit.ts < DIFF_READ_TTL) {
        return hit.content;
    }
    const content = await app.vault.read(file);
    diffReadCache.set(key, { mtime: stat.mtime, content, ts: now });
    // 简易容量保护：超过 20 条清理过期项
    if (diffReadCache.size > 20) {
        for (const [k, v] of diffReadCache) {
            if (now - v.ts >= DIFF_READ_TTL) diffReadCache.delete(k);
        }
    }
    return content;
}

export interface DiffTarget {
    file: TFile;
    headingInfo: HeadingInfo;
    similarity: number;
}


/**
 * 一组"两两对比"配对。
 * 旧模型固定"左侧 = 当前光标/第一条"、右侧遍历其余，重复处 ≥3 时无法比较"其余之间"
 * （例如 A/B/C 三处只能比 A-B、A-C，看不到 B-C 的差异）。改为枚举 C(n,2) 组合后即可。
 */
export interface DiffPair {
    leftFile: TFile;
    leftInfo: HeadingInfo;
    rightFile: TFile;
    rightInfo: HeadingInfo;
    similarity: number;
    /** 在全部重复处中的序号（1 起），用于在导航条上说明"第几处 vs 第几处" */
    leftOrdinal: number;
    rightOrdinal: number;
}

/** 显示模式 */
type DiffDisplayMode = "all_highlighted" | "diffs_only" | "merge_preview";

export class DiffModal extends Modal {
    private diffResult: DiffResult;
    private diffSummary: DiffSummary;
    private pluginRef: any;
    private leftContainer: HTMLElement;
    private rightContainer: HTMLElement;
    private mergePreviewContainer: HTMLElement | null = null;
    private unifiedContainer: HTMLElement;
    private diffContainerEl: HTMLElement | null = null;
    private currentIndex: number = 0;
    private allTargets: DiffTarget[] = [];
    private onMergeCallback: (() => void) | null = null;

    /** 两两对比配对列表（为空表示回退到旧的"基准 vs 目标列表"模式） */
    private pairs: DiffPair[] = [];

    // O6（2026-10-15）对比对的 diff 结果缓存见模块级 diffResultCache（在文件上方的
    // 「O6 缓存」区块）。放在那里是为了让纯逻辑测试能直接测到键构造与淘汰策略。
    /** 下拉选项：{ 序号（1-based，对应导航条"第 N 处"），展示文本 } */
    private pickerItems: Array<{ ordinal: number; label: string }> = [];
    /** 导航条：位置标签与两个翻页按钮（用于切换后同步状态） */
    private navLabelEl: HTMLElement | null = null;
    private prevBtn: ButtonComponent | null = null;
    private nextBtn: ButtonComponent | null = null;
    /** 自由挑两处的左右下拉（重复处 > 6 时出现） */
    private leftSelect: HTMLSelectElement | null = null;
    private rightSelect: HTMLSelectElement | null = null;
    /** 卡片字数异步刷新的序号：连续切换对比对时只允许最后一次写回（防旧值覆盖新值） */
    private cardCountSeq = 0;

    /** 已关闭：弹窗 onClose 后置位，异步回调（字数刷新等）据此早退，避免往已销毁的 DOM 写值 */
    private disposed = false;

    /** 直接模式：绕过光标，直接传入左侧（本地）标题引用 */
    private localHeadingInfo: HeadingInfo | null = null;
    private localFile: TFile | null = null;

    /** 所有相关标题信息（用于合并预览） */
    private allHeadingInfos: HeadingInfo[] = [];

    /** 显示模式 */
    private displayMode: DiffDisplayMode = "all_highlighted";
    /** 布局：并排（side）或单栏统一（unified，移动端默认，无需左右并排） */
    private viewLayout: "side" | "unified" = Platform.isMobile ? "unified" : "side";
    /** 折叠状态：key = 行索引 */
    private foldedBlocks: Set<number> = new Set();

    constructor(
        app: App,
        pluginRef: any,
        diffResult: DiffResult,
        summary: DiffSummary,
        allTargets: DiffTarget[] = [],
        onMerge?: () => void,
        localHeading?: HeadingInfo,
        localFile?: TFile,
        allHeadingInfos?: HeadingInfo[]
    ) {
        super(app);
        this.pluginRef = pluginRef;
        this.diffResult = diffResult;
        this.diffSummary = summary;
        this.allTargets = allTargets;
        this.onMergeCallback = onMerge ?? null;
        this.localHeadingInfo = localHeading ?? null;
        this.localFile = localFile ?? null;
        this.allHeadingInfos = allHeadingInfos ?? [];
        // 构建两两对比配对：重复处 ≥3 时也能比较"其余之间"，而不只是"第一条 vs 其余"
        this.buildPairs();
    }

    /** 当前可切换的对比总数（两两配对优先，回退到"基准 vs 目标列表"） */
    private pairTotal(): number {
        return this.pairs.length > 0 ? this.pairs.length : this.allTargets.length;
    }

    /**
     * 依据全部重复处生成对比配对（完整两两枚举 C(n,2)，可比较任意两处）。
     * 原先重复处 > 6（组合数 > 15）时退回"第一条 vs 其余"，用户无法自由挑两处比；
     * 现在始终全量枚举（配对对象只是引用，开销可忽略），组合数大时由导航条上的
     * 左/右下拉直接选（见 onOpen），◀▶ 翻页只作为顺次浏览手段。
     */
    private buildPairs(): void {
        // frontmatter 来源没有正文，参与内容级 diff 会把整篇文档当正文，这里一并剔除
        const infos = (this.allHeadingInfos ?? []).filter((i) => i.from !== "frontmatter");
        if (infos.length < 2) return;

        // 保持与首屏一致：把左侧基准（直接模式的第一条 / 光标所在标题）排到列表首位
        let ordered = infos;
        if (this.localHeadingInfo) {
            const keyOf = (i: HeadingInfo) => `${i.filePath}::${i.position.startLine}`;
            const localKey = keyOf(this.localHeadingInfo);
            const idx = infos.findIndex((i) => keyOf(i) === localKey);
            if (idx > 0) {
                ordered = [infos[idx], ...infos.slice(0, idx), ...infos.slice(idx + 1)];
            }
        }

        // 记录每一处在其原始列表中的序号，便于导航条显示"第 2 处 vs 第 3 处"
        const originalIndex = new Map<HeadingInfo, number>();
        infos.forEach((i, n) => originalIndex.set(i, n + 1));

        const n = ordered.length;
        const pairs: DiffPair[] = [];
        const push = (a: HeadingInfo, b: HeadingInfo): void => {
            const fa = this.app.vault.getAbstractFileByPath(a.filePath);
            const fb = this.app.vault.getAbstractFileByPath(b.filePath);
            if (!(fa instanceof TFile) || !(fb instanceof TFile)) return;
            pairs.push({
                leftFile: fa,
                leftInfo: a,
                rightFile: fb,
                rightInfo: b,
                similarity: this.resolveSimilarity(a, b),
                leftOrdinal: originalIndex.get(a) ?? 0,
                rightOrdinal: originalIndex.get(b) ?? 0,
            });
        };

        for (let i = 0; i < n; i++) {
            for (let j = i + 1; j < n; j++) push(ordered[i], ordered[j]);
        }
        this.pairs = pairs;

        // 供"自由挑两处"下拉使用
        this.pickerItems = ordered.map((i) => {
            const ordinal = originalIndex.get(i) ?? 0;
            const base = i.filePath.split("/").pop() ?? i.filePath;
            return {
                ordinal,
                label: `第 ${ordinal} 处 · ${base} L${i.position.startLine + 1}`,
            };
        });
    }

    /** 两个标题的相似度（优先用插件索引的 Dice 系数，取不到时降级为是否完全同名） */
    private resolveSimilarity(a: HeadingInfo, b: HeadingInfo): number {
        const idx = this.pluginRef?.headingIndex;
        if (idx && typeof idx.getSimilarity === "function") {
            return idx.getSimilarity(a.coreTitle, b.coreTitle);
        }
        return a.coreTitle === b.coreTitle ? 1 : 0;
    }

    /** 导航条文本：显示当前是第几组，以及比较的是哪两处 */
    private navLabelText(): string {
        const total = this.pairTotal();
        const pair = this.pairs[this.currentIndex];
        if (pair && total > 1) {
            return ` ${this.currentIndex + 1} / ${total}（第 ${pair.leftOrdinal} 处 vs 第 ${pair.rightOrdinal} 处） `;
        }
        return ` ${this.currentIndex + 1} / ${total} `;
    }

    /** 同步导航条：刷新位置文本，并在首尾禁用对应按钮（避免"点了没反应"） */
    private updateNavUI(): void {
        const total = this.pairTotal();
        if (this.navLabelEl) this.navLabelEl.textContent = this.navLabelText();
        this.prevBtn?.setDisabled(this.currentIndex <= 0);
        this.nextBtn?.setDisabled(this.currentIndex >= total - 1);
        // ◀▶ 翻页后同步左右下拉的选中项
        const pair = this.pairs[this.currentIndex];
        if (pair && this.leftSelect && this.rightSelect) {
            this.leftSelect.value = String(pair.leftOrdinal);
            this.rightSelect.value = String(pair.rightOrdinal);
        }
    }

    /** 构建"自由挑两处"的单一下拉（列出全部重复处） */
    private buildPairSelect(parent: HTMLElement, side: string): HTMLSelectElement {
        const sel = parent.createEl("select", { cls: "diff-nav-select" });
        sel.setAttribute("aria-label", `${side}选择第几处`);
        for (const item of this.pickerItems) {
            const opt = sel.createEl("option");
            opt.value = String(item.ordinal);
            opt.textContent = item.label;
        }
        return sel;
    }

    /** 按左右下拉的选中项跳到对应配对（两侧相同则忽略） */
    private async jumpToSelectedPair(): Promise<void> {
        if (!this.leftSelect || !this.rightSelect) return;
        const lo = Number(this.leftSelect.value);
        const ro = Number(this.rightSelect.value);
        if (!lo || !ro || lo === ro) return;
        const idx = this.pairs.findIndex(
            (p) => p.leftOrdinal === lo && p.rightOrdinal === ro
        );
        if (idx < 0 || idx === this.currentIndex) return;
        this.currentIndex = idx;
        await this.renderCurrentPair();
        this.updateNavUI();
    }

    onOpen(): void {
        applyModalLanguage(this, { size: "xl" });
        const { contentEl } = this;
        this.modalEl.addClass("hd-modal-root");
        contentEl.empty();
        contentEl.addClass("diff-modal");
        // 关键：把尺寸类加到 .modal 根节点上，否则会被 Obsidian 默认 .modal 的 max-width 压窄
        this.modalEl.addClass("diff-modal-root");

        // ===== 顶部信息区（结构横幅 + 文档卡片 + 相似度）=====
        // 收进一个容器，折叠时整块隐藏 —— 只留工具栏按钮 + diff 正文（用户要求"完全折叠"）。
        const topArea = contentEl.createDiv({ cls: "diff-top-area" });

        // 默认展示完整内容（二合一左右并排 + 差异高亮），默认值在字段声明处设为 "all_highlighted"。

        try {
            // 键盘支持：Esc 关闭 / ↑↓ 滚动正文 / n·p 切换重复处
            this.bindKeyboardShortcuts();

            // ===== 结构差异提示横幅 =====
            if (this.diffResult?.structuralDiff) {
                this.renderStructuralBanner(topArea);
            }

            // ===== 标题/信息区（卡片式） =====
            const titleBar = topArea.createDiv({ cls: "diff-modal-titlebar" });

            // 对比头：一行一侧（来源 / 目标），紧凑不占高：
            //   [来源] 文件名 › 大纲标题            38 行
            const infoCards = titleBar.createDiv({ cls: "diff-info-cards" });

            const buildInfoRow = (side: "left" | "right"): void => {
                const isLeft = side === "left";
                const file = isLeft ? this.diffResult.leftFile : this.diffResult.rightFile;
                const heading = isLeft ? this.diffResult.leftHeading : this.diffResult.rightHeading;
                const lines = isLeft ? this.diffSummary.totalLeftLines : this.diffSummary.totalRightLines;
                const row = infoCards.createDiv({ cls: `diff-info-card diff-info-card-${side}` });
                row.createSpan({ text: isLeft ? "来源" : "目标", cls: "diff-card-label" });
                const fileEl = row.createDiv({ text: file, cls: "diff-card-file" });
                // 完整路径放悬停提示：行内只留文件名，避免长路径把头部撑成两三行
                fileEl.setAttribute("title", file);
                row.createDiv({ text: heading, cls: "diff-card-heading" });
                // 初始只知行数；字数由 refreshCardCounts 异步补上，届时改写成「N 字 · M 行」。
                // 行号存进 dataset，避免异步结果把单位从「行」悄悄换成「字」。
                const countEl = row.createDiv({ text: `${lines} 行`, cls: "diff-card-count" });
                countEl.dataset.lines = String(lines);
            };
            buildInfoRow("left");
            buildInfoRow("right");

            // 相似度徽章组（标题相似度 + 字符匹配度 + 重复字数）
            const simBadges = titleBar.createDiv({ cls: "diff-sim-badges" });
            const titleThreshold = this.pluginRef?.settings?.similarityThreshold ?? DEFAULT_SIMILARITY_THRESHOLD;

            const titleBadge = simBadges.createDiv({ cls: "diff-similarity-badge diff-sim-title-badge" });
            titleBadge.createSpan({ text: "标题相似度: —" });
            // 悬停说明：解释标题相似度含义、当前判定阈值与颜色分级
            titleBadge.setAttribute(
                "title",
                `两个标题文本的相似程度（Dice 系数）。\n` +
                `当前“相似标题”判定阈值：≥ ${(titleThreshold * 100).toFixed(0)}%，达到即视为相似重复标题。\n` +
                similarityLegendText()
            );

            // 字符匹配度徽章：**始终创建**（无值时隐藏）。
            // 原来只在"有值"时创建 → 换到另一对没有正文相似度的对比时徽章还挂着上一对的旧数字。
            const bodyBadge = simBadges.createDiv({ cls: "diff-similarity-badge diff-body-similarity-badge sim-body-badge" });
            bodyBadge.createSpan({ text: "字符匹配度: —" });
            bodyBadge.setAttribute(
                "title",
                `两个标题下正文的文本匹配程度（去空白/换行归一化后的字符重合率，基于 diff 字符级 LCS）。\n` +
                `字符匹配度越高，说明两段正文越接近；\n` +
                `当标题不同但正文匹配度很高时，多为“段落拆分/合并方式不同”的近重复。\n` +
                similarityLegendText()
            );

            // 重复字数：与字符匹配度并列，展示两段正文中相互重复（匹配）的字符总数
            simBadges.createSpan({ cls: "diff-body-dupe-count diff-body-dupe-loading", text: "重复字数：计算中…" });

            // 首屏就按当前对比对写入数值（与切换对比对共用同一套逻辑）
            this.applySimilarityBadges(this.diffResult.similarity, this.diffResult.normalizedSimilarity);

        // ===== 工具栏（模式切换 + 统计） =====
        const toolbar = contentEl.createDiv({ cls: "diff-toolbar" });

        // 顶部信息区折叠开关：收起后整块（结构横幅 + 文档卡片 + 相似度 + 标题栏）消失，
        // 只留这条工具栏与 diff 正文。因为标题栏也一起隐藏，开关必须放在工具栏里，
        // 否则收起来就再也没有入口可以展开了。
        // 2026-12-05 M1：箭头字符 ▸/▾ 改线性图标，与插件内其余按钮统一（图标可随主题上色）。
        let topCollapsed = Platform.isMobile; // 移动端默认收起：纵向空间紧张
        const collapseBtn = toolbar.createEl("button", {
            cls: "diff-toolbar-btn diff-top-toggle",
        });
        const applyTopCollapsed = (collapsed: boolean): void => {
            topCollapsed = collapsed;
            contentEl.classList.toggle("diff-top-collapsed", collapsed);
            collapseBtn.empty();
            setIcon(collapseBtn, collapsed ? "chevron-right" : "chevron-down");
            collapseBtn.createSpan({ text: "信息" });
            collapseBtn.setAttribute("aria-expanded", String(!collapsed));
            collapseBtn.setAttribute(
                "title",
                collapsed
                    ? "展开顶部信息（来源/目标文档、相似度）"
                    : "完全收起顶部信息，只留按钮和 diff"
            );
        };
        collapseBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            applyTopCollapsed(!topCollapsed);
        });
        applyTopCollapsed(topCollapsed);

        // 模式切换
        const modeGroup = toolbar.createDiv({ cls: "diff-mode-group" });
        modeGroup.createSpan({ text: "视图：", cls: "diff-mode-label" });

        const btnDiffsOnly = modeGroup.createEl("button", {
            cls: `diff-mode-btn ${this.displayMode === "diffs_only" ? "active" : ""}`,
            text: "仅差异",
        });
        btnDiffsOnly.setAttribute("aria-pressed", String(this.displayMode === "diffs_only"));
        btnDiffsOnly.addEventListener("click", () => {
            this.displayMode = "diffs_only";
            this.updateModeButtons();
            this.renderCurrentView();
        });

        const btnAllHighlight = modeGroup.createEl("button", {
            cls: `diff-mode-btn ${this.displayMode === "all_highlighted" ? "active" : ""}`,
            text: "全部高亮",
        });
        btnAllHighlight.setAttribute("aria-pressed", String(this.displayMode === "all_highlighted"));
        btnAllHighlight.addEventListener("click", () => {
            this.displayMode = "all_highlighted";
            this.updateModeButtons();
            this.renderCurrentView();
        });

        // 合并预览按钮（仅在有多个来源时显示）
        if (this.allHeadingInfos.length >= 2) {
            const btnMergePreview = modeGroup.createEl("button", {
                cls: `diff-mode-btn ${this.displayMode === "merge_preview" ? "active" : ""}`,
                text: "合并预览",
            });
        btnMergePreview.setAttribute("aria-pressed", String(this.displayMode === "merge_preview"));
        btnMergePreview.addEventListener("click", () => {
            this.displayMode = "merge_preview";
            this.updateModeButtons();
            this.renderCurrentView(); // 切换容器显隐（隐藏左右两栏，显示合并视图）
        });
        }

        // 统计摘要
        const statGroup = toolbar.createDiv({ cls: "diff-stat-group" });
        const statParts: string[] = [];
        statParts.push(`＋${this.diffSummary.addedLines} 行`);
        statParts.push(`−${this.diffSummary.removedLines} 行`);
        statParts.push(`○${this.diffSummary.unchangedLines} 行`);
        if (this.diffSummary.modifiedLines && this.diffSummary.modifiedLines > 0) {
            statParts.push(`~${this.diffSummary.modifiedLines} 细微差异`);
        }
        if (this.diffSummary.normalizedSimilarity !== undefined) {
            statParts.push(`| 内容相似度: ${(this.diffSummary.normalizedSimilarity * 100).toFixed(0)}%`);
        }
        const statSpan = statGroup.createSpan({
            text: statParts.join("  "),
            cls: "diff-stat-text",
        });
        if (this.diffSummary.normalizedSimilarity !== undefined) {
            statSpan.setAttribute(
                "title",
                `两段标题正文的文本匹配程度（去空白/换行归一化后的字符重合率）。\n` +
                `内容相似度越高，说明两个标题下的正文越接近；\n` +
                `当标题不同但内容相似度很高时，会提示“段落结构差异”。`
            );
        }

        // 相似度说明帮助按钮：点击展开/收起说明浮层。
        // 移动端工具栏两行排不下 5 个长按钮 → 只留图标（说明仍在 aria-label / title 里）。
        const helpBtn = toolbar.createEl("button", {
            cls: "diff-toolbar-btn diff-help-btn",
        });
        setIcon(helpBtn, "info");
        if (!Platform.isMobile) helpBtn.createSpan({ text: "相似度说明" });
        helpBtn.setAttribute("aria-label", "相似度说明");
        helpBtn.setAttribute("title", "相似度说明");
        helpBtn.addEventListener("click", () => {
            this.toggleSimilarityHelp(contentEl, titleThreshold);
        });

        // 布局切换：左右并排 / 上下排列（小窗与移动端更友好）
        const layoutBtn = toolbar.createEl("button", {
            cls: "diff-toolbar-btn diff-layout-toggle",
            text: "上下排列",
        });
        layoutBtn.addEventListener("click", () => {
            if (!this.diffContainerEl) return;
            const stacked = this.diffContainerEl.classList.toggle("is-stacked");
            layoutBtn.textContent = stacked ? "左右并排" : "上下排列";
        });

        // 全屏切换：让"实际 diff 页面"全屏 —— 隐藏文档信息卡、相似度徽章、底部按钮栏，
        // 把所有可用空间让给 diff 内容（特别适合移动端纵向空间紧张的情况）。
        // 工具栏仍保留可见，方便点击"退出全屏"返回。
        const fullscreenBtn = toolbar.createEl("button", {
            cls: "diff-toolbar-btn diff-fullscreen-toggle",
            text: "全屏",
        });
        fullscreenBtn.setAttribute(
            "title",
            "全屏 diff 区域（隐藏文档卡片与底部按钮，把空间让给实际 diff 内容）",
        );
        fullscreenBtn.addEventListener("click", () => {
            const fs = contentEl.classList.toggle("diff-diff-area-fullscreen");
            fullscreenBtn.textContent = fs ? "退出全屏" : "全屏";
            fullscreenBtn.setAttribute(
                "title",
                fs ? "退出全屏 diff 区域" : "全屏 diff 区域（隐藏文档卡片与底部按钮，把空间让给实际 diff 内容）",
            );
        });

        // 关闭按钮：始终在工具栏可见（含全屏模式），作为退出整个弹窗的可靠入口。
        // 移动端底部"关闭"按钮在 diff 全屏模式下会被隐藏，这里提供额外可见入口，
        // 避免用户找不到关闭方式或底部按钮因挤压而点不到。
        // 2026-12-02 B5/O-04：移动端只写「✕」并撑成 40×40 方形热区。
        // 带文字的「✕ 关闭」在 ≤360px 窄屏被压到 44px 宽、文字顶出按钮框（用户截图：
        // 顶部行裁断 + 关闭按钮溢出）。文字版留给桌面，宽度够、也更好认。
        const closeBtn = toolbar.createEl("button", {
            cls: "diff-toolbar-btn diff-toolbar-close",
        });
        setIcon(closeBtn, "x");
        if (!Platform.isMobile) closeBtn.createSpan({ text: "关闭" });
        closeBtn.setAttribute("aria-label", "关闭差异对比弹窗");
        closeBtn.setAttribute("title", "关闭差异对比弹窗");
        closeBtn.addEventListener("click", () => this.close());

        // 2026-11-15 OD-04：移动端把「视图模式 / 相似度说明 / 全屏」收进「⋯」。
        // 旧版这些按钮全部常驻，手机上一行放不下 → wrap 成 2–3 行，每行尾部大片空白
        // （用户原话「第一行那里有很多空白区域，可以更紧凑一些」）。
        // 桌面端不动：屏幕够宽，三模式并排切换更顺手。
        // ⚠ 模式按钮**仍然创建**（只是被 CSS 隐藏），这样 updateModeButtons() 的
        //   反查逻辑不用改，菜单里的勾选态从 this.displayMode 现读。
        if (Platform.isMobile) {
            const moreBtn = toolbar.createEl("button", {
                cls: "diff-toolbar-btn diff-more-btn",
            });
            setIcon(moreBtn, "more-horizontal");
            moreBtn.setAttribute("aria-label", "更多对比选项");
            moreBtn.setAttribute("title", "视图模式 / 相似度说明 / 全屏");
            moreBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                const menu = new Menu();
                const pickMode = (mode: DiffDisplayMode, label: string): void => {
                    menu.addItem((it) =>
                        it
                            .setTitle(label)
                            .setChecked(this.displayMode === mode)
                            .onClick(() => {
                                this.displayMode = mode;
                                this.updateModeButtons();
                                this.renderCurrentView();
                            })
                    );
                };
                pickMode("diffs_only", "仅差异");
                pickMode("all_highlighted", "全部高亮");
                if (this.allHeadingInfos.length >= 2) pickMode("merge_preview", "合并预览");
                menu.addSeparator();
                menu.addItem((it) =>
                    it.setTitle("相似度说明").onClick(() => this.toggleSimilarityHelp(contentEl, titleThreshold))
                );
                menu.addItem((it) =>
                    it.setTitle("全屏 / 退出全屏").onClick(() => {
                        contentEl.classList.toggle("diff-diff-area-fullscreen");
                    })
                );
                menu.showAtMouseEvent(e);
            });
        }

        // 视图布局切换：并排 / 单栏统一（移动端友好，无需左右并排即可看差异）
        const viewBtn = toolbar.createEl("button", {
            cls: "diff-toolbar-btn diff-view-toggle",
            text: this.viewLayout === "unified" ? "并排" : "统一",
        });
        // O1（2026-10-14）：视图布局切换按钮加 aria-pressed 暴露当前态
        viewBtn.setAttribute("aria-pressed", String(this.viewLayout === "unified"));
        viewBtn.addEventListener("click", () => {
            this.viewLayout = this.viewLayout === "unified" ? "side" : "unified";
            viewBtn.textContent = this.viewLayout === "unified" ? "并排" : "统一";
            viewBtn.setAttribute("aria-pressed", String(this.viewLayout === "unified"));
            this.renderCurrentView();
        });

        // O2（2026-10-14）：下一处 / 上一处差异导航（按钮 + F3 / Shift+F3）
        // 移动端工具栏是单行横向滚动，文字太长会被挤压截断 → 移动端用短标签
        const diffNav = toolbar.createDiv({ cls: "diff-nav-group" });
        const navCompact = Platform.isMobile;
        const prevDiffBtn = diffNav.createEl("button", {
            cls: "diff-toolbar-btn diff-nav-prev",
        });
        setIcon(prevDiffBtn.createSpan({ cls: "diff-nav-ico" }), "chevron-up");
        prevDiffBtn.createSpan({ text: navCompact ? "上一处" : "上一处差异" });
        const nextDiffBtn = diffNav.createEl("button", {
            cls: "diff-toolbar-btn diff-nav-next",
        });
        setIcon(nextDiffBtn.createSpan({ cls: "diff-nav-ico" }), "chevron-down");
        nextDiffBtn.createSpan({ text: navCompact ? "下一处" : "下一处差异" });
        prevDiffBtn.setAttribute("aria-label", "跳到上一处差异行");
        nextDiffBtn.setAttribute("aria-label", "跳到下一处差异行");
        prevDiffBtn.addEventListener("click", () => this.jumpToDiffLine(-1));
        nextDiffBtn.addEventListener("click", () => this.jumpToDiffLine(1));

        // ===== 差异内容区 =====
        const diffContainer = contentEl.createDiv({ cls: "diff-container" });
        this.diffContainerEl = diffContainer;

        this.leftContainer = diffContainer.createDiv({ cls: "diff-pane diff-pane-left" });
        this.rightContainer = diffContainer.createDiv({ cls: "diff-pane diff-pane-right" });
        this.mergePreviewContainer = diffContainer.createDiv({ cls: "diff-merge-preview" });
        this.mergePreviewContainer.style.display = "none";

        // 单栏统一 diff 视图容器（移动端默认，桌面可切换）
        this.unifiedContainer = diffContainer.createDiv({ cls: "diff-pane diff-pane-unified" });
        this.unifiedContainer.style.display = "none";

        this.renderCurrentView();

        // 初始打开即异步刷新各卡片的“正文字数 / 重复字数”（否则首屏会一直停在占位符 “—”）
        void this.refreshCardCounts();

        // 同步滚动
        this.setupScrollSync();

        // ===== 底部按钮栏 =====
        const buttonBar = contentEl.createDiv({ cls: "diff-modal-buttons" });

        if (this.pairTotal() > 1) {
            const navDiv = buttonBar.createDiv({ cls: "diff-nav-buttons" });

            new Setting(navDiv).addButton(btn => {
                this.prevBtn = btn;
                btn.setButtonText("上一个")
                    .onClick(() => void this.navigateTarget(-1));
            });

            this.navLabelEl = navDiv.createSpan({
                text: this.navLabelText(),
                cls: "diff-nav-label",
            });

            new Setting(navDiv).addButton(btn => {
                this.nextBtn = btn;
                btn.setButtonText("下一个")
                    .onClick(() => void this.navigateTarget(1));
            });

            // 重复处 > 6（配对数 > 15）时，翻页会很长，补左右下拉让用户直接挑任意两处比
            if (this.pickerItems.length > 6) {
                const selectsDiv = navDiv.createDiv({ cls: "diff-nav-selects" });
                this.leftSelect = this.buildPairSelect(selectsDiv, "左侧");
                this.rightSelect = this.buildPairSelect(selectsDiv, "右侧");
                const onPick = (): void => {
                    void this.jumpToSelectedPair();
                };
                this.leftSelect.addEventListener("change", onPick);
                this.rightSelect.addEventListener("change", onPick);
            }

            this.updateNavUI();
        }

        new Setting(buttonBar).addButton(btn => {
            btn.setButtonText("合并去重")
                .setCta()
                .onClick(() => {
                    this.close();
                    if (this.onMergeCallback) {
                        this.onMergeCallback();
                    }
                });
        });

        new Setting(buttonBar).addButton(btn => {
            btn.setButtonText("关闭")
                .onClick(() => this.close());
        });

        } catch (e) {
            console.error("DiffModal render error:", e);
            contentEl.empty();
            contentEl.createDiv({ cls: "diff-error-fallback" }, (el) => {
                el.createEl("h3", { text: "差异对比加载失败" });
                el.createEl("p", { 
                    text: e instanceof Error ? e.message : "未知错误，详情见控制台。" 
                });
                el.createEl("pre", { 
                    text: e instanceof Error ? e.stack ?? "" : String(e),
                    cls: "diff-error-detail",
                });
            });
        }
    }

    /** 渲染当前激活的视图 */
    private renderCurrentView(): void {
        if (this.displayMode === "merge_preview") {
            this.leftContainer.style.display = "none";
            this.rightContainer.style.display = "none";
            this.unifiedContainer.style.display = "none";
            this.diffContainerEl!.style.display = "flex";
            this.mergePreviewContainer!.style.display = "block";
            this.renderMergePreview();
            return;
        }

        // 差异视图：并排 或 单栏统一
        this.mergePreviewContainer!.style.display = "none";
        this.diffContainerEl!.style.display = "flex";

        if (this.viewLayout === "unified") {
            this.leftContainer.style.display = "none";
            this.rightContainer.style.display = "none";
            this.unifiedContainer.style.display = "block";
            this.renderUnifiedDiff();
        } else {
            this.unifiedContainer.style.display = "none";
            this.leftContainer.style.display = "block";
            this.rightContainer.style.display = "block";
            this.renderDiff();
        }
    }

    /**
     * 写入相似度徽章（标题相似度 + 字符匹配度）。
     * 首屏与切换对比对共用：之前只有标题徽章会跟着切换更新，字符匹配度一直停留在第一对的数值。
     */
    private applySimilarityBadges(titleSim: number, bodySim?: number): void {
        const titleBadge = this.contentEl.querySelector(".diff-sim-title-badge");
        if (titleBadge instanceof HTMLElement) {
            const span = titleBadge.querySelector("span");
            if (span) span.textContent = `标题相似度: ${(titleSim * 100).toFixed(1)}%`;
            titleBadge.removeClass("sim-high", "sim-medium", "sim-low");
            titleBadge.addClass(similarityClass(titleSim));
        }

        const bodyBadge = this.contentEl.querySelector(".diff-body-similarity-badge");
        if (bodyBadge instanceof HTMLElement) {
            if (bodySim === undefined) {
                // 这一对没有正文相似度（例如空正文）：整枚徽章收起，别留旧值误导
                bodyBadge.style.setProperty("display", "none");
            } else {
                bodyBadge.style.removeProperty("display");
                const span = bodyBadge.querySelector("span");
                if (span) span.textContent = `字符匹配度: ${(bodySim * 100).toFixed(1)}%`;
                bodyBadge.removeClass("sim-high", "sim-medium", "sim-low");
                bodyBadge.addClass(similarityClass(bodySim));
            }
        }
    }

    private updateModeButtons(): void {
        const buttons = this.contentEl.querySelectorAll(".diff-mode-btn");
        buttons.forEach((btn) => {
            const active =
                (btn.textContent === "仅差异" && this.displayMode === "diffs_only") ||
                (btn.textContent === "全部高亮" && this.displayMode === "all_highlighted") ||
                (btn.textContent === "合并预览" && this.displayMode === "merge_preview");
            btn.toggleClass("active", active);
            // O1（2026-10-14）：同步 aria-pressed，键盘/读屏用户可知当前模式
            btn.setAttribute("aria-pressed", String(active));
        });
    }

    /**
     * 展开/收起「相似度说明」浮层，解释标题相似度与内容相似度的含义、判定阈值与颜色分级。
     */
    private toggleSimilarityHelp(container: HTMLElement, titleThreshold: number): void {
        const existing = container.querySelector(".diff-similarity-help");
        if (existing) {
            existing.remove();
            return;
        }

        const hasContentSim = this.diffSummary.normalizedSimilarity !== undefined;
        const contentSimPct = hasContentSim
            ? (this.diffSummary.normalizedSimilarity! * 100).toFixed(0)
            : "—";

        const help = container.createDiv({ cls: "diff-similarity-help" });
        // 插到 diff 正文之前：原来追加在 contentEl 末尾（底部按钮之后），
        // 点「ⓘ 相似度说明」后浮层落在弹窗最下边，几乎看不见，像点了没反应。
        const diffEl = container.querySelector(".diff-container");
        if (diffEl instanceof HTMLElement) container.insertBefore(help, diffEl);
        help.createEl("div", {
            cls: "diff-similarity-help-title",
            text: "相似度说明",
        });

        const list = help.createEl("ul", { cls: "diff-similarity-help-list" });

        list.createEl("li", {}, (li) => {
            li.createSpan({ cls: "diff-help-term", text: "标题相似度：" });
            li.createSpan({
                text: `两个标题文本的相似程度（Dice 系数）。${similarityThresholdText(titleThreshold)}`,
            });
        });

        list.createEl("li", {}, (li) => {
            li.createSpan({ cls: "diff-help-term", text: "字符匹配度 / 内容相似度：" });
            li.createSpan({
                text: `两段标题正文的文本匹配程度（当前 ${contentSimPct}%）。` +
                    `越高说明正文越接近；标题不同但正文很高时会提示「段落结构差异」。`,
            });
        });

        const legend = help.createEl("div", { cls: "diff-similarity-help-legend" });
        legend.createSpan({ text: "颜色分级：" });
        legend.createSpan({ cls: "diff-help-chip sim-high", text: `绿 ≥ ${formatPct(SIM_HIGH_THRESHOLD)}` });
        legend.createSpan({ cls: "diff-help-chip sim-medium", text: `橙 ≥ ${formatPct(SIM_MEDIUM_THRESHOLD)}` });
        legend.createSpan({ cls: "diff-help-chip sim-low", text: `红 < ${formatPct(SIM_MEDIUM_THRESHOLD)}` });

        help.createEl("div", {
            cls: "diff-similarity-help-tip",
            text: "提示：判定阈值可在插件设置中调整（相似度检测阈值）。",
        });
    }

    /**
     * 渲染段落结构差异提示横幅。
     * 当行级 diff 全是 added/removed，但去换行归一化后内容实际相同时显示。
     * @param container - 父容器
     * @param insertBeforeEl - 可选：插入到该元素之前（用于导航切换时重新插入到顶部）
     */
    private renderStructuralBanner(container: HTMLElement, insertBeforeEl?: HTMLElement): void {
        const banner = container.createDiv({ cls: "diff-structural-banner" });

        const icon = banner.createSpan({ cls: "diff-structural-banner-icon" });
        setIcon(icon, "alert-triangle");

        const body = banner.createDiv({ cls: "diff-structural-banner-body" });
        body.createEl("strong", {
            text: "段落结构差异",
            cls: "diff-structural-banner-title",
        });

        const simPct = this.diffResult.normalizedSimilarity !== undefined
            ? (this.diffResult.normalizedSimilarity * 100).toFixed(0)
            : "?";
        body.createSpan({
            // 短文案 + 右侧按钮，横幅压成一行；原来的"建议使用「全部高亮」模式…"与按钮重复
            text: `内容实际相同（${simPct}%），仅段落拆分/合并方式不同`,
            cls: "diff-structural-banner-desc",
        });

        // 快速切换到"全部高亮"模式按钮
        const switchBtn = banner.createEl("button", {
            text: "全部高亮",
            cls: "diff-structural-banner-btn",
        });
        switchBtn.setAttribute("title", "切换到「全部高亮」模式查看完整内容");
        switchBtn.addEventListener("click", () => {
            this.displayMode = "all_highlighted";
            this.updateModeButtons();
            this.renderCurrentView();
        });

        // 若指定了插入位置，移动到该元素之前
        if (insertBeforeEl && banner.parentElement) {
            banner.parentElement.insertBefore(banner, insertBeforeEl);
        }
    }

    private setupScrollSync(): void {
        let syncing = false;
        this.leftContainer.addEventListener("scroll", () => {
            // 上下排列时两栏各自独立滚动，不做同步
            if (syncing || this.diffContainerEl?.classList.contains("is-stacked")) return;
            syncing = true;
            this.rightContainer.scrollTop = this.leftContainer.scrollTop;
            requestAnimationFrame(() => { syncing = false; });
        });
        this.rightContainer.addEventListener("scroll", () => {
            if (syncing || this.diffContainerEl?.classList.contains("is-stacked")) return;
            syncing = true;
            this.leftContainer.scrollTop = this.rightContainer.scrollTop;
            requestAnimationFrame(() => { syncing = false; });
        });
    }

    // ===== 渲染核心：Diff 视图 =====

    /** 仅差异模式下，该行是否可隐藏（完全未变 或 段落级近似重复） */
    private isRowHideable(row: DiffRow): boolean {
        if (this.displayMode !== "diffs_only") return false;
        // 真正的结构性删除/新增（一侧完全没有）不应隐藏
        if (row.left.type === "removed" || row.right.type === "added") return false;
        // 1. 完全未变且无字符级差异
        const isUnchanged = row.left.type === "unchanged" && row.right.type === "unchanged";
        if (isUnchanged && !this.rowHasCharDiff(row)) return true;
        // 2. 段落级近似重复（diff-engine 已标记为 paragraphFoldable）
        if (row.left.paragraphFoldable && row.right.paragraphFoldable) return true;
        return false;
    }

    private renderDiff(): void {
        this.leftContainer.empty();
        this.rightContainer.empty();

        // 防御性检查：确保 diffResult 和 rows 有效
        if (!this.diffResult || !Array.isArray(this.diffResult.rows)) {
            const errMsg = this.leftContainer.createDiv({ cls: "diff-error-inline" });
            errMsg.createSpan({ text: "差异数据无效或为空" });
            return;
        }

        const rows = this.diffResult.rows;
        const MIN_FOLD_RUN = 2; // 不足 2 行的未变更块直接显示，避免占位噪音

        // O5 同款长列表分段渲染：先跑完折叠状态机生成渲染计划，再按批建 DOM，
        // 避免超长并排 diff 一次性建数千行卡住主线程。
        const plan: (() => void)[] = [];
        let i = 0;
        while (i < rows.length) {
            const row = rows[i];
            if (this.isRowHideable(row)) {
                // 连续可隐藏（未变更）行组成一块，整体折叠 / 展开
                let j = i;
                while (j < rows.length && this.isRowHideable(rows[j])) j++;
                const count = j - i;
                const isPara = !!(rows[i].left.paragraphFoldable && rows[i].right.paragraphFoldable);
                if (count >= MIN_FOLD_RUN) {
                    const expanded = this.foldedBlocks.has(i);
                    const startIdx = i;
                    plan.push(() => this.renderFoldPlaceholder(startIdx, count, isPara));
                    if (expanded) {
                        for (let k = startIdx; k < j; k++) {
                            const rk = rows[k];
                            const kidx = k;
                            plan.push(() => this.renderLinePair(this.leftContainer, this.rightContainer, rk, kidx));
                        }
                    }
                    i = j;
                    continue;
                }
                // 不足 MIN_FOLD_RUN：直接渲染，不做折叠
            }
            const rowNow = row;
            const idxNow = i;
            plan.push(() => this.renderLinePair(this.leftContainer, this.rightContainer, rowNow, idxNow));
            i++;
        }

        const SPLIT_RENDER_BATCH = 250;
        if (plan.length <= SPLIT_RENDER_BATCH) {
            for (const step of plan) step();
            // 绑定行点击跳转事件（延迟到渲染完成后，避免重复绑定）
            requestAnimationFrame(() => this.bindLineClickHandlers());
            return;
        }
        let executed = 0;
        const moreBar = this.leftContainer.createDiv({ cls: "diff-more-bar" });
        // 进度条放在左右两栏之外，避免只在左栏多出一行导致左右行错位
        this.diffContainerEl?.insertAdjacentElement("afterend", moreBar);
        const runSplitBatch = (): void => {
            const end = Math.min(executed + SPLIT_RENDER_BATCH, plan.length);
            for (; executed < end; executed++) plan[executed]();
            this.bindLineClickHandlers();
            moreBar.empty();
            if (executed < plan.length) {
                const btn = moreBar.createEl("button", {
                    cls: "diff-toolbar-btn",
                    text: `继续显示剩余 ${plan.length - executed} 行（共 ${plan.length} 行）`,
                });
                btn.addEventListener("click", () => runSplitBatch());
            } else {
                moreBar.remove();
            }
        };
        runSplitBatch();
    }

    /**
     * 渲染单栏统一 diff（移动端默认）：一个可滚动栏内同时展示两份文档，
     * 删除行标红（−）、新增行标绿（+）、相同行中性（行号）、细微差异标橙（≈）。
     */
    private renderUnifiedDiff(): void {
        this.unifiedContainer.empty();
        if (!this.diffResult || !Array.isArray(this.diffResult.rows)) {
            this.unifiedContainer.createDiv({ cls: "diff-error-inline" })
                .createSpan({ text: "差异数据无效或为空" });
            return;
        }
        const rows = this.diffResult.rows;
        const MIN_FOLD_RUN = 2;

        // O5（2026-10-15）：长列表分批渲染。做法是**先把主循环完整跑完**，只把要渲染的动作入队、
        // 不立即建 DOM，再按批消费队列建 DOM。
        // 关键点：折叠状态机（下面的 while + `i = j` 跳过折叠区）必须在计算阶段**跑完整**，
        // 若直接在循环里截断，折叠区会被批边界切开，折叠行为就会错乱。
        const plan: (() => void)[] = [];
        let i = 0;
        while (i < rows.length) {
            const row = rows[i];
            if (this.isRowHideable(row)) {
                let j = i;
                while (j < rows.length && this.isRowHideable(rows[j])) j++;
                const count = j - i;
                const isPara = !!(rows[i].left.paragraphFoldable && rows[i].right.paragraphFoldable);
                if (count >= MIN_FOLD_RUN) {
                    const expanded = this.foldedBlocks.has(i);
                    const startIdx = i;
                    const endIdx = j;
                    plan.push(() => this.renderUnifiedFoldPlaceholder(startIdx, count, isPara));
                    if (expanded) {
                        for (let k = startIdx; k < endIdx; k++) {
                            const rk = rows[k];
                            const kidx = k;
                            plan.push(() => this.emitUnifiedRow(rk, kidx));
                        }
                    }
                    i = j;
                    continue;
                }
            }
            const rowNow = row;
            const idxNow = i;
            plan.push(() => this.emitUnifiedRow(rowNow, idxNow));
            i++;
        }

        // 短列表一次性渲染完，行为与分批前完全一致；只有超长列表才分批，底部给「继续显示」。
        const UNIFIED_RENDER_BATCH = 300;
        if (plan.length <= UNIFIED_RENDER_BATCH) {
            for (const step of plan) step();
            requestAnimationFrame(() => this.bindLineClickHandlers());
            return;
        }
        let executed = 0;
        const moreBar = this.unifiedContainer.createDiv({ cls: "diff-more-bar" });
        const runNext = (): void => {
            const end = Math.min(executed + UNIFIED_RENDER_BATCH, plan.length);
            for (; executed < end; executed++) plan[executed]();
            // 每批之后重绑即可：bindLineClickHandlers 内部用 dataset.bound 去重，重复调用是安全的。
            this.bindLineClickHandlers();
            moreBar.empty();
            if (executed < plan.length) {
                const btn = moreBar.createEl("button", {
                    cls: "diff-toolbar-btn",
                    text: `继续显示剩余 ${plan.length - executed} 行（共 ${plan.length} 行）`,
                });
                btn.addEventListener("click", () => runNext());
            } else {
                moreBar.remove();
            }
        };
        runNext();
    }

    /** 把一行 diff（可能含左/右两侧）展开为统一视图中的一行或多行 */
    private emitUnifiedRow(row: DiffRow, index: number): void {
        const L = row.left;
        const R = row.right;
        const isSame = L.type === "unchanged" && R.type === "unchanged";
        const hasChar = this.rowHasCharDiff(row);

        if (isSame) {
            if (hasChar) {
                // 两侧文本仅有细微字符差异：同时展示左右两版，各自高亮差异片段（不再只显示左文）
                this.renderUnifiedLine(L, "left", "modified", index);
                this.renderUnifiedLine(R, "right", "modified", index);
            } else {
                this.renderUnifiedLine(L, "left", "same", index);
            }
            return;
        }
        if (L.type === "removed" && R.type === "empty") { this.renderUnifiedLine(L, "left", "removed", index); return; }
        if (L.type === "empty" && R.type === "added") { this.renderUnifiedLine(R, "right", "added", index); return; }
        if (L.type === "removed" && R.type === "added") {
            this.renderUnifiedLine(L, "left", "removed", index);
            this.renderUnifiedLine(R, "right", "added", index);
            return;
        }
        if (L.type === "added" && R.type === "removed") {
            this.renderUnifiedLine(L, "left", "added", index);
            this.renderUnifiedLine(R, "right", "removed", index);
            return;
        }
        // 兜底：逐侧渲染
        if (L.type !== "empty") {
            this.renderUnifiedLine(L, "left", L.type === "removed" ? "removed" : (L.type === "added" ? "added" : "same"), index);
        }
        if (R.type !== "empty") {
            this.renderUnifiedLine(R, "right", R.type === "added" ? "added" : (R.type === "removed" ? "removed" : "same"), index);
        }
    }

    /** 渲染统一视图中的单行，支持字符级高亮 + 点击跳转 */
    private renderUnifiedLine(
        line: DiffLine,
        side: "left" | "right",
        kind: "same" | "removed" | "added" | "modified",
        _index: number
    ): void {
        if (line.type === "empty") return;
        const lineEl = this.unifiedContainer.createDiv({ cls: `diff-line diff-line-unified diff-line-${kind}` });

        const gutter = lineEl.createSpan({ cls: "diff-unified-gutter" });
        if (kind === "removed") gutter.setText("−");
        else if (kind === "added") gutter.setText("+");
        else if (kind === "modified") gutter.setText("≈");
        else {
            const num = side === "left" ? line.leftLineNum : line.rightLineNum;
            gutter.setText(num !== undefined ? String(num) : "");
        }

        const contentSpan = lineEl.createSpan({ cls: "diff-line-content" });
        const filePath = side === "left" ? this.diffResult.leftFile : this.diffResult.rightFile;
        const lineNum = side === "left" ? line.leftLineNum : line.rightLineNum;
        if (filePath && lineNum !== undefined) {
            contentSpan.dataset.diffFilePath = filePath;
            contentSpan.dataset.diffLine = String(lineNum);
            contentSpan.setAttribute("title", `${filePath} 第 ${lineNum} 行 — 点击跳转`);
        }

        const hasCharDiff = line.chunks && line.chunks.some(c => c.type === "added" || c.type === "removed");
        if (hasCharDiff) {
            for (const chunk of line.chunks!) {
                const span = contentSpan.createSpan({ cls: `diff-chunk diff-chunk-${chunk.type}` });
                span.setText(chunk.content);
            }
        } else {
            contentSpan.setText(line.content);
        }
    }

    /** 统一视图的折叠占位（单行，可点击展开/折叠） */
    private renderUnifiedFoldPlaceholder(startIndex: number, hiddenCount: number, isParaFold: boolean): void {
        const isFolded = this.foldedBlocks.has(startIndex);
        const paraCls = isParaFold ? " diff-fold-para-placeholder" : "";
        const line = this.unifiedContainer.createDiv({
            cls: `diff-line diff-line-unified diff-fold-placeholder${isFolded ? " folded" : ""}${paraCls}`,
        });
        const label = isFolded
            ? (isParaFold ? `▾ 已展开 ${hiddenCount} 行近似重复段落（点击折叠）` : `▾ 已展开 ${hiddenCount} 行相同内容（点击折叠）`)
            : (isParaFold ? `▸ 已隐藏 ${hiddenCount} 行近似重复段落（点击展开）` : `▸ 已隐藏 ${hiddenCount} 行相同内容（点击展开）`);
        line.createSpan({ text: label, cls: "diff-fold-text" });
        const toggleFn = () => {
            if (isFolded) this.foldedBlocks.delete(startIndex);
            else this.foldedBlocks.add(startIndex);
            this.renderUnifiedDiff();
        };
        // O1（2026-10-14）：折叠占位可键盘展开/折叠
        line.setAttribute("role", "button");
        line.tabIndex = 0;
        line.setAttribute("aria-label", isFolded ? "折叠已展开的内容" : "展开隐藏的内容");
        line.addEventListener("keydown", (e: KeyboardEvent) => {
            if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleFn(); }
        });
        line.addEventListener("click", toggleFn);
    }

    /**
     * 判断一行是否存在字符级差异（用于 diffs_only 模式决定是否显示）
     */
    private rowHasCharDiff(row: DiffRow): boolean {
        const checkChunks = (chunks?: DiffChunk[]) => {
            if (!chunks) return false;
            return chunks.some(c => c.type === "added" || c.type === "removed");
        };
        return checkChunks(row.left.chunks) || checkChunks(row.right.chunks);
    }

    /**
     * 判断段落级近似重复区域中的字符差异是否"显著"
     *
     * 在高度相似段落中，只有差异占比超过阈值的行才值得单独展示。
     * 阈值：差异字符数占该行总有效字符数的比例 > 15%
     */
    private isSignificantCharDiff(row: DiffRow): boolean {
        const THRESHOLD = 0.15;
        const checkSide = (line: DiffLine): boolean => {
            if (!line.chunks || line.content.length === 0) return false;
            let diffChars = 0;
            let totalChars = 0;
            for (const chunk of line.chunks) {
                totalChars += chunk.content.length;
                if (chunk.type === "added" || chunk.type === "removed") {
                    diffChars += chunk.content.length;
                }
            }
            // 如果没有有效 chunks，使用原始内容长度
            if (totalChars === 0) totalChars = line.content.length;
            return totalChars > 0 && (diffChars / totalChars) > THRESHOLD;
        };
        return checkSide(row.left) || checkSide(row.right);
    }

    /** 各来源固定配色（按来源下标循环取用） */
    private static readonly SOURCE_COLORS = [
        "#3b82f6", "#22c55e", "#f59e0b", "#ec4899",
        "#8b5cf6", "#14b8a6", "#ef4444", "#eab308",
    ];

    private getSourceColor(index: number): string {
        return DiffModal.SOURCE_COLORS[index % DiffModal.SOURCE_COLORS.length];
    }

    /**
     * 渲染合并预览 — 直接调用真实的 N 路合并（与实际"合并去重"导出同一算法），
     * 保证"预览所见即导出所得"。并按来源为每行着色：无色 = 所有来源共有，
     * 彩色 = 仅该来源独有（即差异），肉眼即可分辨合并结果。
     */
    private async renderMergePreview(): Promise<void> {
        if (!this.mergePreviewContainer) return;
        const container = this.mergePreviewContainer;
        container.empty();

        if (this.allHeadingInfos.length < 2) {
            container.createEl("div", {
                cls: "diff-merge-empty",
                text: "仅检测到 1 个来源，无需合并。",
            });
            return;
        }

        const header = container.createDiv({ cls: "diff-merge-header" });
        header.createEl("span", {
            text: "合并预览（导出将生成以上来源的去重合并文件；彩色 = 仅该来源独有内容）",
            cls: "diff-merge-header-title",
        });

        const list = container.createEl("ul", { cls: "diff-merge-sources" });
        for (const info of this.allHeadingInfos) {
            list.createEl("li", { text: `${info.filePath}  ›  ${info.original}` });
        }

        const loading = container.createEl("div", {
            cls: "diff-merge-loading",
            text: "正在生成合并预览…",
        });

        try {
            const exporter: any = this.pluginRef?.mergeExporter;
            if (!exporter?.buildMergePreview) {
                loading.remove();
                container.createEl("div", {
                    cls: "diff-merge-empty",
                    text: "合并器不可用，无法生成预览。",
                });
                return;
            }
            const preview = await exporter.buildMergePreview(
                this.allHeadingInfos[0],
                this.allHeadingInfos
            );
            loading.remove();
            if (!preview) {
                container.createEl("div", {
                    cls: "diff-merge-empty",
                    text: "数据源不足，无法生成预览。",
                });
                return;
            }

            // 元数据头部（frontmatter + 合并标题）
            const headerText = container.createEl("pre", { cls: "diff-merge-header-text" });
            headerText.textContent = preview.headerText;

            // 图例
            this.renderMergeLegend(container, preview.sources, preview.baseIndex);

            // #5 智能合并：合并摘要条
            this.renderMergeSummary(container, preview);

            // 按来源着色的合并正文
            const body = container.createEl("div", { cls: "diff-merge-body" });
            // O4 降级版（2026-10-15）：把 kind="pending"（待裁决变体，engine 已隔离到此处）
            // 从「独有内容」里区分出来，收进可折叠对照卡片，逐行标明来源。
            // ⚠️ 只改**展示**：merged 内容与导出结果完全沿用 engine 的产出，不支持在此改选。
            let pendingCard: HTMLElement | null = null;
            let pendingBody: HTMLElement | null = null;
            let pendingTitle: HTMLElement | null = null;
            let pendingCount = 0;
            const closePending = (): void => {
                pendingCard = null;
                pendingBody = null;
                pendingTitle = null;
                pendingCount = 0;
            };
            for (const seg of preview.segments) {
                if (seg.kind === "label") {
                    closePending();
                    // 来源标签注释行：灰显
                    const metaLine = body.createDiv({ cls: "diff-merged-line diff-merged-meta" });
                    metaLine.createSpan({ cls: "diff-merged-text", text: seg.text });
                    continue;
                }
                if (seg.kind === "pending") {
                    if (!pendingCard) {
                        pendingCard = body.createDiv({ cls: "diff-merge-pending-card is-collapsed" });
                        const head = pendingCard.createDiv({ cls: "diff-merge-pending-head" });
                        // §9：用 div[role=button] 而非 <button>——Obsidian 给 button 写死 30px 高，
                        // 头部含图标+标题两行信息会被压扁。div 不自带键盘行为，需自补 Enter/Space。
                        head.setAttribute("role", "button");
                        head.setAttribute("tabindex", "0");
                        head.setAttribute("aria-expanded", "false");
                        const toggle = (): void => {
                            const collapsed = pendingCard!.classList.toggle("is-collapsed");
                            head.setAttribute("aria-expanded", String(!collapsed));
                        };
                        head.addEventListener("click", toggle);
                        head.addEventListener("keydown", (ev: KeyboardEvent) => {
                            if (ev.key === "Enter" || ev.key === " ") {
                                ev.preventDefault();
                                toggle();
                            }
                        });
                        head.createSpan({ cls: "diff-merge-pending-icon", text: "⏳" });
                        pendingTitle = head.createSpan({ cls: "diff-merge-pending-title" });
                        head.createSpan({
                            cls: "diff-merge-pending-hint",
                            text: "（只读核对用，导出结果不受此处影响）",
                        });
                        pendingBody = pendingCard.createDiv({ cls: "diff-merge-pending-body" });
                    }
                    const row = pendingBody!.createDiv({
                        cls: "diff-merged-line diff-merged-pending",
                    });
                    row.style.setProperty("--diff-source-color", this.getSourceColor(seg.source));
                    const srcName = preview.sources[seg.source]?.filePath ?? `#${seg.source}`;
                    row.createSpan({ cls: "diff-merge-pending-src", text: srcName });
                    row.createSpan({ cls: "diff-merged-text", text: seg.text });
                    pendingCount++;
                    pendingTitle?.setText(`待裁决变体 ${pendingCount} 行：与正文版本冲突，已隔离到此处`);
                    continue;
                }
                closePending();
                const lineEl = body.createDiv({ cls: "diff-merged-line" });
                if (seg.kind === "consensus") {
                    lineEl.addClass("diff-merged-same");
                } else if (seg.kind === "conflict") {
                    // #5 智能合并：跨来源冲突（多来源对同一锚点插入不同内容）
                    const color = this.getSourceColor(seg.source);
                    lineEl.addClass("diff-merged-conflict");
                    // O3（2026-10-14）：颜色令牌化——只设来源色 CSS 变量，色条/底色透明度交给 styles.css（color-mix）
                    lineEl.style.setProperty("--diff-source-color", color);
                } else {
                    // 独有内容（差异）：按来源着色 + 左侧色条
                    const color = this.getSourceColor(seg.source);
                    lineEl.addClass("diff-merged-unique");
                    // O3（2026-10-14）：同冲突块，仅设来源色变量，透明度交给 CSS
                    lineEl.style.setProperty("--diff-source-color", color);
                }
                lineEl.createSpan({ cls: "diff-merged-text", text: seg.text });
            }
        } catch (e) {
            loading.remove();
            container.createEl("div", {
                cls: "diff-merge-empty",
                text: `预览生成失败：${e instanceof Error ? e.message : String(e)}`,
            });
        }
    }

    /** 渲染来源配色图例 */
    private renderMergeLegend(
        container: HTMLElement,
        sources: { filePath: string; heading: string }[],
        baseIndex: number
    ): void {
        const legend = container.createEl("div", { cls: "diff-merge-legend" });
        legend.createSpan({ text: "图例：", cls: "diff-merge-legend-label" });
        sources.forEach((src, idx) => {
            const item = legend.createSpan({ cls: "diff-merge-legend-item" });
            const swatch = item.createSpan({ cls: "diff-merge-swatch" });
            swatch.style.setProperty("--diff-source-color", this.getSourceColor(idx));
            const name = idx === baseIndex ? `（基准）${src.heading || src.filePath}` : (src.heading || src.filePath);
            item.createSpan({ text: name });
        });
        const note = legend.createSpan({ cls: "diff-merge-legend-note" });
        note.setText("｜ 无色 = 所有来源共有；彩色 = 仅该来源独有（即差异）；红框 = 跨来源冲突");
    }

    /** #5 智能合并：渲染合并摘要条（来源数/共识行/各来源独有行/冲突块） */
    private renderMergeSummary(
        container: HTMLElement,
        preview: { summary: MergeSummary; sources: { filePath: string; heading: string }[] }
    ): void {
        const s = preview.summary;
        const bar = container.createEl("div", { cls: "diff-merge-summary" });
        const baseName = (preview.sources[s.baseIndex]?.heading ||
            preview.sources[s.baseIndex]?.filePath ||
            "—");
        const parts: string[] = [
            `来源 ${s.totalSources} 个`,
            `基准《${baseName}》`,
            `共识 ${s.consensusLines} 行`,
        ];
        s.uniqueLinesBySource.forEach((cnt, idx) => {
            if (idx === s.baseIndex) return;
            if (cnt > 0) {
                const nm = preview.sources[idx]?.heading || preview.sources[idx]?.filePath || `#${idx}`;
                parts.push(`《${nm}》独有 ${cnt} 行`);
            }
        });
        if (s.conflictBlocks > 0) parts.push(`冲突 ${s.conflictBlocks} 处`);
        if (s.pendingLines > 0) parts.push(`待裁决 ${s.pendingLines} 行`);
        if (s.nearDupLines > 0) parts.push(`近似去重 ${s.nearDupLines} 行`);
        bar.setText(parts.join("　|　"));
    }

    /**
     * 渲染折叠占位行（"… 已折叠 N 行未变更内容 [展开]"）
     * @param isParaFold - 是否为段落级近似重复折叠
     */
    private renderFoldPlaceholder(startIndex: number, hiddenCount: number, isParaFold: boolean = false): void {
        const isFolded = this.foldedBlocks.has(startIndex);

        const paraCls = isParaFold ? " diff-fold-para-placeholder" : "";
        const leftLine = this.leftContainer.createDiv({
            cls: `diff-line diff-fold-placeholder${isFolded ? " folded" : ""}${paraCls}`,
        });
        const rightLine = this.rightContainer.createDiv({
            cls: `diff-line diff-fold-placeholder${isFolded ? " folded" : ""}${paraCls}`,
        });

        const label = isFolded
            ? (isParaFold
                ? `▾ 已展开 ${hiddenCount} 行近似重复段落（点击折叠）`
                : `▾ 已展开 ${hiddenCount} 行相同内容（点击折叠）`)
            : (isParaFold
                ? `▸ 已隐藏 ${hiddenCount} 行近似重复段落（点击展开）`
                : `▸ 已隐藏 ${hiddenCount} 行相同内容（点击展开）`);

        leftLine.createSpan({ text: label, cls: "diff-fold-text" });
        rightLine.createSpan({ text: label, cls: "diff-fold-text" });

        const toggleFn = () => {
            if (isFolded) {
                this.foldedBlocks.delete(startIndex);
            } else {
                this.foldedBlocks.add(startIndex);
            }
            this.renderDiff();
        };

        // O1（2026-10-14）：折叠占位可键盘展开/折叠
        for (const ph of [leftLine, rightLine]) {
            ph.setAttribute("role", "button");
            ph.tabIndex = 0;
            ph.setAttribute("aria-label", isFolded ? "折叠已展开的内容" : "展开隐藏的内容");
            ph.addEventListener("keydown", (e: KeyboardEvent) => {
                if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleFn(); }
            });
        }
        leftLine.addEventListener("click", toggleFn);
        rightLine.addEventListener("click", toggleFn);
    }

    /**
     * 渲染单行差异对（左 + 右）
     */
    private renderLinePair(
        leftPane: HTMLElement,
        rightPane: HTMLElement,
        row: DiffRow,
        index: number
    ): void {
        this.renderLine(leftPane, row.left, index, "left");
        this.renderLine(rightPane, row.right, index, "right");
    }

    /**
     * 渲染单个 diff 行，支持字符级高亮
     */
    /**
     * O2（2026-10-14）：跳到上一处 / 下一处差异行（added / removed / modified）并滚入视野。
     * 与 n/p（切对比对）互补：n/p 在「对比对」间移动，本方法在「差异行」间移动。
     */
    private jumpToDiffLine(dir: number): void {
        if (this.displayMode === "merge_preview") {
            new Notice("合并预览模式下没有逐行差异可跳转", 1500);
            return;
        }
        // 并排模式左右两栏行一一对应：只在左栏数数，否则同一处差异会被左右各停一次。
        const pane: HTMLElement | null =
            this.viewLayout === "unified" ? this.unifiedContainer : this.leftContainer;
        if (!pane) return;
        const lines = Array.from(
            pane.querySelectorAll(".diff-line-added, .diff-line-removed, .diff-line-modified"),
        ) as HTMLElement[];
        if (lines.length === 0) {
            new Notice("当前视图没有差异行", 1200);
            return;
        }
        const activeIdx = lines.findIndex((l) => l.classList.contains("diff-line-active"));
        let next = activeIdx < 0 ? (dir > 0 ? 0 : lines.length - 1) : activeIdx + dir;
        if (next < 0) next = 0;
        if (next >= lines.length) next = lines.length - 1;

        // 先清掉两栏的高亮，再同步高亮同一序号（并排时两栏行号一致）
        const panes: Array<HTMLElement | null> = [this.unifiedContainer, this.leftContainer, this.rightContainer];
        for (const p of panes) {
            p?.querySelectorAll(".diff-line-active").forEach((el) => el.classList.remove("diff-line-active"));
        }
        lines[next].classList.add("diff-line-active");
        if (this.viewLayout === "side") {
            const rightLines = Array.from(
                this.rightContainer.querySelectorAll(".diff-line-added, .diff-line-removed, .diff-line-modified"),
            ) as HTMLElement[];
            rightLines[next]?.classList.add("diff-line-active");
        }
        lines[next].scrollIntoView({ block: "center" });
        new Notice(`差异 ${next + 1} / ${lines.length}`, 1200);
    }

    /**
     * 键盘快捷键（补 P1：此前 diff 模态完全没有键盘支持，而它是体积最大的一个）。
     * - Esc：关闭弹窗（兜底，部分主题/平台下原生 Esc 不生效）
     * - ↑ / ↓：滚动当前可见的 diff 正文
     * - n / p：下一处 / 上一处重复（README 已这样描述，此前实未实现）
     * 焦点位于 input / textarea / select 时不接管，避免破坏输入与下拉选择。
     */
    private bindKeyboardShortcuts(): void {
        this.modalEl.addEventListener("keydown", (e: KeyboardEvent) => {
            const tag = (e.target as HTMLElement | null)?.tagName;
            const inForm = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

            if (e.key === "Escape") {
                e.preventDefault();
                this.close();
                return;
            }
            if (inForm) return;

            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                this.scrollDiffBody(e.key === "ArrowDown" ? 1 : -1);
                return;
            }
            if (e.key === "n" || e.key === "N") {
                e.preventDefault();
                void this.navigateTarget(1);
                return;
            }
            if (e.key === "p" || e.key === "P") {
                e.preventDefault();
                void this.navigateTarget(-1);
            }
            // O2（2026-10-14）：F3 / Shift+F3 跳到下一处 / 上一处差异行
            if (e.key === "F3") {
                e.preventDefault();
                this.jumpToDiffLine(e.shiftKey ? -1 : 1);
            }
        });
    }

    /** 滚动当前可见的那一栏（统一视图 / 左右并排 / 合并预览三者取其一） */
    private scrollDiffBody(direction: 1 | -1): void {
        const pane = [
            this.unifiedContainer,
            this.leftContainer,
            this.rightContainer,
            this.mergePreviewContainer,
        ].find((p) => p && p.offsetParent !== null);
        if (pane) pane.scrollBy({ top: direction * 140, behavior: "smooth" });
    }

    private renderLine(container: HTMLElement, line: DiffLine, _index: number, side: "left" | "right"): void {
        const lineEl = container.createDiv({ cls: "diff-line" });

        // 空行
        if (line.type === "empty") {
            lineEl.addClass("diff-line-empty");
            return;
        }

        // 行级类型样式
        switch (line.type) {
            case "added":
                lineEl.addClass("diff-line-added");
                break;
            case "removed":
                lineEl.addClass("diff-line-removed");
                break;
            case "unchanged":
                // 检查是否有字符级差异 → 若有则添加特殊样式标记
                if (line.chunks && line.chunks.some(c => c.type === "added" || c.type === "removed")) {
                    lineEl.addClass("diff-line-modified");
                } else {
                    lineEl.addClass("diff-line-unchanged");
                }
                break;
        }

        // 行号 + 锚点数据属性（用于点击跳转）
        const numSpan = lineEl.createSpan({ cls: "diff-line-num" });
        const num = side === "left" ? line.leftLineNum : line.rightLineNum;
        numSpan.setText(num !== undefined ? String(num) : "");

        // 内容区：有字符级 diff 时渲染高亮片段，否则直接文本
        const contentSpan = lineEl.createSpan({ cls: "diff-line-content" });

        // 存储锚点跳转数据
        const filePath = side === "left" ? this.diffResult.leftFile : this.diffResult.rightFile;
        const lineNum = side === "left" ? line.leftLineNum : line.rightLineNum;
        if (filePath && lineNum !== undefined) {
            contentSpan.dataset.diffFilePath = filePath;
            contentSpan.dataset.diffLine = String(lineNum);
            contentSpan.setAttribute("title", `${filePath} 第 ${lineNum} 行 — 点击跳转`);
        }

        // 渲染字符级差异 chunks：
        // - added/removed 行：始终渲染 chunks
        // - unchanged 行但存在 char-diff：也渲染 chunks（核心修复点！）
        const hasCharDiff = line.chunks && line.chunks.some(c => c.type === "added" || c.type === "removed");
        if (hasCharDiff) {
            for (const chunk of line.chunks!) {
                const span = contentSpan.createSpan({
                    cls: `diff-chunk diff-chunk-${chunk.type}`,
                });
                span.setText(chunk.content);
            }
        } else {
            contentSpan.setText(line.content);
        }
    }

    private async navigateTarget(direction: number): Promise<void> {
        const total = this.pairTotal();
        const newIndex = this.currentIndex + direction;
        // 越界直接返回；按钮同时做了禁用态，避免"点了却没反应"的困惑
        if (newIndex < 0 || newIndex >= total) return;
        this.currentIndex = newIndex;
        await this.renderCurrentPair();
        // 修复：切换后同步导航条位置与按钮禁用态（原先计数器不刷新，看着像点了没反应）
        this.updateNavUI();
    }

    /**
     * 渲染 currentIndex 对应的一对内容对比。
     * 两两模式（pairs）优先，左右两侧均取自配对；否则沿用旧模型（固定左侧 + 遍历右侧目标）。
     */
    private async renderCurrentPair(): Promise<void> {
        let leftInfo: HeadingInfo;
        let leftFile: TFile;
        let rightInfo: HeadingInfo;
        let rightFile: TFile;
        let similarity: number;

        const pair = this.pairs[this.currentIndex];
        if (pair) {
            leftInfo = pair.leftInfo;
            leftFile = pair.leftFile;
            rightInfo = pair.rightInfo;
            rightFile = pair.rightFile;
            similarity = pair.similarity;
        } else {
            const target = this.allTargets[this.currentIndex];
            if (!target) return;
            rightInfo = target.headingInfo;
            rightFile = target.file;
            similarity = target.similarity;
            if (this.localHeadingInfo && this.localFile) {
                leftInfo = this.localHeadingInfo;
                leftFile = this.localFile;
            } else {
                const activeFile = this.app.workspace.getActiveFile();
                if (!activeFile) return;
                const cursorHeading = this.pluginRef.getCurrentCursorHeading();
                if (!cursorHeading) return;
                leftInfo = cursorHeading;
                leftFile = activeFile;
            }
        }

        const leftContent = await readFileCached(this.app, leftFile);
        const rightContent = await readFileCached(this.app, rightFile);
        const leftText = DiffEngine.extractHeadingContent(leftContent, leftInfo);
        const rightText = DiffEngine.extractHeadingContent(rightContent, rightInfo);
        // contentStartOffset 把 diff 结果行号对齐回原文，取不到时按 0 处理（仅影响跳转精度）
        const leftOffset = this.pluginRef?.contentStartOffset?.(leftInfo) ?? 0;
        const rightOffset = this.pluginRef?.contentStartOffset?.(rightInfo) ?? 0;

        // O6（2026-10-15）：命中缓存就直接复用，避免来回切对比对时反复跑同一遍 diff
        const ignoreWhitespace = this.pluginRef?.settings?.flatIgnoreWhitespace ?? false;
        const cacheKey = buildDiffCacheKey({
            leftPath: leftFile.path,
            rightPath: rightFile.path,
            leftTitle: leftInfo.original,
            rightTitle: rightInfo.original,
            similarity,
            ignoreWhitespace,
            leftOffset,
            rightOffset,
            leftText,
            rightText,
        });

        let result: DiffResult;
        let summary: DiffSummary;
        const cached = getCachedDiff(cacheKey);
        if (cached) {
            result = cached.result;
            summary = cached.summary;
        } else {
            const computed = DiffEngine.computeDiff(
                leftText,
                rightText,
                leftFile.path,
                rightFile.path,
                leftInfo.original,
                rightInfo.original,
                similarity,
                { ignoreWhitespace },
                leftOffset,
                rightOffset
            );
            result = computed.result;
            summary = computed.summary;
            putCachedDiff(cacheKey, { result, summary });
        }

        this.diffResult = result;
        this.diffSummary = summary;
        this.foldedBlocks.clear();  // 切换对比对时重置折叠状态

        // 更新结构差异横幅（必须放回顶部信息区里，否则折叠时它仍单独露在 diff 上面）
        const existingBanner = this.contentEl.querySelector(".diff-structural-banner");
        if (existingBanner) existingBanner.remove();
        if (result.structuralDiff) {
            const topArea = this.contentEl.querySelector(".diff-top-area");
            const titleBar = this.contentEl.querySelector(".diff-modal-titlebar");
            if (topArea instanceof HTMLElement && titleBar instanceof HTMLElement) {
                this.renderStructuralBanner(topArea, titleBar);
            }
        }

        // 更新统计显示
        const statText = this.contentEl.querySelector(".diff-stat-text");
        if (statText) {
            const parts: string[] = [];
            parts.push(`＋${summary.addedLines} 行`);
            parts.push(`−${summary.removedLines} 行`);
            parts.push(`○${summary.unchangedLines} 行`);
            if (summary.modifiedLines && summary.modifiedLines > 0) {
                parts.push(`~${summary.modifiedLines} 细微差异`);
            }
            if (summary.normalizedSimilarity !== undefined) {
                parts.push(`| 内容相似度: ${(summary.normalizedSimilarity * 100).toFixed(0)}%`);
            }
            statText.textContent = parts.join("  ");
        }

        // 更新头部两侧的文件 / 标题 / 行数
        const leftPath = this.contentEl.querySelector(".diff-info-card-left .diff-card-file");
        const rightPath = this.contentEl.querySelector(".diff-info-card-right .diff-card-file");
        const leftH = this.contentEl.querySelector(".diff-info-card-left .diff-card-heading");
        const rightH = this.contentEl.querySelector(".diff-info-card-right .diff-card-heading");
        const leftCount = this.contentEl.querySelector(".diff-info-card-left .diff-card-count");
        const rightCount = this.contentEl.querySelector(".diff-info-card-right .diff-card-count");
        if (leftPath) {
            leftPath.textContent = result.leftFile;
            leftPath.setAttribute("title", result.leftFile);
        }
        if (rightPath) {
            rightPath.textContent = result.rightFile;
            rightPath.setAttribute("title", result.rightFile);
        }
        if (leftH) leftH.textContent = result.leftHeading;
        if (rightH) rightH.textContent = result.rightHeading;
        if (leftCount) leftCount.textContent = `${summary.totalLeftLines} 行`;
        if (rightCount) rightCount.textContent = `${summary.totalRightLines} 行`;

        // 重复字数进入加载态（异步回填），避免显示上一对的旧数字
        const dupeEl = this.contentEl.querySelector(".diff-body-dupe-count");
        if (dupeEl) {
            dupeEl.textContent = "重复字数：计算中…";
            dupeEl.addClass("diff-body-dupe-loading");
        }

        // 异步刷新各卡片的“正文字数”（基于标题下正文内容，与侧边栏一致）
        void this.refreshCardCounts();

        // 更新相似度徽章（标题 + 字符匹配度，两者都必须跟着切换）
        this.applySimilarityBadges(result.similarity, result.normalizedSimilarity);

        this.renderCurrentView();
    }

    /**
     * 计算并更新卡片的“正文字数”——即该大纲标题下正文内容的字数统计，
     * 采用与侧边栏重复大纲一致的中文特征统计（utils.countChineseChars）。
     * 读取文件为异步操作，故本方法异步执行并就地更新 DOM。
     */
    private async refreshCardCounts(): Promise<void> {
        if (!this.app) return;

        // 左右两侧与 renderCurrentPair 保持一致：优先取当前配对，否则回退到"本地 vs 目标"
        const pair = this.pairs[this.currentIndex];
        let leftInfo = pair?.leftInfo ?? this.localHeadingInfo;
        let leftFile = pair?.leftFile ?? this.localFile;
        let rightInfo = pair?.rightInfo;
        let rightFile = pair?.rightFile;
        if (!pair) {
            if (!leftInfo || !(leftFile instanceof TFile)) {
                const activeFile = this.app.workspace.getActiveFile();
                const cursor = this.pluginRef?.getCurrentCursorHeading();
                if (activeFile instanceof TFile && cursor) {
                    leftInfo = cursor;
                    leftFile = activeFile;
                }
            }
            // 右侧：当前目标的标题
            const target = this.allTargets[this.currentIndex];
            rightInfo = target?.headingInfo;
            rightFile = target?.file;
        }

        const leftCount = this.contentEl.querySelector(".diff-info-card-left .diff-card-count");
        const rightCount = this.contentEl.querySelector(".diff-info-card-right .diff-card-count");
        const dupeCountEl = this.contentEl.querySelector(".diff-body-dupe-count");

        const compute = async (info: HeadingInfo | null | undefined, file: TFile | null | undefined): Promise<{ chars: number; norm: string } | null> => {
            if (!info || !(file instanceof TFile)) return null;
            try {
                const content = await readFileCached(this.app!, file);
                const text = DiffEngine.extractHeadingContent(content, info);
                return {
                    chars: countChineseChars(text),
                    norm: normalizeTextForCompare(text),
                };
            } catch {
                return null;
            }
        };

        // 并发保护：连续点「下一个」时会同时跑多次，把序号记下来，只有最后一次的结果允许写回，
        // 否则慢的那次会把新一对的数字覆盖成旧值。
        const seq = ++this.cardCountSeq;

        const [l, r] = await Promise.all([
            compute(leftInfo, leftFile),
            compute(rightInfo, rightFile),
        ]);
        // 关闭后再写没有意义（contentEl 已清空），且可能写进已销毁的节点
        if (this.disposed || seq !== this.cardCountSeq) return;

        // 「字数」与「行数」是两个维度：初始只写了行数，这里补字数但不覆盖行数
        const withLines = (el: Element | null, chars: number | null): string => {
            const lines = (el as HTMLElement | null)?.dataset?.lines;
            const charText = chars === null ? "— 字" : `${chars} 字`;
            return lines ? `${charText} · ${lines} 行` : charText;
        };
        if (leftCount) leftCount.textContent = withLines(leftCount, l ? l.chars : null);
        if (rightCount) rightCount.textContent = withLines(rightCount, r ? r.chars : null);

        // 重复字数：两侧归一化正文互相匹配的字符总数（与字符匹配度同源）
        let dupe = "—";
        if (l && r) {
            const changes = diffChars(l.norm, r.norm);
            let common = 0;
            for (const p of changes) {
                if (!p.added && !p.removed) common += p.value.length;
            }
            dupe = String(common);
        }
        if (dupeCountEl) {
            dupeCountEl.textContent = `重复字数：${dupe}`;
            dupeCountEl.removeClass("diff-body-dupe-loading");
        }
    }

    /**
     * 绑定 Diff 行点击跳转事件
     * 点击任意行的内容区域 → 打开对应文件并滚动到目标行号
     */
    private bindLineClickHandlers(): void {
        const contentEls = this.contentEl.querySelectorAll(".diff-line-content[data-diff-file-path]");
        contentEls.forEach((el) => {
            const htmlEl = el as HTMLElement;
            // 避免重复绑定
            if (htmlEl.dataset.bound === "true") return;
            htmlEl.dataset.bound = "true";

            const filePath = htmlEl.dataset.diffFilePath;
            const lineStr = htmlEl.dataset.diffLine;
            if (!filePath || !lineStr) return;
            const targetLine = parseInt(lineStr, 10);
            if (isNaN(targetLine)) return;

            const doJump = (e?: Event): void => {
                if (e) { e.stopPropagation(); e.preventDefault(); }
                void this.navigateToLine(filePath, targetLine - 1); // 转为 0-based
            };
            htmlEl.addEventListener("click", doJump);

            // O1（2026-10-14）：仅差异行可键盘到达——可聚焦 + Enter/Space 跳转；
            // 非差异行不抢 tab 焦点，避免几百行逐个 tab。
            const lineEl = htmlEl.closest(".diff-line");
            const isChanged =
                !!lineEl &&
                (lineEl.classList.contains("diff-line-added") ||
                    lineEl.classList.contains("diff-line-removed") ||
                    lineEl.classList.contains("diff-line-modified"));
            if (isChanged) {
                htmlEl.setAttribute("role", "button");
                htmlEl.tabIndex = 0;
                htmlEl.setAttribute("aria-label", `${filePath} 第 ${targetLine} 行，跳转到此`);
                htmlEl.addEventListener("keydown", (e: KeyboardEvent) => {
                    if (e.key === "Enter" || e.key === " ") doJump(e);
                });
            }

            // 添加可点击光标样式
            htmlEl.addClass("diff-line-clickable");
        });
    }

    /**
     * 跳转到指定文件的指定行（0-based）
     */
    private async navigateToLine(filePath: string, line: number): Promise<void> {
        try {
            const abstractFile = this.app.vault.getAbstractFileByPath(filePath);
            if (!(abstractFile instanceof TFile)) {
                new Notice(`无法找到文件：${filePath}`);
                return;
            }

            // 在当前工作区打开文件（或复用已有标签页）
            const leaf = this.app.workspace.getLeaf(false);
            await leaf.openFile(abstractFile, { active: true, eState: { line } });

            // 确保光标定位到目标行
            const view = this.app.workspace.getActiveViewOfType(MarkdownView);
            if (view) {
                // 使用 setTimeout 确保 editor 已就绪
                setTimeout(() => {
                    try {
                        view.editor.setCursor({ line, ch: 0 });
                        view.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
                    } catch (_e) {
                      // scrollIntoView 可能因编辑器状态失败，忽略
                      swallow('diff-modal:silent', _e)
                    }
                }, 150);
            }
        } catch (e) {
            console.warn("Diff anchor navigation failed:", e);
            new Notice(`跳转失败：${filePath}`);
        }
    }

    onClose(): void {
        this.disposed = true;
        // 让在途的字数刷新结果作废（seq 递增后旧请求返回即早退）
        this.cardCountSeq++;
        const { contentEl } = this;
        contentEl.empty();
    }
}

