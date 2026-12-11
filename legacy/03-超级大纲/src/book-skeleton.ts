/**
 * 「成书骨架」分析（纯逻辑，零 Obsidian 依赖 —— 便于单测）。
 *
 * 为什么要有这一层：插件已经能看单篇结构（章节健康度）、能看一本书的逐篇大纲（书籍大纲视图），
 * 但没有人回答「这些篇拼起来，能不能直接排成一本」。本模块只做三件事：
 *   ① 把文件名里的篇序（`1《书名》` / `02 书名` / `第3篇`）解析出来，查重号与缺号；
 *   ② 查跨篇的结构问题：无标题、多 H1、层级跳跃、跨篇同名章节；
 *   ③ 生成一份**书稿目录**（Markdown），供作者粘到新文档里当骨架。
 *
 * ⚠️ **只读红线**：本模块是纯函数，输入是数据、输出是报告，不读写任何文件；
 * 调用方（book-skeleton-modal）也只读 `metadataCache` 与 `cachedRead`。
 * 「成书」这一步必须由作者自己决定内容去哪、怎么改，插件不代写、不改源文档。
 */

export type BookIssueKind =
    | "order-dup"
    | "order-gap"
    | "no-heading"
    | "multi-h1"
    | "level-skip"
    | "dup-heading"
    | "title-drift"
    | "thin-piece";

export type BookIssueSeverity = "must" | "hint";

export interface BookPieceInput {
    /** 库内路径（用于跳转） */
    path: string;
    /** 文件名（不含 `.md`），篇序与书名从这里解析 */
    name: string;
    headings: { text: string; level: number; line: number }[];
    /** 正文字数（调用方已剥 frontmatter） */
    chars: number;
}

export interface BookPieceReport {
    path: string;
    name: string;
    /** 解析出的篇序；没写编号为 null */
    order: number | null;
    /** 去掉编号与书名号后的篇名 */
    title: string;
    headings: number;
    chars: number;
    issues: number;
}

export interface BookIssue {
    kind: BookIssueKind;
    severity: BookIssueSeverity;
    /** 主要落点（跨篇问题取第一处） */
    path: string;
    pieceName: string;
    heading?: string;
    line?: number;
    detail: string;
    /** 跨篇同名：其余涉及的篇 */
    alsoIn?: { path: string; pieceName: string }[];
}

export interface BookSkeletonReport {
    bookName: string;
    pieces: BookPieceReport[];
    issues: BookIssue[];
    markdown: string;
    stats: { pieces: number; headings: number; chars: number; must: number; hint: number };
}

export const BOOK_KIND_META: Record<BookIssueKind, { label: string; severity: BookIssueSeverity }> = {
    "order-dup": { label: "篇序重号", severity: "must" },
    "order-gap": { label: "篇序缺号", severity: "must" },
    "no-heading": { label: "整篇无标题", severity: "must" },
    "multi-h1": { label: "多个 H1", severity: "hint" },
    "level-skip": { label: "层级跳跃", severity: "hint" },
    "dup-heading": { label: "跨篇同名章节", severity: "hint" },
    "title-drift": { label: "书名不一致", severity: "hint" },
    "thin-piece": { label: "几乎无正文", severity: "hint" },
};

export const BOOK_KIND_ORDER: BookIssueKind[] = [
    "order-dup",
    "order-gap",
    "no-heading",
    "multi-h1",
    "level-skip",
    "dup-heading",
    "title-drift",
    "thin-piece",
];

/** 低于这个字数算「几乎无正文」：只有一个标题的占位篇 */
const THIN_PIECE_CHARS = 200;
/** 跨篇同名只查这个长度以上的标题（`小结` `前言` 这类两三个字的重名是书里正常的） */
const DUP_HEADING_MIN_LEN = 4;
/** 书里本来就允许重复的通用章节名，不报 */
const GENERIC_HEADINGS = new Set([
    "前言", "序言", "序", "后记", "结语", "小结", "总结", "附录", "致谢",
    "参考文献", "目录", "导言", "引言", "注释", "作者简介",
]);
/** 篇名尾部的卷册标记：`《长夜》上` / `《长夜》二` 视为同一本书 */
const VOLUME_SUFFIX = /[（(]?\s*(?:上|中|下|上篇|中篇|下篇|卷一|卷二|卷三|一|二|三|四|五|六|七|八|九|十)\s*[)）]?$/;

/**
 * 解析文件名里的篇序与篇名。
 * 认这几种：`1《书名》`、`01 书名`、`02-书名`、`第3篇 书名`、`3、书名`。
 * 不认 `2026 年总结` 这类：数字后面必须跟分隔符 / 《/ 篇卷章，否则不当编号。
 */
export function parsePieceName(name: string): { order: number | null; title: string } {
    const raw = name.trim();
    const m = raw.match(/^(?:第)?\s*(\d{1,3})\s*(?:篇|卷|章)?\s*[《〈（(【\-_—、.．:：\s]?/);
    if (!m) return { order: null, title: cleanTitle(raw) };
    const n = Number(m[1]);
    // 0 与 100 以上基本不是篇序（`0 索引说明` / 年份残片），宁可不认
    if (!Number.isFinite(n) || n <= 0 || n > 99) return { order: null, title: cleanTitle(raw) };
    const rest = raw.slice(m[0].length);
    return { order: n, title: cleanTitle(rest || raw) };
}

function cleanTitle(s: string): string {
    return s
        .replace(/^[《〈【（(]+/, "")
        .replace(/[》〉】）)]+$/, "")
        .replace(/\s+/g, " ")
        .trim();
}

/** 判重名用的归一：去掉尾部卷册标记与所有空白 */
export function normalizeBookTitle(title: string): string {
    return title.replace(/\s+/g, "").replace(VOLUME_SUFFIX, "").replace(/[《》〈〉]/g, "");
}

function normalizeHeading(text: string): string {
    return text.replace(/\s+/g, "").replace(/[：:。．.、，,]+$/, "");
}

/**
 * 主分析。输入按「篇」给齐，输出问题清单 + 书稿目录。
 * pieces 的顺序即书稿顺序（调用方按文件名自然排序后传入）。
 */
export function analyzeBookSkeleton(pieces: BookPieceInput[], bookName = ""): BookSkeletonReport {
    const issues: BookIssue[] = [];
    const reports: BookPieceReport[] = pieces.map((p) => {
        const { order, title } = parsePieceName(p.name);
        return {
            path: p.path,
            name: p.name,
            order,
            title,
            headings: p.headings.length,
            chars: p.chars,
            issues: 0,
        };
    });

    // ① 篇序：重号 / 缺号
    const withOrder = reports.filter((r) => r.order !== null);
    const byOrder = new Map<number, BookPieceReport[]>();
    for (const r of withOrder) {
        const list = byOrder.get(r.order as number) ?? [];
        list.push(r);
        byOrder.set(r.order as number, list);
    }
    for (const [order, list] of byOrder) {
        if (list.length > 1) {
            issues.push({
                kind: "order-dup",
                severity: "must",
                path: list[0].path,
                pieceName: list[0].name,
                detail: `第 ${order} 篇有 ${list.length} 个文件：${list.map((r) => r.name).join(" / ")}`,
                alsoIn: list.slice(1).map((r) => ({ path: r.path, pieceName: r.name })),
            });
        }
    }
    if (withOrder.length >= 2) {
        const nums = [...byOrder.keys()].sort((a, b) => a - b);
        const min = nums[0];
        const max = nums[nums.length - 1];
        const missing: number[] = [];
        for (let i = min; i <= max; i++) if (!byOrder.has(i)) missing.push(i);
        if (missing.length) {
            issues.push({
                kind: "order-gap",
                severity: "must",
                path: withOrder[0].path,
                pieceName: withOrder[0].name,
                detail: `编号 ${min}–${max} 之间缺 ${missing.length} 篇：${missing.slice(0, 12).join("、")}${missing.length > 12 ? "…" : ""}`,
            });
        }
    }

    // ② 逐篇结构
    pieces.forEach((p, idx) => {
        const r = reports[idx];
        if (p.headings.length === 0) {
            issues.push({
                kind: "no-heading",
                severity: "must",
                path: p.path,
                pieceName: p.name,
                detail: "整篇一个标题都没有，进不了书稿目录",
            });
        }
        const h1s = p.headings.filter((h) => h.level === 1);
        if (h1s.length > 1) {
            issues.push({
                kind: "multi-h1",
                severity: "hint",
                path: p.path,
                pieceName: p.name,
                heading: h1s[1].text,
                line: h1s[1].line,
                detail: `这篇有 ${h1s.length} 个 H1，书稿目录里会出现多个同级篇名`,
            });
        }
        // 层级跳跃：只报第一次，且要求跨 ≥2 级（H1→H3）
        let prevLevel = 0;
        for (const h of p.headings) {
            if (prevLevel > 0 && h.level - prevLevel >= 2) {
                issues.push({
                    kind: "level-skip",
                    severity: "hint",
                    path: p.path,
                    pieceName: p.name,
                    heading: h.text,
                    line: h.line,
                    detail: `H${prevLevel} 直接跳到 H${h.level}`,
                });
                break;
            }
            prevLevel = h.level;
        }
        if (p.chars < THIN_PIECE_CHARS) {
            issues.push({
                kind: "thin-piece",
                severity: "hint",
                path: p.path,
                pieceName: p.name,
                detail: p.chars === 0 ? "正文为空（可能只有标题）" : `正文只有 ${p.chars} 字`,
            });
        }
    });

    // ③ 跨篇同名章节
    const headingMap = new Map<string, { text: string; path: string; pieceName: string; line: number }[]>();
    pieces.forEach((p) => {
        for (const h of p.headings) {
            if (h.level > 3) continue;
            const key = normalizeHeading(h.text);
            if (key.length < DUP_HEADING_MIN_LEN || GENERIC_HEADINGS.has(key)) continue;
            const list = headingMap.get(key) ?? [];
            // 同一篇里重复不归本模块管（那是「文档内重复」的活）
            if (!list.some((x) => x.path === p.path)) {
                list.push({ text: h.text, path: p.path, pieceName: p.name, line: h.line });
                headingMap.set(key, list);
            }
        }
    });
    for (const [, list] of headingMap) {
        if (list.length < 2) continue;
        issues.push({
            kind: "dup-heading",
            severity: "hint",
            path: list[0].path,
            pieceName: list[0].pieceName,
            heading: list[0].text,
            line: list[0].line,
            detail: `「${list[0].text}」在 ${list.length} 篇里同名`,
            alsoIn: list.slice(1).map((x) => ({ path: x.path, pieceName: x.pieceName })),
        });
    }

    // ④ 书名漂移（只提示：拆篇常按上下卷命名，不算错）
    const titleGroups = new Map<string, BookPieceReport[]>();
    for (const r of reports) {
        const key = normalizeBookTitle(r.title) || r.name;
        const list = titleGroups.get(key) ?? [];
        list.push(r);
        titleGroups.set(key, list);
    }
    if (titleGroups.size > 1) {
        const variants = [...titleGroups.entries()].sort((a, b) => b[1].length - a[1].length);
        issues.push({
            kind: "title-drift",
            severity: "hint",
            path: variants[0][1][0].path,
            pieceName: variants[0][1][0].name,
            detail: `书名有 ${variants.length} 种写法：${variants
                .slice(0, 3)
                .map(([k, list]) => `${k || "(空)"}×${list.length}`)
                .join("、")}`,
        });
    }

    // 计数 + 排序：must 先，再按 kind 固定顺序，最后按篇序
    const orderOf = new Map(reports.map((r, i) => [r.path, i]));
    issues.sort((a, b) => {
        if (a.severity !== b.severity) return a.severity === "must" ? -1 : 1;
        const ka = BOOK_KIND_ORDER.indexOf(a.kind);
        const kb = BOOK_KIND_ORDER.indexOf(b.kind);
        if (ka !== kb) return ka - kb;
        return (orderOf.get(a.path) ?? 0) - (orderOf.get(b.path) ?? 0);
    });
    for (const i of issues) {
        const r = reports.find((x) => x.path === i.path);
        if (r) r.issues++;
    }

    const stats = {
        pieces: pieces.length,
        headings: pieces.reduce((n, p) => n + p.headings.length, 0),
        chars: pieces.reduce((n, p) => n + p.chars, 0),
        must: issues.filter((i) => i.severity === "must").length,
        hint: issues.filter((i) => i.severity === "hint").length,
    };

    return {
        bookName,
        pieces: reports,
        issues,
        markdown: buildSkeletonMarkdown(reports, pieces, { bookName, stats }),
        stats,
    };
}

/**
 * 书稿目录 Markdown（只读产物，供复制）。
 * 用有序列表表达篇序，标题按原层级缩进（H1 不重复写一遍篇名，直接从 H2 起缩进一级）。
 */
export function buildSkeletonMarkdown(
    reports: BookPieceReport[],
    pieces: BookPieceInput[],
    meta: { bookName: string; stats: { pieces: number; headings: number; chars: number } },
): string {
    const lines: string[] = [];
    const title = meta.bookName || "书稿目录";
    lines.push(`# ${title}`);
    lines.push("");
    lines.push(
        `> ${meta.stats.pieces} 篇 · ${meta.stats.headings} 条标题 · 约 ${formatChars(meta.stats.chars)}。本目录为只读生成，未改动任何笔记。`,
    );
    lines.push("");
    reports.forEach((r, i) => {
        const seq = r.order !== null ? String(r.order).padStart(2, "0") : String(i + 1).padStart(2, "0");
        lines.push(`${i + 1}. **${seq}《${r.title || r.name}》** — ${r.headings} 条标题 · ${formatChars(r.chars)}`);
        const hs = pieces[i]?.headings ?? [];
        // 首条 H1 就是篇名，跳过；其余按层级缩进
        const startAt = hs.length && hs[0].level === 1 ? 1 : 0;
        const baseLevel = hs.length ? Math.max(1, hs[startAt]?.level ?? 2) : 2;
        for (let k = startAt; k < hs.length; k++) {
            const h = hs[k];
            const depth = Math.max(0, h.level - baseLevel);
            lines.push(`${"   ".repeat(depth + 1)}- ${h.text}`);
        }
        lines.push("");
    });
    return lines.join("\n").trimEnd() + "\n";
}

function formatChars(n: number): string {
    if (!Number.isFinite(n) || n <= 0) return "0 字";
    if (n < 10000) return `${n} 字`;
    return `${(n / 10000).toFixed(1)} 万字`;
}
