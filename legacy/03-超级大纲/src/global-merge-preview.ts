import { copyToClipboard } from "../../../../core/ui/clipboard.ts";
import { App, Modal, TFile, Notice } from "obsidian";
import { applyModalLanguage } from "../../../../core/ui/modal-language.ts";
import { HeadingIndex } from "./heading-index";
import { HeadingInfo } from "./types";

/**
 * 全局合并去重预览（v2.0.59+）。
 *
 * 作用：把全库所有「完全重复」标题（coreTitle 相同，不含相似组）汇总成一个只读预览，
 * 每个唯一标题展示其合并后的正文（正文并集去重），可按重复次数排序、可一键导出 Markdown。
 * 全程只读取、不修改任何原文件。
 *
 * 设计要点（对齐用户需求）：
 * - 仅完全重复：用 headingIndex.getExactGroups()，相似组不参与合并。
 * - 含子树：每个出现位置按其自身 contentRange（已按「下一个同级或更高级标题」截断）截取正文，
 *   因此 H1 与 H2 同名的重复也能各自取对范围（等级不同的历史疏忽被自然消解）。
 * - 真正并集去重：多出现位置的段落按「去空白归一」后的文本去重，保留首见顺序，非简单拼接。
 * - 排序：按出现处数（重复次数）降序，次数相同按正文总字数降序，再按标题字典序。
 * - 渲染层级：取该组出现最多的层级（并列取层级号最小者，即 H1 优先），并在来源行标注各级分布。
 */
export class GlobalMergePreviewModal extends Modal {
    private headingIndex: HeadingIndex;
    /** 可选：只预览指定 coreTitle 列表的组；为空则预览全部完全重复组 */
    private coreTitles?: string[];
    private built: Array<{
        coreTitle: string;
        level: number;
        count: number;
        levelBreakdown: string;
        sources: string[];
        merged: string;
    }> = [];
    private totalOccurrences = 0;

    constructor(app: App, headingIndex: HeadingIndex, coreTitles?: string[]) {
        super(app);
        this.headingIndex = headingIndex;
        this.coreTitles = coreTitles;
    }

    onOpen(): void {
        applyModalLanguage(this, { size: "lg" });
        const { contentEl } = this;
        this.modalEl.addClass("hd-modal-root");
        contentEl.empty();
        contentEl.addClass("gmp-modal");

        contentEl.createEl("h2", { text: "全局合并去重预览", cls: "gmp-title" });
        contentEl.createEl("p", {
            text: "正在读取完全重复标题并合并正文…",
            cls: "gmp-intro",
        });

        void this.build().then((groups) => {
            contentEl.empty();
            contentEl.addClass("gmp-modal");
            if (groups.length === 0) {
                contentEl.createEl("h2", { text: "全局合并去重预览", cls: "gmp-title" });
                const emptyText = this.coreTitles?.length
                    ? "选中的标题组不存在或不满足「完全重复 ≥2 处」的条件，无需合并预览。"
                    : "当前库（按当前标题等级范围）没有发现「完全重复」的标题，无需合并预览。";
                contentEl.createEl("p", {
                    text: emptyText,
                    cls: "gmp-empty",
                });
                return;
            }
            this.render(groups);
        });
    }

    /** 读盘 + 合并，返回按重复次数排序的组列表 */
    private async build(): Promise<
        Array<{ coreTitle: string; level: number; count: number; levelBreakdown: string; sources: string[]; merged: string }>
    > {
        const exactGroups = this.headingIndex.getExactGroups();
        const sourceEntries = this.coreTitles?.length
            ? this.coreTitles
                  .map((t) => [t, exactGroups.get(t) ?? []] as [string, HeadingInfo[]])
                  .filter(([, infos]) => infos.length > 1)
            : Array.from(exactGroups.entries()).filter(([, infos]) => infos.length > 1);

        const entries = await Promise.all(
            sourceEntries.map(async ([coreTitle, infos]) => {
                const bodies = await Promise.all(infos.map((i) => this.readSectionBody(i)));
                const merged = unionDedupSections(bodies.filter((b) => b.length > 0));
                return { coreTitle, infos, merged };
            })
        );

        // 排序：重复次数降序 → 合正文字数降序 → 标题字典序
        entries.sort((a, b) => {
            if (b.infos.length !== a.infos.length) return b.infos.length - a.infos.length;
            if (b.merged.length !== a.merged.length) return b.merged.length - a.merged.length;
            return a.coreTitle.localeCompare(b.coreTitle);
        });

        this.totalOccurrences = entries.reduce((s, e) => s + e.infos.length, 0);
        this.built = entries.map((e) => ({
            coreTitle: e.coreTitle,
            level: chooseHeadingLevel(e.infos),
            count: e.infos.length,
            levelBreakdown: levelBreakdownText(e.infos),
            sources: e.infos.map((i) => i.filePath),
            merged: e.merged,
        }));
        return this.built;
    }

    private render(
        groups: Array<{ coreTitle: string; level: number; count: number; levelBreakdown: string; sources: string[]; merged: string }>
    ): void {
        const { contentEl } = this;

        contentEl.createEl("h2", { text: "全局合并去重预览", cls: "gmp-title" });
        contentEl.createEl("p", {
            text: `共 ${groups.length} 组完全重复标题，涉及 ${this.totalOccurrences} 处；已按重复次数排序，正文为各来源的「并集去重」（未修改任何原文件）。`,
            cls: "gmp-intro",
        });

        const body = contentEl.createDiv({ cls: "gmp-body" });
        for (const g of groups) {
            const card = body.createDiv({ cls: "gmp-card" });
            const hash = "#".repeat(Math.max(1, Math.min(6, g.level)));
            card.createEl("div", {
                text: `${hash} ${g.coreTitle}`,
                cls: "gmp-card-title",
            });
            const meta = card.createEl("div", { cls: "gmp-card-meta" });
            meta.textContent = `重复 ${g.count} 处（${g.levelBreakdown}）`;
            card.createEl("div", {
                text: `来源：${g.sources.join("、")}`,
                cls: "gmp-card-sources",
            });
            const pre = card.createEl("pre", { cls: "gmp-card-pre" });
            pre.textContent = g.merged || "（该组所有重复处均无正文内容）";
        }

        // 底部操作栏
        const footer = contentEl.createDiv({ cls: "gmp-footer" });
        const exportBtn = footer.createEl("button", {
            text: "导出到 Markdown",
            cls: "mod-cta",
        });
        exportBtn.addEventListener("click", () => void this.exportMarkdown());

        const copyBtn = footer.createEl("button", { text: "复制全部" });
        copyBtn.addEventListener("click", async () => {
            try {
                await copyToClipboard(this.toMarkdown());
                new Notice("已复制全局合并预览");
            } catch {
                new Notice("复制失败，请手动选择文本复制");
            }
        });
    }

    /** 读取某标题子树的正文（contentRange 已按下级边界截断，含子标题） */
    private async readSectionBody(info: HeadingInfo): Promise<string> {
        try {
            const file = this.app.vault.getAbstractFileByPath(info.filePath);
            if (!(file instanceof TFile)) return "";
            const content = await this.app.vault.cachedRead(file);
            const lines = content.split("\n");
            const cr = info.contentRange;
            if (!cr || cr.endLine < cr.startLine) return "";
            const start = Math.max(0, cr.startLine);
            const end = Math.min(lines.length - 1, cr.endLine);
            if (end < start) return "";
            return lines.slice(start, end + 1).join("\n").trim();
        } catch {
            return "";
        }
    }

    /** 生成完整 Markdown（预览与导出共用，保证所见即所得） */
    private toMarkdown(): string {
        const lines: string[] = [];
        lines.push("# 全局合并去重预览");
        lines.push("");
        lines.push(
            `> 由「超级大纲」生成，仅作预览，未修改任何原文件。\n> 生成时间：${new Date().toLocaleString()}\n> 共 ${this.built.length} 组完全重复标题，涉及 ${this.totalOccurrences} 处。`
        );
        lines.push("");
        lines.push("---");
        lines.push("");
        for (const g of this.built) {
            const hash = "#".repeat(Math.max(1, Math.min(6, g.level)));
            lines.push(`${hash} ${g.coreTitle}`);
            lines.push("");
            lines.push(`> 重复 ${g.count} 处（${g.levelBreakdown}） · 来源：${g.sources.join("、")}`);
            lines.push("");
            lines.push(g.merged || "（该组所有重复处均无正文内容）");
            lines.push("");
            lines.push("---");
            lines.push("");
        }
        return lines.join("\n");
    }

    private async exportMarkdown(): Promise<void> {
        const md = this.toMarkdown();
        let fileName = "全局合并去重预览.md";
        let counter = 1;
        while (this.app.vault.getAbstractFileByPath(fileName)) {
            fileName = `全局合并去重预览 (${counter}).md`;
            counter++;
        }
        try {
            const file = await this.app.vault.create(fileName, md);
            const leaf = this.app.workspace.getLeaf("tab");
            await leaf.openFile(file);
            new Notice(`已导出：${fileName}（未修改原文件）`);
        } catch (e) {
            new Notice("导出失败：" + (e instanceof Error ? e.message : String(e)));
        }
    }

    onClose(): void {
        const { contentEl } = this;
        contentEl.empty();
    }
}

/**
 * 正文并集去重：按空行切分为段落，段落内部空白归一后做去重，保留首见顺序。
 * 空段落直接丢弃；完全一致的段落只保留一份（真正的并集，而非简单拼接）。
 */
export function unionDedupSections(bodies: string[]): string {
    const seen = new Set<string>();
    const blocks: string[] = [];
    for (const body of bodies) {
        if (!body) continue;
        const parts = body.split(/\n[ \t]*\n/);
        for (const p of parts) {
            const trimmed = p.trim();
            if (!trimmed) continue;
            const key = trimmed.replace(/\s+/g, " ");
            if (seen.has(key)) continue;
            seen.add(key);
            blocks.push(trimmed);
        }
    }
    return blocks.join("\n\n");
}

/** 选渲染层级：取出现最多的层级；并列时取层级号最小者（H1 优先） */
export function chooseHeadingLevel(infos: HeadingInfo[]): number {
    const freq = new Map<number, number>();
    for (const i of infos) freq.set(i.level, (freq.get(i.level) ?? 0) + 1);
    let best = 6;
    let bestCount = -1;
    for (const [lvl, c] of freq) {
        if (c > bestCount || (c === bestCount && lvl < best)) {
            best = lvl;
            bestCount = c;
        }
    }
    return best;
}

/** 层级分布文本，如 "H2 ×2, H1 ×1" */
export function levelBreakdownText(infos: HeadingInfo[]): string {
    const freq = new Map<number, number>();
    for (const i of infos) freq.set(i.level, (freq.get(i.level) ?? 0) + 1);
    return Array.from(freq.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([lvl, c]) => `H${lvl} ×${c}`)
        .join(", ");
}
