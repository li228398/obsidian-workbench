import { App, Modal, Notice, TFile, setIcon } from "obsidian";
import { HeadingInfo } from "./types";
import { HeadingIndex } from "./heading-index";
import { escapeHtml, NOTICE_MS, enableListArrowNav } from "./utils";
import { ConfirmModal } from "./confirm-modal";

/** P3-1：转义正则特殊字符并对匹配片段包裹 <mark>，用于搜索命中高亮 */
function escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function highlight(text: string, query: string): string {
    const safe = escapeHtml(text);
    const q = query.trim();
    if (!q) return safe;
    try {
        const re = new RegExp("(" + escapeRegExp(q) + ")", "gi");
        return safe.replace(re, "<mark>$1</mark>");
    } catch {
        return safe;
    }
}

/**
 * 手动大纲搜索模态（缺口 E 的补强）：
 * 用户粘贴/输入一个大纲名，实时查询它是否在库内重复/相似，
 * 列出命中的文件路径 + 行号，可点击跳转到原文档。
 * 不依赖编辑器可见性，比被动高亮更主动可控。
 */
export class HeadingSearchModal extends Modal {
    private index: HeadingIndex;
    private onIgnore?: (info: HeadingInfo) => Promise<void>;
    private enableBodyCheck: boolean = true;
    private inputEl!: HTMLTextAreaElement;
    private resultEl!: HTMLDivElement;
    private debounceTimer: number | null = null;
    /** 统一搜索壳切页签时带入的输入，独立打开时为空。 */
    private initialQuery = "";

    constructor(
        app: App,
        index: HeadingIndex,
        onIgnore?: (info: HeadingInfo) => Promise<void>,
        enableBodyCheck: boolean = true
    ) {
        super(app);
        this.index = index;
        this.onIgnore = onIgnore;
        this.enableBodyCheck = enableBodyCheck;
    }

    /** 统一搜索壳调用：把查重面板渲到外部容器，不打开独立 Modal。 */
    setInitialQuery(q: string): void {
        this.initialQuery = q;
    }

    renderInto(container: HTMLElement): void {
        const contentEl = container;
        this.modalEl.addClass("hd-modal-root");
        contentEl.empty();
        contentEl.addClass("heading-search-modal");
        // ↑↓ 在搜索结果之间移动焦点
        enableListArrowNav(contentEl);

        contentEl.createEl("h3", { text: "搜索大纲是否重复", cls: "heading-search-title" });
        contentEl.createEl("p", {
            text: "粘贴或输入一个大纲标题，实时查询库内是否已收录 / 重复 / 相似。",
            cls: "heading-search-hint",
        });

        this.inputEl = contentEl.createEl("textarea", {
            cls: "heading-search-input",
            placeholder: "在此粘贴或输入大纲标题，例如：人民网评：xxx",
        }) as HTMLTextAreaElement;

        this.resultEl = contentEl.createEl("div", { cls: "heading-search-result" });

        if (this.initialQuery) {
            this.inputEl.value = this.initialQuery;
            this.runSearch();
        }

        this.inputEl.addEventListener("input", () => this.scheduleSearch());
        // 粘贴后自动触发（textarea 的 input 事件已覆盖，这里确保焦点）
        this.inputEl.addEventListener("paste", () => {
            // 延迟一帧，等粘贴内容进入文本框
            setTimeout(() => this.scheduleSearch(), 0);
        });
        // #4 搜索增强：回车跳转到首个命中（多行时跳第一个标题的首个命中）
        this.inputEl.addEventListener("keydown", (ev) => {
            if (ev.key === "Enter" && !ev.shiftKey) {
                ev.preventDefault();
                this.jumpToFirstHit();
            }
        });

        // 自动聚焦
        setTimeout(() => this.inputEl.focus(), 30);
        this.renderEmpty();
    }

    onOpen(): void {
        this.renderInto(this.contentEl);
    }

    /** 统一搜索壳切页签时停掉旧面板的防抖定时器，避免旧结果写进新容器。 */
    cleanup(): void {
        if (this.debounceTimer !== null) {
            window.clearTimeout(this.debounceTimer);
            this.debounceTimer = null;
        }
    }

    onClose(): void {
        this.cleanup();
        this.contentEl.empty();
    }

    private scheduleSearch(): void {
        if (this.debounceTimer !== null) window.clearTimeout(this.debounceTimer);
        this.debounceTimer = window.setTimeout(() => this.runSearch(), 150);
    }

    private renderEmpty(): void {
        this.resultEl.empty();
        this.resultEl.createEl("p", {
            text: "输入后自动显示结果。",
            cls: "heading-search-muted",
        });
    }

    private runSearch(): void {
        const raw = this.inputEl.value.trim();
        this.resultEl.empty();

        if (!raw) {
            this.renderEmpty();
            return;
        }
        if (!this.index.isReady()) {
            this.resultEl.createEl("p", {
                text: "索引尚未就绪，请稍候…",
                cls: "heading-search-muted",
            });
            return;
        }

        // 支持多行：每行一个标题分别查
        const titles = raw
            .split(/\r?\n/)
            .map((t) => t.trim())
            .filter((t) => t.length > 0);

        if (titles.length === 0) {
            this.renderEmpty();
            return;
        }

        if (titles.length === 1) {
            this.renderSingle(titles[0]);
        } else {
            this.renderMulti(titles);
        }
    }

    private async renderSingle(title: string): Promise<void> {
        const { kind, hits } = this.index.searchTitle(title);

        if (kind && hits.length > 0) {
            const label =
                kind === "exact" ? "完全重复"
                : kind === "similar" ? "相似"
                : kind === "alias" ? "匹配(别名桥接)"
                : "包含匹配(子串)";
            // 状态条图标化：语义靠图标 + 底色区分（包含匹配是弱命中，用 circle-dot）
            const isSoft = kind === "substring";
            const banner = this.resultEl.createDiv({
                cls: `heading-search-found${isSoft ? " is-soft" : ""}`,
            });
            const bannerIcon = banner.createSpan({ cls: "heading-search-found-icon" });
            setIcon(bannerIcon, isSoft ? "circle-dot" : "circle-check");
            banner.createSpan({
                cls: "heading-search-found-text",
                text: `${isSoft ? "库内包含匹配" : "库内已收录"} · ${label}（共 ${hits.length} 处）`,
            });
            // #4 搜索增强：复制全部命中路径
            this.appendCopyAllButton(hits);
            this.renderHitList(hits);
            // S7 正文级查重：标题不同但正文相同
            if (this.enableBodyCheck) {
                await this.renderBodyDuplicates(hits[0].coreTitle);
            }
            return;
        }

        // 明确未命中
        const clean = this.resultEl.createDiv({ cls: "heading-search-clean" });
        const cleanIcon = clean.createSpan({ cls: "heading-search-clean-icon" });
        setIcon(cleanIcon, "circle-check");
        clean.createSpan({
            text: `库内无重复：未发现与「${title}」相同/相似的标题。`,
        });
        this.resultEl.createEl("p", {
            text: "提示：若你认为应该命中，可能被「忽略标题（正则）」或「忽略短标题」排除，或被归一化差异影响（可开启设置中的「别名桥接匹配」）。",
            cls: "heading-search-muted",
        });
    }

    private renderMulti(titles: string[]): void {
        const summary = this.resultEl.createEl("div", { cls: "heading-search-found" });
        let foundCount = 0;
        const detail: { title: string; kind: string; hits: HeadingInfo[] }[] = [];
        for (const t of titles) {
            const { kind, hits } = this.index.searchTitle(t);
            if (kind && hits.length > 0) {
                foundCount++;
                detail.push({ title: t, kind, hits });
            } else {
                detail.push({ title: t, kind: "", hits: [] });
            }
        }
        summary.setText(
            `共 ${titles.length} 个标题，其中 ${foundCount} 个在库内已收录。逐条明细如下：`
        );

        for (const d of detail) {
            const block = this.resultEl.createEl("div", { cls: "heading-search-multi-item" });
            if (d.hits.length > 0) {
                const label =
                    d.kind === "exact" ? "完全重复"
                    : d.kind === "similar" ? "相似"
                    : d.kind === "alias" ? "匹配(别名桥接)"
                    : "包含匹配(子串)";
                const sub = block.createDiv({ cls: "heading-search-found-sub" });
                const subIcon = sub.createSpan({ cls: "heading-search-found-icon" });
                setIcon(subIcon, "circle-check");
                sub.createSpan({ text: `《${d.title}》· ${label} · ${d.hits.length} 处` });
                this.renderHitList(d.hits, block);
            } else {
                const sub = block.createDiv({ cls: "heading-search-clean-sub" });
                const subIcon = sub.createSpan({ cls: "heading-search-clean-icon" });
                setIcon(subIcon, "circle-check");
                sub.createSpan({ text: `《${d.title}》· 库内无重复` });
            }
        }
    }

    /**
     * 2026-11-24：命中行改为「文档分组 → 每组逐条大纲标题」。
     * 旧版一行只显示文件名 + 一长串行号，用户看着像"搜出来的是文档而不是大纲名称"。
     * 现在每条命中都显示 H{n} + 标题原文，文件名退为分组头，按钮各归其位：
     * 组头右侧只放「复制路径」，每条标题右侧才放「忽略」。
     */
    private renderHitList(hits: HeadingInfo[], container: HTMLElement = this.resultEl): void {
        const list = container.createEl("ul", { cls: "heading-search-hit-list" });
        const byFile = new Map<string, HeadingInfo[]>();
        for (const h of hits) {
            const arr = byFile.get(h.filePath) ?? [];
            arr.push(h);
            byFile.set(h.filePath, arr);
        }
        // 用当前输入词作为高亮查询（取第一行作为近似）
        const query = this.inputEl?.value.trim().split(/\r?\n/)[0]?.trim() ?? "";
        for (const [filePath, infos] of byFile) {
            const li = list.createEl("li", { cls: "heading-search-hit-item" });
            const top = li.createDiv({ cls: "heading-search-hit-top" });
            top.createSpan({
                text: filePath.split("/").pop() ?? filePath,
                cls: "heading-search-hit-file",
                attr: { title: filePath },
            });
            top.createSpan({
                text: `${infos.length} 处`,
                cls: "heading-search-hit-count",
            });
            const actions = top.createSpan({ cls: "heading-search-actions" });
            const copyBtn = actions.createEl("button", {
                text: "复制路径",
                cls: "heading-search-btn",
            });
            copyBtn.addEventListener("click", async () => {
                try {
                    await navigator.clipboard.writeText(
                        infos.map((i) => `${filePath}#第${i.position.startLine + 1}行`).join("\n")
                    );
                    new Notice("已复制该文档全部命中位置。", NOTICE_MS.normal);
                } catch {
                    new Notice("复制失败。", NOTICE_MS.normal);
                }
            });

            const rows = li.createDiv({ cls: "heading-search-hit-headings" });
            for (const info of infos) {
                const row = rows.createDiv({ cls: "heading-search-hit-row" });
                const link = row.createEl("a", {
                    cls: "heading-search-hit-link",
                    href: "#",
                });
                const title = info.original || info.coreTitle;
                link.innerHTML =
                    `<span class="heading-search-hit-level">H${escapeHtml(String(info.level))}</span>` +
                    highlight(`《${title}》`, query) +
                    `<span class="heading-search-hit-line">第 ${info.position.startLine + 1} 行</span>` +
                    (info.from === "frontmatter"
                        ? '<span class="heading-search-badge">frontmatter</span>'
                        : "");
                link.addEventListener("click", (ev) => {
                    ev.preventDefault();
                    this.jumpTo(filePath, info.position.startLine);
                });
                if (this.onIgnore) {
                    const ignoreBtn = row.createEl("button", {
                        text: "忽略",
                        cls: "heading-search-btn heading-search-btn-warn",
                        attr: { title: `忽略《${title}》` },
                    });
                    ignoreBtn.addEventListener("click", () => {
                        const target: HeadingInfo = { ...info };
                        // 忽略会写入长期忽略列表，误点后需到设置里手动恢复 → 加二次确认
                        new ConfirmModal(
                            this.app,
                            "忽略标题",
                            `将忽略《${target.original}》，之后不再参与重复检测。可在「设置 → 已忽略标题」中恢复。`,
                            "确认忽略",
                            true,
                            async () => {
                                await this.onIgnore!(target);
                                new Notice(`已忽略《${target.original}》。`, NOTICE_MS.normal);
                                this.scheduleSearch();
                            }
                        ).open();
                    });
                }
            }
        }
    }

    /** S7 正文级查重：渲染"标题不同但正文相同"的摘录组 */
    private async renderBodyDuplicates(coreTitle: string): Promise<void> {
        let groups: HeadingInfo[][];
        try {
            groups = await this.index.getBodyDuplicateAnalysis(coreTitle);
        } catch {
            return;
        }
        if (!groups || groups.length === 0) return;

        const wrap = this.resultEl.createEl("div", { cls: "heading-search-body-dup" });
        const dupTitle = wrap.createDiv({ cls: "heading-search-body-dup-title" });
        const dupIcon = dupTitle.createSpan({ cls: "heading-search-body-dup-icon" });
        setIcon(dupIcon, "copy");
        dupTitle.createSpan({
            text: `正文级重复：以下标题「标题不同、但正文内容高度一致」（共 ${groups.length} 组）`,
        });
        for (const g of groups) {
            const gEl = wrap.createEl("div", { cls: "heading-search-body-dup-group" });
            const titles = [...new Set(g.map((i) => i.coreTitle))];
            gEl.createEl("div", {
                text: `${titles.map((t) => `《${t}》`).join(" / ")}（${g.length} 处）`,
                cls: "heading-search-body-dup-head",
            });
            for (const info of g) {
                const li = gEl.createEl("div", { cls: "heading-search-body-dup-item" });
                const title = info.original || info.coreTitle;
                const file = info.filePath.split("/").pop() ?? info.filePath;
                const link = li.createEl("a", {
                    cls: "heading-search-hit-link",
                    href: "#",
                    text: `《${title}》 · ${file}（第 ${info.position.startLine + 1} 行）`,
                });
                link.addEventListener("click", (ev) => {
                    ev.preventDefault();
                    this.jumpTo(info.filePath, info.position.startLine);
                });
            }
        }
    }

    /** #4 搜索增强：复制全部命中路径（单标题命中时显示） */
    private appendCopyAllButton(hits: HeadingInfo[]): void {
        const btn = this.resultEl.createEl("button", {
            text: "复制全部路径",
            cls: "heading-search-btn heading-search-copy-all",
        });
        btn.addEventListener("click", async () => {
            try {
                await navigator.clipboard.writeText(
                    hits.map((h) => `${h.filePath}#第${h.position.startLine + 1}行`).join("\n")
                );
                new Notice("已复制全部路径到剪贴板。", NOTICE_MS.normal);
            } catch {
                new Notice("复制失败。", NOTICE_MS.normal);
            }
        });
    }

    /** #4 搜索增强：回车跳转到首个命中（多行时取第一个标题的首个命中） */
    private jumpToFirstHit(): void {
        const raw = this.inputEl.value.trim();
        if (!raw) return;
        const titles = raw
            .split(/\r?\n/)
            .map((t) => t.trim())
            .filter((t) => t.length > 0);
        for (const t of titles) {
            const { hits } = this.index.searchTitle(t);
            if (hits.length > 0) {
                this.jumpTo(hits[0].filePath, hits[0].position.startLine);
                return;
            }
        }
        new Notice("没有可跳转的命中。", NOTICE_MS.normal);
    }

    private jumpTo(filePath: string, line: number): void {
        const file = this.app.vault.getAbstractFileByPath(filePath);
        if (!(file instanceof TFile)) {
            new Notice(`找不到文件: ${filePath}`);
            return;
        }
        const leaf = this.app.workspace.getLeaf(true);
        leaf.openFile(file).then(() => {
            const view = leaf.view;
            // 跳转到对应行（MarkdownView 才有 editor）
            const anyView = view as unknown as { editor?: { setCursor: (p: { line: number; ch: number }) => void; scrollIntoView: (r: unknown, c?: boolean) => void } };
            if (anyView.editor) {
                anyView.editor.setCursor({ line, ch: 0 });
                anyView.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
            }
            this.close();
        });
    }
}
