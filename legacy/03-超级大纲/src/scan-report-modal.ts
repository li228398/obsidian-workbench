import { App, Modal, setIcon } from "obsidian";

export interface ScanReportData {
    exactCnt: number;
    similarCnt: number;
    totalDupHeadings: number;
    fileCount: number;
    headingCount: number;
    pending: number;
    body: string;
    onOpenBoard: () => void;
    onOpenBrowser: () => void;
}

/** 全库体检报告弹窗（高价值1）。展示聚合统计 + 可一键跳转处理入口。 */
export class ScanReportModal extends Modal {
    private data: ScanReportData;

    constructor(app: App, data: ScanReportData) {
        super(app);
        this.data = data;
    }

    onOpen(): void {
        const { contentEl } = this;
        this.modalEl.addClass("hd-modal-root", "hd-scan-modal");
        contentEl.empty();

        // M5：标题里的 🔍 换成 scan-search 线性图标；结论条的 🎉 同理
        const title = contentEl.createDiv({ cls: "hd-scan-title" });
        setIcon(title.createSpan({ cls: "hd-scan-title-ico" }), "scan-search");
        title.createSpan({ text: "全库重复体检报告" });

        const summary = contentEl.createDiv({ cls: "hd-scan-summary" });
        const items: Array<[string, number, string]> = [
            ["扫描文件", this.data.fileCount, "hd-scan-stat-files"],
            ["标题总数", this.data.headingCount, "hd-scan-stat-head"], ["完全重复组", this.data.exactCnt, "hd-scan-stat-exact"],
            ["相似标题", this.data.similarCnt, "hd-scan-stat-similar"],
            ["待处理任务", this.data.pending, "hd-scan-stat-pending"],
        ];
        for (const [label, n, cls] of items) {
            const item = summary.createDiv({ cls: `hd-scan-stat ${cls}` });
            item.createDiv({ text: String(n), cls: "hd-scan-stat-num" });
            item.createDiv({ text: label, cls: "hd-scan-stat-label" });
        }

        const verdict = contentEl.createDiv({ cls: "hd-scan-verdict" });
        const verdictIcon = verdict.createSpan({ cls: "hd-scan-verdict-ico" });
        if (this.data.exactCnt === 0 && this.data.similarCnt === 0) {
            setIcon(verdictIcon, "circle-check");
            verdict.createSpan({ text: "当前库没有检测到重复或相似标题，保持得很好！" });
            verdict.addClass("hd-scan-verdict-ok");
        } else {
            setIcon(verdictIcon, "triangle-alert");
            verdict.createSpan({
                text:
                    `共发现 ${this.data.exactCnt} 组完全重复 + ${this.data.similarCnt} 个相似标题，` +
                    `建议尽快清理（待处理 ${this.data.pending} 条）。`,
            });
            verdict.addClass("hd-scan-verdict-warn");
        }

        const pre = contentEl.createEl("pre", { cls: "hd-scan-body" });
        pre.setText(this.data.body);

        const actions = contentEl.createDiv({ cls: "hd-scan-actions" });
        const boardBtn = actions.createEl("button", {
            text: "打开最近 7 天任务视图", cls: "mod-cta",
        });
        boardBtn.addEventListener("click", () => {
            this.data.onOpenBoard();
            this.close();
        });
        const browserBtn = actions.createEl("button", {
            text: "打开重复浏览器",
        });
        browserBtn.addEventListener("click", () => {
            this.data.onOpenBrowser();
            this.close();
        });

        contentEl.createEl("p", {
            text: "提示：完全重复组可在「重复浏览器」中逐个对比/合并；相似标题需人工判断是否为同一主题的不同表述。", cls: "hd-scan-tip",
        });
    }

    onClose(): void {
        this.contentEl.empty();
    }
}
