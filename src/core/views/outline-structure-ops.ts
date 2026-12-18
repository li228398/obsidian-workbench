// 大纲结构工作台 · 纯逻辑（无 Obsidian / DOM 依赖，便于单测）
// 口径复用 03 大纲的 scanHeadings / computeSectionCounts：标题行不计入字数、跳过代码围栏与 frontmatter。

import { computeSectionCounts, scanHeadings, type CountMode } from "../../modules/outline/ports/03/heading-count.ts";

export interface OutlineNode {
  /** 标题所在行（0-based） */
  line: number;
  level: number;
  text: string;
  /** 本节结束行（不含）：下一个层级 <= 自己的标题行，或文末 */
  endLine: number;
  /** 本节自身字数（不含子节、标题行） */
  selfCount: number;
  /** 本节含子节的总字数 */
  totalCount: number;
  /** 虚拟编号：前三级 1 / 1.2 / 1.2.3；更深 1.H6 */
  number: string;
  /** 相对层级（以本篇最浅标题为 0） */
  depth: number;
}

/** 取标题行文字：去前导 # 与尾部闭合 # */
export function headingTitleOf(line: string): string {
  return line
    .replace(/^[ \t]{0,3}#{1,6}[ \t]*/, "")
    .replace(/[ \t]+#+[ \t]*$/, "")
    .trim();
}

/** 解析当前文档大纲：标题 + 编号 + 字数 + 区间 */
export function parseOutline(lines: string[], mode: CountMode = "chinese"): OutlineNode[] {
  const hs = scanHeadings(lines);
  if (hs.length === 0) return [];
  const counts = computeSectionCounts(lines, hs.map((h) => ({ line: h.line, level: h.level })), mode);
  const byLine = new Map(counts.map((c) => [c.line, c]));
  let base = 6;
  for (const h of hs) if (h.level < base) base = h.level;
  const counters = [0, 0, 0, 0, 0, 0];
  const out: OutlineNode[] = [];
  for (let i = 0; i < hs.length; i++) {
    const h = hs[i]!;
    let endLine = lines.length;
    for (let j = i + 1; j < hs.length; j++) {
      if (hs[j]!.level <= h.level) {
        endLine = hs[j]!.line;
        break;
      }
    }
    const depth = Math.max(0, Math.min(5, h.level - base));
    counters[depth] = (counters[depth] ?? 0) + 1;
    for (let k = depth + 1; k < 6; k++) counters[k] = 0;
    const number = depth <= 2 ? counters.slice(0, depth + 1).join(".") : `${Math.max(1, counters[0] ?? 1)}.H${h.level}`;
    const c = byLine.get(h.line);
    out.push({
      line: h.line,
      level: h.level,
      text: headingTitleOf(lines[h.line] ?? ""),
      endLine,
      selfCount: c?.selfCount ?? 0,
      totalCount: c?.totalCount ?? 0,
      number,
      depth,
    });
  }
  return out;
}

/** 改若干标题行的等级（只改这些行的 # 数，不动子节），返回新全文 */
export function setHeadingLevels(text: string, lines: Iterable<number>, delta: number): string {
  const arr = text.split("\n");
  for (const ln of lines) {
    if (ln < 0 || ln >= arr.length) continue;
    const m = /^([ \t]{0,3})(#{1,6})(?=[ \t]|$)/.exec(arr[ln] ?? "");
    if (!m) continue;
    const next = Math.max(1, Math.min(6, m[2]!.length + delta));
    arr[ln] = (arr[ln] ?? "").replace(/^([ \t]{0,3})#{1,6}/, `$1${"#".repeat(next)}`);
  }
  return arr.join("\n");
}

function blockEndOf(lines: string[], startLine: number, level: number): number {
  const hs = scanHeadings(lines);
  for (const h of hs) {
    if (h.line <= startLine) continue;
    if (h.level <= level) return h.line;
  }
  return lines.length;
}

/** 把若干标题行统一设为指定等级（1~6 夹紧），返回新全文 */
export function setHeadingLevelsTo(text: string, lines: Iterable<number>, level: number): string {
  const target = Math.max(1, Math.min(6, Math.round(level)));
  const arr = text.split("\n");
  for (const ln of lines) {
    if (ln < 0 || ln >= arr.length) continue;
    const m = /^([ \t]{0,3})(#{1,6})(?=[ \t]|$)/.exec(arr[ln] ?? "");
    if (!m) continue;
    arr[ln] = (arr[ln] ?? "").replace(/^([ \t]{0,3})#{1,6}/, `$1${"#".repeat(target)}`);
  }
  return arr.join("\n");
}

/** 是否含下级标题（相邻下一个节点更深，即自己至少有一个子节） */
export function hasChildNodes(nodes: readonly OutlineNode[], index: number): boolean {
  const cur = nodes[index];
  const next = nodes[index + 1];
  return !!cur && !!next && next.level > cur.level;
}

/** 某节点下辖的子标题总数（不含自己，整棵子树） */
export function descendantCount(nodes: readonly OutlineNode[], index: number): number {
  const base = nodes[index];
  if (!base) return 0;
  let count = 0;
  for (let i = index + 1; i < nodes.length; i++) {
    if (nodes[i]!.level <= base.level) break;
    count += 1;
  }
  return count;
}

/** 默认折叠线：H3 及更深且有子节的节点（即默认隐藏 H4~H6） */
export function defaultCollapsedLines(nodes: readonly OutlineNode[], thresholdLevel = 3): Set<number> {
  const out = new Set<number>();
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    if (n.level >= thresholdLevel && hasChildNodes(nodes, i)) out.add(n.line);
  }
  return out;
}

/** 给定折叠行集合，返回当前可见的节点行集合（祖先被折叠则隐藏） */
export function visibleOutlineLines(nodes: readonly OutlineNode[], collapsed: ReadonlySet<number>): Set<number> {
  const out = new Set<number>();
  const stack: OutlineNode[] = [];
  for (const n of nodes) {
    while (stack.length > 0 && stack[stack.length - 1]!.level >= n.level) stack.pop();
    const hidden = stack.some((a) => collapsed.has(a.line));
    if (!hidden) out.add(n.line);
    stack.push(n);
  }
  return out;
}

/** 把 fromLine 所在的整节（含子节）移动到 targetLine 节之前 / 之后；目标在自身内部时不动 */
export function moveSection(
  text: string,
  fromLine: number,
  targetLine: number,
  position: "before" | "after",
): string {
  const arr = text.split("\n");
  const hs = scanHeadings(arr);
  const src = hs.find((h) => h.line === fromLine);
  const dst = hs.find((h) => h.line === targetLine);
  if (!src || !dst || src.line === dst.line) return text;
  const srcEnd = blockEndOf(arr, src.line, src.level);
  const dstEnd = blockEndOf(arr, dst.line, dst.level);
  if (targetLine >= src.line && targetLine < srcEnd) return text; // 不能拖进自己/自己的子节
  let insertAt = position === "before" ? dst.line : dstEnd;
  const blockLen = srcEnd - src.line;
  const block = arr.slice(src.line, srcEnd);
  const rest = [...arr.slice(0, src.line), ...arr.slice(srcEnd)];
  if (insertAt > src.line) insertAt -= blockLen;
  if (insertAt < 0) insertAt = 0;
  if (insertAt > rest.length) insertAt = rest.length;
  if (insertAt === src.line) return text; // 原位不动
  return [...rest.slice(0, insertAt), ...block, ...rest.slice(insertAt)].join("\n");
}

/** 把某一节上移 / 下移一个同级位置（无同级可换时原样返回） */
export function nudgeSection(text: string, line: number, dir: -1 | 1): string {
  const arr = text.split("\n");
  const hs = scanHeadings(arr);
  const idx = hs.findIndex((h) => h.line === line);
  if (idx < 0) return text;
  const cur = hs[idx]!;
  if (dir === -1) {
    for (let i = idx - 1; i >= 0; i--) {
      const h = hs[i]!;
      if (h.level < cur.level) return text;
      if (h.level === cur.level) return moveSection(text, cur.line, h.line, "before");
    }
    return text;
  }
  const end = blockEndOf(arr, cur.line, cur.level);
  const next = hs.find((h) => h.line >= end);
  if (!next || next.level !== cur.level) return text;
  return moveSection(text, cur.line, next.line, "after");
}

/** 复制为 Markdown 嵌套列表（含编号，可选带字数） */
export function outlineToMarkdown(nodes: readonly OutlineNode[], withWords = true): string {
  return nodes
    .map((n) => {
      const indent = "  ".repeat(Math.max(0, n.depth));
      const words = withWords ? `（${n.selfCount.toLocaleString("en-US")} 字）` : "";
      return `${indent}- ${n.number} ${n.text}${words}`;
    })
    .join("\n");
}

/** 重复标题行号集合（同名出现 >= 2 次） */
export function duplicateTitleLines(nodes: readonly OutlineNode[]): Set<number> {
  const counts = new Map<string, number>();
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
  for (const n of nodes) counts.set(norm(n.text), (counts.get(norm(n.text)) ?? 0) + 1);
  const out = new Set<number>();
  for (const n of nodes) if ((counts.get(norm(n.text)) ?? 0) >= 2) out.add(n.line);
  return out;
}