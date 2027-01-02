/**
 * 「类成书体检 · 跨篇大纲重复」弹窗（2027-01-02）
 *
 * 只读扫描当前笔记所在文件夹（可切换是否包含子文件夹），找出跨篇同名 / 高度相似标题，
 * 并标出两篇之间重合标题占比高的「整篇结构相近」，帮助长篇创作避免重复写入同类大纲。
 * 不做旧版完整成书体检（篇序重缺号 / 书名漂移 / 书稿目录导出）。
 */
import { App, Modal, Notice, setIcon, TFile } from "obsidian";
import { applyModalLanguage } from "../../core/ui/modal-language.ts";
import { dirOf, isBackupName } from "./ports/03/backup-paths.ts";
import { isPluginGeneratedCache } from "./ports/03/backup-md.ts";
import {
    analyzeOutlineDuplicates,
    formatOutlineDupReport,
    type DupFinding,
    type DupFindingKind,
    type DupOccurrence,
    type OutlineDupDoc,
    type OutlineDupReport,
    type OutlineOverlapPair,
} from "./outline-dup-check.ts";

/** 单次最多扫描多少篇：避免库根目录误触时卡顿 */
export const MAX_DUP_CHECK_FILES = 300;

export interface DupCheckSummary {
    scopeLabel: string;
    activeFile: string;
    includeSubfolders: boolean;
    /** 范围内 Markdown 总篇数（可能大于 scannedFiles，受上限截断） */
    candidateFiles: number;
    scannedFiles: number;
    truncated: boolean;
    report: OutlineDupReport;
}

function fileNameOf(path: string): string {
    const i = path.lastIndexOf("/");
    const base = i >= 0 ? path.slice(i + 1) : path;
    return base.replace(/\.md$/i, "");
}

/** 收集并分析：纯读取，不写任何文件 */
export async function collectDupCheck(
    app: App,
    activePath: string,
    includeSubfolders: boolean,
): Promise<DupCheckSummary> {
    const scopeDir = dirOf(activePath);
    const all = app.vault.getMarkdownFiles().filter((f) => {
        if (f.path.startsWith(".hdd-backups/")) return false;
        if (isBackupName(f.path)) return false;
        const cache = app.metadataCache.getFileCache(f);
        if (isPluginGeneratedCache(cache)) return false;
        if (scopeDir === "") {
            return includeSubfolders ? true : dirOf(f.path) === "";
        }
        if (includeSubfolders) return f.path.startsWith(`${scopeDir}/`);
        return dirOf(f.path) === scopeDir;
    });
    all.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const picked = all.slice(0, MAX_DUP_CHECK_FILES);

    const docs: OutlineDupDoc[] = [];
    const CHUNK = 8;
    for (let i = 0; i < picked.length; i += CHUNK) {
        const chunk = picked.slice(i, i + CHUNK);
        const texts = await Promise.all(
            chunk.map(async (f) => {
                try {
                    return await app.vault.cachedRead(f);
                } catch {
                    return "";
                }
            }),
        );
        chunk.forEach((f, idx) => docs.push({ file: f.path, markdown: texts[idx] ?? "" }));
    }

    const report = analyzeOutlineDuplicates(docs);
    return {
        scopeLabel: scopeDir || "库根目录",
        activeFile: activePath,
        includeSubfolders,
        candidateFiles: all.length,
        scannedFiles: picked.length,
        truncated: all.length > picked.length,
        report,
    };
}

function kindLabel(kind: DupFindingKind): string {
    if (kind === "exact") return "同名";
    if (kind === "mixed") return "同名/相近";
    return "高度相似";
}

function pct(n: number): string {
    return `${Math.round(n * 100)}%`;
}

export class OutlineDupCheckModal extends Modal {
    private activePath: string;
    private includeSubfolders: boolean;
    private data: DupCheckSummary | null = null;
    private scanning = false;
    private runToken = 0;

    private statsEl!: HTMLElement;
    private bodyEl!: HTMLElement;
    private copyBtn!: HTMLButtonElement;

    constructor(app: App, activePath: string, includeSubfolders = true) {
        super(app);
        this.activePath = activePath;
        this.includeSubfolders = includeSubfolders;
    }

    onOpen(): void {
        applyModalLanguage(this, { size: "lg" });
        this.modalEl.addClass("hd-dup-modal");
        this.titleEl.setText("类成书体检");

        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass("hd-dup");

        const scopeDir = dirOf(this.activePath) || "库根目录";
        const head = contentEl.createDiv({ cls: "hd-dup-head" });
        const fileRow = head.createDiv({ cls: "hd-dup-file-row" });
        const fileIco = fileRow.createSpan({ cls: "hd-dup-file-ico" });
        setIcon(fileIco, "list-checks");
        fileRow.createSpan({ cls: "hd-dup-file-name", text: "跨篇大纲重复检查" });
        head.createDiv({
            cls: "hd-dup-sub",
            text: `当前笔记：${fileNameOf(this.activePath)} · 范围：${scopeDir}`,
        });
        const note = head.createDiv({ cls: "hd-dup-note" });
        const noteIco = note.createSpan({ cls: "hd-dup-note-ico" });
        setIcon(noteIco, "lock");
        note.createSpan({ text: "只读扫描当前文件夹里的笔记标题，不改任何文件。" });

        const controls = contentEl.createDiv({ cls: "hd-dup-controls" });
        controls.createSpan({ cls: "hd-dup-scope", text: `扫描范围：${scopeDir}` });
        const toggle = controls.createEl("label", { cls: "hd-dup-toggle" });
        const checkbox = toggle.createEl("input", {
            attr: { type: "checkbox" },
        }) as HTMLInputElement;
        checkbox.checked = this.includeSubfolders;
        toggle.createSpan({ text: "包含子文件夹" });
        checkbox.addEventListener("change", () => {
            this.includeSubfolders = checkbox.checked;
            void this.scan();
        });

        this.statsEl = contentEl.createDiv({ cls: "hd-dup-stats" });
        this.bodyEl = contentEl.createDiv({ cls: "hd-dup-body" });

        const footer = contentEl.createDiv({ cls: "modal-button-container hd-dup-footer" });
        this.copyBtn = this.createButton(footer, "复制体检报告", "copy", "secondary", () => {
            void this.copyReport();
        });
        this.copyBtn.disabled = true;
        this.createButton(footer, "关闭", "x", "primary", () => this.close());

        void this.scan();
    }

    onClose(): void {
        this.runToken++;
        this.contentEl.empty();
    }

    private createButton(
        parent: HTMLElement,
        label: string,
        icon: string,
        variant: "primary" | "secondary",
        onClick: () => void,
    ): HTMLButtonElement {
        const btn = parent.createEl("button", {
            cls: "hd-dup-btn",
            attr: { type: "button", "data-variant": variant },
        });
        const ico = btn.createSpan({ cls: "hd-dup-btn-ico" });
        setIcon(ico, icon);
        btn.createSpan({ cls: "hd-dup-btn-label", text: label });
        btn.addEventListener("click", onClick);
        return btn;
    }

    private async scan(): Promise<void> {
        const token = ++this.runToken;
        this.scanning = true;
        this.data = null;
        this.copyBtn.disabled = true;
        this.statsEl.empty();
        this.bodyEl.empty();
        this.bodyEl.createDiv({ cls: "hd-dup-loading", text: "正在扫描文件夹里的标题…" });
        try {
            const next = await collectDupCheck(this.app, this.activePath, this.includeSubfolders);
            if (token !== this.runToken) return;
            this.data = next;
            this.scanning = false;
            this.copyBtn.disabled = false;
            this.renderResult(next);
        } catch (e) {
            if (token !== this.runToken) return;
            this.scanning = false;
            console.error("[outline-dup-check] 扫描失败:", e);
            this.bodyEl.empty();
            this.bodyEl.createDiv({ cls: "hd-dup-empty", text: "扫描失败，详情见控制台。" });
        }
    }

    private renderResult(data: DupCheckSummary): void {
        this.statsEl.empty();
        const report = data.report;
        if (data.truncated) {
            this.statsEl.createDiv({
                cls: "hd-dup-warn",
                text: `该范围共有 ${data.candidateFiles} 篇笔记，按路径排序仅检查前 ${data.scannedFiles} 篇。`,
            });
        }
        const grid = this.statsEl.createDiv({ cls: "hd-dup-stat-grid" });
        this.createStat(grid, String(data.scannedFiles), "扫描笔记");
        this.createStat(grid, String(report.headingCount), "有效标题");
        this.createStat(grid, String(report.findings.length), "重复 / 相似组");
        this.createStat(grid, String(report.pairs.length), "结构相近对");

        this.bodyEl.empty();

        if (report.pairs.length > 0) {
            const sec = this.bodyEl.createDiv({ cls: "hd-dup-section" });
            this.createSectionTitle(sec, "git-compare", "整篇结构相近", `${report.pairs.length} 对`);
            for (const pair of report.pairs) this.renderPair(sec, pair);
        }

        if (report.findings.length === 0) {
            const empty = this.bodyEl.createDiv({ cls: "hd-dup-empty" });
            const ico = empty.createDiv({ cls: "hd-dup-empty-ico" });
            setIcon(ico, "check");
            empty.createDiv({ cls: "hd-dup-empty-title", text: "未发现跨篇重复或高度相似标题" });
            empty.createDiv({
                cls: "hd-dup-empty-desc",
                text: "只比对不同笔记之间的标题；同一篇内的重复标题请用「搜索大纲是否重复」。",
            });
            if (report.skippedCount > 0) {
                empty.createDiv({
                    cls: "hd-dup-empty-desc",
                    text: `已跳过过短、纯编号或常见结构标题（目录、前言、小结、附录等）${report.skippedCount} 个。`,
                });
            }
            return;
        }

        const sec = this.bodyEl.createDiv({ cls: "hd-dup-section" });
        this.createSectionTitle(sec, "files", "重复 / 相似标题", `${report.findings.length} 组`);
        for (const finding of report.findings) this.renderFinding(sec, finding);
    }

    private createStat(parent: HTMLElement, value: string, label: string): void {
        const box = parent.createDiv({ cls: "hd-dup-stat" });
        box.createDiv({ cls: "hd-dup-stat-value", text: value });
        box.createDiv({ cls: "hd-dup-stat-label", text: label });
    }

    private createSectionTitle(parent: HTMLElement, icon: string, title: string, count: string): void {
        const row = parent.createDiv({ cls: "hd-dup-section-title-row" });
        const ico = row.createSpan({ cls: "hd-dup-section-ico" });
        setIcon(ico, icon);
        row.createSpan({ cls: "hd-dup-section-title", text: title });
        row.createSpan({ cls: "hd-dup-section-count", text: count });
    }

    private renderPair(parent: HTMLElement, pair: OutlineOverlapPair): void {
        const card = parent.createDiv({ cls: "hd-dup-pair-card" });
        const top = card.createDiv({ cls: "hd-dup-pair-top" });
        const names = top.createDiv({ cls: "hd-dup-pair-names" });
        names.createSpan({ cls: "hd-dup-pair-file", text: fileNameOf(pair.fileA), attr: { title: pair.fileA } });
        const arrow = names.createSpan({ cls: "hd-dup-pair-arrow" });
        setIcon(arrow, "arrow-left-right");
        names.createSpan({ cls: "hd-dup-pair-file", text: fileNameOf(pair.fileB), attr: { title: pair.fileB } });
        top.createSpan({
            cls: "hd-dup-chip",
            attr: { "data-kind": "pair" },
            text: `覆盖率 ${pct(pair.ratio)}`,
        });
        card.createDiv({
            cls: "hd-dup-pair-meta",
            text: `${pair.matched} 组标题重合 · 有效标题：前者 ${pair.countA} 个 / 后者 ${pair.countB} 个`,
        });
        const shared = card.createDiv({ cls: "hd-dup-shared-list" });
        for (const s of pair.shared) {
            shared.createSpan({ cls: "hd-dup-shared-tag", text: s });
        }
    }

    private renderFinding(parent: HTMLElement, finding: DupFinding): void {
        const card = parent.createDiv({
            cls: "hd-dup-card",
            attr: { "data-kind": finding.kind },
        });
        const head = card.createDiv({ cls: "hd-dup-card-head" });
        const left = head.createDiv({ cls: "hd-dup-card-title-row" });
        left.createSpan({
            cls: "hd-dup-badge",
            attr: { "data-kind": finding.kind },
            text: kindLabel(finding.kind),
        });
        left.createSpan({ cls: "hd-dup-card-title", text: finding.title });
        const right = head.createDiv({ cls: "hd-dup-card-side" });
        if (finding.kind === "similar") {
            right.createSpan({ cls: "hd-dup-sim", text: `相似度约 ${pct(finding.score)}` });
        }
        right.createSpan({ cls: "hd-dup-count", text: `${finding.occurrences.length} 篇` });

        const list = card.createDiv({ cls: "hd-dup-occ-list" });
        for (const occ of finding.occurrences) this.renderOccurrence(list, occ);
    }

    private renderOccurrence(parent: HTMLElement, occ: DupOccurrence): void {
        const btn = parent.createEl("button", {
            cls: "hd-dup-occ",
            attr: { type: "button", title: `打开 ${occ.file} 第 ${occ.line + 1} 行` },
        });
        const ico = btn.createSpan({ cls: "hd-dup-occ-ico" });
        setIcon(ico, "file-text");
        const main = btn.createSpan({ cls: "hd-dup-occ-main" });
        main.createSpan({ cls: "hd-dup-occ-file", text: occ.file });
        const detail = occ.text
            ? `H${occ.level} · 第 ${occ.line + 1} 行 · ${occ.text}`
            : `H${occ.level} · 第 ${occ.line + 1} 行`;
        main.createSpan({ cls: "hd-dup-occ-pos", text: detail });
        const go = btn.createSpan({ cls: "hd-dup-occ-go" });
        setIcon(go, "arrow-up-right");
        btn.addEventListener("click", () => void this.openOccurrence(occ));
    }

    private async openOccurrence(occ: DupOccurrence): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(occ.file);
        if (!(file instanceof TFile)) {
            new Notice(`找不到文件：${occ.file}`);
            return;
        }
        try {
            const leaf = this.app.workspace.getLeaf("tab");
            await leaf.openFile(file, { active: true, eState: { line: occ.line } });
            const editor = this.app.workspace.activeEditor?.editor;
            if (editor) {
                editor.setCursor({ line: occ.line, ch: 0 });
                editor.scrollIntoView(
                    { from: { line: occ.line, ch: 0 }, to: { line: occ.line, ch: 0 } },
                    true,
                );
            }
            this.close();
        } catch (e) {
            console.error("[outline-dup-check] 打开笔记失败:", e);
            new Notice("打开笔记失败，详情见控制台。");
        }
    }

    private async copyReport(): Promise<void> {
        if (!this.data || this.scanning) return;
        const text = formatOutlineDupReport(
            this.data.scopeLabel,
            this.data.report,
            this.data.includeSubfolders,
        );
        try {
            await navigator.clipboard.writeText(text);
            new Notice("已复制体检报告");
        } catch (e) {
            console.error("[outline-dup-check] 复制失败:", e);
            new Notice("复制失败：剪贴板不可用。");
        }
    }
}
