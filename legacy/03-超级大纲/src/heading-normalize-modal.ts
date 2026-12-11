/**
 * 标题规范化弹窗：预览建议 → 勾选 → 批量改名，并可顺带修复指向旧标题的链接。
 *
 * 为什么改名和修链必须在一个弹窗里完成：
 * 只改标题不修链，[[笔记#旧标题]] 立刻变成悬空链接，等于把一个问题换成另一个问题。
 * 这里复用 `link-health.ts` 的 `rewriteLinkAnchor()`，保证只改 `#` 后的锚点。
 */
import { App, Modal, Notice, Setting, TFile, setIcon } from "obsidian";
import {
    NormalizeRuleId,
    NORMALIZE_RULES,
    headingLineMatches,
    replaceHeadingTextInLine,
    suggestNormalization,
} from "./heading-normalize";
import { rewriteLinkAnchor } from "./link-health";
import { ConfirmModal } from "./confirm-modal";

export interface HeadingNormalizeItem {
    line: number;
    level: number;
    oldHeading: string;
    newHeading: string;
    rule: NormalizeRuleId;
    /** 是否纳入本次改名（弹窗里可逐条取消） */
    chosen: boolean;
}

/** 收集当前笔记里所有"不规范"标题的建议 */
export function collectNormalizeItems(
    app: App,
    file: TFile,
    enabled: Set<NormalizeRuleId>
): HeadingNormalizeItem[] {
    const headings = app.metadataCache.getFileCache(file)?.headings ?? [];
    const items: HeadingNormalizeItem[] = [];
    for (const h of headings) {
        const s = suggestNormalization(h.heading, enabled);
        if (!s) continue;
        items.push({
            line: h.position.start.line,
            level: h.level,
            oldHeading: s.oldHeading,
            newHeading: s.newHeading,
            rule: s.rule,
            // 建议本身就是高置信规则产生的 → 默认全选，用户逐条取消
            chosen: true,
        });
    }
    return items;
}

/**
 * 应用改名（按顺序：先改源笔记标题行，再修其它笔记里的入链）。
 * @param relink 是否一并修复指向旧标题的链接（强烈建议 true）
 */
export async function applyNormalization(
    app: App,
    file: TFile,
    items: HeadingNormalizeItem[],
    relink: boolean
): Promise<{ renamed: number; relinked: number; files: number }> {
    const picks = items.filter((i) => i.chosen && i.newHeading !== i.oldHeading);
    if (picks.length === 0) return { renamed: 0, relinked: 0, files: 0 };

    // ---- 1) 改标题行（按行号定位，逐行替换；行号来自 metadataCache，唯一且不重叠）----
    const content = await app.vault.cachedRead(file);
    const lines = content.split("\n");
    let renamed = 0;
    // B2 修复（v2026.11.03）：行号可能已漂 —— 用户在弹窗里勾选的这段时间里，
    // 笔记被改过（手改 / Sync / 别的插件）→ 那一行现在可能是**别的标题**。
    // 改之前先确认「这一行还是那个标题」，不匹配就跳过（宁可不改，也别改错标题）。
    let skippedStale = 0;
    for (const p of picks) {
        if (p.line < 0 || p.line >= lines.length) {
            skippedStale++;
            continue;
        }
        if (!headingLineMatches(lines[p.line], p.oldHeading)) {
            skippedStale++;
            continue;
        }
        const next = replaceHeadingTextInLine(lines[p.line], p.newHeading);
        if (next === null || next === lines[p.line]) continue;
        lines[p.line] = next;
        renamed++;
    }
    if (skippedStale > 0) {
        new Notice(
            `⚠️ 有 ${skippedStale} 处标题在预览期间被改动过（行号已失效），已跳过、未改动。` +
            `请重新打开弹窗再试。`,
            8000
        );
    }
    if (renamed > 0) {
        await app.vault.modify(file, lines.join("\n"));
    }

    // ---- 2) 修入链（含源笔记自己的 [[#标题]] 同文件链接）----
    if (!relink || renamed === 0) return { renamed, relinked: 0, files: 0 };
    const res = await relinkHeadings(
        app,
        file.path,
        picks.map((p) => ({ old: p.oldHeading, new: p.newHeading }))
    );
    return { renamed, relinked: res.count, files: res.files };
}

/**
 * 把全库中指向 `targetPath` 的 `#旧标题` 链接改写成 `#新标题`。
 * 复用 `rewriteLinkAnchor()`：只替换锚点，别名 / `!` / 路径一律不动。
 */
export async function relinkHeadings(
    app: App,
    targetPath: string,
    renames: Array<{ old: string; new: string }>
): Promise<{ files: number; count: number }> {
    const map = new Map<string, string>();
    for (const r of renames) {
        if (r.old && r.new && r.old !== r.new) map.set(r.old, r.new);
    }
    if (map.size === 0) return { files: 0, count: 0 };

    let files = 0;
    let count = 0;
    for (const f of app.vault.getMarkdownFiles()) {
        const cache = app.metadataCache.getFileCache(f);
        const links = [...(cache?.links ?? []), ...(cache?.embeds ?? [])];
        if (links.length === 0) continue;

        // 2026-11-20 审计 O3：旧实现用 `content.split(original).join(next)` 全文件替换，
        // 代码块里同样的文本也会被动到。改为只改 metadataCache 给出的那一个区间。
        const edits: Array<{ start: number; end: number; next: string }> = [];
        let content: string | null = null;

        for (const l of links) {
            const raw = l.link ?? "";
            const hashAt = raw.indexOf("#");
            if (hashAt < 0) continue;
            const anchor = raw.slice(hashAt + 1);
            if (!anchor || anchor.startsWith("^")) continue;

            // 同文件链接 `[[#标题]]` 的 link 以 # 开头（hashAt === 0，linkpath 为空），
            // 此时目标就是所在文件本身——不能因为 linkpath 为空就跳过。
            const linkpath = hashAt > 0 ? raw.slice(0, hashAt) : "";
            const dest = linkpath ? app.metadataCache.getFirstLinkpathDest(linkpath, f.path) : f;
            if (!dest || dest.path !== targetPath) continue;

            const newAnchor = map.get(anchor);
            if (!newAnchor) continue;

            const start = (l as any).position?.start?.offset;
            const end = (l as any).position?.end?.offset;
            if (typeof start !== "number" || typeof end !== "number" || end <= start) continue;
            if (content === null) content = await app.vault.cachedRead(f);
            const snippet = content.slice(start, end);
            if (!snippet.includes(`#${anchor}`)) continue;
            const patched = rewriteLinkAnchor(snippet, anchor, newAnchor);
            if (!patched || patched === snippet) continue;
            edits.push({ start, end, next: patched });
        }

        if (!edits.length || content === null) continue;
        // 自后往前应用，前面的替换才不会让后面的 offset 失效；重叠区间直接跳过。
        edits.sort((a, b) => b.start - a.start);
        let prevStart = Number.POSITIVE_INFINITY;
        for (const e of edits) {
            if (e.end > prevStart) continue;
            content = content.slice(0, e.start) + e.next + content.slice(e.end);
            prevStart = e.start;
            count++;
        }
        await app.vault.modify(f, content);
        files++;
    }
    return { files, count };
}

export class HeadingNormalizeModal extends Modal {
    private file: TFile;
    private items: HeadingNormalizeItem[];
    private relink = true;
    private ctaButton: HTMLButtonElement | null = null;

    constructor(app: App, file: TFile, items: HeadingNormalizeItem[]) {
        super(app);
        this.file = file;
        this.items = items;
    }

    onOpen(): void {
        const { contentEl } = this;
        this.modalEl.addClass("hd-modal-root");
        contentEl.empty();
        contentEl.addClass("heading-normalize-modal");

        contentEl.createEl("h3", { text: "标题规范化" });

        const summary = contentEl.createDiv({ cls: "heading-normalize-summary" });
        summary.createSpan({
            cls: "hn-summary-text",
            text: `${this.file.basename} · 发现 ${this.items.length} 条可规范化的标题`,
        });

        if (this.items.length === 0) {
            const clean = contentEl.createDiv({ cls: "heading-normalize-clean" });
            setIcon(clean.createSpan({ cls: "hn-clean-icon" }), "check-circle");
            clean.createSpan({ text: "没有发现需要规范化的标题（无多余空白、无去重后缀）。" });
            this.renderFooter();
            return;
        }

        const btnAll = summary.createEl("button", { cls: "hn-tool-btn", text: "全选" });
        const btnNone = summary.createEl("button", { cls: "hn-tool-btn", text: "全不选" });

        const list = contentEl.createDiv({ cls: "heading-normalize-list" });
        const rows: HTMLElement[] = [];
        const boxes: HTMLInputElement[] = [];

        const syncAll = (): void => {
            btnAll.disabled = this.items.every((i) => i.chosen);
            btnNone.disabled = this.items.every((i) => !i.chosen);
        };

        for (const item of this.items) {
            const ruleLabel = NORMALIZE_RULES.find((r) => r.id === item.rule)?.label ?? item.rule;
            const row = list.createDiv({ cls: `hn-item${item.chosen ? "" : " is-off"}` });
            const chk = row.createEl("input", {
                type: "checkbox",
                cls: "hn-item-check",
            }) as HTMLInputElement;
            chk.checked = item.chosen;
            chk.setAttribute("aria-label", `选择「${item.oldHeading}」参与改名`);

            const body = row.createDiv({ cls: "hn-item-body" });
            const title = body.createDiv({ cls: "hn-item-title" });
            title.createSpan({ cls: "hn-item-old", text: item.oldHeading });
            const arrow = title.createSpan({ cls: "hn-item-arrow" });
            setIcon(arrow, "arrow-right");
            title.createSpan({ cls: "hn-item-new", text: item.newHeading });

            const meta = body.createDiv({ cls: "hn-item-meta" });
            meta.createSpan({ cls: "hn-item-where", text: `H${item.level} · 第 ${item.line + 1} 行` });
            meta.createSpan({ cls: "hn-rule-pill", text: ruleLabel });

            chk.addEventListener("change", () => {
                item.chosen = chk.checked;
                row.toggleClass("is-off", !chk.checked);
                this.updateCta();
                syncAll();
            });

            rows.push(row);
            boxes.push(chk);
        }

        // 全选 / 全不选：批量开关所有条目，省得逐条点
        const applyAll = (v: boolean): void => {
            this.items.forEach((it, k) => {
                it.chosen = v;
                boxes[k].checked = v;
                rows[k].toggleClass("is-off", !v);
            });
            this.updateCta();
            syncAll();
        };
        btnAll.addEventListener("click", () => applyAll(true));
        btnNone.addEventListener("click", () => applyAll(false));
        syncAll();

        // 联动开关：默认开启——改名不修链等于把一个问题换成另一个问题
        const relinkCard = contentEl.createDiv({ cls: "hn-relink-card" });
        new Setting(relinkCard)
            .setName("同时修复指向这些标题的链接")
            .setDesc("把全库中 [[笔记#旧标题]] 的锚点一并改成新标题（含本笔记内的 [[#标题]] 链接）。")
            .addToggle((t) => t.setValue(this.relink).onChange((v) => (this.relink = v)));

        this.renderFooter();
    }

    private renderFooter(): void {
        const bar = new Setting(this.contentEl);
        bar.addButton((b) => b.setButtonText("关闭").onClick(() => this.close()));
        bar.addButton((b) => {
            b.setButtonText(this.ctaLabel()).setCta().onClick(() => this.requestApply());
            this.ctaButton = b.buttonEl;
        });
        if (this.ctaButton && this.items.length === 0) this.ctaButton.disabled = true;
    }

    private chosenCount(): number {
        return this.items.filter((i) => i.chosen).length;
    }

    private ctaLabel(): string {
        return `应用改名（${this.chosenCount()} 条）`;
    }

    private updateCta(): void {
        if (this.ctaButton) this.ctaButton.textContent = this.ctaLabel();
    }

    private requestApply(): void {
        const n = this.chosenCount();
        if (n === 0) {
            new Notice("没有勾选任何要改名的标题。");
            return;
        }
        new ConfirmModal(
            this.app,
            "应用标题规范化",
            `将修改《${this.file.basename}》的 ${n} 个标题。` +
                (this.relink ? "\n并同时修复全库中指向这些旧标题的链接。" : "\n（未勾选修链，改名后相关链接会失效）"),
            `改名 ${n} 条`,
            false,
            () => void this.doApply()
        ).open();
    }

    private async doApply(): Promise<void> {
        try {
            const { renamed, relinked, files } = await applyNormalization(
                this.app,
                this.file,
                this.items,
                this.relink
            );
            new Notice(
                `已改 ${renamed} 个标题` +
                    (relinked > 0 ? `，修复 ${relinked} 处链接（涉及 ${files} 篇笔记）。` : "。")
            );
        } catch (e) {
            console.error("[heading-normalize] 应用失败:", e);
            new Notice("标题规范化失败，详情见控制台。");
        }
        this.close();
    }

    onClose(): void {
        this.contentEl.empty();
    }
}
