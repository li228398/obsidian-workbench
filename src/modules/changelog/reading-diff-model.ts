// 阅读模式只读差异 · 纯逻辑模型（P2-3 · 豆包工作 2026-12-26）
// ------------------------------------------------------------------
// 阅读模式拿不到 CM6 编辑器，内联对比（inline-compare）的装饰体系用不上；
// 这里把「结构化行 diff」换算成阅读视图能用的**行号计划**：
//   · ranges    —— 当前稿里哪些行是新增 / 修改（1-based，含两端）；
//   · deletions —— 旧版被整段删掉、当前稿里已经没有对应行的内容（锚在新稿某行之前）；
//   · foldGroups—— 连续未改动段落的折叠分组，供「只看改动」隐藏未改动段落。
// 纯函数、无 Obsidian / DOM 依赖，单测见 src/tests/reading-diff-model.test.ts。
// 只读约定：本模块只产出行号与文案，不碰正文；正文修改仍只走「恢复此处」链路。

import type { DiffHunk } from "./ports/01/backends/diff";

/** 当前稿里的一段变更行范围（1-based，闭区间）。 */
export interface ReadingDiffRange {
  start: number;
  end: number;
  kind: "add" | "mod";
}

/** 旧版被整段删掉的内容；atLine = 插在当前稿第几行之前（1-based；行数 + 1 = 文末）。 */
export interface ReadingDiffDeletion {
  atLine: number;
  lines: string[];
  kind: "del";
}

export interface ReadingDiffPlan {
  ranges: ReadingDiffRange[];
  deletions: ReadingDiffDeletion[];
  /** 新增行数（新稿侧）。 */
  added: number;
  /** 删除行数（旧稿侧）。 */
  removed: number;
  /** 修改块数（既有删又有增的 hunk 数）。 */
  modified: number;
  /** 纯新增块数。 */
  addedBlocks: number;
  /** 纯删除块数。 */
  deletedBlocks: number;
}

/** 把结构化 hunk 换算成「当前稿行号」计划。 */
export function buildReadingDiff(hunks: readonly DiffHunk[]): ReadingDiffPlan {
  let newLine = 1;
  const ranges: ReadingDiffRange[] = [];
  const deletions: ReadingDiffDeletion[] = [];
  let added = 0;
  let removed = 0;
  let modified = 0;
  let addedBlocks = 0;
  let deletedBlocks = 0;
  for (const h of hunks) {
    if (h.type === "equal") {
      newLine += 1;
      continue;
    }
    const oldLines = h.old ? h.old.split("\n") : [];
    const newLines = h.new ? h.new.split("\n") : [];
    removed += oldLines.length;
    added += newLines.length;
    if (newLines.length === 0) {
      deletedBlocks++;
      deletions.push({ atLine: newLine, lines: oldLines, kind: "del" });
    } else {
      const kind = oldLines.length === 0 ? "add" : "mod";
      if (kind === "add") addedBlocks++;
      else modified++;
      ranges.push({ start: newLine, end: newLine + newLines.length - 1, kind });
    }
    newLine += newLines.length;
  }
  return { ranges, deletions, added, removed, modified, addedBlocks, deletedBlocks };
}

export type ReadingBlockKind = "add" | "mod" | "same";
export type ReadingBlockClass = ReadingBlockKind | "unknown";

/**
 * 判断阅读视图里一个块（按源码行范围，1-based 闭区间）属于哪类：
 * 与任一变更范围重叠才算变更；同一块命中多段时「修改」优先于「新增」。
 */
export function classifyReadingBlock(
  startLine: number,
  endLine: number,
  ranges: readonly ReadingDiffRange[],
): ReadingBlockKind {
  let out: ReadingBlockKind = "same";
  for (const r of ranges) {
    if (r.start > endLine || r.end < startLine) continue;
    if (r.kind === "mod") return "mod";
    out = "add";
  }
  return out;
}

export interface ReadingFoldGroup {
  from: number;
  to: number;
  count: number;
}

/** 把连续「未改动且可判定」的块切成折叠组（unknown 块不参与折叠，也不被吞进组里）。 */
export function foldGroups(kinds: readonly ReadingBlockClass[]): ReadingFoldGroup[] {
  const out: ReadingFoldGroup[] = [];
  let i = 0;
  while (i < kinds.length) {
    if (kinds[i] !== "same") {
      i++;
      continue;
    }
    let j = i;
    while (j < kinds.length && kinds[j] === "same") j++;
    out.push({ from: i, to: j - 1, count: j - i });
    i = j;
  }
  return out;
}

/** 是否有任何差异（用于决定是否进差异态）。 */
export function hasReadingDiff(plan: ReadingDiffPlan): boolean {
  return plan.added > 0 || plan.removed > 0;
}

/** 顶部只读差异条的主文案（结论先行：加了多少、删了多少、改了几处）。 */
export function readingDiffSummaryText(plan: ReadingDiffPlan, label: string): string {
  const name = (label || "历史版本").trim();
  if (!hasReadingDiff(plan)) return `与「${name}」内容一致，没有差异`;
  const parts = [`与「${name}」对比`, `+${plan.added} 行`, `−${plan.removed} 行`];
  if (plan.modified > 0) parts.push(`修改 ${plan.modified} 处`);
  if (plan.addedBlocks > 0) parts.push(`新增 ${plan.addedBlocks} 段`);
  if (plan.deletedBlocks > 0) parts.push(`删除 ${plan.deletedBlocks} 段`);
  return parts.join(" · ");
}

/** 删除段标记文案。 */
export function deletionMarkerText(count: number): string {
  return `⋯ 此处删除了 ${Math.max(1, count)} 行（点击查看旧文）`;
}

/** 折叠条文案。 */
export function foldLabelText(count: number): string {
  return `⋯ 未改动 ${Math.max(1, count)} 段 · 点击展开`;
}