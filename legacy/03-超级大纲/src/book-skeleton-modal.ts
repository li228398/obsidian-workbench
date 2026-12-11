/**
 * 「成书体检」弹窗：把一个文件夹（= 一本书）的逐篇大纲拼成书稿目录，并列出成书前要处理的硬伤。
 *
 * 与既有两处的关系（改动前先读，避免又造一套）：
 * - **章节健康度报告**（outline-health-modal）= 单篇内部的问题（空章节、占比失衡、过长）；
 * - **书籍大纲视图**（folder-outline-view）= 逐篇浏览、点击跳转，不做判断；
 * - **本弹窗** = 跨篇的问题（篇序重号/缺号、跨篇同名章节、书名漂移）+ 直接给一份可复制的书稿目录。
 *
 * ⚠️ **只读红线**（用户 2026-12-07 拍板）：这里只读 `metadataCache` 与 `cachedRead`，
 * 产物只有「剪贴板里的目录文本」和「屏幕上的清单」。不写文件、不改标题、不代写正文 ——
 * 成书是作者的判断，插件只负责把现状摊平。
 */
import { App, Modal, Notice, setIcon, type MarkdownView } from "obsidian";
import { pill } from "./design/kit";
import {
    analyzeBookSkeleton,
    BOOK_KIND_META,
    BOOK_KIND_ORDER,
    parsePieceName,
    type BookIssue,
    type BookPieceInput,
    type BookPieceReport,
    type BookSkeletonReport,
} from "./book-skeleton";
import { countTextWords, stripFrontmatter, makeKeyboardActivatable, enableListArrowNav } from "./utils";
import { isPluginGeneratedCache } from "./backup-md";
import { isHealthReportCache } from "./health/health-report";
import { jumpToHeading } from "./outline-health-modal";

/** 一次最多分析多少篇：一本书正常远小于这个数，超出说明文件夹选错了 */
const MAX_PIECES = 300;
/** 读正文算字数的并发上限（与书籍大纲视图一致） */
const READ_CONCURRENCY = 6;

export interface BookPiecesResult {
    pieces: BookPieceInput[];
    /** 超出上限被截断的篇数 */
    skipped: number;
}

/**
 * 取数：文件夹 → 逐篇标题 + 字数。
 * 标题走 `metadataCache`（Obsidian 自己解析好的，无需额外成本）；
 * 字数只能读正文，故分批并发，读完即弃。
 */
export async function collectBookPieces(
    app: App,
    folderPath: string,
    recursive: boolean,
    mode: "chinese" | "english",
): Promise<BookPiecesResult> {
    const norm = folderPath.replace(/\/+$/, "");
    const prefix = norm && norm !== "/" ? norm + "/" : "";
    const files = app.vault.getMarkdownFiles().filter((f) => {
        if (prefix && !f.path.startsWith(prefix)) return false;
        if (!recursive) {
            const parent = f.parent?.path ?? "";
            if (parent !== (norm === "/" ? "" : norm)) return false;
        }
        const cache = app.metadataCache.getFileCache(f);
        if (isPluginGeneratedCache(cache) || isHealthReportCache(cache)) return false;
        return true;
    });

    // 篇序优先，其次按文件名自然序（`10` 排在 `9` 之后，不是 `10` 在 `9` 前）
    const ordered = files
        .map((f) => ({ f, order: parsePieceName(f.basename).order }))
        .sort((a, b) => {
            if (a.order !== null && b.order !== null && a.order !== b.order) return a.order - b.order;
            if (a.order !== null && b.order === null) return -1;
            if (a.order === null && b.order !== null) return 1;
            return a.f.basename.localeCompare(b.f.basename, "zh-Hans-CN", { numeric: true });
        });
    const kept = ordered.slice(0, MAX_PIECES);
    const skipped = ordered.length - kept.length;

    const pieces: BookPieceInput[] = [];
    for (let i = 0; i < kept.length; i += READ_CONCURRENCY) {
        const batch = kept.slice(i, i + READ_CONCURRENCY);
        const read = await Promise.all(
            batch.map(async ({ f }) => {
                let chars = 0;
                try {
                    const text = await app.vault.cachedRead(f);
                    chars = countTextWords(stripFrontmatter(text));
                } catch (e) {
                    console.warn("[book-skeleton] 读取失败，字数按 0 计:", f.path, e);
                }
                const cache = app.metadataCache.getFileCache(f);
                return {
                    path: f.path,
                    name: f.basename,
                    headings: (cache?.headings ?? []).map((h) => ({
                        text: h.heading,
                        level: h.level,
                        line: h.position.start.line,
                    })),
                    chars,
                } satisfies BookPieceInput;
            }),
        );
        pieces.push(...read);
    }
    return { pieces, skipped };
}

/** 打开成书体检（有正文视图就带上，用于点条目跳转） */
export async function openBookSkeletonReport(
    app: App,
    folderPath: string,
    recursive: boolean,
    mode: "chinese" | "english",
): Promise<void> {
    const { pieces, skipped } = await collectBookPieces(app, folderPath, recursive, mode);
    if (pieces.length === 0) {
        new Notice("这个文件夹里没有可分析的 Markdown 笔记。");
        return;
    }
    const bookName = folderPath && folderPath !== "/" ? folderPath.split("/").pop() ?? folderPath : "";
    const report = analyzeBookSkeleton(pieces, bookName ?? "");
    new BookSkeletonModal(app, report, { folderPath, recursive, skipped }).open();
}

export class BookSkeletonModal extends Modal {
    private report: BookSkeletonReport;
    private reportScope: { folderPath: string; recursive: boolean; skipped: number };

    constructor(app: App, report: BookSkeletonReport, scope: { folderPath: string; recursive: boolean; skipped: number }) {
        super(app);
        this.report = report;
        this.reportScope = scope;
    }

    onOpen(): void {
        const { contentEl } = this;
        this.modalEl.addClass("hd-modal-root");
        contentEl.empty();
        contentEl.addClass("bsk-modal");
        enableListArrowNav(contentEl);

        const title = contentEl.createDiv({ cls: "hd-scan-title" });
        setIcon(title.createSpan({ cls: "hd-scan-title-ico" }), "library");
        title.createSpan({ text: "成书体检" });

        const r = this.report;
        const summary = contentEl.createDiv({ cls: "health-report-summary hd-health-meta" });
        summary.createSpan({
            cls: "hd-health-file",
            text: `${r.bookName || "未命名"}${this.reportScope.recursive ? "（含子文件夹）" : ""}`,
        });
        pill(summary, `${r.stats.pieces} 篇`);
        pill(summary, `${r.stats.headings} 条标题`);
        pill(summary, formatChars(r.stats.chars));
        pill(summary, {
            text: r.stats.must > 0 ? `${r.stats.must} 处硬伤` : "无硬伤",
            tone: r.stats.must > 0 ? "pending" : "neutral",
        });
        if (r.stats.hint > 0) pill(summary, `${r.stats.hint} 条建议`);

        // 只读声明摆在最上面：这份报告不改任何笔记
        const ro = contentEl.createDiv({ cls: "bsk-readonly" });
        setIcon(ro.createSpan({ cls: "bsk-readonly-ico" }), "shield-check");
        ro.createSpan({ text: "只读体检：不修改任何笔记，只产出可复制的书稿目录。" });
        if (this.reportScope.skipped > 0) {
            ro.createSpan({
                cls: "bsk-readonly-warn",
                text: `（篇数超过 ${MAX_PIECES}，后 ${this.reportScope.skipped} 篇未纳入）`,
            });
        }

        if (r.issues.length === 0) {
            const ok = contentEl.createDiv({ cls: "health-report-clean hd-health-clean" });
            setIcon(ok.createSpan({ cls: "hd-health-clean-ico" }), "circle-check");
            ok.createSpan({ text: "没有发现硬伤：篇序连续、每篇都有标题、跨篇没有同名章节。" });
        } else {
            for (const kind of BOOK_KIND_ORDER) {
                const group = r.issues.filter((i) => i.kind === kind);
                if (group.length === 0) continue;
                const meta = BOOK_KIND_META[kind];
                const head = contentEl.createDiv({ cls: "health-report-group-title hd-health-group" });
                head.createSpan({ cls: "hd-health-group-label", text: meta.label });
                head.createSpan({
                    cls: `hd-health-group-count${meta.severity === "must" ? " is-warn" : ""}`,
                    text: String(group.length),
                });
                const list = contentEl.createDiv({ cls: "health-report-list" });
                for (const issue of group) this.renderIssue(list, issue);
            }
        }

        // 篇清单：一眼看哪篇「又短又没有标题」
        const pieceHead = contentEl.createDiv({ cls: "health-report-group-title hd-health-group" });
        pieceHead.createSpan({ cls: "hd-health-group-label", text: "逐篇" });
        pieceHead.createSpan({ cls: "hd-health-group-count", text: String(r.pieces.length) });
        const pieceList = contentEl.createDiv({ cls: "bsk-pieces" });
        for (const p of r.pieces) this.renderPiece(pieceList, p);

        const actions = contentEl.createDiv({ cls: "bsk-actions" });
        this.actionButton(actions, "复制书稿目录", "copy", () => this.copy(r.markdown, "书稿目录已复制"));
        this.actionButton(actions, "复制问题清单", "clipboard-list", () => this.copy(this.issueText(), "问题清单已复制"));
    }

    private renderIssue(parent: HTMLElement, issue: BookIssue): void {
        const row = parent.createDiv({ cls: "health-report-row bsk-issue" });
        row.createSpan({
            cls: `health-report-level bsk-issue-${issue.severity}`,
            text: issue.severity === "must" ? "硬伤" : "建议",
        });
        row.createSpan({ cls: "health-report-heading", text: issue.pieceName });
        row.createSpan({ cls: "health-report-detail", text: issue.heading ? `「${issue.heading}」· ${issue.detail}` : issue.detail });
        makeKeyboardActivatable(row, `跳转到 ${issue.pieceName}`);
        row.addEventListener("click", () => {
            this.close();
            this.jump(issue.path, issue.line ?? 0, issue.heading ?? "", 0);
        });
    }

    private renderPiece(parent: HTMLElement, p: BookPieceReport): void {
        const row = parent.createDiv({ cls: `bsk-piece-row${p.issues > 0 ? " has-issue" : ""}` });
        const seq = p.order !== null ? String(p.order).padStart(2, "0") : "—";
        row.createSpan({ cls: "bsk-piece-order", text: seq });
        row.createSpan({ cls: "bsk-piece-name", text: p.title || p.name });
        row.createSpan({ cls: "bsk-piece-meta", text: `${p.headings} 条标题 · ${formatChars(p.chars)}` });
        if (p.issues > 0) row.createSpan({ cls: "bsk-piece-flag", text: `${p.issues} 处` });
        makeKeyboardActivatable(row, `打开 ${p.name}`);
        row.addEventListener("click", () => {
            this.close();
            this.jump(p.path, 0, "", 0);
        });
    }

    /** 跳转：先打开文件，能定位到标题就定位 */
    private jump(path: string, line: number, heading: string, level: number): void {
        const app = this.app;
        const target = app.vault.getAbstractFileByPath(path);
        if (!target) {
            new Notice("文件不在了（可能刚被移动或删除）。");
            return;
        }
        const openAndJump = () => {
            if (heading) jumpToHeading(app, path, line, heading, level);
            else {
                const leaf = app.workspace.getLeavesOfType("markdown").find((l) => (l.view as MarkdownView).file?.path === path);
                if (leaf) {
                    app.workspace.setActiveLeaf(leaf, { focus: true });
                    const ed = (leaf.view as MarkdownView).editor;
                    ed?.setCursor({ line, ch: 0 });
                    ed?.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
                }
            }
        };
        const existing = app.workspace.getLeavesOfType("markdown").find((l) => (l.view as MarkdownView).file?.path === path);
        if (existing) {
            app.workspace.setActiveLeaf(existing, { focus: true });
            openAndJump();
            return;
        }
        // 没有已打开的叶子：在新标签打开，等布局稳定后再定位
        void app.workspace.openLinkText(path, "", false).then(() => {
            window.setTimeout(openAndJump, 60);
        });
    }

    private actionButton(parent: HTMLElement, label: string, icon: string, onClick: () => void): void {
        const btn = parent.createEl("button", { cls: "bsk-btn", attr: { "aria-label": label } });
        setIcon(btn.createSpan({ cls: "bsk-btn-ico" }), icon);
        btn.createSpan({ text: label });
        btn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            onClick();
        });
    }

    private async copy(text: string, okText: string): Promise<void> {
        try {
            await navigator.clipboard.writeText(text);
            new Notice(okText);
        } catch (e) {
            console.warn("[book-skeleton] 复制失败:", e);
            new Notice("复制失败，可手动选中下方目录文本。");
        }
    }

    /** 问题清单的纯文本版本（贴到备忘/群里用） */
    private issueText(): string {
        const r = this.report;
        const lines = [`# 成书体检 · ${r.bookName || "未命名"}`, `${r.stats.pieces} 篇 / ${r.stats.headings} 条标题 / ${r.stats.must} 处硬伤 / ${r.stats.hint} 条建议`, ""];
        for (const issue of r.issues) {
            lines.push(`- [${issue.severity === "must" ? "硬伤" : "建议"}] ${BOOK_KIND_META[issue.kind].label} · ${issue.pieceName}：${issue.detail}`);
        }
        return lines.join("\n") + "\n";
    }

    onClose(): void {
        this.contentEl.empty();
    }
}

function formatChars(n: number): string {
    if (!Number.isFinite(n) || n <= 0) return "0 字";
    if (n < 10000) return `${n} 字`;
    return `${(n / 10000).toFixed(1)} 万字`;
}

