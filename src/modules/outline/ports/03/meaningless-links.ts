/**
 * 无意义链接：判定 `[文字](目标)` 里**目标根本不是笔记也不是网址**的那类链接，
 * 以及给出「改成什么」的建议文本。
 *
 * 与 link-health.ts 的分工：
 * - link-health：`[[笔记#标题]]` 的**锚点**对不对得上目标标题；
 * - 本模块：`[文字](目标)` 的**目标**本身是无意义串（`javascript:void(0);`、`P．89`…）。
 * 两者都是"链接指向有问题"，但一个改锚点、一个去链接语法，互不重叠。
 *
 * 真实库取样结论（2026-11-06，1575 篇只读统计）决定了这里的分级：
 *   `[17](javascript:void(0);)` 391 处 ← 微信/网页复制残留，点击无反应，是最大宗
 *   `[15](P．159)` / `[3](第89页)` 94 处 ← 学术页码引用，Obsidian 视为无效目标
 *   `[3](2008)` / `[14](卷三十一,662)` 18 处 ← 语义不明，只列清单不自动改
 *   `[](https://…)` 仅 4 处（此前 719 的口径把 `![]()` 图片一并算进去了，已修正）
 *
 * 安全边界：
 * - 只处理**单行内完整闭合**的链接；跨行 / 未闭合一律跳过（改它会合并行、破坏结构）。
 * - frontmatter、围栏代码块、行内代码里的内容不参与（改代码示例是不可接受的破坏）。
 * - 替换时按原文偏移切片，并把原文回比一次；对不上就放弃这处，绝不盲改。
 *
 * 纯函数、零 Obsidian 依赖，便于单测。
 */

export type MeaningKind = "deadlink" | "pageref" | "suspect" | "emptylabel" | "wikilink";

export interface MlIssue {
    /** 所在笔记（仓库相对路径） */
    path: string;
    /** 0 基行号 */
    line: number;
    /** 全文偏移 [start, end) */
    start: number;
    end: number;
    /** 链接文字（`[这里]`） */
    text: string;
    /** 括号里的目标串（已去掉 `"title"`） */
    dest: string;
    /** 完整原文，含 `[]()` */
    original: string;
    kind: MeaningKind;
    /** 建议替换成的文本；null = 只列清单、不自动改 */
    suggestion: string | null;
    /** 判定理由（UI 悬停/副标题用，避免用户"凭什么"） */
    reason: string;
}

export interface Range {
    start: number;
    end: number;
}

/** 各类问题的默认处置说明（UI 分组副标题复用，避免文案漂移） */
export const KIND_META: Record<
    MeaningKind,
    { title: string; hint: string; bulk: boolean }
> = {
    deadlink: {
        title: "死链（javascript: 等）",
        hint: "点了没反应，改为纯文字，外观不变",
        bulk: true,
    },
    pageref: {
        title: "页码引用（摘录常见）",
        // 2026-11-15 OD-11：用户原话「很多页码链接都是死链接，根本没有意义也不需要修复，
        // 是我摘录时复制产生的」。这类条目从「问题」降级为「无害项」：
        // 默认不列、不计入需修、不默认勾选修复；保留批量能力（真想改时还能用）。
        hint: "通常无需处理；真改就是 [编号]（页码）纯文本",
        bulk: true,
    },
    suspect: {
        title: "目标可疑",
        hint: "目标不是笔记也不是网址，需人工判断",
        bulk: false,
    },
    emptylabel: {
        title: "空文字链接",
        hint: "链接没有可读文字，需人工补文字",
        bulk: false,
    },
    /**
     * `[[笔记]]` 指向的笔记不存在 —— **只列不修**。
     * 数据源必须是 Obsidian 自己算的 `metadataCache.unresolvedLinks`，
     * 不许自己写"文件名是否命中"的解析：`\|` 转义、别名、全角字符、大小写、
     * 同名文件优先级这些规则只有 Obsidian 自己说得准（2026-11-06 的教训：
     * 自写解析把 291 处 `[[A\|B]]` 全误判成断链）。
     */
    wikilink: {
        title: "[[wiki]] 目标不存在",
        hint: "Obsidian 自己解析不到；只能人工看，不能批量改",
        bulk: false,
    },
};

/**
 * 「无害项」：摘录时复制粘贴产生的页码 / 卷次引用，通常不需要处理（2026-11-15 OD-11）。
 * 视图默认不列它们、不计入「需修」、不默认勾选修复 —— 但仍可手动展开处理。
 */
export const HARMLESS_KINDS: MeaningKind[] = ["pageref"];

/** 是否无害项 */
export function isHarmlessKind(kind: MeaningKind): boolean {
    return HARMLESS_KINDS.includes(kind);
}

/** frontmatter 结束偏移；无 frontmatter 返回 0 */
function frontmatterEnd(content: string): number {
    if (!(content.startsWith("---\n") || content.startsWith("---\r\n"))) return 0;
    const re = /(^|\r?\n)(---|\.\.\.)(\r?\n|$)/g;
    let m: RegExpExecArray | null;
    let first = true;
    while ((m = re.exec(content)) !== null) {
        if (first) {
            first = false;
            continue;
        }
        return m.index + m[0].length;
    }
    return 0;
}

/**
 * 不该被改写的区间：frontmatter + 围栏代码块 + 行内代码。
 *
 * 为什么必须排除代码块：用户笔记里贴的 JS/CSS 片段同样含 `[x](y)`，
 * 批量替换把代码改成中文全角括号会直接改坏可复制的代码。
 */
export function protectedRanges(content: string): Range[] {
    const out: Range[] = [];
    const fm = frontmatterEnd(content);
    if (fm > 0) out.push({ start: 0, end: fm });

    // 围栏代码块：``` 或 ~~~，按行首（允许缩进）识别，成对匹配
    const fenceRe = /^[ \t]{0,3}(`{3,}|~{3,})[^\n]*$/gm;
    let open: { fence: string; start: number } | null = null;
    let m: RegExpExecArray | null;
    while ((m = fenceRe.exec(content)) !== null) {
        const fence = m[1];
        if (!open) {
            open = { fence, start: m.index };
            continue;
        }
        // 闭合围栏：同字符且长度不短于开启
        if (fence[0] === open.fence[0] && fence.length >= open.fence.length) {
            out.push({ start: open.start, end: m.index + m[0].length });
            open = null;
        }
    }
    if (open) out.push({ start: open.start, end: content.length }); // 未闭合 → 到文末都算代码

    // 行内代码：同一行内成对的等长反引号
    // ⚠️ 不能用「找不到闭合就 break」：围栏代码块的 ``` 也会被 /`+/ 匹配到，
    // 一旦在围栏处 break，后面真正的行内代码就全漏保护了（2026-11-06 单测抓到的坑）。
    const tickRe = /`+/g;
    let t: RegExpExecArray | null;
    while ((t = tickRe.exec(content)) !== null) {
        const len = t[0].length;
        const runStart = t.index;
        if (inRanges(out, runStart, runStart + len)) continue; // 围栏里的反引号不算行内代码
        const from = runStart + len;
        const nl = content.indexOf("\n", from);
        const close = content.indexOf("`".repeat(len), from);
        // 没有闭合，或闭合跑到下一行去了 → 这串不是行内代码，继续往后找
        if (close < 0 || (nl >= 0 && close > nl)) continue;
        out.push({ start: runStart, end: close + len });
        tickRe.lastIndex = close + len;
    }

    out.sort((a, b) => a.start - b.start);
    return out;
}

function inRanges(ranges: Range[], start: number, end: number): boolean {
    for (const r of ranges) {
        if (r.start >= end) break;
        if (start < r.end && end > r.start) return true;
    }
    return false;
}

/** 行首偏移表，用于把全文偏移换算成行号（每个文件只建一次） */
export function lineStarts(content: string): number[] {
    const arr = [0];
    for (let i = 0; i < content.length; i++) {
        if (content[i] === "\n") arr.push(i + 1);
    }
    return arr;
}

export function lineOf(starts: number[], offset: number): number {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (starts[mid] <= offset) lo = mid;
        else hi = mid - 1;
    }
    return lo;
}

/**
 * 从 `(` 之后开始找真正闭合的 `)`。
 * 要认转义 `\(` `\)`（微信残留写成 `javascript:void\(0\);`）和成对的 `(`（`void(0)`、维基 URL `Foo_(bar)`）。
 * 遇到换行返回 -1：跨行链接不处理。
 */
export function findClosingParen(content: string, from: number, limit = 400): number {
    let depth = 0;
    const max = Math.min(content.length, from + limit);
    for (let i = from; i < max; i++) {
        const c = content[i];
        if (c === "\\") {
            i++; // 跳过被转义的下一个字符
            continue;
        }
        if (c === "\n") return -1;
        if (c === "(") depth++;
        else if (c === ")") {
            if (depth === 0) return i;
            depth--;
        }
    }
    return -1;
}

/** 去掉目标串尾部的 `"标题"` / `'标题'`，只留真正的目标 */
export function splitDest(raw: string): { dest: string; title: string } {
    const s = raw.trim();
    const m = /^(\S+)\s+("([^"]*)"|'([^']*)')$/.exec(s);
    if (m) return { dest: m[1], title: m[3] ?? m[4] ?? "" };
    return { dest: s, title: "" };
}

const RE_DEAD = /^(javascript|vbscript|about):/i;
/**
 * 页码形态（真实库干跑 2026-11-06 补出来的变体，见 `_dryrun_meaningless.cjs`）：
 *   `P．159` `P159` `p.12` `pp4-8` `P514-515` `P694~695` `p521−523` `P288、296` `P１１２`（全角数字）
 * 只认「P 前缀 + 数字 + 可选区间」，不认裸数字（`[3](2008)` 是年份还是页码说不清，留在 suspect）。
 */
const D = "[0-9０-９]";
const RE_PAGE_P = new RegExp(
    `^[Pp]{1,2}\\s*[．.。,，:：]?\\s*${D}{1,5}(?:\\s*[-–—−~～至、，,]\\s*${D}{1,5})*[a-zA-Z]?$`
);
const RE_PAGE_CN = new RegExp(`^第\\s*${D}{1,5}(?:\\s*[-–—~～至]\\s*${D}{1,5})?\\s*页$`);
/** 古籍卷次/篇目引用：`卷三十一,662`、`卷117《刘祎之传》P.4251`、`志第四礼仪上,3105` */
const RE_VOLUME = new RegExp(`^卷\\s*[0-9０-９一二三四五六七八九十百千]{1,6}`);
const RE_CLASSIC = /^(志|传|表|纪|书)第/;
const RE_URL = /^(https?|ftp|mailto|obsidian|file):/i;

function isPageRef(d: string): boolean {
    return RE_PAGE_P.test(d) || RE_PAGE_CN.test(d) || RE_VOLUME.test(d) || RE_CLASSIC.test(d);
}

/** 目标串属于哪一类；null = 不认为是问题 */
export function classifyDest(dest: string, text: string): MeaningKind | null {
    const d = dest.trim();
    if (!d) return null;
    const dead = RE_DEAD.test(d) || d === "#" || d === ";";
    if (!text.trim()) {
        // 空文字：正文里看不见、也点不到（`![](…)` 是正常图片，已在调用处排除）
        return dead ? "deadlink" : "emptylabel";
    }
    if (dead) return "deadlink";
    if (isPageRef(d)) return "pageref";
    if (RE_URL.test(d)) return null; // 正常外链
    if (d.startsWith("#")) return null; // 文档内锚点，Obsidian 自己管
    return "suspect"; // 其余交给运行时用 getFirstLinkpathDest 复核，能解析的会被剔除
}

/** 按类型给出建议文本；null = 不自动改 */
export function suggestFor(kind: MeaningKind, text: string, dest: string): string | null {
    if (kind === "deadlink") {
        // 去掉链接语法、保留可读文字：渲染结果与现在完全一致，只是不再可点
        return text.trim() ? text : null;
    }
    if (kind === "pageref") {
        // 用户拍板口径 B：[编号]（页码）。原文 `[15](P．159)` 在库里读作"第 15 条引用，见 P．159 页"
        const label = text.trim();
        return label ? `[${label}]（${dest.trim()}）` : null;
    }
    return null;
}

/** 目标串 → 判定理由（卡片副标题） */
function reasonOf(kind: MeaningKind, dest: string): string {
    if (kind === "deadlink") return "目标是无动作脚本，点击没有反应";
    if (kind === "pageref") return `目标是页码/卷次引用「${dest}」，不是笔记或网址`;
    if (kind === "emptylabel") return "链接文字为空，正文里看不见也点不到";
    return `目标是「${dest}」，既不是笔记也不是网址`;
}

export interface ScanContentOptions {
    /** 判断一个目标串能否解析成库里已有笔记；能给就先剔除 suspect 误报 */
    isResolvable?: (dest: string) => boolean;
}

/** 单篇笔记的扫描（纯函数；只读，不改内容） */
export function scanContent(
    path: string,
    content: string,
    opts?: ScanContentOptions
): MlIssue[] {
    const prot = protectedRanges(content);
    const starts = lineStarts(content);
    const out: MlIssue[] = [];
    const openRe = /(!?)\[([^\]\n]{0,120})\]\(/g;
    let m: RegExpExecArray | null;
    while ((m = openRe.exec(content)) !== null) {
        const start = m.index;
        // 图片一律不动（`![]()` 是正常图片语法，改了就丢图）
        if (m[1] === "!") {
            openRe.lastIndex = m.index + m[0].length;
            continue;
        }
        if (inRanges(prot, start, start + m[0].length)) continue;

        const destFrom = m.index + m[0].length;
        const close = findClosingParen(content, destFrom);
        if (close < 0) {
            // 跨行/未闭合：不算"可安全改写的问题"，直接跳过（列表里也不出现，避免"点了修不动"）
            openRe.lastIndex = destFrom;
            continue;
        }
        const { dest } = splitDest(content.slice(destFrom, close));
        const text = m[2];
        const kind = classifyDest(dest, text);
        if (!kind) {
            openRe.lastIndex = close + 1;
            continue;
        }
        if (kind === "suspect" && dest && opts?.isResolvable?.(dest)) {
            openRe.lastIndex = close + 1; // 能解析成笔记 → 是正常内链，不是问题
            continue;
        }

        out.push({
            path,
            line: lineOf(starts, start),
            start,
            end: close + 1,
            text,
            dest,
            original: content.slice(start, close + 1),
            kind,
            suggestion: suggestFor(kind, text, dest),
            reason: reasonOf(kind, dest),
        });
        openRe.lastIndex = close + 1;
    }
    return out;
}

/**
 * 统计一篇笔记里的**全部行内链接数**（3.0 序5 体检分母，2026-11-17）。
 *
 * 口径必须与 `scanContent` 完全一致：排除图片（`![]()`）、代码块/行内代码等保护区、
 * 未闭合的目标 —— 否则"问题数 / 分母"会算出一个假比率（分母少算 = 比率虚高）。
 * 刻意不返回"问题数"，两件事分开取：分母要稳定，问题数随判定规则变化。
 */
export function countInlineLinks(content: string): number {
    if (!content.includes("](")) return 0;
    const prot = protectedRanges(content);
    const openRe = /(!?)\[([^\]\n]{0,120})\]\(/g;
    let n = 0;
    let m: RegExpExecArray | null;
    while ((m = openRe.exec(content)) !== null) {
        const start = m.index;
        if (m[1] === "!") {
            openRe.lastIndex = m.index + m[0].length;
            continue;
        }
        if (inRanges(prot, start, start + m[0].length)) continue;
        const destFrom = m.index + m[0].length;
        const close = findClosingParen(content, destFrom);
        if (close < 0) {
            openRe.lastIndex = destFrom;
            continue;
        }
        n++;
        openRe.lastIndex = close + 1;
    }
    return n;
}

/**
 * 统计一篇笔记的 wiki 链接 / 嵌入数（`[[目标]]`、`![[目标]]`），体检分母的另一半。
 *
 * 2026-11-17 实测事故：体检中心「无效链接率」显示 **214/179 = 100%** ——
 * 分子含 `collectUnresolvedWikiLinks` 报出的 wiki 断链，分母却只数了 `[](...)`，
 * 于是分子大于分母。分母必须把两种链接都算进来，指标才有意义。
 */
export function countWikiLinks(content: string): number {
    if (!content.includes("[[")) return 0;
    const prot = protectedRanges(content);
    const re = /\[\[([^\]\n]{1,200})\]\]/g;
    let n = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(content)) !== null) {
        if (inRanges(prot, m.index, m.index + m[0].length)) continue;
        n++;
    }
    return n;
}

/**
 * 应用建议：按偏移从后往前替换，并逐处回比原文。
 * @param accept 逐处过滤（UI 勾选态）；默认全接受
 */
export function applyIssues(
    content: string,
    issues: MlIssue[],
    accept?: (i: MlIssue) => boolean
): { text: string; count: number } {
    const list = issues
        .filter((i) => i.suggestion !== null)
        .filter((i) => (accept ? accept(i) : true))
        .sort((a, b) => a.start - b.start);

    let out = "";
    let last = 0;
    let count = 0;
    for (const i of list) {
        if (i.start < last) continue; // 与已替换区间重叠 → 放弃
        // 回比原文：内容在扫描后被用户改过（或偏移失效）时，宁可不改
        if (content.slice(i.start, i.end) !== i.original) continue;
        out += content.slice(last, i.start) + (i.suggestion as string);
        last = i.end;
        count++;
    }
    out += content.slice(last);
    return { text: out, count };
}
