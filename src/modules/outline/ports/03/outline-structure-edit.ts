/**
 * 书籍大纲「编辑模式（结构手术台）」的纯逻辑层（2026-11-17，3.0 序 6 第一步）。
 *
 * 定位：同文件内的**结构编辑**——整节上移/下移、整节升级/降级标题层级。
 * 第一阶段刻意不做跨文件移动（风险高，且目录移动应走 Obsidian 自身）。
 *
 * 硬约束（写得出的验收判据）：
 * 1. 移动的是「整节」= 标题行 + 其子标题 + 正文，到下一个同级/更高级标题之前，
 *    与 section-export.computeSectionRange 同一口径，绝不丢行、绝不截断子节；
 * 2. 上/下移只与**相邻同级节交换**，不跨层级吞并别人的子节，结果可逆；
 * 3. 升降级作用于整节内所有标题（父子一起平移 delta），保持相对层级；跳过代码块的 `#`；
 * 4. 所有函数纯：入参是行数组 + metadataCache 的 headings，返回新数组或 null；
 * 5. 行号复核 `verifySectionAnchor`——写回前若该行已不是那个标题，返回 false，调用方必须中止。
 *
 * 零 Obsidian 依赖，便于单测；UI 层（folder-outline-view）另行接线。
 */

import { computeSectionRange, type SectionHeading } from "./section-export";
import { headingLineMatches } from "./heading-normalize";

/** metadataCache.headings 的最小形状（与 SectionHeading 兼容，多一个 heading 文本字段） */
export interface OutlineHeading extends SectionHeading {
    heading: string;
}

/** 写回前的行号复核：该行是否仍是 headings[index] 描述的那个标题 */
export function verifySectionAnchor(
    lines: string[],
    headings: OutlineHeading[],
    index: number
): boolean {
    const h = headings[index];
    if (!h) return false;
    return headingLineMatches(lines[h.startLine] ?? "", h.heading);
}

/**
 * 求与 index 这一节**相邻的同级节**范围（用于上/下移交换）。
 * - dir = -1：找前一个「层级 <= 当前」的节（同级优先；若前面是更高级，说明当前是那一节的子节，
 *   则不做——子节不能跨出父节交换，返回 null）；
 * - dir = +1：找后一个「层级 <= 当前」的节作为边界；若其层级 < 当前（下一个是更高级标题），
 *   说明当前已是父节的最后一节，不能再往下，返回 null。
 *
 * 返回交换目标节的 [startLine, endLine]（含其子节），找不到返回 null。
 */
export function findAdjacentSiblingRange(
    headings: OutlineHeading[],
    index: number,
    dir: -1 | 1,
    totalLines: number
): { startLine: number; endLine: number; index: number } | null {
    const cur = headings[index];
    if (!cur) return null;

    if (dir === -1) {
        // 向前找最近一个层级 <= 当前的标题
        for (let i = index - 1; i >= 0; i--) {
            if (headings[i].level < cur.level) return null; // 越过父标题 = 跨出父节，不允许
            if (headings[i].level === cur.level) {
                const r = computeSectionRange(headings, i, totalLines);
                return { startLine: r.startLine, endLine: r.endLine, index: i };
            }
        }
        return null;
    }

    // 向后找最近一个层级 <= 当前的标题（即当前节的结束边界）
    for (let i = index + 1; i < headings.length; i++) {
        if (headings[i].level < cur.level) return null; // 下一个是更高级 = 当前是父节末节
        if (headings[i].level === cur.level) {
            const r = computeSectionRange(headings, i, totalLines);
            return { startLine: r.startLine, endLine: r.endLine, index: i };
        }
    }
    return null;
}

/**
 * 把 index 这一节与相邻同级节交换位置（整节移动，含子节与正文）。
 *
 * 例（都是 H2）：
 *   [A节][A子][B节][B子]  → 下移 B？B 已是末节，null。
 *   [A节][A子][B节][B子]  → 上移 B：找到同级 A 的范围 [0,1]，B 的范围 [2,3]
 *   → 结果 [B节][B子][A节][A子]
 *
 * 用整段切片交换而非逐行 splice，避免索引漂移；行数不变、每行原样保留。
 * @returns 新行数组；无相邻同级节 / 索引越界 / 范围非法 → null
 */
export function planMoveSection(
    lines: string[],
    headings: OutlineHeading[],
    index: number,
    dir: -1 | 1
): string[] | null {
    const cur = headings[index];
    if (!cur) return null;
    if (!verifySectionAnchor(lines, headings, index)) return null;

    const sibling = findAdjacentSiblingRange(headings, index, dir, lines.length);
    if (!sibling) return null;

    const curRange = computeSectionRange(headings, index, lines.length);
    const [first, second] = dir === -1
        ? [sibling, curRange]
        : [curRange, sibling];

    // 相邻同级节之间不应有其它行；若有（例如空行分隔），一并纳入各自段落，保证不丢行
    const before = lines.slice(0, first.startLine);
    const blockA = lines.slice(first.startLine, first.endLine + 1);
    const gap = lines.slice(first.endLine + 1, second.startLine);
    const blockB = lines.slice(second.startLine, second.endLine + 1);
    const after = lines.slice(second.endLine + 1);
    return [...before, ...blockB, ...gap, ...blockA, ...after];
}

/** 只改一行的 # 数（保留缩进与闭合尾部），跳过非标题行；钳制在 1~6 */
export function shiftHeadingLineLevel(line: string, delta: number): string {
    const m = line.match(/^(\s*)(#{1,6})(\s+)(.*)$/);
    if (!m) return line;
    const [, indent, hashes, space, rest] = m;
    const next = Math.max(1, Math.min(6, hashes.length + delta));
    if (next === hashes.length) return line;
    return `${indent}${"#".repeat(next)}${space}${rest}`;
}

/**
 * 把 index 这一整节的所有标题层级平移 delta（父子一起，相对层级不变）。
 * 跳过 ``` / ~~~ 代码块内部——里面的 `# 注释` 不是标题。
 * @returns 新行数组；无变化（到顶/到底或索引越界）→ null
 */
export function planAdjustSectionLevel(
    lines: string[],
    headings: OutlineHeading[],
    index: number,
    delta: number
): string[] | null {
    if (!Number.isFinite(delta) || delta === 0) return null;
    if (!verifySectionAnchor(lines, headings, index)) return null;
    const range = computeSectionRange(headings, index, lines.length);

    let inFence = false;
    let changed = false;
    const out = lines.map((line, i) => {
        if (i < range.startLine || i > range.endLine) return line;
        const trimmed = line.trimStart();
        if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
            inFence = !inFence;
            return line;
        }
        if (inFence) return line;
        const next = shiftHeadingLineLevel(line, delta);
        if (next !== line) changed = true;
        return next;
    });
    return changed ? out : null;
}
