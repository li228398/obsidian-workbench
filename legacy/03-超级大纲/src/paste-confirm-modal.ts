import { App, Modal, setIcon } from "obsidian";
import { HeadingInfo } from "./types";

/** 粘贴检测命中：一个被判定为"已收录"的标题及其跨文档/同文档命中 */
export interface PasteHit {
    title: string;
    hits: HeadingInfo[];
    same: HeadingInfo[];
}

export interface PasteConfirmCallbacks {
    /** 仍要粘贴（手动插入原文） */
    onPaste: () => void;
    /** 仅插入指向已收录文档的链接，不重复创建内容 */
    onLink: () => void;
    /** 取消，什么都不做 */
    onCancel: () => void;
}

/**
 * S1 粘贴前拦截弹窗：粘贴内容包含"已收录"标题时，在落盘前弹出三选，
 * 取代事后才告知的 Notice。对应设置 pastePreCheck（默认开）。
 */
export class PasteConfirmModal extends Modal {
    private collected: PasteHit[];
    private cb: PasteConfirmCallbacks;

    constructor(app: App, collected: PasteHit[], cb: PasteConfirmCallbacks) {
        super(app);
        this.collected = collected;
        this.cb = cb;
    }

    onOpen(): void {
        const { contentEl } = this;
        this.modalEl.addClass("hd-modal-root");
        contentEl.empty();
        contentEl.addClass("paste-confirm-modal");
        this.modalEl.addClass("hd-paste-modal-root");

        const head = contentEl.createDiv({ cls: "paste-confirm-head" });
        const headIcon = head.createSpan({ cls: "paste-confirm-head-icon" });
        setIcon(headIcon, "book-copy");
        head.createEl("h3", { text: "这篇好像已收录过", cls: "paste-confirm-title" });

        const desc = contentEl.createEl("div", { cls: "paste-confirm-desc" });
        if (this.collected.length === 1) {
            const c = this.collected[0];
            const base = c.hits.length > 0 ? c.hits : c.same;
            const files = [...new Set(base.map((h) => h.filePath.split("/").pop() ?? h.filePath))];
            const where = files.length <= 2 ? `《${files.join("》《")}》` : `共 ${files.length} 篇文档`;
            desc.setText(`《${c.title}》你之前已收录过（在${where}）。仍要粘贴吗？`);
        } else {
            desc.setText(`检测到 ${this.collected.length} 个标题可能已收录。仍要粘贴吗？`);
            const list = contentEl.createEl("ul", { cls: "paste-confirm-list" });
            for (const c of this.collected.slice(0, 10)) {
                list.createEl("li", { text: `《${c.title}》` });
            }
            if (this.collected.length > 10) {
                list.createEl("li", { text: `…等 ${this.collected.length} 个` });
            }
        }

        const row = contentEl.createDiv({ cls: "paste-confirm-btns" });
        row.createEl("button", { text: "取消", cls: "paste-confirm-btn-ghost" }, (btn) => {
            btn.addEventListener("click", () => {
                this.cb.onCancel();
                this.close();
            });
        });
        row.createEl("button", { text: "仅插入链接", cls: "paste-confirm-btn-second" }, (btn) => {
            btn.addEventListener("click", () => {
                this.cb.onLink();
                this.close();
            });
        });
        row.createEl("button", { text: "仍要粘贴", cls: "mod-cta paste-confirm-btn-cta" }, (btn) => {
            btn.addEventListener("click", () => {
                this.cb.onPaste();
                this.close();
            });
        });
    }

    onClose(): void {
        this.contentEl.empty();
    }
}
