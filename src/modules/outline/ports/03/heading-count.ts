/**
 * 编辑器内「章节字数」的纯计算核心。
 *
 * 为什么单独一个文件、且**不 import obsidian / @codemirror**：
 *   ① 这里全是零依赖纯函数，能直接进 `tests/index.ts` 单测（测试包由 esbuild 打成 node 模块，
 *      一旦 import 了 codemirror，node 里解析不到就会整包失败）；
 *   ② 行内装饰（`heading-count-mark.ts`）只负责「把结果画上去」，
 *      算法一旦写错能被测试当场抓住，而不是等到界面上数字不对才发现。
 *
 * 口径与「大纲字数」面板（`word-count-view.buildWordCountTree`）**严格一致**：
 *   · 自身字数 X —— 从标题行下一行起，**止于第一个更深的子标题**；
 *   · 含子章节字数 Y —— 本节直到「下一个层级 <= 自己」的标题前一行（= 整棵子树）；
 *   · 剩余字数 z —— 本节结束行之后、直到文末的所有字数，即「本节写完之后文档还剩多少字」。
 *   ⚠️ 三者都**不计标题行自身**的文字（与面板一致）；否则父节会虚高。
 *     因此 z 恒等于「全文 − 本节之前 − 本节子树」，不会再出现几个字的对不上。
 */
import { countChineseChars, countEnglishWords } from "./utils.ts";

/** 一个标题在文档中的位置（行号 0-based + 层级 1~6） */
export interface HeadingLine {
    line: number;
    level: number;
}

/** 某个标题的三种字数 */
export interface SectionCount {
    /** 标题所在行（0-based） */
    line: number;
    /** 标题层级 1~6 */
    level: number;
    /** X：本节自身正文（止于第一个子标题） */
    selfCount: number;
    /** Y：本节 + 所有子章节 */
    totalCount: number;
    /** z：本节结束行之后、直到文末的剩余字数 */
    remainingCount: number;
}

/** 统计口径：中文字符 / 英文单词（与设置 wordCountMode 一致） */
export type CountMode = "chinese" | "english";

/** ATX 标题：最多 3 个前导空格，`#`~`######`，后接空格或行尾（与 Obsidian 渲染一致：`#标题` 不算标题） */
const ATX_RE = /^[ \t]{0,3}(#{1,6})(?:[ \t]|$)/;
/** 代码围栏起始/结束：``` 或 ~~~（>=3 个），允许前导空格 */
const FENCE_RE = /^[ \t]{0,3}(`{3,}|~{3,})/;

/**
 * 扫描出文档里的 ATX 标题。
 *
 * 必须自己跳过「代码围栏」与「frontmatter」—— 里面的 `# 注释` 不是标题，
 * 误判会让后面所有字数全错位。刻意**不支持** Setext 标题（`===` / `---` 下划线式）：
 * `---` 同时也是分割线与 frontmatter 边界，自作聪明会误判，宁缺勿错。
 */
export function scanHeadings(lines: string[]): HeadingLine[] {
    const out: HeadingLine[] = [];

    // frontmatter：仅当第 1 行就是 `---` 时，找它的收尾行（`---` 或 `...`）
    let fmEnd = -1;
    if (lines.length > 0 && lines[0].trim() === "---") {
        for (let i = 1; i < lines.length; i++) {
            const t = lines[i].trim();
            if (t === "---" || t === "...") {
                fmEnd = i;
                break;
            }
        }
    }

    let fenceChar = "";
    let fenceLen = 0;
    for (let i = 0; i < lines.length; i++) {
        if (i <= fmEnd) continue;
        const raw = lines[i];

        const fm = FENCE_RE.exec(raw);
        if (fm) {
            const mark = fm[1];
            const ch = mark.charAt(0);
            const len = mark.length;
            if (fenceChar === "") {
                fenceChar = ch;
                fenceLen = len;
            } else if (ch === fenceChar && len >= fenceLen) {
                fenceChar = "";
                fenceLen = 0;
            }
            continue;
        }
        if (fenceChar !== "") continue;

        const h = ATX_RE.exec(raw);
        if (h) out.push({ line: i, level: h[1].length });
    }
    return out;
}

/** 区间 [a, b] 的字数（闭区间；b < a 视为空） */
function sumRange(pre: number[], a: number, b: number): number {
    if (b < a) return 0;
    return pre[b + 1] - pre[a];
}

/**
 * 算出每个标题的 X / Y / z。
 *
 * 「本节结束行」用**倒序单调栈**求：倒着扫一遍，栈里保留的最近候选就是
 * 「右侧第一个层级 <= 自己」的标题 —— 比当前更深的层级全部弹出（它们既不是答案，
 * 也不会是更靠左标题的答案）。O(n)，与面板同一套算法。
 */
export function computeSectionCounts(
    lines: string[],
    headings: HeadingLine[],
    mode: CountMode
): SectionCount[] {
    const n = lines.length;
    // ⚠️ 标题行自身的文字**不计入任何字数** —— 必须与「大纲字数」面板严格一致
    //（面板每个节点都从 startLine+1 开始统计，标题行永远不在统计范围内）。
    // 不这么做的话：父节做区间求和时会把中间那些子标题行的文字也算进来，
    // 中文标题下（「## 二」的「二」也是汉字）父节 total 会明显虚高，与面板对不上。
    const isHeadingLine: boolean[] = new Array(n).fill(false);
    for (const h of headings) {
        if (h.line >= 0 && h.line < n) isHeadingLine[h.line] = true;
    }
    // 性能（2026-10-06）：只算**当前口径需要的那一种**。
    // 初版无条件把中文与英文各算一遍再用其中一份，长文档下白烧一半 CPU ——
    // 而本函数在每次 docChanged 时全量跑（见 heading-count-mark.ts）。
    // 另一种口径的数组整个不建，省一次 O(n) 遍历 + 一份 n 长度数组。
    const useEnglish = mode === "english";
    const counts: number[] = new Array(n);
    for (let i = 0; i < n; i++) {
        // 标题行置 0（理由见上）
        counts[i] = isHeadingLine[i]
            ? 0
            : useEnglish
              ? countEnglishWords(lines[i])
              : countChineseChars(lines[i]);
    }
    // prefix[j] = 第 0..j-1 行的字数累计
    const prefix: number[] = new Array(n + 1);
    prefix[0] = 0;
    for (let i = 0; i < n; i++) {
        prefix[i + 1] = prefix[i] + counts[i];
    }
    const docTotal = prefix[n];

    const m = headings.length;
    const nextSameOrHigher: number[] = new Array(m).fill(-1);
    const stack: number[] = [];
    for (let i = m - 1; i >= 0; i--) {
        while (stack.length > 0 && headings[stack[stack.length - 1]].level > headings[i].level) {
            stack.pop();
        }
        nextSameOrHigher[i] = stack.length > 0 ? stack[stack.length - 1] : -1;
        stack.push(i);
    }

    const out: SectionCount[] = [];
    for (let i = 0; i < m; i++) {
        const h = headings[i];
        const startLine = h.line;
        const next = nextSameOrHigher[i];
        // 本节最后一行：下一个「层级 <= 自己」的标题的上一行；没有则到文末
        const endLine = next >= 0 ? headings[next].line - 1 : n - 1;

        // 自身正文止于第一个子标题（层级更深的那一个）
        const hasChildren = i + 1 < m && headings[i + 1].level > h.level;
        const ownEnd = hasChildren
            ? Math.min(endLine, headings[i + 1].line - 1)
            : endLine;

        const selfCount = sumRange(prefix, startLine + 1, ownEnd);
        const totalCount = sumRange(prefix, startLine + 1, endLine);
        // z：本节结束行之后的全部字数（标题行已置 0，与「全文 − 之前 − 子树」严格相等）
        const remainingCount = docTotal - prefix[Math.min(endLine + 1, n)];

        out.push({ line: startLine, level: h.level, selfCount, totalCount, remainingCount });
    }
    return out;
}

/**
 * 主标签的文案规则（与用户确认过的显示约定）：
 *   · 有子章节 → `X / Y`（X=0 也照常显示 `0 / Y`，避免与叶子节点混淆）；
 *   · 没有子章节（X === Y）→ 只显示 `Y`，避免到处是 `120 / 120` 的冗余。
 */
export function sectionCountLabel(selfCount: number, totalCount: number): string {
    if (selfCount === totalCount) return String(totalCount);
    return `${selfCount} / ${totalCount}`;
}
