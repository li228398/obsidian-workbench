/**
 * 大纲演化史（从 legacy 03 迁回，2027-01-02）
 *
 * 回答一个问题：**这篇文档的章节是什么时候长出来的。**
 * 这里只负责时间维度：把历史快照与当前正文按时间正序对比，标出新增 / 删除 / 改名 / 升降级。
 * 跨篇重复问题交给「类成书体检」（outline-dup-check.ts），本文件不重复造那套判断。
 *
 * 纯函数、零依赖（不 import obsidian），故可直接在 tests 下跑。
 * 红线：只读 markdown 文本（快照与当前正文），不写任何文件。
 */

import { backupTsOf } from "./ports/03/backup-paths.ts";

export interface HeadingNode {
    level: number;
    text: string;
}

/**
 * 从 markdown 里抽出标题序列。
 *
 * 刻意不用 `metadataCache`：快照文件不在索引范围内（`.hdd-backups/`），
 * 而这里要对比的正是快照，必须自己解析。忽略三样东西：
 *   ① frontmatter（开头 `---` 包起来的那段；里面的 key 常长得像标题）
 *   ② 围栏代码块（``` / ~~~，代码里的 `# 注释` 不是标题）
 *   ③ 纯 `#` 后面没字的行
 */
export function parseHeadings(markdown: string): HeadingNode[] {
    const lines = String(markdown ?? "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").split("\n");
    const out: HeadingNode[] = [];
    let inFence = false;
    let fenceChar = "";
    let inFrontmatter = false;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        // frontmatter 只可能出现在文件第一行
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
        out.push({ level: m[1].length, text });
    }
    return out;
}

export type StructureChangeType = "add" | "remove" | "rename" | "level";

export interface StructureChange {
    type: StructureChangeType;
    /** 新增/删除/升降级：标题原文；改名：旧标题 */
    text: string;
    /** 改名：新标题 */
    to?: string;
    /** 升降级：原层级 / 新层级 */
    fromLevel?: number;
    toLevel?: number;
}

/** 归一化：去掉空白与标点，只留下字与数字，用于判断「像不像同一句话」 */
function normalizeTitle(text: string): string {
    return text.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
}

/** 最长公共子序列长度（标题很短，O(n·m) 足够） */
function lcsLength(a: string, b: string): number {
    if (!a || !b) return 0;
    const prev = new Array(b.length + 1).fill(0);
    const cur = new Array(b.length + 1).fill(0);
    for (let i = 1; i <= a.length; i++) {
        for (let j = 1; j <= b.length; j++) {
            cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
        }
        for (let j = 0; j <= b.length; j++) prev[j] = cur[j];
    }
    return prev[b.length];
}

/** 相似度 0–1：改名判定阈值用，别把「同一层删两加两」误判成两次改名 */
export function titleSimilarity(a: string, b: string): number {
    const na = normalizeTitle(a);
    const nb = normalizeTitle(b);
    if (!na || !nb) return 0;
    if (na === nb) return 1;
    // 包含关系是改名最常见的形态：「场景」→「场景与气氛」、「附录甲」→「附录甲（补）」。
    // 纯 LCS 比例在这类短标题上会被拉低（2×2/(2+5)=0.57），故单独给一档高分。
    const [short, long] = na.length <= nb.length ? [na, nb] : [nb, na];
    if (short.length >= 2 && long.includes(short)) return 0.75;
    return (2 * lcsLength(na, nb)) / (na.length + nb.length);
}

/** 改名判定阈值：低于它的按「一删一增」如实报，不硬凑成改名 */
export const RENAME_THRESHOLD = 0.6;

/**
 * 比较两份结构。规则（顺序即优先级）：
 *   1. 同名（且同层）→ 无变化；同名不同层 → 升降级
 *   2. 剩下的一删一增，按**层级相同 + 相似度 ≥ 阈值**两两配成改名
 *   3. 配不上的，如实报新增 / 删除
 *
 * 为什么不做「移动位置」：章节换位置在写作复盘里几乎是噪声（插一章就会让后面全部"移动"），
 * 报出来只会把真正的增删改名淹掉。
 */
export function diffHeadings(prev: HeadingNode[], next: HeadingNode[]): StructureChange[] {
    const changes: StructureChange[] = [];
    const prevByText = new Map<string, HeadingNode>();
    for (const h of prev) if (!prevByText.has(h.text)) prevByText.set(h.text, h);
    const nextByText = new Map<string, HeadingNode>();
    for (const h of next) if (!nextByText.has(h.text)) nextByText.set(h.text, h);

    for (const h of prev) {
        const after = nextByText.get(h.text);
        if (!after) continue;
        if (after.level !== h.level) {
            changes.push({ type: "level", text: h.text, fromLevel: h.level, toLevel: after.level });
        }
    }

    const removed = prev.filter((h) => !nextByText.has(h.text));
    const added = next.filter((h) => !prevByText.has(h.text));

    const usedAdded = new Set<number>();
    const unmatchedRemoved: HeadingNode[] = [];
    for (const old of removed) {
        let best = -1;
        let bestScore = 0;
        for (let i = 0; i < added.length; i++) {
            if (usedAdded.has(i)) continue;
            const cand = added[i];
            if (cand.level !== old.level) continue;
            const score = titleSimilarity(old.text, cand.text);
            if (score > bestScore) {
                bestScore = score;
                best = i;
            }
        }
        if (best >= 0 && bestScore >= RENAME_THRESHOLD) {
            usedAdded.add(best);
            changes.push({ type: "rename", text: old.text, to: added[best].text });
        } else {
            unmatchedRemoved.push(old);
        }
    }

    for (const h of unmatchedRemoved) changes.push({ type: "remove", text: h.text });
    added.forEach((h, i) => {
        if (!usedAdded.has(i)) changes.push({ type: "add", text: h.text, toLevel: h.level });
    });

    return changes;
}

export interface StructureChangeCount {
    added: number;
    removed: number;
    renamed: number;
    leveled: number;
}

export function countChanges(changes: StructureChange[]): StructureChangeCount {
    const c: StructureChangeCount = { added: 0, removed: 0, renamed: 0, leveled: 0 };
    for (const ch of changes) {
        if (ch.type === "add") c.added++;
        else if (ch.type === "remove") c.removed++;
        else if (ch.type === "rename") c.renamed++;
        else c.leveled++;
    }
    return c;
}

export function isChanged(changes: StructureChange[]): boolean {
    return changes.length > 0;
}

export interface EvolutionInput {
    /** 毫秒时间戳 */
    ts: number;
    /** 展示用标签（如「2026-12-05 14:22 快照」） */
    label: string;
    markdown: string;
}

export interface EvolutionPoint {
    ts: number;
    label: string;
    headings: HeadingNode[];
    /** 与上一个点的差异；第一个点为 null（它是起点，谈不上"变了什么"） */
    changes: StructureChange[] | null;
}

/** 把「按时间正序的若干份正文」变成演化序列 */
export function buildEvolution(inputs: EvolutionInput[]): EvolutionPoint[] {
    const sorted = [...inputs].sort((a, b) => a.ts - b.ts);
    const out: EvolutionPoint[] = [];
    let prev: HeadingNode[] | null = null;
    for (const item of sorted) {
        const headings = parseHeadings(item.markdown);
        out.push({
            ts: item.ts,
            label: item.label,
            headings,
            changes: prev ? diffHeadings(prev, headings) : null,
        });
        prev = headings;
    }
    return out;
}

/** 人类可读的时间：本地时区，精确到分钟 */
export function formatTs(ts: number): string {
    const d = new Date(ts);
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const TYPE_LABEL: Record<StructureChangeType, string> = {
    add: "新增",
    remove: "删除",
    rename: "改名",
    level: "升降级",
};

export function changeLabel(ch: StructureChange): string {
    if (ch.type === "rename") return `改名：${ch.text} → ${ch.to ?? ""}`;
    if (ch.type === "level") return `升降级：${ch.text}（H${ch.fromLevel ?? "?"} → H${ch.toLevel ?? "?"}）`;
    if (ch.type === "add") return `新增：${ch.text}${ch.toLevel ? `（H${ch.toLevel}）` : ""}`;
    return `删除：${ch.text}`;
}

/**
 * 从备份路径解析时间戳（毫秒）。
 * backupTimestamp 使用 UTC 的 YYYYMMDDHHMMSS + 3 位毫秒（无 T 也可以兼容）。
 * 解析失败返回 0。
 */
export function tsOfBackup(path: string): number {
    const raw = backupTsOf(path);
    const m = raw.match(/^(\d{4})(\d{2})(\d{2})T?(\d{2})(\d{2})(\d{2})(\d{0,3})/);
    if (!m) return 0;
    const ms = m[7] ? Number(m[7].padEnd(3, "0")) || 0 : 0;
    const utc = Date.UTC(
        Number(m[1]),
        Number(m[2]) - 1,
        Number(m[3]),
        Number(m[4]),
        Number(m[5]),
        Number(m[6]),
        ms,
    );
    return Number.isFinite(utc) ? utc : 0;
}

/**
 * 生成可复制的报告（Markdown）。只含结构变动，不含正文 —— 复盘看的是"结构怎么长的"。
 * 从旧到新逐段列出，每段一行小结 + 变动清单；末尾给总账。
 */
export function formatEvolutionReport(fileName: string, points: EvolutionPoint[]): string {
    const L: string[] = [];
    L.push(`# 大纲演化史：${fileName}`);
    L.push("");
    L.push(`> 共 ${points.length} 个结构快照（含当前正文）。只读报告，不改任何文件。`);
    L.push("");
    if (points.length === 0) {
        L.push("（没有可对比的结构快照）");
        return L.join("\n");
    }
    let totalAdded = 0;
    let totalRemoved = 0;
    let totalRenamed = 0;
    let totalLeveled = 0;
    points.forEach((p, i) => {
        const heads = p.headings.length;
        if (i === 0) {
            L.push(`## ${formatTs(p.ts)} · 起点（${heads} 章）`);
            L.push("");
            if (heads > 0) {
                L.push("初始结构：");
                for (const h of p.headings) L.push(`${"  ".repeat(Math.max(0, h.level - 1))}- H${h.level} ${h.text}`);
                L.push("");
            }
            return;
        }
        const c = countChanges(p.changes ?? []);
        totalAdded += c.added;
        totalRemoved += c.removed;
        totalRenamed += c.renamed;
        totalLeveled += c.leveled;
        const summary: string[] = [];
        if (c.added) summary.push(`+${c.added}`);
        if (c.removed) summary.push(`-${c.removed}`);
        if (c.renamed) summary.push(`~${c.renamed}`);
        if (c.leveled) summary.push(`⇅${c.leveled}`);
        L.push(`## ${formatTs(p.ts)} · ${heads} 章${summary.length ? `（${summary.join(" ")}）` : "（结构未变）"}`);
        L.push("");
        for (const ch of p.changes ?? []) L.push(`- ${changeLabel(ch)}`);
        if ((p.changes ?? []).length === 0) L.push("- （与上一份一致）");
        L.push("");
    });
    L.push(`**总账**：新增 ${totalAdded} · 删除 ${totalRemoved} · 改名 ${totalRenamed} · 升降级 ${totalLeveled}`);
    return L.join("\n");
}

export { TYPE_LABEL };
