/**
 * 体检的**统一 Issue 模型**（3.0 序 3 第 1 步，2026-11-17）。
 *
 * 设计约束（改前先读）：
 * 1. **零 Obsidian 依赖**：本文件不 import 任何东西，纯函数 + 类型，Node 里可直接单测。
 *    四个体检来源在 `adapters.ts` 里各自转成 `Issue[]`，界面层永远只见 `Issue`。
 * 2. **不做健康总分**（方案 §4 明确否决）：分数无法指导动作、一定会被刷。
 *    只有五项比率 + 每条问题的具体位置。
 * 3. **存量 / 增量必须能分开**：所以 `Issue.id` 必须**稳定**（同一处问题在两次扫描里
 *    得到同一个 id），否则每次扫描都当"新增"，增量永远是全量。id 由
 *    「kind + 文件 + 行号 + 关键内容指纹」构成，不含时间戳。
 * 4. **修复失败要看得见**（方案 §3.4）：`IssueState` 有 `fixed-unverified` 一档，
 *    回扫仍命中时就落在这里，而不是默默回到 open。
 */

/** 四类体检来源。 */
export type IssueKind =
    | "dup-heading"
    | "dangling-anchor"
    | "invalid-link"
    | "struct-empty"
    | "struct-level-skip"
    | "struct-too-deep"
    | "low-score";

/** 五项指标（不含总分）。2026-11-17 加第五项「低分章节」，复用既有章节评分标记。 */
export type MetricKey = "duplicate" | "dangling-anchor" | "invalid-link" | "structure" | "low-score";

/** 严重度只三档，够用且不会让用户纠结。 */
export type IssueSeverity = "high" | "medium" | "low";

/** 修复闭环状态（方案 §3.4）。 */
export type IssueState = "open" | "fixed-unverified" | "closed";

export interface IssueLocation {
    /** 库内相对路径（统一 `/` 分隔） */
    path: string;
    /** 0 基行号（与 `HeadingInfo.position.startLine` 一致） */
    line: number;
}

export interface Issue {
    /** 稳定去重键；同处问题多次扫描必须一致。 */
    id: string;
    kind: IssueKind;
    /** 归属指标：聚合那四项比率时按它分组。 */
    metric: MetricKey;
    severity: IssueSeverity;
    /** 一句话说清「哪里不对」，直接给人看。 */
    title: string;
    /** 定位（跳转用）。有些问题没有具体行（如"整篇没有正文"也至少有标题行）。 */
    location?: IssueLocation;
    /** 修复动作标识（界面据此决定给哪个按钮；空 = 只能人工处理）。 */
    fixHint?: string;
    state: IssueState;
}

/** kind → metric 的单一映射（别在两处各写一份）。 */
export const KIND_METRIC: Record<IssueKind, MetricKey> = {
    "dup-heading": "duplicate",
    "dangling-anchor": "dangling-anchor",
    "invalid-link": "invalid-link",
    "struct-empty": "structure",
    "struct-level-skip": "structure",
    "struct-too-deep": "structure",
    "low-score": "low-score",
};

/** kind 的中文名（界面与报告共用，避免各写一份文案）。 */
export const KIND_LABEL: Record<IssueKind, string> = {
    "dup-heading": "重复标题",
    "dangling-anchor": "悬空锚点",
    "invalid-link": "无效链接",
    "struct-empty": "空章节",
    "struct-level-skip": "层级跳级",
    "struct-too-deep": "嵌套过深",
    "low-score": "低分章节",
};

/** 默认严重度：只按"修起来的成本 × 影响面"粗排，不做加权计算。 */
export const KIND_SEVERITY: Record<IssueKind, IssueSeverity> = {
    "dup-heading": "medium",
    "dangling-anchor": "high",
    "invalid-link": "low",
    "struct-empty": "low",
    "struct-level-skip": "medium",
    "struct-too-deep": "low",
    // section-score.ts:153 的「待整」= 分数 ≤1，是全档里最差的一档 → 高严重度
    "low-score": "high",
};

/**
 * FNV-1a 32 位哈希 → 8 位十六进制。
 *
 * 为什么自带而不用 crypto：本文件要能在插件与 Node 单测里同构运行，
 * 且 id 只用于去重，不需要抗碰撞强度（同一文档内冲突概率可忽略）。
 */
export function hashOf(s: string): string {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, "0");
}

/** 统一的路径归一化：反斜杠转正斜杠、去前导 `./`。 */
export function normPath(p: string): string {
    return p.replace(/\\/g, "/").replace(/^\.\//, "");
}

/**
 * 生成稳定 id。
 *
 * `discriminator` 是「同文件同行可能有多条问题」时的区分依据（如重复标题的标题文本、
 * 无效链接的原始写法）。同一处问题内容变了应当算**新问题**（用户改了链接），
 * 所以它进哈希；而时间、扫描批次等易变信息绝不进。
 */
export function makeIssueId(
    kind: IssueKind,
    location: IssueLocation | undefined,
    discriminator: string,
): string {
    const where = location ? `${normPath(location.path)}#${location.line}` : "-";
    return `${kind}:${where}:${hashOf(discriminator)}`;
}

/** 构造 Issue：统一填 metric / severity / state，调用方只给业务字段。 */
export function makeIssue(input: {
    kind: IssueKind;
    title: string;
    discriminator: string;
    location?: IssueLocation;
    fixHint?: string;
    severity?: IssueSeverity;
}): Issue {
    return {
        id: makeIssueId(input.kind, input.location, input.discriminator),
        kind: input.kind,
        metric: KIND_METRIC[input.kind],
        severity: input.severity ?? KIND_SEVERITY[input.kind],
        title: input.title,
        location: input.location ? { path: normPath(input.location.path), line: input.location.line } : undefined,
        fixHint: input.fixHint,
        state: "open",
    };
}

/**
 * 去重 + 排序。
 *
 * 去重按 `id`（同一处问题被两条扫描路径都报出来时只留一条，保留 severity 更高的那条）；
 * 排序按「严重度 → 路径 → 行号」，让列表每次刷新顺序稳定（否则用户会以为列表在乱跳）。
 */
export function normalizeIssues(list: Issue[]): Issue[] {
    const rank: Record<IssueSeverity, number> = { high: 0, medium: 1, low: 2 };
    const byId = new Map<string, Issue>();
    for (const it of list) {
        const prev = byId.get(it.id);
        if (!prev || rank[it.severity] < rank[prev.severity]) byId.set(it.id, it);
    }
    return [...byId.values()].sort((a, b) => {
        const s = rank[a.severity] - rank[b.severity];
        if (s !== 0) return s;
        const pa = a.location?.path ?? "";
        const pb = b.location?.path ?? "";
        if (pa !== pb) return pa < pb ? -1 : 1;
        return (a.location?.line ?? 0) - (b.location?.line ?? 0);
    });
}
