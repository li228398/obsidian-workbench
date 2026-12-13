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

import { scanHeadings } from "./heading-count";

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
