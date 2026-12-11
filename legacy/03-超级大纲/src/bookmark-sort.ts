import type { BookmarkNode, HeadingBookmark } from "./bookmark-store";
import { isGroup } from "./bookmark-store";

export type BookmarkSortKey = "time" | "title" | "words";
export type BookmarkSortDir = "asc" | "desc";

/**
 * 书签排序纯函数（BUG-02 修复，2026-11-28）。
 * 原实现 `(b-a)*dir` 在 desc（dir=-1）下变成 `a-b`，时间/字数都反了。
 * 正确写法：`dir * (a-b)` → asc 得 a-b，desc 得 b-a。
 * 文件夹永远排前面并按名称升序（容器跟着条目倒序会让目录看起来乱序）。
 */
export function sortBookmarkNodes(
    nodes: BookmarkNode[],
    sortBy: BookmarkSortKey,
    sortDir: BookmarkSortDir,
): BookmarkNode[] {
    const groups = nodes.filter(isGroup);
    const items = nodes.filter((n) => !isGroup(n)) as HeadingBookmark[];
    const dir = sortDir === "asc" ? 1 : -1;
    const byKey = (a: HeadingBookmark, b: HeadingBookmark) => {
        if (sortBy === "title") {
            return (a.displayName || a.title).localeCompare(b.displayName || b.title, "zh-CN") * dir;
        }
        if (sortBy === "words") return dir * (a.wordCount - b.wordCount);
        return dir * (a.createdAt - b.createdAt);
    };
    items.sort(byKey);
    groups.sort((a, b) => a.title.localeCompare(b.title, "zh-CN"));
    return [...groups, ...items];
}

/**
 * 书签筛选纯函数（BUG-07 修复，2026-11-28）。
 * 原实现在文件夹标题命中但子项无一命中时塞回全量子项，看似筛选实则全显。
 * 现在留空组，由 UI 提示「无匹配子项」。
 */
export function filterBookmarkNodes(nodes: BookmarkNode[], filter: string): BookmarkNode[] {
    if (!filter) return [...nodes];
    const q = filter.toLowerCase();
    const matches = (text: string) => text.toLowerCase().includes(q);
    const matchesBookmark = (bm: HeadingBookmark) =>
        matches(bm.title) || matches(bm.displayName ?? "") || matches(bm.note) ||
        matches(bm.filePath) || matches(bm.originalTitle);
    const out: BookmarkNode[] = [];
    for (const n of nodes) {
        if (isGroup(n)) {
            const kids = filterBookmarkNodes(n.children, filter);
            if (kids.length > 0 || matches(n.title)) {
                out.push({ ...n, children: kids });
            }
        } else if (matchesBookmark(n)) {
            out.push(n);
        }
    }
    return out;
}
