/**
 * 全库大纲看板的聚合计算（纯函数，零 obsidian 依赖，可直接 node:test）。
 *
 * ## 数据源为什么是 metadataCache 而不是 headingIndex
 * `headingIndex.getAllHeadings()` 是**重复检测口径**：默认只收 H1–H3、≥5 字、
 * 且已按排除/忽略规则过滤。拿它做「各等级大纲数量」会漏掉 H4+ 与短标题，
 * 用户会看到「明明有 H4 却统计为 0」。所以视图侧遍历
 * `metadataCache.getFileCache(file).headings`（原始 H1–H6，零额外读盘）。
 *
 * ## 评分从哪读
 * 评分写在标题行尾（`方法（★5）`），所以 `title` 原文就带分数，
 * 用 `parseScoreMark` 解析、`stripScoreMark` 剥离显示，不需要任何额外存储。
 *
 * ## 文档评分口径（2026-11-11 v2）
 * 文档分走 `computeDocScore`，与「悬浮大纲面板顶部那个数字」**同一套算法**，
 * 并且**不看等级筛选** —— 等级筛选是给「章节统计」用的，若拿它过滤文档分，
 * 把评分打在 H4/H5 上的人会永远看不到文档评分（这是 v1 的真 bug）。
 */
import { groupByDomain, type DomainH1InFile } from "./domain-heading";
import { computeDocScore } from "./section-score";
import { isExcludedMark, parseScoreMark, stripScoreMark } from "./section-score-markup";

export interface BoardHeading {
    filePath: string;
    line: number;
    level: number;
    /** 标题原文，可能带「（★N）」 */
    title: string;
}

export interface BoardOptions {
    /** 只统计这些等级；空数组 = 全部等级 */
    levels: number[];
    /** 全库领域 H1（来自 headingIndex.getAllDomainH1s） */
    domainH1s?: ReadonlyArray<DomainH1InFile>;
    /** 领域 id → 显示名；不传则原样显示 id */
    domainName?: (id: string) => string;
}

export interface BoardLevelStat {
    level: number;
    total: number;
    scored: number;
    /** 已评分章节的平均分（1 位小数）；一章未评时为 null */
    avg: number | null;
}

export interface BoardDomainStat {
    domain: string;
    total: number;
    scored: number;
    avg: number | null;
}

/**
 * 领域维度的完整拆解（2026-11-11 加）：「领域评分榜」与「按领域下钻未评分」共用一份，
 * 别在视图里再算一遍 —— 同一个数在两张卡里不一致最容易让人怀疑看板坏了。
 */
export interface DomainBreakdown {
    domain: string;
    total: number;
    scored: number;
    /** 已评章节均分；一章未评为 null */
    avg: number | null;
    high: number;
    low: number;
    /** 未评分章节数（`★×` 不相关不计入） */
    unscored: number;
    /** 该领域未评分章节（最多 itemLimit 条），给下钻展开用 */
    unscoredItems: BoardHeading[];
}

export interface BoardStats {
    total: number;
    scored: number;
    unscored: number;
    /** 被标「（★×）不相关」的章节数（既不算已评，也不进未评分清单） */
    excluded: number;
    /** 1–6 各档数量，下标 0 对应 1 分 */
    scoreDist: number[];
    levels: BoardLevelStat[];
    domains: BoardDomainStat[];
    /** 领域完整拆解（给评分榜 / 未评分下钻）；domains 是它的精简投影 */
    domainDetails: DomainBreakdown[];
    /** 5–6 分，分数降序 */
    high: Array<BoardHeading & { score: number }>;
    /** 1–2 分，分数升序 */
    low: Array<BoardHeading & { score: number }>;
    /** 未评分章节（最多 200 条，防止视图 DOM 爆掉） */
    unscoredList: BoardHeading[];
}

const UNSCORED_LIMIT = 200;

function round1(n: number): number {
    return Math.round(n * 10) / 10;
}

/**
 * 领域拆解：用现成的 `groupByDomain`（向上最近的领域 H1）分组，再按章节算分。
 * 纯函数、零 IO；`★×` 不相关既不算已评也不算未评，与 `buildBoardStats` 同口径。
 */
export function buildDomainBreakdown(
    headings: BoardHeading[],
    domainH1s: ReadonlyArray<DomainH1InFile> | undefined,
    nameOf: (id: string) => string,
    itemLimit = 12
): DomainBreakdown[] {
    if (!domainH1s || domainH1s.length === 0) return [];
    // 领域容器 H1 是**分组容器、不是章节**（与 outline-health.ts 同口径）：
    // 不剔掉它，每个领域都会凭空多一条「未评分章节」，点开还是个空壳标题。
    const containers = new Set(domainH1s.map((d) => `${d.filePath}:${d.line}`));
    const works = headings.filter((h) => !containers.has(`${h.filePath}:${h.line}`));
    const grouped = groupByDomain(works, domainH1s, nameOf);
    const out: DomainBreakdown[] = [];
    for (const [domain, items] of grouped) {
        let scored = 0;
        let sum = 0;
        let high = 0;
        let low = 0;
        let unscored = 0;
        const unscoredItems: BoardHeading[] = [];
        for (const it of items) {
            const s = parseScoreMark(it.title);
            if (s === null) {
                if (!isExcludedMark(it.title)) {
                    unscored++;
                    if (unscoredItems.length < itemLimit) unscoredItems.push(it);
                }
                continue;
            }
            scored++;
            sum += s;
            if (s >= 5) high++;
            else if (s <= 2) low++;
        }
        out.push({
            domain,
            total: items.length,
            scored,
            avg: scored > 0 ? round1(sum / scored) : null,
            high,
            low,
            unscored,
            unscoredItems,
        });
    }
    out.sort((a, b) => b.total - a.total || a.domain.localeCompare(b.domain));
    return out;
}

export function buildBoardStats(headings: BoardHeading[], opts: BoardOptions): BoardStats {
    const levelSet = new Set(opts.levels ?? []);
    const rows =
        levelSet.size === 0
            ? headings.slice()
            : headings.filter((h) => levelSet.has(h.level));

    const scoreDist = [0, 0, 0, 0, 0, 0];
    const high: BoardStats["high"] = [];
    const low: BoardStats["low"] = [];
    const unscoredList: BoardHeading[] = [];
    const byLevel = new Map<number, { total: number; scored: number; sum: number }>();
    let scored = 0;
    let excluded = 0;

    for (const h of rows) {
        const score = parseScoreMark(h.title);
        const lv = byLevel.get(h.level) ?? { total: 0, scored: 0, sum: 0 };
        lv.total++;
        if (score === null) {
            // 「（★×）」= 明确标为不相关：不算未评分，否则会被催着去打分
            if (isExcludedMark(h.title)) excluded++;
            else unscoredList.push(h);
        } else {
            scored++;
            scoreDist[score - 1]++;
            lv.scored++;
            lv.sum += score;
            if (score >= 5) high.push({ ...h, score });
            else if (score <= 2) low.push({ ...h, score });
        }
        byLevel.set(h.level, lv);
    }

    // 单一真相源：领域卡 / 评分榜 / 未评分下钻全部从这一份投影出去
    const domainDetails = buildDomainBreakdown(rows, opts.domainH1s, opts.domainName ?? ((id) => id));
    const domains: BoardDomainStat[] = domainDetails.map((d) => ({
        domain: d.domain,
        total: d.total,
        scored: d.scored,
        avg: d.avg,
    }));

    high.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
    low.sort((a, b) => a.score - b.score || a.title.localeCompare(b.title));

    return {
        total: rows.length,
        scored,
        unscored: rows.length - scored - excluded,
        excluded,
        scoreDist,
        levels: [...byLevel.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([level, v]) => ({
                level,
                total: v.total,
                scored: v.scored,
                avg: v.scored > 0 ? round1(v.sum / v.scored) : null,
            })),
        domains,
        domainDetails,
        high,
        low,
        unscoredList: unscoredList.slice(0, UNSCORED_LIMIT),
    };
}

/** 文档里一个打过分的章节（给看板就地展开用）。 */
export interface DocSectionScore {
    title: string;
    level: number;
    line: number;
    score: number;
}

export interface DocHighlight {
    filePath: string;
    /** 文档加权分（1 位小数） */
    score: number;
    ratedCount: number;
    peakCount: number;
    /** 该文档里的 **★5–★6 章节**（分数降序，最多 sectionsLimit 条） */
    sections: DocSectionScore[];
}

export interface DocHighlightOptions {
    /**
     * 文档分下限（1–6 制），默认 **5.0**。
     * 2026-11-11 用户拍板：「高分文档不要等于四分的，只有五分和六分的才是特殊的」——
     * 4 分是正常档，不是特殊档，不能进高分榜。
     */
    minScore?: number;
    /** 最多列几篇，默认 12 */
    limit?: number;
    /** 每篇最多带几条章节明细，默认 12 */
    sectionsLimit?: number;
}

/**
 * 每篇文档的加权分，只保留高分文档（用户要求：只展示高分，省得全库刷屏）。
 *
 * - **两条门槛缺一不可**（2026-11-11）：文档分 ≥ `minScore`（默认 5.0）
 *   **且**至少有一章 ★5 / ★6（`peakCount ≥ 1`）。只把 4 分章节打了一堆的文档不算特殊。
 * - **不看等级筛选**：与悬浮大纲顶部的文档评分同口径（`computeDocScore` 吃该文档全部已评章节）。
 * - 未评分章节不参与：看板不读正文，拿不到自动建议分，硬塞 0 分会把文档分压低。
 * - 已评 1 章的文档也列出来（视图标「样本少 · 参考」）：否则刚打分的人永远看不到这张卡，
 *   会以为「文档评分没做」——这正是 v1 的门槛（≥2 章）踩出来的坑。
 * - 展开明细只给 ★5–★6 章节：4 分章节仍计入 `ratedCount`，但不在「高分」清单里喧宾夺主。
 */
export function buildDocHighlights(
    headings: BoardHeading[],
    opts: DocHighlightOptions = {}
): DocHighlight[] {
    const minScore = opts.minScore ?? 5;
    const limit = opts.limit ?? 12;
    const sectionsLimit = opts.sectionsLimit ?? 12;

    const byFile = new Map<string, DocSectionScore[]>();
    for (const h of headings) {
        const s = parseScoreMark(h.title);
        if (s === null) continue;
        const arr = byFile.get(h.filePath) ?? [];
        arr.push({ title: h.title, level: h.level, line: h.line, score: s });
        byFile.set(h.filePath, arr);
    }

    const out: DocHighlight[] = [];
    for (const [filePath, rated] of byFile) {
        const r = computeDocScore(rated.map((s) => ({ score: s.score })));
        // 4 分档不算特殊：文档分不到下限、或压根没有一章 ★5/★6，都不进高分榜
        if (!r || r.score < minScore || r.peakCount < 1) continue;
        const highSections = rated
            .filter((s) => s.score >= 5)
            .sort((a, b) => b.score - a.score || a.line - b.line);
        const score1 = Math.round(r.score * 10) / 10;
        out.push({
            filePath,
            score: score1,
            ratedCount: r.ratedCount,
            peakCount: r.peakCount,
            sections: highSections.slice(0, sectionsLimit),
        });
    }
    // 同分时章数多的靠前（样本更足），再按路径稳定排序
    out.sort(
        (a, b) =>
            b.score - a.score || b.ratedCount - a.ratedCount || a.filePath.localeCompare(b.filePath)
    );
    return out.slice(0, limit);
}

/** 路径 → 便于阅读的文件名（去目录、去 `.md`）。 */
export function fileLabel(filePath: string): string {
    const base = (filePath ?? "").split("/").pop() ?? "";
    return base.replace(/\.md$/i, "");
}

/** 评分覆盖率（0–100，按已评分章节占比）；看不见数据时视图显示「尚未评分」 */
export function scoreCoveragePct(stats: Pick<BoardStats, "total" | "scored">): number {
    if (stats.total <= 0) return 0;
    return Math.round((stats.scored / stats.total) * 100);
}

/* ────────────────────────────────────────────────────────────────────────────
 * 结构体检（2026-11-11 加）：只用 metadataCache.headings 的「层级 + 行号 + 文本」，
 * 不读任何正文、不建缓存。全库 1735 篇也只是在内存里走一遍线性扫描。
 *
 * 与 `outline-health.ts` 的区别**必须说清**：那个是「单篇深度体检」，要读整篇正文
 * （字数 / 占比 / 过长），放到全库看板里就得读 1735 个文件 —— 与「零额外 IO」冲突。
 * 这里只报**光看大纲结构就能确定**的四类问题，是「下限」不是「全量体检」。
 * ──────────────────────────────────────────────────────────────────────────── */

export type StructureIssueKind = "level-skip" | "adjacent-empty" | "duplicate-sibling" | "too-deep";

export interface StructureIssue {
    kind: StructureIssueKind;
    filePath: string;
    line: number;
    level: number;
    title: string;
    detail: string;
}

export interface StructureStats {
    levelSkip: number;
    adjacentEmpty: number;
    duplicateSibling: number;
    tooDeep: number;
    /** 四类之和 */
    total: number;
    /** 有大纲的文档数（给卡片副标题用） */
    docCount: number;
    /** 明细（最多 limit 条），按「文件顺序 + 行号」稳定排序 */
    issues: StructureIssue[];
}

export const STRUCTURE_LABELS: Record<StructureIssueKind, string> = {
    "level-skip": "层级跳级",
    "adjacent-empty": "紧邻空节",
    "duplicate-sibling": "同名子标题",
    "too-deep": "嵌套过深",
};

export function buildStructureStats(headings: BoardHeading[], limit = 200): StructureStats {
    const byFile = new Map<string, BoardHeading[]>();
    for (const h of headings) {
        const arr = byFile.get(h.filePath) ?? [];
        arr.push(h);
        byFile.set(h.filePath, arr);
    }
    const counts: Record<StructureIssueKind, number> = {
        "level-skip": 0,
        "adjacent-empty": 0,
        "duplicate-sibling": 0,
        "too-deep": 0,
    };
    const issues: StructureIssue[] = [];
    const push = (kind: StructureIssueKind, h: BoardHeading, detail: string): void => {
        counts[kind]++;
        if (issues.length < limit) {
            issues.push({ kind, filePath: h.filePath, line: h.line, level: h.level, title: h.title, detail });
        }
    };

    for (const raw of byFile.values()) {
        // collect() 本来就是文档顺序，这里再排一次，挡住调用方乱序传入
        const hs = raw.slice().sort((a, b) => a.line - b.line);
        // 父栈：parentAt[level] = 该层最近的标题文本（用来拼「同名子标题」的父键）
        const parentAt: string[] = [];
        const seen = new Set<string>();
        for (let i = 0; i < hs.length; i++) {
            const cur = hs[i];
            const prev = i > 0 ? hs[i - 1] : null;
            const name = stripScoreMark(cur.title).trim().toLowerCase();

            if (prev && cur.level - prev.level > 1) {
                push("level-skip", cur, `H${prev.level} → H${cur.level}，中间缺 H${prev.level + 1}`);
            }
            // 「紧邻」是确定无疑的空节：两行标题挨着，中间连一行正文都放不下。
            // 下一行是更深层级时属于分组标题（有子节），不算空节。
            if (prev && cur.line === prev.line + 1 && cur.level <= prev.level) {
                push("adjacent-empty", prev, "标题下紧接下一个标题，没有正文");
            }
            if (cur.level >= 5) {
                push("too-deep", cur, `H${cur.level}，超过常用 H4 深度`);
            }

            parentAt.length = cur.level;
            const parentKey = parentAt.join("›");
            // 同一父、同一层级、同名 → 易混淆；忽略纯空白标题
            if (name) {
                const key = `${parentKey}|${cur.level}|${name}`;
                if (seen.has(key)) push("duplicate-sibling", cur, `同一父节下已有「${stripScoreMark(cur.title)}」`);
                else seen.add(key);
            }
            parentAt[cur.level] = name;
        }
        // 每张文档独立计数（seen / parentAt 都在循环内新建），不会跨文件误判同名
    }

    return {
        levelSkip: counts["level-skip"],
        adjacentEmpty: counts["adjacent-empty"],
        duplicateSibling: counts["duplicate-sibling"],
        tooDeep: counts["too-deep"],
        total: counts["level-skip"] + counts["adjacent-empty"] + counts["duplicate-sibling"] + counts["too-deep"],
        docCount: byFile.size,
        issues,
    };
}

export interface HeadingSearchResult {
    items: BoardHeading[];
    total: number;
}

/* ────────────────────────────────────────────────────────────────────────────
 * 标题链接健康（2026-11-11 接进看板）
 *
 * ⚠️ 上一轮口头说的「unresolvedLinks + meaningless-links-scan.ts」**不是**这个功能：
 * `scanMeaninglessLinks()` 会 `cachedRead` 全库正文（它要精确原文偏移做批量改写），
 * 而且 `unresolvedLinks` 记的是「连目标笔记都找不到」的链接，不是「标题锚点对不上」。
 * 真正零 IO 的现成实现是 `link-health-scan.ts` 的 `scanHeadingLinks()`：
 * 只读 metadataCache 已解析好的 `links` / `embeds` / `headings`，不读任何正文。
 * 看板只调它、只列不修（批量改写仍归专门的「标题链接健康度」视图）。
 * ──────────────────────────────────────────────────────────────────────────── */

export interface LinkHealthSummary {
    /** 全库带标题锚点的链接总数 */
    anchorLinkCount: number;
    /** 对不上目标标题的条数 */
    issueCount: number;
    /** 疑似改名（归一化/相似度找到唯一候选） */
    renamed: number;
    /** 有多个候选，需人工判断 */
    ambiguous: number;
    /** 完全找不到 */
    lost: number;
    fileCount: number;
}

/** 结构类型而非 obsidian 类型：让本文件保持纯函数、可直接 node:test */
export function summarizeLinkIssues(
    issues: ReadonlyArray<{ status: string }>,
    anchorLinkCount: number,
    fileCount: number
): LinkHealthSummary {
    let renamed = 0;
    let ambiguous = 0;
    let lost = 0;
    for (const i of issues) {
        if (i.status === "renamed") renamed++;
        else if (i.status === "ambiguous") ambiguous++;
        else if (i.status === "lost") lost++;
    }
    return {
        anchorLinkCount,
        issueCount: issues.length,
        renamed,
        ambiguous,
        lost,
        fileCount,
    };
}

/** 明细排序：能一键修的（renamed）排前面，完全找不到的放最后 */
export function rankLinkIssues<T extends { status: string }>(issues: T[]): T[] {
    const order: Record<string, number> = { renamed: 0, ambiguous: 1, lost: 2 };
    return issues
        .slice()
        .sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9));
}

/**
 * 全库大纲检索：空格分词、全部词都命中（标题或路径）、大小写不敏感。
 * 命中按「标题命中优先 → 层级浅优先 → 路径」排，先给最像的结果。
 */
export function searchHeadings(headings: BoardHeading[], query: string, limit = 40): HeadingSearchResult {
    const terms = (query ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return { items: [], total: 0 };
    const hits: Array<{ h: BoardHeading; titleHit: boolean }> = [];
    for (const h of headings) {
        const name = stripScoreMark(h.title).toLowerCase();
        const path = h.filePath.toLowerCase();
        const allIn = (text: string): boolean => terms.every((t) => text.includes(t));
        // 允许「标题一个词 + 文件名一个词」凑成一次命中（用户常这么搜）
        if (!allIn(`${name} ${path}`)) continue;
        hits.push({ h, titleHit: allIn(name) });
    }
    hits.sort(
        (a, b) =>
            Number(b.titleHit) - Number(a.titleHit) ||
            a.h.level - b.h.level ||
            a.h.filePath.localeCompare(b.h.filePath) ||
            a.h.line - b.h.line
    );
    return { items: hits.slice(0, limit).map((x) => x.h), total: hits.length };
}
