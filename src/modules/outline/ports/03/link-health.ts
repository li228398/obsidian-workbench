/**
 * 标题链接健康度：判定 `[[笔记#标题]]` 里的锚点是否还能对上目标笔记的标题。
 *
 * 与「书签软锚点重定位」的关系：
 * - 书签重锚定有**丰富的存档信息**（当时的行号、祖先链、正文指纹），能做强匹配；
 * - 链接只有一个**锚点字符串**，信息量少得多，所以这里刻意**更保守**：
 *     精确命中 → ok
 *     归一化后唯一命中 → renamed（可自动修）
 *     相似度唯一命中 → renamed（可自动修）
 *     多个候选 → ambiguous（**必须人工选，绝不瞎猜**）
 *     一个都没有 → lost
 * 宁可报"疑似改名/歧义"让人确认，也不要擅自把链接指向一个不确定的标题。
 *
 * 本模块是纯函数（只依赖 utils），不引入 obsidian 运行时，便于单测。
 */
import { diceCoefficient, normalize } from "./utils";

export interface HeadingLite {
    heading: string;
    level: number;
    line: number;
}

export type AnchorStatus = "ok" | "renamed" | "ambiguous" | "lost";

export interface AnchorMatch {
    status: AnchorStatus;
    /** renamed 时为唯一候选；ambiguous 时为全部候选；其余为空 */
    candidates: HeadingLite[];
    /**
     * 人话判定理由（2026-11-15 OD-10）。
     *
     * 为什么必须有：用户原话「这个视图是干什么的我看不懂，我没法审查」。
     * 只给「疑似改名 / 多个候选 / 未找到」三个词，等于让他自己去猜判定依据；
     * 这里把每一条归到「命中了哪条规则、关键数字是多少」，才能自己复核。
     */
    reason: string;
}

/** 疑似改名的相似度门槛（与重复检测的相似度阈值同量级） */
export const DEFAULT_ANCHOR_SIMILARITY = 0.85;

/**
 * 标题尾部的「标记」：`（S）`、`（A）`、`（二星）`、`(可能重复)`、`book` 前的括号等。
 *
 * 为什么单列一条规则（2026-11-15 OD-10 真实库审查结论）：
 * 本库 1587 篇的 41 条待判里，**16 条「多个候选」全都是"同一标题只差尾部标记"**——
 * 锚点是打分改名前的写法，标题上多了插件自己写的 `（S）/（A）/（二星）`，dice 被
 * 这点差异压到 0.85~0.92 之间，于是落到「多个候选」让人白点一次。
 * 核心文本完全一致时根本没有歧义，应当直接判改名。
 */
const TAIL_MARK = /\s*[（(][^（）()]{1,24}[）)]\s*$/;

/** 剥掉尾部最多 3 组括号标记后的归一化文本（`X（A）（可能重复）` → `x`） */
export function coreHeadingText(text: string): string {
    let cur = (text ?? "").trim();
    for (let i = 0; i < 3; i++) {
        const next = cur.replace(TAIL_MARK, "");
        if (next === cur) break;
        cur = next;
    }
    return normalize(cur);
}

/**
 * 模糊匹配的"自信 rename"门槛：模糊命中只有同时满足以下三条才自动判 renamed（并默认勾上待修复），
 * 否则一律归 ambiguous 让人确认，绝不擅自改：
 *   - 锚点归一化后长度 ≥ RENAMED_MIN_LENGTH（太短 dice 不可靠，交给人工）；
 *   - 最佳相似度 ≥ RENAMED_CONFIDENT；
 *   - 候选与锚点长度比 ≤ RENAMED_MAX_LENGTH_RATIO（防止"民本"误配到"民本思想与社会"）。
 */
export const RENAMED_MIN_LENGTH = 4;
export const RENAMED_CONFIDENT = 0.92;
export const RENAMED_MAX_LENGTH_RATIO = 1.6;

export interface MatchOptions {
    /** 相似度门槛，默认 0.85；越高考越保守（更容易判成 lost） */
    threshold?: number;
}

/**
 * 判定一个链接锚点在目标笔记里对应哪个标题。
 * @param anchor   链接里 `#` 后面的部分（不含 `#`）
 * @param headings 目标笔记的全部标题（H1~H6）
 */
export function matchHeadingAnchor(
    anchor: string,
    headings: HeadingLite[],
    options?: MatchOptions
): AnchorMatch {
    const threshold =
        typeof options?.threshold === "number" && Number.isFinite(options.threshold)
            ? Math.min(1, Math.max(0, options.threshold))
            : DEFAULT_ANCHOR_SIMILARITY;

    const a = (anchor ?? "").trim();
    // 空锚点（如 `[[笔记#]]`）不是本功能要管的问题，按 ok 放过，避免刷屏
    if (!a) {
        return {
            status: "ok",
            candidates: [],
            reason: "空锚点（写成了 [[笔记#]]），不属于标题问题，按正常放过",
        };
    }
    if (headings.length === 0) {
        return {
            status: "lost",
            candidates: [],
            reason: "目标笔记里一个标题都没有（空笔记 / 只有正文没有标题）",
        };
    }

    // 1) 精确命中（Obsidian 对标题大小写不敏感，故先做小写比较）
    const lower = a.toLowerCase();
    for (const h of headings) {
        if ((h.heading ?? "").trim().toLowerCase() === lower) {
            return { status: "ok", candidates: [], reason: "与目标标题完全一致（只差大小写也算一致）" };
        }
    }

    // 2) 归一化后相同：只是改了标点/全半角/空白，最典型的"被改名"
    const na = normalize(a);
    const exact = headings.filter((h) => h.heading && normalize(h.heading) === na);
    if (exact.length === 1) {
        return {
            status: "renamed",
            candidates: [exact[0]],
            reason: `去掉标点 / 全半角 / 空白后只有 1 个标题对得上：「${exact[0].heading}」`,
        };
    }
    if (exact.length > 1) {
        return {
            status: "ambiguous",
            candidates: exact,
            reason: `去掉标点后对上 ${exact.length} 个同名标题，指向不明，必须你来指定`,
        };
    }

    // 2.5) 只差尾部标记（（S）/（A）/（二星）/(可能重复)）→ 核心文本一致就是同一个标题。
    //     必须排在模糊匹配之前：标记会把 dice 压在 0.85~0.92，落到「多个候选」纯属白点一次。
    const ca = coreHeadingText(a);
    const coreHits = ca ? headings.filter((h) => coreHeadingText(h.heading ?? "") === ca) : [];
    if (coreHits.length === 1) {
        return {
            status: "renamed",
            candidates: [coreHits[0]],
            reason: `去掉标题尾部的标记（（S）/（A）/（二星）等）后完全一致：「${coreHits[0].heading}」`,
        };
    }
    if (coreHits.length > 1) {
        return {
            status: "ambiguous",
            candidates: coreHits,
            reason: `去掉尾部标记后对上 ${coreHits.length} 个同名标题，指向不明，必须你来指定`,
        };
    }

    // 3) 相似度兜底：标题被大幅改写。短锚点的 bigram 不可靠，直接跳过模糊，
    //    交给人工判定（宁可报 ambiguous/lost，也不要短串误配）。
    if (na.length < RENAMED_MIN_LENGTH) {
        return {
            status: "lost",
            candidates: [],
            reason: `锚点归一化后只有 ${na.length} 字（< ${RENAMED_MIN_LENGTH}），模糊匹配不可靠，一律不猜`,
        };
    }

    const scored: Array<{ h: HeadingLite; s: number }> = [];
    for (const h of headings) {
        const s = diceCoefficient(normalize(h.heading), na);
        if (s >= threshold) scored.push({ h, s });
    }
    scored.sort((x, y) => y.s - x.s);
    if (scored.length === 0) {
        return {
            status: "lost",
            candidates: [],
            reason: `目标笔记里没有相似度 ≥ ${Math.round(threshold * 100)}% 的标题`,
        };
    }

    // 单候选且满足"自信"三条件 → 可自动修；否则（多候选 / 不够自信 / 长度悬殊）
    // 一律归 ambiguous 让人确认，杜绝错误自动修复这种"误报"。
    const best = scored[0];
    const bestLen = normalize(best.h.heading).length;
    const ratio = Math.max(bestLen, na.length) / Math.min(bestLen, na.length);
    const pct = Math.round(best.s * 100);
    const confident =
        scored.length === 1 &&
        best.s >= RENAMED_CONFIDENT &&
        ratio <= RENAMED_MAX_LENGTH_RATIO;
    if (confident) {
        return {
            status: "renamed",
            candidates: [best.h],
            reason: `全篇只有「${best.h.heading}」相似度到 ${pct}%（≥ ${Math.round(
                RENAMED_CONFIDENT * 100
            )}%）、长度也接近，判定为改名`,
        };
    }

    const reason =
        scored.length > 1
            ? `有 ${scored.length} 个标题相似度 ≥ ${Math.round(threshold * 100)}%，最佳是「${
                  best.h.heading
              }」${pct}%，分不清该改哪一个`
            : ratio > RENAMED_MAX_LENGTH_RATIO
              ? `最像的是「${best.h.heading}」${pct}%，但两者长度差 ${ratio.toFixed(
                    1
                  )} 倍（> ${RENAMED_MAX_LENGTH_RATIO}），可能本来就是两个标题`
              : `最像的是「${best.h.heading}」${pct}%，没到 ${Math.round(
                    RENAMED_CONFIDENT * 100
                )}% 的自信线，不替你决定`;
    return { status: "ambiguous", candidates: scored.map((x) => x.h), reason };
}

/**
 * 把链接原文里的锚点替换成新标题，保留链接其它部分（别名、嵌入的 `!`、文件路径）。
 *
 * 只替换**第一个** `#锚点` 出现处：链接里 `#` 之后就是锚点，正常情况下只有一处；
 * 若原文里找不到该锚点（理论上不该发生），返回 null 让调用方跳过，绝不盲目改写。
 */
export function rewriteLinkAnchor(
    original: string,
    oldAnchor: string,
    newAnchor: string
): string | null {
    const needle = `#${oldAnchor}`;
    const at = original.indexOf(needle);
    if (at < 0) return null;
    return original.slice(0, at) + `#${newAnchor}` + original.slice(at + needle.length);
}
