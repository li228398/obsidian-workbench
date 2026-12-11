import { Notice } from "obsidian";
import { HeadingInfo } from "./types";
import { normalize, cleanTitle } from "./utils";
import { buildAncestorChain } from "./bookmark-store";

/**
 * 从 Obsidian 原生「书签」导入大纲收藏（P4）。
 *
 * 原生 bookmarks.json 结构（节选）：
 *   { "items": [
 *       { "type": "file",     "title": "...", "path": "folder/note.md" },
 *       { "type": "folder",   "title": "...", "items": [ ... ] },
 *       { "type": "heading",  "title": "...", "path": "note.md", "headingPath": ["H1","H2","目标"] },
 *       { "type": "search" | "graph" | ... }   // 跳过
 *   ] }
 *
 * 处理原则：
 *  - **先诊断格式**：文件不存在 / 不是 {items:[...]} → 明确提示，绝不静默失败。
 *  - 文件夹 → 映射成我们的收藏分组（保留层级），用 cache 避免重复创建同名分组。
 *  - heading → 利用索引按 (filePath + headingPath) 精确定位到 HeadingInfo 再收藏。
 *  - file → 收藏该文件的首个 H1（没有 H1 则跳过）。
 *  - 去重交给 store.addBookmark（同锚点自动拒），统计 imported / duplicate / notFound。
 *  - **绝不自动删除任何原有收藏**，导入是纯增量叠加。
 */
interface NativeBookmarkItem {
    type?: string;
    title?: string;
    path?: string;
    headingPath?: string[];
    items?: NativeBookmarkItem[];
}

export async function importFromNativeBookmarks(plugin: any): Promise<void> {
    if (!plugin?.settings?.bookmarksEnabled) {
        new Notice("请先在设置中开启「大纲收藏」");
        return;
    }
    const configDir: string = plugin.app.vault.configDir || ".obsidian";
    const jsonPath = `${configDir}/bookmarks.json`;

    let raw: string;
    try {
        raw = await plugin.app.vault.adapter.read(jsonPath);
    } catch {
        new Notice("未找到 Obsidian 书签文件（.obsidian/bookmarks.json）");
        return;
    }

    let parsed: { items?: NativeBookmarkItem[] };
    try {
        parsed = JSON.parse(raw);
    } catch {
        new Notice("书签文件不是合法 JSON，无法导入");
        return;
    }
    if (!parsed || !Array.isArray(parsed.items)) {
        new Notice("书签格式无法识别（缺少 items 数组），导入中止");
        return;
    }

    const stats = { added: 0, duplicate: 0, notFound: 0 };
    const groupCache = new Map<string, string>(); // 原生文件夹路径 -> 我们的 groupId

    const walk = async (items: NativeBookmarkItem[], parentGroupId?: string, folderKey = ""): Promise<void> => {
        for (const item of items) {
            const type = item.type;
            if (type === "folder") {
                const title = item.title ?? "未命名文件夹";
                const key = folderKey ? `${folderKey}/${title}` : title;
                let gid = groupCache.get(key);
                if (!gid) {
                    const g = plugin.bookmarkStore.createGroup(title, parentGroupId);
                    if (g) {
                        gid = g.id;
                        groupCache.set(key, g.id);
                    }
                }
                if (item.items && gid) await walk(item.items, gid, key);
            } else if (type === "heading") {
                const info = resolveHeading(plugin, item);
                if (!info) { stats.notFound++; continue; }
                const r = await plugin.addBookmarkForHeading(info, parentGroupId);
                if (r === "added") stats.added++;
                else if (r === "duplicate") stats.duplicate++;
                else stats.notFound++;
            } else if (type === "file") {
                const info = resolveFileH1(plugin, item.path);
                if (!info) { stats.notFound++; continue; }
                const r = await plugin.addBookmarkForHeading(info, parentGroupId);
                if (r === "added") stats.added++;
                else if (r === "duplicate") stats.duplicate++;
                else stats.notFound++;
            }
            // search / graph 等类型：跳过
        }
    };

    await walk(parsed.items);

    if (stats.added > 0 || stats.duplicate > 0 || stats.notFound > 0) {
        plugin.bookmarkStore.notifyChange();
    }
    new Notice(
        `导入完成：新增 ${stats.added} 条，跳过重复 ${stats.duplicate} 条` +
        (stats.notFound > 0 ? `，未在库中定位到 ${stats.notFound} 条` : "")
    );
}

/** 把显示标题转成与索引一致的 coreTitle（enableAutoClean 时同样做清洗） */
function coreOf(title: string, settings: any): string {
    const n = normalize(title);
    if (!n) return "";
    return settings?.enableAutoClean ? cleanTitle(n, settings.cleanSeparators) : n;
}

/** 根据原生 heading 项的 path + headingPath 在索引里精确定位 HeadingInfo */
function resolveHeading(plugin: any, item: NativeBookmarkItem): HeadingInfo | null {
    const filePath = item.path;
    const headingPath = item.headingPath;
    if (!filePath || !headingPath || headingPath.length === 0) return null;

    // 用【未过滤】大纲：原生书签可能指向 H4+ 标题，过滤口径会定位不到
    const fileHeadings: HeadingInfo[] =
        plugin.headingIndex.getFileHeadingsUnfiltered?.(filePath) ??
        plugin.headingIndex.getFileHeadings(filePath);
    if (!fileHeadings || fileHeadings.length === 0) return null;

    const settings = plugin.settings;
    const targetCore = coreOf(headingPath[headingPath.length - 1], settings);
    const ancestors = headingPath.slice(0, -1).map((t) => coreOf(t, settings));
    if (!targetCore) return null;

    const candidates = fileHeadings.filter((h) => h.coreTitle === targetCore);
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];

    // 多个同名标题：用祖先链消歧（与索引 ancestorTitles 对齐）
    if (ancestors.length > 0) {
        const lite = fileHeadings.map((h) => ({
            level: h.level,
            original: h.original,
            coreTitle: h.coreTitle,
            position: { startLine: h.position.startLine },
        }));
        const matched = candidates.filter((h) => {
            const anc = buildAncestorChain(lite, h.position.startLine).map((a) => coreOf(a, settings));
            return sameArray(anc, ancestors);
        });
        if (matched.length === 1) return matched[0];
    }
    // 兜底：取第一个同名（lenient，导入宁可多收不可漏收）
    return candidates[0];
}

/** 文件书签 → 取该文件首个 H1 */
function resolveFileH1(plugin: any, path?: string): HeadingInfo | null {
    if (!path) return null;
    const fileHeadings: HeadingInfo[] =
        plugin.headingIndex.getFileHeadingsUnfiltered?.(path) ??
        plugin.headingIndex.getFileHeadings(path);
    if (!fileHeadings || fileHeadings.length === 0) return null;
    return fileHeadings.find((h) => h.level === 1) ?? null;
}

function sameArray(a: string[], b: string[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}
