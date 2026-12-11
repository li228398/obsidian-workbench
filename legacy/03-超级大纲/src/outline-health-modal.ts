/**
 * 章节健康度报告弹窗。
 *
 * 只读展示 + 点击跳转，不改文件：体检结论交给用户判断，插件不自动"修正"笔记结构。
 * 分析逻辑全在 `outline-health.ts`（纯函数、可单测），本文件只负责取数、渲染、跳转。
 */
import { App, Modal, Notice, MarkdownView, setIcon } from "obsidian";
import { pill } from "./design/kit";
import type { TFile } from "obsidian";
import {
    analyzeOutlineHealth,
    HEALTH_KIND_META,
    HEALTH_KIND_ORDER,
    HealthIssue,
    HealthReport,
    OutlineHeadingLite,
} from "./outline-health";
import { makeKeyboardActivatable, enableListArrowNav } from "./utils";

/** 读取当前笔记 → 分析 → 弹报告。文件没有标题时直接提示，不弹空窗。 */
export async function openOutlineHealthReport(
    app: App,
    file: TFile,
    mode: "chinese" | "english",
    sectionWordLimit?: number
): Promise<void> {
    const cache = app.metadataCache.getFileCache(file);
    const rawHeadings = cache?.headings ?? [];
    if (rawHeadings.length === 0) {
        new Notice("当前笔记没有标题，无法做章节体检。");
        return;
    }

    const headings: OutlineHeadingLite[] = rawHeadings.map((h) => ({
        heading: h.heading,
        level: h.level,
        startLine: h.position.start.line,
    }));

    const content = await app.vault.cachedRead(file);
    const report = analyzeOutlineHealth(headings, content.split("\n"), { mode, sectionWordLimit });
    new OutlineHealthModal(app, file, report, mode).open();
}

export class OutlineHealthModal extends Modal {
    private file: TFile;
    private report: HealthReport;
    private mode: "chinese" | "english";

    constructor(app: App, file: TFile, report: HealthReport, mode: "chinese" | "english") {
        super(app);
        this.file = file;
        this.report = report;
        this.mode = mode;
    }

    onOpen(): void {
        const { contentEl } = this;
        this.modalEl.addClass("hd-modal-root");
        contentEl.empty();
        contentEl.addClass("health-report-modal");
        enableListArrowNav(contentEl);

        // M5-b：标题与全库体检对齐——图标 + 同一套标题排版，不再用裸 h3
        const title = contentEl.createDiv({ cls: "hd-scan-title hd-health-title" });
        setIcon(title.createSpan({ cls: "hd-scan-title-ico" }), "activity");
        title.createSpan({ text: "章节健康度报告" });

        const unit = this.mode === "chinese" ? "字" : "词";
        const issues = this.report.issues;
        // M5：摘要从一整行灰字拆成「文件名 + 三枚胶囊」，数量与层级各自可扫
        const summary = contentEl.createDiv({ cls: "health-report-summary hd-health-meta" });
        summary.createSpan({ cls: "hd-health-file", text: this.file.basename });
        pill(summary, `全文 ${this.report.totalCount} ${unit}`);
        if (this.report.analysisLevel > 0) {
            pill(summary, `占比层级 H${this.report.analysisLevel}`);
        }
        pill(summary, {
            text: `共 ${issues.length} 处建议`,
            tone: issues.length > 0 ? "pending" : "neutral",
        });

        if (issues.length === 0) {
            const ok = contentEl.createDiv({ cls: "health-report-clean hd-health-clean" });
            setIcon(ok.createSpan({ cls: "hd-health-clean-ico" }), "circle-check");
            ok.createSpan({
                text: "未发现明显问题（无空章节、无层级跳级、无过深嵌套、分节占比均衡、无过长章节）。",
            });
            return;
        }

        for (const kind of HEALTH_KIND_ORDER) {
            let group = issues.filter((i) => i.kind === kind);
            if (group.length === 0) continue;
            // 「章节过长」按字数**降序**：用户想知道"最该先拆的是哪一节"，
            // 按行号排会把最肥的那条埋在文档中间，等于没提示
            if (kind === "too-long") {
                group = [...group].sort((a, b) => (b.words ?? 0) - (a.words ?? 0));
            }

            const meta = HEALTH_KIND_META[kind];
            const groupTitle = contentEl.createDiv({
                cls: "health-report-group-title hd-health-group",
            });
            groupTitle.createSpan({ cls: "hd-health-group-label", text: meta.label });
            groupTitle.createSpan({ cls: "hd-health-group-count", text: String(group.length) });

            const list = contentEl.createDiv({ cls: "health-report-list" });
            for (const issue of group) {
                this.renderIssueRow(list, issue);
            }
        }
    }

    private renderIssueRow(parent: HTMLElement, issue: HealthIssue): void {
        const row = parent.createDiv({ cls: "health-report-row" });
        row.createSpan({
            cls: `health-report-level health-report-kind-${issue.kind}`,
            text: `H${issue.level}`,
        });
        row.createSpan({ cls: "health-report-heading", text: issue.heading || "(空标题)" });
        row.createSpan({ cls: "health-report-detail", text: issue.detail });

        makeKeyboardActivatable(row, `跳转到 ${issue.heading}`);
        row.addEventListener("click", () => {
            this.close();
            jumpToHeading(this.app, this.file.path, issue.line, issue.heading, issue.level);
        });
    }

    onClose(): void {
        this.contentEl.empty();
    }
}

/**
 * 跳转到笔记的某个标题行。
 * ⚠️ 点击发生在弹窗/侧边栏时 activeLeaf 可能已经不是正文叶子，直接用
 * getActiveViewOfType 会拿到 null → 跳转静默失效。故先按「正在显示该文件的叶子」找，
 * 找不到再回退到当前活动 Markdown 视图（与字数面板 navigateToHeading 同一套处理）。
 */
export function jumpToHeading(
    app: App,
    filePath: string,
    line: number,
    heading: string,
    level: number
): void {
    const leaf =
        app.workspace
            .getLeavesOfType("markdown")
            .find((l) => (l.view as MarkdownView).file?.path === filePath) ??
        app.workspace.getActiveViewOfType(MarkdownView)?.leaf;
    if (!leaf) {
        new Notice("未找到正在显示该文件的正文视图，无法跳转");
        return;
    }

    app.workspace.setActiveLeaf(leaf, { focus: true });
    const view = leaf.view as MarkdownView;
    const editor = view.editor;

    if (editor) {
        editor.setCursor({ line, ch: 0 });
        editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
        return;
    }

    // 阅读（预览）模式：滚动到渲染后的对应层级标题
    const previewEl = view.contentEl.querySelector(".markdown-preview-view");
    if (!previewEl) return;
    const els = Array.from(previewEl.querySelectorAll("h1, h2, h3, h4, h5, h6")) as HTMLElement[];
    const target =
        els.find((el) => el.tagName === `H${level}` && el.textContent?.trim() === heading) ??
        els.find((el) => el.textContent?.trim() === heading);
    target?.scrollIntoView({ block: "center" });
}
