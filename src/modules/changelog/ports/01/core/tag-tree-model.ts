// 标签树 v3 纯模型：只负责口径与聚合，不碰 DOM / Obsidian。
//
// 口径（标签树视图 v3 契约）：
//   X = 子树内「文件路径」去重后的真实文件数
//   Z = 子树内「文件—标签」挂接次数总和（按标签直属挂接计，跨标签多次计）
//   W = 子树内去重文件的字数合计（正文含标题行，不含 frontmatter / 空白，见 countNoteChars）
//   直属 = 文件标签列表里明确写了当前标签的文件数（不含仅由 `/` 自动补出的祖先）
// 恒有 X <= Z；叶子 / 无跨分支共享时 X = Z。父节点 W 必须按路径去重，禁止直接累加 child.words。

export interface TagFileInput {
  path: string;
  basename: string;
  /** 已去掉前导 # 的完整标签（如 联邦制/德国） */
  tags: string[];
  /** 进入视图时快照的字数（正文含标题行，非空白字符数） */
  words: number;
}

export interface TagTreeNode {
  name: string;
  full: string;
  depth: number;
  children: Map<string, TagTreeNode>;
  /** 明确带本标签的文件（直属，可重复路径只保留一次） */
  directFiles: TagFileInput[];
  /** 子树去重文件（path → file），渲染局部关系 / 字数求和共用 */
  subtreeFiles: Map<string, TagFileInput>;
  /** 子树内去重文件数 X */
  x: number;
  /** 子树内文件—标签挂接次数 Z */
  z: number;
  /** 直属文件数 */
  direct: number;
  /** 子树去重字数 W */
  words: number;
  /** 直属文件去重字数（直属文件节点信息行用） */
  directWords: number;
}

export interface TagTreeModel {
  roots: TagTreeNode[];
  allNodes: Map<string, TagTreeNode>;
  taggedFiles: TagFileInput[];
  untaggedFiles: TagFileInput[];
  /** 原始有标签但被 ignore 规则过滤掉全部标签的文件（仅留档，仍归入未分类展示） */
  excludedFiles: TagFileInput[];
  /** 全库 md 文件数（含未分类 / 被忽略） */
  totalFiles: number;
  /** 已标且可见的文件去重数 X */
  taggedX: number;
  /** 已标且可见的文件—标签挂接次数 Z */
  taggedZ: number;
  /** 已标且可见文件去重字数 W */
  taggedWords: number;
  untaggedX: number;
  untaggedWords: number;
}

export interface BuildTagTreeOptions {
  /**
   * 忽略规则：
   * - `高亮块` / `领域/子类`：匹配该标签本身及其下级（`/` 分段），不会误伤 `高亮块摘录` 这类同前缀根；
   * - `高亮块*`：末尾星号表示按字符串前缀忽略，同时覆盖 `高亮块摘录` 这类非分层前缀标签；
   * - 默认值 `高亮块*` 专为文档内高亮块标签设计。
   */
  ignoreRoots?: string[];
}

export function normalizeTag(tag: string): string {
  return String(tag ?? "")
    .trim()
    .replace(/^#+/, "")
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean)
    .join("/");
}

export function tagRootOf(tag: string): string {
  const norm = normalizeTag(tag);
  const i = norm.indexOf("/");
  return i >= 0 ? norm.slice(0, i) : norm;
}

/**
 * 忽略命中：默认按「标签根 / 路径段」匹配（自身 + 下级 `/`），末尾带 `*` 才启用字符串前缀匹配。
 * 这样右击忽略 `#日常` 不会误伤 `#日常记录`；默认规则 `高亮块*` 才能同时盖住 `高亮块摘录`。
 */
export function isIgnoredTag(tag: string, ignoreList: Iterable<string>): boolean {
  const norm = normalizeTag(tag);
  if (!norm) return false;
  for (const raw of ignoreList) {
    const entry = normalizeTag(raw);
    if (!entry) continue;
    const isPrefix = entry.endsWith("*");
    const base = isPrefix ? normalizeTag(entry.slice(0, -1)) : entry;
    if (!base) continue;
    if (norm === base || norm.startsWith(`${base}/`)) return true;
    if (isPrefix && norm.startsWith(base)) return true;
  }
  return false;
}

/** 返回从根到该标签的完整路径链（含自身）。 */
export function collectAncestors(full: string): string[] {
  const norm = normalizeTag(full);
  if (!norm) return [];
  const segs = norm.split("/");
  const out: string[] = [];
  let acc = "";
  for (const s of segs) {
    acc = acc ? `${acc}/${s}` : s;
    out.push(acc);
  }
  return out;
}

/** 字数格式：>=10000 用两位小数 w；1000–9999 与 <1000 一律整数；不用 k。 */
export function formatWordCount(n: number): string {
  const v = Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
  if (v >= 10000) return `${(v / 10000).toFixed(2)}w`;
  return String(v);
}

/** X/Z 计数格式：>=10000 压成两位小数 w，否则整数。 */
export function formatCount(n: number): string {
  const v = Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
  if (v >= 10000) return `${(v / 10000).toFixed(2)}w`;
  return String(v);
}

/** X=Z 时只显示单数，避免满屏 12/12。 */
export function formatRatio(x: number, z: number): string {
  return x === z ? formatCount(x) : `${formatCount(x)}/${formatCount(z)}`;
}

/** 规范化并校验忽略规则：只允许末尾一个 `*`（前缀忽略）；格式不对返回空串。 */
export function normalizeIgnoreRule(raw: string): string {
  const v = normalizeTag(raw);
  if (!v) return "";
  const stars = (v.match(/\*/g) ?? []).length;
  if (stars > 0 && (!v.endsWith("*") || stars > 1)) return "";
  if (stars === 1) {
    const base = normalizeTag(v.slice(0, -1));
    return base ? `${base}*` : "";
  }
  return v;
}

/** 标签改名 / 移动后同步单条忽略或去一级规则（支持路径子级与末尾 *）。 */
export function renameTagRule(ruleRaw: string, fromRaw: string, toRaw: string): string {
  const rule = String(ruleRaw ?? "").trim();
  const from = normalizeTag(fromRaw);
  const to = normalizeTag(toRaw);
  if (!rule || !from || !to || from === to) return rule;
  const star = rule.endsWith("*");
  const base = star ? rule.slice(0, -1) : rule;
  if (base === from) return `${to}${star ? "*" : ""}`;
  if (base.startsWith(`${from}/`)) return `${to}${base.slice(from.length)}${star ? "*" : ""}`;
  return rule;
}

export function renameTagRules(rulesRaw: Iterable<string>, fromRaw: string, toRaw: string): string[] {
  return Array.from(rulesRaw, (r) => renameTagRule(r, fromRaw, toRaw));
}

/**
 * 字数口径：正文含标题行字符数，含代码块，不含 frontmatter 与纯空白。
 * 纯函数便于单测；这里按“非空白字符数”计，不混用 frontmatter.words / 字节估算。
 */
export function countNoteChars(text: string): number {
  let body = String(text ?? "").replace(/^\uFEFF/, "");
  if (body.startsWith("---")) {
    const m = body.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);
    if (m) body = body.slice(m[0].length);
  }
  return body.replace(/\s+/g, "").length;
}

function compareName(a: TagTreeNode, b: TagTreeNode): number {
  return a.name.localeCompare(b.name, "zh-CN", { numeric: true, sensitivity: "base" });
}

export function buildTagTreeModel(
  files: TagFileInput[],
  opts: BuildTagTreeOptions = {},
): TagTreeModel {
  const ignore = (opts.ignoreRoots ?? []).map((s) => normalizeTag(s)).filter(Boolean);
  const roots: TagTreeNode[] = [];
  const rootMap = new Map<string, TagTreeNode>();
  const allNodes = new Map<string, TagTreeNode>();
  const taggedFiles: TagFileInput[] = [];
  const untaggedFiles: TagFileInput[] = [];
  const excludedFiles: TagFileInput[] = [];

  const makeNode = (name: string, full: string, depth: number): TagTreeNode => {
    const node: TagTreeNode = {
      name,
      full,
      depth,
      children: new Map(),
      directFiles: [],
      subtreeFiles: new Map(),
      x: 0,
      z: 0,
      direct: 0,
      words: 0,
      directWords: 0,
    };
    allNodes.set(full, node);
    return node;
  };

  for (const file of files) {
    const rawTags = Array.from(
      new Set((file.tags ?? []).map((t) => normalizeTag(t)).filter(Boolean)),
    );
    const visibleTags = rawTags.filter((t) => !isIgnoredTag(t, ignore));
    if (visibleTags.length === 0) {
      // 无标签 + 只有被忽略标签的文件都进未分类：目录式视图必须保证每篇 md 都能被看到。
      // excludedFiles 仅作为「曾被忽略标签命中」的留档，不再隐藏文件。
      if (rawTags.length > 0) excludedFiles.push(file);
      untaggedFiles.push(file);
      continue;
    }
    taggedFiles.push(file);
    for (const tag of visibleTags) {
      const segs = tag.split("/");
      let siblings = rootMap;
      let acc = "";
      let node: TagTreeNode | null = null;
      for (let i = 0; i < segs.length; i++) {
        const seg = segs[i];
        acc = acc ? `${acc}/${seg}` : seg;
        let cur = siblings.get(seg);
        if (!cur) {
          cur = makeNode(seg, acc, i + 1);
          siblings.set(seg, cur);
          allNodes.set(acc, cur);
          if (i === 0) {
            roots.push(cur);
          }
        }
        node = cur;
        siblings = cur.children;
      }
      if (node && !node.directFiles.some((f) => f.path === file.path)) {
        node.directFiles.push(file);
      }
    }
  }

  const aggregate = (node: TagTreeNode): Map<string, TagFileInput> => {
    const map = new Map<string, TagFileInput>();
    for (const f of node.directFiles) map.set(f.path, f);
    let childZ = 0;
    for (const child of node.children.values()) {
      const childMap = aggregate(child);
      for (const [p, f] of childMap) {
        if (!map.has(p)) map.set(p, f);
      }
      childZ += child.z;
    }
    let words = 0;
    for (const f of map.values()) words += Math.max(0, f.words || 0);
    let directWords = 0;
    for (const f of node.directFiles) directWords += Math.max(0, f.words || 0);
    node.subtreeFiles = map;
    node.x = map.size;
    node.z = node.directFiles.length + childZ;
    node.direct = node.directFiles.length;
    node.words = words;
    node.directWords = directWords;
    return map;
  };

  roots.sort(compareName);
  for (const r of roots) aggregate(r);

  let taggedZ = 0;
  for (const n of allNodes.values()) taggedZ += n.direct;
  let taggedWords = 0;
  let untaggedWords = 0;
  for (const f of taggedFiles) taggedWords += Math.max(0, f.words || 0);
  for (const f of untaggedFiles) untaggedWords += Math.max(0, f.words || 0);

  return {
    roots,
    allNodes,
    taggedFiles,
    untaggedFiles,
    excludedFiles,
    totalFiles: files.length,
    taggedX: taggedFiles.length,
    taggedZ,
    taggedWords,
    untaggedX: untaggedFiles.length,
    untaggedWords,
  };
}

/**
 * 跳过只作命名空间的根：根没有直属文件且有子标签时，把二级提升为顶层展示。
 * 与原视图的 skipRoots 设置保持兼容；不改变节点自身统计。
 */
export function flattenSkipRoots(
  roots: TagTreeNode[],
  skipRoots: Iterable<string>,
): TagTreeNode[] {
  const skip = new Set(Array.from(skipRoots, (s) => normalizeTag(s)).filter(Boolean));
  if (!skip.size) return roots;
  const out: TagTreeNode[] = [];
  for (const r of roots) {
    if (skip.has(r.full) && r.direct === 0 && r.children.size > 0) {
      out.push(...r.children.values());
    } else {
      out.push(r);
    }
  }
  return out;
}

export type TagTreeSortMode = "name" | "files" | "words";

export function sortTagNodes(nodes: TagTreeNode[], mode: TagTreeSortMode): TagTreeNode[] {
  const arr = [...nodes];
  if (mode === "files") {
    arr.sort((a, b) => b.x - a.x || compareName(a, b));
  } else if (mode === "words") {
    arr.sort((a, b) => b.words - a.words || compareName(a, b));
  } else {
    arr.sort(compareName);
  }
  return arr;
}

/** 某文件的所有标签里，是否含有当前分支之外、且未被忽略的标签（用于局部关系 / 第三行标签）。 */
export function outsideTags(
  file: TagFileInput,
  branchFull: string,
  ignoreList?: Iterable<string>,
): string[] {
  const branch = normalizeTag(branchFull);
  const inBranch = (t: string): boolean => t === branch || t.startsWith(`${branch}/`);
  const skip = ignoreList ? Array.from(ignoreList) : null;
  return (file.tags ?? [])
    .map((t) => normalizeTag(t))
    .filter((t) => t && !inBranch(t) && !(skip && isIgnoredTag(t, skip)));
}
