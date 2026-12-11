/**
 * 跨库重复提醒的「通知收敛」纯逻辑（2026-11-17）。
 *
 * 背景：批量导入 N 篇笔记时，索引重建会对每个新文件各弹一条「✅ 已收录过 /
 * ⚠️ 相似标题」Notice，一屏堆十几条、遮住正文。根因不是文案，是**逐文件弹窗**。
 *
 * 收敛口径（本文件只做文案与跳转计划，零 Obsidian 依赖、可单测）：
 * - 0 条 → 不弹（返回 null）；
 * - 1 条 → 保留原详细文案（含「查看原文档」可跳的 target）；
 * - ≥2 条 → 合并成**一条**汇总文案，引导去任务板逐条看（任务仍逐条记录，信息不丢）。
 *
 * 为什么多条不再逐条列标题：截图里正是逐条列出造成的刷屏；汇总给数量与分类，
 * 想细看的人点「查看任务」进任务板，那里每条都能跳原文档。
 */

export type CrossDupStatus = "exact" | "similar";

export interface CrossDupNoticeItem {
    /** 被判重复的标题（coreTitle） */
    coreTitle: string;
    status: CrossDupStatus;
    /** 当前文件（弹窗来源） */
    filePath: string;
    /** 库内另一处同标题/相似标题所在文件，用于跳原文档 */
    otherFilePath?: string;
    otherLine?: number;
    /** 该标题在库里共出现几处（含当前文件） */
    totalInLibrary: number;
    /** 本文件另有的同名标题数（同一批里重复出现的次数） */
    sameFileExtra?: number;
}

export interface CrossDupNoticePlan {
    text: string;
    /** 本批共几条 */
    count: number;
    exactCount: number;
    similarCount: number;
    /** 仅 1 条时给出可跳原文档的落点 */
    jumpTarget?: { filePath: string; line: number };
    /** ≥2 条时改为引导去任务板 */
    showTaskBoard: boolean;
}

const basename = (p: string): string => p.split("/").pop() || p;

/**
 * 把一批「本次新增的跨库重复」压缩成至多一条通知计划。
 * 纯函数：不读索引、不写任务、不弹窗，所有外部数据由调用方塞进 items。
 */
export function buildCrossDuplicateNoticePlan(items: CrossDupNoticeItem[]): CrossDupNoticePlan | null {
    if (items.length === 0) return null;

    const exactCount = items.filter((i) => i.status === "exact").length;
    const similarCount = items.length - exactCount;

    if (items.length === 1) {
        const it = items[0];
        const more = (it.sameFileExtra ?? 0) > 0 ? `（本文件另有 ${it.sameFileExtra} 处同名标题）` : "";
        const jumpTarget =
            it.otherFilePath !== undefined
                ? { filePath: it.otherFilePath, line: it.otherLine ?? 0 }
                : undefined;
        if (it.status === "exact") {
            const where = it.otherFilePath ? `（如《${basename(it.otherFilePath)}》）` : "";
            return {
                text: `已收录过：《${it.coreTitle}》在库里共出现 ${it.totalInLibrary} 处${where}${more}`,
                count: 1,
                exactCount,
                similarCount,
                jumpTarget,
                showTaskBoard: false,
            };
        }
        const withWho = it.otherFilePath ? `《${basename(it.otherFilePath)}》` : "其它文档";
        return {
            text: `相似标题：《${it.coreTitle}》与${withWho}等相似${more}`,
            count: 1,
            exactCount,
            similarCount,
            jumpTarget,
            showTaskBoard: false,
        };
    }

    return {
        text: `本次新增 ${items.length} 处重复提醒（完全重复 ${exactCount} · 相似 ${similarCount}），已记入待处理任务，可在任务板逐条查看。`,
        count: items.length,
        exactCount,
        similarCount,
        showTaskBoard: true,
    };
}
