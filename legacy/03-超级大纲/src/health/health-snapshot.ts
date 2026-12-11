/**
 * 体检快照：五项指标聚合 + 存量/增量拆分 + 序列化（3.0 序 3 第 3 步，2026-11-17；第五项 11-17 加）。
 *
 * 核心设计（方案 §3.2 明确要求）：
 * - **不做健康总分**，只有四项比率；
 * - **存量与增量分开算**：存量降得慢不要紧，增量上升才是真警告。只给合并数字，
 *   用户永远不知道该修历史还是改习惯；
 * - 快照之间用 `Issue.id` 求差：上次有本次无 = 已修复；本次有上次无 = 新增。
 *   这也是 `issue.ts` 里 id 必须稳定的唯一原因。
 *
 * 本文件仍是**纯逻辑**（不读盘、不 import obsidian）：落盘由界面层调用
 * `serializeSnapshot` / `parseSnapshot` 完成，于是"指标算得对不对"能单测。
 */
import {
    KIND_LABEL,
    normalizeIssues,
    type Issue,
    type IssueKind,
    type IssueSeverity,
    type IssueState,
    type MetricKey,
} from "./issue";
import {
    adaptAll,
    type AdapterResult,
    type AnchorSource,
    type DupSource,
    type LinkSource,
    type ScoreSource,
    type StructSource,
} from "./adapters";

export const SNAPSHOT_VERSION = 1;

/** 四项指标的中文名（界面/报告共用一份）。 */
export const METRIC_LABEL: Record<MetricKey, string> = {
    duplicate: "重复率",
    "dangling-anchor": "悬空锚点率",
    "invalid-link": "无效链接率",
    structure: "结构问题率",
    "low-score": "低分章节率",
};

export interface MetricValue {
    numerator: number;
    denominator: number;
    /** 0~1；分母为 0 时取 0（不是 NaN，否则界面会显示「NaN%」） */
    ratio: number;
}

/** 存量 = 上次快照里已存在的；added = 本次新出现的。 */
export interface MetricFlow {
    stock: number;
    added: number;
}

/** 落盘用的精简 issue（不存 fixHint / location 以外的派生字段，控制体积）。 */
export interface SnapshotIssue {
    id: string;
    kind: IssueKind;
    metric: MetricKey;
    severity: IssueSeverity;
    state: IssueState;
    title: string;
    path?: string;
    line?: number;
}

export interface HealthSnapshot {
    version: number;
    /** 采集时间戳（ms） */
    at: number;
    metrics: Record<MetricKey, MetricValue>;
    flow: Record<MetricKey, MetricFlow>;
    /** 各类问题条数（界面分组用） */
    counts: Record<IssueKind, number>;
    issues: SnapshotIssue[];
    /** 相比上次快照消失的问题（= 已修复） */
    fixed: Array<{ id: string; title: string }>;
}

/**
 * 五项指标的稳定顺序（也是快照必须齐全的键集合）。
 * 导出给读盘层做完整性判定：2026-11-17 事故就是快速路径没检查新键，
 * 让只有四项的旧快照绕过"缺项补 0"直接进渲染，导致 `denominator` undefined。
 */
export const METRIC_KEYS: MetricKey[] = [
    "duplicate",
    "dangling-anchor",
    "invalid-link",
    "structure",
    "low-score",
];

const ISSUE_KINDS: IssueKind[] = [
    "dup-heading",
    "dangling-anchor",
    "invalid-link",
    "struct-empty",
    "struct-level-skip",
    "struct-too-deep",
    "low-score",
];

function ratioOf(numerator: number, denominator: number): number {
    if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return 0;
    return Math.min(1, Math.max(0, numerator / denominator));
}

function metricOf(r: AdapterResult): MetricValue {
    return {
        numerator: r.numerator,
        denominator: r.denominator,
        ratio: ratioOf(r.numerator, r.denominator),
    };
}

function emptyFlow(): Record<MetricKey, MetricFlow> {
    return {
        duplicate: { stock: 0, added: 0 },
        "dangling-anchor": { stock: 0, added: 0 },
        "invalid-link": { stock: 0, added: 0 },
        structure: { stock: 0, added: 0 },
        "low-score": { stock: 0, added: 0 },
    };
}

function toSnapshotIssue(it: Issue): SnapshotIssue {
    const s: SnapshotIssue = {
        id: it.id,
        kind: it.kind,
        metric: it.metric,
        severity: it.severity,
        state: it.state,
        title: it.title,
    };
    if (it.location) {
        s.path = it.location.path;
        s.line = it.location.line;
    }
    return s;
}

/**
 * 跑一次体检并生成快照。
 *
 * @param prev 上一次快照（首次运行传 null）；只用来算存量/增量/已修复，不参与指标本身。
 */
export function buildHealthSnapshot(
    sources: {
        duplicate: DupSource;
        anchor: AnchorSource;
        link: LinkSource;
        struct: StructSource;
        score?: ScoreSource;
    },
    prev: HealthSnapshot | null = null,
    now: number = Date.now(),
): HealthSnapshot {
    const results = adaptAll(sources);

    const metrics = {} as Record<MetricKey, MetricValue>;
    for (const k of METRIC_KEYS) metrics[k] = metricOf(results[k]);

    const all = normalizeIssues(METRIC_KEYS.flatMap((k) => results[k].issues));

    const prevIds = new Set((prev?.issues ?? []).map((i) => i.id));
    const flow = emptyFlow();
    for (const it of all) {
        const slot = flow[it.metric];
        if (prevIds.has(it.id)) slot.stock++;
        else slot.added++;
    }

    const curIds = new Set(all.map((i) => i.id));
    const fixed = (prev?.issues ?? [])
        .filter((i) => !curIds.has(i.id))
        .map((i) => ({ id: i.id, title: i.title }));

    const counts = {} as Record<IssueKind, number>;
    for (const k of ISSUE_KINDS) counts[k] = 0;
    for (const it of all) counts[it.kind]++;

    return {
        version: SNAPSHOT_VERSION,
        at: now,
        metrics,
        flow,
        counts,
        issues: all.map(toSnapshotIssue),
        fixed,
    };
}

/** 序列化（紧凑 JSON；落盘由调用方负责）。 */
export function serializeSnapshot(s: HealthSnapshot): string {
    return JSON.stringify(s);
}

/**
 * 解析快照。任何不匹配都返回 null（**当作首次运行**），绝不抛给调用方 ——
 * 一份坏掉的快照不该让体检页打不开。
 */
export function parseSnapshot(raw: string | null | undefined): HealthSnapshot | null {
    if (!raw) return null;
    try {
        const v = JSON.parse(raw) as Partial<HealthSnapshot> | null;
        if (!v || v.version !== SNAPSHOT_VERSION) return null;
        if (typeof v.at !== "number" || !Array.isArray(v.issues)) return null;
        if (!v.metrics || !v.flow || !v.counts) return null;
        // 2026-11-17 加第五项后的兼容关键：旧快照没有 low-score 时**补 0**，
        // 不能整个判为无效（那会让用户升级后打开视图显示"从没体检过"，历史全丢）。
        const metrics = {} as Record<MetricKey, MetricValue>;
        const flow = {} as Record<MetricKey, MetricFlow>;
        for (const k of METRIC_KEYS) {
            const m = v.metrics[k];
            metrics[k] =
                m && typeof m.numerator === "number" && typeof m.denominator === "number"
                    ? m
                    : { numerator: 0, denominator: 0, ratio: 0 };
            const f = v.flow[k];
            flow[k] =
                f && typeof f.stock === "number" && typeof f.added === "number"
                    ? f
                    : { stock: 0, added: 0 };
        }
        const counts = {} as Record<IssueKind, number>;
        for (const k of ISSUE_KINDS) {
            const n = (v.counts as Record<string, unknown>)[k];
            counts[k] = typeof n === "number" ? n : 0;
        }
        return {
            version: SNAPSHOT_VERSION,
            at: v.at,
            metrics,
            flow,
            counts,
            issues: v.issues,
            fixed: Array.isArray(v.fixed) ? v.fixed : [],
        };
    } catch {
        return null;
    }
}

/** 一行摘要（设置页/视图头部可直接用）：「重复率 12.3%（存量 40 · 新增 3）」。 */
export function summarizeMetric(s: HealthSnapshot, key: MetricKey): string {
    const m = s.metrics[key];
    const f = s.flow[key];
    const pct = (m.ratio * 100).toFixed(1);
    return `${METRIC_LABEL[key]} ${pct}%（存量 ${f.stock} · 新增 ${f.added}）`;
}

/** 五行摘要，供视图头部一次取用。 */
export function summarizeAll(s: HealthSnapshot): string[] {
    return METRIC_KEYS.map((k) => summarizeMetric(s, k));
}

/** 某类问题的人话名（避免界面再写一份映射）。 */
export function describeKind(k: IssueKind): string {
    return KIND_LABEL[k];
}
