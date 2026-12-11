/*
 * diff-engine.ts — 大纲标题内容差异计算引擎 v3
 * ----------------------------------------------------------------------------
 * 设计基于"扁平化双向映射"方案（参考优化说明）：
 *
 *   [预处理层]  剥离换行符（\n 只是排版噪音，不是语义边界），构建
 *               "纯净流" ⇄ "原始偏移" 的双向映射 map[i] = 原文绝对偏移。
 *   [比较层]    在纯净流上跑 Myers 字符级（LCS）Diff，能正确识别
 *               "同一段文字被不同方式拆成多段"的跨段落重复。
 *   [渲染层]    将匹配区间 [cleanStart, cleanEnd) 经 map 映射回原始文本的绝对
 *               偏移，完全保留原始排版（空行、缩进、空格均不动）。
 *
 * 关键收益：传统按行对齐会把 \n 当强制分隔符；一旦 A 合并成一段、B 拆成两段，
 * 旧算法判定为"毫不相关"。扁平化后再比较，可把跨段落重复正确识别并回填。
 * ----------------------------------------------------------------------------
 */

import { STRUCTURAL_DIFF_THRESHOLD, BLOCK_MATCH_RATE_THRESHOLD, BLOCK_SIMILARITY_THRESHOLD } from "./similarity-metrics";
import { diffChars, diffLines } from "diff";
import type { HeadingInfo } from "./types";

/* ============================================================
   对外数据结构（供 diff-modal / merge-modal 使用，勿随意改名）
   ============================================================ */

export type DiffLineType = "unchanged" | "removed" | "added" | "empty";

export interface DiffChunk {
    type: "unchanged" | "added" | "removed";
    content: string;
}

export interface DiffLine {
    type: DiffLineType;
    content: string;
    leftLineNum?: number;
    rightLineNum?: number;
    foldable?: boolean;
    paragraphFoldable?: boolean;
    chunks?: DiffChunk[];
}

export interface DiffRow {
    left: DiffLine;
    right: DiffLine;
}

export interface DiffResult {
    rows: DiffRow[];
    structuralDiff: boolean;
    similarity: number;
    normalizedSimilarity: number;
    leftFile: string;
    rightFile: string;
    leftHeading: string;
    rightHeading: string;
    /** 左侧抽取正文首行在文件中的 0-based 行偏移，用于把内部行号换算为文件绝对行号 */
    leftContentOffset: number;
    /** 右侧抽取正文首行在文件中的 0-based 行偏移 */
    rightContentOffset: number;
}

export interface DiffSummary {
    totalLeftLines: number;
    totalRightLines: number;
    addedLines: number;
    removedLines: number;
    unchangedLines: number;
    modifiedLines: number;
    normalizedSimilarity: number;
    structuralDiff: boolean;
}

/* 合并预览结构 */
export interface MergedPreviewLine {
    type: "same" | "added" | "removed";
    text: string;
    sourceLineNum: number;
    sourceSide: "left" | "right";
    chunks?: PreviewChunk[];
}

export interface PreviewChunk {
    type: "unchanged" | "added" | "removed";
    content: string;
    text?: string;
}

export interface MergedPreviewResult {
    lines: MergedPreviewLine[];
    stats: {
        addedCount: number;
        removedCount: number;
        sameCount: number;
        similarity: number;
    };
}

/** 扁平化对比选项（对应方案中的"是否忽略空白"决策点） */
export interface FlatDiffOptions {
    /** true 时额外剥离普通/全角空格，可识别 "A B" 与 "AB" 相同；
     *  代价是无法区分 "第 一章" 与 "第一章"，默认 false。 */
    ignoreWhitespace?: boolean;
}

/* ============================================================
   内部工具
   ============================================================ */

const MAX_FLAT_CHARS = 20000; // 超大文本自动回退行级 Diff，避免 Myers 字符算法开销

/**
 * 归一化文本，用于比较两段内容是否"实际相同"（忽略标点、空白、大小写）。
 * 同时用于相似度计算。
 */
export function normalizeTextForCompare(text: string): string {
    let lower = text.toLowerCase();
    // 将全角空格统一为半角空格（避免后续塌缩遗漏）
    lower = lower.replace(/　/g, " ");
    // 将标点符号（\p{P}）与符号（\p{S}）替换为空格，防止删除标点导致相邻汉字粘连
    // ——例如 "第一，建议" 和 "第一， 建议" 归一化后都能得到 "第一 建议"
    lower = lower.replace(/[\p{P}\p{S}]+/gu, " ");
    lower = lower.replace(/[\s]+/g, " ").trim();
    return lower;
}

interface CleanMapping {
    /** 去除换行（及可选空格）后的纯净字符流 */
    clean: string;
    /** map[i] = 第 i 个纯净字符在原始文本中的绝对偏移 */
    map: number[];
}

/**
 * [预处理层] 将原始文本转化为纯净流并建立双向索引。
 * 剥离的字符：换行符（\r/\n）；当 ignoreWhitespace 为真时，连空格也剥离。
 */
function buildCleanMapping(content: string, ignoreWhitespace: boolean): CleanMapping {
    const cleanArr: string[] = [];
    const map: number[] = [];
    for (let i = 0; i < content.length; i++) {
        const ch = content[i];
        if (ch === "\n" || ch === "\r") continue; // 换行是排版噪音
        if (ignoreWhitespace && (ch === " " || ch === "\t" || ch === "　")) continue;
        cleanArr.push(ch);
        map.push(i);
    }
    return { clean: cleanArr.join(""), map };
}

/**
 * [渲染层辅助] 将原始文本的 [start, end) 区间按 \n 切分为逐行片段，
 * 同时给出每行在"抽取后正文"内的 1-based 行号（保留空行）。
 */
function splitRangeToLines(
    content: string,
    start: number,
    end: number
): { text: string; lineNum: number }[] {
    const out: { text: string; lineNum: number }[] = [];
    if (start >= end) return out;
    let lineNum = content.slice(0, start).split("\n").length; // 起始偏移所在行号
    let segStart = start;
    for (let p = start; p <= end; p++) {
        if (p === end || content[p] === "\n") {
            out.push({ text: content.slice(segStart, p), lineNum });
            segStart = p + 1;
            lineNum++;
        }
    }
    return out;
}

/**
 * 计算两段归一化文本的相似度（基于 diffChars 的 LCS 占比）。
 * 用于判断"结构相同但段落拆分段落不同"的近重复。
 */
function computeNormalizedSimilarity(
    leftNorm: string,
    rightNorm: string
): { normalizedSimilarity: number; structuralDiff: boolean } {
    const changes = diffChars(leftNorm, rightNorm);
    let common = 0;
    const total = Math.max(leftNorm.length, rightNorm.length);
    for (const part of changes) {
        if (!part.added && !part.removed) {
            common += part.value.length;
        }
    }
    const normalizedSimilarity = total === 0 ? 1 : common / total;
    const structuralDiff = normalizedSimilarity >= STRUCTURAL_DIFF_THRESHOLD;
    return { normalizedSimilarity, structuralDiff };
}

/* ============================================================
   行级 diff 构建辅助（用于折叠与内联高亮，兼容既有结构）
   ============================================================ */

/** 判断一行是否包含字符级差异（用于折叠判定） */
function rowHasCharDiff(row: DiffRow): boolean {
    const l = row.left;
    const r = row.right;
    if (l.type === "removed" && r.type === "added") {
        const lc = l.chunks ?? [];
        const rc = r.chunks ?? [];
        for (const c of lc) if (c.type !== "unchanged") return true;
        for (const c of rc) if (c.type !== "unchanged") return true;
        return false;
    }
    if (l.type === "removed" || r.type === "added") return true;
    if (l.type === "unchanged" && r.type === "unchanged") {
        // H5 修复：原实现 `if (l.chunks || r.chunks) return true;` —— 空数组 [] 同样是 truthy，
        // 于是只要 chunks 字段被赋过值（段落对齐路径、标点折叠后的行都会赋值）就恒判为"有差异"。
        // 后果：① assembleResult 的 modifiedCount 把全部未变更行计入"修改"，统计虚高；
        // ② markFoldableBlocks 的 isUnchanged 恒为 false → 折叠区永不标记，默认路径折叠失效。
        // 正确做法与 removed/added 分支一致：只有存在"非 unchanged"的 chunk 才算有差异。
        const lc = l.chunks ?? [];
        const rc = r.chunks ?? [];
        for (const c of lc) if (c.type !== "unchanged") return true;
        for (const c of rc) if (c.type !== "unchanged") return true;
        return l.content !== r.content;
    }
    return false;
}

/**
 * 折叠连续空行 / 空白行造成的"行号爆炸"与渲染卡顿。
 * 当连续 >= 2 行的 row 是"两侧等价空白行"（unchanged 且 content 为空）时，
 * 仅保留第一行（lineNum 仍正确——首行对应原文中第一个空行位置）。
 * 大幅减少 rows 数量，避免 diffChars 在换行错位时切碎出数百行空行。
 */
function collapseBlankRunRows(rows: DiffRow[]): void {
    if (rows.length < 2) return;
    const isBlankRow = (r: DiffRow): boolean => {
        const lEmpty =
            (r.left.type === "unchanged" || r.left.type === "empty") &&
            (r.left.content ?? "").trim() === "";
        const rEmpty =
            (r.right.type === "unchanged" ||r.right.type === "empty") &&
            (r.right.content ?? "").trim() === "";
        return (
            lEmpty &&
            rEmpty &&
            (r.left.content ?? "") === "" &&
            (r.right.content ?? "") === ""
        );
    };
    const out: DiffRow[] = [];
    let i = 0;
    while (i < rows.length) {
        if (!isBlankRow(rows[i])) {
            out.push(rows[i]);
            i++;
            continue;
        }
        let j = i;
        while (j < rows.length && isBlankRow(rows[j])) j++;
        out.push(rows[i]); // 仅保留首行（lineNum 已正确）
        i = j;
    }
    rows.length = 0;
    rows.push(...out);
}

/**
 * 折叠纯标点符号 / 空白造成的"无效差异区域"。
 * 将相邻的"删除行组 / 新增行组"逐行配对，若两行在去除标点与空白后语义相同，
 * 则把差异降级为 unchanged（保留左侧原文排版），从而避免大量无效标点 diff 区域。
 * 注意：仅当配对行归一化后完全一致才折叠，确保真实内容差异不会被误吞。
 */
function collapsePurePunctuationDiff(rows: DiffRow[]): void {
    let i = 0;
    while (i < rows.length) {
        // 找到一段连续的 removed 行（左有、右空）
        if (rows[i].left.type === "removed" && rows[i].right.type === "empty") {
            let j = i;
            while (
                j < rows.length &&
                rows[j].left.type === "removed" &&
                rows[j].right.type === "empty"
            )
                j++;
            const removedEnd = j;
            // 紧接着的连续 added 行（右有、左空）
            let k = j;
            while (
                k < rows.length &&
                rows[k].left.type === "empty" &&
                rows[k].right.type === "added"
            )
                k++;
            const addedEnd = k;

            const rCount = removedEnd - i;
            const aCount = addedEnd - j;
            const n = Math.min(rCount, aCount);
            // H7 修复：原实现只把 rRow（原 removed 行）降级为 unchanged，与之配对的
            // aRow（原 added 行）却原样留在 rows 里 → 右栏同一句出现两次
            // （一次"未变更"、一次"新增"），"折叠无效差异"反而变成"翻倍无效差异"。
            // 这里在折叠成功时同步移除对应的 added 行。
            const collapsedAddedRows: number[] = [];
            for (let p = 0; p < n; p++) {
                const rRow = rows[i + p];
                const aRow = rows[j + p];
                const lNorm = normalizeTextForCompare(rRow.left.content ?? "");
                const rNorm = normalizeTextForCompare(aRow.right.content ?? "");
                if (lNorm === rNorm) {
                    // 纯标点 / 空白差异 → 降级为 unchanged，保留左端原文
                    rRow.left.type = "unchanged";
                    rRow.left.chunks = rRow.left.content
                        ? [{ type: "unchanged", content: rRow.left.content }]
                        : [];
                    rRow.right = {
                        type: rRow.left.content === "" ? "empty" : "unchanged",
                        content: rRow.left.content,
                        rightLineNum: aRow.right.rightLineNum,
                        chunks: rRow.left.content
                            ? [{ type: "unchanged", content: rRow.left.content }]
                            : [],
                    };
                    collapsedAddedRows.push(j + p);
                }
            }
            if (collapsedAddedRows.length > 0) {
                // 从后往前删除，避免删除过程中后续元素索引位移
                for (let t = collapsedAddedRows.length - 1; t >= 0; t--) {
                    rows.splice(collapsedAddedRows[t], 1);
                }
            }
            // 已删除 collapsedAddedRows.length 行，游标同步回退等量
            i = addedEnd - collapsedAddedRows.length;
            continue;
        }
        i++;
    }
}

/**
 * 为相邻的"删除行组 / 新增行组"计算字符级内联高亮：
 * 将第 i 个删除行与第 i 个新增行配对，diffChars 生成左右两侧 chunks。
 */
function addInlineCharDiffs(rows: DiffRow[]): void {
    let i = 0;
    while (i < rows.length) {
        if (rows[i].left.type === "removed") {
            let j = i;
            while (j < rows.length && rows[j].left.type === "removed") j++;
            const removedEnd = j;
            let k = j;
            while (k < rows.length && rows[k].right.type === "added") k++;
            const addedEnd = k;

            const rCount = removedEnd - i;
            const aCount = addedEnd - j;
            const n = Math.min(rCount, aCount);
            for (let p = 0; p < n; p++) {
                const rRow = rows[i + p];
                const aRow = rows[j + p];
                const rText = rRow.left.content ?? "";
                const aText = aRow.right.content ?? "";
                const charChanges = diffChars(rText, aText);
                const rChunks: DiffChunk[] = [];
                const aChunks: DiffChunk[] = [];
                for (const c of charChanges) {
                    if (!c.added && !c.removed) {
                        rChunks.push({ type: "unchanged", content: c.value });
                        aChunks.push({ type: "unchanged", content: c.value });
                    } else if (c.removed) {
                        rChunks.push({ type: "removed", content: c.value });
                    } else if (c.added) {
                        aChunks.push({ type: "added", content: c.value });
                    }
                }
                rRow.left.chunks = rChunks;
                aRow.right.chunks = aChunks;
            }
            i = k;
        } else {
            i++;
        }
    }
}

/**
 * 标记可折叠的行：连续 >= minRun 行的"未变化且无可读差异"行，
 * 其内部的行标记为可折叠，使"仅差异"模式下只展示变动附近内容。
 */
function markFoldableBlocks(rows: DiffRow[], structuralDiff: boolean): void {
    const minRun = structuralDiff ? 1 : 3;
    let blockStart = -1;
    for (let i = 0; i < rows.length; i++) {
        const isUnchanged =
            rows[i].left.type === "unchanged" &&
            rows[i].right.type === "unchanged" &&
            !rowHasCharDiff(rows[i]);
        if (isUnchanged) {
            if (blockStart === -1) blockStart = i;
        } else {
            if (blockStart !== -1) {
                const size = i - blockStart;
                if (size > minRun) {
                    for (let x = blockStart + 1; x < i - 1; x++) {
                        rows[x].left.foldable = true;
                        rows[x].right.foldable = true;
                        if (structuralDiff) {
                            rows[x].left.paragraphFoldable = true;
                            rows[x].right.paragraphFoldable = true;
                        }
                    }
                }
                blockStart = -1;
            }
        }
    }
    if (blockStart !== -1) {
        const size = rows.length - blockStart;
        if (size > minRun) {
            for (let x = blockStart + 1; x < rows.length - 1; x++) {
                rows[x].left.foldable = true;
                rows[x].right.foldable = true;
            }
        }
    }
}

/* ============================================================
   对外主 API
   ============================================================ */

export class DiffEngine {
    /** 从完整文件正文中抽取某个标题的章节内容 */
    static extractHeadingContent(
        content: string,
        headingInfo: HeadingInfo
    ): string {
        return DiffEngine.extractHeadingWithSegments(content, headingInfo).rawContent;
    }

    /** 抽取标题章节内容，并按空行切分为段落片段 */
    static extractHeadingWithSegments(
        content: string,
        headingInfo: HeadingInfo
    ): ExtractedHeading {
        const lines = content.split("\n");
        const fromLine =
            headingInfo.contentRange?.startLine ?? headingInfo.position.startLine + 1;
        let toLine = headingInfo.contentRange?.endLine ?? -1;
        if (toLine < 0 || toLine >= lines.length) toLine = lines.length - 1;
        if (fromLine > toLine || fromLine < 0) {
            return { rawContent: "", segments: [] };
        }

        const contentLines = lines.slice(fromLine, toLine + 1);

        const segments: TextSegment[] = [];
        let currentBuf = "";
        let startLine = fromLine;
        for (let i = 0; i < contentLines.length; i++) {
            const line = contentLines[i];
            if (line.trim() === "") {
                if (currentBuf.trim() !== "") {
                    segments.push({
                        rawText: currentBuf.trim(),
                        normalizedText: normalizeTextForCompare(currentBuf),
                        startLine: startLine,
                        endLine: fromLine + i - 1,
                    });
                    currentBuf = "";
                }
                startLine = fromLine + i + 1;
            } else {
                currentBuf += (currentBuf ? "\n" : "") + line;
            }
        }
        if (currentBuf.trim() !== "") {
            segments.push({
                rawText: currentBuf.trim(),
                normalizedText: normalizeTextForCompare(currentBuf),
                startLine: startLine,
                endLine: toLine,
            });
        }

        return { rawContent: contentLines.join("\n"), segments };
    }

    /**
     * 计算两段标题正文内容的差异（扁平化双向映射版）。
     * 返回 { result, summary }，供 diff-modal 渲染。
     */
    static computeDiff(
        leftContent: string,
        rightContent: string,
        leftFile: string,
        rightFile: string,
        leftHeading: string,
        rightHeading: string,
        similarity: number,
        opts?: FlatDiffOptions,
        leftOffset = 0,
        rightOffset = 0
    ): { result: DiffResult; summary: DiffSummary } {
        const ignoreWs = opts?.ignoreWhitespace ?? false;
        const leftClean = buildCleanMapping(leftContent, ignoreWs);
        const rightClean = buildCleanMapping(rightContent, ignoreWs);

        // 超大文本：Myers 字符算法开销过大，回退到行级对齐
        if (
            leftClean.clean.length > MAX_FLAT_CHARS ||
            rightClean.clean.length > MAX_FLAT_CHARS
        ) {
            return DiffEngine.computeDiffLineBased(
                leftContent,
                rightContent,
                leftFile,
                rightFile,
                leftHeading,
                rightHeading,
                similarity,
                leftOffset,
                rightOffset
            );
        }

        const leftNorm = normalizeTextForCompare(leftContent);
        const rightNorm = normalizeTextForCompare(rightContent);
        const { normalizedSimilarity, structuralDiff } = computeNormalizedSimilarity(
            leftNorm,
            rightNorm
        );

        // [乱序兼容 - 受控版] 高相似度但段落顺序被打乱时，改用块级乱序匹配
        const blockResult = DiffEngine.tryBlockBasedDiff(
            leftContent,
            rightContent,
            leftFile,
            rightFile,
            leftHeading,
            rightHeading,
            similarity,
            normalizedSimilarity,
            leftOffset,
            rightOffset
        );
        if (blockResult) return blockResult;

        // [比较层] 在纯净流上跑 Myers 字符级 Diff
        const changes = diffChars(leftClean.clean, rightClean.clean);

        // [渲染层] 将每个变更区间映射回原文并切分为行
        const rows: DiffRow[] = [];
        let lp = 0; // 左纯净流指针
        let rp = 0; // 右纯净流指针
        for (const c of changes) {
            const len = c.value.length;
            if (!c.added && !c.removed) {
                // EQUAL：两侧同一段字符（仅换行位置可能不同）
                if (len > 0) {
                    const Ls = leftClean.map[lp];
                    const Le = leftClean.map[lp + len - 1] + 1;
                    const Rs = rightClean.map[rp];
                    const Re = rightClean.map[rp + len - 1] + 1;
                    const L = splitRangeToLines(leftContent, Ls, Le);
                    const R = splitRangeToLines(rightContent, Rs, Re);
                    const n = Math.max(L.length, R.length);
                    for (let k = 0; k < n; k++) {
                        const lt = k < L.length ? L[k].text : "";
                        const ln = k < L.length ? L[k].lineNum + leftOffset : undefined;
                        const rt = k < R.length ? R[k].text : "";
                        const rn = k < R.length ? R[k].lineNum + rightOffset : undefined;
                        rows.push({
                            left: {
                                type: lt === "" ? "empty" : "unchanged",
                                content: lt,
                                leftLineNum: ln,
                                chunks: lt ? [{ type: "unchanged", content: lt }] : [],
                                paragraphFoldable: structuralDiff,
                            },
                            right: {
                                type: rt === "" ? "empty" : "unchanged",
                                content: rt,
                                rightLineNum: rn,
                                chunks: rt ? [{ type: "unchanged", content: rt }] : [],
                                paragraphFoldable: structuralDiff,
                            },
                        });
                    }
                }
                lp += len;
                rp += len;
            } else if (c.removed) {
                // 左独有（删除）
                if (len > 0) {
                    const Ls = leftClean.map[lp];
                    const Le = leftClean.map[lp + len - 1] + 1;
                    for (const ln of splitRangeToLines(leftContent, Ls, Le)) {
                        rows.push({
                            left: {
                                type: "removed",
                                content: ln.text,
                                leftLineNum: ln.lineNum + leftOffset,
                                chunks: [{ type: "removed", content: ln.text }],
                            },
                            right: { type: "empty", content: "" },
                        });
                    }
                }
                lp += len;
            } else {
                // 右独有（新增）
                if (len > 0) {
                    const Rs = rightClean.map[rp];
                    const Re = rightClean.map[rp + len - 1] + 1;
                    for (const rn of splitRangeToLines(rightContent, Rs, Re)) {
                        rows.push({
                            left: { type: "empty", content: "" },
                            right: {
                                type: "added",
                                content: rn.text,
                                rightLineNum: rn.lineNum + rightOffset,
                                chunks: [{ type: "added", content: rn.text }],
                            },
                        });
                    }
                }
                rp += len;
            }
        }

        // 折叠连续空行 / 空白行造成的"行号爆炸"与渲染卡顿：
        // 两侧等价空行（unchanged 且 content 为空）连续出现时，仅保留首行，lineNum 仍正确。
        collapseBlankRunRows(rows);

        // 折叠纯标点符号 / 空白造成的"无效差异区域"（保留原文排版）
        collapsePurePunctuationDiff(rows);

        // 字符级内联高亮（仅对变动行对）
        addInlineCharDiffs(rows);

        // 折叠标记
        markFoldableBlocks(rows, structuralDiff);

        return DiffEngine.assembleResult(
            rows,
            leftContent.split("\n").length,
            rightContent.split("\n").length,
            { leftFile, rightFile, leftHeading, rightHeading, similarity, normalizedSimilarity, structuralDiff, leftOffset, rightOffset }
        );
    }

    /* ============================================================
       乱序兼容（受控版）：段落块级乱序匹配
       ------------------------------------------------------------
       当两端文字几乎一致、但段落顺序被打乱时，字符级 diff 会把
       "整段移动" 误判为大量增删。此处改为按段落（空行切分）做
       乱序一一配对：能配对上的段落视为 unchanged（按左端顺序对齐），
       左端独有段落标 removed、右端独有段落标 added。
       触发条件保守（高相似度 + 高段落匹配率），普通文档完全走原路径。
       ============================================================ */

    /** 按空行将正文切分为段落片段（丢弃纯空行，startLine 为内容内 0-based） */
    private static splitIntoSegments(content: string): TextSegment[] {
        const lines = content.split("\n");
        const segments: TextSegment[] = [];
        let currentBuf = "";
        let startLine = 0;
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            if (line.trim() === "") {
                if (currentBuf.trim() !== "") {
                    segments.push({
                        rawText: currentBuf.trim(),
                        normalizedText: normalizeTextForCompare(currentBuf),
                        startLine,
                        endLine: i - 1,
                    });
                    currentBuf = "";
                }
                startLine = i + 1;
            } else {
                currentBuf += (currentBuf ? "\n" : "") + line;
            }
        }
        if (currentBuf.trim() !== "") {
            segments.push({
                rawText: currentBuf.trim(),
                normalizedText: normalizeTextForCompare(currentBuf),
                startLine,
                endLine: lines.length - 1,
            });
        }
        return segments;
    }

    /** 段落乱序配对：按 left 顺序返回 {l,r} 索引对（每对 normalized 相同，优先 raw 也相同） */
    private static pairSegments(
        leftSegs: TextSegment[],
        rightSegs: TextSegment[]
    ): Array<{ l: number; r: number }> {
        const rUsed = new Array(rightSegs.length).fill(false);
        const pairs: Array<{ l: number; r: number }> = [];
        for (let i = 0; i < leftSegs.length; i++) {
            let best = -1;
            for (let j = 0; j < rightSegs.length; j++) {
                if (rUsed[j]) continue;
                if (rightSegs[j].normalizedText === leftSegs[i].normalizedText) {
                    if (best === -1) best = j;
                    else if (rightSegs[j].rawText === leftSegs[i].rawText) best = j;
                }
            }
            if (best !== -1) {
                rUsed[best] = true;
                pairs.push({ l: i, r: best });
            }
        }
        return pairs;
    }

    /**
     * 尝试块级乱序匹配；不满足触发条件时返回 null（调用方继续走原字符流路径）。
     */
    private static tryBlockBasedDiff(
        leftContent: string,
        rightContent: string,
        leftFile: string,
        rightFile: string,
        leftHeading: string,
        rightHeading: string,
        similarity: number,
        normalizedSimilarity: number,
        leftOffset: number,
        rightOffset: number
    ): { result: DiffResult; summary: DiffSummary } | null {
        const leftSegs = DiffEngine.splitIntoSegments(leftContent);
        const rightSegs = DiffEngine.splitIntoSegments(rightContent);
        // 段落数过少无法构成"乱序"，保持原行为
        if (leftSegs.length < 2 || rightSegs.length < 2) return null;

        const pairs = DiffEngine.pairSegments(leftSegs, rightSegs);
        const matched = pairs.length;
        const total = Math.max(leftSegs.length, rightSegs.length);
        const matchRate = total === 0 ? 0 : matched / total;
        const pure = matched === leftSegs.length && matched === rightSegs.length;

        // 显著“部分重叠”：即便整体相似度低，只要存在多段完全相同的长段落，
        // 也应启用块级匹配，避免字符级 Diff 把这些共享段落误判为大量增删。
        const exactMatches = pairs.filter(
            (p) => leftSegs[p.l].normalizedText === rightSegs[p.r].normalizedText
        );
        const matchedRawChars = exactMatches.reduce(
            (sum, p) => sum + leftSegs[p.l].rawText.length,
            0
        );
        const hasPartialOverlap = exactMatches.length >= 2 && matchedRawChars >= 200;

        // 受控触发：纯重排，或高度相似 + 大部分段落可一一对应（含乱序），或明显部分重叠
        if (!pure && !(matchRate >= BLOCK_MATCH_RATE_THRESHOLD && normalizedSimilarity >= BLOCK_SIMILARITY_THRESHOLD) && !hasPartialOverlap) {
            return null;
        }

        const usedR = new Set(pairs.map((p) => p.r));
        const rows: DiffRow[] = [];
        // 按左端顺序输出已配对段落（right 内容对齐到左端顺序）
        for (const p of pairs) {
            const lSeg = leftSegs[p.l];
            const rSeg = rightSegs[p.r];
            const lLins = lSeg.rawText.split("\n");
            const rLins = rSeg.rawText.split("\n");
            const n = Math.max(lLins.length, rLins.length);
            for (let k = 0; k < n; k++) {
                const lt = k < lLins.length ? lLins[k] : "";
                const rt = k < rLins.length ? rLins[k] : "";
                rows.push({
                    left: {
                        type: lt === "" ? "empty" : "unchanged",
                        content: lt,
                        // H6 修复：seg.startLine 已是"整篇文档内 0-based 行索引"
                        // （extractHeadingWithSegments 基于整篇 content 切片），再叠加 leftOffset
                        // 属于双重计数，偏移量随标题在文件中的位置线性放大。
                        // 统一改为 +1 转 1-based 显示行号，与字符流路径 (li + 1 + leftOffset) 一致。
                        leftLineNum: k < lLins.length ? lSeg.startLine + 1 + k : undefined,
                        chunks: lt ? [{ type: "unchanged", content: lt }] : [],
                    },
                    right: {
                        type: rt === "" ? "empty" : "unchanged",
                        content: rt,
                        rightLineNum: k < rLins.length ? rSeg.startLine + 1 + k : undefined,
                        chunks: rt ? [{ type: "unchanged", content: rt }] : [],
                    },
                });
            }
        }
        // 左端独有段落 → removed
        for (let i = 0; i < leftSegs.length; i++) {
            if (pairs.some((p) => p.l === i)) continue;
            const seg = leftSegs[i];
            const lLins = seg.rawText.split("\n");
            // H6 修复：① 去掉额外叠加的 leftOffset（seg.startLine 已含绝对位置）；
            // ② 原实现整段共用一个行号，多行段落除首行外行号全错，改为逐行累加。
            for (let m = 0; m < lLins.length; m++) {
                const lt = lLins[m];
                rows.push({
                    left: {
                        type: "removed",
                        content: lt,
                        leftLineNum: seg.startLine + 1 + m,
                        chunks: [{ type: "removed", content: lt }],
                    },
                    right: { type: "empty", content: "" },
                });
            }
        }
        // 右端独有段落 → added（按右端顺序追加在末尾）
        for (let j = 0; j < rightSegs.length; j++) {
            if (usedR.has(j)) continue;
            const seg = rightSegs[j];
            const rLins = seg.rawText.split("\n");
            for (let m = 0; m < rLins.length; m++) {
                const rt = rLins[m];
                rows.push({
                    left: { type: "empty", content: "" },
                    right: {
                        type: "added",
                        content: rt,
                        rightLineNum: seg.startLine + 1 + m,
                        chunks: [{ type: "added", content: rt }],
                    },
                });
            }
        }

        // 段落重排视为结构相同，启用折叠
        const structuralDiff = true;
        markFoldableBlocks(rows, structuralDiff);
        return DiffEngine.assembleResult(
            rows,
            leftContent.split("\n").length,
            rightContent.split("\n").length,
            {
                leftFile,
                rightFile,
                leftHeading,
                rightHeading,
                similarity,
                normalizedSimilarity,
                structuralDiff,
                leftOffset,
                rightOffset,
            }
        );
    }

    /** 统一收尾：统计并构造 DiffResult / DiffSummary（字符流、行级回退、块级共用） */
    private static assembleResult(
        rows: DiffRow[],
        leftLineCount: number,
        rightLineCount: number,
        ctx: {
            leftFile: string;
            rightFile: string;
            leftHeading: string;
            rightHeading: string;
            similarity: number;
            normalizedSimilarity: number;
            structuralDiff: boolean;
            leftOffset: number;
            rightOffset: number;
        }
    ): { result: DiffResult; summary: DiffSummary } {
        let addedLines = 0;
        let removedLines = 0;
        let unchangedLines = 0;
        let modifiedCount = 0;
        for (const row of rows) {
            if (row.left.type === "removed") removedLines++;
            else if (row.right.type === "added") addedLines++;
            else unchangedLines++;
            if (rowHasCharDiff(row)) modifiedCount++;
        }

        const result: DiffResult = {
            rows,
            structuralDiff: ctx.structuralDiff,
            similarity: ctx.similarity,
            normalizedSimilarity: ctx.normalizedSimilarity,
            leftFile: ctx.leftFile,
            rightFile: ctx.rightFile,
            leftHeading: ctx.leftHeading,
            rightHeading: ctx.rightHeading,
            leftContentOffset: ctx.leftOffset,
            rightContentOffset: ctx.rightOffset,
        };

        const summary: DiffSummary = {
            totalLeftLines: leftLineCount,
            totalRightLines: rightLineCount,
            addedLines,
            removedLines,
            unchangedLines,
            modifiedLines: modifiedCount,
            normalizedSimilarity: ctx.normalizedSimilarity,
            structuralDiff: ctx.structuralDiff,
        };

        return { result, summary };
    }

    /**
     * 行级对齐回退实现（超大文本时调用，保留旧有行为）。
     */
    private static computeDiffLineBased(
        leftContent: string,
        rightContent: string,
        leftFile: string,
        rightFile: string,
        leftHeading: string,
        rightHeading: string,
        similarity: number,
        leftOffset = 0,
        rightOffset = 0
    ): { result: DiffResult; summary: DiffSummary } {
        const leftLines = leftContent.split("\n");
        const rightLines = rightContent.split("\n");

        const leftNorm = normalizeTextForCompare(leftContent);
        const rightNorm = normalizeTextForCompare(rightContent);
        const { normalizedSimilarity, structuralDiff } = computeNormalizedSimilarity(
            leftNorm,
            rightNorm
        );

        const lineChanges = diffLines(leftContent, rightContent);
        const rows: DiffRow[] = [];
        let li = 0;
        let ri = 0;
        const splitLinesKeeping = (value: string): string[] => {
            let t = value;
            if (t.endsWith("\n")) t = t.slice(0, -1);
            return t.split("\n");
        };
        for (const change of lineChanges) {
            const parts = splitLinesKeeping(change.value);
            if (change.added) {
                for (const l of parts) {
                    rows.push({
                        left: { type: "empty", content: "" },
                        right: {
                            type: "added",
                            content: l,
                            rightLineNum: ri + 1 + rightOffset,
                            chunks: [{ type: "added", content: l }],
                        },
                    });
                    ri++;
                }
            } else if (change.removed) {
                for (const l of parts) {
                    rows.push({
                        left: {
                            type: "removed",
                            content: l,
                            leftLineNum: li + 1 + leftOffset,
                            chunks: [{ type: "removed", content: l }],
                        },
                        right: { type: "empty", content: "" },
                    });
                    li++;
                }
            } else {
                for (const l of parts) {
                    rows.push({
                        left: { type: "unchanged", content: l, leftLineNum: li + 1 + leftOffset },
                        right: {
                            type: "unchanged",
                            content: l,
                            rightLineNum: ri + 1 + rightOffset,
                        },
                    });
                    li++;
                    ri++;
                }
            }
        }

        addInlineCharDiffs(rows);
        markFoldableBlocks(rows, structuralDiff);

        return DiffEngine.assembleResult(
            rows,
            leftLines.length,
            rightLines.length,
            { leftFile, rightFile, leftHeading, rightHeading, similarity, normalizedSimilarity, structuralDiff, leftOffset, rightOffset }
        );
    }

    /**
     * 生成合并预览：以左侧内容为基准，将右侧独有（added）行插入对应位置。
     * 已改用扁平化双向映射，可正确处理跨段落的重复内容。
     */
    static generateMergedPreview(
        leftContent: string,
        rightContent: string,
        _leftFile: string,
        _rightFile: string,
        opts?: FlatDiffOptions,
        leftOffset = 0,
        rightOffset = 0
    ): MergedPreviewResult {
        const ignoreWs = opts?.ignoreWhitespace ?? false;
        const a = buildCleanMapping(leftContent, ignoreWs);
        const b = buildCleanMapping(rightContent, ignoreWs);

        // 超大文本回退行级
        if (a.clean.length > MAX_FLAT_CHARS || b.clean.length > MAX_FLAT_CHARS) {
            return DiffEngine.generateMergedPreviewLineBased(
                leftContent,
                rightContent,
                leftOffset,
                rightOffset
            );
        }

        const changes = diffChars(a.clean, b.clean);
        const lines: MergedPreviewLine[] = [];
        let lp = 0;
        let rp = 0;
        for (const c of changes) {
            const len = c.value.length;
            if (!c.added && !c.removed) {
                if (len > 0) {
                    const Ls = a.map[lp];
                    const Le = a.map[lp + len - 1] + 1;
                    for (const ln of splitRangeToLines(leftContent, Ls, Le)) {
                        lines.push({
                            type: "same",
                            text: ln.text,
                            sourceLineNum: ln.lineNum + leftOffset,
                            sourceSide: "left",
                        });
                    }
                }
                lp += len;
                rp += len;
            } else if (c.removed) {
                // 左侧独有：以左为基准，保留
                if (len > 0) {
                    const Ls = a.map[lp];
                    const Le = a.map[lp + len - 1] + 1;
                    for (const ln of splitRangeToLines(leftContent, Ls, Le)) {
                        lines.push({
                            type: "same",
                            text: ln.text,
                            sourceLineNum: ln.lineNum + leftOffset,
                            sourceSide: "left",
                        });
                    }
                }
                lp += len;
            } else {
                // 右侧独有：插入
                if (len > 0) {
                    const Rs = b.map[rp];
                    const Re = b.map[rp + len - 1] + 1;
                    for (const rn of splitRangeToLines(rightContent, Rs, Re)) {
                        lines.push({
                            type: "added",
                            text: rn.text,
                            sourceLineNum: rn.lineNum + rightOffset,
                            sourceSide: "right",
                        });
                    }
                }
                rp += len;
            }
        }

        // 折叠纯标点 / 空白造成的"无效新增"：若新增行与相邻左端保留行
        // 在去除标点空白后语义相同，则整行丢弃（避免同一句在预览/写回里重复出现）
        //
        // P1 修复：原先只是把 added 降级成 same 并把行留在数组里，
        // 但相邻的 left 行本来就已经输出了同样的内容 → 合并结果里这句话会出现两次。
        // （同类问题在 computeDiff 里早已按"删除该行"处理，这两处漏了同一套做法。）
        {
            const drop = new Set<number>();
            for (let idx = 0; idx < lines.length; idx++) {
                const l = lines[idx];
                if (l.type !== "added") continue;
                const lNorm = normalizeTextForCompare(l.text);
                if (lNorm === "") continue;
                for (
                    let s = Math.max(0, idx - 2);
                    s <= Math.min(lines.length - 1, idx + 2);
                    s++
                ) {
                    const cand = lines[s];
                    if (
                        s !== idx &&
                        !drop.has(s) &&
                        (cand.type === "same" || cand.type === "removed") &&
                        cand.sourceSide === "left" &&
                        normalizeTextForCompare(cand.text) === lNorm
                    ) {
                        drop.add(idx);
                        break;
                    }
                }
            }
            if (drop.size > 0) {
                const kept = lines.filter((_, i) => !drop.has(i));
                lines.length = 0;
                lines.push(...kept);
            }
        }

        // 折叠连续空行：合并预览中"same 且 text 为空"的连续行仅保留首行，避免行号爆炸与卡顿
        if (lines.length > 2) {
            const merged: typeof lines = [];
            let i = 0;
            while (i < lines.length) {
                const cur = lines[i];
                if (cur.type === "same" && cur.text === "") {
                    let j = i;
                    while (
                        j < lines.length &&
                        lines[j].type === "same" &&
                        lines[j].text === ""
                    )
                        j++;
                    merged.push(cur);
                    i = j;
                } else {
                    merged.push(cur);
                    i++;
                }
            }
            lines.length = 0;
            lines.push(...merged);
        }

        let addedCount = 0;
        let removedCount = 0;
        let sameCount = 0;
        for (const l of lines) {
            if (l.type === "added") addedCount++;
            else if (l.type === "removed") removedCount++;
            else sameCount++;
        }

        const leftNorm = normalizeTextForCompare(leftContent);
        const rightNorm = normalizeTextForCompare(rightContent);
        const { normalizedSimilarity } = computeNormalizedSimilarity(
            leftNorm,
            rightNorm
        );

        return {
            lines,
            stats: {
                addedCount,
                removedCount,
                sameCount,
                similarity: normalizedSimilarity,
            },
        };
    }

    /** 合并预览的行级回退实现 */
    private static generateMergedPreviewLineBased(
        leftContent: string,
        rightContent: string,
        leftOffset = 0,
        rightOffset = 0
    ): MergedPreviewResult {
        const changes = diffLines(leftContent, rightContent);
        const lines: MergedPreviewLine[] = [];
        let li = 0;
        let ri = 0;
        const splitLinesKeeping = (value: string): string[] => {
            let t = value;
            if (t.endsWith("\n")) t = t.slice(0, -1);
            return t.split("\n");
        };
        for (const change of changes) {
            const parts = splitLinesKeeping(change.value);
            if (change.added) {
                for (const l of parts) {
                    lines.push({
                        type: "added",
                        text: l,
                        sourceLineNum: ri + 1 + rightOffset,
                        sourceSide: "right",
                    });
                    ri++;
                }
            } else if (change.removed) {
                for (const l of parts) {
                    lines.push({
                        type: "same",
                        text: l,
                        sourceLineNum: li + 1 + leftOffset,
                        sourceSide: "left",
                    });
                    li++;
                }
            } else {
                for (const l of parts) {
                    lines.push({
                        type: "same",
                        text: l,
                        sourceLineNum: li + 1 + leftOffset,
                        sourceSide: "left",
                    });
                    li++;
                    ri++;
                }
            }
        }

        // 折叠纯标点 / 空白造成的"无效新增"：若新增行与相邻左端保留行
        // 在去除标点空白后语义相同，则整行丢弃（避免同一句在预览/写回里重复出现）
        //
        // P1 修复：原先只是把 added 降级成 same 并把行留在数组里，
        // 但相邻的 left 行本来就已经输出了同样的内容 → 合并结果里这句话会出现两次。
        // （同类问题在 computeDiff 里早已按"删除该行"处理，这两处漏了同一套做法。）
        {
            const drop = new Set<number>();
            for (let idx = 0; idx < lines.length; idx++) {
                const l = lines[idx];
                if (l.type !== "added") continue;
                const lNorm = normalizeTextForCompare(l.text);
                if (lNorm === "") continue;
                for (
                    let s = Math.max(0, idx - 2);
                    s <= Math.min(lines.length - 1, idx + 2);
                    s++
                ) {
                    const cand = lines[s];
                    if (
                        s !== idx &&
                        !drop.has(s) &&
                        (cand.type === "same" || cand.type === "removed") &&
                        cand.sourceSide === "left" &&
                        normalizeTextForCompare(cand.text) === lNorm
                    ) {
                        drop.add(idx);
                        break;
                    }
                }
            }
            if (drop.size > 0) {
                const kept = lines.filter((_, i) => !drop.has(i));
                lines.length = 0;
                lines.push(...kept);
            }
        }

        // 折叠连续空行：合并预览中"same 且 text 为空"的连续行仅保留首行，避免行号爆炸与卡顿
        if (lines.length > 2) {
            const merged: typeof lines = [];
            let i = 0;
            while (i < lines.length) {
                const cur = lines[i];
                if (cur.type === "same" && cur.text === "") {
                    let j = i;
                    while (
                        j < lines.length &&
                        lines[j].type === "same" &&
                        lines[j].text === ""
                    )
                        j++;
                    merged.push(cur);
                    i = j;
                } else {
                    merged.push(cur);
                    i++;
                }
            }
            lines.length = 0;
            lines.push(...merged);
        }

        let addedCount = 0;
        let removedCount = 0;
        let sameCount = 0;
        for (const l of lines) {
            if (l.type === "added") addedCount++;
            else if (l.type === "removed") removedCount++;
            else sameCount++;
        }

        const leftNorm = normalizeTextForCompare(leftContent);
        const rightNorm = normalizeTextForCompare(rightContent);
        const { normalizedSimilarity } = computeNormalizedSimilarity(
            leftNorm,
            rightNorm
        );

        return {
            lines,
            stats: {
                addedCount,
                removedCount,
                sameCount,
                similarity: normalizedSimilarity,
            },
        };
    }

    /**
     * [渲染层 API] 计算两段文本的内容重叠区间（原始文本绝对偏移，闭开区间 [start, end)）。
     * 可直接用于编辑器 setDecorations / offsetToPos 做"保留排版的重复高亮"。
     * 返回的 leftRanges / rightRanges 为扁平匹配块，已自动跨段落（忽略换行）。
     */
    static computeContentOverlap(
        left: string,
        right: string,
        opts?: FlatDiffOptions
    ): { leftRanges: Array<[number, number]>; rightRanges: Array<[number, number]> } {
        const ignoreWs = opts?.ignoreWhitespace ?? false;
        const a = buildCleanMapping(left, ignoreWs);
        const b = buildCleanMapping(right, ignoreWs);
        const leftRanges: Array<[number, number]> = [];
        const rightRanges: Array<[number, number]> = [];

        if (a.clean.length === 0 || b.clean.length === 0) {
            return { leftRanges, rightRanges };
        }

        const changes = diffChars(a.clean, b.clean);
        let lp = 0;
        let rp = 0;
        for (const c of changes) {
            const len = c.value.length;
            if (!c.added && !c.removed) {
                if (len > 0) {
                    leftRanges.push([a.map[lp], a.map[lp + len - 1] + 1]);
                    rightRanges.push([b.map[rp], b.map[rp + len - 1] + 1]);
                }
                lp += len;
                rp += len;
            } else if (c.removed) {
                lp += len;
            } else {
                rp += len;
            }
        }
        return { leftRanges, rightRanges };
    }
}

/* ============================================================
   类型声明（供 extractHeadingWithSegments 使用）
   ============================================================ */

/** 合并正文与原始文本 */
export interface ExtractedHeading {
    rawContent: string;
    segments: TextSegment[];
}

interface TextSegment {
    rawText: string;
    normalizedText: string;
    startLine: number;
    endLine: number;
}
