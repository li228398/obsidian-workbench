import { App, Modal, Notice, TFile, MarkdownView, Editor, setIcon } from "obsidian";
import {
    makeKeyboardActivatable,
    enableListArrowNav,
    calloutBlockRanges,
    isInRanges,
    NOTICE_MS,
} from "./utils";
import { ConfirmModal } from "./confirm-modal";
import { backupFile } from "./backup-store";
import { applyModalLanguage } from "../../../../core/ui/modal-language.ts";
import {
    ReplaceOptions,
    parseExclusions,
    buildFindRegex,
    buildProtectContext,
    isLineProtected,
    isHitProtected,
    frontmatterEndOf as coreFrontmatterEnd,
    applyReplace,
    expandReplacement,
    CLEANUP_PRESETS,
    type ProtectContext,
} from "./replace-core";

/** 单条命中（相对所在行的偏移）：是否受保护 + 受保护的原因 + 展开后（含 $1 组）的替换文本 */
interface ReplaceMark {
    start: number;
    end: number;
    protected: boolean;
    /** 命中落在文件顶部 YAML frontmatter（笔记属性块）内 */
    frontmatter: boolean;
    /** 命中落在高亮块（callout）的整块范围内，含正文续行与 `^块ID` 锚点行 */
    callout: boolean;
    replacement: string;
}

/** 按行聚合后的预览条目：一行一条，含该行全部命中 */
interface ReplaceLineGroup {
    lineStart: number;
    lineNo: number;
    text: string;
    lineEnd: number;
    marks: ReplaceMark[];
}

/**
 * 文档内批量替换弹窗。
 *
 * 解决场景：读书笔记里常混进 `[插图]`、`[1]`、`[2]` 这类无意义链接形式，
 * 想一次性把它们"破坏"掉（如把 `[` 删成空白，让 `[插图]` 变成 `插图]`），
 * 但又**不想**误伤 Obsidian 的 callout（`[!note]` 等）。
 *
 * - 查找：普通文本或正则（勾选「正则模式」）
 * - 替换为：留空 = 删除
 * - 排除（保护）：每行一条。普通项 = 命中后「紧接」这些字符时跳过；以 `line:` 开头的项 =
 *   命中所在行包含该文本则整行跳过（用于保护整块内容，如高亮块 `> [!highlight-笔记]`）。
 *   配合「保护 callout」勾选（默认开）即把 `!` 加入排除，从而 `[!...]` 不被匹配。
 * - 「保护笔记属性（frontmatter）」勾选（默认开）：文件顶部的 YAML 属性块整体不参与替换，
 *   避免误改 tags / aliases / cssclasses 等（用户反馈 bug：替换会动到笔记属性）。
 * - 「保护高亮块（整块含锚点）」勾选（默认开）：把整个 callout 块排除在替换之外。
 *   注意上面的 `line:` 规则只能护住**首行** —— 高亮块实际是多行结构：
 *     > [!highlight-笔记] / > 正文…… / > ^hl-1784425029-9j2
 *   末尾 `^块ID` 是第三方高亮插件定位用的锚点，一旦被改动高亮就丢失，
 *   所以这里按「连续 > 行构成的整块」保护，正文续行与锚点行一并跳过。
 * - 命中预览：实时列出每一处命中所在行（原文高亮 + 替换后效果，受保护项标红删除线），
 *   点击任一行可跳转到该位置核对；超过 200 行给「显示全部」。
 * - 「全部替换」：一次性替换（文件可不在编辑器打开，走 vault.modify）
 * - 「逐个替换」：需文件已在编辑器打开；逐条预览并「替换此条 / 跳过此条」
 *
 * 实现要点：普通排除用负向先行断言 `(?!E)` 拼接在查找式之后；`line:` 排除在匹配后
 * 单独按行判定。排除项默认从设置页「批量替换 · 默认排除（保护）」（键 `replace-exclusions`）预填；
 * 弹窗里改动只对本次替换生效，想长期生效请改设置页默认值。
 */
export class DocReplaceModal extends Modal {
    private filePath: string;
    private findInput!: HTMLInputElement;
    private replaceInput!: HTMLInputElement;
    private excludeInput!: HTMLTextAreaElement;
    private regexChk!: HTMLInputElement;
    private calloutChk!: HTMLInputElement;
    private propChk!: HTMLInputElement;
    /** 「保护高亮块整块」：把整个 callout 块（含正文续行与 ^锚点行）排除在替换之外 */
    private blockChk!: HTMLInputElement;
    private previewEl!: HTMLElement;
    private previewListEl!: HTMLElement;
    private stepArea!: HTMLElement;
    private defaultExclusions: string;
    /** 命中预览的防抖定时器（读全文，避免每次按键都重扫） */
    private previewTimer: ReturnType<typeof setTimeout> | null = null;
    /** 命中行超过 PREVIEW_LIMIT 时是否已点「显示全部」 */
    private previewExpanded = false;
    /** 预览最多直接渲染的行数，避免长文档一次性渲染卡顿；超出给「显示全部」 */
    private readonly PREVIEW_LIMIT = 200;

    // 逐处勾选（v2.0.67）：用户可只替换选中的命中行
    /** 被勾选替换的行起始偏移集合 */
    private selectedLines = new Set<number>();
    /** 查找/替换/排除/选项变化后，下次预览时把选择重置为「全选可替换行」 */
    private resetSelection = true;
    /** 最近一次预览的分组（供勾选计数与「替换选中」使用） */
    private lastGroups: ReplaceLineGroup[] = [];
    /**
     * 预览时记录的「每行可替换命中的原文文本」：key = 行起始偏移，value = 该行可替换命中文本列表（文档顺序）。
     * 「替换选中」前据此做「行号 + 原文」二次校验，文档被改过导致命中漂移时跳过该行，避免误替换。
     */
    private previewHitTexts = new Map<number, string[]>();
    private selectAllChk: HTMLInputElement | null = null;
    private applySelectedBtn: HTMLButtonElement | null = null;

    // 逐个替换的会话状态
    private editor: Editor | null = null;
    private re: RegExp | null = null;
    private searchFrom = 0;
    // line: 开头的排除项（整行包含即跳过，用于保护高亮块等）
    private lineRules: string[] = [];

    constructor(app: App, filePath: string, defaultExclusions: string) {
        super(app);
        this.filePath = filePath;
        this.defaultExclusions = defaultExclusions;
    }

    onOpen(): void {
        const { contentEl, titleEl } = this;
        titleEl.setText("文档内替换");
        this.modalEl.addClass("doc-replace-modal", "hd-modal-root");
        applyModalLanguage(this, { size: "lg" });
        // ↑↓ 在命中预览行之间移动焦点
        enableListArrowNav(contentEl);
        contentEl.empty();

        const metaEl = contentEl.createEl("p", { cls: "doc-replace-file" });
        metaEl.createSpan({ cls: "doc-replace-file-label", text: "目标文件" });
        metaEl.createSpan({ cls: "doc-replace-file-path", text: this.filePath });

        const formCard = contentEl.createDiv({ cls: "doc-replace-panel" });

        const mkRow = (label: string): HTMLElement => {
            const row = formCard.createDiv({ cls: "doc-replace-row" });
            row.createEl("label", { text: label, cls: "doc-replace-label" });
            return row;
        };

        const findRow = mkRow("查找");
        this.findInput = findRow.createEl("input", { type: "text", cls: "doc-replace-input" });
        this.findInput.placeholder = "如 [ 或 插图 或正则 (?<=\\s)\\d+";

        const repRow = mkRow("替换为");
        this.replaceInput = repRow.createEl("input", { type: "text", cls: "doc-replace-input" });
        this.replaceInput.placeholder = "留空 = 删除（如把 [ 删掉破坏链接）";

        const exRow = mkRow("排除（保护）");
        this.excludeInput = exRow.createEl("textarea", { cls: "doc-replace-textarea" });
        this.excludeInput.placeholder =
            "每行一条：命中后紧接这些字符时跳过；以 line: 开头则整行包含即跳过（保护高亮块）。例：\n!  （保护 callout [!...]）\nline:> [!highlight  （保护高亮块）";
        this.excludeInput.value = this.defaultExclusions;

        const toolsCard = contentEl.createDiv({ cls: "doc-replace-panel doc-replace-tools" });
        const optLine = toolsCard.createDiv({ cls: "doc-replace-tools-row" });
        optLine.createSpan({ cls: "doc-replace-tools-label", text: "保护" });
        const optRow = optLine.createDiv({ cls: "doc-replace-options" });
        const mkOpt = (
            label: string,
            checked: boolean
        ): { cb: HTMLInputElement; span: HTMLSpanElement } => {
            const item = optRow.createDiv({ cls: "doc-replace-opt" });
            const cb = item.createEl("input", { type: "checkbox" }) as HTMLInputElement;
            cb.checked = checked;
            const span = item.createEl("span", { text: label });
            return { cb, span };
        };
        this.regexChk = mkOpt("正则模式", false).cb;
        this.calloutChk = mkOpt("保护 callout（[!...]）", true).cb;
        this.propChk = mkOpt("保护笔记属性（frontmatter）", true).cb;
        const blockOpt = mkOpt("保护高亮块（整块含锚点）", true);
        this.blockChk = blockOpt.cb;
        blockOpt.span.setAttribute(
            "title",
            "把 > [!highlight] 整块排除：含正文续行与末尾 ^块ID 锚点行（第三方高亮插件靠它定位，改动会导致高亮丢失）"
        );

        // 快捷清理预设：一键填好查找 / 替换 / 正则（仍走预览确认，受三层保护约束）
        const presetLine = toolsCard.createDiv({ cls: "doc-replace-tools-row" });
        presetLine.createSpan({ cls: "doc-replace-tools-label", text: "快捷清理" });
        const presetRow = presetLine.createDiv({ cls: "doc-replace-presets" });
        for (const p of CLEANUP_PRESETS) {
            const btn = presetRow.createEl("button", {
                cls: "doc-replace-preset-btn",
                text: p.label,
            });
            btn.title = p.title;
            btn.addEventListener("click", () => {
                this.regexChk.checked = true;
                this.findInput.value = p.find;
                this.replaceInput.value = p.replacement;
                this.schedulePreview();
            });
        }

        // 实时命中预览：先给统计行，再给逐行命中列表（上下文 + 替换后效果）
        this.previewEl = contentEl.createDiv({ cls: "doc-replace-preview" });
        this.previewListEl = contentEl.createDiv({ cls: "doc-replace-hits" });

        const btnRow = contentEl.createDiv({ cls: "doc-replace-buttons is-sticky" });
        // 主操作 = 替换选中（逐处勾选后批量）；「全部替换 / 逐个替换」保留为次要入口
        this.applySelectedBtn = btnRow.createEl("button", {
            text: "替换选中",
            cls: "mod-cta",
        });
        const allBtn = btnRow.createEl("button", { text: "全部替换" });
        const stepBtn = btnRow.createEl("button", { text: "逐个替换" });
        const cancelBtn = btnRow.createEl("button", { text: "取消" });

        this.stepArea = contentEl.createDiv({ cls: "doc-replace-step" });
        this.stepArea.hidden = true;

        const update = (): void => this.schedulePreview();
        this.findInput.addEventListener("input", update);
        this.replaceInput.addEventListener("input", update);
        this.excludeInput.addEventListener("input", update);
        this.regexChk.addEventListener("change", update);
        this.calloutChk.addEventListener("change", update);
        this.propChk.addEventListener("change", update);
        this.blockChk.addEventListener("change", update);

        allBtn.addEventListener("click", () => void this.replaceAll());
        stepBtn.addEventListener("click", () => this.startStepwise());
        cancelBtn.addEventListener("click", () => this.close());
        this.applySelectedBtn.addEventListener("click", () => void this.replaceSelected());

        update();
    }

    /** 从当前 UI 收集一次替换任务的全部选项（供 replace-core 使用） */
    private currentOptions(): ReplaceOptions {
        return {
            find: this.findInput.value,
            replacement: this.replaceInput.value,
            regexMode: this.regexChk.checked,
            exclusions: this.excludeInput.value,
            protectCallout: this.calloutChk.checked,
            protectFrontmatter: this.propChk.checked,
            protectBlocks: this.blockChk.checked,
        };
    }

    /** 把查找式 + 排除（负向先行断言）拼成全局正则；无效时返回 null。notify=false 用于实时预览不打扰。 */
    private buildRegex(notify = true): RegExp | null {
        const opts = this.currentOptions();
        const rules = parseExclusions(opts.exclusions, opts.protectCallout);
        this.lineRules = rules.lineRules;
        const { re, error } = buildFindRegex(opts, rules);
        if (!re) {
            if (notify && error) new Notice(error);
            return null;
        }
        return re;
    }

    /** 命中位置所在行是否包含任一 line: 排除文本（整行保护，如高亮块） */
    private isProtectedLine(content: string, index: number): boolean {
        return isLineProtected(content, index, this.lineRules);
    }

    /**
     * 高亮块（callout）**整块**的受保护区间。
     *
     * 高亮块实际是多行结构（以用户真实笔记为例）：
     *   > [!highlight-笔记]      ← 首行
     *   > 正文……                 ← 正文续行
     *   > ^hl-1784425029-9j2     ← 第三方插件写入的块 ID 锚点
     *
     * 旧的 `line:` 规则按「命中所在行是否包含 > [!highlight」判定，**只有首行受保护**，
     * 正文与 `^锚点` 行都在裸奔；锚点一旦被改动，第三方插件就再也定位不到这个高亮。
     *
     * 这里改为：把「连续以 > 开头的行」视为一个块，只要块内出现过 `> [!` 标记行，
     * 就把整块（含正文续行与锚点行）划为受保护区间。相邻无空行的多个高亮块
     * 会被并成一个连续区域，同样受保护。
     */
    private protectedBlockRanges(content: string): Array<[number, number]> {
        const checked = this.blockChk?.checked ?? false;
        if (!checked) return [];
        return calloutBlockRanges(content);
    }

    /** 文件顶部 YAML frontmatter（笔记属性块）结束偏移；无或关闭保护则返回 0 */
    private frontmatterEndOf(content: string): number {
        return coreFrontmatterEnd(content, this.propChk?.checked ?? false);
    }

    private async readContent(): Promise<string | null> {
        const file = this.app.vault.getAbstractFileByPath(this.filePath);
        if (!(file instanceof TFile)) {
            new Notice("文件不存在");
            return null;
        }
        try {
            return await this.app.vault.cachedRead(file);
        } catch {
            new Notice("读取文件失败");
            return null;
        }
    }

    /** 输入防抖（160ms）：命中预览需读全文，避免每次按键都重扫（长文档明显卡顿） */
    private schedulePreview(): void {
        if (this.previewTimer !== null) clearTimeout(this.previewTimer);
        this.previewTimer = setTimeout(() => {
            this.previewTimer = null;
            this.previewExpanded = false; // 查找/替换/排除变化后重置「显示全部」态
            this.resetSelection = true; // 条件变了 → 勾选重置为「全选可替换行」
            void this.updatePreview();
        }, 160);
    }

    /** 统计命中并渲染预览列表（逐行：原文高亮 + 替换后效果） */
    private async updatePreview(): Promise<void> {
        const re = this.buildRegex(false);
        this.previewListEl.empty();
        if (!re) {
            this.lastGroups = [];
            this.selectedLines.clear();
            this.previewHitTexts.clear();
            this.previewEl.empty();
            this.previewEl.createSpan({
                cls: "doc-replace-preview-empty",
                text: "输入查找内容后，这里会列出每一处命中及其上下文，便于判断",
            });
            this.refreshSelectionUI();
            return;
        }
        const content = await this.readContent();
        if (content === null) {
            this.previewEl.empty();
            this.previewEl.createSpan({ cls: "doc-replace-preview-empty", text: "无法读取文件" });
            return;
        }

        const { groups, replaceable, protectedCount, fmCount, blockCount } = this.collectGroups(
            content,
            re
        );
        this.lastGroups = groups;

        // 记录每条可替换行的「原文命中文本」，供「替换选中」二次校验（防编辑漂移）
        this.previewHitTexts.clear();
        for (const g of groups) {
            const reps = this.replaceableMarks(g);
            if (reps.length > 0) {
                this.previewHitTexts.set(
                    g.lineStart,
                    reps.map((mk) => content.slice(g.lineStart + mk.start, g.lineStart + mk.end))
                );
            }
        }

        // 条件变化后默认「全选可替换行」；用户随后可逐处取消勾选
        if (this.resetSelection) {
            this.resetSelection = false;
            this.selectedLines.clear();
            for (const g of groups) {
                if (g.marks.some((mk) => !mk.protected)) this.selectedLines.add(g.lineStart);
            }
        } else {
            // 保留用户已有勾选，但丢弃已不存在的行
            const alive = new Set(groups.map((g) => g.lineStart));
            for (const s of [...this.selectedLines]) if (!alive.has(s)) this.selectedLines.delete(s);
        }

        const total = replaceable + protectedCount + fmCount + blockCount;
        if (total === 0) {
            this.previewEl.empty();
            this.previewEl.createSpan({
                cls: "doc-replace-preview-empty",
                text: "没有命中（可调整查找内容或排除项）",
            });
            this.refreshSelectionUI();
            return;
        }
        // 统计改成胶囊组：命中总数 / 将替换 / 各类跳过，一眼分得清「改哪些、护哪些」
        this.previewEl.empty();
        const pill = (text: string, cls: string): void => {
            this.previewEl.createSpan({ cls: `doc-replace-pill ${cls}`, text });
        };
        pill(`共命中 ${total} 处`, "is-total");
        if (replaceable > 0) pill(`将替换 ${replaceable}`, "is-apply");
        if (blockCount > 0) pill(`高亮块 ${blockCount} 已跳过`, "is-block");
        if (protectedCount > 0) pill(`已保护 ${protectedCount}`, "is-protect");
        if (fmCount > 0) pill(`笔记属性 ${fmCount} 已跳过`, "is-fm");
        this.renderPreviewList(groups);
        this.refreshSelectionUI();
    }

    /** 一行里的可替换命中（非受保护） */
    private replaceableMarks(g: ReplaceLineGroup): ReplaceMark[] {
        return g.marks.filter((mk) => !mk.protected);
    }

    /** 当前勾选行内合计可替换的命中数 */
    private selectedHitCount(): number {
        let n = 0;
        for (const g of this.lastGroups) {
            if (this.selectedLines.has(g.lineStart)) n += this.replaceableMarks(g).length;
        }
        return n;
    }

    /** 刷新主按钮文案与「全选」勾选态（不重排列表） */
    private refreshSelectionUI(): void {
        const n = this.selectedHitCount();
        if (this.applySelectedBtn) {
            this.applySelectedBtn.textContent = n > 0 ? `替换选中 (${n})` : "替换选中";
            this.applySelectedBtn.disabled = n === 0;
        }
        if (this.selectAllChk) {
            const selectable = this.lastGroups.filter((g) => this.replaceableMarks(g).length > 0);
            const sel = selectable.filter((g) => this.selectedLines.has(g.lineStart)).length;
            this.selectAllChk.checked = selectable.length > 0 && sel === selectable.length;
            this.selectAllChk.indeterminate = sel > 0 && sel < selectable.length;
        }
    }

    /** 扫描全文，按行聚合命中（每行一条，含该行所有命中与替换后文本） */
    private collectGroups(
        content: string,
        re: RegExp
    ): {
        groups: ReplaceLineGroup[];
        replaceable: number;
        protectedCount: number;
        fmCount: number;
        blockCount: number;
    } {
        // 预计算每行起始偏移 → 行号，避免逐条命中都回溯计数
        const lineNoOf = new Map<number, number>();
        lineNoOf.set(0, 1);
        let ln = 1;
        for (let i = 0; i < content.length; i++) {
            if (content[i] === "\n") {
                ln++;
                lineNoOf.set(i + 1, ln);
            }
        }

        const byLine = new Map<number, ReplaceLineGroup>();
        const repTemplate = this.replaceInput.value;
        const fmEnd = this.frontmatterEndOf(content);
        const blockRanges = this.protectedBlockRanges(content);
        let replaceable = 0;
        let protectedCount = 0;
        let fmCount = 0;
        let blockCount = 0;

        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        let guard = 0;
        while ((m = re.exec(content)) !== null) {
            const idx = m.index;
            const len = m[0].length;
            const lineStart = content.lastIndexOf("\n", idx - 1) + 1;
            let lineEnd = content.indexOf("\n", lineStart);
            if (lineEnd === -1) lineEnd = content.length;

            let g = byLine.get(lineStart);
            if (!g) {
                g = {
                    lineStart,
                    lineNo: lineNoOf.get(lineStart) ?? 1,
                    text: content.slice(lineStart, lineEnd),
                    lineEnd,
                    marks: [],
                };
                byLine.set(lineStart, g);
            }
            const inFm = idx < fmEnd;
            const lineProt = this.isProtectedLine(content, idx);
            const blockProt = !inFm && isInRanges(blockRanges, idx, idx + len);
            const isProt = lineProt || inFm || blockProt;
            const endClamped = Math.min(idx + len, lineEnd);
            g.marks.push({
                start: idx - lineStart,
                end: Math.max(idx - lineStart, endClamped - lineStart),
                protected: isProt,
                frontmatter: inFm,
                callout: blockProt,
                replacement: this.applyReplacement(repTemplate, m),
            });
            if (inFm) fmCount++;
            else if (blockProt) blockCount++;
            else if (lineProt) protectedCount++;
            else replaceable++;

            if (len === 0) re.lastIndex++;
            if (++guard > content.length + 5) break;
        }

        const groups = [...byLine.values()].sort((a, b) => a.lineStart - b.lineStart);
        return { groups, replaceable, protectedCount, fmCount, blockCount };
    }

    /** 全选条：一键勾选/取消所有「含可替换命中」的行 */
    private renderSelectBar(groups: ReplaceLineGroup[]): void {
        const selectable = groups.filter((g) => this.replaceableMarks(g).length > 0);
        if (selectable.length === 0) return;
        const bar = this.previewListEl.createDiv({ cls: "doc-replace-selectbar" });
        const label = bar.createEl("label", { cls: "doc-replace-selectall" });
        const cb = label.createEl("input", { type: "checkbox" }) as HTMLInputElement;
        this.selectAllChk = cb;
        const selCount = selectable.filter((g) => this.selectedLines.has(g.lineStart)).length;
        cb.checked = selCount === selectable.length;
        cb.indeterminate = selCount > 0 && selCount < selectable.length;
        label.createSpan({ text: `全选可替换行（${selectable.length} 行）` });
        cb.addEventListener("change", () => {
            if (cb.checked) for (const g of selectable) this.selectedLines.add(g.lineStart);
            else for (const g of selectable) this.selectedLines.delete(g.lineStart);
            // 勾选态画在每个 li 上，这里整表重绘一次最省心（列表已缓存，不重算命中）
            this.previewListEl.empty();
            this.renderPreviewList(this.lastGroups);
            this.refreshSelectionUI();
        });
    }

    /** 渲染命中预览列表：一行一条，显示上下文高亮 + 替换后文本，点击跳转 */
    private renderPreviewList(groups: ReplaceLineGroup[]): void {
        this.renderSelectBar(groups);
        const list = this.previewListEl.createEl("ul", { cls: "doc-replace-hit-list" });
        const showAll = this.previewExpanded || groups.length <= this.PREVIEW_LIMIT;
        const visible = showAll ? groups : groups.slice(0, this.PREVIEW_LIMIT);

        for (const g of visible) {
            const canReplace = this.replaceableMarks(g).length > 0;
            const selected = canReplace && this.selectedLines.has(g.lineStart);
            const li = list.createEl("li", {
                cls:
                    `doc-replace-hit-item${selected ? " is-selected" : ""}` +
                    `${canReplace ? "" : " is-all-protected"}`,
            });

            const head = li.createDiv({ cls: "doc-replace-hit-head" });
            const chkLabel = head.createEl("label", { cls: "doc-replace-hit-check" });
            if (canReplace) {
                const cb = chkLabel.createEl("input", { type: "checkbox" }) as HTMLInputElement;
                cb.checked = selected;
                cb.setAttribute("aria-label", `选择第 ${g.lineNo} 行参与替换`);
                // 勾选不应触发「跳转到该行」：点击与键盘（空格/回车）都阻断冒泡
                chkLabel.addEventListener("click", (e) => e.stopPropagation());
                chkLabel.addEventListener("keydown", (e) => e.stopPropagation());
                cb.addEventListener("change", () => {
                    if (cb.checked) this.selectedLines.add(g.lineStart);
                    else this.selectedLines.delete(g.lineStart);
                    li.toggleClass("is-selected", cb.checked);
                    this.refreshSelectionUI();
                });
            } else {
                const none = chkLabel.createSpan({ cls: "doc-replace-hit-check-none", text: "—" });
                none.title = "该行命中全部受保护，不参与替换";
            }
            head.createSpan({ cls: "doc-replace-hit-line", text: `第 ${g.lineNo} 行` });
            const fmCnt = g.marks.filter((mk) => mk.frontmatter).length;
            const calloutCnt = g.marks.filter((mk) => mk.callout).length;
            const otherProt = g.marks.filter(
                (mk) => mk.protected && !mk.frontmatter && !mk.callout
            ).length;
            const repCount = g.marks.filter((mk) => !mk.protected).length;
            if (repCount > 0) {
                head.createSpan({ cls: "doc-replace-hit-tag", text: `替换 ${repCount}` });
            }
            if (calloutCnt > 0) {
                head.createSpan({
                    cls: "doc-replace-hit-tag is-protected",
                    text: `高亮块 ${calloutCnt}`,
                });
            }
            if (fmCnt > 0) {
                head.createSpan({
                    cls: "doc-replace-hit-tag is-protected",
                    text: `属性 ${fmCnt}`,
                });
            }
            if (otherProt > 0) {
                head.createSpan({
                    cls: "doc-replace-hit-tag is-protected",
                    text: `已保护 ${otherProt}`,
                });
            }
            // 显式「定位」：整行虽可点，但没有可见提示；长文档核对时必须一眼找到入口
            const jumpBtn = head.createEl("button", {
                cls: "doc-replace-jump-btn",
                attr: {
                    type: "button",
                    title: `在正文中定位到第 ${g.lineNo} 行`,
                    "aria-label": `在正文中定位到第 ${g.lineNo} 行`,
                },
            });
            const jumpIco = jumpBtn.createSpan({ cls: "doc-replace-jump-ico" });
            setIcon(jumpIco, "corner-down-right");
            jumpBtn.createSpan({ text: "定位" });
            jumpBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                void this.jumpToLine(g.lineNo - 1);
            });
            jumpBtn.addEventListener("keydown", (e) => e.stopPropagation());

            // 原文：命中处高亮（受保护项用不同底色 + 删除线）
            const beforeEl = li.createDiv({ cls: "doc-replace-hit-before" });
            const win = this.windowMarks(g.text, g.marks, 240);
            this.renderMarks(beforeEl, win.text, win.marks);

            // 替换后效果（仅当该行存在可替换命中）
            const afterText = this.buildAfterText(g);
            if (afterText !== null) {
                const afterEl = li.createDiv({ cls: "doc-replace-hit-after" });
                const arrowEl = afterEl.createSpan({ cls: "doc-replace-hit-arrow" });
                setIcon(arrowEl, "arrow-right");
                afterEl.createSpan({ cls: "doc-replace-hit-after-text", text: afterText });
            }

            makeKeyboardActivatable(li, `跳转到第 ${g.lineNo} 行`);
            li.addEventListener("click", () => void this.jumpToLine(g.lineNo - 1));
        }

        if (!showAll) {
            const moreBtn = this.previewListEl.createEl("button", {
                cls: "doc-replace-hit-more",
                text: `显示全部 ${groups.length} 行`,
            });
            moreBtn.addEventListener("click", () => {
                this.previewExpanded = true;
                this.previewListEl.empty();
                this.renderPreviewList(groups);
            });
        }
    }

    /** 把一行按其命中切片渲染，命中片段用 <mark> 样式（受保护项加 is-protected） */
    private renderMarks(parent: HTMLElement, text: string, marks: ReplaceMark[]): void {
        if (marks.length === 0) {
            parent.setText(text);
            return;
        }
        let cursor = 0;
        const sorted = [...marks].sort((a, b) => a.start - b.start);
        for (const mk of sorted) {
            const s = Math.max(cursor, Math.min(mk.start, text.length));
            const e = Math.max(s, Math.min(mk.end, text.length));
            if (s > cursor) parent.createSpan({ text: text.slice(cursor, s) });
            if (e > s) {
                parent.createSpan({
                    text: text.slice(s, e),
                    cls: mk.protected ? "doc-replace-mark is-protected" : "doc-replace-mark",
                });
            }
            cursor = Math.max(cursor, e);
        }
        if (cursor < text.length) parent.createSpan({ text: text.slice(cursor) });
    }

    /** 行过长时以首个命中为中心取窗口，保证命中落在可见片段内 */
    private windowMarks(
        text: string,
        marks: ReplaceMark[],
        maxLen: number
    ): { text: string; marks: ReplaceMark[] } {
        if (text.length <= maxLen) return { text, marks };
        const first = marks.length > 0 ? Math.min(...marks.map((mk) => mk.start)) : 0;
        const lead = first > maxLen / 2 ? Math.max(0, first - Math.floor(maxLen / 2)) : 0;
        const prefix = lead > 0 ? "…" : "";
        const suffix = lead + maxLen < text.length ? "…" : "";
        const sliced = prefix + text.slice(lead, lead + maxLen) + suffix;
        const shift = prefix.length - lead;
        const lo = prefix.length;
        const hi = sliced.length - suffix.length;
        const adj = marks
            .map((mk) => ({
                ...mk,
                start: Math.max(lo, Math.min(mk.start + shift, hi)),
                end: Math.max(lo, Math.min(mk.end + shift, hi)),
            }))
            .filter((mk) => mk.end > mk.start);
        return { text: sliced, marks: adj };
    }

    /** 该行应用替换后的文本；若该行无可替换命中则返回 null */
    private buildAfterText(g: ReplaceLineGroup): string | null {
        const repl = g.marks.filter((mk) => !mk.protected).sort((a, b) => a.start - b.start);
        if (repl.length === 0) return null;
        let out = "";
        let cursor = 0;
        for (const mk of repl) {
            const s = Math.max(cursor, Math.min(mk.start, g.text.length));
            out += g.text.slice(cursor, s) + mk.replacement;
            cursor = Math.max(cursor, Math.min(mk.end, g.text.length));
        }
        out += g.text.slice(cursor);
        return out;
    }

    /** 跳转到指定行（必要时打开文件；阅读模式自动切到源码模式），保持弹窗开启便于继续核对 */
    private async jumpToLine(line: number): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(this.filePath);
        if (!(file instanceof TFile)) {
            new Notice("找不到文件");
            return;
        }
        const existing = this.app.workspace
            .getLeavesOfType("markdown")
            .find((l) => (l.view as MarkdownView).file?.path === this.filePath);
        const leaf = existing ?? this.app.workspace.getLeaf(true);
        try {
            await leaf.openFile(file);
        } catch {
            new Notice("打开目标文件失败，无法定位");
            return;
        }
        const view = leaf.view as MarkdownView & {
            getMode?: () => string;
            setMode?: (mode: string) => void;
        };
        // 阅读模式没有 editor：先切回源码/实时预览，否则点了「定位」毫无反应
        if (typeof view.getMode === "function" && view.getMode() === "preview") {
            view.setMode?.("source");
            await new Promise((r) => setTimeout(r, 60));
        }
        const ed = view.editor;
        if (!ed) {
            new Notice("已在正文中打开该文件，但当前视图无法定位到具体行");
            return;
        }
        const pos = { line, ch: 0 };
        ed.setCursor(pos);
        ed.scrollIntoView({ from: pos, to: pos }, true);
        new Notice(`已定位到第 ${line + 1} 行`);
    }

    /** 全部替换：所有可替换命中（仍受三层保护约束） */
    private async replaceAll(): Promise<void> {
        await this.doReplace(null);
    }

    /**
     * 替换选中：只替换用户勾选的行。替换前对每行做「行号 + 原文」二次校验——
     * 重新读取当前正文、按行归集可替换命中文本，与预览时记录的原文逐条比对，
     * 不一致（文档被改过 / 命中漂移）的行排除并提示，避免误替换。
     */
    private async replaceSelected(): Promise<void> {
        const re = this.buildRegex();
        if (!re) return;
        const content = await this.readContent();
        if (content === null) return;
        const opts = this.currentOptions();
        const rules = parseExclusions(opts.exclusions, opts.protectCallout);
        const ctx = buildProtectContext(content, rules, opts);

        const { verified, skipped } = this.verifySelected(content, re, ctx);
        if (verified.size === 0) {
            new Notice(
                skipped > 0
                    ? `所选 ${skipped} 行原文已变动，已跳过；没有可安全替换的选中内容`
                    : "没有可替换的选中内容（或已被排除项保护）"
            );
            return;
        }

        const { text, count } = applyReplace(content, re, opts, ctx, (s) => verified.has(s));
        if (count === 0) {
            new Notice("没有可替换的选中内容（或已被排除项保护）");
            return;
        }
        const file = this.app.vault.getAbstractFileByPath(this.filePath);
        if (!(file instanceof TFile)) return;
        this.app.vault
            .modify(file, text)
            .then(() => {
                new Notice(
                    `已替换 ${count} 处` + (skipped > 0 ? `，${skipped} 行因原文变动已跳过` : "")
                );
                this.close();
            })
            .catch(() => new Notice("写入失败"));
    }

    /**
     * 二次校验「替换选中」：重新扫描当前正文，按「命中起点所在行」归集可替换命中文本（保持顺序），
     * 与预览时记录的原文逐条比对。数量一致且逐条相等才算「原样未动」，否则该行走漂移跳过。
     */
    private verifySelected(
        content: string,
        re: RegExp,
        ctx: ProtectContext
    ): { verified: Set<number>; skipped: number } {
        const cur = new Map<number, string[]>();
        const clone = new RegExp(re.source, re.flags);
        clone.lastIndex = 0;
        let m: RegExpExecArray | null;
        let guard = 0;
        while ((m = clone.exec(content)) !== null) {
            const a = m.index;
            const b = a + m[0].length;
            if (!isHitProtected(content, a, b, ctx)) {
                const ls = content.lastIndexOf("\n", a - 1) + 1;
                const arr = cur.get(ls);
                if (arr) arr.push(m[0]);
                else cur.set(ls, [m[0]]);
            }
            if (m[0].length === 0) clone.lastIndex++;
            if (++guard > content.length + 5) break;
        }
        const verified = new Set<number>();
        let skipped = 0;
        for (const ls of this.selectedLines) {
            const orig = this.previewHitTexts.get(ls);
            const now = cur.get(ls);
            if (!orig || !now || now.length !== orig.length || now.some((t, i) => t !== orig[i])) {
                skipped++;
                continue;
            }
            verified.add(ls);
        }
        return { verified, skipped };
    }

    private async doReplace(allowLine: ((lineStart: number) => boolean) | null): Promise<void> {
        const re = this.buildRegex();
        if (!re) return;
        const content = await this.readContent();
        if (content === null) return;
        const opts = this.currentOptions();
        const rules = parseExclusions(opts.exclusions, opts.protectCallout);
        const ctx = buildProtectContext(content, rules, opts);
        // 与跨文件批量替换共用同一套算法（replace-core），避免保护行为漂移
        const { text, count } = applyReplace(content, re, opts, ctx, allowLine ?? undefined);
        if (count === 0) {
            new Notice(
                allowLine
                    ? "没有可替换的选中内容（或已被排除项保护）"
                    : "没有可替换的内容（或已被排除项保护）"
            );
            return;
        }
        const file = this.app.vault.getAbstractFileByPath(this.filePath);
        if (!(file instanceof TFile)) return;
        // 2026-11-20 审计 O2：整篇替换先落盘备份，再二次确认。
        const backupPath = await backupFile(this.app, file);
        if (!backupPath) {
            new Notice("备份失败，已取消替换（正文未改动）", NOTICE_MS.important);
            return;
        }
        const confirmed = await new Promise<boolean>((resolve) => {
            new ConfirmModal(
                this.app,
                "全部替换确认",
                `即将替换 ${count} 处，正文会被修改。原文已先备份到 .hdd-backups/。`,
                "确认替换",
                true,
                () => resolve(true),
                () => resolve(false),
                "已自动备份，可从备份恢复。"
            ).open();
        });
        if (!confirmed) return;
        try {
            await this.app.vault.modify(file, text);
            new Notice(`已替换 ${count} 处`);
            this.close();
        } catch {
            new Notice("写入失败，原文已备份，可从 .hdd-backups/ 恢复", NOTICE_MS.important);
        }
    }

    private startStepwise(): void {
        const re = this.buildRegex();
        if (!re) return;
        const leaf = this.app.workspace
            .getLeavesOfType("markdown")
            .find((l) => (l.view as MarkdownView).file?.path === this.filePath);
        if (!leaf) {
            new Notice("请先在编辑器中打开该文件，再使用「逐个替换」");
            return;
        }
        // ⚠️ 阅读（预览）模式下 MarkdownView.editor 为 undefined：旧代码直接取 .editor
        // 再调 getValue() → 抛错，且发生在事件回调里无人接住，表现就是「点了没反应」。
        // 这里显式判空并给出可操作的指引，不再静默失败。
        const editor = (leaf.view as MarkdownView).editor;
        if (!editor) {
            new Notice("该文件当前是阅读模式，请切换到编辑模式（实时预览 / 源码）后再逐个替换");
            return;
        }
        this.editor = editor;
        this.re = re;
        this.searchFrom = 0;
        this.stepArea.hidden = false;
        this.stepNext();
    }

    /** 正则模式下把 $1/$2 还原成对应捕获组；普通模式原样返回 */
    private applyReplacement(template: string, m: RegExpExecArray): string {
        return expandReplacement(template, m, this.regexChk.checked);
    }

    private stepNext(): void {
        const re = this.re;
        const editor = this.editor;
        if (!re || !editor) return;
        try {
            const content = editor.getValue();
            const fmEnd = this.frontmatterEndOf(content);
            const blockRanges = this.protectedBlockRanges(content);
            re.lastIndex = 0;
            let found: RegExpExecArray | null = null;
            let m: RegExpExecArray | null;
            while ((m = re.exec(content)) !== null) {
                if (m.index < this.searchFrom) {
                    if (m[0].length === 0) re.lastIndex++;
                    continue;
                }
                if (
                    this.isProtectedLine(content, m.index) ||
                    m.index < fmEnd ||
                    isInRanges(blockRanges, m.index, m.index + m[0].length)
                ) {
                    if (m[0].length === 0) re.lastIndex++;
                    continue;
                }
                found = m;
                break;
            }
            if (!found) {
                new Notice("替换完成");
                this.close();
                return;
            }
            const hit = found; // 固定下来供闭包使用，避免 `found!` 非空断言散落各处
            const start = editor.offsetToPos(hit.index);
            const end = editor.offsetToPos(hit.index + hit[0].length);
            editor.setSelection(start, end);
            editor.scrollIntoView({ from: start, to: end }, true);

            this.stepArea.empty();
            this.stepArea.createEl("p", {
                cls: "doc-replace-step-info",
                text: `命中：${hit[0] || "（空匹配）"}　之后将从第 ${hit.index + 1} 字符继续`,
            });
            const row = this.stepArea.createDiv({ cls: "doc-replace-buttons" });
            const repBtn = row.createEl("button", { text: "替换此条", cls: "mod-cta" });
            const skipBtn = row.createEl("button", { text: "跳过此条" });
            const doneBtn = row.createEl("button", { text: "完成" });
            repBtn.addEventListener("click", () => {
                const rep = this.applyReplacement(this.replaceInput.value, hit);
                editor.replaceRange(rep, start, end);
                this.searchFrom = hit.index + rep.length;
                this.stepNext();
            });
            skipBtn.addEventListener("click", () => {
                this.searchFrom = hit.index + hit[0].length;
                this.stepNext();
            });
            doneBtn.addEventListener("click", () => this.close());
        } catch (e) {
            console.error("[doc-replace] 逐个替换失败:", e);
            new Notice("逐个替换失败，详情见控制台");
        }
    }

    onClose(): void {
        if (this.previewTimer !== null) {
            clearTimeout(this.previewTimer);
            this.previewTimer = null;
        }
        this.contentEl.empty();
    }
}
