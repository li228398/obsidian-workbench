/**
 * 标题改名的**纯判定逻辑**（不依赖 obsidian 模块，便于单测）。
 *
 * 判定为什么要"行号锚定 + 三条排除"，见 detectHeadingRenames 上方注释。
 */
import { stripScoreMark } from "./section-score-markup";

export interface HeadingSnapshotItem {
    line: number;
    level: number;
    heading: string;
}

export interface HeadingRename {
    path: string;
    line: number;
    oldTitle: string;
    newTitle: string;
}

/**
 * 只差评分标记（`（★5）`）的「改名」不算改名。
 *
 * 评分写在标题行尾，所以每次打分都会让 metadataCache 报一次标题变化。
 * 若不排除，用户每打一次分就会弹一次「是否同步更新 [[笔记#旧标题]]」，
 * 而且真点「更新」后链接文字会跟着分数反复变 —— 链接成了评分的第二份副本。
 */
export function isScoreOnlyRename(r: HeadingRename): boolean {
    return stripScoreMark(r.oldTitle) === stripScoreMark(r.newTitle);
}

/**
 * 对比同一文件前后两次标题快照，找出疑似改名。
 *
 * 判定条件（保守，宁可漏也不误改）：
 * - 同一行、同一层级都存在标题，且文字不同 → 疑似改名；
 * - 新标题在**旧**快照里已存在 → 说明是"改成另一个已存在的标题"，链接会歧义，跳过；
 * - 旧标题在**新**快照里仍存在 → 说明旧标题还活着（可能是新增了一个同名标题），跳过。
 *
 * 行号锚定的作用：在第 3 行上面插入一行，会让所有标题行号整体 +1，此时行号对不上 →
 * 一律不判定（漏报），绝不会把"下面那个标题"当成"这行标题改名"。
 */
export function detectHeadingRenames(
    path: string,
    before: HeadingSnapshotItem[],
    after: HeadingSnapshotItem[]
): HeadingRename[] {
    const beforeByLine = new Map<number, HeadingSnapshotItem>();
    for (const h of before) beforeByLine.set(h.line, h);
    const afterByLine = new Map<number, HeadingSnapshotItem>();
    for (const h of after) afterByLine.set(h.line, h);

    const beforeTitles = new Set(before.map((h) => h.heading.trim()));
    const afterTitles = new Set(after.map((h) => h.heading.trim()));

    const out: HeadingRename[] = [];
    for (const [line, a] of afterByLine) {
        const b = beforeByLine.get(line);
        if (!b) continue; // 新增标题，不是改名
        if (b.level !== a.level) continue; // 层级变了，视为结构改动，不猜
        const oldTitle = b.heading.trim();
        const newTitle = a.heading.trim();
        if (!oldTitle || !newTitle || oldTitle === newTitle) continue;
        if (beforeTitles.has(newTitle)) continue; // 改成已存在的标题 → 有歧义
        if (afterTitles.has(oldTitle)) continue; // 旧标题还在 → 不是改名
        out.push({ path, line, oldTitle, newTitle });
    }
    return out;
}
