/**
 * 四个体检来源 → `Issue[]`（3.0 序 3 第 2 步，2026-11-17）。
 *
 * 为什么分成「Source 结构 + 纯函数 adapter」两步：
 * - 四个来源的真实取数散在 `heading-index` / `link-health` / `meaningless-links` /
 *   `outline-health` 里，形状各不相同、还都带 Obsidian 类型；
 * - 这里只声明**最小输入结构**，界面层负责把真实数据塞进来。adapter 本身零依赖、可单测，
 *   于是"指标算得对不对"能在做界面之前就验掉。
 *
 * 两个刻意的设计选择：
 * 1. **重复组按「组」报，不是按「出现位置」报**：一组的 20 处若各报一条，
 *    列表会被同一件事刷屏；报一条 + title 里写「N 处」，用户才能"选一组去修"。
 * 2. **结构问题按「文档」报，不是按「问题」报**：指标口径本来就是"有结构问题的文档数"，
 *    而且用户修的时候也是"打开这篇去改"，不是"修第 37 行"。
 */
import {
    makeIssue,
    hashOf,
    type Issue,
    type IssueKind,
    type MetricKey,
} from "./issue";

export interface AdapterResult {
    issues: Issue[];
    /** 指标分子（与 issues.length 不一定相等，见文件头两个选择） */
    numerator: number;
    /** 指标分母 */
    denominator: number;
}

const EMPTY: AdapterResult = { issues: [], numerator: 0, denominator: 0 };

// ─────────────────────────── ① 重复标题 ───────────────────────────

export interface DupGroupInput {
    /** 组标题（`coreTitle` 或标题原文） */
    title: string;
    /** 该组出现的所有位置 */
    occurrences: Array<{ path: string; line: number }>;
    /** true = 相似组（不是精确重复） */
    similar?: boolean;
}

export interface DupSource {
    groups: DupGroupInput[];
    totalHeadings: number;
}

/**
 * 重复率 = 落在重复组里的标题数 / 总标题数。
 *
 * 注意分子是「**条数**」不是「组数」：一组里 20 处就是 20 个标题被重复占用，
 * 用组数当分子会让"一个标题出现 200 次"看起来和"2 个标题各出现 2 次"一样轻。
 */
export function adaptDuplicateSource(src: DupSource): AdapterResult {
    if (!src.groups.length) return { ...EMPTY, denominator: src.totalHeadings };
    let involved = 0;
    const issues: Issue[] = [];
    for (const g of src.groups) {
        const occ = g.occurrences ?? [];
        if (occ.length < 2) continue; // 一组不足两处，不构成重复
        involved += occ.length;
        const first = occ[0];
        issues.push(
            makeIssue({
                kind: "dup-heading",
                title: `「${g.title}」出现 ${occ.length} 处${g.similar ? "（相似）" : ""}`,
                // 组标题进 id：同一标题若在两次扫描间出现在不同位置，应算同一组问题
                discriminator: `${g.similar ? "sim" : "exact"}:${g.title}`,
                location: { path: first.path, line: first.line },
                fixHint: g.similar ? "compare-similar" : "merge-duplicate",
            }),
        );
    }
    return { issues, numerator: involved, denominator: src.totalHeadings };
}

// ─────────────────────────── ② 悬空锚点 ───────────────────────────

export interface AnchorProblemInput {
    path: string;
    line: number;
    /** 被引用的锚点（`[[笔记#这里]]` 的「这里」） */
    anchor: string;
    /** `renamed` = 疑似改名；`ambiguous` = 多个候选；`lost` = 找不到 */
    status: "renamed" | "ambiguous" | "lost";
    reason?: string;
}

export interface AnchorSource {
    problems: AnchorProblemInput[];
    /** 全部锚点引用数（分母；ok 的也算进去） */
    totalAnchors: number;
}

const ANCHOR_STATUS_LABEL: Record<AnchorProblemInput["status"], string> = {
    renamed: "疑似改名",
    ambiguous: "多个候选",
    lost: "找不到目标",
};

/** 悬空锚点率 = 有问题的锚点引用 / 全部锚点引用。 */
export function adaptAnchorSource(src: AnchorSource): AdapterResult {
    const issues = src.problems.map((p) =>
        makeIssue({
            kind: "dangling-anchor",
            title: `锚点「#${p.anchor}」${ANCHOR_STATUS_LABEL[p.status]}${p.reason ? ` · ${p.reason}` : ""}`,
            discriminator: `${p.anchor}:${p.status}`,
            location: { path: p.path, line: p.line },
            fixHint: "fix-anchor",
            // 找不到目标比"疑似改名"更该先看：前者链接已经断了
            severity: p.status === "lost" ? "high" : "medium",
        }),
    );
    return { issues, numerator: issues.length, denominator: src.totalAnchors };
}

// ─────────────────────────── ③ 无效链接 ───────────────────────────

export interface LinkProblemInput {
    path: string;
    line: number;
    /** 链接文字 */
    text: string;
    /** 括号里的目标串原文 */
    target: string;
    /** 分类（沿用 meaningful-links 的 kind：deadlink / pageref / suspect / emptylabel…） */
    kind: string;
}

export interface LinkSource {
    problems: LinkProblemInput[];
    /** 全部行内链接数（排除图片；分母） */
    totalLinks: number;
}

/** 无效链接率 = 无效行内链接 / 全部行内链接（排除图片）。 */
export function adaptLinkSource(src: LinkSource): AdapterResult {
    const issues = src.problems.map((p) =>
        makeIssue({
            kind: "invalid-link",
            title: `无效链接「${p.text || "无文字"}」→ ${p.target}（${p.kind}）`,
            discriminator: `${p.target}:${p.kind}:${p.text}`,
            location: { path: p.path, line: p.line },
            fixHint: "remove-link",
        }),
    );
    return { issues, numerator: issues.length, denominator: src.totalLinks };
}

// ─────────────────────────── ④ 结构问题 ───────────────────────────

export interface StructProblemInput {
    /** `empty` 空章节 / `level-skip` 层级跳级 / `too-deep` 嵌套过深 */
    kind: "empty" | "level-skip" | "too-deep";
    line: number;
    heading: string;
    detail: string;
}

export interface StructDocInput {
    path: string;
    problems: StructProblemInput[];
}

export interface StructSource {
    docs: StructDocInput[];
    /** 参与体检的文档数（分母） */
    totalDocs: number;
}

const STRUCT_KIND_MAP: Record<StructProblemInput["kind"], IssueKind> = {
    empty: "struct-empty",
    "level-skip": "struct-level-skip",
    "too-deep": "struct-too-deep",
};

/** 结构问题率 = 有结构问题的文档数 / 全部文档数。 */
export function adaptStructSource(src: StructSource): AdapterResult {
    let affectedDocs = 0;
    const issues: Issue[] = [];
    for (const d of src.docs) {
        const ps = d.problems ?? [];
        if (!ps.length) continue;
        affectedDocs++;
        // 按 kind 计数写进标题：用户看一眼就知道"这篇主要是什么毛病"
        const byKind = new Map<IssueKind, number>();
        for (const p of ps) {
            const k = STRUCT_KIND_MAP[p.kind];
            byKind.set(k, (byKind.get(k) ?? 0) + 1);
        }
        const parts = [...byKind.entries()].map(([k, n]) => `${k}:${n}`);
        // 严重度取本篇最重的一个：有跳级就按 medium，否则 low
        const first = ps[0];
        issues.push(
            makeIssue({
                kind: STRUCT_KIND_MAP[first.kind],
                title: `${ps.length} 处结构问题（${parts.join(" · ")}）· ${first.detail}`,
                discriminator: `struct:${d.path}`,
                location: { path: d.path, line: first.line },
                fixHint: "open-doc",
                severity: ps.some((p) => p.kind === "level-skip") ? "medium" : "low",
            }),
        );
    }
    return { issues, numerator: affectedDocs, denominator: src.totalDocs };
}

// ───────────────────── ⑤ 低分章节（2026-11-17 加） ─────────────────────

export interface ScoredHeadingInput {
    path: string;
    line: number;
    /** 已剥离 `（★N）` 标记的标题（只用于显示，不进身份判定） */
    title: string;
    /** 行尾评分标记解析出的 1–6 分；未评分的章节不在 source 里 */
    score: number;
}

export interface ScoreSource {
    headings: ScoredHeadingInput[];
    /** 有评分的章节数（分母）；未评分不算进来，避免"没打分 = 差" */
    totalScored: number;
}

/**
 * 低分章节率 = 「待整」章节数 / 有评分的章节数。
 *
 * ⚠️ 口径按 `section-score.ts:153` 的**唯一定义**：`score <= 1` 才是「待整」，
 * 2 分是「良」。我在提案里一度写成 ≤2，查代码后纠正 —— 指标必须和
 * 大纲看板的「待整」榜单对得上，否则用户点下钻会看到对不上的数字。
 */
export function adaptScoreSource(src: ScoreSource): AdapterResult {
    const headings = src?.headings ?? [];
    const low = headings.filter((h) => h.score <= 1);
    const issues = low.map((h) =>
        makeIssue({
            kind: "low-score",
            title: `「${h.title}」评分 ★${h.score}（待整）`,
            discriminator: `${h.title}:${h.score}`,
            location: { path: h.path, line: h.line },
            fixHint: "open-doc",
        }),
    );
    return {
        issues,
        numerator: low.length,
        denominator: src?.totalScored ?? 0,
    };
}

/** 五个来源一把跑完（界面层只需调这一个）。score 可选：旧单测/旧调用仍可用。 */
export function adaptAll(sources: {
    duplicate: DupSource;
    anchor: AnchorSource;
    link: LinkSource;
    struct: StructSource;
    score?: ScoreSource;
}): Record<MetricKey, AdapterResult> {
    return {
        duplicate: adaptDuplicateSource(sources.duplicate),
        "dangling-anchor": adaptAnchorSource(sources.anchor),
        "invalid-link": adaptLinkSource(sources.link),
        structure: adaptStructSource(sources.struct),
        "low-score": adaptScoreSource(sources.score ?? { headings: [], totalScored: 0 }),
    };
}

/** 仅用于测试/调试：把一组标题路径折叠成短串，方便肉眼核对 id 是否稳定。 */
export function debugFingerprint(path: string, line: number): string {
    return hashOf(`${path}#${line}`);
}
