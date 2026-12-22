import { copyToClipboard } from "../../../../core/ui/clipboard.ts";
import { applyModalLanguage } from "../../../../core/ui/modal-language.ts";
import { App, TFile, Notice, Modal, Platform } from "obsidian";
import { HeadingInfo, MergeSource } from "./types";
import { NOTICE_MS } from "./utils";
import { MergeEngine, MergeOptions, MergeSeg, MergeSummary } from "./merge-engine";
import { DiffEngine } from "./diff-engine";
import { HeadingDuplicateSettings } from "./settings";
import { ConfirmModal } from "./confirm-modal";
import { fingerprintOf, fingerprintMatches } from "./stale-guard";
import { backupFile, listBackupsFor, readBackup } from "./backup-store";
import { swallow } from './swallow'

export interface IMergeExporterPlugin {
    app: App;
    settings: HeadingDuplicateSettings;
    headingIndex: {
        getExactDuplicates(title: string): HeadingInfo[];
        getSimilarTitles(title: string): string[];
        getAllRelated(title: string): HeadingInfo[];
    };
    /** 合并完成后联动关闭相关待办任务（高价值3） */
    onMergeCompleted?(coreTitle: string): void;
}

/**
 * 合并重叠 / 嵌套的区间并保留跨度最大的 replacement。
 * 同一文档内多个来源区间可能嵌套（如 H1 正文范围包含其内部 H2），
 * 若按 startLine 降序逐个 splice，后续区间的行号会因前面删除而失效，
 * 轻则删错行、重则误删无关正文。先规约为一组互不相交区间（取并集）再统一处理。
 */
function mergeOverlapRanges(
    ranges: Array<{ start: number; end: number; replacement: string[] }>
): Array<{ start: number; end: number; replacement: string[] }> {
    const valid = ranges.filter((r) => r.end >= r.start);
    if (valid.length <= 1) return valid;
    // 起点升序；起点相同则跨度大者在前，便于嵌套时优先保留外层块
    const sorted = [...valid].sort(
        (a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start)
    );
    const out: Array<{ start: number; end: number; replacement: string[] }> = [];
    let cur = sorted[0];
    for (let i = 1; i < sorted.length; i++) {
        const r = sorted[i];
        // 起点 <= 当前区间终点（+1 容忍紧邻）即视为重叠，合并取并集
        if (r.start <= cur.end + 1) {
            const keep = r.end - r.start >= cur.end - cur.start ? r : cur;
            cur = { start: cur.start, end: Math.max(cur.end, r.end), replacement: keep.replacement };
        } else {
            out.push(cur);
            cur = r;
        }
    }
    out.push(cur);
    return out;
}

/**
 * 就地合并时，除主块外**会被替换成一行链接**的重复段落（M3 预览告知用）。
 *
 * 用户看到的预览是「写回主文档的正文并集」，看不到另一半：
 * 源文档里那一整段（含子标题与子正文）会被换成一行链接 —— 等于事实删除。
 * 所以预览必须把它列出来：哪个文档、第几行、多少行。
 */
interface ReplacedRange {
    filePath: string;
    heading: string;
    startLine: number;
    endLine: number;
    /** 将被替换掉的行数（含标题行） */
    lines: number;
}

/** 一次合并的可撤销信息：被改写的文档 -> 备份路径 + 合并后的 mtime（撤销时的校验基线） */
interface UndoRecord {
    coreTitle: string;
    files: Array<{ path: string; backupPath: string; mtimeAfter: number }>;
    /** 新建的合并文件路径（mergeLanding=新建文件 时才有） */
    createdPath?: string;
}

export class MergeExporter {
    private plugin: IMergeExporterPlugin;
    private app: App;
    private headingIndex: IMergeExporterPlugin["headingIndex"];
    /** 上一次合并的撤销信息（只保留一次，不落盘：重启后失效，但 .hdd-bak 仍在磁盘上） */
    private lastMerge: (UndoRecord & { at: number }) | null = null;
    /** 合并进行中累积的撤销信息，写完由 finalizeUndoRecord 转为 lastMerge */
    private pendingUndo: UndoRecord | null = null;
    /** 批量合并中：整批共用一个撤销记录（否则撤销只回退最后一组，会被误以为撤销了整批） */
    private batchUndo: boolean = false;

    constructor(plugin: IMergeExporterPlugin) {
        this.plugin = plugin;
        this.app = plugin.app;
        this.headingIndex = plugin.headingIndex;
    }

    /**
     * 收集所有来源并触发合并（直接创建文件）
     */
    async mergeHeading(
        headingInfo: HeadingInfo,
        allRelated: HeadingInfo[]
    ): Promise<void> {
        const prepared = await this.prepareMerge(headingInfo, allRelated);
        const { sources, options, fullContent, merged, coreName } = prepared;
        if (!sources || !fullContent) return;
        this.beginUndoRecord(coreName);

        const landing = this.plugin.settings.mergeLanding ?? "inplace";
        if (landing === "inplace" && merged) {
            await this.applyInPlaceMerge(sources, options, merged);
            this.finalizeUndoRecord();
            this.plugin.onMergeCompleted?.(headingInfo.coreTitle);
            return;
        }

        // 生成文件名
        let fileName = `合并审核-${coreName}.md`;
        let counter = 1;
        while (this.app.vault.getAbstractFileByPath(fileName)) {
            fileName = `合并审核-${coreName} (${counter}).md`;
            counter++;
        }

        const newFile = await this.app.vault.create(fileName, fullContent);
        this.recordCreated(newFile.path);
        const leaf = this.app.workspace.getLeaf("tab");
        await leaf.openFile(newFile);

        // S9 合并回写源：在源文档中替换/删除已合并段落
        await this.writeBackSources(sources, newFile.path);
        this.finalizeUndoRecord();

        new Notice(`合并文件已创建: ${fileName}`);
        this.plugin.onMergeCompleted?.(headingInfo.coreTitle);
    }

    /**
     * 合并预览：先展示预览内容，用户确认后再创建文件
     */
    async previewAndMerge(
        headingInfo: HeadingInfo,
        allRelated: HeadingInfo[]
    ): Promise<void> {
        const prepared = await this.prepareMerge(headingInfo, allRelated);
        const { sources, options, fullContent, merged, coreName } = prepared;
        if (!sources || !fullContent) return;

        const landing = this.plugin.settings.mergeLanding ?? "inplace";
        // 就地合并：预览区展示将要写回主文档的"正文并集"；新建文件：展示完整合并审阅文件
        const previewBody = landing === "inplace" && merged ? merged : fullContent;
        // M3：就地合并时，除主块外**每一处重复段落都会被替换成一行链接**（原文不再留在原处）。
        // 预览只展示「写回主文档的正文并集」，用户看不到这另一半 —— 所以要在这里算清楚并告诉他。
        const replacedRanges: ReplacedRange[] = [];
        if (landing === "inplace" && options) {
            const base = options.baseIndex;
            sources.forEach((s, i) => {
                if (i === base) return;
                replacedRanges.push({
                    filePath: s.filePath,
                    heading: s.heading,
                    startLine: s.startLine,
                    endLine: s.endLine,
                    lines: Math.max(1, s.endLine - s.startLine + 1),
                });
            });
        }
        this.beginUndoRecord(coreName);

        new MergePreviewModal(
            this.app,
            previewBody,
            coreName,
            landing,
            sources,
            prepared.mergedSegments,
            prepared.mergeResult.summary,
            replacedRanges,
            async (editedContent: string) => {
                if (landing === "inplace") {
                    await this.applyInPlaceMerge(sources, options, editedContent);
                } else {
                    let fileName = `合并审核-${coreName}.md`;
                    let counter = 1;
                    while (this.app.vault.getAbstractFileByPath(fileName)) {
                        fileName = `合并审核-${coreName} (${counter}).md`;
                        counter++;
                    }
                    const newFile = await this.app.vault.create(fileName, editedContent);
                    this.recordCreated(newFile.path);
                    const leaf = this.app.workspace.getLeaf("tab");
                    await leaf.openFile(newFile);
                    new Notice(`合并文件已创建: ${fileName}`);
                    // S9 合并回写源：在源文档中替换/删除已合并段落
                    await this.writeBackSources(sources, newFile.path);
                }
                this.finalizeUndoRecord();
                // 合并完成 → 自动关闭相关待办任务（高价值3）
                this.plugin.onMergeCompleted?.(headingInfo.coreTitle);
            }
        ).open();
    }

    /**
     * 就地合并：把并集正文写回主文档（autoPickBase 选出的最全来源，active 文档优先）的标题下，
     * 其余重复处替换为指向主文档的链接。
     * 同文档内嵌套重复由 mergeOverlapRanges 合并处理，避免行号偏移误删。
     */
    private async applyInPlaceMerge(
        sources: MergeSource[],
        options: MergeOptions,
        bodyEdited: string
    ): Promise<void> {
        const baseIndex = options.baseIndex;
        const main = sources[baseIndex];
        const mainFile = this.app.vault.getAbstractFileByPath(main.filePath);
        if (!(mainFile instanceof TFile)) {
            new Notice(`主文档《${main.filePath}》不存在，无法就地合并`);
            return;
        }

        // 回填原标题行，正文并集用用户在预览里确认过的内容
        const mainContent = await this.app.vault.read(mainFile);
        const mainLines = mainContent.split("\n");
        const headingLine = mainLines[main.startLine] ?? `# ${main.heading}`;
        const bodyLines = bodyEdited.split("\n");

        const linkText = `[[${main.filePath}#${main.heading}]]`;
        const editsByFile = new Map<string, Array<{ start: number; end: number; replacement: string[] }>>();
        const pushEdit = (filePath: string, start: number, end: number, replacement: string[]) => {
            const arr = editsByFile.get(filePath) ?? [];
            arr.push({ start, end, replacement });
            editsByFile.set(filePath, arr);
        };
        // 主块：标题行 + 合并正文
        pushEdit(main.filePath, main.startLine, main.endLine, [headingLine, ...bodyLines]);
        // 其余重复块：替换为指向主文档的链接
        for (let i = 0; i < sources.length; i++) {
            if (i === baseIndex) continue;
            const s = sources[i];
            pushEdit(s.filePath, s.startLine, s.endLine, [linkText]);
        }

        // ============================================================
        // B2 修复（v2026.11.03）：合并预览期间用户可能改过源文档
        //   （手改 / Obsidian Sync / 手机端同步 / 另一个插件），
        //   采集基线时的**行号已漂移** → 按旧行号 splice 会切掉
        //   **与本次合并无关的正文**，且这种破坏不进 Obsidian 撤销栈。
        //
        // 合并是跨文件的整单操作，"一半合并一半没合"比"没合"更糟，
        // 因此这里用**内容指纹**做整单校验：任一源文件变了就整单中止，一个字都不写。
        // 校验放在**备份之前** —— 避免为一次注定失败的合并留下无用的 .hdd-bak。
        // ============================================================
        const staleFiles: string[] = [];
        for (const filePath of new Set(editsByFile.keys())) {
            const f = this.app.vault.getAbstractFileByPath(filePath);
            if (!(f instanceof TFile)) {
                staleFiles.push(`${filePath}（已不存在）`);
                continue;
            }
            const baselines = sources
                .filter((s) => s.filePath === filePath)
                .map((s) => s.fingerprint)
                .filter((fp): fp is string => !!fp);
            // 没有基线指纹（老缓存 / 非本插件采集的来源）→ 无法判断，放行
            // （退化成修复前行为，不会因此新增任何破坏）
            if (baselines.length === 0) continue;
            const now = fingerprintOf(await this.app.vault.read(f));
            if (!baselines.every((fp) => fingerprintMatches(fp, now))) {
                staleFiles.push(filePath);
            }
        }
        if (staleFiles.length > 0) {
            new Notice(
                `⚠️ 已取消合并：${staleFiles.length} 个源文档在预览期间被改动过，原来的行号已失效。` +
                `为避免改错你的正文，本次**未写入任何内容**。请重新打开合并预览再试。\n` +
                staleFiles.slice(0, 5).join("\n"),
                NOTICE_MS.important
            );
            return;
        }

        // P0-1 修复：就地合并会把多处用户正文替换成链接（等于删除原文），属于破坏性写操作。
        // 历史上只有 delete 回写模式做 .hdd-bak 备份，就地合并反而裸写 —— 保护力度完全倒挂。
        // 统一策略：动手前先把每个将被改写的文档备份一份，任一备份失败就整单取消，绝不裸写。
        const targetFiles: TFile[] = [];
        for (const filePath of editsByFile.keys()) {
            const file = this.app.vault.getAbstractFileByPath(filePath);
            if (file instanceof TFile) targetFiles.push(file);
        }
        for (const file of targetFiles) {
            const backupPath = await this.backupSourceFile(file);
            if (!backupPath) {
                new Notice(
                    `⚠️ 备份失败，已取消就地合并（未改动任何文档）：《${file.path}》`,
                    8000
                );
                return;
            }
            this.recordBackup(file.path, backupPath);
        }

        let touched = 0;
        for (const [filePath, edits] of editsByFile) {
            const file = this.app.vault.getAbstractFileByPath(filePath);
            if (!(file instanceof TFile)) continue;
            const content = await this.app.vault.read(file);
            const lines = content.split("\n");
            const mergedRanges = mergeOverlapRanges(
                edits.map((e) => ({
                    start: Math.max(0, Math.min(e.start, lines.length - 1)),
                    // P0-1：end 若为负（历史"到文末"哨兵值）取真实末行，不能压成 0 导致整段编辑被丢弃
                    end: e.end < 0
                        ? lines.length - 1
                        : Math.max(0, Math.min(e.end, lines.length - 1)),
                    replacement: e.replacement,
                }))
            );
            // 自底向上（起点降序）应用，避免行号偏移
            mergedRanges.sort((a, b) => b.start - a.start);
            for (const r of mergedRanges) {
                if (r.end < r.start) continue;
                lines.splice(r.start, r.end - r.start + 1, ...r.replacement);
            }
            const newContent = lines.join("\n");
            if (newContent !== content) {
                await this.app.vault.modify(file, newContent);
                touched++;
            }
        }

        if (touched > 0) {
            new Notice(
                `已就地合并到《${main.filePath}》，其余 ${sources.length - 1} 处重复已替换为链接。`,
                6000
            );
            const leaf = this.app.workspace.getLeaf("tab");
            await leaf.openFile(mainFile);
        }
    }

    /**
     * S9 合并回写源：合并文件创建后，按设置处理各源文档中的原段落。
     * - none：不处理（仅新建合并文件）
     * - link：将源段落替换为指向合并文件的 [[链接]]，避免重复正文残留
     * - delete：删除源段落，并在修改前对源文件做一份 .hdd-bak 时间戳备份
     * 同一源文件内的多处来源按行号从下往上依次处理，避免行号偏移。
     */
    private async writeBackSources(
        sources: MergeSource[],
        newFilePath: string
    ): Promise<void> {
        const mode = this.plugin.settings.mergeWriteBack ?? "none";
        if (mode === "none") return;
        if (!sources || sources.length === 0) return;

        const baseName = newFilePath.split("/").pop()?.replace(/\.md$/, "") ?? newFilePath;
        const byFile = new Map<string, MergeSource[]>();
        for (const s of sources) {
            if (s.filePath === newFilePath) continue; // 不回写新建文件自身
            const arr = byFile.get(s.filePath) ?? [];
            arr.push(s);
            byFile.set(s.filePath, arr);
        }

        // delete 模式会直接删掉用户正文里的段落 → 必须显式二次确认。
        // 虽有 .hdd-bak 备份，但删除不可撤销，误点代价太大（源段落是用户原创正文）。
        if (mode === "delete" && byFile.size > 0) {
            const segCount = Array.from(byFile.values()).reduce((n, arr) => n + arr.length, 0);
            const ok = await this.confirmDanger(
                "删除源段落前确认",
                `即将从 ${byFile.size} 个源文档中删除 ${segCount} 处已合并的重复段落。` +
                `删除前会自动备份到库内 .hdd-backups/ 目录，但删除本身不可撤销。`,
                "确认删除"
            );
            if (!ok) {
                new Notice("已取消删除：源文档未做任何改动（合并文件已创建）", NOTICE_MS.important);
                return;
            }
        }

        let touched = 0;
        for (const [filePath, srcs] of byFile) {
            const file = this.app.vault.getAbstractFileByPath(filePath);
            if (!(file instanceof TFile)) continue;

            // ============================================================
            // B2 修复（v2026.11.03）：回写前校验源文件是否还是采集基线时的那份内容。
            // delete 模式会**删掉用户正文**（不可撤销），用漂移的行号去删 →
            // 删掉的是与本次合并无关的段落。校验放在备份之前，避免留下无用 .hdd-bak。
            // ============================================================
            const currentContent = await this.app.vault.read(file);
            const baselines = srcs
                .map((s) => s.fingerprint)
                .filter((fp): fp is string => !!fp);
            if (baselines.length > 0) {
                const now = fingerprintOf(currentContent);
                if (!baselines.every((fp) => fingerprintMatches(fp, now))) {
                    new Notice(
                        `⚠️ 已跳过《${filePath}》：预览期间该文档被改动过，原来的行号已失效。` +
                        `为避免改错你的正文，本次**未改动这个文件**。`,
                        NOTICE_MS.important
                    );
                    continue;
                }
            }

            if (mode === "delete") {
                // 删除不可撤回 → 先备份，备份失败就跳过该文件（与就地合并同一策略）
                const backupPath = await this.backupSourceFile(file);
                if (!backupPath) {
                    // 备份失败绝不继续删除：源段落是用户正文，删掉无法找回
                    new Notice(
                        `⚠️ 备份失败，已跳过《${filePath}》的删除操作（源文件未做任何改动）`,
                        8000
                    );
                    continue;
                }
                this.recordBackup(filePath, backupPath);
            }

            // 备份只新增 .hdd-bak 文件、不改原文件 → 直接复用上面已校验过的那份内容
            const content = currentContent;
            const lines = content.split("\n");
            // 先合并重叠/嵌套区间，再按起点降序（自底向上）处理，
            // 避免逐个 splice 导致后续行号失效而误删无关正文
            const edits = mergeOverlapRanges(
                srcs.map((s) => ({
                    start: Math.max(0, Math.min(s.startLine, lines.length - 1)),
                    // P0-1：同上，末节标题的 endLine=-1 须归一到文末，否则该源段落会被静默跳过
                    end: s.endLine < 0
                        ? lines.length - 1
                        : Math.max(0, Math.min(s.endLine, lines.length - 1)),
                    replacement: [`[[${baseName}]]`],
                }))
            );
            edits.sort((a, b) => b.start - a.start);
            for (const r of edits) {
                if (r.end < r.start) continue;
                if (mode === "link") {
                    lines.splice(r.start, r.end - r.start + 1, ...r.replacement);
                } else {
                    lines.splice(r.start, r.end - r.start + 1);
                }
            }
            const newContent = lines.join("\n");
            if (newContent !== content) {
                await this.app.vault.modify(file, newContent);
                touched++;
            }
        }

        if (touched > 0) {
            new Notice(
                mode === "link"
                    ? `已更新 ${touched} 个源文档：原段落替换为合并文件链接。`
                    : `已删除 ${touched} 个源文档中的重复段落（已自动备份）。`,
                5000
            );
        }
    }

    /**
     * 给即将被改写/删段的文档做一份时间戳备份（并裁掉更早的备份）。
     * 就地合并、delete 回写共用同一条备份链路（P0-1：此前就地合并是裸写，无任何备份）。
     *
     * M8：备份不再落在**笔记同目录**（`note.md.hdd-bak-<ts>` 会污染笔记目录），
     * 改存库根隐藏目录 `.hdd-backups/`，每份文件保留 10 份（旧版只留 3 份）。
     * @returns 备份路径；失败返回 null，调用方必须放弃本次破坏性改写
     */
    private async backupSourceFile(file: TFile): Promise<string | null> {
        return await backupFile(this.app, file);
    }

    // ============================================================
    // 撤销上一次合并
    // ============================================================

    /**
     * 记录一次合并的可撤销信息。只保留"上一次"，不落盘（重启后失效，
     * 因为 .hdd-bak 备份仍在磁盘上，需要时仍可手动恢复）。
     */
    private beginUndoRecord(coreTitle: string): void {
        // 批量合并期间已有进行中的记录则复用，让整批可一次性撤销
        if (this.batchUndo && this.pendingUndo) return;
        this.pendingUndo = { coreTitle, files: [] };
    }

    /**
     * 批量合并前调用：整批共用一个撤销记录。
     * 否则每组都会各自 finalize，撤销时只剩最后一组，用户会误以为撤销了整批。
     */
    beginBatchUndo(): void {
        this.batchUndo = true;
        this.pendingUndo = null;
    }

    /** 批量合并结束（无论成功失败）后调用：定稿撤销记录 */
    endBatchUndo(): void {
        this.batchUndo = false;
        this.finalizeUndoRecord();
    }

    private recordBackup(path: string, backupPath: string): void {
        if (!this.pendingUndo) return;
        this.pendingUndo.files.push({ path, backupPath, mtimeAfter: 0 });
    }

    private recordCreated(path: string): void {
        if (!this.pendingUndo) return;
        this.pendingUndo.createdPath = path;
    }

    /** 合并写完后调用：补记各文档"合并后的 mtime"，作为撤销时判断"之后是否被改过"的基线 */
    private finalizeUndoRecord(): void {
        // 批量合并期间不定稿，等 endBatchUndo 统一收口
        if (this.batchUndo) return;
        const p = this.pendingUndo;
        this.pendingUndo = null;
        if (!p) return;
        for (const e of p.files) {
            const f = this.app.vault.getAbstractFileByPath(e.path);
            e.mtimeAfter = f instanceof TFile ? f.stat.mtime : 0;
        }
        if (p.files.length === 0 && !p.createdPath) return;
        this.lastMerge = { at: Date.now(), ...p };
    }

    /**
     * 撤销上一次合并：把被改写的文档恢复到 .hdd-bak 备份内容，新建的合并文件移入回收站。
     * 安全前提：**回滚前用 mtime 校验**——若某文档在合并之后又被改动过，则整单拒绝，
     * 否则会把用户合并后的新编辑一起回滚（那才是真正的破坏）。
     */
    async undoLastMerge(): Promise<void> {
        const rec = this.lastMerge;
        if (!rec || rec.files.length === 0) {
            new Notice(
                "没有可撤销的合并：本次启动后还没有合并过，或上次合并没有改动任何文档。",
                6000
            );
            return;
        }

        // 1) 校验：合并之后这些文档是否被再次改动过
        const changed: string[] = [];
        for (const e of rec.files) {
            const f = this.app.vault.getAbstractFileByPath(e.path);
            if (!(f instanceof TFile)) {
                changed.push(`${e.path}（已不存在）`);
                continue;
            }
            // mtimeAfter 为 0 表示当时没取到基线，退化为允许撤销
            if (e.mtimeAfter && f.stat.mtime - e.mtimeAfter > 1000) {
                changed.push(f.path);
            }
        }
        if (changed.length > 0) {
            new Notice(
                `⚠️ 已取消撤销：以下文档在合并之后又被改动过，回滚会一并丢失这些改动。` +
                `如需回滚请先手动处理：${changed.slice(0, 3).join("、")}` +
                `${changed.length > 3 ? ` 等 ${changed.length} 个` : ""}`,
                10000
            );
            return;
        }

        // 2) 二次确认（撤销本身也是破坏性写操作）
        const ok = await this.confirmDanger(
            "撤销上一次合并",
            `将把 ${rec.files.length} 个文档恢复到合并前的备份内容` +
            `${rec.createdPath ? `，并把新建的《${rec.createdPath}》移入回收站` : ""}。` +
            `注意：合并时被自动关闭的待办任务不会恢复。`,
            "确认撤销"
        );
        if (!ok) return;

        // 3) 从备份恢复
        // M8：备份现在存在库根隐藏目录 `.hdd-backups/`（不在 Obsidian 索引里），
        // 因此改用底层 adapter 读；记录的那份若已被裁剪 / 清理，回退到该文件最新的一份可用备份，
        // 并在结果里说明用的是哪一份（不静默换源）。
        let done = 0;
        let failed = 0;
        let fallback = 0;
        for (const e of rec.files) {
            try {
                let content = await readBackup(this.app, e.backupPath);
                if (content === null) {
                    const alts = await listBackupsFor(this.app, e.path);
                    if (alts.length > 0) content = await readBackup(this.app, alts[0]);
                    if (content !== null) fallback++;
                }
                if (content === null) { failed++; continue; }
                const target = this.app.vault.getAbstractFileByPath(e.path);
                if (target instanceof TFile) {
                    await this.app.vault.modify(target, content);
                } else {
                    await this.app.vault.create(e.path, content);
                }
                done++;
            } catch {
                failed++;
            }
        }

        // 4) 新建的合并文件移入回收站（可恢复）
        if (rec.createdPath) {
            const nf = this.app.vault.getAbstractFileByPath(rec.createdPath);
            if (nf instanceof TFile) {
                try {
                    await this.app.vault.trash(nf, false);
                } catch (e) {
                  /* 移入回收站失败不阻断其余恢复 */
                  swallow('merge-exporter:silent', e)
                }
            }
        }

        this.lastMerge = null;
        const summary = [`恢复 ${done} 个文档`];
        if (fallback > 0) summary.push(`${fallback} 个用的是最新可用备份（原备份已被清理）`);
        if (failed > 0) summary.push(`失败 ${failed} 个（无可用备份）`);
        new Notice(`已撤销上一次合并：${summary.join("，")}。`, 8000);
    }

    /**
     * 破坏性操作二次确认。
     * @returns true = 用户确认；false = 取消或直接关闭弹窗
     */
    private confirmDanger(title: string, message: string, okText: string): Promise<boolean> {
        return new Promise<boolean>((resolve) => {
            new ConfirmModal(
                this.app,
                title,
                message,
                okText,
                true,
                () => resolve(true),
                () => resolve(false)
            ).open();
        });
    }

    /**
     * 准备合并数据（收集来源 + 执行合并算法）
     */
    private async prepareMerge(
        headingInfo: HeadingInfo,
        allRelated: HeadingInfo[]
    ): Promise<{
        sources: MergeSource[] | null;
        options: MergeOptions;
        fullContent: string | null;
        merged: string | null;
        mergedSegments: MergeSeg[];
        mergeResult: { segments: MergeSeg[]; summary: MergeSummary };
        headerText: string;
        coreName: string;
    }> {
        const sources: MergeSource[] = [];

        let skippedFrontmatter = 0;

        for (const related of allRelated) {
            // H10 修复：frontmatter 来源的 HeadingInfo 没有 contentRange、position 全为 0，
            // extractHeadingContent 会回退成"第 1 行到文末"，把整篇文档当作该标题的正文
            // → 合并结果里混入无关全文。这类条目只参与标题级查重，不作为合并来源。
            if (related.from === "frontmatter") {
                skippedFrontmatter++;
                continue;
            }

            try {
                const file = this.app.vault.getAbstractFileByPath(related.filePath);
                if (!(file instanceof TFile)) continue;

                const content = await this.app.vault.read(file);
                const headingContent = DiffEngine.extractHeadingContent(
                    content,
                    related
                );

                // P0-1 修复：contentRange.endLine 对"文件最后一个标题"取哨兵值 -1（含义是"到文末"）。
                // 若带着 -1 走到下游的 clamp（Math.max(0, Math.min(end, len-1))），会被压成 0，
                // 区间反转成 [startLine, 0] 后被 mergeOverlapRanges 的 filter(r.end>=r.start) 丢弃：
                // 主块"标题行 + 合并并集正文"从未写回主文档，而其余重复处的正文已被替换成链接
                // → 用户正文凭空消失，UI 还提示"已就地合并成功"。这里就地归一化为真实末行号。
                const totalLines = content.split("\n").length;
                let endLine = related.contentRange?.endLine ?? related.position.startLine;
                if (endLine < 0 || endLine >= totalLines) endLine = totalLines - 1;

                sources.push({
                    filePath: related.filePath,
                    heading: related.original,
                    contentLines: headingContent.split("\n"),
                    startLine: related.position.startLine,
                    endLine,
                    // B2（v2026.11.03）：记下采集基线时的内容指纹，写入前整单校验
                    fingerprint: fingerprintOf(content),
                });
            } catch (e) {
                console.warn(`读取失败 ${related.filePath}:`, e);
            }
        }

        const coreName = headingInfo.coreTitle.substring(0, 40).replace(/[\\/:*?"<>|]/g, "_");

        if (sources.length < 2) {
            new Notice(
                skippedFrontmatter > 0
                    ? `数据源不足，无法合并（已排除 ${skippedFrontmatter} 个无正文的 frontmatter 标题）。`
                    : "数据源不足，无法合并。"
            );
            return {
                sources: null,
                options: null as any,
                fullContent: null,
                merged: null,
                mergedSegments: [],
                mergeResult: { segments: [], summary: {} as MergeSummary },
                headerText: "",
                coreName,
            };
        }

        // 当前文件为基准
        const activeFile = this.app.workspace.getActiveFile();
        let baseIndex = 0;
        if (activeFile) {
            const idx = sources.findIndex(s => s.filePath === activeFile.path);
            if (idx >= 0) baseIndex = idx;
        }

        const options: MergeOptions = {
            baseIndex,
            commentStyle: this.plugin.settings.commentStyle ?? "hidden",
            autoIncludeSourceLabel: this.plugin.settings.autoIncludeSourceLabel ?? false,
            baseHeading: headingInfo.original,
            autoPickBase: true, // #5 智能合并：自动选最全来源为基准
            // 任务3 段落级近似去重（默认关闭，需用户在设置里开启）
            paragraphDedup: this.plugin.settings.mergeParagraphDedup ?? false,
            paragraphDedupThreshold: this.plugin.settings.mergeParagraphDedupThreshold ?? 0.9,
        };

        const mergeResult = MergeEngine.mergeSegments(sources, options);
        const mergedSegments = mergeResult.segments;
        const mergedContent = mergedSegments.map((s) => s.text).join("\n");
        const frontMatter = MergeEngine.generateFrontMatter(sources);
        const headerText = frontMatter + `# 合并内容：${headingInfo.original}\n\n`;
        const fullContent = headerText + mergedContent;

        return { sources, options, fullContent, merged: mergedContent, mergedSegments, mergeResult, headerText, coreName };
    }

    /**
     * 生成合并预览数据（不写文件）。供 diff 弹窗"合并预览"与合并确认弹窗复用，
     * 保证"预览所见即导出所得"。
     */
    async buildMergePreview(
        headingInfo: HeadingInfo,
        allRelated: HeadingInfo[]
    ): Promise<{
        fullContent: string;
        merged: string;
        segments: MergeSeg[];
        summary: MergeSummary;
        headerText: string;
        sources: MergeSource[];
        coreName: string;
        baseIndex: number;
    } | null> {
        const prepared = await this.prepareMerge(headingInfo, allRelated);
        if (!prepared.sources || !prepared.fullContent || !prepared.merged) return null;
        return {
            fullContent: prepared.fullContent,
            merged: prepared.merged,
            segments: prepared.mergedSegments,
            summary: prepared.mergeResult.summary,
            headerText: prepared.headerText,
            sources: prepared.sources,
            coreName: prepared.coreName,
            baseIndex: prepared.options.baseIndex,
        };
    }

    async showMergeSelector(
        headingInfo: HeadingInfo,
        allRelated: HeadingInfo[]
    ): Promise<void> {
        await this.previewAndMerge(headingInfo, allRelated);
    }
}

/**
 * 合并预览模态框：展示合并结果，允许用户手动编辑后确认。
 */
class MergePreviewModal extends Modal {
    private content: string;
    private coreName: string;
    private landing: "inplace" | "newfile";
    private sources: MergeSource[];
    private segments: MergeSeg[];
    private summary: MergeSummary;
    /** M3：将被替换成链接的重复段落清单 */
    private replacedRanges: ReplacedRange[];
    private onConfirm: (editedContent: string) => Promise<void>;

    constructor(
        app: App,
        content: string,
        coreName: string,
        landing: "inplace" | "newfile",
        sources: MergeSource[],
        segments: MergeSeg[],
        summary: MergeSummary,
        replacedRanges: ReplacedRange[],
        onConfirm: (editedContent: string) => Promise<void>
    ) {
        super(app);
        this.content = content;
        this.coreName = coreName;
        this.landing = landing;
        this.sources = sources;
        this.segments = segments;
        this.summary = summary;
        this.replacedRanges = replacedRanges ?? [];
        this.onConfirm = onConfirm;
    }

    onOpen(): void {
        applyModalLanguage(this, { size: "lg" });
        const { contentEl } = this;
        this.modalEl.addClass("hd-modal-root");
        contentEl.addClass("merge-preview-modal");

        contentEl.createEl("h2", { text: "合并预览" });

        // 顶部说明区可收起：收起后把纵向空间让给下方编辑框（移动端默认收起）
        const topHeader = contentEl.createEl("button", {
            cls: "merge-preview-top-header",
            attr: { type: "button" },
        });
        const topBody = contentEl.createDiv({ cls: "merge-preview-top-body" });
        const topBase = `合并说明与来源${
            this.sources.length > 0 ? ` · ${this.sources.length} 处重复` : ""
        }`;
        const setTopCollapsed = (collapsed: boolean): void => {
            topBody.classList.toggle("is-collapsed", collapsed);
            topHeader.setText(
                `${collapsed ? "▸" : "▾"} ${topBase}${collapsed ? "（已收起）" : ""}`
            );
            topHeader.setAttribute("aria-expanded", String(!collapsed));
        };
        topHeader.addEventListener("click", () =>
            setTopCollapsed(!topBody.classList.contains("is-collapsed"))
        );
        setTopCollapsed(Platform.isMobile);

        topBody.createEl("p", {
            text:
                this.landing === "inplace"
                    ? "即将就地合并到主文档：下方为写回主文档的「正文并集」（已去除重复），其余重复处将替换为链接。"
                    : `即将创建文件：合并审核-${this.coreName}.md`,
            cls: "merge-preview-info",
        });

        // 来源清单
        if (this.sources.length > 0) {
            const list = topBody.createEl("ul", { cls: "merge-preview-sources" });
            for (const src of this.sources) {
                list.createEl("li", { text: `${src.filePath}  ›  ${src.heading}` });
            }
        }

        // M3：其余重复段落会被替换成链接 —— 必须逐处列出来（文件 / 标题 / 行数），
        // 否则用户看到「合并后的正文预览」就以为只是合并，实际源文档那一整段被换掉了。
        if (this.landing === "inplace" && this.replacedRanges.length > 0) {
            const totalLines = this.replacedRanges.reduce((s, r) => s + r.lines, 0);
            const fileCount = new Set(this.replacedRanges.map((r) => r.filePath)).size;
            const warn = topBody.createDiv({ cls: "merge-preview-replaced" });
            warn.createEl("p", {
                cls: "merge-preview-warn",
                text:
                    `⚠️ 其余 ${this.replacedRanges.length} 处重复段落（共 ${totalLines} 行，涉及 ${fileCount} 个文档）` +
                    `会被替换成一行链接 —— 原文不再留在原处。`,
            });
            const ul = warn.createEl("ul", { cls: "merge-preview-replaced-list" });
            for (const r of this.replacedRanges.slice(0, 10)) {
                ul.createEl("li", {
                    text: `${r.filePath} › ${r.heading}（第 ${r.startLine + 1}–${r.endLine + 1} 行，共 ${r.lines} 行）`,
                });
            }
            if (this.replacedRanges.length > 10) {
                warn.createEl("p", {
                    cls: "merge-preview-desc",
                    text: `… 另有 ${this.replacedRanges.length - 10} 处未列出`,
                });
            }
            warn.createEl("p", {
                cls: "merge-preview-desc",
                text: "原文会保留在库内 .hdd-backups/ 备份目录里；合并本身不可撤销。",
            });
        }

        topBody.createEl("p", {
            text:
                this.landing === "inplace"
                    ? "你可以在下方编辑合并结果，确认无误后点击「确认合并」。合并将直接写回主文档。"
                    : "你可以在下方编辑合并结果，确认无误后点击「确认创建」。带 %%…%% 的行是合并元数据，可安全删除。",
            cls: "merge-preview-desc",
        });

        // —— 任务7：着色预览（只读），让近似重复与待裁决冲突一眼可见 ——
        this.renderColoredView(topBody);

        const textarea = contentEl.createEl("textarea", {
            cls: "merge-preview-textarea",
        }) as HTMLTextAreaElement;
        textarea.value = this.content;
        textarea.rows = 30;

        const btnRow = contentEl.createDiv({ cls: "merge-preview-btns" });
        btnRow.createEl("button", {
            text: "复制",
        }, (btn) => {
            btn.addEventListener("click", async () => {
                try {
                    await copyToClipboard(textarea.value);
                    new Notice("已复制合并内容");
                } catch {
                    new Notice("复制失败，请手动选择文本复制");
                }
            });
        });
        btnRow.createEl("button", {
            text: this.landing === "inplace" ? "确认合并" : "确认创建",
            cls: "mod-cta",
        }, (btn) => {
            btn.addEventListener("click", async () => {
                await this.onConfirm(textarea.value);
                this.close();
            });
        });
        btnRow.createEl("button", {
            text: "取消",
        }, (btn) => {
            btn.addEventListener("click", () => this.close());
        });
    }

    /** 按分段类型着色渲染：共有 / 独有 / 冲突已裁决 / 近似重复 / 待裁决 */
    private renderColoredView(parent: HTMLElement): void {
        const wrap = parent.createDiv({ cls: "merge-colored-wrap" });

        const legend = wrap.createDiv({ cls: "merge-colored-legend" });
        const addLegend = (cls: string, text: string, title: string): void => {
            const item = legend.createEl("span", { cls: "merge-legend-item" });
            item.createEl("i", { cls: `merge-legend-dot ${cls}` });
            const label = item.createEl("span", { text });
            label.setAttribute("title", title);
        };
        addLegend("dot-consensus", "共有", "各来源都有的行，已去重只保留一份");
        addLegend("dot-unique", "独有", "仅某一来源有的行");
        addLegend("dot-conflict", "冲突已裁决", "冲突点保留下来的版本（取内容最完整的来源）");
        addLegend("dot-neardup", "近似重复", "该行吸收了其它来源的近似行，建议核对");
        addLegend("dot-pending", "待裁决", "与正文版本冲突、已隔离到文末的变体");

        const parts: string[] = [];
        if (this.summary?.nearDupLines > 0) parts.push(`近似重复吸收 ${this.summary.nearDupLines} 行`);
        if (this.summary?.pendingLines > 0) parts.push(`待裁决 ${this.summary.pendingLines} 行`);
        if (parts.length > 0) {
            wrap.createDiv({ cls: "merge-colored-stat", text: parts.join("　·　") });
        }

        const box = wrap.createDiv({ cls: "merge-colored-box" });
        for (const seg of this.segments) {
            if (seg.kind === "label") {
                box.createEl("div", { text: seg.text || " ", cls: "merge-seg merge-seg-label" });
                continue;
            }
            const cls = ["merge-seg", `merge-seg-${seg.kind}`];
            if (seg.nearDup) cls.push("merge-seg-neardup");
            const row = box.createEl("div", {
                text: seg.text || " ",
                cls: cls.join(" "),
            });
            if (seg.kind === "pending") {
                row.setAttribute("title", "待裁决：与正文保留的版本冲突，已隔离待确认");
            } else if (seg.nearDup) {
                row.setAttribute("title", "近似重复：已与其它来源的近似行合并，请核对");
            }
        }
    }

    onClose(): void {
        this.contentEl.empty();
    }
}
