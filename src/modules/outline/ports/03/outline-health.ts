/**
 * 章节健康度分析（纯逻辑，不依赖 Obsidian 运行时 —— 便于单测）。
 *
 * 体检五类问题：
 *   ① 空章节：标题下没有正文（有子标题的不算——那是分组标题，不是空章节）
 *   ② 层级跳级：H1 直接跳 H3 这种跨级
 *   ③ 嵌套过深：层级超过阈值（默认 H5/H6）
 *   ④ 占比失衡：某个分节占了全文过大比例（默认 > 50%），提示该拆
 *   ⑤ 章节过长：**自身正文**超过字数上限（默认 3000），提示该拆
 *      ⚠️ ⑤ 与 ④ 是两件事：④ 是相对全文的比例，⑤ 是绝对字数。
 *      一篇 10 万字的笔记若每节各占 20%，④ 一条都不报——但每节其实都太长了，得靠 ⑤。
 *
 * 设计要点（改动前请先读）：
 * - 字数口径复用 `utils` 的 countChineseChars / countEnglishWords，与「大纲字数」面板一致，
 *   由设置 `wordCountMode` 决定按「字」还是「词」。
 * - ⚠️ 每个标题的字数分**两个口径**，别混用：
 *     · ownCount        = 到「第一个子标题」为止的**自身正文**（用于判空）
 *     · sectionTotal    = 到「下一个同级或更高级标题」为止的**整节（含子章节）**（用于占比）
 *   如果把 sectionTotal 当成 ownCount，父章节会被误判为"非空"。
 * - 区间用倒序单调栈一次求出（O(n)），不要对每个标题向后全扫（O(n²)，大文档会卡）。
 * - 占比分析的层级 = **最浅的、且至少有两个标题的层级**（通常是 H2，即"分节层"）。
 *   直接取最浅层级会踩坑：多数笔记只有一个 H1（文档标题），那它恒等于 100%，必然误报。
 */
import { countChineseChars, countEnglishWords } from "./utils";
import { collectDomainH1s } from "./domain-heading";

export type HealthIssueKind = "empty" | "level-skip" | "too-deep" | "unbalanced" | "too-long";

export interface OutlineHeadingLite {
    heading: string;
    level: number;
    startLine: number;
}

export interface HealthIssue {
    kind: HealthIssueKind;
    /** 标题原文 */
    heading: string;
    /** 标题层级 1~6 */
    level: number;
    /** 标题所在行（0 基），用于跳转 */
    line: number;
    /** 给用户的具体说明 */
    detail: string;
    /** 仅 unbalanced：占全文比例（0~1） */
    share?: number;
    /** 仅 too-long：该章节自身正文字数（报告里按它降序，先拆最肥的那节） */
    words?: number;
}

export interface HealthReport {
    /** 全文计数（各顶层分节之和；按 mode 计字/词） */
    totalCount: number;
    /** 占比分析所采用的层级；0 = 未做占比分析（层级不足或全文太短） */
    analysisLevel: number;
    issues: HealthIssue[];
}

export interface HealthOptions {
    mode: "chinese" | "english";
    /** 自身正文字数 < 该值视为空章节（默认 1，即 0 字才算空） */
    emptyThreshold?: number;
    /** 层级 > 该值视为嵌套过深（默认 4，即 H5/H6） */
    maxDepth?: number;
    /** 单个分节占比 > 该值视为失衡（默认 0.5） */
    shareThreshold?: number;
    /** 全文计数低于该值不做占比分析（默认 200），避免短笔记全是噪音 */
    minTotalForShare?: number;
    /**
     * 单个章节的**自身正文**超过该字数视为过长，提示该拆（默认 3000；<=0 关闭此项）。
     * ⚠️ 判的是 ownCount（自身正文，不含子章节）而不是整节：一个挂了 20 个子章节的
     * 父节整节上万字，但它自己并没写多少——那种结构本来就是健康的，用整节判会全误报。
     */
    sectionWordLimit?: number;
}

/** 默认阈值（与上方 HealthOptions 注释保持一致） */
export const DEFAULT_HEALTH_THRESHOLDS = {
    emptyThreshold: 1,
    maxDepth: 4,
    shareThreshold: 0.5,
    minTotalForShare: 200,
    sectionWordLimit: 3000,
} as const;

function pick(value: number | undefined, fallback: number): number {
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/**
 * 分析一篇笔记的章节健康度。
 * @param headings 按文档顺序排列的标题（metadataCache 的 headings 即为文档顺序）
 * @param lines    笔记按 \n 拆分后的行
 */
export function analyzeOutlineHealth(
    headings: OutlineHeadingLite[],
    lines: string[],
    options: HealthOptions
): HealthReport {
    // S5：领域容器 H1 只是分组容器、不是章节；摘掉它再判层级，
    // 否则「H1 领域 → H3 章节」会被误报成假跳级。
    const domainH1Lines = new Set(collectDomainH1s(lines).map(d => d.line));
    if (domainH1Lines.size) {
        headings = headings.filter(h => !(h.level === 1 && domainH1Lines.has(h.startLine)));
    }
    const n = headings.length;
    const empty: HealthReport = { totalCount: 0, analysisLevel: 0, issues: [] };
    if (n === 0) return empty;

    const count = (text: string): number =>
        options.mode === "english" ? countEnglishWords(text) : countChineseChars(text);

    const emptyThreshold = pick(options.emptyThreshold, DEFAULT_HEALTH_THRESHOLDS.emptyThreshold);
    const maxDepth = pick(options.maxDepth, DEFAULT_HEALTH_THRESHOLDS.maxDepth);
    const shareThreshold = pick(options.shareThreshold, DEFAULT_HEALTH_THRESHOLDS.shareThreshold);
    const minTotalForShare = pick(options.minTotalForShare, DEFAULT_HEALTH_THRESHOLDS.minTotalForShare);
    const sectionWordLimit = pick(
        options.sectionWordLimit,
        DEFAULT_HEALTH_THRESHOLDS.sectionWordLimit
    );
    const unit = options.mode === "english" ? "词" : "字";

    // 倒序单调栈：一次遍历求出每个标题右侧第一个「同级或更高级」标题（整节结束位置）
    const nextSameOrHigher = new Array<number>(n).fill(-1);
    const mono: number[] = [];
    for (let i = n - 1; i >= 0; i--) {
        while (mono.length > 0 && headings[mono[mono.length - 1]].level > headings[i].level) {
            mono.pop();
        }
        nextSameOrHigher[i] = mono.length > 0 ? mono[mono.length - 1] : -1;
        mono.push(i);
    }

    const ownCount = new Array<number>(n).fill(0);
    const sectionTotal = new Array<number>(n).fill(0);
    let minLevel = 6;
    const levelCount = new Array<number>(7).fill(0);

    for (let i = 0; i < n; i++) {
        const h = headings[i];
        if (h.level < minLevel) minLevel = h.level;
        if (h.level >= 1 && h.level <= 6) levelCount[h.level]++;

        const start = h.startLine + 1;
        const sectionEnd =
            nextSameOrHigher[i] >= 0
                ? headings[nextSameOrHigher[i]].startLine - 1
                : lines.length - 1;

        sectionTotal[i] = count(lines.slice(start, Math.max(start, sectionEnd + 1)).join("\n"));

        // 自身正文止于「第一个子标题」；没有子标题时就是整节
        const hasChildren = i + 1 < n && headings[i + 1].level > h.level;
        const ownEnd = hasChildren ? Math.min(sectionEnd, headings[i + 1].startLine - 1) : sectionEnd;
        ownCount[i] = count(lines.slice(start, Math.max(start, ownEnd + 1)).join("\n"));
    }

    // 全文计数 = 各顶层分节之和（避免把子章节重复计入）
    let totalCount = 0;
    for (let i = 0; i < n; i++) {
        if (headings[i].level === minLevel) totalCount += sectionTotal[i];
    }

    // 占比分析层级：最浅的、且至少有两个标题的层级（通常是 H2 这个"分节层"）
    let analysisLevel = 0;
    for (let lv = minLevel; lv <= 6; lv++) {
        if (levelCount[lv] >= 2) {
            analysisLevel = lv;
            break;
        }
    }

    const issues: HealthIssue[] = [];
    for (let i = 0; i < n; i++) {
        const h = headings[i];
        const hasChildren = i + 1 < n && headings[i + 1].level > h.level;

        // ① 空章节：没有子标题（不是分组标题）且自身没有正文
        if (!hasChildren && ownCount[i] < emptyThreshold) {
            issues.push({
                kind: "empty",
                heading: h.heading,
                level: h.level,
                line: h.startLine,
                detail: "该标题下没有正文",
            });
        }

        // ② 层级跳级：比上一个标题深了 2 层及以上
        if (i > 0 && h.level - headings[i - 1].level > 1) {
            issues.push({
                kind: "level-skip",
                heading: h.heading,
                level: h.level,
                line: h.startLine,
                detail: `上一节是 H${headings[i - 1].level}，这里直接跳到 H${h.level}`,
            });
        }

        // ③ 嵌套过深
        if (h.level > maxDepth) {
            issues.push({
                kind: "too-deep",
                heading: h.heading,
                level: h.level,
                line: h.startLine,
                detail: `层级 H${h.level}，已超过 ${maxDepth} 层`,
            });
        }

        // ⑤ 章节过长：判**自身正文**而不是整节（理由见 HealthOptions.sectionWordLimit 注释）
        if (sectionWordLimit > 0 && ownCount[i] > sectionWordLimit) {
            issues.push({
                kind: "too-long",
                heading: h.heading,
                level: h.level,
                line: h.startLine,
                detail: `自身正文 ${ownCount[i].toLocaleString()} ${unit}，超过上限 ${sectionWordLimit.toLocaleString()}`,
                words: ownCount[i],
            });
        }
    }

    // ④ 占比失衡
    if (analysisLevel > 0 && totalCount >= minTotalForShare) {
        for (let i = 0; i < n; i++) {
            if (headings[i].level !== analysisLevel) continue;
            const share = totalCount > 0 ? sectionTotal[i] / totalCount : 0;
            if (share > shareThreshold) {
                issues.push({
                    kind: "unbalanced",
                    heading: headings[i].heading,
                    level: headings[i].level,
                    line: headings[i].startLine,
                    detail: `占全文 ${Math.round(share * 100)}%，可能该拆分`,
                    share,
                });
            }
        }
    }

    issues.sort((a, b) => a.line - b.line);
    return { totalCount, analysisLevel, issues };
}

/** 四类问题的展示元信息（弹窗分组用） */
export const HEALTH_KIND_META: Record<HealthIssueKind, { label: string; icon: string }> = {
    empty: { label: "空章节（标题下没有正文）", icon: "circle-dashed" },
    "level-skip": { label: "层级跳级（如 H1 直接到 H3）", icon: "chevrons-down-up" },
    "too-deep": { label: "嵌套过深（超过 4 层）", icon: "layers-3" },
    unbalanced: { label: "占比失衡（单节过大）", icon: "scale" },
    "too-long": { label: "章节过长（自身正文超过上限）", icon: "ruler" },
};

/** 弹窗分组时的固定展示顺序 */
export const HEALTH_KIND_ORDER: HealthIssueKind[] = [
    "empty",
    "level-skip",
    "too-deep",
    "unbalanced",
    "too-long",
];
