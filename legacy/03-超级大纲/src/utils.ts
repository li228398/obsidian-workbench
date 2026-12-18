/**
 * Utility functions for text normalization, similarity, and title cleaning.
 */
import type { HeadingInfo } from "./types.ts";
import { stripScoreMark } from "./section-score-markup.ts";

/**
 * 把某标题的重复位置数组里，指定文件的那些项排到最前。
 * diff / 合并都以数组的第一个元素作为左侧基准，所以调用方想让某个文件优先时使用。
 * 长度 < 2 时原样返回（调用方据此判断"不足两处，无法对比/合并"）。
 */
export function sortRelatedPreferred(
    infos: HeadingInfo[],
    preferredPath: string
): HeadingInfo[] {
    if (!infos || infos.length < 2) return infos ?? [];
    const rank = (p: string): number => (p === preferredPath ? 0 : 1);
    return infos.slice().sort((a, b) => rank(a.filePath) - rank(b.filePath));
}

/**
 * Normalize a heading string:
 * 1. Fullwidth to halfwidth conversion
 * 2. Remove Unicode punctuation
 * 3. Lowercase
 * 4. Collapse whitespace
 */
/** 转义 HTML 特殊字符，防止将用户笔记内容作为 HTML 注入（XSS 防护） */
export function escapeHtml(s: string): string {
    return s
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

/**
 * 让一个非原生按钮（div / span）具备键盘可达性：设 role=button + tabindex=0，
 * Enter / Space 触发其 click 事件。这样纯鼠标点击的元素也能被键盘用户操作。
 *
 * P1 修复：收藏视图、字数视图、重复对比弹窗里有大量 `createDiv + addEventListener('click')`
 * 的可点击元素，键盘用户完全无法触发。统一用本函数处理，避免各处分散写重复逻辑。
 */
export function makeKeyboardActivatable(el: HTMLElement, ariaLabel?: string): HTMLElement {
    el.setAttribute("role", "button");
    el.setAttribute("tabindex", "0");
    if (ariaLabel) el.setAttribute("aria-label", ariaLabel);
    el.addEventListener("keydown", (e: KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            (el as HTMLElement & { click(): void }).click();
        }
    });
    return el;
}

/**
 * Notice 展示时长分级。
 *
 * 之前插件内混用 2s / 2.5s / 3s / 5s / 6s / 8s / 12s / 20s，同样性质的提示时长能差 8 倍。
 * 统一为三档：普通 3s（操作成功等轻量反馈）、重要 8s（失败 / 警告）、
 * 可操作 12s（承载说明文字、或需要用户阅读后再操作）。
 */
export const NOTICE_MS = {
    normal: 3000,
    important: 8000,
    actionable: 12000,
} as const;

/** 进度提示需要的最小能力（只依赖这两个方法，方便测试替身）。 */
export interface NoticeLike {
    setMessage(msg: string): void;
    hide(): void;
}

/** 由调用方注入的 Notice 工厂（utils 不直接依赖 obsidian，保持纯函数模块）。 */
export type NoticeFactory = (msg: string, timeout: number) => NoticeLike;

/**
 * 单例进度提示（2026-10-23 用户反馈：移动端满屏「正在重建大纲索引...」，连界面都点不到）。
 *
 * 成因：一次重建本应只提示一次，但启动阶段 `metadataCache.resolved` 会反复触发，
 * 每次都 `new Notice(...)` → 手机上一屏堆十几条同文案的条子。
 *
 * 规则：**同一件事永远只占一条**，后续只 `setMessage` 改文案；结束时用 `done()` 收回，
 * 有结果文案就短暂展示再消失。任何"可能被反复触发"的长任务都该用它，而不是 `new Notice`。
 */
export class ProgressNotice {
    private notice: NoticeLike | null = null;
    private timer: ReturnType<typeof setTimeout> | null = null;

    constructor(
        private readonly base: string,
        private readonly create: NoticeFactory
    ) {}

    /** 显示 / 更新文案（不会新开一条）。`detail` 用于进度细节，如「12 / 591」。 */
    update(detail?: string): void {
        const msg = detail ? `${this.base}${detail}` : this.base;
        if (this.notice) {
            this.notice.setMessage(msg);
            return;
        }
        // timeout=0 → 常驻，由 done() / hide() 收回，不会自己消失
        this.notice = this.create(msg, 0);
    }

    /** 结束：`msg` 为空则立即收回；否则改成结果文案，短暂展示后收回。 */
    done(msg?: string, ms: number = NOTICE_MS.normal): void {
        this.clearTimer();
        const n = this.notice;
        this.notice = null;
        if (!n) {
            if (msg) this.create(msg, ms);
            return;
        }
        if (!msg) {
            n.hide();
            return;
        }
        n.setMessage(msg);
        this.timer = setTimeout(() => {
            this.timer = null;
            n.hide();
        }, ms);
    }

    /** 立即收回（异常路径 / 视图销毁）。 */
    hide(): void {
        this.clearTimer();
        this.notice?.hide();
        this.notice = null;
    }

    private clearTimer(): void {
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
    }
}

/**
 * 给容器内的列表项开启 ↑↓ 键盘导航。
 *
 * 列表项通常由 `makeKeyboardActivatable` 注入 `role="button" + tabindex="0"`，
 * 但原先只能靠反复 Tab 逐个经过。这里统一在容器内按 `[role="button"]` 移动焦点。
 * 焦点位于 textarea / select 时不拦截，避免破坏多行编辑与下拉选择。
 *
 * 两个必须注意的点：
 * - 输入法组合期间（`e.isComposing`）必须放行：中文候选词正是用 ↑↓ 翻页选词，
 *   此时抢焦点会直接打断输入（本机主要使用场景是中文笔记，属于高频路径）。
 * - 同一容器只绑定一次：视图的 contentEl 可能随工作区重建被复用，
 *   重复绑定会让一次按键跳过多项。
 */
export function enableListArrowNav(container: HTMLElement): void {
    if (container.dataset.arrowNav === "1") return;
    container.dataset.arrowNav = "1";
    container.addEventListener("keydown", (e: KeyboardEvent) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        if (e.isComposing) return;
        const active = document.activeElement as HTMLElement | null;
        if (active) {
            const tag = active.tagName;
            if (tag === "TEXTAREA" || tag === "SELECT") return;
        }
        const items = Array.from(
            container.querySelectorAll<HTMLElement>('[role="button"]')
        ).filter((el) => el.offsetParent !== null);
        if (items.length === 0) return;
        const cur = active ? items.indexOf(active) : -1;
        if (cur === -1 && e.key === "ArrowUp") return;
        const next =
            cur === -1
                ? 0
                : Math.max(
                      0,
                      Math.min(items.length - 1, cur + (e.key === "ArrowDown" ? 1 : -1))
                  );
        // 已在首尾也拦住默认行为，否则方向键会把整个弹窗/视图滚走
        e.preventDefault();
        if (next === cur) return;
        items[next].focus();
    });
}

/**
 * 识别 callout（含高亮块 `> [!highlight-xxx]`）的**整块**区间 [start, end)。
 *
 * 高亮块实际是多行结构（真实笔记样本）：
 *   > [!highlight-笔记]      ← 首行
 *   > 正文……                 ← 正文续行
 *   > ^hl-1784425029-9j2     ← 第三方插件写入的块 ID 锚点
 *
 * 只按「行内是否含 > [!highlight」判定**只能护住首行**，正文与 `^锚点` 行会漏掉；
 * 而锚点是第三方插件定位高亮的依据，被改动即导致高亮丢失。
 *
 * 做法：把「连续以 > 开头的行」视为一个块，只要块内出现过 `> [!` 标记行，
 * 就把整块（含正文续行与锚点行）划为受保护区间；相邻无空行的多个块
 * 会并成一个连续区域，同样受保护。
 *
 * 返回按起点升序排列的区间数组，便于二分查找。
 */
export function calloutBlockRanges(content: string): Array<[number, number]> {
    const ranges: Array<[number, number]> = [];
    let offset = 0;
    let blockStart = -1;
    let hasCallout = false;
    const flush = (end: number): void => {
        if (blockStart >= 0 && hasCallout) ranges.push([blockStart, end]);
        blockStart = -1;
        hasCallout = false;
    };
    for (const line of content.split("\n")) {
        const lineStart = offset;
        offset += line.length + 1; // +1 为换行符
        if (/^\s*>/.test(line)) {
            if (blockStart < 0) blockStart = lineStart;
            if (/^\s*>\s*\[!/.test(line)) hasCallout = true;
        } else {
            flush(lineStart);
        }
    }
    flush(content.length);
    return ranges;
}

/** 区间 [start,end) 是否与任一受保护块重叠（含跨边界的部分重叠，保守判定为受保护） */
export function isInRanges(
    ranges: Array<[number, number]>,
    start: number,
    end: number
): boolean {
    let lo = 0;
    let hi = ranges.length - 1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const [s, e] = ranges[mid];
        if (end <= s) hi = mid - 1;
        else if (start >= e) lo = mid + 1;
        else return true;
    }
    return false;
}

export function normalize(heading: string): string {
    // ⚠️ 先剥评分标记「（★5）」：本函数会把 ★ 与括号当标点删掉，但数字会留下 ——
    // 不剥的话「方法（★5）」归一化成「方法 5」，与「方法」不再同名，重复检测直接失效。
    // 只认 ★ 前缀，用户自有的「（1）」「（A）」不受影响。
    let result = fullwidthToHalfwidth(stripScoreMark(heading));
    // Remove Unicode punctuation \p{P} (keep letters, digits, CJK, spaces)
    result = result.replace(/[\p{P}\p{S}]/gu, ' ');
    result = result.toLowerCase();
    result = result.replace(/\s+/g, ' ').trim();
    return result;
}

/**
 * Convert fullwidth characters to halfwidth.
 */
function fullwidthToHalfwidth(str: string): string {
    let result = '';
    for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        if (code >= 0xFF01 && code <= 0xFF5E) {
            result += String.fromCharCode(code - 0xFEE0);
        } else if (code === 0x3000) {
            result += ' ';
        } else {
            result += str.charAt(i);
        }
    }
    return result;
}

/**
 * Clean a normalized title by splitting on separators and keeping the longest part.
 */
export function cleanTitle(normalized: string, separators: string): string {
    const parts = normalized.split(new RegExp(`[${escapeRegex(separators)}]+`));
    let longest = parts[0] || '';
    for (const part of parts) {
        const trimmed = part.trim();
        if (trimmed.length > longest.length) {
            longest = trimmed;
        }
    }
    return longest.trim();
}

/**
 * Escape regex special characters.
 */
function escapeRegex(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Generate character-level bigrams from a string.
 */
function getBigrams(s: string): Set<string> {
    const bigrams = new Set<string>();
    for (let i = 0; i < s.length - 1; i++) {
        bigrams.add(s.substring(i, i + 2));
    }
    return bigrams;
}

/**
 * 取字符串的字符 bigram 集合（供批量 dice 复用，避免每对现切）。
 * E-3b（2026-12-06）：相似聚类里同一标题会和几十上百个候选配对，
 * 原实现每对都重新切两遍 bigram（O(对) × O(标题长)）；预先按标题切一次即可。
 */
export function bigramsOf(s: string): Set<string> {
    return getBigrams(s);
}

/**
 * Calculate Dice coefficient between two strings.
 * dice(a,b) = 2 * |bigrams(a) ∩ bigrams(b)| / (|bigrams(a)| + |bigrams(b)|)
 */
export function diceCoefficient(a: string, b: string): number {
    return diceFromBigrams(a, b, getBigrams(a), getBigrams(b));
}

/**
 * 同上，但 bigram 集合由调用方预切好（批量比较时复用）。
 * 与 `diceCoefficient` 完全等价：短串/相等串的短路判断照旧，只省掉重复切分。
 */
export function diceFromBigrams(a: string, b: string, bigramsA: Set<string>, bigramsB: Set<string>): number {
    if (a === b) return 1.0;
    if (a.length < 2 || b.length < 2) return a === b ? 1.0 : 0.0;


    let intersection = 0;
    for (const bg of bigramsA) {
        if (bigramsB.has(bg)) intersection++;
    }

    const total = bigramsA.size + bigramsB.size;
    if (total === 0) return 0;
    return (2 * intersection) / total;
}

/**
 * 字数口径实现已抽到 `word-count-core.ts`（三插件共享件，2026-11-16）。
 *
 * 这里只做 re-export，保持既有 `import { countChineseChars } from "./utils"` 全部可用，
 * 不用改十几个调用点的 import 路径。改算法请去 `word-count-core.ts`。
 */
export {
    countChineseChars,
    countEnglishWords,
    countTextWords,
    countWords,
    formatWordCount,
} from "./word-count-core.ts";

/**
 * 去掉开头的 YAML frontmatter。
 *
 * 不剥掉的话 `title:` / `tags: [reading, notes]` 里的英文会被算进字数（每篇几十个词），
 * 而用户自己的文件名里往往就写着"2万"——两边数字对不上会立刻被看出来。
 * 没有 frontmatter（或 `---` 未闭合）时原样返回，绝不吞内容。
 */
export function stripFrontmatter(text: string): string {
    if (!text.startsWith("---")) return text;
    const m = text.match(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/);
    return m ? text.slice(m[0].length) : text;
}

/**
 * Get heading display name from a HeadingCache.
 */
export function getHeadingDisplay(heading: { heading: string; level: number }): string {
    return heading.heading;
}

/**
 * 常见修饰前缀/尾缀（微信文章标题里的高频噪音）。
 * 用于"别名核心键"——剥离这些修饰后，仍能识别"人民网评：xxx" 与 "xxx" 是同主题。
 * 注意：仅用于跨文档 exact 兜底匹配，不参与相似聚类，避免污染相似组。
 */
const MODIFIER_PREFIXES = [
    "人民网评", "人民时评", "人民锐评", "央视网评", "新华网评", "新华时评",
    "光明网评", "澎湃评", "澎湃新闻", "半月谈", "侠客岛", "玉渊谭天",
    "央视评论", "特约评论员", "编者按", "导语", "荐读", "导读",
    "原创", "转载", "转", "荐", "重磅", "独家", "深度", "热点",
    "【原创】", "【转载】", "【荐读】", "【深度】", "【热点】",
    "📌", "🔥", "❗", "‼", "⚠", "[转]", "(转)", "（转）",
];
const MODIFIER_SUFFIXES = [
    "（转）", "（转载）", "（已收录）", "(转)", "(转载)", "(已收录)",
    "（完）", "（待续）", "（全文）", "（上）", "（下）", "（中）",
    "【完】", "【全文】", "【上】", "【下】", "｜已收录", "|已收录",
];

/**
 * E-3a（2026-12-06）：修饰词正则预编译。
 *
 * 原实现在 `computeAliasKeys` 里对 39 个前缀 × 2 条 + 18 个后缀各 `new RegExp` 一次，
 * 每个标题约 110 次正则编译 —— 3 万条标题实测 4.07s，全在主线程上（见
 * `打包交付\05_代码缺陷审查\轨道E-3-03性能基线.md`）。前缀/后缀是模块常量，
 * 编译结果本就可以复用；这里懒编译一次，之后只做 `replace`。
 */
interface AliasPrefixRule {
    /** 前缀 + 连接符（"人民网评：xxx"） */
    withSep: RegExp;
    /** 前缀 + 空白（"人民网评 xxx"） */
    withSpace: RegExp;
    /** 前缀首字符：用来先做一次字符比较，绝大多数规则连 replace 都不用调（见 E-3c）。 */
    first: string;
}

interface AliasSuffixRule {
    re: RegExp;
    /** 尾缀末字符：同上，先比字符再决定要不要跑正则。 */
    last: string;
}

let aliasPrefixRules: AliasPrefixRule[] | null = null;
let aliasSuffixRules: AliasSuffixRule[] | null = null;
/** 分隔符切分正则按 separators 字符串缓存（设置变更时自然换一份）。 */
const aliasSplitRuleCache = new Map<string, RegExp>();

function getAliasPrefixRules(): AliasPrefixRule[] {
    if (!aliasPrefixRules) {
        const rules: AliasPrefixRule[] = [];
        for (const p of MODIFIER_PREFIXES) {
            const pk = normalize(p);
            if (!pk) continue;
            const escaped = escapeRegex(pk);
            rules.push({
                withSep: new RegExp("^" + escaped + "[：:：·\\s\\-—–]+"),
                withSpace: new RegExp("^" + escaped + "\\s*"),
                first: pk.charAt(0),
            });
        }
        aliasPrefixRules = rules;
    }
    return aliasPrefixRules;
}

function getAliasSuffixRules(): AliasSuffixRule[] {
    if (!aliasSuffixRules) {
        const rules: AliasSuffixRule[] = [];
        for (const s of MODIFIER_SUFFIXES) {
            const sk = normalize(s);
            if (!sk) continue;
            rules.push({
                re: new RegExp(escapeRegex(sk) + "\\s*$"),
                last: sk.charAt(sk.length - 1),
            });
        }
        aliasSuffixRules = rules;
    }
    return aliasSuffixRules;
}

function getAliasSplitRule(separators: string): RegExp {
    let re = aliasSplitRuleCache.get(separators);
    if (!re) {
        re = new RegExp(`[${escapeRegex(separators)}]+`);
        aliasSplitRuleCache.set(separators, re);
    }
    return re;
}

/**
 * 别名键的记忆化：同一标题在多份笔记里反复出现（章节名、模板标题），
 * 每次重算纯属浪费。key 含全部入参，改设置（autoClean / separators）自然失效。
 *
 * 上限 20000：真实库的「唯一标题文本」通常几千条，超出说明是长尾噪声，直接清空重来，
 * 比做 LRU 简单且不会漏（纯函数，重算结果一致）。
 */
const ALIAS_MEMO_MAX = 20000;
const aliasMemo = new Map<string, string[]>();

/**
 * 计算一个标题的"别名核心键"集合。
 *
 * 目的（缺口 C）：归一化 / 自动清洗会把"人民网评：xxx" 与 "xxx" 判成不同，
 * 导致用户以为没收录其实已收录。别名机制在保留原始 coreTitle 的基础上，
 * 额外记录若干"去修饰后的核心键"，让跨文档 exact 判定可以兜底命中。
 *
 * @param original  原始标题（未归一化）
 * @param normalized 经 normalize() 后的核心串
 * @param autoClean  是否启用了自动清洗（启用时额外把清洗片段也并作别名）
 * @param separators 自动清洗分隔符
 * @returns 去重后的别名键数组（含水 normalized 自身，便于统一查表）
 */
export function computeAliasKeys(
    original: string,
    normalized: string,
    autoClean: boolean,
    separators: string
): string[] {
    const memoKey = original + "\u0001" + normalized + "\u0001" + (autoClean ? "1" : "0") + "\u0001" + separators;
    const hit = aliasMemo.get(memoKey);
    if (hit) return hit;

    const aliases = new Set<string>();
    // 以 normalized 作为基础键
    if (normalized) aliases.add(normalized);

    // 1) 去修饰前缀："人民网评：xxx" / "【原创】xxx" -> "xxx"
    // E-3c（2026-12-06）：先比首字符再决定要不要跑正则 —— 39 条前缀 × 2 条正则，绝大多数
    // 标题首字符对不上，直接跳过（原来每条都要跑两次 replace）。字符比较只读一格，判据是
    // 「前缀匹配的必要条件」，所以结果与逐条跑正则完全一致。
    let stripped = normalized;
    for (const rule of getAliasPrefixRules()) {
        if (stripped.charCodeAt(0) !== rule.first.charCodeAt(0)) continue;
        // 前缀后常见连接符：：: ：空格 ·
        for (const re of [rule.withSep, rule.withSpace]) {
            const m = stripped.replace(re, "").trim();
            if (m && m.length >= 2 && m !== stripped) {
                stripped = m;
                break;
            }
        }
    }
    if (stripped && stripped !== normalized) aliases.add(stripped);

    // 2) 去修饰尾缀："xxx（已收录）" -> "xxx"
    // 同上：尾缀正则形如 `sk\s*$`，末尾若还有空白，末字符就不是 sk 的末字符，此时不能靠
    // 字符比较快筛（会漏），退回逐条跑；否则用末字符先筛一遍。
    let strippedSuffix = normalized;
    for (const rule of getAliasSuffixRules()) {
        // 每轮都按**当前**串的末字符判（前一条尾缀剥掉后末字符可能已变）
        const tailChar = strippedSuffix.charAt(strippedSuffix.length - 1);
        const tailIsSpace = tailChar === " " || tailChar === "\t";
        if (!tailIsSpace && tailChar !== rule.last) continue;
        const m = strippedSuffix.replace(rule.re, "").trim();
        if (m && m.length >= 2 && m !== strippedSuffix) {
            strippedSuffix = m;
        }
    }
    if (strippedSuffix && strippedSuffix !== normalized) aliases.add(strippedSuffix);

    // 3) 把"去前缀"的结果再去做一次去尾缀，双保险
    const both = strippedSuffix
        .replace(/^[：:：·\s\-—–]+/, "")
        .trim();
    if (both && both !== normalized && both.length >= 2) aliases.add(both);

    // 4) 自动清洗场景：把每个片段（不仅是"最长段"）都并作别名
    if (autoClean && separators) {
        const parts = normalized.split(getAliasSplitRule(separators));
        for (const part of parts) {
            const p = part.trim();
            if (p && p.length >= 2) aliases.add(p);
        }
    }

    // 5) emoji / 特殊符号清理后的兜底键（部分标题仅靠 emoji 区分）
    const emojiStripped = normalized.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}]/gu, " ").replace(/\s+/g, " ").trim();
    if (emojiStripped && emojiStripped !== normalized && emojiStripped.length >= 2) {
        aliases.add(emojiStripped);
    }

    aliases.delete("");
    // 冻结：调用方只读；万一有人 push，会立刻报错而不是悄悄污染缓存。
    const result = Object.freeze(Array.from(aliases)) as unknown as string[];
    if (aliasMemo.size >= ALIAS_MEMO_MAX) aliasMemo.clear();
    aliasMemo.set(memoKey, result);
    return result;
}

/**
 * 从 Obsidian 全局命令注册表取某插件【真实注册】的命令 id（裸 id，已去掉「插件id:」前缀）。
 *
 * ⚠ 不要用 `(plugin as any).commands` —— 它是【对象映射（Record）而非数组】，
 * 对它调 `.map()` 会抛 `TypeError: Cannot read properties of undefined (reading 'map')`，
 * 曾把功能导航弹窗与 ribbon 快速启动菜单整块弄崩（历史踩坑，勿回退）。
 * 权威注册表是 `app.commands.commands`，键与 command.id 均为「插件id:命令id」全 id。
 */
export function getPluginCommandIds(app: any, pluginId: string): Set<string> {
    const ids = new Set<string>();
    const registry: Record<string, unknown> = app?.commands?.commands ?? {};
    for (const fullId of Object.keys(registry)) {
        if (fullId.startsWith(`${pluginId}:`)) {
            ids.add(fullId.slice(pluginId.length + 1));
        }
    }
    return ids;
}

/**
 * 取某个文件夹下的笔记（供「同文件夹大纲」视图使用）。
 *
 * 单独抽成纯函数是因为「库根目录」这一档最容易写错：根目录下的文件 `parent.path` 是 `"/"`，
 * 而递归匹配若用 `path.startsWith(folder + "/")` 会变成 `startsWith("//")` 永远匹配不上。
 *
 * @param files     候选文件（通常传 `vault.getMarkdownFiles()`）
 * @param folder    文件夹路径，**库根为 "/"**
 * @param recursive true = 含所有子孙文件夹；false = 只看直接子文件
 */
export function collectFilesInFolder<
    T extends { path: string; parent?: { path: string } | null }
>(files: T[], folder: string, recursive: boolean): T[] {
    if (folder === "/") {
        return recursive ? files.slice() : files.filter((f) => (f.parent?.path ?? "/") === "/");
    }
    return recursive
        ? files.filter((f) => f.path.startsWith(`${folder}/`))
        : files.filter((f) => (f.parent?.path ?? "/") === folder);
}

// ===== 书籍（文件夹收藏）纯函数 =====
/**
 * 以下三个函数刻意**不依赖 obsidian**，与上面 collectFilesInFolder 同理：
 * 放进 utils 才能进 `npm test`（folder-books.ts 依赖 App，无法在 Node 里直接跑）。
 */

/** 把字符串切成「数字段 / 非数字段」交替的序列，供自然排序使用 */
function splitNatural(s: string): Array<{ isNum: boolean; text: string; num: number }> {
    const out: Array<{ isNum: boolean; text: string; num: number }> = [];
    for (const seg of s.match(/(\d+)|([^\d]+)/g) ?? []) {
        const isNum = /^\d+$/.test(seg);
        out.push({ isNum, text: seg, num: isNum ? Number(seg) : 0 });
    }
    return out;
}

/**
 * 数字感知排序（natural sort）：让「10《…》」排在「2《…》」**之后**。
 *
 * 为什么必须单独实现：拆分成多篇的笔记几乎都叫 `1《书名》` `2《书名》` …，
 * 而 `String.localeCompare` 是逐字符比较 —— "10" 的第二位是 '0'，小于 "2"，
 * 于是第 10 篇会排在第 2 篇前面，整本书的篇序是乱的。
 *
 * 规则：数字段按数值比；文本段按 localeCompare；一段是数字、另一段不是时，
 * 数字段排在前面（"3《…》" 先于 "三《…》"）。前导零不影响（007 == 7）。
 */
export function naturalCompare(a: string, b: string): number {
    const sa = splitNatural(a);
    const sb = splitNatural(b);
    const n = Math.min(sa.length, sb.length);
    for (let i = 0; i < n; i++) {
        const x = sa[i];
        const y = sb[i];
        if (x.isNum && y.isNum) {
            if (x.num !== y.num) return x.num - y.num;
            // 数值相等但写法不同（"01" vs "1"）：再按文本兜底，保证排序稳定
            if (x.text !== y.text) return x.text.localeCompare(y.text, "zh");
            continue;
        }
        if (x.isNum !== y.isNum) return x.isNum ? -1 : 1;
        const c = x.text.localeCompare(y.text, "zh");
        if (c !== 0) return c;
    }
    return sa.length - sb.length;
}

/** 取文件所在文件夹路径（库根为 "/"，与 collectFilesInFolder 同一口径） */
export function parentFolderPath(filePath: string): string {
    const i = filePath.lastIndexOf("/");
    return i < 0 ? "/" : filePath.slice(0, i) || "/";
}

/** 从文件夹路径推导默认书名：取最后一段；库根给一个可读名字 */
export function defaultBookName(folderPath: string): string {
    if (!folderPath || folderPath === "/") return "库根目录";
    const i = folderPath.lastIndexOf("/");
    return i < 0 ? folderPath : folderPath.slice(i + 1);
}

// ===== 书籍大纲：层级深度压缩 =====

/**
 * 把「标题层级序列」压成「结构深度序列」（0 = 最外层）。
 *
 * 为什么不直接用 `level - 该篇最浅 level`：
 * 用户的笔记（尤其从网页整段复制来的）层级经常**跳级**——H2 的章节下面直接挂 H6 的
 * 「卡片N」。线性换算会让卡片一步缩进 5 级，中间没有任何过渡，看起来像随机缩进；
 * 反过来若整篇标题恰好同为 H6，又会全部回到 0、彻底看不出结构。
 *
 * 这里按**层级栈**推深度：比上一条深 → 深度 +1；与上一条同级或更浅 → 回退到对应层。
 * 于是 `H2 → H6` 只占一级（「卡片」读起来就是「章节的下一层」），
 * 而 `H2 → H3 → H4` 依旧是三级，忠实于笔记本来的意图。
 *
 * 深度是**渲染缩进**的依据；原始 level 仍然传给 CSS 做颜色/字重区分，两者互不替代。
 */
export function computeDepths(levels: number[]): number[] {
    const depths: number[] = [];
    const stack: number[] = [];
    for (const raw of levels) {
        // 防御：level 理应是 1~6，脏数据（0 / NaN / 越界）一律夹回合法区间，避免算出负缩进
        const level = Math.min(6, Math.max(1, Math.floor(raw) || 1));
        while (stack.length > 0 && stack[stack.length - 1] >= level) stack.pop();
        stack.push(level);
        depths.push(stack.length - 1);
    }
    return depths;
}

// ===== 书籍大纲：子文件夹分组 =====

/** 书籍大纲里的一个文件夹分组（直属笔记 + 子分组） */
export interface FolderGroup<T> {
    /** 相对父分组的名；根分组为空串（不渲染分组头） */
    name: string;
    /** 库内完整路径（根分组即作用域文件夹） */
    path: string;
    /** 直属本文件夹的笔记 */
    files: T[];
    /** 子文件夹分组 */
    children: Array<FolderGroup<T>>;
}

/** 取文件的显示名（TFile 有 basename；桩数据缺失时退回路径末段） */
function displayNameOf(file: { path: string; basename?: string }): string {
    if (file.basename) return file.basename;
    const i = file.path.lastIndexOf("/");
    return i < 0 ? file.path : file.path.slice(i + 1);
}

/**
 * 把递归收集到的**扁平**文件列表重新捏成文件夹树。
 *
 * 为什么需要：侧边栏「含子文件夹」原先把子目录的笔记和本目录的**平铺混排**，
 * 一本大书里子文件夹的篇会插进主篇序中间，看不出谁属于哪个目录，也读不出层级。
 * 拆回分组后，子文件夹渲染成一个可折叠的小标题，其下缩进才是它的笔记。
 *
 * 排序：同一层里**先本目录的笔记、后子文件夹**（"这本书自己的篇"排在前面），
 * 两边都用自然序，`1《…》` 不会跑到 `10《…》` 后面。
 */
export function buildFolderTree<
    T extends { path: string; basename?: string; parent?: { path: string } | null }
>(files: T[], rootFolder: string, recursive: boolean): FolderGroup<T> {
    const root: FolderGroup<T> = { name: "", path: rootFolder, files: [], children: [] };

    if (!recursive) {
        root.files = collectFilesInFolder(files, rootFolder, false).sort((a, b) =>
            naturalCompare(displayNameOf(a), displayNameOf(b))
        );
        return root;
    }

    const byPath = new Map<string, FolderGroup<T>>([[rootFolder, root]]);
    const ensure = (folderPath: string): FolderGroup<T> => {
        const hit = byPath.get(folderPath);
        if (hit) return hit;
        const parentPath = parentFolderPath(folderPath);
        // 防环：极端脏路径下 parentFolderPath 可能原样返回，退到根而不是无限递归
        const parent = parentPath === folderPath ? root : ensure(parentPath);
        const group: FolderGroup<T> = {
            name: defaultBookName(folderPath),
            path: folderPath,
            files: [],
            children: [],
        };
        parent.children.push(group);
        byPath.set(folderPath, group);
        return group;
    };

    for (const f of collectFilesInFolder(files, rootFolder, true)) {
        ensure(parentFolderPath(f.path)).files.push(f);
    }

    const sortGroup = (g: FolderGroup<T>): void => {
        g.files.sort((a, b) => naturalCompare(displayNameOf(a), displayNameOf(b)));
        g.children.sort((a, b) => naturalCompare(a.name, b.name));
        for (const c of g.children) sortGroup(c);
    };
    sortGroup(root);
    return root;
}

/** 按渲染顺序（先本目录笔记、再子文件夹，深度优先）摊平分组里的全部笔记 */
export function flattenGroups<T>(group: FolderGroup<T>): T[] {
    const out: T[] = group.files.slice();
    for (const c of group.children) out.push(...flattenGroups(c));
    return out;
}

/** 分组内（含所有子孙文件夹）的笔记篇数 */
export function countGroupFiles<T>(group: FolderGroup<T>): number {
    let n = group.files.length;
    for (const c of group.children) n += countGroupFiles(c);
    return n;
}

/** 书的形态（只取判定所需字段，便于单测里造桩） */
export interface BookLike {
    folderPath: string;
    recursive: boolean;
}

/**
 * 判断某个文件归属哪本已收藏的书。
 *
 * 有多本命中时（如同时收藏了「资治通鉴」和「资治通鉴/唐纪」）取**路径最长**的那本，
 * 即最具体的一本——否则大书会把子文件夹里的书抢走，切过去看到的不是想要的范围。
 */
export function pickBookForPath<T extends BookLike>(books: T[], filePath: string): T | null {
    const parent = parentFolderPath(filePath);
    let best: T | null = null;
    let bestLen = -1;
    for (const b of books) {
        const root = b.folderPath || "/";
        const inBook =
            root === "/"
                ? b.recursive
                    ? true
                    : parent === "/"
                : b.recursive
                ? filePath.startsWith(`${root}/`)
                : parent === root;
        if (inBook && root.length > bestLen) {
            best = b;
            bestLen = root.length;
        }
    }
    return best;
}

// ===== 大纲收藏：重锚定消歧 =====

/**
 * 在候选里按「行号容差」挑唯一命中：容差内**恰好一个**才返回它，0 个或多个都返回 null。
 *
 * 为什么消歧的第一顺位是行号而不是正文指纹：
 * 改标题文字不会改行号，所以行号是"这条其实没动过"最便宜、也最可靠的证据；
 * 而指纹只取正文前 200 字做 djb2、一改就全变（全有全无），撑不起第一道防线
 * （实测：收藏 9 天后正文稍有改动，指纹就从 da3410d0 变成 8b5e2976，一个都匹配不上）。
 */
export function uniqueWithinLineTolerance<T extends { position: { startLine: number } }>(
    candidates: T[],
    line: number,
    tolerance: number
): T | null {
    const near = candidates.filter((c) => Math.abs(c.position.startLine - line) <= tolerance);
    return near.length === 1 ? near[0] : null;
}

// ===== 阅读状态（收藏大纲的"读到哪了"）=====
/**
 * ⚠️ 命名雷区：`HeadingBookmark.status` 是**重锚定状态**（收藏还能否定位到），
 * 这里的 `ReadState` 是**阅读状态**（读到哪了），两者完全无关，切勿合并。
 * 放在 utils 而非 bookmark-store，是因为 bookmark-store 运行时依赖 obsidian，
 * 放那儿就没法进单测了。
 */
export type ReadState = "unread" | "reading" | "done";

export const READ_STATES: ReadState[] = ["unread", "reading", "done"];

export const READ_STATE_LABEL: Record<ReadState, string> = {
    unread: "未读",
    reading: "在读",
    done: "已读",
};

export const READ_STATE_ICON: Record<ReadState, string> = {
    unread: "○",
    reading: "◐",
    done: "●",
};

/** 归一化持久化的阅读状态：非法/未知值一律返回 undefined（= 未设置，UI 按"未读"呈现）。 */
export function normalizeReadState(value: unknown): ReadState | undefined {
    return value === "unread" || value === "reading" || value === "done" ? value : undefined;
}

/** 点击角标时的循环顺序：未设置 → 在读 → 已读 → 未读 → … */
export function nextReadState(current: ReadState | undefined): ReadState {
    switch (current) {
        case "unread":
            return "reading";
        case "reading":
            return "done";
        case "done":
            return "unread";
        default:
            return "reading"; // 未设置时第一次点击给"在读"，比给"未读"更符合预期
    }
}

/** 进度归一：0~100 整数；非法值返回 undefined（未设置）。超出范围夹紧。 */
export function normalizeProgress(value: unknown): number | undefined {
    const n = Number(value);
    if (!Number.isFinite(n)) return undefined;
    return Math.min(100, Math.max(0, Math.round(n)));
}

/**
 * 解析要执行的命令 id：注册表按【全 id】查找，裸 id 回退（兼容个别版本）。
 * @returns 可传给 executeCommandById 的 id；查不到返回 null（调用方应提示而非静默失败）
 */
export function resolveCommandId(app: any, pluginId: string, rawId: string): string | null {
    const registry: Record<string, unknown> = app?.commands?.commands ?? {};
    const full = `${pluginId}:${rawId}`;
    if (registry[full]) return full;
    if (registry[rawId]) return rawId;
    return null;
}

/** 本插件往阅读视图标题里插入的角标（收藏 ⋯ / 阅读状态 / 重复 ×N / 章节字数小签） */
// 2026-11-24：字数小签类名 hdd-hc → hdd-wc（原类名与体检中心根容器撞名）。
const HEADING_BADGE_SELECTOR =
    ".hdbm-act-badge,.hdbm-read-badge,.hdd-dup-badge-read,.hdd-dup-badge,.hdd-wc";

/**
 * 标题的**纯文字**：排除本插件自己插进标题的角标。
 *
 * 为什么必须排除：收藏（bookmark-marker）与重复（duplicate-heading-mark）各有一个
 * MarkdownPostProcessor，都用 `h.insertBefore(badge, h.firstChild)` 插角标，又都用
 * `h.textContent` 反推标题算 coreTitle。先插进去的角标（"×3" / "⋯" / "✅60%"）会被后跑的
 * 那个算进标题文字 → coreTitle 一变就匹配不到收藏/重复 → 那一侧的角标与交互按钮直接消失
 * （2026-10-26 用户报「大纲收藏文档内交互按钮消失」）。
 */
export function headingTextWithoutBadges(h: HTMLElement): string {
    const clone = h.cloneNode(true) as HTMLElement;
    clone.querySelectorAll(HEADING_BADGE_SELECTOR).forEach((n) => n.remove());
    return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
}
