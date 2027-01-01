/**
 * 快速大纲搜索 · 纯算法层（零 Obsidian 依赖，可单测）
 *
 * 为什么独立成文件：本插件的约定是「纯算法与运行时分离」（见 heading-count.ts /
 * word-count-core.ts）。搜索的热路径是「每次按键在几万条标题里筛选」，必须用可单测的
 * 纯函数锁住匹配口径与排序，Modal 只负责 DOM 与跳转。
 *
 * 为什么不用 HeadingIndex 的 allHeadings：那个数组是**查重口径**（默认只收 H1~H3、
 * 过滤短标题与忽略项）。快速搜索要找的是"我的大纲里有没有这一节"，必须覆盖 H1~H6
 * 与短标题，所以这里从 metadataCache.headings 单独建一份内存索引。
 */

import { normalize } from "./utils.ts";
import { countTextWords } from "./word-count-core.ts";

/** 结果上限：超过 200 条 DOM 渲染会拖慢输入，且人眼也扫不完（UI 会提示继续缩小范围）。 */
export const MAX_QUICK_RESULTS = 200;

/** 节末行占位：文件末尾由调用方按实际行数 clamp。 */
export const SECTION_END_OF_FILE = Number.MAX_SAFE_INTEGER;

export interface QuickHeading {
    original: string;
    level: number;
    filePath: string;
    /** 0-based */
    startLine: number;
    /** 本节末行（0-based，含）；文件末尾为 SECTION_END_OF_FILE */
    endLine: number;
    /** 归一化小写标题，用于匹配 */
    titleKey: string;
    /** 归一化小写路径，用于「按文件名找大纲」 */
    pathKey: string;
}

export interface QuickHeadingSource {
    filePath: string;
    headings: Array<{ heading: string; level: number; line: number }>;
}

export interface QuickQuery {
    raw: string;
    /** 归一化后的整串，用于判定"完全匹配 / 前缀匹配" */
    key: string;
    /** 归一化后的词，用于匹配 */
    tokens: string[];
    /** 原样小写的词，用于 DOM 高亮（归一化会删标点，不能直接拿去切片） */
    rawTokens: string[];
}

export interface TextPart {
    text: string;
    hit: boolean;
}

function normalizedKey(s: string): string {
    return normalize(s).toLowerCase();
}

/** 从 metadataCache 的标题列表建平铺索引；节范围止于下一个同级或更高级标题。 */
export function buildQuickHeadings(sources: QuickHeadingSource[]): QuickHeading[] {
    const out: QuickHeading[] = [];
    for (const source of sources) {
        const hs = source.headings;
        for (let i = 0; i < hs.length; i++) {
            const h = hs[i];
            let endLine = SECTION_END_OF_FILE;
            for (let j = i + 1; j < hs.length; j++) {
                if (hs[j].level <= h.level) {
                    endLine = hs[j].line - 1;
                    break;
                }
            }
            out.push({
                original: h.heading,
                level: h.level,
                filePath: source.filePath,
                startLine: h.line,
                endLine,
                titleKey: normalizedKey(h.heading),
                pathKey: normalizedKey(source.filePath),
            });
        }
    }
    return out;
}

/**
 * 解析输入：空格分词（全部词都要命中），中文连续输入按整串匹配。
 * 只有标点等被归一化清空时退回原样词，避免 tokens 为空导致"空查询返回全部"。
 */
export function parseQuickQuery(raw: string): QuickQuery {
    const trimmed = raw.trim();
    const rawTokens = trimmed ? trimmed.toLowerCase().split(/\s+/).filter(Boolean) : [];
    const normalized = rawTokens.map(normalizedKey).filter(Boolean);
    const tokens = normalized.length > 0 ? normalized : rawTokens;
    return { raw: trimmed, key: normalizedKey(trimmed), tokens, rawTokens };
}

/**
 * 匹配与排序：完全同名 → 前缀 → 标题含全部词 → 仅文件名命中。
 * 同级按标题短者优先（搜索"摘要"时短的《摘要》比长标题更可能是用户要的）。
 */
export function searchQuickHeadings(
    entries: QuickHeading[],
    query: QuickQuery,
    limit: number = MAX_QUICK_RESULTS
): QuickHeading[] {
    if (!query.raw || query.tokens.length === 0) return [];

    const scored: Array<{ heading: QuickHeading; score: number }> = [];
    for (const heading of entries) {
        const titleHit = query.tokens.every((t) => heading.titleKey.includes(t));
        const pathHit = query.tokens.every((t) => heading.pathKey.includes(t));
        if (!titleHit && !pathHit) continue;

        let score: number;
        if (!titleHit) score = 3;
        else if (heading.titleKey === query.key) score = 0;
        else if (query.key && heading.titleKey.startsWith(query.key)) score = 1;
        else score = 2;
        scored.push({ heading, score });
    }

    scored.sort((a, b) =>
        a.score - b.score ||
        a.heading.titleKey.length - b.heading.titleKey.length ||
        a.heading.original.localeCompare(b.heading.original) ||
        a.heading.filePath.localeCompare(b.heading.filePath) ||
        a.heading.startLine - b.heading.startLine
    );
    return scored.slice(0, limit).map((s) => s.heading);
}

/** 把命中词切成高亮 / 非高亮片段，DOM 用 createEl 渲染，绝不拼 innerHTML。 */
export function splitHighlight(text: string, rawTokens: string[]): TextPart[] {
    if (!text) return [{ text: "", hit: false }];
    const marks = new Array<boolean>(text.length).fill(false);
    const lower = text.toLowerCase();
    for (const token of rawTokens) {
        if (!token) continue;
        let from = 0;
        while (true) {
            const idx = lower.indexOf(token, from);
            if (idx < 0) break;
            for (let k = idx; k < idx + token.length; k++) marks[k] = true;
            from = idx + token.length;
        }
    }
    const parts: TextPart[] = [];
    let start = 0;
    for (let i = 1; i <= text.length; i++) {
        if (i === text.length || marks[i] !== marks[start]) {
            parts.push({ text: text.slice(start, i), hit: marks[start] });
            start = i;
        }
    }
    return parts;
}

/** 本节正文（不含标题行本身）的字数，口径与 word-count-core 完全一致。 */
export function sectionWordCount(lines: string[], startLine: number, endLine: number): number {
    const from = Math.max(0, startLine + 1);
    const to = Math.min(lines.length - 1, endLine);
    if (to < from) return 0;
    return countTextWords(lines.slice(from, to + 1).join("\n"));
}
