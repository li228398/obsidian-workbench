/**
 * 「大纲演化史」弹窗（V1 · 候选 B，2026-12-07）
 *
 * 取数：当前文件的全部快照（`.hdd-backups/` 与旧目录的同目录备份）+ 当前正文，
 * 按时间正序交给 `buildEvolution`，逐段显示「多少章 + 增删改名」。
 *
 * ⚠️ 只读：读备份、读正文、写剪贴板。不写文件、不改标题、不生成新笔记。
 * 与「章节健康度」（此刻的问题）、「成书体检」（跨篇的问题）刻意分开，这里只讲时间。
 */
import { App, Modal, Notice, setIcon, TFile } from "obsidian";
import { pill } from "./design/kit";
import { listBackupsFor, readBackup } from "./backup-store";
import { backupTsOf } from "./backup-paths";
import {
    buildEvolution,
    changeLabel,
    countChanges,
    formatEvolutionReport,
    formatTs,
    isChanged,
    type EvolutionPoint,
} from "./evolution";
import { enableListArrowNav, makeKeyboardActivatable } from "./utils";

/** 快照最多纳入多少份：KEEP_BACKUPS 默认 10，留余量 */
const MAX_SNAPSHOTS = 24;

interface EvolutionData {
    fileName: string;
    filePath: string;
    points: EvolutionPoint[];
    snapshotCount: number;
}

/**
 * 从备份路径取时间戳（`….hdd-bak-20261205T142233123`）。
 * 注意：`backupTimestamp` 用的是 UTC（ISO 去掉符号），所以这里按 UTC 还原，
 * 显示时再交给 `formatTs` 转本地时区。
 */
export function tsOfBackup(path: string): number {
    const raw = backupTsOf(path)
    const m = raw.match(/^(\d{4})(\d{2})(\d{2})T?(\d{2})(\d{2})(\d{2})/)
    if (!m) return 0
    const ms = raw.length > 14 ? Number(raw.slice(14, 17)) || 0 : 0
    const utc = Date.UTC(
        Number(m[1]),
        Number(m[2]) - 1,
        Number(m[3]),
        Number(m[4]),
        Number(m[5]),
        Number(m[6]),
        ms,
    )
    return Number.isFinite(utc) ? utc : 0
}

/** 收集一份文档的演化序列（只读） */
export async function collectEvolution(app: App, file: TFile): Promise<EvolutionData> {
    const inputs: Array<{ ts: number; label: string; markdown: string }> = []

    let backups: string[] = []
    try {
        backups = await listBackupsFor(app, file.path)
    } catch {
        backups = []
    }
    // listBackupsFor 是倒序（新在前），取最近若干份后按时间正序
    const picked = backups.slice(0, MAX_SNAPSHOTS)
    for (const path of picked) {
        const ts = tsOfBackup(path)
        if (!ts) continue
        const text = await readBackup(app, path)
        if (text == null) continue
        inputs.push({ ts, label: formatTs(ts), markdown: text })
    }

    // 当前正文放在最后：演化史的终点永远是"现在"
    let current = ""
    try {
        current = await app.vault.cachedRead(file)
    } catch {
        /* 读不到就不加当前这一帧 */
        current = ""
    }
    if (current) inputs.push({ ts: Date.now(), label: "当前", markdown: current })

    return {
        fileName: file.basename,
        filePath: file.path,
        points: buildEvolution(inputs),
        snapshotCount: inputs.length,
    }
}

class EvolutionModal extends Modal {
    private data: EvolutionData;

    constructor(app: App, data: EvolutionData) {
        super(app);
        this.data = data;
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass("hd-evo-modal");
        this.modalEl.addClass("hd-modal-root");
        enableListArrowNav(contentEl);

        const title = contentEl.createDiv({ cls: "hd-scan-title" });
        setIcon(title.createSpan({ cls: "hd-scan-title-ico" }), "history");
        title.createSpan({ text: "大纲演化史" });

        const meta = contentEl.createDiv({ cls: "hd-evo-meta" });
        meta.createSpan({ cls: "hd-evo-file", text: this.data.fileName });
        pill(meta, `${this.data.points.length} 帧`);
        pill(meta, {
            text: this.data.points.length > 1 ? `${this.data.points.length - 1} 次变化对比` : "只有起点",
        });

        const ro = contentEl.createDiv({ cls: "hd-evo-readonly" });
        setIcon(ro.createSpan({ cls: "hd-evo-readonly-ico" }), "shield-check");
        ro.createSpan({ text: "只读：读历史快照与当前正文，不修改任何文件。" });

        if (this.data.points.length === 0) {
            const empty = contentEl.createDiv({ cls: "hd-evo-empty" });
            empty.createSpan({ text: "还没有历史快照，无法对比。改动并保存一次后，插件记下第一份备份即可。" });
            this.renderActions(contentEl);
            return;
        }

        if (this.data.points.length === 1) {
            const only = contentEl.createDiv({ cls: "hd-evo-empty" });
            only.createSpan({
                text: "目前只有一帧（当前正文），没有可对比的历史。等下次自动备份后再看，就能看到章节怎么变了。",
            });
        }

        const list = contentEl.createDiv({ cls: "hd-evo-list" });
        for (const p of this.data.points) this.renderPoint(list, p);

        this.renderActions(contentEl);
    }

    private renderPoint(parent: HTMLElement, p: EvolutionPoint): void {
        const row = parent.createDiv({ cls: "hd-evo-row" });
        const head = row.createDiv({ cls: "hd-evo-row-head" });

        head.createSpan({ cls: "hd-evo-time", text: p.ts === 0 ? p.label : formatTs(p.ts) });
        head.createSpan({ cls: "hd-evo-count", text: `${p.headings.length} 章` });

        if (p.changes === null) {
            head.createSpan({ cls: "hd-evo-chip is-base", text: "起点" });
        } else if (!isChanged(p.changes)) {
            head.createSpan({ cls: "hd-evo-chip is-same", text: "结构未变" });
        } else {
            const c = countChanges(p.changes);
            if (c.added) head.createSpan({ cls: "hd-evo-chip is-add", text: `+${c.added}` });
            if (c.removed) head.createSpan({ cls: "hd-evo-chip is-del", text: `-${c.removed}` });
            if (c.renamed) head.createSpan({ cls: "hd-evo-chip is-ren", text: `~${c.renamed}` });
            if (c.leveled) head.createSpan({ cls: "hd-evo-chip is-lvl", text: `⇅${c.leveled}` });
        }

        if (p.changes && p.changes.length > 0) {
            const details = row.createEl("details", { cls: "hd-evo-details" });
            details.createEl("summary", { text: "看这帧变了什么" });
            const ul = details.createEl("ul", { cls: "hd-evo-changes" });
            for (const ch of p.changes) {
                const li = ul.createEl("li", { cls: `hd-evo-change is-${ch.type}`, text: changeLabel(ch) });
                makeKeyboardActivatable(li, changeLabel(ch));
            }
        }
    }

    private renderActions(parent: HTMLElement): void {
        const actions = parent.createDiv({ cls: "hd-evo-actions" });
        const copy = actions.createEl("button", { cls: "mod-cta", text: "复制演化报告" });
        copy.addEventListener("click", () => {
            const text = formatEvolutionReport(this.data.fileName, this.data.points);
            void navigator.clipboard.writeText(text).then(() => {
                new Notice("演化报告已复制");
            });
        });
        const close = actions.createEl("button", { text: "关闭" });
        close.addEventListener("click", () => this.close());
    }

    onClose(): void {
        this.contentEl.empty();
    }
}

/** 入口：对当前文件打开演化史；没有历史时也给一句明确的话，不是静默空白 */
export async function openEvolutionReport(app: App, file: TFile): Promise<void> {
    const data = await collectEvolution(app, file);
    if (data.points.length === 0) {
        new Notice("还没有历史快照：先保存一次改动，等插件记下第一份备份后再看。");
    }
    new EvolutionModal(app, data).open();
}
