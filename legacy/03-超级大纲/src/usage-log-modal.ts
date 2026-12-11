/**
 * 使用频次面板（大纲 3.0 批 0 · 2026-11-16）。
 *
 * 为什么是 Modal 而不是设置分区：跨插件一致性约定 §一 明确「不在设置页加使用频次分区」——
 * 三个插件各加一个分区会与「设置项只减不增」直接冲突。改为一条命令打开本面板。
 *
 * 只读：不做清空/删除（统计价值在于长期积累；需要重置就删 usage-log.json）。
 */
import { App, Modal, Notice, setIcon } from "obsidian";
import {
    USAGE_RANK_WEEKS,
    loadUsageLog,
    rankUsage,
    unusedEntries,
} from "./usage-log";
import { WORD_COUNT_VIEW_TYPE } from "./word-count-view";
import { DUP_BROWSER_VIEW_TYPE } from "./duplicate-browser-view";
import { TASK_VIEW_TYPE } from "./task-view";
import { BOOKMARK_VIEW_TYPE } from "./bookmark-view";
import { FOLDER_OUTLINE_VIEW_TYPE } from "./folder-outline-view";
import { LINK_HEALTH_VIEW_TYPE } from "./link-health-view";
import { MEANINGLESS_LINK_VIEW_TYPE } from "./meaningless-link-view";
import { AUTHOR_VIEW_TYPE } from "./author-utils";
import { BOOK_ENTRY_VIEW_TYPE } from "./book-entry-view";
import { OUTLINE_BOARD_VIEW_TYPE } from "./outline-board-view";

/**
 * 视图类型 → 中文名。只用于本面板展示，不改动任何既有导航文案。
 * 键一律用真实导出的常量（不手写字符串）：手写会随常量改名静默漂移，
 * 「从未点过」列表就会对不上实际记录的 key。
 */
const VIEW_LABEL: Record<string, string> = {
    [WORD_COUNT_VIEW_TYPE]: "大纲字数",
    [DUP_BROWSER_VIEW_TYPE]: "重复大纲浏览器",
    [TASK_VIEW_TYPE]: "任务看板",
    [BOOKMARK_VIEW_TYPE]: "大纲收藏",
    [FOLDER_OUTLINE_VIEW_TYPE]: "书籍大纲",
    [LINK_HEALTH_VIEW_TYPE]: "标题链接健康",
    [MEANINGLESS_LINK_VIEW_TYPE]: "无意义链接",
    [AUTHOR_VIEW_TYPE]: "作者汇总",
    [BOOK_ENTRY_VIEW_TYPE]: "书籍条目",
    [OUTLINE_BOARD_VIEW_TYPE]: "大纲看板",
};

const KIND_LABEL: Record<string, string> = { cmd: "命令", view: "视图" };

export class UsageLogModal extends Modal {
    constructor(app: App, private plugin: any) {
        super(app);
    }

    async onOpen(): Promise<void> {
        const { contentEl } = this;
        this.modalEl.addClass("hd-modal-root", "hd-usage-modal");
        contentEl.empty();
        contentEl.addClass("hd-usage");

        const head = contentEl.createDiv({ cls: "hd-usage-head" });
        head.createEl("h3", { text: "使用频次" });
        head.createSpan({ cls: "hd-usage-pill", text: `近 ${USAGE_RANK_WEEKS} 周` });
        // 复制整表：面板是只读统计，唯一需要「带走」的动作就是贴进笔记或表格里核对
        const copyBtn = head.createEl("button", { cls: "hd-usage-copy", text: "复制表格" });
        copyBtn.type = "button";
        copyBtn.title = "复制为 Markdown 表（含「从未点过」清单与统计范围）";
        copyBtn.addEventListener("click", () => {
            const list = rank.filter((r) => r.count > 0);
            if (list.length === 0) {
                new Notice("还没有可复制的记录");
                return;
            }
            void copyUsageText(this.buildCopyText(rank, labels, never));
            new Notice(`已复制 ${list.length} 行`);
        });

        const hint = contentEl.createDiv({ cls: "hd-usage-hint" });
        setIcon(hint.createSpan({ cls: "hd-usage-hint-ico" }), "info");
        hint.createSpan({
            text: "只记录入口 id 与时间戳，不采集任何笔记内容。用来判断哪些入口真在用、哪些可以收进「更多」。",
        });

        const log = await loadUsageLog(this.plugin);
        const rank = rankUsage(log, USAGE_RANK_WEEKS);
        const catalog = this.buildCatalog();
        const labels = new Map(catalog.map((c) => [c.key, c.label]));

        if (rank.length === 0) {
            const empty = contentEl.createDiv({ cls: "hd-usage-empty" });
            setIcon(empty.createSpan({ cls: "hd-usage-empty-ico" }), "sparkles");
            empty.createSpan({
                text: "还没有记录。用几天后再来看，就知道哪些入口是真在用的。",
            });
            return;
        }

        const max = rank[0].count || 1;
        // 表格只包一层滚动容器：条目多时表头不被挤走，弹窗也不会被拉长
        const wrap = contentEl.createDiv({ cls: "hd-usage-tablewrap" });
        const table = wrap.createEl("table", { cls: "hd-usage-table" });
        const thead = table.createEl("thead").createEl("tr");
        for (const h of ["入口", "次数", "最近一次"]) {
            thead.createEl("th", { text: h });
        }
        const tbody = table.createEl("tbody");
        for (const r of rank) {
            const tr = tbody.createEl("tr");
            const nameCell = tr.createEl("td", { cls: "hd-usage-namecell" });
            const nameRow = nameCell.createDiv({ cls: "hd-usage-name" });
            nameRow.createSpan({ cls: "hd-usage-name-text", text: labels.get(r.key) ?? r.key });
            nameRow.createSpan({
                cls: "hd-usage-kind",
                text: KIND_LABEL[r.kind] ?? r.kind,
            });
            // 频次条：宽度走 CSS 变量，样式不再写在内联 style 里
            const track = nameCell.createDiv({ cls: "hd-usage-track" });
            const bar = track.createSpan({ cls: "hd-usage-bar" });
            bar.style.width = `${Math.round((r.count / max) * 100)}%`;
            tr.createEl("td", { cls: "hd-usage-count", text: String(r.count) });
            // 2026-12-05 M7：窄屏列宽只有 90 出头，带年份会被挤成「2026-12-」+「05 10:41」两截。
            // 桌面用全量，窄屏（≤640）由 CSS 切到「月-日 时:分」——面板本来就只统计近 4 周，年份是冗余信息。
            const timeCell = tr.createEl("td", { cls: "hd-usage-time" });
            timeCell.createSpan({ cls: "hd-usage-time-full", text: this.shortTime(r.lastAt) });
            timeCell.createSpan({ cls: "hd-usage-time-compact", text: this.shortTime(r.lastAt, true) });
        }

        const never = unusedEntries(log, catalog.map((c) => c.key));
        if (never.length > 0) {
            const sec = contentEl.createDiv({ cls: "hd-usage-never-sec" });
            const secHead = sec.createDiv({ cls: "hd-usage-sec-head" });
            secHead.createSpan({ cls: "hd-usage-sec-title", text: "从未点过" });
            secHead.createSpan({ cls: "hd-usage-pill", text: `${never.length} 项` });
            sec.createDiv({
                cls: "hd-usage-sec-hint",
                text: "这些是可以考虑砍掉或收进「更多」的候选。",
            });
            const list = sec.createDiv({ cls: "hd-usage-never" });
            for (const key of never.slice(0, 40)) {
                list.createSpan({ cls: "hd-usage-never-chip", text: labels.get(key) ?? key });
            }
            if (never.length > 40) {
                sec.createDiv({
                    cls: "hd-usage-more",
                    text: `… 另有 ${never.length - 40} 项未列出`,
                });
            }
        }
    }

    onClose(): void {
        this.contentEl.empty();
    }

    /** 复制文本：Markdown 表 + 从未点过清单 + 表头，贴进笔记或表格可直接用。 */
    private buildCopyText(
        rank: Array<{ key: string; kind: string; count: number; lastAt: string }>,
        labels: Map<string, string>,
        never: string[],
    ): string {
        const stamp = new Date().toLocaleString("zh-CN", { hour12: false });
        const rows = rank.filter((r) => r.count > 0);
        const lines = [
            "# 大纲重复检测 · 使用频次",
            `# 近 ${USAGE_RANK_WEEKS} 周 · ${rows.length} 个入口 · 导出 ${stamp}`,
            "",
            "| 入口 | 类型 | 次数 | 最近一次 |",
            "| --- | --- | ---: | --- |",
            ...rows.map((r) => `| ${labels.get(r.key) ?? r.key} | ${KIND_LABEL[r.kind] ?? r.kind} | ${r.count} | ${this.shortTime(r.lastAt)} |`),
        ];
        if (never.length > 0) {
            lines.push("", `## 从未点过（${never.length} 项）`, never.map((k) => labels.get(k) ?? k).join("、"));
        }
        return lines.join("\n");
    }

    /** 全量入口目录：命令从运行时命令表取（自动跟随增删），视图用本地映射。 */
    private buildCatalog(): Array<{ key: string; label: string }> {
        const out: Array<{ key: string; label: string }> = [];
        const prefix = String(this.plugin?.manifest?.id ?? "") + ":";
        const commands = (this.app as any)?.commands?.commands ?? {};
        for (const [fullId, cmd] of Object.entries(commands)) {
            if (!prefix || !fullId.startsWith(prefix)) continue;
            const id = fullId.slice(prefix.length);
            const name = (cmd as { name?: string })?.name ?? id;
            out.push({ key: `cmd:${id}`, label: `命令 · ${name}` });
        }
        for (const [viewType, label] of Object.entries(VIEW_LABEL)) {
            out.push({ key: `view:${viewType}`, label: `视图 · ${label}` });
        }
        return out;
    }

    private shortTime(at: string, compact = false): string {
        const d = new Date(at);
        if (Number.isNaN(d.getTime())) return at;
        const pad = (n: number) => String(n).padStart(2, "0");
        if (compact) return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }
}
/** 复制到剪贴板；非安全上下文退回 textarea 兜底（与错误日志面板同款）。 */
async function copyUsageText(text: string): Promise<void> {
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