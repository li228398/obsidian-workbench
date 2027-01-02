/**
 * 从 Obsidian 原生「书签」导入大纲收藏（从 legacy 03 bookmark-import.ts 迁回，2027-01-02）。
 *
 * 纯增量叠加：原生文件夹 → 收藏分组（保留层级，cache 去重），heading → 按
 * (filePath + headingPath) 在未过滤大纲里精确定位后收藏，file → 收藏该文件首个 H1。
 * 去重交给 BookmarkStore.addBookmark，绝不删除任何已有收藏。
 */
import {
  buildAncestorChain,
  buildContentFingerprint,
  computeOccurrence,
  type BookmarkStore,
} from "./ports/03/bookmark-store.ts";
import type { HeadingIndex } from "./ports/03/heading-index.ts";
import type { HeadingInfo } from "./ports/03/types.ts";

interface NativeBookmarkItem {
  type?: string;
  title?: string;
  path?: string;
  headingPath?: string[];
  items?: NativeBookmarkItem[];
}

export interface NativeBookmarkImportHost {
  store: BookmarkStore;
  headingIndex: HeadingIndex;
  configDir: string;
  readConfigFile(path: string): Promise<string>;
  wordCountMode?: "chinese" | "english";
}

export interface NativeBookmarkImportResult {
  ok: boolean;
  message: string;
  added: number;
  duplicate: number;
  notFound: number;
}

/** 校验并取出原生书签 items 数组；失败返回 null */
export function parseNativeBookmarkJson(raw: string): NativeBookmarkItem[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const items = (parsed as { items?: unknown }).items;
  return Array.isArray(items) ? (items as NativeBookmarkItem[]) : null;
}

/** 根据原生 heading 项的 path + headingPath 在未过滤大纲里定位标题 */
export function resolveNativeHeading(
  headingIndex: Pick<HeadingIndex, "getFileHeadingsUnfiltered" | "getFileHeadingsLiteUnfiltered" | "computeCoreTitle">,
  item: NativeBookmarkItem,
): HeadingInfo | null {
  const filePath = item.path;
  const headingPath = item.headingPath;
  if (!filePath || !headingPath || headingPath.length === 0) return null;

  const fileHeadings = headingIndex.getFileHeadingsUnfiltered(filePath);
  if (fileHeadings.length === 0) return null;

  const coreOf = (t: string): string => headingIndex.computeCoreTitle(t);
  const targetCore = coreOf(headingPath[headingPath.length - 1] ?? "");
  if (!targetCore) return null;
  const ancestors = headingPath.slice(0, -1).map(coreOf);

  const candidates = fileHeadings.filter((h) => h.coreTitle === targetCore);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  // 多个同名标题：用祖先链消歧（与索引 ancestorTitles 对齐）
  if (ancestors.length > 0) {
    const lite = headingIndex.getFileHeadingsLiteUnfiltered(filePath);
    const matched = candidates.filter((h) => {
      const anc = buildAncestorChain(lite, h.position.startLine).map(coreOf);
      return sameArray(anc, ancestors);
    });
    if (matched.length === 1) return matched[0];
  }
  // 兜底：取第一个同名（导入宁多收不漏收）
  return candidates[0];
}

/** 文件书签 → 该文件首个 H1 */
export function resolveNativeFileH1(
  headingIndex: Pick<HeadingIndex, "getFileHeadingsUnfiltered">,
  path?: string,
): HeadingInfo | null {
  if (!path) return null;
  const fileHeadings = headingIndex.getFileHeadingsUnfiltered(path);
  if (fileHeadings.length === 0) return null;
  return fileHeadings.find((h) => h.level === 1) ?? null;
}

export async function runNativeBookmarkImport(
  host: NativeBookmarkImportHost,
): Promise<NativeBookmarkImportResult> {
  const jsonPath = `${host.configDir}/bookmarks.json`;
  let raw: string;
  try {
    raw = await host.readConfigFile(jsonPath);
  } catch {
    return {
      ok: false,
      message: "未找到 Obsidian 书签文件（.obsidian/bookmarks.json）",
      added: 0,
      duplicate: 0,
      notFound: 0,
    };
  }

  const items = parseNativeBookmarkJson(raw);
  if (!items) {
    return {
      ok: false,
      message: "书签文件格式无法识别（需要合法 JSON 且包含 items 数组），导入中止",
      added: 0,
      duplicate: 0,
      notFound: 0,
    };
  }

  const stats = { added: 0, duplicate: 0, notFound: 0 };
  const groupCache = new Map<string, string>();

  const addHeading = async (info: HeadingInfo, parentGroupId?: string): Promise<void> => {
    const lite = host.headingIndex.getFileHeadingsLiteUnfiltered(info.filePath);
    const startLine = info.position.startLine;
    const fpInput = await host.store.collectFingerprintInput(info.filePath, startLine, info.level);
    const contentFingerprint = buildContentFingerprint(fpInput.subHeadings, fpInput.bodyHead);
    const wordCount = await host.store.computeWordCount(
      info.filePath,
      startLine,
      info.level,
      host.wordCountMode ?? "chinese",
    );
    const res = host.store.addBookmark(
      {
        filePath: info.filePath,
        title: info.original,
        coreTitle: info.coreTitle,
        level: info.level,
        line: startLine,
        ancestorTitles: buildAncestorChain(lite, startLine),
        contentFingerprint,
        occurrence: computeOccurrence(lite, info.coreTitle, startLine),
        wordCount,
      },
      parentGroupId,
    );
    if (res.ok) stats.added++;
    else if (res.reason === "duplicate") stats.duplicate++;
    else stats.notFound++;
  };

  const walk = async (
    list: NativeBookmarkItem[],
    parentGroupId?: string,
    folderKey = "",
  ): Promise<void> => {
    for (const item of list) {
      if (item.type === "folder") {
        const title = item.title ?? "未命名文件夹";
        const key = folderKey ? `${folderKey}/${title}` : title;
        let gid = groupCache.get(key);
        if (!gid) {
          const g = host.store.createGroup(title, parentGroupId);
          if (g) {
            gid = g.id;
            groupCache.set(key, g.id);
          }
        }
        if (item.items && gid) await walk(item.items, gid, key);
      } else if (item.type === "heading") {
        const info = resolveNativeHeading(host.headingIndex, item);
        if (!info) {
          stats.notFound++;
          continue;
        }
        await addHeading(info, parentGroupId);
      } else if (item.type === "file") {
        const info = resolveNativeFileH1(host.headingIndex, item.path);
        if (!info) {
          stats.notFound++;
          continue;
        }
        await addHeading(info, parentGroupId);
      }
      // search / graph 等其它类型：跳过
    }
  };

  await walk(items);
  if (stats.added > 0) host.store.notifyChange();
  return {
    ok: true,
    message:
      `导入完成：新增 ${stats.added} 条，跳过重复 ${stats.duplicate} 条` +
      (stats.notFound > 0 ? `，未在库中定位到 ${stats.notFound} 条` : ""),
    ...stats,
  };
}

function sameArray(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
