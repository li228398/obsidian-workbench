/**
 * 标题规范化：把"重复导入 / 手工复制"产生的脏标题批量改干净。
 *
 * 刻意只做**高置信、可解释**的两类规则，宁可漏也不能误改：
 *  ① trim       ：去首尾空白、把中间连续空白折叠成一个（几乎不会误伤）
 *  ② dedupe     ：去掉去重后缀 `(1)` / `（1）` / `-副本` / `-copy`
 *
 * ⚠️ 明确不做的事（误判率太高，改坏了比不改更糟）：
 *   - 不删"裸数字后缀"（"销量 2024" 结尾也是数字，删了就错了）
 *   - 不做标点全半角统一（写作习惯差异大，属于个人偏好不是"脏"）
 *   - 不做层级对齐（结构问题由「章节健康度体检」**只报告不自动改**，交给人判断）
 *
 * 改名后必须配合「修复入链」，否则 `[[笔记#旧标题]]` 会变成悬空链接——
 * 这是本功能与「标题链接健康度」的联动点（`relinkHeadings()` 在同一个弹窗里一起做）。
 *
 * 本模块是纯函数（不依赖 obsidian 运行时），便于单测。
 */

export type NormalizeRuleId = "trim" | "dedupe-suffix";

export interface NormalizeRuleMeta {
    id: NormalizeRuleId;
    label: string;
    desc: string;
}

export const NORMALIZE_RULES: NormalizeRuleMeta[] = [
    {
        id: "trim",
        label: "多余空白",
        desc: "去掉标题首尾空白，把中间连续空白折叠成一个空格",
    },
    {
        id: "dedupe-suffix",
        label: "去重后缀",
        desc: "去掉重复导入产生的 (1) / （1） / -副本 / -copy 之类尾部标记",
    },
];

/**
 * 去重后缀模式（按数组顺序匹配，命中第一个就停）。
 * ⚠️ 每条都要求有明确的"副本标记"（括号或 副本/copy 字样），
 * 绝不裸匹配尾部数字——"销量 2024" 这类正常标题会被误杀。
 */
const DEDUPE_PATTERNS: RegExp[] = [
    /\s*[（(]\s*\d+\s*[)）]\s*$/,      // (1) （1） (12)
    /\s*[（(]\s*copy\s*[)）]\s*$/i,    // (copy) （copy）
    /\s*[-–—]\s*copy\s*$/i,            // -copy –copy —copy
    /\s*[-–—]?\s*副本\s*$/,            // -副本 / 副本
];

export interface NormalizeSuggestion {
    oldHeading: string;
    newHeading: string;
    /** 命中的规则（用于向用户解释"为什么要改"） */
    rule: NormalizeRuleId;
}

/**
 * 给单个标题生成规范化建议；无需改动时返回 null。
 * @param enabled 启用的规则集合；为空则视为不启用任何规则
 */
export function suggestNormalization(
    heading: string,
    enabled: Set<NormalizeRuleId>
): NormalizeSuggestion | null {
    const original = heading ?? "";
    let h = original;
    let hit: NormalizeRuleId | null = null;

    if (enabled.has("dedupe-suffix")) {
        for (const p of DEDUPE_PATTERNS) {
            const next = h.replace(p, "");
            if (next !== h) {
                h = next;
                hit = "dedupe-suffix";
                break;
            }
        }
    }

    if (enabled.has("trim")) {
        const next = h.replace(/\s+/g, " ").trim();
        if (next !== h) {
            h = next;
            hit = hit ?? "trim";
        }
    }

    // 改完为空（例如标题本身就是 " (1) "）→ 拒绝，绝不把标题清空
    if (!h.trim()) return null;
    if (h === original) return null;
    return { oldHeading: original, newHeading: h, rule: hit ?? "trim" };
}

/**
 * 把 markdown 标题行里的标题文字替换掉，保留：缩进、`#` 个数、空格、以及闭合式标题的尾部 `#`。
 * 例：`  ##  旧标题  ###` + 新标题 → `  ##  新标题  ###`
 * @returns 新行；传入的不是标题行时返回 null（调用方应跳过而不是硬改）
 */
export function replaceHeadingTextInLine(line: string, newHeading: string): string | null {
    const m = line.match(/^(\s*)(#{1,6})(\s+)(.*)$/);
    if (!m) return null;
    const [, indent, hashes, space, rest] = m;
    // 闭合式 ATX 标题（## 标题 ##）的尾部 # 要原样保留
    const tail = rest.match(/(\s*#+\s*)$/);
    const suffix = tail ? tail[1] : "";
    const text = newHeading ?? "";
    if (!text.trim()) return null;
    return `${indent}${hashes}${space}${text}${suffix}`;
}

/**
 * 行内容复核：该行是否**就是**「标题文本为 heading」的那一行（闭合式 `## 标题 ##` 也认）。
 *
 * 用途（B2，v2026.11.03）：按行号改标题前必须先确认「这一行还是那个标题」——
 * 否则用户在弹窗停留期间改了笔记，行号漂了，就会把**别的标题**改掉。
 *
 * 与 `replaceHeadingTextInLine` 成对使用（同文件、同解析口径），避免两处对"标题行"的
 * 认定不一致。
 */
export function headingLineMatches(line: string, heading: string): boolean {
    const m = (line ?? "").match(/^\s*#{1,6}\s+(.*)$/);
    if (!m) return false;
    let text = m[1];
    const tail = text.match(/(\s*#+\s*)$/);
    if (tail) text = text.slice(0, text.length - tail[1].length);
    return text.trim() === (heading ?? "").trim();
}
