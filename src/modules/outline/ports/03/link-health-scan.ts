/**
 * 标题链接健康度：扫描全库 `[[笔记#标题]]` 链接，找出对不上目标标题的锚点，并可批量改写。
 *
 * 取数方式：用 `metadataCache` 已解析好的 `links` / `embeds`，
 * ⚠️ 不用正则全文扫链接——既避免 ReDoS，又能拿到准确的 `original` 原文用于改写。
 *
 * 边界：
 * - 只管**带标题锚点**的链接（`[[x#y]]`）。纯文件链接失效是 Obsidian 自己会提示的事，不管。
 * - 块引用 `[[x#^abc]]` 不参与（那是块 ID，不是标题）。
 * - 只做「锚点文本替换」，不碰文件路径、别名和嵌入标记。
 *
 * 本文件负责「扫描 + 应用」这类需要 obsidian 运行时的逻辑；判定规则在 link-health.ts（纯函数）；
 * UI 在 link-health-view.ts（侧边栏视图）。拆开是为了让单测只打包 pure 的 link-health.ts。
 */
import type { App } from "obsidian";
import { TFile } from "obsidian";
import { isPluginGeneratedCache } from "./backup-md";
import {
    type HeadingLite,
    type AnchorMatch,
    matchHeadingAnchor,
    rewriteLinkAnchor,
} from "./link-health";

export interface LinkIssue {
    /** 链接所在的源文件 */
    sourcePath: string;
    /** 链接所在行（0 基） */
    line: number;
    /** 链接原文（含 [[]]，嵌入含 !） */
    original: string;
    /** `#` 之前的部分 */
    linkpath: string;
    /** `#` 之后的标题锚点 */
    anchor: string;
    targetPath: string;
    status: "renamed" | "ambiguous" | "lost";
    candidates: HeadingLite[];
    /** 人话判定理由（OD-10）：命中哪条规则、关键数字是多少，供用户自己复核 */
    reason: string;
    /** 用户（或自动）选定的新标题；null = 不修复 */
    chosen: string | null;
}

export interface ScanResult {
    issues: LinkIssue[];
    /** 扫描的笔记数 */
    fileCount: number;
    /** 带标题锚点的链接总数 */
    anchorLinkCount: number;
}

/**
 * 解析一个 linkpath 可能指向的所有目标笔记。
 * 首选 `getFirstLinkpathDest` 的结果排第一，再用 `getLinkpathDestinationsInfo`（若可用）
 * 把同名/别名笔记都补进候选。这样首选目标没匹配上时还能尝试其它篇，避免误报。
 */
function resolveDestinations(
    app: App,
    linkpath: string,
    sourcePath: string,
    primary: TFile
): TFile[] {
    const out: TFile[] = [primary];
    if (!linkpath) return out;
    const info = (app.metadataCache as unknown as {
        getLinkpathDestinationsInfo?: (
            p: string,
            src: string
        ) => Array<{ destination?: unknown }>;
    }).getLinkpathDestinationsInfo?.(linkpath, sourcePath);
    if (Array.isArray(info)) {
        for (const it of info) {
            const d = it?.destination;
            if (d instanceof TFile && !out.some((o) => o.path === d.path)) out.push(d);
        }
    }
    return out;
}

/**
 * 扫描全库标题链接。
 * @param threshold 疑似改名的相似度门槛（传插件设置的 similarityThreshold）
 */
export function scanHeadingLinks(app: App, threshold?: number): ScanResult {
    const files = app.vault.getMarkdownFiles();
    const issues: LinkIssue[] = [];
    // 目标笔记的标题表按路径缓存：同一篇被多次引用时只读一次
    const headingCache = new Map<string, HeadingLite[]>();
    let anchorLinkCount = 0;

    for (const file of files) {
        const cache = app.metadataCache.getFileCache(file);
        // 收藏备份 md（含用户复制出来的 -9/10 等副本，frontmatter 都带 outline-bookmark-backup）
        // 里的 [[笔记#标题]] 是收藏快照，不参与失效检测——否则每个收藏锚点都会被当成断链刷屏。
        if (isPluginGeneratedCache(cache)) continue;
        const links = [...(cache?.links ?? []), ...(cache?.embeds ?? [])];

        for (const l of links) {
            const raw = l.link ?? "";
            const hashAt = raw.indexOf("#");
            if (hashAt < 0) continue;

            const anchor = raw.slice(hashAt + 1);
            // 空锚点 / 块引用（#^xxx）不是标题锚点
            if (!anchor || anchor.startsWith("^")) continue;
            anchorLinkCount++;

            // ⚠️ 同文件链接 `[[#标题]]` 的 link 以 # 开头（hashAt === 0、linkpath 为空），
            // 此时目标就是所在文件本身。不能写成 `hashAt <= 0 continue`，否则本笔记内的
            // 目录/引用全都被漏掉——那恰恰是最常见的一类标题链接。
            const linkpath = hashAt > 0 ? raw.slice(0, hashAt) : "";
            const primary = linkpath
                ? app.metadataCache.getFirstLinkpathDest(linkpath, file.path)
                : file;
            // 目标文件都不存在 → 那是文件链接问题，不是标题锚点问题，交给 Obsidian 自己提示
            if (!primary) continue;

            // 解析到首选目标后，先匹配；匹配不上时再尝试其它同 linkpath 的笔记
            // （同名/别名笔记容易让 getFirstLinkpathDest 选错一篇，进而误报 lost）。
            const dests = resolveDestinations(app, linkpath, file.path, primary);
            let m: AnchorMatch = {
                status: "lost",
                candidates: [],
                reason: "没有可解析到的候选目标笔记",
            };
            let targetPath = primary.path;
            for (const d of dests) {
                let heads = headingCache.get(d.path);
                if (!heads) {
                    heads = (app.metadataCache.getFileCache(d)?.headings ?? []).map((h) => ({
                        heading: h.heading,
                        level: h.level,
                        line: h.position.start.line,
                    }));
                    headingCache.set(d.path, heads);
                }
                const mm = matchHeadingAnchor(anchor, heads, { threshold });
                if (mm.status === "ok") {
                    m = mm;
                    targetPath = d.path;
                    break;
                }
                // 没命中 ok 时，记录第一个"非 lost"的判定（优先 renamed 胜过 ambiguous）
                if (m.status === "lost" && mm.status !== "lost") {
                    m = mm;
                    targetPath = d.path;
                } else if (m.status === "ambiguous" && mm.status === "renamed") {
                    m = mm;
                    targetPath = d.path;
                }
            }

            if (m.status === "ok") continue;

            const original = l.original ?? `[[${raw}]]`;
            issues.push({
                sourcePath: file.path,
                line: l.position?.start?.line ?? 0,
                original,
                linkpath,
                anchor,
                targetPath,
                status: m.status,
                candidates: m.candidates,
                reason: m.reason,
                // renamed 有唯一候选 → 默认勾上待修复；ambiguous 必须人工选，默认不修
                chosen: m.status === "renamed" ? m.candidates[0]?.heading ?? null : null,
            });
        }
    }

    return { issues, fileCount: files.length, anchorLinkCount };
}

/**
 * 重命名标题时，把全库指向它的 `[[…#旧标题]]` 链接锚点同步改成新标题。
 *
 * 与「改名命令」配合：改名命令在改写标题行的同一步调用本函数，使一次改名 =
 * 收藏 + 链接原子级同步（见 main.ts renameBookmarkHeading）。
 *
 * 守卫：仅当目标文件内旧标题**唯一**（count === 1）才自动改写。
 * 否则链接指向不明（同名标题有多处），放弃自动改写，交给 link-health 人工判定，
 * 杜绝把指向"另一处同名标题"的链接也改掉。
 * 同文件链接 `[[#旧标题]]` 也一并更新（linkpath 为空 → 目标即所在文件）。
 */
export async function rewriteLinksToHeading(
    app: App,
    targetPath: string,
    oldTitle: string,
    newTitle: string,
    opts?: { skipUniqueGuard?: boolean }
): Promise<{ files: number; count: number }> {
    if (!oldTitle || !newTitle || oldTitle === newTitle) return { files: 0, count: 0 };
    const targetFile = app.vault.getAbstractFileByPath(targetPath);
    if (!(targetFile instanceof TFile)) return { files: 0, count: 0 };

    // 唯一性守卫：旧标题在目标文件出现多次 → 链接指向不明，放弃自动改写。
    // ⚠️ 标题改名自动同步（heading-relink）必须传 skipUniqueGuard：metadataCache.changed
    // 是在**落盘之后**触发的，那时旧标题已经不存在，守卫会 100% 失败（永远不改）。
    if (!opts?.skipUniqueGuard) {
        const targetHeadings = (app.metadataCache.getFileCache(targetFile)?.headings ?? [])
            .map((h) => (h.heading ?? "").trim());
        if (targetHeadings.filter((t) => t === oldTitle.trim()).length !== 1) {
            return { files: 0, count: 0 };
        }
    }

    return applyLinkFixes(app, collectHeadingLinks(app, targetPath, oldTitle, newTitle));
}

/**
 * 收集「指向 targetPath#oldTitle」的全部锚点链接，**不写盘**。
 * 用于改写前的计数与预览（标题改名自动同步要先把"N 处引用"告诉用户再动手）。
 */
export function collectHeadingLinks(
    app: App,
    targetPath: string,
    oldTitle: string,
    newTitle: string
): LinkIssue[] {
    const oldTrim = oldTitle.trim();
    const fixes: LinkIssue[] = [];
    for (const file of app.vault.getMarkdownFiles()) {
        const cache = app.metadataCache.getFileCache(file);
        if (isPluginGeneratedCache(cache)) continue; // 备份快照不碰
        const links = [...(cache?.links ?? []), ...(cache?.embeds ?? [])];
        for (const l of links) {
            const raw = l.link ?? "";
            const hashAt = raw.indexOf("#");
            if (hashAt < 0) continue;
            const anchor = raw.slice(hashAt + 1);
            if (!anchor || anchor.startsWith("^")) continue; // 块引用不参与
            if (anchor.trim() !== oldTrim) continue;
            const linkpath = hashAt > 0 ? raw.slice(0, hashAt) : "";
            const target = linkpath
                ? app.metadataCache.getFirstLinkpathDest(linkpath, file.path)
                : file; // 同文件链接
            if (!target || target.path !== targetPath) continue;
            fixes.push({
                sourcePath: file.path,
                line: l.position?.start?.line ?? 0,
                original: l.original ?? `[[${raw}]]`,
                linkpath,
                anchor,
                targetPath,
                status: "renamed",
                candidates: [],
                reason: "标题改名同步：这是计划内的改写，不是断链",
                chosen: newTitle,
            });
        }
    }
    return fixes;
}

/**
 * 应用修复：把每条 issue 的锚点替换成 chosen。
 * 按「链接原文」做整串替换（而非按行号偏移），避免多处偏移计算出错；
 * 同一文件内多处相同链接会一起被修好。
 */
export async function applyLinkFixes(
    app: App,
    issues: LinkIssue[]
): Promise<{ files: number; count: number }> {
    const byFile = new Map<string, LinkIssue[]>();
    for (const i of issues) {
        if (!i.chosen) continue;
        const list = byFile.get(i.sourcePath);
        if (list) list.push(i);
        else byFile.set(i.sourcePath, [i]);
    }

    let files = 0;
    let count = 0;
    for (const [path, list] of byFile) {
        const file = app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) continue;

        // 2026-11-20 审计 O3：旧实现 `content.split(original).join(next)` 会改掉
        // 全文件里所有相同文本（含代码块字面量）。改为只改 LinkIssue 记录的那一行的第一处。
        let changedHere = 0;
        await app.vault.process(file, (current) => {
        	const lines = current.split("\n");
        	const byLine = new Map<number, string>();
        	changedHere = 0;
        	for (const issue of list) {
        		if (!issue.chosen) continue;
        		const ln = issue.line;
        		if (!Number.isInteger(ln) || ln < 0 || ln >= lines.length) continue;
        		const base = byLine.get(ln) ?? lines[ln];
        		if (!base.includes(issue.original)) continue;
        		const next = rewriteLinkAnchor(issue.original, issue.anchor, issue.chosen);
        		if (!next || next === issue.original) continue;
        		const at = base.indexOf(issue.original);
        		byLine.set(ln, base.slice(0, at) + next + base.slice(at + issue.original.length));
        		changedHere++;
        	}
        	if (!byLine.size) return current;
        	for (const [ln, text] of byLine) lines[ln] = text;
        	return lines.join("\n");
        });
        if (changedHere > 0) {
        	count += changedHere;
        	files++;
        }
    }
    return { files, count };
}
