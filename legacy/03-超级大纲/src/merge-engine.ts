import { MergeSource } from "./types";
import { normalizeTextForCompare } from "./diff-engine";

export interface MergeOptions {
    baseIndex: number;
    commentStyle: "hidden" | "callout";
    autoIncludeSourceLabel: boolean;
    baseHeading: string;
    /** #5 智能合并：自动选行数最多的来源作为基准，减少 unique 碎片 */
    autoPickBase?: boolean;
    /** 段落级近似去重：开启后，相似度≥阈值的行视作重复并合并为一份（保留最完整的一份） */
    paragraphDedup?: boolean;
    /** 段落级近似去重阈值（0~1），默认 0.9 */
    paragraphDedupThreshold?: number;
}

/** 合并摘要（#5 智能合并）：供预览/导出展示统计 */
export interface MergeSummary {
    totalSources: number;
    baseIndex: number;
    consensusLines: number;
    uniqueLinesBySource: number[];
    conflictBlocks: number;
    /** 被隔离到「待裁决」区的行数 */
    pendingLines: number;
    /** 因近似去重而合并掉的变体行数（被吸收进其它行） */
    nearDupLines: number;
}

/** 合并后单行分段：标记其来源下标与类型 */
export interface MergeSeg {
    text: string;
    /** 来源下标；标签/空行占位为 -1 */
    source: number;
    /**
     * consensus=各来源共有；unique=某来源独有；
     * conflict=冲突点保留下来的版本；pending=被隔离待裁决；label=标签/分隔行
     */
    kind: "consensus" | "unique" | "conflict" | "label" | "pending";
    /** 近似重复标记：该行吸收了其它来源的近似（相似度≥阈值但不等同）行 */
    nearDup?: boolean;
}

export class MergeEngine {
    /** 近似归并（buildFuzzyCanon）参与比较的唯一行数上限，超过则退化为精确匹配（P1：防长时间卡死） */
    private static readonly MAX_FUZZY_KEYS = 1000;

    /**
     * Multi-way merge:
     * 1. Use base source as skeleton
     * 2. For each base line, check if it's common to ALL sources (公共行)
     * 3. Collect unique lines per source and insert them as blocks
     * 4. Remaining unique lines appended at end
     */
    /**
     * 多路合并（基于"锚点对齐"的贪心算法，复杂度 O(总行数)）：
     *  1. 以 base 来源为骨架逐行输出；
     *  2. 任意来源共有的"锚点行"只由 base 输出一次，其余来源对齐跳过；
     *  3. 某来源独有的行，就近插入到对应锚点之后，保持原有顺序；
     *  4. 多来源共享但 base 没有的行，只由最小下标来源输出一次（去重）。
     */
    static merge(sources: MergeSource[], options: MergeOptions): string {
        return MergeEngine.mergeSegments(sources, options).segments.map((s) => s.text).join("\n");
    }

    /**
     * 多路合并，返回带"来源 / 类型"标注的分段（供预览高亮与导出复用，同一算法）。
     * #5 智能合并：支持 autoPickBase 自动选行数最多的来源为基准，并返回合并摘要。
     */
    static mergeSegments(
        sources: MergeSource[],
        options: MergeOptions
    ): { segments: MergeSeg[]; summary: MergeSummary } {
        const n = sources.length;
        if (n === 0) return { segments: [], summary: { totalSources: 0, baseIndex: 0, consensusLines: 0, uniqueLinesBySource: [], conflictBlocks: 0, pendingLines: 0, nearDupLines: 0 } };
        if (n === 1) {
            return {
                segments: sources[0].contentLines.map((t) => ({ text: t, source: 0, kind: "consensus" as const })),
                summary: { totalSources: 1, baseIndex: 0, consensusLines: sources[0].contentLines.length, uniqueLinesBySource: [0], conflictBlocks: 0, pendingLines: 0, nearDupLines: 0 },
            };
        }

        // #5 智能合并：自动选行数最多的来源为基准
        let baseIndex = options.baseIndex;
        if (options.autoPickBase) {
            let best = baseIndex;
            let bestLen = sources[baseIndex].contentLines.length;
            for (let i = 0; i < n; i++) {
                const len = sources[i].contentLines.length;
                if (len > bestLen) {
                    bestLen = len;
                    best = i;
                }
            }
            baseIndex = best;
        }
        const lines = sources.map((s) => s.contentLines);
        // 用归一化文本做匹配，解决标点/空格/半角差异导致的同一句无法合并
        const norm = lines.map((ls) => ls.map((l) => normalizeTextForCompare(l)));

        // —— 任务3 段落级近似去重 ——
        // 先把"相似但不等同"的行归并到同一个代表行（保留最完整的一份），
        // 再按代表行做匹配，从而实现段落级近似去重。
        const useFuzzy = options.paragraphDedup === true;
        const fuzzyThreshold = options.paragraphDedupThreshold ?? 0.9;
        const fuzzyCanon = useFuzzy
            ? MergeEngine.buildFuzzyCanon(norm, fuzzyThreshold)
            : new Map<string, string>();
        const canonOf = (key: string): string =>
            useFuzzy ? fuzzyCanon.get(key) ?? key : key;
        // 代表行 -> 提供过"近似变体"的来源集合（用于把合并结果里的该行标为近似重复）
        const nearDupVariantSources = new Map<string, Set<number>>();
        let nearDupAbsorbed = 0;

        // 归一化行 -> 含该行的来源下标集合（空行不参与匹配，避免结构噪音）
        const occ = new Map<string, Set<number>>();
        for (let si = 0; si < n; si++) {
            for (let k = 0; k < norm[si].length; k++) {
                const key = norm[si][k];
                if (key === "") continue;
                const canon = canonOf(key);
                if (canon !== key) {
                    // 这一行是被吸收掉的近似变体
                    nearDupAbsorbed++;
                    if (!nearDupVariantSources.has(canon)) {
                        nearDupVariantSources.set(canon, new Set<number>());
                    }
                    nearDupVariantSources.get(canon)!.add(si);
                }
                if (!occ.has(canon)) occ.set(canon, new Set<number>());
                occ.get(canon)!.add(si);
            }
        }
        const ownersOf = (key: string): number[] => {
            const s = occ.get(canonOf(key));
            return s ? [...s] : [];
        };

        const pointers = new Array(n).fill(0);
        type Seg = {
            text: string;
            source: number;
            kind: "consensus" | "unique" | "conflict";
            nearDup?: boolean;
        };
        const out: Seg[] = [];

        // 任务4：被隔离的冲突变体（不进正文，统一放到文末「待裁决」区）
        const pendingRaw: Array<{ si: number; key: string; text: string }> = [];

        /** 该行是否吸收了其它来源的近似变体（用于新颜色标记） */
        const markNearDup = (canonKey: string, si: number): boolean => {
            if (!useFuzzy) return false;
            const vs = nearDupVariantSources.get(canonKey);
            if (!vs) return false;
            for (const s of vs) if (s !== si) return true;
            return false;
        };

        /**
         * 统一落位：无冲突时整段进正文；
         * 有冲突时保留"最完整"（本冲突点行数最多）的来源进正文，其余隔离到待裁决区。
         */
        const settleCollected = (
            collected: Array<{ si: number; key: string; text: string }>
        ): void => {
            if (collected.length === 0) return;
            const conflictSources = new Set(collected.map((p) => p.si));
            if (conflictSources.size < 2) {
                for (const p of collected) {
                    out.push({
                        text: p.text,
                        source: p.si,
                        kind: "unique",
                        nearDup: markNearDup(canonOf(p.key), p.si),
                    });
                }
                return;
            }
            // 本冲突点各来源的行数，取最多者（同数取下标更小者，保证结果稳定可复现）
            const countBy = new Map<number, number>();
            for (const p of collected) countBy.set(p.si, (countBy.get(p.si) ?? 0) + 1);
            let best = -1;
            let bestN = -1;
            for (const [si, cnt] of countBy) {
                if (cnt > bestN || (cnt === bestN && (best < 0 || si < best))) {
                    best = si;
                    bestN = cnt;
                }
            }
            for (const p of collected) {
                if (p.si === best) {
                    out.push({
                        text: p.text,
                        source: p.si,
                        kind: "conflict",
                        nearDup: markNearDup(canonOf(p.key), p.si),
                    });
                } else {
                    pendingRaw.push(p);
                }
            }
        };

        // 把非基准来源中"属于当前 base 锚点之前"的独有内容就近插入
        const flushPending = (currentBaseKey: string): void => {
            // 先收集本轮（当前 base 锚点之后、下一个锚点之前）各非基准来源要插入的独有行，
            // 若来自 ≥2 个不同非基准来源，则这些行标记为 conflict（智能合并 #5 冲突检测）。
            type Pending = { si: number; key: string; text: string };
            const collected: Pending[] = [];
            for (let si = 0; si < n; si++) {
                if (si === baseIndex) continue;
                const local: Pending[] = [];
                while (pointers[si] < norm[si].length) {
                    const key = norm[si][pointers[si]];
                    if (key === "") {
                        pointers[si]++;
                        continue;
                    }
                    const owners = ownersOf(key);
                    if (owners.includes(baseIndex)) {
                        if (key === currentBaseKey) {
                            pointers[si]++;
                            continue;
                        }
                        break; // 属于后续 base 锚点
                    }
                    const emit =
                        owners.length === 1 ||
                        (owners.length >= 2 &&
                            !owners.includes(baseIndex) &&
                            si === Math.min(...owners));
                    if (emit) {
                        local.push({ si, key, text: lines[si][pointers[si]] });
                    }
                    pointers[si]++;
                }
                collected.push(...local);
            }
            settleCollected(collected);
        };

        // 按基准来源逐行输出，并在每个锚点后就近插入其他来源独有内容
        for (let bi = 0; bi < norm[baseIndex].length; bi++) {
            const key = norm[baseIndex][bi];
            const owners = ownersOf(key);
            // 空行或所有来源共有 -> 中性（无色）；否则为某来源独有（差异，需着色）
            const isConsensus = key === "" || owners.length === n;
            out.push({
                text: lines[baseIndex][bi],
                source: baseIndex,
                kind: isConsensus ? "consensus" : "unique",
                nearDup: markNearDup(canonOf(key), baseIndex),
            });
            flushPending(key);
        }

        // 收尾：输出所有剩余独有行（同样走冲突隔离逻辑）
        const tailCollected: Array<{ si: number; key: string; text: string }> = [];
        for (let si = 0; si < n; si++) {
            if (si === baseIndex) continue;
            while (pointers[si] < norm[si].length) {
                const key = norm[si][pointers[si]];
                if (key === "") {
                    pointers[si]++;
                    continue;
                }
                const owners = ownersOf(key);
                const emit =
                    owners.length === 1 ||
                    (owners.length >= 2 &&
                        !owners.includes(baseIndex) &&
                        si === Math.min(...owners));
                if (emit) {
                    tailCollected.push({ si, key, text: lines[si][pointers[si]] });
                }
                pointers[si]++;
            }
        }
        settleCollected(tailCollected);

        // 组装最终分段：可选择用来源标签包裹非基准来源的独有块
        const useLabels = options.autoIncludeSourceLabel;
        const result: MergeSeg[] = [];
        let openLabelSource: number | null = null;

        const closeLabel = (): void => {
            if (openLabelSource !== null) {
                result.push({ text: "", source: -1, kind: "label" });
                openLabelSource = null;
            }
        };

        for (const seg of out) {
            if (useLabels && seg.kind === "unique" && seg.source !== baseIndex) {
                if (openLabelSource !== seg.source) {
                    closeLabel();
                    result.push({
                        text: MergeEngine.makeSourceLabel(sources[seg.source], options.commentStyle),
                        source: seg.source,
                        kind: "label",
                    });
                    openLabelSource = seg.source;
                }
                result.push({ text: seg.text, source: seg.source, kind: "unique", nearDup: seg.nearDup });
            } else {
                closeLabel();
                result.push({ text: seg.text, source: seg.source, kind: seg.kind, nearDup: seg.nearDup });
            }
        }
        closeLabel();

        // 任务4：把被隔离的冲突变体追加到文末「待裁决」区，保证信息不丢失
        if (pendingRaw.length > 0) {
            result.push({ text: "", source: -1, kind: "label" });
            result.push({
                text: `### 待裁决冲突（${pendingRaw.length} 行）`,
                source: -1,
                kind: "label",
            });
            result.push({
                text: "> 以下变体与正文保留的版本冲突，已隔离待你确认，确认后可删除。",
                source: -1,
                kind: "label",
            });
            let lastSource = -2;
            for (const p of pendingRaw) {
                if (p.si !== lastSource) {
                    result.push({
                        text: `> 来源：[[${sources[p.si].filePath}#${sources[p.si].heading}]]`,
                        source: -1,
                        kind: "label",
                    });
                    lastSource = p.si;
                }
                result.push({ text: p.text, source: p.si, kind: "pending" });
            }
        }

        // #5 智能合并：统计摘要
        const uniqueLinesBySource = new Array(n).fill(0);
        let consensusLines = 0;
        let conflictBlocks = 0;
        let prevConflict = false;
        for (const seg of out) {
            if (seg.kind === "consensus") {
                consensusLines++;
                prevConflict = false;
            } else if (seg.kind === "conflict") {
                uniqueLinesBySource[seg.source]++;
                if (!prevConflict) {
                    conflictBlocks++;
                    prevConflict = true;
                }
            } else {
                uniqueLinesBySource[seg.source]++;
                prevConflict = false;
            }
        }
        const summary: MergeSummary = {
            totalSources: n,
            baseIndex,
            consensusLines,
            uniqueLinesBySource,
            conflictBlocks,
            pendingLines: pendingRaw.length,
            nearDupLines: nearDupAbsorbed,
        };

        return { segments: result, summary };
    }

    private static makeSourceLabel(
        source: MergeSource,
        style: "hidden" | "callout"
    ): string {
        const ref = `[[${source.filePath}#${source.heading}]]`;
        const label = `以下内容仅来自 ${ref}`;

        if (style === "hidden") {
            return `%% ${label} %%`;
        } else {
            return `> [!source]+ 来自 ${ref}\n> 以下内容仅来自此来源`;
        }
    }

    /**
     * 任务3 段落级近似去重：把所有"相似但不等同"的行归并到同一个代表行。
     * 返回「归一化行 -> 代表行」映射；簇内保留最完整（最长）的变体作为代表。
     */
    private static buildFuzzyCanon(
        norm: string[][],
        threshold: number
    ): Map<string, string> {
        const keys = new Set<string>();
        for (const ls of norm) {
            for (const k of ls) if (k !== "") keys.add(k);
        }
        const list = [...keys];
        // 行数过多时跳过近似归并，避免 O(n²) 卡顿（精确匹配仍然生效）。
        // P1 修复：上限由 2000 降到 1000 —— 最坏比较次数 ~n²/2，
        // 2000 行时约 200 万次 lineSimilarity（每次都要建两个 Set），足以让界面长时间无响应；
        // 单个标题下的正文超过 1000 个不同行本来就很罕见，且此时精确归并仍然生效。
        if (list.length === 0 || list.length > MergeEngine.MAX_FUZZY_KEYS) {
            return new Map<string, string>();
        }

        const parent = new Map<string, string>();
        for (const k of list) parent.set(k, k);
        // P1 修复：原实现没有路径压缩，且用 `guard < 1000` 强行中断 —— 链深超过 1000 时会返回
        // 一个非根节点，同一组可能被算成两组（归并结果自相矛盾）。改为标准的两趟 find + 压缩。
        const find = (x: string): string => {
            let r = x;
            while (parent.get(r) !== undefined && parent.get(r) !== r) {
                r = parent.get(r)!;
            }
            // 第二趟：把路径上的节点直接挂到根
            let cur = x;
            while (parent.get(cur) !== undefined && parent.get(cur) !== cur && parent.get(cur) !== r) {
                const nxt = parent.get(cur)!;
                parent.set(cur, r);
                cur = nxt;
            }
            return r;
        };

        // 按长度升序：只需与长度相近的行比较，过长的可直接跳出
        const sorted = [...list].sort((a, b) => a.length - b.length);
        const minRatio = Math.max(threshold, 0.01);
        for (let i = 0; i < sorted.length; i++) {
            const a = sorted[i];
            for (let j = i + 1; j < sorted.length; j++) {
                const b = sorted[j];
                // b 比 a 长太多时相似度不可能达标（Jaccard 上界 sim ≤ |a|/|b| < threshold）
                if (b.length > a.length / minRatio) break;
                if (MergeEngine.lineSimilarity(a, b) >= threshold) {
                    const ra = find(a);
                    const rb = find(b);
                    if (ra !== rb) {
                        const keep = ra.length >= rb.length ? ra : rb;
                        parent.set(keep === ra ? rb : ra, keep);
                    }
                }
            }
        }

        const canon = new Map<string, string>();
        for (const k of list) canon.set(k, find(k));
        return canon;
    }

    /** 行级相似度：字符二元组 Jaccard（中英文均适用，0~1） */
    private static lineSimilarity(a: string, b: string): number {
        if (a === b) return 1;
        if (!a || !b) return 0;
        const maxLen = Math.max(a.length, b.length);
        if (Math.min(a.length, b.length) / maxLen < 0.3) return 0;
        const ba = MergeEngine.bigrams(a);
        const bb = MergeEngine.bigrams(b);
        if (ba.size === 0 || bb.size === 0) return 0;
        const [small, large] = ba.size <= bb.size ? [ba, bb] : [bb, ba];
        let inter = 0;
        for (const g of small) if (large.has(g)) inter++;
        return inter / (ba.size + bb.size - inter);
    }

    private static bigrams(s: string): Set<string> {
        const set = new Set<string>();
        if (s.length === 1) set.add(s);
        for (let i = 0; i + 1 < s.length; i++) set.add(s.slice(i, i + 2));
        return set;
    }

    /**
     * Generate YAML front matter for the merged file.
     */
    static generateFrontMatter(sources: MergeSource[]): string {
        const lines: string[] = ["---"];
        lines.push("merged_headings:");
        for (const src of sources) {
            lines.push(`  - file: "${src.filePath}"`);
            lines.push(`    original: "${src.heading.replace(/"/g, '\\"')}"`);
        }
        lines.push("merged_at: " + new Date().toISOString());
        lines.push("---");
        lines.push("");
        return lines.join("\n");
    }
}
