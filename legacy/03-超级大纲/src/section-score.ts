/**
 * 章节评分（02 章节评分机制 §八 MVP）。
 *
 * 边界（方案 §七 反模式 / §八 MVP）：
 *  - 只算**当前文档**，固定阈值，不扫全库百分位；
 *  - 只给**档位**（优 / 良 / 待整），不显示小数分、不做排行榜；
 *  - 不写进标题名、不用章节级 frontmatter、不跨插件聚合信号；
 *  - 连接度（wikilink / 被引用）要扫全库，MVP 不计入。
 *
 * 零依赖：不 import obsidian / @codemirror，node:test 可直接跑。
 */
import { stripScoreMark } from "./section-score-markup";

export type SectionTier = "优" | "良" | "待整";

export interface SectionHeadingInput {
    line: number;
    level: number;
}

export interface SectionCountInput {
    line: number;
    level: number;
    selfCount: number;
    totalCount: number;
}

export interface SectionGrade {
    tier: SectionTier;
    reasons: string[];
    selfCount: number;
    hasChildren: boolean;
}

/** 固定阈值集中放这里，将来换成全库百分位时只改这一处 */
export const SECTION_SCORE_THRESHOLDS = {
    /** 本节正文字数低于此值判 stub */
    stubMax: 50,
    /** 本节正文字数高于此值判 wall，提示拆节 */
    wallMin: 1200,
} as const;

/** 标题文本归一化：先剥评分标记，再去 # 与首尾空白、压空白、转小写 */
export function normalizeSectionTitle(text: string): string {
    // 键与同名判定都用**剥离后**的标题：写入 / 删除评分不改变章节身份
    return stripScoreMark(text)
        .replace(/^\s*#{1,6}\s*/, "")
        .trim()
        .replace(/\s+/g, " ")
        .toLowerCase();
}

/** 「不相关」键：文件路径::归一化标题::第 n 次出现 */
export function sectionKey(filePath: string, title: string, nth: number): string {
    return `${filePath}::${normalizeSectionTitle(title)}::${nth}`;
}

/** 一次算出全文每个标题行的同名序号（1 基），避免可视区里逐行重扫 */
export function sectionTitleNthMap(
    lines: string[],
    headings: SectionHeadingInput[]
): Map<number, number> {
    const seen = new Map<string, number>();
    const out = new Map<number, number>();
    for (const h of headings) {
        const t = normalizeSectionTitle(lines[h.line] ?? "");
        if (!t) continue;
        const n = (seen.get(t) ?? 0) + 1;
        seen.set(t, n);
        out.set(h.line, n);
    }
    return out;
}

/** 单个标题行的同名序号（右键菜单只调一次，O(n) 无所谓） */
export function sectionTitleNth(
    lines: string[],
    headings: SectionHeadingInput[],
    line: number
): number {
    return sectionTitleNthMap(lines, headings).get(line) ?? 1;
}

/**
 * 单文档评分：返回 0 基行号 → 档位。
 *
 * 三个维度（方案 §五「实 / 序 / 净」的 MVP 版）：
 *   实：selfCount < 50 判 stub、> 1200 判 wall；
 *   序：有无子节、相邻标题是否跳级；
 *   净：本节范围内是否存在同名子标题。
 * 从「良」起步按信号升降，最后只映射成三档，不对外暴露数字。
 */
export function scoreSections(
    lines: string[],
    headings: SectionHeadingInput[],
    counts: SectionCountInput[]
): Map<number, SectionGrade> {
    const result = new Map<number, SectionGrade>();
    const byLine = new Map<number, SectionCountInput>();
    for (const c of counts) byLine.set(c.line, c);

    for (let i = 0; i < headings.length; i++) {
        const h = headings[i];
        const c = byLine.get(h.line);
        if (!c) continue;

        // 本节范围：下一个层级 <= 当前层级的标题之前
        let end = lines.length - 1;
        for (let j = i + 1; j < headings.length; j++) {
            if (headings[j].level <= h.level) {
                end = headings[j].line - 1;
                break;
            }
        }
        const hasChildren = i + 1 < headings.length && headings[i + 1].level > h.level;
        const prev = i > 0 ? headings[i - 1] : null;
        const levelJump = prev !== null && h.level > prev.level + 1;

        const seen = new Set<string>();
        let dupInSection = false;
        for (let j = i + 1; j < headings.length && headings[j].line <= end; j++) {
            const t = normalizeSectionTitle(lines[headings[j].line] ?? "");
            if (!t) continue;
            if (seen.has(t)) dupInSection = true;
            seen.add(t);
        }

        const reasons: string[] = [];
        let score = 2;
        if (c.selfCount < SECTION_SCORE_THRESHOLDS.stubMax) {
            score--;
            reasons.push(`本节正文仅 ${c.selfCount} 字，内容偏少`);
        } else if (c.selfCount > SECTION_SCORE_THRESHOLDS.wallMin) {
            score--;
            reasons.push(`本节正文 ${c.selfCount} 字，建议拆节`);
        } else {
            score++;
            reasons.push(`本节正文 ${c.selfCount} 字，篇幅适中`);
        }
        if (hasChildren) {
            score++;
            reasons.push("有子章节，结构完整");
        }
        if (levelJump) {
            score--;
            reasons.push("标题层级跳跃（跳级）");
        }
        if (dupInSection) {
            score--;
            reasons.push("本节内有同名子标题");
        }

        const tier: SectionTier = score >= 3 ? "优" : score <= 1 ? "待整" : "良";
        result.set(h.line, { tier, reasons, selfCount: c.selfCount, hasChildren });
    }
    return result;
}

// ===== 人工 1–6 分与文档加权分（2026-11-10） =====

/**
 * 人工评分区间 1–6。5 / 6 是「特别优秀 / 极为优秀」，只能由用户手动给出。
 * 自动建议分上限 4 —— 否则 5/6 会失去稀缺性，加权抬高也就没有意义了。
 */
export const SECTION_SCORE_MIN = 1;
export const SECTION_SCORE_MAX = 6;
export const SECTION_AUTO_SCORE_MAX = 4;

/** 自动档位 → 建议分（1–4）。人工未评时用它兜底，避免面板一片空白 */
export function suggestScore(grade: SectionGrade): number {
    if (grade.tier === "优") return SECTION_AUTO_SCORE_MAX;
    if (grade.tier === "良") return 3;
    return 1;
}

/** 章节分权重：5/6 明显抬高，让「大部分一般 + 一两章极好」不被平均稀释 */
export const SECTION_WEIGHTS: Record<number, number> = {
    1: 0.5,
    2: 0.7,
    3: 1,
    4: 1.3,
    5: 2.5,
    6: 4,
};

export interface DocScoreItem {
    score: number;
    /** 标为「不相关」的章节：分数仍存着，但不参与文档分 */
    irrelevant?: boolean;
}

export interface DocScoreResult {
    /** 文档分（1 位小数，1–6） */
    score: number;
    /** 加权均值（说明/调试用） */
    weighted: number;
    /** 尖峰项：≥5 分章节的均值；没有高分章节时等于加权均值 */
    peak: number;
    /** 参与计算的章节数 */
    ratedCount: number;
    /** ≥5 分的章节数 */
    peakCount: number;
}

function clampDocScore(n: number): number {
    const v = Math.max(SECTION_SCORE_MIN, Math.min(SECTION_SCORE_MAX, n));
    return Math.round(v * 10) / 10;
}

/**
 * 文档加权分 = 章节加权均值 + 尖峰提成。
 *
 * - 加权均值按 SECTION_WEIGHTS（5/6 的权重是 3 分的 2.5 / 4 倍）；
 * - 尖峰项取「≥5 分章节」的均值，只有一章也照算；
 * - 提成系数 = min(0.5, 0.2 × 高分章节数)：一章 6 分只提 20%，
 *   不足以把整篇抬上天；两三章才明显抬升，但封顶 50%。
 *
 * 刻意**不按章节篇幅加权**：越长权重越高，会反过来埋没短小精悍的 6 分章节。
 */
export function computeDocScore(items: DocScoreItem[]): DocScoreResult | null {
    const valid = items.filter(
        (it) =>
            !it.irrelevant &&
            Number.isFinite(it.score) &&
            it.score >= SECTION_SCORE_MIN &&
            it.score <= SECTION_SCORE_MAX
    );
    if (valid.length === 0) return null;

    let wSum = 0;
    let wsSum = 0;
    const peaks: number[] = [];
    for (const it of valid) {
        const w = SECTION_WEIGHTS[it.score] ?? 1;
        wSum += w;
        wsSum += w * it.score;
        if (it.score >= 5) peaks.push(it.score);
    }
    const weighted = wsSum / wSum;
    const peakCount = peaks.length;
    const peak = peakCount > 0 ? peaks.reduce((a, b) => a + b, 0) / peakCount : weighted;
    const k = Math.min(0.5, 0.2 * peakCount);

    return {
        score: clampDocScore(weighted + (peak - weighted) * k),
        weighted: Math.round(weighted * 100) / 100,
        peak: Math.round(peak * 100) / 100,
        ratedCount: valid.length,
        peakCount,
    };
}
