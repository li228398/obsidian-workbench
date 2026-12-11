import { setEmojiIcon } from "./emoji-icon-map";
/**
 * 编辑工具栏 · 设置页分区 UI（从 settings.ts 调一行即可）
 *
 * 形态参考测试库里的 Editing Toolbar：命令列表可拖拽排序、↑↓ 按钮兜底、
 * 添加命令走原生模糊搜索、可改名/改图标/删除、可恢复默认。
 */

import { Notice, Setting, setIcon } from "obsidian";
import {
    DEFAULT_TOOLBAR_COMMANDS,
    moveToolbarItem,
    sanitizeToolbarCommands,
    type ToolbarCommand,
} from "./editor-toolbar-core";
import { ToolbarCommandPicker, type EditorToolbarHost } from "./editor-toolbar";

export interface ToolbarSettingsHost extends EditorToolbarHost {
    refreshEditorToolbar(): void;
}

export function renderEditorToolbarSettings(body: HTMLElement, host: ToolbarSettingsHost): void {
    const s = host.settings;
    const afterChange = (): void => {
        void host.saveSettings().then(() => host.refreshEditorToolbar());
    };

    new Setting(body)
        .setName("启用编辑工具栏")
        .setDesc("只在笔记页顶部显示一排编辑命令；插件视图（即使在标签页打开）不显示。")
        .addToggle((t) =>
            t.setValue(s.editorToolbarEnabled).onChange((v) => {
                s.editorToolbarEnabled = v;
                // 2026-11-24：用户"打开了开关就应该立刻看到"，旧的收起/移动端隐藏状态
                // 会让人以为开关坏了 —— 开启时一并清掉这两个隐藏态。
                if (v) {
                    s.editorToolbarCollapsed = false;
                    s.editorToolbarMobileVisible = true;
                    new Notice("编辑工具栏已启用，回到笔记页即可看到。", 3000);
                }
                afterChange();
            })
        );

    new Setting(body)
        .setName("默认收起（桌面）")
        .setDesc("收起后工具条从布局中完全消失；用命令「编辑工具栏：收起 / 展开」唤回。状态跨重启保留。")
        .addToggle((t) =>
            t.setValue(s.editorToolbarCollapsed).onChange((v) => {
                s.editorToolbarCollapsed = v;
                afterChange();
            })
        );

    new Setting(body)
        .setName("移动端默认显示")
        .setDesc("开启时手机上也以完整工具条打开；关闭则移动端始终收起，需手动展开。")
        .addToggle((t) =>
            t.setValue(s.editorToolbarMobileVisible).onChange((v) => {
                s.editorToolbarMobileVisible = v;
                afterChange();
            })
        );

    new Setting(body)
        .setName("工具栏出现时下移悬浮大纲")
        .setDesc("有编辑工具栏时让悬浮大纲（含百分比进度）整体往下挪一行，避免两处进度提醒互相压。")
        .addToggle((t) =>
            t.setValue(s.editorToolbarShowProgress).onChange((v) => {
                s.editorToolbarShowProgress = v;
                afterChange();
            })
        );

    new Setting(body)
        .setName("命令顺序与内容")
        .setDesc("拖动行排序，或用 ↑↓；「＋ 添加命令」可从全库命令里挑（含其它插件）。官网命令 ID 写错不会崩，只会灰显。");

    let items = sanitizeToolbarCommands(s.editorToolbarCommands);
    const list = body.createDiv({ cls: "hdd-toolbar-list" });
    let dragIndex = -1;

    const persist = (): void => {
        s.editorToolbarCommands = items;
        afterChange();
    };

    const draw = (): void => {
        list.empty();
        items.forEach((item, index) => {
            const row = list.createDiv({ cls: "hdd-toolbar-row" });
            row.draggable = true;
            row.setAttribute("data-index", String(index));

            // 拖动把手：三排点由 CSS 画（radial-gradient），不再用盲文字符 ⠿ 当图标
            const grip = row.createSpan({ cls: "hdd-toolbar-grip" });
            grip.setAttribute("aria-hidden", "true");

            const nameWrap = row.createDiv({ cls: "hdd-toolbar-row-main" });
            const name = item.name || item.id;
            const nameEl = nameWrap.createSpan({ cls: "hdd-toolbar-row-name", text: name });
            nameEl.setAttribute("title", name);
            nameWrap.createSpan({ cls: "hdd-toolbar-row-id", text: item.id });
            for (const [ci, child] of (item.children ?? []).entries()) {
                const chip = row.createSpan({ cls: "hdd-toolbar-child", text: child.name ?? child.id });
                const remove = chip.createEl("button", { cls: "hdd-toolbar-child-del" });
                setEmojiIcon(remove, "✕");
                remove.setAttribute("aria-label", `移除子命令 ${child.name ?? child.id}`);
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
                placeholder: "显示名（留空用命令原名）",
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
                placeholder: "图标名",
            }) as HTMLInputElement;
            iconInput.value = item.icon ?? "";
            iconInput.addEventListener("change", () => {
                item.icon = iconInput.value.trim() || undefined;
                persist();
            });

            const up = row.createEl("button", { cls: "hdd-toolbar-row-btn" });
            setIcon(up, "chevron-up");
            up.setAttribute("aria-label", `上移 ${name}`);
            up.addEventListener("click", () => {
                items = moveToolbarItem(items, index, -1);
                persist();
                draw();
            });
            const down = row.createEl("button", { cls: "hdd-toolbar-row-btn" });
            setIcon(down, "chevron-down");
            down.setAttribute("aria-label", `下移 ${name}`);
            down.addEventListener("click", () => {
                items = moveToolbarItem(items, index, 1);
                persist();
                draw();
            });
            const addChild = row.createEl("button", { text: "＋子", cls: "hdd-toolbar-row-btn" });
            addChild.title = "添加子命令（变成合集按钮）";
            addChild.addEventListener("click", () => {
                new ToolbarCommandPicker(host.app, (picked) => {
                    item.children = [...(item.children ?? []), { id: picked.id, name: picked.name }];
                    persist();
                    draw();
                }).open();
            });
            const del = row.createEl("button", { cls: "hdd-toolbar-row-btn" });
            setEmojiIcon(del, "✕");
            del.setAttribute("aria-label", `删除 ${name}`);
            del.addEventListener("click", () => {
                items = items.filter((_, i) => i !== index);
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
                const next = items.slice();
                const [moved] = next.splice(from, 1);
                if (!moved) return;
                next.splice(index, 0, moved);
                items = next;
                persist();
                draw();
            });
            row.addEventListener("dragend", () => {
                dragIndex = -1;
            });
        });
    };
    draw();

    new Setting(body).addButton((b) => {
        b.setButtonText("＋ 添加命令").setCta().onClick(() => {
            new ToolbarCommandPicker(host.app, (picked) => {
                const item: ToolbarCommand = { id: picked.id, name: picked.name };
                if (items.some((x) => x.id === item.id)) return;
                items.push(item);
                persist();
                draw();
            }).open();
        });
    });

    new Setting(body).addButton((b) => {
        b.setButtonText("＋ 添加合集").onClick(() => {
            items.push({
                id: `group:${Date.now()}`,
                name: "新合集",
                icon: "layers",
                children: [],
            });
            persist();
            draw();
        });
    });

    new Setting(body)
        .setName("恢复默认命令")
        .setDesc("只重置工具条命令列表，不动其它设置。")
        .addButton((b) =>
            b.setButtonText("恢复默认").onClick(() => {
                items = DEFAULT_TOOLBAR_COMMANDS.map((c) => ({ ...c }));
                persist();
                draw();
            })
        );
}
