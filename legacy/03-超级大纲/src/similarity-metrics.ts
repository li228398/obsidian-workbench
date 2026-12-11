/**
 * 相似度指标单一真相源（批次 4 / F5-1）。
 *
 * 以前 0.85 / 0.88 / 0.8 / 0.5 分散在 diff-modal / diff-engine / settings /
 * heading-index 四处：同屏三个百分数互不解释，帮助浮层说「正文相似度」而徽章写
 * 「字符匹配度」，tooltip 的 fallback 甚至写 0.8 而设置默认是 0.85。
 * 这里集中定义数值、术语字典与文案生成。纯常量、零 import，单向引用不会成环。
 */

/** 「相似标题」判定阈值（Dice 系数），settings.similarityThreshold 的默认值。 */
export const DEFAULT_SIMILARITY_THRESHOLD = 0.85;

/** 结构差异判定阈值：normalizedSimilarity ≥ 此值视为结构相同。 */
export const STRUCTURAL_DIFF_THRESHOLD = 0.88;

/** 段落对齐触发：段落匹配率下限。 */
export const BLOCK_MATCH_RATE_THRESHOLD = 0.8;

/** 段落对齐触发：正文相似度下限。 */
export const BLOCK_SIMILARITY_THRESHOLD = 0.85;

/** 徽章颜色分级：绿 / 橙 / 红。 */
export const SIM_HIGH_THRESHOLD = 0.8;
export const SIM_MEDIUM_THRESHOLD = 0.5;

export const formatPct = (v: number): string => `${(v * 100).toFixed(0)}%`;

export function similarityClass(value: number): "sim-high" | "sim-medium" | "sim-low" {
    if (value >= SIM_HIGH_THRESHOLD) return "sim-high";
    if (value >= SIM_MEDIUM_THRESHOLD) return "sim-medium";
    return "sim-low";
}

/** tooltip 与帮助浮层共用的一句颜色分级，改阈值时文案自动跟随。 */
export function similarityLegendText(): string {
    return `颜色分级：绿 ≥ ${formatPct(SIM_HIGH_THRESHOLD)}｜橙 ≥ ${formatPct(SIM_MEDIUM_THRESHOLD)}｜红 < ${formatPct(SIM_MEDIUM_THRESHOLD)}。`;
}

export function similarityThresholdText(threshold: number): string {
    return `当前「相似标题」判定阈值为 ≥ ${formatPct(threshold)}，达到即视为相似重复标题。`;
}

/** 指标字典：同屏四个百分数的名称 / 定义 / 用途，供帮助浮层从单一来源生成。 */
export interface SimilarityMetricDef {
    id: string;
    label: string;
    definition: string;
    usage: string;
}
export const SIMILARITY_METRICS: readonly SimilarityMetricDef[] = [
    { id: "title", label: "标题相似度", definition: "两个标题文本的 Dice 系数", usage: "判定是否相似重复标题" },
    { id: "body", label: "字符匹配度", definition: "两段正文归一化后的字符重合率", usage: "判断正文接近程度" },
    { id: "content", label: "内容相似度", definition: "与「字符匹配度」同源的 normalizedSimilarity", usage: "结构横幅与统计项" },
    { id: "common", label: "重复字数", definition: "两段正文的公共字符数", usage: "量级参考，不参与判定" },
];
