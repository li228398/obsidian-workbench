/**
 * 大纲收藏 → 高亮块镜像的只读投影（v2.3）
 *
 * 为什么放模块根而不是 ports/03：bookmark-store 运行时依赖 obsidian，这里只吃它的
 * 纯数据树（BookmarkNode），不碰 App / 文件系统，单测与装配根都能直接用。
 * 产出与 knowledge 的 SnapshotOutlineBookmark 结构对齐，只输出元数据，不带正文。
 */

export interface OutlineMirrorBookmark {
  id: string
  filePath: string
  fileName: string
  title: string
  displayName?: string
  groupPath: string[]
  level: number
  /** 同文件同 coreTitle 的第几次出现（供备份回导精确定位重复标题） */
  occurrence?: number
  /** 祖先标题链（自外向内，供备份回导在标题移动后仍能匹配） */
  ancestorTitles?: string[]
  readState: "unread" | "reading" | "done"
  progress?: number
  note?: string
  status: string
  wordCount?: number
  updatedAt: number
}

interface OutlineNodeLike {
  type?: string
  id?: unknown
  title?: unknown
  children?: unknown
  filePath?: unknown
  displayName?: unknown
  level?: unknown
  occurrence?: unknown
  ancestorTitles?: unknown
  readState?: unknown
  progress?: unknown
  note?: unknown
  status?: unknown
  wordCount?: unknown
  wordCountNow?: unknown
  updatedAt?: unknown
}

function toReadState(value: unknown): "unread" | "reading" | "done" {
  return value === "reading" || value === "done" || value === "unread" ? value : "unread";
}

function toOptionalNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function baseName(path: string): string {
  const leaf = path.split("/").pop() || path;
  return leaf.replace(/\.md$/i, "");
}

/**
 * 深度优先遍历收藏树，保留分组路径（如 ["论文", "待读"]）。
 * 对坏数据容错：缺 children / 非法节点直接跳过，不抛错、不中断整个导出。
 */
export function collectOutlineMirrorBookmarks(root: unknown): OutlineMirrorBookmark[] {
  const out: OutlineMirrorBookmark[] = [];
  const visited = new Set<unknown>();

  const walk = (node: unknown, groupPath: string[]): void => {
    if (!node || typeof node !== "object" || visited.has(node)) return;
    visited.add(node);
    const n = node as OutlineNodeLike;
    if (n.type === "group") {
      const nextPath = n.title ? [...groupPath, String(n.title)] : groupPath;
      if (Array.isArray(n.children)) {
        for (const child of n.children) walk(child, nextPath);
      }
      return;
    }
    if (n.type !== "bookmark") return;
    const filePath = String(n.filePath ?? "").trim();
    if (!filePath) return;
    const id = String(n.id ?? "").trim();
    if (!id) return;
    const note = String(n.note ?? "").trim();
    const displayName = String(n.displayName ?? "").trim();
    const progress = toOptionalNumber(n.progress);
    const wordCount = toOptionalNumber(n.wordCountNow) ?? toOptionalNumber(n.wordCount);
    out.push({
      id,
      filePath,
      fileName: baseName(filePath),
      title: String(n.title ?? "未命名标题"),
      ...(displayName ? { displayName: displayName.slice(0, 120) } : {}),
      groupPath: groupPath.slice(),
      level: Math.max(0, Math.min(6, Math.round(toOptionalNumber(n.level) ?? 0))),
      ...(toOptionalNumber(n.occurrence) !== undefined
        ? { occurrence: Math.max(0, Math.round(toOptionalNumber(n.occurrence) as number)) }
        : {}),
      ...(Array.isArray(n.ancestorTitles)
        ? { ancestorTitles: n.ancestorTitles.map((t) => String(t ?? "").trim()).filter(Boolean).slice(0, 12) }
        : {}),
      readState: toReadState(n.readState),
      ...(progress !== undefined ? { progress: Math.max(0, Math.min(100, Math.round(progress))) } : {}),
      ...(note ? { note: note.slice(0, 240) } : {}),
      status: String(n.status ?? "ok"),
      ...(wordCount !== undefined ? { wordCount: Math.max(0, Math.round(wordCount)) } : {}),
      updatedAt: Math.max(0, Math.round(toOptionalNumber(n.updatedAt) ?? 0)),
    });
  };

  walk(root, []);
  return out;
}