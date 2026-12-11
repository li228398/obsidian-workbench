/**
 * 规范化作者分隔符（预览 + 勾选 + 应用）。
 *
 * 扫描全库标题，把「：/空格」等变体、且前缀疑似人名的，建议统一成「 | 」。
 * 只改标题**文本**（经 replaceHeadingTextInLine），绝不触碰 `[[ ]]` 链接语法。
 * 每条默认是否勾选由 isConfidentName 决定，用户可逐条取消，避免误改正常标题。
 */
import { App, Modal, Notice, setIcon } from "obsidian";
import { detectAuthorNormalization, isConfidentName, parseAuthorHeading } from "./author-utils";
import { replaceHeadingTextInLine, headingLineMatches } from "./heading-normalize";
import { isPluginGeneratedCache } from "./backup-md";

interface NormItem {
    file: string;
    line: number;
    oldHeading: string;
    newHeading: string;
    prefix: string;
    checked: boolean;
}

export class AuthorNormalizeModal extends Modal {
    private plugin: any;
    private items: NormItem[] = [];
    /** M4：改成就地更新 —— 原先全选一次会整段重建，列表和底栏被复制一遍 */
    private rows: HTMLElement[] = [];
    private boxes: HTMLInputElement[] = [];
    private listEl: HTMLElement | null = null;
    private allCb: HTMLInputElement | null = null;
    private countEl: HTMLElement | null = null;
    private applyBtn: HTMLButtonElement | null = null;

    constructor(app: App, plugin: any) {
        super(app);
        this.plugin = plugin;
    }

    async onOpen(): Promise<void> {
        const { contentEl } = this;
        this.modalEl.addClass("hd-modal-root", "hd-author-norm-modal");
        contentEl.empty();
        contentEl.addClass("hd-author-norm");

        contentEl.createEl("h3", { text: "规范化作者分隔符" });

        // 说明条：长文前面配 info 线性图标，不再是一整段同色灰字
        const hint = contentEl.createDiv({ cls: "hd-author-norm-hint" });
        setIcon(hint.createSpan({ cls: "hd-anorm-hint-ico" }), "info");
        hint.createSpan({
            text: "只收拾「已是 | 但格式乱」的标题：双竖线 ||→|、无空格紧贴补空格、作者居右翻转。便于「作者汇总」视图稳定识别。冒号/空格变体噪音太大，已不再自动猜测，请手动整理。请逐条确认（默认勾选的是较有把握的人名）。",
        });

        this.scan();

        const head = contentEl.createDiv({ cls: "hd-anorm-head" });
        const allBox = head.createEl("label", { cls: "hd-author-norm-all" });
        this.allCb = allBox.createEl("input", { type: "checkbox" }) as HTMLInputElement;
        allBox.createSpan({ text: "全选 / 全不选" });
        this.countEl = head.createSpan({ cls: "hd-anorm-count" });
        this.allCb.addEventListener("change", () => {
            const on = !!this.allCb?.checked;
            for (const it of this.items) it.checked = on;
            this.syncState();
        });

        this.listEl = contentEl.createDiv({ cls: "hd-author-norm-list" });
        this.fillList();

        const bar = contentEl.createDiv({ cls: "hd-author-norm-bar" });
        const cancel = bar.createEl("button", { text: "取消" });
        cancel.addEventListener("click", () => this.close());
        this.applyBtn = bar.createEl("button", {
            cls: "mod-cta",
            text: "应用选中",
        });
        this.applyBtn.addEventListener("click", () => void this.apply());
        this.syncState();
    }

    async onClose(): Promise<void> {
        this.contentEl.empty();
    }

    private scan(): void {
        const files = this.app.vault.getMarkdownFiles();
        for (const file of files) {
            const cache = this.app.metadataCache.getFileCache(file);
            if (isPluginGeneratedCache(cache)) continue; // 备份文件不碰
            const headings = cache?.headings ?? [];
            for (const h of headings) {
                const next = detectAuthorNormalization(h.heading);
                if (!next || next === h.heading) continue;
                const parsed = parseAuthorHeading(next);
                const prefix = parsed?.authors[0] ?? "";
                this.items.push({
                    file: file.path,
                    line: h.position.start.line,
                    oldHeading: h.heading,
                    newHeading: next,
                    prefix,
                    checked: !!parsed && isConfidentName(prefix),
                });
            }
        }
    }

    private fillList(): void {
        const list = this.listEl;
        if (!list) return;
        list.empty();
        this.rows = [];
        this.boxes = [];

        if (this.items.length === 0) {
            const empty = list.createDiv({ cls: "hd-author-norm-empty" });
            setIcon(empty.createSpan({ cls: "hd-anorm-empty-ico" }), "circle-check");
            empty.createSpan({ text: "没有发现可规范化的候选（已带「 | 」的标题不会被列出）。" });
            return;
        }

        for (let idx = 0; idx < this.items.length; idx++) {
            const it = this.items[idx];
            // 保持 div + 勾选框：原先整行是 <label>，点文字任何位置都会切换勾选，
            // 想看/复制路径时一下就取消了。
            const row = list.createDiv({ cls: "hd-author-norm-item" });
            const cb = row.createEl("input", { type: "checkbox", cls: "hd-anorm-check" }) as HTMLInputElement;
            cb.checked = it.checked;
            cb.setAttribute("aria-label", `选择「${it.oldHeading}」参与规范化`);
            cb.addEventListener("change", () => {
                it.checked = cb.checked;
                this.syncState();
            });

            const txt = row.createDiv({ cls: "hd-author-norm-text" });
            const title = txt.createDiv({ cls: "hd-anorm-title" });
            title.createSpan({ cls: "hd-author-norm-old", text: it.oldHeading });
            const arrow = title.createSpan({ cls: "hd-anorm-arrow" });
            setIcon(arrow, "arrow-right");
            title.createSpan({ cls: "hd-author-norm-new", text: it.newHeading });
            txt.createDiv({
                cls: "hd-author-norm-file",
                text: `${it.file} · 第 ${it.line + 1} 行`,
            });

            this.rows.push(row);
            this.boxes.push(cb);
        }
    }

    /** 就地同步：勾选态、全选框（含半选）、计数、主按钮可用性 */
    private syncState(): void {
        const total = this.items.length;
        const chosen = this.items.filter((i) => i.checked).length;
        for (let i = 0; i < this.rows.length; i++) {
            this.rows[i].toggleClass("is-off", !this.items[i].checked);
        }
        if (this.allCb) {
            this.allCb.checked = total > 0 && chosen === total;
            this.allCb.indeterminate = chosen > 0 && chosen < total;
            this.allCb.disabled = total === 0;
        }
        if (this.countEl) this.countEl.setText(`已选 ${chosen} / ${total}`);
        if (this.applyBtn) {
            this.applyBtn.setText(`应用选中 (${chosen})`);
            this.applyBtn.disabled = chosen === 0;
        }
    }

    private async apply(): Promise<void> {
        const chosen = this.items.filter((i) => i.checked);
        if (chosen.length === 0) {
            new Notice("没有勾选任何项。");
            return;
        }
        // 按文件聚合，每文件只读写一次
        const byFile = new Map<string, NormItem[]>();
        for (const it of chosen) {
            const arr = byFile.get(it.file) ?? [];
            arr.push(it);
            byFile.set(it.file, arr);
        }
        let changed = 0;
        // B2 修复（v2026.11.03）：用户在弹窗里勾选的这段时间里，笔记可能被改过
        // （手改 / Sync / 别的插件）→ 行号漂移，那一行现在可能是**别的标题**。
        // 改之前先确认「这一行还是那个标题」，不匹配就跳过（宁可不改，也别改错标题）。
        let skippedStale = 0;
        for (const [filePath, its] of byFile) {
            const file = this.app.vault.getAbstractFileByPath(filePath);
            if (!(file && (file as any).path)) continue;
            const content = await this.app.vault.read(file as any);
            const lines = content.split("\n");
            let touched = false;
            for (const it of its) {
                if (it.line < 0 || it.line >= lines.length) {
                    skippedStale++;
                    continue;
                }
                if (!headingLineMatches(lines[it.line], it.oldHeading)) {
                    skippedStale++;
                    continue;
                }
                const next = replaceHeadingTextInLine(lines[it.line], it.newHeading);
                if (next && next !== lines[it.line]) {
                    lines[it.line] = next;
                    touched = true;
                    changed++;
                }
            }
            if (touched) {
                await this.app.vault.modify(file as any, lines.join("\n"));
            }
        }
        if (skippedStale > 0) {
            new Notice(
                `⚠️ 有 ${skippedStale} 处标题在预览期间被改动过（行号已失效），已跳过、未改动。` +
                `请重新打开弹窗再试。`,
                8000
            );
        }
        new Notice(`已规范化 ${changed} 处标题。`);
        this.close();
    }
}
