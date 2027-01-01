/**
 * 快速大纲搜索 · 运行时层（索引 + 模态）
 *
 * 交互取舍（2026-11-21）：做成**模态**而不是新视图——用户"赶时间，打开就能直接用"，
 * 命令一键弹出后输入框已聚焦、原生 Esc 关闭，不占用工作区标签。
 *
 * 性能取舍：索引来自 metadataCache.headings（已在内存），首次打开构建一次、之后复用；
 * 输入 45ms 防抖 + 200 条上限；字数只对当前可见命中按文件惰性读取，读到即缓存。
 *
 * 2027-01-02（1.1.6）：自 legacy 03 迁回合一版，去掉旧 design/kit 依赖，
 * 改走统一模态外壳（applyModalLanguage）与 --wb-* 语义令牌。
 */

import { App, Modal, Notice, TFile, setIcon, type EventRef } from "obsidian";
import { formatWordCount } from "./word-count-core.ts";
import { enableListArrowNav, makeKeyboardActivatable, NOTICE_MS } from "./utils.ts";
import {
    buildQuickHeadings,
    MAX_QUICK_RESULTS,
    parseQuickQuery,
    searchQuickHeadings,
    sectionWordCount,
    splitHighlight,
    type QuickHeading,
} from "./quick-outline-search-core.ts";
import { applyModalLanguage } from "../../../../core/ui/modal-language.ts";

/** 全库大纲的轻量内存索引；与查重索引解耦，故不受等级/短标题/忽略规则影响。 */
export class QuickOutlineIndex {
    private entries: QuickHeading[] | null = null;
    private byFile: Map<string, QuickHeading[]> = new Map();

    constructor(
        private readonly app: App,
        registerEvent: (ref: EventRef) => void
    ) {
        registerEvent(app.metadataCache.on("changed", () => this.invalidate()));
        registerEvent(app.vault.on("create", () => this.invalidate()));
        registerEvent(app.vault.on("rename", () => this.invalidate()));
        registerEvent(app.vault.on("delete", () => this.invalidate()));
    }

    invalidate(): void {
        this.entries = null;
        this.byFile.clear();
    }

    get size(): number {
        return this.ensure().length;
    }

    ensure(): QuickHeading[] {
        if (this.entries) return this.entries;

        const sources = [];
        for (const file of this.app.vault.getMarkdownFiles()) {
            const headings = this.app.metadataCache.getFileCache(file)?.headings;
            if (!headings || headings.length === 0) continue;
            sources.push({
                filePath: file.path,
                headings: headings.map((h) => ({
                    heading: h.heading,
                    level: h.level,
                    line: h.position.start.line,
                })),
            });
        }

        this.entries = buildQuickHeadings(sources);
        this.byFile.clear();
        for (const h of this.entries) {
            const arr = this.byFile.get(h.filePath) ?? [];
            arr.push(h);
            this.byFile.set(h.filePath, arr);
        }
        return this.entries;
    }

    headingsInFile(filePath: string): QuickHeading[] {
        this.ensure();
        return this.byFile.get(filePath) ?? [];
    }
}

/** 老写法要求 row 有 role=button；这里集中生成键，避免两处字符串拼法漂移。 */
const rowKey = (filePath: string, line: number): string => `${filePath}${line}`;

export class QuickOutlineSearchModal extends Modal {
    private inputEl!: HTMLInputElement;
    private listEl!: HTMLDivElement;
    private statusEl!: HTMLSpanElement;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private generation = 0;
    /** 预留：统一搜索壳切页签时带入的输入，独立打开时为空。 */
    private initialQuery = "";
    private readonly wordCache = new Map<string, Map<number, number>>();
    private readonly wordElByHit = new Map<string, HTMLElement>();

    constructor(app: App, private readonly index: QuickOutlineIndex) {
        super(app);
        this.modalEl.addClass("hdd-qs-modal");
    }

    setInitialQuery(q: string): void {
        this.initialQuery = q;
    }

    /** 统一搜索壳调用：把快速查找面板渲到外部容器，不打开独立 Modal。 */
    renderInto(container: HTMLElement): void {
        container.empty();
        container.addClass("hdd-qs-root");
        enableListArrowNav(container);

        const head = container.createDiv({ cls: "hdd-qs-head" });
        head.createSpan({
            text: "输入即搜 · ↑↓ 选择 · Enter 跳转 · Esc 关闭",
            cls: "hdd-qs-hint",
        });
        this.statusEl = head.createSpan({ cls: "hdd-qs-status" });
        this.setStatus(`全库 ${this.index.size} 条大纲`);

        // 搜索框前置图标：单行输入没有标题栏兜底，靠图标锚定可输入区
        const searchBox = container.createDiv({ cls: "hdd-qs-searchbox" });
        const searchIcon = searchBox.createSpan({ cls: "hdd-qs-searchicon" });
        setIcon(searchIcon, "search");
        this.inputEl = searchBox.createEl("input", {
            type: "text",
            cls: "hdd-qs-input",
            placeholder: "输入大纲名称，或文件名片段…",
        }) as HTMLInputElement;
        this.inputEl.setAttribute("aria-label", "搜索大纲名称或文件名");
        this.listEl = container.createDiv({ cls: "hdd-qs-list" });

        if (this.initialQuery) {
            this.inputEl.value = this.initialQuery;
            this.run();
        } else {
            this.renderEmpty();
        }

        this.inputEl.addEventListener("input", () => this.schedule());
        this.inputEl.addEventListener("keydown", (ev) => {
            if (ev.key !== "Enter" || ev.isComposing) return;
            ev.preventDefault();
            const active = document.activeElement as HTMLElement | null;
            const onRow = active && this.listEl.contains(active) && active.classList.contains("hdd-qs-item");
            const target = onRow
                ? active
                : this.listEl.querySelector<HTMLElement>(".hdd-qs-item");
            target?.click();
        });

        window.setTimeout(() => this.inputEl.focus(), 0);
    }

    onOpen(): void {
        this.titleEl.setText("快速搜索大纲");
        applyModalLanguage(this, { size: "lg" });
        this.modalEl.addClass("hdd-qs-modal");
        this.renderInto(this.contentEl);
    }

    /** 统一搜索壳切页签时停掉旧面板的防抖与异步字数回填。 */
    cleanup(): void {
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        this.generation++;
        this.wordElByHit.clear();
    }

    onClose(): void {
        this.cleanup();
        this.contentEl.empty();
    }

    private setStatus(text: string): void {
        this.statusEl.setText(text);
    }

    private schedule(): void {
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = setTimeout(() => {
            this.timer = null;
            this.run();
        }, 45);
    }

    private run(): void {
        const query = parseQuickQuery(this.inputEl.value);
        this.generation++;
        const gen = this.generation;

        if (!query.tokens.length) {
            this.setStatus(`全库 ${this.index.size} 条大纲`);
            this.renderEmpty();
            return;
        }

        const started = performance.now();
        const hits = searchQuickHeadings(this.index.ensure(), query, MAX_QUICK_RESULTS);
        const elapsed = Math.max(1, Math.round(performance.now() - started));
        this.setStatus(hits.length ? `命中 ${hits.length} 条 · ${elapsed}ms` : "无命中");
        this.renderHits(hits, query);
        void this.fillWordCounts(hits, gen);
    }

    private renderEmpty(): void {
        this.listEl.empty();
        this.wordElByHit.clear();
        const empty = this.listEl.createDiv({ cls: "hdd-qs-empty" });
        empty.createSpan({
            text: "输入关键词，立即在全库大纲中筛选。",
            cls: "hdd-qs-empty-main",
        });
        empty.createSpan({
            text: `索引 ${this.index.size} 条，含全部 H1–H6，不受查重等级过滤影响。`,
            cls: "hdd-qs-empty-sub",
        });
    }

    private renderHits(hits: QuickHeading[], query: ReturnType<typeof parseQuickQuery>): void {
        this.listEl.empty();
        this.wordElByHit.clear();

        if (hits.length === 0) {
            const empty = this.listEl.createDiv({ cls: "hdd-qs-empty" });
            empty.createSpan({
                text: `没有命中「${query.raw}」，换个关键词试试。`,
                cls: "hdd-qs-empty-main",
            });
            return;
        }

        for (const h of hits) {
            const row = this.listEl.createDiv({ cls: "hdd-qs-item" });
            makeKeyboardActivatable(
                row,
                `跳转到《${h.original}》，${h.filePath} 第 ${h.startLine + 1} 行`
            );
            row.dataset.filePath = h.filePath;
            row.dataset.startLine = String(h.startLine);

            // 第一行：等级徽标 + 大纲名称（命中词高亮）
            const top = row.createDiv({ cls: "hdd-qs-top" });
            const badgeEl = top.createSpan({ cls: "hdd-qs-badge" });
            badgeEl.setText(`H${h.level}`);
            badgeEl.setAttribute("data-tone", "faint");
            const name = top.createSpan({ cls: "hdd-qs-name" });
            for (const part of splitHighlight(h.original, query.rawTokens)) {
                if (part.hit) name.createEl("mark", { text: part.text });
                else name.appendText(part.text);
            }

            // 第二行：来源文件 + 字数（字数惰性填充，先给占位）
            const bottom = row.createDiv({ cls: "hdd-qs-bottom" });
            const fileEl = bottom.createSpan({
                text: h.filePath.split("/").pop() ?? h.filePath,
                cls: "hdd-qs-file",
            });
            fileEl.setAttribute("title", h.filePath);
            bottom.createSpan({ text: "·", cls: "hdd-qs-sep" });
            const cached = this.wordCache.get(h.filePath)?.get(h.startLine);
            const wordEl = bottom.createSpan({
                text: cached === undefined ? "字数…" : this.wordLabel(cached),
                cls: "hdd-qs-words",
            });
            this.wordElByHit.set(rowKey(h.filePath, h.startLine), wordEl);

            row.addEventListener("click", () => this.jump(h));
        }

        if (hits.length === MAX_QUICK_RESULTS) {
            this.listEl.createDiv({
                cls: "hdd-qs-more",
                text: `只显示前 ${MAX_QUICK_RESULTS} 条，继续输入可缩小范围。`,
            });
        }
    }

    private wordLabel(n: number): string {
        return n > 0 ? formatWordCount(n) : "0 字";
    }

    /** 字数只按文件读一次正文；同文件其余标题顺手算好，后续输入直接命中缓存。 */
    private async fillWordCounts(hits: QuickHeading[], gen: number): Promise<void> {
        const files = new Set(hits.map((h) => h.filePath));
        for (const filePath of files) {
            if (this.wordCache.has(filePath)) {
                if (gen !== this.generation) return;
                this.applyWordCounts(filePath, hits);
                continue;
            }

            const file = this.app.vault.getAbstractFileByPath(filePath);
            if (!(file instanceof TFile)) continue;
            try {
                const lines = (await this.app.vault.cachedRead(file)).split(/\r?\n/);
                const counts = new Map<number, number>();
                for (const h of this.index.headingsInFile(filePath)) {
                    counts.set(h.startLine, sectionWordCount(lines, h.startLine, h.endLine));
                }
                this.wordCache.set(filePath, counts);
            } catch {
                continue;
            }

            if (gen !== this.generation) return;
            this.applyWordCounts(filePath, hits);
        }
    }

    private applyWordCounts(filePath: string, hits: QuickHeading[]): void {
        const counts = this.wordCache.get(filePath);
        if (!counts) return;
        for (const h of hits) {
            if (h.filePath !== filePath) continue;
            const el = this.wordElByHit.get(rowKey(filePath, h.startLine));
            const n = counts.get(h.startLine);
            if (el && n !== undefined) el.setText(this.wordLabel(n));
        }
    }

    private jump(h: QuickHeading): void {
        const file = this.app.vault.getAbstractFileByPath(h.filePath);
        if (!(file instanceof TFile)) {
            new Notice(`找不到文件：${h.filePath}`, NOTICE_MS.normal);
            return;
        }
        const leaf = this.app.workspace.getLeaf(true);
        void leaf.openFile(file).then(() => {
            const view = leaf.view as unknown as {
                editor?: {
                    setCursor: (p: { line: number; ch: number }) => void;
                    scrollIntoView: (r: unknown, c?: boolean) => void;
                };
            };
            if (view.editor) {
                view.editor.setCursor({ line: h.startLine, ch: 0 });
                view.editor.scrollIntoView(
                    { from: { line: h.startLine, ch: 0 }, to: { line: h.startLine, ch: 0 } },
                    true
                );
            }
            this.close();
        });
    }
}
