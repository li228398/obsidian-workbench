/**
 * 大纲搜索统一外壳（2026-11-24）
 * ------------------------------------------------------------------
 * 原来的「搜索大纲是否重复」和「快速搜索大纲」是两个独立 Modal。它们回答的是
 * 两个不同问题（"这条标题重复吗" / "哪一节叫什么"），但入口和外壳重复，用户会
 * 以为功能重叠。这里把两者收进同一个 Modal 的两个页签：
 *   - 两条命令与热键（Mod+Shift+F / Mod+Shift+G）原样保留，只是各自打开对应页签；
 *   - 输入框内容在切页签时带过去，同一批关键词可以按两种口径各查一遍；
 *   - 判定逻辑仍各用各的索引（查重索引 vs 全库轻量索引），不混用口径。
 *
 * 两个面板类保持独立可跑（onOpen 仍渲染到自己的 contentEl），统一壳只是调用它们
 * 的 renderInto(container)，所以旧调用点/未来单测都不受影响。
 */
import { App, Modal } from "obsidian";
import type { HeadingIndex } from "./heading-index";
import type { HeadingInfo } from "./types";
import { HeadingSearchModal } from "./search-modal";
import { QuickOutlineIndex, QuickOutlineSearchModal } from "./quick-outline-search";

export type OutlineSearchTab = "quick" | "duplicate";

const TABS: { id: OutlineSearchTab; label: string }[] = [
    { id: "quick", label: "快速查找" },
    { id: "duplicate", label: "查重" },
];

export class OutlineSearchModal extends Modal {
    private tab: OutlineSearchTab;
    private query = "";
    private body!: HTMLElement;
    private tabsEl!: HTMLElement;
    private hintEl!: HTMLElement;
    private readonly quick: QuickOutlineSearchModal;
    private readonly duplicate: HeadingSearchModal;

    constructor(
        app: App,
        quickIndex: QuickOutlineIndex,
        headingIndex: HeadingIndex,
        onIgnore: (info: HeadingInfo) => Promise<void>,
        enableBodyCheck: boolean,
        initialTab: OutlineSearchTab = "quick"
    ) {
        super(app);
        this.tab = initialTab;
        this.quick = new QuickOutlineSearchModal(app, quickIndex);
        this.duplicate = new HeadingSearchModal(app, headingIndex, onIgnore, enableBodyCheck);
    }

    onOpen(): void {
        this.modalEl.addClass("hd-modal-root");
        this.modalEl.addClass("hdd-outline-search-modal");
        const root = this.contentEl;
        root.empty();
        root.addClass("hdd-outline-root");

        this.tabsEl = root.createDiv({ cls: "hdd-outline-tabs", attr: { role: "tablist" } });
        for (const t of TABS) {
            const btn = this.tabsEl.createEl("button", {
                cls: "hdd-outline-tab",
                text: t.label,
                attr: { type: "button", role: "tab", "data-tab": t.id },
            });
            btn.addEventListener("click", () => this.switchTo(t.id));
        }

        // 面板自己的标题/提示在统一壳里被隐藏，这里给一句随页签变化的说明。
        this.hintEl = root.createDiv({ cls: "hdd-outline-hint" });
        this.body = root.createDiv({ cls: "hdd-outline-body" });
        this.renderTab();
    }

    /** 切页签前把当前输入框的文字接住，切过去直接按新口径搜同一批词。 */
    private switchTo(tab: OutlineSearchTab): void {
        if (tab === this.tab) return;
        const input = this.body.querySelector<HTMLInputElement | HTMLTextAreaElement>(
            "input, textarea"
        );
        this.query = input?.value ?? "";
        this.tab = tab;
        this.renderTab();
    }

    private renderTab(): void {
        this.quick.cleanup();
        this.duplicate.cleanup();
        this.body.empty();
        this.modalEl.toggleClass("hdd-qs-modal", this.tab === "quick");
        this.hintEl.setText(
            this.tab === "quick"
                ? "输入即搜 · ↑↓ 选择 · Enter 跳转 · Esc 关闭"
                : "粘贴或输入一个大纲标题，实时查询库内是否已收录 / 重复 / 相似。"
        );

        for (const btn of Array.from(this.tabsEl.querySelectorAll<HTMLElement>(".hdd-outline-tab"))) {
            const active = btn.dataset.tab === this.tab;
            btn.classList.toggle("is-active", active);
            btn.setAttribute("aria-selected", String(active));
        }

        const panel = this.tab === "quick" ? this.quick : this.duplicate;
        panel.setInitialQuery(this.query);
        panel.renderInto(this.body);
        window.setTimeout(() => {
            this.body.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea")?.focus();
        }, 0);
    }

    onClose(): void {
        this.quick.cleanup();
        this.duplicate.cleanup();
        this.contentEl.empty();
    }
}
