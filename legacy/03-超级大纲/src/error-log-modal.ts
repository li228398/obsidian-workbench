/**
 * 超级大纲：错误与运行日志面板（只读列表 + 级别筛选 + 复制 / 清空）。
 *
 * 数据层在 `error-log.ts`（独立文件 error-log.json），这里只负责展示与交互，
 * 与更好的仓库「core/log 纯逻辑 + ui/error-log-panel 展示」的分层保持一致。
 */
import { App, Modal, Notice, setIcon } from "obsidian";
import { getErrorLog, type ErrorLogEntry, type ErrorLogLevel } from "./error-log";
import {
    RANGE_PRESETS, EMPTY_RANGE, resolveRange, rangeLabel, dateToStr, inRange,
    type DateRange, type DateRangePreset,
} from "./date-range";

// 级别图标走 Lucide 线性（M5）：❌ / ⚠️ / ℹ️ 三个 emoji 换成可跟随主题上色的 svg
const LEVEL_ICON: Record<ErrorLogLevel, string> = {
    error: "circle-x",
    warn: "triangle-alert",
    info: "info",
};
const LEVEL_LABEL: Record<ErrorLogLevel, string> = { error: "错误", warn: "警告", info: "信息" };

type Filter = ErrorLogLevel | "all";

const FILTERS: Array<{ key: Filter; label: string }> = [
    { key: "all", label: "全部" },
    { key: "error", label: "错误" },
    { key: "warn", label: "警告" },
    { key: "info", label: "信息" },
];

export class ErrorLogModal extends Modal {
    private filter: Filter = "all";
    private bodyEl!: HTMLElement;
    private countEl!: HTMLElement;
    private chips = new Map<Filter, HTMLElement>();
    private unsubscribe: (() => void) | null = null;

    // 自定义日期范围：作用于「复制筛选结果」与列表筛选，与级别筛选叠加
    private range: DateRange = EMPTY_RANGE;
    private currentPreset: DateRangePreset = "all";
    private rangeChips = new Map<DateRangePreset, HTMLElement>();
    private fromInput!: HTMLInputElement;
    private toInput!: HTMLInputElement;

    constructor(app: App) {
        super(app);
    }

    onOpen(): void {
        this.render();
        // 面板打开期间若有新日志（例如后台扫描报错）实时刷新
        this.unsubscribe = getErrorLog()?.onDidChange(() => this.refresh()) ?? null;
    }

    onClose(): void {
        this.unsubscribe?.();
        this.unsubscribe = null;
        this.contentEl.empty();
    }

    private render(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass("hd-elog-content");
        // M5：补移动端兜底类（按钮热区 / 单列），原先只挂了 hd-elog-modal
        this.modalEl.addClass("hd-modal-root");

        const shell = contentEl.createDiv({ cls: "hd-elog-shell" });

        // M5：标题交给模态标题栏，内容区不再重复一遍标题；计数单独一行靠左
        this.titleEl.setText("错误与运行日志");

        // ── 标题栏 ──
        const head = shell.createDiv({ cls: "hd-elog-head" });
        this.countEl = head.createEl("span", { cls: "hd-elog-count" });

        // ── 工具条：级别筛选 + 复制全部 + 清空 ──
        const bar = shell.createDiv({ cls: "hd-elog-bar" });
        const filters = bar.createDiv({ cls: "hd-elog-filters" });
        for (const f of FILTERS) {
            const chip = filters.createEl("button", { cls: "hd-elog-chip", text: f.label });
            chip.type = "button";
            chip.addEventListener("click", () => {
                this.filter = f.key;
                this.refresh();
            });
            this.chips.set(f.key, chip);
        }

        // ── 日期条：预设 + 自定义起止（与级别筛选叠加，只影响「复制筛选结果」与列表）──
        const dateBar = shell.createDiv({ cls: "hd-elog-datebar" });
        dateBar.createSpan({ cls: "hd-elog-datehint", text: "日期" });
        const presets = dateBar.createDiv({ cls: "hd-elog-datepresets" });
        const rangeChips = new Map<DateRangePreset, HTMLElement>();
        for (const p of RANGE_PRESETS) {
            const chip = presets.createEl("button", { cls: "hd-elog-chip", text: p.label });
            chip.type = "button";
            chip.addEventListener("click", () => {
                this.fromInput.value = "";
                this.toInput.value = "";
                this.range = resolveRange(p.key);
                this.currentPreset = p.key;
                this.refresh();
            });
            rangeChips.set(p.key, chip);
        }
        this.rangeChips = rangeChips;

        const fromWrap = dateBar.createDiv({ cls: "hd-elog-datefield" });
        fromWrap.createSpan({ text: "从", cls: "hd-elog-datehint" });
        this.fromInput = fromWrap.createEl("input", { cls: "hd-elog-dateinput" });
        this.fromInput.type = "date";
        this.fromInput.addEventListener("change", () => this.applyCustomRange());

        const toWrap = dateBar.createDiv({ cls: "hd-elog-datefield" });
        toWrap.createSpan({ text: "到", cls: "hd-elog-datehint" });
        this.toInput = toWrap.createEl("input", { cls: "hd-elog-dateinput" });
        this.toInput.type = "date";
        this.toInput.addEventListener("change", () => this.applyCustomRange());

        const actions = bar.createDiv({ cls: "hd-elog-actions" });
        const copyAll = actions.createEl("button", { cls: "hd-elog-btn", text: "复制筛选结果" });
        copyAll.type = "button";
        copyAll.title = "按当前级别 + 日期筛选复制；未筛选即复制全部";
        copyAll.addEventListener("click", () => {
            const list = this.visible();
            if (list.length === 0) {
                new Notice("当前筛选下没有可复制的日志");
                return;
            }
            void copyText(list.map(formatEntry).join("\n---\n"));
            new Notice(`已复制 ${list.length} 条（${rangeLabel(this.range)}）`);
        });

        const clear = actions.createEl("button", { cls: "hd-elog-btn", text: "清空" });
        clear.type = "button";
        clear.title = "清空日志（磁盘上的 error-log.json 内容一并清掉）";
        clear.addEventListener("click", () => {
            const s = getErrorLog();
            if (!s || s.getCount() === 0) {
                new Notice("日志已经是空的");
                return;
            }
            s.clear();
            new Notice("日志已清空");
        });

        // ── 列表 ──
        this.bodyEl = shell.createDiv({ cls: "hd-elog-list" });
        this.refresh();
    }

    /** 复制文本带上筛选上下文，贴给别人时不用再解释是哪一段。 */
    private buildCopyText(list: ErrorLogEntry[]): string {
        const level = FILTERS.find((f) => f.key === this.filter)?.label ?? "全部";
        const stamp = new Date().toLocaleString("zh-CN", { hour12: false });
        const head = [
            "# 大纲重复检测 · 错误与运行日志",
            `# 级别 ${level} · 范围 ${rangeLabel(this.range)} · ${list.length} 条 · 导出 ${stamp}`,
        ].join("\n");
        return `${head}\n\n${list.map(formatEntry).join("\n---\n")}`;
    }

    /** 日期输入改动 → 进入自定义范围；只填一端则另一端不限制。 */
    private applyCustomRange(): void {
        this.currentPreset = "custom";
        this.range = resolveRange("custom", this.fromInput.value, this.toInput.value);
        this.refresh();
    }

    /** 按当前级别 + 日期筛选得到可见条目。 */
    private visible(): ErrorLogEntry[] {
        const all = getErrorLog()?.getAll() ?? [];
        const byLevel = this.filter === "all" ? all : all.filter((e) => e.level === this.filter);
        const ranged = byLevel.filter((e) => inRange(e.ts, this.range));
        return ranged;
    }

    /** 局部刷新（切筛选 / 新日志到达都走这里，不重建整个弹窗）。 */
    private refresh(): void {
        const total = getErrorLog()?.getCount() ?? 0;
        const shown = this.visible().length;
        const rangeText = this.range.from == null && this.range.to == null ? "全部日期" : rangeLabel(this.range);
        this.countEl.textContent = total
            ? `共 ${total} 条 · 当前 ${shown} 条 · ${rangeText}`
            : "暂无日志";
        // 自定义范围没有对应的预设 chip，改在日期输入框上标状态，否则看不出生效的是哪一段
        const custom = this.currentPreset === "custom";
        this.fromInput?.toggleClass("is-on", custom && this.fromInput.value !== "");
        this.toInput?.toggleClass("is-on", custom && this.toInput.value !== "");
        for (const [key, chip] of this.chips) {
            chip.classList.toggle("hd-elog-chip-on", key === this.filter);
        }
        for (const [key, chip] of this.rangeChips) {
            chip.classList.toggle("hd-elog-chip-on", key === this.currentPreset);
        }
        this.renderList();
    }

    private renderList(): void {
        const list = this.bodyEl;
        list.empty();
        const entries = this.visible();

        if (entries.length === 0) {
            const empty = list.createDiv({ cls: "hd-elog-empty" });
            const emptyIcon = empty.createSpan({ cls: "hd-elog-empty-ico" });
            const noLogAtAll = (getErrorLog()?.getCount() ?? 0) === 0;
            // 一条日志都没有 = 干净；有日志但被筛掉 = 换个条件，用两种图标区分
            setIcon(emptyIcon, noLogAtAll ? "circle-check" : "search-x");
            empty.createSpan({
                text: noLogAtAll
                    ? "暂无日志，一切正常"
                    : "当前筛选下没有条目，换个级别或日期看看",
            });
            return;
        }

        for (const e of entries) {
            const row = list.createDiv({ cls: `hd-elog-row hd-elog-level-${e.level}` });

            const meta = row.createDiv({ cls: "hd-elog-meta" });
            const icon = meta.createSpan({ cls: `hd-elog-icon hd-elog-icon-${e.level}` });
            setIcon(icon, LEVEL_ICON[e.level]);
            meta.createSpan({ cls: "hd-elog-time", text: e.time });

            const main = row.createDiv({ cls: "hd-elog-main" });
            main.createDiv({ cls: "hd-elog-msg", text: e.message });

            if (e.detail) {
                const details = main.createEl("details", { cls: "hd-elog-details" });
                details.createEl("summary", { text: "查看详情" });
                const pre = details.createEl("pre", { cls: "hd-elog-detail-text", text: e.detail });
                pre.addEventListener("click", () => void copyText(e.detail ?? ""));
            }

            const copy = row.createEl("button", { cls: "hd-elog-btn hd-elog-btn-sm", text: "复制" });
            copy.type = "button";
            copy.addEventListener("click", () => void copyText(formatEntry(e)));
        }
    }
}

function formatEntry(e: ErrorLogEntry): string {
    const head = `${e.time} [${LEVEL_LABEL[e.level]}] ${e.message}`;
    return e.detail ? `${head}\n${e.detail}` : head;
}

/** 复制到剪贴板；非安全上下文退回 textarea 兜底（与更好的仓库面板同款）。 */
async function copyText(text: string): Promise<void> {
    try {
        await navigator.clipboard.writeText(text);
        new Notice("已复制到剪贴板");
    } catch {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try {
            document.execCommand("copy");
            new Notice("已复制到剪贴板");
        } catch {
            new Notice("复制失败，请手动选择文本");
        }
        document.body.removeChild(ta);
    }
}
