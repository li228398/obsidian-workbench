import { App, Modal, Menu, Notice, setIcon } from "obsidian";
import { DuplicateTask, DuplicateTaskStatus, TaskManager } from "./task-manager";
import { ConfirmModal } from "./confirm-modal";

type TaskFilter = "all" | DuplicateTaskStatus;

const FILTERS: Array<{ key: TaskFilter; label: string }> = [
    { key: "pending", label: "待处理" },
    { key: "all", label: "全部" },
    { key: "done", label: "已完成" },
    { key: "ignored", label: "已忽略" },
];

/** 可选的外部能力钩子：让待办清单也能直接对比/合并，而不必切到重复浏览器 */
export interface TaskModalHandlers {
    onDiff?(t: DuplicateTask): void;
    onMerge?(t: DuplicateTask): void;
}

/**
 * 待处理任务列表模态框。
 * 展示自动记录的重复标题任务，支持筛选、标记完成/忽略/重新打开、跳转原文档、清空，
 * 以及（注入 handlers 后的）正文级对比与合并去重。
 */
export class DuplicateTaskModal extends Modal {
    private filter: TaskFilter = "pending";
    private statsEl!: HTMLElement;
    private filterBtns = new Map<TaskFilter, HTMLButtonElement>();
    private listEl!: HTMLElement;

    constructor(
        app: App,
        private tasks: TaskManager,
        private onJump: (filePath: string, line?: number) => void,
        private handlers?: TaskModalHandlers
    ) {
        super(app);
    }

    onOpen(): void {
        const { contentEl } = this;
        this.modalEl.addClass("hd-modal-root");
        contentEl.empty();
        // 宽度必须作用在外层 .modal（modalEl）上：Obsidian 的 .modal 有固定宽度且 overflow:hidden，
        // 若只给内层 contentEl 设宽度，内容会溢出被裁切（表现为右侧操作按钮显示不全）。
        this.modalEl.addClass("hd-task-modal-root");
        contentEl.addClass("hd-task-modal");

        const header = contentEl.createDiv({ cls: "hd-task-head" });
        const headIcon = header.createSpan({ cls: "hd-task-head-icon" });
        setIcon(headIcon, "list-checks");
        header.createEl("h2", { text: "重复标题待办清单", cls: "hd-task-modal-title" });

        this.statsEl = contentEl.createDiv({ cls: "hd-task-stats" });

        const filterEl = contentEl.createDiv({ cls: "hd-task-filter" });
        for (const f of FILTERS) {
            const btn = filterEl.createEl("button", {
                text: f.label,
                cls: "hd-task-filter-btn",
            });
            this.filterBtns.set(f.key, btn);
            btn.addEventListener("click", () => {
                this.filter = f.key;
                this.renderAll();
            });
        }

        this.listEl = contentEl.createDiv({ cls: "hd-task-list" });
        this.renderAll();
    }

    onClose(): void {
        this.contentEl.empty();
    }

    private renderAll(): void {
        const stats = this.tasks.getStats();
        this.statsEl.empty();
        // 胶囊结构：数字在前、标签在后，数字用 tabular-nums 对齐（扫一眼就能比较三档数量）
        const chip = (num: number, label: string, kind: string) => {
            const el = this.statsEl.createSpan({ cls: `hd-task-stat hd-task-stat-${kind}` });
            el.createSpan({ cls: "hd-task-stat-num", text: String(num) });
            el.createSpan({ cls: "hd-task-stat-label", text: label });
        };
        chip(stats.pending, "待处理", stats.pending > 0 ? "pending" : "muted");
        chip(stats.done, "已完成", "done");
        chip(stats.ignored, "已忽略", "ignored");

        for (const [key, btn] of this.filterBtns) {
            btn.toggleClass("is-active", this.filter === key);
        }

        this.renderList();
    }

    private renderList(): void {
        this.listEl.empty();
        const tasks = this.tasks.getTasks();
        const filtered = this.filter === "all"
            ? tasks
            : tasks.filter((t) => t.status === this.filter);

        if (filtered.length === 0) {
            const empty = this.listEl.createDiv({ cls: "hd-task-empty" });
            const ic = empty.createSpan({ cls: "hd-task-empty-icon" });
            const isEmptyList = this.tasks.getStats().total === 0;
            setIcon(ic, isEmptyList ? "inbox" : "filter");
            empty.createDiv({
                cls: "hd-task-empty-title",
                text: isEmptyList ? "还没有待办" : "当前筛选下没有任务",
            });
            empty.createDiv({
                cls: "hd-task-empty-desc",
                text: isEmptyList
                    ? "粘贴或输入已收录过的标题时，会自动记录为待办，方便你回头清理重复摘录。"
                    : "切到「全部」看看其他状态的任务。",
            });
            // D-2：筛选空了就给出口，别让用户回头去点上面的筛选条
            if (!isEmptyList) {
                const allBtn = empty.createEl("button", {
                    text: "看全部任务",
                    cls: "hd-task-empty-action",
                });
                allBtn.addEventListener("click", () => {
                    this.filter = "all";
                    this.renderAll();
                });
            }
            return;
        }

        for (const t of filtered) {
            this.renderTaskItem(t);
        }
    }

    private renderTaskItem(t: DuplicateTask): void {
        const item = this.listEl.createDiv({ cls: "hd-task-item" });
        item.addClass(`hd-task-item-${t.status}`);

        // 左侧信息
        const left = item.createDiv({ cls: "hd-task-item-left" });
        // 徽标与标题同一行：状态是标题的定语，不该独占一行（一行一条更利于扫读）
        const headRow = left.createDiv({ cls: "hd-task-item-head" });
        headRow.createSpan({
            text: this.statusLabel(t.status),
            cls: `hd-task-badge hd-task-badge-${t.status}`,
        });

        // 标题：用 createEl 的 text 选项直接写入（比 createDiv + setText 更稳，
        // 不依赖原型扩展）；任一字段缺失时给可读性兜底文本，避免整行渲染成"空胶囊"。
        const titleText = (t.original || t.coreTitle || "（标题缺失）").toString();
        headRow.createDiv({ cls: "hd-task-item-title", text: titleText });

        const meta = left.createDiv({ cls: "hd-task-item-meta" });
        meta.createSpan({ text: this.timeText(t) });
        if (t.hitCount > 1) {
            meta.createSpan({ text: `命中 ${t.hitCount} 次`, cls: "hd-task-hit" });
        }
        meta.createSpan({ text: `来源: ${this.sourceLabel(t.source)}`, cls: "hd-task-source" });

        const fileEl = left.createDiv({ cls: "hd-task-item-file" });
        // 两个来源行：图标区分「原文档」（这条从哪抄来的）与「命中」（库内哪篇也有），
        // 文字前缀去掉，靠图标 + 颜色分辨，行宽省下来给路径。
        const fileRow = (icon: string, text: string, cls: string) => {
            const row = fileEl.createSpan({ cls: `hd-task-file-row ${cls}` });
            const ic = row.createSpan({ cls: "hd-task-file-icon" });
            setIcon(ic, icon);
            row.createSpan({ text, cls: "hd-task-file-text" });
        };
        if (t.otherFilePath && t.otherFilePath !== t.filePath) {
            fileRow("file-text", this.shortPath(t.otherFilePath), "hd-task-file-other");
        }
        if (t.filePath) {
            fileRow("target", this.shortPath(t.filePath), "hd-task-file-self");
        }

        // 右侧操作按钮
        // v2.0.58：移动端屏幕窄，8 个按钮挤成两行半 → 只保留最高频的
        // 「查看原文档」和「对比」两个主按钮，其余收进 ⋯ 菜单。
        const actions = item.createDiv({ cls: "hd-task-actions" });

        // ---- 始终可见的主按钮（最多 2 个）----
        // 1) 查看原文档 / 打开文件：最基础的操作，必须一眼能点
        const targetPath = t.otherFilePath ?? t.filePath;
        if (targetPath) {
            const jump = actions.createEl("button", {
                text: t.otherFilePath ? "查看原文档" : "打开文件",
                cls: "hd-task-btn",
            });
            jump.addEventListener("click", () => {
                this.onJump(targetPath, t.otherLine);
            });
        }
        // 2) 对比：任务面板的核心价值（否则用户得切到重复浏览器）
        if (this.handlers?.onDiff) {
            const diff = actions.createEl("button", {
                text: "对比",
                cls: "hd-task-btn hd-task-btn-diff",
            });
            diff.addEventListener("click", () => this.handlers!.onDiff!(t));
        }

        // ---- ⋯ 更多操作菜单（合并 / 状态变更 / 删除）----
        const moreBtn = actions.createEl("button", {
            cls: "hd-task-btn hd-task-btn-more",
            attr: { "aria-label": "更多操作", title: "更多操作" },
        });
        setIcon(moreBtn, "ellipsis");
        moreBtn.addEventListener("click", (e) => {
            const menu = new Menu();

            // 合并去重（仅当注入了 handler 时显示）
            if (this.handlers?.onMerge) {
                menu.addItem((item) => {
                    item.setTitle("合并去重")
                        .setIcon("merge")
                        .onClick(() => this.handlers!.onMerge!(t));
                });
            }

            // 状态切换：pending ↔ done/ignored
            if (t.status === "pending") {
                menu.addItem((item) => {
                    item.setTitle("标记完成")
                        .setIcon("check")
                        .onClick(() => {
                            this.tasks.markDone(t.id);
                            new Notice("已标记为完成");
                            this.renderAll();
                        });
                });
                menu.addItem((item) => {
                    item.setTitle("忽略")
                        .setIcon("eye-off")
                        .onClick(() => {
                            this.tasks.markIgnored(t.id);
                            new Notice("已忽略该任务");
                            this.renderAll();
                        });
                });
            } else {
                menu.addItem((item) => {
                    item.setTitle("重新打开")
                        .setIcon("rotate-ccw")
                        .onClick(() => {
                            this.tasks.markPending(t.id);
                            new Notice("已重新打开该任务");
                            this.renderAll();
                        });
                });
            }

            // 删除（仅 ignored 状态可删，防止误删待处理/已完成记录）
            if (t.status === "ignored") {
                menu.addSeparator();
                menu.addItem((item) => {
                    item.setTitle("删除")
                        .setIcon("trash")
                        .onClick(() => {
                            new ConfirmModal(
                                this.app,
                                "删除任务",
                                `将删除任务「${t.original}」，删除后无法恢复。`,
                                "确认删除",
                                true,
                                () => {
                                    this.tasks.removeTask(t.id);
                                    new Notice("已删除该任务");
                                    this.renderAll();
                                }
                            ).open();
                        });
                });
            }

            menu.showAtMouseEvent(e as MouseEvent);
        });
    }

    private statusLabel(s: DuplicateTaskStatus): string {
        switch (s) {
            case "pending":
                return "待处理";
            case "done":
                return "已完成";
            case "ignored":
                return "已忽略";
        }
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

    private timeText(t: DuplicateTask): string {
        const fmt = (ts: number) =>
            new Date(ts).toLocaleString("zh-CN", {
                month: "numeric",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
            });
        if (t.status !== "pending" && t.resolvedAt) {
            return `记录于 ${fmt(t.createdAt)} · 处理于 ${fmt(t.resolvedAt)}`;
        }
        return t.hitCount > 1
            ? `首次 ${fmt(t.createdAt)} · 最近 ${fmt(t.updatedAt)}`
            : `记录于 ${fmt(t.createdAt)}`;
    }

    private shortPath(p: string): string {
        const parts = p.split("/");
        return parts.length > 3 ? parts.slice(-3).join("/") : p;
    }
}
