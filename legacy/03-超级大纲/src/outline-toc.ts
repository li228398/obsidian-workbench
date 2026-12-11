import { escapeHeadingAnchorForWikilink } from "./link-escape";
/**
 * 大纲目录（TOC）：在笔记顶部插入 / 更新 / 删除一份「带层级缩进、可点击跳转」的目录。
 *
 * 设计要点（改动前请先读，避免踩回老坑）：
 * - 数据源用 `app.metadataCache.getFileCache(file).headings`——Obsidian 自己解析好的缓存，
 *   天然含 H1~H6、零额外索引成本。
 *   ⚠️ **不要**改用 `headingIndex.getAllHeadings()` / `getFileHeadings()`：那是「重复检测口径」，
 *   受 min/maxHeadingLevel（默认 H1~H3）、minTitleLength（默认 5 字）、排除/忽略规则过滤，
 *   拿来生成目录会漏掉 H4+ 与短标题。
 * - 目录区域用一对 HTML 注释标记界定（阅读模式不可见、不参与渲染），「更新」时整块替换，
 *   不会误伤正文；标记缺失 = 视为没有目录，走插入分支。
 * - 缩进相对「本次收录的最浅层级」计算：一篇只有 H2/H3 的笔记，目录不会整体空两格。
 * - 写文件走 `cachedRead` + `modify`：⚠️ 不用 `vault.process`，它要求 Obsidian 1.1.0+，
 *   而本插件 `manifest.json` 的 minAppVersion 仍是 1.0.0。
 */
// ⚠️ 必须是 `import type`：这两个只作类型使用，写成值导入会让单测（Node 环境、无 obsidian
// 运行时）在加载本模块时直接报错。
import type { App, TFile } from "obsidian";

/** 目录块开始 / 结束标记 */
export const TOC_START = "<!-- 大纲目录 开始 -->";
export const TOC_END = "<!-- 大纲目录 结束 -->";

/** 目录操作结果：mode 用于给用户不同的反馈文案，count 是目录条目数 */
export interface TocResult {
    mode: "inserted" | "updated" | "unchanged";
    count: number;
}

/**
 * wikilink 目标转义。
 * `|` 在 `[[#标题|别名]]` 里是别名分隔符，标题里出现必须转义，否则后半段会被当成别名吞掉。
 * `]` 只有连续两个才会提前闭合链接（"a]b" 不会），故不处理，避免过度转义导致显示异常。
 */
function escapeWikilinkTarget(text: string): string {
    return escapeHeadingAnchorForWikilink(text);
}

/**
 * 生成目录条目行。
 * @param headings Obsidian 的 HeadingCache 列表（level 1~6）
 * @param maxLevel 收录的最深层级（1~6），超出部分忽略
 */
export function buildTocLines(
    headings: Array<{ heading: string; level: number }>,
    maxLevel: number
): string[] {
    const clamped = Math.min(6, Math.max(1, Math.floor(maxLevel) || 1));
    const included = headings.filter((h) => h.level >= 1 && h.level <= clamped);
    if (included.length === 0) return [];

    // 以最浅层级为基准，缩进相对计算
    let base = 6;
    for (const h of included) if (h.level < base) base = h.level;

    const lines: string[] = [];
    for (const h of included) {
        const text = (h.heading ?? "").trim();
        if (!text) continue;
        const indent = "  ".repeat(Math.max(0, h.level - base));
        lines.push(`${indent}- [[#${escapeWikilinkTarget(text)}]]`);
    }
    return lines;
}

/** 生成含标记的完整目录块；没有任何可用标题时返回 null（调用方应提示而非写入空块）。 */
export function buildTocBlock(
    headings: Array<{ heading: string; level: number }>,
    maxLevel: number
): string | null {
    const lines = buildTocLines(headings, maxLevel);
    if (lines.length === 0) return null;
    return [TOC_START, ...lines, TOC_END].join("\n");
}

/** 定位已有目录块（含标记）在全文中的区间；不存在或标记不完整时返回 null。 */
export function findTocRange(content: string): { start: number; end: number } | null {
    const start = content.indexOf(TOC_START);
    if (start < 0) return null;
    const endMarkerAt = content.indexOf(TOC_END, start);
    // 只有开始标记（被手工删了一半）→ 视为没有目录，交给插入分支，避免把正文吃到块里
    if (endMarkerAt < 0) return null;
    return { start, end: endMarkerAt + TOC_END.length };
}

/** 文档是否已有目录块 */
export function hasToc(content: string): boolean {
    return findTocRange(content) !== null;
}

/**
 * 返回 YAML frontmatter 结束后的插入位置（没有 frontmatter 则返回 0）。
 * 目录必须插在 frontmatter 之后，否则 frontmatter 会被破坏、元数据全部失效。
 */
export function frontmatterEnd(content: string): number {
    if (!content.startsWith("---")) return 0;
    const firstNewline = content.indexOf("\n");
    if (firstNewline < 0) return 0;

    let cursor = firstNewline + 1;
    for (let guard = 0; guard < 200; guard++) {
        const next = content.indexOf("\n", cursor);
        const line = (next < 0 ? content.slice(cursor) : content.slice(cursor, next)).trim();
        if (line === "---" || line === "...") {
            return next < 0 ? content.length : next + 1;
        }
        if (next < 0) return 0; // 只有开头没有收尾 → 不是合法 frontmatter
        cursor = next + 1;
    }
    return 0;
}

/**
 * 插入或更新目录：已有目录块则整块替换（改名后「更新」走这条），否则插到 frontmatter 之后。
 * @returns mode=inserted/updated 表示已写入；unchanged 表示没有可生成目录的标题（未改动文件）
 */
export async function insertOrUpdateToc(
    app: App,
    file: TFile,
    maxLevel: number
): Promise<TocResult> {
    const headings = app.metadataCache.getFileCache(file)?.headings ?? [];
    const block = buildTocBlock(headings, maxLevel);
    if (!block) return { mode: "unchanged", count: 0 };

    const content = await app.vault.cachedRead(file);
    const range = findTocRange(content);
    const count = block.split("\n").length - 2;

    if (range) {
        const next = content.slice(0, range.start) + block + content.slice(range.end);
        if (next === content) return { mode: "updated", count };
        await app.vault.modify(file, next);
        return { mode: "updated", count };
    }

    const at = frontmatterEnd(content);
    const before = content.slice(0, at);
    // 正文开头的空行统一交给本函数补，避免目录与正文之间出现两三个空行
    const after = content.slice(at).replace(/^\n+/, "");
    const head = before === "" || before.endsWith("\n") ? before : `${before}\n`;
    await app.vault.modify(file, `${head}${block}\n\n${after}`);
    return { mode: "inserted", count };
}

/** 删除已有目录块。@returns 是否真的删掉了（本来就没有目录则返回 false） */
export async function removeToc(app: App, file: TFile): Promise<boolean> {
    const content = await app.vault.cachedRead(file);
    const range = findTocRange(content);
    if (!range) return false;

    const before = content.slice(0, range.start);
    const after = content.slice(range.end).replace(/^\n+/, "");
    // 目录被夹在正文中间（非插在 frontmatter 后的常规情形）时补回一个换行，防止两行粘连
    const glue = before.length > 0 && !before.endsWith("\n") && after.length > 0 ? "\n" : "";
    await app.vault.modify(file, before + glue + after);
    return true;
}
