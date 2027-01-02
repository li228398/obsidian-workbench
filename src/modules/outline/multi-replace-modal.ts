import { App, Modal, Notice, TFile } from "obsidian";
import {
    ReplaceOptions,
    parseExclusions,
    buildFindRegex,
    buildProtectContext,
    countMatches,
    collectHitGroups,
    applyReplace,
    CLEANUP_PRESETS,
    prefilterFor,
    type HitGroupsResult,
    type HitLineGroup,
    type HitMark,
} from "./ports/03/replace-core.ts";
import { enableListArrowNav, NOTICE_MS } from "./ports/03/utils.ts";
import { ConfirmModal } from "./ports/03/confirm-modal.ts";
import { backupFile } from "./ports/03/backup-store.ts";
import { swallow } from "./ports/03/swallow.ts";
import { applyModalLanguage } from "../../core/ui/modal-language.ts";

/** 单个文件的扫描结果 */
interface FileHit {
    file: TFile;
    /** 命中总数 */
    total: number;
    /** 其中可替换（未受保护）的数量 */
    replaceable: number;
    /** 受保护被跳过的数量 */
    protectedCount: number;
    /** 是否勾选参与替换（文件级） */
    selected: boolean;
    /**
     * 被逐行取消的行号（1-based，与 collectHitGroups 的 lineNo 对齐）。
     * 二级页里可以逐行勾选，取消的行在执行时保持原文不动 —— 这样"这个文件只改其中两处"
     * 不必再拆成"整个文件全改"或"整个文件不改"。
     */
    excludedLines: Set<number>;
}

/**
 * 跨文件批量替换。
 *
 * 与「文档内替换」(DocReplaceModal) 的关系：
 * - 查找 / 保护判定 / 替换**全部复用 `replace-core`**，两处行为严格一致，
 *   不会出现「单文件保护了、跨文件却漏掉」的漂移；
 * - 差异只在「作用范围」与「先干跑再执行」这两点。
 *
 * 安全设计（批量改写笔记，必须层层兜底）：
 * 1. **默认干跑**：先扫描出每个文件的命中数 / 受保护数，不写任何文件；
 * 2. **逐文件勾选**：不想动的文件可单独取消；
 * 3. **二次确认**：执行前用 ConfirmModal 确认影响范围；
 * 4. **可撤销**：写入前保存原文，执行后可用「撤销本次替换」整批回滚。
 */
export class MultiFileReplaceModal extends Modal {
    private defaultExclusions: string;
    private findInput!: HTMLInputElement;
    private replaceInput!: HTMLInputElement;
    private excludeInput!: HTMLTextAreaElement;
    private regexChk!: HTMLInputElement;
    private calloutChk!: HTMLInputElement;
    private propChk!: HTMLInputElement;
    private blockChk!: HTMLInputElement;
    private scopeSel!: HTMLSelectElement;
    private summaryEl!: HTMLElement;
    private listEl!: HTMLElement;
    private scanBtn!: HTMLButtonElement;
    private execBtn!: HTMLButtonElement;
    private undoBtn!: HTMLButtonElement;

    private hits: FileHit[] = [];
    /** 本次执行前的原文，用于撤销 */
    private backups: Map<string, string> = new Map();

    /**
     * 二级页（2026-10-25）：当前正在看明细的文件；null = 停在文件列表。
     * 用「点文件进二级页」而不是原地展开 —— 展开要把所有文件的命中上下文都算出来并塞进
     * DOM（本例 1184 处），列表会又长又卡；二级页一次只读一个文件，滚动位置也保得住。
     */
    private detail: FileHit | null = null;
    /** 二级页读取序号：连点不同文件时，丢掉过期的异步渲染结果 */
    private detailSeq = 0;
    /** 进二级页前的列表滚动位置（返回时恢复） */
    private listScrollTop = 0;

    constructor(app: App, defaultExclusions: string) {
        super(app);
        this.defaultExclusions = defaultExclusions;
    }

    onOpen(): void {
        const { contentEl, titleEl } = this;
        titleEl.setText("跨文件批量替换");
        this.modalEl.addClass("multi-replace-modal", "hd-modal-root", "doc-replace-modal");
        applyModalLanguage(this, { size: "lg" });
        contentEl.empty();
        enableListArrowNav(contentEl);

        contentEl.createEl("p", {
            text: "先「扫描（干跑）」查看每个文件的命中与保护情况，勾选确认后才真正写入。执行后可用「撤销本次替换」整批回滚。点任意文件行可进去看这个文件里的逐处明细（含被跳过的原因）。",
            cls: "multi-replace-hint",
        });

        const mkRow = (label: string): HTMLElement => {
            const row = contentEl.createDiv({ cls: "doc-replace-row" });
            row.createEl("label", { text: label, cls: "doc-replace-label" });
            return row;
        };

        const scopeRow = mkRow("范围");
        this.scopeSel = scopeRow.createEl("select", { cls: "doc-replace-input" });
        this.scopeSel.createEl("option", {
            value: "folder",
            text: "当前文件所在文件夹（含子文件夹）",
        });
        this.scopeSel.createEl("option", { value: "vault", text: "整个库" });

        this.findInput = mkRow("查找").createEl("input", {
            type: "text",
            cls: "doc-replace-input",
        });
        this.findInput.placeholder = "如 [插图] 或 正则 \\[[0-9]+\\]";

        this.replaceInput = mkRow("替换为").createEl("input", {
            type: "text",
            cls: "doc-replace-input",
        });
        this.replaceInput.placeholder = "留空 = 删除";

        this.excludeInput = mkRow("排除（保护）").createEl("textarea", {
            cls: "doc-replace-textarea",
        }) as HTMLTextAreaElement;
        this.excludeInput.value = this.defaultExclusions;

        const optRow = contentEl.createDiv({ cls: "doc-replace-options" });
        this.regexChk = optRow.createEl("input", { type: "checkbox" });
        optRow.createEl("span", { text: "正则模式" });
        this.calloutChk = optRow.createEl("input", { type: "checkbox" });
        this.calloutChk.checked = true;
        optRow.createEl("span", { text: "保护 callout（[!...]）" });
        this.propChk = optRow.createEl("input", { type: "checkbox" });
        this.propChk.checked = true;
        optRow.createEl("span", { text: "保护笔记属性（frontmatter）" });
        this.blockChk = optRow.createEl("input", { type: "checkbox" });
        this.blockChk.checked = true;
        optRow.createEl("span", { text: "保护高亮块（整块含锚点）" });

        // 快捷清理预设：填入后需点「扫描（干跑）」查看各文件命中情况
        const presetRow = contentEl.createDiv({ cls: "doc-replace-presets" });
        presetRow.createSpan({ cls: "doc-replace-presets-label", text: "快捷清理：" });
        for (const p of CLEANUP_PRESETS) {
            const btn = presetRow.createEl("button", {
                cls: "doc-replace-preset-btn",
                text: p.label,
            });
            btn.title = p.title;
            btn.addEventListener("click", () => {
                this.regexChk.checked = true;
                this.findInput.value = p.find;
                this.replaceInput.value = p.replacement;
                new Notice(`已填入「${p.label}」，点「扫描（干跑）」查看各文件命中情况`);
            });
        }

        const btnRow = contentEl.createDiv({ cls: "doc-replace-buttons" });
        this.scanBtn = btnRow.createEl("button", { text: "扫描（干跑）", cls: "mod-cta" });
        this.execBtn = btnRow.createEl("button", { text: "执行替换" });
        this.execBtn.disabled = true;
        this.undoBtn = btnRow.createEl("button", { text: "撤销本次替换" });
        this.undoBtn.hidden = true;
        const closeBtn = btnRow.createEl("button", { text: "关闭" });

        this.summaryEl = contentEl.createEl("p", { cls: "doc-replace-preview" });
        this.listEl = contentEl.createDiv({ cls: "multi-replace-list" });

        this.scanBtn.addEventListener("click", () => void this.scan());
        this.execBtn.addEventListener("click", () => void this.execute());
        this.undoBtn.addEventListener("click", () => void this.undo());
        closeBtn.addEventListener("click", () => this.close());

        setTimeout(() => this.findInput.focus(), 30);
    }

    onClose(): void {
        this.contentEl.empty();
    }

    private currentOptions(): ReplaceOptions {
        return {
            find: this.findInput.value,
            replacement: this.replaceInput.value,
            regexMode: this.regexChk.checked,
            exclusions: this.excludeInput.value,
            protectCallout: this.calloutChk.checked,
            protectFrontmatter: this.propChk.checked,
            protectBlocks: this.blockChk.checked,
        };
    }

    /** 解析当前范围对应的 Markdown 文件列表 */
    private resolveScope(): TFile[] {
        const all = this.app.vault.getMarkdownFiles();
        if (this.scopeSel.value === "vault") return all;
        const active = this.app.workspace.getActiveFile();
        if (!active || !active.parent) return all; // 无当前文件时退回全库
        const parentPath = active.parent.path;
        const prefix = parentPath === "/" ? "" : parentPath + "/";
        return all.filter((f) => f.path.startsWith(prefix));
    }

    /** 干跑：只统计，不写任何文件 */
    private async scan(): Promise<void> {
        const opts = this.currentOptions();
        const rules = parseExclusions(opts.exclusions, opts.protectCallout);
        const { re, error } = buildFindRegex(opts, rules);
        if (!re) {
            new Notice(error ?? "请填写查找内容");
            return;
        }
        const files = this.resolveScope();
        if (files.length === 0) {
            new Notice("范围内没有 Markdown 文件");
            return;
        }

        this.scanBtn.disabled = true;
        this.scanBtn.setText("扫描中…");
        this.hits = [];
        // 结果要重算了 → 二级页里的旧明细必然过期，退回列表
        this.detail = null;
        this.detailSeq++;
        // 必要条件预筛字面量（正则模式靠预设提供，如链接清理用 "http"）
        const prefilter = prefilterFor(opts);
        try {
            let done = 0;
            for (const file of files) {
                done++;
                // 大库（上千文件 / 千万字）扫描要数秒，给出进度避免用户以为卡死
                if (done % 25 === 0 || done === files.length) {
                    this.scanBtn.setText(`扫描中… ${done}/${files.length}`);
                }
                let content: string;
                try {
                    content = await this.app.vault.cachedRead(file);
                } catch {
                    continue;
                }
                // 「必要条件」预筛：整篇不含该字面量 → 必然无命中，直接跳过
                //（省掉正则全文扫描与保护区间计算）。上千文件 / 千万字的大库提速明显；
                // 前提是「命中必然包含该字面量」，由 replace-core 的 prefilter 保证。
                if (prefilter && !content.includes(prefilter)) continue;
                const ctx = buildProtectContext(content, rules, opts);
                const c = countMatches(content, re, ctx);
                if (c.total > 0) {
                    this.hits.push({
                        file,
                        total: c.total,
                        replaceable: c.replaceable,
                        protectedCount: c.protectedCount,
                        selected: c.replaceable > 0,
                        excludedLines: new Set<number>(),
                    });
                }
            }
        } finally {
            this.scanBtn.disabled = false;
            this.scanBtn.setText("扫描（干跑）");
        }
        this.render();
    }

    /** 统一渲染入口：文件列表 ⇄ 文件明细（二级页） */
    private render(): void {
        if (this.detail) this.renderDetail();
        else this.renderList();
    }

    private renderList(): void {
        this.listEl.empty();
        if (this.hits.length === 0) {
            this.summaryEl.setText("没有命中任何文件（可调整查找内容或范围）");
            this.summaryEl.dataset.state = "muted";
            this.execBtn.disabled = true;
            return;
        }

        const total = this.hits.reduce((s, h) => s + h.total, 0);
        const rep = this.hits.reduce((s, h) => s + this.effective(h), 0);
        const prot = this.hits.reduce((s, h) => s + h.protectedCount, 0);
        const fileCount = this.hits.filter((h) => this.effective(h) > 0).length;

        this.summaryEl.setText(
            `${this.hits.length} 个文件命中：共 ${total} 处，将替换 ${rep} 处、保护跳过 ${prot} 处` +
                `（可替换的文件 ${fileCount} 个）`
        );
        this.summaryEl.dataset.state = rep > 0 ? "accent" : "muted";
        this.execBtn.disabled = rep === 0;

        const head = this.listEl.createDiv({ cls: "multi-replace-head" });
        const allChk = head.createEl("input", { type: "checkbox" });
        allChk.checked = this.hits.every((h) => h.replaceable === 0 || h.selected);
        head.createEl("span", { text: "全选 / 全不选（仅影响有可替换内容的文件）" });
        allChk.addEventListener("change", () => {
            const on = allChk.checked;
            for (const h of this.hits) {
                if (h.replaceable === 0) continue;
                h.selected = on;
                // 全选 = 连逐行取消也一并复原，否则"全选"看着勾上却只替换几处
                if (on) h.excludedLines.clear();
            }
            this.renderList();
        });

        const ul = this.listEl.createEl("ul", { cls: "multi-replace-file-list" });
        for (const h of this.hits) {
            const li = ul.createEl("li", { cls: "multi-replace-file-item is-clickable" });
            const cb = li.createEl("input", { type: "checkbox" });
            cb.checked = h.selected;
            cb.disabled = h.replaceable === 0;
            // 勾选只改参与状态，别顺手跳进二级页
            cb.addEventListener("click", (e) => e.stopPropagation());
            cb.addEventListener("change", () => {
                h.selected = cb.checked;
            });
            li.createSpan({ cls: "multi-replace-file-path", text: h.file.path });
            if (h.replaceable > 0) {
                li.createSpan({
                    cls: "multi-replace-file-tag",
                    text: `替换 ${this.effective(h)}`,
                });
            }
            if (h.excludedLines.size > 0) {
                li.createSpan({
                    cls: "multi-replace-file-tag is-muted",
                    text: `排除 ${h.excludedLines.size} 行`,
                });
            }
            if (h.protectedCount > 0) {
                li.createSpan({
                    cls: "multi-replace-file-tag is-protected",
                    text: `受保护 ${h.protectedCount}`,
                });
            }
            if (h.replaceable === 0) {
                li.createSpan({
                    cls: "multi-replace-file-tag is-muted",
                    text: "无可替换",
                });
            }
            li.createSpan({ cls: "multi-replace-file-go", text: "›" });
            // 整行可点 → 进二级页看这个文件里的逐处明细（键盘同样可进）
            li.setAttribute("role", "button");
            li.setAttribute("tabindex", "0");
            li.setAttribute("title", "查看这个文件里的逐处明细");
            const open = () => this.openDetail(h);
            li.addEventListener("click", open);
            li.addEventListener("keydown", (e) => {
                if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    open();
                }
            });
        }
    }

    /** 这个文件实际会替换几处（可替换 − 二级页里逐行取消的） */
    private effective(h: FileHit): number {
        return Math.max(0, h.replaceable - h.excludedLines.size);
    }

    /**
     * 把「排除行号集合」翻成 applyReplace 要的 allowLine 判定。
     * applyReplace 传进来的是**行起始偏移**，所以要先把整篇的行起始偏移算出来建表
     * （只算一次，O(n)，不会因为逐条命中重复切分）。
     */
    private lineFilter(
        content: string,
        excluded: Set<number>
    ): (lineStart: number) => boolean {
        const lineNoByStart = new Map<number, number>([[0, 1]]);
        let no = 1;
        for (let i = 0; i < content.length; i++) {
            if (content.charCodeAt(i) === 10) {
                no++;
                lineNoByStart.set(i + 1, no);
            }
        }
        return (lineStart: number) => !excluded.has(lineNoByStart.get(lineStart) ?? -1);
    }

    // —— 二级页：单个文件内的替换明细（2026-10-25）——

    private openDetail(h: FileHit): void {
        this.listScrollTop = this.listEl.scrollTop;
        this.detail = h;
        this.render();
    }

    private backToList(): void {
        this.detail = null;
        this.detailSeq++; // 作废还在路上的读取
        this.render();
        // 回到原来的浏览位置：18 个文件、上千处命中时，重新找位置很烦
        this.listEl.scrollTop = this.listScrollTop;
    }

    private renderDetail(): void {
        const h = this.detail;
        if (!h) {
            this.renderList();
            return;
        }
        this.listEl.empty();

        const head = this.listEl.createDiv({ cls: "multi-replace-detail-head" });
        const back = head.createEl("button", { cls: "multi-replace-back", text: "← 返回列表" });
        back.addEventListener("click", () => this.backToList());

        const chk = head.createEl("label", { cls: "multi-replace-detail-check" });
        const cb = chk.createEl("input", { type: "checkbox" }) as HTMLInputElement;
        cb.checked = h.selected;
        cb.disabled = h.replaceable === 0;
        cb.addEventListener("change", () => {
            h.selected = cb.checked;
        });
        chk.createSpan({ text: "参与替换" });

        head.createDiv({ cls: "multi-replace-detail-path", text: h.file.path });

        const body = this.listEl.createDiv({ cls: "multi-replace-detail-body" });
        body.setText("读取中…");
        const seq = ++this.detailSeq;
        void this.loadDetail(h, body, seq);
    }

    /** 只读这一个文件；算完先看 seq 是否还是最新的（用户可能已点去别的文件） */
    private async loadDetail(h: FileHit, body: HTMLElement, seq: number): Promise<void> {
        const opts = this.currentOptions();
        const rules = parseExclusions(opts.exclusions, opts.protectCallout);
        const { re, error } = buildFindRegex(opts, rules);
        if (!re) {
            body.setText(error ?? "查找内容无效，无法生成明细");
            return;
        }
        let content: string;
        try {
            content = await this.app.vault.cachedRead(h.file);
        } catch {
            if (seq === this.detailSeq) body.setText("读取失败：文件可能已被移动或删除");
            return;
        }
        if (seq !== this.detailSeq) return;
        const ctx = buildProtectContext(content, rules, opts);
        const res = collectHitGroups(content, re, opts, ctx);
        body.empty();
        this.renderDetailBody(body, h, res);
    }

    private renderDetailBody(parent: HTMLElement, h: FileHit, res: HitGroupsResult): void {
        const meta = parent.createDiv({ cls: "multi-replace-detail-meta" });
        const countSpan = meta.createSpan();
        const refreshMeta = () => {
            countSpan.setText(
                `${res.total} 处命中 · 将替换 ${this.effective(h)} 处` +
                    (h.excludedLines.size > 0 ? `（已排除 ${h.excludedLines.size} 行）` : "")
            );
        };
        refreshMeta();
        if (res.protectedCount > 0) {
            // 把"为什么跳过"直接说清：只给一个数字，用户一定会问
            const bits: string[] = [];
            if (res.blockCount > 0) bits.push(`高亮块 ${res.blockCount}`);
            if (res.fmCount > 0) bits.push(`笔记属性 ${res.fmCount}`);
            if (res.lineCount > 0) bits.push(`排除规则 ${res.lineCount}`);
            meta.createSpan({
                cls: "multi-replace-detail-skip",
                text: `跳过 ${res.protectedCount} 处（${bits.join(" / ")}）`,
            });
        }

        if (res.groups.length === 0) {
            parent.createDiv({
                cls: "multi-replace-detail-empty",
                text: "这个文件当前没有命中（可能已被改动，建议重新扫描）",
            });
            return;
        }
        // 逐行勾选（v2.0.76）：原来只能"整个文件全改或全不改"，一个文件里只想改两三处时
        // 只能退回文档内替换。这里给整页开关 + 每行单独勾。
        const bar = parent.createDiv({ cls: "multi-replace-detail-linebar" });
        const allLine = bar.createEl("label", { cls: "multi-replace-detail-check" });
        const allCb = allLine.createEl("input", { type: "checkbox" }) as HTMLInputElement;
        allCb.checked = h.excludedLines.size === 0;
        allLine.createSpan({ text: "全选本文件的行" });
        allCb.addEventListener("change", () => {
            if (allCb.checked) {
                h.excludedLines.clear();
            } else {
                for (const g of res.groups) {
                    if (g.marks.some((mk) => !mk.protected)) h.excludedLines.add(g.lineNo);
                }
            }
            this.renderDetail(); // 重绘以同步每行的勾选态
        });

        const listWrap = parent.createDiv({ cls: "multi-replace-detail-list" });
        this.renderHitList(listWrap, h, res.groups, false, refreshMeta);
    }

    private renderHitList(
        parent: HTMLElement,
        h: FileHit,
        groups: HitLineGroup[],
        showAll: boolean,
        onChange?: () => void
    ): void {
        parent.empty();
        // 一次别铺几千行：手机渲染会卡，也看不完。默认 200 行，剩下按需展开。
        const LIMIT = 200;
        const shown = showAll ? groups : groups.slice(0, LIMIT);
        const ul = parent.createEl("ul", { cls: "doc-replace-hit-list" });
        for (const g of shown) {
            const li = ul.createEl("li", { cls: "doc-replace-hit-item" });
            const head = li.createDiv({ cls: "doc-replace-hit-head" });
            const rep = g.marks.filter((mk) => !mk.protected).length;
            let repTag: HTMLElement | null = null;
            if (rep > 0) {
                // 逐行勾选：取消后这一行保持原文
                const lineChk = head.createEl("input", {
                    type: "checkbox",
                    cls: "doc-replace-hit-chk",
                }) as HTMLInputElement;
                lineChk.checked = !h.excludedLines.has(g.lineNo);
                lineChk.title = "取消勾选 = 这一行不参与替换";
                lineChk.setAttribute("aria-label", `第 ${g.lineNo} 行是否参与替换`);
                lineChk.addEventListener("click", (e) => e.stopPropagation());
                lineChk.addEventListener("change", () => {
                    if (lineChk.checked) h.excludedLines.delete(g.lineNo);
                    else h.excludedLines.add(g.lineNo);
                    li.classList.toggle("is-deselected", !lineChk.checked);
                    if (repTag) repTag.setText(lineChk.checked ? `替换 ${rep}` : "已排除");
                    onChange?.();
                });
            }
            head.createSpan({ cls: "doc-replace-hit-line", text: `第 ${g.lineNo} 行` });
            if (rep > 0) {
                repTag = head.createSpan({
                    cls: "doc-replace-hit-tag",
                    text: h.excludedLines.has(g.lineNo) ? "已排除" : `替换 ${rep}`,
                });
                if (h.excludedLines.has(g.lineNo)) li.classList.add("is-deselected");
            }
            const cnt = (k: HitMark["kind"]) => g.marks.filter((mk) => mk.kind === k).length;
            const bc = cnt("block");
            const fc = cnt("fm");
            const lc = cnt("line");
            if (bc > 0) {
                head.createSpan({ cls: "doc-replace-hit-tag is-protected", text: `高亮块 ${bc}` });
            }
            if (fc > 0) {
                head.createSpan({ cls: "doc-replace-hit-tag is-protected", text: `属性 ${fc}` });
            }
            if (lc > 0) {
                head.createSpan({ cls: "doc-replace-hit-tag is-protected", text: `排除 ${lc}` });
            }

            const before = li.createDiv({ cls: "doc-replace-hit-before" });
            const win = this.windowMarks(g.text, g.marks, 240);
            this.renderMarks(before, win.text, win.marks);

            const afterText = this.buildAfterText(g);
            if (afterText !== null) {
                const after = li.createDiv({ cls: "doc-replace-hit-after" });
                after.createSpan({ cls: "doc-replace-hit-arrow", text: "→" });
                after.createSpan({ cls: "doc-replace-hit-after-text", text: afterText });
            }

            li.setAttribute("title", "点击跳到这一行");
            li.addEventListener("click", () => void this.jumpToLine(h.file, g.lineNo));
        }

        if (!showAll && groups.length > LIMIT) {
            const more = parent.createEl("button", {
                cls: "doc-replace-hit-more",
                text: `显示全部 ${groups.length} 行（还剩 ${groups.length - LIMIT} 行）`,
            });
            more.addEventListener("click", () =>
                this.renderHitList(parent, h, groups, true, onChange)
            );
        }
    }

    /** 行过长时以首个命中为中心取窗口，保证命中落在可见片段内（与文档内替换一致） */
    private windowMarks(
        text: string,
        marks: HitMark[],
        maxLen: number
    ): { text: string; marks: HitMark[] } {
        if (text.length <= maxLen) return { text, marks };
        const first = marks.length > 0 ? Math.min(...marks.map((mk) => mk.start)) : 0;
        const lead = first > maxLen / 2 ? Math.max(0, first - Math.floor(maxLen / 2)) : 0;
        const prefix = lead > 0 ? "…" : "";
        const suffix = lead + maxLen < text.length ? "…" : "";
        const sliced = prefix + text.slice(lead, lead + maxLen) + suffix;
        const shift = prefix.length - lead;
        const lo = prefix.length;
        const hi = sliced.length - suffix.length;
        const adj = marks
            .map((mk) => ({
                ...mk,
                start: Math.max(lo, Math.min(mk.start + shift, hi)),
                end: Math.max(lo, Math.min(mk.end + shift, hi)),
            }))
            .filter((mk) => mk.end > mk.start);
        return { text: sliced, marks: adj };
    }

    /** 把一行按其命中切片渲染，命中片段高亮（受保护项加 is-protected 删除线底色） */
    private renderMarks(parent: HTMLElement, text: string, marks: HitMark[]): void {
        if (marks.length === 0) {
            parent.setText(text);
            return;
        }
        let cursor = 0;
        const sorted = [...marks].sort((a, b) => a.start - b.start);
        for (const mk of sorted) {
            const s = Math.max(cursor, Math.min(mk.start, text.length));
            const e = Math.max(s, Math.min(mk.end, text.length));
            if (s > cursor) parent.createSpan({ text: text.slice(cursor, s) });
            if (e > s) {
                parent.createSpan({
                    text: text.slice(s, e),
                    cls: mk.protected ? "doc-replace-mark is-protected" : "doc-replace-mark",
                });
            }
            cursor = Math.max(cursor, e);
        }
        if (cursor < text.length) parent.createSpan({ text: text.slice(cursor) });
    }

    /** 该行应用替换后的文本；若该行无可替换命中则返回 null */
    private buildAfterText(g: HitLineGroup): string | null {
        const repl = g.marks.filter((mk) => !mk.protected).sort((a, b) => a.start - b.start);
        if (repl.length === 0) return null;
        let out = "";
        let cursor = 0;
        for (const mk of repl) {
            const s = Math.max(cursor, Math.min(mk.start, g.text.length));
            out += g.text.slice(cursor, s) + mk.replacement;
            cursor = Math.max(cursor, Math.min(mk.end, g.text.length));
        }
        out += g.text.slice(cursor);
        return out;
    }

    /** 跳到该文件对应行（弹窗保持打开，方便对照下一处） */
    private async jumpToLine(file: TFile, lineNo: number): Promise<void> {
        // 已经打开着这个文件就复用那个页签：否则每点一条明细就多开一个新标签，很烦
        const existing = this.app.workspace
            .getLeavesOfType("markdown")
            .find((l) => (l.view as unknown as { file?: TFile }).file?.path === file.path);
        const leaf = existing ?? this.app.workspace.getLeaf(true);
        await leaf.openFile(file);
        const view = leaf.view as unknown as { editor?: { setCursor(p: { line: number; ch: number }): void; scrollIntoView(r: unknown, center?: boolean): void } };
        const ed = view.editor;
        if (ed) {
            const pos = { line: Math.max(0, lineNo - 1), ch: 0 };
            ed.setCursor(pos);
            ed.scrollIntoView({ from: pos, to: pos }, true);
        }
    }

    private async execute(): Promise<void> {
        const targets = this.hits.filter((h) => h.selected && this.effective(h) > 0);
        if (targets.length === 0) {
            new Notice("没有勾选任何文件");
            return;
        }
        const opts = this.currentOptions();
        const rules = parseExclusions(opts.exclusions, opts.protectCallout);
        const { re, error } = buildFindRegex(opts, rules);
        if (!re) {
            new Notice(error ?? "查找内容无效");
            return;
        }
        const planned = targets.reduce((s, h) => s + this.effective(h), 0);

        new ConfirmModal(
            this.app,
            "确认跨文件替换",
            `将对 ${targets.length} 个文件执行替换，预计改动 ${planned} 处。` +
                `受保护内容（高亮块 / 笔记属性 / callout）会自动跳过。执行后可用「撤销本次替换」整批回滚。`,
            "确认替换",
            true,
            () => void this.doExecute(targets, opts, rules, re)
        ).open();
    }

    private async doExecute(
        targets: FileHit[],
        opts: ReplaceOptions,
        rules: ReturnType<typeof parseExclusions>,
        re: RegExp
    ): Promise<void> {
        this.backups.clear();
        const written: string[] = [];
        let ok = 0;
        let fail = 0;
        let changed = 0;
        this.execBtn.disabled = true;
        this.execBtn.setText("替换中…");
        try {
            for (const h of targets) {
                let content: string;
                try {
                    content = await this.app.vault.cachedRead(h.file);
                } catch {
                    fail++;
                    continue;
                }
                const ctx = buildProtectContext(content, rules, opts);
                // 二级页里被逐行取消的行保持原文：applyReplace 的 allowLine 钩子拿的是行起始偏移，
                // 这里把「行号」翻译成「偏移」，不然只能整文件全改。
                const allowLine =
                    h.excludedLines.size > 0
                        ? this.lineFilter(content, h.excludedLines)
                        : undefined;
                const { text, count } = applyReplace(content, re, opts, ctx, allowLine);
                if (count === 0) continue;
                // 2026-11-20 审计 O2：备份必须落盘。原先只存内存 Map，
                // 插件重载/崩溃就没了，"可整批回滚"等于空话。
                const backupPath = await backupFile(this.app, h.file);
                if (!backupPath) {
                    fail++;
                    new Notice(`备份失败，已跳过《${h.file.path}》，原文未改动`, NOTICE_MS.important);
                    continue;
                }
                this.backups.set(h.file.path, content);
                try {
                    await this.app.vault.modify(h.file, text);
                    written.push(h.file.path);
                    ok++;
                    changed += count;
                } catch {
                    fail++;
                    // 中途写失败：按内存快照回滚已写文件，避免半批生效。
                    for (const p of written) {
                        const original = this.backups.get(p);
                        const already = this.app.vault.getAbstractFileByPath(p);
                        if (original === undefined || !(already instanceof TFile)) continue;
                        try {
                            await this.app.vault.modify(already, original);
                        } catch (e) {
                            swallow('multi-replace-modal:rollback', e);
                        }
                    }
                    written.length = 0;
                    this.backups.clear();
                    new Notice("有文件写入失败，已回滚本次已替换的内容", NOTICE_MS.important);
                    break;
                }
            }
        } finally {
            this.execBtn.disabled = false;
            this.execBtn.setText("执行替换");
        }

        new Notice(
            `已替换 ${ok} 个文件、共 ${changed} 处` + (fail > 0 ? `，失败 ${fail} 个` : ""),
            NOTICE_MS.important
        );
        if (ok > 0) this.undoBtn.hidden = false;
        void this.scan();
    }

    private async undo(): Promise<void> {
        if (this.backups.size === 0) {
            new Notice("没有可撤销的内容");
            return;
        }
        let ok = 0;
        for (const [path, content] of [...this.backups]) {
            const f = this.app.vault.getAbstractFileByPath(path);
            if (!(f instanceof TFile)) continue;
            try {
                await this.app.vault.modify(f, content);
                ok++;
            } catch (e) {
              /* 单个文件失败不影响其余回滚 */
              swallow('multi-replace-modal:silent', e)
            }
        }
        new Notice(`已撤销 ${ok} 个文件的替换`, NOTICE_MS.important);
        this.backups.clear();
        this.undoBtn.hidden = true;
        void this.scan();
    }
}
