import { App, Modal, Setting, setIcon } from "obsidian";
import { applyModalLanguage } from "../../../../core/ui/modal-language.ts";

/**
 * 重命名标题的输入弹窗（配合「借助插件重命名」使用）。
 *
 * 与直接在文档里改字不同：走这个弹窗改名后，插件会**立刻**把收藏的标题与 coreTitle
 * 一起更新（见 main.ts renameBookmarkHeading），因此收藏不会失效、虚线也不会消失。
 */
export class HeadingRenameModal extends Modal {
    private value: string;
    private submitted = false;
    private resolveFn: (v: string | null) => void;
    private submitBtn: HTMLButtonElement | null = null;

    constructor(
        app: App,
        private initial: string,
        resolveFn: (v: string | null) => void
    ) {
        super(app);
        this.value = initial;
        this.resolveFn = resolveFn;
    }

    onOpen(): void {
        applyModalLanguage(this, { size: "sm" });
        const { contentEl } = this;
        this.modalEl.addClass("hd-modal-root", "heading-rename-modal");
        contentEl.empty();

        contentEl.createEl("h3", { text: "重命名标题" });

        // 当前标题：只读展示原值，避免只看到输入框里的新值就忘了原来叫什么
        const cur = contentEl.createDiv({ cls: "hd-rename-current" });
        cur.createSpan({ cls: "hd-rename-current-label", text: "当前" });
        cur.createSpan({ cls: "hd-rename-current-value", text: this.initial || "（空标题）" });

        let input: HTMLInputElement | null = null;
        new Setting(contentEl).setName("新标题").addText((t) => {
            input = t.inputEl;
            t.setValue(this.initial).onChange((v) => {
                this.value = v;
                this.syncSubmit();
            });
            t.inputEl.addEventListener("keydown", (e: KeyboardEvent) => {
                if (e.key === "Enter" && !e.isComposing) {
                    e.preventDefault();
                    if (this.value.trim()) {
                        this.submitted = true;
                        this.close();
                    }
                }
            });
        });

        // 说明改成柔和提示条：原生 p.mod-warning 是橙色警告，而这里只是「告诉你会同步」而不是风险
        const hint = contentEl.createDiv({ cls: "hd-rename-hint" });
        const hintIcon = hint.createSpan({ cls: "hd-rename-hint-icon" });
        setIcon(hintIcon, "info");
        hint.createSpan({
            text: "改名后收藏会同步更新，不会失效；文档里的虚线保持在原位。",
        });

        new Setting(contentEl)
            .addButton((b) => {
                b.setButtonText("重命名")
                    .setCta()
                    .onClick(() => {
                        if (!this.value.trim()) return;
                        this.submitted = true;
                        this.close();
                    });
                this.submitBtn = b.buttonEl;
            })
            .addButton((b) =>
                b.setButtonText("取消").onClick(() => {
                    this.submitted = false;
                    this.close();
                })
            );

        this.syncSubmit();

        setTimeout(() => {
            input?.focus();
            input?.select();
        }, 0);
    }

    /** 标题不能为空：空输入时禁用主按钮，避免把标题清成空字符串 */
    private syncSubmit(): void {
        if (!this.submitBtn) return;
        this.submitBtn.disabled = this.value.trim().length === 0;
    }

    onClose(): void {
        this.contentEl.empty();
        const v = this.submitted ? this.value.trim() : null;
        this.resolveFn(v && v.length > 0 ? v : null);
    }

    /** 打开弹窗并等待结果：返回新标题；取消/关闭返回 null */
    static prompt(app: App, initial: string): Promise<string | null> {
        return new Promise((resolve) => {
            new HeadingRenameModal(app, initial, resolve).open();
        });
    }
}
