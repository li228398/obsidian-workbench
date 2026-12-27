import type { DiffResult, DiffSummary } from "./diff-engine";

// ═══ O6（2026-10-15）：对比对的 diff 结果缓存 ═══
//
// 背景：大纲 DiffModal 用 n/p 在「对比对」之间切换时，每一次切回都会重跑一遍字符级 diff。
// 重复处多的时候（n 处 → C(n,2) 对）来回切几遍，就是几遍全量 diff，白烧 CPU。
//
// 设计：
// - 键 = 两侧文件 + 标题 + 相似度 + 是否忽略空白 + 行号偏移 + **两侧文本指纹**；
//   文本一改指纹就变，缓存自然失效，不需要额外的失效监听。
// - 容量上限 12 组，超出按插入顺序淘汰最旧（Map 保持插入序）。
// - 单独成文件（不放在 diff-modal.ts 里）是为了让 node:test 纯逻辑测试能直接 import ——
//   diff-modal.ts 依赖 obsidian 运行时，测试里构造不出 Modal。
//
// ⚠️ 只读契约（批次 4 核实）：渲染链路只读 DiffResult，折叠状态存在 foldedBlocks、
//    不写回行对象，因此命中缓存时直接复用对象是安全的，无需深拷贝。
//    diff-engine 的 collapsePurePunctuationDiff / addInlineCharDiffs / markFoldableBlocks
//    虽然原地改 rows，但都发生在「计算阶段、入缓存之前」，不属于渲染链路，不污染缓存。
//    若将来有人在渲染阶段改 line.*，必须先取深拷贝再用——那才是契约被打破的情况。

/** 双 32 位混合指纹 + 长度：把 32 位碰撞空间扩到 64 位，并区分长度 */
function hashText(s: string): string {
    let h1 = 5381;
    let h2 = 0x9e3779b9;
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        h1 = ((h1 << 5) + h1 + c) | 0;
        h2 = (Math.imul(h2 ^ c, 0x85ebca6b) + ((h2 << 13) | (h2 >>> 19))) | 0;
    }
    return `${s.length.toString(36)}.${(h1 >>> 0).toString(36)}.${(h2 >>> 0).toString(36)}`;
}

export interface DiffCacheEntry {
    result: DiffResult;
    summary: DiffSummary;
}

export interface DiffCacheKeyParts {
    leftPath: string;
    rightPath: string;
    leftTitle: string;
    rightTitle: string;
    similarity: number;
    ignoreWhitespace: boolean;
    leftOffset: number;
    rightOffset: number;
    leftText: string;
    rightText: string;
}

/** 算法版本：改了 diff-engine 的判定/后处理逻辑就 +1，避免同会话仍命中旧结果。 */
export const DIFF_ALGORITHM_VERSION = 2;

const diffResultCache = new Map<string, DiffCacheEntry>();
const DIFF_RESULT_CACHE_MAX = 12;

/** 缓存键：文本用指纹而非全文，避免 key 过长且天然随内容变化失效 */
export function buildDiffCacheKey(p: DiffCacheKeyParts): string {
    // 结构化序列化：路径/标题中即使含分隔符也不会把两个不同请求拼成同一键
    return JSON.stringify([
        DIFF_ALGORITHM_VERSION,
        p.leftPath,
        p.rightPath,
        p.leftTitle,
        p.rightTitle,
        p.similarity,
        p.ignoreWhitespace ? 1 : 0,
        p.leftOffset,
        p.rightOffset,
        hashText(p.leftText),
        hashText(p.rightText),
    ]);
}

export function getCachedDiff(key: string): DiffCacheEntry | undefined {
    return diffResultCache.get(key);
}

export function putCachedDiff(key: string, entry: DiffCacheEntry): void {
    diffResultCache.set(key, entry);
    if (diffResultCache.size > DIFF_RESULT_CACHE_MAX) {
        const oldest = diffResultCache.keys().next().value;
        if (oldest !== undefined) diffResultCache.delete(oldest);
    }
}

/** 当前缓存条目数（测试与诊断用） */
export function diffCacheSize(): number {
    return diffResultCache.size;
}

/** 清空缓存（仅供测试） */
export function clearDiffCache(): void {
    diffResultCache.clear();
}
