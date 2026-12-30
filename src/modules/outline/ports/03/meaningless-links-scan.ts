/**
 * 无意义链接：扫描全库（运行时）+ 批量修复 + 整批撤销。
 *
 * 判定规则在 meaningless-links.ts（纯函数，可单测）；UI 在 meaningless-link-view.ts。
 *
 * 三条硬约束（用户最怕的就是"批量把库改坏"）：
 * 1. **改前必先备份**：每篇被改的笔记原样存到插件目录 `link-fix-backups/<时间戳>/`，
 *    同时保存清理后基准（`.after`）与 index.json；撤销只回滚本批差异，不覆盖后续新编辑。
 * 2. **只改会被改写的那几处**：按扫描时的偏移切片替换，每处都回比原文，对不上就跳过。
 * 3. **不碰图片**（`![]()`）、不碰代码块/行内代码/frontmatter（见 meaningful-links.ts）。
 */
import type { App } from "obsidian";
import { TFile } from "obsidian";
import { isPluginGeneratedCache } from "./backup-md";
import type { MlIssue, MeaningKind } from "./meaningless-links";
import { applyIssues, countInlineLinks, countWikiLinks, rollbackCleanupSpans, scanContent } from "./meaningless-links";
import { swallow } from './swallow'

export interface MlScanResult {
    issues: MlIssue[];
    /** 扫过的笔记数 */
    fileCount: number;
    /**
     * 全部行内链接数（`[](...)`，排除图片 / 代码块等保护区 / 未闭合），**体检分母**。
     * 2026-11-17（3.0 序5）：没有它就算不出「无效链接率」——只看问题条数，比率恒为 100%。
     */
    linkCount: number;
    /** wiki 链接 / 嵌入数（`[[...]]` / `![[...]]`），体检分母的另一半（2026-11-17 补） */
    wikiLinkCount: number;
    /** 各类计数 */
    counts: Record<MeaningKind, number>;
    /** 扫描耗时（毫秒），大库时给用户一个心理预期 */
    ms: number;
}

const EMPTY_COUNTS = (): Record<MeaningKind, number> => ({
    deadlink: 0,
    pageref: 0,
    suspect: 0,
    emptylabel: 0,
    wikilink: 0,
});

/**
 * 扫描全库 `[文字](目标)`。
 * 用 `cachedRead` 而不是 metadataCache 的 links：这里要的是**精确原文与偏移**
 * （要按偏移做替换），而 metadataCache 的 `original` 对 `javascript:void(0);`
 * 这类含括号的目标并不可靠。
 */
export async function scanMeaninglessLinks(
    app: App,
    /**
     * 进度回调（3.0 序5，2026-11-17）：体检要显示「链接扫描 320/1734 篇」。
     * 之前没有它，体检中心在链接阶段只能显示一句"扫描中"，用户以为卡死了。
     */
    onProgress?: (done: number, total: number) => void,
    /** 中止检查：返回 true 就提前结束（体检的「停止」按钮用），返回的统计是"已扫到哪" */
    shouldStop?: () => boolean
): Promise<MlScanResult> {
    const t0 = Date.now();
    const files = app.vault.getMarkdownFiles();
    const issues: MlIssue[] = [];
    const counts = EMPTY_COUNTS();
    let linkCount = 0;
    let wikiLinkCount = 0;
    let done = 0;
    /** 每 40 篇报一次：太密会把 UI 线程压满，比不报更卡 */
    const REPORT_EVERY = 40;

    for (const file of files) {
        if (shouldStop?.()) break;
        done++;
        if (done % REPORT_EVERY === 0) onProgress?.(done, files.length);
        const cache = app.metadataCache.getFileCache(file);
        // 收藏备份 md 是快照，里面的链接不该被当问题（与 link-health 同口径）
        if (isPluginGeneratedCache(cache)) continue;
        let content: string;
        try {
            content = await app.vault.cachedRead(file);
        } catch {
            continue;
        }
        // 快速预筛：整篇没有任何 `](` 就不必跑正则
        if (!content.includes("](")) continue;

        linkCount += countInlineLinks(content);
        wikiLinkCount += countWikiLinks(content);
        const found = scanContent(file.path, content, {
            // 能解析成库里已存在的笔记 → 正常内链，不是问题（防 suspect 误报）
            isResolvable: (dest) => !!app.metadataCache.getFirstLinkpathDest(dest, file.path),
        });
        if (found.length === 0) continue;
        for (const i of found) counts[i.kind]++;
        issues.push(...found);
    }

    // 第二段（只读）：`[[笔记]]` 目标不存在。数据源必须是 Obsidian 自己的解析结果。
    const wiki = await collectUnresolvedWikiLinks(app);
    counts.wikilink = wiki.length;
    issues.push(...wiki);

    return { issues, fileCount: files.length, linkCount, wikiLinkCount, counts, ms: Date.now() - t0 };
}

/**
 * `[[笔记]]` 断链（只读、只列清单）。
 *
 * ⚠️ **绝不自写"文件名是否命中"的解析**：`metadataCache.unresolvedLinks` 是
 * Obsidian 解析完所有链接规则（别名、`\|` 转义、同名文件优先级、大小写、全角字符）之后
 * 仍解析不到的那些，误报率最低。2026-11-06 用自写解析试过：291 处 `[[A\|B]]`
 * （别名分隔符被转义）全被当成断链，而 Obsidian 认它 —— 一次就错了 291 处。
 *
 * 这些不给修改建议：目标缺失可能是改名/删除/同步缺失，怎么改只有人知道。
 */
async function collectUnresolvedWikiLinks(app: App): Promise<MlIssue[]> {
    const map = (
        app.metadataCache as unknown as {
            unresolvedLinks?: Record<string, Record<string, number>>;
        }
    ).unresolvedLinks;
    if (!map) return [];

    const out: MlIssue[] = [];
    for (const sourcePath of Object.keys(map)) {
        const links = map[sourcePath];
        if (!links) continue;
        const file = app.vault.getAbstractFileByPath(sourcePath);
        if (!(file instanceof TFile)) continue;
        // 收藏备份 md 是快照，里面的断链不报（与标题链接健康度同口径）
        if (isPluginGeneratedCache(app.metadataCache.getFileCache(file))) continue;

        // unresolvedLinks 只有「哪个文件里有哪个断链」，没有行号。
        // 只读正文找 [[linkText]] 第一次出现处算出行号，让「打开原文」能直接跳到那一处；
        // 读不到正文就退回 -1（只打开不定位），绝不影响清单本身。
        let content = "";
        try {
            content = await app.vault.cachedRead(file);
        } catch (e) {
            swallow('meaningless-links-scan:wiki-loc', e);
        }

        for (const linkText of Object.keys(links)) {
            const count = links[linkText] || 1;
            const idx = content ? content.indexOf(`[[${linkText}`) : -1;
            const line = idx >= 0 ? content.slice(0, idx).split("\n").length - 1 : -1;
            out.push({
                path: sourcePath,
                // 定位到原文第一次出现 [[...]] 的那一行；-1 = 只知道文件
                line,
                start: -1,
                end: -1,
                text: linkText,
                dest: linkText,
                original: `[[${linkText}]]${count > 1 ? ` ×${count}` : ""}`,
                kind: "wikilink",
                suggestion: null,
                reason: `Obsidian 解析不到目标「${linkText}」${count > 1 ? `（本文出现 ${count} 次）` : ""}`,
            });
        }
    }
    return out;
}

// ============================================================
// 备份 / 修复 / 撤销
// ============================================================

const BACKUP_DIRNAME = "link-fix-backups";
/** 最多保留几批备份（再老的自动清掉；3 批足够覆盖"改错了两轮才发现"） */
const KEEP_BACKUPS = 3;

export interface BackupIndexFile {
    path: string;
    /** 备份文件名（相对备份批次目录，内容是清理前全文） */
    backup: string;
    /** 清理后基准文件名（`${backup}.after`）；旧格式备份没有该字段时由扫描重建 */
    afterBackup?: string;
    count: number;
}

export interface BackupIndex {
    stamp: string;
    createdAt: string;
    undone?: boolean;
    total: number;
    files: BackupIndexFile[];
}

export function backupRoot(app: App, pluginId: string): string {
    // 修复前备份跟着缓存根走（`cache/outline/link-fix-backups`），不再平铺在插件目录
    return `${app.vault.configDir}/plugins/${pluginId}/cache/outline/${BACKUP_DIRNAME}`;
}

function stampNow(): string {
    const d = new Date();
    const p = (n: number, w = 2) => String(n).padStart(w, "0");
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(
        d.getMinutes()
    )}${p(d.getSeconds())}`;
}

/** 备份文件名：序号 + 去掉路径分隔符的原名（保持可读，方便手动找回） */
function backupName(idx: number, path: string): string {
    const base = path.split("/").pop() ?? "note.md";
    return `${String(idx).padStart(3, "0")}__${base.replace(/[\\/:*?"<>|]/g, "_")}`;
}

/** 只保留最近 KEEP_BACKUPS 批 */
async function pruneBackups(app: App, pluginId: string): Promise<void> {
    const root = backupRoot(app, pluginId);
    try {
        const { folders } = await app.vault.adapter.list(root);
        const names = folders.map((f) => f.split("/").pop() ?? "").filter(Boolean).sort();
        const drop = names.slice(0, Math.max(0, names.length - KEEP_BACKUPS));
        for (const n of drop) await app.vault.adapter.rmdir(`${root}/${n}`, true);
    } catch (e) {
      /* 备份目录还不存在 / 权限问题：清理失败不影响主流程 */
      swallow('meaningless-links-scan:silent', e)
    }
}

export interface ApplyResult {
    files: number;
    count: number;
    /** 备份批次名；用户点「撤销」时用它定位 */
    stamp: string;
    /** 备份失败时不允许继续写盘 */
    error?: string;
}

/**
 * 执行修复。先整体备份，再逐文件写回；任一文件备份失败就中止（绝不裸奔改库）。
 */
export async function applyMeaninglessFixes(
    app: App,
    pluginId: string,
    issues: MlIssue[]
): Promise<ApplyResult> {
    const targets = issues.filter((i) => i.suggestion !== null);
    if (targets.length === 0) return { files: 0, count: 0, stamp: "" };

    const byPath = new Map<string, MlIssue[]>();
    for (const i of targets) {
        const arr = byPath.get(i.path);
        if (arr) arr.push(i);
        else byPath.set(i.path, [i]);
    }

    // ---- 1. 先读原文 + 备份 ----
    const stamp = stampNow();
    const dir = `${backupRoot(app, pluginId)}/${stamp}`;
    const index: BackupIndex = {
        stamp,
        createdAt: new Date().toLocaleString("zh-CN"),
        total: 0,
        files: [],
    };
    const prepared: Array<{ file: TFile; before: string; after: string; count: number }> = [];

    try {
        await app.vault.adapter.mkdir(dir);
    } catch (e) {
        return { files: 0, count: 0, stamp, error: `无法创建备份目录：${String(e)}` };
    }

    let seq = 0;
    for (const [path, list] of byPath) {
        const file = app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) continue;
        const before = await app.vault.cachedRead(file);
        // 按扫描偏移切片替换；对不上原文的处会被自动跳过
        const { text: after, count } = applyIssues(before, list);
        if (count === 0 || after === before) continue;

        const name = backupName(++seq, path);
        try {
            await app.vault.adapter.write(`${dir}/${name}`, before);
            await app.vault.adapter.write(`${dir}/${name}.after`, after);
        } catch (e) {
            return { files: 0, count: 0, stamp, error: `备份失败，已中止（未改动任何笔记）：${String(e)}` };
        }
        index.files.push({ path, backup: name, afterBackup: `${name}.after`, count });
        index.total += count;
        prepared.push({ file, before, after, count });
    }

    if (prepared.length === 0) {
        // 没有真正要改的（可能扫描后用户已手工改过）→ 清理空目录
        try {
            await app.vault.adapter.rmdir(dir, true);
        } catch (e) {
          /* ignore */
          swallow('meaningless-links-scan:silent', e)
        }
        return { files: 0, count: 0, stamp };
    }

    try {
        await app.vault.adapter.write(`${dir}/index.json`, JSON.stringify(index, null, 2));
    } catch (e) {
        return { files: 0, count: 0, stamp, error: `写入备份索引失败，已中止：${String(e)}` };
    }

    // ---- 2. 写回（vault.process 原子比对原文：备份后到落盘前用户手改过就不整篇覆盖） ----
    let files = 0;
    let count = 0;
    for (const p of prepared) {
        try {
            let wrote = false;
            await app.vault.process(p.file, (cur) => {
                if (cur !== p.before) return cur;
                wrote = true;
                return p.after;
            });
            if (!wrote) continue;
            files++;
            count += p.count;
        } catch (e) {
            console.error("[meaningless-links] 写入失败:", p.file.path, e);
        }
    }

    await pruneBackups(app, pluginId);
    return { files, count, stamp };
}

/** 读出全部备份批次（新→旧），供「撤销」下拉与设置页展示 */
export async function listBackups(app: App, pluginId: string): Promise<BackupIndex[]> {
    const root = backupRoot(app, pluginId);
    const out: BackupIndex[] = [];
    try {
        const { folders } = await app.vault.adapter.list(root);
        const names = folders.map((f) => f.split("/").pop() ?? "").filter(Boolean).sort().reverse();
        for (const n of names) {
            try {
                const raw = await app.vault.adapter.read(`${root}/${n}/index.json`);
                out.push(JSON.parse(raw) as BackupIndex);
            } catch (e) {
              /* 索引缺失/损坏的批次跳过 */
              swallow('meaningless-links-scan:silent', e)
            }
        }
    } catch (e) {
      /* 还没备份过 */
      swallow('meaningless-links-scan:silent', e)
    }
    return out;
}

export interface UndoResult {
    files: number;
    stamp: string;
    /** 实际回滚的差异块数（旧格式回退字段仍兼容） */
    reverted?: number;
    /** 因后续被用户手改/删而跳过、或无法安全重建的差异块数 */
    skipped?: number;
    error?: string;
}

/** 旧格式备份（没有 .after 文件）用扫描+切片重建清理后基准；重建失败返回 null（安全跳过，绝不退化成整篇覆盖）。 */
function rebuildAfterForLegacyBackup(path: string, before: string, app: App): string | null {
    try {
        const opts =
            app.metadataCache && typeof app.metadataCache.getFirstLinkpathDest === "function"
                ? { isResolvable: (dest: string) => !!app.metadataCache.getFirstLinkpathDest(dest, path) }
                : undefined;
        const found = scanContent(path, before, opts);
        const { text, count } = applyIssues(before, found);
        if (count === 0 || text === before) return null;
        return text;
    } catch {
        return null;
    }
}

/**
 * 撤销某一批（默认最近一批）：**逐块差异回滚**，只把本批清理改过的行片段换回原文。
 * 清理后用户新写/改动的其他内容完整保留；已经被用户再次手改的清理行跳过不动（skipped 计数）。
 * 已撤销过的批次打上 undone 标记，UI 置灰防止重复还原。
 */
export async function undoBatch(
    app: App,
    pluginId: string,
    stamp?: string
): Promise<UndoResult> {
    const list = await listBackups(app, pluginId);
    const target = stamp ? list.find((x) => x.stamp === stamp) : list.find((x) => !x.undone);
    if (!target) return { files: 0, stamp: stamp ?? "", error: "没有可撤销的批次" };
    if (target.undone) return { files: 0, stamp: target.stamp, error: "这一批已经撤销过了" };

    const dir = `${backupRoot(app, pluginId)}/${target.stamp}`;
    let files = 0;
    let reverted = 0;
    let skipped = 0;
    for (const f of target.files) {
        const file = app.vault.getAbstractFileByPath(f.path);
        if (!(file instanceof TFile)) { skipped++; continue; } // 笔记已删/改名 → 跳过，不重建
        try {
            const before = await app.vault.adapter.read(`${dir}/${f.backup}`);
            let after: string | null = null;
            if (f.afterBackup) {
                try {
                    after = await app.vault.adapter.read(`${dir}/${f.afterBackup}`);
                } catch {
                    after = rebuildAfterForLegacyBackup(f.path, before, app);
                }
            } else {
                after = rebuildAfterForLegacyBackup(f.path, before, app);
            }
            if (after === null || after === before) { skipped++; continue; }

            let changed = false;
            let fRev = 0;
            let fSkp = 0;
            await app.vault.process(file, (cur) => {
                const r = rollbackCleanupSpans(before, after as string, cur);
                fRev = r.reverted;
                fSkp = r.skipped;
                if (r.reverted > 0 && r.text !== cur) {
                    changed = true;
                    return r.text;
                }
                return cur;
            });
            if (changed) files++;
            reverted += fRev;
            skipped += fSkp;
        } catch (e) {
            console.error("[meaningless-links] 撤销失败:", f.path, e);
            skipped++;
        }
    }

    target.undone = true;
    try {
        await app.vault.adapter.write(`${dir}/index.json`, JSON.stringify(target, null, 2));
    } catch (e) {
      /* 标记失败不影响已还原的内容 */
      swallow('meaningless-links-scan:silent', e)
    }
    return { files, stamp: target.stamp, reverted, skipped };
}
