import { App, MarkdownView, Menu, Notice, Platform, TFile, setIcon } from "obsidian";
import { pill } from "./design/kit";
import type { HeadingDuplicateSettings } from "./settings";
import type { HeadingIndex } from "./heading-index";
import type { TaskManager, DuplicateTask } from "./task-manager";
import type { HeadingInfo } from "./types";
import { normalize } from "./utils";
import { withFileWriteLock } from "./file-lock";
import { ConfirmModal } from "./confirm-modal";

/**
 * 文档内常驻提醒横幅（v2.0.53）。
 *
 * 解决「粘贴/输入重复标题的 Notice 只有 8 秒，错过就看不到」的问题：
 * 在活动 Markdown 视图顶部（view-header 与编辑区之间）渲染常驻横幅，展示两类内容：
 *  1. 待处理任务中涉及本文档的条目（日志联动：标记完成/忽略后横幅自动刷新）；
 *  2. 本文档内部重复的标题（由索引实时检测，未登记任务的可一键「记入待办」）。
 *
 * 即使 Notice 弹窗消失，横幅 + 状态栏待办数 + 任务列表三重提醒仍可被发现。
 */

/** DocumentBanner 依赖的插件最小接口（避免与 main.ts 循环依赖） */
export interface DocBannerPluginLike {
    app: App;
    settings: HeadingDuplicateSettings;
    headingIndex: HeadingIndex;
    taskManager: TaskManager;
    jumpToHeading(filePath: string, line?: number): Promise<void>;
    ignoreHeading(info: HeadingInfo): Promise<void>;
    saveSettings(): Promise<void>;
    /** 正文级对比（与浏览器/右键菜单同一套 DiffModal），infos[0] 作为左侧基准 */
    openDirectContentDiff(infos: HeadingInfo[]): Promise<void>;
}

interface SameFileDup {
    core: string;
    original: string;
    count: number;
    firstLine: number;
}

export class DocumentBanner {
    private bannerEl: HTMLElement | null = null;
    private hostEl: HTMLElement | null = null;
    /** 本次会话已隐藏横幅的文档路径集合（按文档隐藏，切换文档/重启插件恢复） */
    private dismissedPaths = new Set<string>();

    constructor(private plugin: DocBannerPluginLike) {}

    /** 由外部事件驱动刷新：移除旧横幅并按需重建 */
    refresh(): void {
        this.remove();
        if (!this.plugin.settings.docBanner) return;

        const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view) return;
        const file = view.file;
        if (!file || file.extension !== "md") return;
        if (this.dismissedPaths.has(file.path)) return;

        this.render(view, file.path);
    }

    /** 点击 × 隐藏当前文档横幅（仅对本文档生效，切换文档/重启插件后恢复） */
    dismissSession(docPath?: string): void {
        if (docPath) this.dismissedPaths.add(docPath);
        this.remove();
    }

    /** 重置隐藏状态（命令「显示当前文档内提醒横幅」调用，立即重新渲染并清掉所有按文档隐藏） */
    resetDismiss(): void {
        this.dismissedPaths.clear();
        this.refresh();
    }

    destroy(): void {
        this.remove();
    }

    private remove(): void {
        this.bannerEl?.remove();
        this.bannerEl = null;
        this.hostEl = null;
    }

    private render(view: MarkdownView, docPath: string): void {
        // 1) 本文档相关的待处理任务（命中于本文档，或原文档是本文档）
        const pendingTasks = this.plugin.taskManager
            .getTasks()
            .filter(
                (t) =>
                    t.status === "pending" &&
                    (t.filePath === docPath || t.otherFilePath === docPath)
            );

        // 2) 本文档内部的重复标题（索引实时检测；已进过任务日志的标题不再重复列出）
        const allTaskCores = new Set(
            this.plugin.taskManager.getTasks().map((t) => t.coreTitle)
        );
        const sameFileDups: SameFileDup[] = [];
        if (this.plugin.settings.detectSameFileDuplicates && this.plugin.headingIndex.isReady()) {
            const counts = new Map<string, SameFileDup>();
            for (const h of this.plugin.headingIndex.getFileHeadings(docPath)) {
                const core = h.coreTitle;
                if (!core) continue;
                if (this.plugin.headingIndex.isIgnored(core)) continue;
                const e = counts.get(core);
                if (e) {
                    e.count++;
                } else {
                    counts.set(core, {
                        core,
                        original: h.original,
                        count: 1,
                        firstLine: h.position.startLine,
                    });
                }
            }
            for (const dup of counts.values()) {
                if (dup.count >= 2 && !allTaskCores.has(dup.core)) {
                    sameFileDups.push(dup);
                }
            }
        }

        const total = pendingTasks.length + sameFileDups.length;
        if (total === 0) {
            this.remove();
            return;
        }

        const containerEl = view.containerEl;
        const banner = createEl("div", { cls: "hd-doc-banner" });
        const collapsed = this.plugin.settings.docBannerCollapsed;

        // 头部
        const header = banner.createDiv({ cls: "hd-doc-banner-header" });
        header.createSpan({
            text: `本文档重复标题 ${total} 处待处理`,
            cls: "hd-doc-banner-title",
        });
        const foldBtn = header.createEl("button", {
            cls: "hd-doc-banner-btn hd-doc-banner-fold",
        });
        foldBtn.createSpan({ text: collapsed ? "展开" : "收起" });
        setIcon(foldBtn.createSpan({ cls: "hd-doc-banner-btn-ico" }), collapsed ? "chevrons-down" : "chevrons-up");
        foldBtn.addEventListener("click", () => {
            this.plugin.settings.docBannerCollapsed = !this.plugin.settings.docBannerCollapsed;
            void this.plugin.saveSettings();
            this.refresh();
        });
        const closeBtn = header.createEl("button", {
            cls: "hd-doc-banner-btn hd-doc-banner-close",
        });
        setIcon(closeBtn, "x");
        closeBtn.setAttribute("aria-label", "隐藏本文档提醒横幅（切换文档或重启插件后恢复）");
        closeBtn.addEventListener("click", () => this.dismissSession(docPath));

        if (!collapsed) {
            const list = banner.createDiv({ cls: "hd-doc-banner-list" });
            for (const t of pendingTasks) this.renderTaskRow(list, t, docPath, view);
            for (const d of sameFileDups) this.renderDupRow(list, d, docPath);
        }

        containerEl.insertBefore(banner, view.contentEl);

        // 移动端：阅读视图的内容绘制在系统状态栏之下，若本视图没有为状态栏预留空间
        // （标题栏被隐藏或不存在），横幅就会顶到屏幕最上沿、与状态栏重叠，
        // 「收起 / ✕」被状态栏拦住点不到。按实际几何判断后加标记，由 CSS 补安全区；
        // 有正常标题栏（横幅并不贴顶）时不受影响。
        if (Platform.isMobile) {
            const header = containerEl.querySelector<HTMLElement>(".view-header");
            const headerRect = header?.getBoundingClientRect();
            const headerVisible = !!headerRect && headerRect.height > 0 && headerRect.bottom > 1;
            const rect = banner.getBoundingClientRect();
            if (!headerVisible || (rect.height > 0 && rect.top <= 1)) {
                banner.addClass("hd-doc-banner-top");
            }
        }

        this.bannerEl = banner;
        this.hostEl = containerEl;
    }

    private renderTaskRow(
        list: HTMLElement,
        t: DuplicateTask,
        docPath: string,
        view: MarkdownView
    ): void {
        const row = list.createDiv({ cls: "hd-doc-row hd-doc-row-task" });
        pill(row, { text: "待处理", tone: "pending" });

        const main = row.createDiv({ cls: "hd-doc-row-main" });
        main.createDiv({ text: t.original || t.coreTitle, cls: "hd-doc-row-title" });
        main.createDiv({
            text: `来源: ${this.sourceLabel(t.source)} · 命中 ${this.shortPath(t.filePath)}`,
            cls: "hd-doc-row-meta",
        });

        const actions = row.createDiv({ cls: "hd-doc-row-actions" });

        // 1. 跳转：本文档重复是跳到命中标题，跨文档是跳到另一文档同一标题，统一叫「跳转」而非「查看原文档」
        const jumpBtn = actions.createEl("button", { cls: "hd-doc-btn" });
        setIcon(jumpBtn.createSpan({ cls: "hd-doc-btn-ico" }), "arrow-up-right");
        jumpBtn.createSpan({ text: "跳转" });
        jumpBtn.setAttribute(
            "title",
            t.otherFilePath && t.otherFilePath !== t.filePath
                ? "跳转到另一文档的命中标题"
                : "跳转到本文档内的该标题"
        );
        jumpBtn.addEventListener("click", () => {
            void this.plugin.jumpToHeading(
                t.otherFilePath ?? t.filePath,
                t.otherLine
            );
        });

        // 2. 对比：打开正文级 diff（与浏览器/右键菜单同一套），可直接看差异并合并
        const diffBtn = actions.createEl("button", {
            cls: "hd-doc-btn hd-doc-btn-diff",
        });
        setIcon(diffBtn.createSpan({ cls: "hd-doc-btn-ico" }), "git-compare");
        diffBtn.createSpan({ text: "对比" });
        diffBtn.addEventListener("click", () => {
            this.openContentDiff(t, docPath);
        });

        // 3. 处理：把"关闭提醒"和"真正处理"拆清楚，避免"标记完成"被当成已解决重复
        const actBtn = actions.createEl("button", {
            cls: "hd-doc-btn hd-doc-btn-done",
        });
        setIcon(actBtn.createSpan({ cls: "hd-doc-btn-ico" }), "chevron-down");
        actBtn.createSpan({ text: "处理" });
        actBtn.addEventListener("click", (evt) => {
            const menu = new Menu();
            menu.addItem((item) =>
                item
                    .setTitle("标记已处理")
                    .setIcon("check")
                    .onClick(() => this.plugin.taskManager.markDone(t.id))
            );
            menu.addItem((item) =>
                item
                    .setTitle("删除本处")
                    .setIcon("trash-2")
                    .onClick(() => this.confirmDeleteCurrentHeading(t, docPath, view))
            );
            menu.addItem((item) =>
                item
                    .setTitle("忽略")
                    .setIcon("skip-forward")
                    .onClick(() => this.plugin.taskManager.markIgnored(t.id))
            );
            menu.showAtMouseEvent(evt);
        });
    }

    /**
     * 打开正文级对比。
     * 原先这里用的是 DuplicateDiffModal（只左右列出标题行，没有正文 diff、也没有合并按钮），
     * 与浏览器/右键菜单的「对比」完全是两种东西，容易让人困惑，现已统一为同一套 DiffModal。
     * 当前文档优先排在 infos[0]，因为 openDirectContentDiff 以第一个元素作为左侧基准。
     */
    private openContentDiff(t: DuplicateTask, docPath: string): void {
        const related: HeadingInfo[] =
            this.plugin.headingIndex?.getAllRelated?.(t.coreTitle) ?? [];
        if (related.length === 0) {
            new Notice("索引尚未就绪，请稍后再试。");
            return;
        }
        const infos = related.slice().sort((a, b) => {
            const av = a.filePath === docPath ? 0 : 1;
            const bv = b.filePath === docPath ? 0 : 1;
            return av - bv;
        });
        void this.plugin.openDirectContentDiff(infos);
    }

    /** 删除当前文档中的重复标题行（真正的"解决"动作），并二次确认 */
    private confirmDeleteCurrentHeading(
        t: DuplicateTask,
        docPath: string,
        view: MarkdownView
    ): void {
        const heading = this.plugin.headingIndex
            .getFileHeadings(docPath)
            .find((h) => h.coreTitle === t.coreTitle);
        if (!heading) {
            new Notice("未找到当前文档中的该标题");
            return;
        }

        new ConfirmModal(
            this.plugin.app,
            "删除重复标题",
            `确定删除当前文档中的「${heading.original}」吗？标题行将被移除。`,
            "删除",
            true,
            () => void this.deleteCurrentHeading(t, docPath, heading.position.startLine, view)
        ).open();
    }

    private async deleteCurrentHeading(
        t: DuplicateTask,
        docPath: string,
        lineIdx: number,
        view: MarkdownView
    ): Promise<void> {
        try {
            // 优先用当前活动编辑器删除，避免覆盖未保存的编辑
            if (view.file && view.file.path === docPath && view.editor) {
                const lastLine = view.editor.lastLine();
                const toLine = Math.min(lineIdx + 1, lastLine + 1);
                view.editor.replaceRange(
                    "",
                    { line: lineIdx, ch: 0 },
                    { line: toLine, ch: 0 }
                );
            } else {
                const file = this.plugin.app.vault.getAbstractFileByPath(docPath);
                if (!(file instanceof TFile)) {
                    new Notice("无法定位当前文件");
                    return;
                }
                // 写锁（2026-11-16 阶段 0 同款加固）：删横幅是读-改-写，
                // 用户此刻就在这篇文档里编辑，不串行会和编辑器保存互相覆盖
                await withFileWriteLock(file.path, () =>
                    this.plugin.app.vault.process(file, (data) => {
                        const lines = data.split("\n");
                        lines.splice(lineIdx, 1);
                        return lines.join("\n");
                    })
                );
            }
            this.plugin.taskManager.markDone(t.id);
            new Notice("已删除并标记完成");
        } catch (e) {
            console.error("[DocumentBanner] 删除标题失败:", e);
            new Notice("删除失败，详情见控制台。");
        }
    }

    private renderDupRow(list: HTMLElement, d: SameFileDup, docPath: string): void {
        const row = list.createDiv({ cls: "hd-doc-row hd-doc-row-dup" });
        row.setAttribute(
            "title",
            `本文档内完全重复 ×${d.count}（未记入待办，可一键记入或忽略）`
        );
        pill(row, { text: `×${d.count}`, tone: "neutral" });

        const main = row.createDiv({ cls: "hd-doc-row-main" });
        main.createDiv({ text: d.original || d.core, cls: "hd-doc-row-title" });
        main.createDiv({
            text: "本文档内有重复标题（未记入待办）",
            cls: "hd-doc-row-meta",
        });

        const actions = row.createDiv({ cls: "hd-doc-row-actions" });
        const addBtn = actions.createEl("button", {
            cls: "hd-doc-btn",
        });
        setIcon(addBtn.createSpan({ cls: "hd-doc-btn-ico" }), "clipboard-list");
        addBtn.createSpan({ text: "记入待办" });
        addBtn.addEventListener("click", () => {
            this.plugin.taskManager.addOrUpdate({
                coreTitle: d.core,
                original: d.original,
                filePath: docPath,
                otherFilePath: docPath,
                otherLine: d.firstLine,
                source: "index",
                kind: "exact",
            });
        });
        const ignoreBtn = actions.createEl("button", {
            cls: "hd-doc-btn hd-doc-btn-warn",
        });
        setIcon(ignoreBtn.createSpan({ cls: "hd-doc-btn-ico" }), "skip-forward");
        ignoreBtn.createSpan({ text: "忽略" });
        ignoreBtn.addEventListener("click", () => {
            const info: HeadingInfo = {
                original: d.original,
                normalized: normalize(d.original),
                coreTitle: d.core,
                level: 1,
                filePath: docPath,
                position: { startLine: d.firstLine, startCol: 0, endLine: d.firstLine, endCol: 0 },
            };
            void this.plugin.ignoreHeading(info);
        });
    }

    private sourceLabel(s: string): string {
        switch (s) {
            case "paste":
                return "粘贴";
            case "input":
                return "输入";
            case "cross":
                return "跨文档";
            case "index":
                return "索引";
            default:
                return s;
        }
    }

    private shortPath(p: string): string {
        const parts = p.split("/");
        return parts.length > 3 ? parts.slice(-3).join("/") : p;
    }
}
