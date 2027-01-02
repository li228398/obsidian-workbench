/**
 * 类成书体检 · 跨篇大纲重复检查（轻量版，2027-01-02）
 *
 * 背景：完整「成书体检」暂时不做（篇序重缺号 / 书名漂移 / 书稿目录导出等），
 * 但长篇创作最怕在不同章节里重复写入同一套大纲（人物设定、核心冲突、伏笔……）。
 * 这里只做一件窄而实用的事：扫描当前笔记所在文件夹（可含子文件夹）的标题，
 * 找出**跨篇同名 / 高度相似标题**，并把两篇之间重合标题占比高的「整篇结构相近」也列出来。
 *
 * 纯函数、零依赖（不 import obsidian），只读 markdown 文本，不写任何文件。
 * 单篇内的重复标题仍归「重复大纲浏览器 / 横幅」管，本文件刻意不重复报。
 */

import { titleSimilarity } from "./evolution.ts";

export interface OutlineDupDoc {
    file: string;
    markdown: string;
}

export interface HeadingEntry {
    file: string;
    level: number;
    /** 标题原文（展示用） */
    text: string;
    /** 0 基行号（定位用） */
    line: number;
    /** 去掉序号后的标题正文（展示 / 相似度用） */
    core: string;
    /** 归一化后的精确比较键 */
    key: string;
}

export interface DupOccurrence {
    file: string;
    level: number;
    text: string;
    /** 0 基行号 */
    line: number;
}

export type DupFindingKind = "exact" | "mixed" | "similar";

export interface DupFinding {
    kind: DupFindingKind;
    title: string;
    /** 0–1；同名固定为 1 */
    score: number;
    occurrences: DupOccurrence[];
}

export interface OutlineOverlapPair {
    fileA: string;
    fileB: string;
    /** 两篇共同命中的标题组数 */
    matched: number;
    /** 占两篇中较短一篇有效标题数的比例（0–1） */
    ratio: number;
    /** 重合的标题（展示用） */
    shared: string[];
    countA: number;
    countB: number;
}

export interface OutlineDupReport {
    fileCount: number;
    /** 去重后的有效标题数（同文件同名只算一次） */
    headingCount: number;
    /** 被过滤掉的过短 / 纯编号 / 通用结构标题数 */
    skippedCount: number;
    findings: DupFinding[];
    pairs: OutlineOverlapPair[];
}

/** 归一化后至少 3 个字符才参与比对：避免「冲突」「起因」这类 2 字词刷屏 */
export const MIN_DUP_HEADING_LEN = 3;
/** 相似标题阈值：0.72 比演化史的 0.6 更严，宁可少报也不把不相干标题凑成一对 */
export const SIMILAR_DUP_THRESHOLD = 0.72;
/** 整篇结构相近：至少 3 组重合且覆盖率 ≥ 60%；或 2 组但两篇各只有两三个标题（≥ 80%） */
export const PAIR_MIN_MATCHED = 3;
export const PAIR_MIN_RATIO = 0.6;

/**
 * 常见结构性标题：长篇各章都可能合法出现，不算「重复写入大纲」，默认忽略。
 * 刻意不忽略「本章大纲 / 细纲 / 人物设定 / 核心冲突」这类真正可能重复的创作部件。
 */
const GENERIC_HEADINGS = new Set(
    [
        "目录",
        "前言",
        "序言",
        "序",
        "引言",
        "导言",
        "后记",
        "结语",
        "尾声",
        "总结",
        "小结",
        "本章小结",
        "本章总结",
        "附录",
        "参考文献",
        "参考",
        "注释",
        "说明",
        "备注",
        "正文",
        "致谢",
        "摘要",
        "关键词",
        "题记",
    ].map((s) => s.toLowerCase()),
);

/** 从 markdown 抽标题（带行号）。跳过 frontmatter / 围栏代码块 / 空标题，规则同演化史。 */
export function parseHeadingEntries(file: string, markdown: string): HeadingEntry[] {
    const lines = String(markdown ?? "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").split("\n");
    const out: HeadingEntry[] = [];
    let inFence = false;
    let fenceChar = "";
    let inFrontmatter = false;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (i === 0 && line.trim() === "---") {
            inFrontmatter = true;
            continue;
        }
        if (inFrontmatter) {
            if (line.trim() === "---") inFrontmatter = false;
            continue;
        }
        const fence = line.match(/^\s*(`{3,}|~{3,})/);
        if (fence) {
            const ch = fence[1][0];
            if (!inFence) {
                inFence = true;
                fenceChar = ch;
            } else if (ch === fenceChar) {
                inFence = false;
            }
            continue;
        }
        if (inFence) continue;
        const m = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
        if (!m) continue;
        const text = m[2].trim();
        if (!text) continue;
        const core = stripHeadingNumbering(text);
        const key = normalizeKey(core);
        out.push({ file, level: m[1].length, text, line: i, core: core || text, key });
    }
    return out;
}

/** 去掉标题前的章节序号：`第3章 人物设定` / `1.1 场景` / `三、冲突` / `(2) 伏笔` → 正文 */
export function stripHeadingNumbering(text: string): string {
    let t = String(text ?? "").trim();
    t = t.replace(/^第\s*[0-9一二三四五六七八九十百千万零〇两]+\s*[章节篇卷部回集幕]\s*[：:、.．\-—]?\s*/u, "");
    t = t.replace(/^chapter\s*\d+\s*[：:.\-—]?\s*/iu, "");
    t = t.replace(/^\d+(?:\.\d+)+\s*[、.．:：)）]?\s*/u, "");
    t = t.replace(/^\d+\s*[、.．:：)）]\s*/u, "");
    t = t.replace(/^\d+\s+/u, "");
    t = t.replace(/^[一二三四五六七八九十]+\s*[、.．:：]\s*/u, "");
    t = t.replace(/^[①-⑳]\s*/u, "");
    t = t.replace(/^[（(]\s*[一二三四五六七八九十0-9]+\s*[)）]\s*/u, "");
    return t.trim();
}

/** 只留字与数字的小写键 */
/** 确定性按码点比较（避免中文 locale 把「第二章」排到「第一章」前面） */
function compareText(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

export function normalizeKey(text: string): string {
    return String(text ?? "")
        .replace(/[^\p{L}\p{N}]/gu, "")
        .toLowerCase();
}

function isEligible(entry: HeadingEntry): boolean {
    if (entry.key.length < MIN_DUP_HEADING_LEN) return false;
    if (GENERIC_HEADINGS.has(entry.key)) return false;
    return true;
}

function toOccurrence(e: HeadingEntry): DupOccurrence {
    return { file: e.file, level: e.level, text: e.text, line: e.line };
}

function chooseTitle(entries: HeadingEntry[]): string {
    // 取最短的干净标题：比如「第3章 人物设定」与「人物设定」同组时，用「人物设定」做组名
    const sorted = [...entries].sort((a, b) => a.core.length - b.core.length || compareText(a.core, b.core));
    return sorted[0]?.core || sorted[0]?.text || "";
}

/**
 * 核心分析：输入若干篇 markdown，输出跨篇重复标题组 + 整篇结构相近的文档对。
 */
export function analyzeOutlineDuplicates(docs: OutlineDupDoc[]): OutlineDupReport {
    const sortedDocs = [...docs].sort((a, b) => compareText(a.file, b.file));
    const eligible: HeadingEntry[] = [];
    let skippedCount = 0;

    for (const doc of sortedDocs) {
        const seenInFile = new Set<string>();
        for (const entry of parseHeadingEntries(doc.file, doc.markdown)) {
            if (!isEligible(entry)) {
                skippedCount++;
                continue;
            }
            // 同一篇内重复标题不归本检查管：只保留第一次出现
            if (seenInFile.has(entry.key)) continue;
            seenInFile.add(entry.key);
            eligible.push(entry);
        }
    }

    const entries = eligible.sort((a, b) => compareText(a.file, b.file) || a.line - b.line);
    const assigned = new Set<HeadingEntry>();
    const findings: DupFinding[] = [];

    // 1) 同名跨篇：同 key 且出现在 ≥ 2 篇
    const byKey = new Map<string, HeadingEntry[]>();
    for (const e of entries) {
        const list = byKey.get(e.key) ?? [];
        list.push(e);
        byKey.set(e.key, list);
    }
    for (const list of byKey.values()) {
        if (list.length < 2) continue;
        const occ = list.map(toOccurrence).sort((a, b) => compareText(a.file, b.file) || a.line - b.line);
        findings.push({
            kind: "exact",
            title: chooseTitle(list),
            score: 1,
            occurrences: occ,
        });
        for (const e of list) assigned.add(e);
    }

    // 2) 高度相似：先尝试并入已有组（同文件不重复进组），否则两两成组并吸收后续同类项
    const findBestFinding = (entry: HeadingEntry): DupFinding | null => {
        let best: DupFinding | null = null;
        let bestScore = 0;
        for (const f of findings) {
            if (f.occurrences.some((o) => o.file === entry.file)) continue;
            const score = titleSimilarity(entry.core, f.title);
            if (score >= SIMILAR_DUP_THRESHOLD && score > bestScore) {
                best = f;
                bestScore = score;
            }
        }
        return best;
    };

    for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (assigned.has(entry)) continue;

        const existing = findBestFinding(entry);
        if (existing) {
            const score = titleSimilarity(entry.core, existing.title);
            existing.occurrences.push(toOccurrence(entry));
            existing.occurrences.sort((a, b) => compareText(a.file, b.file) || a.line - b.line);
            // 若并入的标题与组名并非完全同名，把「同名」降级为「同名/相近」
            if (existing.kind === "exact" && normalizeKey(entry.core) !== normalizeKey(existing.title)) {
                existing.kind = "mixed";
            }
            if (existing.kind === "exact") existing.score = 1;
            else existing.score = Math.max(existing.score, score);
            assigned.add(entry);
            continue;
        }

        let bestJ = -1;
        let bestScore = 0;
        for (let j = i + 1; j < entries.length; j++) {
            const other = entries[j];
            if (assigned.has(other) || other.file === entry.file) continue;
            const score = titleSimilarity(entry.core, other.core);
            if (score >= SIMILAR_DUP_THRESHOLD && score > bestScore) {
                bestScore = score;
                bestJ = j;
            }
        }
        if (bestJ < 0) continue;

        const partner = entries[bestJ];
        const groupEntries = [entry, partner];
        assigned.add(entry);
        assigned.add(partner);

        const finding: DupFinding = {
            kind: "similar",
            title: chooseTitle(groupEntries),
            score: bestScore,
            occurrences: groupEntries.map(toOccurrence),
        };
        // 吸收后续仍未分组的相近标题，避免同一主题拆成多张卡
        for (let k = i + 1; k < entries.length; k++) {
            const other = entries[k];
            if (assigned.has(other)) continue;
            if (finding.occurrences.some((o) => o.file === other.file)) continue;
            const score = titleSimilarity(other.core, finding.title);
            if (score < SIMILAR_DUP_THRESHOLD) continue;
            finding.occurrences.push(toOccurrence(other));
            assigned.add(other);
            finding.score = Math.max(finding.score, score);
        }
        finding.occurrences.sort((a, b) => compareText(a.file, b.file) || a.line - b.line);
        findings.push(finding);
    }

    // 组内排序：同名在前，再按相似度 / 涉及篇数
    const kindRank: Record<DupFindingKind, number> = { exact: 0, mixed: 1, similar: 2 };
    findings.sort(
        (a, b) =>
            kindRank[a.kind] - kindRank[b.kind] ||
            b.occurrences.length - a.occurrences.length ||
            b.score - a.score ||
                        compareText(a.title, b.title),
    );

    // 3) 整篇结构相近：统计每对文档共同命中的标题组数 / 较短一篇的标题覆盖率
    const docHeadingCount = new Map<string, number>();
    for (const e of entries) docHeadingCount.set(e.file, (docHeadingCount.get(e.file) ?? 0) + 1);

    const pairMap = new Map<
        string,
        { fileA: string; fileB: string; matched: number; shared: string[] }
    >();
    for (const f of findings) {
        for (let i = 0; i < f.occurrences.length; i++) {
            for (let j = i + 1; j < f.occurrences.length; j++) {
                const a = f.occurrences[i].file;
                const b = f.occurrences[j].file;
                if (a === b) continue;
                const [fileA, fileB] = a < b ? [a, b] : [b, a];
                const key = `${fileA}\u0000${fileB}`;
                const rec = pairMap.get(key) ?? { fileA, fileB, matched: 0, shared: [] };
                rec.matched++;
                rec.shared.push(f.title);
                pairMap.set(key, rec);
            }
        }
    }

    const pairs: OutlineOverlapPair[] = [];
    for (const rec of pairMap.values()) {
        const countA = docHeadingCount.get(rec.fileA) ?? 0;
        const countB = docHeadingCount.get(rec.fileB) ?? 0;
        const ratio = rec.matched / Math.max(1, Math.min(countA, countB));
        const strong =
            (rec.matched >= PAIR_MIN_MATCHED && ratio >= PAIR_MIN_RATIO) ||
            (rec.matched >= 2 && ratio >= 0.8);
        if (!strong) continue;
        pairs.push({
            fileA: rec.fileA,
            fileB: rec.fileB,
            matched: rec.matched,
            ratio,
            shared: rec.shared,
            countA,
            countB,
        });
    }
    pairs.sort(
        (a, b) =>
            b.ratio - a.ratio ||
            b.matched - a.matched ||
            compareText(a.fileA, b.fileA) ||
            compareText(a.fileB, b.fileB),
    );

    return {
        fileCount: sortedDocs.length,
        headingCount: entries.length,
        skippedCount,
        findings,
        pairs,
    };
}

function pct(n: number): string {
    return `${Math.round(n * 100)}%`;
}

/** 生成可复制的 Markdown 体检报告（只含标题与位置，不含正文） */
export function formatOutlineDupReport(
    scopeLabel: string,
    report: OutlineDupReport,
    includeSubfolders: boolean,
): string {
    const L: string[] = [];
    L.push("# 类成书体检：跨篇大纲重复");
    L.push("");
    L.push(
        `> 范围：${scopeLabel}（${includeSubfolders ? "含子文件夹" : "仅当前层"}） · ` +
        `扫描 ${report.fileCount} 篇 / ${report.headingCount} 个有效标题 · 只读报告，不改任何文件。`,
    );
    if (report.skippedCount > 0) {
        L.push(`> 已跳过过短、纯编号或通用结构标题 ${report.skippedCount} 个。`);
    }
    L.push("");

    if (report.pairs.length > 0) {
        L.push("## 整篇结构相近");
        L.push("");
        for (const p of report.pairs) {
            L.push(`### ${p.fileA} ↔ ${p.fileB}（${p.matched} 组重合，覆盖率 ${pct(p.ratio)}）`);
            L.push(`- 共同标题：${p.shared.join(" / ")}`);
            L.push(`- 有效标题数：前者 ${p.countA} 个，后者 ${p.countB} 个`);
            L.push("");
        }
    }

    if (report.findings.length === 0) {
        L.push("## 结果");
        L.push("");
        L.push("未发现跨篇同名或高度相似的标题。");
        return L.join("\n");
    }

    L.push("## 重复 / 相似标题");
    L.push("");
    for (const f of report.findings) {
        const label = f.kind === "exact" ? "同名" : f.kind === "mixed" ? "同名/相近" : "高度相似";
        L.push(`### [${label}] ${f.title}（涉及 ${f.occurrences.length} 篇）`);
        if (f.kind === "similar") L.push(`- 相似度约 ${pct(f.score)}`);
        for (const o of f.occurrences) {
            L.push(`- \`${o.file}\` · H${o.level} · 第 ${o.line + 1} 行：${o.text}`);
        }
        L.push("");
    }
    return L.join("\n");
}
