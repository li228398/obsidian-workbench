/**
 * 「文档内重复大纲」行内标记的**纯计算核心**。
 *
 * 为什么单独一个文件、且不 import obsidian / @codemirror：
 *   ① 零依赖纯函数，能直接进 `tests/index.ts` 单测（测试包由 esbuild 打成 node 模块，
 *      一旦 import 了 codemirror，node 里解析不到就会整包失败）；
 *   ② 行内装饰（`duplicate-heading-mark.ts`）只负责「把结果画上去」，
 *      判定逻辑写错要被测试当场抓住，而不是等用户看到满屏/漏标的双实线才发现。
 *
 * 口径（与悬浮大纲治理角标、重复浏览器**同源**）：
 *   · 「重复」的唯一定义是 `headingIndex.getExactDuplicates(coreTitle).length >= 2`
 *     —— 全文库（含本文档）出现 2 次及以上。**不照抄** floating-toc 的
 *     `getAllRelated()` 判据：那个不过滤当前文件，默认设置下几乎每个标题都算"已收录"，
 *     照抄会让满屏都是标记（2026-10-14 调研结论）。
 *   · 「已忽略 / 已处理」不取消标记，只降级成**极淡痕记**（用户拍板：留痕，不消失）。
 *
 * 标题文字从文档行解析（复用 heading-count 的 scanHeadings，它已正确处理
 * frontmatter 与代码围栏），行号即 0 基文档行 —— 与索引的 startLine 同源。
 */

import { scanHeadings } from "./heading-count.ts";

/** 一条「重复标题」标记。 */
export interface DupMarkEntry {
    /** 标题所在行（0-based） */
    line: number;
    /** 标题原文（去掉 `#` 前缀，tooltip / 面板用） */
    original: string;
    /** 归一化后的 coreTitle（索引键） */
    coreTitle: string;
    /** 全库出现总次数（含本文档；<2 表示不重复，调用方已过滤） */
    total: number;
    /** 本文档内出现次数（含本行） */
    sameFile: number;
    /** 标题层级 1~6 */
    level: number;
    /** 是否已被用户「忽略标题」 */
    ignored: boolean;
    /** 是否已在重复任务清单里处理过（done / ignored） */
    handled: boolean;
}

/** 装饰档位：full = 标准双实线；faint = 已忽略/已处理的极淡痕记。 */
export type DupMarkTier = "full" | "faint";

/** 取装饰档位（用户 2026-10-14 拍板：已忽略/已处理保留极淡标记，不消失）。 */
export function dupTier(ignored: boolean, handled: boolean): DupMarkTier {
    return ignored || handled ? "faint" : "full";
}

/** 角标文案：`×N`（N=全库总次数）。N<2 不该被标，返回空串兜底。 */
export function dupBadgeLabel(total: number): string {
    if (!Number.isFinite(total) || total < 2) return "";
    return total > 99 ? "×99+" : `×${total}`;
}

/**
 * 去掉 ATX 前缀（`## 标题` → `标题`）。与索引建库时的 `h.heading` 口径一致
 * （Obsidian 的 headings[].heading 不含 `#`）。
 */
export function stripHeadingMarks(text: string): string {
    return text.replace(/^[ \t]{0,3}#{1,6}[ \t]?/, "");
}

/** collectDupMarks 的注入面（索引能力由调用方提供，核心保持零依赖）。 */
export interface CollectDupOpts {
    /** 与 HeadingIndex.computeCoreTitle 完全一致的归一化（autoClean 一开就对得上） */
    coreTitleOf: (headingText: string) => string;
    /** 全库出现总次数（含本文档）；<2 即"不重复" */
    totalOf: (coreTitle: string) => number;
    /** 该 coreTitle 是否被用户忽略 */
    ignoredOf: (coreTitle: string) => boolean;
    /** 已处理（done/ignored）的 coreTitle 集合 */
    handled: Set<string>;
    /** 超过这个层级不标（默认 6；与收藏 maxLevel 同语义） */
    maxLevel?: number;
}

/**
 * 从文档行里收集「有重复的标题」（按行号升序）。
 *
 * 纯函数：不读盘、不碰索引对象本身，所有外部能力都从 opts 注入，
 * 因此可以在测试里用假计数函数完整验证判定逻辑。
 */
export function collectDupMarks(lines: string[], opts: CollectDupOpts): DupMarkEntry[] {
    const maxLevel = opts.maxLevel && opts.maxLevel > 0 ? opts.maxLevel : 6;
    const heads = scanHeadings(lines).filter((h) => h.level <= maxLevel);
    if (heads.length === 0) return [];

    // 一次算出所有标题的 coreTitle，再统计「本文档内同名数」
    const cores = heads.map((h) => opts.coreTitleOf(stripHeadingMarks(lines[h.line] ?? "")));
    const sameCounts = new Map<string, number>();
    for (const c of cores) {
        if (!c) continue;
        sameCounts.set(c, (sameCounts.get(c) ?? 0) + 1);
    }

    const out: DupMarkEntry[] = [];
    for (let i = 0; i < heads.length; i++) {
        const core = cores[i];
        if (!core) continue;
        const total = opts.totalOf(core);
        if (total < 2) continue; // 全文库只出现一次 → 不是重复
        const ignored = opts.ignoredOf(core);
        out.push({
            line: heads[i].line,
            original: stripHeadingMarks(lines[heads[i].line] ?? "").trim(),
            coreTitle: core,
            total,
            sameFile: sameCounts.get(core) ?? 1,
            level: heads[i].level,
            ignored,
            handled: opts.handled.has(core),
        });
    }
    return out;
}

// ── 疑似更名（标题体检）─────────────────────────────────────────────

/** 参与更名比对的标题（调用方从索引 / scanHeadings 映射进来，core 保持零依赖）。 */
export interface RenameCandidateInput {
    /** 0-based 行号 */
    line: number;
    /** 标题文字（不含 `#`） */
    text: string;
    /** 1~6 */
    level: number;
}

export interface RenameSuspect {
    line: number;
    original: string;
    level: number;
    /** 对照标题所在行 */
    counterpartLine: number;
    counterpart: string;
    /** extend = 一个标题是另一个的加长版；near = 只差一两个字 */
    relation: "extend" | "near";
    /** 差异字数（extend 是长度差，near 是编辑距离） */
    delta: number;
}

/** 比对用的归一化：去序号前缀、去标点空白、小写。只用于判相似，不回写。 */
export function renameKey(text: string): string {
    return text
        .replace(/^[\s　]*[0-9０-９一二三四五六七八九十]+[.、·）)\s　]+/, "")
        .replace(/[\s　]/g, "")
        .replace(/[，。；：、！？,.;:!?（）()「」『』“”"'《》<>\[\]【】—–\-~～]/g, "")
        .toLowerCase();
}

function editDistance(a: string, b: string): number {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const cur = [i];
        for (let j = 1; j <= b.length; j++) {
            cur[j] = Math.min(
                prev[j] + 1,
                cur[j - 1] + 1,
                prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
            );
        }
        prev = cur;
    }
    return prev[b.length];
}

/**
 * 找「疑似更名」的标题对：同一篇文档里两个标题**极其相似但不相同**，
 * 典型是改稿时把「台地的形成」改成了「台地的形成条件」，旧标题没删干净。
 *
 * 为什么只在同一篇文档内比：跨文档相似标题是主题关联（两篇笔记都可能叫「参考文献」），
 * 不是更名；跨文档比对会把整库的通用小标题全标出来，噪音远大于收益。
 *
 * 判据（宁可漏报，不可满屏）：
 *   · extend：一方是另一方的开头/结尾，短的一方 ≥3 字，长度差 1~6；
 *   · near  ：编辑距离 ≤2，两方都 ≥5 字，且互不包含；
 *   · 归一化后完全相同不算更名 —— 那是「重复」，另有它的标记。
 * 每个标题只保留最像的一个对照（差异最小者），避免一对多刷屏。
 */
export function findRenameSuspects(
    items: RenameCandidateInput[],
    opts?: { maxLevel?: number; maxPairs?: number }
): RenameSuspect[] {
    const maxLevel = opts?.maxLevel && opts.maxLevel > 0 ? opts.maxLevel : 6;
    const maxPairs = opts?.maxPairs && opts.maxPairs > 0 ? opts.maxPairs : 30;
    const pool = items
        .filter((it) => it.level <= maxLevel)
        .map((it) => ({ ...it, key: renameKey(it.text) }))
        .filter((it) => it.key.length >= 3);
    if (pool.length < 2) return [];

    const out: RenameSuspect[] = [];
    for (let i = 0; i < pool.length; i++) {
        let best: RenameSuspect | null = null;
        for (let j = 0; j < pool.length; j++) {
            if (i === j) continue;
            const a = pool[i];
            const b = pool[j];
            if (a.key === b.key) continue; // 完全相同 = 重复，不是更名
            const [shortKey, longKey] = a.key.length <= b.key.length ? [a.key, b.key] : [b.key, a.key];
            const gap = longKey.length - shortKey.length;
            let relation: "extend" | "near" | null = null;
            let delta = 0;
            if (
                shortKey.length >= 3 &&
                gap >= 1 &&
                gap <= 6 &&
                (longKey.startsWith(shortKey) || longKey.endsWith(shortKey))
            ) {
                relation = "extend";
                delta = gap;
            } else if (a.key.length >= 5 && b.key.length >= 5) {
                const d = editDistance(a.key, b.key);
                if (d >= 1 && d <= 2) {
                    relation = "near";
                    delta = d;
                }
            }
            if (!relation) continue;
            if (best && delta >= best.delta) continue;
            best = {
                line: a.line,
                original: a.text,
                level: a.level,
                counterpartLine: b.line,
                counterpart: b.text,
                relation,
                delta,
            };
        }
        if (best) out.push(best);
        if (out.length >= maxPairs) break;
    }
    return out;
}
