/**
 * 取数层：把四个真实扫描结果折成 `adapters.ts` 要的最小结构（3.0 序 5 第一步，2026-11-17）。
 *
 * 为什么单独一层：
 * - `adapters.ts` 只认最小 `Source` 结构（零 Obsidian 依赖、可单测），但它不知道
 *   「重复组」长在 `HeadingIndex` 里、链接问题长在 `LinkIssue`/`MlIssue` 里；
 * - 中间这层做**字段搬家 + 口径决定**，全部是纯函数，于是"指标算得对不对"能在做界面前验掉。
 *
 * 三个必须在取数时就定下来的口径（错了界面再准也没意义）：
 * 1. **重复率分母 = 索引里的标题数**（受层级范围 / 最小长度 / 忽略规则影响，不是全文标题数）；
 * 2. **相似组要先剔除已被精确重复吞掉的标题**：一个标题既在精确组又在相似组时，
 *    两处各报一次会让分子重复计数（同一处标题被算两遍）；
 * 3. **无效链接率分母 = 全部行内链接数（排除图片）**，不是"问题条数"——否则比率恒为 100%。
 */
import type {
    AnchorProblemInput,
    AnchorSource,
    DupGroupInput,
    DupSource,
    LinkProblemInput,
    LinkSource,
    ScoreSource,
    StructDocInput,
    StructProblemInput,
    StructSource,
} from "./adapters";

// ─────────────────────────── ① 重复标题 ───────────────────────────

/**
 * `HeadingIndex` 的最小读取口。
 * 刻意不 import `heading-index.ts`：那个文件 9 万行、依赖 Obsidian 运行时，
 * 拉进来会让本层无法单测；这里只要四个方法的结构兼容即可（TS 结构化类型）。
 */
export interface HeadingLike {
    filePath: string;
    position: { startLine: number };
}

export interface DuplicateIndexReader {
    getExactGroups(): Map<string, HeadingLike[]>;
    getSimilarGroups(): Array<Set<string>>;
    getSimilarGroup(coreTitle: string): HeadingLike[];
    getAllHeadings(): HeadingLike[];
}

/**
 * 精确组 + 相似组 → `DupSource`。
 *
 * 相似组的处理：先收集所有"已被精确重复占用"的标题，再从相似组里剔除它们的出现位置。
 * 剔除后不足两处的相似组直接丢弃（不构成组）。
 */
export function dupSourceFromIndex(index: DuplicateIndexReader): DupSource {
    const groups: DupGroupInput[] = [];
    const exactTitles = new Set<string>();

    const exact = index.getExactGroups();
    for (const [title, infos] of exact) {
        const occ = (infos ?? []).map((i) => ({ path: i.filePath, line: i.position.startLine }));
        if (occ.length < 2) continue;
        exactTitles.add(title);
        groups.push({ title, occurrences: occ, similar: false });
    }

    for (const set of index.getSimilarGroups() ?? []) {
        const titles = [...set].filter((t) => !exactTitles.has(t));
        if (titles.length === 0) continue;
        // 组内出现位置：以组里第一个未被精确组占用的标题为入口取全组
        const occ: Array<{ path: string; line: number }> = [];
        const seen = new Set<string>();
        for (const t of titles) {
            for (const info of index.getSimilarGroup(t) ?? []) {
                const path = info.filePath;
                const line = info.position.startLine;
                const key = `${path}#${line}`;
                if (seen.has(key)) continue;
                seen.add(key);
                occ.push({ path, line });
            }
        }
        if (occ.length < 2) continue;
        // 组名用组里第一个标题：界面后面会补「（相似）」，不必在此罗列整组标题
        groups.push({ title: titles[0], occurrences: occ, similar: true });
    }

    const totalHeadings = (index.getAllHeadings() ?? []).length;
    return { groups, totalHeadings };
}

// ─────────────────────────── ② 悬空锚点 ───────────────────────────

/** `LinkIssue` 的最小形状（`link-health-scan.ts` 里那个）。 */
export interface AnchorProblemLike {
    sourcePath: string;
    line: number;
    anchor: string;
    status: "renamed" | "ambiguous" | "lost";
    reason?: string;
}

export interface AnchorScanLike {
    issues: AnchorProblemLike[];
    /** 带标题锚点的链接总数（含正常的，作分母） */
    anchorLinkCount: number;
}

export function anchorSourceFromScan(scan: AnchorScanLike): AnchorSource {
    const problems: AnchorProblemInput[] = (scan.issues ?? []).map((i) => ({
        path: i.sourcePath,
        line: i.line,
        anchor: i.anchor,
        status: i.status,
        reason: i.reason,
    }));
    return { problems, totalAnchors: scan.anchorLinkCount ?? 0 };
}

// ─────────────────────────── ③ 无效链接 ───────────────────────────

/** `MlIssue` 的最小形状（`meaningless-links.ts` 里那个）。 */
export interface LinkProblemLike {
    path: string;
    line: number;
    text: string;
    dest: string;
    kind: string;
}

export interface LinkScanLike {
    issues: LinkProblemLike[];
    /** 全部行内链接数（排除图片），分母的一部分 */
    linkCount: number;
    /** 全部 wiki 链接 / 嵌入数，分母的另一部分；2026-11-17 之前漏了它，导致 214/179=100% */
    wikiLinkCount?: number;
}

export function linkSourceFromScan(scan: LinkScanLike): LinkSource {
    const problems: LinkProblemInput[] = (scan.issues ?? []).map((i) => ({
        path: i.path,
        line: i.line,
        text: i.text,
        target: i.dest,
        kind: i.kind,
    }));
    return { problems, totalLinks: (scan.linkCount ?? 0) + (scan.wikiLinkCount ?? 0) };
}

// ─────────────────────────── ④ 结构问题 ───────────────────────────

/** `outline-health.ts` 的 `HealthIssue` 最小形状。 */
export interface StructIssueLike {
    kind: string;
    heading: string;
    line: number;
    detail: string;
}

/**
 * 单篇体检报告 → 结构来源。
 *
 * 只收 3 类**结构性**问题（空章节 / 层级跳级 / 嵌套过深）；
 * `unbalanced`（占比失衡）与 `too-long`（章节过长）是"内容质量"而不是结构，
 * 混进「结构问题率」会让这个指标变味（一篇长文必然命中 too-long，等于惩罚篇幅）。
 */
export function structProblemOf(issue: StructIssueLike): StructProblemInput | null {
    if (issue.kind !== "empty" && issue.kind !== "level-skip" && issue.kind !== "too-deep") return null;
    return {
        kind: issue.kind,
        line: issue.line,
        heading: issue.heading,
        detail: issue.detail,
    };
}

export function structDocFromReport(
    path: string,
    issues: StructIssueLike[]
): StructDocInput {
    const problems: StructProblemInput[] = [];
    for (const it of issues ?? []) {
        const p = structProblemOf(it);
        if (p) problems.push(p);
    }
    return { path, problems };
}

export function structSourceFromDocs(docs: StructDocInput[], totalDocs: number): StructSource {
    return { docs: docs.filter((d) => (d.problems ?? []).length > 0), totalDocs };
}

// ─────────────────────────── ⑤ 低分章节 ───────────────────────────

export interface ScoredHeadingLike {
    path: string;
    line: number;
    /** 已剥离 `（★N）` 的标题文本 */
    title: string;
    /** 1–6 分；未评分的不要传进来 */
    score: number;
}

/**
 * 章节评分取数（纯函数）：只收带评分标记的章节，**未评分不算分母**。
 * 评分解析复用 `section-score-markup.parseScoreMark`（唯一真相源），本函数只做字段整理。
 */
export function scoreSourceFromHeadings(headings: ScoredHeadingLike[]): ScoreSource {
    const valid = (headings ?? []).filter(
        (h) => Number.isFinite(h?.score) && h.score >= 1 && h.score <= 6
    );
    return {
        headings: valid.map((h) => ({
            path: h.path,
            line: h.line,
            title: h.title,
            score: h.score,
        })),
        totalScored: valid.length,
    };
}
