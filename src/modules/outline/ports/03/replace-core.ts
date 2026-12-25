/**
 * 替换核心：纯逻辑、零 Obsidian 依赖，便于单测。
 *
 * 为什么要单独抽出来：「文档内替换」(doc-replace-modal) 与「跨文件批量替换」
 * (multi-replace-modal) 必须共用**同一套**「查找 → 保护判定 → 替换」算法。
 * 若各写一份，日后改保护规则（尤其是高亮块整块保护）很容易只改一处而漏掉另一处，
 * 保护行为漂移的代价是用户的高亮被批量破坏。
 *
 * 保护分三层：
 * 1. 负向先行断言（排除项 + `!`）：命中后紧接这些字符则不匹配；
 * 2. `line:` 规则：命中所在行包含该文本 → 该命中跳过；
 * 3. 区间保护：YAML frontmatter 区 + 高亮块（callout）整块，命中与之重叠即跳过。
 */
import { calloutBlockRanges, isInRanges } from "./utils.ts";

/** 一次替换任务的全部输入 */
export interface ReplaceOptions {
    /** 查找文本（正则模式下按正则解析） */
    find: string;
    /** 替换为（空串 = 删除）；正则模式下支持 $1 组引用 */
    replacement: string;
    regexMode: boolean;
    /** 排除项文本，每行一条；`line:` 前缀表示整行保护 */
    exclusions: string;
    /** 把 `!` 加入排除（保护 callout 的 `[!` 标记本身） */
    protectCallout: boolean;
    /** 文件顶部 YAML frontmatter 不参与替换 */
    protectFrontmatter: boolean;
    /** 高亮块整块（含正文续行与 `^块ID` 锚点行）不参与替换 */
    protectBlocks: boolean;
}

/** 解析后的排除规则 */
export interface ExclusionRules {
    /** 负向先行断言（已转义） */
    look: string[];
    /** 命中所在行包含其一则跳过 */
    lineRules: string[];
}

/** 单文件的保护上下文：预计算一次，供该文件所有命中复用 */
export interface ProtectContext {
    /** frontmatter 结束偏移；0 = 无/未开启 */
    fmEnd: number;
    /** 高亮块整块区间（升序） */
    blockRanges: Array<[number, number]>;
    lineRules: string[];
}

export function escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 解析排除项文本；protectCallout 为真时补上 `!` */
export function parseExclusions(text: string, protectCallout: boolean): ExclusionRules {
    const lookSet = new Set<string>();
    const lineRules: string[] = [];
    for (const line of text.split("\n")) {
        const t = line.trim();
        if (!t) continue;
        if (t.startsWith("line:")) {
            const p = t.slice(5).trim();
            if (p) lineRules.push(p);
        } else {
            lookSet.add(escapeRegExp(t));
        }
    }
    if (protectCallout) lookSet.add("!");
    return { look: [...lookSet], lineRules };
}

/** 构建查找正则（含负向先行断言）；无效时返回 error */
export function buildFindRegex(
    opts: ReplaceOptions,
    rules: ExclusionRules
): { re: RegExp | null; error: string | null } {
    const find = opts.find;
    if (!find) return { re: null, error: "请填写查找内容" };
    const base = opts.regexMode ? find : escapeRegExp(find);
    const look = rules.look.map((e) => `(?!${e})`).join("");
    try {
        return { re: new RegExp(base + look, "g"), error: null };
    } catch (e) {
        return { re: null, error: "正则表达式无效：" + (e as Error).message };
    }
}

/** frontmatter 结束偏移；未开启或无 frontmatter 返回 0 */
export function frontmatterEndOf(content: string, enabled: boolean): number {
    if (!enabled) return 0;
    if (!(content.startsWith("---\n") || content.startsWith("---\r\n"))) return 0;
    const re = /(^|\r?\n)(---|\.\.\.)(\r?\n|$)/g;
    let m: RegExpExecArray | null;
    let first = true;
    while ((m = re.exec(content)) !== null) {
        if (first) {
            first = false;
            continue; // 跳过开头分隔符 ---
        }
        return m.index + m[0].length; // 闭合之后 = 正文起点
    }
    return 0; // 缺结束分隔符 → 视为无 frontmatter
}

/** 为单个文件预计算保护上下文（每个文件调一次，避免逐命中重复扫描） */
export function buildProtectContext(
    content: string,
    rules: ExclusionRules,
    opts: ReplaceOptions
): ProtectContext {
    return {
        fmEnd: frontmatterEndOf(content, opts.protectFrontmatter),
        blockRanges: opts.protectBlocks ? calloutBlockRanges(content) : [],
        lineRules: rules.lineRules,
    };
}

/** 命中所在行是否包含任一 line: 规则文本 */
export function isLineProtected(
    content: string,
    index: number,
    lineRules: string[]
): boolean {
    if (lineRules.length === 0) return false;
    const lineStart = content.lastIndexOf("\n", index - 1) + 1;
    const lineEnd = content.indexOf("\n", index);
    const lineText = content.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
    return lineRules.some((p) => lineText.includes(p));
}

/** 命中区间 [start,end) 是否受保护（三层判定） */
/** 命中被跳过的原因；空串 = 未受保护（会被替换） */
export type HitProtectKind = "fm" | "block" | "line" | "";

/**
 * 与 `isHitProtected` **同一判定顺序**（frontmatter → 高亮块 → 行规则），额外给出原因。
 *
 * 为什么要有它：跨文件替换的二级页要写清"这处凭什么被跳过"。
 * 用户看到「受保护 61」的第一反应就是问为什么，只给数字等于没解释。
 * 顺序必须与 isHitProtected 完全一致，否则会出现"统计说受保护、明细说可替换"的自相矛盾。
 */
export function hitProtectKind(
    content: string,
    start: number,
    end: number,
    ctx: ProtectContext
): HitProtectKind {
    if (start < ctx.fmEnd) return "fm";
    if (isInRanges(ctx.blockRanges, start, end)) return "block";
    if (isLineProtected(content, start, ctx.lineRules)) return "line";
    return "";
}

export function isHitProtected(
    content: string,
    start: number,
    end: number,
    ctx: ProtectContext
): boolean {
    return hitProtectKind(content, start, end, ctx) !== "";
}

/** 正则模式下展开 $1 等组引用；非正则模式原样返回 */
export function expandReplacement(
    template: string,
    m: RegExpExecArray,
    regexMode: boolean
): string {
    if (!regexMode) return template;
    return template.replace(/\$(\d+)/g, (_s, n) => m[Number(n)] ?? "");
}

/** 干跑：只统计命中与受保护数量，不生成替换结果（省内存，用于批量预览） */
export function countMatches(
    content: string,
    re: RegExp,
    ctx: ProtectContext
): { total: number; replaceable: number; protectedCount: number } {
    const clone = new RegExp(re.source, re.flags);
    clone.lastIndex = 0;
    let total = 0;
    let replaceable = 0;
    let m: RegExpExecArray | null;
    let guard = 0;
    while ((m = clone.exec(content)) !== null) {
        const ms = m.index;
        const me = ms + m[0].length;
        total++;
        if (!isHitProtected(content, ms, me, ctx)) replaceable++;
        if (m[0].length === 0) clone.lastIndex++;
        if (++guard > content.length + 5) break;
    }
    return { total, replaceable, protectedCount: total - replaceable };
}

/** 命中片段：offsets 相对所在行首，便于预览时切片渲染 */
export interface HitMark {
    start: number;
    end: number;
    protected: boolean;
    kind: HitProtectKind;
    /** 该处替换后的文本（正则模式下已展开 $1） */
    replacement: string;
}

/** 一行里的全部命中（一行一条，二级页按行展示） */
export interface HitLineGroup {
    /** 整行文本（不含换行符） */
    text: string;
    /** 1-based 行号 */
    lineNo: number;
    marks: HitMark[];
}

export interface HitGroupsResult {
    groups: HitLineGroup[];
    total: number;
    replaceable: number;
    protectedCount: number;
    /** 受保护的三类细分（用于"为什么被跳过"的说明） */
    fmCount: number;
    blockCount: number;
    lineCount: number;
}

/**
 * 按行聚合命中明细 —— 跨文件替换「二级页」的数据源。
 *
 * 为什么不跟 countMatches 合并：扫描阶段只关心数量，**不保留**每处命中的上下文，
 * 否则 1184 处命中的行文本全要驻留内存（用户 2026-10-25 明确不想用"展开全部"）。
 * 因此扫描仍走 countMatches，只有用户点开某个文件时才对该文件调本函数，一次只读一个文件。
 *
 * 纯函数（不碰 Obsidian），可单测；内部克隆正则，避免跨文件复用 lastIndex 串味。
 */
export function collectHitGroups(
    content: string,
    re: RegExp,
    opts: ReplaceOptions,
    ctx: ProtectContext
): HitGroupsResult {
    const clone = new RegExp(re.source, re.flags);
    clone.lastIndex = 0;

    // 行首偏移 → 1-based 行号（一次扫描建表，避免每条命中都回溯数换行）
    const lineNoOf = new Map<number, number>();
    lineNoOf.set(0, 1);
    for (let i = 0, ln = 1; i < content.length; i++) {
        if (content[i] === "\n") lineNoOf.set(i + 1, ++ln);
    }

    const byLine = new Map<number, HitLineGroup>();
    let total = 0;
    let replaceable = 0;
    let fmCount = 0;
    let blockCount = 0;
    let lineCount = 0;
    let m: RegExpExecArray | null;
    let guard = 0;
    while ((m = clone.exec(content)) !== null) {
        const start = m.index;
        const end = start + m[0].length;
        const lineStart = content.lastIndexOf("\n", start - 1) + 1;
        let lineEnd = content.indexOf("\n", lineStart);
        if (lineEnd === -1) lineEnd = content.length;

        let g = byLine.get(lineStart);
        if (!g) {
            g = {
                text: content.slice(lineStart, lineEnd),
                lineNo: lineNoOf.get(lineStart) ?? 1,
                marks: [],
            };
            byLine.set(lineStart, g);
        }
        const kind = hitProtectKind(content, start, end, ctx);
        // 跨行命中（如正则里含 \n）只画行内那一段，避免越界切片
        const from = Math.max(0, Math.min(start - lineStart, g.text.length));
        const to = Math.max(from, Math.min(end - lineStart, g.text.length));
        g.marks.push({
            start: from,
            end: to,
            protected: kind !== "",
            kind,
            replacement: expandReplacement(opts.replacement, m, opts.regexMode),
        });

        total++;
        if (kind === "fm") fmCount++;
        else if (kind === "block") blockCount++;
        else if (kind === "line") lineCount++;
        else replaceable++;

        if (m[0].length === 0) clone.lastIndex++;
        if (++guard > content.length + 5) break;
    }

    const groups = [...byLine.values()].sort((a, b) => a.lineNo - b.lineNo);
    return {
        groups,
        total,
        replaceable,
        protectedCount: total - replaceable,
        fmCount,
        blockCount,
        lineCount,
    };
}

/**
 * 实际替换：返回新文本与替换处数。
 * 传入的 re 会被克隆（正则对象带 lastIndex 状态，跨文件复用必须重置）。
 *
 * @param allowLine 可选。给定命中所在行的起始偏移，返回 false 则**跳过该处**（保持原样）。
 *                  用于「文档内替换」里用户逐处勾选后只替换选中的行，同时与「全部替换」
 *                  共用同一套保护判定，避免两套逻辑漂移。
 */
export function applyReplace(
    content: string,
    re: RegExp,
    opts: ReplaceOptions,
    ctx: ProtectContext,
    allowLine?: (lineStart: number) => boolean
): { text: string; count: number } {
    const clone = new RegExp(re.source, re.flags);
    clone.lastIndex = 0;
    let result = "";
    let last = 0;
    let count = 0;
    let m: RegExpExecArray | null;
    let guard = 0;
    while ((m = clone.exec(content)) !== null) {
        const ms = m.index;
        const me = ms + m[0].length;
        const skipped =
            isHitProtected(content, ms, me, ctx) ||
            (allowLine !== undefined &&
                !allowLine(content.lastIndexOf("\n", ms - 1) + 1));
        if (skipped) {
            result += content.slice(last, me);
        } else {
            result +=
                content.slice(last, ms) +
                expandReplacement(opts.replacement, m, opts.regexMode);
            count++;
        }
        last = me;
        if (m[0].length === 0) clone.lastIndex++;
        if (++guard > content.length + 5) break;
    }
    result += content.slice(last);
    return { text: result, count };
}

/** 「快捷清理」预设：一键填好查找 / 替换 / 正则开关 */
export interface ReplacePreset {
    /** 按钮文案 */
    label: string;
    /** 悬停说明（含实际正则） */
    title: string;
    find: string;
    replacement: string;
    /**
     * 必要条件字面量：整篇不含它 → 必定无命中，跨文件扫描可整篇跳过。
     * 正则模式无法用 `find` 预筛，靠这个把大库扫描从数十秒压到两三秒。
     * 必须保证「命中必然包含该字面量」，否则会漏判。
     */
    prefilter?: string;
}

/**
 * 从网页复制文章时经常夹带大量无用链接，这些恰好能用「正则 + $1 组引用」一条规则解决，
 * 这里固化成按钮省得每次手写正则。
 *
 * 注意：预设**只负责填好查找 / 替换 / 正则开关**，仍要走预览确认；
 * 且完全受三层保护规则约束 —— 高亮块 / frontmatter / callout 内的链接不会被误删。
 */
export const CLEANUP_PRESETS: ReplacePreset[] = [
    {
        label: "链接→文字",
        title:
            "把 [文字](https://…) 换成 文字（保留可读文字、去掉链接）\n" +
            "正则：\\[([^\\]]+)\\]\\(\\s*https?://[^)]*\\)",
        find: "\\[([^\\]]+)\\]\\(\\s*https?://[^)]*\\)",
        replacement: "$1",
        prefilter: "http",
    },
    {
        label: "整条删链接",
        title:
            "整条删除 [文字](https://…)\n" + "正则：\\[[^\\]]*\\]\\(\\s*https?://[^)]*\\)",
        find: "\\[[^\\]]*\\]\\(\\s*https?://[^)]*\\)",
        replacement: "",
        prefilter: "http",
    },
    {
        label: "删裸链接",
        title:
            "删除裸露的 https://…（不吃掉结尾的括号 / 尖括号）\n" +
            "正则：https?://[^\\s)\\]}）】>]+",
        find: "https?://[^\\s)\\]}）】>]+",
        replacement: "",
        prefilter: "http",
    },
    {
        label: "删图片",
        title: "删除 ![说明](地址) 形式的图片链接\n" + "正则：!\\[[^\\]]*\\]\\([^)]*\\)",
        find: "!\\[[^\\]]*\\]\\([^)]*\\)",
        replacement: "",
        prefilter: "![",
    },
];

/** 取出与给定查找式对应的预筛字面量（非正则时直接用查找文本本身） */
export function prefilterFor(opts: ReplaceOptions): string | null {
    if (!opts.regexMode) return opts.find || null;
    const p = CLEANUP_PRESETS.find((x) => x.find === opts.find);
    return p?.prefilter ?? null;
}
