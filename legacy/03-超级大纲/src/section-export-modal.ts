/**
 * 局部大纲导出弹窗：选章节 → 预览 → 指定目标笔记 → 导出。
 *
 * 只读原笔记、只**新建**目标笔记，绝不改动源笔记（拆分/合并由别的插件负责，
 * 这里只负责"把这一段原样抽出来"）。
 */
import { App, Modal, Notice, Setting, TFile, setIcon } from "obsidian";
import {
    BuildSectionOptions,
    SectionHeading,
    buildSectionMarkdown,
    computeSectionRange,
    sanitizeFileName,
} from "./section-export";

const PREVIEW_LINES = 14;

export class SectionExportModal extends Modal {
    private file: TFile;
    private headings: SectionHeading[];
    private lines: string[];
    private index: number;

    private promote = true;
    private includeSource = true;
    private sourceStyle: "hidden" | "callout";

    private previewEl: HTMLElement | null = null;
    private pathInput: any = null;
    /** 用户是否手动改过路径（改过就不随章节切换覆盖） */
    private pathDirty = false;

    constructor(
        app: App,
        file: TFile,
        lines: string[],
        headings: SectionHeading[],
        defaultIndex: number,
        sourceStyle: "hidden" | "callout"
    ) {
        super(app);
        this.file = file;
        this.lines = lines;
        this.headings = headings;
        this.index = Math.max(0, Math.min(defaultIndex, headings.length - 1));
        this.sourceStyle = sourceStyle;
    }

    private get current(): SectionHeading | null {
        return this.headings[this.index] ?? null;
    }

    private defaultPath(): string {
        const h = this.current;
        if (!h) return "";
        const name = sanitizeFileName(h.heading) || "未命名章节";
        const idx = this.file.path.lastIndexOf("/");
        const folder = idx > 0 ? this.file.path.slice(0, idx) : "";
        // 默认落到源笔记所在文件夹：与"长笔记拆成几篇塞进同一子文件夹"的用法一致
        return folder ? `${folder}/${name}.md` : `${name}.md`;
    }

    private buildContent(): string {
        const h = this.current;
        if (!h) return "";
        const range = computeSectionRange(this.headings, this.index, this.lines.length);
        const opts: BuildSectionOptions = {
            lines: this.lines,
            range,
            headingLevel: h.level,
            promote: this.promote,
            includeSource: this.includeSource,
            sourceStyle: this.sourceStyle,
            // 链接指向源笔记的原标题（导出后标题文字不变，仍可跳转回去）
            sourceLink: `[[${this.file.basename}#${h.heading}]]`,
        };
        return buildSectionMarkdown(opts);
    }

    onOpen(): void {
        const { contentEl } = this;
        this.modalEl.addClass("hd-modal-root", "section-export-modal-root");
        contentEl.empty();
        contentEl.addClass("section-export-modal");

        contentEl.createEl("h3", { text: "导出大纲章节" });

        // 源笔记信息：从一整行灰字改成图标 + 名称 + 数量胶囊
        const meta = contentEl.createDiv({ cls: "section-export-meta" });
        setIcon(meta.createSpan({ cls: "section-export-meta-ico" }), "file-text");
        meta.createSpan({ cls: "section-export-meta-name", text: this.file.basename });
        meta.createSpan({ cls: "section-export-pill", text: `共 ${this.headings.length} 个标题` });

        if (this.headings.length === 0) {
            const clean = contentEl.createDiv({ cls: "section-export-clean" });
            setIcon(clean.createSpan({ cls: "section-export-clean-ico" }), "info");
            clean.createSpan({ text: "当前笔记没有标题，无法导出章节。" });
            return;
        }

        // ===== 选择章节 + 预览（同一张卡：选哪段、长什么样是一件事）=====
        const sectionCard = contentEl.createDiv({ cls: "section-export-card" });
        new Setting(sectionCard)
            .setName("要导出的章节")
            .setDesc("导出范围 = 该标题到下一个同级或更高级标题之前（含子标题）")
            .addDropdown((d) => {
                this.headings.forEach((h, i) => {
                    d.addOption(String(i), `H${h.level}  ${h.heading}`);
                });
                d.setValue(String(this.index));
                d.onChange((v) => {
                    this.index = Number(v);
                    if (!this.pathDirty && this.pathInput) this.pathInput.setValue(this.defaultPath());
                    this.updatePreview();
                });
            });

        const previewHead = sectionCard.createDiv({ cls: "section-export-preview-head" });
        setIcon(previewHead.createSpan({ cls: "section-export-preview-ico" }), "eye");
        previewHead.createSpan({ cls: "section-export-preview-label", text: "预览" });
        previewHead.createSpan({
            cls: "section-export-preview-note",
            text: `最多 ${PREVIEW_LINES} 行`,
        });
        this.previewEl = sectionCard.createEl("pre", { cls: "section-export-preview" });
        this.updatePreview();

        // ===== 输出设置 =====
        const outCard = contentEl.createDiv({ cls: "section-export-card" });
        new Setting(outCard)
            .setName("目标笔记")
            .setDesc("可写子路径（如 存档/某章节.md）；已存在则自动改名，不会覆盖。")
            .addText((t) => {
                this.pathInput = t;
                t.setValue(this.defaultPath());
                t.onChange(() => (this.pathDirty = true));
            });

        new Setting(outCard)
            .setName("提升为顶层标题")
            .setDesc("把 H2→H1、H3→H2，让导出后的笔记自成一篇完整文章（代码块内的 # 不受影响）。")
            .addToggle((t) => t.setValue(this.promote).onChange((v) => {
                this.promote = v;
                this.updatePreview();
            }));

        new Setting(outCard)
            .setName("包含来源标注")
            .setDesc("在新笔记标题下方标注它来自哪篇笔记的哪个标题。")
            .addToggle((t) => t.setValue(this.includeSource).onChange((v) => {
                this.includeSource = v;
                this.updatePreview();
            }));

        // ===== 操作（吸底：预览再长也不用滚到底才点得到）=====
        const bar = new Setting(contentEl);
        bar.settingEl.addClass("section-export-bar");
        bar.addButton((b) => b.setButtonText("取消").onClick(() => this.close()));
        bar.addButton((b) => b.setButtonText("复制到剪贴板").onClick(() => void this.copyToClipboard()));
        bar.addButton((b) => b.setButtonText("创建笔记").setCta().onClick(() => void this.createNote()));
    }

    private updatePreview(): void {
        if (!this.previewEl) return;
        const content = this.buildContent();
        if (!content) {
            this.previewEl.setText("（无内容）");
            return;
        }
        const all = content.split("\n");
        const shown = all.slice(0, PREVIEW_LINES).join("\n");
        const more = all.length > PREVIEW_LINES ? `\n…（还有 ${all.length - PREVIEW_LINES} 行）` : "";
        this.previewEl.setText(`${shown}${more}\n\n—— 共 ${all.length} 行 / ${content.length} 字`);
    }

    private resolveTargetPath(): string | null {
        const raw = (this.pathInput?.getValue?.() ?? "").trim();
        if (!raw) {
            new Notice("请填写目标笔记路径。");
            return null;
        }
        let p = raw.endsWith(".md") ? raw : `${raw}.md`;
        // 清理非法字符，但保留 / 以便写子路径
        const idx = p.lastIndexOf("/");
        if (idx >= 0) {
            p = `${sanitizeFileName(p.slice(0, idx))}/${sanitizeFileName(p.slice(idx + 1))}`;
        } else {
            p = sanitizeFileName(p);
        }
        if (!p || p === ".md") {
            new Notice("目标笔记名不合法。");
            return null;
        }
        return p;
    }

    private async ensureFolder(path: string): Promise<void> {
        const idx = path.lastIndexOf("/");
        if (idx <= 0) return;
        const folder = path.slice(0, idx);
        if (this.app.vault.getAbstractFileByPath(folder)) return;
        await this.app.vault.createFolder(folder);
    }

    private async createNote(): Promise<void> {
        const target = this.resolveTargetPath();
        if (!target) return;
        const content = this.buildContent();
        if (!content) {
            new Notice("没有可导出的内容。");
            return;
        }
        try {
            await this.ensureFolder(target);
            let path = target;
            let counter = 1;
            // 绝不覆盖已有笔记：存在就加序号
            while (this.app.vault.getAbstractFileByPath(path)) {
                path = target.replace(/\.md$/, ` (${counter}).md`);
                counter++;
            }
            const created = await this.app.vault.create(path, content);
            const leaf = this.app.workspace.getLeaf("tab");
            await leaf.openFile(created);
            new Notice(`已导出到 ${path}（未修改原笔记）`);
        } catch (e) {
            console.error("[section-export] 创建笔记失败:", e);
            new Notice("导出失败，详情见控制台。");
        }
        this.close();
    }

    private async copyToClipboard(): Promise<void> {
        const content = this.buildContent();
        if (!content) {
            new Notice("没有可导出的内容。");
            return;
        }
        try {
            await navigator.clipboard.writeText(content);
            new Notice(`已复制 ${content.length} 字到剪贴板（未修改原笔记）。`);
        } catch (e) {
            console.error("[section-export] 复制失败:", e);
            new Notice("复制失败，详情见控制台。");
        }
    }

    onClose(): void {
        this.contentEl.empty();
    }
}

/** 找到"光标所在（或其上方最近）的标题"下标；没有则返回 -1 */
export function findEnclosingHeadingIndex(
    headings: SectionHeading[],
    cursorLine: number
): number {
    let best = -1;
    for (let i = 0; i < headings.length; i++) {
        if (headings[i].startLine <= cursorLine) best = i;
        else break;
    }
    return best;
}
