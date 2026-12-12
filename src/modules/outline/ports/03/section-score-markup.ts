/**
 * 章节评分标记 `（★5）`（2026-11-10）。
 *
 * ## 为什么把评分写进标题
 * 1. 评分跟着笔记走：插件不可用、换设备、JSON 损坏、目录被删，分数都还在；
 * 2. 标题本身就是身份：改名、上方插入新标题都不会让分数串位或丢失；
 * 3. 文档内直接可见，不需要打开任何面板。
 *
 * ## 与用户自有标记的边界
 * 只认 `★` 前缀。用户笔记里常见的 `（1）`（代表第一部分）、`（A）`（分类）
 * 一律不碰 —— 这是本条规则存在的全部理由，改动前先想清楚。
 *
 * ## 读取方必须剥离
 * 重复检测、同名序号、字数统计、TOC、导出、复制大纲都走 `stripScoreMark()`
 * （`normalize()` / `normalizeSectionTitle()` 已内置），否则「方法（★5）」
 * 与「方法」会被当成两个不同标题，重复检测直接失效。
 *
 * 零依赖：不 import obsidian / @codemirror，node:test 可直接跑。
 */

/** 行尾评分标记：全角/半角括号都认，只接受 1–6 的整数 */
const MARK_RE = /[（(]\s*★\s*([1-6])\s*[）)]\s*$/;
/** 行尾「不相关」标记：`（★×）`，不计入文档分，但仍保留在附录 */
const EXCLUDE_RE = /[（(]\s*★\s*[×xX]\s*[）)]\s*$/;

/** 生成标记文本：`（★5）` */
export function formatScoreMark(score: number): string {
    const n = Math.max(1, Math.min(6, Math.round(score)));
    return `（★${n}）`;
}

/** 读取行尾评分；没有标记返回 null（`（★×）` 也返回 null，用 isExcludedMark 判断） */
export function parseScoreMark(text: string): number | null {
    const m = MARK_RE.exec(text);
    return m ? Number(m[1]) : null;
}

/** 是否被标为「不相关」 */
export function isExcludedMark(text: string): boolean {
    return EXCLUDE_RE.test(text);
}

/** 去掉行尾标记（评分或不相关），其余原样保留；没有标记时原样返回（仅去尾空白） */
export function stripScoreMark(text: string): string {
    let out = text.replace(MARK_RE, "").replace(EXCLUDE_RE, "");
    // 极端情况下末尾连挂两个（手工复制导致）也一并清掉
    if (MARK_RE.test(out) || EXCLUDE_RE.test(out)) out = stripScoreMark(out);
    return out.replace(/\s+$/, "");
}

/**
 * 写入 / 替换 / 删除标记。
 * - score 为 1–6：覆盖为 `（★N）`
 * - "exclude"：覆盖为 `（★×）`
 * - null：删除标记，回到未评分
 */
export function withScoreMark(line: string, score: number | "exclude" | null): string {
    const base = stripScoreMark(line);
    if (score === null) return base;
    return base + (score === "exclude" ? "（★×）" : formatScoreMark(score));
}

/** 判断一行是否带任意评分标记（含不相关） */
export function hasScoreMark(text: string): boolean {
    return MARK_RE.test(text) || EXCLUDE_RE.test(text);
}
