import { escapeHeadingAnchorForWikilink, unescapeHeadingAnchorFromWikilink } from "./link-escape";

/**
 * 大纲收藏的「仓库级 Markdown 备份」。
 *
 * 设计定位（与方案一致）：
 * - **只做安全网，不参与核心逻辑**：收藏的权威数据仍是 heading-bookmarks.json。
 * - 备份写成仓库根的一个 md，每条收藏一行 `[[笔记路径#标题]]`（标准 wikilink）。
 * - 好处 ①：插件卸载 / Sync 冲突清掉插件目录时，仓库里的这个 md 还在，可恢复。
 * - 好处 ②：标题被改名/删除后，Obsidian 原生渲染仍会把备份里的 `[[...]]` 标成红色断链，
 *   人工一眼可见；但插件的重复标题索引与标题链接健康度**会跳过**备份文件（isBookmarkBackupCache），
 *   否则快照里的人名/书名标题会互相"重复"、每个收藏锚点都会被当成断链刷屏。
 * - 保真度：只存 file + heading + 分组路径，恢复会丢 displayName/备注/进度等元数据，
 *   但作为"找回收藏位置"的安全网可接受；恢复后再由「收藏体检」重锚定。
 *
 * 本文件只依赖类型（type-only）导入 bookmark-store，避免与 BookmarkStore 形成运行时循环依赖。
 */
import type { CachedMetadata } from "obsidian";
import type { HeadingBookmark } from "./bookmark-store";

/** frontmatter 标记键，用于识别"这是插件自动维护的收藏备份"，避免被用户误当普通笔记 */
export const BACKUP_FILE_MARKER = "outline-bookmark-backup";

/**
 * 外部插件写在生成物上的排除标记（2026-12-07 · 三插件 V1 前置）。
 *
 * 「高亮块」的一键成文 / 成书会把产物写进工坊目录的 md，正文里带 `## 01 主题 · 首句`
 * 这类机器排出来的小标题与大量 `![[…#^id]]` 嵌入。这些标题不属于用户，却会被
 * 重复标题索引与链接体检照单全收：同一主题出现在两篇成书里就报重复，越用越吵。
 * 约定：生成物写 `hb-generated: article|book`，本插件据此跳过（与收藏备份同一套判据）。
 * 为什么不按目录名排除：工坊目录用户可改，frontmatter 跟着文件走。
 */
export const EXTERNAL_GENERATED_KEY = "hb-generated";

/**
 * 该文件的 frontmatter 是否标记为「大纲收藏备份」。
 * 用户复制出来的备份副本（大纲收藏备份-9、备份10…）都保留这个标记，一并识别。
 * 重复标题索引与标题链接健康度扫描据此跳过备份文件——快照里的标题和链接
 * 不应被当成"重复标题/失效链接"报出来。
 */
export function isPluginGeneratedCache(cache: CachedMetadata | null | undefined): boolean {
    const fm = cache?.frontmatter as Record<string, unknown> | undefined;
    if (!fm) return false;
    const backup = fm[BACKUP_FILE_MARKER];
    if (backup === true || backup === "true") return true;
    // 其它插件的生成物（高亮块成文 / 成书）：值可能是 true 或 "article"/"book"
    const generated = fm[EXTERNAL_GENERATED_KEY];
    if (generated === true || generated === "true") return true;
    return typeof generated === "string" && generated.trim() !== "";
}

/**
 * 旧名保留（2026-12-07 起语义从「收藏备份」扩为「插件生成物」）。
 * 新代码请用 isPluginGeneratedCache；这里只是为了不让外部脚本/旧补丁断掉。
 */
export const isBookmarkBackupCache = isPluginGeneratedCache;

export interface BackupEntry {
    /** 笔记的仓库相对路径（不含 .md 扩展名），如 `folder/note` */
    filePath: string;
    /** 收藏标题（显示名/原标题） */
    heading: string;
    /** 分组链（从根下第一级到父分组），用于恢复时重建文件夹结构 */
    groupPath: string[];
}

/**
 * 2026-12-07 修正：以前这里把半角 `|` 换成全角 `｜`，理由是"链接完整 + 归一化等价"。
 * 但 Obsidian 解析锚点比的是**标题原文**，全角版本在文件里不存在 → 点进去跳不到；
 * 而插件链接体检做了全/半角归一 → 这类断链永远不报。
 * 现在统一走 `\|`（与 outline-toc / 收藏复制链接同一口径），解析侧兼容历史全角备份。
 */
const escapeAnchorForWikilink = escapeHeadingAnchorForWikilink;
const unescapeAnchorFromWikilink = unescapeHeadingAnchorFromWikilink;

/** 序列化成仓库级 md（frontmatter 标记 + 分组区块 + [[链接]] 列表 + 时间戳） */
export function serializeBackup(entries: BackupEntry[]): string {
    const L: string[] = [];
    L.push("---");
    L.push(`${BACKUP_FILE_MARKER}: true`);
    L.push("---");
    L.push("");
    L.push("# 大纲收藏备份");
    L.push("");
    L.push(
        "> 本文件由「超级大纲」插件自动维护，**仅供收藏丢失时恢复使用**，不参与收藏逻辑。"
    );
    L.push(
        "> 其中 `[[笔记#标题]]` 链接变红 = 对应收藏可能已失效（标题改名/删除），可在「标题链接健康度」中查看。"
    );
    L.push("");

    // 按分组聚合（无分组用空串作为顶层 key）
    const groups = new Map<string, BackupEntry[]>();
    for (const e of entries) {
        const key = e.groupPath.join(" / ");
        const arr = groups.get(key) ?? [];
        arr.push(e);
        groups.set(key, arr);
    }

    const writeList = (list: BackupEntry[]): void => {
        for (const e of list) {
            const link = e.heading
                ? `[[${e.filePath}#${escapeAnchorForWikilink(e.heading)}]]`
                : `[[${e.filePath}]]`;
            L.push(`- ${link}`);
        }
    };

    const top = groups.get("");
    if (top && top.length) {
        writeList(top);
        L.push("");
    }
    for (const [key, list] of groups) {
        if (key === "") continue;
        L.push(`## ${key}`);
        L.push("");
        writeList(list);
        L.push("");
    }
    L.push("---");
    L.push(
        `*最后更新：${new Date().toLocaleString("zh-CN")} · 共 ${entries.length} 条收藏*`
    );
    return L.join("\n");
}

/**
 * 反向解析备份 md，还原出每条收藏的 file / heading / 分组路径。
 * 容错：忽略 frontmatter、文件主标题（# ）、分隔线（---）与非列表行。
 */
export function parseBackupMarkdown(content: string): BackupEntry[] {
    const entries: BackupEntry[] = [];
    let group: string[] = [];
    let inFrontmatter = false;
    let fmDone = false;
    /** 只有识别到「这是备份文件」标记后才收列表项——避免把普通笔记里的 [[链接]] 误当收藏恢复 */
    let sawMarker = false;

    for (const raw of content.split("\n")) {
        const line = raw.trim();
        if (!fmDone) {
            if (line === "---") {
                inFrontmatter = !inFrontmatter;
                continue;
            }
            if (inFrontmatter) {
                if (line.startsWith(`${BACKUP_FILE_MARKER}:`)) sawMarker = true;
                continue;
            }
            if (line === "") continue; // frontmatter 结束前的空行
            fmDone = true; // 首个非空非 --- 行之后，正文开始
        }

        if (!sawMarker) continue; // 非备份文件：整篇忽略，不误恢复

        if (line.startsWith("# ")) continue; // 文件主标题
        if (line.startsWith("## ")) {
            const name = line.slice(3).trim();
            group = name ? name.split(" / ") : [];
            continue;
        }
        if (line.startsWith("###")) continue;

        const m = /^[-*]\s*\[\[([^\]]+)\]\]$/.exec(line);
        if (m) {
            const target = m[1];
            const hIdx = target.indexOf("#");
            const filePart = hIdx >= 0 ? target.slice(0, hIdx) : target;
            const heading = hIdx >= 0 ? target.slice(hIdx + 1) : "";
            entries.push({
                filePath: filePart,
                heading: unescapeAnchorFromWikilink(heading.replace(/\]\]$/, "")),
                groupPath: [...group],
            });
        }
    }
    return entries;
}
