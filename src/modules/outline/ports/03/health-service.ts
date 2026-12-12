/**
 * 体检的取数与快照落盘（3.0 序 5，2026-11-17）。
 *
 * 分工：
 * - `health/issue.ts` / `adapters.ts` / `health-snapshot.ts` = 纯逻辑（零 Obsidian）；
 * - `health/health-sources.ts` = 纯字段搬家 + 口径决定；
 * - **本文件** = 唯一碰 Obsidian 运行时的一层：调四个真实扫描器、读盘写盘、报进度。
 *
 * 关键决定（改前先读）：
 * 1. **复用既有扫描器，不另写一套**。`scanHeadingLinks` / `scanMeaninglessLinks` /
 *    `analyzeOutlineHealth` 就是四个下钻视图用的同一份实现，口径天然一致；
 *    代价是体检会全库读**两遍**（链接一遍、结构一遍）。这是显式动作（用户点「开始体检」），
 *    不是打开视图就跑，所以可接受。
 * 2. **快照只留 12 份，且只有最新一份保留 issues 明细**。明细是 fixed / 存量增量计算的前提，
 *    但 1700 篇的库一次体检可能几千条 issue，12 份全留会写掉几 MB。旧快照只留指标够画趋势。
 * 3. **失败绝不冒泡**：单个文件读不出来就跳过并计数，整次体检不能因为一篇坏文件而失败。
 * 4. **进度必须是真进度**（2026-11-17 用户反馈"进去很卡"）：四个阶段按权重折算成 0–100%，
 *    每 60ms 最多报一次，并且报点放在真正耗时的地方（链接逐篇、结构逐篇）。
 *    用 `setTimeout(0)` 让出主线程，**不用 `requestIdleCallback`** —— 主线程一忙 rIC 就不触发，
 *    进度条会停在 0%，看起来像死机（这正是那次"很卡"的直接观感）。
 * 5. **可中止**：`shouldStop()` 在逐篇循环里被检查，中止后不写快照、保留上一次结果。
 */
import type { App, TFile } from "obsidian";
import { isPluginGeneratedCache } from "./backup-md";
import { isHealthReportCache } from "./health/health-report";
import { withFileWriteLock } from "./file-lock";
import { scanHeadingLinks } from "./link-health-scan";
import { scanMeaninglessLinks } from "./meaningless-links-scan";
import { analyzeOutlineHealth, type OutlineHeadingLite } from "./outline-health";
import { parseScoreMark, stripScoreMark } from "./section-score-markup";
import { swallow } from "./swallow";
import {
    anchorSourceFromScan,
    dupSourceFromIndex,
    linkSourceFromScan,
    scoreSourceFromHeadings,
    structDocFromReport,
    structSourceFromDocs,
} from "./health/health-sources";
import {
    buildHealthSnapshot,
    METRIC_KEYS,
    parseSnapshot,
    type HealthSnapshot,
} from "./health/health-snapshot";
import type {
    AnchorSource,
    DupSource,
    LinkSource,
    ScoreSource,
    StructDocInput,
    StructSource,
} from "./health/adapters";

export const HEALTH_SNAPSHOT_FILE = "health-snapshots.json";
export const HEALTH_HISTORY_VERSION = 1;
/** 留多少份历史：够看「本次 / 上次 / 上周」，又不至于把插件目录写肿 */
export const HEALTH_HISTORY_KEEP = 12;
/** 结构体检每处理这么多篇让一次主线程 */
const STRUCT_YIELD_EVERY = 20;
/** 进度最多这么密上报（毫秒）：比这更密只会把 UI 线程压满，反而更卡 */
const PROGRESS_THROTTLE_MS = 60;

export type HealthPhase = "duplicate" | "anchor" | "links" | "structure" | "score" | "done";

export interface HealthProgress {
    phase: HealthPhase;
    /** 本阶段已完成数 */
    done: number;
    /** 本阶段总数（0 表示该阶段不可细分） */
    total: number;
    /** 总进度 0–1（四阶段按权重折算，可直接画进度条） */
    ratio: number;
    note?: string;
}

/** 各阶段占总耗时的权重：两个"全库读一遍"的阶段占大头 */
const PHASE_WEIGHT: Record<Exclude<HealthPhase, "done">, number> = {
    duplicate: 0.05,
    anchor: 0.05,
    links: 0.44,
    structure: 0.44,
    // 评分只读 metadataCache，几乎不耗时；给 2% 只为让进度条走到 100%
    score: 0.02,
};

const PHASE_ORDER: Array<Exclude<HealthPhase, "done">> = [
    "duplicate",
    "anchor",
    "links",
    "structure",
    "score",
];

/** 某阶段内部进度（0–1）折算成总进度 */
export function overallRatio(phase: HealthPhase, done: number, total: number): number {
    if (phase === "done") return 1;
    let base = 0;
    for (const p of PHASE_ORDER) {
        if (p === phase) break;
        base += PHASE_WEIGHT[p];
    }
    const inner = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
    return Math.min(1, base + PHASE_WEIGHT[phase] * inner);
}

export interface HealthSourcesBundle {
    duplicate: DupSource;
    anchor: AnchorSource;
    link: LinkSource;
    struct: StructSource;
    score: ScoreSource;
}

/** 各阶段实际耗时（毫秒）：用于在视图里回答"为什么这么慢" */
export type HealthPhaseTiming = Record<Exclude<HealthPhase, "done">, number>;

export interface HealthRunResult {
    snapshot: HealthSnapshot;
    /** 不影响结果但用户该知道的事（索引未就绪 / 若干文件读取失败…） */
    warnings: string[];
    durationMs: number;
    phases: HealthPhaseTiming;
}

export interface HealthSnapshotHistory {
    version: number;
    snapshots: HealthSnapshot[];
}

export interface HealthRunOptions {
    onProgress?: (p: HealthProgress) => void;
    /** 返回 true 立刻停手（视图的「停止」按钮） */
    shouldStop?: () => boolean;
}

/** 用户中止体检（不是错误，视图里不当失败提示） */
export class HealthAbortedError extends Error {
    constructor() {
        super("体检已取消");
        this.name = "HealthAbortedError";
    }
}

/** 读 settings 的最小形状（避免 import settings.ts 把整个设置页拉进来） */
interface HealthSettingsLike {
    similarityThreshold?: number;
    wordCountMode?: "chinese" | "english";
    sectionWordLimit?: number;
}

/** 让出一次主线程。用 setTimeout 而不是 requestIdleCallback：忙的时候 rIC 根本不跑。 */
function nextTick(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

// ─────────────────────────── 取数 ───────────────────────────

/**
 * 跑四个来源，返回可直接喂给 `buildHealthSnapshot` 的 bundle。
 * 每个来源独立 try/catch：一个来源炸了，其余三项照样出数字（并在 warnings 里说明）。
 */
export async function collectHealthSources(
    app: App,
    plugin: any,
    opts: HealthRunOptions = {}
): Promise<{ sources: HealthSourcesBundle; warnings: string[]; phases: HealthPhaseTiming }> {
    const settings: HealthSettingsLike = plugin?.settings ?? {};
    const warnings: string[] = [];
    const phases: HealthPhaseTiming = { duplicate: 0, anchor: 0, links: 0, structure: 0, score: 0 };
    const stop = opts.shouldStop ?? (() => false);

    // 进度节流：每 PROGRESS_THROTTLE_MS 最多吐一次；阶段切换时强制吐
    let lastAt = 0;
    const report = (
        phase: HealthPhase,
        done: number,
        total: number,
        note?: string,
        force = false
    ): void => {
        const now = Date.now();
        if (!force && now - lastAt < PROGRESS_THROTTLE_MS) return;
        lastAt = now;
        opts.onProgress?.({ phase, done, total, ratio: overallRatio(phase, done, total), note });
    };

    // ① 重复标题：纯内存读取（索引已建好时零成本）
    let t = Date.now();
    report("duplicate", 0, 1, "读取标题索引…", true);
    let duplicate: DupSource = { groups: [], totalHeadings: 0 };
    try {
        const index = plugin?.headingIndex ?? plugin?.getHeadingIndex?.();
        if (index && typeof index.getExactGroups === "function") {
            duplicate = dupSourceFromIndex(index);
            if (typeof index.isReady === "function" && !index.isReady()) {
                warnings.push("索引尚未就绪，重复率暂不可信（等索引建完再体检一次）");
            }
        } else {
            warnings.push("拿不到标题索引，重复率按 0 计");
        }
    } catch (e) {
        swallow("health-service:duplicate", e);
        warnings.push("读取标题索引失败，重复率按 0 计");
    }
    phases.duplicate = Date.now() - t;
    report("duplicate", 1, 1, undefined, true);

    if (stop()) throw new HealthAbortedError();

    // ② 悬空锚点：走 metadataCache，同步且快
    t = Date.now();
    report("anchor", 0, 1, "扫描标题锚点…", true);
    let anchor: AnchorSource = { problems: [], totalAnchors: 0 };
    try {
        const scan = scanHeadingLinks(app, settings.similarityThreshold);
        anchor = anchorSourceFromScan(scan);
    } catch (e) {
        swallow("health-service:anchor", e);
        warnings.push("扫描标题链接失败，悬空锚点率按 0 计");
    }
    phases.anchor = Date.now() - t;
    report("anchor", 1, 1, undefined, true);

    if (stop()) throw new HealthAbortedError();

    // ③ 无效链接：它自己要全库读一遍（既有实现如此，不在这里重写）
    t = Date.now();
    report("links", 0, app.vault.getMarkdownFiles().length, "扫描行内链接…", true);
    let link: LinkSource = { problems: [], totalLinks: 0 };
    try {
        const scan = await scanMeaninglessLinks(
            app,
            (done, total) => report("links", done, total),
            stop
        );
        link = linkSourceFromScan(scan);
    } catch (e) {
        swallow("health-service:link", e);
        warnings.push("扫描行内链接失败，无效链接率按 0 计");
    }
    phases.links = Date.now() - t;
    report("links", 1, 1, undefined, true);

    if (stop()) throw new HealthAbortedError();

    // ④ 结构问题：逐篇读正文（analyzeOutlineHealth 需要行数组）
    t = Date.now();
    const files = app.vault
        .getMarkdownFiles()
        // 收藏备份 md 是快照，不该进体检分母（与两个链接扫描器同一口径）
        // 体检报告笔记同样排除，否则报告自己会被下次体检扫进去（自指，3.0 序 8）
        .filter((f) => {
            const cache = app.metadataCache.getFileCache(f);
            return !isPluginGeneratedCache(cache) && !isHealthReportCache(cache);
        });
    const total = files.length;
    const docs: StructDocInput[] = [];
    /** 第五类取数借这一趟现成的循环做：只读 metadataCache，不额外读盘 */
    const scoredHeadings: Array<{ path: string; line: number; title: string; score: number }> = [];
    let unreadable = 0;
    for (let i = 0; i < total; i++) {
        if (stop()) throw new HealthAbortedError();
        const file = files[i] as TFile;
        try {
            const rawHeadings = app.metadataCache.getFileCache(file)?.headings ?? [];
            // 评分标记走唯一真相源 section-score-markup.parseScoreMark / stripScoreMark；
            // ★×（不相关）返回 null，自然不进分母。
            for (const h of rawHeadings) {
                const score = parseScoreMark(h.heading);
                if (score === null) continue;
                scoredHeadings.push({
                    path: file.path,
                    line: h.position.start.line,
                    title: stripScoreMark(h.heading),
                    score,
                });
            }
            if (rawHeadings.length === 0) continue; // 无标题 = 结构上无从体检，直接跳过（仍计入分母）
            const headings: OutlineHeadingLite[] = rawHeadings.map((h) => ({
                heading: h.heading,
                level: h.level,
                startLine: h.position.start.line,
            }));
            const content = await app.vault.cachedRead(file);
            const report2 = analyzeOutlineHealth(headings, content.split("\n"), {
                mode: settings.wordCountMode === "english" ? "english" : "chinese",
                sectionWordLimit: settings.sectionWordLimit,
            });
            docs.push(structDocFromReport(file.path, report2.issues));
        } catch (e) {
            unreadable++;
            swallow("health-service:struct", e);
        }
        report("structure", i + 1, total, `结构体检 ${i + 1}/${total} 篇…`);
        if (i % STRUCT_YIELD_EVERY === 0) await nextTick();
    }
    if (unreadable > 0) warnings.push(`${unreadable} 篇笔记读取失败，已跳过（其余照常统计）`);
    phases.structure = Date.now() - t;
    report("structure", total, total, undefined, true);

    // ⑤ 评分章节整理（几乎零耗时，但单独占一段进度，便于后面新增来源时结构一致）
    t = Date.now();
    report("score", 0, 1, "整理章节评分…", true);
    const score = scoreSourceFromHeadings(scoredHeadings);
    phases.score = Date.now() - t;
    report("score", 1, 1, undefined, true);

    return {
        sources: {
            duplicate,
            anchor,
            link,
            struct: structSourceFromDocs(docs, total),
            score,
        },
        warnings,
        phases,
    };
}

// ─────────────────────────── 快照落盘 ───────────────────────────

/** `manifest.dir` 是绝对路径，adapter 可直接读写；快照跟着缓存根走 `cache/outline/`。 */
export function healthSnapshotPath(plugin: any): string {
    const dir =
        plugin?.manifest?.dir ??
        `${plugin?.app?.vault?.configDir ?? ".obsidian"}/plugins/${plugin?.manifest?.id ?? "heading-duplicate-detector"}`;
    return `${dir}/cache/outline/${HEALTH_SNAPSHOT_FILE}`;
}

export function emptyHistory(): HealthSnapshotHistory {
    return { version: HEALTH_HISTORY_VERSION, snapshots: [] };
}

/** 旧快照明细清空：只留指标 + 计数，够画趋势；明细只保最新一份。 */
export function trimForHistory(snap: HealthSnapshot, keepIssues: boolean): HealthSnapshot {
    if (keepIssues) return snap;
    return { ...snap, issues: [], fixed: [] };
}

/** 追加一份快照：新的在前，只保最新一份明细，超出上限丢弃最旧。 */
export function appendHealthSnapshot(
    history: HealthSnapshotHistory,
    snap: HealthSnapshot,
    keep: number = HEALTH_HISTORY_KEEP
): HealthSnapshotHistory {
    const older = (history.snapshots ?? []).map((s) => trimForHistory(s, false));
    return {
        version: HEALTH_HISTORY_VERSION,
        snapshots: [trimForHistory(snap, true), ...older].slice(0, Math.max(1, keep)),
    };
}

/**
 * 已是本插件自己写出的快照形状？是就直接用，跳过 `parseSnapshot` 的 stringify → JSON.parse 往返。
 * 为什么在意：1700 篇的库最新快照可能有上万条 issue，`JSON.stringify` 一遍就是几十毫秒，
 * 打开视图时白白卡一下（2026-11-17 用户反馈"进去很卡"的一半原因在这里）。
 */
function looksLikeSnapshot(v: unknown): v is HealthSnapshot {
    if (!v || typeof v !== "object") return false;
    const o = v as Record<string, unknown>;
    if (
        typeof o.at !== "number" ||
        typeof o.metrics !== "object" ||
        o.metrics === null ||
        typeof o.flow !== "object" ||
        o.flow === null ||
        !Array.isArray(o.issues) ||
        !Array.isArray(o.fixed)
    ) {
        return false;
    }
    // ⚠️ 必须检查**全部五项**都在：2026-11-17 事故 —— 旧快照只有四项，
    // 这里却判"形状完整"直接放行，绕过 parseSnapshot 的缺项补 0，
    // renderMetrics 读 low-score.denominator 得到 undefined 就抛错，
    // 结果是分页、任务条、进度条全都不渲染。
    const metrics = o.metrics as Record<string, unknown>;
    const flow = o.flow as Record<string, unknown>;
    for (const k of METRIC_KEYS) {
        const m = metrics[k];
        if (!m || typeof (m as Record<string, unknown>).denominator !== "number") return false;
        const f = flow[k];
        if (!f || typeof (f as Record<string, unknown>).stock !== "number") return false;
    }
    return true;
}

/** 读历史：任何坏条目单独丢弃，绝不让一份脏数据毁掉整段趋势。 */
export async function loadHealthHistory(plugin: any): Promise<HealthSnapshotHistory> {
    try {
        const adapter = plugin?.app?.vault?.adapter;
        const path = healthSnapshotPath(plugin);
        if (
            !adapter ||
            typeof adapter.exists !== "function" ||
            typeof adapter.read !== "function" ||
            !(await adapter.exists(path))
        ) {
            return emptyHistory();
        }
        const raw = JSON.parse(await adapter.read(path)) as { snapshots?: unknown };
        const list = Array.isArray(raw?.snapshots) ? raw.snapshots : [];
        const snapshots: HealthSnapshot[] = [];
        for (const item of list) {
            if (looksLikeSnapshot(item)) {
                snapshots.push(item);
                continue;
            }
            const parsed = parseSnapshot(JSON.stringify(item));
            if (parsed) snapshots.push(parsed);
        }
        return { version: HEALTH_HISTORY_VERSION, snapshots };
    } catch (e) {
        swallow("health-service:load-history", e);
        return emptyHistory();
    }
}

export async function saveHealthHistory(plugin: any, history: HealthSnapshotHistory): Promise<void> {
    const path = healthSnapshotPath(plugin);
    try {
        await withFileWriteLock(path, async () => {
            const adapter = plugin?.app?.vault?.adapter;
            if (!adapter || typeof adapter.write !== "function") return;
            await adapter.write(path, JSON.stringify(history));
        });
    } catch (e) {
        swallow("health-service:save-history", e);
    }
}

/** 最新一份快照（= 打开视图时先展示上次结论，不必每次重扫）。 */
export async function latestHealthSnapshot(plugin: any): Promise<HealthSnapshot | null> {
    const history = await loadHealthHistory(plugin);
    return history.snapshots[0] ?? null;
}

// ─────────────────────────── 一次完整体检 ───────────────────────────

/**
 * 跑一次完整体检并落盘。
 * `prev` 取上一份快照 → `buildHealthSnapshot` 内部据此算存量 / 新增 / 已修复。
 * 中止时抛 `HealthAbortedError`，**不写盘**（保留上一次结果）。
 */
export async function runHealthCheck(
    plugin: any,
    opts: HealthRunOptions = {}
): Promise<HealthRunResult> {
    const t0 = Date.now();
    const history = await loadHealthHistory(plugin);
    const prev = history.snapshots[0] ?? null;

    const { sources, warnings, phases } = await collectHealthSources(plugin.app, plugin, opts);
    if (opts.shouldStop?.()) throw new HealthAbortedError();

    const snapshot = buildHealthSnapshot(sources, prev, Date.now());
    await saveHealthHistory(plugin, appendHealthSnapshot(history, snapshot));
    opts.onProgress?.({ phase: "done", done: 1, total: 1, ratio: 1 });

    return { snapshot, warnings, durationMs: Date.now() - t0, phases };
}
