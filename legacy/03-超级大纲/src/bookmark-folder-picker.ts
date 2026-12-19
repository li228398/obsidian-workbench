import {
    App,
    DropdownComponent,
    FuzzySuggestModal,
    FuzzyMatch,
    Modal,
    Setting,
} from "obsidian";
import { BookmarkGroup, BookmarkNode, BookmarkStore, isGroup } from "./bookmark-store";
import { applyModalLanguage } from "../../../../core/ui/modal-language.ts";

interface FolderItem {
    /** null = 顶层（不分组） */
    id: string | null;
    title: string;
    hint: string;
    isNew?: boolean;
}

/** 新建文件夹时取名的小弹窗（选择器里选「＋ 新建文件夹…」后弹出） */
class FolderNameModal extends Modal {
    private value = "";
    private resolveFn: (v: string | null) => void;

    constructor(app: App, private initial: string, resolveFn: (v: string | null) => void) {
        super(app);
        this.value = initial;
        this.resolveFn = resolveFn;
    }

    onOpen(): void {
        applyModalLanguage(this, { size: "sm" });
        const { contentEl } = this;
        this.modalEl.addClass("hd-modal-root");
        contentEl.createEl("h3", { text: "新建文件夹" });
        let input: HTMLInputElement | null = null;
        new Setting(contentEl).setName("文件夹名").addText((t) => {
            input = t.inputEl;
            t.setValue(this.value).onChange((v) => (this.value = v));
            t.inputEl.addEventListener("keydown", (e: KeyboardEvent) => {
                if (e.key === "Enter" && !e.isComposing) {
                    e.preventDefault();
                    this.close();
                }
            });
        });
        new Setting(contentEl)
            .addButton((b) =>
                b.setButtonText("创建并收藏到这里").setCta().onClick(() => this.close())
            )
            .addButton((b) => b.setButtonText("取消").onClick(() => {
                this.value = "";
                this.close();
            }));
        setTimeout(() => input?.focus(), 0);
    }

    onClose(): void {
        this.contentEl.empty();
        this.resolveFn(this.value.trim() || null);
    }
}

/**
 * 收藏时的「添加书签」弹窗（对齐 Obsidian 原生添加书签的观感与字段）。
 *
 * 原生是「路径 / 标题 / 书签组」三项 + 取消·添加书签两个按钮；本插件的分组概念叫
 * **文件夹**（不是书签组），因此第三项沿用「文件夹」的叫法，避免与原生书签组混淆。
 *
 * - 路径：所在文件（只读，仅展示）
 * - 标题：收藏显示名，默认取标题原文，可自定义（只影响显示，不参与定位）
 * - 文件夹：收藏归属（顶层 = 不分组），可「＋ 新建文件夹…」一步创建
 * - 取消 = 放弃本次收藏；添加书签 = 确认
 */
export interface AddBookmarkChoice {
    /** null = 顶层 */
    folderId: string | null;
    /** 收藏显示名 */
    title: string;
}

export class BookmarkAddModal extends Modal {
    private folders: FolderItem[] = [];
    private selected: string | null;
    private titleValue: string;
    private titleInput: HTMLInputElement | null = null;
    private resolved = false;
    private resolveFn: (v: AddBookmarkChoice | null) => void;

    constructor(
        app: App,
        private store: BookmarkStore,
        private filePath: string,
        private headingTitle: string,
        suggestedId: string | null,
        resolveFn: (v: AddBookmarkChoice | null) => void
    ) {
        super(app);
        this.selected = suggestedId;
        this.titleValue = headingTitle;
        this.resolveFn = resolveFn;
    }

    /** 打开弹窗：返回 null 表示用户点了「取消」（应放弃本次收藏） */
    static choose(
        app: App,
        store: BookmarkStore,
        filePath: string,
        headingTitle: string,
        suggestedId: string | null = null
    ): Promise<AddBookmarkChoice | null> {
        return new Promise((resolve) => {
            new BookmarkAddModal(app, store, filePath, headingTitle, suggestedId, resolve).open();
        });
    }

    onOpen(): void {
        applyModalLanguage(this, { size: "sm" });
        const { contentEl } = this;
        this.modalEl.addClass("hd-modal-root");
        contentEl.empty();
        contentEl.addClass("hdbm-add-modal");
        contentEl.createEl("h2", { text: "添加书签" });

        // ----- 路径（只读） -----
        new Setting(contentEl)
            .setName("路径")
            .setDesc("所在文件，不可修改")
            .addText((t) => {
                t.setValue(this.filePath).setDisabled(true);
                t.inputEl.addClass("hdbm-add-path");
            });

        // ----- 标题（收藏显示名） -----
        new Setting(contentEl)
            .setName("标题")
            .setDesc("收藏列表中显示的名称，可自定义；仅影响显示，不参与定位")
            .addText((t) => {
                this.titleInput = t.inputEl;
                t.setValue(this.titleValue).onChange((v) => (this.titleValue = v));
                t.inputEl.addEventListener("keydown", (e: KeyboardEvent) => {
                    if (e.key === "Enter" && !e.isComposing) {
                        e.preventDefault();
                        this.confirm();
                    }
                });
            });

        // ----- 文件夹（对应原生的「书签组」） -----
        this.folders = this.collectFolders();
        new Setting(contentEl)
            .setName("文件夹")
            .setDesc("收藏归属的文件夹；选「顶层」即不分组")
            .addDropdown((d) => {
                d.addOption("__top__", "顶层（不分组）");
                for (const f of this.folders) {
                    d.addOption(f.id as string, f.hint ? `${f.title}（${f.hint}）` : f.title);
                }
                d.addOption("__new__", "＋ 新建文件夹…");
                d.setValue(this.selected ?? "__top__");
                d.onChange((v) => this.onPickFolder(d, v));
            });

        // ----- 按钮 -----
        const btns = new Setting(contentEl);
        btns.addButton((b) =>
            b.setButtonText("添加书签").setCta().onClick(() => this.confirm())
        );
        btns.addButton((b) => b.setButtonText("取消").onClick(() => this.cancel()));

        setTimeout(() => this.titleInput?.focus(), 0);
        setTimeout(() => this.titleInput?.select(), 0);
    }

    onClose(): void {
        // 关闭（含 Esc）视为取消，与原生「添加书签」一致
        this.settle(null);
    }

    private onPickFolder(d: DropdownComponent, v: string): void {
        if (v !== "__new__") {
            this.selected = v === "__top__" ? null : v;
            return;
        }
        new FolderNameModal(this.app, "", (name) => {
            if (!name) {
                d.setValue(this.selected ?? "__top__");
                return;
            }
            const g = this.store.createGroup(name);
            if (g) {
                this.selected = g.id;
                d.addOption(g.id, g.title);
                d.setValue(g.id);
            } else {
                d.setValue(this.selected ?? "__top__");
            }
        }).open();
    }

    private confirm(): void {
        this.settle({
            folderId: this.selected ?? null,
            title: this.titleValue.trim() || this.headingTitle,
        });
    }

    private cancel(): void {
        this.settle(null);
    }

    private settle(v: AddBookmarkChoice | null): void {
        if (this.resolved) return;
        this.resolved = true;
        this.resolveFn(v);
        this.close();
    }

    private collectFolders(): FolderItem[] {
        const all: FolderItem[] = [];
        const walk = (group: BookmarkGroup, prefix: string): void => {
            for (const child of group.children) {
                if (!isGroup(child)) continue;
                const title = prefix ? `${prefix} / ${child.title}` : child.title;
                all.push({ id: child.id, title, hint: `${this.countBookmarks(child)} 条` });
                walk(child, title);
            }
        };
        walk(this.store.getRoot(), "");
        return all;
    }

    private countBookmarks(group: BookmarkGroup): number {
        let n = 0;
        const walk = (nodes: BookmarkNode[]): void => {
            for (const c of nodes) {
                if (isGroup(c)) walk(c.children);
                else n++;
            }
        };
        walk(group.children);
        return n;
    }
}

/**
 * 收藏时的文件夹选择器（对齐 Obsidian 原生书签的体验）：
 * 收藏那一刻直接选归属文件夹，而不是先收进顶层再手动拖拽。
 *
 * - 预选「上次使用」的文件夹，连按回车即可快速收藏
 * - 支持模糊搜索，带每条文件夹的收藏数量
 * - 「＋ 新建文件夹…」一步创建并收藏进去
 */
export class BookmarkFolderPicker extends FuzzySuggestModal<FolderItem> {
    private store: BookmarkStore;
    private resolveFn: (v: string | null | undefined) => void;
    private settled = false;

    constructor(
        app: App,
        store: BookmarkStore,
        private suggestedId: string | null,
        resolveFn: (v: string | null | undefined) => void
    ) {
        super(app);
        this.store = store;
        this.resolveFn = resolveFn;
        this.setPlaceholder("收藏到哪个文件夹？（Esc = 用默认位置，不会取消收藏）");
    }

    /** 打开选择器并等待结果：string=文件夹 id，null=顶层，undefined=未选择（由调用方按默认位置处理） */
    static choose(
        app: App,
        store: BookmarkStore,
        suggestedId: string | null = null
    ): Promise<string | null | undefined> {
        return new Promise((resolve) => {
            new BookmarkFolderPicker(app, store, suggestedId, resolve).open();
        });
    }

    getItems(): FolderItem[] {
        const all: FolderItem[] = [];
        const walk = (group: BookmarkGroup, prefix: string): void => {
            for (const child of group.children) {
                if (!isGroup(child)) continue;
                const title = prefix ? `${prefix} / ${child.title}` : child.title;
                all.push({ id: child.id, title, hint: `${this.countBookmarks(child)} 条` });
                walk(child, title);
            }
        };
        walk(this.store.getRoot(), "");

        const list: FolderItem[] = [];
        // 上次用过的排最前，空查询时它就是首选项，回车即可
        const hit = this.suggestedId ? all.find((i) => i.id === this.suggestedId) : null;
        if (hit) list.push({ ...hit, hint: `${hit.hint} · 上次使用` });
        list.push({ id: null, title: "顶层（不分组）", hint: "" });
        for (const it of all) if (it.id !== this.suggestedId) list.push(it);
        list.push({ id: "__new__", title: "＋ 新建文件夹…", hint: "", isNew: true });
        return list;
    }

    getItemText(item: FolderItem): string {
        return item.title;
    }

    renderSuggestion(match: FuzzyMatch<FolderItem>, el: HTMLElement): void {
        el.createDiv({ cls: "hdbm-picker-title", text: match.item.title });
        if (match.item.hint) {
            el.createDiv({ cls: "hdbm-picker-hint", text: match.item.hint });
        }
    }

    onChooseItem(item: FolderItem): void {
        if (!item.isNew) {
            this.settle(item.id);
            return;
        }
        new FolderNameModal(this.app, "", (name) => {
            if (!name) {
                this.settle(undefined);
                return;
            }
            const g = this.store.createGroup(name);
            this.settle(g ? g.id : null);
        }).open();
    }

    onClose(): void {
        // 没选中就关闭（Esc）= 交给调用方按默认位置处理，不再取消整次收藏
        if (!this.settled) this.settle(undefined);
    }

    private settle(v: string | null | undefined): void {
        if (this.settled) return;
        this.settled = true;
        this.resolveFn(v);
        this.close();
    }

    private countBookmarks(group: BookmarkGroup): number {
        let n = 0;
        const walk = (nodes: BookmarkNode[]): void => {
            for (const c of nodes) {
                if (isGroup(c)) walk(c.children);
                else n++;
            }
        };
        walk(group.children);
        return n;
    }
}
