/**
 * 体检中心（标签页视图，3.0 序 5，2026-11-17）。
 *
 * 定位：**唯一一个回答「现在最该修什么」的入口**。已有 10 个视图各盯一角
 * （重复 / 锚点 / 链接 / 结构 / 评分 / 作者…），没有一处把五项指标放在一起告诉你先修哪个。
 *
 * 设计约束（来自 3.0 方案，改前先读）：
 * 1. **不做健康总分**：分数无法指导动作。只有五项比率 + 存量/增量；
 * 2. **下钻不改**：点指标只是就地筛队列，批量修复回各自的既有视图做；
 * 3. **体检是显式动作**：打开视图只读上次快照（零成本），点「开始体检」才全库扫；
 * 4. **进度必须是真的**（2026-11-17 用户反馈"进去很卡"）：进度条 + 百分比 + 当前阶段 +
 *    已用时，并且**能停**。之前的实现只在结构阶段更新文案、链接阶段一句"扫描中"，
 *    1700 篇的库看起来就像卡死。
 *
 * 界面按卡片式规范：头部一张卡（标题 + 上次时间 + 一颗主 CTA）、四张指标卡（可点筛选）、
 * 一张队列卡（严重度 / 指标 / 分页都由这颗卡自己管）、一条已修复折叠条。
 */
import { ItemView, MarkdownView, Notice, TFile, WorkspaceLeaf, setIcon } from "obsidian";
import { makeKeyboardActivatable } from "./utils";
import { swallow } from "./swallow";
import { logWarn } from "./error-log";
import { DUP_BROWSER_VIEW_TYPE } from "./duplicate-browser-view";
import { LINK_CHECKUP_VIEW_TYPE } from "./link-checkup-view";
import { OUTLINE_BOARD_VIEW_TYPE } from "./outline-board-view";
import { buildHeaderCard, isHeadCollapsed, setHeadCollapsed } from "./header-card";
import {
    appendHealthSnapshot,
    emptyHistory,
    HealthAbortedError,
    loadHealthHistory,
    runHealthCheck,
    type HealthPhaseTiming,
    type HealthProgress,
    type HealthSnapshotHistory,
} from "./health-service";
import {
    METRIC_LABEL,
    summarizeMetric,
    type HealthSnapshot,
    type SnapshotIssue,
} from "./health/health-snapshot";
import { KIND_LABEL, type IssueSeverity, type MetricKey } from "./health/issue";
import {
    buildHealthReportNote,
    HEALTH_REPORT_FOLDER,
} from "./health/health-report";

/**
 * ⚠️ 视图类型是**全 Obsidian 全局唯一**的命名空间（不是插件内唯一）。
 * 2026-11-17 踩过：本视图最初叫 `health-center-view`，与高亮块插件的「健康小镇」
 * 视图类型完全同名 → 谁后加载谁 `registerView` 抛错 → **整个插件 onload 中断、全部功能打不开**。
 * 命名一律加插件前缀，别用通用词。
 */
export const HEALTH_CENTER_VIEW_TYPE = "outline-health-center-view";

const METRIC_ORDER: MetricKey[] = [
    "duplicate",
    "dangling-anchor",
    "invalid-link",
    "structure",
    "low-score",
];

/**
 * 分类分页（2026-11-17 用户提的）：一页最多 2 类。
 * 为什么不是"五张卡全铺开"：分类再增多会变成几十条任务条的页面，
 * 每页 2 类 × 每类先 8 条 = 屏幕最多 16 条任务条，信息量恒定不随类别数膨胀。
 */
const CATEGORIES_PER_PAGE = 2;

/** 队列一次最多渲染多少条：几千条 DOM 会把视图拖死，超出给「再显示」。 */
const QUEUE_PAGE = 60;

/** 指标 → 既有下钻视图（结构问题没有全库视图，只能逐篇打开） */
const METRIC_DRILL: Partial<
    Record<MetricKey, { viewType: string; label: string; tab?: "title" | "meaningless" }>
> = {
    duplicate: { viewType: DUP_BROWSER_VIEW_TYPE, label: "去重复大纲浏览器" },
    // 2026-12-10：两个体检合一个视图，下钻要落到对应页签（否则「无效链接」会开成标题链接页）
    "dangling-anchor": { viewType: LINK_CHECKUP_VIEW_TYPE, label: "去链接体检 · 标题链接", tab: "title" },
    "invalid-link": { viewType: LINK_CHECKUP_VIEW_TYPE, label: "去链接体检 · 无意义链接", tab: "meaningless" },
    "low-score": { viewType: OUTLINE_BOARD_VIEW_TYPE, label: "去大纲看板（待整）" },
};

/**
 * 指标 → 图标（N3）：五个指标各配一枚，颜色交给 CSS 的四阶蓝。
 * 只用 lucide 里存在多年的名字：activity / layers / link-2 / search-x / triangle-alert / star。
 */
const METRIC_ICON: Record<MetricKey, string> = {
    duplicate: "layers",
    "dangling-anchor": "link-2",
    "invalid-link": "search-x",
    structure: "triangle-alert",
    "low-score": "star",
};

const SEVERITY_LABEL: Record<IssueSeverity, string> = { high: "高", medium: "中", low: "低" };
const SEVERITY_ORDER: IssueSeverity[] = ["high", "medium", "low"];

function pct(ratio: number): string {
    return `${(ratio * 100).toFixed(1)}%`;
}

function formatTime(ms: number): string {
    const d = new Date(ms);
    // 不用 padStart：本仓库 tsconfig 的 lib 只到 ES7（ES2016），ES2017 的方法会让 tsc 报错
    const pad = (n: number): string => ("0" + n).slice(-2);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function seconds(ms: number): string {
    return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function progressLabel(p: HealthProgress): string {
    if (p.phase === "structure") return `结构体检 ${p.done}/${p.total} 篇`;
    if (p.phase === "links") return p.total > 0 ? `扫描行内链接 ${Math.min(p.done, p.total)}/${p.total} 篇` : "扫描行内链接…";
    if (p.phase === "anchor") return "扫描标题锚点…";
    if (p.phase === "duplicate") return "读取标题索引…";
    if (p.phase === "score") return p.note ?? "整理章节评分…";
    return "整理结果…";
}

export class HealthCenterView extends ItemView {
    private plugin: any;
    private history: HealthSnapshotHistory = emptyHistory();
    private snapshot: HealthSnapshot | null = null;
    private running = false;
    /** 停止标记：体检循环每篇检查一次（不是硬中断，所以点了不会瞬停） */
    private stopRequested = false;
    private progress: HealthProgress | null = null;
    private startedAt = 0;
    private lastPhases: HealthPhaseTiming | null = null;
    private lastDurationMs = 0;
    private warnings: string[] = [];
    /** 当前筛到哪个指标；"all" = 全部 */
    private filter: MetricKey | "all" = "all";
    /** 严重度筛选 */
    private severity: IssueSeverity | "all" = "all";
    /** 队列当前显示多少条（「再显示」按钮递增） */
    /** 分类卡默认只展开问题最多的那一类；键 = 指标 */
    private expanded: Record<MetricKey, boolean> = {
        duplicate: false,
        "dangling-anchor": false,
        "invalid-link": false,
        structure: false,
        "low-score": false,
    };
    /** 当前分类页（0 基）；默认落在问题最多的那一类所在的页 */
    private page = 0;
    /** 每个分类内一次显示多少条任务 */
    private groupLimit: Record<MetricKey, number> = {
        duplicate: 8,
        "dangling-anchor": 8,
        "invalid-link": 8,
        structure: 8,
        "low-score": 8,
    };
    /** 第一次拿到快照时决定默认展开哪一类，之后尊重用户手动展开/收起 */
    private queueInitialised = false;
    /** 已修复区是否展开（重绘后保留） */
    private fixedOpen = false;
    /** 进度条 / 文案单独更新，避免每次进度都重绘整页 */
    private barEl: HTMLElement | null = null;
    private progressTextEl: HTMLElement | null = null;

    constructor(leaf: WorkspaceLeaf, plugin: any) {
        super(leaf);
        this.plugin = plugin;
    }

    getViewType(): string {
        return HEALTH_CENTER_VIEW_TYPE;
    }

    getDisplayText(): string {
        return "体检中心";
    }

    getIcon(): string {
        return "activity";
    }

    async onOpen(): Promise<void> {
        await this.reload();
        // N3：旧头部卡（hd-hcard）已废——它是在 reload() 渲染完之后才 append 的，
        // 实际会掉到页面最底部变成一张孤立标题卡；标题与 ☰ 已由 N3 新头卡 + 公共导航卡承担。
    }

    async onClose(): Promise<void> {
        // 关视图时让巡检循环尽快收手（否则后台还在读全库，用户会以为卡住）
        this.stopRequested = true;
        this.barEl = null;
        this.progressTextEl = null;
    }

    /** 只读快照（零扫描）：打开视图不触发全库读盘。 */
    async reload(): Promise<void> {
        if (this.running) return; // 体检进行中别抢状态
        try {
            this.history = await loadHealthHistory(this.plugin);
            this.snapshot = this.history.snapshots[0] ?? null;
        } catch (e) {
            swallow("health-center:reload", e);
            this.history = emptyHistory();
            this.snapshot = null;
        }
        this.render();
    }

    /**
     * 把当前快照落成一篇报告笔记（3.0 序 8）：frontmatter 是 Bases 可查的稳定标量字段，
     * 正文是中文可读摘要。写到库根 `_体检报告/` 常规目录（Bases 能索引），
     * 靠 frontmatter 的 `health-report: true` 标记让下次体检/索引跳过它（自指防护）。
     */
    private async exportReport(): Promise<void> {
        if (!this.snapshot) {
            new Notice("请先体检一次，再导出报告。");
            return;
        }
        const app = this.plugin.app;
        try {
            // 建目录（若不存在）
            if (!app.vault.getAbstractFileByPath(HEALTH_REPORT_FOLDER)) {
                await app.vault.createFolder(HEALTH_REPORT_FOLDER);
            }
            const stamp = new Date(this.snapshot.at);
            const pad = (n: number) => String(n).padStart(2, "0");
            const base = `体检报告-${stamp.getFullYear()}${pad(stamp.getMonth() + 1)}${pad(stamp.getDate())}-${pad(stamp.getHours())}${pad(stamp.getMinutes())}${pad(stamp.getSeconds())}`;
            let path = `${HEALTH_REPORT_FOLDER}/${base}.md`;
            let i = 2;
            while (app.vault.getAbstractFileByPath(path)) {
                path = `${HEALTH_REPORT_FOLDER}/${base} (${i}).md`;
                i++;
            }
            const md = buildHealthReportNote(this.snapshot);
            const file = await app.vault.create(path, md);
            await app.workspace.getLeaf("tab").openFile(file);
            new Notice(`已导出体检报告：${path}`);
        } catch (e) {
            logWarn("导出体检报告失败", e instanceof Error ? e.message : String(e));
            new Notice("导出体检报告失败，详见错误日志（设置 → 错误日志）");
        }
    }

    private async runCheck(): Promise<void> {
        if (this.running) return;
        this.running = true;
        this.stopRequested = false;
        this.startedAt = Date.now();
        this.progress = { phase: "duplicate", done: 0, total: 1, ratio: 0 };
        this.warnings = [];
        this.render();

        try {
            const res = await runHealthCheck(this.plugin, {
                onProgress: (p) => {
                    this.progress = p;
                    this.paintProgress();
                },
                shouldStop: () => this.stopRequested,
            });
            this.history = appendHealthSnapshot(this.history, res.snapshot);
            this.snapshot = res.snapshot;
            this.warnings = res.warnings;
            this.lastPhases = res.phases;
            this.lastDurationMs = res.durationMs;
            // 落盘是服务层做的；重读一次保证视图与磁盘一致（也带回裁剪后的旧快照）
            this.history = await loadHealthHistory(this.plugin);
            this.snapshot = this.history.snapshots[0] ?? res.snapshot;
            new Notice(
                `体检完成：${res.snapshot.issues.length} 条问题 · ${seconds(res.durationMs)}`
            );
        } catch (e) {
            if (e instanceof HealthAbortedError) {
                new Notice("已停止体检，保留上一次结果");
            } else {
                logWarn("体检失败", e instanceof Error ? e.message : String(e));
                new Notice("体检失败，详见错误日志（设置 → 错误日志）");
            }
        } finally {
            this.running = false;
            this.stopRequested = false;
            this.progress = null;
            this.render();
        }
    }

    /** 上次快照（用于算「比上次变化」）：history[1] */
    private prevSnapshot(): HealthSnapshot | null {
        return this.history.snapshots[1] ?? null;
    }

    private severityCounts(): Record<IssueSeverity, number> {
        const out: Record<IssueSeverity, number> = { high: 0, medium: 0, low: 0 };
        for (const it of this.snapshot?.issues ?? []) out[it.severity]++;
        return out;
    }

    private filteredIssues(): SnapshotIssue[] {
        const all = this.snapshot?.issues ?? [];
        let list = all;
        if (this.filter !== "all") list = list.filter((i) => i.metric === this.filter);
        if (this.severity !== "all") list = list.filter((i) => i.severity === this.severity);
        // 严重度优先，其次路径，保证每次渲染顺序稳定（不随扫描顺序跳动）
        const rank: Record<IssueSeverity, number> = { high: 0, medium: 1, low: 2 };
        return [...list].sort(
            (a, b) =>
                rank[a.severity] - rank[b.severity] ||
                (a.path ?? "").localeCompare(b.path ?? "") ||
                (a.line ?? 0) - (b.line ?? 0)
        );
    }

    // ─────────────────────────── 渲染 ───────────────────────────

    private render(): void {
        const root = this.contentEl;
        root.empty();
        root.addClass("hdd-hc");
        this.barEl = null;
        this.progressTextEl = null;

        this.renderHeader(root);
        if (!this.snapshot) {
            if (!this.running) this.renderNeverRun(root);
            return;
        }
        this.renderMetrics(root);
        this.renderWarnings(root);
        this.renderQueue(root);
        this.renderFixed(root);
    }

    private renderHeader(root: HTMLElement): void {
        const at = this.snapshot?.at;
        const counts = this.severityCounts();
        const total = this.snapshot?.issues.length ?? 0;
        const summary = total > 0 ? `共 ${total} 条待处理` : "";
        const stamp = at
            ? `上次体检 ${formatTime(at)}${this.history.snapshots.length > 1 ? ` · 历史 ${this.history.snapshots.length} 次` : ""}`
            : "还没体检过 —— 点下面卡片里的「开始体检」扫一遍全库（五项指标，不做总分）";

        // 批36：原本手拼 hdd-hc-head / head-top / mark / head-main / title / sub / actions，
        // 与大纲看板各写一份同构头部。现在统一走 buildHeaderCard 的 hero 档：
        // 大图标 + 标题/副标题 + 右侧操作 + 底栏（四格指标带 / 进度）。
        buildHeaderCard(root, {
            layout: "hero",
            icon: "activity",
            title: "体检中心",
            // 2026-12-22 P1：体检中心头卡可收起（把高度让给下方列表，261221 问题四）
            collapsed: isHeadCollapsed(this.plugin, "healthCenter"),
            onToggleCollapsed: (c) => setHeadCollapsed(this.plugin, "healthCenter", c),
            summary: { text: summary ? `${stamp} · ${summary}` : stamp },
            buildActions: (actions) => {
                if (this.running) {
                    const stop = actions.createEl("button", { cls: "hdd-hc-run is-stop", text: "停止" });
                    stop.setAttribute("type", "button");
                    stop.addEventListener("click", () => {
                        this.stopRequested = true;
                        if (this.progressTextEl) this.progressTextEl.textContent = "正在停止（当前这篇读完就停）…";
                    });
                } else if (this.snapshot) {
                    // 没体检过时唯一的主 CTA 放在空态卡里（实测：右上角灰按钮被用户当成"不可用"）
                    const btn = actions.createEl("button", {
                        cls: "hdd-hc-run mod-cta",
                        text: "重新体检",
                    });
                    btn.setAttribute("type", "button");
                    btn.addEventListener("click", () => void this.runCheck());

                    // 导出报告笔记（Bases 可查）：与「重新体检」并列，仅在有快照时出现
                    const exportBtn = actions.createEl("button", {
                        cls: "hdd-hc-run is-export",
                        text: "导出报告",
                    });
                    exportBtn.setAttribute("type", "button");
                    exportBtn.title = "把这次体检结果写成一篇带 frontmatter 的笔记，可用 Bases 按属性查询/追踪趋势";
                    exportBtn.addEventListener("click", () => void this.exportReport());
                }
            },
            afterHead: (foot) => {
                // N3：底栏把「待处理 / 高 / 中 / 低」横排四格，副标题只留体检时间与历史次数
                if (this.snapshot) {
                    const strip = foot.createDiv({ cls: "hdd-hc-strip" });
                    const cells: Array<[string, number, string]> = [
                        ["待处理", total, ""],
                        ["高", counts.high, "is-high"],
                        ["中", counts.medium, "is-mid"],
                        ["低", counts.low, "is-low"],
                    ];
                    for (const [label, value, tone] of cells) {
                        const cell = strip.createDiv({ cls: "hdd-hc-cell" + (tone ? ` ${tone}` : "") });
                        cell.createEl("b", { text: String(value) });
                        cell.createSpan({ text: label });
                    }
                }

                // 进度区：进度条 + 阶段文案 + 百分比 + 已用时（只在体检中建，空 div 会留一条空底边）
                if (this.running) {
                    const prog = foot.createDiv({ cls: "hdd-hc-progress" });
                    const bar = prog.createDiv({ cls: "hdd-hc-bar" });
                    this.barEl = bar.createDiv({ cls: "hdd-hc-bar-fill" });
                    this.progressTextEl = prog.createDiv({ cls: "hdd-hc-progress-text" });
                    this.paintProgress();
                }
            },
        });
    }

    /** 只刷新进度条 / 文案（不重建 DOM，避免体检中每 60ms 重绘整页） */
    private paintProgress(): void {
        if (!this.running || !this.progress) return;
        const p = this.progress;
        const ratio = p.phase === "done" ? 1 : p.ratio;
        const elapsed = seconds(Date.now() - this.startedAt);
        if (this.barEl) this.barEl.style.width = `${Math.round(ratio * 100)}%`;
        if (this.progressTextEl) {
            this.progressTextEl.textContent = `${progressLabel(p)} · ${Math.round(ratio * 100)}% · 已用 ${elapsed}`;
        }
    }

    private renderNeverRun(root: HTMLElement): void {
        const box = root.createDiv({ cls: "hdd-hc-empty" });
        box.createDiv({ cls: "hdd-hc-empty-title", text: "五项指标，一次扫完" });
        box.createDiv({
            cls: "hdd-hc-empty-line",
            text: "重复率 · 悬空锚点率 · 无效链接率 · 结构问题率 · 低分章节率。每项都能点进去看清单，存量与新增分开算。",
        });
        box.createDiv({
            cls: "hdd-hc-empty-line is-dim",
            text: "第一次体检要全库读两遍（大库约几秒），过程中显示进度条、随时可点「停止」；之后打开本视图只读上次结果。",
        });
        const cta = box.createEl("button", {
            cls: "hdd-hc-empty-cta mod-cta",
            text: "开始体检",
        });
        cta.setAttribute("type", "button");
        cta.addEventListener("click", () => void this.runCheck());
    }

    private renderMetrics(root: HTMLElement): void {
        const snap = this.snapshot as HealthSnapshot;
        const prev = this.prevSnapshot();
        const grid = root.createDiv({ cls: "hdd-hc-metrics" });

        for (const key of METRIC_ORDER) {
            // 兜底：任何一份手工改过 / 老版本留下的快照都不能把整页打挂
            // （2026-11-17 事故：旧快照缺 low-score，这里直接抛 undefined.denominator）
            const m = snap.metrics[key] ?? { numerator: 0, denominator: 0, ratio: 0 };
            const f = snap.flow[key] ?? { stock: 0, added: 0 };
            const active = this.filter === key;
            const card = grid.createDiv({
                cls: "hdd-hc-metric" + (active ? " is-active" : "") + (m.denominator === 0 ? " is-na" : ""),
            });
            card.setAttribute("title", summarizeMetric(snap, key));
            makeKeyboardActivatable(card, `${METRIC_LABEL[key]}，${pct(m.ratio)}，点击筛选队列`);
            card.addEventListener("click", () => {
                this.filter = active ? "all" : key;
                // 点指标 = 想看这一类：跳到它所在的分页并展开（不让它藏在别的页里）
                this.page = Math.floor(METRIC_ORDER.indexOf(key) / CATEGORIES_PER_PAGE);
                this.expanded[key] = true;
                this.render();
            });

            const mark = card.createDiv({ cls: "hdd-hc-metric-mark" });
            setIcon(mark, METRIC_ICON[key]);
            card.createDiv({ cls: "hdd-hc-metric-label", text: METRIC_LABEL[key] });
            card.createDiv({ cls: "hdd-hc-metric-value", text: pct(m.ratio) });
            card.createDiv({
                cls: "hdd-hc-metric-ratio",
                text: m.denominator > 0 ? `${m.numerator} / ${m.denominator}` : "分母为 0（无可统计对象）",
            });

            const chips = card.createDiv({ cls: "hdd-hc-metric-chips" });
            chips.createSpan({ cls: "hdd-hc-chip", text: `存量 ${f.stock}` });
            chips.createSpan({
                cls: "hdd-hc-chip" + (f.added > 0 ? " is-add" : ""),
                text: `新增 ${f.added}`,
            });
            if (prev) {
                // 上一份快照也可能是老版本写的（缺 low-score），这里同样要兜底：
                // 只补了 snap 没补 prev，等于同一类事故留了第二处（N3 修）
                const prevRatio = prev.metrics?.[key]?.ratio;
                const delta = typeof prevRatio === "number" ? m.ratio - prevRatio : 0;
                if (Math.abs(delta) >= 0.0005) {
                    const dchip = chips.createSpan({ cls: "hdd-hc-chip is-delta" + (delta > 0 ? " is-up" : " is-down") });
                    setIcon(dchip.createSpan({ cls: "hdd-hc-delta-ico" }), delta > 0 ? "arrow-up" : "arrow-down");
                    dchip.createSpan({ text: `${Math.abs(delta * 100).toFixed(1)}pp` });
                }
            }

            const drill = METRIC_DRILL[key];
            if (drill && m.numerator > 0) {
                const go = card.createSpan({ cls: "hdd-hc-drill" });
                setIcon(go, "arrow-up-right");
                go.createSpan({ text: drill.label });
                makeKeyboardActivatable(go, drill.label);
                go.addEventListener("click", (ev: MouseEvent) => {
                    ev.stopPropagation();
                    if (drill.tab) void this.plugin.activateLinkCheckupView?.(drill.tab);
                    else void this.plugin.activateViewByType?.(drill.viewType);
                });
            }
        }
    }

    private renderWarnings(root: HTMLElement): void {
        if (this.warnings.length === 0 && !this.lastPhases) return;
        const box = root.createDiv({ cls: "hdd-hc-warn" });
        for (const w of this.warnings) {
            const line = box.createDiv({ cls: "hdd-hc-warn-line" });
            setIcon(line.createSpan({ cls: "hdd-hc-warn-ico" }), "alert-triangle");
            line.createSpan({ text: w });
        }
        if (this.lastPhases) {
            const p = this.lastPhases;
            box.createDiv({
                cls: "hdd-hc-warn-line is-dim",
                text: `本次 ${seconds(this.lastDurationMs)}：重复 ${seconds(p.duplicate)} · 锚点 ${seconds(p.anchor)} · 链接 ${seconds(p.links)} · 结构 ${seconds(p.structure)} · 评分 ${seconds(p.score)}`,
            });
        }
    }

    /** 第一次拿到快照：默认展开问题最多的那一类（避免四张卡全展开又变回平铺） */
    private ensureQueueDefaults(): void {
        if (this.queueInitialised || !this.snapshot) return;
        this.queueInitialised = true;
        if (this.filter !== "all") {
            this.expanded[this.filter] = true;
            return;
        }
        let best: MetricKey = METRIC_ORDER[0];
        let bestCount = -1;
        for (const key of METRIC_ORDER) {
            const n = this.snapshot.issues.filter((i) => i.metric === key).length;
            if (n > bestCount) {
                bestCount = n;
                best = key;
            }
        }
        this.expanded[best] = true;
        this.page = Math.floor(METRIC_ORDER.indexOf(best) / CATEGORIES_PER_PAGE);
    }

    /**
     * 队列 = 一张汇总卡 + **分类分页**（每页最多 2 类，2026-11-17 用户提的防膨胀设计）。
     * 2026-11-17 用户反馈原版"半成品、平铺、没有任务条样式"：
     * 原版把 506 条 issue 直接堆成一根长列表，没有分类、没有文档聚合、没有层级。
     * 现在：分类卡默认只展开最大的一类；展开后按**文档**再聚一层，条目改成任务条样式。
     */
    private renderQueue(root: HTMLElement): void {
        this.ensureQueueDefaults();
        const snap = this.snapshot as HealthSnapshot;
        const visible = this.filteredIssues();
        const counts = this.severityCounts();
        const card = root.createDiv({ cls: "hdd-hc-queue" });

        // ① 汇总头：总数 + 严重度分布条（一段一段的"任务条"）+ 分段筛选
        const top = card.createDiv({ cls: "hdd-hc-queue-top" });
        const titleRow = top.createDiv({ cls: "hdd-hc-queue-titlerow" });
        titleRow.createDiv({ cls: "hdd-hc-queue-title", text: "待处理" });
        titleRow.createDiv({
            cls: "hdd-hc-queue-count",
            text:
                visible.length === snap.issues.length
                    ? `${snap.issues.length} 条`
                    : `${visible.length} / ${snap.issues.length} 条`,
        });

        const bar = top.createDiv({ cls: "hdd-hc-sevbar" });
        for (const sev of SEVERITY_ORDER) {
            if (counts[sev] === 0) continue;
            const seg = bar.createSpan({ cls: `hdd-hc-sevseg is-${sev}` });
            seg.style.width = `${(counts[sev] / Math.max(1, snap.issues.length)) * 100}%`;
            seg.setAttribute("title", `${SEVERITY_LABEL[sev]} ${counts[sev]} 条`);
        }
        const legend = top.createDiv({ cls: "hdd-hc-queue-legend" });
        for (const sev of SEVERITY_ORDER) {
            legend.createSpan({ cls: `hdd-hc-legend is-${sev}`, text: `${SEVERITY_LABEL[sev]} ${counts[sev]}` });
        }

        const seg = top.createDiv({ cls: "hd-seg" });
        const addSev = (key: IssueSeverity | "all", label: string): void => {
            const on = this.severity === key;
            const b = seg.createSpan({ cls: "hd-seg-btn" + (on ? " is-active" : ""), text: label });
            makeKeyboardActivatable(b, label);
            b.addEventListener("click", () => {
                this.severity = key;
                this.render();
            });
        };
        addSev("all", "全部");
        for (const sev of SEVERITY_ORDER) {
            if (counts[sev] > 0) addSev(sev, SEVERITY_LABEL[sev]);
        }
        if (this.filter !== "all") {
            const back = top.createSpan({ cls: "hdd-hc-chip is-link", text: "看全部指标" });
            makeKeyboardActivatable(back, "清空指标筛选");
            back.addEventListener("click", () => {
                this.filter = "all";
                this.render();
            });
        }

        // ② 分类分页：一页最多 2 类，任务条总量恒定（2 类 × 每类先 8 条）
        const pageCount = Math.max(1, Math.ceil(METRIC_ORDER.length / CATEGORIES_PER_PAGE));
        if (this.page >= pageCount) this.page = pageCount - 1;
        const pager = top.createDiv({ cls: "hdd-hc-pager" });
        const prev = pager.createSpan({ cls: "hdd-hc-page-btn", text: "‹" });
        if (this.page > 0) {
            makeKeyboardActivatable(prev, "上一页分类");
            prev.addEventListener("click", () => {
                this.page--;
                this.render();
            });
        } else {
            prev.addClass("is-disabled");
        }
        const pageKeys = METRIC_ORDER.slice(
            this.page * CATEGORIES_PER_PAGE,
            (this.page + 1) * CATEGORIES_PER_PAGE
        );
        pager.createSpan({
            cls: "hdd-hc-page-label",
            text: `分类 ${this.page + 1}/${pageCount} · ${pageKeys.map((k) => METRIC_LABEL[k]).join(" / ")}`,
        });
        const next = pager.createSpan({ cls: "hdd-hc-page-btn", text: "›" });
        if (this.page < pageCount - 1) {
            makeKeyboardActivatable(next, "下一页分类");
            next.addEventListener("click", () => {
                this.page++;
                this.render();
            });
        } else {
            next.addClass("is-disabled");
        }

        const groups = card.createDiv({ cls: "hdd-hc-groups" });
        let shown = 0;
        for (const key of pageKeys) {
            if (this.filter !== "all" && this.filter !== key) continue;
            const list = visible.filter((i) => i.metric === key);
            if (list.length === 0) continue;
            shown += list.length;
            this.renderGroup(groups, key, list);
        }
        if (shown === 0) {
            groups.createDiv({
                cls: "hdd-hc-queue-empty",
                text:
                    snap.issues.length === 0
                        ? "五项指标都是 0 条：这一轮没什么要修的。"
                        : "本页没有待处理项：翻页看别的分类，或取消筛选。",
            });
        }
    }

    /** 一张分类卡：头部可展开/收起，右侧保留"下钻"入口（不改修复逻辑） */
    private renderGroup(parent: HTMLElement, key: MetricKey, list: SnapshotIssue[]): void {
        const open = this.expanded[key];
        const g = parent.createDiv({
            cls: `hdd-hc-group is-${key}` + (open ? " is-open" : ""),
        });

        const head = g.createDiv({ cls: "hdd-hc-group-head" });
        makeKeyboardActivatable(head, `${METRIC_LABEL[key]} ${list.length} 条，点击展开或收起`);
        head.addEventListener("click", () => {
            this.expanded[key] = !this.expanded[key];
            this.render();
        });
        head.createSpan({ cls: "hdd-hc-group-dot" });
        head.createSpan({ cls: "hdd-hc-group-name", text: METRIC_LABEL[key] });
        head.createSpan({ cls: "hdd-hc-group-count", text: `${list.length}` });
        const bySev: Record<IssueSeverity, number> = { high: 0, medium: 0, low: 0 };
        for (const it of list) bySev[it.severity]++;
        const mix = head.createSpan({ cls: "hdd-hc-group-mix" });
        for (const sev of SEVERITY_ORDER) {
            if (bySev[sev] > 0) mix.createSpan({ cls: `hdd-hc-chip is-${sev}`, text: `${SEVERITY_LABEL[sev]} ${bySev[sev]}` });
        }
        head.createSpan({ cls: "hdd-hc-group-chev", text: open ? "收起" : "展开" });

        const drill = METRIC_DRILL[key];
        if (drill && list.length > 0) {
            const go = head.createSpan({ cls: "hdd-hc-group-drill", text: drill.label + " ›" });
            makeKeyboardActivatable(go, drill.label);
            go.addEventListener("click", (ev: MouseEvent) => {
                ev.stopPropagation();
                if (drill.tab) void this.plugin.activateLinkCheckupView?.(drill.tab);
                else void this.plugin.activateViewByType?.(drill.viewType);
            });
        }

        if (!open) return;

        // 按文档汇聚：同一个文件里的多条挤在一个小标题下，不再一条条平铺整屏
        const byFile = new Map<string, SnapshotIssue[]>();
        for (const it of [...list].sort((a, b) => (a.path ?? "").localeCompare(b.path ?? "") || (a.line ?? 0) - (b.line ?? 0))) {
            const p = it.path || "（无文件位置）";
            const arr = byFile.get(p);
            if (arr) arr.push(it);
            else byFile.set(p, [it]);
        }
        const body = g.createDiv({ cls: "hdd-hc-group-body" });
        let shown = 0;
        for (const [file, items] of byFile) {
            if (shown >= this.groupLimit[key]) break;
            const fg = body.createDiv({ cls: "hdd-hc-filegroup" });
            const fh = fg.createDiv({ cls: "hdd-hc-file", attr: { title: file } });
            setIcon(fh.createSpan({ cls: "hdd-hc-file-icon" }), "file-text");
            fh.createSpan({ cls: "hdd-hc-file-path", text: file });
            fh.createSpan({ cls: "hdd-hc-file-count", text: `${items.length} 处` });
            for (const it of items.slice(0, this.groupLimit[key] - shown)) {
                this.renderTask(fg, it);
                shown++;
            }
        }
        if (shown < list.length) {
            const more = body.createDiv({ cls: "hdd-hc-more is-link", text: `展开本类其余 ${list.length - shown} 条` });
            makeKeyboardActivatable(more, "再显示一批");
            more.addEventListener("click", () => {
                this.groupLimit[key] += 20;
                this.render();
            });
        }
    }

    /** 任务条：左侧严重度轨 + 单行标题 + 小胶囊元信息 + 右侧跳转箭头 */
    private renderTask(parent: HTMLElement, it: SnapshotIssue): void {
        const row = parent.createDiv({ cls: `hdd-hc-task is-${it.severity}` });
        row.setAttribute("title", it.title);
        makeKeyboardActivatable(row, it.title);
        row.addEventListener("click", () => void this.openIssue(it));

        row.createSpan({ cls: "hdd-hc-task-rail" });
        const main = row.createDiv({ cls: "hdd-hc-task-main" });
        main.createDiv({ cls: "hdd-hc-task-title", text: it.title });
        const meta = main.createDiv({ cls: "hdd-hc-task-meta" });
        meta.createSpan({ cls: "hdd-hc-task-kind", text: KIND_LABEL[it.kind] });
        if (it.line !== undefined && it.line >= 0) {
            meta.createSpan({ cls: "hdd-hc-task-line", text: `第 ${it.line + 1} 行` });
        }
        // 低分章节：就地「标为不相关」（写标题行尾 ★×，下次体检自动不计入分母）
        if (it.metric === "low-score" && it.path && it.line !== undefined && it.line >= 0) {
            const btn = meta.createSpan({ cls: "hdd-hc-task-action", text: "标为不相关" });
            btn.setAttribute("role", "button");
            btn.setAttribute("tabindex", "0");
            btn.setAttribute("title", "在标题行尾写（★×），不再计入低分章节");
            makeKeyboardActivatable(btn, "标为不相关");
            btn.addEventListener("click", (ev: MouseEvent) => {
                ev.stopPropagation();
                void this.markIssueIrrelevant(it, btn);
            });
        }
        setIcon(row.createSpan({ cls: "hdd-hc-task-go" }), "arrow-up-right");
    }

    /** 低分项就地标不相关：写回后重新体检，让该条从列表消失 */
    private async markIssueIrrelevant(it: SnapshotIssue, btn: HTMLElement): Promise<void> {
        if (!it.path || it.line === undefined) return;
        btn.addClass("is-busy");
        try {
            const { toggleHeadingIrrelevant } = await import("./outline-attr-writer");
            const titleGuess = (it.title.match(/^「(.+?)」/) || [])[1] || "";
            const res = await toggleHeadingIrrelevant(this.app, it.path, it.line, titleGuess);
            if (!res.ok) {
                new Notice(
                    res.reason === "file-missing"
                        ? `未找到笔记：${it.path}`
                        : "标为不相关失败：未改动原文"
                );
                btn.removeClass("is-busy");
                return;
            }
            new Notice("已标为不相关，正在刷新体检…");
            await this.runCheck();
        } catch (e) {
            btn.removeClass("is-busy");
            new Notice("标为不相关失败，详见错误日志");
        }
    }

    private renderFixed(root: HTMLElement): void {
        const fixed = this.snapshot?.fixed ?? [];
        if (fixed.length === 0) return;
        const card = root.createDiv({ cls: "hdd-hc-fixed" });
        const head = card.createDiv({ cls: "hdd-hc-fixed-head" });
        makeKeyboardActivatable(head, "展开或收起已修复清单");
        head.createSpan({ cls: "hdd-hc-fixed-title", text: `已修复 ${fixed.length} 条（上次体检里本次没再出现）` });
        head.createSpan({ cls: "hdd-hc-fixed-toggle", text: this.fixedOpen ? "收起" : "展开" });
        head.addEventListener("click", () => {
            this.fixedOpen = !this.fixedOpen;
            this.render();
        });
        if (!this.fixedOpen) return;
        const list = card.createDiv({ cls: "hdd-hc-fixed-list" });
        for (const f of fixed) {
            list.createDiv({ cls: "hdd-hc-fixed-line", text: f.title });
        }
    }

    // ─────────────────────────── 跳转 ───────────────────────────

    /** 打开问题所在笔记并定位到行（不自动改任何东西：修不修、怎么修由人决定）。 */
    private async openIssue(it: SnapshotIssue): Promise<void> {
        if (!it.path) {
            new Notice("这条问题没有文件位置（可能是全库级条目）");
            return;
        }
        try {
            const file = this.app.vault.getAbstractFileByPath(it.path);
            if (!(file instanceof TFile)) {
                new Notice(`未找到笔记：${it.path}`);
                return;
            }
            const line = typeof it.line === "number" && it.line >= 0 ? it.line : 0;
            let leaf = this.app.workspace
                .getLeavesOfType("markdown")
                .find((l) => (l.view as MarkdownView).file?.path === it.path);
            if (!leaf) {
                leaf = this.app.workspace.getLeaf(true);
                await leaf.openFile(file);
            }
            this.app.workspace.setActiveLeaf(leaf, { focus: true });
            const view = leaf.view as MarkdownView;
            if (view?.editor) {
                view.editor.setCursor({ line, ch: 0 });
                view.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
            }
        } catch (e) {
            swallow("health-center:open", e);
            new Notice("跳转失败，详见错误日志");
        }
    }
}
