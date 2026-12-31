import { App, ItemView, Notice, TFile, WorkspaceLeaf, Menu, setIcon } from "obsidian";
import type { TaskManager, DuplicateTask } from "./task-manager";
import type { HeadingDuplicateSettings } from "./settings";
import type { HeadingIndex } from "./heading-index";
import type { HeadingInfo } from "./types";
import { ConfirmModal } from "./confirm-modal";
import { promptText } from "./bookmark-view";
import { sortRelatedPreferred, makeKeyboardActivatable } from "./utils";
import { buildHeaderCard, isHeadCollapsed, setHeadCollapsed } from "./header-card";
import { emptyState, pill, statStrip, type StatTile } from "./design/kit";

export const TASK_VIEW_TYPE = "duplicate-task-board";

/**
 * 最近 7 天任务视图（v2.0.54）。
 * 以"新标签页"形式在工作区打开，常驻查看与管理重复标题任务：
 * - 时间范围：最近 7 天 / 全部（默认最近 7 天，按 updatedAt 过滤）
 * - 状态过滤：全部 / 待处理 / 已完成 / 已忽略
 * - 每条任务可：查看原文档、打开命中文件、标记完成、忽略、重新打开、删除
 * - 与任务管理器实时联动：任何操作/命中后自动刷新
 */

/** TaskBoardView 依赖的插件最小接口（避免与 main.ts 循环依赖） */
export interface TaskBoardPluginLike {
    app: App;
    taskManager: TaskManager;
    settings: HeadingDuplicateSettings;
    jumpToHeading(filePath: string, line: number): Promise<void>;
    headingIndex: HeadingIndex;
    /** 正文级对比（与浏览器/右键菜单同一套 DiffModal），infos[0] 作为左侧基准 */
    openDirectContentDiff(infos: HeadingInfo[]): Promise<void>;
    mergeExporter: {
        previewAndMerge(info: HeadingInfo, allRelated: HeadingInfo[]): Promise<void>;
    };
}

type StatusFilter = "all" | "pending" | "done" | "ignored";
type RangeFilter = "7d" | "all";

const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;

export class TaskBoardView extends ItemView {
    private filter: StatusFilter = "all";
    private range: RangeFilter = "7d";
    private listeners: Array<() => void> = [];
    /** M11 修复：任务管理器高频变更时（如批量扫描），render 节流定时器 */
    private renderTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(leaf: WorkspaceLeaf, private plugin: TaskBoardPluginLike) {
        super(leaf);
    }

    getViewType(): string {
        return TASK_VIEW_TYPE;
    }

    getDisplayText(): string {
        return "重复标题任务";
    }

    getIcon(): string {
        return "list-checks";
    }

    async onOpen(): Promise<void> {
        const cb = () => this.scheduleRender();
        this.plugin.taskManager.onDidChange(cb);
        this.listeners.push(cb);
        this.render();
    }

    async onClose(): Promise<void> {
        for (const cb of this.listeners) {
            this.plugin.taskManager.offDidChange(cb);
        }
        this.listeners = [];
        if (this.renderTimer) {
            clearTimeout(this.renderTimer);
            this.renderTimer = null;
        }
    }

    refresh(): void {
        this.render();
    }

    /** M11 修复：合并高频变更，150ms 内只重渲一次（避免批量操作时整块 DOM 反复重建） */
    private scheduleRender(): void {
        if (this.renderTimer) clearTimeout(this.renderTimer);
        this.renderTimer = setTimeout(() => {
            this.renderTimer = null;
            this.render();
        }, 150);
    }

    private getContainer(): HTMLElement {
        // 用官方 contentEl（等价于 containerEl.children[1]，但不受内部 DOM 层级调整影响）
        return this.contentEl;
    }

    private render(): void {
        const container = this.getContainer();
        container.empty();
        container.addClass("hd-task-board");

        const stats = this.plugin.taskManager.getStats();
        const cutoff = this.range === "7d" ? Date.now() - SEVEN_DAYS : 0;
        const rangeLabel = this.range === "7d" ? "最近 7 天" : "全部时间";
        const total = stats.total;

        const all = this.plugin.taskManager.getTasks();
        // 先按时间窗收窄（不看状态），用于区分「时间窗里没有」和「这个状态下没有」
        const inRange = all.filter((t) => Math.max(t.updatedAt, t.resolvedAt ?? 0) >= cutoff);
        const tasks = inRange
            // 「最近 7 天」按"最近一次活动"算：标记完成/忽略/重新打开只写 resolvedAt，
            // 并不改 updatedAt。若只看 updatedAt，一条 8 天前创建的任务刚被处理完
            // 就会立刻掉出时间窗（处理了却看不见），所以在两处里取较大值。
            .filter((t) => (this.filter === "all" ? true : t.status === this.filter))
            .sort((a, b) => b.updatedAt - a.updatedAt);

        // ===== 头部（2026-11-02 头部卡片化）=====
        // 原来这里是四段平铺：标题行 / 可点统计条 / 状态下拉 / 近 30 天趋势条，
        // 约 4 行、没有边界，和下面的任务卡不是一个物种，也无法收起。
        // 现在合成一张头卡：卡头 = 标题 + 待办规模摘要 + 时间范围 + 刷新 + 收起 + ⋯，
        // 卡体 = 统计条（点了筛选）/ 状态下拉 / 趋势条。
        // 下面三段先拼到临时容器，最后统一搬进卡体（这样不必重排后面一百多行代码）。
        //
        // 2026-12-31 审查 P1（零计数控件噪音）：一条任务都没有时，旧版首屏仍铺着
        // 「待处理 0 / 已完成 0 / 已忽略 0 / 全部 0」四格 + 状态下拉 + 30 根空柱，
        // 下面再压一句「暂无符合条件的任务」，第一屏全是 0。现在 total === 0 时
        // 整段卡体不生成（头卡退成单行标题卡），首屏只留空态三件套。
        const headBodyWrap = document.createElement("div");

        if (total > 0) {
            // ===== 统计条（可点=按该状态筛选，与状态下拉联动；再点一次取消回到全部） =====
            // 批 30：四格指标带不再自造 —— 吃通用件 .hdd-stat-strip[data-boxed] + .hdd-stat[data-size="sm"]。
            // 语义色走既有 is-orange / is-green / is-neutral / is-blue，选中态走既有 aria-pressed。
            // 2026-12-31：计数为 0 的状态格默认不出现（正筛在该状态上时保留，保持选中态可见）。
            const statusDefs: Array<[StatusFilter, string, number, "orange" | "green" | "neutral"]> = [
                ["pending", "待处理", stats.pending, "orange"],
                ["done", "已完成", stats.done, "green"],
                ["ignored", "已忽略", stats.ignored, "neutral"],
            ];
            const tiles: StatTile[] = [];
            for (const [value, label, count, tone] of statusDefs) {
                if (count > 0 || this.filter === value) {
                    tiles.push({ label, value: count, tone, filterValue: value });
                }
            }
            // 「全部」始终保留：它是放宽筛选的出路
            tiles.push({ label: "全部", value: total, tone: "blue", filterValue: "all" });
            statStrip(headBodyWrap, {
                boxed: true,
                compact: true,
                active: this.filter,
                items: tiles,
                onPick: (t) => {
                    const v = (t.filterValue ?? "all") as StatusFilter;
                    this.filter = this.filter === v ? "all" : v;
                    this.render();
                },
            });

            // ===== 控制行：状态筛选 + 计数（v2.0.76 收敛为一行） =====
            // 原先「全部/待处理/已完成/已忽略」四个胶囊独占一行；状态是四选一、低频操作 → 收成下拉。
            // 原「列表/按标题聚类」模式切换已下线：聚类视图是重复浏览器分组列表的低配复刻
            // （缺搜索/多选/相似组），位置分布交给「对比」弹窗，面板只做「我的待办」这一件事。
            const controls = headBodyWrap.createDiv({ cls: "hd-task-board-controls" });

            const statusWrap = controls.createDiv({ cls: "hd-task-status" });
            statusWrap.createEl("label", { text: "状态", cls: "hd-task-status-label" });
            // 批 24：原生 select 的 chrome 与箭头都由通用件 hd-select 接管（::after 自画 5px 小箭头），
            // 不再依赖 app.css 的 .dropdown 背景图 —— 暗色主题下也不会退化成一段纯文字。
            const statusPick = statusWrap.createDiv({ cls: "hd-select" });
            const statusSel = statusPick.createEl("select", {
                cls: "hd-task-status-select",
                attr: { "aria-label": "按状态筛选任务" },
            }) as HTMLSelectElement;
            const statusOptions: Array<[StatusFilter, string, number]> = [
                ["all", "全部", stats.total],
                ["pending", "待处理", stats.pending],
                ["done", "已完成", stats.done],
                ["ignored", "已忽略", stats.ignored],
            ];
            for (const [value, label, count] of statusOptions) {
                // 下拉里同样不列 0 条状态（当前已选中的除外，否则 select 显示会被回退成第一项）
                if (value === "all" || count > 0 || this.filter === value) {
                    statusSel.createEl("option", { text: label, value });
                }
            }
            statusSel.value = this.filter;
            statusSel.addEventListener("change", () => {
                this.filter = statusSel.value as StatusFilter;
                this.render();
            });

            controls.createSpan({
                text: `当前显示 ${tasks.length} 条`,
                cls: "hd-task-board-count",
            });

            // ===== 近 30 天新增趋势迷你条（中价值7） =====
            // 一条记录都没有时（上方已拦）才不画：有数据但最近 30 天全 0 仍保留，读法是「这段时间没新增」。
            const trend = headBodyWrap.createDiv({ cls: "hd-task-board-trend" });
            trend.createSpan({ text: "近 30 天新增：", cls: "hd-task-trend-label" });
            const bars = trend.createDiv({ cls: "hd-task-trend-bars" });
            const DAY = 86400000;
            const now = Date.now();
            let maxCnt = 1;
            const buckets: number[] = [];
            for (let i = 29; i >= 0; i--) {
                const start = now - (i + 1) * DAY;
                const end = now - i * DAY;
                const cnt = all.filter((t) => t.createdAt > start && t.createdAt <= end).length;
                buckets.push(cnt);
                if (cnt > maxCnt) maxCnt = cnt;
            }
            buckets.forEach((cnt, idx) => {
                const bar = bars.createSpan({ cls: "hd-task-trend-bar" });
                bar.style.height = `${Math.max(2, Math.round((cnt / maxCnt) * 28))}px`;
                // 桶是按 i=29→0 生成的，idx=0 其实是"30 天前"那一天；
                // 原先用 idx+1 会把整排标签反过来（最左边标成"第 1 天前"）。
                const dayLabel = idx === 29 ? "今天" : `${30 - idx} 天前`;
                bar.setAttribute("aria-label", `${dayLabel}: ${cnt} 条`);
                if (cnt > 0) bar.addClass("has-data");
            });
        }

        // ── 头部卡（卡体已在上面拼好）──
        // 卡头只留「标题 + 摘要 + 收起 + ⋯」：7天/全部/刷新三颗直给按钮实测把
        // 380 宽侧栏里的摘要挤到只剩「最…」一个字（2026-11-02 出图），
        // 而这三件事都是低频切换，收进 ⋯ 更划算。
        const summaryText = total === 0
            ? "还没有任务记录"
            : `${rangeLabel} · 待处理 ${stats.pending} · 共 ${total} 条`;
        buildHeaderCard(container, {
            cls: "hd-task-headcard",
            // 批36：任务视图是主视图（view-catalog side: "main"），和大纲看板 / 体检中心
            // 同级，三种主视图统一走 hero 档；右侧栏那八个视图仍用默认单行档。
            layout: "hero",
            icon: "list-checks",
            title: "重复标题任务",
            summary: {
                // 批 24：380 档原来这条摘要被截到「…已忽略 4」，改成"窗口 + 待办 + 总数"三件事，
                // 已完成/已忽略的明细交给卡体指标带（那里可点、可筛选）。
                text: summaryText,
                title: total === 0
                    ? "任务板由粘贴/输入标题时自动记录，不需要手动新建"
                    : `共 ${total} 条；当前筛选下显示 ${tasks.length} 条。展开头部可点统计条筛选、看近 30 天新增趋势`,
            },
            more: [
                {
                    label: "只看最近 7 天",
                    icon: "calendar-clock",
                    group: "时间范围",
                    checked: this.range === "7d",
                    onClick: () => {
                        this.range = "7d";
                        this.render();
                    },
                },
                {
                    label: "看全部时间",
                    icon: "calendar-days",
                    group: "时间范围",
                    checked: this.range === "all",
                    onClick: () => {
                        this.range = "all";
                        this.render();
                    },
                },
                {
                    label: "刷新任务列表",
                    icon: "refresh-cw",
                    group: "常用",
                    onClick: () => this.render(),
                },
            ],
            collapsed: isHeadCollapsed(this.plugin, "taskBoard"),
            onToggleCollapsed: (c) => setHeadCollapsed(this.plugin, "taskBoard", c),
            bodyCls: "hd-task-headbody",
            buildBody: total > 0
                ? (b) => {
                    while (headBodyWrap.firstChild) b.appendChild(headBodyWrap.firstChild);
                }
                : undefined,
        });

        // ===== 任务列表 =====
        const list = container.createDiv({ cls: "hd-task-board-list" });
        if (tasks.length === 0) {
            // 空态三件套（2026-12-31 审查 P1）：总数 + 为什么是 0 + 一键下一步。
            // 三种 0 分开说，别把「筛到 0」「时间窗内 0」「真没有」混成一句「暂无任务」。
            const STATUS_LABEL: Record<StatusFilter, string> = {
                all: "全部",
                pending: "待处理",
                done: "已完成",
                ignored: "已忽略",
            };
            if (total === 0) {
                emptyState(list, {
                    icon: "sparkles",
                    title: "还没有任务记录",
                    desc: "粘贴或输入一个已收录、或已重复的标题时，会自动记到这里 —— 不需要手动新建。",
                    actions: [{ label: "刷新", icon: "refresh-cw", onClick: () => this.refresh() }],
                });
            } else if (this.filter !== "all") {
                const acts: Array<{ label: string; icon?: string; onClick: () => void }> = [
                    {
                        label: "看全部状态",
                        icon: "list",
                        onClick: () => {
                            this.filter = "all";
                            this.render();
                        },
                    },
                ];
                if (this.range === "7d" && total > inRange.length) {
                    acts.push({
                        label: "看全部时间",
                        icon: "calendar-days",
                        onClick: () => {
                            this.filter = "all";
                            this.range = "all";
                            this.render();
                        },
                    });
                }
                emptyState(list, {
                    icon: "list-filter",
                    title: `「${STATUS_LABEL[this.filter]}」下没有任务`,
                    desc: `共 ${total} 条任务，${rangeLabel}内 ${inRange.length} 条；只是没有处于「${STATUS_LABEL[this.filter]}」状态的。`,
                    actions: acts,
                });
            } else {
                emptyState(list, {
                    icon: "calendar-clock",
                    title: `最近 7 天没有任务`,
                    desc: `共 ${total} 条任务，都早于 7 天前（更早的记录还在，没有被清掉）。`,
                    actions: [
                        {
                            label: "看全部时间",
                            icon: "calendar-days",
                            onClick: () => {
                                this.range = "all";
                                this.render();
                            },
                        },
                    ],
                });
            }
        } else {
            for (const t of tasks) {
                list.appendChild(this.renderTask(t));
            }
        }

        // ===== 底部批量操作 =====
        if (stats.done > 0 || stats.total > 0) {
            const footer = container.createDiv({ cls: "hd-task-board-footer" });
            if (stats.done > 0) {
                const btn = footer.createEl("button", {
                    text: "清除已完成",
                    cls: "hd-task-board-btn",
                });
                btn.addEventListener("click", () => {
                    // M8 修复：批量删除加二次确认（原先直接删除、无任何提示）
                    new ConfirmModal(
                        this.app,
                        "清除已完成任务",
                        `将清除 ${stats.done} 条已完成的任务记录。`,
                        "确认清除",
                        true,
                        () => {
                            const n = this.plugin.taskManager.clearDone();
                            if (n > 0) new Notice(`已清除 ${n} 条已完成任务`);
                            else new Notice("没有已完成的任务可清除");
                        }
                    ).open();
                });
            }
            if (stats.total > 0) {
                const btn = footer.createEl("button", {
                    text: "清空全部任务",
                    cls: "hd-task-board-btn hd-task-board-btn-danger",
                });
                btn.addEventListener("click", () => {
                    // M8 修复：改用与 Obsidian 风格一致的确认弹窗（原 window.confirm
                    // 样式割裂且在移动端不可用）
                    new ConfirmModal(
                        this.app,
                        "清空全部任务",
                        `将清空全部 ${stats.total} 条重复标题任务记录（含待处理、已完成、已忽略）。`,
                        "确认清空",
                        true,
                        () => {
                            const n = this.plugin.taskManager.clearAll();
                            if (n > 0) new Notice(`已清空 ${n} 条任务`);
                            else new Notice("没有任务可清空");
                        }
                    ).open();
                });
            }
        }
    }

    // rangeTab 已删除（2026-11-02 头部卡片化）：时间范围变成卡头两颗带 on 态的按钮，
    // 自建 tab 的外观由 .hd-hbtn.is-on 统一表达，不再保留第二套 tab 样式。

    private renderTask(t: DuplicateTask): HTMLElement {
        const card = createEl("div", { cls: `hd-task-card hd-task-card-${t.status}` });

        // 头部：状态徽标 + 标题 + 命中次数
        const head = card.createDiv({ cls: "hd-task-card-head" });
        pill(head, {
            text: this.statusLabel(t.status),
            tone: t.status === "done" ? "ok" : t.status === "ignored" ? "neutral" : "pending",
        });
        head.createSpan({
            text: `《${t.original || t.coreTitle}》`,
            cls: "hd-task-card-title",
        });
        if (t.hitCount > 1) {
            // 2026-11-15 OD-06：原来是裸的「×458」，用户完全看不懂，而且这个数
            // 不是「458 处重复」—— 它是同一标题被反复检测到的**次数**（每次扫描 +1），
            // 真实规模只有下面元信息里的 2 个位置。所以改成中文文案 + 悬浮解释 + 封顶。
            const times = head.createSpan({ cls: "hd-task-card-times" });
            times.setText(`命中 ${t.hitCount > 999 ? "999+" : t.hitCount} 次`);
            times.setAttribute(
                "title",
                "同一标题被重复检测到的次数（每次扫描发现就 +1），不是重复处数；用来看「是不是反复撞见」。"
            );
        }

        // 元信息
        const meta = card.createDiv({ cls: "hd-task-card-meta" });
        // 批 24：原来三项都塞 3 段相对路径，380 档必然折两行；现在只给文件名 + 全路径悬浮，
        // 来源收成末位短标签（它是最不重要的一维）。
        const hitItem = meta.createSpan({
            text: this.basename(t.filePath),
            cls: "hd-task-meta-item",
        });
        hitItem.setAttribute("title", t.filePath);
        if (t.otherFilePath && t.otherFilePath !== t.filePath) {
            const otherItem = meta.createSpan({
                text: `原文档 ${this.basename(t.otherFilePath)}`,
                cls: "hd-task-meta-item",
            });
            otherItem.setAttribute("title", t.otherFilePath);
        } else {
            meta.createSpan({ text: "原文档: 本文档内", cls: "hd-task-meta-item" });
        }
        meta.createSpan({ text: this.sourceLabel(t.source), cls: "hd-task-meta-item" });

        // 时间
        const time = card.createDiv({ cls: "hd-task-card-time" });
        time.createSpan({
            text: `创建 ${this.fmtTime(t.createdAt)} · 最近 ${this.fmtTime(t.updatedAt)}`,
        });

        // 备注
        if (t.note) {
            const note = card.createDiv({ cls: "hd-task-card-note" });
            setIcon(note.createSpan({ cls: "hd-task-note-icon" }), "file-text");
            note.createSpan({ text: t.note });
        }

        // 操作按钮
        // v2.0.58：与 task-modal 同步精简 —— 只保留「打开文件」+「对比」两个主按钮，
        // 其余（合并 / 状态变更 / 删除 / 备注）收进 ⋯ 菜单，移动端不再挤成两行半。
        // 批 24：动作行分左右两槽 —— 左槽只放「打开文件」，右槽「对比 + ⋯」贴右缘。
        // 「查看原文档」是低频动作（多数任务没有第二份文档），收进 ⋯ 菜单，一行只留三颗。
        const actions = card.createDiv({ cls: "hd-task-card-actions" });
        const actLeft = actions.createDiv({ cls: "hd-task-act-left" });
        const actRight = actions.createDiv({ cls: "hd-task-act-right" });

        const open = actLeft.createEl("button", { text: "打开文件", cls: "hd-task-btn" });
        open.addEventListener("click", () => {
            void this.openFile(t.filePath);
        });

        // 对比：任务面板的核心价值入口
        const diff = actRight.createEl("button", {
            text: "对比",
            cls: "hd-task-btn hd-task-btn-diff",
        });
        diff.addEventListener("click", () => this.openContentDiff(t));

        // ⋯ 更多操作
        const moreBtn = actRight.createEl("button", {
            cls: "hd-task-btn hd-task-btn-more",
            attr: { "aria-label": "更多操作" },
        });
        setIcon(moreBtn, "more-horizontal");
        moreBtn.addEventListener("click", (e) => {
            const menu = new Menu();

            // 查看原文档（有 second 文档时才出现）：原来占一颗行内按钮，现在让位给右槽
            if (t.otherFilePath && t.otherFilePath !== t.filePath) {
                menu.addItem((item) => {
                    item.setTitle("查看原文档")
                        .setIcon("file-symlink")
                        .onClick(() => {
                            void this.plugin.jumpToHeading(t.otherFilePath!, t.otherLine ?? 0);
                        });
                });
                menu.addSeparator();
            }

            // 合并去重
            menu.addItem((item) => {
                item.setTitle("合并去重")
                    .setIcon("merge")
                    .onClick(() => this.openMerge(t));
            });

            // 状态切换
            if (t.status === "pending") {
                menu.addItem((item) => {
                    item.setTitle("标记完成")
                        .setIcon("check")
                        .onClick(() => this.plugin.taskManager.markDone(t.id));
                });
                menu.addItem((item) => {
                    item.setTitle("忽略")
                        .setIcon("eye-off")
                        .onClick(() => this.plugin.taskManager.markIgnored(t.id));
                });
            } else if (t.status === "done") {
                menu.addItem((item) => {
                    item.setTitle("重新打开")
                        .setIcon("rotate-ccw")
                        .onClick(() => this.plugin.taskManager.markPending(t.id));
                });
                menu.addItem((item) => {
                    item.setTitle("忽略")
                        .setIcon("eye-off")
                        .onClick(() => this.plugin.taskManager.markIgnored(t.id));
                });
            } else {
                menu.addItem((item) => {
                    item.setTitle("重新打开")
                        .setIcon("rotate-ccw")
                        .onClick(() => this.plugin.taskManager.markPending(t.id));
                });
            }

            // 备注
            // 原实现用 window.prompt：Electron（桌面版）根本不支持，移动端 WebView 也会被拦，
            // 点了菜单毫无反应。统一改走 Obsidian 弹窗（与书签同一套 promptText）。
            menu.addSeparator();
            menu.addItem((item) => {
                item.setTitle(t.note ? "编辑备注" : "添加备注")
                    .setIcon("pencil")
                    .onClick(() => {
                        void promptText(
                            this.app,
                            "任务备注",
                            "记录忽略/完成原因等（留空表示不改动）",
                            t.note ?? "",
                        ).then((v) => {
                            if (v === null) return; // 取消
                            this.plugin.taskManager.setNote(t.id, v);
                        });
                    });
            });
            if (t.note) {
                menu.addItem((item) => {
                    item.setTitle("清除备注")
                        .setIcon("eraser")
                        .onClick(() => this.plugin.taskManager.setNote(t.id, ""));
                });
            }

            // 删除
            menu.addSeparator();
            menu.addItem((item) => {
                item.setTitle("删除")
                    .setIcon("trash")
                    .onClick(() => this.plugin.taskManager.removeTask(t.id));
            });

            menu.showAtMouseEvent(e as MouseEvent);
        });

        return card;
    }

    /**
     * 取该标题当前索引中的全部重复位置，并把任务记录的命中文件排到首位，
     * 因为 openDirectContentDiff / previewAndMerge 都以第一个元素作为左侧/合并基准。
     */
    private relatedHeadings(t: DuplicateTask): HeadingInfo[] {
        const related = this.plugin.headingIndex?.getAllRelated?.(t.coreTitle) ?? [];
        return sortRelatedPreferred(related, t.filePath);
    }

    private openContentDiff(t: DuplicateTask): void {
        const related = this.relatedHeadings(t);
        if (related.length < 2) {
            new Notice("该标题当前索引中不足 2 处位置，无法对比（可先重建索引）。");
            return;
        }
        void this.plugin.openDirectContentDiff(related);
    }

    private openMerge(t: DuplicateTask): void {
        const related = this.relatedHeadings(t);
        if (related.length < 2) {
            new Notice("该标题当前索引中不足 2 处位置，无法合并。");
            return;
        }
        void this.plugin.mergeExporter.previewAndMerge(related[0], related);
    }

    private async openFile(filePath: string): Promise<void> {
        const f = this.plugin.app.vault.getAbstractFileByPath(filePath);
        if (f instanceof TFile) {
            // M11 修复：原 getLeaf(false) 会复用当前活动叶子，若该叶子就是任务面板本身，
            // 打开文件会把面板自身顶掉。改 getLeaf(true) 在新标签页打开，避免覆盖自身。
            const leaf = this.plugin.app.workspace.getLeaf(true);
            await leaf.openFile(f);
        } else {
            new Notice("文件不存在或已被移动");
        }
    }

    private statusLabel(s: string): string {
        switch (s) {
            case "pending":
                return "待处理";
            case "done":
                return "已完成";
            case "ignored":
                return "已忽略";
            default:
                return s;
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

    private shortPath(p: string): string {
        const parts = p.split("/");
        return parts.length > 3 ? parts.slice(-3).join("/") : p;
    }

    /** 只取文件名（去掉目录路径），用于按文件分组后的文件头展示 */
    private basename(p: string): string {
        const parts = p.split("/");
        return parts[parts.length - 1];
    }

    private fmtTime(ts: number): string {
        const d = new Date(ts);
        const p = (n: number) => String(n).padStart(2, "0");
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    }
}
