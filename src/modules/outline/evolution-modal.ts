/**
 * 「大纲演化史」弹窗（从 legacy 03 迁回，2027-01-02）
 *
 * 取数：当前文件的全部快照（`.hdd-backups/` 与旧目录的同目录备份）+ 当前正文，
 * 按时间正序交给 `buildEvolution`，逐帧显示「多少章 + 增删改名」。
 *
 * 只读：读备份、读正文、写剪贴板。不写文件、不改标题、不生成新笔记。
 * 与「章节健康度」（此刻单篇的问题）、「类成书体检」（跨篇重复）刻意分开，这里只讲时间。
 */
import { App, Modal, Notice, setIcon, TFile } from "obsidian";
import { applyModalLanguage } from "../../core/ui/modal-language.ts";
import { listBackupsFor, readBackup } from "./ports/03/backup-store.ts";
import {
    buildEvolution,
    changeLabel,
    countChanges,
    formatEvolutionReport,
    formatTs,
    tsOfBackup,
    type EvolutionPoint,
    type StructureChange,
} from "./evolution.ts";

/** 快照最多纳入多少份：KEEP_BACKUPS 默认 10，留余量 */
export const MAX_EVOLUTION_SNAPSHOTS = 24;

export interface EvolutionData {
    fileName: string;
    filePath: string;
    points: EvolutionPoint[];
    snapshotCount: number;
}

/** 收集一份文档的演化序列（只读） */
export async function collectEvolution(app: App, file: TFile): Promise<EvolutionData> {
    const inputs: Array<{ ts: number; label: string; markdown: string }> = [];

    let backups: string[] = [];
    try {
        backups = await listBackupsFor(app, file.path);
    } catch {
        backups = [];
    }
    // listBackupsFor 是倒序（新在前），取最近若干份
    const picked = backups.slice(0, MAX_EVOLUTION_SNAPSHOTS);
    for (const path of picked) {
        const ts = tsOfBackup(path);
        if (!ts) continue;
        const text = await readBackup(app, path);
        if (text == null) continue;
        inputs.push({ ts, label: formatTs(ts), markdown: text });
    }

    // 当前正文放在最后：演化史的终点永远是"现在"
    let current = "";
    try {
        current = await app.vault.cachedRead(file);
    } catch {
        current = "";
    }
    if (current) inputs.push({ ts: Date.now(), label: "当前", markdown: current });

    return {
        fileName: file.basename,
        filePath: file.path,
        points: buildEvolution(inputs),
        snapshotCount: inputs.length,
    };
}

/** 命令入口：先收数，有可展示内容再开模态 */
export async function openEvolutionReport(app: App, file: TFile): Promise<void> {
    try {
        const data = await collectEvolution(app, file);
        if (data.points.length === 0) {
            new Notice("没有可对比的结构快照：先保存改动，等下一次自动备份生成后再来看。");
            return;
        }
        new EvolutionModal(app, data).open();
    } catch (e) {
        console.error("[outline-evolution] 打开演化史失败:", e);
        new Notice("打开大纲演化史失败，详情见控制台。");
    }
}

function createButton(
    parent: HTMLElement,
    label: string,
    icon: string,
    variant: "primary" | "secondary",
    onClick: () => void,
): HTMLButtonElement {
    const btn = parent.createEl("button", {
        cls: "hd-evo-btn",
        attr: { type: "button", "data-variant": variant },
    });
    const ico = btn.createSpan({ cls: "hd-evo-btn-ico" });
    setIcon(ico, icon);
    btn.createSpan({ cls: "hd-evo-btn-label", text: label });
    btn.addEventListener("click", onClick);
    return btn;
}

function createChangeChip(parent: HTMLElement, kind: string, text: string): void {
    parent.createSpan({ cls: "hd-evo-chip", attr: { "data-kind": kind }, text });
}

function addSummaryChips(parent: HTMLElement, changes: StructureChange[]): void {
    const c = countChanges(changes);
    if (c.added) createChangeChip(parent, "add", `+${c.added} 新增`);
    if (c.removed) createChangeChip(parent, "remove", `-${c.removed} 删除`);
    if (c.renamed) createChangeChip(parent, "rename", `~${c.renamed} 改名`);
    if (c.leveled) createChangeChip(parent, "level", `⇅${c.leveled} 升降级`);
}

export class EvolutionModal extends Modal {
    private data: EvolutionData;

    constructor(app: App, data: EvolutionData) {
        super(app);
        this.data = data;
    }

    onOpen(): void {
        applyModalLanguage(this, { size: "lg" });
        this.modalEl.addClass("hd-evo-modal");
        this.titleEl.setText("大纲演化史");

        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass("hd-evo");

        const meta = contentEl.createDiv({ cls: "hd-evo-meta" });
        const fileRow = meta.createDiv({ cls: "hd-evo-file-row" });
        const fileIco = fileRow.createSpan({ cls: "hd-evo-file-ico" });
        setIcon(fileIco, "history");
        fileRow.createSpan({ cls: "hd-evo-file-name", text: this.data.fileName });
        const comparisons = Math.max(0, this.data.points.length - 1);
        meta.createDiv({
            cls: "hd-evo-sub",
            text: `${this.data.filePath} · 共 ${this.data.points.length} 帧 · ${
                this.data.points.length > 1 ? `${comparisons} 次结构对比` : "只有起点"
            }`,
        });
        const readonly = meta.createDiv({ cls: "hd-evo-readonly" });
        const roIco = readonly.createSpan({ cls: "hd-evo-ro-ico" });
        setIcon(roIco, "lock");
        readonly.createSpan({ text: "只读查看历史快照与当前正文的结构差异，不改任何文件。" });

        const body = contentEl.createDiv({ cls: "hd-evo-body" });

        if (this.data.points.length === 0) {
            body.createDiv({ cls: "hd-evo-empty", text: "没有可对比的结构快照。" });
        } else if (this.data.points.length === 1) {
            body.createDiv({
                cls: "hd-evo-hint",
                text: "目前只有当前正文这一帧；下次生成自动备份后，这里会出现结构变化对比。",
            });
        }

        const lastChangedIndex = this.findLastChangedIndex();
        this.data.points.forEach((p, i) => this.renderFrame(body, p, i, i === lastChangedIndex));

        const footer = contentEl.createDiv({ cls: "modal-button-container hd-evo-footer" });
        createButton(footer, "复制演化报告", "copy", "secondary", () => void this.copyReport());
        createButton(footer, "关闭", "x", "primary", () => this.close());
    }

    onClose(): void {
        this.contentEl.empty();
    }

    private findLastChangedIndex(): number {
        for (let i = this.data.points.length - 1; i >= 1; i--) {
            if ((this.data.points[i].changes ?? []).length > 0) return i;
        }
        return -1;
    }

    private renderFrame(parent: HTMLElement, point: EvolutionPoint, index: number, openDetails: boolean): void {
        const card = parent.createDiv({
            cls: "hd-evo-frame",
            attr: { "data-first": index === 0 ? "true" : "false" },
        });

        const head = card.createDiv({ cls: "hd-evo-frame-head" });
        const timeWrap = head.createDiv({ cls: "hd-evo-time-wrap" });
        timeWrap.createSpan({ cls: "hd-evo-time", text: point.label || formatTs(point.ts) });
        timeWrap.createSpan({ cls: "hd-evo-chapters", text: `${point.headings.length} 章` });

        const chips = head.createDiv({ cls: "hd-evo-chips" });
        if (index === 0) {
            createChangeChip(chips, "start", "起点");
        } else if ((point.changes ?? []).length === 0) {
            createChangeChip(chips, "same", "结构未变");
        } else {
            addSummaryChips(chips, point.changes ?? []);
        }

        if (index === 0) {
            const details = card.createEl("details", { cls: "hd-evo-details" });
            details.open = false;
            details.createEl("summary", {
                cls: "hd-evo-summary",
                text: point.headings.length > 0 ? `看起点结构（${point.headings.length} 章）` : "看起点结构",
            });
            if (point.headings.length === 0) {
                details.createDiv({ cls: "hd-evo-none", text: "（这一帧没有标题）" });
            } else {
                const list = details.createEl("ul", { cls: "hd-evo-head-list" });
                for (const h of point.headings) {
                    const li = list.createEl("li", { cls: "hd-evo-head-item" });
                    li.createSpan({ cls: "hd-evo-h-level", text: `H${h.level}` });
                    li.createSpan({ cls: "hd-evo-h-text", text: h.text });
                }
            }
            return;
        }

        const changes = point.changes ?? [];
        if (changes.length === 0) return;

        const details = card.createEl("details", { cls: "hd-evo-details" });
        details.open = openDetails;
        details.createEl("summary", {
            cls: "hd-evo-summary",
            text: `看这帧变了什么（${changes.length} 项）`,
        });
        const list = details.createEl("ul", { cls: "hd-evo-change-list" });
        for (const ch of changes) {
            list.createEl("li", {
                cls: "hd-evo-change",
                attr: { "data-kind": ch.type },
                text: changeLabel(ch),
            });
        }
    }

    private async copyReport(): Promise<void> {
        const text = formatEvolutionReport(this.data.fileName, this.data.points);
        try {
            await navigator.clipboard.writeText(text);
            new Notice("已复制演化报告");
        } catch (e) {
            console.error("[outline-evolution] 复制失败:", e);
            new Notice("复制失败：剪贴板不可用。");
        }
    }
}
