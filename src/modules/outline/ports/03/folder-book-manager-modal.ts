/**
 * 书库管理弹窗：重命名 / 含子文件夹开关 / 移除。
 *
 * 「收藏」这个高频动作放在书籍大纲面板的 ☆ 按钮上一键完成（不弹窗），
 * 这里只承载低频、需要看清全貌的管理动作，两条路径互不干扰。
 *
 * ⚠️ 移除书库条目**不会动你的任何笔记**——它只是不再把这个文件夹当一本书看待，
 * 随时可以重新收藏。所以弹窗里明确写出这一点，避免用户误以为会删文件。
 */
import { App, Modal, Notice, Setting, setIcon } from "obsidian";
import { applyModalLanguage } from "../../../../core/ui/modal-language.ts";
import { FolderBookStore } from "./folder-books";
import { collectFilesInFolder, NOTICE_MS } from "./utils";

/** 重命名输入框：插件内没有通用 prompt，这里给一个最小实现 */
export class FolderBookNameModal extends Modal {
    private value: string;
    private onSubmit: (name: string | null) => void;
    private settled = false;

    constructor(app: App, title: string, initial: string, onSubmit: (name: string | null) => void) {
        super(app);
        this.titleEl.setText(title);
        this.value = initial;
        this.onSubmit = onSubmit;
    }

    onOpen(): void {
        applyModalLanguage(this, { size: "sm" });
        const { contentEl } = this;
        this.modalEl.addClass("hd-modal-root", "hdfb-name-modal-root");
        contentEl.empty();
        contentEl.addClass("hdfb-name-modal");
        new Setting(contentEl)
            .setName("书名")
            .setDesc("只影响书库里的显示，不会改动任何笔记或文件夹")
            .addText((t) => {
                t.setValue(this.value).setPlaceholder("书名").onChange((v) => {
                    this.value = v;
                });
                t.inputEl.addEventListener("keydown", (e: KeyboardEvent) => {
                    if (e.key === "Enter" && !e.isComposing) {
                        e.preventDefault();
                        this.submit(this.value);
                    }
                });
                // 打开即聚焦全选：改名是最常见的动作，省一次点击
                t.inputEl.focus();
                t.inputEl.select();
            });

        new Setting(contentEl)
            .addButton((b) =>
                b.setButtonText("取消").onClick(() => {
                    this.submit(null);
                })
            )
            .addButton((b) =>
                b.setCta()
                    .setButtonText("确定")
                    .onClick(() => {
                        this.submit(this.value);
                    })
            );
    }

    private submit(name: string | null): void {
        if (this.settled) return;
        this.settled = true;
        this.onSubmit(name === null ? null : name.trim() || null);
        this.close();
    }

    onClose(): void {
        this.contentEl.empty();
        if (!this.settled) this.submit(null);
    }
}

export class FolderBookManagerModal extends Modal {
    private store: FolderBookStore;

    constructor(app: App, store: FolderBookStore) {
        super(app);
        this.store = store;
    }

    onOpen(): void {
        applyModalLanguage(this, { size: "md" });
        // M4：补 hd-modal-root —— 移动端统一兜底（按钮/输入热区、单列）只认这个类
        this.modalEl.addClass("hd-modal-root", "hdfb-manager-modal");
        this.render();
    }

    private render(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass("hdfb-manager");
        this.titleEl.setText(`书库（${this.store.count} 本）`);

        // M4：说明条从"一整段灰字"改成带 info 线性图标的提示条 —— 这条是"移除不会删笔记"的
        // 安全提示，原先和空态同一弱样式，最容易被跳过。
        const hint = contentEl.createDiv({ cls: "hdfb-hint" });
        setIcon(hint.createSpan({ cls: "hdfb-hint-ico" }), "info");
        hint.createSpan({
            text: "一本书 = 一个被收藏的文件夹。移除只会取消收藏，不会删除你的任何笔记。",
        });

        const books = this.store
            .list()
            .slice()
            .sort((a, b) => a.name.localeCompare(b.name, "zh"));

        if (books.length === 0) {
            const empty = contentEl.createDiv({ cls: "hdfb-manager-empty" });
            setIcon(empty.createSpan({ cls: "hdfb-empty-ico" }), "sparkles");
            empty.createSpan({
                text: "还没有收藏任何书。打开一篇拆分后的笔记，在「书籍大纲」面板点 ☆ 即可把当前文件夹收藏成一本。",
            });
            return;
        }

        const allFiles = this.app.vault.getMarkdownFiles();
        // M4：条目收进可滚动的卡片列表，书目多时不再把弹窗拉成一整屏
        const list = contentEl.createDiv({ cls: "hdfb-list" });
        for (const book of books) {
            const n = collectFilesInFolder(allFiles, book.folderPath, book.recursive).length;
            const card = list.createDiv({ cls: "hdfb-book" });
            const row = new Setting(card)
                .setName(book.name)
                .setDesc(
                    `${book.folderPath === "/" ? "库根目录" : book.folderPath} · ${n} 篇${
                        book.recursive ? " · 含子文件夹" : ""
                    }`
                );

            row.addButton((b) =>
                b
                    .setIcon("pencil")
                    .setButtonText("重命名")
                    .setTooltip("改书库里的显示名")
                    .onClick(() => {
                        new FolderBookNameModal(this.app, "重命名", book.name, (name) => {
                            if (!name) return;
                            this.store.rename(book.id, name);
                            void this.store.saveNow();
                            this.render();
                        }).open();
                    })
            );

            row.addButton((b) => {
                // 原来靠按钮文字后缀「✓」表示开关态，字符当控件用；改线性图标 + is-on 着色的开关按钮
                b.setIcon("folder-tree")
                    .setButtonText("含子文件夹")
                    .setTooltip(
                        book.recursive
                            ? "当前：含子文件夹（子文件夹里的笔记也计入）"
                            : "当前：不含子文件夹（只算本层笔记）"
                    )
                    .onClick(() => {
                        this.store.setRecursive(book.id, !book.recursive);
                        void this.store.saveNow();
                        this.render();
                    });
                b.buttonEl.addClass("hdfb-toggle-btn");
                b.buttonEl.setAttribute("aria-pressed", String(book.recursive));
                if (book.recursive) b.buttonEl.addClass("is-on");
            });

            row.addButton((b) =>
                b
                    .setIcon("bookmark-x")
                    .setButtonText("移除")
                    .setWarning()
                    .setTooltip("仅取消收藏，不会删除笔记")
                    .onClick(() => {
                        if (!this.store.remove(book.id)) return;
                        void this.store.saveNow();
                        new Notice(`已从书库移除「${book.name}」（笔记未受影响）`, NOTICE_MS.normal);
                        this.render();
                    })
            );
        }
    }

    onClose(): void {
        this.contentEl.empty();
    }
}
