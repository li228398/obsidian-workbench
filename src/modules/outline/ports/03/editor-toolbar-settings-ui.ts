/**
 * 编辑工具栏 · 自定义面板（迁移 P2-1b）
 *
 * 旧版是设置页里的一个渲染分区（renderEditorToolbarSettings），合一后大纲模块没有自己的
 * Obsidian 设置 Tab（统一设置走声明式表单，不支持拖拽命令列表），故改成自包含 Modal，
 * 由装配根用真 App 打开。命令序列仍读写 state 桶（EditorToolbarSettingsHost）。
 *
 * 与旧版差异（见 ports.test.ts PATCHED）：
 *  - 去掉「工具栏出现时下移悬浮大纲」开关：悬浮大纲子系统尚未迁回，不放失效开关；
 *  - emoji ✕ 与盲文把手换成 Obsidian 线性图标（x / grip-vertical）；
 *  - 命令选择器 ToolbarCommandPicker 内聚到本文件（运行时条带不再背这个仅设置期使用的类）。
 */

import { App, FuzzySuggestModal, Modal, Notice, Setting, setIcon, type FuzzyMatch } from "obsidian";
import { applyModalLanguage } from "../../../../core/ui/modal-language.ts";
import {
    DEFAULT_TOOLBAR_COMMANDS,
    moveToolbarItem,
    sanitizeToolbarCommands,
    type ToolbarCommand,
} from "./editor-toolbar-core";

/** 与 public.ts 的 EditorToolbarSettingsHost 结构兼容；这里不反向依赖模块对外面，避免 ports↔public 环。 */
export interface ToolbarCustomizeHost {
    settings: {
        editorToolbarEnabled: boolean;
        editorToolbarCollapsed: boolean;
        editorToolbarMobileVisible: boolean;
        editorToolbarCommands: ToolbarCommand[];
    };
    saveSettings(): Promise<void>;
}

export interface ToolbarCommandInfo {
    id: string;
    name: string;
}

/** 从全命令注册表挑命令（含其它插件）；官网命令 id 写错不会崩，运行时只会灰显。 */
class ToolbarCommandPicker extends FuzzySuggestModal<ToolbarCommandInfo> {
    constructor(app: App, private readonly onPick: (command: ToolbarCommandInfo) => void) {
        super(app);
    }

    getItems(): ToolbarCommandInfo[] {
        try {
            const registry = (
                this.app as unknown as { commands?: { commands?: Record<string, { name?: string }> } }
            ).commands?.commands;
            if (!registry || typeof registry !== "object") return [];
            return Object.keys(registry).map((id) => ({ id, name: String(registry[id]?.name ?? id) }));
        } catch {
            return [];
        }
    }

    getItemText(item: ToolbarCommandInfo): string {
        return `${item.name} ${item.id}`;
    }

    renderSuggestion(match: FuzzyMatch<ToolbarCommandInfo>, el: HTMLElement): void {
        el.createDiv({ text: match.item.name });
        el.createDiv({ cls: "hdd-toolbar-picker-id", text: match.item.id });
    }

    onChooseItem(item: ToolbarCommandInfo): void {
        this.onPick(item);
    }
}

export class ToolbarCustomizeModal extends Modal {
    private items: ToolbarCommand[];

    constructor(
        app: App,
        private readonly host: ToolbarCustomizeHost,
        /** 每次落盘后刷新已挂载的工具条（由装配根接到 manager.scheduleRefresh）。 */
        private readonly afterChange?: () => void,
    ) {
        super(app);
        this.items = sanitizeToolbarCommands(host.settings.editorToolbarCommands);
    }

    /** 没设自定义显示名时，从命令注册表取原名（比直接显示 editor:xxx 好认）。 */
    private commandName(id: string): string {
        try {
            const registry = (
                this.app as unknown as { commands?: { commands?: Record<string, { name?: string }> } }
            ).commands?.commands;
            const name = registry?.[id]?.name;
            if (typeof name === "string" && name.trim()) return name.trim();
        } catch {
            /* 命令注册表不可用就退回 id */
        }
        return id;
    }

    onOpen(): void {
        applyModalLanguage(this, { size: "lg" });
        const { contentEl, modalEl } = this;
        modalEl.addClass("wb-toolbar-modal");
        contentEl.empty();
        contentEl.createEl("h2", { text: "自定义编辑工具栏" });

        const s = this.host.settings;
        const afterChange = (): void => {
            void this.host.saveSettings().then(() => this.afterChange?.());
        };

        new Setting(contentEl)
            .setName("启用编辑工具栏")
            .setDesc("只在笔记页顶部显示一排编辑命令；插件视图（即使在标签页打开）不显示。")
            .addToggle((t) =>
                t.setValue(s.editorToolbarEnabled).onChange((v) => {
                    s.editorToolbarEnabled = v;
                    // 打开开关时一并清掉收起/移动端隐藏态，避免「开关开了却看不到」被当成坏了。
                    if (v) {
                        s.editorToolbarCollapsed = false;
                        s.editorToolbarMobileVisible = true;
                        new Notice("编辑工具栏已启用，回到笔记页即可看到。", 3000);
                    }
                    afterChange();
                }),
            );

        new Setting(contentEl)
            .setName("默认收起（桌面）")
            .setDesc("收起后工具条从布局中完全消失；用命令「编辑工具栏：收起 / 展开」唤回，状态跨重启保留。")
            .addToggle((t) =>
                t.setValue(s.editorToolbarCollapsed).onChange((v) => {
                    s.editorToolbarCollapsed = v;
                    afterChange();
                }),
            );

        new Setting(contentEl)
            .setName("移动端默认显示")
            .setDesc("开启时手机上也以完整工具条打开；关闭则移动端始终收起，需手动展开。")
            .addToggle((t) =>
                t.setValue(s.editorToolbarMobileVisible).onChange((v) => {
                    s.editorToolbarMobileVisible = v;
                    afterChange();
                }),
            );

        new Setting(contentEl)
            .setName("命令顺序与内容")
            .setDesc("拖动行排序，或用 ↑↓；「添加命令」可从全库命令里挑（含其它插件）。无效命令会灰显，不会报错。");

        const list = contentEl.createDiv({ cls: "hdd-toolbar-list" });
        let dragIndex = -1;

        const persist = (): void => {
            s.editorToolbarCommands = this.items;
            afterChange();
        };

        const draw = (): void => {
            list.empty();
            this.items.forEach((item, index) => {
                const row = list.createDiv({ cls: "hdd-toolbar-row" });
                row.draggable = true;
                row.setAttribute("data-index", String(index));

                const grip = row.createSpan({ cls: "hdd-toolbar-grip" });
                grip.setAttribute("aria-hidden", "true");
                setIcon(grip, "grip-vertical");

                const nameWrap = row.createDiv({ cls: "hdd-toolbar-row-main" });
                const display = item.name || this.commandName(item.id);
                const nameEl = nameWrap.createSpan({ cls: "hdd-toolbar-row-name", text: display });
                nameEl.setAttribute("title", display);
                nameWrap.createSpan({ cls: "hdd-toolbar-row-id", text: item.id });

                for (const [ci, child] of (item.children ?? []).entries()) {
                    const childLabel = child.name || this.commandName(child.id);
                    const chip = nameWrap.createSpan({ cls: "hdd-toolbar-child", text: childLabel });
                    const remove = chip.createEl("button", { cls: "hdd-toolbar-child-del" });
                    setIcon(remove, "x");
                    remove.setAttribute("aria-label", `移除子命令 ${childLabel}`);
                    remove.setAttribute("title", `移除子命令 ${childLabel}`);
                    remove.addEventListener("click", (ev) => {
                        ev.stopPropagation();
                        item.children = item.children?.filter((_, i) => i !== ci);
                        persist();
                        draw();
                    });
                }

                const nameInput = row.createEl("input", {
                    type: "text",
                    cls: "hdd-toolbar-row-name-input",
                    attr: { placeholder: `显示名（留空用：${this.commandName(item.id)}）` },
                }) as HTMLInputElement;
                nameInput.value = item.name ?? "";
                nameInput.addEventListener("change", () => {
                    item.name = nameInput.value.trim() || undefined;
                    persist();
                    draw();
                });

                const iconInput = row.createEl("input", {
                    type: "text",
                    cls: "hdd-toolbar-row-icon-input",
                    attr: { placeholder: "图标名" },
                }) as HTMLInputElement;
                iconInput.value = item.icon ?? "";
                iconInput.addEventListener("change", () => {
                    item.icon = iconInput.value.trim() || undefined;
                    persist();
                });

                const up = row.createEl("button", { cls: "hdd-toolbar-row-btn" });
                setIcon(up, "chevron-up");
                up.setAttribute("aria-label", `上移 ${display}`);
                up.setAttribute("title", "上移（手机上用这两个箭头排序，不必拖拽）");
                up.addEventListener("click", () => {
                    this.items = moveToolbarItem(this.items, index, -1);
                    persist();
                    draw();
                });

                const down = row.createEl("button", { cls: "hdd-toolbar-row-btn" });
                setIcon(down, "chevron-down");
                down.setAttribute("aria-label", `下移 ${display}`);
                down.setAttribute("title", "下移（手机上用这两个箭头排序，不必拖拽）");
                down.addEventListener("click", () => {
                    this.items = moveToolbarItem(this.items, index, 1);
                    persist();
                    draw();
                });

                const addChild = row.createEl("button", { text: "＋子命令", cls: "hdd-toolbar-row-btn" });
                addChild.title = "添加子命令（变成合集按钮）";
                addChild.addEventListener("click", () => {
                    new ToolbarCommandPicker(this.app, (picked) => {
                        item.children = [...(item.children ?? []), { id: picked.id, name: picked.name }];
                        persist();
                        draw();
                    }).open();
                });

                const del = row.createEl("button", { cls: "hdd-toolbar-row-btn hdd-toolbar-row-danger" });
                setIcon(del, "trash-2");
                del.setAttribute("aria-label", `删除 ${display}`);
                del.setAttribute("title", `删除 ${display}`);
                del.addEventListener("click", () => {
                    this.items = this.items.filter((_, i) => i !== index);
                    persist();
                    draw();
                });

                row.addEventListener("dragstart", (ev) => {
                    dragIndex = index;
                    ev.dataTransfer?.setData("text/plain", String(index));
                });
                row.addEventListener("dragover", (ev) => ev.preventDefault());
                row.addEventListener("drop", (ev) => {
                    ev.preventDefault();
                    const from = dragIndex >= 0 ? dragIndex : Number(ev.dataTransfer?.getData("text/plain"));
                    dragIndex = -1;
                    if (!Number.isFinite(from) || from === index) return;
                    const next = this.items.slice();
                    const [moved] = next.splice(from, 1);
                    if (!moved) return;
                    next.splice(index, 0, moved);
                    this.items = next;
                    persist();
                    draw();
                });
                row.addEventListener("dragend", () => {
                    dragIndex = -1;
                });
            });
        };
        draw();

        new Setting(contentEl)
            .addButton((b) =>
                b.setButtonText("添加命令").setCta().onClick(() => {
                    new ToolbarCommandPicker(this.app, (picked) => {
                        if (this.items.some((x) => x.id === picked.id)) {
                            new Notice("该命令已在工具条中。", 2000);
                            return;
                        }
                        this.items.push({ id: picked.id, name: picked.name });
                        persist();
                        draw();
                    }).open();
                }),
            )
            .addButton((b) =>
                b.setButtonText("添加合集").onClick(() => {
                    this.items.push({ id: `group:${Date.now()}`, name: "新合集", icon: "layers", children: [] });
                    persist();
                    draw();
                }),
            )
            .addButton((b) =>
                b.setButtonText("恢复默认").onClick(() => {
                    this.items = DEFAULT_TOOLBAR_COMMANDS.map((c) => ({ ...c }));
                    persist();
                    draw();
                }),
            );
    }
}
